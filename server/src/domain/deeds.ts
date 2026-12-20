import { DEED_TYPES, type DeedKind } from './data/deeds.ts';
import { SECT_DUTY } from './data/sect-economy.ts';
import { isValidName, normalizeName } from './player-name.ts';
import type { SectConfig } from './data/sects.ts';
import { realmDef } from './secret-realm/registry.ts';

/** Internal ledger only; never put these records directly in a public snapshot.
 * Expired records remain as dedup tombstones; public views always use a whitelist.
 */
export interface DeedRecord {
  readonly sourceEventId: number; readonly kind: DeedKind; readonly sectId: string;
  readonly actorId: string; readonly worldDay: number; readonly dutyPeriod?: number; readonly sealDay?: number;
  /** ★ C2-48a 秘境首通：哪一处秘境（secret-realm 的 key） */
  readonly realmKey?: string;
  /** ★ C2-64 小比夺魁：哪一届（floor(世界日 / 7)） */
  readonly arenaRound?: number;
  readonly tournamentKey?: string;
  readonly named: boolean; readonly name?: string;
}
export type DeedLedger = readonly DeedRecord[];
export interface PublicDeed { readonly kind: DeedKind; readonly worldDay: number; readonly named: boolean; readonly text: string }
export interface DeedViewer { readonly id: string; readonly sectId: string; readonly name: string }
export type DeedFailure = 'invalid_ledger' | 'invalid_source' | 'invalid_scope' | 'invalid_clock'
  | 'event_conflict' | 'duplicate_claim' | 'invalid_intent' | 'not_owner' | 'expired' | 'not_found';
export type DeedResult = { readonly ok: true; readonly ledger: DeedLedger; readonly added: boolean }
  | { readonly ok: false; readonly reason: DeedFailure };

/** Evidence supplied by a future trusted adapter, not by a client or a model.
 * `eventId` is appendEventsWithIds.ids[i] paired with the ORIGINAL rule event.
 * Existing duty events have no typed duty marker. Hence a generic good event (or
 * read-side polished prose) alone is insufficient; the same action's before/after
 * scoped economy records and authenticated member must accompany it.
 * `period` is the action's authoritative real-day duty period; `worldDay` is the
 * event's authoritative world day, never derived from real timestamps/tick/ID.
 * This pure function cannot prove an ID exists in SQLite; the adapter must do that
 * in the committing transaction. No database lookup or event collector is added.
 */
export interface DutyDeedSource {
  readonly eventId: number; readonly worldDay: number; readonly period: number;
  readonly actorId: string; readonly memberSectId: string;
  readonly action: { readonly type: 'sect_duty'; readonly id: string };
  readonly event: { readonly t: 'good'; readonly text: string; readonly actor: string;
    readonly loc: string; readonly audience: 'self'; readonly memo: true };
  readonly before: { readonly dutyPeriod: number; readonly dutyCount: number; readonly dutyClaimPeriod?: number };
  readonly after: { readonly dutyPeriod: number; readonly dutyCount: number; readonly dutyClaimPeriod: number };
}
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const count = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const id = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9:_-]{1,128}$/.test(v);
const eventId = (v: unknown): v is number => count(v) && v > 0;
const active = (r: DeedRecord, day: number): boolean => r.worldDay <= day && day - r.worldDay < DEED_TYPES[r.kind].durationWorldDays;

/**
 * ★ 每种事迹的存法（加一种来源 = 这里加一行 + data/deeds 加一行）：
 *   field —— 这种事迹专属的那个字段（其余专属字段必须不存在）；ok —— 该字段合法；
 *   claim —— 去重键（同宗内）：勤务 = 人 + 周期；封印 = 人 + 平息日；秘境首通 = 秘境（每宗每处只记第一个人）。
 * 勤务 / 封印两行与重构前逐字等价（键与 JSON 不变）。
 */
