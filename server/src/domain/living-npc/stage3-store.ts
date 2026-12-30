/**
 * 活世界三期生态状态的唯一序列化与惰性读写口（`world_meta['living_npc_stage3']`）。
 *
 * 零 DDL 迁移、严格校验坏数据、有界上限防止长程膨胀：
 * - `gatherings`：最多保留最近 8 场雅集/集市/义诊记录；
 * - `lineages`：最多保留最近 12 条 NPC 师徒传承记录；
 * - `rumors`：最多保留最近 16 条公开市井风闻包。
 */
import type { WorldState } from '../types.ts';
import { markMetaChanged } from '../persistence-change.ts';
import type {
  LivingNpcStage3State,
  NpcFactionOpRecord,
  NpcGatheringRecord,
  NpcLineageRecord,
  NpcRumorPacket,
  NpcTroupeRecord
} from './contracts.ts';

export const LIVING_NPC_STAGE3_META_KEY = 'living_npc_stage3';
export const MAX_STORED_GATHERINGS = 8;
export const MAX_STORED_LINEAGES = 12;
export const MAX_STORED_RUMORS = 16;
export const MAX_STORED_TROUPES = 8;
export const MAX_STORED_FACTION_OPS = 8;

function emptyStage3(): LivingNpcStage3State {
  return { gatherings: [], lineages: [], rumors: [], troupes: [], factionOps: [] };
}

export function stage3StateOf(world: WorldState): LivingNpcStage3State {
  const st = world.livingNpcStage3;
  if (!st) return emptyStage3();
  return {
    gatherings: st.gatherings,
    lineages: st.lineages,
    rumors: st.rumors,
    troupes: st.troupes ?? [],
    factionOps: st.factionOps ?? []
  };
}

export function ensureStage3State(world: WorldState): LivingNpcStage3State {
  if (!world.livingNpcStage3) {
    world.livingNpcStage3 = emptyStage3();
  } else {
    if (!world.livingNpcStage3.troupes) world.livingNpcStage3.troupes = [];
    if (!world.livingNpcStage3.factionOps) world.livingNpcStage3.factionOps = [];
  }
  return world.livingNpcStage3;
}

export function touchStage3State(world: WorldState): LivingNpcStage3State {
  const st = ensureStage3State(world);
  if (st.gatherings.length > MAX_STORED_GATHERINGS) {
    st.gatherings = st.gatherings.slice(-MAX_STORED_GATHERINGS);
  }
  if (st.lineages.length > MAX_STORED_LINEAGES) {
    st.lineages = st.lineages.slice(-MAX_STORED_LINEAGES);
  }
  if (st.rumors.length > MAX_STORED_RUMORS) {
    st.rumors = st.rumors.slice(-MAX_STORED_RUMORS);
  }
  if (st.troupes && st.troupes.length > MAX_STORED_TROUPES) {
    st.troupes = st.troupes.slice(-MAX_STORED_TROUPES);
  }
  if (st.factionOps && st.factionOps.length > MAX_STORED_FACTION_OPS) {
    st.factionOps = st.factionOps.slice(-MAX_STORED_FACTION_OPS);
  }
  markMetaChanged(world, 'livingNpcStage3');
  return st;
}

function asInt(v: unknown, fallback = 0): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.trunc(v) : fallback;
}

function asStr(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

function asStrList(v: unknown, max: number): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const item of v) {
    const s = asStr(item);
    if (s && !out.includes(s)) out.push(s);
    if (out.length >= max) break;
  }
  return out;
}

