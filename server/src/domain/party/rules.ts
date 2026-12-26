/**
 * TEAM-01-A · 队伍的邀请与成员状态规则：一台**闭集**的状态机（组建→就绪→副本中→暂停→散伙），全是纯函数。
 * 不读世界、不写库、不碰时钟（时间与在线状态都由调用方注入），所以它本身不让游戏里多出任何队伍；契约在 `contracts.ts`，NPC 名单在 `data/party-npcs.ts`。
 * NPC 的世界事实（在不在场、睡没睡、是否被护送）由运行时抄成 `NpcPartyFacts` 传进来（TEAM-01-B 接线），NPC 占用令牌也归 TEAM-01-B。
 *
 * 用户已定（2026-10-23，"按推荐"）：
 *   · 队长离线：副本中立刻暂停；离线满 10 分钟，把队长交给在线的、入队最早的真人；真人全部离线满 30 分钟（与战斗闲置自动结束同一口径）就散伙并释放 NPC。
 *   · 奖励分配（TEAM-01-F 执行）：各人按自己的贡献单独领，不共享战利品；NPC 不领真人的个人奖励；每个副本实例每人只发一次。这里只记录谁中途离队（`departures`），供 F 判定放弃资格。
 *
 * 几条在这里钉死的规则：
 *   · 只有队长能邀请 / 撤销 / 遣散 NPC / 散伙 / 进副本；非本人不能代接受，重复请求不重复入队（邀请的状态是唯一幂等依据，队长的操作再带 revision 防并发）。
 *   · 成员 + 有效邀请 ≤ 4；一名玩家同一时刻只能在一支队伍里；同意只认 `player_accept` / `npc_rule_accept`，P0 约定 / 护送 / 聊天里的"好" / AI 回复一律不算。
 *   · 副本进行中（in_instance / paused）名单锁定：不能邀请、不能接受、不能遣散 NPC、不能散伙；真人可以离队（记入 departures），
 *     但离队后队里至少还要有两个人、其中至少一个真人，队长离队还须有另一名真人接手——否则拒绝（要走 exit_instance 结束副本）。
 *   · NPC 是"这一趟"请来的（TEAM-01-B）：副本结束（exit_instance，通关 / 失败 / 中止 / 超时都走它）就把随队 NPC 放回去并释放占用，下一趟重新显式邀请；
 *     占用到期或 NPC 不再可用时由系统命令 npc_released 请他出队（副本进行中不处理，由副本自己的期限决定）。
 *   · 开关关闭只禁新建 / 新邀请 / 新接受 / 进副本；离队、拒绝、撤销、散伙、过期清理永远可用，所以关掉之后没人被困在队伍里。
 */
import { PARTY_MAX_MEMBERS, PARTY_MAX_NPC_MEMBERS, PARTY_MIN_MEMBERS, consentRefusal, memberKey, npcPartyRefusal, partyViolations } from './contracts.ts';
import type { NpcPartyFacts, NpcPartyRefusal, Party, PartyInvite, PartyMember, PartyStatus } from './contracts.ts';
import { partyNpcRoleOf } from '../data/party-npcs.ts';

/** 队长离线多久后把队长交出去 / 真人全部离线多久后散伙 / 一份邀请有效多久 */
export const LEADER_PAUSE_MS = 10 * 60 * 1000;
export const PARTY_IDLE_DISBAND_MS = 30 * 60 * 1000;
export const INVITE_TTL_MS = 10 * 60 * 1000;

export type DisbandReason = 'leader_disbanded' | 'no_human' | 'idle';
export interface Departure { readonly key: string; readonly at: number; readonly reason: 'left' | 'dismissed'; readonly inInstance: boolean }
/** 一支队伍需要持久的全部规则状态 */
export interface PartyBook {
  readonly party: Party;
  readonly invites: readonly PartyInvite[];
  /** 真人成员 id → 离线起点；没有这个键 = 在线 */
  readonly offlineSince: Readonly<Record<string, number>>;
  /** 副本期间离队 / 被遣散的成员（TEAM-01-F 据此判放弃奖励资格）；exit_instance 时清空 */
  readonly departures: readonly Departure[];
  readonly disbandReason?: DisbandReason;
}

