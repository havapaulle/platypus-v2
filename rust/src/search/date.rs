use crate::search::types::{DateWindowSource, DateWindowVO, PreflightError};
use chrono::{DateTime, Days, NaiveDate, Utc};
use regex::Regex;
use std::sync::OnceLock;

pub fn valid_day(day: &str) -> bool {
    if day.len() != 10 || day.starts_with("0000") {
        return false;
    }
    let bytes = day.as_bytes();
    if bytes[4] != b'-' || bytes[7] != b'-' {
        return false;
    }
    let Ok(y) = day[0..4].parse::<i32>() else {
        return false;
    };
    let Ok(m) = day[5..7].parse::<u32>() else {
        return false;
    };
    let Ok(d) = day[8..10].parse::<u32>() else {
        return false;
    };
    if !(1..=9999).contains(&y) {
        return false;
    }
    NaiveDate::from_ymd_opt(y, m, d).is_some()
}

pub fn shift_day(day: &str, delta_days: i64) -> Option<String> {
    if !valid_day(day) {
        return None;
    }
    let date = NaiveDate::parse_from_str(day, "%Y-%m-%d").ok()?;
    let shifted = if delta_days >= 0 {
        date.checked_add_days(Days::new(delta_days as u64))?
    } else {
        date.checked_sub_days(Days::new((-delta_days) as u64))?
    };
    let formatted = shifted.format("%Y-%m-%d").to_string();
    if valid_day(&formatted) {
        Some(formatted)
    } else {
        None
    }
}

pub fn mdy(day: &str) -> String {
    format!("{}/{}/{}", &day[5..7], &day[8..10], &day[0..4])
}

pub fn today_utc() -> String {
    Utc::now().format("%Y-%m-%d").to_string()
}

pub fn parse_date_window(
    after: Option<&str>,
    before: Option<&str>,
    between: Option<&str>,
    today: Option<String>,
) -> Result<DateWindowVO, PreflightError> {
    let today = today.unwrap_or_else(today_utc);
    if between.is_some() && (after.is_some() || before.is_some()) {
        return Err(PreflightError(
            "--between 不能与 --after / --before 混用".to_string(),
        ));
    }
    if let Some(between_val) = between {
        let parts: Vec<&str> = between_val.split(',').collect();
        if parts.len() != 2 {
            return Err(PreflightError(
                "--between 必须为 YYYY-MM-DD,YYYY-MM-DD 格式".to_string(),
            ));
        }
        let lower = parts[0].trim();
        let upper = parts[1].trim();
        if !valid_day(lower) || !valid_day(upper) {
            return Err(PreflightError(
                "--between 需要有效日期 YYYY-MM-DD,YYYY-MM-DD".to_string(),
            ));
        }
        if lower > upper {
            return Err(PreflightError(
                "--between 开始日期不能晚于结束日期".to_string(),
            ));
        }
        return Ok(DateWindowVO {
            source: DateWindowSource::Between,
            lower: Some(lower.to_string()),
            upper: Some(upper.to_string()),
            today,
        });
    }
    if after.is_none() && before.is_none() {
        return Ok(DateWindowVO {
            source: DateWindowSource::None,
            lower: None,
            upper: None,
            today,
        });
    }
    if let Some(a) = after {
        if !valid_day(a) {
            return Err(PreflightError("--after 需要有效日期 YYYY-MM-DD".to_string()));
        }
    }
    if let Some(b) = before {
        if !valid_day(b) {
            return Err(PreflightError("--before 需要有效日期 YYYY-MM-DD".to_string()));
        }
    }
    if let (Some(a), Some(b)) = (after, before) {
        if a > b {
            return Err(PreflightError("--after 不能晚于 --before".to_string()));
        }
    }
    Ok(DateWindowVO {
        source: DateWindowSource::Bounds,
        lower: after.map(|s| s.to_string()),
        upper: before.map(|s| s.to_string()),
        today,
    })
}

pub fn utc_day(value: Option<&str>) -> Option<String> {
    let val = value?;
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| {
        Regex::new(r"(?i)^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d\d:?\d\d)$").unwrap()
    });
    if !re.is_match(val) || !valid_day(&val[..10]) {
        return None;
    }
    // Normalize +HHMM without colon and missing seconds if needed for RFC3339 parsing
    let normalized = normalize_iso_for_rfc3339(val);
    let dt = DateTime::parse_from_rfc3339(&normalized).ok()?;
    Some(dt.with_timezone(&Utc).format("%Y-%m-%d").to_string())
}

fn normalize_iso_for_rfc3339(val: &str) -> String {
    let mut s = val.to_string();
    // Ensure uppercase T and Z
    if let Some(pos) = s.find('t') {
        s.replace_range(pos..pos + 1, "T");
    }
    if s.ends_with('z') {
        s.pop();
        s.push('Z');
    }
    // If timezone offset is ±HHMM (5 chars at end), insert colon
    let bytes = s.as_bytes();
    if bytes.len() >= 5 {
        let sign = bytes[bytes.len() - 5];
        if (sign == b'+' || sign == b'-')
            && bytes[bytes.len() - 4..].iter().all(|b| b.is_ascii_digit())
        {
            let insert_pos = s.len() - 2;
            s.insert(insert_pos, ':');
        }
    }
    // If missing seconds (YYYY-MM-DDTHH:MMZ or YYYY-MM-DDTHH:MM+08:00)
    if let Some(t_pos) = s.find('T') {
        let rest = &s[t_pos + 1..];
        let tz_pos = rest
            .find('Z')
            .or_else(|| rest.find('+'))
            .or_else(|| rest.find('-'))
            .unwrap_or(rest.len());
        let time_part = &rest[..tz_pos];
        if time_part.len() == 5 {
            let insert_at = t_pos + 1 + 5;
            s.insert_str(insert_at, ":00");
        }
    }
    s
}

pub fn calendar_day(value: Option<&str>) -> Option<String> {
    let val = value?;
    if let Some(u) = utc_day(Some(val)) {
        return Some(u);
    }
    if val.len() == 10 && valid_day(val) {
        return Some(val.to_string());
    }
    static LOCAL_ISO_RE: OnceLock<Regex> = OnceLock::new();
    let re = LOCAL_ISO_RE.get_or_init(|| {
        Regex::new(r"(?i)^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?$")
            .unwrap()
    });
    if re.is_match(val) && valid_day(&val[..10]) {
        return Some(val[..10].to_string());
    }
    None
}
