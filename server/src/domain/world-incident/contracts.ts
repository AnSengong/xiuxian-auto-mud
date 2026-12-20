/**
 * WORLD-01-A · 世界级事件（≤10 人共享世界的跨时间、跨宗门协作事件）的契约。
 * **只有类型、闭集常量与纯函数**：没有规则内容、没有 IO、不读世界、不接任何入口，所以它本身不让游戏里多出任何事件——
 * 它冻结的是五个阶段、两种时钟、贡献的口径与幂等键、必须持久的事实、信息的三种可见范围，以及推进上限与失败恢复策略
 * （审计与论证见 `PLAN/WORLD-CONTRACT.md`，每条代码事实的锚点见 `EVIDENCE/WORLD-01-A/`）。
 *
 * 与既有机制的关系（查实后的复用边界）：
 *   · `incident.ts`（T-095）：一个种类同一时刻最多一个进行中实例、条件触发、零随机、记录落 world_meta——沿用"单实例 + 只写不删"的纪律，
 *     但它只有 active/resolved 两态、由"有人击败异兽"了结，没有阶段、贡献、期限，所以不能直接当世界事件用；
 *   · `seal/*`（C2-62）：每宗一本账、首见即锚定当日不补算、每人出力、"卸压只能拖慢不能冻住剧情"——沿用这些纪律；
 *   · G7 `ch3-causal-*`：授权 / 回执 / 幂等 / 有限步数（`RELAY_MAX_LEGS = 3`、`MAX_CAUSAL_SOURCE_REFS = 8`）的范式——上限沿用同一量级。
 */

/* ───────────── 五个阶段与两种时钟 ───────────── */

export const INCIDENT_PHASES = Object.freeze(['rumor', 'investigation', 'preparation', 'confrontation', 'settlement'] as const);
export type IncidentPhase = (typeof INCIDENT_PHASES)[number];
export type IncidentStatus = 'active' | 'settled';
export type IncidentOutcome = 'success' | 'partial' | 'failure';
/** 一个阶段怎么收场：达成目标 / 到期但有人参与未达成 / 到期且没有任何贡献 */
export type PhaseResult = 'met' | 'timed_out' | 'no_participation';

/**
 * 每个阶段由哪种时钟推进：
 *   · `world_fact`：由世界事实（地域变量越阈值）进入，**没有期限**；世界冻结时它不推进（世界本来也没在演化）；
 *   · `utc`：玩家行动窗口，有**真实时间**（UTC 毫秒）的期限，**不受世界闲置冻结影响**——否则没人在线时没人能错过、也没人能推进；
 *   · `none`：结算，在关闭上一个阶段的同一次评估里完成，不等待。
 */
export type IncidentClock = 'world_fact' | 'utc' | 'none';
export const PHASE_CLOCK: Readonly<Record<IncidentPhase, IncidentClock>> = Object.freeze({
  rumor: 'world_fact', investigation: 'utc', preparation: 'utc', confrontation: 'utc', settlement: 'none'
});
export const nextPhase = (p: IncidentPhase): IncidentPhase | undefined => INCIDENT_PHASES[INCIDENT_PHASES.indexOf(p) + 1];

/** 一次评估最多推进几个阶段：停机很久之后也不会一口气把 异兆→…→结算 全部吞掉，过期的阶段在接下来的评估里**逐个**收场、各写各的事实 */
export const MAX_PHASE_ADVANCES_PER_EVALUATION = 1;
/** 同一时刻进行中的世界事件上限（≤10 人的世界；与 T-095「同种类至多一个进行中实例」同一纪律，再加全局上限） */
export const MAX_ACTIVE_INCIDENTS = 1;
/** 因果链的跳数与源事件数上限（与 G7 的 RELAY_MAX_LEGS / MAX_CAUSAL_SOURCE_REFS 同一量级） */
export const MAX_CAUSE_HOPS = 3;
export const MAX_CAUSE_EVENT_IDS = 8;
/** 每个世界日最多新开几个世界事件（防环：同源 / 连锁都不能靠"一天开很多个"绕过） */
export const MAX_NEW_INCIDENTS_PER_WORLD_DAY = 1;

