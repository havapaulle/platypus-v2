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

static OPTIONS: &[OptionSpec] = &[
    OptionSpec {
        flag: "zone",
        path: &["zone"],
        kind: OptionKind::Enum,
        many: false,
        switch: false,
        choices: Some(&["cn", "intl"]),
        min: None,
        max: None,
        max_items: None,
        max_length: None,
        pattern: None,
        pattern_hint: None,
        excludes: None,
        help: "检索区域（cn 或 intl）",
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
        help: "语言代码（如 zh-CN, en-US）",
        default_hint: None,
    },
    OptionSpec {
        flag: "format",
        path: &["format"],
        kind: OptionKind::Enum,
        many: false,
        switch: false,
        choices: Some(&["json", "markdown"]),
        min: None,
        max: None,
        max_items: None,
        max_length: None,
        pattern: None,
        pattern_hint: None,
        excludes: None,
        help: "返回正文格式",
        default_hint: Some("markdown"),
    },
    OptionSpec {
        flag: "tag",
        path: &["tag"],
        kind: OptionKind::Text,
        many: false,
        switch: false,
        choices: None,
        min: None,
        max: None,
        max_items: None,
        max_length: None,
        pattern: Some(r"^[^.\s]+\.[^.\s]+$"),
        pattern_hint: Some("必须为完整的 domain.sub_domain 标签"),
        excludes: None,
        help: "垂直搜索标签",
        default_hint: None,
    },
];

static PROTECTED_PATHS: &[&str] = &["query", "max_results"];

struct AnySearchAdapter;

impl WebAdapter for AnySearchAdapter {
    fn capabilities(&self) -> Capabilities {
        Capabilities {
            coefficient: 0.5,
            transport: "POST",
            count: "mapped",
            dates: "local",
            include: "none",
            exclude: "local",
            path_push: false,
            response_kinds: &["data.results"],
            request_id: "alwaysSafe",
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
        let has_dates = common.dates.lower.is_some() || common.dates.upper.is_some();
        let count = compute_candidate_count(common, has_dates);
        let mut defaults = Map::new();
        defaults.insert("format".to_string(), json!("markdown"));
        let mut generated = Map::new();
        generated.insert("query".to_string(), json!(common.query));
        generated.insert("max_results".to_string(), json!(count));
        let params = merge_provider_params(OPTIONS, &defaults, &generated, extra, patch)?;
        Ok(PlanResult::Ready(ProviderPlan {
            provider: WebId::Anysearch,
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
            response_kind: "data.results".to_string(),
        }))
    }

    fn build_request(
        &self,
        plan: &ProviderPlan,
        get_config: &GetConfig,
    ) -> Result<BuiltRequest, String> {
        let api_key = require_api_key(get_config, "PLATYPUS_ANYSEARCH_API_KEY")?;
        let headers = build_headers(
            &[
                ("Content-Type", "application/json".to_string()),
                ("Authorization", format!("Bearer {api_key}")),
            ],
            "PLATYPUS_ANYSEARCH_API_KEY",
        )?;
        let url = endpoint_url(
            get_config("PLATYPUS_ANYSEARCH_BASE_URL"),
            "https://api.anysearch.com",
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
        let code_val = root.get("code");
        if code_val != Some(&json!(0)) {
            let code = code_val.and_then(|v| v.as_i64());
            return Err(ResponseError::upstream(code, req_id));
        }
        if root
            .get("error")
            .is_some_and(|v| !v.is_null() && v != &Value::Bool(false))
        {
            return Err(ResponseError::upstream(None, req_id));
        }
        match as_object(root.get("data"))
            .and_then(|d| d.get("results"))
            .and_then(|v| v.as_array())
        {
            Some(arr) => Ok(arr.clone()),
            None => Err(ResponseError::invalid("missing results array", req_id)),
        }
    }

    fn map_hit(&self, row: &JsonObject, max_chars: usize) -> HitFields {
        let (snippet, truncated) = truncate_snippet(&as_text(row.get("snippet")), max_chars);
        let title_str = display(&as_text(row.get("title")));
        let pub_str = as_text(row.get("published_at"));
        HitFields {
            title: if title_str.is_empty() { None } else { Some(title_str) },
            snippet,
            truncated,
            published_at: if pub_str.is_empty() { None } else { Some(pub_str) },
        }
    }
}

static ADAPTER: AnySearchAdapter = AnySearchAdapter;

pub static DESCRIPTOR: WebProviderDescriptor = WebProviderDescriptor {
    name: WebId::Anysearch,
    tier: ProviderTier::B,
    supports_unified_dto: true,
    fusion_order: 7,
    required_config: &["PLATYPUS_ANYSEARCH_API_KEY"],
    options: OPTIONS,
    protected_paths: PROTECTED_PATHS,
    summary: "AnySearch Web Search (POST /v1/search)",
    platypus_provider_description: "B 档需 Key 高性价比补充源（默认 RRF 0.5，需 PLATYPUS_ANYSEARCH_API_KEY）。优势：低成本通用与垂直搜索网关，适合多渠道融合时低权重补充长尾链接，默认 format=markdown。劣势：域名与日期均无原生下推，全部依赖本地后筛，单家精度较弱。",
    adapter: &ADAPTER,
};
