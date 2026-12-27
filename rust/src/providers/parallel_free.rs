use crate::config::GetConfig;
use crate::providers::helpers::{as_text, build_headers, endpoint_url};
use crate::providers::{BuiltRequest, WebAdapter, WebProviderDescriptor};
use crate::safe_http::safe_request_id;
use crate::search::filter::{compute_candidate_count, display, truncate_snippet};
use crate::search::patch::PatchMergeOptions;
use crate::search::schema::merge_provider_params;
use crate::search::types::{
    AuditTime, Capabilities, CommonDTO, DateCheckMode, HitFields, JsonObject, OptionKind,
    OptionSpec, PlanResult, PreflightError, ProviderPlan, ProviderTier, RawResponseVO,
    ResponseError, ResponseFormat, WebId,
};
use async_trait::async_trait;
use futures_util::StreamExt;
use serde_json::{Map, Value, json};

static OPTIONS: &[OptionSpec] = &[
    OptionSpec {
        flag: "objective",
        path: &["objective"],
        kind: OptionKind::Text,
        many: false,
        switch: false,
        choices: None,
        min: None,
        max: None,
        max_items: None,
        max_length: None,
        pattern: None,
        pattern_hint: None,
        excludes: None,
        help: "自然语言检索目标描述（默认与 --search 相同）",
        default_hint: None,
    },
    OptionSpec {
        flag: "client_model",
        path: &["client_model"],
        kind: OptionKind::Text,
        many: false,
        switch: false,
        choices: None,
        min: None,
        max: None,
        max_items: None,
        max_length: Some(100),
        pattern: None,
        pattern_hint: None,
        excludes: None,
        help: "可选调用方模型标识",
        default_hint: None,
    },
];

static PROTECTED_PATHS: &[&str] = &["search_queries"];
const MCP_REQUEST_ID: i64 = 1;

fn is_matching_rpc_terminal(value: &Value, expected_id: i64) -> bool {
    let Some(obj) = value.as_object() else {
        return false;
    };
    if obj.get("jsonrpc").and_then(|v| v.as_str()) != Some("2.0") {
        return false;
    }
    if obj.get("id").and_then(|v| v.as_i64()) != Some(expected_id) {
        return false;
    }
    if obj.contains_key("method") {
        return false;
    }
    let has_error = obj.get("error").is_some_and(|v| !v.is_null());
    let has_result = obj.contains_key("result");
    has_error || has_result
}

fn parse_matching_rpc_payload(payload: &str, expected_id: i64) -> Option<Value> {
    let trimmed = payload.trim();
    if trimmed.is_empty() || trimmed == "[DONE]" {
        return None;
    }
    let parsed: Value = serde_json::from_str(trimmed).ok()?;
    if is_matching_rpc_terminal(&parsed, expected_id) {
        Some(parsed)
    } else {
        None
    }
}

struct SseRpcMatcher {
    expected_id: i64,
    data_lines: Vec<String>,
}

impl SseRpcMatcher {
    fn new(expected_id: i64) -> Self {
        Self {
            expected_id,
            data_lines: Vec::new(),
        }
    }

    fn consume_line(&mut self, line: &str) -> Option<Value> {
        if line.is_empty() {
            if !self.data_lines.is_empty() {
                let joined = self.data_lines.join("\n");
                self.data_lines.clear();
                return parse_matching_rpc_payload(&joined, self.expected_id);
            }
            return None;
        }
        if line.starts_with(':') {
            return None;
        }
        let (field, rest) = match line.find(':') {
            Some(idx) => (&line[..idx], &line[idx + 1..]),
            None => (line, ""),
        };
        if field != "data" {
            return None;
        }
        let value = rest.strip_prefix(' ').unwrap_or(rest);
        self.data_lines.push(value.to_string());
        None
    }
}

fn parse_mcp_sse_text(text: &str, expected_id: i64) -> Option<Value> {
    let mut matcher = SseRpcMatcher::new(expected_id);
    let bytes = text.as_bytes();
    let mut start = 0;
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'\r' || bytes[i] == b'\n' {
            let line = &text[start..i];
            if let Some(matched) = matcher.consume_line(line) {
                return Some(matched);
            }
            if bytes[i] == b'\r' && bytes.get(i + 1) == Some(&b'\n') {
                i += 1;
            }
            start = i + 1;
        }
        i += 1;
    }
    if start < bytes.len() {
        if let Some(matched) = matcher.consume_line(&text[start..]) {
            return Some(matched);
        }
    }
    None
}

