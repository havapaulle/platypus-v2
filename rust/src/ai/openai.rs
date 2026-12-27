use crate::ai::failure::{AIFailureCategory, AIFailureError};
use crate::config::GetConfig;
use futures_util::StreamExt;
use http::header::{HeaderName, HeaderValue};
use http::HeaderMap;
use rand::Rng;
use serde_json::{Value, json};
use std::time::Duration;
use url::Url;

const MAX_RETRIES: usize = 2;

fn openai_base_url(configured_url: &str) -> Result<String, AIFailureError> {
    let mut url = Url::parse(configured_url)
        .map_err(|_| AIFailureError::new(AIFailureCategory::AiConfigError, "PLATYPUS_AI_BASE_URL 不是有效 URL"))?;
    if url.scheme() != "http" && url.scheme() != "https" {
        return Err(AIFailureError::new(
            AIFailureCategory::AiConfigError,
            "PLATYPUS_AI_BASE_URL 必须使用 http 或 https",
        ));
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err(AIFailureError::new(
            AIFailureCategory::AiConfigError,
            "PLATYPUS_AI_BASE_URL 不允许包含内联凭据",
        ));
    }
    let mut segments: Vec<String> = url
        .path()
        .split('/')
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .collect();
    segments.pop();
    segments.push("v1".to_string());
    url.set_path(&format!("/{}", segments.join("/")));
    url.set_query(None);
    url.set_fragment(None);
    Ok(url.to_string().trim_end_matches('/').to_string())
}

fn should_retry(status: u16, headers: &HeaderMap) -> bool {
    if let Some(dir) = headers.get("x-should-retry").and_then(|v| v.to_str().ok()) {
        if dir == "true" {
            return true;
        }
        if dir == "false" {
            return false;
        }
    }
    matches!(status, 408 | 409 | 429) || status >= 500
}

fn retry_delay_ms(attempt: usize, headers: Option<&HeaderMap>) -> u64 {
    if let Some(h) = headers {
        if let Some(ms_str) = h.get("retry-after-ms").and_then(|v| v.to_str().ok()) {
            if let Ok(ms) = ms_str.parse::<f64>() {
                if ms.is_finite() && ms >= 0.0 {
                    return ms as u64;
                }
            }
        }
        if let Some(ra_str) = h.get("retry-after").and_then(|v| v.to_str().ok()) {
            let trimmed = ra_str.trim();
            if let Ok(secs) = trimmed.parse::<f64>() {
                if secs.is_finite() && secs >= 0.0 {
                    return (secs * 1000.0) as u64;
                }
            } else if let Ok(dt) = chrono::DateTime::parse_from_rfc2822(trimmed) {
                let delta = dt.timestamp_millis() - chrono::Utc::now().timestamp_millis();
                return delta.max(0) as u64;
            }
        }
    }
    let base = (500u64.saturating_mul(1u64 << attempt.min(6))).min(8000) as f64;
    let jitter: f64 = rand::thread_rng().gen_range(0.75..=1.0);
    (base * jitter) as u64
}

fn parse_chat_response(raw: &str) -> Result<Value, AIFailureError> {
    let val: Value = serde_json::from_str(raw)
        .map_err(|_| AIFailureError::new(AIFailureCategory::AiUpstreamError, "AI 响应不是有效 JSON"))?;
    let Some(obj) = val.as_object() else {
        return Err(AIFailureError::new(
            AIFailureCategory::AiUpstreamError,
            "AI 响应必须为 JSON 对象",
        ));
    };
    if let Some(err) = obj.get("error") {
        if !err.is_null() && err != &Value::Bool(false) && err != &Value::String(String::new()) {
            let detail = match err.as_str() {
                Some(s) => s.to_string(),
                None => err.to_string(),
            };
            return Err(AIFailureError::new(
                AIFailureCategory::AiUpstreamError,
                format!("AI 上游错误: {detail}"),
            ));
        }
    }
    if let Some(choices) = obj.get("choices") {
        if !choices.is_array() {
            return Err(AIFailureError::new(
                AIFailureCategory::AiUpstreamError,
                "AI 响应的 choices 必须为数组",
            ));
        }
    }
    Ok(val)
}

