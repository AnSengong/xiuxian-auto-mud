/**
 * WORLD-01-B · 五阶段世界事件的**规则**：开事件、统计贡献、推进阶段、了结、分功勋、AI_OFF 台词。
 * 全部是纯函数：不读世界、不写库、不掷随机、不碰时钟（时间与世界刻都由调用方注入），所以它本身不让游戏里多出任何事件。
 * 契约在 `contracts.ts`（五阶段、两种时钟、幂等键、可见性、防环），模板数据在 `data/world-incidents.ts`；
 * 持久化、事务、真实回执、入口分别是 WORLD-01-C / D / E / F 的事。
 *
 * 几条在这里钉死的规则（对应契约的 W 条款）：
 *   · 阶段只在 `evaluatePhase` 说该收场时才收场，一次至多推进一个（W2）；下一阶段的窗口从**这次评估的时刻**起算，
 *     所以停机或无人在线只会让一个阶段错过，不会把后面的阶段一并吞掉（W3）。
 *   · 贡献只在**本阶段窗口内**、通过契约校验、按幂等键去重后才计分；单人在一个阶段里的分数有上限，规则 NPC 的分数最多计入目标的一半，
 *     所以一个人刷不完、NPC 也替不了玩家（W5 / W12）。
 *   · 功勋每名玩家每个事件只算一次，有个人上限和事件总上限；NPC 不领功勋；没有人参与就没有功勋——不会出现无限奖励。
 */
import {
  PHASE_CONTRIBUTION_KINDS, contributionKey, contributionViolations, evaluatePhase, finalOutcome, incidentStartRefusal, incidentViolations, nextPhase, incidentCatalogTemplateOf
} from './contracts.ts';
import type {
  Contribution, ContributionKind, EvaluationPlan, IncidentOutcome, IncidentPhase, IncidentStartRefusal, PhaseResult, WorldIncident, IncidentTemplateCatalog
} from './contracts.ts';
import { HOUR_MS, incidentTemplateOf } from '../data/world-incidents.ts';
import type { ActionPhaseKey, IncidentTemplate, LineSet } from '../data/world-incidents.ts';

export const ACTION_PHASES = Object.freeze(['investigation', 'preparation', 'confrontation'] as const);
/** 用户已定：行动窗口不停表，每个行动阶段不少于 48 真实小时（D-LGE-DECIDED-20261023）；上限是防止窗口长到事件悬着 */
export const MIN_ACTION_WINDOW_MS = 48 * HOUR_MS;
export const MAX_ACTION_WINDOW_MS = 14 * 24 * HOUR_MS;
const LINE_MAX = 80;
const ENTER_KEYS = ['rumor', 'investigation', 'preparation', 'confrontation'] as const;
const PHASE_RESULTS = ['met', 'timed_out', 'no_participation'] as const;
const OUTCOMES = ['success', 'partial', 'failure'] as const;
const ALL_KINDS = Object.freeze([...new Set(Object.values(PHASE_CONTRIBUTION_KINDS).flat())]) as readonly ContributionKind[];
const isInt = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x);
const isId = (x: unknown): x is string => typeof x === 'string' && /^[a-z][a-z0-9_]{0,63}$/.test(x);

/* ───────────── 模板校验 ───────────── */

export type TemplateViolation =
  | 'bad_id' | 'bad_title' | 'bad_scope' | 'bad_trigger' | 'bad_rumor_ticks'
  | 'window_too_short' | 'window_too_long' | 'bad_target' | 'bad_weight' | 'weights_incomplete' | 'bad_amount_cap' | 'bad_actor_cap'
  | 'solo_completable' | 'target_unreachable' | 'bad_npc_cap' | 'npc_cap_too_high' | 'bad_npc_support' | 'bad_regional'
  | 'merit_invalid' | 'merit_not_monotone'
  | 'consequence_missing' | 'consequence_fact_invalid' | 'consequence_facts_overlap' | 'delta_invalid' | 'consequence_not_ordered'
  | 'line_missing' | 'line_too_long' | 'shared_line_placeholder' | 'bad_placeholder';