fn parse_mcp_fallback_text(text: &str, expected_id: i64) -> Option<Value> {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return None;
    }
    if trimmed.starts_with('{') {
        return parse_matching_rpc_payload(trimmed, expected_id);
    }
    parse_mcp_sse_text(text, expected_id)
}

fn is_explicit_tool_error(payload: &JsonObject) -> bool {
    if matches!(
        payload.get("type").and_then(|v| v.as_str()),
        Some("error")
    ) || matches!(
        payload.get("status").and_then(|v| v.as_str()),
        Some("error")
    ) || payload.get("ok").and_then(|v| v.as_bool()) == Some(false)
    {
        return true;
    }
    if payload.get("isError").and_then(|v| v.as_bool()) == Some(true)
        || payload.get("is_error").and_then(|v| v.as_bool()) == Some(true)
    {
        return true;
    }
    if let Some(err) = payload.get("error") {
        if !err.is_null() && err != &Value::Bool(false) && err != &Value::String(String::new()) {
            return true;
        }
    }
    false
}

fn extract_mcp_tool_results(
    payload: &JsonObject,
    fallback_req_id: Option<&str>,
) -> Result<Option<Vec<Value>>, ResponseError> {
    let req_id = safe_request_id(payload.get("search_id").and_then(|v| v.as_str()))
        .or_else(|| fallback_req_id.map(str::to_string));
    if is_explicit_tool_error(payload) {
        return Err(ResponseError::upstream(None, req_id));
    }
    if let Some(arr) = payload.get("results").and_then(|v| v.as_array()) {
        return Ok(Some(arr.clone()));
    }
    Ok(None)
}

struct ParallelFreeAdapter;

#[async_trait]
impl WebAdapter for ParallelFreeAdapter {
    fn capabilities(&self) -> Capabilities {
        Capabilities {
            coefficient: 0.8,
            transport: "POST",
            count: "local",
            dates: "local",
            include: "siteQuery",
            exclude: "local",
            path_push: false,
            response_kinds: &["mcp_web_search"],
            request_id: "safe",
            response_format: ResponseFormat::Text,
        }
    }

    fn plan(
        &self,
        common: &CommonDTO,
        extra: &JsonObject,
        coefficient: f64,
        patch: Option<&PatchMergeOptions<'_>>,
    ) -> Result<PlanResult, PreflightError> {
        let has_dates = common.dates.lower.is_some() || common.dates.upper.is_some();
        let count = compute_candidate_count(common, has_dates);

        let domains: Vec<String> = match &common.domains.site {
            Some(s) => vec![s.host.clone()],
            None => common.domains.include.clone(),
        };
        let search_queries: Vec<String> = if (1..=3).contains(&domains.len()) {
            domains
                .iter()
                .map(|d| format!("{} site:{d}", common.query))
                .collect()
        } else {
            vec![common.query.clone()]
        };

        let mut defaults = Map::new();
        defaults.insert("objective".to_string(), json!(common.query));
        let mut generated = Map::new();
        generated.insert("search_queries".to_string(), json!(search_queries));

        let params = merge_provider_params(OPTIONS, &defaults, &generated, extra, patch)?;
        Ok(PlanResult::Ready(ProviderPlan {
            provider: WebId::ParallelFree,
            params,
            count,
            coefficient,
            time: if has_dates {
                AuditTime::Local("local".to_string())
            } else {
                AuditTime::empty_map()
            },
            date_check: if has_dates {
                DateCheckMode::CalendarDay
            } else {
                DateCheckMode::None
            },
            filters: common.clone(),
            response_kind: "mcp_web_search".to_string(),
        }))
    }

    fn build_request(
        &self,
        plan: &ProviderPlan,
        get_config: &GetConfig,
    ) -> Result<BuiltRequest, String> {
        let url = endpoint_url(
            get_config("PLATYPUS_PARALLEL_FREE_BASE_URL"),
            "https://mcp.parallel.ai",
            "/mcp",
        )?;
        let rpc_payload = json!({
            "jsonrpc": "2.0",
            "id": MCP_REQUEST_ID,
            "method": "tools/call",
            "params": {
                "name": "web_search",
                "arguments": plan.params,
            }
        });
        let headers = build_headers(
            &[
                ("Content-Type", "application/json".to_string()),
                ("Accept", "application/json, text/event-stream".to_string()),
            ],
            "PLATYPUS_PARALLEL_FREE",
        )?;
        Ok(BuiltRequest {
            method: reqwest::Method::POST,
            url,
            headers,
            body: Some(rpc_payload.to_string()),
        })
    }

    fn has_custom_read_response(&self) -> bool {
        true
    }

