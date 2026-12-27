use regex::Regex;
use std::collections::HashSet;
use std::sync::OnceLock;

const SENSITIVE_FIELD_NAMES: &str = "(?:api[_-]?key|access[_-]?token|refresh[_-]?token|auth[_-]?token|token|secret|password|passwd|authorization|x-api-key|x-subscription-token|private[_-]?key|client[_-]?secret)";

pub fn safe_request_id(value: Option<&str>) -> Option<String> {
    let raw = value?.trim();
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| Regex::new(r"^[\w.:-]{1,64}$").unwrap());
    if re.is_match(raw) {
        Some(raw.to_string())
    } else {
        None
    }
}

/// Redacts multi-layer backslash-escaped quoted sensitive fields (e.g. `\"api_key\":\"super secret spaces\"`,
/// `\\"token\\":\\"a b c\\"`, `\'secret\':\'val with space\'`) in linear time without regex backreferences.
fn redact_escaped_quoted_fields(input: &str) -> String {
    static KEY_RE: OnceLock<Regex> = OnceLock::new();
    let key_re = KEY_RE.get_or_init(|| Regex::new(&format!("(?i)^{SENSITIVE_FIELD_NAMES}$")).unwrap());

    let bytes = input.as_bytes();
    let len = bytes.len();
    let mut out = String::with_capacity(len);
    let mut i = 0;

    while i < len {
        if bytes[i] != b'\\' {
            let ch = input[i..].chars().next().unwrap();
            out.push(ch);
            i += ch.len_utf8();
            continue;
        }

        // Count consecutive backslashes before a quote char (`"` or `'`)
        let bs_start = i;
        while i < len && bytes[i] == b'\\' {
            i += 1;
        }
        let bs_count = i - bs_start;
        if i >= len || (bytes[i] != b'"' && bytes[i] != b'\'') {
            out.push_str(&input[bs_start..i]);
            continue;
        }
        let quote_char = bytes[i];
        let quote_token = &input[bs_start..=i]; // e.g. `\"` or `\\"` or `\'`
        let key_start = i + 1;

        // Look for matching closing quote_token on same line
        let rest_after_open = &input[key_start..];
        let Some(close_rel) = rest_after_open.find(quote_token) else {
            out.push_str(quote_token);
            i += 1;
            continue;
        };
        let key_slice = &rest_after_open[..close_rel];
        if key_slice.contains('\r') || key_slice.contains('\n') || !key_re.is_match(key_slice) {
            out.push_str(quote_token);
            i += 1;
            continue;
        }

        let after_key_quote = key_start + close_rel + quote_token.len();
        let mut cursor = after_key_quote;
        while cursor < len && matches!(bytes[cursor], b' ' | b'\t') {
            cursor += 1;
        }
        if cursor >= len || (bytes[cursor] != b':' && bytes[cursor] != b'=') {
            out.push_str(quote_token);
            i += 1;
            continue;
        }
        let sep = bytes[cursor] as char;
        cursor += 1;
        while cursor < len && matches!(bytes[cursor], b' ' | b'\t') {
            cursor += 1;
        }

        // Parse value: either quoted with matching `quote_token` (or single-level `\"` when quote_char == '"'), or unquoted token
        let val_end: Option<usize> = if input[cursor..].starts_with(quote_token) {
            let mut v = cursor + quote_token.len();
            let mut found = None;
            while v < len {
                if bytes[v] == b'\r' || bytes[v] == b'\n' {
                    break;
                }
                if input[v..].starts_with(quote_token) {
                    // Check if preceded by an odd number of extra escape backslashes (escaped inner quote)
                    let mut extra_bs = 0;
                    let mut k = v;
                    while k > cursor + quote_token.len() && bytes[k - 1] == b'\\' {
                        extra_bs += 1;
                        k -= 1;
                    }
                    // For `\"` inside `\"...\"`, an escaped quote looks like `\\\"` (extra_bs >= 2)
                    if extra_bs % (bs_count + 1) == 0 {
                        found = Some(v + quote_token.len());
                        break;
                    }
                    v += quote_token.len();
                    continue;
                }
                v += 1;
            }
            found
        } else if quote_char == b'"' && input[cursor..].starts_with("\\\"") {
            let mut v = cursor + 2;
            let mut found = None;
            while v < len {
                if bytes[v] == b'\r' || bytes[v] == b'\n' {
                    break;
                }
                if input[v..].starts_with("\\\\\\\"") {
                    v += 4;
                    continue;
                }
                if input[v..].starts_with("\\\\") {
                    v += 2;
                    continue;
                }
                if input[v..].starts_with("\\\"") {
                    found = Some(v + 2);
                    break;
                }
                v += 1;
            }
            found
        } else {
            let mut v = cursor;
            while v < len
                && !bytes[v].is_ascii_whitespace()
                && !matches!(bytes[v], b'"' | b'\'' | b',' | b';' | b'}' | b']' | b'\\')
            {
                v += 1;
            }
            if v > cursor { Some(v) } else { None }
        };

        if let Some(end_pos) = val_end {
            out.push_str(quote_token);
            out.push_str("[REDACTED_KEY]");
            out.push_str(quote_token);
            out.push(sep);
            out.push_str(quote_token);
            out.push_str("[REDACTED]");
            out.push_str(quote_token);
            i = end_pos;
        } else {
            out.push_str(quote_token);
            i += 1;
        }
    }

    out
}

