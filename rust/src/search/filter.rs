use crate::search::date::{calendar_day, utc_day};
use crate::search::types::{CommonDTO, DateCheckMode, HitFields, PreflightError, SitePath, Stats};
use regex::Regex;
use serde_json::Value;
use std::collections::BTreeMap;
use std::sync::OnceLock;
use unicode_normalization::UnicodeNormalization;
use url::{Host, Url};

fn is_unsafe_invisible(c: char) -> bool {
    let cp = c as u32;
    matches!(
        cp,
        0x0000..=0x0008
            | 0x000B
            | 0x000C
            | 0x000E..=0x001F
            | 0x007F..=0x009F
            | 0x00AD
            | 0x200B
            | 0x202A..=0x202E
            | 0x2060
            | 0x2066..=0x2069
            | 0xFEFF
            | 0xE0000..=0xE007F
    )
}

pub fn strip_unsafe_invisible(text: &str) -> String {
    text.chars().filter(|&c| !is_unsafe_invisible(c)).collect()
}

pub fn sanitize_hit_fields(hit: HitFields) -> HitFields {
    let title = hit.title.and_then(|t| {
        let cleaned = strip_unsafe_invisible(&t);
        let trimmed = cleaned.trim();
        if trimmed.is_empty() {
            None
        } else {
            Some(trimmed.to_string())
        }
    });
    let snippet = hit.snippet.and_then(|s| {
        let cleaned = strip_unsafe_invisible(&s);
        if cleaned.is_empty() {
            None
        } else {
            Some(cleaned)
        }
    });
    let truncated = if snippet.is_none() { false } else { hit.truncated };
    HitFields {
        title,
        snippet,
        truncated,
        published_at: hit.published_at,
    }
}

pub fn display(text: &str) -> String {
    let decoded = html_escape::decode_html_entities(text);
    let cleaned = strip_unsafe_invisible(&decoded);
    let nfc: String = cleaned.nfc().collect();
    nfc.split_whitespace().collect::<Vec<_>>().join(" ")
}

pub fn normalize_domain(value: &str) -> Result<String, PreflightError> {
    if !value.is_empty()
        && !value
            .chars()
            .any(|c| c.is_whitespace() || matches!(c, '\\' | '/' | ':' | '?' | '@' | '#' | '%' | '*'))
    {
        if let Ok(Host::Domain(ascii)) = Host::parse(value) {
            let trimmed = ascii.trim_end_matches('.');
            if !trimmed.is_empty()
                && trimmed.len() <= 253
                && trimmed.split('.').all(|seg| {
                    !seg.is_empty()
                        && seg.len() <= 63
                        && !seg.starts_with('-')
                        && !seg.ends_with('-')
                        && seg
                            .bytes()
                            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
                })
            {
                return Ok(trimmed.to_string());
            }
        }
    }
    Err(PreflightError(
        "需要有效主机名，不接受协议、端口、路径或通配符".to_string(),
    ))
}

pub fn matches_domain(host: &str, list: &[String]) -> bool {
    let h = host.to_ascii_lowercase();
    list.iter()
        .any(|d| h == *d || h.ends_with(&format!(".{d}")))
}

pub fn parse_site_path(raw: &str) -> Result<SitePath, PreflightError> {
    let Some(index) = raw.find('/') else {
        return Err(PreflightError(
            "--site_path 需要 主机/路径，不接受查询、片段、通配符或点段".to_string(),
        ));
    };
    if index < 1
        || raw
            .chars()
            .any(|c| c.is_whitespace() || matches!(c, '\\' | '?' | '#' | '*'))
        || raw.split('/').any(|part| {
            let lower = part.to_ascii_lowercase();
            matches!(
                lower.as_str(),
                "." | ".." | "%2e" | "%2e%2e" | ".%2e" | "%2e."
            )
        })
    {
        return Err(PreflightError(
            "--site_path 需要 主机/路径，不接受查询、片段、通配符或点段".to_string(),
        ));
    }
    let host = normalize_domain(&raw[..index])?;
    let parsed = Url::parse(&format!("https://{host}{}", &raw[index..])).map_err(|_| {
        PreflightError("--site_path 需要 主机/路径，不接受查询、片段、通配符或点段".to_string())
    })?;
    let path = parsed.path().trim_end_matches('/').to_string();
    Ok(SitePath { host, path })
}

pub fn format_display_url(url: &Url) -> String {
    let href = url.as_str();
    if let Some(rest) = href.strip_prefix("https://") {
        rest.to_string()
    } else if let Some(rest) = href.strip_prefix("http://") {
        rest.to_string()
    } else {
        href.to_string()
    }
}

fn is_signature_param(key: &str) -> bool {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| {
        Regex::new(r"(?i)signature|^(?:sig|token|policy|expires|auth|x-amz-.+|x-goog-.+)$").unwrap()
    });
    re.is_match(key)
}

fn is_tracking_param(key: &str) -> bool {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| {
        Regex::new(r"(?i)^(?:utm_.*|gclid|fbclid|spm|spm_id_from|from_spmid|vd_source|msclkid|twclid|ttclid|yclid|li_fat_id|igshid|gclsrc|dclid|wbraid|gbraid|mc_cid|mc_eid|mkt_tok|srsltid|ef_id|s_kwcid|ref_src|ref_url|hsCtaTracking|__hsfp|__hssc|__hstc|_ga|_gl)$").unwrap()
    });
    re.is_match(key)
}