/* ───────────── 命令与结果 ───────────── */

export type PartyCommand =
  | { readonly type: 'invite'; readonly actor: string; readonly inviteId: string; readonly target: { readonly kind: 'player' | 'npc'; readonly id: string }; readonly now: number; readonly expectedRevision: number;
      /** 邀请真人：对方此刻已在另一支队伍则填那支队伍的 id */
      readonly targetOtherPartyId?: string;
      /** 邀请 NPC：运行时抄来的世界事实 */
      readonly facts?: NpcPartyFacts; readonly role?: string }
  | { readonly type: 'accept'; readonly actor: string; readonly inviteId: string; readonly now: number; readonly source?: string; readonly actorOtherPartyId?: string }
  | { readonly type: 'decline'; readonly actor: string; readonly inviteId: string; readonly now: number }
  | { readonly type: 'revoke'; readonly actor: string; readonly inviteId: string; readonly now: number; readonly expectedRevision: number }
  | { readonly type: 'leave'; readonly actor: string; readonly now: number }
  | { readonly type: 'dismiss'; readonly actor: string; readonly npcId: string; readonly now: number; readonly expectedRevision: number }
  | { readonly type: 'disband'; readonly actor: string; readonly now: number; readonly expectedRevision: number }
  | { readonly type: 'presence'; readonly playerId: string; readonly online: boolean; readonly now: number }
  | { readonly type: 'sweep'; readonly now: number }
  | { readonly type: 'enter_instance'; readonly actor: string; readonly instanceId: string; readonly now: number; readonly expectedRevision: number }
  | { readonly type: 'exit_instance'; readonly instanceId: string; readonly now: number }
  /** 系统命令（TEAM-01-B）：NPC 的占用到期 / 他不再可用，把他请出队伍并释放 */
  | { readonly type: 'npc_released'; readonly npcId: string; readonly reason: 'timeout' | 'unavailable'; readonly now: number };

export type PartyRefusal =
  | 'switch_off' | 'stale_revision' | 'bad_request' | 'disbanded' | 'not_member' | 'not_leader' | 'already_member' | 'in_other_party' | 'party_full'
  | 'duplicate_invite' | 'cannot_invite_self' | 'invite_not_found' | 'invite_not_pending' | 'invite_expired' | 'wrong_actor' | 'wrong_scope' | 'forbidden_source' | 'wrong_source'
  | 'roster_locked' | 'in_instance' | 'last_human_in_instance' | 'party_too_small_in_instance' | 'not_in_instance' | 'bad_instance' | 'not_ready' | 'role_mismatch' | `npc_${NpcPartyRefusal}`;

export type NoticeKind =
  | 'invited' | 'invite_declined' | 'invite_revoked' | 'invite_expired' | 'joined' | 'npc_joined' | 'left' | 'npc_dismissed' | 'leader_changed'
  | 'paused' | 'resumed' | 'disbanded_by_leader' | 'disbanded_no_human' | 'disbanded_idle' | 'instance_entered' | 'instance_exited' | 'npc_left';
/** 规则只产出"该通知谁、通知什么"；名字由调用方在渲染时填（`noticeText`） */
export interface PartyNotice { readonly to: string; readonly kind: NoticeKind; readonly subject?: string }
export interface PartyEffects { readonly releaseNpcIds: readonly string[]; readonly abortInstanceId?: string }
export type PartyResult =
  | { readonly ok: true; readonly book: PartyBook; readonly notices: readonly PartyNotice[]; readonly effects: PartyEffects }
  | { readonly ok: false; readonly reason: PartyRefusal };

/* ───────────── 小工具 ───────────── */

