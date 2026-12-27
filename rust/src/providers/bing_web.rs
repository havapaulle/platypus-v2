use crate::config::GetConfig;
use crate::providers::helpers::{
    INLINE_TAG_NAMES, NON_VISIBLE_HTML_TAGS, as_text, build_get_url, build_headers, endpoint_url,
    extract_visible_text, find_first_active_element, find_top_level_active_elements,
    get_element_tokens, has_element_class, is_html_element, normalize_html_text,
    walk_active_elements,
};
use crate::providers::{BuiltRequest, WebAdapter, WebProviderDescriptor};
use crate::search::date::valid_day;
use crate::search::filter::{compute_candidate_count, truncate_snippet};
use crate::search::patch::PatchMergeOptions;
use crate::search::schema::merge_provider_params;
use crate::search::types::{
    AuditTime, Capabilities, CommonDTO, DateCheckMode, HitFields, JsonObject, OptionKind,
    OptionSpec, PlanResult, PlanningIssue, PlanningIssueKind, PreflightError, ProviderPlan,
    ProviderTier, RawResponseVO, ResponseError, ResponseFormat, SkipReason, WebId,
};
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use regex::Regex;
use scraper::{ElementRef, Html, Node};
use serde_json::{Map, Value, json};
use std::sync::OnceLock;
use url::Url;

static OPTIONS: &[OptionSpec] = &[
    OptionSpec {
        flag: "mkt",
        path: &["mkt"],
        kind: OptionKind::Text,
        many: false,
        switch: false,
        choices: None,
        min: None,
        max: None,
        max_items: None,
        max_length: None,
        pattern: Some(r"^[A-Za-z]{2}-[A-Za-z]{2}$"),
        pattern_hint: Some("必须为区域代码（如 en-US, zh-CN）"),
        excludes: None,
        help: "市场区域代码（默认按是否含汉字自动选 zh-CN 或 en-US）",
        default_hint: None,
    },
    OptionSpec {
        flag: "setlang",
        path: &["setlang"],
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
        help: "界面与检索语言（如 en, zh-Hans）",
        default_hint: None,
    },
    OptionSpec {
        flag: "cc",
        path: &["cc"],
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
        help: "国家代码（如 US, CN）",
        default_hint: None,
    },
];

static PROTECTED_PATHS: &[&str] = &["q", "count"];
const BING_BASE_URL: &str = "https://www.bing.com/search";

const BING_CHALLENGE_TAGS: &[&str] = &["div", "form", "section", "main", "iframe", "span"];
const BING_CHALLENGE_CLASS_TOKENS: &[&str] = &[
    "b_captcha",
    "captcha-container",
    "cf-turnstile",
    "cf-challenge",
    "challenge-form",
    "challenge-platform",
    "turnstile-widget",
];

fn contains_ident_token(value: &str, tokens: &[&str]) -> bool {
    let lower = value.to_ascii_lowercase();
    for tok in tokens {
        let mut search_from = 0;
        while let Some(pos) = lower[search_from..].find(tok) {
            let abs_start = search_from + pos;
            let abs_end = abs_start + tok.len();
            let before_ok = abs_start == 0
                || !matches!(
                    lower.as_bytes()[abs_start - 1],
                    b'a'..=b'z' | b'0'..=b'9' | b'_' | b'-'
                );
            let after_ok = abs_end == lower.len()
                || !matches!(
                    lower.as_bytes()[abs_end],
                    b'a'..=b'z' | b'0'..=b'9' | b'_' | b'-'
                );
            if before_ok && after_ok {
                return true;
            }
            search_from = abs_start + 1;
        }
    }
    false
}

fn is_bing_challenge_form_action(raw: &str) -> bool {
    let action = raw.trim();
    if action.is_empty() {
        return false;
    }
    let Ok(base) = Url::parse(BING_BASE_URL) else {
        return false;
    };
    let Ok(parsed) = base.join(action) else {
        return false;
    };
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return false;
    }
    let path_lower = parsed.path().to_ascii_lowercase();
    let decoded_path = percent_decode_lossy(&path_lower);
    if path_lower.contains("captcha")
        || path_lower.contains("challenge")
        || decoded_path.contains("captcha")
        || decoded_path.contains("challenge")
    {
        return true;
    }
    for (k, _) in parsed.query_pairs() {
        if k.to_ascii_lowercase().starts_with("__cf_chl_") {
            return true;
        }
    }
    false
}