export interface IncidentScope { readonly kind: 'world' | 'region' | 'sect'; readonly id?: string }
export interface WorldIncident {
  readonly id: string;
  readonly templateId: string;
  readonly scope: IncidentScope;
  readonly phase: IncidentPhase;
  readonly status: IncidentStatus;
  /** 事件开始的真实时间（UTC 毫秒）；之后所有期限都以它为下界 */
  readonly startedAtUtc: number;
  /** 本阶段的真实期限（UTC 毫秒）；只有 `utc` 时钟的阶段有 */
  readonly phaseDeadlineUtc?: number;
  /** 可选：本阶段的世界刻期限；世界冻结时世界刻不动，所以只会在世界运行时到期 */
  readonly worldTickDeadline?: number;
  /** 每次变更 +1；旧请求带旧 revision 一律作废 */
  readonly revision: number;
  /** 引起它的正式世界事件 id（因果源）；用于回声与溯源 */
  readonly causeEventIds: readonly number[];
  /** 整条因果链的根（不随跳数变化）；同一个根只能开一次事件，已了结的也算 */
  readonly rootCauseId: string;
  /** 从根到本事件隔了几跳（0 = 根因直接引出） */
  readonly hop: number;
  /** 只有 settled 才有 */
  readonly outcome?: IncidentOutcome;
}

export type IncidentViolation =
  | 'bad_id' | 'bad_template' | 'bad_scope' | 'bad_revision' | 'bad_cause_events' | 'bad_root_cause' | 'bad_hop' | 'bad_started_at'
  | 'status_phase_mismatch' | 'missing_outcome' | 'unexpected_outcome' | 'missing_deadline' | 'unexpected_deadline' | 'deadline_before_start' | 'bad_world_tick_deadline';
const isId = (x: unknown): x is string => typeof x === 'string' && /^[a-z][a-z0-9_]{0,63}$/.test(x);
const isInt = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x);

/** 一条事件记录结构上合不合法；不判世界事实 */
export function incidentViolations(i: WorldIncident): IncidentViolation[] {
  const out: IncidentViolation[] = [];
  if (!isId(i.id)) out.push('bad_id');
  if (!isId(i.templateId)) out.push('bad_template');
  const s = i.scope;
  if (!s || !['world', 'region', 'sect'].includes(s.kind) || (s.kind === 'world' ? s.id !== undefined : !isId(s.id))) out.push('bad_scope');
  if (!isInt(i.revision) || i.revision < 0) out.push('bad_revision');
  const causes = Array.isArray(i.causeEventIds) ? i.causeEventIds : [];
  if (causes.length < 1 || causes.length > MAX_CAUSE_EVENT_IDS || causes.some(c => !isInt(c) || c <= 0) || new Set(causes).size !== causes.length) out.push('bad_cause_events');
  if (typeof i.rootCauseId !== 'string' || !i.rootCauseId || i.rootCauseId.length > 64) out.push('bad_root_cause');
  if (!isInt(i.hop) || i.hop < 0 || i.hop > MAX_CAUSE_HOPS) out.push('bad_hop');
  if (!isInt(i.startedAtUtc) || i.startedAtUtc < 0) out.push('bad_started_at');
  const settled = i.status === 'settled';
  if (settled !== (i.phase === 'settlement')) out.push('status_phase_mismatch');
  if (settled && i.outcome === undefined) out.push('missing_outcome');
  if (!settled && i.outcome !== undefined) out.push('unexpected_outcome');
  const clock = PHASE_CLOCK[i.phase];
  if (clock === 'utc' && i.phaseDeadlineUtc === undefined) out.push('missing_deadline');
  if (clock !== 'utc' && i.phaseDeadlineUtc !== undefined) out.push('unexpected_deadline');
  if (i.phaseDeadlineUtc !== undefined && isInt(i.startedAtUtc) && (!isInt(i.phaseDeadlineUtc) || i.phaseDeadlineUtc <= i.startedAtUtc)) out.push('deadline_before_start');
  if (i.worldTickDeadline !== undefined && (!isInt(i.worldTickDeadline) || i.worldTickDeadline < 0 || clock !== 'utc')) out.push('bad_world_tick_deadline');
  return out;
}

/* ───────────── 开新事件：防环 ───────────── */

