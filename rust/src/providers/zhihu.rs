use crate::config::GetConfig;
use crate::providers::{BuiltRequest, WebAdapter, WebProviderDescriptor};
use crate::search::patch::PatchMergeOptions;
use crate::search::types::{
    Capabilities, CliArgument, CommonDTO, HitFields, JsonObject, OptionSpec, PlanResult,
    PreflightError, ProviderPlan, ProviderTier, RawResponseVO, ResponseError, ResponseFormat,
    WebId,
};
use serde_json::Value;

const UNSUPPORTED_REASON: &str = "渠道 zhihu 仅支持渠道专属参数模式，不支持统一搜索 DTO 模型（关键字/域名/时间等标准字段），暂未接入主程序统一执行流";

static OPTIONS: &[OptionSpec] = &[];
static PROTECTED_PATHS: &[&str] = &[];

struct ZhihuAdapter;

impl WebAdapter for ZhihuAdapter {
    fn capabilities(&self) -> Capabilities {
        Capabilities {
            coefficient: 0.0,
            transport: "POST",
            count: "local",
            dates: "unsupported",
            include: "none",
            exclude: "local",
            path_push: false,
            response_kinds: &["chat_completions"],
            request_id: "safe",
            response_format: ResponseFormat::Json,
        }
    }

    fn decode(
        &self,
        _tokens: &[CliArgument],
        _options: &[OptionSpec],
        _protected_paths: &[&'static str],
        _provider_name: &str,
    ) -> Result<JsonObject, PreflightError> {
        Err(PreflightError(UNSUPPORTED_REASON.to_string()))
    }

    fn plan(
        &self,
        _common: &CommonDTO,
        _extra: &JsonObject,
        _coefficient: f64,
        _patch: Option<&PatchMergeOptions<'_>>,
    ) -> Result<PlanResult, PreflightError> {
        Err(PreflightError(UNSUPPORTED_REASON.to_string()))
    }

    fn build_request(
        &self,
        _plan: &ProviderPlan,
        _get_config: &GetConfig,
    ) -> Result<BuiltRequest, String> {
        Err(UNSUPPORTED_REASON.to_string())
    }

    fn extract_rows(
        &self,
        raw: &RawResponseVO,
        _plan: &ProviderPlan,
    ) -> Result<Vec<Value>, ResponseError> {
        Err(ResponseError::invalid(
            UNSUPPORTED_REASON,
            raw.safe_request_id.clone(),
        ))
    }

    fn map_hit(&self, _row: &JsonObject, _max_chars: usize) -> HitFields {
        HitFields {
            title: None,
            snippet: None,
            truncated: false,
            published_at: None,
        }
    }
}

static ADAPTER: ZhihuAdapter = ZhihuAdapter;

pub static DESCRIPTOR: WebProviderDescriptor = WebProviderDescriptor {
    name: WebId::Zhihu,
    tier: ProviderTier::Z,
    supports_unified_dto: false,
    fusion_order: 14,
    required_config: &["PLATYPUS_ZHIHU_API_KEY"],
    options: OPTIONS,
    protected_paths: PROTECTED_PATHS,
    default_params_hint: "Z 档原生专属参数模式（不支持统一 DTO，当前为占位适配器）",
    common_flags_hint: &[],
    dto_mapping_hint: "(不支持统一 DTO 映射)",
    doc_file: "references/provider-cli/zhihu.yaml",
    summary: "Zhihu Zhida (专属参数模式，不支持统一 DTO)",
    platypus_provider_description: "Z 档专属参数特殊渠道（需 PLATYPUS_ZHIHU_API_KEY，supports_unified_dto=false）。知乎直答接口仅支持渠道专属参数模式，不支持统一搜索 DTO（搜索关键字、域名、时间等标准字段），不可参与 --providers 多渠道并发搜索。",
    adapter: &ADAPTER,
};