fn percent_decode_lossy(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(v) = u8::from_str_radix(hex, 16) {
                    out.push(v);
                    i += 3;
                    continue;
                }
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn is_bing_challenge_src(raw: &str) -> bool {
    let src = raw.trim();
    if src.is_empty() {
        return false;
    }
    let Ok(base) = Url::parse(BING_BASE_URL) else {
        return false;
    };
    let Ok(parsed) = base.join(src) else {
        return false;
    };
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return false;
    }
    let host = parsed
        .host_str()
        .unwrap_or("")
        .trim_end_matches('.')
        .to_ascii_lowercase();
    let path_lower = parsed.path().to_ascii_lowercase();
    if host == "challenges.cloudflare.com"
        && (path_lower.contains("/turnstile/") || path_lower.ends_with("/turnstile"))
    {
        return true;
    }
    path_lower.contains("/cdn-cgi/challenge-platform/") || path_lower.contains("/turing/captcha/")
}

fn has_bing_dom_challenge(doc: &Html) -> bool {
    for el in walk_active_elements(doc.root_element()) {
        let tag = el.value().name();
        if tag == "script" {
            if el
                .value()
                .attr("src")
                .is_some_and(is_bing_challenge_src)
            {
                return true;
            }
            continue;
        }
        if BING_CHALLENGE_TAGS.contains(&tag) {
            if get_element_tokens(el, "class")
                .iter()
                .any(|c| BING_CHALLENGE_CLASS_TOKENS.contains(&c.as_str()))
            {
                return true;
            }
            for attr in ["id", "name"] {
                if el
                    .value()
                    .attr(attr)
                    .is_some_and(|v| contains_ident_token(v, BING_CHALLENGE_CLASS_TOKENS))
                {
                    return true;
                }
            }
        }
        if tag == "form"
            && el
                .value()
                .attr("action")
                .is_some_and(is_bing_challenge_form_action)
        {
            return true;
        }
        if tag == "iframe"
            && el
                .value()
                .attr("src")
                .is_some_and(is_bing_challenge_src)
        {
            return true;
        }
    }
    false
}

fn has_bing_empty_dom(doc: &Html) -> bool {
    walk_active_elements(doc.root_element())
        .into_iter()
        .any(|el| matches!(el.value().name(), "li" | "div") && has_element_class(el, "b_no"))
}

fn visible_challenge_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?i)\b(?:please solve the challenge|verify you are human|complete the security check|unusual traffic from your computer|are you a robot)\b|请完成(?:安全|人机)验证|请验证您是人类").unwrap()
    })
}

fn empty_text_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?i)there\s+are\s+no\s+results\s+for|没有与此相关的结果|没有找到与此相关的结果")
            .unwrap()
    })
}

struct InlineLeaf {
    text: String,
    inline_ids: Vec<usize>,
}

fn collect_bing_visible_runs(root: ElementRef<'_>) -> Vec<Vec<InlineLeaf>> {
    let mut runs: Vec<Vec<InlineLeaf>> = Vec::new();
    let mut current: Vec<InlineLeaf> = Vec::new();
    let mut next_id: usize = 1;

    fn visit(
        el: ElementRef<'_>,
        inlines: &[usize],
        runs: &mut Vec<Vec<InlineLeaf>>,
        current: &mut Vec<InlineLeaf>,
        next_id: &mut usize,
    ) {
        for child in el.children() {
            match child.value() {
                Node::Text(t) => {
                    if !t.text.is_empty() {
                        current.push(InlineLeaf {
                            text: t.text.to_string(),
                            inline_ids: inlines.to_vec(),
                        });
                    }
                }
                Node::Element(_) => {
                    if let Some(child_el) = ElementRef::wrap(child) {
                        if !is_html_element(child_el)
                            || NON_VISIBLE_HTML_TAGS.contains(&child_el.value().name())
                        {
                            if !current.is_empty() {
                                runs.push(std::mem::take(current));
                            }
                            continue;
                        }
                        if INLINE_TAG_NAMES.contains(&child_el.value().name()) {
                            let id = *next_id;
                            *next_id += 1;
                            let mut next_inlines = inlines.to_vec();
                            next_inlines.push(id);
                            visit(child_el, &next_inlines, runs, current, next_id);
                        } else {
                            if !current.is_empty() {
                                runs.push(std::mem::take(current));
                            }
                            visit(child_el, &[], runs, current, next_id);
                            if !current.is_empty() {
                                runs.push(std::mem::take(current));
                            }
                        }
                    }
                }
                _ => {}
            }
        }
    }

    visit(root, &[], &mut runs, &mut current, &mut next_id);
    if !current.is_empty() {
        runs.push(current);
    }
    runs
}

