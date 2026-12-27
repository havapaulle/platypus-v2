use crate::config::GetConfig;
use crate::safe_http::safe_request_id;
use crate::search::types::{JsonObject, ResponseError};
use http::header::{HeaderName, HeaderValue};
use http::HeaderMap;
use scraper::{ElementRef, Html, Node};
use serde_json::Value;
use unicode_normalization::UnicodeNormalization;
use url::Url;

pub fn as_text(value: Option<&Value>) -> String {
    value
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .unwrap_or_default()
}

pub fn as_object(value: Option<&Value>) -> Option<&JsonObject> {
    value.and_then(|v| v.as_object())
}

pub fn require_api_key(get_config: &GetConfig, env_name: &str) -> Result<String, String> {
    let key = get_config(env_name)
        .map(|s| s.trim().to_string())
        .unwrap_or_default();
    if key.is_empty() {
        return Err(format!("缺少配置: {env_name}"));
    }
    Ok(key)
}

pub fn build_headers(pairs: &[(&str, String)], env_name: &str) -> Result<HeaderMap, String> {
    let mut map = HeaderMap::new();
    for (k, v) in pairs {
        let name = HeaderName::from_bytes(k.as_bytes())
            .map_err(|_| format!("{env_name} 不是有效的鉴权值"))?;
        let val = HeaderValue::from_str(v).map_err(|_| format!("{env_name} 不是有效的鉴权值"))?;
        map.insert(name, val);
    }
    Ok(map)
}

fn validate_http_url(raw: &str) -> Result<Url, String> {
    let parsed = Url::parse(raw).map_err(|_| "上游服务根地址不是有效 URL".to_string())?;
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return Err("上游服务根地址必须使用 http 或 https".to_string());
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("上游服务根地址不允许包含内联凭据".to_string());
    }
    Ok(parsed)
}

pub fn endpoint_url(
    base_url: Option<String>,
    fallback: &str,
    suffix: &str,
) -> Result<String, String> {
    let base = base_url
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(fallback);
    let _ = validate_http_url(base)?;
    let trimmed = base.trim_end_matches('/');
    let raw = format!("{trimmed}{suffix}");
    let parsed = validate_http_url(&raw)?;
    Ok(parsed.to_string())
}

pub fn assert_object_body<'a>(
    body: &'a Value,
    safe_req_id: Option<&str>,
) -> Result<&'a JsonObject, ResponseError> {
    body.as_object()
        .ok_or_else(|| ResponseError::invalid("unexpected response body", safe_req_id.map(str::to_string)))
}

pub fn extract_results_array(
    body: &Value,
    safe_req_id: Option<&str>,
    check_error_field: bool,
) -> Result<Vec<Value>, ResponseError> {
    let root = assert_object_body(body, safe_req_id)?;
    let req_id = safe_request_id(root.get("request_id").and_then(|v| v.as_str()))
        .or_else(|| safe_req_id.map(str::to_string));
    if check_error_field {
        if let Some(err_val) = root.get("error") {
            if !err_val.is_null() && err_val != &Value::Bool(false) && err_val != &Value::String(String::new()) {
                return Err(ResponseError::upstream(None, req_id));
            }
        }
    }
    match root.get("results").and_then(|v| v.as_array()) {
        Some(arr) => Ok(arr.clone()),
        None => Err(ResponseError::invalid("missing results array", req_id)),
    }
}

pub fn build_get_url(base_url: &str, params: &JsonObject) -> Result<String, String> {
    let mut url = Url::parse(base_url).map_err(|_| "上游服务根地址不是有效 URL".to_string())?;
    let mut merged: Vec<(String, String)> = url
        .query_pairs()
        .map(|(k, v)| (k.into_owned(), v.into_owned()))
        .collect();
    for (name, value) in params {
        if value.is_null() {
            continue;
        }
        let encoded = match value {
            Value::String(s) => s.clone(),
            Value::Array(arr) => arr
                .iter()
                .map(|item| match item {
                    Value::String(s) => s.clone(),
                    other => other.to_string(),
                })
                .collect::<Vec<_>>()
                .join(","),
            other => other.to_string(),
        };
        if let Some(pos) = merged.iter().position(|(k, _)| k == name) {
            merged[pos].1 = encoded;
            let mut idx = pos + 1;
            while idx < merged.len() {
                if merged[idx].0 == *name {
                    merged.remove(idx);
                } else {
                    idx += 1;
                }
            }
        } else {
            merged.push((name.clone(), encoded));
        }
    }
    url.set_query(None);
    if !merged.is_empty() {
        let mut pairs = url.query_pairs_mut();
        for (k, v) in merged {
            pairs.append_pair(&k, &v);
        }
    }
    Ok(url.to_string())
}

pub const HTML_NAMESPACE: &str = "http://www.w3.org/1999/xhtml";