const textOk = (x: unknown): x is string => typeof x === 'string' && x.trim().length > 0;

export function templateViolations(t: IncidentTemplate): TemplateViolation[] {
  const out = new Set<TemplateViolation>();
  if (!isId(t?.id)) out.add('bad_id');
  if (!textOk(t?.title)) out.add('bad_title');
  const s = t?.scope;
  if (!s || !['world', 'region', 'sect'].includes(s.kind) || (s.kind === 'world' ? s.id !== undefined : !isId(s.id))) out.add('bad_scope');
  if (!isId(t?.triggerFact)) out.add('bad_trigger');
  if (!isInt(t?.rumorTicks) || t.rumorTicks < 1 || t.rumorTicks > 288) out.add('bad_rumor_ticks');
  if (!isInt(t?.npcCapPct) || t.npcCapPct < 0 || t.npcCapPct > 100) out.add('bad_npc_cap'); else if (t.npcCapPct > 50) out.add('npc_cap_too_high');
  for (const p of ACTION_PHASES) {
    const r = t?.phases?.[p];
    if (!r) { out.add('bad_target'); continue; }
    if (!isInt(r.windowMs) || r.windowMs < MIN_ACTION_WINDOW_MS) out.add('window_too_short');
    else if (r.windowMs > MAX_ACTION_WINDOW_MS) out.add('window_too_long');
    if (!isInt(r.target) || r.target < 1) out.add('bad_target');
    if (!isInt(r.actorCap) || r.actorCap < 1) out.add('bad_actor_cap');
    for (const k of PHASE_CONTRIBUTION_KINDS[p]) {
      const w = r.weights?.[k], c = r.amountCap?.[k];
      if (w === undefined || c === undefined) out.add('weights_incomplete');
      if (w !== undefined && (!isInt(w) || w < 1)) out.add('bad_weight');
      if (c !== undefined && (!isInt(c) || c < 1)) out.add('bad_amount_cap');
    }
    if (Object.keys(r.weights ?? {}).some((k) => !(PHASE_CONTRIBUTION_KINDS[p] as readonly string[]).includes(k))) out.add('bad_weight');
    const support = t.npcSupport?.[p];
    if (support) {
      const weight = r.weights?.[support.kind] ?? 0;
      const points = support.amount * weight;
      if (!isId(support.actorId) || !textOk(support.text) || !isInt(support.amount) || support.amount < 1
        || support.amount > (r.amountCap?.[support.kind] ?? 0) || weight < 1
        || points > Math.min(r.actorCap, Math.floor(r.target * t.npcCapPct / 100))) out.add('bad_npc_support');
    }
    if (isInt(r.target) && r.target >= 1 && isInt(r.actorCap) && r.actorCap >= 1 && isInt(t.npcCapPct)) {
      // 单人配合规则 NPC 能完成，但单人自己不能——小世界不被锁死，也不靠一个人刷完
      if (r.actorCap >= r.target) out.add('solo_completable');
      if (r.actorCap + Math.floor((r.target * t.npcCapPct) / 100) < r.target) out.add('target_unreachable');
    }
  }
  // 地区型事件的配置：只收本模板阶段里有权重的贡献；开局源字段合法；关系增减单调有界；界面文字非空。
  // 关系对必须是可变对——这一条要查势力关系表，放在 situation-rules 的 regionalTemplateIssues（本模块只依赖契约与模板数据）。
  const rg = t?.regional;
  if (rg) {
    const weighted = new Set(ACTION_PHASES.flatMap(p => Object.keys(t.phases?.[p]?.weights ?? {})));
    const src = rg.source, rel = rg.relation, ui = rg.ui;
    if (!isId(rg.region) || !Array.isArray(rg.acceptedKinds) || !rg.acceptedKinds.length || rg.acceptedKinds.some(k => !weighted.has(k))
      || !textOk(rg.wrongRegionText) || !textOk(rg.settlementText)
      || !src || !isId(src.region) || !isId(src.key) || !isId(src.toBand) || !isInt(src.minTo) || src.minTo < 0 || src.minTo > 100
      || !isInt(src.maxAgeDays) || src.maxAgeDays < 1 || src.maxAgeDays > 30 || !/^[a-z][a-z0-9_:]{0,79}$/.test(src.metaKey ?? '') || !isId(src.rootPrefix)
      || (rel && (!isId(rel.a) || !isId(rel.b) || rel.a === rel.b
        || OUTCOMES.some(o => !isInt(rel.deltas?.[o]) || Math.abs(rel.deltas[o]) > 20)
        || !(rel.deltas.failure <= rel.deltas.partial && rel.deltas.partial <= rel.deltas.success)))
      || !ui || ![ui.panelTitle, ui.panelNotice, ui.searchLabel, ui.missingEventHint].every(textOk)
      || Object.entries(ui.labels ?? {}).some(([k, v]) => !rg.acceptedKinds.includes(k as never) || !textOk(v))
      || Object.values(ui.phaseNames ?? {}).some(v => !textOk(v))) out.add('bad_regional');
    for (const p of ACTION_PHASES) { const sp = t.npcSupport?.[p]; if (sp && !rg.acceptedKinds.includes(sp.kind)) out.add('bad_regional'); }
    const access = rg.participants;
    if (access) {
      const { sects, witness, scopedVar } = access;
      if (!Array.isArray(sects) || sects.length < 2 || sects.length > 4 || !sects.every(isId) || new Set(sects).size !== sects.length
        || t.scope.kind !== 'region' || t.scope.id !== rg.region || !isId(access.supportRole)
        || (witness && (!isId(witness.sectId) || sects.includes(witness.sectId) || !isId(witness.role)
          || ![witness.signedText,witness.pendingText].every(line => textOk(line) && line.length <= LINE_MAX)))
        || (scopedVar && (!isId(scopedVar.key) || OUTCOMES.some(o => !isInt(scopedVar.deltas?.[o]) || Math.abs(scopedVar.deltas[o]) > 20
          || Object.hasOwn(t.consequences?.[o]?.varDeltas ?? {},scopedVar.key))))) out.add('bad_regional');
    }
  }
  const m = t?.merit;
  if (!m || !isInt(m.perActorCap) || m.perActorCap < 1 || !isInt(m.totalCap) || m.totalCap < m.perActorCap) out.add('merit_invalid');
  else {
    const p = m.outcomePct ?? ({} as Record<IncidentOutcome, number>);
    if (OUTCOMES.some((o) => !isInt(p[o]) || p[o] < 0 || p[o] > 100)) out.add('merit_invalid');
    else if (!(p.failure <= p.partial && p.partial <= p.success && p.failure < p.success)) out.add('merit_not_monotone');
  }
  // 后果：每个结局都有事实与变量变化；不同结局的事实不重叠；好结局的净效果严格好于坏结局
  const net: Record<string, number> = {}; const seenFacts = new Set<string>(); let overlap = false, deltasOk = true;
  for (const o of OUTCOMES) {
    const c = t?.consequences?.[o];
    if (!c || !Array.isArray(c.facts) || !c.facts.length) { out.add('consequence_missing'); continue; }
    for (const f of c.facts) { if (!isId(f)) out.add('consequence_fact_invalid'); if (seenFacts.has(f)) overlap = true; seenFacts.add(f); }
    let sum = 0;
    for (const [k, v] of Object.entries(c.varDeltas ?? {})) { if (!isId(k) || !isInt(v) || Math.abs(v) > 20) { out.add('delta_invalid'); deltasOk = false; } else sum += v; }
    net[o] = sum + (rg?.participants?.scopedVar?.deltas?.[o] ?? 0) * (rg?.participants?.sects?.length ?? 0);
  }
  if (overlap) out.add('consequence_facts_overlap');
  if (deltasOk && OUTCOMES.every((o) => o in net) && !(net.success > net.partial && net.partial > net.failure)) out.add('consequence_not_ordered');
  // 台词：全部存在、够短；公共 / 事务堂台词不带占位符（不指名任何人），个人台词只许 {points}
  const checkSet = (x: LineSet | undefined): void => {
    for (const side of ['public', 'sect'] as const) {
      const v = x?.[side];
      if (!textOk(v)) { out.add('line_missing'); continue; }
      if (v.length > LINE_MAX) out.add('line_too_long');
      if (v.includes('{') || v.includes('}')) out.add('shared_line_placeholder');
    }
  };
  const checkSelf = (v: unknown, requirePoints = false): void => {
    if (!textOk(v)) { out.add('line_missing'); return; }
    if (v.length > LINE_MAX) out.add('line_too_long');
    if (/[{}]/.test(v.replace(/\{points\}/g, ''))) out.add('bad_placeholder');          // 去掉 {points} 之后不许再剩任何花括号
    if (requirePoints && !v.includes('{points}')) out.add('line_missing');
  };
  for (const k of ENTER_KEYS) checkSet(t?.lines?.enter?.[k]);
  for (const p of ACTION_PHASES) for (const r of PHASE_RESULTS) checkSet(t?.lines?.result?.[p]?.[r]);
  for (const o of OUTCOMES) checkSet(t?.lines?.outcome?.[o]);
  for (const k of ALL_KINDS) checkSelf(t?.lines?.contributed?.[k]);
  checkSelf(t?.lines?.settled?.participated, true); checkSelf(t?.lines?.settled?.absent);
  return [...out].sort();
}

