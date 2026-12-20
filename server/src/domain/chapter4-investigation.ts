/** EXP-02-B: all evidence and rewards belong to the acting player's strict private ledger. */
import {CHAPTER4_DIPLOMACY as D,type Chapter4DiplomacyRecord} from './data/chapter4-diplomacy.ts';
import type { Chapter4CombatRecord } from './data/chapter4-challenge.ts';
import type { GameEvent, GameState, Player, WorldState } from './types.ts';
import { CHAPTER4_INVESTIGATION as CONFIG, CHAPTER4_STEPS, CHAPTER4_STEP_CONTENT, CHAPTER4_REMEDY,
  type Chapter4Step, type Chapter4LeadSource, type Chapter4Fact, type Chapter4Solution } from './data/chapter4-investigation.ts';
import { chapter2PersonalStoryFact } from './chapter2-story.ts';
import { CHAPTER4_BRIDGE_LEADS } from './data/story-bridges.ts';
import { bridgeKnown } from './story-bridge.ts';
import { chapter3PersonalStoryFact, chapter3TournamentDeedFact } from './chapter3-personal-facts.ts';
import { playerStage } from './cultivation/player-stage.ts';
import { compareCultivation } from './cultivation/stage.ts';
import { realmExpansionOpen } from './data/realm-expansion.ts';
import { sectConfig } from './data/sects.ts';
import { selectedSectId } from './sect-account.ts';
import { isSectMember } from './sect-membership.ts';
import { npcDefOf } from './npc-registry.ts';
import { isAsleep } from './npc-schedule.ts';
import {REPUTATION_RULES} from './data/chapter-coupling.ts';
import { canChangeStones, changeStones } from './stone-wallet.ts';

export interface Chapter4Receipt {
  step: Chapter4Step; requestId: string; revision: number; day: number; paidLow: number;
}
export interface Chapter4RewardReceipt { key: string; amount: number; path: Chapter4Solution }
export interface Chapter4Record {
  version: 1 | 2 | 3 | 4; combat?: Chapter4CombatRecord; negotiation?: Chapter4DiplomacyRecord; ownerId: string; revision: number; originSectId: string | null;
  leadSource: Chapter4LeadSource; receipts: Chapter4Receipt[]; daily: { day: number; used: number };
  sample: 'none' | 'held' | 'consumed'; facts: Chapter4Fact[]; reward: Chapter4RewardReceipt | null; sealed?: true;
}
export interface Chapter4TalkRow {
  npcId: string; name: string; label: string; line: string; submission: boolean;
  canTalk: boolean; reason: string; costLabel: string; detail: string;
}
const environment = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
let enabled = environment?.LGE_CHAPTER4 === '1';
export function configureChapter4(value: boolean): void { enabled = value; }
export const chapter4Enabled = (): boolean => enabled;