export interface IncidentStartFacts {
  /** 总开关（默认关；关闭只禁新事件，已有记录照常可读） */
  readonly switchOn: boolean;
  /** 模板在评审过的白名单里（事件种子是闭集，不是自由文本） */
  readonly templateListed: boolean;
  /** 当前进行中的事件数 */
  readonly activeCount: number;
  /** 同一模板是否已有进行中的实例 */
  readonly sameTemplateActive: boolean;
  readonly rootCauseId: string;
  /** 已用过的根因（含已了结的） */
  readonly rootCausesUsed: readonly string[];
  readonly hop: number;
  /** 今天（世界日）已经新开了几个 */
  readonly startedToday: number;
}
export type IncidentStartRefusal = '' | 'switch_off' | 'template_not_listed' | 'hop_limit' | 'root_cause_used' | 'template_active' | 'active_cap' | 'daily_quota';
/** 多个原因同时成立时报哪个：固定优先级，不随对象字段顺序漂移 */
export const INCIDENT_START_REFUSAL_ORDER: readonly Exclude<IncidentStartRefusal, ''>[] = Object.freeze(['switch_off', 'template_not_listed', 'hop_limit', 'root_cause_used', 'template_active', 'active_cap', 'daily_quota'] as const);
export function incidentStartRefusal(f: IncidentStartFacts): IncidentStartRefusal {
  const hit: Record<Exclude<IncidentStartRefusal, ''>, boolean> = {
    switch_off: !f.switchOn,
    template_not_listed: !f.templateListed,
    hop_limit: !isInt(f.hop) || f.hop < 0 || f.hop > MAX_CAUSE_HOPS,
    root_cause_used: f.rootCausesUsed.includes(f.rootCauseId),
    template_active: f.sameTemplateActive,
    active_cap: f.activeCount >= MAX_ACTIVE_INCIDENTS,
    daily_quota: f.startedToday >= MAX_NEW_INCIDENTS_PER_WORLD_DAY
  };
  for (const r of INCIDENT_START_REFUSAL_ORDER) if (hit[r]) return r;
  return '';
}

/* ───────────── 评估：阶段什么时候收场（纯函数） ───────────── */

export interface EvaluationInput {
  /** 现在的真实时间（UTC 毫秒） */
  readonly nowUtc: number;
  /** 世界刻（世界冻结时它不动） */
  readonly worldTick: number;
  /** 世界当前是否因无人在线而冻结（`world-idle` 的判据，由调用方注入） */
  readonly worldFrozen: boolean;
  /** 本阶段的目标是否已由已落库的事实达成 */
  readonly goalMet: boolean;
  /** 本阶段已验证的贡献总量 */
  readonly totalContribution: number;
  /** 这次评估里已经推进了几个阶段 */
  readonly advancesSoFar: number;
}
export type DueReason = 'goal_met' | 'utc_deadline' | 'world_tick_deadline';
export type EvaluationPlan =
  | { readonly advance: false; readonly blocked?: 'settled' | 'world_frozen' | 'cap_reached' }
  | { readonly advance: true; readonly reason: DueReason; readonly result: PhaseResult };

/**
 * 这个阶段现在该不该收场、以什么结果收场。
 *   · 真实期限（UTC）到了就到了——**不看世界是不是冻结**（冻结只意味着世界没在演化，不意味着窗口没在流逝）；
 *   · 世界刻期限只在世界运行时才会到（冻结时世界刻不动）；`world_fact` 阶段在冻结时不推进；
 *   · 一次评估最多推进 `MAX_PHASE_ADVANCES_PER_EVALUATION` 个阶段，多出来的留给下一次评估；
 *   · 到期时：有贡献且达成 ⇒ `met`；有贡献未达成 ⇒ `timed_out`；零贡献 ⇒ `no_participation`。目标提前达成 ⇒ `met`。
 */
export function evaluatePhase(i: WorldIncident, input: EvaluationInput): EvaluationPlan {
  if (i.status === 'settled') return { advance: false, blocked: 'settled' };
  const clock = PHASE_CLOCK[i.phase];
  const utcDue = clock === 'utc' && i.phaseDeadlineUtc !== undefined && input.nowUtc >= i.phaseDeadlineUtc;
  const tickDue = !input.worldFrozen && i.worldTickDeadline !== undefined && input.worldTick >= i.worldTickDeadline;
  const metEarly = input.goalMet && !(clock === 'world_fact' && input.worldFrozen);
  if (!utcDue && !tickDue && !metEarly) return { advance: false, ...(clock === 'world_fact' && input.worldFrozen && input.goalMet ? { blocked: 'world_frozen' as const } : {}) };
  if (input.advancesSoFar >= MAX_PHASE_ADVANCES_PER_EVALUATION) return { advance: false, blocked: 'cap_reached' };
  const result: PhaseResult = input.goalMet ? 'met' : input.totalContribution > 0 ? 'timed_out' : 'no_participation';
  return { advance: true, reason: metEarly ? 'goal_met' : utcDue ? 'utc_deadline' : 'world_tick_deadline', result };
}

