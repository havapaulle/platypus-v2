use crate::config::GetConfig;
use crate::providers::helpers::as_text;
use crate::providers::registry::{collect_configured_secrets, get_web_provider};
use crate::providers::WebProviderDescriptor;
use crate::safe_http::{
    extract_header_request_id, format_http_error, is_redirect_status, sanitize_request_id,
    sanitize_secret_text,
};
use crate::search::filter::{
    canonical_url, create_empty_stats, drop_stat, format_display_url, reject_row,
    sanitize_hit_fields,
};
use crate::search::origin::resolve_origin_response_max_bytes;
use crate::search::patch::{PatchMergeOptions, cli_args_to_json};
use crate::search::types::{
    AuditTime, FailureKind, FailureVO, NormalizedHitVO, OutcomeVO, PlanResult, PlanningIssueKind,
    PreflightError, ProviderPlan, RawResponseVO, ResponseError, ResponseFormat, SearchRequestDTO,
    Selection, SkipReason, SkipVO, VoteVO, WebId,
};
use futures_util::StreamExt;
use serde_json::{Map, Value, json};
use std::collections::HashMap;
use std::time::{Duration, Instant};
use url::Url;

const MAX_REASON_CHARS: usize = 160;

fn sanitize_reason(raw: &str, secrets: &[String]) -> Option<String> {
    let redacted = sanitize_secret_text(raw, secrets);
    let no_ctrl: String = redacted
        .chars()
        .map(|c| {
            let cp = c as u32;
            if cp <= 0x1F || cp == 0x7F {
                ' '
            } else {
                c
            }
        })
        .collect();
    let collapsed = no_ctrl.split_whitespace().collect::<Vec<_>>().join(" ");
    if collapsed.is_empty() {
        return None;
    }
    let chars: Vec<char> = collapsed.chars().collect();
    if chars.len() > MAX_REASON_CHARS {
        let prefix: String = chars.into_iter().take(MAX_REASON_CHARS).collect();
        Some(format!("{prefix}…"))
    } else {
        Some(collapsed)
    }
}

fn audit_time_to_value(time: &AuditTime) -> Value {
    match time {
        AuditTime::Null => Value::Null,
        AuditTime::Local(s) => Value::String(s.clone()),
        AuditTime::Map(m) => {
            let mut obj = Map::new();
            for (k, v) in m {
                obj.insert(k.clone(), v.clone());
            }
            Value::Object(obj)
        }
    }
}

async fn read_bounded_response_text(
    response: reqwest::Response,
    max_bytes: usize,
) -> (String, bool) {
    let mut stream = response.bytes_stream();
    let mut buf: Vec<u8> = Vec::new();
    let mut truncated = false;
    let limit = max_bytes.saturating_add(1);
    while let Some(chunk_res) = stream.next().await {
        let Ok(chunk) = chunk_res else {
            break;
        };
        if chunk.is_empty() {
            continue;
        }
        if buf.len() + chunk.len() > limit {
            let remaining = limit.saturating_sub(buf.len());
            buf.extend_from_slice(&chunk[..remaining]);
            truncated = true;
            break;
        }
        buf.extend_from_slice(&chunk);
    }
    (String::from_utf8_lossy(&buf).into_owned(), truncated)
}

fn try_parse_json(text: &str) -> Value {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return Value::String(String::new());
    }
    serde_json::from_str::<Value>(trimmed).unwrap_or_else(|_| Value::String(text.to_string()))
}

pub struct ReadySearch {
    pub provider: WebId,
    descriptor: &'static WebProviderDescriptor,
    plan: ProviderPlan,
    secrets: Vec<String>,
    timeout_ms: u64,
}

