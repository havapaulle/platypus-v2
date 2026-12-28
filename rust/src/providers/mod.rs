pub mod anysearch;
pub mod bing_web;
pub mod brave;
pub mod doubao;
pub mod epochal;
pub mod exa;
pub mod helpers;
pub mod keenable;
pub mod linkup;
pub mod parallel;
pub mod parallel_free;
pub mod perplexity;
pub mod quark;
pub mod registry;
pub mod tavily;
pub mod tinyfish;
pub mod you;
pub mod zhihu;

use crate::config::GetConfig;
use crate::search::patch::PatchMergeOptions;
use crate::search::types::{
    Capabilities, CliArgument, CommonDTO, HitFields, JsonObject, OptionSpec, PlanResult,
    PreflightError, ProviderPlan, ProviderTier, RawResponseVO, ResponseError, WebId,
};
use async_trait::async_trait;
use http::HeaderMap;
use serde_json::Value;

pub struct BuiltRequest {
    pub method: reqwest::Method,
    pub url: String,
    pub headers: HeaderMap,
    pub body: Option<String>,
}

#[async_trait]
pub trait WebAdapter: Send + Sync {
    fn capabilities(&self) -> Capabilities;

    fn patch_scalar_only(&self) -> bool {
        false
    }

    fn decode(
        &self,
        tokens: &[CliArgument],
        options: &[OptionSpec],
        protected_paths: &[&'static str],
        provider_name: &str,
    ) -> Result<JsonObject, PreflightError> {
        crate::search::schema::decode_extension_args(provider_name, options, protected_paths, tokens)
    }

    fn plan(
        &self,
        common: &CommonDTO,
        extra: &JsonObject,
        coefficient: f64,
        patch: Option<&PatchMergeOptions<'_>>,
    ) -> Result<PlanResult, PreflightError>;

    fn build_request(
        &self,
        plan: &ProviderPlan,
        get_config: &GetConfig,
    ) -> Result<BuiltRequest, String>;

    fn has_custom_read_response(&self) -> bool {
        false
    }

    async fn read_response(
        &self,
        _response: reqwest::Response,
        _safe_request_id: Option<String>,
        _plan: &ProviderPlan,
    ) -> Result<Value, ResponseError> {
        Err(ResponseError::invalid("read_response not implemented", None))
    }

    fn extract_rows(
        &self,
        raw: &RawResponseVO,
        plan: &ProviderPlan,
    ) -> Result<Vec<Value>, ResponseError>;

    fn extract_origin_payload(&self, _raw: &RawResponseVO, _plan: &ProviderPlan) -> Option<Value> {
        None
    }

    fn has_custom_origin_payload(&self) -> bool {
        false
    }

    fn map_hit(&self, row: &JsonObject, max_chars: usize) -> HitFields;
}

pub struct WebProviderDescriptor {
    pub name: WebId,
    pub tier: ProviderTier,
    /// 是否支持统一搜索 DTO 模型（关键字/域名/时间等标准字段）；仅支持统一 DTO 的渠道可参与 `--providers` 多渠道并发融合。
    pub supports_unified_dto: bool,
    pub fusion_order: usize,
    pub required_config: &'static [&'static str],
    pub options: &'static [OptionSpec],
    pub protected_paths: &'static [&'static str],
    pub default_params_hint: &'static str,
    pub common_flags_hint: &'static [&'static str],
    pub dto_mapping_hint: &'static str,
    pub doc_file: &'static str,
    pub summary: &'static str,
    pub platypus_provider_description: &'static str,
    pub adapter: &'static dyn WebAdapter,
}
