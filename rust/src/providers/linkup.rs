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
    OptionSpec, PlanResult, PlanningIssue, PlanningIssueKind, PreflightError, ProviderPlan,
    ProviderTier, RawResponseVO, ResponseError, ResponseFormat, SkipReason, WebId,
};
use serde_json::{Map, Value, json};
use std::collections::BTreeMap;

static OPTIONS: &[OptionSpec] = &[
    OptionSpec {
        flag: "depth",
        path: &["depth"],
        kind: OptionKind::Enum,
        many: false,
        switch: false,
        choices: Some(&["flash", "fast", "standard", "deep"]),
        min: None,
        max: None,
        max_items: None,
        max_length: None,
        pattern: None,
        pattern_hint: None,
        excludes: None,
        help: "检索深度（deep 费用较高，仅单家可用）",
        default_hint: Some("standard"),
    },
    OptionSpec {
        flag: "includeImages",
        path: &["includeImages"],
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
        help: "是否包含图片结果",
        default_hint: None,
    },
];

static PROTECTED_PATHS: &[&str] = &[
    "q",
    "maxResults",
    "outputType",
    "includeDomains",
    "excludeDomains",
    "fromDate",
    "toDate",
];

struct LinkupAdapter;

impl WebAdapter for LinkupAdapter {
    fn capabilities(&self) -> Capabilities {
        Capabilities {
            coefficient: 0.5,
            transport: "POST",
            count: "mapped",
            dates: "strictPair",
            include: "many",
            exclude: "push",
            path_push: false,
            response_kinds: &["searchResults"],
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
        let lower = common.dates.lower.as_deref();
        let upper = common.dates.upper.as_deref();
        if lower.is_some_and(|l| l <= "1970-01-01") || upper.is_some_and(|u| u <= "1970-01-01") {
            return Ok(PlanResult::NotReady(PlanningIssue {
                kind: PlanningIssueKind::UnsupportedRange,
                skip_reason: Some(SkipReason::LinkupDateRange),
                reason: "Linkup 日期必须晚于 1970-01-01".to_string(),
            }));
        }
        let same_day = lower.is_some() && lower == upper;
        let mut time_map = BTreeMap::new();
        let mut generated = Map::new();
        if same_day {
            if let Some(u) = upper {
                generated.insert("toDate".to_string(), json!(u));
                time_map.insert("toDate".to_string(), json!(u));
                time_map.insert("single_day".to_string(), json!("local"));
            }
        } else {
            if let Some(l) = lower {
                generated.insert("fromDate".to_string(), json!(l));
                time_map.insert("fromDate".to_string(), json!(l));
            }
            if let Some(u) = upper {
                generated.insert("toDate".to_string(), json!(u));
                time_map.insert("toDate".to_string(), json!(u));
            }
        }

        let count = compute_candidate_count(common, same_day);
        let domains: Vec<String> = match &common.domains.site {
            Some(s) => vec![s.host.clone()],
            None => common.domains.include.clone(),
        };
        let mut defaults = Map::new();
        defaults.insert("depth".to_string(), json!("standard"));
        defaults.insert("outputType".to_string(), json!("searchResults"));
        generated.insert("q".to_string(), json!(common.query));
        generated.insert("maxResults".to_string(), json!(count));
        if !domains.is_empty() {
            generated.insert("includeDomains".to_string(), json!(domains));
        }
        if !common.domains.exclude.is_empty() {
            generated.insert("excludeDomains".to_string(), json!(common.domains.exclude));
        }

        let params = merge_provider_params(OPTIONS, &defaults, &generated, extra, patch)?;
        Ok(PlanResult::Ready(ProviderPlan {
            provider: WebId::Linkup,
            params,
            count,
            coefficient,
            time: AuditTime::Map(time_map),
            date_check: if same_day {
                DateCheckMode::ExactDay
            } else {
                DateCheckMode::None
            },
            filters: common.clone(),
            response_kind: "searchResults".to_string(),
        }))
    }

    fn build_request(
        &self,
        plan: &ProviderPlan,
        get_config: &GetConfig,
    ) -> Result<BuiltRequest, String> {
        let api_key = require_api_key(get_config, "PLATYPUS_LINKUP_API_KEY")?;
        let headers = build_headers(
            &[
                ("Content-Type", "application/json".to_string()),
                ("Authorization", format!("Bearer {api_key}")),
            ],
            "PLATYPUS_LINKUP_API_KEY",
        )?;
        let url = endpoint_url(
            get_config("PLATYPUS_LINKUP_BASE_URL"),
            "https://api.linkup.so",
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
        let (snippet, truncated) = truncate_snippet(&as_text(row.get("content")), max_chars);
        let title_str = display(&as_text(row.get("name")));
        let pub_str = as_text(row.get("publishedAt"));
        HitFields {
            title: if title_str.is_empty() { None } else { Some(title_str) },
            snippet,
            truncated,
            published_at: if pub_str.is_empty() { None } else { Some(pub_str) },
        }
    }
}

static ADAPTER: LinkupAdapter = LinkupAdapter;

pub static DESCRIPTOR: WebProviderDescriptor = WebProviderDescriptor {
    name: WebId::Linkup,
    tier: ProviderTier::B,
    supports_unified_dto: true,
    fusion_order: 10,
    required_config: &["PLATYPUS_LINKUP_API_KEY"],
    options: OPTIONS,
    protected_paths: PROTECTED_PATHS,
    summary: "Linkup Search API (POST /v1/search)",
    platypus_provider_description: "B 档需 Key 高性价比备选（默认 RRF 0.5，需 PLATYPUS_LINKUP_API_KEY）。优势：额度尚可，默认 depth=standard + searchResults，原生支持多域包含/排除与日期筛选（同日自动本地精筛）。劣势：质量约 70 分档，中文覆盖偏弱且偶见内容农场，deep 档费用较高，日期须晚于 1970-01-01。",
    adapter: &ADAPTER,
};
