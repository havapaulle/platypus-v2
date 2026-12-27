use crate::search::types::{JsonObject, PreflightError};
use regex::Regex;
use serde_json::{Map, Value};
use std::collections::HashSet;
use std::fs::{File, metadata};
use std::io::Read;
use std::sync::OnceLock;

const MAX_PATCH_BYTES: usize = 64 * 1024;
const MAX_PATCH_DEPTH: usize = 16;
const MAX_GET_ENCODED_CHARS: usize = 1024;
const MAX_GET_TOTAL_ENCODED_CHARS: usize = 4096;

const FORBIDDEN_KEY_SEGMENTS: &[&str] = &["__proto__", "constructor", "prototype"];

const FORBIDDEN_FIELD_NAMES: &[&str] = &[
    "apikey",
    "accesstoken",
    "refreshtoken",
    "authtoken",
    "token",
    "secret",
    "clientsecret",
    "password",
    "passwd",
    "authorization",
    "auth",
    "bearer",
    "credential",
    "credentials",
    "cookie",
    "setcookie",
    "xapikey",
    "xsubscriptiontoken",
    "proxy",
    "proxyurl",
    "endpoint",
    "baseurl",
    "baseuri",
    "url",
    "uri",
    "method",
    "httpmethod",
    "headers",
    "header",
    "redirect",
    "redirects",
    "followredirect",
    "followredirects",
    "callback",
    "callbackurl",
    "webhook",
    "webhookurl",
    "notifyurl",
    "stream",
    "streaming",
    "timeout",
    "timeoutms",
    "retries",
    "retry",
    "maxretries",
];

fn normalize_field_name(name: &str) -> String {
    name.to_lowercase()
        .chars()
        .filter(|&c| c != '-' && c != '_')
        .collect()
}

fn is_forbidden_field_name(name: &str) -> bool {
    static API_KEY_RE: OnceLock<Regex> = OnceLock::new();
    let api_key_re = API_KEY_RE.get_or_init(|| Regex::new(r"(?i)^(?:.*[_-])?api[_-]?key$").unwrap());
    FORBIDDEN_KEY_SEGMENTS.contains(&name)
        || name.contains('.')
        || FORBIDDEN_FIELD_NAMES.contains(&normalize_field_name(name).as_str())
        || api_key_re.is_match(name)
}

fn assert_patch_safe_fields(value: &Value, depth: usize) -> Result<(), PreflightError> {
    match value {
        Value::Array(arr) => {
            for item in arr {
                assert_patch_safe_fields(item, depth + 1)?;
            }
        }
        Value::Object(map) => {
            for (key, child) in map {
                if key.is_empty() {
                    return Err(PreflightError(format!(
                        "--extra-json 不允许空字段名（第 {depth} 层）"
                    )));
                }
                if FORBIDDEN_KEY_SEGMENTS.contains(&key.as_str()) {
                    return Err(PreflightError(format!(
                        "--extra-json 禁止使用保留原型字段名（第 {depth} 层）"
                    )));
                }
                if key.contains('.') {
                    return Err(PreflightError(format!(
                        "--extra-json 不允许含点号的字段名（第 {depth} 层）"
                    )));
                }
                if is_forbidden_field_name(key) {
                    return Err(PreflightError(format!(
                        "--extra-json 禁止设置传输、鉴权或请求控制字段（第 {depth} 层）"
                    )));
                }
                assert_patch_safe_fields(child, depth + 1)?;
            }
        }
        _ => {}
    }
    Ok(())
}

struct StrictJsonParser<'a> {
    bytes: &'a [u8],
    text: &'a str,
    idx: usize,
}

impl<'a> StrictJsonParser<'a> {
    fn new(text: &'a str) -> Self {
        Self {
            bytes: text.as_bytes(),
            text,
            idx: 0,
        }
    }

    fn skip_ws(&mut self) {
        while self.idx < self.bytes.len() {
            match self.bytes[self.idx] {
                b' ' | b'\t' | b'\n' | b'\r' => self.idx += 1,
                _ => break,
            }
        }
    }

