use platypus::ai::links::{find_newly_added_link, parse_srcset_urls};
use platypus::config::{config_from_map, parse_env_content};
use platypus::providers::bing_web::decode_bing_target_url;
use platypus::providers::registry::{
    all_descriptors, all_web_provider_ids, format_provider_list, get_web_provider,
    get_web_providers_by_tier,
};
use platypus::safe_http::sanitize_secret_text;
use platypus::search::date::{parse_date_window, shift_day, valid_day};
use platypus::search::filter::{
    canonical_url, format_display_url, strip_unsafe_invisible, truncate_snippet,
};
use platypus::search::options::{QueryLanguage, detect_query_language, parse_search_request};
use platypus::search::origin::{
    cleanup_expired_origin_dirs, resolve_origin_response_max_bytes, serialize_origin_payload,
};
use platypus::search::patch::{PatchMergeOptions, apply_patch, parse_patch_text};
use platypus::search::run::{build_http_client, execute_search};
use platypus::search::schema::format_provider_help;
use platypus::search::types::{AIRequestDTO, ProviderTier, WebId};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use url::Url;

fn cfg(pairs: &[(&str, &str)]) -> platypus::config::GetConfig {
    let mut map = HashMap::new();
    for (k, v) in pairs {
        map.insert((*k).to_string(), (*v).to_string());
    }
    config_from_map(map)
}

fn s(arr: &[&str]) -> Vec<String> {
    arr.iter().map(|x| (*x).to_string()).collect()
}

async fn start_mock_http_server(
    handler: Arc<dyn Fn(String, String) -> (u16, String, String, Vec<(String, String)>) + Send + Sync>,
) -> (String, tokio::task::JoinHandle<()>) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let handle = tokio::spawn(async move {
        loop {
            let Ok((mut stream, _)) = listener.accept().await else {
                break;
            };
            let h = handler.clone();
            tokio::spawn(async move {
                let mut buf = vec![0u8; 65536];
                let n = stream.read(&mut buf).await.unwrap_or(0);
                if n == 0 {
                    return;
                }
                let raw = String::from_utf8_lossy(&buf[..n]).into_owned();
                let first_line = raw.lines().next().unwrap_or("");
                let path = first_line.split_whitespace().nth(1).unwrap_or("/").to_string();
                let body = raw
                    .split_once("\r\n\r\n")
                    .map(|(_, b)| b.to_string())
                    .unwrap_or_default();
                let (status, content_type, resp_body, extra_headers) = h(path, body);
                let mut header_str = format!(
                    "HTTP/1.1 {status} OK\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\n",
                    resp_body.len()
                );
                for (k, v) in extra_headers {
                    header_str.push_str(&format!("{k}: {v}\r\n"));
                }
                header_str.push_str("\r\n");
                let _ = stream.write_all(header_str.as_bytes()).await;
                let _ = stream.write_all(resp_body.as_bytes()).await;
                let _ = stream.shutdown().await;
            });
        }
    });
    (format!("http://127.0.0.1:{}", addr.port()), handle)
}

#[test]
fn registry_and_help_invariants() {
    let all = all_descriptors();
    assert_eq!(all.len(), 14);
    assert_eq!(all_web_provider_ids().len(), 14);
    let tiers = get_web_providers_by_tier(ProviderTier::A).len()
        + get_web_providers_by_tier(ProviderTier::B).len()
        + get_web_providers_by_tier(ProviderTier::C).len();
    assert_eq!(tiers, 14);

    for desc in all {
        let help = format_provider_help(desc);
        assert!(help.contains(desc.name.as_str()));
        for env_var in desc.required_config {
            assert!(help.contains(env_var));
        }
        for opt in desc.options {
            assert!(help.contains(&format!("--{}", opt.flag)));
        }
    }

    let list = format_provider_list(&cfg(&[]));
    assert_eq!(list.len(), 14);
    let free_cnt = list.iter().filter(|i| i.free && i.configured).count();
    assert_eq!(free_cnt, 3);
}

#[test]
fn env_parsing_and_language_detection() {
    let vars = parse_env_content(
        "# comment\nexport FOO=\"bar\\nbaz\"\nEMPTY=\nSINGLE='hello # world'\nPLAIN=val # trailing\n",
    );
    assert_eq!(vars.get("FOO").map(String::as_str), Some("bar\nbaz"));
    assert_eq!(vars.get("EMPTY").map(String::as_str), Some(""));
    assert_eq!(vars.get("SINGLE").map(String::as_str), Some("hello # world"));
    assert_eq!(vars.get("PLAIN").map(String::as_str), Some("val"));

    assert_eq!(detect_query_language("机器学习原理"), QueryLanguage::Zh);
    assert_eq!(detect_query_language("Node.js 22 fetch"), QueryLanguage::En);
    assert_eq!(detect_query_language("123456"), QueryLanguage::Other);
}

