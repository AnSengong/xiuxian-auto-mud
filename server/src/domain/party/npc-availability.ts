/**
 * TEAM-01-B · NPC 参战资格（把真实的世界事实抄成 `NpcPartyFacts`）与占用（谁把谁占着、到期怎么还）。
 * 两部分都不写世界、不写库、不碰时钟（时间由调用方注入），所以本身不让游戏里多出任何东西；持久化与事务归 TEAM-01-C。
 *
 * 资格：`npcPartyFactsOf` 只**读**世界里本来就有的判断——睡没睡（`isAsleep`）、夜里是不是该回去了（`headingHome`）、是不是正被带着走（`isEscorted`，
 *   P0 同行与护送用的是同一套记账，所以被带着走的 NPC 一律拒绝，绝不借 P0 的许可）、当值忙碌度（`dutyOf`）、是否固定岗位 / 档位 / 过客（`npcDefOf`）、
 *   是否已离开、是否与邀请人同地——再加上占用表里有没有人占着他。判不判由契约里的 `npcPartyRefusal` 决定，这里不重复写规则。
 *
 * 占用：一个 NPC 同一时刻只能被一支队伍占用。令牌的 `instanceId` 字段在这里存的是**占用者 = 队伍 id**（队伍存续期间不变，副本期限由 TEAM-01-F 用 `renewOccupancy` 续）。
 *   · 令牌**一直算占着**，直到被显式释放或被 `expireOccupancies` 清走并给出回执——过期了还没清的令牌仍然挡着别的队伍，
 *     否则队伍名单里还留着他、别的队伍又拉走他，就成了双重占用；
 *   · 释放的时机：队伍散伙 / 遣散 / 离队致散伙 / 副本结束（exit_instance）/ 占用到期（npc_released）——规则命令的 effects.releaseNpcIds 就是要释放的名单；
 *   · 副本进行中的队伍，其 NPC 的令牌不被 `expireOccupancies` 清走（副本自己的期限与 exit_instance 说了算），避免把队伍拆到两人以下。
 */
import type { WorldState } from '../types.ts';
import { isEscorted } from '../escort.ts';
import { headingHome, isAsleep } from '../npc-schedule.ts';
import { npcDefOf } from '../npc-registry.ts';
import { dutyOf } from '../social.ts';
import type { NpcPartyFacts, OccupancyToken } from './contracts.ts';
import type { PartyBook } from './rules.ts';
import { partyNpcRoleFor } from '../data/party-npcs.ts';

/** 默认占用时长：2 小时（覆盖组队 + 一趟副本；真正的副本期限由 TEAM-01-F 续期，续的是令牌不是名单） */
export const OCCUPANCY_TTL_MS = 2 * 60 * 60 * 1000;

/** 键 = NPC id；值 = 令牌 */
export type OccupancyTable = Readonly<Record<string, OccupancyToken>>;
export interface OccupancyReceipt { readonly npcId: string; readonly partyId: string; readonly expiredAt: number; readonly reason: 'timeout' }

const holderKeyOf = (npcId: string): string => 'npc:' + npcId;
const tokenOf = (t: OccupancyTable, npcId: string): OccupancyToken | undefined => (Object.hasOwn(t, npcId) ? t[npcId] : undefined);
const without = (t: OccupancyTable, ids: ReadonlySet<string>): OccupancyTable => Object.fromEntries(Object.entries(t).filter(([k]) => !ids.has(k)));

/** 谁占着他（含已过期但还没清走的令牌——它们仍然挡着别人） */
export const occupantOf = (t: OccupancyTable, npcId: string): string | undefined => tokenOf(t, npcId)?.instanceId;

export type AcquireResult = { readonly ok: true; readonly table: OccupancyTable } | { readonly ok: false; readonly reason: 'occupied'; readonly by: string };
/** 同一支队伍重复占用是幂等的（令牌一个字不变）；被别的队伍占着就拒绝 */
export function acquireOccupancy(t: OccupancyTable, npcId: string, partyId: string, now: number, ttl: number = OCCUPANCY_TTL_MS): AcquireResult {
  const cur = tokenOf(t, npcId);
  if (cur) return cur.instanceId === partyId ? { ok: true, table: t } : { ok: false, reason: 'occupied', by: cur.instanceId };
  return { ok: true, table: { ...t, [npcId]: { holderKey: holderKeyOf(npcId), instanceId: partyId, acquiredAt: now, expiresAt: now + ttl } } };
}

/** 释放名单里的 NPC；给了 partyId 就只释放这支队伍占着的（不会误放别人的）。返回实际释放了谁 */
export function releaseOccupancy(t: OccupancyTable, npcIds: readonly string[], partyId?: string): { readonly table: OccupancyTable; readonly released: readonly string[] } {
  const hit = npcIds.filter((id, i) => npcIds.indexOf(id) === i && tokenOf(t, id) !== undefined && (partyId === undefined || tokenOf(t, id)!.instanceId === partyId));
  return hit.length ? { table: without(t, new Set(hit)), released: hit } : { table: t, released: [] };
}
export const releaseParty = (t: OccupancyTable, partyId: string): { readonly table: OccupancyTable; readonly released: readonly string[] } =>
  releaseOccupancy(t, Object.entries(t).filter(([, tok]) => tok.instanceId === partyId).map(([id]) => id).sort(), partyId);

