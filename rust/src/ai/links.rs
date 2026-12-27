use pulldown_cmark::{Event, Options, Parser, Tag};
use regex::Regex;
use scraper::{ElementRef, Html, Node};
use std::collections::HashSet;
use std::sync::OnceLock;
use url::Url;

const RELATIVE_BASE_HTTPS: &str = "https://platypus-relative-base.invalid/__d0/__d1/__d2/__d3/__d4/__d5/__d6/__d7/__d8/__d9/__d10/__d11/__d12/__d13/__d14/__d15/__page__";
const RELATIVE_BASE_HTTP: &str = "http://platypus-relative-base.invalid/__d0/__d1/__d2/__d3/__d4/__d5/__d6/__d7/__d8/__d9/__d10/__d11/__d12/__d13/__d14/__d15/__page__";
const DUAL_SEPARATOR: char = '\u{001f}';

const HTML_LINK_ATTRS: &[&str] = &["href", "src", "action", "cite", "formaction", "poster"];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LinkTargetContext {
    /// CommonMark link/image/ref-def destination already decoded ONCE by `pulldown-cmark`.
    MarkdownDecoded,
    /// Raw Markdown destination (not yet entity-decoded).
    Markdown,
    HtmlAttr,
    Autolink,
    BareAutolink,
}

fn is_cjk_stop(c: char) -> bool {
    matches!(
        c,
        '。' | '，' | '；' | '：' | '！' | '？' | '】' | '》' | '」' | '』' | '、' | '【' | '《'
            | '「' | '『' | '“' | '”' | '‘' | '’'
    )
}

fn is_trailing_bare_punct(c: char) -> bool {
    matches!(
        c,
        '.' | ',' | ';' | ':' | '!' | '?' | ']' | '}' | '>' | '\'' | '"' | '“' | '”' | '‘' | '’'
    )
}

fn trim_bare_autolink_boundary(raw: &str) -> String {
    let mut current = match raw.find(is_cjk_stop) {
        Some(idx) => raw[..idx].to_string(),
        None => raw.to_string(),
    };
    while !current.is_empty() {
        let trimmed = current.trim_end_matches(is_trailing_bare_punct);
        if trimmed.len() != current.len() {
            current = trimmed.to_string();
            continue;
        }
        if current.ends_with(')') {
            let open_cnt = current.chars().filter(|&c| c == '(').count();
            let close_cnt = current.chars().filter(|&c| c == ')').count();
            if close_cnt > open_cnt {
                current.pop();
                continue;
            }
        }
        break;
    }
    current
}

/// Mimics JS `encodeURI(raw).replace(/%25/g, '%')` (used by marked `cleanUrl`).
fn renderer_encode(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for ch in raw.chars() {
        let keep = ch.is_ascii_alphanumeric()
            || matches!(
                ch,
                ';' | ',' | '/' | '?' | ':' | '@' | '&' | '=' | '+' | '$' | '-' | '_' | '.' | '!'
                    | '~' | '*' | '\'' | '(' | ')' | '#' | '%'
            );
        if keep {
            out.push(ch);
        } else {
            let mut buf = [0u8; 4];
            for b in ch.encode_utf8(&mut buf).as_bytes() {
                out.push_str(&format!("%{:02X}", b));
            }
        }
    }
    out
}

fn resolve_against_bases(encoded: &str) -> String {
    let https_base = Url::parse(RELATIVE_BASE_HTTPS).unwrap();
    let http_base = Url::parse(RELATIVE_BASE_HTTP).unwrap();
    let https_res = https_base.join(encoded).ok();
    let http_res = http_base.join(encoded).ok();
    match (https_res, http_res) {
        (Some(a), Some(b)) => {
            if a.as_str() == b.as_str() {
                a.to_string()
            } else {
                format!("dual:{}{DUAL_SEPARATOR}{}", a.as_str(), b.as_str())
            }
        }
        _ => format!("invalid:{encoded}"),
    }
}

fn normalize_already_decoded_href(href: &str) -> String {
    let encoded = renderer_encode(href);
    let resolved = resolve_against_bases(&encoded);
    if resolved.starts_with("invalid:") && encoded != href {
        return resolve_against_bases(href);
    }
    resolved
}