fn is_echo_prefix_delim(s: &str) -> bool {
    s.chars().all(|c| {
        c.is_whitespace()
            || matches!(
                c,
                ':' | '：' | '"' | '\'' | '“' | '‘' | '「' | '『' | '【' | '（' | '('
            )
    })
}

fn strip_leading_echoed_phrase(text: &str) -> &str {
    for (idx, ch) in text.char_indices() {
        if matches!(ch, '.' | '。' | '!' | '！' | '?' | '？') {
            let after = idx + ch.len_utf8();
            let rest = &text[after..];
            if rest.is_empty() || rest.starts_with(char::is_whitespace) {
                return rest;
            }
        }
    }
    ""
}

fn analyze_bing_visible_text(doc: &Html) -> (bool, String) {
    let runs = collect_bing_visible_runs(doc.root_element());
    let mut has_empty = false;
    let mut parts = Vec::new();

    for run in runs {
        let joined: String = run.iter().map(|l| l.text.as_str()).collect();
        let Some(m) = empty_text_re().find(&joined) else {
            let norm = normalize_html_text(&joined);
            if !norm.is_empty() {
                parts.push(norm);
            }
            continue;
        };
        has_empty = true;
        let match_end = m.end();
        let mut offset = 0usize;
        let mut end_leaf_idx = run.len() - 1;
        let mut end_offset = run[end_leaf_idx].text.len();
        for (i, leaf) in run.iter().enumerate() {
            let next_offset = offset + leaf.text.len();
            if match_end <= next_offset {
                end_leaf_idx = i;
                end_offset = match_end - offset;
                break;
            }
            offset = next_offset;
        }
        let end_leaf = &run[end_leaf_idx];
        let mut kept = String::new();
        for leaf in &run[..end_leaf_idx] {
            kept.push_str(&leaf.text);
        }
        let rest_in_same = &end_leaf.text[end_offset..];
        if !is_echo_prefix_delim(rest_in_same) {
            kept.push_str(&end_leaf.text[..end_offset]);
            kept.push_str(strip_leading_echoed_phrase(rest_in_same));
            for leaf in &run[end_leaf_idx + 1..] {
                kept.push_str(&leaf.text);
            }
        } else {
            kept.push_str(&end_leaf.text);
            let mut next_idx = end_leaf_idx + 1;
            while next_idx < run.len() && is_echo_prefix_delim(&run[next_idx].text) {
                kept.push_str(&run[next_idx].text);
                next_idx += 1;
            }
            if let Some(echo_leaf) = run.get(next_idx) {
                let echo_wrapper = echo_leaf
                    .inline_ids
                    .iter()
                    .find(|id| !end_leaf.inline_ids.contains(id))
                    .copied();
                if let Some(wrapper_id) = echo_wrapper {
                    let mut skip_idx = next_idx;
                    while skip_idx < run.len() && run[skip_idx].inline_ids.contains(&wrapper_id) {
                        skip_idx += 1;
                    }
                    for leaf in &run[skip_idx..] {
                        kept.push_str(&leaf.text);
                    }
                } else {
                    kept.push_str(strip_leading_echoed_phrase(&echo_leaf.text));
                    for leaf in &run[next_idx + 1..] {
                        kept.push_str(&leaf.text);
                    }
                }
            }
        }
        let norm = normalize_html_text(&kept);
        if !norm.is_empty() {
            parts.push(norm);
        }
    }

    (has_empty, normalize_html_text(&parts.join(" ")))
}

fn is_bing_redirect_url(url: &Url) -> bool {
    let host = url
        .host_str()
        .unwrap_or("")
        .trim_end_matches('.')
        .to_ascii_lowercase();
    (host == "bing.com" || host.ends_with(".bing.com"))
        && (url.path() == "/ck/a" || url.path().starts_with("/ck/a/"))
}

