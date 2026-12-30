/**
 * 故人深化与宿敌成长（纯规则 + SQLite 台账，零 LLM 调用）。
 *
 * 原则（对应 docs/player-life-design.md）：
 * - 沿用既有 world_npcs.relation 作为唯一关系权威分数，不另造第二套好感表。
 * - 每一次关系变化必须可追溯到真实提交的 world_events.id（fact_event_id），单步限幅 -10..+10。
 * - 跨入关键身份档位（故人知己 / 生死之交 / 结怨对手 / 宿敌死对头）自动记入 player_chronicle
 *   （写入 subject_id，绝不碰 sender_id，不污染寄信规则）。
 * - 对外聚合视图附带对方当下真实所在地点与存活/离场状态，严防泄露他人关系与私有记忆。
 */
import { getDb, transaction } from '../db/driver.ts';
import { appendEventsWithIds } from '../db/repositories/event-repo.ts';
import { rememberEntryOnce } from '../db/repositories/llm-world-state-repo.ts';
import { loadPlayerById } from '../db/repositories/player-repo.ts';
import { displayNameOf } from '../domain/acquaintance.ts';
import { dossierOf } from '../domain/npc-identity.ts';
import { parseMemoryColumn, recordMemory, serializeMemory } from '../domain/npc-memory.ts';
import { npcDefOf } from '../domain/npc-registry.ts';
import { normalizeRelationVec, relationBand, relationOf, serializeRelation } from '../domain/relations.ts';
import { LOCATIONS } from '../domain/world-data.ts';
import { npcAgeProfileOf, playerAgeViewOf, type NpcAgeView } from '../domain/age-lifespan.ts';
import { describeLivingNpc, type NpcLivingStateSummary } from '../domain/living-npc/index.ts';
import type { WorldState } from '../domain/types.ts';
import { grantBondTraitInTx } from './player-traits-service.ts';
import { world } from './runtime.ts';

export type BondEventKind = 'coop' | 'promise_kept' | 'betray' | 'rival_clash' | 'gift' | 'threat' | 'reunion';
export type BondTier = 'nemesis' | 'rival' | 'wary' | 'neutral' | 'friendly' | 'close' | 'sworn';

const TIER_LABELS: Readonly<Record<BondTier, string>> = {
  nemesis: '宿敌死对头',
  rival: '结怨对手',
  wary: '心存芥蒂',
  neutral: '萍水相逢',
  friendly: '相熟之人',
  close: '故人知己',
  sworn: '生死之交'
};

export const BOND_KIND_LABELS: Readonly<Record<BondEventKind, string>> = {
  coop: '并肩相助',
  promise_kept: '守约赴诺',
  betray: '失约背诺',
  rival_clash: '争锋结怨',
  gift: '往来赠予',
  threat: '言语威胁',
  reunion: '故人重逢'
};

export function bondTierOf(score: number): BondTier {
  if (score >= 18) return 'sworn';
  if (score >= 10) return 'close';
  if (score >= 3) return 'friendly';
  if (score <= -15) return 'nemesis';
  if (score <= -8) return 'rival';
  if (score <= -3) return 'wary';
  return 'neutral';
}

export function bondLabelOf(tier: BondTier): string {
  return TIER_LABELS[tier];
}

function clampStepDelta(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(-10, Math.min(10, Math.round(n)));
}

const BOND_MEMORY_PHRASES: Readonly<Record<BondEventKind, string>> = {
  coop: '他在外头出手帮过我一回。',
  promise_kept: '他守约办妥了托付的事。',
  betray: '他曾失约负我。',
  rival_clash: '他曾与我争锋结怨。',
  gift: '他与我有过一番往来相赠。',
  threat: '他曾对我出言威胁。',
  reunion: '他收了我的信后又来见过我。'
};

export interface BondLedgerInput {
  playerId: string;
  npcId: string;
  eventKind: BondEventKind;
  delta: number;
  scoreBefore: number;
  scoreAfter: number;
  reason: string;
  factEventId: number;
  idempotencyKey?: string;
  /** 新落户活人尚在事务内时传入，避免修仙纪回退原始动态 ID。 */
  npcNameHint?: string;
}

