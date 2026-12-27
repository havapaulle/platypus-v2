use crate::search::types::{CommonDTO, ResultVO, Selection, VoteVO, WebId};
use std::collections::{BTreeMap, HashMap};

pub struct FuseOutput {
    pub results: Vec<ResultVO>,
    pub unique_candidates: usize,
    pub host_limit_drops: HashMap<WebId, usize>,
}

pub fn fuse_votes(selection: &Selection, common: &CommonDTO, votes: Vec<VoteVO>) -> FuseOutput {
    let mut group_order: Vec<String> = Vec::new();
    let mut groups: HashMap<String, Vec<VoteVO>> = HashMap::new();
    for vote in votes {
        let key = vote.canonical_url.clone();
        if !groups.contains_key(&key) {
            group_order.push(key.clone());
        }
        groups.entry(key).or_default().push(vote);
    }

    let unique_candidates = groups.len();

    struct RankedGroup {
        group: Vec<VoteVO>,
        best_idx: usize,
        score: f64,
    }

    let mut ranked: Vec<RankedGroup> = group_order
        .into_iter()
        .filter_map(|k| groups.remove(&k))
        .map(|group| {
            let mut best_idx = 0;
            let mut best_rank = group[0].source_rank;
            let mut score = 0.0;
            for (idx, v) in group.iter().enumerate() {
                score += v.contribution;
                if v.source_rank < best_rank {
                    best_rank = v.source_rank;
                    best_idx = idx;
                }
            }
            RankedGroup {
                group,
                best_idx,
                score,
            }
        })
        .collect();

    match selection {
        Selection::Fusion { .. } => {
            ranked.sort_by(|a, b| {
                b.score
                    .total_cmp(&a.score)
                    .then_with(|| {
                        a.group[a.best_idx]
                            .source_rank
                            .cmp(&b.group[b.best_idx].source_rank)
                    })
                    .then_with(|| {
                        a.group[a.best_idx]
                            .canonical_url
                            .cmp(&b.group[b.best_idx].canonical_url)
                    })
            });
        }
        Selection::Single { .. } => {
            ranked.sort_by_key(|r| r.group[r.best_idx].source_rank);
        }
    }

    let mut host_counts: HashMap<String, usize> = HashMap::new();
    let mut host_limit_drops: HashMap<WebId, usize> = HashMap::new();
    let mut results: Vec<ResultVO> = Vec::new();

    for item in ranked {
        let best = &item.group[item.best_idx];
        let used = *host_counts.get(&best.host).unwrap_or(&0);
        if let Some(max_host) = common.max_per_host {
            if used >= max_host {
                for v in &item.group {
                    *host_limit_drops.entry(v.provider).or_insert(0) += 1;
                }
                continue;
            }
        }
        host_counts.insert(best.host.clone(), used + 1);

        let mut source_ranks = BTreeMap::new();
        for v in &item.group {
            source_ranks.insert(v.provider.as_str().to_string(), v.source_rank);
        }
        let published_at = best.hit.published_at.clone().or_else(|| {
            item.group
                .iter()
                .find_map(|v| v.hit.published_at.clone())
        });

        results.push(ResultVO {
            rank: results.len() + 1,
            score: match selection {
                Selection::Fusion { .. } => Some(item.score),
                Selection::Single { .. } => None,
            },
            url: best.hit.url.clone(),
            title: best.hit.title.clone(),
            snippet: best.hit.snippet.clone(),
            truncated: best.hit.truncated,
            published_at,
            providers: item.group.iter().map(|v| v.provider).collect(),
            source_ranks,
            cleaned_snippet: None,
        });

        if results.len() == common.limit {
            break;
        }
    }

    FuseOutput {
        results,
        unique_candidates,
        host_limit_drops,
    }
}