/** 三个行动阶段各自怎么收场，决定整件事的结局——规则决定，永远有结果，永远不是模型说了算 */
export type ActionPhase = 'investigation' | 'preparation' | 'confrontation';
export function finalOutcome(r: Readonly<Record<ActionPhase, PhaseResult>>): IncidentOutcome {
  if (r.confrontation === 'no_participation') return 'failure';
  if (r.confrontation === 'met') return r.investigation === 'met' && r.preparation === 'met' ? 'success' : 'partial';
  return r.preparation === 'met' ? 'partial' : 'failure';
}

/* ───────────── 贡献：口径、幂等键 ───────────── */

export type ContributionKind = 'investigate' | 'confirm' | 'clear' | 'donate' | 'repair' | 'quota' | 'combat' | 'relief';
/** 每个阶段允许的贡献种类；异兆与结算阶段没有玩家贡献 */
export const PHASE_CONTRIBUTION_KINDS: Readonly<Record<IncidentPhase, readonly ContributionKind[]>> = Object.freeze({
  rumor: [], investigation: ['investigate', 'confirm', 'clear'], preparation: ['donate', 'repair', 'quota'], confrontation: ['combat', 'relief'], settlement: []
});
/** public = 天下皆知；sect = 本宗；self = 本人。映射见 VISIBILITY_CHANNELS */
export type IncidentVisibility = 'public' | 'sect' | 'self';
export interface Contribution {
  readonly incidentId: string;
  readonly phase: IncidentPhase;
  readonly actorKind: 'player' | 'npc';
  readonly actorId: string;
  /** 验证当刻该行动者所属的宗门（之后不随他改投而变）；无宗门的玩家 / 访客可以贡献，只是没有宗门归属 */
  readonly sectId?: string;
  /** 贡献必须能指到一条**已落库**的回执 / 事件；聊天原话与 AI 回复永远不算 */
  readonly sourceReceiptId: string;
  readonly kind: ContributionKind;
  /** 非负整数；单位由模板（WORLD-01-B 的纯函数）按种类定义 */
  readonly amount: number;
  readonly validatedAt: number;
  readonly visibility: IncidentVisibility;
}
/** 幂等键：同一个键只会记一次；重放什么也不写 */
export const contributionKey = (c: Pick<Contribution, 'incidentId' | 'actorKind' | 'actorId' | 'phase' | 'sourceReceiptId'>): string =>
  [c.incidentId, c.actorKind, c.actorId, c.phase, c.sourceReceiptId].join('|');

export type ContributionViolation = 'bad_incident' | 'kind_not_allowed_in_phase' | 'bad_actor' | 'bad_sect' | 'bad_receipt' | 'bad_amount' | 'bad_validated_at' | 'bad_visibility' | 'npc_self_visibility';
export function contributionViolations(c: Contribution): ContributionViolation[] {
  const out: ContributionViolation[] = [];
  if (!isId(c.incidentId)) out.push('bad_incident');
  if (!(PHASE_CONTRIBUTION_KINDS[c.phase] ?? []).includes(c.kind)) out.push('kind_not_allowed_in_phase');
  if ((c.actorKind !== 'player' && c.actorKind !== 'npc') || typeof c.actorId !== 'string' || !c.actorId || c.actorId.length > 64) out.push('bad_actor');
  if (c.sectId !== undefined && !isId(c.sectId)) out.push('bad_sect');
  if (typeof c.sourceReceiptId !== 'string' || !c.sourceReceiptId || c.sourceReceiptId.length > 128) out.push('bad_receipt');
  if (!isInt(c.amount) || c.amount < 0) out.push('bad_amount');
  if (!isInt(c.validatedAt) || c.validatedAt < 0) out.push('bad_validated_at');
  if (!['public', 'sect', 'self'].includes(c.visibility)) out.push('bad_visibility');
  else if (c.actorKind === 'npc' && c.visibility === 'self') out.push('npc_self_visibility');
  return out;
}

/* ───────────── 可见性：三种范围落在既有的哪条通道上 ───────────── */

/**
 * 既有事件受众只有三个：`self | scene | world`（`types.ts` 的 `EVENT_AUDIENCES`）——**没有 `sect`**，也不新增。
 * 宗门范围的信息走「宗门自己的事务堂：scene 受众 + 宗门告示账」（与 `sect-bulletin.ts` 同一做法）。
 * 任何人（玩家或 NPC）知道一件世界事件，只能经观察 / 传播（`observation.ts` / `propagation.ts`）带着 `sourceEventId` 到达，
 * 不得由世界事件直接把知识灌给全体或某个人。
 */
export const VISIBILITY_CHANNELS: Readonly<Record<IncidentVisibility, { readonly audience: 'world' | 'scene' | 'self'; readonly via: string }>> = Object.freeze({
  public: { audience: 'world', via: 'rumor + propagation, linked to the source event' },
  sect: { audience: 'scene', via: "the sect's own office and its bulletin ledger" },
  self: { audience: 'self', via: "the player's own receipt" }
});