const validId = (value: unknown): value is string => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,120}$/.test(value);
const integer = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;
/** Read only exact own data properties; do not invoke a getter while checking an untrusted save. */
function dataObject(raw: unknown, keys: readonly string[]): Record<string, unknown> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || ![Object.prototype, null].includes(Object.getPrototypeOf(raw))) return;
  const names = Reflect.ownKeys(raw), fields = Object.getOwnPropertyDescriptors(raw);
  if (names.length !== keys.length || names.some(key => typeof key !== 'string' || !keys.includes(key)) || keys.some(key => !fields[key] || !('value' in fields[key]!))) return;
  return Object.fromEntries(keys.map(key => [key, fields[key]!.value]));
}
function dataArray(raw: unknown, maximum: number): unknown[] | undefined {
  if (!Array.isArray(raw) || Object.getPrototypeOf(raw) !== Array.prototype) return;
  const fields = Object.getOwnPropertyDescriptors(raw) as unknown as Record<string, PropertyDescriptor>, keys = Reflect.ownKeys(raw);
  if (!fields.length || !('value' in fields.length)) return;
  const length = fields.length.value;
  if (!integer(length) || length > maximum || keys.length !== length + 1) return;
  const out: unknown[] = [];
  for (let i = 0; i < length; i++) { const field = fields[String(i)]; if (!field || !('value' in field)) return; out.push(field.value); }
  return out;
}
const sealed = (): Chapter4Record => ({ version: 1, ownerId: '', revision: 0, originSectId: null, leadSource: 'paid', receipts: [], daily: { day: 0, used: 0 }, sample: 'none', facts: [], reward: null, sealed: true });
export const chapter4RewardKey = (ownerId: string): string => 'chapter4:' + ownerId;
const requestKey = (ownerId: string, step: Chapter4Step, revision: number): string => 'chapter4:' + ownerId + ':' + step + ':' + revision;
export function chapter4Facts(revision: number, originSectId: string | null, combat?: Chapter4CombatRecord, negotiation?: Chapter4DiplomacyRecord): Chapter4Fact[] {
  const facts: Chapter4Fact[] = [];
  if (revision >= 1 || combat || negotiation) facts.push('ch4_trace_lead');
  if (revision >= 2) facts.push('ch4_ledger_checked');
  if (revision >= 3) facts.push('ch4_sample_found');
  if (revision >= 4) facts.push('ch4_witness_checked');
  if (revision === 5) { facts.push('ch4_buyer_identified'); if (originSectId) facts.push('ch4_cache_reported'); facts.push('ch4_resolved'); }
  if (combat?.stage === 'won') { facts.push('ch4_buyer_escaped'); if (originSectId) facts.push('ch4_cache_seized'); if (!facts.includes('ch4_resolved')) facts.push('ch4_resolved'); }
  if (negotiation?.stage === 'settled') { facts.push('ch4_buyer_vouched','ch4_cache_returned'); if (!facts.includes('ch4_resolved')) facts.push('ch4_resolved'); }
  return facts;
}
function stepCost(step: Chapter4Step, source: Chapter4LeadSource, combat?: Chapter4CombatRecord, negotiation?: Chapter4DiplomacyRecord): number {
  return step === 'start' ? source === 'paid' && !combat?.leadFirst && !negotiation?.leadFirst ? CONFIG.entryLow : 0 : step === 'ledger' ? CONFIG.ledgerLow : step === 'witness' ? CONFIG.witnessLow : 0;
}
function rewardReceipt(raw: unknown, ownerId: string): Chapter4RewardReceipt | undefined {
  const value = dataObject(raw, ['key', 'amount', 'path']);
  if (!value || value.key !== chapter4RewardKey(ownerId) || value.amount !== CONFIG.rewardLow || !['investigation', 'combat', 'negotiation'].includes(String(value.path))) return;
  return { key: value.key as string, amount: CONFIG.rewardLow, path: value.path as Chapter4Solution };
}
/** Shared, pure once-only reward planner. C/D must reuse this key/receipt; they have no action implementation here. */
export function planChapter4RewardOnce(ownerId: string, previous: unknown, path: Chapter4Solution): { receipt: Chapter4RewardReceipt; deltaLow: number } | undefined {
  try {
    if (!validId(ownerId) || !['investigation', 'combat', 'negotiation'].includes(path)) return;
    if (previous !== null && previous !== undefined) { const old = rewardReceipt(previous, ownerId); return old ? { receipt: old, deltaLow: 0 } : undefined; }
    return { receipt: { key: chapter4RewardKey(ownerId), amount: CONFIG.rewardLow, path }, deltaLow: CONFIG.rewardLow };
  } catch { return; }
}