pub fn sanitize_secret_text(raw: &str, secrets: &[String]) -> String {
    static URL_CRED_RE: OnceLock<Regex> = OnceLock::new();
    static BEARER_RE: OnceLock<Regex> = OnceLock::new();
    static PLAIN_DQ_RE: OnceLock<Regex> = OnceLock::new();
    static PLAIN_SQ_RE: OnceLock<Regex> = OnceLock::new();
    static PLAIN_UQ_RE: OnceLock<Regex> = OnceLock::new();
    static PREFIX_RE: OnceLock<Regex> = OnceLock::new();

    let url_cred_re = URL_CRED_RE
        .get_or_init(|| Regex::new(r#"(?i)\b([a-z][a-z0-9+.-]*://)[^\s"'<>/?#@]+@"#).unwrap());
    let bearer_re =
        BEARER_RE.get_or_init(|| Regex::new(r#"(?i)\b(Bearer|Basic)\s+[^\s"',;}\]\\]+"#).unwrap());
    let plain_dq_re = PLAIN_DQ_RE.get_or_init(|| {
        Regex::new(&format!(
            r#"(?i)"{SENSITIVE_FIELD_NAMES}"\s*([:=])\s*(?:"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'|[^\s"',;}}\]\\]+)"#
        ))
        .unwrap()
    });
    let plain_sq_re = PLAIN_SQ_RE.get_or_init(|| {
        Regex::new(&format!(
            r#"(?i)'{SENSITIVE_FIELD_NAMES}'\s*([:=])\s*(?:"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'|[^\s"',;}}\]\\]+)"#
        ))
        .unwrap()
    });
    // Match TS PLAIN_FIELD_RE without leading `\b` so compound names like `my_token=...` are redacted
    let plain_uq_re = PLAIN_UQ_RE.get_or_init(|| {
        Regex::new(&format!(
            r#"(?i){SENSITIVE_FIELD_NAMES}\s*([:=])\s*(?:"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'|[^\s"',;}}\]\\]+)"#
        ))
        .unwrap()
    });
    let prefix_re = PREFIX_RE.get_or_init(|| {
        Regex::new(r"\b(?:sk|tvly|pplx|BSA|ek|ghp|AIza)[-_A-Za-z0-9]{8,}\b").unwrap()
    });

    let s = url_cred_re.replace_all(raw, "$1[REDACTED]@");
    let s = bearer_re.replace_all(&s, "$1 [REDACTED]");
    let s = redact_escaped_quoted_fields(&s);
    let s = plain_dq_re.replace_all(&s, "\"[REDACTED_KEY]\"$1\"[REDACTED]\"");
    let s = plain_sq_re.replace_all(&s, "'[REDACTED_KEY]'$1\"[REDACTED]\"");
    let s = plain_uq_re.replace_all(&s, "[REDACTED_KEY]$1[REDACTED]");
    let structurally_redacted = prefix_re.replace_all(&s, "[REDACTED]").into_owned();

    let mut non_empty: Vec<String> = secrets
        .iter()
        .filter(|sec| !sec.is_empty())
        .cloned()
        .collect::<HashSet<_>>()
        .into_iter()
        .collect();
    if non_empty.is_empty() {
        return structurally_redacted;
    }
    non_empty.sort_by(|a, b| b.len().cmp(&a.len()));

    let mut tokens: Vec<String> = Vec::new();
    for sec in non_empty.iter().filter(|s| s.contains("[REDACTED")) {
        tokens.push(regex::escape(sec));
    }
    tokens.push(r"\[REDACTED_KEY\]".to_string());
    tokens.push(r"\[REDACTED\]".to_string());
    for sec in non_empty.iter().filter(|s| !s.contains("[REDACTED")) {
        tokens.push(regex::escape(sec));
    }
    let Ok(pattern) = Regex::new(&tokens.join("|")) else {
        return structurally_redacted;
    };
    pattern
        .replace_all(&structurally_redacted, |caps: &regex::Captures| {
            let m = caps.get(0).map(|x| x.as_str()).unwrap_or("");
            if m == "[REDACTED]" || m == "[REDACTED_KEY]" {
                m.to_string()
            } else {
                "[REDACTED]".to_string()
            }
        })
        .into_owned()
}

pub fn sanitize_request_id(value: Option<&str>, secrets: &[String]) -> Option<String> {
    let id = safe_request_id(value)?;
    if secrets.iter().any(|s| !s.is_empty() && id.contains(s.as_str())) {
        return None;
    }
    if sanitize_secret_text(&id, secrets) != id {
        return None;
    }
    Some(id)
}

pub fn extract_header_request_id(headers: &http::HeaderMap, secrets: &[String]) -> Option<String> {
    let raw = headers.get("x-request-id").and_then(|v| v.to_str().ok());
    sanitize_request_id(raw, secrets)
}

pub fn is_redirect_status(status: u16) -> bool {
    (300..400).contains(&status)
}

pub fn format_http_error(
    status: u16,
    request_id: Option<&str>,
    always_include_request_id: bool,
) -> String {
    if is_redirect_status(status) {
        return format!("HTTP {status} (redirect not followed)");
    }
    if let Some(req_id) = request_id {
        return format!("HTTP {status}; request_id={req_id}");
    }
    if always_include_request_id {
        return format!("HTTP {status}; request_id=unknown");
    }
    format!("HTTP {status}")
}
