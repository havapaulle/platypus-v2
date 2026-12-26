/**
 * @module search/fuse
 * 负责将各渠道产出的 `VoteVO` 按规范化 URL 聚合、执行单渠道保序或跨渠道 RRF 融合排序，
 * 并应用 `--max_per_host` 主机限额与 `limit` 截断，同时精确核算每个渠道被主机限额裁掉的票数。
 */
import type { CommonDTO, ResultVO, Selection, VoteVO, WebId } from './types.js';

/** 融合阶段输出：最终结果列表、去重前唯一候选总数、以及各渠道因 `max_per_host` 被裁剪的计数。 */
export interface FuseOutput {
  readonly results: readonly ResultVO[];
  readonly unique_candidates: number;
  readonly host_limit_drops: ReadonlyMap<WebId, number>;
}

/**
 * 聚合投票并生成最终 `ResultVO[]`：
 * - 多渠道（`fusion`）：同 `canonicalUrl` 累加 `contribution = coefficient / (60 + source_rank)`，
 *   排序键依次为 `score 降序 -> 最佳单渠道 source_rank 升序 -> canonicalUrl 字典序`（保证确定性）。
 * - 单渠道（`single`）：严格保持上游 `source_rank` 升序，且 `score` 置 `null` 避免误导为融合分。
 * - 代表条目选取该 URL 在所有命中渠道中 `source_rank` 最靠前的版本；若其缺少发布时间则从同组其他渠道补齐。
 */
export function fuseVotes(
  selection: Selection,
  common: CommonDTO,
  votes: readonly VoteVO[],
): FuseOutput {
  const groups = new Map<string, VoteVO[]>();
  for (const vote of votes) {
    const group = groups.get(vote.canonicalUrl);
    if (group) group.push(vote);
    else groups.set(vote.canonicalUrl, [vote]);
  }

  const ranked = Array.from(groups.values(), (group) => {
    const best = group.reduce((a, b) => (a.source_rank <= b.source_rank ? a : b));
    const score = group.reduce((total, v) => total + v.contribution, 0);
    return { group, best, score };
  });

  if (selection.mode === 'fusion') {
    ranked.sort(
      (a, b) =>
        b.score - a.score ||
        a.best.source_rank - b.best.source_rank ||
        (a.best.canonicalUrl < b.best.canonicalUrl ? -1 : 1),
    );
  } else {
    ranked.sort((a, b) => a.best.source_rank - b.best.source_rank);
  }

  const hostCounts = new Map<string, number>();
  const hostLimitDrops = new Map<WebId, number>();
  const results: ResultVO[] = [];

  for (const { group, best, score } of ranked) {
    const used = hostCounts.get(best.host) ?? 0;
    if (common.maxPerHost !== undefined && used >= common.maxPerHost) {
      // 同一条候选可能被多家渠道共同命中；因主机限额淘汰时需逐家记账，保证各渠道 stats 守恒。
      for (const vote of group) {
        hostLimitDrops.set(vote.provider, (hostLimitDrops.get(vote.provider) ?? 0) + 1);
      }
      continue;
    }
    hostCounts.set(best.host, used + 1);

    const sourceRanks: Partial<Record<WebId, number>> = {};
    for (const vote of group) {
      sourceRanks[vote.provider] = vote.source_rank;
    }

    results.push({
      rank: results.length + 1,
      score: selection.mode === 'fusion' ? score : null,
      url: best.hit.url,
      title: best.hit.title,
      snippet: best.hit.snippet,
      truncated: best.hit.truncated,
      published_at:
        best.hit.published_at ?? group.find((v) => v.hit.published_at)?.hit.published_at ?? null,
      providers: group.map((v) => v.provider),
      source_ranks: sourceRanks,
    });

    if (results.length === common.limit) break;
  }

  return {
    results,
    unique_candidates: groups.size,
    host_limit_drops: hostLimitDrops,
  };
}
