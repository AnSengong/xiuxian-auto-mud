/**
 * 离线 / 久别回归摘要（纯规则、零 LLM 调用、不虚构年月）。
 *
 * 原则（对应 docs/player-life-design.md）：
 * - 世界停走时不补造时间跨度（elapsedTicks === 0 时明确标注 worldPaused=true）。
 * - 只汇总上次查看之后、实际已落库且本人有权知道的事实：
 *     world_events 仅取 actor=playerId、audience='world'、或 (audience='scene' AND loc=p.loc)。
 * - 未拆信只给标题与数量，绝不泄露正文。
 * - acknowledgeReturnSummary 只更新 last_seen_tick / last_seen_day，不改动机缘槽、志向、冷却或事件链。
 */
import { getDb } from '../db/driver.ts';
import { progressOf } from '../db/repositories/llm-world-state-repo.ts';
import { loadPlayerById } from '../db/repositories/player-repo.ts';
import { LOCATIONS } from '../domain/world-data.ts';
import { playerAgeViewOf } from '../domain/age-lifespan.ts';
import { getPendingFreeEncounter } from './free-encounter.ts';
import { listPendingRewards } from './reward-service.ts';
import { world } from './runtime.ts';

export interface ReturnSummary {
  worldTick: number;
  worldDay: number;
  lastSeenTick: number;
  lastSeenDay: number;
  elapsedTicks: number;
  elapsedDays: number;
  worldPaused: boolean;
  worldChanges: Array<{ id: number; tick: number; loc: string | null; locName: string | null; text: string }>;
  sealedLetters: Array<{ id: string; day: number; title: string }>;
  chronicleUpdates: Array<{ id: string; day: number; tick: number; title: string; eventType: string | null }>;
  scarceUpdates: Array<{
    resourceId: string; title: string; status: string; claimStatus: string;
    winnerName: string | null; reason: string; fallbackLocName: string; fallbackHint: string;
  }>;
  pending: {
    freeEncounterTitle: string | null;
    activeChainTitle: string | null;
    activeChainStep: number | null;
    activeChainExpireTick: number | null;
    pendingRewardCount: number;
    openScarceBidCount: number;
  };
  ageSummary: {
    ageYears: number;
    ageMonthsRemainder: number;
    ageLabel: string;
    lifespanMax: number;
    remainingYears: number;
    lifeStageLabel: string;
    nearLimit: boolean;
    worldYearsElapsed: number;
  };
  hasUpdates: boolean;
  badgeCount: number;
}

