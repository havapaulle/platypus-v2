use platypus::CLI_COMMAND;
use platypus::config::load_config;
use platypus::providers::registry::{
    all_web_provider_ids, find_web_provider, format_provider_list, get_web_providers_by_tier,
    unified_web_provider_ids, validate_registry,
};
use platypus::search::options::parse_search_request;
use platypus::search::run::{build_http_client, execute_search};
use platypus::search::schema::format_provider_help;
use platypus::search::types::{AIRequestDTO, ProviderTier, WebId};
use std::process::ExitCode;

fn format_tier_summary(tier: ProviderTier) -> String {
    let ids: Vec<&str> = get_web_providers_by_tier(tier)
        .into_iter()
        .map(|d| d.name.as_str())
        .collect();
    let list = if ids.is_empty() {
        "(无)".to_string()
    } else {
        ids.join(", ")
    };
    format!("  {:?} 档（{}）: {list}", tier, tier.label())
}

fn help_text() -> String {
    format!(
        "用法:
  单渠道: {CLI_COMMAND} [全局选项] --provider <渠道> --search <关键词> [--limit 5] [专属选项]
  多渠道: {CLI_COMMAND} [全局选项] --providers <渠道1[,渠道2...]|alevel|blevel|clevel|all> --search <关键词> [--limit 5]
已注册渠道 ({} 家，其中 {} 家支持统一 DTO 并发融合，分 A/B/C/Z 四档):
{}
{}
{}
{}
  --provider 仅接受单个渠道（--provider exa），支持任意上游参数直传（通用 CLI 转 JSON 生成器自动走 --extra-json 安全校验管线）或显式 --extra-json；
  --providers 接受 >= 1 个支持统一 DTO 的渠道（--providers exa,you）、档位（--providers alevel / blevel / clevel）或全渠道（--providers all）；
  上游参数直传仅限 --provider 单渠道；直接写上游字段路径（如 --objective \"...\" --contents.highlights.maxCharacters 2000），系统自动转 JSON 并拦截受保护/敏感字段。
  --providers 多渠道模式只接受公共交集与全局控制，不接受任何上游专属参数；违规整批预检失败。
  Z 档渠道（supports_unified_dto=false）仅支持渠道专属参数模式，不可用于 --providers。
  查看单渠道完整参数用法与文档路径: {CLI_COMMAND} --provider <渠道> --help（或 --provider <渠道> help）
交集选项:
  --limit <1-50> (默认 5)  --snippet_max_chars <正整数> (默认 1000)
  --max_per_host <正整数> (按主机限额：适用于防止单站刷屏，但可能裁掉同站多篇高相关文档)
  --include_domains / --exclude_domains (可重复传参或传 JSON 数组)
  --after <YYYY-MM-DD>  --before <YYYY-MM-DD>  --between <YYYY-MM-DD,YYYY-MM-DD> (全部闭区间，含当天/首尾)
  --title_contains <文本>  --url_contains <文本>  --site_path <主机/路径>
全局选项: --env <路径> --sanitized_by_ai --prompt <文本> --ai-timeout <秒> --provider-timeout <秒>
单渠道 JSON 逃生通道 (与专属参数互斥，禁止覆盖公共字段):
  --extra-json '<对象>' | --extra-json-file <本地文件>
列出全部渠道与配置状态（结构化 JSON，含 tier / supports_unified_dto / configured / platypus_provider_description）:
  {CLI_COMMAND} [--env <路径>] list（仅检查配置非空，免 Key 渠道默认可用，不检查上游连通性）",
        all_web_provider_ids().len(),
        unified_web_provider_ids().len(),
        format_tier_summary(ProviderTier::A),
        format_tier_summary(ProviderTier::B),
        format_tier_summary(ProviderTier::C),
        format_tier_summary(ProviderTier::Z),
    )
}

enum Command {
    Help,
    ProviderHelp(String),
    List,
    Unified,
}

struct WrapperOptions {
    sanitized_by_ai: bool,
    prompt: Option<String>,
    ai_timeout: Option<String>,
    provider_timeout: Option<String>,
    env_paths: Vec<String>,
    command: Command,
    provider_args: Vec<String>,
}