/** Missing saves remain absent; malformed/present data stays sealed instead of reopening the reward path. */
export function parseChapter4Record(raw: unknown): Chapter4Record | undefined {
  if (raw === undefined) return;
  try {
    const version = !!raw && typeof raw === 'object' ? Object.getOwnPropertyDescriptor(raw, 'version')?.value : undefined;
    const v4=version===4,v2=version===2,v3=version===3||v4,hasCombat=v2||v3&&Object.hasOwn(raw as object,'combat');
    const value = dataObject(raw, ['version', 'ownerId', 'revision', 'originSectId', 'leadSource', 'receipts', 'daily', 'sample', 'facts', 'reward', ...(hasCombat ? ['combat'] : []), ...(v3 ? ['negotiation'] : [])]);
    let combat: Chapter4CombatRecord | undefined, negotiation: Chapter4DiplomacyRecord | undefined;
    if (hasCombat) {
      const c = dataObject(value?.combat, ['sequence','stage','attempts','battleId','leadFirst','startedDay','entryLow']);
      if (!c || !integer(c.sequence) || !integer(c.attempts) || c.attempts > 1000000 || !integer(c.startedDay) || typeof c.leadFirst !== 'boolean'
        || !['ready','active','defeated','won'].includes(String(c.stage))) return sealed();
      const stage=c.stage as Chapter4CombatRecord['stage'];
      if (c.entryLow !== (c.leadFirst && value?.leadSource === 'paid' ? CONFIG.entryLow : 0)
        || c.sequence !== 1 + c.attempts * 2 - (stage === 'active' ? 1 : 0)
        || (stage === 'ready' ? c.attempts !== 0 || c.battleId !== null : c.attempts === 0 || c.battleId !== 'ch4:' + value?.ownerId + ':' + c.attempts)) return sealed();
      combat={sequence:c.sequence,stage,attempts:c.attempts,battleId:c.battleId as string|null,leadFirst:c.leadFirst,startedDay:c.startedDay,entryLow:c.entryLow as number};
    }
    if(v3){
      const n=dataObject(value?.negotiation,['sequence','stage','leadFirst','startedDay','entryLow','proof','payment']);
      if(!n||!['started','certified','settled'].includes(String(n.stage))||n.sequence!==({started:1,certified:2,settled:3} as Record<string,number>)[String(n.stage)]||typeof n.leadFirst!=='boolean'||!integer(n.startedDay)||n.entryLow!==(n.leadFirst&&value?.leadSource==='paid'?CONFIG.entryLow:0))return sealed();
      let proof:Chapter4DiplomacyRecord['proof']=null,payment:Chapter4DiplomacyRecord['payment']=null;
      if(n.stage==='started'){if(n.proof!==null||n.payment!==null)return sealed();}
      else{
        const q=dataObject(n.proof,['sectId','day','contribution',...(v4?['reputation']:[])]),rep=v4?dataObject(q?.reputation,['policy','value']):undefined;
        if(v4&&(!rep||rep.policy!=='sect_reputation_v1'||!integer(rep.value)||rep.value>REPUTATION_RULES.maximum))return sealed();
        const cost=v4&&Number(rep?.value)>=REPUTATION_RULES.letterThreshold?REPUTATION_RULES.letterCost:D.proofContribution;
        if(!q||!validId(q.sectId)||!sectConfig(q.sectId)||!integer(q.day)||q.day<n.startedDay||q.contribution!==cost)return sealed();
        proof={sectId:q.sectId,day:q.day,contribution:cost,...(v4?{reputation:{policy:'sect_reputation_v1' as const,value:Number(rep!.value)}}:{})};
        if(n.stage==='certified'){if(n.payment!==null)return sealed();}
        else{const a=dataObject(n.payment,['quote','item','count','day']);if(!a||!['ordinary','repaired','victory'].includes(String(a.quote))||a.item!==D.material||a.count!==(a.quote==='ordinary'?D.normalNeed:D.recoveredNeed)||!integer(a.day)||a.day<q.day)return sealed();payment={quote:a.quote as NonNullable<Chapter4DiplomacyRecord['payment']>['quote'],item:D.material,count:a.count as number,day:a.day};}
      }
      negotiation={sequence:n.sequence as number,stage:n.stage as Chapter4DiplomacyRecord['stage'],leadFirst:n.leadFirst,startedDay:n.startedDay,entryLow:n.entryLow as number,proof,payment};
      if(combat?.leadFirst&&negotiation.leadFirst)return sealed();
    }
    if (!value || value.version !== (v4?4:v3 ? 3 : v2 ? 2 : 1) || !validId(value.ownerId) || !integer(value.revision) || value.revision < (v2 || v3 ? 0 : 1) || value.revision > CHAPTER4_STEPS.length) return sealed();
    if (value.originSectId !== null && (!validId(value.originSectId) || !sectConfig(value.originSectId))) return sealed();
    if (![...CONFIG.freeFacts, ...CHAPTER4_BRIDGE_LEADS, 'paid'].includes(value.leadSource as Chapter4LeadSource)) return sealed();
    const rows = dataArray(value.receipts, CHAPTER4_STEPS.length), daily = dataObject(value.daily, ['day', 'used']), facts = dataArray(value.facts, v3 ? 12 : v2 ? 10 : 7);
    if (!rows || rows.length !== value.revision || !daily || !integer(daily.day) || !integer(daily.used) || !facts) return sealed();
    const receipts: Chapter4Receipt[] = [], perDay = new Map<number, number>();
    for (let index = 0; index < rows.length; index++) {
      const row = dataObject(rows[index], ['step', 'requestId', 'revision', 'day', 'paidLow']), step = CHAPTER4_STEPS[index]!;
      if (!row || row.step !== step || row.requestId !== requestKey(value.ownerId, step, index) || row.revision !== index + 1
        || !integer(row.day) || row.day < (receipts[index - 1]?.day ?? 0) || row.paidLow !== stepCost(step, value.leadSource as Chapter4LeadSource, combat, negotiation)) return sealed();
      if (step !== 'start') { const used = (perDay.get(row.day) ?? 0) + 1; if (used > CONFIG.dailyLimit) return sealed(); perDay.set(row.day, used); }
      receipts.push({ step, requestId: row.requestId as string, revision: row.revision as number, day: row.day, paidLow: row.paidLow as number });
    }
    if (daily.day !== (receipts.at(-1)?.day ?? (combat?.leadFirst ? combat.startedDay : negotiation?.startedDay)) || daily.used !== (perDay.get(daily.day) ?? 0)) return sealed();
    const originSectId = value.originSectId as string | null, required = chapter4Facts(value.revision, originSectId, combat, negotiation);
    if (facts.length !== required.length || facts.some((fact, index) => fact !== required[index])) return sealed();
    const sample = value.revision < 3 ? 'none' : value.revision < 5 ? 'held' : 'consumed';
    if (value.sample !== sample) return sealed();
    const reward = value.reward === null ? null : rewardReceipt(value.reward, value.ownerId);
    if (v2 || v3) {
      const completed=value.revision===5 || combat?.stage==='won' || negotiation?.stage==='settled';
      if (completed ? !reward : reward!==null) return sealed();
      if (reward && (reward.path==='investigation' ? value.revision!==5 : reward.path==='combat' ? combat?.stage!=='won' : negotiation?.stage!=='settled')) return sealed();
      if (value.revision === 0 && !combat?.leadFirst && !negotiation?.leadFirst) return sealed();
    } else if (value.revision === 5 ? !reward || reward.path !== 'investigation' : reward !== null) return sealed();
    return { version: v4?4:v3 ? 3 : v2 ? 2 : 1, ...(combat ? {combat} : {}), ...(negotiation ? {negotiation} : {}), ownerId: value.ownerId, revision: value.revision, originSectId, leadSource: value.leadSource as Chapter4LeadSource,
      receipts, daily: { day: daily.day, used: daily.used }, sample, facts: required, reward: reward ?? null };
  } catch { return sealed(); }
}
function recordOf(p: Player): Chapter4Record | undefined { return parseChapter4Record(p.flags.chapter4); }
function eligible(p: Player): boolean {
  try {
    const stage = playerStage(p);
    return !!stage && compareCultivation(stage, { version: 1, realmId: 'nascent', layer: 1 }) >= 0;
  } catch { return false; }
}
export function chapter4StageRefusal(p: Player): string {
  return eligible(p) ? '' : '这条南去调查须达到元婴一层；更高境界也可补做。';
}
function playerRefusal(p: Player): string {
  if (!eligible(p)) return '这条南去调查须达到元婴一层；更高境界也可补做。';
  if (p.hp <= 0 || p.flags.battle || p.flags.journey || p.flags.encounter || p.flags.secretRealm?.run) return '先结束眼前的战斗或行程，再核实调查。';
  return '';
}
function sourceOf(w: WorldState, p: Player): Chapter4LeadSource {
  return CONFIG.freeFacts.find(fact => chapter2PersonalStoryFact(w, p, fact))
    ?? (CHAPTER4_BRIDGE_LEADS.find(id => bridgeKnown(p, id)) as Chapter4LeadSource | undefined) ?? 'paid';
}
function stepNpc(step: Chapter4Step): string | undefined {
  return step === 'start' || step === 'resolve' ? CONFIG.intel.npcId : step === 'ledger' ? CONFIG.broker.npcId : step === 'witness' ? CONFIG.clinic.npcId : undefined;
}
function stepLocation(step: Chapter4Step): string {
  return step === 'start' || step === 'resolve' ? CONFIG.intel.locationId : step === 'ledger' ? CONFIG.broker.locationId : step === 'witness' ? CONFIG.clinic.locationId : CONFIG.sampleLocation;
}
function npcRefusal(w: WorldState, p: Player, id: string, step: Chapter4Step): string {
  if (stepNpc(step) !== id || p.loc !== stepLocation(step) || w.npc[id]?.loc !== p.loc || w.npc[id]?.departed || !npcDefOf(w, id)) return '须到对应地点与经办人当面核实，不能远程替办。';
  if (isAsleep(w, id)) return '经办人已经歇下，等白日再来核实；已办回执不会丢失。';
  return '';
}
function dailyRefusal(w: WorldState, record: Chapter4Record, step: Chapter4Step): string {
  if (!integer(w.day) || record.daily.day > w.day) return '调查日期无法核实，请保留存档供核查。';
  return step !== 'start' && record.daily.day === w.day && record.daily.used >= CONFIG.dailyLimit ? CHAPTER4_REMEDY.daily : '';
}
function say(events: GameEvent[], p: Player, text: string, id?: string, w?: WorldState): void {
  events.push({ t: 'say', text, actor: p.id, loc: p.loc, audience: 'self', chapterScene: true, dialogueFinal: true,
    ...(id ? { npcId: id, speaker: w ? npcDefOf(w, id)?.name : undefined } : {}) });
}
export function chapter4BookForStart(w: WorldState, p: Player): Chapter4Record {
  const sectId = selectedSectId(p);
  return { version: 1, ownerId: p.id, revision: 0, originSectId: isSectMember(p) && sectConfig(sectId) ? sectId : null,
    leadSource: sourceOf(w, p), receipts: [], daily: { day: w.day, used: 0 }, sample: 'none', facts: [], reward: null };
}
function changeForStep(p: Player, w: WorldState, record: Chapter4Record, step: Chapter4Step): Chapter4Record | undefined {
  const cost = stepCost(step, record.leadSource, record.combat, record.negotiation), rewardPlan = step === 'resolve' ? planChapter4RewardOnce(p.id, record.reward, 'investigation') : undefined;
  if (step === 'resolve' && !rewardPlan) return;
  const deltaLow = (rewardPlan?.deltaLow ?? 0) - cost;
  if (!canChangeStones(p, { low: deltaLow })) return;
  const revision = record.revision + 1;
  const next: Chapter4Record = { ...record, revision,
    receipts: [...record.receipts, { step, requestId: requestKey(p.id, step, record.revision), revision, day: w.day, paidLow: cost }],
    daily: { day: w.day, used: (record.daily.day === w.day ? record.daily.used : 0) + (step === 'start' ? 0 : 1) },
    sample: revision < 3 ? 'none' : revision < 5 ? 'held' : 'consumed', facts: chapter4Facts(revision, record.originSectId, record.combat, record.negotiation), reward: rewardPlan?.receipt ?? record.reward };
  const checked = parseChapter4Record(next);
  if (!checked || checked.sealed || deltaLow !== 0 && !changeStones(p, { low: deltaLow })) return;
  p.flags.chapter4 = checked;
  return checked;
}