export function buildReturnSummary(playerId: string): ReturnSummary | null {
  const p = loadPlayerById(playerId);
  if (!p) return null;
  const db = getDb();
  const w = world();
  const state = db.prepare('SELECT last_seen_tick, last_seen_day FROM llm_world_state WHERE player_id=?')
    .get(playerId) as { last_seen_tick?: number; last_seen_day?: number } | undefined;
  const lastSeenTick = Number(state?.last_seen_tick ?? 0);
  const lastSeenDay = Number(state?.last_seen_day ?? 1);
  const elapsedTicks = Math.max(0, w.tick - lastSeenTick);
  const elapsedDays = Math.max(0, w.day - lastSeenDay);
  const worldPaused = elapsedTicks === 0;

  const worldChanges = worldPaused ? [] : (
    db.prepare(`SELECT id, tick, loc, text FROM world_events
      WHERE tick > ? AND tick <= ?
        AND (actor = ? OR audience = 'world' OR (audience = 'scene' AND loc = ?))
      ORDER BY tick DESC, id DESC LIMIT 8`)
      .all(lastSeenTick, w.tick, playerId, p.loc) as Array<{ id: number; tick: number; loc: string | null; text: string }>
  ).map(r => ({
    id: Number(r.id),
    tick: Number(r.tick),
    loc: r.loc,
    locName: r.loc ? (LOCATIONS[r.loc]?.name ?? r.loc) : null,
    text: String(r.text)
  }));

  const sealedLetters = (
    db.prepare(`SELECT entry_id AS id, day, title FROM player_chronicle
      WHERE player_id = ? AND kind = 'letter' AND opened = 0
      ORDER BY tick DESC, rowid DESC LIMIT 10`).all(playerId) as Array<{ id: string; day: number; title: string }>
  ).map(r => ({ id: String(r.id), day: Number(r.day), title: String(r.title) }));

  const chronicleUpdates = worldPaused ? [] : (
    db.prepare(`SELECT entry_id AS id, day, tick, title, event_type FROM player_chronicle
      WHERE player_id = ? AND kind = 'decision' AND tick > ? AND tick <= ?
      ORDER BY tick DESC, rowid DESC LIMIT 8`)
      .all(playerId, lastSeenTick, w.tick) as Array<{ id: string; day: number; tick: number; title: string; event_type: string | null }>
  ).map(r => ({
    id: String(r.id), day: Number(r.day), tick: Number(r.tick),
    title: String(r.title), eventType: r.event_type ?? null
  }));

  const scarceUpdates = worldPaused ? [] : (
    db.prepare(`SELECT r.resource_id, r.title, r.status, r.winner_name, r.fallback_loc, r.fallback_hint,
        c.status AS claim_status, c.reason AS claim_reason
      FROM scarce_claims c
      JOIN scarce_resources r ON r.resource_id = c.resource_id
      WHERE c.player_id = ? AND r.resolved_tick IS NOT NULL AND r.resolved_tick > ? AND r.resolved_tick <= ?
      ORDER BY r.resolved_tick DESC LIMIT 6`)
      .all(playerId, lastSeenTick, w.tick) as Array<{
        resource_id: string; title: string; status: string; winner_name: string | null;
        fallback_loc: string; fallback_hint: string; claim_status: string; claim_reason: string;
      }>
  ).map(r => ({
    resourceId: String(r.resource_id),
    title: String(r.title),
    status: String(r.status),
    claimStatus: String(r.claim_status),
    winnerName: r.winner_name,
    reason: String(r.claim_reason),
    fallbackLocName: LOCATIONS[r.fallback_loc]?.name ?? r.fallback_loc,
    fallbackHint: String(r.fallback_hint)
  }));

  const pendingFree = getPendingFreeEncounter(playerId);
  const progress = progressOf(playerId, w.tick);
  const pendingRewardCount = listPendingRewards(playerId).length;
  const openScarceBidCount = Number((
    db.prepare(`SELECT COUNT(*) AS n FROM scarce_claims c
      JOIN scarce_resources r ON r.resource_id = c.resource_id
      WHERE c.player_id = ? AND c.status = 'pending' AND r.status = 'open'`).get(playerId) as { n?: number } | undefined
  )?.n ?? 0);

  const badgeCount = sealedLetters.length + (pendingFree ? 1 : 0) + pendingRewardCount + scarceUpdates.length + (worldChanges.length > 0 ? 1 : 0);
  const hasUpdates = badgeCount > 0 || chronicleUpdates.length > 0 || !!progress.chain || openScarceBidCount > 0;

  const age = playerAgeViewOf(p, w.day);
  return {
    worldTick: w.tick,
    worldDay: w.day,
    lastSeenTick,
    lastSeenDay,
    elapsedTicks,
    elapsedDays,
    worldPaused,
    worldChanges,
    sealedLetters,
    chronicleUpdates,
    scarceUpdates,
    pending: {
      freeEncounterTitle: pendingFree?.proposal.title ?? null,
      activeChainTitle: progress.chain?.title ?? null,
      activeChainStep: progress.chain?.step ?? null,
      activeChainExpireTick: progress.chain?.expire_tick ?? null,
      pendingRewardCount,
      openScarceBidCount
    },
    ageSummary: {
      ageYears: age.ageYears,
      ageMonthsRemainder: age.ageMonthsRemainder,
      ageLabel: age.ageLabel,
      lifespanMax: age.lifespanMax,
      remainingYears: age.remainingYears,
      lifeStageLabel: age.lifeStageLabel,
      nearLimit: age.nearLimit,
      worldYearsElapsed: age.worldYearsElapsed
    },
    hasUpdates,
    badgeCount
  };
}

/** 仅记录本人已查阅至当前世界刻，不影响机缘槽、冷却、志向或事件链。 */
export function acknowledgeReturnSummary(playerId: string): { worldTick: number; worldDay: number } {
  const w = world();
  getDb().prepare(`INSERT INTO llm_world_state (player_id, last_seen_tick, last_seen_day, updated_tick)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(player_id) DO UPDATE SET
      last_seen_tick = excluded.last_seen_tick,
      last_seen_day = excluded.last_seen_day,
      updated_tick = excluded.updated_tick`)
    .run(playerId, w.tick, w.day, w.tick);
  return { worldTick: w.tick, worldDay: w.day };
}
