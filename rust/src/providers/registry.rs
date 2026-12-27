use crate::config::GetConfig;
use crate::providers::{
    WebProviderDescriptor, anysearch, bing_web, brave, epochal, exa, keenable, linkup, parallel,
    parallel_free, perplexity, quark, tavily, tinyfish, you,
};
use crate::search::types::{ProviderListItemDTO, ProviderTier, WebId};
use std::collections::HashSet;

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
        &quark::DESCRIPTOR,
    ];
    ALL
}

pub fn get_web_provider(id: WebId) -> &'static WebProviderDescriptor {
    all_descriptors()
        .iter()
        .copied()
        .find(|d| d.name == id)
        .expect("all WebId variants registered")
}

pub fn all_web_provider_ids() -> Vec<WebId> {
    let mut list: Vec<&WebProviderDescriptor> = all_descriptors().to_vec();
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
