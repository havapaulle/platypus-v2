use crate::providers::WebProviderDescriptor;
use crate::search::date::valid_day;
use crate::search::patch::{PatchMergeOptions, apply_patch};
use crate::search::types::{CliArgument, JsonObject, OptionKind, OptionSpec, PreflightError};
use crate::CLI_COMMAND;
use regex::Regex;
use serde_json::{Map, Value};
use std::collections::{BTreeMap, HashMap, HashSet};

const FORBIDDEN_SEGMENTS: &[&str] = &["__proto__", "constructor", "prototype"];

fn validate_path_segments(path: &str) -> Result<Vec<&str>, PreflightError> {
    let segs: Vec<&str> = path.split('.').collect();
    if segs.is_empty()
        || segs
            .iter()
            .any(|s| s.is_empty() || FORBIDDEN_SEGMENTS.contains(s))
    {
        return Err(PreflightError(format!("非法专属参数路径: --{path}")));
    }
    Ok(segs)
}

fn decode_scalar(
    spec: &OptionSpec,
    raw: Option<&str>,
    full_flag: &str,
) -> Result<Value, PreflightError> {
    let Some(raw) = raw else {
        if spec.kind == OptionKind::Bool && spec.switch {
            return Ok(Value::Bool(true));
        }
        return Err(PreflightError(format!("缺少参数值: {full_flag}")));
    };
    match spec.kind {
        OptionKind::Text => {
            if raw.trim().is_empty() {
                return Err(PreflightError(format!("{full_flag} 必须为非空文本")));
            }
            if let Some(max_len) = spec.max_length {
                if raw.chars().count() > max_len {
                    return Err(PreflightError(format!(
                        "{full_flag} 长度不能超过 {max_len} 字符"
                    )));
                }
            }
            if let Some(pat) = spec.pattern {
                let re = Regex::new(pat).expect("valid option pattern");
                if !re.is_match(raw) {
                    return Err(PreflightError(match spec.pattern_hint {
                        Some(hint) => format!("{full_flag} {hint}"),
                        None => format!("{full_flag} 格式无效"),
                    }));
                }
            }
            Ok(Value::String(raw.to_string()))
        }
        OptionKind::Int => {
            let re = Regex::new(r"^-?\d+$").unwrap();
            if !re.is_match(raw) {
                return Err(PreflightError(format!("{full_flag} 必须为整数")));
            }
            let value: i64 = raw
                .parse()
                .map_err(|_| PreflightError(format!("{full_flag} 超出安全整数范围")))?;
            if value.unsigned_abs() > 9_007_199_254_740_991 {
                return Err(PreflightError(format!("{full_flag} 超出安全整数范围")));
            }
            if let Some(min) = spec.min {
                if (value as f64) < min {
                    return Err(PreflightError(format!("{full_flag} 不能小于 {}", min as i64)));
                }
            }
            if let Some(max) = spec.max {
                if (value as f64) > max {
                    return Err(PreflightError(format!("{full_flag} 不能大于 {}", max as i64)));
                }
            }
            Ok(Value::Number(value.into()))
        }
        OptionKind::Number => {
            let re = Regex::new(r"^-?(?:0|[1-9]\d*)(?:\.\d+)?$").unwrap();
            if !re.is_match(raw) {
                return Err(PreflightError(format!("{full_flag} 必须为有限数字")));
            }
            let value: f64 = raw
                .parse()
                .map_err(|_| PreflightError(format!("{full_flag} 必须为有限数字")))?;
            if !value.is_finite() {
                return Err(PreflightError(format!("{full_flag} 必须为有限数字")));
            }
            if let Some(min) = spec.min {
                if value < min {
                    return Err(PreflightError(format!("{full_flag} 不能小于 {min}")));
                }
            }
            if let Some(max) = spec.max {
                if value > max {
                    return Err(PreflightError(format!("{full_flag} 不能大于 {max}")));
                }
            }
            let num = serde_json::Number::from_f64(value)
                .ok_or_else(|| PreflightError(format!("{full_flag} 必须为有限数字")))?;
            Ok(Value::Number(num))
        }
        OptionKind::Bool => match raw {
            "true" => Ok(Value::Bool(true)),
            "false" => Ok(Value::Bool(false)),
            _ => Err(PreflightError(format!("{full_flag} 必须为 true 或 false"))),
        },
        OptionKind::Enum => {
            let choices = spec.choices.unwrap_or(&[]);
            if !choices.contains(&raw) {
                return Err(PreflightError(format!(
                    "{full_flag} 必须为: {}",
                    choices.join(", ")
                )));
            }
            Ok(Value::String(raw.to_string()))
        }
        OptionKind::Day => {
            if !valid_day(raw) {
                return Err(PreflightError(format!(
                    "{full_flag} 必须为有效日期 YYYY-MM-DD"
                )));
            }
            Ok(Value::String(raw.to_string()))
        }
    }
}