/** 已在事务内调用：写入可追溯羁绊台账，同步沉淀至 NPC 记忆（供对话回溯），跨入关键档位则写入修仙纪。 */
export function recordBondLedgerInTx(
  w: WorldState,
  input: BondLedgerInput,
  afterCommit?: Array<() => void>
): boolean {
  if (!input.factEventId || input.factEventId <= 0) throw new Error('missing_bond_fact');
  const db = getDb();
  const inserted = db.prepare(`INSERT OR IGNORE INTO npc_bond_ledger
    (player_id,npc_id,event_kind,delta,score_after,reason,fact_event_id,tick,day,idempotency_key)
    VALUES (?,?,?,?,?,?,?,?,?,?)`)
    .run(input.playerId, input.npcId, input.eventKind, input.delta, input.scoreAfter,
      input.reason, input.factEventId, w.tick, w.day, input.idempotencyKey ?? null);
  if (inserted.changes !== 1) return false;

  const beforeTier = bondTierOf(input.scoreBefore);
  const afterTier = bondTierOf(input.scoreAfter);

  // 同步写入 NPC 长期记忆（world_npcs.memory），让自由对话的 memory.core / about_you 能真实回忆此次奇遇/结缘/结怨。
  const memRow = db.prepare('SELECT memory FROM world_npcs WHERE id=?')
    .get(input.npcId) as { memory?: string | null } | undefined;
  if (memRow !== undefined) {
    const existingMem = parseMemoryColumn(memRow.memory);
    const scratchNpc = { memory: existingMem };
    const scratchWorld = { tick: w.tick, npc: { [input.npcId]: scratchNpc } } as unknown as WorldState;
    const isCore = Math.abs(input.delta) >= 5 || ['close', 'sworn', 'rival', 'nemesis'].includes(afterTier);
    const what = BOND_MEMORY_PHRASES[input.eventKind] ?? '他与我有过一番交集。';
    if (recordMemory(scratchWorld, input.npcId, {
      about: input.playerId,
      what,
      tick: w.tick,
      eventId: input.factEventId,
      layer: isCore ? 'core' : 'episodic'
    })) {
      const nextMem = scratchNpc.memory;
      db.prepare('UPDATE world_npcs SET memory=? WHERE id=?').run(serializeMemory(nextMem), input.npcId);
      const applyMem = () => {
        if (w.npc[input.npcId]) w.npc[input.npcId]!.memory = nextMem;
      };
      if (afterCommit) afterCommit.push(applyMem);
      else applyMem();
    }
  }

  if (beforeTier !== afterTier && ['close', 'sworn', 'rival', 'nemesis'].includes(afterTier)) {
    const npcName = npcDefOf(w, input.npcId)?.name ?? input.npcNameHint ?? input.npcId;
    const isAlly = afterTier === 'close' || afterTier === 'sworn';
    const pForAge = loadPlayerById(input.playerId);
    rememberEntryOnce(input.playerId, {
      id: `bond_${input.npcId}_${afterTier}_${input.factEventId}`,
      tick: w.tick,
      day: w.day,
      title: `${isAlly ? '深交' : '结怨'} · ${npcName}（${TIER_LABELS[afterTier]}）`,
      body: `因「${input.reason}」，你与${npcName}的关系转为「${TIER_LABELS[afterTier]}」。`,
      factId: input.factEventId,
      subjectId: input.npcId,
      eventType: isAlly ? 'bond_ally' : 'bond_rival',
      ...(pForAge ? { playerAge: playerAgeViewOf(pForAge, w.day).ageYears } : {})
    });
    if (pForAge && (afterTier === 'sworn' || afterTier === 'nemesis')) {
      grantBondTraitInTx(w, pForAge, input.npcId, npcName, afterTier, input.factEventId);
    }
  }
  return true;
}

/** 独立事务入口：供合作/失约/竞争等服务端规则直接更新关系并留痕（幂等 + 单步限幅）。 */
export function recordBondEvent(params: {
  playerId: string;
  npcId: string;
  eventKind: BondEventKind;
  delta: number;
  reason: string;
  idempotencyKey: string;
}): { ok: boolean; error?: string; duplicate?: boolean; scoreAfter?: number; tier?: BondTier; factEventId?: number } {
  const w = world();
  const npc = w.npc[params.npcId];
  const p = loadPlayerById(params.playerId);
  if (!p) return { ok: false, error: 'player_not_found' };
  if (!npc) return { ok: false, error: 'npc_not_found' };
  const clamped = clampStepDelta(params.delta);
  const afterCommit: Array<() => void> = [];
  let nextRelation: typeof npc.relation | null = null;
  try {
    const res = transaction(() => {
      const db = getDb();
      const dup = db.prepare('SELECT score_after, fact_event_id FROM npc_bond_ledger WHERE idempotency_key=?')
        .get(params.idempotencyKey) as { score_after: number; fact_event_id: number } | undefined;
      if (dup) {
        return {
          ok: true, duplicate: true,
          scoreAfter: Number(dup.score_after),
          tier: bondTierOf(Number(dup.score_after)),
          factEventId: Number(dup.fact_event_id)
        };
      }
      const old = relationOf(npc, p.id);
      const next = normalizeRelationVec({ ...old, score: old.score + clamped, affinity: old.affinity + clamped });
      const relation = { ...npc.relation, [p.id]: next };
      if (!db.prepare('UPDATE world_npcs SET relation=? WHERE id=?').run(serializeRelation(relation), params.npcId).changes) {
        throw new Error('missing_npc');
      }
      const npcName = displayNameOf(w, p, params.npcId);
      const text = `与${npcName}因「${params.reason}」（${BOND_KIND_LABELS[params.eventKind]}），关系变化为「${TIER_LABELS[bondTierOf(next.score)]}」。`;
      const factEventId = appendEventsWithIds(w, [{
        t: 'sys', actor: p.id, loc: p.loc, audience: 'self', memo: true, text
      }]).ids[0] ?? 0;
      recordBondLedgerInTx(w, {
        playerId: p.id, npcId: params.npcId, eventKind: params.eventKind,
        delta: next.score - old.score, scoreBefore: old.score, scoreAfter: next.score,
        reason: params.reason, factEventId, idempotencyKey: params.idempotencyKey
      }, afterCommit);
      nextRelation = relation;
      return { ok: true, scoreAfter: next.score, tier: bondTierOf(next.score), factEventId };
    }, true);
    if (nextRelation) npc.relation = nextRelation;
    for (const fn of afterCommit) fn();
    return res;
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'bond_failed' };
  }
}

