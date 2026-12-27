use crate::config::GetConfig;
use crate::search::filter::strip_unsafe_invisible;
use crate::search::types::WebId;
use regex::Regex;
use serde_json::{Map, Value, json};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::{Duration, SystemTime};
use tokio::fs::{self, OpenOptions};
use tokio::io::AsyncWriteExt;
use uuid::Uuid;

pub const DEFAULT_ORIGIN_RESPONSE_MAX_BYTES: usize = 2 * 1024 * 1024;
const ORIGIN_TTL_SECS: u64 = 24 * 60 * 60;
const MAX_SANITIZE_DEPTH: usize = 32;

pub struct OriginWriteItem {
    pub provider: WebId,
    pub payload: Value,
}

pub fn resolve_origin_response_max_bytes(get_config: &GetConfig) -> usize {
    let Some(raw) = get_config("PLATYPUS_ORIGIN_RESPONSE_MAX_BYTES") else {
        return DEFAULT_ORIGIN_RESPONSE_MAX_BYTES;
    };
    let trimmed = raw.trim();
    if trimmed.is_empty() || !trimmed.bytes().all(|b| b.is_ascii_digit()) {
        return DEFAULT_ORIGIN_RESPONSE_MAX_BYTES;
    }
    match trimmed.parse::<usize>() {
        Ok(n) if n >= 1 => n,
        _ => DEFAULT_ORIGIN_RESPONSE_MAX_BYTES,
    }
}

pub fn resolve_platypus_tmp_root() -> PathBuf {
    let base = std::env::var("TMPDIR")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir);
    base.join("platypus")
}

pub fn resolve_origin_responses_base_dir() -> PathBuf {
    resolve_platypus_tmp_root().join("origin-responses")
}

fn sanitize_invisible_value(value: &Value, depth: usize, max_string_chars: Option<usize>) -> Value {
    match value {
        Value::String(s) => {
            let cleaned = strip_unsafe_invisible(s);
            if let Some(cap) = max_string_chars {
                let chars: Vec<char> = cleaned.chars().collect();
                if chars.len() > cap {
                    let prefix: String = chars.into_iter().take(cap).collect();
                    return Value::String(format!("{prefix}…"));
                }
            }
            Value::String(cleaned)
        }
        Value::Array(arr) => {
            if depth >= MAX_SANITIZE_DEPTH {
                return Value::String("[depth_truncated]".to_string());
            }
            Value::Array(
                arr.iter()
                    .map(|item| sanitize_invisible_value(item, depth + 1, max_string_chars))
                    .collect(),
            )
        }
        Value::Object(map) => {
            if depth >= MAX_SANITIZE_DEPTH {
                return Value::String("[depth_truncated]".to_string());
            }
            let mut out = Map::new();
            for (k, v) in map {
                if matches!(k.as_str(), "__proto__" | "constructor" | "prototype") {
                    continue;
                }
                out.insert(
                    strip_unsafe_invisible(k),
                    sanitize_invisible_value(v, depth + 1, max_string_chars),
                );
            }
            Value::Object(out)
        }
        other => other.clone(),
    }
}

fn with_truncated_marker(value: Value, original_bytes: usize, max_bytes: usize) -> Value {
    let mut out = Map::new();
    out.insert("_platypus_truncated".to_string(), Value::Bool(true));
    out.insert(
        "_platypus_original_bytes".to_string(),
        Value::Number(original_bytes.into()),
    );
    out.insert(
        "_platypus_max_bytes".to_string(),
        Value::Number(max_bytes.into()),
    );
    if let Value::Object(obj) = value {
        for (k, v) in obj {
            out.insert(k, v);
        }
    } else {
        out.insert("data".to_string(), value);
    }
    Value::Object(out)
}

fn truncate_utf8_by_bytes(text: &str, max_bytes: usize) -> &str {
    if text.len() <= max_bytes {
        return text;
    }
    let mut end = max_bytes;
    while end > 0 && !text.is_char_boundary(end) {
        end -= 1;
    }
    &text[..end]
}

