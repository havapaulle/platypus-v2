use crate::config::GetConfig;
use crate::providers::helpers::{
    as_text, build_headers, endpoint_url, extract_results_array, require_api_key,
};
use crate::providers::{BuiltRequest, WebAdapter, WebProviderDescriptor};
use crate::search::filter::{compute_candidate_count, display, truncate_snippet};
use crate::search::patch::PatchMergeOptions;
use crate::search::schema::merge_provider_params;
use crate::search::types::{
    AuditTime, Capabilities, CommonDTO, DateCheckMode, HitFields, JsonObject,
    OptionSpec, PlanResult, PreflightError, ProviderPlan, ProviderTier, RawResponseVO,
    ResponseError, ResponseFormat, WebId,
};
use serde_json::{Map, Value, json};
use std::collections::BTreeMap;

static OPTIONS: &[OptionSpec] = &[];

static PROTECTED_PATHS: &[&str] = &[
    "query",
    "numResults",
    "startPublishedDate",
    "endPublishedDate",
    "includeDomains",
    "excludeDomains",
];

struct ExaAdapter;

impl WebAdapter for ExaAdapter {
    fn capabilities(&self) -> Capabilities {
        Capabilities {
            coefficient: 1.5,
            transport: "POST",
            count: "mapped",
            dates: "bounds",
            include: "one",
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
        let count = compute_candidate_count(common, false);
        let mut time_map = BTreeMap::new();
        let mut generated = Map::new();
        if let Some(lower) = &common.dates.lower {
            let v = format!("{lower}T00:00:00.000Z");
            time_map.insert("startPublishedDate".to_string(), Value::String(v.clone()));
            generated.insert("startPublishedDate".to_string(), Value::String(v));
        }
        if let Some(upper) = &common.dates.upper {
            let v = format!("{upper}T23:59:59.999Z");
            time_map.insert("endPublishedDate".to_string(), Value::String(v.clone()));
            generated.insert("endPublishedDate".to_string(), Value::String(v));
        }
        generated.insert("query".to_string(), Value::String(common.query.clone()));
        generated.insert("numResults".to_string(), Value::Number(count.into()));

        let domains: Vec<String> = match &common.domains.site {
            Some(s) => vec![s.host.clone()],
            None => common.domains.include.clone(),
        };
        if domains.len() == 1 {
            generated.insert("includeDomains".to_string(), json!(domains));
        }

        let mut defaults = Map::new();
        defaults.insert("type".to_string(), json!("auto"));
        defaults.insert("contents".to_string(), json!({ "highlights": true }));

        let params = merge_provider_params(OPTIONS, &defaults, &generated, extra, patch)?;
        Ok(PlanResult::Ready(ProviderPlan {
            provider: WebId::Exa,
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
        let api_key = require_api_key(get_config, "PLATYPUS_EXA_API_KEY")?;
        let headers = build_headers(
            &[
                ("Content-Type", "application/json".to_string()),
                ("x-api-key", api_key),
            ],
            "PLATYPUS_EXA_API_KEY",
        )?;
        let url = endpoint_url(
            get_config("PLATYPUS_EXA_BASE_URL"),
            "https://api.exa.ai",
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
        let highlights = row
            .get("highlights")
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
        } else {
            as_text(row.get("text"))
        };
        let (snippet, truncated) = truncate_snippet(&raw_snippet, max_chars);
        let title_str = display(&as_text(row.get("title")));
        let pub_str = as_text(row.get("publishedDate"));
        HitFields {
            title: if title_str.is_empty() { None } else { Some(title_str) },
            snippet,
            truncated,
            published_at: if pub_str.is_empty() { None } else { Some(pub_str) },
        }
    }
}

static ADAPTER: ExaAdapter = ExaAdapter;

pub static DESCRIPTOR: WebProviderDescriptor = WebProviderDescriptor {
    name: WebId::Exa,
    tier: ProviderTier::A,
    supports_unified_dto: true,
    fusion_order: 0,
    required_config: &["PLATYPUS_EXA_API_KEY"],
    options: OPTIONS,
    protected_paths: PROTECTED_PATHS,
    default_params_hint: "type=auto, contents.highlights=true（传入 --contents.highlights.* 对象字段会自动升级覆盖布尔默认）",
    common_flags_hint: &[
        "--objective <文本> — 自然语言检索目标说明（显著提升多跳/复杂检索排序精度）",
        "--type <auto|lite|deep-lite|deep|instant|fast|deep-reasoning> — 搜索模式（deep/deep-reasoning 费用较高）",
        "--contents.highlights.query <文本> / --contents.highlights.maxCharacters <整数> — 定向高亮摘录配置",
        "--additionalQueries <文本>（可重复传参） — 补充查询变体",
        "--contents.text <bool> / --contents.text.maxCharacters <整数> — 返回正文文本（可能增加费用）",
    ],
    dto_mapping_hint: "query -> --search | numResults -> --limit | includeDomains -> --include_domains | excludeDomains -> --exclude_domains | startPublishedDate/endPublishedDate -> --after/--before/--between",
    doc_file: "references/provider-cli/exa.yaml",
    summary: "Exa Web Search (POST /search)",
    platypus_provider_description: "A 档需 Key 高质量主力（默认 RRF 1.5，付费/需 PLATYPUS_EXA_API_KEY）。优势：语义与关键词混合检索精准，技术文档、报错排错、学术论文与长尾召回强，默认返回高信息密度 Markdown highlights，原生支持双边闭区间日期与单域下推。劣势：多域排除仅本地后筛，单家开启 deep/全文/摘要选项费用显著上升。",
    adapter: &ADAPTER,
};