export interface NpcBondView {
  npcId: string;
  npcName: string;
  loc: string;
  locName: string;
  isHere: boolean;
  lifeStatus: string;
  departed: boolean;
  score: number;
  trust?: number;
  relationBand: string;
  bondTier: BondTier;
  bondLabel: string;
  npcAge: NpcAgeView;
  livingState?: NpcLivingStateSummary;
  dossier?: {
    appearance: string;
    speechStyle: string;
    backstory: string;
    obsession: string;
    source: 'ai' | 'rule';
  };
  history: Array<{
    eventKind: BondEventKind;
    kindLabel: string;
    delta: number;
    scoreAfter: number;
    reason: string;
    factEventId: number;
    day: number;
    tick: number;
  }>;
}

/** 本人视角只读羁绊视图：附带对方真实所在位置、存活/离场状态与可追溯事件历史。 */
export function listNpcBonds(playerId: string): NpcBondView[] {
  const p = loadPlayerById(playerId);
  if (!p) return [];
  const w = world();
  const db = getDb();
  const rows = db.prepare(`SELECT npc_id, event_kind, delta, score_after, reason, fact_event_id, day, tick
    FROM npc_bond_ledger WHERE player_id=? ORDER BY tick DESC, id DESC LIMIT 120`)
    .all(playerId) as Array<{
      npc_id: string; event_kind: BondEventKind; delta: number; score_after: number;
      reason: string; fact_event_id: number; day: number; tick: number;
    }>;

  const historyMap = new Map<string, NpcBondView['history']>();
  for (const r of rows) {
    const list = historyMap.get(r.npc_id) ?? [];
    if (list.length < 6) {
      list.push({
        eventKind: r.event_kind,
        kindLabel: BOND_KIND_LABELS[r.event_kind] ?? r.event_kind,
        delta: Number(r.delta),
        scoreAfter: Number(r.score_after),
        reason: String(r.reason),
        factEventId: Number(r.fact_event_id),
        day: Number(r.day),
        tick: Number(r.tick)
      });
      historyMap.set(r.npc_id, list);
    }
  }

  const npcIds = new Set<string>(historyMap.keys());
  for (const [id, st] of Object.entries(w.npc)) {
    if (relationOf(st, playerId).score !== 0) npcIds.add(id);
  }

  const out: NpcBondView[] = [];
  for (const id of npcIds) {
    const st = w.npc[id];
    if (!st) continue;
    const relVec = relationOf(st, playerId);
    const score = relVec.score;
    const tier = bondTierOf(score);
    const def = npcDefOf(w, id);
    const dossier = dossierOf(w, id);
    out.push({
      npcId: id,
      npcName: displayNameOf(w, p, id),
      loc: st.loc,
      locName: LOCATIONS[st.loc]?.name ?? st.loc,
      isHere: st.loc === p.loc && !st.departed && (st.lifeStatus ?? 'active') === 'active',
      lifeStatus: st.lifeStatus ?? 'active',
      departed: st.departed === true,
      score,
      trust: relVec.trust,
      relationBand: relationBand(score),
      bondTier: tier,
      bondLabel: TIER_LABELS[tier],
      npcAge: npcAgeProfileOf(w, id, def?.realm ?? 0),
      ...(def && describeLivingNpc(w, id, def, p) ? { livingState: describeLivingNpc(w, id, def, p)! } : {}),
      ...(dossier ? {
        dossier: {
          appearance: dossier.appearance,
          speechStyle: dossier.speechStyle,
          backstory: dossier.backstory,
          obsession: dossier.obsession,
          source: dossier.source
        }
      } : {}),
      history: historyMap.get(id) ?? []
    });
  }
  return out.sort((a, b) => Math.abs(b.score) - Math.abs(a.score) || a.npcId.localeCompare(b.npcId));
}
