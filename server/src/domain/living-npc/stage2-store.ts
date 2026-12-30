/**
 * 活世界二期生态状态的唯一序列化与惰性读写口（`world_meta['living_npc_stage2']`）。
 *
 * 零 DDL 迁移、严格校验坏数据、有界上限防止长程膨胀：
 * - `conflicts`：最多保留最近 16 条（含进行中与近期已结案）；
 * - `successions`：最多保留最近 24 条衣钵传承史；
 * - `bounties`：最多保留最近 16 条悬赏单。
 */
import type { WorldState } from '../types.ts';
import { markMetaChanged } from '../persistence-change.ts';
import type {
  LivingNpcStage2State,
  NpcConflictRecord,
  NpcCraftBounty,
  NpcSuccessionRecord
} from './contracts.ts';

export const LIVING_NPC_STAGE2_META_KEY = 'living_npc_stage2';
export const MAX_STORED_CONFLICTS = 16;
export const MAX_STORED_SUCCESSIONS = 24;
export const MAX_STORED_BOUNTIES = 16;

function emptyStage2(): LivingNpcStage2State {
  return { conflicts: [], successions: [], bounties: [] };
}

export function stage2StateOf(world: WorldState): LivingNpcStage2State {
  return world.livingNpcStage2 ?? emptyStage2();
}

export function ensureStage2State(world: WorldState): LivingNpcStage2State {
  if (!world.livingNpcStage2) {
    world.livingNpcStage2 = emptyStage2();
  }
  return world.livingNpcStage2;
}

export function touchStage2State(world: WorldState): LivingNpcStage2State {
  const st = ensureStage2State(world);
  if (st.conflicts.length > MAX_STORED_CONFLICTS) {
    st.conflicts = st.conflicts.slice(-MAX_STORED_CONFLICTS);
  }
  if (st.successions.length > MAX_STORED_SUCCESSIONS) {
    st.successions = st.successions.slice(-MAX_STORED_SUCCESSIONS);
  }
  if (st.bounties.length > MAX_STORED_BOUNTIES) {
    st.bounties = st.bounties.slice(-MAX_STORED_BOUNTIES);
  }
  markMetaChanged(world, 'livingNpcStage2');
  return st;
}

function asInt(v: unknown, fallback = 0): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.trunc(v) : fallback;
}

function asStr(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

export function parseLivingNpcStage2(raw: string | undefined): LivingNpcStage2State | undefined {
  if (!raw) return undefined;
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return undefined; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
  const o = parsed as Record<string, unknown>;

  const conflicts: NpcConflictRecord[] = [];
  if (Array.isArray(o.conflicts)) {
    for (const item of o.conflicts) {
      if (!item || typeof item !== 'object') continue;
      const r = item as Record<string, unknown>;
      const id = asStr(r.id), npcA = asStr(r.npcA), npcB = asStr(r.npcB), loc = asStr(r.loc), summary = asStr(r.summary);
      if (!id || !npcA || !npcB || !loc || !summary) continue;
      const kind = r.kind === 'feud' || r.kind === 'price_clash' || r.kind === 'turf_dispute' ? r.kind : 'feud';
      const status = r.status === 'open' || r.status === 'mediated' || r.status === 'sided_a' || r.status === 'sided_b' || r.status === 'expired'
        ? r.status : 'expired';
      conflicts.push({
        id, npcA, npcB, loc, kind, summary, status,
        createdDay: asInt(r.createdDay, 1),
        createdTick: asInt(r.createdTick, 0),
        expiresDay: asInt(r.expiresDay, 1),
        ...(asStr(r.resolvedByPlayerId) ? { resolvedByPlayerId: asStr(r.resolvedByPlayerId) } : {}),
        ...(typeof r.resolvedDay === 'number' ? { resolvedDay: asInt(r.resolvedDay, 1) } : {})
      });
    }
  }

  const successions: NpcSuccessionRecord[] = [];
  if (Array.isArray(o.successions)) {
    for (const item of o.successions) {
      if (!item || typeof item !== 'object') continue;
      const r = item as Record<string, unknown>;
      const id = asStr(r.id), fromNpcId = asStr(r.fromNpcId), heirNpcId = asStr(r.heirNpcId);
      if (!id || !fromNpcId || !heirNpcId) continue;
      const cause = r.cause === 'dead' || r.cause === 'departed' ? r.cause : 'departed';
      const heirloomItems = Array.isArray(r.heirloomItems)
        ? r.heirloomItems.filter((x): x is string => typeof x === 'string' && x.trim() !== '').slice(0, 4)
        : [];
      successions.push({
        id,
        fromNpcId,
        fromNpcName: asStr(r.fromNpcName) || fromNpcId,
        cause,
        heirNpcId,
        heirNpcName: asStr(r.heirNpcName) || heirNpcId,
        loc: asStr(r.loc) || 'zhenzhong',
        heirloomItems,
        legacyGoal: asStr(r.legacyGoal),
        day: asInt(r.day, 1),
        tick: asInt(r.tick, 0)
      });
    }
  }

  const bounties: NpcCraftBounty[] = [];
  if (Array.isArray(o.bounties)) {
    for (const item of o.bounties) {
      if (!item || typeof item !== 'object') continue;
      const r = item as Record<string, unknown>;
      const id = asStr(r.id), npcId = asStr(r.npcId), loc = asStr(r.loc), itemName = asStr(r.itemName);
      if (!id || !npcId || !loc || !itemName) continue;
      const status = r.status === 'open' || r.status === 'fulfilled' || r.status === 'expired' ? r.status : 'expired';
      bounties.push({
        id, npcId, loc, itemName,
        count: Math.max(1, Math.min(5, asInt(r.count, 1))),
        rewardStones: Math.max(1, Math.min(500, asInt(r.rewardStones, 15))),
        reason: asStr(r.reason) || '铺面急需此物',
        status,
        createdDay: asInt(r.createdDay, 1),
        expiresDay: asInt(r.expiresDay, 1),
        ...(asStr(r.fulfilledByPlayerId) ? { fulfilledByPlayerId: asStr(r.fulfilledByPlayerId) } : {}),
        ...(typeof r.fulfilledDay === 'number' ? { fulfilledDay: asInt(r.fulfilledDay, 1) } : {})
      });
    }
  }

  if (!conflicts.length && !successions.length && !bounties.length) return undefined;
  return {
    conflicts: conflicts.slice(-MAX_STORED_CONFLICTS),
    successions: successions.slice(-MAX_STORED_SUCCESSIONS),
    bounties: bounties.slice(-MAX_STORED_BOUNTIES)
  };
}

export function serializeLivingNpcStage2(st: LivingNpcStage2State | undefined): string {
  if (!st || (!st.conflicts.length && !st.successions.length && !st.bounties.length)) return '';
  return JSON.stringify(st);
}
