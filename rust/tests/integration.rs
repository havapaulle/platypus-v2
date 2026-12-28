use platypus::ai::links::{find_newly_added_link, parse_srcset_urls};
use platypus::config::{config_from_map, parse_env_content};
use platypus::providers::bing_web::decode_bing_target_url;
use platypus::providers::helpers::build_get_url;
use platypus::providers::registry::{
    all_descriptors, all_web_provider_ids, find_web_provider, format_provider_list,
    get_web_provider, get_web_providers_by_tier, unified_web_provider_ids, validate_registry,
};
use platypus::safe_http::sanitize_secret_text;
use platypus::search::date::{parse_date_window, shift_day, valid_day};
use platypus::search::filter::{
    canonical_url, format_display_url, strip_unsafe_invisible, truncate_snippet,
};
use platypus::search::options::{QueryLanguage, detect_query_language, parse_search_request};
use platypus::search::origin::{
    check_owner_uid, cleanup_expired_origin_dirs, resolve_origin_response_max_bytes,
    serialize_origin_payload,
};
use platypus::search::patch::{PatchMergeOptions, apply_patch, cli_args_to_json, parse_patch_text};
use platypus::search::run::{build_http_client, execute_search};
use platypus::search::schema::format_provider_help;
use platypus::search::types::{
    AIRequestDTO, AuditTime, DateCheckMode, FailureKind, ProviderPlan, ProviderTier, RawResponseVO,
    WebId,
};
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
    assert_eq!(validate_registry(), Ok(()));
    let all = all_descriptors();
    assert_eq!(all.len(), 15);
    assert_eq!(all_web_provider_ids().len(), 15);
    assert_eq!(unified_web_provider_ids().len(), 13);
    assert!(find_web_provider(WebId::Quark).is_none());
    assert!(find_web_provider(WebId::Zhihu).is_some());
    assert!(find_web_provider(WebId::Doubao).is_some());
    let tiers = get_web_providers_by_tier(ProviderTier::A).len()
        + get_web_providers_by_tier(ProviderTier::B).len()
        + get_web_providers_by_tier(ProviderTier::C).len()
        + get_web_providers_by_tier(ProviderTier::Z).len();
    assert_eq!(tiers, 15);

    for desc in all {
        let help = format_provider_help(desc);
        assert!(help.contains(desc.name.as_str()));
        assert!(help.contains("单渠道完整参数用法"));
        assert!(help.contains(desc.doc_file));
        for env_var in desc.required_config {
            assert!(help.contains(env_var));
        }
        for opt in desc.options {
            assert!(help.contains(&format!("--{}", opt.flag)));
        }
    }

    let list = format_provider_list(&cfg(&[]));
    assert_eq!(list.len(), 15);
    let free_cnt = list.iter().filter(|i| i.free && i.configured).count();
    assert_eq!(free_cnt, 2);
    let unified_cnt = list.iter().filter(|i| i.supports_unified_dto).count();
    assert_eq!(unified_cnt, 13);
    let zhihu_item = list.iter().find(|i| i.name == WebId::Zhihu).unwrap();
    assert_eq!(zhihu_item.tier, ProviderTier::Z);
    assert!(!zhihu_item.supports_unified_dto);
    let doubao_item = list.iter().find(|i| i.name == WebId::Doubao).unwrap();
    assert_eq!(doubao_item.tier, ProviderTier::Z);
    assert!(!doubao_item.supports_unified_dto);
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
    assert!(parse_search_request(&s(&["--providers", "exa,exa", "--search", "node"]), &empty, 30000, AIRequestDTO::default(), None).is_err());
    assert!(parse_search_request(&s(&["--providers", "exa,tavily", "--search", "node", "--type", "neural"]), &empty, 30000, AIRequestDTO::default(), None).is_err());
    assert!(parse_search_request(&s(&["--provider", "exa", "--search", "node", "--type", "neural", "--extra-json", r#"{"livecrawl":"always"}"#]), &empty, 30000, AIRequestDTO::default(), None).is_err());

    let clevel = parse_search_request(
        &s(&["--providers", "clevel", "--search", "测试中文查询"]),
        &cfg(&[("PLATYPUS_RRF_COEFFICIENTS_ZH", r#"{"bing_web":2.0}"#)]),
        30000,
        AIRequestDTO::default(),
        None,
    )
    .unwrap();
    assert_eq!(clevel.selection.mode_str(), "fusion");
    assert_eq!(clevel.selection.names().len(), 2);

    // Unregistered provider `quark` must be rejected in selection & RRF coefficients
    assert!(parse_search_request(&s(&["--provider", "quark", "--search", "node"]), &empty, 30000, AIRequestDTO::default(), None).is_err());
    assert!(parse_search_request(
        &s(&["--providers", "clevel", "--search", "测试"]),
        &cfg(&[("PLATYPUS_RRF_COEFFICIENTS_ZH", r#"{"quark":2.0}"#)]),
        30000,
        AIRequestDTO::default(),
        None,
    ).is_err());

    // P2-4: upper bound matches JS Number.MAX_SAFE_INTEGER (9007199254740991)
    let snip_err = parse_search_request(
        &s(&["--provider", "exa", "--search", "node", "--snippet_max_chars", "0"]),
        &empty,
        30000,
        AIRequestDTO::default(),
        None,
    )
    .err()
    .unwrap()
    .0;
    assert!(snip_err.contains("1-9007199254740991"), "got: {snip_err}");
    let host_err = parse_search_request(
        &s(&["--provider", "exa", "--search", "node", "--max_per_host", "0"]),
        &empty,
        30000,
        AIRequestDTO::default(),
        None,
    )
    .err()
    .unwrap()
    .0;
    assert!(host_err.contains("1-9007199254740991"), "got: {host_err}");

    // Empty --provider returns full multiline usage prompt
    let empty_prov_err = parse_search_request(
        &s(&["--provider", "", "--search", "node"]),
        &empty,
        30000,
        AIRequestDTO::default(),
        None,
    )
    .err()
    .unwrap()
    .0;
    assert!(empty_prov_err.contains("支持统一 DTO 的渠道:"), "got: {empty_prov_err}");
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
            "--providers",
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

    // Verify get_web_provider works for all registered providers
    for id in all_web_provider_ids() {
        assert_eq!(get_web_provider(id).name, id);
    }
}

#[test]
fn p1_p2_regression_unit_checks() {
    // P1-2: check_owner_uid returns true for current user's newly created dir
    let dir = std::env::temp_dir().join(format!("platypus-uid-test-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let meta = std::fs::symlink_metadata(&dir).unwrap();
    assert!(check_owner_uid(&meta));
    let _ = std::fs::remove_dir_all(&dir);

    // P1-4: double HTML entity decoding bypass must be blocked
    assert!(
        find_newly_added_link(
            "See [doc](https://a.test/?x=&amp;amp;y=1) here",
            "See https://a.test/?x=&y=1 here"
        )
        .is_some(),
        "double-entity-decoded link mutation must be caught"
    );
    // P1-4: fenced code block `[a]: /evil-code` must NOT be treated as Markdown ref def
    assert_eq!(
        find_newly_added_link("Plain text", "```\n[a]: /evil-code\n```"),
        None
    );
    assert!(
        find_newly_added_link("```\n[a]: /secret-path\n```", "[click](/secret-path)").is_some(),
        "code block ref def must not enter whitelist"
    );

    // P1-5: compound field names & multi-layer escaped quoted values with spaces
    let redacted = sanitize_secret_text(
        r#"{\"api_key\":\"super secret spaces\"} \\"token\\":\\"a b c\\" my_token=tok999999"#,
        &[],
    );
    assert!(!redacted.contains("super secret spaces"), "got: {redacted}");
    assert!(!redacted.contains("a b c"), "got: {redacted}");
    assert!(!redacted.contains("tok999999"), "got: {redacted}");

    // P2-3: `.env` unquoted inline `#` comment without preceding space
    let env_vars = parse_env_content("PLATYPUS_EXA_API_KEY=realkey#inlinecomment\n");
    assert_eq!(
        env_vars.get("PLATYPUS_EXA_API_KEY").map(String::as_str),
        Some("realkey")
    );

    // P3: build_get_url overwrites duplicate query keys from base_url
    let mut params = serde_json::Map::new();
    params.insert("q".to_string(), json!("rust"));
    params.insert("count".to_string(), json!(5));
    let built = build_get_url("https://api.example.test/search?q=old&keep=1", &params).unwrap();
    let parsed = Url::parse(&built).unwrap();
    let pairs: Vec<(String, String)> = parsed
        .query_pairs()
        .map(|(k, v)| (k.into_owned(), v.into_owned()))
        .collect();
    assert_eq!(
        pairs,
        vec![
            ("q".to_string(), "rust".to_string()),
            ("keep".to_string(), "1".to_string()),
            ("count".to_string(), "5".to_string()),
        ]
    );
}

#[tokio::test]
async fn p2_1_body_timeout_preserves_http_status_200() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let handle = tokio::spawn(async move {
        if let Ok((mut stream, _)) = listener.accept().await {
            let mut buf = [0u8; 4096];
            let _ = stream.read(&mut buf).await;
            let _ = stream
                .write_all(
                    b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 500\r\n\r\n{\"results\":[",
                )
                .await;
            let _ = stream.flush().await;
            tokio::time::sleep(Duration::from_secs(5)).await;
        }
    });

    let test_cfg = cfg(&[
        ("PLATYPUS_EXA_API_KEY", "exa-key"),
        ("PLATYPUS_EXA_BASE_URL", &format!("http://127.0.0.1:{}", addr.port())),
    ]);
    let req = parse_search_request(
        &s(&["--provider", "exa", "--search", "timeout test"]),
        &test_cfg,
        300,
        AIRequestDTO::default(),
        None,
    )
    .unwrap();
    let client = build_http_client();
    let res = execute_search(&req, &test_cfg, &client).await.unwrap();
    handle.abort();

    assert!(!res.ok);
    assert_eq!(res.failures.len(), 1);
    assert_eq!(res.failures[0].kind, FailureKind::Timeout);
    assert_eq!(res.failures[0].http_status, Some(200));
    assert_eq!(res.providers["exa"].http_status, Some(200));
}

#[tokio::test]
async fn p2_2_openai_sse_bare_cr_eof_and_retry() {
    let calls = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let calls_c = calls.clone();
    let (base_url, handle) = start_mock_http_server(Arc::new(move |path, _body| {
        if path.starts_with("/exa") {
            (
                200,
                "application/json".to_string(),
                json!({
                    "results": [
                        {
                            "url": "https://example.com/sse-doc",
                            "title": "SSE Doc",
                            "highlights": ["Raw noisy snippet"]
                        }
                    ]
                })
                .to_string(),
                vec![],
            )
        } else if path.starts_with("/ai/v1/chat/completions") {
            let attempt = calls_c.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            if attempt == 0 {
                // Retryable 429 with Retry-After-Ms: 10
                (
                    429,
                    "application/json".to_string(),
                    r#"{"error":"rate limited"}"#.to_string(),
                    vec![("Retry-After-Ms".to_string(), "10".to_string())],
                )
            } else {
                // Bare `\r` line endings with `data: [DONE]\r\r` at EOF
                let sse = concat!(
                    "data: {\"choices\":[{\"index\":0,\"delta\":{\"role\":\"assistant\",\"content\":\"[\\\"Clean SSE\\\"]\"}}]}\r\r",
                    "data: {\"choices\":[{\"index\":0,\"delta\":{},\"finish_reason\":\"stop\"}]}\r\r",
                    "data: [DONE]\r\r"
                );
                (200, "text/event-stream".to_string(), sse.to_string(), vec![])
            }
        } else {
            (404, "text/plain".to_string(), "not found".to_string(), vec![])
        }
    }))
    .await;

    let test_cfg = cfg(&[
        ("PLATYPUS_EXA_API_KEY", "exa-key"),
        ("PLATYPUS_EXA_BASE_URL", &format!("{base_url}/exa")),
        ("PLATYPUS_AI_FORMAT", "openai"),
        ("PLATYPUS_AI_API_KEY", "ai-key"),
        ("PLATYPUS_AI_MODEL", "mock-model"),
        ("PLATYPUS_AI_STREAM", "true"),
        ("PLATYPUS_AI_BASE_URL", &format!("{base_url}/ai/v1")),
    ]);
    let req = parse_search_request(
        &s(&["--provider", "exa", "--search", "sse test"]),
        &test_cfg,
        5_000,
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
    handle.abort();

    assert!(res.ok);
    assert_eq!(res.ai.status, "ok");
    assert_eq!(res.results[0].cleaned_snippet.as_deref(), Some("Clean SSE"));
    assert_eq!(calls.load(std::sync::atomic::Ordering::SeqCst), 2);
}

#[tokio::test]
async fn p2_5_remaining_eight_providers_end_to_end_mock() {
    let seen_paths = Arc::new(std::sync::Mutex::new(Vec::<(String, String)>::new()));
    let seen_c = seen_paths.clone();

    let (base_url, handle) = start_mock_http_server(Arc::new(move |path, body| {
        seen_c.lock().unwrap().push((path.clone(), body.clone()));
        if path.starts_with("/perplexity/search") {
            let parsed: Value = serde_json::from_str(&body).unwrap_or(Value::Null);
            assert_eq!(parsed["search_after_date_filter"], "01/01/2026");
            assert_eq!(parsed["search_before_date_filter"], "01/11/2026");
            (
                200,
                "application/json".to_string(),
                json!({
                    "results": [{"url": "https://p.example/1", "title": "Pplx", "snippet": "Pplx snip", "date": "2026-01-05"}]
                })
                .to_string(),
                vec![],
            )
        } else if path.starts_with("/epochal/v1/search") {
            let parsed: Value = serde_json::from_str(&body).unwrap_or(Value::Null);
            assert_eq!(parsed["published_after"], "2026-01-01T00:00:00Z");
            assert_eq!(parsed["published_before"], "2026-01-10T23:59:59Z");
            (
                200,
                "application/json".to_string(),
                json!({
                    "results": [{"url": "https://e.example/1", "title": "Epochal", "snippet": "Epochal snip", "published_at": "2026-01-06T00:00:00Z"}]
                })
                .to_string(),
                vec![],
            )
        } else if path.starts_with("/parallel/v1/search") {
            let parsed: Value = serde_json::from_str(&body).unwrap_or(Value::Null);
            assert_eq!(parsed["advanced_settings"]["source_policy"]["after_date"], "2026-01-01");
            (
                200,
                "application/json".to_string(),
                json!({
                    "results": [{"url": "https://par.example/1", "title": "Parallel", "excerpts": ["Par snip"], "publish_date": "2026-01-07"}]
                })
                .to_string(),
                vec![],
            )
        } else if path.starts_with("/brave/res/v1/web/search") {
            assert!(path.contains("freshness=2026-01-01to2026-01-10"), "brave path: {path}");
            (
                200,
                "application/json".to_string(),
                json!({
                    "web": {"results": [{"url": "https://b.example/1", "title": "Brave", "description": "Brave snip", "page_age": "2026-01-04T00:00:00"}]}
                })
                .to_string(),
                vec![],
            )
        } else if path.starts_with("/anysearch/v1/search") {
            (
                200,
                "application/json".to_string(),
                json!({
                    "code": 0,
                    "data": {"results": [{"url": "https://a.example/1", "title": "AnySearch", "snippet": "Any snip", "published_at": "2026-01-03T12:00:00Z"}]}
                })
                .to_string(),
                vec![],
            )
        } else if path.starts_with("/you/v1/search") {
            let parsed: Value = serde_json::from_str(&body).unwrap_or(Value::Null);
            assert_eq!(parsed["freshness"], "2026-01-01to2026-01-10");
            (
                200,
                "application/json".to_string(),
                json!({
                    "results": {"web": [{"url": "https://y.example/1", "title": "You", "contents": {"highlights": ["You snip"]}, "page_age": "2026-01-08"}]}
                })
                .to_string(),
                vec![],
            )
        } else if path.starts_with("/tinyfish/") {
            assert!(path.contains("after_date=2026-01-01"), "tinyfish path: {path}");
            assert!(path.contains("before_date=2026-01-10"), "tinyfish path: {path}");
            (
                200,
                "application/json".to_string(),
                json!({
                    "results": [{"url": "https://tf.example/1", "title": "TinyFish", "snippet": "TF snip", "date": "2026-01-09"}]
                })
                .to_string(),
                vec![],
            )
        } else if path.starts_with("/linkup/v1/search") {
            let parsed: Value = serde_json::from_str(&body).unwrap_or(Value::Null);
            assert_eq!(parsed["fromDate"], "2026-01-01");
            assert_eq!(parsed["toDate"], "2026-01-10");
            (
                200,
                "application/json".to_string(),
                json!({
                    "results": [{"url": "https://lu.example/1", "name": "Linkup", "content": "Linkup snip", "publishedAt": "2026-01-02"}]
                })
                .to_string(),
                vec![],
            )
        } else {
            (404, "text/plain".to_string(), format!("unknown path {path}"), vec![])
        }
    }))
    .await;

    let test_cfg = cfg(&[
        ("PLATYPUS_PERPLEXITY_API_KEY", "k-pplx"),
        ("PLATYPUS_PERPLEXITY_BASE_URL", &format!("{base_url}/perplexity")),
        ("PLATYPUS_EPOCHAL_API_KEY", "k-epochal"),
        ("PLATYPUS_EPOCHAL_BASE_URL", &format!("{base_url}/epochal")),
        ("PLATYPUS_PARALLEL_API_KEY", "k-par"),
        ("PLATYPUS_PARALLEL_BASE_URL", &format!("{base_url}/parallel")),
        ("PLATYPUS_BRAVE_API_KEY", "k-brave"),
        ("PLATYPUS_BRAVE_BASE_URL", &format!("{base_url}/brave")),
        ("PLATYPUS_ANYSEARCH_API_KEY", "k-any"),
        ("PLATYPUS_ANYSEARCH_BASE_URL", &format!("{base_url}/anysearch")),
        ("PLATYPUS_YOU_API_KEY", "k-you"),
        ("PLATYPUS_YOU_BASE_URL", &format!("{base_url}/you")),
        ("PLATYPUS_TINYFISH_API_KEY", "k-tf"),
        ("PLATYPUS_TINYFISH_BASE_URL", &format!("{base_url}/tinyfish")),
        ("PLATYPUS_LINKUP_API_KEY", "k-lu"),
        ("PLATYPUS_LINKUP_BASE_URL", &format!("{base_url}/linkup")),
    ]);

    let req = parse_search_request(
        &s(&[
            "--providers",
            "perplexity,epochal,parallel,brave,anysearch,you,tinyfish,linkup",
            "--search",
            "rust lts",
            "--between",
            "2026-01-01,2026-01-10",
            "--limit",
            "20",
        ]),
        &test_cfg,
        10_000,
        AIRequestDTO::default(),
        None,
    )
    .unwrap();

    let client = build_http_client();
    let res = execute_search(&req, &test_cfg, &client).await.unwrap();

    assert!(res.ok, "failures: {:?}", res.failures);
    assert_eq!(res.successful_providers.len(), 8);
    assert_eq!(res.failures.len(), 0);
    assert_eq!(res.results.len(), 8);

    // Date boundary checks: Linkup <= 1970-01-01 fails single-provider planning; Perplexity 9999-12-31 skips cleanly in fusion
    let edge_req = parse_search_request(
        &s(&[
            "--provider",
            "linkup",
            "--search",
            "epoch",
            "--before",
            "1970-01-01",
        ]),
        &test_cfg,
        5_000,
        AIRequestDTO::default(),
        None,
    )
    .unwrap();
    assert!(execute_search(&edge_req, &test_cfg, &client).await.is_err());

    let pplx_max_req = parse_search_request(
        &s(&[
            "--providers",
            "perplexity,epochal",
            "--search",
            "far future",
            "--before",
            "9999-12-31",
        ]),
        &test_cfg,
        5_000,
        AIRequestDTO::default(),
        None,
    )
    .unwrap();
    let pplx_max_res = execute_search(&pplx_max_req, &test_cfg, &client).await.unwrap();
    assert_eq!(pplx_max_res.skipped.len(), 1);
    assert_eq!(pplx_max_res.skipped[0].provider, WebId::Perplexity);

    handle.abort();
}

#[tokio::test]
async fn provider_split_and_zhihu_doubao_exclusive_dto_errors() {
    let test_cfg = cfg(&[
        ("PLATYPUS_EXA_API_KEY", "k-exa"),
        ("PLATYPUS_TAVILY_API_KEY", "k-tav"),
        ("PLATYPUS_ZHIHU_API_KEY", "k-zhihu"),
        ("PLATYPUS_DOUBAO_API_KEY", "k-doubao"),
    ]);

    // 1. --provider only accepts a single provider
    assert!(parse_search_request(&s(&["--provider", "exa,tavily", "--search", "node"]), &test_cfg, 5_000, AIRequestDTO::default(), None).is_err());
    assert!(parse_search_request(&s(&["--provider", "all", "--search", "node"]), &test_cfg, 5_000, AIRequestDTO::default(), None).is_err());
    assert!(parse_search_request(&s(&["--provider", "alevel", "--search", "node"]), &test_cfg, 5_000, AIRequestDTO::default(), None).is_err());
    assert!(parse_search_request(&s(&["--provider", "exa", "--providers", "tavily", "--search", "node"]), &test_cfg, 5_000, AIRequestDTO::default(), None).is_err());

    // 2. --providers accepts >= 1 unified-DTO provider and rejects extensions
    let one_multi = parse_search_request(
        &s(&["--providers", "exa", "--search", "node"]),
        &test_cfg,
        5_000,
        AIRequestDTO::default(),
        None,
    )
    .unwrap();
    assert_eq!(one_multi.selection.mode_str(), "fusion");
    assert_eq!(one_multi.selection.names(), vec![WebId::Exa]);
    assert!(parse_search_request(&s(&["--providers", "exa", "--search", "node", "--type", "neural"]), &test_cfg, 5_000, AIRequestDTO::default(), None).is_err());
    assert!(parse_search_request(&s(&["--providers", "exa", "--search", "node", "--extra-json", r#"{"a":1}"#]), &test_cfg, 5_000, AIRequestDTO::default(), None).is_err());

    // 3. --providers all never includes supports_unified_dto=false providers
    let all_multi = parse_search_request(
        &s(&["--providers", "all", "--search", "node"]),
        &test_cfg,
        5_000,
        AIRequestDTO::default(),
        None,
    )
    .unwrap();
    assert_eq!(all_multi.selection.names(), unified_web_provider_ids());
    assert!(!all_multi.selection.names().contains(&WebId::Zhihu));
    assert!(!all_multi.selection.names().contains(&WebId::Doubao));

    // 4. --providers rejects zhihu/doubao directly and in lists
    for bad_args in [
        &["--providers", "zhihu", "--search", "node"][..],
        &["--providers", "doubao", "--search", "node"][..],
        &["--providers", "exa,zhihu", "--search", "node"][..],
        &["--providers", "exa,doubao", "--search", "node"][..],
    ] {
        assert!(parse_search_request(&s(bad_args), &test_cfg, 5_000, AIRequestDTO::default(), None).is_err());
    }

    // 5. zhihu/doubao in --provider mode: reject standard DTO flags; exclusive params reach adapter and return Err (never panic)
    let client = build_http_client();
    for (name_str, id) in [("zhihu", WebId::Zhihu), ("doubao", WebId::Doubao)] {
        assert!(parse_search_request(&s(&["--provider", name_str, "--search", "node"]), &test_cfg, 5_000, AIRequestDTO::default(), None).is_err());
        assert!(parse_search_request(&s(&["--provider", name_str, "--after", "2026-01-01"]), &test_cfg, 5_000, AIRequestDTO::default(), None).is_err());

        let exclusive_req = parse_search_request(
            &s(&["--provider", name_str, "--extra-json", r#"{"Query":"hello"}"#]),
            &test_cfg,
            5_000,
            AIRequestDTO::default(),
            None,
        )
        .unwrap();
        let exec_err = execute_search(&exclusive_req, &test_cfg, &client)
            .await
            .err()
            .unwrap();
        assert!(exec_err.0.contains("不支持统一搜索 DTO 模型"), "got: {}", exec_err.0);

        let desc = get_web_provider(id);
        assert!(!desc.supports_unified_dto);
        assert!(desc.adapter.decode(&[], desc.options, desc.protected_paths, name_str).is_err());
        assert!(desc.adapter.plan(&exclusive_req.common, &serde_json::Map::new(), 0.0, None).is_err());
        let dummy_plan = ProviderPlan {
            provider: id,
            params: serde_json::Map::new(),
            count: 5,
            coefficient: 0.0,
            time: AuditTime::Null,
            date_check: DateCheckMode::None,
            filters: exclusive_req.common.clone(),
            response_kind: "raw".to_string(),
        };
        assert!(desc.adapter.build_request(&dummy_plan, &test_cfg).is_err());
        assert!(
            desc.adapter
                .extract_rows(
                    &RawResponseVO {
                        status: 200,
                        safe_request_id: None,
                        content_type: None,
                        body: json!({}),
                    },
                    &dummy_plan,
                )
                .is_err()
        );
    }
}

#[tokio::test]
async fn v2_cli_to_json_generator_and_bool_to_object_merge() {
    // 1. patch.rs bool -> object merge upgrade (e.g. Exa contents.highlights: true -> object)
    let merged = json!({
        "query": "rust",
        "type": "auto",
        "contents": { "highlights": true }
    })
    .as_object()
    .unwrap()
    .clone();
    let generated = json!({ "query": "rust" }).as_object().unwrap().clone();
    let patch_upgrade =
        parse_patch_text(r#"{"contents":{"highlights":{"query":"rust async","maxCharacters":2000}}}"#)
            .unwrap();
    let applied = apply_patch(
        &merged,
        &generated,
        &PatchMergeOptions {
            patch: &patch_upgrade,
            protected_paths: &["query", "numResults"],
            scalar_only: false,
        },
    )
    .unwrap();
    assert_eq!(applied["contents"]["highlights"]["query"], "rust async");
    assert_eq!(applied["contents"]["highlights"]["maxCharacters"], 2000);

    // Still reject object -> scalar overwrite
    let obj_merged = json!({ "contents": { "highlights": { "maxCharacters": 1000 } } })
        .as_object()
        .unwrap()
        .clone();
    let patch_downgrade = parse_patch_text(r#"{"contents":{"highlights":false}}"#).unwrap();
    assert!(
        apply_patch(
            &obj_merged,
            &serde_json::Map::new(),
            &PatchMergeOptions {
                patch: &patch_downgrade,
                protected_paths: &[],
                scalar_only: false,
            },
        )
        .is_err()
    );

    // 2. Universal CLI-to-JSON generator unit checks (types, nesting, repeated array, security blocks)
    use platypus::search::types::CliArgument;
    let built = cli_args_to_json(
        &[
            CliArgument { path: "objective".into(), raw: Some("Find docs".into()) },
            CliArgument { path: "contents.highlights.query".into(), raw: Some("async".into()) },
            CliArgument { path: "contents.highlights.maxCharacters".into(), raw: Some("1800".into()) },
            CliArgument { path: "exact_match".into(), raw: None },
            CliArgument { path: "additionalQueries".into(), raw: Some("q1".into()) },
            CliArgument { path: "additionalQueries".into(), raw: Some("q2".into()) },
        ],
        &["query", "numResults"],
    )
    .unwrap();
    assert_eq!(built["objective"], "Find docs");
    assert_eq!(built["contents"]["highlights"]["query"], "async");
    assert_eq!(built["contents"]["highlights"]["maxCharacters"], 1800);
    assert_eq!(built["exact_match"], true);
    assert_eq!(built["additionalQueries"], json!(["q1", "q2"]));

    // Security pipeline blocks protected paths & forbidden transport/auth keys
    assert!(cli_args_to_json(&[CliArgument { path: "numResults".into(), raw: Some("10".into()) }], &["numResults"]).is_err());
    assert!(cli_args_to_json(&[CliArgument { path: "api_key".into(), raw: Some("sk-1".into()) }], &[]).is_err());
    assert!(cli_args_to_json(&[CliArgument { path: "stream".into(), raw: Some("true".into()) }], &[]).is_err());
    assert!(cli_args_to_json(&[CliArgument { path: "__proto__.x".into(), raw: Some("1".into()) }], &[]).is_err());

    // 3. End-to-end mock HTTP verifying unregistered --foo / --a.b flags flow through extra-json pipeline
    let captured_exa = Arc::new(std::sync::Mutex::new(Value::Null));
    let captured_tav = Arc::new(std::sync::Mutex::new(Value::Null));
    let cap_exa_c = captured_exa.clone();
    let cap_tav_c = captured_tav.clone();

    let (base_url, handle) = start_mock_http_server(Arc::new(move |path, body| {
        if path.starts_with("/exa/search") {
            *cap_exa_c.lock().unwrap() = serde_json::from_str(&body).unwrap_or(Value::Null);
            (
                200,
                "application/json".to_string(),
                json!({ "results": [{ "url": "https://exa.test/1", "title": "Exa", "highlights": ["ok"] }] }).to_string(),
                vec![],
            )
        } else if path.starts_with("/tavily/search") {
            *cap_tav_c.lock().unwrap() = serde_json::from_str(&body).unwrap_or(Value::Null);
            (
                200,
                "application/json".to_string(),
                json!({ "results": [{ "url": "https://tav.test/1", "title": "Tav", "content": "ok" }] }).to_string(),
                vec![],
            )
        } else {
            (404, "text/plain".to_string(), "not found".to_string(), vec![])
        }
    }))
    .await;

    let test_cfg = cfg(&[
        ("PLATYPUS_EXA_API_KEY", "k-exa"),
        ("PLATYPUS_EXA_BASE_URL", &format!("{base_url}/exa")),
        ("PLATYPUS_TAVILY_API_KEY", "k-tav"),
        ("PLATYPUS_TAVILY_BASE_URL", &format!("{base_url}/tavily")),
        ("PLATYPUS_BRAVE_API_KEY", "k-brave"),
        ("PLATYPUS_LINKUP_API_KEY", "k-linkup"),
        ("PLATYPUS_KEENABLE_API_KEY", "k-keen"),
        ("PLATYPUS_PERPLEXITY_API_KEY", "k-pplx"),
    ]);
    let client = build_http_client();

    // Exa: unregistered --objective + nested --contents.highlights.* upgrades boolean default seamlessly
    let exa_req = parse_search_request(
        &s(&[
            "--provider", "exa",
            "--search", "rust traits",
            "--objective", "Find official trait docs",
            "--contents.highlights.query", "trait bounds",
            "--contents.highlights.maxCharacters", "1500",
        ]),
        &test_cfg,
        5_000,
        AIRequestDTO::default(),
        None,
    )
    .unwrap();
    let exa_res = execute_search(&exa_req, &test_cfg, &client).await.unwrap();
    assert!(exa_res.ok);
    let sent_exa = captured_exa.lock().unwrap().clone();
    assert_eq!(sent_exa["objective"], "Find official trait docs");
    assert_eq!(sent_exa["contents"]["highlights"]["query"], "trait bounds");
    assert_eq!(sent_exa["contents"]["highlights"]["maxCharacters"], 1500);

    // Tavily: unregistered --chunks_per_source + --include_domains_mode + --exact_match
    let tav_req = parse_search_request(
        &s(&[
            "--provider", "tavily",
            "--search", "\"rust async\"",
            "--include_domains", "doc.rust-lang.org",
            "--search_depth", "advanced",
            "--chunks_per_source", "3",
            "--include_domains_mode", "prefer",
            "--exact_match", "true",
        ]),
        &test_cfg,
        5_000,
        AIRequestDTO::default(),
        None,
    )
    .unwrap();
    let tav_res = execute_search(&tav_req, &test_cfg, &client).await.unwrap();
    assert!(tav_res.ok);
    let sent_tav = captured_tav.lock().unwrap().clone();
    assert_eq!(sent_tav["search_depth"], "advanced");
    assert_eq!(sent_tav["chunks_per_source"], 3);
    assert_eq!(sent_tav["include_domains_mode"], "prefer");
    assert_eq!(sent_tav["exact_match"], true);

    // Provider guardrails still hold when parameters arrive via CLI-to-JSON generator
    let bad_brave = parse_search_request(&s(&["--provider", "brave", "--search", "x", "--result_filter", "videos"]), &test_cfg, 5_000, AIRequestDTO::default(), None).unwrap();
    assert!(execute_search(&bad_brave, &test_cfg, &client).await.is_err());

    let bad_brave_nested = parse_search_request(&s(&["--provider", "brave", "--search", "x", "--foo.bar", "1"]), &test_cfg, 5_000, AIRequestDTO::default(), None).unwrap();
    assert!(execute_search(&bad_brave_nested, &test_cfg, &client).await.is_err());

    let bad_linkup = parse_search_request(&s(&["--provider", "linkup", "--search", "x", "--outputType", "structured"]), &test_cfg, 5_000, AIRequestDTO::default(), None).unwrap();
    assert!(execute_search(&bad_linkup, &test_cfg, &client).await.is_err());

    let bad_keenable = parse_search_request(&s(&["--provider", "keenable", "--search", "x", "--moderation", "strict", "--disable_cards", "true"]), &test_cfg, 5_000, AIRequestDTO::default(), None).unwrap();
    assert!(execute_search(&bad_keenable, &test_cfg, &client).await.is_err());

    let bad_pplx = parse_search_request(&s(&["--provider", "perplexity", "--search", "x", "--last_updated_after_filter", "2026-01-01"]), &test_cfg, 5_000, AIRequestDTO::default(), None).unwrap();
    assert!(execute_search(&bad_pplx, &test_cfg, &client).await.is_err());

    handle.abort();
}
