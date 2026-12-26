import {memoUnchangedWorldMeta} from '../driver.ts';
import {isReadProjection} from '../driver.ts';
import {readProjectionGet} from '../driver.ts';
import { validSettlement, writeIncidentSettlement, publishIncidentPatch, type IncidentWorldPatch } from './world-incident-settlement.ts';
import type { IncidentSettlement } from '../../domain/world-incident/consequences.ts';
import type { IncidentClaimPlan } from '../../domain/actions/world-incident.ts';
import { incidentDutyRefusal } from '../../domain/world-incident/visibility.ts';
/**
 * WORLD-01-C · 世界事件的持久账本与同事务贡献。
 *
 * 职责边界（沿用 AUC-TX-02 的做法）：
 *   · **规则不住在这里**：开事件、统计、推进阶段、折算分数全部调 `domain/world-incident/rules.ts`（WORLD-01-B）与
 *     `domain/actions/world-incident.ts`（请求与折算）；本文件只负责"事务内 fresh-load → 调规则 → 一次性写回"。
 *   · **落点是 `world_meta` 的单键 JSON**（契约 §7 已定：先用 `world_meta`，账页长到要迁表再迁）：
 *       `world_incident:book`        —— 索引：事件 id 表、用过的根因（含已了结）、每个世界日新开了几个、序号；
 *       `world_incident:rec:<id>`    —— 一件事的全部持久状态：`IncidentRecord`（事件 + 各阶段结果 + 各阶段窗口）、开事件时的世界刻、
 *                                       贡献账、按 actorId|requestId 的回执表（重放用）、已写出的正式事件 id。
 *     不动 `schema.sql`、不动 `db/driver.ts` 的表清单，所以 52 表启动合同不受影响。
 *   · **W1**：玩家的扣除（灵石 / 物料）、贡献入账、回执事件、阶段变更与它的正式事件、账本，全在同一个 `BEGIN IMMEDIATE` 事务里提交；
 *     任一写失败整笔回滚。内存里的玩家对象由调用方在**提交之后**才更新。
 *   · **W4 / W10**：评估是惰性、幂等的；提交贡献前先评估，到期的阶段先收场（评估的写入与贡献的拒绝在同一个事务里一起提交——
 *     被拒绝不等于评估作废）。评估出错 = 事务回滚、事件保持原样。
 *   · 账本读不出来 / 结构不合法 ⇒ 一律"拒绝并保留原样"，永远不重写坏档（与其它账本同一纪律）。
 *
 * ⚠️ 本仓储不是可重入事务：调用方不得把它包进自己的 `transaction()` 里。
 */
import type { GameEvent, Player, WorldState } from '../../domain/types.ts';
import type { Contribution, ContributionKind, IncidentPhase } from '../../domain/world-incident/contracts.ts';
import { contributionKey, contributionViolations } from '../../domain/world-incident/contracts.ts';
import type { IncidentRecord, StartRefusal } from '../../domain/world-incident/rules.ts';
import { advanceIncident, contributionLine, contributionRefusal, recordViolations, startIncident, tallyPhase } from '../../domain/world-incident/rules.ts';
import type { ActionPhaseKey, IncidentTemplate } from '../../domain/data/world-incidents.ts';
import { incidentTemplateOf } from '../../domain/data/world-incidents.ts';
import { regionalAccepts, regionalRootCause, regionalTemplateIssues } from '../../domain/situation-rules.ts';
import { incidentSectNpc, regionalCanContribute, regionalMember } from '../../domain/world-incident/participants.ts';
import { WORLD_INCIDENT_WINDOW_SCALE } from '../../shared/config.ts';
import { evaluateFact } from '../../domain/facts.ts';
import type { ContributionPlan } from '../../domain/actions/world-incident.ts';
import { CONTRIBUTION_MESSAGES, INCIDENT_CHALLENGES, INCIDENT_REGION_LOCATIONS, incidentGameEvents, planCost } from '../../domain/actions/world-incident.ts';
import { canChangeStones, changeStones } from '../../domain/stone-wallet.ts';
import { itemCount, removeItem } from '../../domain/store.ts';
import { sectConfig } from '../../domain/data/sects.ts';
import { selectedSectId } from '../../domain/sect-account.ts';
import { sectClosedRefusal, sectRankOf } from '../../domain/sect-membership.ts';
import {currentTransactionContext,assertTransactionContext,type TransactionContext} from '../driver.ts';
import {restoreIncidentPolicy,type IncidentPolicySnapshot} from '../../domain/world-incident/post-golden.ts';
import {incidentCatalogTemplateOf} from '../../domain/world-incident/contracts.ts';
import type {IncidentTemplateCatalog} from '../../domain/world-incident/contracts.ts';
import { getDb, transaction } from '../driver.ts';
import { appendEventsWithIds, recentRegionalSource } from './event-repo.ts';
import { loadPlayerById, savePlayerPreservingPresence } from './player-repo.ts';
import { loadPartySession } from './party-session-repo.ts';
import { finalDungeonStage } from '../../domain/party/instance.ts';
import { RED_EDGE_INCIDENT_CONTRIBUTION_ENABLED } from '../../shared/config.ts';
import { beginContributionAction, grant } from '../../domain/sect-contribution.ts';
import { INCIDENT_CONTRIBUTION_NOTES, type IncidentRewardClaim, type IncidentContributionStatus } from '../../domain/world-incident/consequences.ts';