/* ───────────── 记录与事件描述 ───────────── */

export interface PhaseWindow { readonly openedAt: number; readonly closedAt?: number }
/** 一件世界事件需要持久的全部规则状态：事件本体 + 各行动阶段的结果 + 各阶段的窗口 */
export interface IncidentRecord {
  readonly incident: WorldIncident;
  readonly results: Readonly<Partial<Record<ActionPhaseKey, PhaseResult>>>;
  readonly windows: Readonly<Partial<Record<IncidentPhase, PhaseWindow>>>;
}
/** 规则产出的"该发出的事件"的描述；真正写成 GameEvent（带 id、地点、受众）是接线叶的事 */
export interface IncidentEventSpec { readonly kind: 'enter' | 'result' | 'outcome' | 'support'; readonly audience: 'world' | 'scene'; readonly phase: IncidentPhase; readonly text: string }
const lineEvents = (kind: IncidentEventSpec['kind'], phase: IncidentPhase, set: LineSet): IncidentEventSpec[] => [
  { kind, audience: 'world', phase, text: set.public }, { kind, audience: 'scene', phase, text: set.sect }
];
const fill = (text: string, points: number): string => text.split('{points}').join(String(points));
export const contributionLine = (t: IncidentTemplate, kind: ContributionKind, points: number): string => fill(t.lines.contributed[kind], points);
export const settledLine = (t: IncidentTemplate, merit: number): string => (merit > 0 ? fill(t.lines.settled.participated, merit) : t.lines.settled.absent);