function tournamentEcho(w: WorldState, p: Player): string {
  return chapter4Enabled() && chapter3PersonalStoryFact(w, p, 'tournament_sweep')
    ? chapter3TournamentDeedFact(w,p)?'地区试会那回，你一场未失；你本宗的事迹里还记着。这趟南路调查，我也盼你查个明白。':
      '地区试会那回，你一场未失；你本人的赛果回执还在。这趟南路调查，我也盼你查个明白。' : '';
}
function courseEcho(w:WorldState,p:Player):string {
 return chapter4Enabled()&&chapter3PersonalStoryFact(w,p,'mentor_course_completed')?'你提起曾把一门师门功课学、练、履约做完。苏荫点头，请你照核对步骤逐项复查残样；批次与账页仍须各自查清。':'';
}

/** Read-only snapshot rows; client supplied revision never substitutes for persisted evidence. */
export function chapter4TalkView(p: Player, w: WorldState): Chapter4TalkRow[] {
  if (!eligible(p)) return [];
  const record = recordOf(p);
  if (record?.sealed || record && record.ownerId !== p.id) return [];
  const step = CHAPTER4_STEPS[record?.revision ?? 0];
  if (!step || step === 'sample') return [];
  const npcId = stepNpc(step)!;
  if (p.loc !== stepLocation(step) || w.npc[npcId]?.loc !== p.loc || w.npc[npcId]?.departed) return [];
  const source = record?.leadSource ?? sourceOf(w, p), cost = stepCost(step, source, record?.combat, record?.negotiation);
  const reason = playerRefusal(p) || npcRefusal(w, p, npcId, step)
    || (!record && (!chapter4Enabled() || !realmExpansionOpen()) ? '南去调查暂未开放，已经开查的记录仍可继续。' : '')
    || (record ? dailyRefusal(w, record, step) : !integer(w.day) ? '调查日期无法核实。' : '')
    || (!canChangeStones(p, { low: step === 'resolve' ? (record?.reward ? 0 : CONFIG.rewardLow) : -cost }) ? '灵石不足或余额无法结算。' + CHAPTER4_REMEDY[step] : '');
  return [{ npcId, name: 'chapter4:' + step + ':' + (record?.revision ?? 0), label: CHAPTER4_STEP_CONTENT[step].label,
    line: '南去·调查', submission: step === 'resolve', canTalk: !reason, reason,
    costLabel: cost ? cost + '下品灵石' : step === 'start' ? '本人旧线索免情报费' : '不扣灵石', detail: CHAPTER4_STEP_CONTENT[step].detail + (!reason?(step==='start'?tournamentEcho(w,p):step==='witness'?courseEcho(w,p):''):'') }];
}
/** true means one first-time transition; false means refusal/replay and must not call afterAction. */
export function handleChapter4Talk(state: GameState, events: GameEvent[], id: string, name?: string): boolean | undefined {
  if (typeof name !== 'string' || !name.startsWith('chapter4:')) return;
  const p = state.player, w = state.world, match = /^chapter4:(start|ledger|witness|resolve):(0|[1-9]\d{0,2})$/.exec(name);
  const fail = (text: string): false => { say(events, p, text); return false; };
  if (!match) return fail('调查请求无法核实，请刷新后使用当前选项。');
  const step = match[1] as Chapter4Step, revision = Number(match[2]), record = recordOf(p);
  if (record?.sealed || record && record.ownerId !== p.id) return fail(CHAPTER4_REMEDY.sealed);
  if (stepNpc(step) !== id) return fail('这一步须向对应的经办人核实。');
  const old = record?.receipts.find(receipt => receipt.requestId === requestKey(p.id, step, revision));
  if (old) return fail('这一步已经记入你的调查回执，无须重办，不会再次扣费或发奖。');
  if (revision !== (record?.revision ?? 0) || CHAPTER4_STEPS[record?.revision ?? 0] !== step) return fail('这条请求已过期或尚未轮到。' + (record ? (CHAPTER4_REMEDY[CHAPTER4_STEPS[record.revision]!] ?? '调查已结案，可回访闻桥。') : '请先与当地经办人当面接洽。'));
  const basic = playerRefusal(p) || npcRefusal(w, p, id, step);
  if (basic) return fail(basic);
  if (!record && (!chapter4Enabled() || !realmExpansionOpen())) return fail('南去调查暂未开放；已有调查可以继续收尾。');
  const book = record ?? chapter4BookForStart(w, p), daily = dailyRefusal(w, book, step);
  if (daily) return fail(daily);
  if (!changeForStep(p, w, book, step)) return fail('灵石不足或余额无法结算，调查尚未改变。' + CHAPTER4_REMEDY[step]);
  say(events, p, CHAPTER4_STEP_CONTENT[step].text + (step === 'start' ? tournamentEcho(w, p) : step==='witness'?courseEcho(w,p):'') + (step === 'resolve' ? '整章奖励80下品灵石已结清，后续解法不再重复发放。' : ''), id, w);
  return true;
}

