use crate::config::GetConfig;
use crate::providers::helpers::{
    as_object, as_text, build_get_url, build_headers, endpoint_url, extract_visible_text,
    find_first_active_element, get_element_raw_text, get_element_tokens, is_html_element,
    normalize_html_text, strip_html_tags, walk_active_elements,
};
use crate::providers::{BuiltRequest, WebAdapter, WebProviderDescriptor};
use crate::search::filter::{compute_candidate_count, truncate_snippet};
use crate::search::patch::PatchMergeOptions;
use crate::search::schema::merge_provider_params;
use crate::search::types::{
    AuditTime, Capabilities, CommonDTO, DateCheckMode, HitFields, JsonObject, OptionKind,
    OptionSpec, PlanResult, PreflightError, ProviderPlan, ProviderTier, RawResponseVO,
    ResponseError, ResponseFormat, WebId,
};
use chrono::DateTime;
use regex::Regex;
use scraper::{ElementRef, Html, Node};
use serde_json::{Map, Value, json};
use std::sync::OnceLock;
use url::Url;

static OPTIONS: &[OptionSpec] = &[OptionSpec {
    flag: "page",
    path: &["page"],
    kind: OptionKind::Int,
    many: false,
    switch: false,
    choices: None,
    min: Some(1.0),
    max: Some(10.0),
    max_items: None,
    max_length: None,
    pattern: None,
    pattern_hint: None,
    excludes: None,
    help: "分页页码 (1-10)",
    default_hint: None,
}];

static PROTECTED_PATHS: &[&str] = &["q"];
const QUARK_BASE_URL: &str = "https://quark.sm.cn/s";

const QUARK_BLOCKED_TAGS: &[&str] = &["div", "form", "iframe", "section", "main"];
const QUARK_BLOCKED_CLASS_TOKENS: &[&str] = &[
    "captcha",
    "captcha-box",
    "captcha-container",
    "punish",
    "baxia-dialog",
    "baxia-punish",
    "nc_1_wrapper",
    "nc_wrapper",
    "waf-nc",
];

const EXECUTABLE_JS_SCRIPT_TYPES: &[&str] = &[
    "",
    "module",
    "application/ecmascript",
    "application/javascript",
    "application/x-ecmascript",
    "application/x-javascript",
    "text/ecmascript",
    "text/javascript",
    "text/javascript1.0",
    "text/javascript1.1",
    "text/javascript1.2",
    "text/javascript1.3",
    "text/javascript1.4",
    "text/javascript1.5",
    "text/jscript",
    "text/livescript",
    "text/x-ecmascript",
    "text/x-javascript",
];

fn contains_ident_token(value: &str, tokens: &[&str]) -> bool {
    let lower = value.to_ascii_lowercase();
    for tok in tokens {
        let mut search_from = 0;
        while let Some(pos) = lower[search_from..].find(tok) {
            let abs_start = search_from + pos;
            let abs_end = abs_start + tok.len();
            let before_ok = abs_start == 0
                || !matches!(
                    lower.as_bytes()[abs_start - 1],
                    b'a'..=b'z' | b'0'..=b'9' | b'_' | b'-'
                );
            let after_ok = abs_end == lower.len()
                || !matches!(
                    lower.as_bytes()[abs_end],
                    b'a'..=b'z' | b'0'..=b'9' | b'_' | b'-'
                );
            if before_ok && after_ok {
                return true;
            }
            search_from = abs_start + 1;
        }
    }
    false
}

fn is_quark_blocked_form_action(raw: &str) -> bool {
    let action = raw.trim();
    if action.is_empty() {
        return false;
    }
    let Ok(base) = Url::parse(QUARK_BASE_URL) else {
        return false;
    };
    let Ok(parsed) = base.join(action) else {
        return false;
    };
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return false;
    }
    let path_lower = parsed.path().to_ascii_lowercase();
    if path_lower.contains("_____tmd_____/punish")
        || path_lower.contains("captcha")
        || path_lower.contains("punish")
        || path_lower.contains("challenge")
    {
        return true;
    }
    parsed
        .query_pairs()
        .any(|(k, v)| k == "x5secdata" && !v.trim().is_empty())
}

fn is_quark_blocked_src(raw: &str) -> bool {
    let src = raw.trim();
    if src.is_empty() {
        return false;
    }
    let Ok(base) = Url::parse(QUARK_BASE_URL) else {
        return false;
    };
    let Ok(parsed) = base.join(src) else {
        return false;
    };
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return false;
    }
    let path_lower = parsed.path().to_ascii_lowercase();
    if path_lower.contains("_____tmd_____/punish")
        || path_lower.contains("nocaptcha")
        || path_lower.contains("baxia-punish")
    {
        return true;
    }
    parsed
        .query_pairs()
        .any(|(k, v)| k == "x5secdata" && !v.trim().is_empty())
}