export const BOOK_KEY = 'world_incident:book';
export const ledgerKey = (id: string): string => 'world_incident:rec:' + id;
/** 账页与索引的硬上限：超过就拒收，而不是无限增长 */
export const MAX_INCIDENTS = 200;
export const MAX_CONTRIBUTIONS_PER_INCIDENT = 400;
export const MAX_ROOT_CAUSES = 400;
export const MAX_DAY_COUNTERS = 60;

export interface IncidentBook { readonly v: 1; readonly seq: number; readonly ids: readonly string[]; readonly rootCausesUsed: readonly string[]; readonly startedByDay: Readonly<Record<string, number>> }
export interface StoredReceipt {
  readonly actorId: string; readonly requestId: string; readonly fingerprint: string; readonly incidentId: string; readonly phase: IncidentPhase;
  readonly kind: ContributionKind; readonly amount: number; readonly points: number; readonly sourceReceiptId: string; readonly text: string; readonly at: number;
}
export interface IncidentLedger {
  readonly pgxPolicy?:IncidentPolicySnapshot;
  /** Absent on pre-F settled history: read-only, never silently backpaid. */
  readonly settlement?: IncidentSettlement;
  readonly v: 1;
  readonly record: IncidentRecord;
  /** 开事件时的世界刻：异兆过了多少刻 = 当前世界刻 − 它 */
  readonly openedTick: number;
  readonly contributions: readonly Contribution[];
  /** 键 = actorId|requestId */
  readonly receipts: Readonly<Record<string, StoredReceipt>>;
  /** 这件事已写出的正式事件 id（按写出顺序） */
  readonly eventIds: readonly number[];
}

export class LedgerInvalid extends Error {
  readonly key: string;
  constructor(key: string, why: string) { super('world_incident_ledger_invalid:' + key + ':' + why); this.key = key; }
}

const isInt = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x);
const isNonNeg = (x: unknown): x is number => isInt(x) && x >= 0;
const isId = (x: unknown): x is string => typeof x === 'string' && /^[a-z][a-z0-9_]{0,63}$/.test(x);
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);

/* ───────────── 读写与结构校验（坏档拒绝，不改写） ───────────── */