type KindField = 'dutyPeriod' | 'sealDay' | 'realmKey' | 'arenaRound' | 'tournamentKey';
const KIND_FIELDS: readonly KindField[] = ['dutyPeriod', 'sealDay', 'realmKey', 'arenaRound', 'tournamentKey'];
const KIND_SPECS: Readonly<Record<DeedKind, { field: KindField; ok: (r: Record<string, unknown>) => boolean; claim: (r: DeedRecord) => unknown[] }>> = {
  duty_attendance: { field: 'dutyPeriod', ok: (r) => count(r.dutyPeriod), claim: (r) => [r.actorId, r.dutyPeriod] },
  seal_contribution: { field: 'sealDay', ok: (r) => count(r.sealDay) && r.sealDay === r.worldDay, claim: (r) => [r.actorId, r.sealDay] },
  realm_first_clear: { field: 'realmKey', ok: (r) => id(r.realmKey), claim: (r) => ['realm', r.realmKey] },
  regional_tournament_champion: {field:'tournamentKey',ok:r=>typeof r.tournamentKey==='string'&&r.tournamentKey.length<300,claim:r=>[r.actorId,r.tournamentKey]},
  arena_champion: { field: 'arenaRound', ok: (r) => count(r.arenaRound), claim: (r) => [r.actorId, r.arenaRound] }
};
const claimKey = (r: DeedRecord) => JSON.stringify([r.kind, r.sectId, ...KIND_SPECS[r.kind].claim(r)]);
function validLedger(v: unknown): v is DeedLedger {
  if (!Array.isArray(v)) return false;
  const events = new Set<number>(), claims = new Set<string>();
  for (const r of v) {
    if (!object(r) || !eventId(r.sourceEventId) || !Object.hasOwn(DEED_TYPES, String(r.kind)) || !id(r.sectId) || !id(r.actorId) ||
      !count(r.worldDay) || typeof r.named !== 'boolean' ||
      (r.named ? typeof r.name !== 'string' || !isValidName(r.name) || normalizeName(r.name) !== r.name : r.name !== undefined)) return false;
    const spec = KIND_SPECS[r.kind as DeedKind];
    if (!spec.ok(r) || KIND_FIELDS.some((f) => f !== spec.field && r[f] !== undefined)) return false;
    const claim = claimKey(r as unknown as DeedRecord);
    if (events.has(r.sourceEventId) || claims.has(claim)) return false;
    events.add(r.sourceEventId); claims.add(claim);
  }
  return true;
}
function copyRecord(r: DeedRecord): DeedRecord {
  const field = KIND_SPECS[r.kind].field;
  return Object.freeze({ sourceEventId: r.sourceEventId, kind: r.kind, sectId: r.sectId, actorId: r.actorId,
    worldDay: r.worldDay, [field]: r[field], named: r.named, ...(r.named ? { name: r.name! } : {}) } as DeedRecord);
}
const freezeLedger = (rows: DeedLedger): DeedLedger => Object.freeze(rows.map(copyRecord).sort((a, b) => a.sourceEventId - b.sourceEventId));
const fail = (reason: DeedFailure): DeedResult => ({ ok: false, reason });

/** world_meta JSON v1. Old saves have no key; retain independently valid tombstones
 * when a neighboring row is malformed. Unknown keys stripped, no expiry pruning.
 */
export function parseDeeds(raw: unknown): DeedLedger {
  if (!object(raw) || raw.version !== 1 || !Array.isArray(raw.records)) return Object.freeze([]);
  const rows: DeedRecord[] = [];
  for (const candidate of raw.records) {
    if (!validLedger([candidate])) continue;
    const row = candidate as DeedRecord;
    if (rows.some(r => r.sourceEventId === row.sourceEventId ||
      claimKey(r) === claimKey(row))) continue;
    rows.push(row);
  }
  return freezeLedger(rows);
}
export function parseDeedColumn(raw: string | undefined): DeedLedger {
  if (!raw) return Object.freeze([]);
  try { return parseDeeds(JSON.parse(raw)); } catch { return Object.freeze([]); }
}
export function serializeDeeds(ledger: DeedLedger | undefined): string {
  if (!ledger) return '';
  if (!validLedger(ledger)) throw new Error('invalid sect deeds ledger');
  return JSON.stringify({ version: 1, records: freezeLedger(ledger) });
}