    async fn read_response(
        &self,
        response: reqwest::Response,
        safe_req_id: Option<String>,
        _plan: &ProviderPlan,
    ) -> Result<Value, ResponseError> {
        let content_type = response
            .headers()
            .get("content-type")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_ascii_lowercase();

        if content_type.contains("text/event-stream") {
            let mut stream = response.bytes_stream();
            let mut matcher = SseRpcMatcher::new(MCP_REQUEST_ID);
            let mut raw_buf: Vec<u8> = Vec::new();
            let mut skip_leading_lf = false;

            while let Some(chunk_res) = stream.next().await {
                let chunk = chunk_res.map_err(|_| {
                    ResponseError::invalid("MCP SSE stream read error", safe_req_id.clone())
                })?;
                if chunk.is_empty() {
                    continue;
                }
                let slice = if skip_leading_lf {
                    skip_leading_lf = false;
                    if chunk[0] == b'\n' {
                        &chunk[1..]
                    } else {
                        &chunk[..]
                    }
                } else {
                    &chunk[..]
                };
                raw_buf.extend_from_slice(slice);

                let mut start = 0;
                let mut i = 0;
                while i < raw_buf.len() {
                    if raw_buf[i] == b'\r' || raw_buf[i] == b'\n' {
                        let line = String::from_utf8_lossy(&raw_buf[start..i]).into_owned();
                        if let Some(matched) = matcher.consume_line(&line) {
                            // Drop stream immediately on terminal JSON-RPC response
                            return Ok(matched);
                        }
                        if raw_buf[i] == b'\r' {
                            if i + 1 < raw_buf.len() {
                                if raw_buf[i + 1] == b'\n' {
                                    i += 1;
                                }
                            } else {
                                skip_leading_lf = true;
                            }
                        }
                        start = i + 1;
                    }
                    i += 1;
                }
                if start > 0 {
                    raw_buf.drain(..start);
                }
            }
            if !raw_buf.is_empty() {
                let line = String::from_utf8_lossy(&raw_buf).into_owned();
                if let Some(matched) = matcher.consume_line(&line) {
                    return Ok(matched);
                }
            }
            return Err(ResponseError::invalid(
                "missing matching MCP response",
                safe_req_id,
            ));
        }

        let text = response
            .text()
            .await
            .map_err(|_| ResponseError::invalid("failed to read MCP response", safe_req_id.clone()))?;
        let trimmed = text.trim();
        if trimmed.is_empty() {
            return Err(ResponseError::invalid(
                "empty MCP response payload",
                safe_req_id,
            ));
        }
        let message = if content_type.contains("application/json") || content_type.contains("+json")
        {
            parse_matching_rpc_payload(trimmed, MCP_REQUEST_ID)
        } else {
            parse_mcp_fallback_text(&text, MCP_REQUEST_ID)
        };
        message.ok_or_else(|| ResponseError::invalid("invalid MCP response payload", safe_req_id))
    }

    fn extract_rows(
        &self,
        raw: &RawResponseVO,
        _plan: &ProviderPlan,
    ) -> Result<Vec<Value>, ResponseError> {
        let rpc_owned: Value;
        let rpc = match &raw.body {
            Value::String(s) => {
                rpc_owned = parse_mcp_fallback_text(s, MCP_REQUEST_ID).ok_or_else(|| {
                    ResponseError::invalid("invalid MCP response payload", raw.safe_request_id.clone())
                })?;
                &rpc_owned
            }
            v if is_matching_rpc_terminal(v, MCP_REQUEST_ID) => v,
            _ => {
                return Err(ResponseError::invalid(
                    "invalid MCP response payload",
                    raw.safe_request_id.clone(),
                ));
            }
        };
        let rpc_obj = rpc.as_object().unwrap();
        if let Some(err) = rpc_obj.get("error") {
            if !err.is_null() {
                let code = err.as_object().and_then(|o| o.get("code")).and_then(|v| v.as_i64());
                return Err(ResponseError::upstream(code, raw.safe_request_id.clone()));
            }
        }
        let Some(result) = rpc_obj.get("result").and_then(|v| v.as_object()) else {
            return Err(ResponseError::invalid(
                "invalid MCP result payload",
                raw.safe_request_id.clone(),
            ));
        };
        if result.get("isError").and_then(|v| v.as_bool()) == Some(true) {
            return Err(ResponseError::upstream(None, raw.safe_request_id.clone()));
        }

        let mut payloads: Vec<JsonObject> = Vec::new();
        if let Some(sc) = result.get("structuredContent").and_then(|v| v.as_object()) {
            payloads.push(sc.clone());
        }
        if let Some(content) = result.get("content").and_then(|v| v.as_array()) {
            for item in content {
                let Some(entry) = item.as_object() else {
                    continue;
                };
                if is_explicit_tool_error(entry) {
                    payloads.push(entry.clone());
                    continue;
                }
                let text = entry
                    .get("text")
                    .and_then(|v| v.as_str())
                    .map(str::trim)
                    .unwrap_or("");
                if text.is_empty() {
                    continue;
                }
                if let Ok(Value::Object(parsed_obj)) = serde_json::from_str::<Value>(text) {
                    payloads.push(parsed_obj);
                }
            }
        }

        let mut resolved: Option<Vec<Value>> = None;
        for payload in &payloads {
            let extracted = extract_mcp_tool_results(payload, raw.safe_request_id.as_deref())?;
            if resolved.is_none() {
                resolved = extracted;
            }
        }
        resolved.ok_or_else(|| {
            ResponseError::invalid("missing MCP results array", raw.safe_request_id.clone())
        })
    }