#[test]
fn date_window_and_options_preflight() {
    assert!(valid_day("2024-02-29"));
    assert!(!valid_day("2025-02-29"));
    assert!(!valid_day("0000-01-01"));
    assert_eq!(shift_day("2026-01-01", -1).as_deref(), Some("2025-12-31"));
    assert_eq!(shift_day("9999-12-31", 1), None);
    assert!(parse_date_window(Some("2026-01-01"), None, Some("2026-01-01,2026-01-02"), None).is_err());

    let empty = cfg(&[]);
    assert!(parse_search_request(&s(&["--search", "node"]), &empty, 30000, AIRequestDTO::default(), None).is_err());
    assert!(parse_search_request(&s(&["--provider", "exa,exa", "--search", "node"]), &empty, 30000, AIRequestDTO::default(), None).is_err());
    assert!(parse_search_request(&s(&["--provider", "exa,tavily", "--search", "node", "--type", "neural"]), &empty, 30000, AIRequestDTO::default(), None).is_err());
    assert!(parse_search_request(&s(&["--provider", "exa", "--search", "node", "--type", "neural", "--extra-json", r#"{"livecrawl":"always"}"#]), &empty, 30000, AIRequestDTO::default(), None).is_err());

    let clevel = parse_search_request(
        &s(&["--provider", "clevel", "--search", "测试中文查询"]),
        &cfg(&[("PLATYPUS_RRF_COEFFICIENTS_ZH", r#"{"quark":2.0}"#)]),
        30000,
        AIRequestDTO::default(),
        None,
    )
    .unwrap();
    assert_eq!(clevel.selection.mode_str(), "fusion");
    assert_eq!(clevel.selection.names().len(), 3);
}

#[test]
fn strict_patch_and_protected_paths() {
    assert!(parse_patch_text(r#"{"livecrawl":"always"}"#).is_ok());
    for bad in [
        r#"{"a":1,"a":2}"#,
        r#"{"a":1} {}"#,
        r#"[1,2]"#,
        r#"{"__proto__":{"x":1}}"#,
        r#"{"a.b":1}"#,
        r#"{"Authorization":"Bearer x"}"#,
        r#"{"api_key":"sk-123"}"#,
        &format!("{}1{}", r#"{"a":"#.repeat(17), "}".repeat(17)),
    ] {
        assert!(parse_patch_text(bad).is_err(), "should reject {bad}");
    }

    let merged = json!({"a": {"b": 1}}).as_object().unwrap().clone();
    let patch_ok = parse_patch_text(r#"{"a":{"c":2}}"#).unwrap();
    let applied = apply_patch(
        &merged,
        &merged,
        &PatchMergeOptions {
            patch: &patch_ok,
            protected_paths: &["a.b"],
            scalar_only: false,
        },
    )
    .unwrap();
    assert_eq!(applied["a"]["b"], 1);
    assert_eq!(applied["a"]["c"], 2);

    let patch_bad = parse_patch_text(r#"{"a":{"b":2}}"#).unwrap();
    assert!(apply_patch(
        &merged,
        &merged,
        &PatchMergeOptions {
            patch: &patch_bad,
            protected_paths: &["a.b"],
            scalar_only: false,
        },
    )
    .is_err());
}

#[test]
fn invisible_unicode_canonical_url_and_bing_ck_decode() {
    let raw = "He\u{202E}llo\u{200B}👨‍👩‍👧‍👦\u{200C}\u{200E}\u{FE0F}\u{E0001}!";
    let cleaned = strip_unsafe_invisible(raw);
    assert_eq!(cleaned, "Hello👨‍👩‍👧‍👦\u{200C}\u{200E}\u{FE0F}!");

    let (snip, trunc) = truncate_snippet("a\u{200B}b\u{200B}cdef", 4);
    assert_eq!(snip.as_deref(), Some("abcd"));
    assert!(trunc);

    let u1 = Url::parse("http://Example.COM/guide/?b=2&utm_source=x&a=1#sec").unwrap();
    let u2 = Url::parse("https://example.com/guide?a=1&b=2&gclid=999").unwrap();
    assert_eq!(canonical_url(&u1), canonical_url(&u2));
    assert_eq!(format_display_url(&u2), "example.com/guide?a=1&b=2&gclid=999");

    // Bing /ck/a strict base64url decode
    let encoded_target = "aHR0cHM6Ly9leGFtcGxlLmNvbS9wYXRoP3g9MQ"; // https://example.com/path?x=1
    let href = format!("https://www.bing.com/ck/a?u=a1{encoded_target}");
    assert_eq!(decode_bing_target_url(&href), "https://example.com/path?x=1");
    assert_eq!(decode_bing_target_url("https://www.bing.com/ck/a?u=a1!!!bad"), "");
}

#[test]
fn secret_redaction_and_ai_link_guard() {
    let redacted = sanitize_secret_text(
        r#"upstream: {"api_key":"sk-secret-1234567890"} Bearer mytok"#,
        &["sk-secret-1234567890".to_string()],
    );
    assert!(!redacted.contains("sk-secret-1234567890"));
    assert!(!redacted.contains("mytok"));

    assert_eq!(
        find_newly_added_link(
            "See [Wiki](https://en.wikipedia.org/wiki/Foo_(Bar)).",
            "See https://en.wikipedia.org/wiki/Foo_(Bar)."
        ),
        None
    );
    assert_eq!(
        find_newly_added_link(
            "https://site.test/a?x=1&reg=us&y=2#s1",
            "<div>https://site.test/a?x=1&reg=us&y=2#s1</div>"
        ),
        None
    );
    assert!(
        find_newly_added_link("Plain text", "<a href=\"https://evil.test\">click</a>").is_some()
    );
    assert_eq!(
        parse_srcset_urls("/pic,a.png 1x, /pic-b.png 2x"),
        vec!["/pic,a.png".to_string(), "/pic-b.png".to_string()]
    );
}

#[tokio::test]
async fn end_to_end_fusion_origin_files_failure_and_ai_clean() {
    let tmp_dir = std::env::temp_dir().join(format!("platypus-rust-it-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&tmp_dir).await.unwrap();
    let prev_tmp = std::env::var("TMPDIR").ok();
    std::env::set_var("TMPDIR", &tmp_dir);

    let (base_url, handle) = start_mock_http_server(Arc::new(|path, _body| {
        if path.starts_with("/exa") {
            (
                200,
                "application/json".to_string(),
                json!({
                    "requestId": "req-exa-1",
                    "costDollars": { "total": 0.005 },
                    "results": [
                        {
                            "url": "https://example.com/shared?utm_source=exa",
                            "title": "Shared\u{202E} Doc",
                            "highlights": ["Exa highlight\u{200B} text"],
                            "score": 0.95
                        },
                        {
                            "url": "https://example.com/only-exa",
                            "title": "Only Exa",
                            "highlights": ["Only exa snippet"]
                        }
                    ]
                })
                .to_string(),
                vec![],
            )
        } else if path.starts_with("/tavily") {
            (
                401,
                "application/json".to_string(),
                json!({ "detail": "invalid key", "raw_secret": "tvly-key-secret-000" }).to_string(),
                vec![("X-Request-ID".to_string(), "req-tav-401".to_string())],
            )
        } else if path.starts_with("/pf") {
            let tool = json!({
                "search_id": "pf-s1",
                "results": [
                    {
                        "url": "https://example.com/shared?gclid=123",
                        "title": "Shared PF",
                        "excerpts": ["PF excerpt"]
                    }
                ]
            });
            (
                200,
                "application/json".to_string(),
                json!({
                    "jsonrpc": "2.0",
                    "id": 1,
                    "result": {
                        "structuredContent": tool,
                        "content": [{ "type": "text", "text": tool.to_string() }]
                    }
                })
                .to_string(),
                vec![],
            )
        } else if path.starts_with("/bing") {
            (
                200,
                "text/html".to_string(),
                r#"<html><body><li class="b_algo"><h2><a href="https://example.com/bing">Bing Hit</a></h2><p>Bing snippet</p></li></body></html>"#.to_string(),
                vec![],
            )
        } else if path.starts_with("/ai/v1/chat/completions") {
            (
                200,
                "application/json".to_string(),
                json!({
                    "choices": [{
                        "index": 0,
                        "message": {
                            "role": "assistant",
                            "content": r#"["Exa clean","Only exa","Bing clean"]"#
                        }
                    }]
                })
                .to_string(),
                vec![],
            )
        } else {
            (404, "text/plain".to_string(), "not found".to_string(), vec![])
        }
    }))
    .await;

    let test_cfg = cfg(&[
        ("PLATYPUS_EXA_API_KEY", "exa-key-123"),
        ("PLATYPUS_EXA_BASE_URL", &format!("{base_url}/exa")),
        ("PLATYPUS_TAVILY_API_KEY", "tvly-key-secret-000"),
        ("PLATYPUS_TAVILY_BASE_URL", &format!("{base_url}/tavily")),
        ("PLATYPUS_PARALLEL_FREE_BASE_URL", &format!("{base_url}/pf")),
        ("PLATYPUS_BING_WEB_BASE_URL", &format!("{base_url}/bing")),
        ("PLATYPUS_AI_FORMAT", "openai"),
        ("PLATYPUS_AI_API_KEY", "ai-key-123"),
        ("PLATYPUS_AI_MODEL", "mock-model"),
        ("PLATYPUS_AI_BASE_URL", &format!("{base_url}/ai/v1")),
    ]);

    let req = parse_search_request(
        &s(&[
            "--provider",
            "exa,tavily,keenable,parallel_free,bing_web",
            "--search",
            "rust rewrite",
            "--limit",
            "5",
        ]),
        &test_cfg,
        10_000,
        AIRequestDTO {
            enabled: true,
            prompt: None,
            timeout_raw: None,
        },
        None,
    )
    .unwrap();

    let client = build_http_client();
    let res = execute_search(&req, &test_cfg, &client).await.unwrap();

    assert_eq!(res.schema_version, 2);
    assert_eq!(res.mode, "fusion");
    assert!(res.ok);
    assert_eq!(
        res.successful_providers,
        vec![WebId::Exa, WebId::ParallelFree, WebId::BingWeb]
    );
    assert_eq!(res.failures.len(), 1);
    assert_eq!(res.failures[0].provider, WebId::Tavily);
    assert_eq!(res.failures[0].http_status, Some(401));
    assert!(!serde_json::to_string(&res).unwrap().contains("tvly-key-secret-000"));
    assert_eq!(res.skipped.len(), 1);
    assert_eq!(res.skipped[0].provider, WebId::Keenable);

    // Canonical URL dedup & RRF fusion merged exa + parallel_free into rank 1
    assert_eq!(res.results.len(), 3);
    assert_eq!(res.results[0].providers, vec![WebId::Exa, WebId::ParallelFree]);
    assert_eq!(res.results[0].title.as_deref(), Some("Shared Doc"));
    assert_eq!(res.results[0].url, "example.com/shared?utm_source=exa");
    assert_eq!(res.ai.status, "ok");
    assert_eq!(res.results[0].cleaned_snippet.as_deref(), Some("Exa clean"));

    // Origin files: exa, tavily (401 failure), parallel_free (unpacked MCP) written; keenable (skipped) & bing_web (HTML) omitted
    assert!(res.provider_origin_response_file_path.contains_key("exa"));
    assert!(res.provider_origin_response_file_path.contains_key("tavily"));
    assert!(res.provider_origin_response_file_path.contains_key("parallel_free"));
    assert!(!res.provider_origin_response_file_path.contains_key("keenable"));
    assert!(!res.provider_origin_response_file_path.contains_key("bing_web"));

    let exa_saved: Value = serde_json::from_str(
        &tokio::fs::read_to_string(&res.provider_origin_response_file_path["exa"])
            .await
            .unwrap(),
    )
    .unwrap();
    assert_eq!(exa_saved["costDollars"]["total"], 0.005);
    assert_eq!(exa_saved["results"][0]["title"], "Shared Doc");

    let tav_saved: Value = serde_json::from_str(
        &tokio::fs::read_to_string(&res.provider_origin_response_file_path["tavily"])
            .await
            .unwrap(),
    )
    .unwrap();
    assert_eq!(tav_saved["http_status"], 401);
    assert_eq!(tav_saved["body"]["raw_secret"], "tvly-key-secret-000");

    let pf_saved: Value = serde_json::from_str(
        &tokio::fs::read_to_string(&res.provider_origin_response_file_path["parallel_free"])
            .await
            .unwrap(),
    )
    .unwrap();
    assert_eq!(pf_saved["search_id"], "pf-s1");
    assert!(pf_saved.get("jsonrpc").is_none());

    // Origin max bytes & truncation marker + TTL cleanup
    assert_eq!(
        resolve_origin_response_max_bytes(&cfg(&[("PLATYPUS_ORIGIN_RESPONSE_MAX_BYTES", "512")])),
        512
    );
    let truncated = serialize_origin_payload(&json!({ "text": "x".repeat(5000) }), 256);
    assert!(truncated.len() <= 256);
    let trunc_val: Value = serde_json::from_str(&truncated).unwrap();
    assert_eq!(trunc_val["_platypus_truncated"], true);

    cleanup_expired_origin_dirs(&tmp_dir.join("platypus").join("origin-responses"), Duration::from_secs(86400)).await;

    handle.abort();
    if let Some(prev) = prev_tmp {
        std::env::set_var("TMPDIR", prev);
    } else {
        std::env::remove_var("TMPDIR");
    }
    let _ = tokio::fs::remove_dir_all(&tmp_dir).await;

    // Verify get_web_provider works for all 14 WebIds
    for id in WebId::ALL {
        assert_eq!(get_web_provider(*id).name, *id);
    }
}