export function recordDutyDeed(ledger: DeedLedger, raw: unknown,
  sect: Pick<SectConfig, 'id' | 'departments'>, nowWorldDay: number): DeedResult {
  if (!validLedger(ledger)) return fail('invalid_ledger');
  if (!count(nowWorldDay)) return fail('invalid_clock');
  if (!object(sect) || !id(sect.id) || !object(sect.departments) || !id(sect.departments.office)) return fail('invalid_scope');
  if (!object(raw) || !eventId(raw.eventId) || !count(raw.worldDay) || raw.worldDay > nowWorldDay || !count(raw.period) ||
    !id(raw.actorId) || !object(raw.action) || raw.action.type !== DEED_TYPES.duty_attendance.sourceAction || raw.action.id !== String(raw.period) ||
    !object(raw.event) || raw.event.t !== 'good' || raw.event.actor !== raw.actorId || raw.event.audience !== 'self' ||
    raw.event.memo !== true || typeof raw.event.text !== 'string' || !raw.event.text.trim() ||
    !object(raw.before) || !object(raw.after) || raw.before.dutyPeriod !== raw.period || raw.after.dutyPeriod !== raw.period ||
    !count(raw.before.dutyCount) || raw.before.dutyCount < SECT_DUTY.count || raw.after.dutyCount !== raw.before.dutyCount ||
    (raw.before.dutyClaimPeriod !== undefined && (!count(raw.before.dutyClaimPeriod) || raw.before.dutyClaimPeriod >= raw.period)) ||
    raw.after.dutyClaimPeriod !== raw.period) return fail('invalid_source');
  if (raw.memberSectId !== sect.id || raw.event.loc !== sect.departments.office) return fail('invalid_scope');
  const prior = ledger.find(r => r.sourceEventId === raw.eventId);
  if (prior) {
    if (prior.kind !== 'duty_attendance' || prior.sectId !== sect.id || prior.actorId !== raw.actorId || prior.worldDay !== raw.worldDay || prior.dutyPeriod !== raw.period)
      return fail('event_conflict');
    return { ok: true, ledger: freezeLedger(ledger), added: false };
  }
  if (ledger.some(r => r.kind === 'duty_attendance' && r.sectId === sect.id && r.actorId === raw.actorId && r.dutyPeriod === raw.period)) return fail('duplicate_claim');
  const next: DeedRecord = { sourceEventId: raw.eventId, kind: 'duty_attendance', sectId: sect.id,
    actorId: raw.actorId, worldDay: raw.worldDay, dutyPeriod: raw.period, named: false };
  return { ok: true, ledger: freezeLedger([...ledger, next]), added: true };
}

/** Domain intent only, not a registered Action. Gateway must provide an authenticated
 * viewer/name. No inference from attendance, event prose, NPC speech or another player.
 * Explicit 'anonymous' allows the owner to withdraw a previous public name.
 */
/** Trusted adapter supplies one committed private receipt per contributor. */
export function recordSealDeed(ledger: DeedLedger, source: {
  eventId: number; worldDay: number; sectId: string; actorId: string;
}, nowWorldDay: number): DeedResult {
  if (!validLedger(ledger)) return fail('invalid_ledger');
  if (!count(nowWorldDay)) return fail('invalid_clock');
  if (!eventId(source.eventId) || !count(source.worldDay) || source.worldDay > nowWorldDay ||
    !id(source.sectId) || !id(source.actorId)) return fail('invalid_source');
  const next: DeedRecord = { sourceEventId: source.eventId, kind: 'seal_contribution',
    sectId: source.sectId, actorId: source.actorId, worldDay: source.worldDay, sealDay: source.worldDay, named: false };
  const prior = ledger.find(r => r.sourceEventId === source.eventId);
  if (prior) {
    if (claimKey(prior) !== claimKey(next) || prior.worldDay !== next.worldDay) return fail('event_conflict');
    return { ok: true, ledger: freezeLedger(ledger), added: false };
  }
  if (ledger.some(r => claimKey(r) === claimKey(next))) return fail('duplicate_claim');
  return { ok: true, ledger: freezeLedger([...ledger, next]), added: true };
}