export type RecordViolation = 'incident_invalid' | 'results_inconsistent' | 'window_missing' | 'window_inconsistent';
export function recordViolations(r: IncidentRecord): RecordViolation[] {
  const out = new Set<RecordViolation>();
  const i = r.incident;
  if (incidentViolations(i).length) out.add('incident_invalid');
  const idx = ACTION_PHASES.indexOf(i.phase as ActionPhaseKey);
  const doneCount = i.phase === 'settlement' ? 3 : idx < 0 ? 0 : idx;
  const have = ACTION_PHASES.filter((p) => r.results[p] !== undefined);
  if (have.length !== doneCount || have.some((p, n) => p !== ACTION_PHASES[n])) out.add('results_inconsistent');
  if (!r.windows.rumor || r.windows.rumor.openedAt !== i.startedAtUtc) out.add('window_missing');
  for (const p of ACTION_PHASES) {
    const w = r.windows[p], done = r.results[p] !== undefined, isCurrent = i.phase === p;
    if (done || isCurrent) {
      if (!w) { out.add('window_missing'); continue; }
      if (done && (w.closedAt === undefined || w.closedAt < w.openedAt)) out.add('window_inconsistent');
      if (isCurrent && (w.closedAt !== undefined || i.phaseDeadlineUtc === undefined || i.phaseDeadlineUtc <= w.openedAt)) out.add('window_inconsistent');
    } else if (w) out.add('window_inconsistent');
  }
  return [...out].sort();
}