fn parse_wrapper(args: &[String]) -> Result<WrapperOptions, String> {
    let mut opts = WrapperOptions {
        sanitized_by_ai: false,
        prompt: None,
        ai_timeout: None,
        provider_timeout: None,
        env_paths: Vec::new(),
        command: Command::Unified,
        provider_args: Vec::new(),
    };

    let mut i = 0;
    while i < args.len() {
        let option = &args[i];
        if option.is_empty() {
            return Err("无效参数".to_string());
        }

        if option == "--help" || (option == "help" && !opts.provider_args.is_empty()) {
            if i + 1 == args.len() {
                if opts.provider_args.len() == 2
                    && opts.provider_args[0] == "--provider"
                    && !opts.provider_args[1].is_empty()
                {
                    opts.command = Command::ProviderHelp(opts.provider_args[1].clone());
                    return Ok(opts);
                }
                if opts.provider_args.len() == 1 {
                    if let Some(p) = opts.provider_args[0].strip_prefix("--provider=") {
                        if !p.is_empty() {
                            opts.command = Command::ProviderHelp(p.to_string());
                            return Ok(opts);
                        }
                    }
                }
            }
            if option == "--help" {
                opts.command = Command::Help;
                return Ok(opts);
            }
        }

        if option == "list" && opts.provider_args.is_empty() {
            if i + 1 != args.len()
                || opts.sanitized_by_ai
                || opts.prompt.is_some()
                || opts.ai_timeout.is_some()
                || opts.provider_timeout.is_some()
            {
                return Err("list 仅支持 --env <路径>".to_string());
            }
            opts.command = Command::List;
            return Ok(opts);
        }

        if option == "search" && opts.provider_args.is_empty() {
            return Err(
                "search <渠道> 已移除；单渠道请使用 --provider <渠道> --search <文本>，多渠道请使用 --providers <渠道1,渠道2|alevel|blevel|clevel|all> --search <文本>"
                    .to_string(),
            );
        }

        if option == "--ai" || option.starts_with("--ai=") {
            return Err("--ai 已改名为 --sanitized_by_ai，请更新命令".to_string());
        }

        if option.starts_with("--env=")
            || option.starts_with("--sanitized_by_ai=")
            || option.starts_with("--prompt=")
            || option.starts_with("--ai-timeout=")
            || option.starts_with("--provider-timeout=")
        {
            return Err("全局选项请使用空格分隔参数和值".to_string());
        }

        if option == "--sanitized_by_ai" {
            opts.sanitized_by_ai = true;
        } else if matches!(
            option.as_str(),
            "--prompt" | "--env" | "--ai-timeout" | "--provider-timeout"
        ) {
            i += 1;
            let Some(val) = args.get(i) else {
                return Err(format!("缺少选项值: {option}"));
            };
            if val.is_empty() || val.starts_with("--") {
                return Err(format!("缺少选项值: {option}"));
            }
            match option.as_str() {
                "--prompt" => opts.prompt = Some(val.clone()),
                "--ai-timeout" => opts.ai_timeout = Some(val.clone()),
                "--provider-timeout" => opts.provider_timeout = Some(val.clone()),
                "--env" => opts.env_paths.push(val.clone()),
                _ => {}
            }
        } else {
            opts.provider_args.push(option.clone());
        }
        i += 1;
    }

    if matches!(opts.command, Command::Unified) && opts.provider_args.is_empty() {
        return Err(help_text());
    }
    if opts.prompt.is_some() && !opts.sanitized_by_ai {
        return Err("--prompt 需要同时启用 --sanitized_by_ai".to_string());
    }
    if opts.ai_timeout.is_some() && !opts.sanitized_by_ai {
        return Err("--ai-timeout 需要同时启用 --sanitized_by_ai".to_string());
    }
    Ok(opts)
}

fn parse_provider_timeout(raw: Option<&str>) -> Result<u64, String> {
    let s = raw.unwrap_or("30");
    if s.is_empty() || !s.bytes().all(|b| b.is_ascii_digit()) {
        return Err("--provider-timeout 必须为正整数秒且不超过计时器上限".to_string());
    }
    let secs: u64 = s
        .parse()
        .map_err(|_| "--provider-timeout 必须为正整数秒且不超过计时器上限".to_string())?;
    if secs < 1 || secs.saturating_mul(1000) > 2_147_483_647 {
        return Err("--provider-timeout 必须为正整数秒且不超过计时器上限".to_string());
    }
    Ok(secs * 1000)
}

async fn run_cli() -> Result<bool, String> {
    validate_registry()?;
    let args: Vec<String> = std::env::args().skip(1).collect();
    let opts = parse_wrapper(&args)?;

    match opts.command {
        Command::Help => {
            println!("{}", help_text());
            return Ok(true);
        }
        Command::ProviderHelp(name) => {
            let Some(desc) = WebId::from_name(&name).and_then(find_web_provider) else {
                let ids: Vec<&str> = all_web_provider_ids().iter().map(|i| i.as_str()).collect();
                return Err(format!("未知网页渠道: {name}（支持: {}）", ids.join(", ")));
            };
            println!("{}", format_provider_help(desc));
            return Ok(true);
        }
        Command::List => {
            let get_config = load_config(&opts.env_paths).await?;
            let list = format_provider_list(&get_config);
            println!(
                "{}",
                serde_json::to_string(&list).map_err(|e| format!("JSON 序列化失败: {e}"))?
            );
            return Ok(true);
        }
        Command::Unified => {}
    }

    let get_config = load_config(&opts.env_paths).await?;
    let provider_timeout_ms = parse_provider_timeout(opts.provider_timeout.as_deref())?;
    let ai = AIRequestDTO {
        enabled: opts.sanitized_by_ai,
        prompt: opts.prompt,
        timeout_raw: opts.ai_timeout,
    };
    let req = parse_search_request(&opts.provider_args, &get_config, provider_timeout_ms, ai, None)
        .map_err(|e| e.0)?;

    let client = build_http_client();
    let response = execute_search(&req, &get_config, &client)
        .await
        .map_err(|e| e.0)?;
    let ok = response.ok;
    println!(
        "{}",
        serde_json::to_string(&response).map_err(|e| format!("JSON 序列化失败: {e}"))?
    );
    Ok(ok)
}

#[tokio::main]
async fn main() -> ExitCode {
    match run_cli().await {
        Ok(true) => ExitCode::SUCCESS,
        Ok(false) => ExitCode::from(1),
        Err(msg) => {
            eprintln!("{msg}");
            ExitCode::from(1)
        }
    }
}
