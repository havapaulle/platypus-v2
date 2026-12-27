use crate::config::GetConfig;
use crate::providers::helpers::{
    as_object, as_text, assert_object_body, build_get_url, build_headers, endpoint_url,
    require_api_key,
};
use crate::providers::{BuiltRequest, WebAdapter, WebProviderDescriptor};
use crate::safe_http::safe_request_id;
use crate::search::filter::{compute_candidate_count, display, truncate_snippet};
use crate::search::patch::PatchMergeOptions;
use crate::search::schema::merge_provider_params;
use crate::search::types::{
    AuditTime, Capabilities, CommonDTO, DateCheckMode, HitFields, JsonObject, OptionKind,
    OptionSpec, PlanResult, PlanningIssue, PlanningIssueKind, PreflightError, ProviderPlan,
    ProviderTier, RawResponseVO, ResponseError, ResponseFormat, SkipReason, WebId,
};
use regex::Regex;
use serde_json::{Map, Value, json};
use std::collections::BTreeMap;
use std::sync::OnceLock;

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
        help: "国家/地区代码（如 US, CN）",
        default_hint: None,
    },
    OptionSpec {
        flag: "search_lang",
        path: &["search_lang"],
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
        help: "搜索语言代码（如 en, zh-hans）",
        default_hint: None,
    },
    OptionSpec {
        flag: "ui_lang",
        path: &["ui_lang"],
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
        help: "界面语言代码",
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
        flag: "result_filter",
        path: &["result_filter"],
        kind: OptionKind::Enum,
        many: false,
        switch: false,
        choices: Some(&["web", "news"]),
        min: None,
        max: None,
        max_items: None,
        max_length: None,
        pattern: None,
        pattern_hint: None,
        excludes: None,
        help: "结果区块类型（单家可切换 news）",
        default_hint: Some("web"),
    },
    OptionSpec {
        flag: "offset",
        path: &["offset"],
        kind: OptionKind::Int,
        many: false,
        switch: false,
        choices: None,
        min: Some(0.0),
        max: Some(9.0),
        max_items: None,
        max_length: None,
        pattern: None,
        pattern_hint: None,
        excludes: None,
        help: "分页偏移量 (0-9)",
        default_hint: None,
    },
];

static PROTECTED_PATHS: &[&str] = &["q", "count", "freshness"];

fn brave_site_query(query: &str, domains: &[String]) -> String {
    if domains.is_empty() {
        return query.to_string();
    }
    let clause = if domains.len() == 1 {
        format!("site:{}", domains[0])
    } else {
        format!(
            "({})",
            domains
                .iter()
                .map(|d| format!("site:{d}"))
                .collect::<Vec<_>>()
                .join(" OR ")
        )
    };
    let combined = format!("{query} {clause}");
    if combined.chars().count() <= 400 {
        combined
    } else {
        query.to_string()
    }
}

struct BraveAdapter;