/** Action admission may exempt only this already-started, still-pending search while expansion is OFF. */
export function chapter4SearchPending(p: Player): boolean {
  const record = recordOf(p);
  return !!record && !record.sealed && record.ownerId === p.id && record.revision === 2 && record.sample === 'none' && p.loc === CONFIG.sampleLocation;
}
/** Existing accepted work can return from the old map after an operational switch-off. */
export function chapter4Pending(p:Player):boolean {
  const b=recordOf(p);
  return !!b&&!b.sealed&&b.ownerId===p.id&&(b.revision>0&&b.revision<5||!!b.combat&&b.combat.stage!=='won'||!!b.negotiation&&b.negotiation.stage!=='settled');
}
export function chapter4SearchRefusal(p:Player,w:WorldState):string {
  const b=recordOf(p);
  return !chapter4SearchPending(p)||!b?'请按本人当前调查步骤继续。':playerRefusal(p)||dailyRefusal(w,b,'sample');
}
/** Handle the first real field search only. Afterwards normal exploration keeps its original behavior. */
export function handleChapter4Search(state: GameState, events: GameEvent[]): boolean | undefined {
  const p = state.player, w = state.world;
  if (!chapter4SearchPending(p)) return;
  const record = recordOf(p)!;
  const reason = playerRefusal(p) || dailyRefusal(w, record, 'sample');
  if (reason) { say(events, p, reason); return false; }
  if (!changeForStep(p, w, record, 'sample')) { say(events, p, '调查证据暂不能结算，请保留现有回执再试。'); return false; }
  say(events, p, CHAPTER4_STEP_CONTENT.sample.text);
  return true;
}

