use crate::config::GetConfig;
use crate::providers::{
    WebProviderDescriptor, anysearch, bing_web, brave, doubao, epochal, exa, keenable, linkup,
    parallel, parallel_free, perplexity, tavily, tinyfish, you, zhihu,
};
use crate::search::flags::is_reserved_flag;
use crate::search::types::{ProviderListItemDTO, ProviderTier, WebId};
use std::collections::HashSet;

const FORBIDDEN_OPTION_SEGMENTS: &[&str] = &["__proto__", "constructor", "prototype"];

pub fn validate_registry() -> Result<(), String> {
    let mut names = HashSet::new();
    let mut fusion_orders = HashSet::new();
    for desc in all_descriptors() {
        if !names.insert(desc.name) {
            return Err(format!("重复注册渠道: {}", desc.name));
        }
        if desc.platypus_provider_description.trim().is_empty() {
            return Err(format!("渠道缺少 platypusProviderDescription: {}", desc.name));
        }
        if desc.tier == ProviderTier::C {
            if !desc.required_config.is_empty() {
                return Err(format!("C 档免 Key 渠道不应配置 requiredConfig: {}", desc.name));
            }
        } else if desc.required_config.is_empty() {
            return Err(format!("渠道缺少 requiredConfig: {}", desc.name));
        }
        if !fusion_orders.insert(desc.fusion_order) {
            return Err(format!("重复 fusionOrder: {}", desc.fusion_order));
        }
        let coeff = desc.adapter.capabilities().coefficient;
        if desc.supports_unified_dto {
            if !coeff.is_finite() || coeff <= 0.0 {
                return Err(format!("渠道 RRF 系数非法: {}", desc.name));
            }
        } else if !coeff.is_finite() || coeff < 0.0 {
            return Err(format!("渠道 RRF 系数非法: {}", desc.name));
        }
        validate_provider_options(desc.name.as_str(), desc.options, desc.protected_paths)?;
    }
    Ok(())
}

fn validate_provider_options(
    provider: &str,
    specs: &[crate::search::types::OptionSpec],
    protected_paths: &[&str],
) -> Result<(), String> {
    let mut seen = HashSet::new();
    let mut seen_paths = HashSet::new();
    for spec in specs {
        if !seen.insert(spec.flag) {
            return Err(format!("渠道 {provider} 重复定义选项: {}", spec.flag));
        }
        if spec.flag.is_empty() || spec.flag.starts_with('.') || spec.flag.ends_with('.') {
            return Err(format!("渠道 {provider} 选项名非法: {}", spec.flag));
        }
        if spec.path.is_empty()
            || spec
                .path
                .iter()
                .any(|s| s.is_empty() || FORBIDDEN_OPTION_SEGMENTS.contains(s))
        {
            return Err(format!("渠道 {provider} 选项路径非法: {}", spec.flag));
        }
        let dot_path = spec.path.join(".");
        if dot_path != spec.flag {
            return Err(format!("渠道 {provider} 选项名与路径不一致: {}", spec.flag));
        }
        if !seen_paths.insert(dot_path.clone()) {
            return Err(format!("渠道 {provider} 选项路径冲突: {dot_path}"));
        }
        let first_seg = spec.path[0];
        if is_reserved_flag(spec.flag) || is_reserved_flag(first_seg) {
            return Err(format!("渠道 {provider} 选项 {} 与保留名冲突", spec.flag));
        }
        if protected_paths.iter().any(|p| {
            *p == dot_path
                || dot_path.starts_with(&format!("{p}."))
                || p.starts_with(&format!("{dot_path}."))
        }) {
            return Err(format!("渠道 {provider} 选项 {} 与受保护路径冲突", spec.flag));
        }
    }
    Ok(())
}

