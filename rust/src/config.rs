use std::collections::HashMap;
use std::path::Path;
use std::sync::Arc;

pub type GetConfig = Arc<dyn Fn(&str) -> Option<String> + Send + Sync>;

pub fn config_from_map(map: HashMap<String, String>) -> GetConfig {
    Arc::new(move |name: &str| map.get(name).cloned())
}

/// Parse `.env` content matching Node `util.parseEnv` semantics:
/// supports `export KEY=VALUE`, single/double/backtick quotes, `#` comments,
/// empty values (which shadow process.env), and `\n`/`\r`/`\t` escapes in double quotes.
pub fn parse_env_content(content: &str) -> HashMap<String, String> {
    let mut vars = HashMap::new();
    let lines: Vec<&str> = content.lines().collect();
    let mut i = 0;
    while i < lines.len() {
        let raw_line = lines[i].trim();
        i += 1;
        if raw_line.is_empty() || raw_line.starts_with('#') {
            continue;
        }
        let line = raw_line
            .strip_prefix("export ")
            .or_else(|| raw_line.strip_prefix("export\t"))
            .unwrap_or(raw_line)
            .trim_start();
        let Some(eq_idx) = line.find('=') else {
            continue;
        };
        let key = line[..eq_idx].trim();
        if key.is_empty() {
            continue;
        }
        let rest = line[eq_idx + 1..].trim_start();
        let value = if rest.is_empty() {
            String::new()
        } else if let Some(after_quote) = rest.strip_prefix('"') {
            let mut buf = String::new();
            let mut chars = after_quote.chars().peekable();
            let mut closed = false;
            loop {
                while let Some(c) = chars.next() {
                    if c == '\\' {
                        match chars.next() {
                            Some('n') => buf.push('\n'),
                            Some('r') => buf.push('\r'),
                            Some('t') => buf.push('\t'),
                            Some('"') => buf.push('"'),
                            Some('\\') => buf.push('\\'),
                            Some(other) => {
                                buf.push('\\');
                                buf.push(other);
                            }
                            None => buf.push('\\'),
                        }
                    } else if c == '"' {
                        closed = true;
                        break;
                    } else {
                        buf.push(c);
                    }
                }
                if closed || i >= lines.len() {
                    break;
                }
                buf.push('\n');
                chars = lines[i].chars().peekable();
                i += 1;
            }
            buf
        } else if let Some(after_quote) = rest.strip_prefix('\'') {
            let mut buf = String::new();
            if let Some(end_idx) = after_quote.find('\'') {
                buf.push_str(&after_quote[..end_idx]);
            } else {
                buf.push_str(after_quote);
                while i < lines.len() {
                    buf.push('\n');
                    let next_line = lines[i];
                    i += 1;
                    if let Some(end_idx) = next_line.find('\'') {
                        buf.push_str(&next_line[..end_idx]);
                        break;
                    } else {
                        buf.push_str(next_line);
                    }
                }
            }
            buf
        } else if let Some(after_quote) = rest.strip_prefix('`') {
            let mut buf = String::new();
            if let Some(end_idx) = after_quote.find('`') {
                buf.push_str(&after_quote[..end_idx]);
            } else {
                buf.push_str(after_quote);
                while i < lines.len() {
                    buf.push('\n');
                    let next_line = lines[i];
                    i += 1;
                    if let Some(end_idx) = next_line.find('`') {
                        buf.push_str(&next_line[..end_idx]);
                        break;
                    } else {
                        buf.push_str(next_line);
                    }
                }
            }
            buf
        } else {
            // Unquoted: strip inline `# ...` comment if preceded by whitespace
            let mut end = rest.len();
            let bytes = rest.as_bytes();
            for idx in 0..bytes.len() {
                if bytes[idx] == b'#' && (idx == 0 || bytes[idx - 1].is_ascii_whitespace()) {
                    end = idx;
                    break;
                }
            }
            rest[..end].trim().to_string()
        };
        vars.insert(key.to_string(), value);
    }
    vars
}

/// Load `--env` files sequentially (later overrides earlier).
/// Present keys in files shadow `std::env::var`, even when empty.
pub async fn load_config(paths: &[String]) -> Result<GetConfig, String> {
    let mut file_vars: HashMap<String, String> = HashMap::new();
    for path in paths {
        let content = tokio::fs::read_to_string(Path::new(path))
            .await
            .map_err(|e| format!("无法读取配置文件 {path}: {e}"))?;
        for (k, v) in parse_env_content(&content) {
            file_vars.insert(k, v);
        }
    }
    Ok(Arc::new(move |name: &str| {
        if let Some(v) = file_vars.get(name) {
            Some(v.clone())
        } else {
            std::env::var(name).ok()
        }
    }))
}