fn has_quark_dom_blocked(doc: &Html) -> bool {
    for el in walk_active_elements(doc.root_element()) {
        let tag = el.value().name();
        if tag == "script" {
            if el.value().attr("src").is_some_and(is_quark_blocked_src) {
                return true;
            }
            continue;
        }
        if QUARK_BLOCKED_TAGS.contains(&tag) {
            if get_element_tokens(el, "class")
                .iter()
                .any(|c| QUARK_BLOCKED_CLASS_TOKENS.contains(&c.as_str()))
            {
                return true;
            }
            for attr in ["id", "name"] {
                if el
                    .value()
                    .attr(attr)
                    .is_some_and(|v| contains_ident_token(v, QUARK_BLOCKED_CLASS_TOKENS))
                {
                    return true;
                }
            }
        }
        if tag == "form"
            && el
                .value()
                .attr("action")
                .is_some_and(is_quark_blocked_form_action)
        {
            return true;
        }
        if tag == "iframe" && el.value().attr("src").is_some_and(is_quark_blocked_src) {
            return true;
        }
    }
    false
}

fn has_quark_interstitial_title(doc: &Html) -> bool {
    static TITLE_RE: OnceLock<Regex> = OnceLock::new();
    let re = TITLE_RE.get_or_init(|| {
        Regex::new(r"(?i)^(?:安全验证|人机验证|滑动验证|访问验证|Captcha|Security Verification)$")
            .unwrap()
    });
    find_first_active_element(doc.root_element(), "title", |_| true)
        .is_some_and(|el| re.is_match(&normalize_html_text(&get_element_raw_text(el))))
}