async fn read_completion_stream(response: reqwest::Response) -> Result<String, AIFailureError> {
    let mut stream = response.bytes_stream();
    let mut raw_buf: Vec<u8> = Vec::new();
    let mut current_event = String::new();
    let mut data_lines: Vec<String> = Vec::new();
    let mut fragments: Vec<String> = Vec::new();
    let mut finish_reason: Option<String> = None;
    let mut role: Option<String> = None;
    let mut received_done = false;

    let process_event = |ev: &str,
                         data: &str,
                         fragments: &mut Vec<String>,
                         finish_reason: &mut Option<String>,
                         role: &mut Option<String>,
                         received_done: &mut bool|
     -> Result<bool, AIFailureError> {
        if ev == "error" {
            return Err(AIFailureError::new(
                AIFailureCategory::AiUpstreamError,
                format!("AI 流式错误: {data}"),
            ));
        }
        if data == "[DONE]" {
            *received_done = true;
            return Ok(true);
        }
        let chunk = parse_chat_response(data)?;
        if let Some(choices) = chunk.get("choices").and_then(|v| v.as_array()) {
            for choice in choices {
                if choice.get("index").and_then(|v| v.as_i64()) != Some(0) {
                    continue;
                }
                if let Some(fr) = choice.get("finish_reason").and_then(|v| v.as_str()) {
                    if fr == "error" {
                        return Err(AIFailureError::new(
                            AIFailureCategory::AiUpstreamError,
                            "AI 流式响应以错误结束",
                        ));
                    }
                    *finish_reason = Some(fr.to_string());
                }
                if let Some(delta) = choice.get("delta").and_then(|v| v.as_object()) {
                    if let Some(r_val) = delta.get("role") {
                        if r_val.as_str() != Some("assistant") {
                            return Err(AIFailureError::new(
                                AIFailureCategory::AiUpstreamError,
                                "AI 流式消息 role 必须为 assistant",
                            ));
                        }
                        *role = Some("assistant".to_string());
                    }
                    if let Some(c_val) = delta.get("content") {
                        if !c_val.is_null() {
                            let Some(s) = c_val.as_str() else {
                                return Err(AIFailureError::new(
                                    AIFailureCategory::AiUpstreamError,
                                    "AI 流式 content 必须为字符串",
                                ));
                            };
                            fragments.push(s.to_string());
                        }
                    }
                }
            }
        }
        Ok(false)
    };

    let mut drain_lines = |raw_buf: &mut Vec<u8>,
                           ended: bool,
                           current_event: &mut String,
                           data_lines: &mut Vec<String>,
                           fragments: &mut Vec<String>,
                           finish_reason: &mut Option<String>,
                           role: &mut Option<String>,
                           received_done: &mut bool|
     -> Result<(), AIFailureError> {
        let mut start = 0;
        let mut i = 0;
        while i < raw_buf.len() {
            let b = raw_buf[i];
            if b != b'\r' && b != b'\n' {
                i += 1;
                continue;
            }
            if b == b'\r' && i == raw_buf.len() - 1 && !ended {
                break;
            }
            let line = String::from_utf8_lossy(&raw_buf[start..i]).into_owned();
            if b == b'\r' && raw_buf.get(i + 1) == Some(&b'\n') {
                i += 1;
            }
            start = i + 1;
            i += 1;

            if line.is_empty() {
                if !data_lines.is_empty() {
                    let data = data_lines.join("\n");
                    let ev = std::mem::take(current_event);
                    data_lines.clear();
                    if process_event(
                        &ev,
                        &data,
                        fragments,
                        finish_reason,
                        role,
                        received_done,
                    )? {
                        break;
                    }
                } else {
                    current_event.clear();
                }
                continue;
            }
            if line.starts_with(':') {
                continue;
            }
            let (field, rest) = match line.find(':') {
                Some(idx) => (&line[..idx], &line[idx + 1..]),
                None => (line.as_str(), ""),
            };
            let val = rest.strip_prefix(' ').unwrap_or(rest);
            if field == "event" {
                *current_event = val.to_string();
            } else if field == "data" {
                data_lines.push(val.to_string());
            }
        }
        if start > 0 {
            raw_buf.drain(..start);
        }
        Ok(())
    };

    while let Some(chunk_res) = stream.next().await {
        let chunk = chunk_res.map_err(|e| {
            AIFailureError::new(AIFailureCategory::AiFailed, format!("AI 流读取失败: {e}"))
        })?;
        raw_buf.extend_from_slice(&chunk);
        drain_lines(
            &mut raw_buf,
            false,
            &mut current_event,
            &mut data_lines,
            &mut fragments,
            &mut finish_reason,
            &mut role,
            &mut received_done,
        )?;
        if received_done {
            break;
        }
    }

    if !received_done && !raw_buf.is_empty() {
        drain_lines(
            &mut raw_buf,
            true,
            &mut current_event,
            &mut data_lines,
            &mut fragments,
            &mut finish_reason,
            &mut role,
            &mut received_done,
        )?;
    }

    if !received_done {
        return Err(AIFailureError::new(
            AIFailureCategory::AiUpstreamError,
            "AI 流式响应提前结束, 缺少 [DONE]",
        ));
    }
    if finish_reason.is_none() {
        return Err(AIFailureError::new(
            AIFailureCategory::AiUpstreamError,
            "AI 流式响应未完整结束, 缺少 finish_reason",
        ));
    }
    if role.is_none() {
        return Err(AIFailureError::new(
            AIFailureCategory::AiUpstreamError,
            "AI 流式响应缺少消息 role",
        ));
    }
    Ok(fragments.join(""))
}

