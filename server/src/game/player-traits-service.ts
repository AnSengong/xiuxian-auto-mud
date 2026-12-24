/**
 * 人物命格与成长词条服务（SQLite 持久化 + 规则兜底 + player_trait_forge 大模型执笔）。
 *
 * 纪律：
 * 1. 先由规则层确定数值修正并写入 SQLite（source='rule'），再异步调用大模型拟定古风名/批注/伏笔；
 * 2. 大模型永远无权改动 `mods_json` 数值或绕过上限（1 先天 + 4 后天）；
 * 3. 同一 `idempotency_key` 幂等落库，同一词条已有 `source='ai'` 时永不重复调用模型。
 */
import { randomUUID } from 'node:crypto';
import { getDb, transaction } from '../db/driver.ts';
import { loadPlayerById } from '../db/repositories/player-repo.ts';
import { playerAgeViewOf } from '../domain/age-lifespan.ts';
import type { CheckAttr } from '../domain/check.ts';
import { playerStageName } from '../domain/cultivation/player-stage.ts';
import {
  aggregateTraitCheckBonus,
  aggregateTraitHostBias,
  buildBondTraitDraft,
  buildBreakthroughTraitDraft,
  buildInnateTraitDraft,
  buildOrdealTraitDraft,
  formatTraitModsSummary,
  MAX_ACQUIRED_TRAITS,
  sanitizeTraitMods,
  TRAIT_KIND_LABELS,
  validateTraitCopy,
  type PlayerTraitRecord,
  type TraitDraft,
  type TraitHostTag,
  type TraitKind
} from '../domain/player-traits.ts';
import { bodyDef, originDef, rootDef } from '../domain/world-data.ts';
import type { Player, WorldState } from '../domain/types.ts';
import { AI_TIMEOUT_MS } from '../shared/config.ts';
import { isWorldModuleAiEnabled } from '../shared/world-modules.ts';
import { aiBudget, isAiEnabled, requestAi, takeStructured } from './ai-gateway.ts';
import { structuredOfResult } from './cognition-runner.ts';
import { domainLog } from './domain-log.ts';
import { world } from './runtime.ts';

interface TraitRow {
  player_id: string;
  trait_id: string;
  kind: TraitKind;
  name: string;
  summary: string;
  foreshadow: string;
  mods_json: string;
  source: 'rule' | 'ai';
  fact_event_id: number;
  created_tick: number;
  created_day: number;
  active: number;
}

function rowToRecord(r: TraitRow): PlayerTraitRecord {
  let rawMods: unknown = {};
  try { rawMods = JSON.parse(String(r.mods_json)); } catch { rawMods = {}; }
  const mods = sanitizeTraitMods(rawMods);
  const kind: TraitKind = (['innate', 'breakthrough', 'bond', 'ordeal'] as const).includes(r.kind) ? r.kind : 'ordeal';
  return {
    traitId: String(r.trait_id),
    kind,
    kindLabel: TRAIT_KIND_LABELS[kind],
    name: String(r.name),
    summary: String(r.summary),
    foreshadow: String(r.foreshadow ?? ''),
    mods,
    modsSummary: formatTraitModsSummary(mods),
    source: r.source === 'ai' ? 'ai' : 'rule',
    factEventId: Number(r.fact_event_id ?? 0),
    createdTick: Number(r.created_tick ?? 0),
    createdDay: Number(r.created_day ?? 1),
    active: Number(r.active) === 1
  };
}

/** 读取角色当前所有生效词条（先天在前，后天按时间倒序）。纯读。 */
export function listActiveTraits(playerId: string): PlayerTraitRecord[] {
  const rows = getDb().prepare(
    `SELECT player_id, trait_id, kind, name, summary, foreshadow, mods_json, source, fact_event_id, created_tick, created_day, active
     FROM player_traits WHERE player_id=? AND active=1
     ORDER BY CASE WHEN kind='innate' THEN 0 ELSE 1 END, created_tick DESC, rowid DESC`
  ).all(playerId) as unknown as TraitRow[];
  return rows.map(rowToRecord);
}

