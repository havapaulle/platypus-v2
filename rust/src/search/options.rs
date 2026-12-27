use crate::config::GetConfig;
use crate::providers::registry::{
    all_web_provider_ids, default_rrf_coefficient, find_web_provider, get_web_provider,
    get_web_providers_by_tier, is_unified_web_provider, unified_web_provider_ids,
};
use crate::search::date::parse_date_window;
use crate::search::filter::{display, matches_domain, normalize_domain, parse_site_path};
use crate::search::flags::is_common_flag;
use crate::search::patch::{load_patch_file_sync, parse_patch_text};
use crate::search::types::{
    AIRequestDTO, CliArgument, CommonDTO, DomainFilterVO, PatchInput, PreflightError, ProviderTier,
    SearchRequestDTO, Selection, WebId,
};
use crate::CLI_COMMAND;
use serde_json::Value;
use std::collections::{BTreeMap, HashMap, HashSet};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum QueryLanguage {
    Zh,
    En,
    Other,
}

fn is_han(c: char) -> bool {
    let cp = c as u32;
    matches!(
        cp,
        0x3400..=0x4DBF
            | 0x4E00..=0x9FFF
            | 0xF900..=0xFAFF
            | 0x20000..=0x2A6DF
            | 0x2A700..=0x2B73F
            | 0x2B740..=0x2B81F
            | 0x2B820..=0x2CEAF
            | 0x2CEB0..=0x2EBEF
            | 0x30000..=0x3134F
            | 0x31350..=0x323AF
    )
}

pub fn detect_query_language(query: &str) -> QueryLanguage {
    let mut total: usize = 0;
    let mut han: usize = 0;
    let mut latin: usize = 0;
    for ch in query.chars() {
        if ch.is_whitespace() {
            continue;
        }
        total += 1;
        if is_han(ch) {
            han += 1;
        } else if ch.is_ascii_alphabetic() {
            latin += 1;
        }
    }
    if total == 0 {
        return QueryLanguage::Other;
    }
    if han * 100 >= total * 51 {
        return QueryLanguage::Zh;
    }
    if latin * 100 >= total * 51 {
        return QueryLanguage::En;
    }
    QueryLanguage::Other
}

fn resolve_coefficients_config(
    config: &GetConfig,
    lang: QueryLanguage,
) -> Option<(&'static str, String)> {
    match lang {
        QueryLanguage::Zh => {
            if let Some(raw) = config("PLATYPUS_RRF_COEFFICIENTS_ZH") {
                if !raw.trim().is_empty() {
                    return Some(("PLATYPUS_RRF_COEFFICIENTS_ZH", raw));
                }
            }
        }
        QueryLanguage::En => {
            if let Some(raw) = config("PLATYPUS_RRF_COEFFICIENTS_EN") {
                if !raw.trim().is_empty() {
                    return Some(("PLATYPUS_RRF_COEFFICIENTS_EN", raw));
                }
            }
        }
        QueryLanguage::Other => {}
    }
    if let Some(raw) = config("PLATYPUS_RRF_COEFFICIENTS") {
        if !raw.trim().is_empty() {
            return Some(("PLATYPUS_RRF_COEFFICIENTS", raw));
        }
    }
    None
}

