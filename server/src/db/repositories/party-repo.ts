/** TEAM-01-C: all writes are called inside Runtime's BEGIN IMMEDIATE world transaction. */
import { randomUUID } from 'node:crypto';
import {assertTransactionContext,type TransactionContext,getDb} from '../driver.ts';
import { loadPlayerById, savePlayerPreservingPresence } from './player-repo.ts';
import { appendEventsWithIds } from './event-repo.ts';
import type { GameEvent, WorldState } from '../../domain/types.ts';
import { partyIdValid, type PartyPlan } from '../../domain/actions/party.ts';
import { applyPartyCommand, bookViolations, createParty, noticeText, type PartyBook, type PartyCommand, type PartyResult } from '../../domain/party/rules.ts';
import { memberKey, PARTY_NPC_ROLES } from '../../domain/party/contracts.ts';
import { expireOccupancies, occupancyViolations, reconcileOccupancy, type OccupancyTable } from '../../domain/party/npc-availability.ts';
import { npcInvitationFactsOf } from '../../domain/party/invitation-relation.ts';
import { npcDefOf } from '../../domain/npc-registry.ts';

export interface PartyReceipt { actorId: string; requestId: string; kind: PartyPlan['kind'] | import('../../domain/actions/party-battle.ts').PartyBattleKind; partyId: string; revision: number; instanceId?:string; round?:number }
/** UX-B7c: events / eventIds = already-persisted self events of this action (reward claim only), surfaced as the action receipt. */
export type PartyOutcome = { ok: true; receipt: PartyReceipt; replay: boolean; events?: GameEvent[]; eventIds?: number[] } | { ok: false; error: string };
type Row = Record<string, unknown>;
const fail = (error: string): PartyOutcome => ({ ok: false, error });
const integer = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;
function keys(v: unknown, required: string[], optional: string[] = []): v is Row {
  return !!v && typeof v === 'object' && !Array.isArray(v) && required.every(k => Object.hasOwn(v, k)) && Object.keys(v).every(k => required.includes(k) || optional.includes(k));
}
/** Fail closed on malformed durable records; never copy arbitrary JSON fields into game state. */
export function parsePartyBook(raw: string): PartyBook {
  const b: unknown = JSON.parse(raw);
  const corrupt = (): never => { throw new Error('party_record_corrupt'); };
  if (!keys(b, ['party', 'invites', 'offlineSince', 'departures'], ['disbandReason'])) return corrupt();
  const p = b.party;
  if (!keys(p, ['id', 'leaderPlayerId', 'members', 'status', 'revision', 'createdAt'], ['instanceId']) || !partyIdValid(p.id) || !partyIdValid(p.leaderPlayerId)
    || !integer(p.createdAt) || !integer(p.revision) || !['forming', 'ready', 'in_instance', 'paused', 'disbanded'].includes(String(p.status))
    || (p.instanceId !== undefined && !partyIdValid(p.instanceId)) || !Array.isArray(p.members)) return corrupt();
  for (const m of p.members) if (!keys(m, ['kind', 'id', 'joinedAt'], ['role']) || !partyIdValid(m.id) || !integer(m.joinedAt)
    || !['player', 'npc'].includes(String(m.kind)) || (m.role !== undefined && !(PARTY_NPC_ROLES as readonly unknown[]).includes(m.role))) return corrupt();
  if (!Array.isArray(b.invites) || !Array.isArray(b.departures) || !b.offlineSince || typeof b.offlineSince !== 'object' || Array.isArray(b.offlineSince)) return corrupt();
  for (const i of b.invites) if (!keys(i, ['inviteId', 'issuerPlayerId', 'partyId', 'targetKind', 'targetId', 'expiresAt', 'consent', 'consentScope'], ['role'])
    || !['inviteId', 'issuerPlayerId', 'partyId', 'targetId'].every(k => partyIdValid(i[k])) || !integer(i.expiresAt)
    || !['npc', 'player'].includes(String(i.targetKind)) || !['pending', 'accepted', 'declined', 'expired', 'revoked'].includes(String(i.consent))
    || i.consentScope !== 'party_combat' || (i.role !== undefined && !(PARTY_NPC_ROLES as readonly unknown[]).includes(i.role))) return corrupt();
  for (const [id, at] of Object.entries(b.offlineSince)) if (!partyIdValid(id) || !integer(at)) return corrupt();
  for (const d of b.departures) if (!keys(d, ['key', 'at', 'reason', 'inInstance']) || typeof d.key !== 'string' || !/^(player|npc):[a-zA-Z0-9_-]{1,64}$/.test(d.key)
    || !integer(d.at) || !['left', 'dismissed'].includes(String(d.reason)) || typeof d.inInstance !== 'boolean') return corrupt();
  if (b.disbandReason !== undefined && !['leader_disbanded', 'no_human', 'idle'].includes(String(b.disbandReason))) return corrupt();
  const book = b as unknown as PartyBook;
  if (bookViolations(book).length) return corrupt();
  return book;
}
export function loadParty(id: string): PartyBook | undefined {
  const row = getDb().prepare('SELECT id, revision, status, book_json FROM party_books WHERE id=?').get(id) as Row | undefined;
  if (!row) return undefined;
  const b = parsePartyBook(String(row.book_json));
  if (b.party.id !== row.id || b.party.revision !== row.revision || b.party.status !== row.status) throw new Error('party_record_corrupt');
  return b;
}
export function activeParties(): PartyBook[] {
  return (getDb().prepare("SELECT id FROM party_books WHERE status <> 'disbanded' ORDER BY id").all() as Row[]).map(r => loadParty(String(r.id))!);
}
export function partyOfMember(kind: 'player' | 'npc', id: string): string | undefined {
  const row = getDb().prepare('SELECT party_id FROM party_members WHERE member_key=?').get(kind + ':' + id) as Row | undefined;
  return row ? String(row.party_id) : undefined;
}
export function partyOccupancies(): OccupancyTable {
  const entries = (getDb().prepare('SELECT npc_id, party_id, acquired_at, expires_at FROM party_occupancies ORDER BY npc_id').all() as Row[]).map(r => [String(r.npc_id), {
    holderKey: 'npc:' + r.npc_id, instanceId: String(r.party_id), acquiredAt: Number(r.acquired_at), expiresAt: Number(r.expires_at)
  }] as const);
  const table = Object.fromEntries(entries);
  if (occupancyViolations(table).length) throw new Error('party_occupancy_corrupt');
  return table;
}
function saveBook(before: PartyBook | undefined, book: PartyBook, occupancy: OccupancyTable): void {
  parsePartyBook(JSON.stringify(book));
  const p = book.party, db = getDb();
  db.prepare('INSERT INTO party_books(id,revision,status,book_json) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,status=excluded.status,book_json=excluded.book_json')
    .run(p.id, p.revision, p.status, JSON.stringify(book));
  db.prepare('DELETE FROM party_members WHERE party_id=?').run(p.id);
  db.prepare('DELETE FROM party_occupancies WHERE party_id=?').run(p.id);
  if (p.status !== 'disbanded') for (const m of p.members) {
    db.prepare('INSERT INTO party_members(member_key,party_id) VALUES(?,?)').run(memberKey(m), p.id);
    if (m.kind === 'npc') {
      const tok = occupancy[m.id];
      if (!tok || tok.instanceId !== p.id) throw new Error('party_occupancy_missing');
      db.prepare('INSERT INTO party_occupancies(npc_id,party_id,acquired_at,expires_at) VALUES(?,?,?,?)').run(m.id, p.id, tok.acquiredAt, tok.expiresAt);
    }
  }
  // Never use a caller's cached Player. Other players' inventory/wallet/quests survive unchanged.
  const humans = new Set([...(before?.party.members ?? []), ...p.members].filter(m => m.kind === 'player').map(m => m.id));
  for (const id of humans) {
    const fresh = loadPlayerById(id);
    if (!fresh) throw new Error('party_player_missing');
    if (p.status !== 'disbanded' && p.members.some(m => m.kind === 'player' && m.id === id)) fresh.flags.partyId = p.id;
    else if (fresh.flags.partyId === p.id) delete fresh.flags.partyId;
    savePlayerPreservingPresence(fresh);
  }
}
type InstanceLifecycle = (world:WorldState,before:PartyBook|undefined,result:Extract<PartyResult,{ok:true}>,now:number,command?:PartyCommand)=>void;
let instanceLifecycle:InstanceLifecycle|undefined;
let instanceWaiting:((book:PartyBook,now:number)=>boolean)|undefined;
export function registerPartyInstanceLifecycle(handler:InstanceLifecycle,waiting?:(book:PartyBook,now:number)=>boolean):void {instanceLifecycle=handler;instanceWaiting=waiting;}
export function applyPartySystemCommand(world:WorldState,partyId:string,cmd:PartyCommand,now:number,enabled=false):PartyResult {
  const before=loadParty(partyId);if(!before)throw Error('party_not_found');
  if(instanceWaiting?.(before,now))throw Error('team_clock_recovering');
  const result=applyPartyCommand(before,cmd,{switchOn:enabled});
  if(result.ok&&result.book!==before)persistResult(world,before,result,now,cmd);
  return result;
}
function persistResult(world: WorldState, before: PartyBook | undefined, result: Extract<PartyResult, { ok: true }>, now: number,command?:PartyCommand): void {
  if (result.effects.abortInstanceId && !instanceLifecycle) throw new Error('party_instance_not_implemented');
  const reconciled = reconcileOccupancy(partyOccupancies(), result.book, now);
  if (reconciled.conflicts.length) throw new Error('party_occupancy_conflict');
  saveBook(before, result.book, reconciled.table);
  const nameOf = (id: string): string => loadPlayerById(id)?.name ?? npcDefOf(world, id)?.name ?? id;
  const events: GameEvent[] = result.notices.map(n => ({ t: 'sys', text: noticeText(n, nameOf), actor: n.to, audience: 'self' }));
  if (events.length) appendEventsWithIds(world, events);
  instanceLifecycle?.(world,before,result,now,command);
}