/// Detect real Alibaba baxia / punish scripts while avoiding false positives on query-echo objects
/// like `const state = { query: "_____tmd_____/punish" }`.
fn is_quark_punish_script(body: &str) -> bool {
    static PRECHECK_RE: OnceLock<Regex> = OnceLock::new();
    let precheck = PRECHECK_RE.get_or_init(|| {
        Regex::new(r"(?i)_config_|_____tmd_____|x5secdata|rgv587_flag|captcha|punish|location")
            .unwrap()
    });
    if !precheck.is_match(body) {
        return false;
    }

    static COMMENT_RE: OnceLock<Regex> = OnceLock::new();
    if COMMENT_RE
        .get_or_init(|| Regex::new(r"(?i)(?://|/\*)\s*rgv587_flag\s*:").unwrap())
        .is_match(body)
    {
        return true;
    }

    // Detect `_config_` assignment or `Object.assign(_config_, ...)` with punish action/url/x5secdata
    static CONFIG_ASSIGN_RE: OnceLock<Regex> = OnceLock::new();
    if CONFIG_ASSIGN_RE
        .get_or_init(|| {
            Regex::new(r#"(?is)(?:_config_\s*(?:=|\.\w+\s*=)|Object\.assign\s*\(\s*(?:[\w$.]+\.)?_config_)[^;]{0,600}(?:["']?(?:action|type)["']?\s*:\s*["'](?:captcha|punish|deny)["']|_____tmd_____/punish|x5secdata)"#)
                .unwrap()
        })
        .is_match(body)
    {
        return true;
    }

    // Detect location redirect (`location.href = ...`, `location.replace(...)`, `location.assign(...)`)
    static LOC_REDIRECT_RE: OnceLock<Regex> = OnceLock::new();
    if LOC_REDIRECT_RE
        .get_or_init(|| {
            Regex::new(r#"(?is)(?:window\.|document\.|self\.|top\.|parent\.|globalThis\.)?location(?:\.href\s*=|\s*=|\.(?:replace|assign)\s*\()[^;\n]{0,300}(?:_____tmd_____/punish|x5secdata=)"#)
                .unwrap()
        })
        .is_match(body)
    {
        return true;
    }

    false
}

fn parse_unix_timestamp(value: Option<&Value>) -> Option<String> {
    let v = value?.as_f64()?;
    if !v.is_finite() || !(1.0..=4_102_444_800.0).contains(&v) {
        return None;
    }
    let millis = (v * 1000.0).round() as i64;
    let dt = DateTime::from_timestamp_millis(millis)?;
    Some(dt.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string())
}

fn is_external_http_url(raw: &str) -> bool {
    let Ok(parsed) = Url::parse(raw) else {
        return false;
    };
    if parsed.scheme() != "https" && parsed.scheme() != "http" {
        return false;
    }
    let host = parsed
        .host_str()
        .unwrap_or("")
        .trim_end_matches('.')
        .to_ascii_lowercase();
    !(host == "sm.cn"
        || host.ends_with(".sm.cn")
        || host == "quark.cn"
        || host.ends_with(".quark.cn"))
}

fn walk_active_nodes_for_quark(
    root: ElementRef<'_>,
    rows: &mut Vec<Value>,
    safe_req_id: Option<&str>,
) -> Result<(), ResponseError> {
    static PUNISH_COMMENT_RE: OnceLock<Regex> = OnceLock::new();
    let comment_re = PUNISH_COMMENT_RE.get_or_init(|| Regex::new(r"(?i)^\s*rgv587_flag\s*:").unwrap());

    fn visit(
        el: ElementRef<'_>,
        rows: &mut Vec<Value>,
        comment_re: &Regex,
        safe_req_id: Option<&str>,
    ) -> Result<(), ResponseError> {
        for child in el.children() {
            match child.value() {
                Node::Comment(c) => {
                    if comment_re.is_match(&c.comment) {
                        return Err(ResponseError::upstream_detail(
                            "blocked by anti-bot or captcha",
                            safe_req_id.map(str::to_string),
                        ));
                    }
                }
                Node::Element(_) => {
                    let Some(child_el) = ElementRef::wrap(child) else {
                        continue;
                    };
                    if !is_html_element(child_el) || child_el.value().name() == "template" {
                        continue;
                    }
                    if child_el.value().name() == "script" {
                        let media_type = child_el
                            .value()
                            .attr("type")
                            .and_then(|t| t.split(';').next())
                            .map(|s| s.trim().to_ascii_lowercase())
                            .unwrap_or_default();
                        let body = get_element_raw_text(child_el);
                        if media_type == "application/json" {
                            let content = body.trim();
                            if !content.is_empty() {
                                if let Ok(parsed) = serde_json::from_str::<Value>(content) {
                                    let initial = as_object(Some(&parsed))
                                        .and_then(|r| as_object(r.get("data")))
                                        .and_then(|d| as_object(d.get("initialData")));
                                    if let Some(init) = initial {
                                        let title_props = as_object(init.get("titleProps"));
                                        let dest_url = as_text(
                                            title_props.and_then(|t| t.get("dest_url")),
                                        );
                                        if !dest_url.is_empty() && is_external_http_url(&dest_url) {
                                            let summary_props = as_object(init.get("summaryProps"));
                                            let source_props = as_object(init.get("sourceProps"));
                                            let title = strip_html_tags(&as_text(
                                                title_props.and_then(|t| t.get("content")),
                                            ));
                                            let snippet = strip_html_tags(&as_text(
                                                summary_props.and_then(|s| s.get("content")),
                                            ));
                                            let published_at = parse_unix_timestamp(
                                                source_props.and_then(|s| s.get("time")),
                                            );
                                            rows.push(json!({
                                                "url": dest_url,
                                                "title": if title.is_empty() { Value::Null } else { Value::String(title) },
                                                "snippet": if snippet.is_empty() { Value::Null } else { Value::String(snippet) },
                                                "published_at": published_at,
                                            }));
                                        }
                                    }
                                }
                            }
                        } else if EXECUTABLE_JS_SCRIPT_TYPES.contains(&media_type.as_str())
                            && is_quark_punish_script(&body)
                        {
                            return Err(ResponseError::upstream_detail(
                                "blocked by anti-bot or captcha",
                                safe_req_id.map(str::to_string),
                            ));
                        }
                        continue;
                    }
                    visit(child_el, rows, comment_re, safe_req_id)?;
                }
                _ => {}
            }
        }
        Ok(())
    }

    visit(root, rows, comment_re, safe_req_id)
}

struct QuarkAdapter;

impl WebAdapter for QuarkAdapter {
    fn capabilities(&self) -> Capabilities {
        Capabilities {
            coefficient: 0.5,
            transport: "GET",
            count: "local",
            dates: "local",
            include: "none",
            exclude: "local",
            path_push: false,
            response_kinds: &["html_cards"],
            request_id: "safe",
            response_format: ResponseFormat::Text,
        }
    }

    fn patch_scalar_only(&self) -> bool {
        true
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
        let defaults = Map::new();
        let mut generated = Map::new();
        generated.insert("q".to_string(), json!(common.query));
        let params = merge_provider_params(OPTIONS, &defaults, &generated, extra, patch)?;
        Ok(PlanResult::Ready(ProviderPlan {
            provider: WebId::Quark,
            params,
            count,
            coefficient,
            time: if has_dates {
                AuditTime::Local("local".to_string())
            } else {
                AuditTime::empty_map()
            },
            date_check: if has_dates {
                DateCheckMode::UtcDay
            } else {
                DateCheckMode::None
            },
            filters: common.clone(),
            response_kind: "html_cards".to_string(),
        }))
    }

    fn build_request(
        &self,
        plan: &ProviderPlan,
        get_config: &GetConfig,
    ) -> Result<BuiltRequest, String> {
        let base = endpoint_url(
            get_config("PLATYPUS_QUARK_BASE_URL"),
            "https://quark.sm.cn",
            "/s",
        )?;
        let url = build_get_url(&base, &plan.params)?;
        let headers = build_headers(
            &[
                (
                    "User-Agent",
                    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1".to_string(),
                ),
                (
                    "Accept",
                    "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8".to_string(),
                ),
                ("Accept-Language", "zh-CN,zh;q=0.9,en;q=0.8".to_string()),
            ],
            "PLATYPUS_QUARK",
        )?;
        Ok(BuiltRequest {
            method: reqwest::Method::GET,
            url,
            headers,
            body: None,
        })
    }

    fn extract_rows(
        &self,
        raw: &RawResponseVO,
        _plan: &ProviderPlan,
    ) -> Result<Vec<Value>, ResponseError> {
        let Some(html_body) = raw.body.as_str() else {
            return Err(ResponseError::invalid(
                "unexpected HTML body",
                raw.safe_request_id.clone(),
            ));
        };
        let doc = Html::parse_document(html_body);
        if has_quark_dom_blocked(&doc) {
            return Err(ResponseError::upstream_detail(
                "blocked by anti-bot or captcha",
                raw.safe_request_id.clone(),
            ));
        }

        let mut rows = Vec::new();
        walk_active_nodes_for_quark(doc.root_element(), &mut rows, raw.safe_request_id.as_deref())?;

        if rows.is_empty() {
            let visible = extract_visible_text(doc.root_element(), |_| false);
            static EMPTY_RE: OnceLock<Regex> = OnceLock::new();
            if EMPTY_RE
                .get_or_init(|| {
                    Regex::new(r"没有找到相关结果|抱歉[，,]?\s*没有找到|未找到相关结果|暂无搜索结果")
                        .unwrap()
                })
                .is_match(&visible)
            {
                return Ok(Vec::new());
            }
            static CHALLENGE_RE: OnceLock<Regex> = OnceLock::new();
            if has_quark_interstitial_title(&doc)
                || CHALLENGE_RE
                    .get_or_init(|| {
                        Regex::new(r"(?i)请完成(?:安全|人机)验证|请拖动滑块|人机身份验证|访问过于频繁[^。！\n]{0,20}验证|verify you are human|please solve the challenge").unwrap()
                    })
                    .is_match(&visible)
            {
                return Err(ResponseError::upstream_detail(
                    "blocked by anti-bot or captcha",
                    raw.safe_request_id.clone(),
                ));
            }
            return Err(ResponseError::invalid(
                "missing quark result cards",
                raw.safe_request_id.clone(),
            ));
        }
        Ok(rows)
    }

    fn map_hit(&self, row: &JsonObject, max_chars: usize) -> HitFields {
        let (snippet, truncated) = truncate_snippet(&as_text(row.get("snippet")), max_chars);
        let title_str = as_text(row.get("title"));
        let pub_str = as_text(row.get("published_at"));
        HitFields {
            title: if title_str.is_empty() { None } else { Some(title_str) },
            snippet,
            truncated,
            published_at: if pub_str.is_empty() { None } else { Some(pub_str) },
        }
    }
}

static ADAPTER: QuarkAdapter = QuarkAdapter;

pub static DESCRIPTOR: WebProviderDescriptor = WebProviderDescriptor {
    name: WebId::Quark,
    tier: ProviderTier::C,
    supports_unified_dto: true,
    fusion_order: 13,
    required_config: &[],
    options: OPTIONS,
    protected_paths: PROTECTED_PATHS,
    summary: "Quark Web HTML Search (GET /s)",
    platypus_provider_description: "C 档免费兜底免 Key（默认 RRF 0.5，完全免费/无需配置 API Key）。直连夸克/神马搜索网页端点并基于 WHATWG HTML5 解析器（parse5）提取内嵌 JSON 卡片。优势：零配置中文兜底，实测 7/8 成功、延迟约 2.6s，返回结果常带精确发布时间戳（支持本地 utcDay 日期复核）。劣势：偏移动端中文站点且社区博客占比高，无原生域名/日期下推（全部本地后筛），连续高频请求易触发反爬验证（遇 punish/captcha 如实报 failure，不绕过）。",
    adapter: &ADAPTER,
};