pub fn serialize_origin_payload(payload: &Value, max_bytes: usize) -> String {
    let cleaned = sanitize_invisible_value(payload, 0, None);
    let full_json = serde_json::to_string(&cleaned).unwrap_or_else(|_| "null".to_string());
    let original_bytes = full_json.len();
    if original_bytes <= max_bytes {
        return full_json;
    }

    for cap in [8192usize, 2048, 512, 128, 32] {
        let shrunk = sanitize_invisible_value(payload, 0, Some(cap));
        let marked = with_truncated_marker(shrunk, original_bytes, max_bytes);
        if let Ok(candidate) = serde_json::to_string(&marked) {
            if candidate.len() <= max_bytes {
                return candidate;
            }
        }
    }

    let base_envelope = json!({
        "_platypus_truncated": true,
        "_platypus_original_bytes": original_bytes,
        "_platypus_max_bytes": max_bytes,
        "preview": ""
    });
    let overhead = serde_json::to_string(&base_envelope).map(|s| s.len()).unwrap_or(100);
    if max_bytes > overhead + 16 {
        let mut budget = max_bytes - overhead;
        while budget > 0 {
            let preview = truncate_utf8_by_bytes(&full_json, budget);
            let candidate = serde_json::to_string(&json!({
                "_platypus_truncated": true,
                "_platypus_original_bytes": original_bytes,
                "_platypus_max_bytes": max_bytes,
                "preview": preview
            }))
            .unwrap_or_default();
            if candidate.len() <= max_bytes {
                return candidate;
            }
            budget = (budget * 3) / 4;
        }
    }

    let minimal = serde_json::to_string(&json!({
        "_platypus_truncated": true,
        "_platypus_original_bytes": original_bytes,
        "_platypus_max_bytes": max_bytes
    }))
    .unwrap_or_else(|_| r#"{"_platypus_truncated":true}"#.to_string());
    if minimal.len() <= max_bytes {
        minimal
    } else {
        r#"{"_platypus_truncated":true}"#.to_string()
    }
}

#[cfg(unix)]
pub fn check_owner_uid(meta: &std::fs::Metadata) -> bool {
    use std::os::unix::fs::MetadataExt;
    let current_uid = unsafe { libc::geteuid() };
    meta.uid() == current_uid
}

#[cfg(not(unix))]
pub fn check_owner_uid(_meta: &std::fs::Metadata) -> bool {
    true
}

async fn ensure_safe_directory(dir_path: &Path) -> bool {
    match fs::symlink_metadata(dir_path).await {
        Ok(meta) => {
            if meta.file_type().is_symlink() || !meta.is_dir() || !check_owner_uid(&meta) {
                return false;
            }
            return true;
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(_) => return false,
    }

    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        let mut builder = std::fs::DirBuilder::new();
        builder.recursive(true).mode(0o700);
        if builder.create(dir_path).is_err() {
            return false;
        }
    }
    #[cfg(not(unix))]
    {
        if fs::create_dir_all(dir_path).await.is_err() {
            return false;
        }
    }

    match fs::symlink_metadata(dir_path).await {
        Ok(meta) => !meta.file_type().is_symlink() && meta.is_dir() && check_owner_uid(&meta),
        Err(_) => false,
    }
}

pub async fn cleanup_expired_origin_dirs(base_dir: &Path, ttl: Duration) {
    static UUID_RE: OnceLock<Regex> = OnceLock::new();
    let uuid_re = UUID_RE.get_or_init(|| {
        Regex::new(r"(?i)^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$").unwrap()
    });
    let Ok(mut entries) = fs::read_dir(base_dir).await else {
        return;
    };
    let now = SystemTime::now();
    while let Ok(Some(entry)) = entries.next_entry().await {
        let name = entry.file_name();
        let Some(name_str) = name.to_str() else {
            continue;
        };
        if !uuid_re.is_match(name_str) {
            continue;
        }
        let path = entry.path();
        if let Ok(meta) = fs::symlink_metadata(&path).await {
            if !meta.is_dir() || meta.file_type().is_symlink() {
                continue;
            }
            if let Ok(modified) = meta.modified() {
                if let Ok(age) = now.duration_since(modified) {
                    if age > ttl {
                        let _ = fs::remove_dir_all(&path).await;
                    }
                }
            }
        }
    }
}

pub async fn write_origin_responses(
    items: &[OriginWriteItem],
    get_config: &GetConfig,
) -> BTreeMap<String, String> {
    let mut written = BTreeMap::new();
    if items.is_empty() {
        return written;
    }

    let max_bytes = resolve_origin_response_max_bytes(get_config);
    let root_dir = resolve_platypus_tmp_root();
    let base_dir = resolve_origin_responses_base_dir();

    if !ensure_safe_directory(&root_dir).await || !ensure_safe_directory(&base_dir).await {
        return written;
    }

    cleanup_expired_origin_dirs(&base_dir, Duration::from_secs(ORIGIN_TTL_SECS)).await;

    let run_dir = base_dir.join(Uuid::new_v4().to_string());
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        let mut builder = std::fs::DirBuilder::new();
        builder.mode(0o700);
        if builder.create(&run_dir).is_err() {
            return written;
        }
    }
    #[cfg(not(unix))]
    {
        if fs::create_dir(&run_dir).await.is_err() {
            return written;
        }
    }

    for item in items {
        let file_path = run_dir.join(format!("{}.json", item.provider.as_str()));
        let content = serialize_origin_payload(&item.payload, max_bytes);

        let mut opts = OpenOptions::new();
        opts.write(true).create_new(true);
        #[cfg(unix)]
        {
            opts.mode(0o600);
        }
        if let Ok(mut file) = opts.open(&file_path).await {
            if file.write_all(content.as_bytes()).await.is_ok() {
                if let Some(p_str) = file_path.to_str() {
                    written.insert(item.provider.as_str().to_string(), p_str.to_string());
                }
            }
        }
    }

    if written.is_empty() {
        let _ = fs::remove_dir_all(&run_dir).await;
    }
    written
}