const isId = (x: unknown): x is string => typeof x === 'string' && x.length > 0 && x.length <= 64;
const NO_EFFECTS: PartyEffects = Object.freeze({ releaseNpcIds: Object.freeze([]) });
const refuse = (reason: PartyRefusal): PartyResult => ({ ok: false, reason });
const done = (book: PartyBook, notices: readonly PartyNotice[] = [], effects: PartyEffects = NO_EFFECTS): PartyResult => ({ ok: true, book, notices, effects });
const humansOf = (p: Party): PartyMember[] => p.members.filter((m) => m.kind === 'player');
const npcsOf = (p: Party): PartyMember[] => p.members.filter((m) => m.kind === 'npc');
const isLocked = (p: Party): boolean => p.status === 'in_instance' || p.status === 'paused';
const activeInvites = (b: PartyBook, now: number): PartyInvite[] => b.invites.filter((i) => i.consent === 'pending' && now < i.expiresAt);
const toHumans = (p: Party, kind: NoticeKind, subject?: string, except?: string): PartyNotice[] =>
  humansOf(p).filter((m) => m.id !== except).map((m) => ({ to: m.id, kind, ...(subject === undefined ? {} : { subject }) }));
const revokePending = (invites: readonly PartyInvite[]): PartyInvite[] => invites.map((i) => (i.consent === 'pending' ? { ...i, consent: 'revoked' as const } : i));
/** 没有进副本的队伍：两人及以上就绪，否则组建中；进了副本的队伍状态由 enter / presence / exit 决定 */
const restingStatus = (members: readonly PartyMember[]): PartyStatus => (members.length >= PARTY_MIN_MEMBERS ? 'ready' : 'forming');
/** 入队最早的在线真人优先；`requireOnline` 为真时没有在线的就没有继任者 */
function successor(p: Party, offline: Readonly<Record<string, number>>, excludeId: string, requireOnline: boolean): PartyMember | undefined {
  const pool = humansOf(p).filter((m) => m.id !== excludeId && (!requireOnline || offline[m.id] === undefined));
  const online = pool.filter((m) => offline[m.id] === undefined), use = online.length ? online : pool;
  return [...use].sort((a, b) => a.joinedAt - b.joinedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))[0];
}
function next(b: PartyBook, patch: Partial<Party>, rest: Partial<Omit<PartyBook, 'party'>> = {}): PartyBook {
  return { ...b, ...rest, party: { ...b.party, ...patch, revision: b.party.revision + 1 } };
}
function disbandBook(b: PartyBook, reason: DisbandReason): { book: PartyBook; effects: PartyEffects } {
  const p = b.party, { instanceId: _i, ...rest } = p; void _i;
  const book: PartyBook = { ...b, party: { ...rest, status: 'disbanded', revision: p.revision + 1 }, invites: revokePending(b.invites), disbandReason: reason };
  return { book, effects: { releaseNpcIds: npcsOf(p).map((m) => m.id), ...(p.instanceId === undefined ? {} : { abortInstanceId: p.instanceId }) } };
}
const disbandNotice = (reason: DisbandReason): NoticeKind => (reason === 'leader_disbanded' ? 'disbanded_by_leader' : reason === 'no_human' ? 'disbanded_no_human' : 'disbanded_idle');

/* ───────────── 建队 ───────────── */

export function createParty(i: { readonly partyId: string; readonly leaderPlayerId: string; readonly now: number; readonly leaderOtherPartyId?: string }, ctx: { readonly switchOn: boolean }): PartyResult {
  if (!ctx.switchOn) return refuse('switch_off');
  if (!isId(i.partyId) || !isId(i.leaderPlayerId) || !Number.isSafeInteger(i.now)) return refuse('bad_request');
  if (i.leaderOtherPartyId !== undefined) return refuse('in_other_party');
  const party: Party = { id: i.partyId, leaderPlayerId: i.leaderPlayerId, members: [{ kind: 'player', id: i.leaderPlayerId, joinedAt: i.now }], status: 'forming', revision: 0, createdAt: i.now };
  return done({ party, invites: [], offlineSince: {}, departures: [] });
}

/* ───────────── 命令 ───────────── */