/* ───────────── 冻结的不变量（文字版；WORLD-01-B/C 的每条测试对应其中一条） ───────────── */

export interface IncidentInvariant { readonly id: string; readonly rule: string }
export const WORLD_INCIDENT_INVARIANTS: readonly IncidentInvariant[] = Object.freeze([
  { id: 'W1', rule: '事件记录、贡献、阶段变更与它们产生的正式事件，和世界状态在同一个 SQLite 事务里提交；内存不得先于磁盘。' },
  { id: 'W2', rule: '一次评估至多推进 MAX_PHASE_ADVANCES_PER_EVALUATION 个阶段，每次推进各写各的正式事件；停机再久也不会静默吞掉中间阶段，过期阶段在随后的评估里逐个收场。' },
  { id: 'W3', rule: '两种时钟分开定义：玩家行动窗口用 UTC 期限，不受世界闲置冻结影响；世界内演化（world_fact / 世界刻）冻结时不推进。重启不补算世界日，也不跳过或重复收场任何 UTC 期限。' },
  { id: 'W4', rule: '评估是惰性且幂等的：世界在运行时由世界 tick 调用，另在每次读取事件 / 提交贡献时和启动时调用——冻结的世界藏不住过期的阶段；同样输入再评估一次什么也不改；读路径上的评估只有在确有阶段到期时才写库。' },
  { id: 'W5', rule: '贡献只在能指到已落库回执时才算；聊天原话与 AI 回复永远不算；以 contributionKey 幂等，重放什么也不写。' },
  { id: 'W6', rule: '三宗的贡献是异步的：没有任何规则要求两个人同时在线；宗门在验证当刻冻结到贡献上，按宗分账；无宗门的玩家可贡献但无宗门归属。' },
  { id: 'W7', rule: '可见性按受众分：public（world 受众，经异兆 + 传播并链到源事件）、sect（本宗事务堂的 scene 受众 + 告示账）、self（self 受众）；不新增受众枚举；不得由事件直接给全体灌知识。' },
  { id: 'W8', rule: '结局由规则决定且永远存在：超时与零参与都有确定结果（finalOutcome），不会永远悬着，也不由模型决定；后果以带源事件 id 的世界 / 地区 / 宗门事实写入。' },
  { id: 'W9', rule: '有界：同时进行中的事件至多 MAX_ACTIVE_INCIDENTS 个，同一模板至多一个；因果链至多 MAX_CAUSE_HOPS 跳、MAX_CAUSE_EVENT_IDS 个源事件；同一根因（含已了结的）不得再开第二个事件，每个世界日至多新开 MAX_NEW_INCIDENTS_PER_WORLD_DAY 个；判定与固定拒绝优先级见 incidentStartRefusal。' },
  { id: 'W10', rule: '评估出错时事件保持原样（不留半步推进），记日志，不打断玩法与世界 tick（与"AI 挂了不能让玩法中断"同一纪律）。' },
  { id: 'W11', rule: '新开关默认关；关闭只禁新事件与新贡献，已有进行中的事件仍按期评估并收场（否则关闭会让它永远悬着，违反 W8），已有记录、回执与回声照常可读（与 LGE_SECT_EXPANSION 同一做法）。' },
  { id: 'W12', rule: 'NPC 贡献来自规则，永远不领取真人的个人奖励；玩家拒绝参与时剧情照样按期推进到有结果的结局。' }
]);

/** PGX-WORLD-RULE-01: an explicit server-owned catalog capability. The rule module
 * keeps its original contract/data dependency boundary. Metadata is not world state.
 * Only validated, frozen templates from the catalog author are bound here.
 */
export interface IncidentTemplateCatalog {readonly version:1;readonly policyId:string;readonly ids:readonly string[]}
const incidentCatalogs=new WeakMap<IncidentTemplateCatalog,ReadonlyMap<string,unknown>>();
export function bindIncidentTemplateCatalog(policyId:string,templates:readonly {readonly id:string}[]):IncidentTemplateCatalog {
  const catalog=Object.freeze({version:1 as const,policyId,ids:Object.freeze(templates.map(t=>t.id))});
  incidentCatalogs.set(catalog,new Map(templates.map(t=>[t.id,t])));return catalog;
}
export function incidentCatalogTemplateOf(catalog:IncidentTemplateCatalog,id:string):unknown {return incidentCatalogs.get(catalog)?.get(id);}
