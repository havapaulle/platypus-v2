use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::BTreeMap;
use std::fmt;

pub type JsonObject = Map<String, Value>;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WebId {
    Exa,
    Keenable,
    Perplexity,
    Epochal,
    Parallel,
    Brave,
    Tavily,
    Anysearch,
    You,
    Tinyfish,
    Linkup,
    ParallelFree,
    BingWeb,
    Quark,
    Zhihu,
    Doubao,
}

impl WebId {
    pub const ALL: &'static [WebId] = &[
        WebId::Exa,
        WebId::Keenable,
        WebId::Perplexity,
        WebId::Epochal,
        WebId::Parallel,
        WebId::Brave,
        WebId::Tavily,
        WebId::Anysearch,
        WebId::You,
        WebId::Tinyfish,
        WebId::Linkup,
        WebId::ParallelFree,
        WebId::BingWeb,
        WebId::Quark,
        WebId::Zhihu,
        WebId::Doubao,
    ];

    pub fn as_str(&self) -> &'static str {
        match self {
            WebId::Exa => "exa",
            WebId::Keenable => "keenable",
            WebId::Perplexity => "perplexity",
            WebId::Epochal => "epochal",
            WebId::Parallel => "parallel",
            WebId::Brave => "brave",
            WebId::Tavily => "tavily",
            WebId::Anysearch => "anysearch",
            WebId::You => "you",
            WebId::Tinyfish => "tinyfish",
            WebId::Linkup => "linkup",
            WebId::ParallelFree => "parallel_free",
            WebId::BingWeb => "bing_web",
            WebId::Quark => "quark",
            WebId::Zhihu => "zhihu",
            WebId::Doubao => "doubao",
        }
    }

    pub fn from_name(s: &str) -> Option<WebId> {
        match s {
            "exa" => Some(WebId::Exa),
            "keenable" => Some(WebId::Keenable),
            "perplexity" => Some(WebId::Perplexity),
            "epochal" => Some(WebId::Epochal),
            "parallel" => Some(WebId::Parallel),
            "brave" => Some(WebId::Brave),
            "tavily" => Some(WebId::Tavily),
            "anysearch" => Some(WebId::Anysearch),
            "you" => Some(WebId::You),
            "tinyfish" => Some(WebId::Tinyfish),
            "linkup" => Some(WebId::Linkup),
            "parallel_free" => Some(WebId::ParallelFree),
            "bing_web" => Some(WebId::BingWeb),
            "quark" => Some(WebId::Quark),
            "zhihu" => Some(WebId::Zhihu),
            "doubao" => Some(WebId::Doubao),
            _ => None,
        }
    }
}

impl fmt::Display for WebId {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub enum ProviderTier {
    A,
    B,
    C,
    Z,
}

impl ProviderTier {
    pub fn label(&self) -> &'static str {
        match self {
            ProviderTier::A => "需 Key 高质量",
            ProviderTier::B => "需 Key 高性价比",
            ProviderTier::C => "免费兜底免 Key",
            ProviderTier::Z => "专属参数特殊渠道",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ResponseFormat {
    Json,
    Text,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DateWindowSource {
    None,
    Bounds,
    Between,
}

#[derive(Debug, Clone)]
pub struct DateWindowVO {
    pub source: DateWindowSource,
    pub lower: Option<String>,
    pub upper: Option<String>,
    pub today: String,
}

#[derive(Debug, Clone)]
pub struct SitePath {
    pub host: String,
    pub path: String,
}

#[derive(Debug, Clone)]
pub struct DomainFilterVO {
    pub include: Vec<String>,
    pub exclude: Vec<String>,
    pub site: Option<SitePath>,
}

#[derive(Debug, Clone)]
pub enum Selection {
    Single {
        name: WebId,
    },
    Fusion {
        names: Vec<WebId>,
        coefficients: BTreeMap<WebId, f64>,
    },
}

impl Selection {
    pub fn mode_str(&self) -> &'static str {
        match self {
            Selection::Single { .. } => "single",
            Selection::Fusion { .. } => "fusion",
        }
    }

    pub fn names(&self) -> Vec<WebId> {
        match self {
            Selection::Single { name } => vec![*name],
            Selection::Fusion { names, .. } => names.clone(),
        }
    }
}

#[derive(Debug, Clone)]
pub struct CommonDTO {
    pub query: String,
    pub limit: usize,
    pub snippet_max_chars: usize,
    pub max_per_host: Option<usize>,
    pub title_contains: Option<String>,
    pub url_contains: Option<String>,
    pub domains: DomainFilterVO,
    pub dates: DateWindowVO,
}

#[derive(Debug, Clone)]
pub struct CliArgument {
    pub path: String,
    pub raw: Option<String>,
}

#[derive(Debug, Clone, Default)]
pub struct AIRequestDTO {
    pub enabled: bool,
    pub prompt: Option<String>,
    pub timeout_raw: Option<String>,
}

#[derive(Debug, Clone)]
pub struct PatchInput {
    pub source: &'static str,
    pub value: JsonObject,
}

#[derive(Debug, Clone)]
pub struct SearchRequestDTO {
    pub selection: Selection,
    pub common: CommonDTO,
    pub extension: Option<Vec<CliArgument>>,
    pub patch: Option<PatchInput>,
    pub provider_timeout_ms: u64,
    pub ai: AIRequestDTO,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OptionKind {
    Text,
    Int,
    Number,
    Bool,
    Enum,
    Day,
}

impl OptionKind {
    pub fn as_str(&self) -> &'static str {
        match self {
            OptionKind::Text => "text",
            OptionKind::Int => "int",
            OptionKind::Number => "number",
            OptionKind::Bool => "bool",
            OptionKind::Enum => "enum",
            OptionKind::Day => "day",
        }
    }
}

#[derive(Debug, Clone)]
pub struct OptionSpec {
    pub flag: &'static str,
    pub path: &'static [&'static str],
    pub kind: OptionKind,
    pub many: bool,
    pub switch: bool,
    pub choices: Option<&'static [&'static str]>,
    pub min: Option<f64>,
    pub max: Option<f64>,
    pub max_items: Option<usize>,
    pub max_length: Option<usize>,
    pub pattern: Option<&'static str>,
    pub pattern_hint: Option<&'static str>,
    pub excludes: Option<&'static [&'static str]>,
    pub help: &'static str,
    pub default_hint: Option<&'static str>,
}