/* ───────────── 开事件 ───────────── */

export interface StartInput {
  readonly switchOn: boolean; readonly triggerFactTrue: boolean; readonly incidentId: string; readonly nowUtc: number;
  readonly causeEventIds: readonly number[]; readonly rootCauseId: string; readonly hop: number;
  readonly activeCount: number; readonly sameTemplateActive: boolean; readonly rootCausesUsed: readonly string[]; readonly startedToday: number;
}
export type StartRefusal = Exclude<IncidentStartRefusal, ''> | 'trigger_not_met' | 'bad_template' | 'bad_incident';
export type StartResult = { readonly ok: true; readonly record: IncidentRecord; readonly events: IncidentEventSpec[] } | { readonly ok: false; readonly reason: StartRefusal };

export function startIncident(t: IncidentTemplate, i: StartInput, catalog?: IncidentTemplateCatalog): StartResult {
  if (templateViolations(t).length) return { ok: false, reason: 'bad_template' };
  const refusal = incidentStartRefusal({
    switchOn: i.switchOn, templateListed: catalog ? incidentCatalogTemplateOf(catalog,t.id) === t : incidentTemplateOf(t.id) === t, activeCount: i.activeCount, sameTemplateActive: i.sameTemplateActive,
    rootCauseId: i.rootCauseId, rootCausesUsed: i.rootCausesUsed, hop: i.hop, startedToday: i.startedToday
  });
  if (refusal) return { ok: false, reason: refusal };
  if (!i.triggerFactTrue) return { ok: false, reason: 'trigger_not_met' };
  const incident: WorldIncident = {
    id: i.incidentId, templateId: t.id, scope: t.scope, phase: 'rumor', status: 'active', startedAtUtc: i.nowUtc, revision: 0,
    causeEventIds: [...i.causeEventIds], rootCauseId: i.rootCauseId, hop: i.hop
  };
  if (incidentViolations(incident).length) return { ok: false, reason: 'bad_incident' };
  return { ok: true, record: { incident, results: {}, windows: { rumor: { openedAt: i.nowUtc } } }, events: lineEvents('enter', 'rumor', t.lines.enter.rumor) };
}

/* ───────────── 统计贡献 ───────────── */

export interface PhaseTally {
  /** 计入目标的总分 = 玩家分 + 规则 NPC 分（NPC 受上限） */
  readonly points: number; readonly playerPoints: number; readonly npcPoints: number;
  /** 每个行动者在本阶段的（已封顶的）分数，键 = actorKind:actorId */
  readonly byActor: Readonly<Record<string, number>>;
  readonly accepted: number;
  readonly rejected: readonly { readonly key: string; readonly reason: 'invalid' | 'out_of_window' | 'duplicate' | 'kind_not_weighted' }[];
  /** 各行动者第一条被接受的贡献所记的宗门（分功勋时用来归宗） */
  readonly sectOf: Readonly<Record<string, string>>;
}