/** 汇总生效词条对某项检定属性的加值（硬钳制 -3..+3）。 */
export function traitCheckBonusOf(playerId: string, attr: CheckAttr): number {
  const active = listActiveTraits(playerId);
  return aggregateTraitCheckBonus(active, attr);
}

/** 汇总生效词条对某类托管日常动作的权重偏移（硬钳制 -20..+25）。 */
export function traitHostBiasOf(playerId: string, tag: TraitHostTag): number {
  const active = listActiveTraits(playerId);
  return aggregateTraitHostBias(active, tag);
}

/** 同步确保角色拥有先天命格词条（幂等，若已存在直接返回，不调用大模型）。 */
export function ensureInnateTraitSync(playerId: string): PlayerTraitRecord | null {
  const existing = listActiveTraits(playerId).find(t => t.kind === 'innate');
  if (existing) return existing;
  const p = loadPlayerById(playerId);
  if (!p) return null;
  const w = world();
  const draft = buildInnateTraitDraft(p);
  const idem = `trait:innate:${playerId}`;
  const traitId = `tr_innate_${playerId.slice(0, 8)}`;

  try {
    transaction(() => {
      const db = getDb();
      const dup = db.prepare('SELECT trait_id FROM player_traits WHERE idempotency_key=?').get(idem);
      if (dup) return;
      db.prepare(
        `INSERT OR IGNORE INTO player_traits
          (player_id, trait_id, kind, name, summary, foreshadow, mods_json, source, fact_event_id, idempotency_key, created_tick, created_day, active)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,1)`
      ).run(
        p.id, traitId, 'innate', draft.name, draft.summary, draft.foreshadow,
        JSON.stringify(draft.mods), 'rule', 0, idem, w.tick, w.day
      );
    }, true);
  } catch {
    return listActiveTraits(playerId).find(t => t.kind === 'innate') ?? null;
  }
  return listActiveTraits(playerId).find(t => t.kind === 'innate') ?? null;
}

export interface GrantMilestoneResult {
  granted: boolean;
  duplicate?: boolean;
  full?: boolean;
  traitId?: string;
  draft?: TraitDraft;
}

/**
 * 在已有事务内（或独立事务内）授予一条后天历练词条（规则数值先落库）。
 * 超过 4 条生效后天词条时拒绝覆盖，交由玩家手动遗忘旧词条后继续获取。
 */
export function grantMilestoneTraitInTx(params: {
  w: WorldState;
  p: Player;
  draft: TraitDraft;
  factEventId: number;
  idempotencyKey: string;
}): GrantMilestoneResult {
  const { w, p, draft, factEventId, idempotencyKey } = params;
  if (draft.kind === 'innate') return { granted: false };
  const db = getDb();
  const dup = db.prepare('SELECT trait_id FROM player_traits WHERE idempotency_key=?').get(idempotencyKey) as { trait_id?: string } | undefined;
  if (dup?.trait_id) return { granted: false, duplicate: true, traitId: String(dup.trait_id) };

  const countRow = db.prepare(
    "SELECT COUNT(1) AS cnt FROM player_traits WHERE player_id=? AND active=1 AND kind!='innate'"
  ).get(p.id) as { cnt?: number } | undefined;
  if (Number(countRow?.cnt ?? 0) >= MAX_ACQUIRED_TRAITS) {
    return { granted: false, full: true };
  }

  const traitId = `tr_${draft.kind}_${randomUUID().slice(0, 8)}`;
  const safeMods = sanitizeTraitMods(draft.mods);
  const res = db.prepare(
    `INSERT OR IGNORE INTO player_traits
      (player_id, trait_id, kind, name, summary, foreshadow, mods_json, source, fact_event_id, idempotency_key, created_tick, created_day, active)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,1)`
  ).run(
    p.id, traitId, draft.kind, draft.name, draft.summary, draft.foreshadow,
    JSON.stringify(safeMods), 'rule', Math.max(0, Math.trunc(factEventId)), idempotencyKey, w.tick, w.day
  );
  if (res.changes !== 1) return { granted: false, duplicate: true };

  return { granted: true, traitId, draft: { ...draft, mods: safeMods } };
}

