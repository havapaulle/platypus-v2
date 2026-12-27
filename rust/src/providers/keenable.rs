use crate::config::GetConfig;
use crate::providers::helpers::{
    as_text, build_headers, endpoint_url, extract_results_array, require_api_key,
};
use crate::providers::{BuiltRequest, WebAdapter, WebProviderDescriptor};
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
        flag: "mode",
        path: &["mode"],
        kind: OptionKind::Enum,
        many: false,
        switch: false,
        choices: Some(&["pro", "realtime"]),
        min: None,
        max: None,
        max_items: None,
        max_length: None,
        pattern: None,
        pattern_hint: None,
        excludes: None,
        help: "搜索模式",
        default_hint: Some("pro"),
    },
    OptionSpec {
        flag: "safety_mode",
        path: &["safety_mode"],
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
        help: "安全过滤级别（moderate/strict 不能与 --disable_cards true 同用）",
        default_hint: None,
    },
    OptionSpec {
        flag: "disable_cards",
        path: &["disable_cards"],
        kind: OptionKind::Bool,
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
        help: "是否禁用卡片结果（为 true 时不能与 --safety_mode moderate/strict 同用）",
        default_hint: None,
    },
    OptionSpec {
        flag: "acquired_after",
        path: &["acquired_after"],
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
        help: "抓取起始时间",
        default_hint: None,
    },
    OptionSpec {
        flag: "acquired_before",
        path: &["acquired_before"],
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
        help: "抓取截止时间",
        default_hint: None,
    },
    OptionSpec {
        flag: "query_time",
        path: &["query_time"],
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
        help: "查询基准时间（支持 Unix 秒字符串）",
        default_hint: None,
    },
    OptionSpec {
        flag: "session_id",
        path: &["session_id"],
        kind: OptionKind::Text,
        many: false,
        switch: false,
        choices: None,
        min: None,
        max: None,
        max_items: None,
        max_length: Some(128),
        pattern: None,
        pattern_hint: None,
        excludes: None,
        help: "会话标识",
        default_hint: None,
    },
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
        max_length: Some(5000),
        pattern: None,
        pattern_hint: None,
        excludes: None,
        help: "检索目标说明",
        default_hint: None,
    },
];

static PROTECTED_PATHS: &[&str] = &[
    "query",
    "max_results",
    "site",
    "exclude_domains",
    "published_after",
    "published_before",
    "snippet_max_length",
];

struct KeenableAdapter;

impl WebAdapter for KeenableAdapter {
    fn capabilities(&self) -> Capabilities {
        Capabilities {
            coefficient: 1.5,
            transport: "POST",
            count: "mapped",
            dates: "bounds",
            include: "one",
            exclude: "push",
            path_push: false,
            response_kinds: &["results"],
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
        let count = compute_candidate_count(common, false);
        let mut time_map = BTreeMap::new();
        let mut generated = Map::new();
        if let Some(lower) = &common.dates.lower {
            time_map.insert("published_after".to_string(), json!(lower));
            generated.insert("published_after".to_string(), json!(lower));
        }
        if let Some(upper) = &common.dates.upper {
            time_map.insert("published_before".to_string(), json!(upper));
            generated.insert("published_before".to_string(), json!(upper));
        }
        generated.insert("query".to_string(), json!(common.query));
        generated.insert("max_results".to_string(), json!(count));

        let domains: Vec<String> = match &common.domains.site {
            Some(s) => vec![s.host.clone()],
            None => common.domains.include.clone(),
        };
        if domains.len() == 1 {
            generated.insert("site".to_string(), json!(domains[0]));
        }
        if !common.domains.exclude.is_empty() {
            generated.insert("exclude_domains".to_string(), json!(common.domains.exclude));
        }

        let mut defaults = Map::new();
        defaults.insert("mode".to_string(), json!("pro"));
        if (180..=10000).contains(&common.snippet_max_chars) {
            defaults.insert("snippet_max_length".to_string(), json!(common.snippet_max_chars));
        }

        let params = merge_provider_params(OPTIONS, &defaults, &generated, extra, patch)?;
        let safety_mode = params.get("safety_mode").and_then(|v| v.as_str());
        let disable_cards = params.get("disable_cards").and_then(|v| v.as_bool());
        if let Some(sm) = safety_mode {
            if sm != "off" && disable_cards == Some(true) {
                return Err(PreflightError(
                    "--safety_mode moderate/strict 不能与 --disable_cards true 同用".to_string(),
                ));
            }
        }

        Ok(PlanResult::Ready(ProviderPlan {
            provider: WebId::Keenable,
            params,
            count,
            coefficient,
            time: AuditTime::Map(time_map),
            date_check: DateCheckMode::None,
            filters: common.clone(),
            response_kind: "results".to_string(),
        }))
    }

    fn build_request(
        &self,
        plan: &ProviderPlan,
        get_config: &GetConfig,
    ) -> Result<BuiltRequest, String> {
        let api_key = require_api_key(get_config, "PLATYPUS_KEENABLE_API_KEY")?;
        let headers = build_headers(
            &[
                ("Content-Type", "application/json".to_string()),
                ("X-API-Key", api_key),
                ("X-Keenable-Title", "Platypus".to_string()),
            ],
            "PLATYPUS_KEENABLE_API_KEY",
        )?;
        let url = endpoint_url(
            get_config("PLATYPUS_KEENABLE_BASE_URL"),
            "https://api.keenable.ai",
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
        extract_results_array(&raw.body, raw.safe_request_id.as_deref(), true)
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

static ADAPTER: KeenableAdapter = KeenableAdapter;

pub static DESCRIPTOR: WebProviderDescriptor = WebProviderDescriptor {
    name: WebId::Keenable,
    tier: ProviderTier::A,
    supports_unified_dto: true,
    fusion_order: 1,
    required_config: &["PLATYPUS_KEENABLE_API_KEY"],
    options: OPTIONS,
    protected_paths: PROTECTED_PATHS,
    summary: "Keenable Web Search (POST /v1/search)",
    platypus_provider_description: "A 档需 Key 高质量主力（默认 RRF 1.5，付费/需 PLATYPUS_KEENABLE_API_KEY）。优势：官方标准原文、精确数字与可引用上下文质量高，默认 mode=pro，原生支持单域 site、多域排除与双边闭区间日期。劣势：多域包含需本地后筛，需关注付费调用额度。",
    adapter: &ADAPTER,
};
