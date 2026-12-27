use crate::config::GetConfig;
use crate::providers::helpers::{
    as_text, assert_object_body, build_headers, endpoint_url, require_api_key,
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
        flag: "mode",
        path: &["mode"],
        kind: OptionKind::Enum,
        many: false,
        switch: false,
        choices: Some(&["fast", "turbo", "basic", "advanced"]),
        min: None,
        max: None,
        max_items: None,
        max_length: None,
        pattern: None,
        pattern_hint: None,
        excludes: None,
        help: "计费档位（默认 fast 控费，升级档位仅限单家）",
        default_hint: Some("fast"),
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
        max_length: None,
        pattern: None,
        pattern_hint: None,
        excludes: None,
        help: "检索目标描述",
        default_hint: None,
    },
    OptionSpec {
        flag: "max_chars_total",
        path: &["max_chars_total"],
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
        help: "总摘要字符数上限",
        default_hint: None,
    },
];

static PROTECTED_PATHS: &[&str] = &["search_queries", "advanced_settings"];

struct ParallelAdapter;

impl WebAdapter for ParallelAdapter {
    fn capabilities(&self) -> Capabilities {
        Capabilities {
            coefficient: 1.5,
            transport: "POST",
            count: "mapped",
            dates: "lowerOnly",
            include: "many",
            exclude: "push",
            path_push: true,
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
        let has_upper = common.dates.upper.is_some();
        let count = compute_candidate_count(common, has_upper);

        let mut source_policy = Map::new();
        if let Some(site) = &common.domains.site {
            source_policy.insert(
                "include_domains".to_string(),
                json!([format!("{}{}", site.host, site.path)]),
            );
        } else if !common.domains.include.is_empty() {
            source_policy.insert("include_domains".to_string(), json!(common.domains.include));
        }
        if !common.domains.exclude.is_empty() {
            source_policy.insert("exclude_domains".to_string(), json!(common.domains.exclude));
        }
        if let Some(lower) = &common.dates.lower {
            source_policy.insert("after_date".to_string(), json!(lower));
        }

        let mut adv = Map::new();
        adv.insert("max_results".to_string(), json!(count));
        if !source_policy.is_empty() {
            adv.insert("source_policy".to_string(), Value::Object(source_policy));
        }

        let mut defaults = Map::new();
        defaults.insert("mode".to_string(), json!("fast"));
        let mut generated = Map::new();
        generated.insert("search_queries".to_string(), json!([common.query]));
        generated.insert("advanced_settings".to_string(), Value::Object(adv));

        let time = match (&common.dates.lower, &common.dates.upper) {
            (Some(l), Some(_)) => {
                let mut m = BTreeMap::new();
                m.insert("after_date".to_string(), json!(l));
                m.insert("before".to_string(), json!("local"));
                AuditTime::Map(m)
            }
            (Some(l), None) => {
                let mut m = BTreeMap::new();
                m.insert("after_date".to_string(), json!(l));
                AuditTime::Map(m)
            }
            (None, Some(_)) => AuditTime::Local("local".to_string()),
            (None, None) => AuditTime::empty_map(),
        };

        let params = merge_provider_params(OPTIONS, &defaults, &generated, extra, patch)?;
        Ok(PlanResult::Ready(ProviderPlan {
            provider: WebId::Parallel,
            params,
            count,
            coefficient,
            time,
            date_check: if has_upper {
                DateCheckMode::CalendarDay
            } else {
                DateCheckMode::None
            },
            filters: common.clone(),
            response_kind: "results".to_string(),
        }))
    }

    fn build_request(
        &self,
        plan: &ProviderPlan,
        get_config: &GetConfig,
    ) -> Result<BuiltRequest, String> {
        let api_key = require_api_key(get_config, "PLATYPUS_PARALLEL_API_KEY")?;
        let headers = build_headers(
            &[
                ("Content-Type", "application/json".to_string()),
                ("x-api-key", api_key),
            ],
            "PLATYPUS_PARALLEL_API_KEY",
        )?;
        let url = endpoint_url(
            get_config("PLATYPUS_PARALLEL_BASE_URL"),
            "https://api.parallel.ai",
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
        if root.get("type").and_then(|v| v.as_str()) == Some("error")
            || root
                .get("error")
                .is_some_and(|v| !v.is_null() && v != &Value::Bool(false))
        {
            return Err(ResponseError::upstream(None, req_id));
        }
        match root.get("results").and_then(|v| v.as_array()) {
            Some(arr) => Ok(arr.clone()),
            None => Err(ResponseError::invalid("missing results array", req_id)),
        }
    }

    fn map_hit(&self, row: &JsonObject, max_chars: usize) -> HitFields {
        let raw_snippet = row
            .get("excerpts")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .map(|x| as_text(Some(x)))
                    .filter(|s| !s.is_empty())
                    .collect::<Vec<_>>()
                    .join("\n\n")
            })
            .unwrap_or_default();
        let (snippet, truncated) = truncate_snippet(&raw_snippet, max_chars);
        let title_str = display(&as_text(row.get("title")));
        let pub_str = as_text(row.get("publish_date"));
        HitFields {
            title: if title_str.is_empty() { None } else { Some(title_str) },
            snippet,
            truncated,
            published_at: if pub_str.is_empty() { None } else { Some(pub_str) },
        }
    }
}

static ADAPTER: ParallelAdapter = ParallelAdapter;

pub static DESCRIPTOR: WebProviderDescriptor = WebProviderDescriptor {
    name: WebId::Parallel,
    tier: ProviderTier::A,
    supports_unified_dto: true,
    fusion_order: 4,
    required_config: &["PLATYPUS_PARALLEL_API_KEY"],
    options: OPTIONS,
    protected_paths: PROTECTED_PATHS,
    summary: "Parallel Search v1 (POST /v1/search)",
    platypus_provider_description: "A 档需 Key 高质量主力（默认 RRF 1.5，付费/需 PLATYPUS_PARALLEL_API_KEY）。优势：中英文质量与长摘录均处第一梯队，原生支持多域包含/排除、站点路径前缀及日期下界（上界本地复核），速率上限远高于免 Key 版 parallel_free。劣势：默认锁定 fast 档控费，升级 basic/advanced 或超额按量扣费较高。",
    adapter: &ADAPTER,
};