/** 便捷入口：在已有事务内授予破境烙印（幂等，与动作落库同成同败）。 */
export function grantBreakthroughTraitInTx(w: WorldState, p: Player, stageLabel: string, factEventId: number): GrantMilestoneResult {
  const draft = buildBreakthroughTraitDraft(stageLabel, p.realm);
  const idempotencyKey = `trait:breakthrough:${p.id}:${stageLabel}`;
  return grantMilestoneTraitInTx({ w, p, draft, factEventId, idempotencyKey });
}

/** 便捷入口：破境成功后授予破境烙印（独立事务，幂等）。 */
export function grantBreakthroughTrait(p: Player, stageLabel: string, factEventId: number): GrantMilestoneResult {
  const w = world();
  return transaction(() => grantBreakthroughTraitInTx(w, p, stageLabel, factEventId), true);
}

/** 便捷入口：跨入生死之交/宿敌死对头时在当前事务内授予羁绊词条（幂等）。 */
export function grantBondTraitInTx(
  w: WorldState,
  p: Player,
  npcId: string,
  npcName: string,
  tier: 'sworn' | 'nemesis',
  factEventId: number
): GrantMilestoneResult {
  const draft = buildBondTraitDraft(npcName, tier);
  const idempotencyKey = `trait:bond:${p.id}:${tier}:${npcId}`;
  return grantMilestoneTraitInTx({ w, p, draft, factEventId, idempotencyKey });
}

/** 便捷入口：奇遇大成功或重伤逃生时在当前事务内授予历劫词条（幂等）。 */
export function grantOrdealTraitInTx(
  w: WorldState,
  p: Player,
  reasonKind: 'crit_success' | 'near_death',
  eventId: string,
  eventTitle: string,
  factEventId: number
): GrantMilestoneResult {
  const draft = buildOrdealTraitDraft(reasonKind, eventTitle);
  const idempotencyKey = `trait:ordeal:${p.id}:${reasonKind}:${eventId}`;
  return grantMilestoneTraitInTx({ w, p, draft, factEventId, idempotencyKey });
}

export interface EnrichTraitResult {
  ok: boolean;
  upgraded: boolean;
  trait?: PlayerTraitRecord;
  reason?: string;
}

/**
 * 事务提交后调用：使用 fast 槽位 `player_trait_forge` 深化某条词条的古风名称、批注与前尘伏笔。
 * - 幂等：已有 `source === 'ai'` 不重复调用；
 * - 不可改数值：只更新 `name / summary / foreshadow / source`，绝不触碰 `mods_json`；
 * - 任何失败/越界/关闭静默保留原规则文案。
 */
