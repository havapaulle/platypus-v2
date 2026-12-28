use crate::config::GetConfig;
use crate::providers::helpers::{
    as_text, build_headers, endpoint_url, extract_results_array, require_api_key,
};
use crate::providers::{BuiltRequest, WebAdapter, WebProviderDescriptor};
use crate::search::date::{mdy, shift_day, valid_day};
use crate::search::filter::{compute_candidate_count, display, truncate_snippet};
use crate::search::patch::PatchMergeOptions;
use crate::search::schema::merge_provider_params;
use crate::search::types::{
    AuditTime, Capabilities, CommonDTO, DateCheckMode, HitFields, JsonObject,
    OptionSpec, PlanResult, PlanningIssue, PlanningIssueKind, PreflightError,
    ProviderPlan, ProviderTier, RawResponseVO, ResponseError, ResponseFormat, SkipReason, WebId,
};
use serde_json::{Map, Value, json};
use std::collections::BTreeMap;

static OPTIONS: &[OptionSpec] = &[];

static PROTECTED_PATHS: &[&str] = &[
    "query",
    "max_results",
    "search_domain_filter",
    "search_after_date_filter",
    "search_before_date_filter",
];

fn validate_mdy_date(flag: &str, value: Option<&Value>) -> Result<(), PreflightError> {
    let Some(val) = value.and_then(|v| v.as_str()) else {
        return Ok(());
    };
    let parts: Vec<&str> = val.split('/').collect();
    if parts.len() != 3 || !valid_day(&format!("{}-{}-{}", parts[2], parts[0], parts[1])) {
        return Err(PreflightError(format!(
            "--{flag} 不是有效的日历日期 (MM/DD/YYYY): {val}"
        )));
    }
    Ok(())
}

struct PerplexityAdapter;

impl WebAdapter for PerplexityAdapter {
    fn capabilities(&self) -> Capabilities {
        Capabilities {
            coefficient: 1.5,
            transport: "POST",
            count: "mapped",
            dates: "bounds",
            include: "many",
            exclude: "local",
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
        let mut time_map = BTreeMap::new();
        let mut generated = Map::new();
        if let Some(lower) = &common.dates.lower {
            let m = mdy(lower);
            time_map.insert("search_after_date_filter".to_string(), json!(m));
            generated.insert("search_after_date_filter".to_string(), json!(m));
        }
        if let Some(upper) = &common.dates.upper {
            let Some(exclusive_upper) = shift_day(upper, 1) else {
                return Ok(PlanResult::NotReady(PlanningIssue {
                    kind: PlanningIssueKind::UnsupportedRange,
                    skip_reason: Some(SkipReason::DateRangeUnrepresentable),
                    reason: "Perplexity 结束日期无法转换为次日排他上界".to_string(),
                }));
            };
            let m = mdy(&exclusive_upper);
            time_map.insert("search_before_date_filter".to_string(), json!(m));
            generated.insert("search_before_date_filter".to_string(), json!(m));
        }

        let count = compute_candidate_count(common, false);
        let domains: Vec<String> = match &common.domains.site {
            Some(s) => vec![s.host.clone()],
            None => common.domains.include.clone(),
        };
        let mut defaults = Map::new();
        defaults.insert("search_type".to_string(), json!("web"));
        generated.insert("query".to_string(), json!(common.query));
        generated.insert("max_results".to_string(), json!(count));
        if !domains.is_empty() {
            generated.insert("search_domain_filter".to_string(), json!(domains));
        }

        let params = merge_provider_params(OPTIONS, &defaults, &generated, extra, patch)?;
        validate_mdy_date(
            "last_updated_after_filter",
            params.get("last_updated_after_filter"),
        )?;
        validate_mdy_date(
            "last_updated_before_filter",
            params.get("last_updated_before_filter"),
        )?;
        if params.contains_key("search_recency_filter")
            && (common.dates.lower.is_some() || common.dates.upper.is_some())
        {
            return Err(PreflightError(
                "--search_recency_filter 不能与公共日期参数同时使用".to_string(),
            ));
        }

        Ok(PlanResult::Ready(ProviderPlan {
            provider: WebId::Perplexity,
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
        let api_key = require_api_key(get_config, "PLATYPUS_PERPLEXITY_API_KEY")?;
        let headers = build_headers(
            &[
                ("Content-Type", "application/json".to_string()),
                ("Authorization", format!("Bearer {api_key}")),
            ],
            "PLATYPUS_PERPLEXITY_API_KEY",
        )?;
        let url = endpoint_url(
            get_config("PLATYPUS_PERPLEXITY_BASE_URL"),
            "https://api.perplexity.ai",
            "/search",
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
        let pub_str = as_text(row.get("date"));
        HitFields {
            title: if title_str.is_empty() { None } else { Some(title_str) },
            snippet,
            truncated,
            published_at: if pub_str.is_empty() { None } else { Some(pub_str) },
        }
    }
}

static ADAPTER: PerplexityAdapter = PerplexityAdapter;

pub static DESCRIPTOR: WebProviderDescriptor = WebProviderDescriptor {
    name: WebId::Perplexity,
    tier: ProviderTier::A,
    supports_unified_dto: true,
    fusion_order: 2,
    required_config: &["PLATYPUS_PERPLEXITY_API_KEY"],
    options: OPTIONS,
    protected_paths: PROTECTED_PATHS,
    default_params_hint: "search_type=web",
    common_flags_hint: &[
        "--search_type <web|fast|people> — 搜索类型",
        "--country <2位国家码> — 国家/地区定向（如 US, CN）",
        "--search_language_filter <语言码>（可重复传参） — 语言过滤（如 en, zh）",
        "--search_recency_filter <hour|day|week|month|year> — 相对时间窗（不可与公共日期参数混用）",
        "--max_tokens_per_page <整数> — 单页摘录最大 token 预算",
    ],
    dto_mapping_hint: "query -> --search | max_results -> --limit | search_domain_filter -> --include_domains | search_after_date_filter/search_before_date_filter -> --after/--before/--between",
    doc_file: "references/provider-cli/perplexity.yaml",
    summary: "Perplexity Search API (POST /search)",
    platypus_provider_description: "A 档需 Key 高质量主力（默认 RRF 1.5，付费/需 PLATYPUS_PERPLEXITY_API_KEY）。优势：中英文政策、实时新闻与权威事实核验表现突出，原生支持多域包含、双边日期以及国家/语言过滤。劣势：排除域名走本地后筛，按次计费成本偏高。",
    adapter: &ADAPTER,
};