/** 续期：把这支队伍所有令牌的到期时刻推到 expiresAt（只延不缩） */
export function renewOccupancy(t: OccupancyTable, partyId: string, expiresAt: number): OccupancyTable {
  let changed = false;
  const next = Object.fromEntries(Object.entries(t).map(([id, tok]) => {
    if (tok.instanceId !== partyId || tok.expiresAt >= expiresAt) return [id, tok];
    changed = true; return [id, { ...tok, expiresAt }];
  }));
  return changed ? next : t;
}

/**
 * 清走到期的令牌，每个都给出一张回执（"到期必须有回执"）。`keepPartyIds` 里的队伍（正在副本中的）不清。
 * 调用方必须在同一个事务里对每张回执对应的队伍执行 `npc_released`，否则名单里留着一个没有占用的 NPC。
 */
export function expireOccupancies(t: OccupancyTable, now: number, keepPartyIds: readonly string[] = []): { readonly table: OccupancyTable; readonly receipts: readonly OccupancyReceipt[] } {
  const keep = new Set(keepPartyIds);
  const due = Object.entries(t).filter(([, tok]) => now >= tok.expiresAt && !keep.has(tok.instanceId)).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  if (!due.length) return { table: t, receipts: [] };
  return { table: without(t, new Set(due.map(([id]) => id))), receipts: due.map(([id, tok]) => ({ npcId: id, partyId: tok.instanceId, expiredAt: tok.expiresAt, reason: 'timeout' as const })) };
}

/**
 * 让占用表与一本队伍账对齐：账里的每个 NPC 成员都有这支队伍的令牌，这支队伍占着但不在名单里的令牌释放，散伙的队伍全部释放。
 * 幂等。名单里的 NPC 若已被别的队伍占着，不抢——列在 `conflicts` 里，调用方应对该队伍执行 `npc_released`。
 */
export function reconcileOccupancy(t: OccupancyTable, book: PartyBook, now: number, ttl: number = OCCUPANCY_TTL_MS): { readonly table: OccupancyTable; readonly conflicts: readonly string[]; readonly released: readonly string[] } {
  const p = book.party;
  const want = p.status === 'disbanded' ? [] : p.members.filter((m) => m.kind === 'npc').map((m) => m.id);
  let table = t; const conflicts: string[] = [];
  for (const id of want) {
    const r = acquireOccupancy(table, id, p.id, now, ttl);
    if (r.ok) table = r.table; else conflicts.push(id);
  }
  const stale = Object.entries(table).filter(([id, tok]) => tok.instanceId === p.id && !want.includes(id)).map(([id]) => id).sort();
  const rel = releaseOccupancy(table, stale, p.id);
  return { table: rel.table, conflicts, released: rel.released };
}

export type OccupancyViolation = 'key_mismatch' | 'bad_party' | 'bad_times';
export function occupancyViolations(t: OccupancyTable): OccupancyViolation[] {
  const out = new Set<OccupancyViolation>();
  for (const [id, tok] of Object.entries(t)) {
    if (tok.holderKey !== holderKeyOf(id)) out.add('key_mismatch');
    if (typeof tok.instanceId !== 'string' || !tok.instanceId || tok.instanceId.length > 64) out.add('bad_party');
    if (!Number.isSafeInteger(tok.acquiredAt) || !Number.isSafeInteger(tok.expiresAt) || tok.expiresAt <= tok.acquiredAt) out.add('bad_times');
  }
  return [...out].sort();
}

/* ───────────── 资格：把世界事实抄成 NpcPartyFacts ───────────── */

export interface NpcFactsContext {
  /** 邀请人此刻所在的地点 */
  readonly inviterLoc: string;
  readonly occupancy: OccupancyTable;
  /** 发出邀请的队伍；被它自己占着的 NPC 不算"被别的队伍占着" */
  readonly partyId?: string;
  /** 这支队伍现有的成员 id（用来判 alreadyInThisParty） */
  readonly partyNpcIds?: readonly string[];
}

/** 只读世界；NPC 在世界里不存在 ⇒ 视为已离开、不在场（一律会被拒绝） */
export function npcPartyFactsOf(w: WorldState, npcId: string, ctx: NpcFactsContext): NpcPartyFacts {
  const def = npcDefOf(w, npcId), st = w.npc[npcId];
  const holder = occupantOf(ctx.occupancy, npcId);
  const occupiedBy = holder !== undefined && holder !== ctx.partyId ? holder : undefined;
  const resolvedRole = partyNpcRoleFor(npcId, def);
  const base = {
    listed: resolvedRole !== undefined,
    ...(resolvedRole ? { resolvedRole } : {}),
    alreadyInThisParty: !!ctx.partyNpcIds?.includes(npcId),
    ...(occupiedBy === undefined ? {} : { occupiedBy })
  };
  // 世界里没有这个人：只当"他不在了"，别让档位这一项抢先拒绝（档位取个中性值，说明里读起来是"他不在此地"而不是"他不是能随队的人"）
  if (!def || !st) return { ...base, present: false, anchored: false, tier: 1, transient: false, departed: true, asleep: false, headingHome: false, escorted: false, dutyBusy: 0 };
  return {
    ...base,
    present: !st.departed && st.loc === ctx.inviterLoc,
    anchored: def.anchored === true,
    tier: def.tier as 0 | 1 | 2 | 3,
    transient: def.persistence === 'transient',
    departed: !!st.departed,
    asleep: isAsleep(w, npcId),
    headingHome: headingHome(w, npcId),
    escorted: isEscorted(w, npcId),
    dutyBusy: dutyOf(w, npcId).busy
  };
}