fn parse_coefficients(
    config: &GetConfig,
    lang: QueryLanguage,
) -> Result<BTreeMap<WebId, f64>, PreflightError> {
    let mut map = BTreeMap::new();
    for id in unified_web_provider_ids() {
        map.insert(id, default_rrf_coefficient(id));
    }
    let Some((env_name, raw)) = resolve_coefficients_config(config, lang) else {
        return Ok(map);
    };
    let parsed: Value = serde_json::from_str(&raw).map_err(|_| {
        PreflightError(format!("{env_name} 必须为支持的渠道名到正数的 JSON 对象"))
    })?;
    let Value::Object(obj) = parsed else {
        return Err(PreflightError(format!(
            "{env_name} 必须为支持的渠道名到正数的 JSON 对象"
        )));
    };
    for (key, value) in obj {
        let Some(id) = WebId::from_name(&key).filter(|id| is_unified_web_provider(*id)) else {
            return Err(PreflightError(format!(
                "{env_name} 必须为支持的渠道名到正数的 JSON 对象"
            )));
        };
        let Some(num) = value.as_f64() else {
            return Err(PreflightError(format!(
                "{env_name} 必须为支持的渠道名到正数的 JSON 对象"
            )));
        };
        if !num.is_finite() || num <= 0.0 {
            return Err(PreflightError(format!(
                "{env_name} 必须为支持的渠道名到正数的 JSON 对象"
            )));
        }
        map.insert(id, num);
    }
    Ok(map)
}

fn parse_positive_int(raw: &str, flag: &str, max: usize) -> Result<usize, PreflightError> {
    if raw.is_empty() || !raw.bytes().all(|b| b.is_ascii_digit()) {
        return Err(PreflightError(format!("--{flag} 必须为 1-{max} 的整数")));
    }
    let value: usize = raw
        .parse()
        .map_err(|_| PreflightError(format!("--{flag} 必须为 1-{max} 的整数")))?;
    if value < 1 || value > max {
        return Err(PreflightError(format!("--{flag} 必须为 1-{max} 的整数")));
    }
    Ok(value)
}

enum RawSelection {
    Single(WebId),
    Fusion(Vec<WebId>),
}

fn parse_provider_selection(
    single_raw: Option<&str>,
    multi_raw: Option<&str>,
) -> Result<RawSelection, PreflightError> {
    let all_ids: Vec<&str> = all_web_provider_ids().iter().map(|id| id.as_str()).collect();
    let unified_ids: Vec<&str> = unified_web_provider_ids()
        .iter()
        .map(|id| id.as_str())
        .collect();
    let missing_provider_err = || {
        PreflightError(
            [
                "缺少必填参数 --provider（单渠道）或 --providers（多渠道 / alevel / blevel / clevel / all）。示例：".to_string(),
                format!("  单渠道: {CLI_COMMAND} --provider exa --search '关键词'"),
                format!("  多渠道: {CLI_COMMAND} --providers exa,tavily --search '关键词'"),
                format!("  档位: {CLI_COMMAND} --providers alevel --search '关键词'（alevel 高质量 / blevel 高性价比 / clevel 免费兜底）"),
                format!("  全渠道: {CLI_COMMAND} --providers all --search '关键词'"),
                format!("支持统一 DTO 的渠道: {}", unified_ids.join(", ")),
                format!("全部已注册渠道: {}", all_ids.join(", ")),
            ]
            .join("\n"),
        )
    };

    if single_raw.is_some() && multi_raw.is_some() {
        return Err(PreflightError(
            "--provider 与 --providers 不能同时使用".to_string(),
        ));
    }

    if let Some(raw) = single_raw {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            return Err(missing_provider_err());
        }
        if trimmed.contains(',') {
            return Err(PreflightError(
                "--provider 仅支持单个渠道；多渠道请使用 --providers".to_string(),
            ));
        }
        if matches!(trimmed, "all" | "alevel" | "blevel" | "clevel") {
            return Err(PreflightError(format!(
                "--provider 仅支持单个渠道；档位或全渠道请使用 --providers {trimmed}"
            )));
        }
        let Some(id) = WebId::from_name(trimmed).filter(|id| find_web_provider(*id).is_some())
        else {
            return Err(PreflightError(format!(
                "--provider 未知渠道: {trimmed}（支持: {}）",
                all_ids.join(", ")
            )));
        };
        return Ok(RawSelection::Single(id));
    }

    let Some(raw) = multi_raw else {
        return Err(missing_provider_err());
    };
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(missing_provider_err());
    }
    if trimmed == "all" {
        return Ok(RawSelection::Fusion(unified_web_provider_ids()));
    }
    let tier = match trimmed {
        "alevel" => Some(ProviderTier::A),
        "blevel" => Some(ProviderTier::B),
        "clevel" => Some(ProviderTier::C),
        _ => None,
    };
    if let Some(t) = tier {
        return Ok(RawSelection::Fusion(
            get_web_providers_by_tier(t)
                .into_iter()
                .filter(|d| d.supports_unified_dto)
                .map(|d| d.name)
                .collect(),
        ));
    }

    let mut names = Vec::new();
    let mut seen = HashSet::new();
    for part in trimmed.split(',') {
        let item = part.trim();
        if item.is_empty() {
            return Err(PreflightError("--providers 包含空渠道名".to_string()));
        }
        if matches!(item, "all" | "alevel" | "blevel" | "clevel") {
            return Err(PreflightError(format!(
                "--providers {item} 不能与其他渠道混用"
            )));
        }
        let Some(id) = WebId::from_name(item).filter(|id| find_web_provider(*id).is_some()) else {
            return Err(PreflightError(format!(
                "--providers 仅支持 all / alevel / blevel / clevel 或支持统一 DTO 的渠道: {}",
                unified_ids.join(", ")
            )));
        };
        let desc = get_web_provider(id);
        if !desc.supports_unified_dto {
            return Err(PreflightError(format!(
                "渠道 {item} 不支持统一搜索 DTO 模型（仅支持渠道专属参数模式），不能作为 --providers 多渠道并发搜索成员"
            )));
        }
        if !seen.insert(id) {
            return Err(PreflightError(format!("--providers 不允许重复渠道: {item}")));
        }
        names.push(id);
    }
    Ok(RawSelection::Fusion(names))
}

