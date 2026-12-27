use crate::ai::clean::clean_unified_results;
use crate::config::GetConfig;
use crate::search::executor::{PlannedEntry, prepare_batch};
use crate::search::filter::apply_host_limit_drops;
use crate::search::fuse::fuse_votes;
use crate::search::origin::{OriginWriteItem, write_origin_responses};
use crate::search::types::{
    FailureVO, OutcomeVO, PreflightError, ProviderStatsVO, SearchRequestDTO, SkipVO,
    UnifiedResponseDTO, VoteVO, WebId,
};
use futures_util::future::join_all;
use std::collections::BTreeMap;

pub fn build_http_client() -> reqwest::Client {
    reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .expect("failed to build reqwest client")
}

pub async fn execute_search(
    req: &SearchRequestDTO,
    get_config: &GetConfig,
    client: &reqwest::Client,
) -> Result<UnifiedResponseDTO, PreflightError> {
    let planned = prepare_batch(req, get_config)?;

    let tasks = planned.into_iter().map(|entry| async move {
        match entry {
            PlannedEntry::Skipped(outcome) => outcome,
            PlannedEntry::Ready(ready) => ready.execute(client, get_config).await,
        }
    });

    let outcomes: Vec<OutcomeVO> = join_all(tasks).await;

    let mut successful_providers: Vec<WebId> = Vec::new();
    let mut failures: Vec<FailureVO> = Vec::new();
    let mut skipped: Vec<SkipVO> = Vec::new();
    let mut votes: Vec<VoteVO> = Vec::new();
    let mut origin_items: Vec<OriginWriteItem> = Vec::new();

    for outcome in &outcomes {
        match outcome {
            OutcomeVO::Ok {
                provider,
                votes: p_votes,
                origin_payload,
                ..
            } => {
                successful_providers.push(*provider);
                votes.extend(p_votes.iter().cloned());
                if let Some(payload) = origin_payload {
                    origin_items.push(OriginWriteItem {
                        provider: *provider,
                        payload: payload.clone(),
                    });
                }
            }
            OutcomeVO::Failed {
                provider,
                failure,
                origin_payload,
                ..
            } => {
                failures.push(failure.clone());
                if let Some(payload) = origin_payload {
                    origin_items.push(OriginWriteItem {
                        provider: *provider,
                        payload: payload.clone(),
                    });
                }
            }
            OutcomeVO::Skipped { skip, .. } => {
                skipped.push(skip.clone());
            }
        }
    }

    let ok = !successful_providers.is_empty();
    let fuse_out = fuse_votes(&req.selection, &req.common, votes);

    let mut providers: BTreeMap<String, ProviderStatsVO> = BTreeMap::new();
    for outcome in &outcomes {
        let (provider, status_str, reason, stats) = match outcome {
            OutcomeVO::Ok {
                provider, stats, ..
            } => (*provider, "ok", None, stats),
            OutcomeVO::Failed {
                provider,
                failure,
                stats,
                ..
            } => (*provider, "failed", Some(failure.reason.clone()), stats),
            OutcomeVO::Skipped {
                provider,
                skip,
                stats,
            } => (
                *provider,
                "skipped",
                Some(skip.reason.as_str().to_string()),
                stats,
            ),
        };
        let dropped = fuse_out
            .host_limit_drops
            .get(&provider)
            .copied()
            .unwrap_or(0);
        let final_stats = apply_host_limit_drops(stats, dropped);
        providers.insert(
            provider.as_str().to_string(),
            ProviderStatsVO {
                requested: final_stats.requested,
                received: final_stats.received,
                filtered: final_stats.filtered,
                dropped_by_reason: final_stats.dropped_by_reason,
                duplicates: final_stats.duplicates,
                accepted: final_stats.accepted,
                elapsed_ms: final_stats.elapsed_ms,
                http_status: final_stats.http_status,
                coefficient: final_stats.coefficient,
                time: final_stats.time,
                status: status_str.to_string(),
                reason,
            },
        );
    }

    let shortfall = req.common.limit.saturating_sub(fuse_out.results.len());
    let shortfall_reason = if shortfall > 0 {
        Some(if ok {
            "候选经筛选、去重及主机限额后不足；未补发请求".to_string()
        } else {
            "没有成功渠道，请检查 failures 和 skipped".to_string()
        })
    } else {
        None
    };

    let (clean_out, provider_origin_files) = tokio::join!(
        clean_unified_results(fuse_out.results, ok, &req.ai, get_config, client),
        write_origin_responses(&origin_items, get_config),
    );

    Ok(UnifiedResponseDTO {
        schema_version: 2,
        mode: req.selection.mode_str().to_string(),
        ok,
        successful_providers,
        failures,
        skipped,
        providers,
        limit: req.common.limit,
        unique_candidates: fuse_out.unique_candidates,
        results: clean_out.results,
        shortfall,
        shortfall_reason,
        ai: clean_out.ai,
        ai_error_log: clean_out.ai_error_log,
        provider_origin_response_file_path: provider_origin_files,
    })
}