pub async fn clean_with_openai(
    instruction: &str,
    input: &str,
    get_config: &GetConfig,
    stream_enabled: bool,
    client: &reqwest::Client,
) -> Result<Option<String>, AIFailureError> {
    let api_key = get_config("PLATYPUS_AI_API_KEY").unwrap_or_default();
    let model = get_config("PLATYPUS_AI_MODEL").unwrap_or_default();
    if api_key.is_empty() || model.is_empty() {
        return Err(AIFailureError::new(
            AIFailureCategory::AiConfigError,
            "缺少配置: PLATYPUS_AI_API_KEY 或 PLATYPUS_AI_MODEL",
        ));
    }
    let base_url = match get_config("PLATYPUS_AI_BASE_URL") {
        Some(u) if !u.is_empty() => openai_base_url(&u)?,
        _ => "https://api.openai.com/v1".to_string(),
    };

    let mut headers = HeaderMap::new();
    headers.insert(
        HeaderName::from_static("content-type"),
        HeaderValue::from_static("application/json"),
    );
    headers.insert(
        HeaderName::from_static("accept"),
        HeaderValue::from_static(if stream_enabled {
            "text/event-stream"
        } else {
            "application/json"
        }),
    );
    let auth_val = HeaderValue::from_str(&format!("Bearer {api_key}")).map_err(|_| {
        AIFailureError::new(
            AIFailureCategory::AiConfigError,
            "PLATYPUS_AI_API_KEY 不是有效的鉴权值",
        )
    })?;
    headers.insert(HeaderName::from_static("authorization"), auth_val);

    let url = format!("{base_url}/chat/completions");
    let body = json!({
        "model": model,
        "messages": [
            { "role": "system", "content": instruction },
            { "role": "user", "content": input }
        ],
        "stream": stream_enabled
    })
    .to_string();

    let mut attempt = 0;
    let response = loop {
        match client
            .post(&url)
            .headers(headers.clone())
            .body(body.clone())
            .send()
            .await
        {
            Ok(resp) => {
                if resp.status().is_success() {
                    break resp;
                }
                let status = resp.status().as_u16();
                let resp_headers = resp.headers().clone();
                let raw_err = resp.text().await.unwrap_or_default();
                if attempt == MAX_RETRIES || !should_retry(status, &resp_headers) {
                    return Err(AIFailureError::new(
                        AIFailureCategory::AiUpstreamHttpError,
                        format!("AI 上游 HTTP {status}: {raw_err}"),
                    ));
                }
                let delay = retry_delay_ms(attempt, Some(&resp_headers));
                tokio::time::sleep(Duration::from_millis(delay)).await;
                attempt += 1;
            }
            Err(err) => {
                if attempt == MAX_RETRIES {
                    return Err(AIFailureError::new(
                        AIFailureCategory::AiFailed,
                        format!("AI 请求失败: {err}"),
                    ));
                }
                let delay = retry_delay_ms(attempt, None);
                tokio::time::sleep(Duration::from_millis(delay)).await;
                attempt += 1;
            }
        }
    };

    if stream_enabled {
        let text = read_completion_stream(response).await?;
        return Ok(Some(text));
    }

    let raw_text = response
        .text()
        .await
        .map_err(|e| AIFailureError::new(AIFailureCategory::AiFailed, format!("AI 响应读取失败: {e}")))?;
    let completion = parse_chat_response(&raw_text)?;
    let msg = completion
        .get("choices")
        .and_then(|c| c.as_array())
        .and_then(|arr| arr.first())
        .and_then(|c0| c0.get("message"))
        .and_then(|m| m.as_object());
    if msg.and_then(|m| m.get("role")).and_then(|r| r.as_str()) != Some("assistant") {
        return Err(AIFailureError::new(
            AIFailureCategory::AiUpstreamError,
            "AI 消息 role 必须为 assistant",
        ));
    }
    match msg.and_then(|m| m.get("content")) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => Ok(Some(s.clone())),
        Some(_) => Err(AIFailureError::new(
            AIFailureCategory::AiUpstreamError,
            "AI 响应的 content 必须为字符串",
        )),
    }
}