pub fn decode_extension_args(
    provider: &str,
    specs: &[OptionSpec],
    protected_paths: &[&'static str],
    tokens: &[CliArgument],
) -> Result<JsonObject, PreflightError> {
    if tokens.is_empty() {
        return Ok(Map::new());
    }
    let spec_map: HashMap<&str, &OptionSpec> = specs.iter().map(|s| (s.flag, s)).collect();
    let protected_set: HashSet<&str> = protected_paths.iter().copied().collect();
    let mut values: BTreeMap<String, Vec<Value>> = BTreeMap::new();

    for token in tokens {
        validate_path_segments(&token.path)?;
        let full_flag = format!("--{}", token.path);
        if protected_set.contains(token.path.as_str())
            || protected_paths.iter().any(|p| {
                token.path.starts_with(&format!("{p}.")) || p.starts_with(&format!("{}.", token.path))
            })
        {
            return Err(PreflightError(format!(
                "{full_flag} 由公共交集参数管理，禁止通过专属参数覆盖"
            )));
        }
        let Some(spec) = spec_map.get(token.path.as_str()) else {
            return Err(PreflightError(format!(
                "未知专属参数: {full_flag}（可用 --provider {provider} --help 查看）"
            )));
        };
        let decoded = decode_scalar(spec, token.raw.as_deref(), &full_flag)?;
        let entry = values.entry(spec.flag.to_string()).or_default();
        if !entry.is_empty() && !spec.many {
            return Err(PreflightError(format!("重复专属参数: {full_flag}")));
        }
        entry.push(decoded);
        if let Some(max_items) = spec.max_items {
            if entry.len() > max_items {
                return Err(PreflightError(format!(
                    "{full_flag} 最多允许 {max_items} 项"
                )));
            }
        }
    }

    let present: HashSet<&str> = values.keys().map(|s| s.as_str()).collect();
    for flag in &present {
        if let Some(spec) = spec_map.get(flag) {
            if let Some(excludes) = spec.excludes {
                for excluded in excludes {
                    if present.contains(excluded) {
                        return Err(PreflightError(format!("--{flag} 与 --{excluded} 互斥")));
                    }
                }
            }
        }
        for other in &present {
            if other != flag && other.starts_with(&format!("{flag}.")) {
                return Err(PreflightError(format!("--{flag} 与 --{other} 不能同时传入")));
            }
        }
    }

    let mut result = Map::new();
    for (flag, mut list) in values {
        if let Some(spec) = spec_map.get(flag.as_str()) {
            if spec.many {
                result.insert(flag, Value::Array(list));
            } else {
                result.insert(flag, list.remove(0));
            }
        }
    }
    Ok(result)
}

fn set_leaf_path(target: &mut JsonObject, path: &[&str], value: Value) {
    if path.is_empty() {
        return;
    }
    if path.len() == 1 {
        target.insert(path[0].to_string(), value);
        return;
    }
    let seg = path[0];
    let needs_new = !matches!(target.get(seg), Some(Value::Object(_)));
    if needs_new {
        target.insert(seg.to_string(), Value::Object(Map::new()));
    }
    if let Some(Value::Object(next)) = target.get_mut(seg) {
        set_leaf_path(next, &path[1..], value);
    }
}

fn remove_path(target: &mut JsonObject, path: &[&str]) {
    if path.is_empty() {
        return;
    }
    if path.len() == 1 {
        target.remove(path[0]);
        return;
    }
    if let Some(Value::Object(child)) = target.get_mut(path[0]) {
        remove_path(child, &path[1..]);
    }
}

fn collect_leaf_paths(obj: &JsonObject, prefix: &str, out: &mut Vec<String>) {
    for (k, v) in obj {
        let next = if prefix.is_empty() {
            k.clone()
        } else {
            format!("{prefix}.{k}")
        };
        if let Value::Object(child) = v {
            collect_leaf_paths(child, &next, out);
        } else {
            out.push(next);
        }
    }
}

fn is_protected_path(path_str: &str, generated_paths: &[String]) -> bool {
    generated_paths.iter().any(|p| {
        path_str == p
            || path_str.starts_with(&format!("{p}."))
            || p.starts_with(&format!("{path_str}."))
    })
}

pub fn merge_provider_params(
    specs: &[OptionSpec],
    defaults: &JsonObject,
    generated: &JsonObject,
    extra: &JsonObject,
    patch: Option<&PatchMergeOptions<'_>>,
) -> Result<JsonObject, PreflightError> {
    let mut merged = defaults.clone();
    for (k, v) in generated {
        match (merged.get_mut(k), v) {
            (Some(Value::Object(m_obj)), Value::Object(g_obj)) => {
                for (gk, gv) in g_obj {
                    m_obj.insert(gk.clone(), gv.clone());
                }
            }
            _ => {
                merged.insert(k.clone(), v.clone());
            }
        }
    }

    let mut generated_paths = Vec::new();
    collect_leaf_paths(generated, "", &mut generated_paths);
    let spec_map: HashMap<&str, &OptionSpec> = specs.iter().map(|s| (s.flag, s)).collect();

    for (flag, value) in extra {
        let Some(spec) = spec_map.get(flag.as_str()) else {
            continue;
        };
        let dot_path = spec.path.join(".");
        if is_protected_path(&dot_path, &generated_paths) {
            return Err(PreflightError(format!(
                "--{flag} 与公共交集生成的上游参数冲突，请只使用交集参数"
            )));
        }
        if let Some(excludes) = spec.excludes {
            for excluded in excludes {
                if let Some(ex_spec) = spec_map.get(excluded) {
                    remove_path(&mut merged, ex_spec.path);
                } else {
                    let segs: Vec<&str> = excluded.split('.').collect();
                    remove_path(&mut merged, &segs);
                }
            }
        }
        set_leaf_path(&mut merged, spec.path, value.clone());
    }

    if let Some(p) = patch {
        return apply_patch(&merged, generated, p);
    }
    Ok(merged)
}

pub fn format_provider_help(desc: &WebProviderDescriptor) -> String {
    let env_line = if desc.required_config.is_empty() {
        "(免 Key，无需环境变量)".to_string()
    } else {
        desc.required_config.join(", ")
    };
    let caps = desc.adapter.capabilities();
    let mut lines = vec![
        format!("渠道: {} ({})", desc.name, desc.summary),
        format!("分档: {:?} 档（{}）", desc.tier, desc.tier.label()),
        format!(
            "支持统一 DTO / 多渠道融合: {}",
            if desc.supports_unified_dto {
                "是"
            } else {
                "否（仅支持渠道专属参数模式）"
            }
        ),
        format!("简介: {}", desc.platypus_provider_description),
        if desc.supports_unified_dto {
            format!(
                "用法: {CLI_COMMAND} --provider {} --search <关键词> [--limit 5] [公共交集选项] [专属选项]",
                desc.name
            )
        } else {
            format!(
                "用法: {CLI_COMMAND} --provider {} [渠道专属选项 / --extra-json]（不支持统一 DTO 标准字段，且不可用于 --providers）",
                desc.name
            )
        },
        format!("环境变量: {env_line}"),
        format!(
            "默认 RRF 系数: {} | 传输: {} | 日期支持: {}",
            caps.coefficient, caps.transport, caps.dates
        ),
        String::new(),
        "专属选项（单渠道专用，自动从 schema 生成）:".to_string(),
    ];

    if desc.options.is_empty() {
        lines.push("  (无专属选项)".to_string());
    } else {
        for spec in desc.options {
            let type_tag = if spec.many {
                let repeat = match spec.max_items {
                    Some(max_items) => format!("重复传参，最多 {max_items} 项"),
                    None => "重复传参".to_string(),
                };
                format!("{}[] ({repeat})", spec.kind.as_str())
            } else {
                spec.kind.as_str().to_string()
            };
            let choice_tag = match spec.choices {
                Some(c) => format!(" ({})", c.join("|")),
                None => String::new(),
            };
            let mut range_parts = Vec::new();
            match (spec.min, spec.max) {
                (Some(min), Some(max)) => range_parts.push(format!("范围:{min}..{max}")),
                (Some(min), None) => range_parts.push(format!(">={min}")),
                (None, Some(max)) => range_parts.push(format!("<={max}")),
                (None, None) => {}
            }
            if let Some(max_len) = spec.max_length {
                range_parts.push(format!("≤{max_len}字符"));
            }
            let range_tag = if range_parts.is_empty() {
                String::new()
            } else {
                format!(" [{}]", range_parts.join(", "))
            };
            let def_tag = match spec.default_hint {
                Some(d) => format!(" 默认:{d}"),
                None => String::new(),
            };
            let exclude_tag = match spec.excludes {
                Some(ex) if !ex.is_empty() => format!(
                    " 互斥:{}",
                    ex.iter()
                        .map(|e| format!("--{e}"))
                        .collect::<Vec<_>>()
                        .join(", ")
                ),
                _ => String::new(),
            };
            let switch_tag = if spec.kind == OptionKind::Bool && spec.switch {
                " (可省值表示 true)"
            } else {
                ""
            };
            lines.push(format!(
                "  --{} <{type_tag}{choice_tag}>{range_tag}{switch_tag}{def_tag}{exclude_tag} — {}",
                spec.flag, spec.help
            ));
        }
    }

    lines.push(String::new());
    lines.push(format!(
        "受保护路径（由公共交集管理，禁止专属参数或补丁覆盖）: {}",
        desc.protected_paths.join(", ")
    ));
    lines.push(String::new());
    lines.push("逃生通道（仅单渠道，与上述专属选项互斥）:".to_string());
    lines.push("  --extra-json '<对象>' | --extra-json-file <路径>".to_string());
    lines.push(
        "  仅用于上游已变、schema 尚未覆盖的字段；不可覆盖公共交集字段或传输/鉴权字段。"
            .to_string(),
    );
    lines.join("\n")
}
