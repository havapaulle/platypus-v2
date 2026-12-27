use crate::config::GetConfig;
use crate::providers::helpers::{
    as_text, build_get_url, build_headers, endpoint_url, extract_results_array, require_api_key,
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
        help: "语言代码（如 zh, en）",
        default_hint: None,
    },
    OptionSpec {
        flag: "location",
        path: &["location"],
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
        help: "地区代码（如 CN, US）",
        default_hint: None,
    },
    OptionSpec {
        flag: "page",
        path: &["page"],
        kind: OptionKind::Int,
        many: false,
        switch: false,
        choices: None,
        min: Some(0.0),
        max: Some(10.0),
        max_items: None,
        max_length: None,
        pattern: None,
        pattern_hint: None,
        excludes: None,
        help: "页码 (0-10)",
        default_hint: None,
    },
    OptionSpec {
        flag: "domain_type",
        path: &["domain_type"],
        kind: OptionKind::Enum,
        many: false,
        switch: false,
        choices: Some(&["news", "research_paper"]),
        min: None,
        max: None,
        max_items: None,
        max_length: None,
        pattern: None,
        pattern_hint: None,
        excludes: None,
        help: "垂直类型（research_paper 不能与公共日期同用）",
        default_hint: None,
    },
    OptionSpec {
        flag: "recency_minutes",
        path: &["recency_minutes"],
        kind: OptionKind::Int,
        many: false,
        switch: false,
        choices: None,
        min: Some(1.0),
        max: None,
        max_items: None,
        max_length: None,
        pattern: None,
        pattern_hint: None,
        excludes: None,
        help: "最近分钟数（不能与公共日期同用）",
        default_hint: None,
    },
    OptionSpec {
        flag: "purpose",
        path: &["purpose"],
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
        help: "检索目的说明",
        default_hint: None,
    },
];

static PROTECTED_PATHS: &[&str] = &[
    "query",
    "include_domains",
    "exclude_domains",
    "after_date",
    "before_date",
];

struct TinyFishAdapter;

impl WebAdapter for TinyFishAdapter {
    fn capabilities(&self) -> Capabilities {
        Capabilities {
            coefficient: 0.5,
            transport: "GET",
            count: "local",
            dates: "bounds",
            include: "csv",
            exclude: "csv",
            path_push: false,
            response_kinds: &["results"],
            request_id: "safe",
            response_format: ResponseFormat::Json,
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
        let mut time_map = BTreeMap::new();
        let mut generated = Map::new();
        if let Some(lower) = &common.dates.lower {
            time_map.insert("after_date".to_string(), json!(lower));
            generated.insert("after_date".to_string(), json!(lower));
        }
        if let Some(upper) = &common.dates.upper {
            time_map.insert("before_date".to_string(), json!(upper));
            generated.insert("before_date".to_string(), json!(upper));
        }

        let count = compute_candidate_count(common, false);
        let domains: Vec<String> = match &common.domains.site {
            Some(s) => vec![s.host.clone()],
            None => common.domains.include.clone(),
        };
        generated.insert("query".to_string(), json!(common.query));
        let include_csv = domains.join(",");
        let exclude_csv = common.domains.exclude.join(",");
        if include_csv.len() + exclude_csv.len() <= 1000 {
            if !include_csv.is_empty() {
                generated.insert("include_domains".to_string(), json!(include_csv));
            }
            if !exclude_csv.is_empty() {
                generated.insert("exclude_domains".to_string(), json!(exclude_csv));
            }
        }

        let defaults = Map::new();
        let params = merge_provider_params(OPTIONS, &defaults, &generated, extra, patch)?;
        if has_dates && params.contains_key("recency_minutes") {
            return Err(PreflightError(
                "--recency_minutes 不能与公共日期参数同用".to_string(),
            ));
        }
        if has_dates
            && params.get("domain_type").and_then(|v| v.as_str()) == Some("research_paper")
        {
            return Err(PreflightError(
                "--domain_type research_paper 不支持公共日期参数".to_string(),
            ));
        }

        Ok(PlanResult::Ready(ProviderPlan {
            provider: WebId::Tinyfish,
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
        let api_key = require_api_key(get_config, "PLATYPUS_TINYFISH_API_KEY")?;
        let headers = build_headers(
            &[
                ("Accept", "application/json".to_string()),
                ("X-API-Key", api_key),
            ],
            "PLATYPUS_TINYFISH_API_KEY",
        )?;
        let base = endpoint_url(
            get_config("PLATYPUS_TINYFISH_BASE_URL"),
            "https://api.search.tinyfish.ai",
            "/",
        )?;
        let url = build_get_url(&base, &plan.params)?;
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
        extract_results_array(&raw.body, raw.safe_request_id.as_deref(), true)
    }

    fn map_hit(&self, row: &JsonObject, max_chars: usize) -> HitFields {
        let (snippet, truncated) = truncate_snippet(&as_text(row.get("snippet")), max_chars);
        let title_str = display(&as_text(row.get("title")));
        let pub_str = as_text(row.get("date"));
        HitFields {
            title: if title_str.is_empty() { None } else { Some(title_str) },
            snippet,
            truncated,
            published_at: if pub_str.is_empty() { None } else { Some(pub_str) },
        }
    }
}

static ADAPTER: TinyFishAdapter = TinyFishAdapter;

pub static DESCRIPTOR: WebProviderDescriptor = WebProviderDescriptor {
    name: WebId::Tinyfish,
    tier: ProviderTier::B,
    supports_unified_dto: true,
    fusion_order: 9,
    required_config: &["PLATYPUS_TINYFISH_API_KEY"],
    options: OPTIONS,
    protected_paths: PROTECTED_PATHS,
    summary: "TinyFish TinySearch (GET /)",
    platypus_provider_description: "B 档需 Key 高性价比备选（默认 RRF 0.5，需 PLATYPUS_TINYFISH_API_KEY）。优势：额度尚可，原生支持双边日期与 CSV 域名包含/排除。劣势：质量约 70 分档，摘要偏短、延迟偏高，无原生条数参数（本地截断），条款含竞品用途限制。",
    adapter: &ADAPTER,
};