/** Private persisted-evidence consumer; it never publishes buyer identity to a scene or fabricates past companions. */
export function chapter4RevisitLine(w: WorldState, p: Player, id: string, text = ''): string | null {
  if (text && !/南去|南路|封材|调查|回访|旧账|线索|结案/.test(text)) return null;
  const record = recordOf(p);
  if (!record || record.sealed || record.ownerId !== p.id) return null;
  const duty = [CONFIG.intel, CONFIG.broker, CONFIG.clinic].find(row => row.npcId === id);
  if (!duty || p.loc !== duty.locationId || w.npc[id]?.loc !== p.loc || w.npc[id]?.departed || !npcDefOf(w, id) || isAsleep(w, id)) return null;
  const echo = id === CONFIG.intel.npcId ? tournamentEcho(w, p) : '';
  if(id===CONFIG.clinic.npcId&&record.revision>=4){const learned=courseEcho(w,p);if(learned)return learned+' 已核对的样本仍按本人案卷留存，不补领任何资源。';}
  if (record.facts.includes('ch4_buyer_identified')) {
    if (id !== CONFIG.intel.npcId) return null;
    return echo + '你查明的杜行简，是南路封材转运经手人；账页、残样和证人核实都在你的案卷里。样本已随卷封存，奖励也已结清。更深的来由仍无实证。';
  }
  const next = CHAPTER4_STEPS[record.revision];
  return next ? echo + CHAPTER4_REMEDY[next] + (dailyRefusal(w, record, next) ? ' ' + dailyRefusal(w, record, next) : '') : null;
}