export function replayPartyRequest(actorId:string,requestId:string,fingerprint:string):PartyOutcome|undefined {
  const old=getDb().prepare('SELECT fingerprint,receipt_json FROM party_requests WHERE actor_id=? AND request_id=?').get(actorId,requestId) as Row|undefined;
  return old ? old.fingerprint===fingerprint ? {ok:true,receipt:JSON.parse(String(old.receipt_json)) as PartyReceipt,replay:true} : fail('request_conflict') : undefined;
}
export function savePartyReceipt(receipt:PartyReceipt,fingerprint:string):void {
  getDb().prepare('INSERT INTO party_requests(actor_id,request_id,fingerprint,receipt_json) VALUES(?,?,?,?)').run(receipt.actorId,receipt.requestId,fingerprint,JSON.stringify(receipt));
}
/** Trusted plan only, produced by performAction inside the same transaction. */
export function applyPartyPlan(world: WorldState, plan: PartyPlan, now: number, enabled: boolean): PartyOutcome {
  const db = getDb(), fingerprint = JSON.stringify(plan);
  const old = db.prepare('SELECT fingerprint,receipt_json FROM party_requests WHERE actor_id=? AND request_id=?').get(plan.actorId, plan.requestId) as Row | undefined;
  if (old) return old.fingerprint === fingerprint ? { ok: true, receipt: JSON.parse(String(old.receipt_json)) as PartyReceipt, replay: true } : fail('request_conflict');
  const actor = loadPlayerById(plan.actorId);
  if (!actor) return fail('not_found');
  const adding = ['party_create', 'party_invite', 'party_accept'].includes(plan.kind);
  if (adding && !enabled) return fail('switch_off');
  if (adding && (actor.hp <= 0 || actor.flags.battle || actor.flags.secretRealm?.run || actor.flags.journey)) return fail('party_actor_busy');
  let before: PartyBook | undefined, result: PartyResult,lifecycleCommand:PartyCommand|undefined;
  if (plan.kind === 'party_create') {
    result = createParty({ partyId: randomUUID(), leaderPlayerId: actor.id, now, leaderOtherPartyId: partyOfMember('player', actor.id) }, { switchOn: enabled });
  } else {
    before = loadParty(plan.partyId!);
    if (!before) return fail('party_not_found');
    if (before.party.revision !== plan.expectedRevision) return fail('stale_revision');
    if (instanceWaiting?.(before,now)) return fail('team_clock_recovering');
    let cmd: PartyCommand;
    const base = { actor: actor.id, now, expectedRevision: plan.expectedRevision };
    switch (plan.kind) {
      case 'party_invite': {
        if (plan.targetKind === 'player' && !loadPlayerById(plan.targetId!)) return fail('target_not_found');
        cmd = { ...base, type: 'invite', inviteId: randomUUID(), target: { kind: plan.targetKind!, id: plan.targetId! },
          targetOtherPartyId: plan.targetKind === 'player' ? partyOfMember('player', plan.targetId!) : undefined,
          facts: plan.targetKind === 'npc' ? npcInvitationFactsOf(world, plan.targetId!, { inviterId: actor.id, inviterLoc: actor.loc, occupancy: partyOccupancies(), partyId: before.party.id, partyNpcIds: before.party.members.filter(m => m.kind === 'npc').map(m => m.id) }) : undefined };
        break;
      }
      case 'party_accept': cmd = { ...base, type: 'accept', inviteId: plan.inviteId!, source: 'player_accept', actorOtherPartyId: partyOfMember('player', actor.id) }; break;
      case 'party_decline': cmd = { ...base, type: 'decline', inviteId: plan.inviteId! }; break;
      case 'party_revoke': cmd = { ...base, type: 'revoke', inviteId: plan.inviteId! }; break;
      case 'party_leave': cmd = { ...base, type: 'leave' }; break;
      case 'party_dismiss': cmd = { ...base, type: 'dismiss', npcId: plan.npcId! }; break;
      case 'party_disband': cmd = { ...base, type: 'disband' }; break;
    }
    lifecycleCommand=cmd;result = applyPartyCommand(before, cmd, { switchOn: enabled });
  }
  if (!result.ok) return fail(result.reason);
  persistResult(world, before, result, now,lifecycleCommand);
  const receipt: PartyReceipt = { actorId: actor.id, requestId: plan.requestId, kind: plan.kind, partyId: result.book.party.id, revision: result.book.party.revision };
  db.prepare('INSERT INTO party_requests(actor_id,request_id,fingerprint,receipt_json) VALUES(?,?,?,?)').run(actor.id, plan.requestId, fingerprint, JSON.stringify(receipt));
  return { ok: true, receipt, replay: false };
}
/** UTC cleanup works with the feature disabled and before the idle-world early return. */
export function maintainParties(world: WorldState, now: number): void {
  const books = activeParties();
  const locked = books.filter(b => ['in_instance', 'paused'].includes(b.party.status)).map(b => b.party.id);
  const expired = expireOccupancies(partyOccupancies(), now, locked).receipts;
  for (const before of books) {
    if (instanceWaiting?.(before,now)) continue;
    let b = before;
    for (const receipt of expired.filter(r => r.partyId === b.party.id)) {
      const result = applyPartyCommand(b, { type: 'npc_released', npcId: receipt.npcId, reason: 'timeout', now }, { switchOn: false });
      if (!result.ok) throw new Error('party_expiry_inconsistent');
      persistResult(world, b, result, now); b = result.book;
    }
    const result = applyPartyCommand(b, { type: 'sweep', now }, { switchOn: false });
    if (result.ok && result.book !== b) persistResult(world, b, result, now);
  }
}
export function partyMaintenanceDue(now: number): boolean {
  const occupancy = Object.values(partyOccupancies());
  return activeParties().some(b => !['in_instance', 'paused'].includes(b.party.status) && (
    b.invites.some(i => i.consent === 'pending' && i.expiresAt <= now)
    || occupancy.some(t => t.instanceId === b.party.id && t.expiresAt <= now)));
}
export interface PartyView {
  party?: PartyBook['party'];
  invites: readonly (PartyBook['invites'][number] & { revision: number })[];
}
/** Explicit public roster and own invitations only: no other player's flags/resources/quests. */
export function partyViewFor(playerId: string, now: number): PartyView | undefined {
  const own = partyOfMember('player', playerId), book = own ? loadParty(own) : undefined;
  const invites = activeParties().flatMap(b => b.invites.filter(i => i.consent === 'pending' && i.expiresAt > now && (i.targetKind === 'player' && i.targetId === playerId || i.issuerPlayerId === playerId)).map(i => ({ ...i, revision: b.party.revision })));
  return book || invites.length ? { ...(book ? { party: book.party } : {}), invites } : undefined;
}

/** Trusted original-rule snapshot, same transaction and original occupancy reconciliation. */
export function commitPartySnapshot(tx:TransactionContext,before:PartyBook,next:PartyBook,now:number):void{assertTransactionContext(tx);const current=loadParty(before.party.id);if(JSON.stringify(current)!==JSON.stringify(before))throw Error("party_snapshot_stale");const occupied=reconcileOccupancy(partyOccupancies(),next,now);if(occupied.conflicts.length)throw Error("party_occupancy_conflict");saveBook(before,next,occupied.table);}
