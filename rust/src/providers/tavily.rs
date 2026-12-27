use crate::config::GetConfig;
use crate::providers::helpers::{
    as_text, build_headers, endpoint_url, extract_results_array, require_api_key,
};
use crate::providers::{BuiltRequest, WebAdapter, WebProviderDescriptor};
use crate::search::date::shift_day;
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
        flag: "search_depth",
        path: &["search_depth"],
        kind: OptionKind::Enum,
        many: false,
        switch: false,
        choices: Some(&["basic", "advanced"]),
        min: None,
        max: None,
        max_items: None,
        max_length: None,
        pattern: None,
        pattern_hint: None,
        excludes: None,
        help: "检索深度（advanced 消耗双倍额度，仅单家可用）",
        default_hint: Some("basic"),
    },
    OptionSpec {
        flag: "topic",
        path: &["topic"],
        kind: OptionKind::Enum,
        many: false,
        switch: false,
        choices: Some(&["general", "news", "finance"]),
        min: None,
        max: None,
        max_items: None,
        max_length: None,
        pattern: None,
        pattern_hint: None,
        excludes: None,
        help: "检索主题",
        default_hint: Some("general"),
    },
    OptionSpec {
        flag: "days",
        path: &["days"],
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
        help: "仅 news 主题有效的最近天数（不能与公共日期混用）",
        default_hint: None,
    },
    OptionSpec {
        flag: "time_range",
        path: &["time_range"],
        kind: OptionKind::Enum,
        many: false,
        switch: false,
        choices: Some(&["day", "week", "month", "year", "d", "w", "m", "y"]),
        min: None,
        max: None,
        max_items: None,
        max_length: None,
        pattern: None,
        pattern_hint: None,
        excludes: None,
        help: "相对时间范围（不能与公共日期混用）",
        default_hint: None,
    },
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
        pattern: None,
        pattern_hint: None,
        excludes: None,
        help: "国家/地区优先",
        default_hint: None,
    },
    OptionSpec {
        flag: "include_raw_content",
        path: &["include_raw_content"],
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
        help: "是否返回原始网页内容",
        default_hint: None,
    },
];

static PROTECTED_PATHS: &[&str] = &[
    "query",
    "max_results",
    "include_domains",
    "exclude_domains",
    "start_date",
    "end_date",
    "filter_by_published_date",
];

struct TavilyAdapter;

impl WebAdapter for TavilyAdapter {
    fn capabilities(&self) -> Capabilities {
        Capabilities {
            coefficient: 1.0,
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
        if common.dates.lower.is_some() || common.dates.upper.is_some() {
            if let Some(lower) = &common.dates.lower {
                let Some(ex_lower) = shift_day(lower, -1) else {
                    return Ok(PlanResult::NotReady(PlanningIssue {
                        kind: PlanningIssueKind::UnsupportedRange,
                        skip_reason: Some(SkipReason::DateRangeUnrepresentable),
                        reason: "Tavily 起始日期无法转换为前一日排他下界".to_string(),
                    }));
                };
                time_map.insert("start_date".to_string(), json!(ex_lower));
                generated.insert("start_date".to_string(), json!(ex_lower));
            }
            if let Some(upper) = &common.dates.upper {
                let Some(ex_upper) = shift_day(upper, 1) else {
                    return Ok(PlanResult::NotReady(PlanningIssue {
                        kind: PlanningIssueKind::UnsupportedRange,
                        skip_reason: Some(SkipReason::DateRangeUnrepresentable),
                        reason: "Tavily 结束日期无法转换为次日排他上界".to_string(),
                    }));
                };
                time_map.insert("end_date".to_string(), json!(ex_upper));
                generated.insert("end_date".to_string(), json!(ex_upper));
            }
            time_map.insert("filter_by_published_date".to_string(), json!(true));
            generated.insert("filter_by_published_date".to_string(), json!(true));
        }

        let count = compute_candidate_count(common, false);
        let domains: Vec<String> = match &common.domains.site {
            Some(s) => vec![s.host.clone()],
            None => common.domains.include.clone(),
        };
        let mut defaults = Map::new();
        defaults.insert("search_depth".to_string(), json!("basic"));
        generated.insert("query".to_string(), json!(common.query));
        generated.insert("max_results".to_string(), json!(count));
        if !domains.is_empty() {
            generated.insert("include_domains".to_string(), json!(domains));
        }

        let params = merge_provider_params(OPTIONS, &defaults, &generated, extra, patch)?;
        if params.contains_key("days")
            && params.get("topic").and_then(|v| v.as_str()) != Some("news")
        {
            return Err(PreflightError("--days 仅在 --topic news 时有效".to_string()));
        }
        if (params.contains_key("days") || params.contains_key("time_range"))
            && (common.dates.lower.is_some() || common.dates.upper.is_some())
        {
            return Err(PreflightError(
                "--days / --time_range 不能与公共日期参数混用".to_string(),
            ));
        }

        Ok(PlanResult::Ready(ProviderPlan {
            provider: WebId::Tavily,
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
        let api_key = require_api_key(get_config, "PLATYPUS_TAVILY_API_KEY")?;
        let headers = build_headers(
            &[
                ("Content-Type", "application/json".to_string()),
                ("Authorization", format!("Bearer {api_key}")),
            ],
            "PLATYPUS_TAVILY_API_KEY",
        )?;
        let url = endpoint_url(
            get_config("PLATYPUS_TAVILY_BASE_URL"),
            "https://api.tavily.com",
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
        let (snippet, truncated) = truncate_snippet(&as_text(row.get("content")), max_chars);
        let title_str = display(&as_text(row.get("title")));
        let pub_str = as_text(row.get("published_date"));
        HitFields {
            title: if title_str.is_empty() { None } else { Some(title_str) },
            snippet,
            truncated,
            published_at: if pub_str.is_empty() { None } else { Some(pub_str) },
        }
    }
}

static ADAPTER: TavilyAdapter = TavilyAdapter;

pub static DESCRIPTOR: WebProviderDescriptor = WebProviderDescriptor {
    name: WebId::Tavily,
    tier: ProviderTier::B,
    supports_unified_dto: true,
    fusion_order: 6,
    required_config: &["PLATYPUS_TAVILY_API_KEY"],
    options: OPTIONS,
    protected_paths: PROTECTED_PATHS,
    summary: "Tavily Search API (POST /search)",
    platypus_provider_description: "B 档需 Key 高性价比兜底（默认 RRF 1.0，需 PLATYPUS_TAVILY_API_KEY，月度免费/低价额度友好）。优势：面向 AI 优化的结构化摘要稳定，默认 search_depth=basic，原生支持多域包含与双边日期筛选。劣势：质量略逊 A 档主力，advanced 模式消耗双倍额度，排除域名仅本地后筛。",
    adapter: &ADAPTER,
};