export function applyPartyCommand(book: PartyBook, cmd: PartyCommand, ctx: { readonly switchOn: boolean }): PartyResult {
  const p = book.party;
  if (!Number.isSafeInteger(cmd?.now)) return refuse('bad_request');
  if (p.status === 'disbanded') return refuse('disbanded');
  const member = (id: string): PartyMember | undefined => p.members.find((m) => m.kind === 'player' && m.id === id);
  /** 队长命令的共同门槛：本人在队、是队长、版本没过期 */
  const leaderGate = (actor: string, rev: number): PartyRefusal | '' => {
    if (!isId(actor)) return 'bad_request';
    if (!member(actor)) return 'not_member';
    if (actor !== p.leaderPlayerId) return 'not_leader';
    return rev === p.revision ? '' : 'stale_revision';
  };

  switch (cmd.type) {
    case 'invite': {
      if (!ctx.switchOn) return refuse('switch_off');
      const gate = leaderGate(cmd.actor, cmd.expectedRevision); if (gate) return refuse(gate);
      if (isLocked(p)) return refuse('roster_locked');
      if (!isId(cmd.inviteId) || !cmd.target || !isId(cmd.target.id) || (cmd.target.kind !== 'player' && cmd.target.kind !== 'npc')) return refuse('bad_request');
      const tkey = memberKey(cmd.target);
      if (cmd.target.kind === 'player' && cmd.target.id === cmd.actor) return refuse('cannot_invite_self');
      if (p.members.some((m) => memberKey(m) === tkey)) return refuse('already_member');
      const live = activeInvites(book, cmd.now);
      if (book.invites.some((i) => i.inviteId === cmd.inviteId) || live.some((i) => i.targetKind === cmd.target.kind && i.targetId === cmd.target.id)) return refuse('duplicate_invite');
      if (p.members.length + live.length >= PARTY_MAX_MEMBERS) return refuse('party_full');
      const base: PartyInvite = { inviteId: cmd.inviteId, issuerPlayerId: cmd.actor, partyId: p.id, targetKind: cmd.target.kind, targetId: cmd.target.id, expiresAt: cmd.now + INVITE_TTL_MS, consent: 'pending', consentScope: 'party_combat' };
      if (cmd.target.kind === 'player') {
        if (cmd.targetOtherPartyId !== undefined) return refuse('in_other_party');
        return done(next(book, {}, { invites: [...book.invites, base] }), [{ to: cmd.target.id, kind: 'invited', subject: cmd.actor }]);
      }
      // NPC：没登记 → 拒；运行时世界事实说不行 → 拒；行就由规则代表态，当场入队
      const listed = partyNpcRoleOf(cmd.target.id) ?? (cmd.facts?.listed ? cmd.facts.resolvedRole : undefined);
      if (listed === undefined) return refuse('npc_not_listed');
      if (cmd.role !== undefined && cmd.role !== listed) return refuse('role_mismatch');
      if (!cmd.facts) return refuse('bad_request');
      const why = npcPartyRefusal({ ...cmd.facts, alreadyInThisParty: false });
      if (why) return refuse(`npc_${why}`);
      if (npcsOf(p).length >= PARTY_MAX_NPC_MEMBERS) return refuse('party_full');
      const accepted: PartyInvite = { ...base, role: listed, consent: 'accepted' };
      if (consentRefusal(base, { id: cmd.target.id, source: 'npc_rule_accept', at: cmd.now })) return refuse('wrong_source');
      const members = [...p.members, { kind: 'npc' as const, id: cmd.target.id, role: listed, joinedAt: cmd.now }];
      return done(next(book, { members, status: restingStatus(members) }, { invites: [...book.invites, accepted] }), toHumans(p, 'npc_joined', cmd.target.id));
    }

    case 'accept': {
      if (!ctx.switchOn) return refuse('switch_off');
      if (!isId(cmd.actor) || !isId(cmd.inviteId)) return refuse('bad_request');
      const inv = book.invites.find((i) => i.inviteId === cmd.inviteId);
      if (!inv) return refuse('invite_not_found');
      if (inv.targetKind !== 'player') return refuse('wrong_actor');
      const why = consentRefusal(inv, { id: cmd.actor, source: cmd.source ?? 'player_accept', at: cmd.now });
      if (why) return refuse(why === 'not_pending' ? 'invite_not_pending' : why === 'expired' ? 'invite_expired' : why);
      if (isLocked(p)) return refuse('roster_locked');
      if (p.members.some((m) => m.kind === 'player' && m.id === cmd.actor)) return refuse('already_member');
      if (p.members.length >= PARTY_MAX_MEMBERS) return refuse('party_full');
      if (cmd.actorOtherPartyId !== undefined && cmd.actorOtherPartyId !== p.id) return refuse('in_other_party');
      const members = [...p.members, { kind: 'player' as const, id: cmd.actor, joinedAt: cmd.now }];
      const invites = book.invites.map((i) => (i.inviteId === inv.inviteId ? { ...i, consent: 'accepted' as const } : i));
      return done(next(book, { members, status: restingStatus(members) }, { invites }), toHumans(p, 'joined', cmd.actor));
    }

    case 'decline': {
      if (!isId(cmd.actor) || !isId(cmd.inviteId)) return refuse('bad_request');
      const inv = book.invites.find((i) => i.inviteId === cmd.inviteId);
      if (!inv) return refuse('invite_not_found');
      if (inv.targetKind !== 'player' || inv.targetId !== cmd.actor) return refuse('wrong_actor');
      if (inv.consent !== 'pending') return refuse('invite_not_pending');
      if (cmd.now >= inv.expiresAt) return refuse('invite_expired');
      return done(next(book, {}, { invites: book.invites.map((i) => (i.inviteId === inv.inviteId ? { ...i, consent: 'declined' as const } : i)) }), [{ to: inv.issuerPlayerId, kind: 'invite_declined', subject: cmd.actor }]);
    }

    case 'revoke': {
      const gate = leaderGate(cmd.actor, cmd.expectedRevision); if (gate) return refuse(gate);
      const inv = book.invites.find((i) => i.inviteId === cmd.inviteId);
      if (!inv) return refuse('invite_not_found');
      if (inv.consent !== 'pending') return refuse('invite_not_pending');
      const notices: PartyNotice[] = inv.targetKind === 'player' ? [{ to: inv.targetId, kind: 'invite_revoked', subject: cmd.actor }] : [];
      return done(next(book, {}, { invites: book.invites.map((i) => (i.inviteId === inv.inviteId ? { ...i, consent: 'revoked' as const } : i)) }), notices);
    }

    case 'leave': {
      if (!isId(cmd.actor)) return refuse('bad_request');
      if (!member(cmd.actor)) return refuse('not_member');
      const wasLeader = cmd.actor === p.leaderPlayerId, locked = isLocked(p);
      const members = p.members.filter((m) => !(m.kind === 'player' && m.id === cmd.actor));
      const rest: Party = { ...p, members };
      const offline = Object.fromEntries(Object.entries(book.offlineSince).filter(([k]) => k !== cmd.actor));
      const departures = locked ? [...book.departures, { key: 'player:' + cmd.actor, at: cmd.now, reason: 'left' as const, inInstance: true }] : book.departures;
      if (locked && !humansOf(rest).length) return refuse('last_human_in_instance');
      if (locked && members.length < PARTY_MIN_MEMBERS) return refuse('party_too_small_in_instance');
      if (!humansOf(rest).length) {
        // 散伙后的账是一份历史记录：保留散伙前的完整名单（含刚离开的人），否则会留下一份没有队长的残缺队伍
        const d = disbandBook({ ...book, offlineSince: offline, departures }, 'no_human');
        return done(d.book, [], d.effects);
      }
      let leader = p.leaderPlayerId, invites = book.invites, status: PartyStatus = locked ? p.status : restingStatus(members);
      const notices: PartyNotice[] = toHumans(rest, 'left', cmd.actor);
      if (wasLeader) {
        const heir = successor(rest, offline, cmd.actor, false)!;
        leader = heir.id; invites = revokePending(invites);
        if (locked) status = offline[heir.id] === undefined ? 'in_instance' : 'paused';
        notices.push(...toHumans(rest, 'leader_changed', heir.id));
      }
      return done(next(book, { members, leaderPlayerId: leader, status }, { invites, offlineSince: offline, departures }), notices);
    }

    case 'dismiss': {
      const gate = leaderGate(cmd.actor, cmd.expectedRevision); if (gate) return refuse(gate);
      if (isLocked(p)) return refuse('in_instance');
      if (!isId(cmd.npcId) || !p.members.some((m) => m.kind === 'npc' && m.id === cmd.npcId)) return refuse('not_member');
      const members = p.members.filter((m) => !(m.kind === 'npc' && m.id === cmd.npcId));
      return done(next(book, { members, status: restingStatus(members) }), toHumans(p, 'npc_dismissed', cmd.npcId), { releaseNpcIds: [cmd.npcId] });
    }

    case 'disband': {
      const gate = leaderGate(cmd.actor, cmd.expectedRevision); if (gate) return refuse(gate);
      if (isLocked(p)) return refuse('in_instance');
      const d = disbandBook(book, 'leader_disbanded');
      return done(d.book, toHumans(p, 'disbanded_by_leader', undefined, cmd.actor), d.effects);
    }

    case 'presence': {
      if (!isId(cmd.playerId) || typeof cmd.online !== 'boolean') return refuse('bad_request');
      if (!member(cmd.playerId)) return refuse('not_member');
      const wasOnline = book.offlineSince[cmd.playerId] === undefined;
      if (cmd.online === wasOnline) return done(book);
      const offline = { ...book.offlineSince };
      if (cmd.online) delete offline[cmd.playerId]; else offline[cmd.playerId] = cmd.now;
      const isLeader = cmd.playerId === p.leaderPlayerId;
      if (isLeader && !cmd.online && p.status === 'in_instance') return done(next(book, { status: 'paused' }, { offlineSince: offline }), toHumans(p, 'paused', undefined, cmd.playerId));
      if (isLeader && cmd.online && p.status === 'paused') return done(next(book, { status: 'in_instance' }, { offlineSince: offline }), toHumans(p, 'resumed', undefined, cmd.playerId));
      return done({ ...book, offlineSince: offline });
    }

    case 'sweep': {
      let b = book, changed = false, notices: PartyNotice[] = [], effects: PartyEffects = NO_EFFECTS;
      const expired = b.invites.filter((i) => i.consent === 'pending' && cmd.now >= i.expiresAt);
      if (expired.length) {
        b = { ...b, invites: b.invites.map((i) => (expired.includes(i) ? { ...i, consent: 'expired' as const } : i)) }; changed = true;
        notices = expired.map((i) => ({ to: i.issuerPlayerId, kind: 'invite_expired' as const, subject: i.targetId }));
      }
      const hs = humansOf(b.party), offline = b.offlineSince;
      if (hs.length && hs.every((h) => offline[h.id] !== undefined) && cmd.now - Math.max(...hs.map((h) => offline[h.id])) >= PARTY_IDLE_DISBAND_MS) {
        const d = disbandBook(b, 'idle'); return done(d.book, notices, d.effects);
      }
      const leaderOffline = offline[b.party.leaderPlayerId];
      if (leaderOffline !== undefined && cmd.now - leaderOffline >= LEADER_PAUSE_MS) {
        const heir = successor(b.party, offline, b.party.leaderPlayerId, true);
        if (heir) {
          const status: PartyStatus = isLocked(b.party) ? 'in_instance' : b.party.status;
          b = next(b, { leaderPlayerId: heir.id, status }, { invites: revokePending(b.invites) }); changed = true;
          notices = [...notices, ...toHumans(b.party, 'leader_changed', heir.id)];
          return done(b, notices, effects);
        }
      }
      if (!changed) return done(book);
      return done(next(b, {}), notices, effects);
    }

    case 'enter_instance': {
      if (!ctx.switchOn) return refuse('switch_off');
      const gate = leaderGate(cmd.actor, cmd.expectedRevision); if (gate) return refuse(gate);
      if (!isId(cmd.instanceId)) return refuse('bad_request');
      if (p.status !== 'ready') return refuse(isLocked(p) ? 'in_instance' : 'not_ready');
      // 队长亲自下指令，本身就说明他在线：清掉可能滞后的离线记录，否则会留下"副本进行中但队长离线"的矛盾状态
      const offline = Object.fromEntries(Object.entries(book.offlineSince).filter(([k]) => k !== cmd.actor));
      return done(next(book, { status: 'in_instance', instanceId: cmd.instanceId }, { invites: revokePending(book.invites), offlineSince: offline }), toHumans(p, 'instance_entered'));
    }

    case 'exit_instance': {
      if (!isLocked(p)) return refuse('not_in_instance');
      if (cmd.instanceId !== p.instanceId) return refuse('bad_instance');
      // 副本一结束（通关 / 失败 / 中止 / 超时都走这里），随队的 NPC 就放回去：NPC 是"这一趟"请来的，下一趟要重新显式邀请（TEAM-01-B）
      const npcIds = npcsOf(p).map((m) => m.id), members = p.members.filter((m) => m.kind === 'player');
      const { instanceId: _i, ...rest } = p; void _i;
      return done({ ...book, party: { ...rest, members, status: restingStatus(members), revision: p.revision + 1 }, departures: [] }, toHumans(p, 'instance_exited'), { releaseNpcIds: npcIds });
    }

    case 'npc_released': {
      // 系统命令：占用到期或 NPC 不再可用时，把他请出队伍。副本进行中不处理——那时由副本自己的期限与 exit_instance 决定，免得把队伍拆到两人以下
      if (!isId(cmd.npcId) || (cmd.reason !== 'timeout' && cmd.reason !== 'unavailable')) return refuse('bad_request');
      if (isLocked(p)) return refuse('in_instance');
      if (!p.members.some((m) => m.kind === 'npc' && m.id === cmd.npcId)) return refuse('not_member');
      const members = p.members.filter((m) => !(m.kind === 'npc' && m.id === cmd.npcId));
      return done(next(book, { members, status: restingStatus(members) }), toHumans(p, 'npc_left', cmd.npcId), { releaseNpcIds: [cmd.npcId] });
    }

    default:
      return refuse('bad_request');
  }
}