fn parse_domain_inputs(raws: &[String], flag: &str) -> Result<Vec<String>, PreflightError> {
    if raws.is_empty() {
        return Ok(Vec::new());
    }
    let has_json = raws.iter().any(|item| item.trim().starts_with('['));
    let raw_list: Vec<String> = if has_json {
        if raws.len() > 1 {
            return Err(PreflightError(format!(
                "--{flag} 不能混用 JSON 数组与重复选项写法"
            )));
        }
        let parsed: Value = serde_json::from_str(&raws[0])
            .map_err(|_| PreflightError(format!("--{flag} 无效的 JSON 数组")))?;
        let Value::Array(arr) = parsed else {
            return Err(PreflightError(format!(
                "--{flag} 必须为 1-20 项主机名数组"
            )));
        };
        if arr.is_empty() || arr.len() > 20 {
            return Err(PreflightError(format!(
                "--{flag} 必须为 1-20 项主机名数组"
            )));
        }
        let mut out = Vec::with_capacity(arr.len());
        for item in arr {
            let Some(s) = item.as_str() else {
                return Err(PreflightError(format!(
                    "--{flag} 数组项必须为字符串主机名"
                )));
            };
            out.push(s.to_string());
        }
        out
    } else {
        if raws.len() > 20 {
            return Err(PreflightError(format!("--{flag} 最多支持 20 项主机名")));
        }
        raws.to_vec()
    };

    let mut dedup = Vec::new();
    let mut seen = HashSet::new();
    for item in raw_list {
        let norm = normalize_domain(&item)?;
        if seen.insert(norm.clone()) {
            dedup.push(norm);
        }
    }
    Ok(dedup)
}