#[derive(Debug, Clone)]
pub struct Capabilities {
    pub coefficient: f64,
    pub transport: &'static str,
    pub count: &'static str,
    pub dates: &'static str,
    pub include: &'static str,
    pub exclude: &'static str,
    pub path_push: bool,
    pub response_kinds: &'static [&'static str],
    pub request_id: &'static str,
    pub response_format: ResponseFormat,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(untagged)]
pub enum AuditTime {
    Null,
    Local(String),
    Map(BTreeMap<String, Value>),
}

impl AuditTime {
    pub fn empty_map() -> Self {
        AuditTime::Map(BTreeMap::new())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DateCheckMode {
    None,
    UtcDay,
    CalendarDay,
    ExactDay,
}

#[derive(Debug, Clone)]
pub struct ProviderPlan {
    pub provider: WebId,
    pub params: JsonObject,
    pub count: usize,
    pub coefficient: f64,
    pub time: AuditTime,
    pub date_check: DateCheckMode,
    pub filters: CommonDTO,
    pub response_kind: String,
}

#[derive(Debug, Clone)]
pub struct RawResponseVO {
    pub status: u16,
    pub safe_request_id: Option<String>,
    pub content_type: Option<String>,
    pub body: Value,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PlanningIssueKind {
    Input,
    UnsupportedRange,
    Plan,
}

#[derive(Debug, Clone)]
pub struct PlanningIssue {
    pub kind: PlanningIssueKind,
    pub skip_reason: Option<SkipReason>,
    pub reason: String,
}

#[derive(Debug, Clone)]
pub enum PlanResult {
    Ready(ProviderPlan),
    NotReady(PlanningIssue),
}

#[derive(Debug, Clone)]
pub struct HitFields {
    pub title: Option<String>,
    pub snippet: Option<String>,
    pub truncated: bool,
    pub published_at: Option<String>,
}

#[derive(Debug, Clone)]
pub struct NormalizedHitVO {
    pub url: String,
    pub title: Option<String>,
    pub snippet: Option<String>,
    pub truncated: bool,
    pub published_at: Option<String>,
}

#[derive(Debug, Clone)]
pub struct VoteVO {
    pub canonical_url: String,
    pub host: String,
    pub hit: NormalizedHitVO,
    pub provider: WebId,
    pub source_rank: usize,
    pub contribution: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ResultVO {
    pub rank: usize,
    pub score: Option<f64>,
    pub url: String,
    pub title: Option<String>,
    pub snippet: Option<String>,
    pub truncated: bool,
    pub published_at: Option<String>,
    pub providers: Vec<WebId>,
    pub source_ranks: BTreeMap<String, usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cleaned_snippet: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FailureKind {
    RequestError,
    NetworkError,
    Timeout,
    HttpError,
    InvalidJson,
    UpstreamError,
    InvalidResponse,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FailureVO {
    pub provider: WebId,
    pub kind: FailureKind,
    pub http_status: Option<u16>,
    pub reason: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SkipReason {
    NotConfigured,
    BraveDateRange,
    LinkupDateRange,
    DateRangeUnrepresentable,
    DateNotSupported,
    PlanFailed,
}

impl SkipReason {
    pub fn as_str(&self) -> &'static str {
        match self {
            SkipReason::NotConfigured => "not_configured",
            SkipReason::BraveDateRange => "brave_date_range",
            SkipReason::LinkupDateRange => "linkup_date_range",
            SkipReason::DateRangeUnrepresentable => "date_range_unrepresentable",
            SkipReason::DateNotSupported => "date_not_supported",
            SkipReason::PlanFailed => "plan_failed",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SkipVO {
    pub provider: WebId,
    pub reason: SkipReason,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Stats {
    pub requested: usize,
    pub received: usize,
    pub filtered: usize,
    pub dropped_by_reason: BTreeMap<String, usize>,
    pub duplicates: usize,
    pub accepted: usize,
    pub elapsed_ms: u64,
    pub http_status: Option<u16>,
    pub coefficient: f64,
    pub time: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProviderStatsVO {
    pub requested: usize,
    pub received: usize,
    pub filtered: usize,
    pub dropped_by_reason: BTreeMap<String, usize>,
    pub duplicates: usize,
    pub accepted: usize,
    pub elapsed_ms: u64,
    pub http_status: Option<u16>,
    pub coefficient: f64,
    pub time: Value,
    pub status: String,
    pub reason: Option<String>,
}

#[derive(Debug, Clone)]
pub enum OutcomeVO {
    Ok {
        provider: WebId,
        votes: Vec<VoteVO>,
        stats: Stats,
        origin_payload: Option<Value>,
    },
    Failed {
        provider: WebId,
        failure: FailureVO,
        stats: Stats,
        origin_payload: Option<Value>,
    },
    Skipped {
        provider: WebId,
        skip: SkipVO,
        stats: Stats,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AIStatusVO {
    pub status: String,
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UnifiedResponseDTO {
    pub schema_version: u8,
    pub mode: String,
    pub ok: bool,
    pub successful_providers: Vec<WebId>,
    pub failures: Vec<FailureVO>,
    pub skipped: Vec<SkipVO>,
    pub providers: BTreeMap<String, ProviderStatsVO>,
    pub limit: usize,
    pub unique_candidates: usize,
    pub results: Vec<ResultVO>,
    pub shortfall: usize,
    pub shortfall_reason: Option<String>,
    pub ai: AIStatusVO,
    pub ai_error_log: Option<String>,
    pub provider_origin_response_file_path: BTreeMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProviderListItemDTO {
    pub name: WebId,
    pub tier: ProviderTier,
    pub tier_label: &'static str,
    pub free: bool,
    pub supports_unified_dto: bool,
    pub configured: bool,
    pub required_config: Vec<&'static str>,
    pub default_rrf_coefficient: f64,
    pub dates_support: &'static str,
    pub summary: &'static str,
    pub platypus_provider_description: &'static str,
}

#[derive(Debug, Clone)]
pub struct PreflightError(pub String);

impl fmt::Display for PreflightError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for PreflightError {}

#[derive(Debug, Clone)]
pub struct ResponseError {
    pub kind: FailureKind,
    pub detail: Option<String>,
    pub code: Option<i64>,
    pub request_id: Option<String>,
}

impl ResponseError {
    pub fn upstream(code: Option<i64>, request_id: Option<String>) -> Self {
        Self {
            kind: FailureKind::UpstreamError,
            detail: None,
            code,
            request_id,
        }
    }

    pub fn upstream_detail(detail: impl Into<String>, request_id: Option<String>) -> Self {
        Self {
            kind: FailureKind::UpstreamError,
            detail: Some(detail.into()),
            code: None,
            request_id,
        }
    }

    pub fn invalid(detail: impl Into<String>, request_id: Option<String>) -> Self {
        Self {
            kind: FailureKind::InvalidResponse,
            detail: Some(detail.into()),
            code: None,
            request_id,
        }
    }
}

impl fmt::Display for ResponseError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(
            f,
            "{}",
            self.detail.as_deref().unwrap_or(match self.kind {
                FailureKind::UpstreamError => "upstream_error",
                _ => "invalid_response",
            })
        )
    }
}

impl std::error::Error for ResponseError {}
