use crate::safe_http::sanitize_secret_text;
use crate::search::origin::resolve_platypus_tmp_root;
use chrono::Utc;
use std::fmt;
use tokio::fs::{self, OpenOptions};
use tokio::io::AsyncWriteExt;
use uuid::Uuid;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AIFailureCategory {
    AiConfigError,
    AiTimeout,
    AiUpstreamHttpError,
    AiUpstreamError,
    AiInvalidOutput,
    AiFailed,
}

impl AIFailureCategory {
    pub fn as_str(&self) -> &'static str {
        match self {
            AIFailureCategory::AiConfigError => "ai_config_error",
            AIFailureCategory::AiTimeout => "ai_timeout",
            AIFailureCategory::AiUpstreamHttpError => "ai_upstream_http_error",
            AIFailureCategory::AiUpstreamError => "ai_upstream_error",
            AIFailureCategory::AiInvalidOutput => "ai_invalid_output",
            AIFailureCategory::AiFailed => "ai_failed",
        }
    }
}

#[derive(Debug, Clone)]
pub struct AIFailureError {
    pub category: AIFailureCategory,
    pub message: String,
}

impl AIFailureError {
    pub fn new(category: AIFailureCategory, message: impl Into<String>) -> Self {
        Self {
            category,
            message: message.into(),
        }
    }
}

impl fmt::Display for AIFailureError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.message)
    }
}

impl std::error::Error for AIFailureError {}

fn sanitize_channel_label(channel: &str, secrets: &[String]) -> String {
    if channel == "ai-clean" {
        return "ai-clean".to_string();
    }
    if let Some(inner) = channel
        .strip_prefix("ai-clean(")
        .and_then(|s| s.strip_suffix(')'))
    {
        let safe = sanitize_secret_text(inner, secrets)
            .replace(['\r', '\n'], " ")
            .trim()
            .to_string();
        return if safe.is_empty() {
            "ai-clean".to_string()
        } else {
            format!("ai-clean({safe})")
        };
    }
    let safe = sanitize_secret_text(channel, secrets)
        .replace(['\r', '\n'], " ")
        .trim()
        .to_string();
    if safe.is_empty() {
        "ai-clean".to_string()
    } else {
        safe
    }
}

pub async fn write_ai_error_log(
    channel: &str,
    message: &str,
    secrets: &[String],
) -> Option<String> {
    let dir = resolve_platypus_tmp_root();
    if fs::create_dir_all(&dir).await.is_err() {
        return None;
    }
    let file_path = dir.join(format!("ai-errors-log-{}.txt", Uuid::new_v4()));
    let timestamp = Utc::now().format("%Y-%m-%dT%H:%M:%S%.3fZ");
    let safe_channel = sanitize_channel_label(channel, secrets);
    let safe_message = sanitize_secret_text(message, secrets)
        .replace(['\r', '\n'], " ")
        .trim()
        .to_string();
    let line = format!("{timestamp} : {safe_channel} : {safe_message}\n");

    let mut opts = OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    {
        opts.mode(0o600);
    }
    let mut file = opts.open(&file_path).await.ok()?;
    file.write_all(line.as_bytes()).await.ok()?;
    file_path.to_str().map(str::to_string)
}