/* ───────────── 自洽校验 ───────────── */

export type BookViolation =
  | 'party_invalid' | 'duplicate_invite_id' | 'invite_wrong_party' | 'too_many_invites' | 'invite_for_member' | 'offline_not_member' | 'paused_but_leader_online'
  | 'running_but_leader_offline' | 'disbanded_without_reason' | 'disbanded_with_pending' | 'reason_without_disband' | 'departure_still_member' | 'departures_outside_instance' | 'status_size_mismatch';

/**
 * 一本账结构上自洽不自洽；不判世界事实。
 * 名额按**有效**邀请数（待答复且没过期）算——已过期但还没被 sweep 清理的邀请无法再被接受，不占名额；所以名额检查需要"现在"，不传就不检查这一条。
 */
export function bookViolations(b: PartyBook, now?: number): BookViolation[] {
  const out = new Set<BookViolation>(), p = b.party;
  if (partyViolations(p).length) out.add('party_invalid');
  const ids = b.invites.map((i) => i.inviteId);
  if (new Set(ids).size !== ids.length) out.add('duplicate_invite_id');
  if (b.invites.some((i) => i.partyId !== p.id)) out.add('invite_wrong_party');
  const pending = b.invites.filter((i) => i.consent === 'pending');
  const live = now === undefined ? pending : activeInvites(b, now);        // 已过期还没清理的邀请不算数
  if (now !== undefined && p.members.length + live.length > PARTY_MAX_MEMBERS && p.status !== 'disbanded') out.add('too_many_invites');
  if (live.some((i) => p.members.some((m) => m.kind === i.targetKind && m.id === i.targetId))) out.add('invite_for_member');
  const humanIds = new Set(humansOf(p).map((m) => m.id));
  if (Object.keys(b.offlineSince).some((k) => !humanIds.has(k)) && p.status !== 'disbanded') out.add('offline_not_member');
  const leaderOffline = b.offlineSince[p.leaderPlayerId] !== undefined;
  if (p.status === 'paused' && !leaderOffline) out.add('paused_but_leader_online');
  if (p.status === 'in_instance' && leaderOffline) out.add('running_but_leader_offline');
  if (p.status === 'disbanded') { if (!b.disbandReason) out.add('disbanded_without_reason'); if (pending.length) out.add('disbanded_with_pending'); } else if (b.disbandReason) out.add('reason_without_disband');
  if (b.departures.some((d) => p.members.some((m) => memberKey(m) === d.key))) out.add('departure_still_member');
  if (b.departures.length && !isLocked(p)) out.add('departures_outside_instance');
  if ((p.status === 'ready' && p.members.length < PARTY_MIN_MEMBERS) || (p.status === 'forming' && p.members.length >= PARTY_MIN_MEMBERS)) out.add('status_size_mismatch');
  return [...out].sort();
}

