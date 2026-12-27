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

pub fn sanitize_secret_text(raw: &str, secrets: &[String]) -> String {
    static URL_CRED_RE: OnceLock<Regex> = OnceLock::new();
    static BEARER_RE: OnceLock<Regex> = OnceLock::new();
    static ESC_DQ_RE: OnceLock<Regex> = OnceLock::new();
    static ESC_SQ_RE: OnceLock<Regex> = OnceLock::new();
    static PLAIN_DQ_RE: OnceLock<Regex> = OnceLock::new();
    static PLAIN_SQ_RE: OnceLock<Regex> = OnceLock::new();
    static PLAIN_UQ_RE: OnceLock<Regex> = OnceLock::new();
    static PREFIX_RE: OnceLock<Regex> = OnceLock::new();

    let url_cred_re =
        URL_CRED_RE.get_or_init(|| Regex::new(r#"(?i)\b([a-z][a-z0-9+.-]*://)[^\s"'<>/?#@]+@"#).unwrap());
    let bearer_re =
        BEARER_RE.get_or_init(|| Regex::new(r#"(?i)\b(Bearer|Basic)\s+[^\s"',;}\]\\]+"#).unwrap());
    let esc_dq_re = ESC_DQ_RE.get_or_init(|| {
        Regex::new(&format!(
            r#"(?i)(\\+"){SENSITIVE_FIELD_NAMES}(\\+")\s*([:=])\s*(?:\\"(?:\\\\\\"|\\\\|\\[^"\r\n]|[^"\\\r\n])*\\"|[^\s"',;}}\]\\]+)"#
        ))
        .unwrap()
    });
    let esc_sq_re = ESC_SQ_RE.get_or_init(|| {
        Regex::new(&format!(
            r#"(?i)(\\+')({SENSITIVE_FIELD_NAMES})(\\+')\s*([:=])\s*(?:\\'[^'\r\n]*\\'|[^\s"',;}}\]\\]+)"#
        ))
        .unwrap()
    });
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
    let plain_uq_re = PLAIN_UQ_RE.get_or_init(|| {
        Regex::new(&format!(
            r#"(?i)\b{SENSITIVE_FIELD_NAMES}\s*([:=])\s*(?:"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'|[^\s"',;}}\]\\]+)"#
        ))
        .unwrap()
    });
    let prefix_re = PREFIX_RE
        .get_or_init(|| Regex::new(r"\b(?:sk|tvly|pplx|BSA|ek|ghp|AIza)[-_A-Za-z0-9]{8,}\b").unwrap());

    let s = url_cred_re.replace_all(raw, "$1[REDACTED]@");
    let s = bearer_re.replace_all(&s, "$1 [REDACTED]");
    let s = esc_dq_re.replace_all(&s, "$1[REDACTED_KEY]$2$3$1[REDACTED]$2");
    let s = esc_sq_re.replace_all(&s, "$1[REDACTED_KEY]$3$4$1[REDACTED]$3");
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
    let raw = headers
        .get("x-request-id")
        .and_then(|v| v.to_str().ok());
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