/** 窗口 = [openedAt, closeAt)；早于开窗或晚于关窗的贡献一概不计（迟到贡献不入账） */
export function tallyPhase(t: IncidentTemplate, incidentId: string, phase: ActionPhaseKey, openedAt: number, closeAt: number, contributions: readonly Contribution[]): PhaseTally {
  const rule = t.phases[phase];
  const rejected: { key: string; reason: 'invalid' | 'out_of_window' | 'duplicate' | 'kind_not_weighted' }[] = [];
  const mine = contributions.filter((c) => c.incidentId === incidentId && c.phase === phase);
  const sorted = [...mine].sort((a, b) => a.validatedAt - b.validatedAt || (contributionKey(a) < contributionKey(b) ? -1 : contributionKey(a) > contributionKey(b) ? 1 : 0));
  const seen = new Set<string>(); const byActor: Record<string, number> = {}; const sectOf: Record<string, string> = {};
  let accepted = 0, playerPoints = 0, npcRaw = 0;
  for (const c of sorted) {
    const key = contributionKey(c);
    if (contributionViolations(c).length) { rejected.push({ key, reason: 'invalid' }); continue; }
    if (c.validatedAt < openedAt || c.validatedAt >= closeAt) { rejected.push({ key, reason: 'out_of_window' }); continue; }
    if (seen.has(key)) { rejected.push({ key, reason: 'duplicate' }); continue; }
    seen.add(key);
    const weight = rule.weights[c.kind], cap = rule.amountCap[c.kind];
    if (weight === undefined || cap === undefined) { rejected.push({ key, reason: 'kind_not_weighted' }); continue; }
    const actor = c.actorKind + ':' + c.actorId, before = byActor[actor] ?? 0;
    const add = Math.max(0, Math.min(weight * Math.min(c.amount, cap), rule.actorCap - before));
    byActor[actor] = before + add; accepted++;
    if (c.actorKind === 'player') { playerPoints += add; if (c.sectId !== undefined && sectOf[actor] === undefined) sectOf[actor] = c.sectId; } else npcRaw += add;
  }
  const npcPoints = Math.min(npcRaw, Math.floor((rule.target * t.npcCapPct) / 100));
  return { points: playerPoints + npcPoints, playerPoints, npcPoints, byActor, accepted, rejected, sectOf };
}
export const goalMet = (t: IncidentTemplate, phase: ActionPhaseKey, tally: PhaseTally): boolean => tally.points >= t.phases[phase].target;

export type ContributeRefusal = '' | 'settled' | 'no_contributions_in_phase' | 'kind_not_allowed' | 'window_closed';
/** 提交一条贡献之前先问规则：这个阶段现在收不收这种贡献（调用方应先惰性评估，让过期的阶段先收场） */
export function contributionRefusal(r: IncidentRecord, kind: ContributionKind, nowUtc: number): ContributeRefusal {
  const i = r.incident;
  if (i.status === 'settled') return 'settled';
  if (!(PHASE_CONTRIBUTION_KINDS[i.phase] as readonly string[]).length) return 'no_contributions_in_phase';
  if (!(PHASE_CONTRIBUTION_KINDS[i.phase] as readonly string[]).includes(kind)) return 'kind_not_allowed';
  if (i.phaseDeadlineUtc === undefined || nowUtc >= i.phaseDeadlineUtc) return 'window_closed';
  return '';
}

/* ───────────── 推进 ───────────── */

export interface AdvanceInput {
  readonly nowUtc: number; readonly worldTick: number; readonly worldFrozen: boolean;
  /** 异兆已经过了多少世界刻（由调用方按起因事件的刻算出） */
  readonly rumorAgeTicks: number; readonly advancesSoFar: number; readonly contributions: readonly Contribution[];
  /** 可选行动窗口缩放倍率（默认 1，严格 <= 1；小服/测试可按 WORLD_INCIDENT_WINDOW_SCALE 调快阶段节奏）。 */
  readonly windowScale?: number;
}
function effectiveWindowMs(rawMs: number, scale?: number): number {
  if (typeof scale !== 'number' || !Number.isFinite(scale) || scale <= 0 || scale >= 1) return rawMs;
  return Math.max(60_000, Math.round(rawMs * scale));
}
export interface AdvanceResult { readonly record: IncidentRecord; readonly plan: EvaluationPlan; readonly closedPhase?: IncidentPhase; readonly phaseResult?: PhaseResult; readonly events: IncidentEventSpec[] }
const withoutDeadlines = (i: WorldIncident): Omit<WorldIncident, 'phaseDeadlineUtc' | 'worldTickDeadline'> => {
  const { phaseDeadlineUtc: _a, worldTickDeadline: _b, ...rest } = i; void _a; void _b; return rest;
};