/** ★ C2-48a 秘境首通：可信适配器（secret-realm/deed-source）在提交事务里调；每宗每处秘境只记第一个人 */
export function recordRealmDeed(ledger: DeedLedger, source: {
  eventId: number; worldDay: number; sectId: string; actorId: string; realmKey: string;
}, nowWorldDay: number): DeedResult {
  if (!validLedger(ledger)) return fail('invalid_ledger');
  if (!count(nowWorldDay)) return fail('invalid_clock');
  if (!eventId(source.eventId) || !count(source.worldDay) || source.worldDay > nowWorldDay ||
    !id(source.sectId) || !id(source.actorId) || !id(source.realmKey)) return fail('invalid_source');
  const next: DeedRecord = { sourceEventId: source.eventId, kind: 'realm_first_clear', sectId: source.sectId,
    actorId: source.actorId, worldDay: source.worldDay, realmKey: source.realmKey, named: false };
  const prior = ledger.find(r => r.sourceEventId === source.eventId);
  if (prior) {
    if (claimKey(prior) !== claimKey(next) || prior.actorId !== next.actorId || prior.worldDay !== next.worldDay) return fail('event_conflict');
    return { ok: true, ledger: freezeLedger(ledger), added: false };
  }
  if (ledger.some(r => claimKey(r) === claimKey(next))) return fail('duplicate_claim');
  return { ok: true, ledger: freezeLedger([...ledger, next]), added: true };
}
/** 这一宗是否已有人首通这处秘境（含已淡出的去重记录）——来源侧挂证据前先问，避免提交时撞键 */
export function realmFirstClearTaken(ledger: DeedLedger, sectId: string, realmKey: string): boolean {
  return ledger.some(r => r.kind === 'realm_first_clear' && r.sectId === sectId && r.realmKey === realmKey);
}

/** ★ C2-64 外门小比夺魁：可信适配器（sect-arena-deed-source）在提交事务里调；每宗每人每届一条 */
export function recordArenaDeed(ledger: DeedLedger, source: {
  eventId: number; worldDay: number; sectId: string; actorId: string; arenaRound: number;
}, nowWorldDay: number): DeedResult {
  if (!validLedger(ledger)) return fail('invalid_ledger');
  if (!count(nowWorldDay)) return fail('invalid_clock');
  if (!eventId(source.eventId) || !count(source.worldDay) || source.worldDay > nowWorldDay ||
    !id(source.sectId) || !id(source.actorId) || !count(source.arenaRound)) return fail('invalid_source');
  const next: DeedRecord = { sourceEventId: source.eventId, kind: 'arena_champion', sectId: source.sectId,
    actorId: source.actorId, worldDay: source.worldDay, arenaRound: source.arenaRound, named: false };
  const prior = ledger.find(r => r.sourceEventId === source.eventId);
  if (prior) {
    if (claimKey(prior) !== claimKey(next) || prior.actorId !== next.actorId || prior.worldDay !== next.worldDay) return fail('event_conflict');
    return { ok: true, ledger: freezeLedger(ledger), added: false };
  }
  if (ledger.some(r => claimKey(r) === claimKey(next))) return fail('duplicate_claim');
  return { ok: true, ledger: freezeLedger([...ledger, next]), added: true };
}
/** 这一宗这一届这个小比头名是否已经记过（含已淡出的去重记录）——来源侧挂证据前先问 */
export function arenaChampionTaken(ledger: DeedLedger, sectId: string, actorId: string, arenaRound: number): boolean {
  return ledger.some(r => r.kind === 'arena_champion' && r.sectId === sectId && r.actorId === actorId && r.arenaRound === arenaRound);
}

