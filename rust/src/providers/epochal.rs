use crate::config::GetConfig;
use crate::providers::helpers::{
    as_text, build_headers, endpoint_url, extract_results_array, require_api_key,
};
use crate::providers::{BuiltRequest, WebAdapter, WebProviderDescriptor};
use crate::search::filter::{compute_candidate_count, display, matches_domain, truncate_snippet};
use crate::search::patch::PatchMergeOptions;
use crate::search::schema::merge_provider_params;
use crate::search::types::{
    AuditTime, Capabilities, CommonDTO, DateCheckMode, HitFields, JsonObject,
    OptionSpec, PlanResult, PlanningIssue, PlanningIssueKind, PreflightError, ProviderPlan,
    ProviderTier, RawResponseVO, ResponseError, ResponseFormat, WebId,
};
use serde_json::{Map, Value, json};
use std::collections::BTreeMap;

static OPTIONS: &[OptionSpec] = &[];

static PROTECTED_PATHS: &[&str] = &[
    "query",
    "num_results",
    "domains",
    "exclude_domains",
    "published_after",
    "published_before",
    "max_snippet_characters",
];

struct EpochalAdapter;

impl WebAdapter for EpochalAdapter {
    fn capabilities(&self) -> Capabilities {
        Capabilities {
            coefficient: 1.5,
            transport: "POST",
            count: "mapped",
            dates: "bounds",
            include: "many",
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
            let v = format!("{lower}T00:00:00Z");
            time_map.insert("published_after".to_string(), json!(v));
            generated.insert("published_after".to_string(), json!(v));
        }
        if let Some(upper) = &common.dates.upper {
            let v = format!("{upper}T23:59:59Z");
            time_map.insert("published_before".to_string(), json!(v));
            generated.insert("published_before".to_string(), json!(v));
        }
        generated.insert("query".to_string(), json!(common.query));
        generated.insert("num_results".to_string(), json!(count));

        let domains: Vec<String> = match &common.domains.site {
            Some(s) => vec![s.host.clone()],
            None => common.domains.include.clone(),
        };
        if !domains.is_empty() {
            let effective: Vec<String> = domains
                .into_iter()
                .filter(|d| !matches_domain(d, &common.domains.exclude))
                .collect();
            if effective.is_empty() {
                return Ok(PlanResult::NotReady(PlanningIssue {
                    kind: PlanningIssueKind::Input,
                    skip_reason: None,
                    reason: "域名或站点路径条件互斥".to_string(),
                }));
            }
            generated.insert("domains".to_string(), json!(effective));
        }
        if !common.domains.exclude.is_empty() {
            generated.insert("exclude_domains".to_string(), json!(common.domains.exclude));
        }

        let mut defaults = Map::new();
        defaults.insert("include_text".to_string(), json!(false));
        if (1..=10000).contains(&common.snippet_max_chars) {
            defaults.insert(
                "max_snippet_characters".to_string(),
                json!(common.snippet_max_chars),
            );
        }

        let params = merge_provider_params(OPTIONS, &defaults, &generated, extra, patch)?;
        Ok(PlanResult::Ready(ProviderPlan {
            provider: WebId::Epochal,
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
        let api_key = require_api_key(get_config, "PLATYPUS_EPOCHAL_API_KEY")?;
        let headers = build_headers(
            &[
                ("Content-Type", "application/json".to_string()),
                ("x-api-key", api_key),
            ],
            "PLATYPUS_EPOCHAL_API_KEY",
        )?;
        let url = endpoint_url(
            get_config("PLATYPUS_EPOCHAL_BASE_URL"),
            "https://api.epochal.com",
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

static ADAPTER: EpochalAdapter = EpochalAdapter;

pub static DESCRIPTOR: WebProviderDescriptor = WebProviderDescriptor {
    name: WebId::Epochal,
    tier: ProviderTier::A,
    supports_unified_dto: true,
    fusion_order: 3,
    required_config: &["PLATYPUS_EPOCHAL_API_KEY"],
    options: OPTIONS,
    protected_paths: PROTECTED_PATHS,
    default_params_hint: "include_text=false, max_snippet_characters=<snippet_max_chars>",
    common_flags_hint: &[
        "--categories <类别>（可重复传参） — 垂直分类（company|news|research paper|github|pdf|personal site|financial report）",
        "--languages <语言码>（可重复传参） — 语言代码过滤（如 zh, en）",
        "--location <国家码或坐标对象> — 地域定向（如 US, CN）",
        "--include_text <bool> — 是否抓取页面全文（开启会显著增加费用）",
    ],
    dto_mapping_hint: "query -> --search | num_results -> --limit | domains -> --include_domains | exclude_domains -> --exclude_domains | published_after/published_before -> --after/--before/--between | max_snippet_characters -> --snippet_max_chars",
    doc_file: "references/provider-cli/epochal.yaml",
    summary: "Epochal Live Search (POST /v1/search)",
    platypus_provider_description: "A 档需 Key 高质量主力（默认 RRF 1.5，付费/需 PLATYPUS_EPOCHAL_API_KEY）。优势：一手权威来源、中文政策与 7 类垂直筛选能力强，原生支持多域包含/排除与双边秒级日期，默认 include_text=false 控费。劣势：付费额度较紧，开启全文抓取会显著增加成本。",
    adapter: &ADAPTER,
};