fn decode_strict_base64url_utf8(payload: &str) -> Option<String> {
    if payload.is_empty() {
        return None;
    }
    let eq_count = payload.chars().rev().take_while(|&c| c == '=').count();
    if eq_count > 2 {
        return None;
    }
    let unpadded = &payload[..payload.len() - eq_count];
    if unpadded.is_empty()
        || !unpadded
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        return None;
    }
    if eq_count > 0 && payload.len() % 4 != 0 {
        return None;
    }
    if unpadded.len() % 4 == 1 {
        return None;
    }
    let bytes = URL_SAFE_NO_PAD.decode(unpadded).ok()?;
    if URL_SAFE_NO_PAD.encode(&bytes) != unpadded {
        return None;
    }
    String::from_utf8(bytes).ok()
}

pub fn decode_bing_decoded_href(href: &str) -> String {
    let trimmed = href.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let direct = Url::parse(trimmed).ok();
    let candidate = if let Some(ref u) = direct {
        Some(u.clone())
    } else {
        let lower = trimmed.to_ascii_lowercase();
        if lower == "/ck/a"
            || lower.starts_with("/ck/a?")
            || lower.starts_with("/ck/a/")
            || lower.starts_with("/ck/a#")
            || trimmed.starts_with("//")
        {
            Url::parse("https://www.bing.com")
                .ok()
                .and_then(|b| b.join(trimmed).ok())
        } else {
            None
        }
    };
    let Some(cand) = candidate else {
        return String::new();
    };
    if !is_bing_redirect_url(&cand) {
        return if direct.is_some() {
            trimmed.to_string()
        } else {
            String::new()
        };
    }
    let Some((_, u_val)) = cand.query_pairs().find(|(k, _)| k == "u") else {
        return String::new();
    };
    let Some(rest) = u_val.strip_prefix("a1") else {
        return String::new();
    };
    if rest.is_empty() {
        return String::new();
    }
    let Some(decoded) = decode_strict_base64url_utf8(rest) else {
        return String::new();
    };
    let target = decoded.trim();
    let Ok(target_url) = Url::parse(target) else {
        return String::new();
    };
    let host = target_url.host_str().unwrap_or("").trim_end_matches('.');
    if (target_url.scheme() == "https" || target_url.scheme() == "http")
        && target_url.username().is_empty()
        && target_url.password().is_none()
        && !host.is_empty()
        && !is_bing_redirect_url(&target_url)
    {
        target_url.to_string()
    } else {
        String::new()
    }
}

pub fn decode_bing_target_url(raw_href: &str) -> String {
    let decoded = html_escape::decode_html_entities(raw_href);
    decode_bing_decoded_href(&decoded)
}

fn parse_bing_date(raw: &str) -> Option<String> {
    let text = normalize_html_text(raw);
    if text.is_empty() {
        return None;
    }
    if valid_day(&text) {
        return Some(text);
    }
    static YMD_RE: OnceLock<Regex> = OnceLock::new();
    let ymd_re = YMD_RE.get_or_init(|| Regex::new(r"^(\d{4})[年/.-](\d{1,2})[月/.-](\d{1,2})日?$").unwrap());
    if let Some(c) = ymd_re.captures(&text) {
        let iso = format!(
            "{}-{:0>2}-{:0>2}",
            &c[1],
            &c[2],
            &c[3]
        );
        return if valid_day(&iso) { Some(iso) } else { None };
    }
    static MDY_RE: OnceLock<Regex> = OnceLock::new();
    let mdy_re = MDY_RE.get_or_init(|| Regex::new(r"^([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})$").unwrap());
    if let Some(c) = mdy_re.captures(&text) {
        let mon = match c[1].to_ascii_lowercase().as_str() {
            "jan" | "january" => Some("01"),
            "feb" | "february" => Some("02"),
            "mar" | "march" => Some("03"),
            "apr" | "april" => Some("04"),
            "may" => Some("05"),
            "jun" | "june" => Some("06"),
            "jul" | "july" => Some("07"),
            "aug" | "august" => Some("08"),
            "sep" | "sept" | "september" => Some("09"),
            "oct" | "october" => Some("10"),
            "nov" | "november" => Some("11"),
            "dec" | "december" => Some("12"),
            _ => None,
        };
        if let Some(mm) = mon {
            let iso = format!("{}-{}-{:0>2}", &c[3], mm, &c[2]);
            return if valid_day(&iso) { Some(iso) } else { None };
        }
    }
    None
}