    fn has_custom_origin_payload(&self) -> bool {
        true
    }

    fn extract_origin_payload(&self, raw: &RawResponseVO, _plan: &ProviderPlan) -> Option<Value> {
        let rpc_owned: Value;
        let rpc = match &raw.body {
            Value::String(s) => {
                rpc_owned = parse_mcp_fallback_text(s, MCP_REQUEST_ID)?;
                &rpc_owned
            }
            v if is_matching_rpc_terminal(v, MCP_REQUEST_ID) => v,
            other => return Some(other.clone()),
        };
        let rpc_obj = rpc.as_object()?;
        if rpc_obj.get("error").is_some_and(|v| !v.is_null()) {
            return Some(rpc.clone());
        }
        let Some(result) = rpc_obj.get("result").and_then(|v| v.as_object()) else {
            return Some(rpc.clone());
        };
        if let Some(sc) = result.get("structuredContent") {
            if sc.is_object() {
                return Some(sc.clone());
            }
        }
        if let Some(content) = result.get("content").and_then(|v| v.as_array()) {
            for item in content {
                let text = item
                    .as_object()
                    .and_then(|o| o.get("text"))
                    .and_then(|v| v.as_str())
                    .map(str::trim)
                    .unwrap_or("");
                if text.is_empty() {
                    continue;
                }
                if let Ok(parsed) = serde_json::from_str::<Value>(text) {
                    if parsed.is_object() {
                        return Some(parsed);
                    }
                }
            }
        }
        Some(Value::Object(result.clone()))
    }

    fn map_hit(&self, row: &JsonObject, max_chars: usize) -> HitFields {
        let excerpts = row
            .get("excerpts")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .map(|x| as_text(Some(x)))
                    .filter(|s| !s.is_empty())
                    .collect::<Vec<_>>()
                    .join("\n\n")
            })
            .unwrap_or_default();
        let raw_snippet = if !excerpts.is_empty() {
            excerpts
        } else {
            as_text(row.get("snippet"))
        };
        let (snippet, truncated) = truncate_snippet(&raw_snippet, max_chars);
        let title_str = display(&as_text(row.get("title")));
        let pub_str = as_text(row.get("publish_date"));
        HitFields {
            title: if title_str.is_empty() { None } else { Some(title_str) },
            snippet,
            truncated,
            published_at: if pub_str.is_empty() { None } else { Some(pub_str) },
        }
    }
}

static ADAPTER: ParallelFreeAdapter = ParallelFreeAdapter;

pub static DESCRIPTOR: WebProviderDescriptor = WebProviderDescriptor {
    name: WebId::ParallelFree,
    tier: ProviderTier::C,
    supports_unified_dto: true,
    fusion_order: 11,
    required_config: &[],
    options: OPTIONS,
    protected_paths: PROTECTED_PATHS,
    summary: "Parallel Free MCP Web Search (POST /mcp)",
    platypus_provider_description: "C 档免费兜底免 Key（默认 RRF 0.8，完全免费/无需配置 API Key）。走 Parallel 托管免 Key MCP HTTP 端点（https://mcp.parallel.ai/mcp），与付费 parallel 为两个独立渠道（all 模式分别计票）。优势：零配置开箱可用，实测 8/8 成功、摘要均长约 828 字、长摘录信息密度高，支持 site: 裸域名下推与本地日期复核。劣势：匿名限流较严格且固定 fast 档，依赖厂商免费策略，无法原生下推排除域名或日期范围。",
    adapter: &ADAPTER,
};