export function parseLivingNpcStage3(raw: string | undefined): LivingNpcStage3State | undefined {
  if (!raw) return undefined;
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return undefined; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
  const o = parsed as Record<string, unknown>;

  const gatherings: NpcGatheringRecord[] = [];
  if (Array.isArray(o.gatherings)) {
    for (const item of o.gatherings) {
      if (!item || typeof item !== 'object') continue;
      const r = item as Record<string, unknown>;
      const id = asStr(r.id), title = asStr(r.title), loc = asStr(r.loc), hostNpcId = asStr(r.hostNpcId);
      if (!id || !title || !loc || !hostNpcId) continue;
      const kind = r.kind === 'market_fair' || r.kind === 'tea_salon' || r.kind === 'medicine_clinic'
        ? r.kind : 'market_fair';
      const status = r.status === 'open' || r.status === 'ended' ? r.status : 'ended';
      gatherings.push({
        id,
        kind,
        title,
        loc,
        hostNpcId,
        summary: asStr(r.summary) || `${title}正在此间举行。`,
        status,
        startDay: asInt(r.startDay, 1),
        endDay: asInt(r.endDay, 1),
        attendeeNpcIds: asStrList(r.attendeeNpcIds, 16),
        attendedPlayerIds: asStrList(r.attendedPlayerIds, 64)
      });
    }
  }

  const lineages: NpcLineageRecord[] = [];
  if (Array.isArray(o.lineages)) {
    for (const item of o.lineages) {
      if (!item || typeof item !== 'object') continue;
      const r = item as Record<string, unknown>;
      const id = asStr(r.id), masterNpcId = asStr(r.masterNpcId), apprenticeNpcId = asStr(r.apprenticeNpcId);
      if (!id || !masterNpcId || !apprenticeNpcId) continue;
      const discipline = r.discipline === 'alchemy' || r.discipline === 'forge' || r.discipline === 'talisman'
        || r.discipline === 'cultivation' || r.discipline === 'martial'
        ? r.discipline : 'cultivation';
      lineages.push({
        id,
        masterNpcId,
        masterName: asStr(r.masterName) || masterNpcId,
        apprenticeNpcId,
        apprenticeName: asStr(r.apprenticeName) || apprenticeNpcId,
        discipline,
        loc: asStr(r.loc) || 'zhenzhong',
        day: asInt(r.day, 1),
        active: r.active !== false
      });
    }
  }

  const rumors: NpcRumorPacket[] = [];
  if (Array.isArray(o.rumors)) {
    for (const item of o.rumors) {
      if (!item || typeof item !== 'object') continue;
      const r = item as Record<string, unknown>;
      const id = asStr(r.id), loc = asStr(r.loc), text = asStr(r.text), subjectNpcId = asStr(r.subjectNpcId);
      if (!id || !loc || !text || !subjectNpcId) continue;
      const kind = r.kind === 'conflict' || r.kind === 'bounty' || r.kind === 'gathering'
        || r.kind === 'succession' || r.kind === 'lineage' || r.kind === 'breakthrough'
        || r.kind === 'troupe' || r.kind === 'faction'
        ? r.kind : 'gathering';
      rumors.push({
        id,
        kind,
        loc,
        text,
        subjectNpcId,
        day: asInt(r.day, 1),
        expiresDay: asInt(r.expiresDay, 1),
        knownByNpcIds: asStrList(r.knownByNpcIds, 20)
      });
    }
  }

  const troupes: NpcTroupeRecord[] = [];
  if (Array.isArray(o.troupes)) {
    for (const item of o.troupes) {
      if (!item || typeof item !== 'object') continue;
      const r = item as Record<string, unknown>;
      const id = asStr(r.id), title = asStr(r.title), leaderNpcId = asStr(r.leaderNpcId), currentLoc = asStr(r.currentLoc);
      const route = asStrList(r.route, 8);
      if (!id || !title || !leaderNpcId || !currentLoc || !route.length) continue;
      const kind = r.kind === 'caravan' || r.kind === 'herb_hunt' || r.kind === 'patrol' || r.kind === 'pilgrimage'
        ? r.kind : 'caravan';
      const status = r.status === 'active' || r.status === 'completed' || r.status === 'disbanded' ? r.status : 'disbanded';
      const members = asStrList(r.memberNpcIds, 4);
      if (!members.includes(leaderNpcId)) members.unshift(leaderNpcId);
      troupes.push({
        id,
        kind,
        title,
        leaderNpcId,
        memberNpcIds: members,
        route,
        routeIdx: Math.max(0, Math.min(route.length - 1, asInt(r.routeIdx, 0))),
        currentLoc,
        status,
        createdDay: asInt(r.createdDay, 1),
        expiresDay: asInt(r.expiresDay, 1),
        assistedPlayerIds: asStrList(r.assistedPlayerIds, 64)
      });
    }
  }

  const factionOps: NpcFactionOpRecord[] = [];
  if (Array.isArray(o.factionOps)) {
    for (const item of o.factionOps) {
      if (!item || typeof item !== 'object') continue;
      const r = item as Record<string, unknown>;
      const id = asStr(r.id), factionId = asStr(r.factionId), targetFactionId = asStr(r.targetFactionId);
      const envoyNpcId = asStr(r.envoyNpcId), loc = asStr(r.loc), title = asStr(r.title), summary = asStr(r.summary);
      if (!id || !factionId || !targetFactionId || !envoyNpcId || !loc || !title || !summary) continue;
      const kind = r.kind === 'escort_pact' || r.kind === 'bandit_raid' || r.kind === 'market_accord' || r.kind === 'sect_patrol'
        ? r.kind : 'escort_pact';
      const status = r.status === 'open' || r.status === 'supported' || r.status === 'brokered'
        || r.status === 'opposed' || r.status === 'expired'
        ? r.status : 'expired';
      factionOps.push({
        id,
        kind,
        factionId,
        factionName: asStr(r.factionName) || factionId,
        targetFactionId,
        targetFactionName: asStr(r.targetFactionName) || targetFactionId,
        envoyNpcId,
        loc,
        title,
        summary,
        status,
        createdDay: asInt(r.createdDay, 1),
        expiresDay: asInt(r.expiresDay, 1),
        ...(asStr(r.resolvedByPlayerId) ? { resolvedByPlayerId: asStr(r.resolvedByPlayerId) } : {}),
        ...(typeof r.resolvedDay === 'number' ? { resolvedDay: asInt(r.resolvedDay, 1) } : {})
      });
    }
  }

  if (!gatherings.length && !lineages.length && !rumors.length && !troupes.length && !factionOps.length) return undefined;
  return {
    gatherings: gatherings.slice(-MAX_STORED_GATHERINGS),
    lineages: lineages.slice(-MAX_STORED_LINEAGES),
    rumors: rumors.slice(-MAX_STORED_RUMORS),
    ...(troupes.length ? { troupes: troupes.slice(-MAX_STORED_TROUPES) } : {}),
    ...(factionOps.length ? { factionOps: factionOps.slice(-MAX_STORED_FACTION_OPS) } : {})
  };
}

export function serializeLivingNpcStage3(st: LivingNpcStage3State | undefined): string {
  if (!st || (!st.gatherings.length && !st.lineages.length && !st.rumors.length && !(st.troupes?.length) && !(st.factionOps?.length))) return '';
  return JSON.stringify(st);
}