pub fn canonical_url(url: &Url) -> String {
    let host = url.host_str().unwrap_or("").trim_end_matches('.');
    let port = match url.port() {
        Some(p) => format!(":{p}"),
        None => String::new(),
    };
    let pathname = url.path().trim_end_matches('/');
    let hash = match url.fragment() {
        Some(f) if f.starts_with('!') || f.starts_with('/') => format!("#{f}"),
        _ => String::new(),
    };

    let mut search = String::new();
    if let Some(query) = url.query() {
        let has_sig = url.query_pairs().any(|(k, _)| is_signature_param(&k));
        if has_sig {
            search = format!("?{query}");
        } else if !query.is_empty() {
            let mut kept: Vec<(String, &str)> = Vec::new();
            for pair in query.split('&') {
                if pair.is_empty() {
                    continue;
                }
                let name = url::form_urlencoded::parse(pair.as_bytes())
                    .next()
                    .map(|(k, _)| k.into_owned())
                    .unwrap_or_default();
                if is_tracking_param(&name) {
                    continue;
                }
                kept.push((name, pair));
            }
            kept.sort_by(|a, b| a.0.cmp(&b.0));
            if !kept.is_empty() {
                let joined = kept.iter().map(|(_, p)| *p).collect::<Vec<_>>().join("&");
                search = format!("?{joined}");
            }
        }
    }

    format!("{host}{port}{pathname}{search}{hash}")
}

pub fn truncate_snippet(raw: &str, max_chars: usize) -> (Option<String>, bool) {
    let cleaned = strip_unsafe_invisible(raw);
    let points: Vec<char> = cleaned.chars().collect();
    let truncated = points.len() > max_chars;
    let slice: String = points.into_iter().take(max_chars).collect();
    let snippet = if slice.is_empty() { None } else { Some(slice) };
    (snippet, truncated)
}

pub fn reject_row(
    common: &CommonDTO,
    date_check: DateCheckMode,
    url: &Url,
    host: &str,
    hit: &HitFields,
) -> Option<&'static str> {
    if !common.domains.include.is_empty() && !matches_domain(host, &common.domains.include) {
        return Some("include_domains");
    }
    if matches_domain(host, &common.domains.exclude) {
        return Some("exclude_domains");
    }
    if let Some(site) = &common.domains.site {
        let path = url.path();
        let path_ok = path == site.path || path.starts_with(&format!("{}/", site.path));
        if host != site.host || !path_ok {
            return Some("site_path");
        }
    }
    if let Some(needle) = &common.title_contains {
        match &hit.title {
            Some(title) if title.to_lowercase().contains(needle.as_str()) => {}
            Some(_) => return Some("title_contains"),
            None => return Some("missing_title"),
        }
    }
    if let Some(needle) = &common.url_contains {
        if !url.as_str().contains(needle.as_str()) {
            return Some("url_contains");
        }
    }
    if date_check != DateCheckMode::None
        && (common.dates.lower.is_some() || common.dates.upper.is_some())
    {
        let day = match date_check {
            DateCheckMode::UtcDay => utc_day(hit.published_at.as_deref()),
            _ => calendar_day(hit.published_at.as_deref()),
        };
        let Some(day) = day else {
            return Some("unknown_date");
        };
        if date_check == DateCheckMode::ExactDay {
            if Some(day.as_str()) != common.dates.lower.as_deref() {
                return Some("outside_dates");
            }
        } else {
            if let Some(lower) = &common.dates.lower {
                if day.as_str() < lower.as_str() {
                    return Some("outside_dates");
                }
            }
            if let Some(upper) = &common.dates.upper {
                if day.as_str() > upper.as_str() {
                    return Some("outside_dates");
                }
            }
        }
    }
    None
}

pub fn create_empty_stats(coefficient: f64, time: Value) -> Stats {
    Stats {
        requested: 0,
        received: 0,
        filtered: 0,
        dropped_by_reason: BTreeMap::new(),
        duplicates: 0,
        accepted: 0,
        elapsed_ms: 0,
        http_status: None,
        coefficient,
        time,
    }
}

pub fn drop_stat(stats: &mut Stats, reason: &str) {
    stats.filtered += 1;
    *stats.dropped_by_reason.entry(reason.to_string()).or_insert(0) += 1;
}

pub fn apply_host_limit_drops(stats: &Stats, dropped_count: usize) -> Stats {
    if dropped_count == 0 {
        return stats.clone();
    }
    let mut next = stats.clone();
    next.filtered += dropped_count;
    next.accepted = next.accepted.saturating_sub(dropped_count);
    *next
        .dropped_by_reason
        .entry("max_per_host".to_string())
        .or_insert(0) += dropped_count;
    next
}

pub fn compute_candidate_count(common: &CommonDTO, has_local_time: bool) -> usize {
    let has_filter = has_local_time
        || common.title_contains.is_some()
        || common.url_contains.is_some()
        || common.domains.site.is_some()
        || common.max_per_host.is_some()
        || !common.domains.include.is_empty()
        || !common.domains.exclude.is_empty();
    let mult = if has_filter { 2 } else { 1 };
    (common.limit * mult).min(10)
}