/**
 * 惰性、幂等的评估：该收场就收场一个阶段，否则原样返回。
 * 关窗时刻：到期收场的阶段按**期限**关窗（之后的贡献一概迟到），提前达成的按**此刻**关窗；
 * 下一阶段的窗口从**此刻**起算——停机或无人在线只会让一个阶段错过，不会吞掉后面的阶段。
 */
export function advanceIncident(t: IncidentTemplate, r: IncidentRecord, a: AdvanceInput): AdvanceResult {
  const i = r.incident;
  const cur = i.phase;
  const isAction = (ACTION_PHASES as readonly string[]).includes(cur);
  let met = false, playerPoints = 0;
  if (cur === 'rumor') met = a.rumorAgeTicks >= t.rumorTicks;
  else if (isAction) {
    const w = r.windows[cur], close = i.phaseDeadlineUtc;
    if (w && close !== undefined) { const tally = tallyPhase(t, i.id, cur as ActionPhaseKey, w.openedAt, close, a.contributions); met = goalMet(t, cur as ActionPhaseKey, tally); playerPoints = tally.playerPoints; }
  }
  const plan = evaluatePhase(i, { nowUtc: a.nowUtc, worldTick: a.worldTick, worldFrozen: a.worldFrozen, goalMet: met, totalContribution: playerPoints, advancesSoFar: a.advancesSoFar });
  if (!plan.advance) return { record: r, plan, events: [] };

  // 关窗时刻永远不晚于期限：评估来晚了，期限之后到的贡献也一概迟到（目标在期限前达成的，按期限关窗；更早达成的按此刻）
  const closedAt = i.phaseDeadlineUtc !== undefined ? Math.min(a.nowUtc, i.phaseDeadlineUtc) : a.nowUtc;
  const next = nextPhase(cur);
  if (cur === 'rumor') {
    const nextRule = t.phases.investigation;
    const incident: WorldIncident = { ...withoutDeadlines(i), phase: 'investigation', phaseDeadlineUtc: a.nowUtc + effectiveWindowMs(nextRule.windowMs, a.windowScale), revision: i.revision + 1 };
    const record: IncidentRecord = { incident, results: r.results, windows: { ...r.windows, rumor: { openedAt: r.windows.rumor?.openedAt ?? i.startedAtUtc, closedAt: a.nowUtc }, investigation: { openedAt: a.nowUtc } } };
    return { record, plan, closedPhase: 'rumor', phaseResult: 'met', events: lineEvents('enter', 'investigation', t.lines.enter.investigation) };
  }
  const phase = cur as ActionPhaseKey, result = plan.result;
  const results = { ...r.results, [phase]: result };
  const windows = { ...r.windows, [phase]: { openedAt: r.windows[phase]?.openedAt ?? i.startedAtUtc, closedAt } };
  const events = lineEvents('result', phase, t.lines.result[phase][result]);
  if (phase === 'confrontation') {
    const outcome = finalOutcome({ investigation: results.investigation ?? 'no_participation', preparation: results.preparation ?? 'no_participation', confrontation: result });
    const incident: WorldIncident = { ...withoutDeadlines(i), phase: 'settlement', status: 'settled', outcome, revision: i.revision + 1 };
    return { record: { incident, results, windows }, plan, closedPhase: phase, phaseResult: result, events: [...events, ...lineEvents('outcome', 'settlement', t.lines.outcome[outcome])] };
  }
  const nextPhaseKey = next as ActionPhaseKey;
  const incident: WorldIncident = { ...withoutDeadlines(i), phase: nextPhaseKey, phaseDeadlineUtc: a.nowUtc + effectiveWindowMs(t.phases[nextPhaseKey].windowMs, a.windowScale), revision: i.revision + 1 };
  return { record: { incident, results, windows: { ...windows, [nextPhaseKey]: { openedAt: a.nowUtc } } }, plan, closedPhase: phase, phaseResult: result, events: [...events, ...lineEvents('enter', nextPhaseKey, t.lines.enter[nextPhaseKey])] };
}

