use crate::config::GetConfig;
use crate::providers::helpers::{
    as_object, as_text, assert_object_body, build_headers, endpoint_url, require_api_key,
};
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
use serde_json::{Map, Value, json};
use std::collections::BTreeMap;

static OPTIONS: &[OptionSpec] = &[
    OptionSpec {
        flag: "country",
        path: &["country"],
        kind: OptionKind::Text,
        many: false,
        switch: false,
        choices: None,
        min: None,
        max: None,
        max_items: None,
        max_length: None,
        pattern: Some(r"^[A-Za-z]{2}$"),
        pattern_hint: Some("必须为 2 位国家代码"),
        excludes: None,
        help: "国家/地区代码（如 CN, US）",
        default_hint: None,
    },
    OptionSpec {
        flag: "language",
        path: &["language"],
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
        help: "语言代码（汉字查询默认 ZH-HANS）",
        default_hint: None,
    },
    OptionSpec {
        flag: "safesearch",
        path: &["safesearch"],
        kind: OptionKind::Enum,
        many: false,
        switch: false,
        choices: Some(&["off", "moderate", "strict"]),
        min: None,
        max: None,
        max_items: None,
        max_length: None,
        pattern: None,
        pattern_hint: None,
        excludes: None,
        help: "安全搜索过滤",
        default_hint: None,
    },
    OptionSpec {
        flag: "extraction.extraction_mode",
        path: &["extraction", "extraction_mode"],
        kind: OptionKind::Enum,
        many: false,
        switch: false,
        choices: Some(&["highlights", "full"]),
        min: None,
        max: None,
        max_items: None,
        max_length: None,
        pattern: None,
        pattern_hint: None,
        excludes: None,
        help: "片段提取模式",
        default_hint: Some("highlights"),
    },
];

static PROTECTED_PATHS: &[&str] = &[
    "query",
    "count",
    "freshness",
    "include_domains",
    "exclude_domains",
];

fn contains_han(s: &str) -> bool {
    s.chars().any(|c| {
        matches!(
            c as u32,
            0x3400..=0x4DBF | 0x4E00..=0x9FFF | 0xF900..=0xFAFF | 0x20000..=0x2EBEF
        )
    })
}

struct YouAdapter;

impl WebAdapter for YouAdapter {
    fn capabilities(&self) -> Capabilities {
        Capabilities {
            coefficient: 0.8,
            transport: "POST",
            count: "mapped",
            dates: "pairOnly",
            include: "many",
            exclude: "exclusive",
            path_push: false,
            response_kinds: &["results.web"],
            request_id: "safe",
            response_format: ResponseFormat::Json,
        }
    }

    fn plan(
        &self,
        common: &CommonDTO,
        extra: &JsonObject,
        coefficient: f64,
        patch: Option<&PatchMergeOptions<'_>>,
    ) -> Result<PlanResult, PreflightError> {
        let has_both = common.dates.lower.is_some() && common.dates.upper.is_some();
        let has_any = common.dates.lower.is_some() || common.dates.upper.is_some();
        let local_time = has_any && !has_both;
        let count = compute_candidate_count(common, local_time);

        let mut time_map = BTreeMap::new();
        let mut generated = Map::new();
        if let (Some(l), Some(u)) = (&common.dates.lower, &common.dates.upper) {
            let f = format!("{l}to{u}");
            time_map.insert("freshness".to_string(), json!(f));
            generated.insert("freshness".to_string(), json!(f));
        }

        let domains: Vec<String> = match &common.domains.site {
            Some(s) => vec![s.host.clone()],
            None => common.domains.include.clone(),
        };
        let mut defaults = Map::new();
        defaults.insert(
            "extraction".to_string(),
            json!({ "extraction_mode": "highlights" }),
        );
        if contains_han(&common.query) {
            defaults.insert("language".to_string(), json!("ZH-HANS"));
        }

        generated.insert("query".to_string(), json!(common.query));
        generated.insert("count".to_string(), json!(count));
        if !domains.is_empty() {
            generated.insert("include_domains".to_string(), json!(domains));
        } else if !common.domains.exclude.is_empty() {
            generated.insert("exclude_domains".to_string(), json!(common.domains.exclude));
        }

        let params = merge_provider_params(OPTIONS, &defaults, &generated, extra, patch)?;
        Ok(PlanResult::Ready(ProviderPlan {
            provider: WebId::You,
            params,
            count,
            coefficient,
            time: if local_time {
                AuditTime::Local("local".to_string())
            } else {
                AuditTime::Map(time_map)
            },
            date_check: if local_time {
                DateCheckMode::CalendarDay
            } else {
                DateCheckMode::None
            },
            filters: common.clone(),
            response_kind: "results.web".to_string(),
        }))
    }