    fn parse_string(&mut self) -> Result<String, String> {
        if self.bytes.get(self.idx) != Some(&b'"') {
            return Err("期望字符串".to_string());
        }
        let start = self.idx;
        self.idx += 1;
        while self.idx < self.bytes.len() {
            let b = self.bytes[self.idx];
            if b == b'\\' {
                self.idx += 2;
                continue;
            }
            if b == b'"' {
                self.idx += 1;
                let slice = self
                    .text
                    .get(start..self.idx)
                    .ok_or_else(|| "字符串转义无效".to_string())?;
                return serde_json::from_str::<String>(slice)
                    .map_err(|_| "字符串转义无效".to_string());
            }
            if b < 0x20 {
                return Err("字符串包含未转义控制字符".to_string());
            }
            self.idx += 1;
        }
        Err("字符串未闭合".to_string())
    }

    fn parse_number(&mut self) -> Result<Value, String> {
        static NUM_RE: OnceLock<Regex> = OnceLock::new();
        let re = NUM_RE.get_or_init(|| Regex::new(r"^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?").unwrap());
        let slice = &self.text[self.idx..];
        let m = re.find(slice).ok_or_else(|| "无效数字".to_string())?;
        let token = m.as_str();
        self.idx += token.len();
        let f: f64 = token.parse().map_err(|_| "数字必须有限".to_string())?;
        if !f.is_finite() {
            return Err("数字必须有限".to_string());
        }
        serde_json::from_str::<Value>(token).map_err(|_| "数字必须有限".to_string())
    }

    fn parse_value(&mut self, depth: usize) -> Result<Value, String> {
        self.skip_ws();
        let b = *self.bytes.get(self.idx).ok_or_else(|| "无法识别的值".to_string())?;
        match b {
            b'{' => {
                let next_depth = depth + 1;
                if next_depth > MAX_PATCH_DEPTH {
                    return Err(format!("嵌套超过 {MAX_PATCH_DEPTH} 层"));
                }
                self.parse_object(next_depth).map(Value::Object)
            }
            b'[' => {
                let next_depth = depth + 1;
                if next_depth > MAX_PATCH_DEPTH {
                    return Err(format!("嵌套超过 {MAX_PATCH_DEPTH} 层"));
                }
                self.parse_array(next_depth).map(Value::Array)
            }
            b'"' => self.parse_string().map(Value::String),
            b'-' | b'0'..=b'9' => self.parse_number(),
            _ => {
                let rest = &self.text[self.idx..];
                if rest.starts_with("true") {
                    self.idx += 4;
                    Ok(Value::Bool(true))
                } else if rest.starts_with("false") {
                    self.idx += 5;
                    Ok(Value::Bool(false))
                } else if rest.starts_with("null") {
                    self.idx += 4;
                    Ok(Value::Null)
                } else {
                    Err("无法识别的值".to_string())
                }
            }
        }
    }

    fn parse_array(&mut self, depth: usize) -> Result<Vec<Value>, String> {
        self.idx += 1;
        let mut items = Vec::new();
        self.skip_ws();
        if self.bytes.get(self.idx) == Some(&b']') {
            self.idx += 1;
            return Ok(items);
        }
        loop {
            items.push(self.parse_value(depth)?);
            self.skip_ws();
            match self.bytes.get(self.idx) {
                Some(&b',') => {
                    self.idx += 1;
                }
                Some(&b']') => {
                    self.idx += 1;
                    return Ok(items);
                }
                _ => return Err("数组缺少逗号或结束符".to_string()),
            }
        }
    }

    fn parse_object(&mut self, depth: usize) -> Result<JsonObject, String> {
        self.idx += 1;
        let mut out = Map::new();
        let mut seen = HashSet::new();
        self.skip_ws();
        if self.bytes.get(self.idx) == Some(&b'}') {
            self.idx += 1;
            return Ok(out);
        }
        loop {
            self.skip_ws();
            let key = self.parse_string()?;
            if !seen.insert(key.clone()) {
                return Err("存在重复成员名".to_string());
            }
            self.skip_ws();
            if self.bytes.get(self.idx) != Some(&b':') {
                return Err("对象缺少冒号".to_string());
            }
            self.idx += 1;
            let val = self.parse_value(depth)?;
            out.insert(key, val);
            self.skip_ws();
            match self.bytes.get(self.idx) {
                Some(&b',') => {
                    self.idx += 1;
                }
                Some(&b'}') => {
                    self.idx += 1;
                    return Ok(out);
                }
                _ => return Err("对象缺少逗号或结束符".to_string()),
            }
        }
    }
}