export async function enrichTraitWithAi(playerId: string, traitId: string, themeHint = ''): Promise<EnrichTraitResult> {
  const db = getDb();
  const row = db.prepare(
    'SELECT player_id, trait_id, kind, name, summary, foreshadow, mods_json, source, fact_event_id, created_tick, created_day, active FROM player_traits WHERE player_id=? AND trait_id=?'
  ).get(playerId, traitId) as unknown as TraitRow | undefined;
  if (!row) return { ok: false, upgraded: false, reason: 'not_found' };
  const current = rowToRecord(row);
  if (current.source === 'ai') return { ok: true, upgraded: false, trait: current, reason: 'already_ai' };
  if (!isAiEnabled() || !isWorldModuleAiEnabled('player_traits')) {
    return { ok: true, upgraded: false, trait: current, reason: !isAiEnabled() ? 'ai_disabled' : 'module_disabled' };
  }

  const p = loadPlayerById(playerId);
  if (!p) return { ok: false, upgraded: false, reason: 'player_not_found' };
  const w = world();
  const age = playerAgeViewOf(p, w.day);
  const payload = JSON.stringify({
    trait_kind: current.kindLabel,
    origin: originDef(p.origin).name,
    root: rootDef(p.root).name,
    body: bodyDef(p.body).name,
    realm: playerStageName(p),
    life_stage: age.lifeStageLabel,
    trigger_context: themeHint || current.summary,
    tendency_hint: current.modsSummary,
    fallback_reference: { name: current.name, summary: current.summary, foreshadow: current.foreshadow }
  });

  try {
    const r = await requestAi({
      kind: 'player_trait_forge',
      view: { kind: 'player_trait_forge', ruleText: payload, loc: p.loc },
      accounting: { playerId: p.id, scope: 'personal' },
      budget: { ...aiBudget('light', Math.max(5000, Math.min(8000, AI_TIMEOUT_MS)), 'off'), maxRetries: 0, maxOutputTokens: 500 }
    });
    const copy = takeStructured({ ...r, json: structuredOfResult(r) }, raw => validateTraitCopy(raw));
    if (!copy) {
      domainLog('PLAYER_TRAIT_FORGE_REJECTED', { playerId, traitId, aiOk: r.ok, error: r.error ?? 'validator_reject' });
      return { ok: true, upgraded: false, trait: current, reason: r.ok ? 'validator_reject' : (r.error ?? 'ai_failed') };
    }
    const updated = transaction<PlayerTraitRecord | null>(() => {
      const fresh = getDb().prepare(
        'SELECT player_id, trait_id, kind, name, summary, foreshadow, mods_json, source, fact_event_id, created_tick, created_day, active FROM player_traits WHERE player_id=? AND trait_id=?'
      ).get(playerId, traitId) as unknown as TraitRow | undefined;
      if (!fresh) return null;
      if (fresh.source === 'ai') return rowToRecord(fresh);
      getDb().prepare(
        "UPDATE player_traits SET name=?, summary=?, foreshadow=?, source='ai' WHERE player_id=? AND trait_id=?"
      ).run(copy.name, copy.summary, copy.foreshadow, playerId, traitId);
      const after = getDb().prepare(
        'SELECT player_id, trait_id, kind, name, summary, foreshadow, mods_json, source, fact_event_id, created_tick, created_day, active FROM player_traits WHERE player_id=? AND trait_id=?'
      ).get(playerId, traitId) as unknown as TraitRow | undefined;
      return after ? rowToRecord(after) : null;
    }, true);
    return updated ? { ok: true, upgraded: updated.source === 'ai', trait: updated } : { ok: false, upgraded: false, reason: 'persist_failed' };
  } catch {
    return { ok: true, upgraded: false, trait: current, reason: 'exception' };
  }
}

/** 玩家主动遗忘一条后天词条以腾出槽位（先天命格不可遗忘）。 */
export function dismissAcquiredTrait(playerId: string, traitId: string): { ok: boolean; error?: string } {
  const row = getDb().prepare(
    'SELECT kind, active FROM player_traits WHERE player_id=? AND trait_id=?'
  ).get(playerId, traitId) as { kind?: string; active?: number } | undefined;
  if (!row || Number(row.active) !== 1) return { ok: false, error: 'not_found' };
  if (row.kind === 'innate') return { ok: false, error: 'cannot_dismiss_innate' };
  const changed = getDb().prepare(
    'UPDATE player_traits SET active=0 WHERE player_id=? AND trait_id=? AND active=1'
  ).run(playerId, traitId).changes;
  return changed === 1 ? { ok: true } : { ok: false, error: 'not_found' };
}

/** 汇总供前端展示的命格词条只读视图（若尚未落先天词条则自动同步补齐规则版）。 */
export function playerTraitsViewOf(playerId: string) {
  ensureInnateTraitSync(playerId);
  const traits = listActiveTraits(playerId);
  const acquiredCount = traits.filter(t => t.kind !== 'innate').length;
  return {
    traits,
    acquiredCount,
    maxAcquired: MAX_ACQUIRED_TRAITS,
    checkBonuses: {
      insight: aggregateTraitCheckBonus(traits, 'insight'),
      resolve: aggregateTraitCheckBonus(traits, 'resolve'),
      sense: aggregateTraitCheckBonus(traits, 'sense'),
      luck: aggregateTraitCheckBonus(traits, 'luck'),
      constitution: aggregateTraitCheckBonus(traits, 'constitution')
    }
  };
}