pub fn normalize_link_target(raw: &str, context: LinkTargetContext) -> String {
    match context {
        LinkTargetContext::MarkdownDecoded => normalize_already_decoded_href(raw),
        LinkTargetContext::HtmlAttr => {
            let decoded = html_escape::decode_html_entities(raw);
            resolve_against_bases(&decoded)
        }
        LinkTargetContext::BareAutolink => {
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                return String::new();
            }
            let href = if trimmed.len() >= 4 && trimmed[..4].eq_ignore_ascii_case("www.") {
                format!("http://{trimmed}")
            } else {
                trimmed.to_string()
            };
            normalize_already_decoded_href(&href)
        }
        LinkTargetContext::Autolink => normalize_already_decoded_href(raw),
        LinkTargetContext::Markdown => {
            let encoded = renderer_encode(raw);
            let decoded = html_escape::decode_html_entities(&encoded);
            let res = resolve_against_bases(&decoded);
            if res.starts_with("invalid:") && decoded != raw {
                resolve_against_bases(raw)
            } else {
                res
            }
        }
    }
}

pub fn parse_srcset_urls(decoded_srcset: &str) -> Vec<String> {
    let mut urls = Vec::new();
    let bytes = decoded_srcset.as_bytes();
    let len = bytes.len();
    let mut pos = 0;

    let is_ws = |b: u8| matches!(b, b' ' | b'\t' | b'\n' | 0x0C | b'\r');

    while pos < len {
        while pos < len && (is_ws(bytes[pos]) || bytes[pos] == b',') {
            pos += 1;
        }
        if pos >= len {
            break;
        }
        let url_start = pos;
        while pos < len && !is_ws(bytes[pos]) {
            pos += 1;
        }
        let mut url_str = &decoded_srcset[url_start..pos];
        if url_str.ends_with(',') {
            url_str = url_str.trim_end_matches(',');
            if !url_str.is_empty() {
                urls.push(url_str.to_string());
            }
            continue;
        }
        while pos < len && is_ws(bytes[pos]) {
            pos += 1;
        }
        let mut state = 0u8;
        while pos < len {
            let b = bytes[pos];
            match state {
                0 => {
                    if is_ws(b) {
                        state = 2;
                    } else if b == b',' {
                        pos += 1;
                        break;
                    } else if b == b'(' {
                        state = 1;
                    }
                }
                1 => {
                    if b == b')' {
                        state = 0;
                    }
                }
                _ => {
                    if !is_ws(b) {
                        state = 0;
                        continue;
                    }
                }
            }
            pos += 1;
        }
        if !url_str.is_empty() {
            urls.push(url_str.to_string());
        }
    }
    urls
}