    fn build_request(
        &self,
        plan: &ProviderPlan,
        get_config: &GetConfig,
    ) -> Result<BuiltRequest, String> {
        let api_key = require_api_key(get_config, "PLATYPUS_YOU_API_KEY")?;
        let headers = build_headers(
            &[
                ("Content-Type", "application/json".to_string()),
                ("X-API-Key", api_key),
            ],
            "PLATYPUS_YOU_API_KEY",
        )?;
        let url = endpoint_url(
            get_config("PLATYPUS_YOU_BASE_URL"),
            "https://ydc-index.io",
            "/v1/search",
        )?;
        Ok(BuiltRequest {
            method: reqwest::Method::POST,
            url,
            headers,
            body: Some(serde_json::to_string(&plan.params).unwrap_or_default()),
        })
    }

    fn extract_rows(
        &self,
        raw: &RawResponseVO,
        _plan: &ProviderPlan,
    ) -> Result<Vec<Value>, ResponseError> {
        let root = assert_object_body(&raw.body, raw.safe_request_id.as_deref())?;
        let req_id = safe_request_id(root.get("request_id").and_then(|v| v.as_str()))
            .or_else(|| raw.safe_request_id.clone());
        if root
            .get("error")
            .is_some_and(|v| !v.is_null() && v != &Value::Bool(false))
        {
            return Err(ResponseError::upstream(None, req_id));
        }
        match as_object(root.get("results"))
            .and_then(|r| r.get("web"))
            .and_then(|v| v.as_array())
        {
            Some(arr) => Ok(arr.clone()),
            None => Err(ResponseError::invalid("missing results array", req_id)),
        }
    }

    fn map_hit(&self, row: &JsonObject, max_chars: usize) -> HitFields {
        let highlights = as_object(row.get("contents"))
            .and_then(|c| c.get("highlights"))
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .map(|x| as_text(Some(x)))
                    .filter(|s| !s.is_empty())
                    .collect::<Vec<_>>()
                    .join("\n\n")
            })
            .unwrap_or_default();
        let snippets = row
            .get("snippets")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .map(|x| as_text(Some(x)))
                    .filter(|s| !s.is_empty())
                    .collect::<Vec<_>>()
                    .join(" … ")
            })
            .unwrap_or_default();
        let raw_snippet = if !highlights.is_empty() {
            highlights
        } else if !snippets.is_empty() {
            snippets
        } else {
            as_text(row.get("description"))
        };
        let (snippet, truncated) = truncate_snippet(&raw_snippet, max_chars);
        let title_str = display(&as_text(row.get("title")));
        let pub_str = as_text(row.get("page_age"));
        HitFields {
            title: if title_str.is_empty() { None } else { Some(title_str) },
            snippet,
            truncated,
            published_at: if pub_str.is_empty() { None } else { Some(pub_str) },
        }
    }
}

static ADAPTER: YouAdapter = YouAdapter;

pub static DESCRIPTOR: WebProviderDescriptor = WebProviderDescriptor {
    name: WebId::You,
    tier: ProviderTier::B,
    supports_unified_dto: true,
    fusion_order: 8,
    required_config: &["PLATYPUS_YOU_API_KEY"],
    options: OPTIONS,
    protected_paths: PROTECTED_PATHS,
    summary: "You.com Web Search (POST /v1/search)",
    platypus_provider_description: "B 档需 Key 高性价比兜底（默认 RRF 0.8，需 PLATYPUS_YOU_API_KEY）。优势：响应延迟低，新闻与双边日期区间表现好，汉字查询自动附加 language=ZH-HANS 提升中文相关性，默认返回 highlights 摘录。劣势：单边日期走本地复核，包含与排除域名互斥（同存只推包含）。",
    adapter: &ADAPTER,
};