impl ReadySearch {
    pub async fn execute(self, client: &reqwest::Client, get_config: &GetConfig) -> OutcomeVO {
        let name = self.descriptor.name;
        let adapter = self.descriptor.adapter;
        let caps = adapter.capabilities();
        let always_include_req_id = caps.request_id == "alwaysSafe";

        let mut stats = create_empty_stats(
            self.plan.coefficient,
            audit_time_to_value(&self.plan.time),
        );
        stats.requested = self.plan.count;
        let start = Instant::now();

        let make_failure = |stats: &mut crate::search::types::Stats,
                            kind: FailureKind,
                            reason: String,
                            origin_payload: Option<Value>|
         -> OutcomeVO {
            stats.elapsed_ms = start.elapsed().as_millis() as u64;
            let payload = origin_payload.unwrap_or_else(|| {
                json!({
                    "provider": name.as_str(),
                    "http_status": stats.http_status,
                    "error_kind": kind,
                    "reason": reason,
                })
            });
            OutcomeVO::Failed {
                provider: name,
                failure: FailureVO {
                    provider: name,
                    kind,
                    http_status: stats.http_status,
                    reason,
                },
                stats: stats.clone(),
                origin_payload: Some(payload),
            }
        };

        let built = match adapter.build_request(&self.plan, get_config) {
            Ok(b) => b,
            Err(msg) => {
                let detail = sanitize_reason(&msg, &self.secrets);
                let reason = match detail {
                    Some(d) => format!("request_error: {d}"),
                    None => "request_error".to_string(),
                };
                return make_failure(&mut stats, FailureKind::RequestError, reason, None);
            }
        };

        let timeout_dur = Duration::from_millis(self.timeout_ms);
        let mut req_builder = client.request(built.method, &built.url).headers(built.headers);
        if let Some(body_str) = built.body {
            req_builder = req_builder.body(body_str);
        }

        let fut_stats = &mut stats;
        let fut = async {
            let response = match req_builder.send().await {
                Ok(r) => r,
                Err(err) => {
                    if err.is_timeout() {
                        return make_failure(
                            fut_stats,
                            FailureKind::Timeout,
                            format!("timeout ({}ms)", self.timeout_ms),
                            None,
                        );
                    }
                    let mut is_conn_refused = false;
                    let mut source: Option<&(dyn std::error::Error + 'static)> = Some(&err);
                    while let Some(e) = source {
                        if let Some(io_err) = e.downcast_ref::<std::io::Error>() {
                            if io_err.kind() == std::io::ErrorKind::ConnectionRefused {
                                is_conn_refused = true;
                                break;
                            }
                        }
                        source = e.source();
                    }
                    let reason = if is_conn_refused {
                        "network_error: ECONNREFUSED".to_string()
                    } else {
                        "network_error".to_string()
                    };
                    return make_failure(fut_stats, FailureKind::NetworkError, reason, None);
                }
            };

            let status_code = response.status().as_u16();
            fut_stats.http_status = Some(status_code);
            let header_req_id = extract_header_request_id(response.headers(), &self.secrets);
            let content_type = response
                .headers()
                .get("content-type")
                .and_then(|v| v.to_str().ok())
                .map(str::to_string);
            let origin_max_bytes = resolve_origin_response_max_bytes(get_config);

            if status_code != 200 {
                let (error_text, body_truncated) =
                    read_bounded_response_text(response, origin_max_bytes).await;
                let parsed_body = if body_truncated {
                    Value::String(error_text)
                } else {
                    try_parse_json(&error_text)
                };
                let mut err_obj = Map::new();
                err_obj.insert("provider".to_string(), json!(name.as_str()));
                err_obj.insert("http_status".to_string(), json!(status_code));
                err_obj.insert("content_type".to_string(), json!(content_type));
                err_obj.insert("body".to_string(), parsed_body);
                if body_truncated {
                    err_obj.insert("_platypus_truncated".to_string(), json!(true));
                }
                let reason = if is_redirect_status(status_code) {
                    format_http_error(status_code, None, false)
                } else {
                    format_http_error(
                        status_code,
                        header_req_id.as_deref(),
                        always_include_req_id,
                    )
                };
                return make_failure(
                    fut_stats,
                    FailureKind::HttpError,
                    reason,
                    Some(Value::Object(err_obj)),
                );
            }

            let fail_from_response_error =
                |stats: &mut crate::search::types::Stats,
                 err: ResponseError,
                 origin_payload: Option<Value>|
                 -> OutcomeVO {
                    let req_id = sanitize_request_id(err.request_id.as_deref(), &self.secrets)
                        .or_else(|| header_req_id.clone());
                    let req_id_text = if always_include_req_id {
                        Some(req_id.unwrap_or_else(|| "unknown".to_string()))
                    } else {
                        req_id
                    };
                    if err.kind == FailureKind::UpstreamError {
                        let code_part = match err.code {
                            Some(c) => format!(" (code={c})"),
                            None => String::new(),
                        };
                        let base = format!("upstream_error{code_part}");
                        let reason = match req_id_text {
                            Some(r) => format!("{base}; request_id={r}"),
                            None => base,
                        };
                        return make_failure(stats, FailureKind::UpstreamError, reason, origin_payload);
                    }
                    let detail = err
                        .detail
                        .as_deref()
                        .and_then(|d| sanitize_reason(d, &self.secrets));
                    let base = match detail {
                        Some(d) => format!("invalid_response: {d}"),
                        None => "invalid_response".to_string(),
                    };
                    let reason = match req_id_text {
                        Some(r) => format!("{base}; request_id={r}"),
                        None => base,
                    };
                    make_failure(stats, FailureKind::InvalidResponse, reason, origin_payload)
                };

            let body: Value = if adapter.has_custom_read_response() {
                match adapter
                    .read_response(response, header_req_id.clone(), &self.plan)
                    .await
                {
                    Ok(v) => v,
                    Err(e) => return fail_from_response_error(fut_stats, e, None),
                }
            } else if caps.response_format == ResponseFormat::Text {
                match response.text().await {
                    Ok(t) => Value::String(t),
                    Err(_) => {
                        let reason = if always_include_req_id {
                            format!(
                                "invalid_response; request_id={}",
                                header_req_id.as_deref().unwrap_or("unknown")
                            )
                        } else if let Some(ref r) = header_req_id {
                            format!("invalid_response; request_id={r}")
                        } else {
                            "invalid_response".to_string()
                        };
                        return make_failure(fut_stats, FailureKind::InvalidResponse, reason, None);
                    }
                }
            } else {
                let raw_text = match response.text().await {
                    Ok(t) => t,
                    Err(_) => {
                        let reason = if always_include_req_id {
                            format!(
                                "invalid_json; request_id={}",
                                header_req_id.as_deref().unwrap_or("unknown")
                            )
                        } else if let Some(ref r) = header_req_id {
                            format!("invalid_json; request_id={r}")
                        } else {
                            "invalid_json".to_string()
                        };
                        return make_failure(fut_stats, FailureKind::InvalidJson, reason, None);
                    }
                };
                match serde_json::from_str::<Value>(&raw_text) {
                    Ok(v) => v,
                    Err(_) => {
                        let reason = if always_include_req_id {
                            format!(
                                "invalid_json; request_id={}",
                                header_req_id.as_deref().unwrap_or("unknown")
                            )
                        } else if let Some(ref r) = header_req_id {
                            format!("invalid_json; request_id={r}")
                        } else {
                            "invalid_json".to_string()
                        };
                        return make_failure(
                            fut_stats,
                            FailureKind::InvalidJson,
                            reason,
                            Some(json!({
                                "provider": name.as_str(),
                                "http_status": status_code,
                                "content_type": content_type,
                                "error_kind": "invalid_json",
                                "body": raw_text,
                            })),
                        );
                    }
                }
            };

            let raw_response = RawResponseVO {
                status: status_code,
                safe_request_id: header_req_id.clone(),
                content_type,
                body,
            };

            let build_failure_origin = || -> Option<Value> {
                if caps.response_format == ResponseFormat::Text
                    && !adapter.has_custom_origin_payload()
                {
                    return None;
                }
                if adapter.has_custom_origin_payload() {
                    if let Some(extracted) =
                        adapter.extract_origin_payload(&raw_response, &self.plan)
                    {
                        return Some(extracted);
                    }
                }
                Some(raw_response.body.clone())
            };

            let list = match adapter.extract_rows(&raw_response, &self.plan) {
                Ok(rows) => rows,
                Err(e) => return fail_from_response_error(fut_stats, e, build_failure_origin()),
            };

            fut_stats.received = list.len();
            let mut votes_map: HashMap<String, VoteVO> = HashMap::new();
            let mut vote_order: Vec<String> = Vec::new();
            let empty_map = Map::new();

            for (index, item) in list.iter().enumerate() {
                let row = item.as_object().unwrap_or(&empty_map);
                let url_str = as_text(row.get("url"));
                let parsed_url = Url::parse(&url_str).ok();
                let valid_url = parsed_url.filter(|u| {
                    (u.scheme() == "https" || u.scheme() == "http")
                        && u.username().is_empty()
                        && u.password().is_none()
                        && !u.host_str().unwrap_or("").trim_end_matches('.').is_empty()
                });
                let Some(url) = valid_url else {
                    drop_stat(fut_stats, "invalid_url");
                    continue;
                };
                let host = url
                    .host_str()
                    .unwrap_or("")
                    .trim_end_matches('.')
                    .to_string();
                let hit_fields =
                    sanitize_hit_fields(adapter.map_hit(row, self.plan.filters.snippet_max_chars));
                if let Some(reason) =
                    reject_row(&self.plan.filters, self.plan.date_check, &url, &host, &hit_fields)
                {
                    drop_stat(fut_stats, reason);
                    continue;
                }
                let key = canonical_url(&url);
                if votes_map.contains_key(&key) {
                    fut_stats.duplicates += 1;
                    continue;
                }
                let source_rank = index + 1;
                vote_order.push(key.clone());
                votes_map.insert(
                    key.clone(),
                    VoteVO {
                        canonical_url: key,
                        host,
                        hit: NormalizedHitVO {
                            url: format_display_url(&url),
                            title: hit_fields.title,
                            snippet: hit_fields.snippet,
                            truncated: hit_fields.truncated,
                            published_at: hit_fields.published_at,
                        },
                        provider: name,
                        source_rank,
                        contribution: self.plan.coefficient / (60.0 + source_rank as f64),
                    },
                );
            }

            if !list.is_empty()
                && fut_stats.dropped_by_reason.get("invalid_url").copied() == Some(list.len())
            {
                return fail_from_response_error(
                    fut_stats,
                    ResponseError::invalid("all result URLs invalid", header_req_id.clone()),
                    build_failure_origin(),
                );
            }

            fut_stats.accepted = votes_map.len();
            fut_stats.elapsed_ms = start.elapsed().as_millis() as u64;
            let votes: Vec<VoteVO> = vote_order
                .into_iter()
                .filter_map(|k| votes_map.remove(&k))
                .collect();

            let origin_payload = if adapter.has_custom_origin_payload() {
                adapter.extract_origin_payload(&raw_response, &self.plan)
            } else if caps.response_format == ResponseFormat::Text {
                None
            } else {
                Some(raw_response.body)
            };

            OutcomeVO::Ok {
                provider: name,
                votes,
                stats: fut_stats.clone(),
                origin_payload,
            }
        };

        match tokio::time::timeout(timeout_dur, fut).await {
            Ok(outcome) => outcome,
            Err(_) => {
                // Preserve already-received http_status (e.g. HTTP 200 header followed by body-read timeout)
                let reason = format!("timeout ({}ms)", self.timeout_ms);
                make_failure(&mut stats, FailureKind::Timeout, reason, None)
            }
        }
    }
}

pub enum PlannedEntry {
    Ready(ReadySearch),
    Skipped(OutcomeVO),
}

pub fn prepare_batch(
    req: &SearchRequestDTO,
    get_config: &GetConfig,
) -> Result<Vec<PlannedEntry>, PreflightError> {
    let secrets = collect_configured_secrets(get_config);
    let mut entries = Vec::new();
    let empty_tokens = Vec::new();
    let tokens = req.extension.as_deref().unwrap_or(&empty_tokens);

    for name in req.selection.names() {
        let desc = get_web_provider(name);
        let registered_flags: std::collections::HashSet<&str> =
            desc.options.iter().map(|s| s.flag).collect();
        let (registered_tokens, unregistered_tokens): (Vec<_>, Vec<_>) = tokens
            .iter()
            .cloned()
            .partition(|tok| registered_flags.contains(tok.path.as_str()));

        let extra = desc.adapter.decode(
            &registered_tokens,
            desc.options,
            desc.protected_paths,
            name.as_str(),
        )?;
        let generated_cli_patch = if !unregistered_tokens.is_empty() {
            Some(cli_args_to_json(&unregistered_tokens, desc.protected_paths)?)
        } else {
            None
        };
        let effective_patch_value = match (req.patch.as_ref(), generated_cli_patch.as_ref()) {
            (Some(p), None) => Some(&p.value),
            (None, Some(cli_p)) => Some(cli_p),
            (None, None) => None,
            (Some(_), Some(_)) => {
                return Err(PreflightError(
                    "--extra-json / --extra-json-file 与渠道专属参数互斥".to_string(),
                ));
            }
        };
        let patch_opts = effective_patch_value.map(|val| PatchMergeOptions {
            patch: val,
            protected_paths: desc.protected_paths,
            scalar_only: desc.adapter.patch_scalar_only(),
        });
        let coefficient = match &req.selection {
            Selection::Fusion { coefficients, .. } => *coefficients.get(&name).unwrap_or(&1.0),
            Selection::Single { .. } => 1.0,
        };
        let configured = desc.required_config.iter().all(|env_name| {
            get_config(env_name)
                .map(|v| !v.trim().is_empty())
                .unwrap_or(false)
        });

        let plan_result = desc
            .adapter
            .plan(&req.common, &extra, coefficient, patch_opts.as_ref())?;
        match plan_result {
            PlanResult::NotReady(issue) => {
                if issue.kind == PlanningIssueKind::Input
                    || matches!(req.selection, Selection::Single { .. })
                {
                    return Err(PreflightError(issue.reason));
                }
                let skip_reason = if !configured {
                    SkipReason::NotConfigured
                } else {
                    issue.skip_reason.unwrap_or(SkipReason::PlanFailed)
                };
                entries.push(PlannedEntry::Skipped(OutcomeVO::Skipped {
                    provider: name,
                    skip: SkipVO {
                        provider: name,
                        reason: skip_reason,
                    },
                    stats: create_empty_stats(coefficient, Value::Null),
                }));
            }
            PlanResult::Ready(plan) => {
                if !configured {
                    entries.push(PlannedEntry::Skipped(OutcomeVO::Skipped {
                        provider: name,
                        skip: SkipVO {
                            provider: name,
                            reason: SkipReason::NotConfigured,
                        },
                        stats: create_empty_stats(coefficient, audit_time_to_value(&plan.time)),
                    }));
                } else {
                    entries.push(PlannedEntry::Ready(ReadySearch {
                        provider: name,
                        descriptor: desc,
                        plan,
                        secrets: secrets.clone(),
                        timeout_ms: req.provider_timeout_ms,
                    }));
                }
            }
        }
    }

    Ok(entries)
}