fn collect_bare_urls_from_plain_text(plain: &str, out: &mut HashSet<String>) {
    static HTTP_RE: OnceLock<Regex> = OnceLock::new();
    let http_re = HTTP_RE.get_or_init(|| {
        Regex::new(r#"(?i)\bhttps?://(?:\[[0-9a-fA-F:.]+\][^\s<>\[\]"`。，；：！？）】》」』、（）【《「『“”‘’]*|[^\s<>\[\]"`。，；：！？）】》」』、（）【《「『“”‘’]+)"#).unwrap()
    });
    let mut http_spans: Vec<(usize, usize)> = Vec::new();
    for m in http_re.find_iter(plain) {
        http_spans.push((m.start(), m.end()));
        let cleaned = trim_bare_autolink_boundary(m.as_str());
        let norm = normalize_link_target(&cleaned, LinkTargetContext::Autolink);
        if !norm.is_empty() {
            out.insert(norm);
        }
    }

    static WWW_RE: OnceLock<Regex> = OnceLock::new();
    let www_re = WWW_RE.get_or_init(|| {
        Regex::new(r#"(?i)www\.[^\s<>\[\]"`。，；：！？）】》」』、（）【《「『“”‘’]+"#).unwrap()
    });
    for m in www_re.find_iter(plain) {
        if http_spans
            .iter()
            .any(|&(s, e)| m.start() >= s && m.start() < e)
        {
            continue;
        }
        if m.start() > 0 {
            let prev = plain[..m.start()].chars().next_back().unwrap_or(' ');
            if prev.is_ascii_alphanumeric() || matches!(prev, '.' | '_' | ':' | '/' | '@' | '-') {
                continue;
            }
        }
        let cleaned = trim_bare_autolink_boundary(m.as_str());
        let norm = normalize_link_target(&cleaned, LinkTargetContext::BareAutolink);
        if !norm.is_empty() {
            out.insert(norm);
        }
    }
}

fn collect_html_targets(html_snippet: &str, out: &mut HashSet<String>) {
    // Parse fragment via html5ever for link attributes & srcset;
    // scan raw text outside tags/comments for bare URLs so HTML5 text entity decoding doesn't corrupt `&reg=` query params.
    let frag = Html::parse_fragment(html_snippet);
    fn visit(el: ElementRef<'_>, out: &mut HashSet<String>) {
        for child in el.children() {
            match child.value() {
                Node::Comment(_) | Node::Text(_) => continue,
                Node::Element(elem) => {
                    for (attr_name, attr_val) in elem.attrs() {
                        let lower = attr_name.to_ascii_lowercase();
                        if HTML_LINK_ATTRS.contains(&lower.as_str()) {
                            // html5ever already decoded HTML attribute entities once
                            out.insert(resolve_against_bases(attr_val));
                        } else if lower == "srcset" {
                            for cand in parse_srcset_urls(attr_val) {
                                out.insert(resolve_against_bases(&cand));
                            }
                        }
                    }
                    if let Some(child_el) = ElementRef::wrap(child) {
                        visit(child_el, out);
                    }
                }
                _ => {}
            }
        }
    }
    visit(frag.root_element(), out);

    let stripped = strip_html_tags_and_comments_raw(html_snippet);
    collect_bare_urls_from_plain_text(&stripped, out);
}

fn strip_html_tags_and_comments_raw(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let bytes = s.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if s[i..].starts_with("<!--") {
            match s[i + 4..].find("-->") {
                Some(end) => {
                    i += 4 + end + 3;
                    out.push(' ');
                    continue;
                }
                None => break,
            }
        }
        if bytes[i] == b'<'
            && bytes
                .get(i + 1)
                .is_some_and(|&b| b.is_ascii_alphabetic() || matches!(b, b'/' | b'!' | b'?'))
        {
            let mut j = i + 1;
            let mut quote: Option<u8> = None;
            while j < bytes.len() {
                let b = bytes[j];
                if let Some(q) = quote {
                    if b == q {
                        quote = None;
                    }
                } else if b == b'"' || b == b'\'' {
                    quote = Some(b);
                } else if b == b'>' {
                    j += 1;
                    break;
                }
                j += 1;
            }
            i = j;
            out.push(' ');
            continue;
        }
        let ch = s[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

pub fn extract_links(text: &str) -> Vec<String> {
    let mut found = HashSet::new();

    let mut opts = Options::empty();
    opts.insert(Options::ENABLE_TABLES);
    opts.insert(Options::ENABLE_STRIKETHROUGH);

    let parser = Parser::new_ext(text, opts);

    // Use pulldown-cmark's CommonMark-compliant reference_definitions() table:
    // captures unused `[label]: url` definitions while strictly ignoring fenced/indented code blocks.
    // Note: pulldown-cmark already performed CommonMark single-pass entity decoding on `dest`,
    // so we use MarkdownDecoded to prevent double-decoding bypasses (e.g. `&amp;amp;` -> `&`).
    for (_, def) in parser.reference_definitions().iter() {
        let norm = normalize_link_target(&def.dest, LinkTargetContext::MarkdownDecoded);
        if !norm.is_empty() {
            found.insert(norm);
        }
    }

    let mut text_buf = String::new();
    let flush_text = |buf: &mut String, out: &mut HashSet<String>| {
        if !buf.is_empty() {
            collect_bare_urls_from_plain_text(buf, out);
            buf.clear();
        }
    };

    for event in parser {
        match event {
            Event::Text(t) => {
                text_buf.push_str(&t);
            }
            Event::Start(Tag::Link {
                link_type,
                dest_url,
                ..
            }) => {
                flush_text(&mut text_buf, &mut found);
                // pulldown-cmark already decoded HTML entities once for Markdown links/images;
                // autolinks do not decode entities in CommonMark.
                let ctx = match link_type {
                    pulldown_cmark::LinkType::Autolink => LinkTargetContext::Autolink,
                    _ => LinkTargetContext::MarkdownDecoded,
                };
                let norm = normalize_link_target(&dest_url, ctx);
                if !norm.is_empty() {
                    found.insert(norm);
                }
            }
            Event::Start(Tag::Image { dest_url, .. }) => {
                flush_text(&mut text_buf, &mut found);
                let norm = normalize_link_target(&dest_url, LinkTargetContext::MarkdownDecoded);
                if !norm.is_empty() {
                    found.insert(norm);
                }
            }
            Event::Html(html) | Event::InlineHtml(html) => {
                flush_text(&mut text_buf, &mut found);
                collect_html_targets(&html, &mut found);
            }
            Event::Code(t) => {
                flush_text(&mut text_buf, &mut found);
                collect_bare_urls_from_plain_text(&t, &mut found);
            }
            _ => {
                flush_text(&mut text_buf, &mut found);
            }
        }
    }
    flush_text(&mut text_buf, &mut found);

    found.into_iter().collect()
}

pub fn find_newly_added_link(original: &str, cleaned: &str) -> Option<String> {
    let cleaned_links = extract_links(cleaned);
    if cleaned_links.is_empty() {
        return None;
    }
    let orig_links: HashSet<String> = extract_links(original).into_iter().collect();
    for link in cleaned_links {
        if !orig_links.contains(&link) {
            return Some(link);
        }
    }
    None
}