pub fn parse_patch_text(text: &str) -> Result<JsonObject, PreflightError> {
    if text.len() > MAX_PATCH_BYTES {
        return Err(PreflightError(format!(
            "--extra-json 不能超过 {MAX_PATCH_BYTES} 字节"
        )));
    }
    let mut parser = StrictJsonParser::new(text);
    let val = parser
        .parse_value(0)
        .map_err(|reason| PreflightError(format!("--extra-json 不是合法的单一 JSON 对象: {reason}")))?;
    parser.skip_ws();
    if parser.idx != parser.bytes.len() {
        return Err(PreflightError(
            "--extra-json 不是合法的单一 JSON 对象: JSON 之后存在多余内容".to_string(),
        ));
    }
    let Value::Object(obj) = val else {
        return Err(PreflightError(
            "--extra-json 不是合法的单一 JSON 对象: 根节点必须为 JSON 对象".to_string(),
        ));
    };
    assert_patch_safe_fields(&Value::Object(obj.clone()), 1)?;
    Ok(obj)
}

pub fn load_patch_file_sync(raw_path: &str) -> Result<String, PreflightError> {
    if raw_path.is_empty() || raw_path.trim() != raw_path {
        return Err(PreflightError("--extra-json-file 需要本地文件路径".to_string()));
    }
    if raw_path.contains("://") || raw_path.starts_with("file:") || raw_path.starts_with("/dev/") {
        return Err(PreflightError(
            "--extra-json-file 只接受普通本地文件，不支持 URL 或设备文件".to_string(),
        ));
    }
    let meta = metadata(raw_path)
        .map_err(|_| PreflightError("--extra-json-file 指定的文件不存在或不可读".to_string()))?;
    if !meta.is_file() {
        return Err(PreflightError(
            "--extra-json-file 只接受普通本地文件".to_string(),
        ));
    }
    if meta.len() > MAX_PATCH_BYTES as u64 {
        return Err(PreflightError(format!(
            "--extra-json 文件不能超过 {MAX_PATCH_BYTES} 字节"
        )));
    }
    let file = File::open(raw_path)
        .map_err(|_| PreflightError("--extra-json-file 指定的文件不可读".to_string()))?;
    let mut buf = Vec::new();
    file.take((MAX_PATCH_BYTES + 1) as u64)
        .read_to_end(&mut buf)
        .map_err(|_| PreflightError("--extra-json-file 指定的文件不可读".to_string()))?;
    if buf.len() > MAX_PATCH_BYTES {
        return Err(PreflightError(format!(
            "--extra-json 文件不能超过 {MAX_PATCH_BYTES} 字节"
        )));
    }
    String::from_utf8(buf)
        .map_err(|_| PreflightError("--extra-json-file 文件不是合法 UTF-8 编码".to_string()))
}

fn collect_leaf_paths(obj: &JsonObject, prefix: &str, out: &mut Vec<String>) {
    for (key, value) in obj {
        let next = if prefix.is_empty() {
            key.clone()
        } else {
            format!("{prefix}.{key}")
        };
        if let Value::Object(child) = value {
            let before = out.len();
            collect_leaf_paths(child, &next, out);
            if out.len() == before {
                out.push(next);
            }
        } else {
            out.push(next);
        }
    }
}

fn is_ancestor_of(candidate: &str, target: &str) -> bool {
    target.starts_with(&format!("{candidate}."))
}

fn encode_query_len(obj: &JsonObject) -> usize {
    let mut ser = url::form_urlencoded::Serializer::new(String::new());
    for (k, v) in obj {
        if v.is_null() {
            continue;
        }
        let s = match v {
            Value::String(s) => s.clone(),
            other => other.to_string(),
        };
        ser.append_pair(k, &s);
    }
    ser.finish().len()
}