/* ───────────── 了结：功勋与后果 ───────────── */

export interface MeritShare { readonly actorId: string; readonly merit: number; readonly sectId?: string; readonly rewardKey: string }
export type SettlementResult =
  | { readonly ok: true; readonly outcome: IncidentOutcome; readonly shares: readonly MeritShare[]; readonly sectCredits: Readonly<Record<string, number>>; readonly totalMerit: number; readonly consequence: IncidentTemplate['consequences'][IncidentOutcome] }
  | { readonly ok: false; readonly reason: 'not_settled' | 'record_invalid' };

/**
 * 了结时算功勋。纯函数：同一份记录与同一批贡献永远算出同一个结果（重放不重复）；
 * 只算玩家（NPC 不领功勋）；每名玩家一个事件只有一份（rewardKey = incidentId|player:actorId）；
 * 个人上限、事件总上限、按结局折算——没有人参与就没有功勋。
 */
export function settlementShares(t: IncidentTemplate, r: IncidentRecord, contributions: readonly Contribution[]): SettlementResult {
  const i = r.incident;
  if (i.status !== 'settled' || i.outcome === undefined) return { ok: false, reason: 'not_settled' };
  if (recordViolations(r).length) return { ok: false, reason: 'record_invalid' };
  const points: Record<string, number> = {}, sectOf: Record<string, string> = {};
  for (const p of ACTION_PHASES) {
    const w = r.windows[p]; if (!w || w.closedAt === undefined) continue;
    // Early goal closure includes contributions validated in its closing millisecond.
    // The original UTC deadline is still exclusive, including when evaluation is late.
    const close = Math.min(w.closedAt + (r.results[p] === 'met' ? 1 : 0), w.openedAt + t.phases[p].windowMs);
    const tally = tallyPhase(t, i.id, p, w.openedAt, close, contributions);
    for (const [actor, pts] of Object.entries(tally.byActor)) if (actor.startsWith('player:')) points[actor] = (points[actor] ?? 0) + pts;
    for (const [actor, sect] of Object.entries(tally.sectOf)) if (sectOf[actor] === undefined) sectOf[actor] = sect;
  }
  const pct = t.merit.outcomePct[i.outcome];
  let list = Object.keys(points).sort().map((actor) => ({ actor, merit: Math.floor((Math.min(points[actor], t.merit.perActorCap) * pct) / 100) })).filter((x) => x.merit > 0);
  const sum = list.reduce((n, x) => n + x.merit, 0);
  if (sum > t.merit.totalCap) list = list.map((x) => ({ ...x, merit: Math.floor((x.merit * t.merit.totalCap) / sum) })).filter((x) => x.merit > 0);
  const shares: MeritShare[] = list.map(({ actor, merit }) => {
    const actorId = actor.slice('player:'.length), sectId = sectOf[actor];
    return { actorId, merit, ...(sectId === undefined ? {} : { sectId }), rewardKey: i.id + '|' + actor };
  });
  const sectCredits: Record<string, number> = {};
  for (const s of shares) if (s.sectId !== undefined) sectCredits[s.sectId] = (sectCredits[s.sectId] ?? 0) + s.merit;
  return { ok: true, outcome: i.outcome, shares, sectCredits, totalMerit: shares.reduce((n, s) => n + s.merit, 0), consequence: t.consequences[i.outcome] };
}