impl WebAdapter for BraveAdapter {
    fn capabilities(&self) -> Capabilities {
        Capabilities {
            coefficient: 1.0,
            transport: "GET",
            count: "mapped",
            dates: "sentinel",
            include: "siteQuery",
            exclude: "local",
            path_push: false,
            response_kinds: &["web", "news"],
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
        let mut time_map = BTreeMap::new();
        let mut generated = Map::new();
        if common.dates.lower.is_some() || common.dates.upper.is_some() {
            let from = common.dates.lower.as_deref().unwrap_or("1970-01-01");
            let to = common
                .dates
                .upper
                .as_deref()
                .unwrap_or(common.dates.today.as_str());
            if from > to {
                return Ok(PlanResult::NotReady(PlanningIssue {
                    kind: PlanningIssueKind::UnsupportedRange,
                    skip_reason: Some(SkipReason::BraveDateRange),
                    reason: "Brave 单边日期超过哨兵范围（1970-01-01 / 今天 UTC）".to_string(),
                }));
            }
            let f = format!("{from}to{to}");
            time_map.insert("freshness".to_string(), json!(f));
            generated.insert("freshness".to_string(), json!(f));
        }

        let count = compute_candidate_count(common, false);
        let domains: Vec<String> = match &common.domains.site {
            Some(s) => vec![s.host.clone()],
            None => common.domains.include.clone(),
        };
        let mut defaults = Map::new();
        defaults.insert("result_filter".to_string(), json!("web"));
        generated.insert("q".to_string(), json!(brave_site_query(&common.query, &domains)));
        generated.insert("count".to_string(), json!(count));

        let params = merge_provider_params(OPTIONS, &defaults, &generated, extra, patch)?;
        let rf = params
            .get("result_filter")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        if rf != "web" && rf != "news" {
            return Err(PreflightError(
                "Brave result_filter 仅支持 web 或 news".to_string(),
            ));
        }

        Ok(PlanResult::Ready(ProviderPlan {
            provider: WebId::Brave,
            params,
            count,
            coefficient,
            time: AuditTime::Map(time_map),
            date_check: DateCheckMode::None,
            filters: common.clone(),
            response_kind: rf,
        }))
    }

    fn build_request(
        &self,
        plan: &ProviderPlan,
        get_config: &GetConfig,
    ) -> Result<BuiltRequest, String> {
        let api_key = require_api_key(get_config, "PLATYPUS_BRAVE_API_KEY")?;
        let headers = build_headers(
            &[
                ("Accept", "application/json".to_string()),
                ("X-Subscription-Token", api_key),
            ],
            "PLATYPUS_BRAVE_API_KEY",
        )?;
        let base = endpoint_url(
            get_config("PLATYPUS_BRAVE_BASE_URL"),
            "https://api.search.brave.com",
            "/res/v1/web/search",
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
        plan: &ProviderPlan,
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
        let block = if plan.response_kind == "news" {
            "news"
        } else {
            "web"
        };
        let query_obj = as_object(root.get("query"));
        if !root.contains_key(block) {
            if plan.response_kind == "news" {
                if root.get("type").and_then(|v| v.as_str()) == Some("search")
                    && query_obj.is_some_and(|q| !q.is_empty())
                {
                    return Ok(Vec::new());
                }
            } else if query_obj
                .and_then(|q| q.get("more_results_available"))
                .and_then(|v| v.as_bool())
                == Some(false)
            {
                return Ok(Vec::new());
            }
        }
        match as_object(root.get(block))
            .and_then(|b| b.get("results"))
            .and_then(|v| v.as_array())
        {
            Some(arr) => Ok(arr.clone()),
            None => Err(ResponseError::invalid("missing results array", req_id)),
        }
    }

    fn map_hit(&self, row: &JsonObject, max_chars: usize) -> HitFields {
        static TAG_RE: OnceLock<Regex> = OnceLock::new();
        let tag_re = TAG_RE.get_or_init(|| Regex::new(r"(?i)</?[a-z][^<>]*>").unwrap());
        let raw_desc = as_text(row.get("description"));
        let clean_desc = display(&tag_re.replace_all(&raw_desc, ""));
        let (snippet, truncated) = truncate_snippet(&clean_desc, max_chars);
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

static ADAPTER: BraveAdapter = BraveAdapter;

pub static DESCRIPTOR: WebProviderDescriptor = WebProviderDescriptor {
    name: WebId::Brave,
    tier: ProviderTier::B,
    supports_unified_dto: true,
    fusion_order: 5,
    required_config: &["PLATYPUS_BRAVE_API_KEY"],
    options: OPTIONS,
    protected_paths: PROTECTED_PATHS,
    summary: "Brave Web Search (GET /res/v1/web/search)",
    platypus_provider_description: "B 档需 Key 高性价比兜底（默认 RRF 1.0，需 PLATYPUS_BRAVE_API_KEY，性价比高/带免费或低价配额）。优势：独立爬虫索引、延迟低，通用网页与英文新闻线索强（单家可切 --result_filter news），支持 freshness 日期区间与 site: 域名下推。劣势：摘要较短，域名排除走本地后筛，单边日期受 1970-01-01/今天哨兵约束。",
    adapter: &ADAPTER,
};