/* ───────────── AI_OFF 文案 ───────────── */

const NPC_REFUSAL_TEXT: Readonly<Record<NpcPartyRefusal, string>> = Object.freeze({
  relation_hostile: '他仍对你心存芥蒂，先化解这段嫌隙再邀同行。',
  relation_unfamiliar: '交情与信任还不够，先多些可靠的往来再邀同行。',
  already_member: '他已经在队里了。', not_listed: '他不愿随队出行。', anchored_post: '他有固定的岗位，离不开。', tier3_core: '他不是能随队出行的人。', transient: '他只是路过，不会随队。',
  departed: '他不在此地。', absent: '他此刻不在你身边。', asleep: '他正在歇息。', heading_home: '他正赶着回去。', escorted: '他正被别人带着赶路。', on_duty: '他手头正忙，抽不开身。', occupied: '他已经随别的队伍出发了。'
});
const REFUSAL_TEXT: Readonly<Record<Exclude<PartyRefusal, `npc_${string}`>, string>> = Object.freeze({
  switch_off: '队伍玩法暂未开放。', stale_revision: '队伍的情形已经变了，请看过眼前的情形再决定。', bad_request: '这个请求不对。', disbanded: '这支队伍已经散了。', not_member: '你不在这支队伍里。',
  not_leader: '只有队长能这样做。', already_member: '已经在队里了。', in_other_party: '已经在另一支队伍里了。', party_full: '队伍已满。', duplicate_invite: '已经发出过邀请了。', cannot_invite_self: '不能邀请自己。',
  invite_not_found: '没有这份邀请。', invite_not_pending: '这份邀请已经处理过了。', invite_expired: '这份邀请已经过期。', wrong_actor: '这份邀请不是给你的。', wrong_scope: '这不是组队的邀请。',
  forbidden_source: '这样不算答应组队。', wrong_source: '只能由本人亲自答应。', roster_locked: '副本进行中，队伍名单不能变动。', in_instance: '副本进行中，不能这样做。', last_human_in_instance: '副本进行中，队里只剩你一个真人，不能离队。', party_too_small_in_instance: '副本进行中，队伍不能少于两个人，现在不能离队。',
  not_in_instance: '队伍不在副本里。', bad_instance: '不是这个副本。', not_ready: '队伍还没有就绪，至少要两个人。', role_mismatch: '他的职能不是这个。'
});
export function refusalText(r: PartyRefusal): string {
  return r.startsWith('npc_') ? NPC_REFUSAL_TEXT[r.slice(4) as NpcPartyRefusal] : REFUSAL_TEXT[r as Exclude<PartyRefusal, `npc_${string}`>];
}
const NOTICE_TEXT: Readonly<Record<NoticeKind, (who: string) => string>> = Object.freeze({
  invited: (w) => w + ' 邀你组队出行。', invite_declined: (w) => w + ' 谢绝了你的邀请。', invite_revoked: (w) => w + ' 收回了邀请。', invite_expired: (w) => '给 ' + w + ' 的邀请过期了。',
  joined: (w) => w + ' 加入了队伍。', npc_joined: (w) => w + ' 随队同行。', left: (w) => w + ' 离开了队伍。', npc_dismissed: (w) => w + ' 不再随队。', leader_changed: (w) => '队长换成了 ' + w + '。',
  paused: () => '队长掉线了，队伍暂停。', resumed: () => '队长回来了，队伍继续。', disbanded_by_leader: () => '队长解散了队伍。', disbanded_no_human: () => '队里没有人了，队伍散了。', disbanded_idle: () => '许久没有人在，队伍散了。',
  instance_entered: () => '队伍出发了。', instance_exited: () => '队伍回来了。', npc_left: (w) => w + ' 因故离队了。'
});
export const noticeText = (n: PartyNotice, nameOf: (id: string) => string): string => NOTICE_TEXT[n.kind](n.subject === undefined ? '' : nameOf(n.subject));