pub fn all_descriptors() -> &'static [&'static WebProviderDescriptor] {
    static ALL: &[&WebProviderDescriptor] = &[
        &exa::DESCRIPTOR,
        &keenable::DESCRIPTOR,
        &perplexity::DESCRIPTOR,
        &epochal::DESCRIPTOR,
        &parallel::DESCRIPTOR,
        &brave::DESCRIPTOR,
        &tavily::DESCRIPTOR,
        &anysearch::DESCRIPTOR,
        &you::DESCRIPTOR,
        &tinyfish::DESCRIPTOR,
        &linkup::DESCRIPTOR,
        &parallel_free::DESCRIPTOR,
        &bing_web::DESCRIPTOR,
        &zhihu::DESCRIPTOR,
        &doubao::DESCRIPTOR,
    ];
    ALL
}

pub fn find_web_provider(id: WebId) -> Option<&'static WebProviderDescriptor> {
    all_descriptors().iter().copied().find(|d| d.name == id)
}

pub fn is_unified_web_provider(id: WebId) -> bool {
    find_web_provider(id).is_some_and(|d| d.supports_unified_dto)
}

pub fn get_web_provider(id: WebId) -> &'static WebProviderDescriptor {
    find_web_provider(id).expect("registered WebId")
}

pub fn all_web_provider_ids() -> Vec<WebId> {
    let mut list: Vec<&WebProviderDescriptor> = all_descriptors().to_vec();
    list.sort_by_key(|d| d.fusion_order);
    list.into_iter().map(|d| d.name).collect()
}

pub fn unified_web_provider_ids() -> Vec<WebId> {
    let mut list: Vec<&WebProviderDescriptor> = all_descriptors()
        .iter()
        .copied()
        .filter(|d| d.supports_unified_dto)
        .collect();
    list.sort_by_key(|d| d.fusion_order);
    list.into_iter().map(|d| d.name).collect()
}

pub fn all_providers_sorted() -> Vec<&'static WebProviderDescriptor> {
    let mut list: Vec<&WebProviderDescriptor> = all_descriptors().to_vec();
    list.sort_by(|a, b| a.tier.cmp(&b.tier).then_with(|| a.name.as_str().cmp(b.name.as_str())));
    list
}

pub fn get_web_providers_by_tier(tier: ProviderTier) -> Vec<&'static WebProviderDescriptor> {
    all_providers_sorted()
        .into_iter()
        .filter(|d| d.tier == tier)
        .collect()
}

pub fn default_rrf_coefficient(id: WebId) -> f64 {
    get_web_provider(id).adapter.capabilities().coefficient
}

pub fn format_provider_list(get_config: &GetConfig) -> Vec<ProviderListItemDTO> {
    all_providers_sorted()
        .into_iter()
        .map(|desc| {
            let configured = desc.required_config.iter().all(|env_var| {
                get_config(env_var)
                    .map(|v| !v.trim().is_empty())
                    .unwrap_or(false)
            });
            let caps = desc.adapter.capabilities();
            ProviderListItemDTO {
                name: desc.name,
                tier: desc.tier,
                tier_label: desc.tier.label(),
                free: desc.tier == ProviderTier::C,
                supports_unified_dto: desc.supports_unified_dto,
                configured,
                required_config: desc.required_config.to_vec(),
                default_rrf_coefficient: caps.coefficient,
                dates_support: caps.dates,
                summary: desc.summary,
                platypus_provider_description: desc.platypus_provider_description,
            }
        })
        .collect()
}

pub fn collect_configured_secrets(get_config: &GetConfig) -> Vec<String> {
    let mut set = HashSet::new();
    let mut add = |raw: Option<String>| {
        if let Some(r) = raw {
            let trimmed = r.trim().to_string();
            if !trimmed.is_empty() {
                set.insert(trimmed.clone());
                if r != trimmed {
                    set.insert(r);
                }
            }
        }
    };
    add(get_config("PLATYPUS_AI_API_KEY"));
    for desc in all_descriptors() {
        for env_name in desc.required_config {
            add(get_config(env_name));
        }
    }
    set.into_iter().collect()
}