fn build_bing_query(query: &str, include: &[String], exclude: &[String]) -> String {
    let mut out = query.to_string();
    if !include.is_empty() {
        let clause = if include.len() == 1 {
            format!("site:{}", include[0])
        } else {
            format!(
                "({})",
                include
                    .iter()
                    .map(|d| format!("site:{d}"))
                    .collect::<Vec<_>>()
                    .join(" OR ")
            )
        };
        let combined = format!("{out} {clause}");
        if combined.chars().count() <= 400 {
            out = combined;
        }
    }
    if !exclude.is_empty() {
        let clause = exclude
            .iter()
            .map(|d| format!("-site:{d}"))
            .collect::<Vec<_>>()
            .join(" ");
        let combined = format!("{out} {clause}");
        if combined.chars().count() <= 400 {
            out = combined;
        }
    }
    out
}

fn contains_han(s: &str) -> bool {
    s.chars().any(|c| {
        matches!(
            c as u32,
            0x3400..=0x4DBF | 0x4E00..=0x9FFF | 0xF900..=0xFAFF | 0x20000..=0x2EBEF
        )
    })
}

struct BingWebAdapter;

impl WebAdapter for BingWebAdapter {
    fn capabilities(&self) -> Capabilities {
        Capabilities {
            coefficient: 0.5,
            transport: "GET",
            count: "mapped",
            dates: "unsupported",
            include: "siteQuery",
            exclude: "push",
            path_push: false,
            response_kinds: &["html"],
            request_id: "safe",
            response_format: ResponseFormat::Text,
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
        if common.dates.lower.is_some() || common.dates.upper.is_some() {
            return Ok(PlanResult::NotReady(PlanningIssue {
                kind: PlanningIssueKind::UnsupportedRange,
                skip_reason: Some(SkipReason::DateNotSupported),
                reason: "bing_web 不支持日期范围筛选（上游无精确日期参数且网页摘要缺少可靠发布日期）".to_string(),
            }));
        }

        let count = compute_candidate_count(common, false);
        let domains: Vec<String> = match &common.domains.site {
            Some(s) => vec![s.host.clone()],
            None => common.domains.include.clone(),
        };
        let mut defaults = Map::new();
        defaults.insert(
            "mkt".to_string(),
            json!(if contains_han(&common.query) {
                "zh-CN"
            } else {
                "en-US"
            }),
        );
        let mut generated = Map::new();
        generated.insert(
            "q".to_string(),
            json!(build_bing_query(&common.query, &domains, &common.domains.exclude)),
        );
        generated.insert("count".to_string(), json!(count));

        let params = merge_provider_params(OPTIONS, &defaults, &generated, extra, patch)?;
        Ok(PlanResult::Ready(ProviderPlan {
            provider: WebId::BingWeb,
            params,
            count,
            coefficient,
            time: AuditTime::Null,
            date_check: DateCheckMode::None,
            filters: common.clone(),
            response_kind: "html".to_string(),
        }))
    }

    fn build_request(
        &self,
        plan: &ProviderPlan,
        get_config: &GetConfig,
    ) -> Result<BuiltRequest, String> {
        let base = endpoint_url(
            get_config("PLATYPUS_BING_WEB_BASE_URL"),
            "https://www.bing.com",
            "/search",
        )?;
        let url = build_get_url(&base, &plan.params)?;
        let is_zh = plan
            .params
            .get("mkt")
            .and_then(|v| v.as_str())
            .is_some_and(|m| m.to_ascii_lowercase().starts_with("zh"));
        let headers = build_headers(
            &[
                (
                    "User-Agent",
                    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36".to_string(),
                ),
                (
                    "Accept",
                    "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8".to_string(),
                ),
                (
                    "Accept-Language",
                    if is_zh {
                        "zh-CN,zh;q=0.9,en;q=0.8".to_string()
                    } else {
                        "en-US,en;q=0.9".to_string()
                    },
                ),
            ],
            "PLATYPUS_BING_WEB",
        )?;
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
        _plan: &ProviderPlan,
    ) -> Result<Vec<Value>, ResponseError> {
        let Some(html_body) = raw.body.as_str() else {
            return Err(ResponseError::invalid(
                "unexpected HTML body",
                raw.safe_request_id.clone(),
            ));
        };
        let doc = Html::parse_document(html_body);
        if has_bing_dom_challenge(&doc) {
            return Err(ResponseError::upstream_detail(
                "blocked by anti-bot or captcha",
                raw.safe_request_id.clone(),
            ));
        }

        let blocks = find_top_level_active_elements(doc.root_element(), "li", |el| {
            has_element_class(el, "b_algo")
        });
        let mut rows = Vec::new();
        for block in blocks {
            let Some(h2) = find_first_active_element(block, "h2", |_| true) else {
                continue;
            };
            let Some(anchor) = find_first_active_element(h2, "a", |el| {
                el.value().attr("href").is_some_and(|h| !h.trim().is_empty())
            }) else {
                continue;
            };
            let Some(decoded_href) = anchor.value().attr("href") else {
                continue;
            };
            let target_url = decode_bing_decoded_href(decoded_href);
            let title = extract_visible_text(anchor, |_| false);
            let published_at = find_first_active_element(block, "span", |el| {
                has_element_class(el, "news_dt")
            })
            .and_then(|el| parse_bing_date(&extract_visible_text(el, |_| false)));

            let caption = find_first_active_element(block, "div", |el| {
                has_element_class(el, "b_caption")
            });
            let p_el = caption
                .and_then(|c| find_first_active_element(c, "p", |_| true))
                .or_else(|| find_first_active_element(block, "p", |_| true));
            let snippet = p_el
                .map(|p| {
                    let s = extract_visible_text(p, |el| {
                        el.value().name() == "span" && has_element_class(el, "news_dt")
                    });
                    let trimmed = s
                        .trim_start_matches(|c: char| {
                            matches!(c, '·' | '•' | '-' | '–' | '—' | '|') || c.is_whitespace()
                        })
                        .trim_end();
                    let lower = trimmed.to_ascii_lowercase();
                    if lower.ends_with("read more") {
                        trimmed[..trimmed.len() - "read more".len()]
                            .trim_end()
                            .to_string()
                    } else {
                        trimmed.to_string()
                    }
                })
                .unwrap_or_default();

            rows.push(json!({
                "url": target_url,
                "title": if title.is_empty() { Value::Null } else { Value::String(title) },
                "snippet": if snippet.is_empty() { Value::Null } else { Value::String(snippet) },
                "published_at": published_at,
            }));
        }

        if rows.is_empty() {
            if has_bing_empty_dom(&doc) {
                return Ok(Vec::new());
            }
            let (has_empty_msg, sanitized_visible) = analyze_bing_visible_text(&doc);
            if has_empty_msg {
                if visible_challenge_re().is_match(&sanitized_visible) {
                    return Err(ResponseError::upstream_detail(
                        "blocked by anti-bot or captcha",
                        raw.safe_request_id.clone(),
                    ));
                }
                return Ok(Vec::new());
            }
            let visible = extract_visible_text(doc.root_element(), |_| false);
            if visible_challenge_re().is_match(&visible) {
                return Err(ResponseError::upstream_detail(
                    "blocked by anti-bot or captcha",
                    raw.safe_request_id.clone(),
                ));
            }
            return Err(ResponseError::invalid(
                "missing b_algo results",
                raw.safe_request_id.clone(),
            ));
        }

        Ok(rows)
    }

    fn map_hit(&self, row: &JsonObject, max_chars: usize) -> HitFields {
        let (snippet, truncated) = truncate_snippet(&as_text(row.get("snippet")), max_chars);
        let title_str = as_text(row.get("title"));
        let pub_str = as_text(row.get("published_at"));
        HitFields {
            title: if title_str.is_empty() { None } else { Some(title_str) },
            snippet,
            truncated,
            published_at: if pub_str.is_empty() { None } else { Some(pub_str) },
        }
    }
}

static ADAPTER: BingWebAdapter = BingWebAdapter;

pub static DESCRIPTOR: WebProviderDescriptor = WebProviderDescriptor {
    name: WebId::BingWeb,
    tier: ProviderTier::C,
    supports_unified_dto: true,
    fusion_order: 12,
    required_config: &[],
    options: OPTIONS,
    protected_paths: PROTECTED_PATHS,
    summary: "Bing Web HTML Search (GET /search)",
    platypus_provider_description: "C 档免费兜底免 Key（默认 RRF 0.5，完全免费/无需配置 API Key）。直连 Bing 网页搜索并基于 WHATWG HTML5 解析器（parse5）解析结果页（本地解码 /ck/a 参数还原真实直链）。优势：零配置开箱可用、实测 8/8 连通，支持 site: / -site: 域名查询下推。劣势：摘要较短（均长约 127 字），不支持精确日期筛选（传日期参数时单家预检报错、多渠道自动跳过），且易受机房 IP 反爬/验证码影响（遇拦截如实报 failure，不绕过）。",
    adapter: &ADAPTER,
};