function readMeta(key: string): string | undefined {
  const row = readProjectionGet('SELECT value FROM world_meta WHERE key = ?',key) as { value: string } | undefined;
  return row?.value;
}
function writeMeta(key: string, value: unknown): void {
  getDb().prepare('INSERT INTO world_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, JSON.stringify(value));
}
const emptyBook = (): IncidentBook => ({ v: 1, seq: 0, ids: [], rootCausesUsed: [], startedByDay: {} });

export function parseBook(text: string | undefined): IncidentBook {
  if (text === undefined) return emptyBook();
  let raw: unknown; try { raw = JSON.parse(text); } catch { throw new LedgerInvalid(BOOK_KEY, 'json'); }
  if (!isObj(raw) || raw['v'] !== 1 || !isNonNeg(raw['seq'])) throw new LedgerInvalid(BOOK_KEY, 'shape');
  const ids = raw['ids'], roots = raw['rootCausesUsed'], days = raw['startedByDay'];
  if (!Array.isArray(ids) || ids.length > MAX_INCIDENTS || ids.some((x) => !isId(x)) || new Set(ids).size !== ids.length) throw new LedgerInvalid(BOOK_KEY, 'ids');
  if (!Array.isArray(roots) || roots.length > MAX_ROOT_CAUSES || roots.some((x) => typeof x !== 'string' || !x || x.length > 64) || new Set(roots).size !== roots.length) throw new LedgerInvalid(BOOK_KEY, 'roots');
  if (!isObj(days) || Object.keys(days).length > MAX_DAY_COUNTERS || Object.entries(days).some(([k, v]) => !/^\d{1,9}$/.test(k) || !isNonNeg(v))) throw new LedgerInvalid(BOOK_KEY, 'days');
  return { v: 1, seq: raw['seq'] as number, ids: ids as string[], rootCausesUsed: roots as string[], startedByDay: days as Record<string, number> };
}

export function parseLedger(id: string, text: string | undefined): IncidentLedger | undefined {
  if (text === undefined) return undefined;
  const key = ledgerKey(id);
  let raw: unknown; try { raw = JSON.parse(text); } catch { throw new LedgerInvalid(key, 'json'); }
  if (!isObj(raw) || raw['v'] !== 1 || !isNonNeg(raw['openedTick']) || !isObj(raw['record']) || !Array.isArray(raw['contributions']) || !isObj(raw['receipts']) || !Array.isArray(raw['eventIds'])) throw new LedgerInvalid(key, 'shape');
  const record = raw['record'] as unknown as IncidentRecord;
  if (!isObj(record.incident) || record.incident.id !== id || !isObj(record.results) || !isObj(record.windows) || recordViolations(record).length) throw new LedgerInvalid(key, 'record');
  const list = raw['contributions'] as unknown[];
  if (list.length > MAX_CONTRIBUTIONS_PER_INCIDENT) throw new LedgerInvalid(key, 'too_many_contributions');
  const template = incidentTemplateOf(record.incident.templateId), regional = template?.regional;
  const participants = regional?.participants;
  const keys = new Set<string>();
  const supported = new Set<IncidentPhase>();
  for (const value of list) {
    if (!isObj(value)) throw new LedgerInvalid(key, 'contribution_shape');
    const c = value as unknown as Contribution;
    const k = contributionKey(c);
    if (c.incidentId !== id || contributionViolations(c).length || keys.has(k)) throw new LedgerInvalid(key, 'contribution');
    if (participants && (!c.sectId || !participants.sects.includes(c.sectId) || !regional!.acceptedKinds.includes(c.kind)
      || c.visibility !== (c.actorKind === 'npc' ? 'sect' : 'self'))) throw new LedgerInvalid(key, 'contribution_participant');
    if (participants && c.actorKind === 'npc') {
      const support = template?.npcSupport?.[c.phase as ActionPhaseKey];
      if (!support || c.kind !== support.kind || c.amount !== support.amount || supported.has(c.phase)) throw new LedgerInvalid(key, 'contribution_support');
      supported.add(c.phase);
    }
    keys.add(k);
  }
  const receipts = raw['receipts'] as Record<string, unknown>;
  if (Object.keys(receipts).length > MAX_CONTRIBUTIONS_PER_INCIDENT) throw new LedgerInvalid(key, 'too_many_receipts');
  for (const [k, v] of Object.entries(receipts)) {
    if (!isObj(v) || typeof v['actorId'] !== 'string' || typeof v['requestId'] !== 'string' || k !== v['actorId'] + '|' + v['requestId'] || typeof v['fingerprint'] !== 'string'
        || v['incidentId'] !== id || typeof v['text'] !== 'string' || !isNonNeg(v['points']) || !isNonNeg(v['amount']) || !isNonNeg(v['at']) || typeof v['sourceReceiptId'] !== 'string' || !keys.has(
          contributionKey({ incidentId: id, actorKind: 'player', actorId: v['actorId'] as string, phase: v['phase'] as IncidentPhase, sourceReceiptId: v['sourceReceiptId'] as string }))) throw new LedgerInvalid(key, 'receipt');
  }
  const eventIds = raw['eventIds'] as unknown[];
  if (eventIds.length > 4096 || eventIds.some((x) => !isInt(x) || x <= 0)) throw new LedgerInvalid(key, 'event_ids');
  if(raw['pgxPolicy']!==undefined){const restored=restoreIncidentPolicy(raw['pgxPolicy'],(raw['pgxPolicy'] as IncidentPolicySnapshot).worldId,record);if(!restored.ok)throw new LedgerInvalid(key,restored.reason);}
  if(raw['settlement'] !== undefined){const t=raw['pgxPolicy']?incidentTemplateForLedger(raw as unknown as IncidentLedger):template;if(!t||!validSettlement(raw['settlement'],t,record,list as Contribution[],eventIds as number[]))throw new LedgerInvalid(key,'settlement');}
  return raw as unknown as IncidentLedger;
}

/** 读一件事的账（不在事务里：给展示 / 测试用）。账不合法抛 `LedgerInvalid`；没有这件事返回 undefined */
export function incidentTemplateForLedger(ledger:IncidentLedger):IncidentTemplate|undefined{
  if(!ledger.pgxPolicy)return incidentTemplateOf(ledger.record.incident.templateId);
  const restored=incidentPolicyForLedger(ledger,ledger.pgxPolicy.worldId);
  if(!restored.ok)throw new LedgerInvalid(ledgerKey(ledger.record.incident.id),restored.reason);return restored.packet.template;
}
/** PGX shares the original incident transaction. It must never be nested in Runtime's world transaction. */
export function pgxIncidentTransaction<T>(ctx:EvalContext,work:(tx:TransactionContext)=>T):T{return incidentTransaction(ctx,()=>work(currentTransactionContext()));}
export function savePgxIncidentLedger(tx:TransactionContext,ledger:IncidentLedger):void{
  assertTransactionContext(tx);if(!ledger.pgxPolicy||!parseLedger(ledger.record.incident.id,JSON.stringify(ledger)))throw Error('invalid_pgx_incident');writeMeta(ledgerKey(ledger.record.incident.id),ledger);
}
const projectedLedgers=new WeakMap<object,Map<string,{text:string;value:IncidentLedger}>>();
const projectedPolicies=new WeakMap<IncidentLedger,ReturnType<typeof restoreIncidentPolicy>>();
function freezeRead<T>(value:T):T{if(value&&typeof value==='object'){for(const child of Object.values(value))freezeRead(child);Object.freeze(value);}return value;}
/** Only Repository-owned immutable records from an actual SQLite read-only snapshot can reuse decoding. */
export function incidentPolicyForLedger(ledger:IncidentLedger,worldId:string):ReturnType<typeof restoreIncidentPolicy>{
 const prior=projectedPolicies.get(ledger);if(prior&&ledger.pgxPolicy?.worldId===worldId)return prior;
 return restoreIncidentPolicy(ledger.pgxPolicy,worldId,ledger.record);
}
export function loadIncidentLedger(id:string):IncidentLedger|undefined{
 if(!isReadProjection())return parseLedger(id,readMeta(ledgerKey(id)));return loadIncidentLedgerView(id);
}
/** Fresh SQL bytes, independently validated immutable projection; never used as a write plan. */
export function loadIncidentLedgerView(id:string):IncidentLedger|undefined{
 if(typeof id!=='string')return readIncidentLedgerView(id);
 return memoUnchangedWorldMeta('incident-ledger/'+id,()=>readIncidentLedgerView(id));
}
function readIncidentLedgerView(id:string):IncidentLedger|undefined{
 const text=readMeta(ledgerKey(id));
 const db=getDb();let cache=projectedLedgers.get(db);if(!cache){cache=new Map();projectedLedgers.set(db,cache);}
 if(text===undefined){cache.delete(id);return undefined;}
 const prior=cache.get(id);if(prior?.text===text)return prior.value;
 const value=parseLedger(id,text);if(!value)return value;freezeRead(value);
 if(value.pgxPolicy)projectedPolicies.set(value,freezeRead(restoreIncidentPolicy(value.pgxPolicy,value.pgxPolicy.worldId,value.record)));
 if(cache.size>=32)cache.delete(cache.keys().next().value!);cache.set(id,{text,value});return value;
}
export function loadIncidentBook(): IncidentBook { return parseBook(readMeta(BOOK_KEY)); }

/* ───────────── 评估与开事件 ───────────── */

export interface EvalContext {
  readonly world: WorldState;
  /** 现在的真实时间（UTC 毫秒） */
  readonly nowUtc: number;
  /** 世界当前是否因无人在线而冻结（由调用方按世界闲置控制器注入） */
  readonly worldFrozen: boolean;
  /** 开放中宗门的事务堂地点：scene 受众的事件发往这里 */
  readonly offices: readonly string[];
}
export interface EvalOutcome { readonly ok: true; readonly advanced: boolean; readonly phase: IncidentPhase; readonly revision: number; readonly eventIds: readonly number[] }
export type EvalResult = EvalOutcome | { readonly ok: false; readonly code: 'no_such_incident' | 'ledger_invalid' | 'bad_template' };

/** 事务内：把一件事评估一次（至多推进一个阶段），推进了就写账与正式事件。返回新的账本 */
/** 本事务里有占用官道的地区型事件了结 ⇒ 提交后撤下「官道被占用」标记 */
type IncidentPatch = IncidentWorldPatch & { routeOccupationEnded?: true };

function evaluateInTx(id: string, ledger: IncidentLedger, tpl: IncidentTemplate, ctx: EvalContext, patch:IncidentPatch): { ledger: IncidentLedger; advanced: boolean; newEventIds: number[] } {
  const a = advanceIncident(tpl, ledger.record, {
    nowUtc: ctx.nowUtc, worldTick: ctx.world.tick, worldFrozen: ctx.worldFrozen, rumorAgeTicks: Math.max(0, ctx.world.tick - ledger.openedTick),
    advancesSoFar: 0, contributions: ledger.contributions, windowScale: WORLD_INCIDENT_WINDOW_SCALE
  });
  if (!a.plan.advance) return { ledger, advanced: false, newEventIds: [] };
  const offices = tpl.regional ? [] : ctx.offices;
  const participants = tpl.regional?.participants;
  const events = incidentGameEvents(a.events, offices, tpl.scope, participants);
  const ids = appendEventsWithIds(ctx.world, events).ids;
  const result = a.record.incident.status === 'settled' ? writeIncidentSettlement(tpl, a.record, ledger.contributions, ctx.world, ctx.nowUtc,
    ids[participants ? events.findLastIndex(e => e.delivery?.kind === 'internal') : 1+offices.length]!, patch,
    ledger.pgxPolicy?.meta.eligibleInstitutions.includes(a.record.incident.scope.id??'')?a.record.incident.scope.id:undefined) : undefined;
  if (result && tpl.regional?.occupiesRoute) patch.routeOccupationEnded = true;
  const newEventIds = [...ids, ...(result?.eventIds ?? [])];
  const next: IncidentLedger = { ...ledger, record: a.record, ...(result ? {settlement: result.settlement} : {}), eventIds: [...ledger.eventIds, ...newEventIds] };
  writeMeta(ledgerKey(id), next);
  return { ledger: next, advanced: true, newEventIds };
}

function incidentTransaction<T>(ctx:EvalContext,fn:(patch:IncidentPatch)=>T):T {
  const patch:IncidentPatch={vars:{},facts:{}};
  const result=transaction(()=>fn(patch),true);
  publishIncidentPatch(ctx.world,patch);
  if (patch.routeOccupationEnded) delete ctx.world.routeBlockadeActive;
  return result;
}

/** 评估一件事（惰性、幂等；tick / 读取 / 提交 / 启动都可以调）。开关关闭时也照常评估——否则进行中的事会永远悬着（W11） */
export function evaluateIncident(id: string, ctx: EvalContext): EvalResult {
  try {
    const ledger = loadIncidentLedger(id), tpl = ledger && incidentTemplateForLedger(ledger);
    if (ledger && tpl && !advanceIncident(tpl, ledger.record, {nowUtc:ctx.nowUtc,worldTick:ctx.world.tick,worldFrozen:ctx.worldFrozen,rumorAgeTicks:Math.max(0,ctx.world.tick-ledger.openedTick),advancesSoFar:0,contributions:ledger.contributions,windowScale:WORLD_INCIDENT_WINDOW_SCALE}).plan.advance) {
      const i = ledger.record.incident;
      return {ok:true,advanced:false,phase:i.phase,revision:i.revision,eventIds:[]};
    }
  } catch (e) { if (e instanceof LedgerInvalid) return {ok:false,code:'ledger_invalid'}; throw e; }
  return incidentTransaction(ctx,(patch) => {
    let ledger: IncidentLedger | undefined;
    try { ledger = parseLedger(id, readMeta(ledgerKey(id))); } catch (e) { if (e instanceof LedgerInvalid) return { ok: false, code: 'ledger_invalid' } as const; throw e; }
    if (!ledger) return { ok: false, code: 'no_such_incident' } as const;
    const tpl = incidentTemplateForLedger(ledger);
    if (!tpl) return { ok: false, code: 'bad_template' } as const;
    const r = evaluateInTx(id, ledger, tpl, ctx,patch);
    return { ok: true, advanced: r.advanced, phase: r.ledger.record.incident.phase, revision: r.ledger.record.incident.revision, eventIds: r.newEventIds } as const;
  });
}
/** 把所有进行中的事各评估一次；坏账只跳过那一件，不影响别的 */
export function evaluateAllIncidents(ctx: EvalContext): Array<{ id: string; result: EvalResult }> {
  let ids: readonly string[];
  try { ids = loadIncidentBook().ids; } catch (e) { throw e; }
  const out: Array<{ id: string; result: EvalResult }> = [];
  let routeOccupied = false;
  for (const id of ids) {
    let incident;
    try { incident = loadIncidentLedger(id)?.record.incident; } catch { out.push({ id, result: { ok: false, code: 'ledger_invalid' } }); continue; }
    if (!incident) { out.push({id,result:{ok:false,code:'ledger_invalid'}}); continue; }
    if (incident.status === 'active') {
      const result = evaluateIncident(id, ctx);
      out.push({ id, result });
      if (incidentTemplateOf(incident.templateId)?.regional?.occupiesRoute && (!result.ok || result.phase !== 'settlement')) routeOccupied = true;
    }
  }
  if (routeOccupied) ctx.world.routeBlockadeActive = true;
  else delete ctx.world.routeBlockadeActive;
  return out;
}

export interface OpenInput {
  readonly catalog?:IncidentTemplateCatalog;readonly pgxPolicy?:IncidentPolicySnapshot;readonly policyFor?:(id:string)=>IncidentPolicySnapshot;readonly onOpened?:(tx:TransactionContext,incidentId:string)=>void;
  readonly templateId: string; readonly nowUtc: number; readonly world: WorldState; readonly switchOn: boolean; readonly triggerFactTrue: boolean;
  readonly causeEventIds: readonly number[]; readonly rootCauseId: string; readonly hop: number; readonly offices: readonly string[];
  /** 地区型事件：只认这个事件 id 之后的开局源（运行时每次启动 / 开关打开时锚定） */
  readonly regionalAfterEventId?:number;
}
export type OpenResult = { readonly ok: true; readonly incidentId: string; readonly eventIds: readonly number[] } | { readonly ok: false; readonly reason: StartRefusal | 'unknown_template' | 'ledger_invalid' | 'book_full' };

export function openIncident(input: OpenInput): OpenResult {
  const tpl = (input.catalog?incidentCatalogTemplateOf(input.catalog,input.templateId):incidentTemplateOf(input.templateId)) as IncidentTemplate|undefined;
  if (!tpl) return { ok: false, reason: 'unknown_template' };
  const result = transaction((): OpenResult => {
    let book: IncidentBook; const ledgers: IncidentLedger[] = [];
    try {
      book = parseBook(readMeta(BOOK_KEY));
      for (const id of book.ids) { const l = parseLedger(id, readMeta(ledgerKey(id))); if (!l) throw new LedgerInvalid(ledgerKey(id), 'missing'); ledgers.push(l); }
    } catch (e) { if (e instanceof LedgerInvalid) return { ok: false, reason: 'ledger_invalid' }; throw e; }
    if (book.ids.length >= MAX_INCIDENTS) return { ok: false, reason: 'book_full' };
    const active = ledgers.filter((l) => l.record.incident.status === 'active');
    const incidentId = tpl.id + '_' + (book.seq + 1);
    const day = String(input.world.day);
    if(tpl.regional&&input.switchOn){
      // 地区型事件：开局条件此刻为真、开局源有效且晚于锚点、因果与根因只能指向这条源
      const source=evaluateFact(input.world,tpl.triggerFact).truth===true?recentRegionalSource(input.world,tpl.regional):undefined;
      if(source===undefined||input.regionalAfterEventId===undefined||source<=input.regionalAfterEventId
        ||input.causeEventIds.length!==1||input.causeEventIds[0]!==source||input.rootCauseId!==regionalRootCause(tpl.regional,source)||input.hop!==0){
        return {ok:false,reason:'trigger_not_met'};
      }
    }
    const r = startIncident(tpl, {
      switchOn: input.switchOn, triggerFactTrue: input.triggerFactTrue, incidentId, nowUtc: input.nowUtc, causeEventIds: input.causeEventIds, rootCauseId: input.rootCauseId, hop: input.hop,
      activeCount: active.length, sameTemplateActive: active.some((l) => l.record.incident.templateId === tpl.id), rootCausesUsed: book.rootCausesUsed, startedToday: book.startedByDay[day] ?? 0
    },input.catalog);
    if (!r.ok) return { ok: false, reason: r.reason };
    if (regionalTemplateIssues(tpl).length) return { ok: false, reason: 'bad_template' };
    const opening=incidentGameEvents(r.events,tpl.regional?[]:input.offices,tpl.scope,tpl.regional?.participants);
    if(tpl.regional)opening[0]!.causeEventId=input.causeEventIds[0];
    const eventIds = appendEventsWithIds(input.world, opening).ids;
    writeMeta(ledgerKey(incidentId), { v: 1, ...(input.policyFor?{pgxPolicy:input.policyFor(incidentId)}:input.pgxPolicy?{pgxPolicy:input.pgxPolicy}:{}), record: r.record, openedTick: input.world.tick, contributions: [], receipts: {}, eventIds } satisfies IncidentLedger);
    // 只保留最近 MAX_DAY_COUNTERS 个世界日的计数：旧的日子不会再来
    const days = { ...book.startedByDay, [day]: (book.startedByDay[day] ?? 0) + 1 };
    const keep = Object.keys(days).map(Number).sort((a, b) => b - a).slice(0, MAX_DAY_COUNTERS);
    const startedByDay = Object.fromEntries(keep.map((d) => [String(d), days[String(d)]!]));
    writeMeta(BOOK_KEY, { v: 1, seq: book.seq + 1, ids: [...book.ids, incidentId], rootCausesUsed: book.rootCausesUsed.includes(input.rootCauseId) ? book.rootCausesUsed : [...book.rootCausesUsed, input.rootCauseId], startedByDay } satisfies IncidentBook);
    input.onOpened?.(currentTransactionContext(),incidentId);
    return { ok: true, incidentId, eventIds };
  }, true);
  if (result.ok && tpl.regional?.occupiesRoute) input.world.routeBlockadeActive = true;
  return result;
}

/* ───────────── 贡献：同事务扣除 + 入账 ───────────── */

export type ContributeCode = keyof typeof CONTRIBUTION_MESSAGES;
export type ContributeResult =
  | { readonly ok: true; readonly replayed: boolean; readonly receipt: StoredReceipt; readonly player?: Player }
  | { readonly ok: false; readonly code: ContributeCode; readonly message: string };
const refuse = (code: ContributeCode) => ({ ok: false as const, code, message: CONTRIBUTION_MESSAGES[code] ?? code });

export interface ContributeContext extends EvalContext { readonly switchOn: boolean }

export function contributeToIncident(plan: ContributionPlan, ctx: ContributeContext): ContributeResult {
  return incidentTransaction(ctx,(patch): ContributeResult => {
    let ledger: IncidentLedger | undefined;
    try { ledger = parseLedger(plan.incidentId, readMeta(ledgerKey(plan.incidentId))); } catch (e) { if (e instanceof LedgerInvalid) return refuse('ledger_invalid'); throw e; }
    if (!ledger) return refuse('no_such_incident');
    const tpl = incidentTemplateForLedger(ledger);
    if (!tpl) return refuse('no_such_incident');
    const regional = tpl.regional, participants = regional?.participants;
    const verified = participants ? loadPlayerById(plan.owner) : undefined;
    const memberConfig = verified && regional ? regionalMember(regional, verified) : undefined;
    if (participants && !memberConfig) return refuse('no_such_incident');
    // ① 重放：同一个 requestId 同样内容 = 回放回执（什么也不写，不看期限）；内容变了 = 冲突
    const old = ledger.receipts[plan.owner + '|' + plan.requestId];
    if (old) return old.fingerprint === plan.fingerprint ? { ok: true, replayed: true, receipt: old } : refuse('request_conflict');
    // ② 惰性评估：到期的阶段先收场；评估的写入随本事务一起提交，即使下面拒绝了这份贡献
    ledger = evaluateInTx(plan.incidentId, ledger, tpl, ctx,patch).ledger;
    const rec = ledger.record, inc = rec.incident;
    if(ledger.pgxPolicy)return refuse('receipt_invalid');
    if (!ctx.switchOn) return refuse('feature_off');
    if (tpl.regional && (!regionalAccepts(tpl.regional, plan.kind) || plan.duty)) return refuse('kind_not_allowed');
    if (plan.revision !== inc.revision) return refuse('stale_revision');
    const gate = contributionRefusal(rec, plan.kind, ctx.nowUtc);
    if (gate) return refuse(gate);
    const phase = inc.phase as ActionPhaseKey, phaseRule = tpl.phases[phase];
    const weight = phaseRule.weights[plan.kind], cap = phaseRule.amountCap[plan.kind], window = rec.windows[phase];
    if (weight === undefined || cap === undefined || !window || inc.phaseDeadlineUtc === undefined) return refuse('kind_not_allowed');
    // 时钟倒退到窗口开启之前：这份贡献必然落在窗口外、统计时不会计，所以不收东西
    if (ctx.nowUtc < window.openedAt) return refuse('window_not_open');
    if (plan.amount > cap) return refuse('over_amount_cap');
    const configuredSupport = tpl.npcSupport?.[phase];
    // A private stage can receive one bounded contribution from either side's configured NPC.
    const needsSupport = configuredSupport && !ledger.contributions.some(c =>
      c.phase === phase && c.actorKind === 'npc' && (participants || c.actorId === configuredSupport.actorId));
    const scopedSupport = participants && needsSupport
      ? [memberConfig!.id, ...participants.sects.filter(id => id !== memberConfig!.id)]
        .map(sectId => ({ sectId, actorId: incidentSectNpc(ctx.world, sectId, participants.supportRole) })).find(s => s.actorId !== undefined)
      : undefined;
    const npcSupportId = participants ? scopedSupport?.actorId : configuredSupport?.actorId;
    const support = needsSupport && npcSupportId ? { ...configuredSupport, actorId: npcSupportId } : undefined;
    if (ledger.contributions.length + (support ? 2 : 1) > MAX_CONTRIBUTIONS_PER_INCIDENT) return refuse('ledger_full');
    // ③ 个人在本阶段还能再得几分：交了也不入账的东西不收
    const mine = tallyPhase(tpl, inc.id, phase, window.openedAt, inc.phaseDeadlineUtc, ledger.contributions).byActor['player:' + plan.owner] ?? 0;
    const remaining = phaseRule.actorCap - mine, points = weight * plan.amount;
    if (remaining <= 0) return refuse('actor_cap_reached');
    if (points > remaining) return refuse('would_exceed_actor_cap');
    // ④ 本人、本宗（验证当刻冻结）
    const fresh = verified ?? loadPlayerById(plan.owner);
    if (!fresh) return refuse('player_missing');
    if (memberConfig && sectClosedRefusal(memberConfig)) return refuse('sect_closed');
    if (regional && !regionalCanContribute(regional, fresh)) return { ...refuse('incident_wrong_region'), message: regional.wrongRegionText };
    const member = sectRankOf(fresh) ? selectedSectId(fresh) : undefined;
    if (plan.rule.requiresSect) {
      if (!member) return refuse('sect_required');
      if (sectClosedRefusal(sectConfig(member))) return refuse('sect_closed');
    }
    const dutyRefusal = incidentDutyRefusal(fresh,ctx.world,inc.templateId,inc.phase,plan);
    if (dutyRefusal) return refuse(dutyRefusal);
    // ⑤ 付出 / 回执：先全部验证，再动手
    const cost = planCost(plan);
    let sourceReceiptId = '';
    if (plan.rule.via === 'event') {
      const eventId = plan.receiptEventId!;
      const row = readProjectionGet('SELECT at, kind, audience, actor, loc, memo FROM world_events WHERE id = ?',eventId) as { at: number; kind: string; audience: string; actor: string | null; loc: string | null; memo: number | null } | undefined;
      const places = INCIDENT_REGION_LOCATIONS[inc.scope.id ?? ''] ?? [];
      if (!row || row.kind !== plan.rule.eventKind || row.audience !== 'self' || row.actor !== plan.owner || !(row.memo === 1 || row.memo === 2)
          || row.loc === null || !places.includes(row.loc) || row.at < window.openedAt || row.at >= inc.phaseDeadlineUtc || row.at > ctx.nowUtc) return refuse('receipt_invalid');
      sourceReceiptId = 'event:' + eventId;
      const dup = contributionKey({ incidentId: inc.id, actorKind: 'player', actorId: plan.owner, phase: inc.phase, sourceReceiptId });
      if (ledger.contributions.some((c) => contributionKey(c) === dup)) return refuse('receipt_used');
    } else if (plan.rule.via === 'party') {
      let s; try { s = loadPartySession(plan.instanceId!); } catch { return refuse('receipt_invalid'); }
      const memberKey = 'player:' + plan.owner, participation = s?.participation[memberKey];
      if (!s || !(INCIDENT_CHALLENGES[inc.templateId] ?? []).includes(s.templateId)
        || s.phase !== 'settled' || !finalDungeonStage(s) || s.battle.ended !== 'player_won'
        || !s.roster.some(m => m.kind === 'player' && m.id === plan.owner)
        || !participation || participation.actions < 1 || participation.rewardEligibility !== 'eligible'
        || s.createdAt < window.openedAt || s.updatedAt < s.createdAt || s.updatedAt >= inc.phaseDeadlineUtc || s.updatedAt > ctx.nowUtc) return refuse('receipt_invalid');
      sourceReceiptId = 'party:' + s.id;
      const dup = contributionKey({incidentId:inc.id,actorKind:'player',actorId:plan.owner,phase:inc.phase,sourceReceiptId});
      if (ledger.contributions.some(c => contributionKey(c) === dup)) return refuse('receipt_used');
    } else if (plan.rule.via === 'stones') {
      if (!canChangeStones(fresh, { low: -cost.stones })) return refuse('insufficient');
    } else if (itemCount(fresh, cost.item!) < cost.count) return refuse('insufficient');
    // ⑥ 动手：同一事务里扣除、写回执事件、记账
    if (plan.rule.via === 'stones') { if (!changeStones(fresh, { low: -cost.stones })) throw new Error('world_incident_wallet_changed'); }
    else if (plan.rule.via === 'items') { if (!removeItem(fresh, cost.item!, cost.count)) throw new Error('world_incident_inventory_changed'); }
    const text = contributionLine(tpl, plan.kind, points);
    const selfEvent: GameEvent = { t: 'sys', text, audience: 'self', actor: plan.owner, loc: fresh.loc, memo: true };
    const receiptEventId = appendEventsWithIds(ctx.world, [selfEvent]).ids[0]!;
    if (plan.rule.via === 'stones' || plan.rule.via === 'items') sourceReceiptId = 'event:' + receiptEventId;
    const contribution: Contribution = {
      incidentId: inc.id, phase: inc.phase, actorKind: 'player', actorId: plan.owner, ...(member === undefined ? {} : { sectId: member }), sourceReceiptId,
      kind: plan.kind, amount: plan.amount, validatedAt: ctx.nowUtc, visibility: 'self'
    };
    const bad = contributionViolations(contribution);
    if (bad.length) throw new Error('world_incident_contribution_invalid:' + bad.join(','));
    const receipt: StoredReceipt = {
      actorId: plan.owner, requestId: plan.requestId, fingerprint: plan.fingerprint, incidentId: inc.id, phase: inc.phase, kind: plan.kind, amount: plan.amount, points,
      sourceReceiptId, text, at: ctx.nowUtc
    };
    const contributions = [...ledger.contributions, contribution];
    const eventIds = [...ledger.eventIds, receiptEventId];
    if (support) {
      const events = incidentGameEvents([{ kind: 'support', audience: 'world', phase, text: support.text }], [], tpl.scope, participants);
      const supportEventIds = appendEventsWithIds(ctx.world, events).ids;
      contributions.push({ incidentId: inc.id, phase, actorKind: 'npc', actorId: support.actorId, kind: support.kind,
        ...(scopedSupport ? { sectId: scopedSupport.sectId } : {}), amount: support.amount,
        sourceReceiptId: 'event:' + supportEventIds[0]!, validatedAt: ctx.nowUtc, visibility: participants ? 'sect' : 'public' });
      eventIds.push(...supportEventIds);
    }
    const next: IncidentLedger = {
      ...ledger, contributions, receipts: { ...ledger.receipts, [plan.owner + '|' + plan.requestId]: receipt }, eventIds
    };
    if (plan.rule.via === 'stones' || plan.rule.via === 'items') savePlayerPreservingPresence(fresh);
    writeMeta(ledgerKey(inc.id), next);
    return { ok: true, replayed: false, receipt, player: fresh };
  });
}

/** 这个玩家在这件事里已入账的贡献（给面板 / 测试读；只含本人） */
export function contributionsOf(ledger: IncidentLedger, actorId: string): readonly Contribution[] {
  return ledger.contributions.filter((c) => c.actorKind === 'player' && c.actorId === actorId);
}

export interface IncidentRewardReceipt {readonly owner:string;readonly incidentId:string;readonly requestId:string;readonly key:string;readonly merit:number;readonly stones:number;readonly sectId?:string;readonly eventId:number;readonly at:number;readonly sectContribution?:number;readonly contributionStatus?:IncidentContributionStatus}
export type ClaimResult = {ok:true;replayed:boolean;receipt:IncidentRewardReceipt;player?:Player}|{ok:false;code:string;message:string};
/** Already earned entitlements remain claimable OFF. No user-supplied amounts or sect destination. */
export function claimIncidentReward(plan:IncidentClaimPlan,ctx:EvalContext):ClaimResult {
 return incidentTransaction(ctx,(patch):ClaimResult=>{
  let l:IncidentLedger|undefined;try{l=loadIncidentLedger(plan.incidentId);}catch(e){if(e instanceof LedgerInvalid)return refuse('ledger_invalid');throw e;}
  if(!l)return refuse('no_such_incident');const t=incidentTemplateForLedger(l);if(!t)return refuse('no_such_incident');
  if (t.regional?.participants && !Object.hasOwn(l.settlement?.rewards ?? {},plan.owner)) {
   const viewer=loadPlayerById(plan.owner);
   if (!viewer || !regionalMember(t.regional,viewer)) return refuse('no_such_incident');
  }
  l=evaluateInTx(plan.incidentId,l,t,ctx,patch).ledger;
  if(plan.revision!==l.record.incident.revision)return refuse('stale_revision');
  if(l.record.incident.status!=='settled')return refuse('not_settled');const settled=l.settlement;if(!settled)return refuse('legacy_settlement');
  if(!Object.hasOwn(settled.rewards,plan.owner))return refuse('no_reward');const reward=settled.rewards[plan.owner]!;
  const receipt=(claim:IncidentSettlement['claims'][string]):IncidentRewardReceipt=>{
   const {sectContribution:offered,...original}=reward;
   return {owner:plan.owner,incidentId:plan.incidentId,...original,...claim};
  };
  if(Object.hasOwn(settled.claims,plan.owner))return {ok:true,replayed:true,receipt:receipt(settled.claims[plan.owner]!)};
  if(ctx.nowUtc<settled.at)return refuse('window_not_open');const p=loadPlayerById(plan.owner);if(!p)return refuse('player_missing');
  if(!canChangeStones(p,{low:reward.stones}))return refuse('wallet_full');
  const events:GameEvent[]=[];
  let contributionStatus:IncidentContributionStatus|undefined,sectContribution=0;
  if(reward.sectContribution!==undefined){
   contributionStatus=!RED_EDGE_INCIDENT_CONTRIBUTION_ENABLED?'feature_off':!reward.sectId?'no_sect':
    !sectRankOf(p)||selectedSectId(p)!==reward.sectId?'sect_changed':sectClosedRefusal(sectConfig(reward.sectId))?'sect_closed':reward.sectContribution===0?'below_threshold':'granted';
   if(contributionStatus==='granted'){
    const paid=grant(beginContributionAction(p,events),'event_reward',reward.sectContribution,'incident:'+plan.incidentId);
    if(!paid.ok)return {ok:false,code:'contribution_invalid',message:'本宗贡献账目无法核对，本次奖励尚未领取，请稍后重试。'};
    sectContribution=reward.sectContribution;
   }
  }
  if(!changeStones(p,{low:reward.stones}))throw new Error('world_incident_reward_wallet_changed');
  events.push({t:'good',text:'此役功勋已兑现：'+reward.stones+'下品灵石。'+(contributionStatus?'本宗贡献+'+sectContribution+'；'+INCIDENT_CONTRIBUTION_NOTES[contributionStatus]+'。':''),audience:'self',actor:p.id,loc:p.loc,memo:true,causeEventId:settled.eventId});
  const ids=appendEventsWithIds(ctx.world,events.map(e=>({...e,causeEventId:settled.eventId}))).ids,eventId=ids.at(-1)!;
  const claim:IncidentRewardClaim={requestId:plan.requestId,at:ctx.nowUtc,eventId,stones:reward.stones,...(contributionStatus?{sectContribution,contributionStatus}:{})};savePlayerPreservingPresence(p);
  writeMeta(ledgerKey(plan.incidentId),{...l,settlement:{...settled,claims:{...settled.claims,[plan.owner]:claim}},eventIds:[...l.eventIds,...ids]} satisfies IncidentLedger);
  return {ok:true,replayed:false,receipt:receipt(claim),player:p};
 });
}