fn assert_patch_scalar_only(patch: &JsonObject) -> Result<(), PreflightError> {
    let mut ser = url::form_urlencoded::Serializer::new(String::new());
    for (idx, (k, v)) in patch.iter().enumerate() {
        if v.is_null() || v.is_object() || v.is_array() {
            return Err(PreflightError(format!(
                "--extra-json GET 渠道仅接受顶层字符串、有限数或布尔（第 {} 个成员）",
                idx + 1
            )));
        }
        let s = match v {
            Value::String(s) => s.clone(),
            other => other.to_string(),
        };
        ser.append_pair(k, &s);
    }
    if ser.finish().len() > MAX_GET_ENCODED_CHARS {
        return Err(PreflightError(format!(
            "--extra-json GET 渠道编码后长度不能超过 {MAX_GET_ENCODED_CHARS}"
        )));
    }
    Ok(())
}

fn merge_object_into(
    target: &mut JsonObject,
    source: &JsonObject,
    depth: usize,
) -> Result<(), PreflightError> {
    for (key, value) in source {
        if let Some(existing) = target.get_mut(key) {
            let existing_is_obj = existing.is_object();
            let value_is_obj = value.is_object();
            if existing_is_obj && value_is_obj {
                if let (Value::Object(t_obj), Value::Object(s_obj)) = (existing, value) {
                    merge_object_into(t_obj, s_obj, depth + 1)?;
                }
            } else if existing_is_obj != value_is_obj {
                return Err(PreflightError(format!(
                    "--extra-json 不能用对象与非对象互相覆盖（第 {depth} 层）"
                )));
            } else {
                *existing = value.clone();
            }
        } else {
            target.insert(key.clone(), value.clone());
        }
    }
    Ok(())
}

pub struct PatchMergeOptions<'a> {
    pub patch: &'a JsonObject,
    pub protected_paths: &'a [&'static str],
    pub scalar_only: bool,
}

pub fn apply_patch(
    merged: &JsonObject,
    generated: &JsonObject,
    options: &PatchMergeOptions<'_>,
) -> Result<JsonObject, PreflightError> {
    assert_patch_safe_fields(&Value::Object(options.patch.clone()), 1)?;
    if options.scalar_only {
        assert_patch_scalar_only(options.patch)?;
    }

    let mut all_protected: Vec<String> = options
        .protected_paths
        .iter()
        .map(|s| s.to_string())
        .collect();
    let mut gen_leaves = Vec::new();
    collect_leaf_paths(generated, "", &mut gen_leaves);
    for leaf in gen_leaves {
        if !all_protected.contains(&leaf) {
            all_protected.push(leaf);
        }
    }

    fn visit(
        obj: &JsonObject,
        prefix: &str,
        depth: usize,
        all_protected: &[String],
    ) -> Result<(), PreflightError> {
        for (key, child) in obj {
            let full = if prefix.is_empty() {
                key.clone()
            } else {
                format!("{prefix}.{key}")
            };
            if all_protected
                .iter()
                .any(|p| p == &full || is_ancestor_of(p, &full))
            {
                return Err(PreflightError(format!(
                    "--extra-json 禁止覆盖公共交集或受保护字段（第 {depth} 层）"
                )));
            }
            if all_protected.iter().any(|p| is_ancestor_of(&full, p)) {
                match child {
                    Value::Object(child_obj) if !child_obj.is_empty() => {}
                    _ => {
                        return Err(PreflightError(format!(
                            "--extra-json 禁止整体替换受保护字段的祖先（第 {depth} 层）"
                        )));
                    }
                }
            }
            if let Value::Object(child_obj) = child {
                visit(child_obj, &full, depth + 1, all_protected)?;
            }
        }
        Ok(())
    }

    visit(options.patch, "", 1, &all_protected)?;

    let mut sandbox = merged.clone();
    merge_object_into(&mut sandbox, options.patch, 1)?;
    if options.scalar_only && encode_query_len(&sandbox) > MAX_GET_TOTAL_ENCODED_CHARS {
        return Err(PreflightError(format!(
            "--extra-json 合并后 GET 查询串长度不能超过 {MAX_GET_TOTAL_ENCODED_CHARS}"
        )));
    }
    Ok(sandbox)
}