pub fn parse_search_request(
    args: &[String],
    config: &GetConfig,
    provider_timeout_ms: u64,
    ai: AIRequestDTO,
    today: Option<String>,
) -> Result<SearchRequestDTO, PreflightError> {
    let mut scalars: HashMap<String, String> = HashMap::new();
    let mut include_raws: Vec<String> = Vec::new();
    let mut exclude_raws: Vec<String> = Vec::new();
    let mut extension: Vec<CliArgument> = Vec::new();
    let mut patch_inline: Option<String> = None;
    let mut patch_file: Option<String> = None;

    let mut i = 0;
    while i < args.len() {
        let token = &args[i];
        if !token.starts_with("--") || token == "--" {
            return Err(PreflightError(format!("无效参数: {token}")));
        }
        let (name, eq_val) = match token.find('=') {
            Some(idx) => (&token[2..idx], Some(&token[idx + 1..])),
            None => (&token[2..], None),
        };
        if name.is_empty() || name == "help" {
            return Err(PreflightError(format!("无效参数: {token}")));
        }

        let take_raw = |idx: &mut usize| -> Option<String> {
            if let Some(v) = eq_val {
                return Some(v.to_string());
            }
            if let Some(next) = args.get(*idx + 1) {
                if !next.starts_with("--") {
                    *idx += 1;
                    return Some(next.clone());
                }
            }
            None
        };

        if name == "extra-json" || name == "extra-json-file" {
            let raw = take_raw(&mut i)
                .ok_or_else(|| PreflightError(format!("缺少参数值: --{name}")))?;
            if name == "extra-json" {
                if patch_inline.is_some() {
                    return Err(PreflightError("--extra-json 只能出现一次".to_string()));
                }
                patch_inline = Some(raw);
            } else {
                if patch_file.is_some() {
                    return Err(PreflightError("--extra-json-file 只能出现一次".to_string()));
                }
                patch_file = Some(raw);
            }
            i += 1;
            continue;
        }

        if !is_common_flag(name) {
            let raw = take_raw(&mut i);
            extension.push(CliArgument {
                path: name.to_string(),
                raw,
            });
            i += 1;
            continue;
        }

        let raw =
            take_raw(&mut i).ok_or_else(|| PreflightError(format!("缺少参数值: --{name}")))?;
        if name == "include_domains" {
            include_raws.push(raw);
        } else if name == "exclude_domains" {
            exclude_raws.push(raw);
        } else {
            if scalars.contains_key(name) {
                return Err(PreflightError(format!("重复参数: --{name}")));
            }
            scalars.insert(name.to_string(), raw);
        }
        i += 1;
    }

    let raw_selection = parse_provider_selection(
        scalars.get("provider").map(|s| s.as_str()),
        scalars.get("providers").map(|s| s.as_str()),
    )?;
    let query = match &raw_selection {
        RawSelection::Single(name) if !get_web_provider(*name).supports_unified_dto => {
            let has_standard_dto_flags = scalars.contains_key("search")
                || scalars.contains_key("limit")
                || scalars.contains_key("snippet_max_chars")
                || scalars.contains_key("max_per_host")
                || scalars.contains_key("title_contains")
                || scalars.contains_key("url_contains")
                || scalars.contains_key("site_path")
                || scalars.contains_key("after")
                || scalars.contains_key("before")
                || scalars.contains_key("between")
                || !include_raws.is_empty()
                || !exclude_raws.is_empty();
            if has_standard_dto_flags {
                return Err(PreflightError(format!(
                    "渠道 {} 仅支持渠道专属参数模式，不支持统一搜索 DTO 标准字段（--search / 域名 / 时间等）",
                    name.as_str()
                )));
            }
            String::new()
        }
        _ => scalars
            .get("search")
            .filter(|s| !s.trim().is_empty())
            .cloned()
            .ok_or_else(|| PreflightError("缺少搜索词: --search <文本>".to_string()))?,
    };

    let selection = match raw_selection {
        RawSelection::Single(name) => Selection::Single { name },
        RawSelection::Fusion(names) => {
            let coeffs = parse_coefficients(config, detect_query_language(&query))?;
            Selection::Fusion {
                names,
                coefficients: coeffs,
            }
        }
    };

    if patch_inline.is_some() && patch_file.is_some() {
        return Err(PreflightError(
            "--extra-json 与 --extra-json-file 不能同时使用".to_string(),
        ));
    }
    let has_patch = patch_inline.is_some() || patch_file.is_some();

    match selection {
        Selection::Fusion { .. } => {
            if !extension.is_empty() {
                return Err(PreflightError(format!(
                    "多渠道模式（--providers）不支持渠道专属参数: --{}；请使用 --provider 单渠道请求",
                    extension[0].path
                )));
            }
            if has_patch {
                return Err(PreflightError(
                    "--extra-json / --extra-json-file 仅支持 --provider 单渠道模式".to_string(),
                ));
            }
        }
        Selection::Single { .. } => {
            if has_patch && !extension.is_empty() {
                return Err(PreflightError(
                    "--extra-json / --extra-json-file 与渠道专属参数互斥".to_string(),
                ));
            }
        }
    }

    let patch = if let Some(inline) = patch_inline {
        Some(PatchInput {
            source: "inline",
            value: parse_patch_text(&inline)?,
        })
    } else if let Some(path) = patch_file {
        let content = load_patch_file_sync(&path)?;
        Some(PatchInput {
            source: "file",
            value: parse_patch_text(&content)?,
        })
    } else {
        None
    };

    const MAX_SAFE_INT: usize = 9_007_199_254_740_991;
    let limit = match scalars.get("limit") {
        Some(v) => parse_positive_int(v, "limit", 50)?,
        None => 5,
    };
    let snippet_max_chars = match scalars.get("snippet_max_chars") {
        Some(v) => parse_positive_int(v, "snippet_max_chars", MAX_SAFE_INT)?,
        None => 1000,
    };
    let max_per_host = match scalars.get("max_per_host") {
        Some(v) => Some(parse_positive_int(v, "max_per_host", MAX_SAFE_INT)?),
        None => None,
    };

    let include = parse_domain_inputs(&include_raws, "include_domains")?;
    let exclude = parse_domain_inputs(&exclude_raws, "exclude_domains")?;
    let site = match scalars.get("site_path") {
        Some(v) => Some(parse_site_path(v)?),
        None => None,
    };

    if (!include.is_empty() && include.iter().all(|d| matches_domain(d, &exclude)))
        || site.as_ref().is_some_and(|s| {
            matches_domain(&s.host, &exclude)
                || (!include.is_empty() && !matches_domain(&s.host, &include))
        })
    {
        return Err(PreflightError("域名或站点路径条件互斥".to_string()));
    }

    let title_contains = match scalars.get("title_contains") {
        Some(raw) => {
            if raw.trim().is_empty() {
                return Err(PreflightError("--title_contains 必须为非空文本".to_string()));
            }
            let norm = display(raw).to_lowercase();
            if norm.is_empty() {
                return Err(PreflightError("--title_contains 不能是空标题".to_string()));
            }
            Some(norm)
        }
        None => None,
    };

    let url_contains = match scalars.get("url_contains") {
        Some(raw) => {
            if raw.trim().is_empty() {
                return Err(PreflightError("--url_contains 必须为非空文本".to_string()));
            }
            Some(raw.clone())
        }
        None => None,
    };

    let dates = parse_date_window(
        scalars.get("after").map(|s| s.as_str()),
        scalars.get("before").map(|s| s.as_str()),
        scalars.get("between").map(|s| s.as_str()),
        today,
    )?;

    let common = CommonDTO {
        query,
        limit,
        snippet_max_chars,
        max_per_host,
        title_contains,
        url_contains,
        domains: DomainFilterVO {
            include,
            exclude,
            site,
        },
        dates,
    };

    Ok(SearchRequestDTO {
        selection,
        common,
        extension: if extension.is_empty() {
            None
        } else {
            Some(extension)
        },
        patch,
        provider_timeout_ms,
        ai,
    })
}