/** G6 authoritative receipt; its scope never collides with the old sect arenaRound. */
export function recordTournamentDeed(ledger:DeedLedger,source:{eventId:number;worldDay:number;sectId:string;actorId:string;tournamentKey:string},nowWorldDay:number):DeedResult {
 if(!validLedger(ledger))return fail('invalid_ledger');
 if(!count(nowWorldDay)||!eventId(source.eventId)||!count(source.worldDay)||source.worldDay>nowWorldDay||!id(source.sectId)||!id(source.actorId))return fail('invalid_source');
 const next:DeedRecord={sourceEventId:source.eventId,kind:'regional_tournament_champion',sectId:source.sectId,actorId:source.actorId,worldDay:source.worldDay,tournamentKey:source.tournamentKey,named:false};
 if(!validLedger([next]))return fail('invalid_source');
 const same=ledger.find(r=>r.sourceEventId===source.eventId||claimKey(r)===claimKey(next));
 if(same)return same.sourceEventId===source.eventId&&claimKey(same)===claimKey(next)?{ok:true,ledger:freezeLedger(ledger),added:false}:fail('duplicate_claim');
 return {ok:true,ledger:freezeLedger([...ledger,next]),added:true};
}

export function chooseDeedName(ledger: DeedLedger, viewer: DeedViewer, intent: unknown, nowWorldDay: number): DeedResult {
  if (!validLedger(ledger)) return fail('invalid_ledger');
  if (!count(nowWorldDay)) return fail('invalid_clock');
  if (!object(viewer) || !id(viewer.id) || !id(viewer.sectId) || !object(intent) || !eventId(intent.eventId) ||
    (intent.choice !== 'name' && intent.choice !== 'anonymous') ||
    (intent.choice === 'name' && (typeof viewer.name !== 'string' || !isValidName(viewer.name)))) return fail('invalid_intent');
  const row = ledger.find(r => r.sourceEventId === intent.eventId);
  if (!row) return fail('not_found');
  if (row.actorId !== viewer.id || row.sectId !== viewer.sectId) return fail('not_owner');
  if (!active(row, nowWorldDay)) return fail('expired');
  const named = intent.choice === 'name';
  const next = ledger.map(r => r === row ? { ...r, named, name: named ? normalizeName(viewer.name) : undefined } : r);
  return { ok: true, ledger: freezeLedger(next), added: false };
}

/** The ONLY public shape; reuse for future board/retell projections. No internal IDs,
 * actor/source/cause/location, private receipt, arbitrary publicText or name selector.
 * Sect selection/access must be supplied by the server, not trusted from the client.
 */
export function publicDeeds(ledger: DeedLedger, sectId: string, nowWorldDay: number): readonly PublicDeed[] {
  if (!validLedger(ledger) || !id(sectId) || !count(nowWorldDay)) return Object.freeze([]);
  return Object.freeze(ledger.filter(r => r.sectId === sectId && active(r, nowWorldDay))
    .sort((a, b) => b.worldDay - a.worldDay || b.sourceEventId - a.sourceEventId)
    .map(r => Object.freeze({ kind: r.kind, worldDay: r.worldDay, named: r.named, text: deedText(r) })));
}

/** 公示文案：有 template 用 template（{subject} 称呼或留名、{realm} 秘境名），否则 称呼 + suffix */
function deedText(r: DeedRecord): string {
  const t = DEED_TYPES[r.kind], subject = r.named ? r.name! : t.anonymousSubject;
  if (!t.template) return subject + t.suffix;
  return t.template.replace('{subject}', subject).replace('{realm}', (r.realmKey && realmDef(r.realmKey)?.name) || '秘境');
}