pub const INLINE_TAG_NAMES: &[&str] = &[
    "a", "abbr", "b", "bdi", "bdo", "cite", "code", "data", "del", "dfn", "em", "font", "i", "ins",
    "kbd", "mark", "q", "s", "samp", "small", "span", "strong", "sub", "sup", "time", "u", "var",
    "wbr",
];

pub const NON_VISIBLE_HTML_TAGS: &[&str] = &[
    "iframe", "noembed", "noframes", "noscript", "script", "style", "template", "textarea",
    "title", "xmp",
];

pub fn normalize_html_text(text: &str) -> String {
    let nfc: String = text.nfc().collect();
    nfc.split_whitespace().collect::<Vec<_>>().join(" ")
}

pub fn is_html_element(el: ElementRef<'_>) -> bool {
    el.value().name.ns.as_ref() == HTML_NAMESPACE
}

pub fn has_element_class(el: ElementRef<'_>, expected: &str) -> bool {
    let target = expected.to_ascii_lowercase();
    get_element_tokens(el, "class")
        .iter()
        .any(|t| t == &target)
}

pub fn get_element_tokens(el: ElementRef<'_>, attr_name: &str) -> Vec<String> {
    let Some(val) = el.value().attr(attr_name) else {
        return Vec::new();
    };
    val.split_whitespace()
        .map(|t| t.to_ascii_lowercase())
        .collect()
}

pub fn get_element_raw_text(el: ElementRef<'_>) -> String {
    let mut out = String::new();
    for child in el.children() {
        if let Node::Text(t) = child.value() {
            out.push_str(&t.text);
        }
    }
    out
}

pub fn walk_active_elements<'a>(root: ElementRef<'a>) -> Vec<ElementRef<'a>> {
    let mut out = Vec::new();
    fn visit<'a>(el: ElementRef<'a>, out: &mut Vec<ElementRef<'a>>) {
        for child in el.children() {
            if let Some(child_el) = ElementRef::wrap(child) {
                if !is_html_element(child_el) || child_el.value().name() == "template" {
                    continue;
                }
                out.push(child_el);
                visit(child_el, out);
            }
        }
    }
    visit(root, &mut out);
    out
}

pub fn find_top_level_active_elements<'a, F>(
    root: ElementRef<'a>,
    tag_name: &str,
    predicate: F,
) -> Vec<ElementRef<'a>>
where
    F: Fn(ElementRef<'a>) -> bool,
{
    let mut out = Vec::new();
    fn visit<'a, F>(
        el: ElementRef<'a>,
        tag_name: &str,
        predicate: &F,
        out: &mut Vec<ElementRef<'a>>,
    ) where
        F: Fn(ElementRef<'a>) -> bool,
    {
        for child in el.children() {
            if let Some(child_el) = ElementRef::wrap(child) {
                if !is_html_element(child_el) || child_el.value().name() == "template" {
                    continue;
                }
                if child_el.value().name() == tag_name && predicate(child_el) {
                    out.push(child_el);
                    continue;
                }
                visit(child_el, tag_name, predicate, out);
            }
        }
    }
    visit(root, tag_name, &predicate, &mut out);
    out
}

pub fn find_first_active_element<'a, F>(
    root: ElementRef<'a>,
    tag_name: &str,
    predicate: F,
) -> Option<ElementRef<'a>>
where
    F: Fn(ElementRef<'a>) -> bool,
{
    for el in walk_active_elements(root) {
        if el.value().name() == tag_name && predicate(el) {
            return Some(el);
        }
    }
    None
}

pub fn extract_visible_text<'a, F>(root: ElementRef<'a>, skip: F) -> String
where
    F: Fn(ElementRef<'a>) -> bool,
{
    let mut parts = String::new();
    fn visit<'a, F>(el: ElementRef<'a>, skip: &F, parts: &mut String)
    where
        F: Fn(ElementRef<'a>) -> bool,
    {
        for child in el.children() {
            match child.value() {
                Node::Text(t) => parts.push_str(&t.text),
                Node::Element(_) => {
                    if let Some(child_el) = ElementRef::wrap(child) {
                        if !is_html_element(child_el) {
                            parts.push(' ');
                            continue;
                        }
                        let tag = child_el.value().name();
                        if NON_VISIBLE_HTML_TAGS.contains(&tag) || skip(child_el) {
                            parts.push(' ');
                            continue;
                        }
                        if INLINE_TAG_NAMES.contains(&tag) {
                            visit(child_el, skip, parts);
                        } else {
                            parts.push(' ');
                            visit(child_el, skip, parts);
                            parts.push(' ');
                        }
                    }
                }
                _ => {}
            }
        }
    }
    visit(root, &skip, &mut parts);
    normalize_html_text(&parts)
}

pub fn strip_html_tags(html: &str) -> String {
    let frag = Html::parse_fragment(html);
    extract_visible_text(frag.root_element(), |_| false)
}
