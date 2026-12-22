/**
 * EXP-02-A · 第四章（元婴 · 跨州追索）与第五章（化神 · 势力选择）的故事契约。
 * **只有类型、闭集常量、两份"提案状态"的契约数据和纯校验**：没有 import、不读世界、不接任何入口、没有开关生效。
 * 它冻结的是：每章需要什么样的地区（≥3 个有职责的 NPC 槽位）、资源的获得与消费链、挑战、事实及其受众、事实消费者、回访，
 * 第四章三种解法（调查 / 战斗 / 交涉）各自的成本、结果、失败补救、防刷，第五章每个选择的实际后果。
 *
 * 诚实边界（"不用文档或未实现接口冒充新章节"）：
 *   · 所有 NPC / 地点槽位都是 `unbound`——真实的地区、地点、NPC 编号由 EXP-MAP-01 / EXP-MAP-03 绑定，这里不虚构；
 *     `unboundSlots()` 列出还没绑定的槽位，`status` 恒为 `PROPOSED`。
 *   · 成本只冻结"种类 + 必须非零"，具体数值由 EXP-02-B/C/D 用节奏工具标定，不在契约叶里拍脑袋。
 *   · 设计稿里的 `WorldFactRef` 在代码里并不存在；事实一律指向既有的 `FactRef` / `fact:<id>` / 任务线阶段（见 docs/chapter4/DESIGN.md）。
 */

/* ───────────── 闭集常量 ───────────── */

export const LATER_CHAPTER_IDS = Object.freeze(['chapter4', 'chapter5'] as const);
export type LaterChapterId = (typeof LATER_CHAPTER_IDS)[number];
/** 每章开关的名字；默认关，关闭只禁新开始与新办理 */
export const CHAPTER_SWITCHES = Object.freeze({ chapter4: 'LGE_CHAPTER4', chapter5: 'LGE_CHAPTER5' } as const);
export const CHAPTER_STAGE = Object.freeze({ chapter4: 'nascent', chapter5: 'spirit' } as const);
/** 每个可玩地区至少几个有实际职责的 NPC（设计稿 08「章节内容最小包」） */
export const MIN_DUTY_NPCS = 3;
export const MIN_FACT_CONSUMERS = 3;
export const MIN_CHOICES = 2;
export const FLOW_ORDER = Object.freeze(['start', 'choose', 'challenge', 'result'] as const);

export const SOLUTION_KINDS = Object.freeze(['investigate', 'combat', 'negotiate'] as const);
export type SolutionKind = (typeof SOLUTION_KINDS)[number];
export const COST_KINDS = Object.freeze(['time', 'spirit_stone', 'material', 'standing', 'health', 'item_consumed', 'contribution'] as const);
export type CostKind = (typeof COST_KINDS)[number];
/** rule = 改某条服务端规则（价格 / 通行 / 额度）；resource = 物品 / 灵石 / 贡献；relation = 声望 / NPC 态度；region_state = 地区变量或可达性 */
export const CONSEQUENCE_KINDS = Object.freeze(['rule', 'resource', 'relation', 'region_state'] as const);
export type ConsequenceKind = (typeof CONSEQUENCE_KINDS)[number];
export const CONSUMER_KINDS = Object.freeze(['bulletin', 'access_rule', 'price_rule', 'npc_revisit', 'next_chapter_gate'] as const);
export type ConsumerKind = (typeof CONSUMER_KINDS)[number];

/** 事实的范围，以及它最多能让哪些受众看见——对应既有 `EVENT_AUDIENCES = self | scene | world`（没有 sect，宗门范围走 scene） */
export type FactScope = 'personal' | 'sect' | 'public';
export type Audience = 'self' | 'scene' | 'world';
export const SCOPE_MAX_AUDIENCE: Readonly<Record<FactScope, readonly Audience[]>> = Object.freeze({
  personal: Object.freeze(['self'] as const), sect: Object.freeze(['self', 'scene'] as const), public: Object.freeze(['self', 'scene', 'world'] as const)
});
/** 改 NPC 位置 / 职责的机制：今天只有 `move_to` 有执行器，其余意图（含 persist_goal）都没有 */
export const NPC_CHANGE_MECHANISMS = Object.freeze(['move_to_intent', 'duty_rule'] as const);

/* ───────────── 槽位与规格 ───────────── */

/** 绑定：work = 由哪个工作项把真实编号填进来；没有 id 就是还没绑定 */
export interface Binding { readonly work: 'EXP-MAP-01' | 'EXP-MAP-02' | 'EXP-MAP-03' | 'EXISTING'; readonly id?: string }
export interface DutySlot { readonly id: string; readonly duty: string; readonly serves: readonly string[]; readonly binding: Binding }
export interface ResourceSlot { readonly id: string; readonly name: string; readonly sources: readonly string[]; readonly consumers: readonly string[] }
export interface ChallengeSlot {
  readonly id: string; readonly name: string;
  /** 一个人必须能完成；组队只是可选（不强制组队） */
  readonly soloCompletable: boolean; readonly partyOptional: boolean;
  /** 结算依据：真实战斗引擎结果，或真实调查回执；不接受虚构战报 */
  readonly real: 'battle_engine' | 'investigation_receipt'; readonly failureRemedy: string;
}
export interface FactSpec {
  readonly id: string; readonly text: string; readonly scope: FactScope; readonly from: 'prior' | 'new';
  /** 由哪些入口 / 解法 / 选择槽位产生；prior 的事实为空 */
  readonly producedBy: readonly string[];
}
export interface CostSpec { readonly kind: CostKind; readonly note: string }
export interface EntrySpec { readonly id: string; readonly grantedBy: string; readonly freeIfAny: readonly string[]; readonly otherwiseCost: CostKind; readonly produces: readonly string[] }
export interface SolutionSpec {
  readonly id: string; readonly kind: SolutionKind; readonly title: string;
  readonly requires: readonly string[]; readonly costs: readonly CostSpec[];
  readonly challenge?: string; readonly produces: readonly string[];
  readonly onFailure: { readonly remedy: string; readonly retriable: boolean };
  /** 怎么防止重复调查 / 重复战斗刷奖励 */
  readonly farmGuard: string;
}
export interface ChoiceSpec {
  readonly id: string; readonly label: string; readonly requires: readonly string[];
  readonly consequences: readonly { readonly kind: ConsequenceKind; readonly note: string }[];
  readonly produces: readonly string[]; readonly lockedAfter: string;
}
export interface ConsumerSlot { readonly id: string; readonly kind: ConsumerKind; readonly reads: readonly string[]; readonly audience: Audience; readonly effect: string }
/** npc 指向职责槽位 id，或 'echo'（昔日同行者：只在玩家真实的历史记录里有这个人时才出现，绝不虚构） */
export interface RevisitRule { readonly id: string; readonly npc: string; readonly whenFact: string; readonly lineSource: 'rule_template'; readonly audience: Audience }

interface ChapterBase {
  readonly id: LaterChapterId; readonly title: string; readonly status: 'PROPOSED';
  readonly stage: 'nascent' | 'spirit';
  readonly switch: { readonly name: string; readonly defaultOn: boolean };
  readonly gate: { readonly realm: 'nascent' | 'spirit'; readonly requiresAny: readonly string[]; readonly recoverable: string };
  readonly duties: readonly DutySlot[]; readonly resources: readonly ResourceSlot[]; readonly challenges: readonly ChallengeSlot[];
  readonly facts: readonly FactSpec[]; readonly consumers: readonly ConsumerSlot[]; readonly revisits: readonly RevisitRule[];
  readonly reward: { readonly perChapterOnce: boolean; readonly secondPays: boolean };
  readonly ai: 'reword_only'; readonly npcChange: (typeof NPC_CHANGE_MECHANISMS)[number];
  readonly forbiddenReveals: readonly string[]; readonly allowedReveals: readonly string[];
}
export interface Chapter4Contract extends ChapterBase { readonly id: 'chapter4'; readonly stage: 'nascent'; readonly entry: EntrySpec; readonly solutions: readonly SolutionSpec[] }
export interface Chapter5Contract extends ChapterBase { readonly id: 'chapter5'; readonly stage: 'spirit'; readonly flow: readonly string[]; readonly choices: readonly ChoiceSpec[] }
export type ChapterContract = Chapter4Contract | Chapter5Contract;

/* ───────────── 校验 ───────────── */

export type ContractViolation =
  | 'switch_not_default_off' | 'bad_stage' | 'few_duty_npcs' | 'duplicate_duty' | 'duty_serves_nothing' | 'duty_dangling'
  | 'resource_no_source' | 'resource_no_consumer' | 'resource_dangling' | 'no_challenge' | 'challenge_not_solo' | 'challenge_no_remedy'
  | 'duplicate_fact' | 'fact_unproduced' | 'fact_producer_unknown' | 'few_consumers' | 'consumer_reads_unknown_fact' | 'consumer_audience_exceeds_scope'
  | 'revisit_dangling' | 'revisit_audience_exceeds_scope' | 'outcome_without_revisit' | 'gate_unrecoverable' | 'gate_fact_unknown'
  | 'reward_not_once' | 'ai_decides' | 'reveal_overlap' | 'npc_change_unexecutable'
  | 'solution_set_wrong' | 'solution_no_cost' | 'solution_no_result' | 'solution_no_remedy' | 'solution_requires_unknown' | 'solution_depends_on_another'
  | 'solution_no_farm_guard' | 'solution_costs_identical' | 'solution_challenge_unknown' | 'combat_without_challenge' | 'no_common_resolution' | 'entry_unrecoverable'
  | 'few_choices' | 'choices_identical' | 'choice_without_consequence' | 'consequence_kinds_narrow' | 'choice_requires_unknown' | 'choice_not_locked' | 'flow_wrong';

const dup = (xs: readonly string[]): boolean => new Set(xs).size !== xs.length;
const kindsOf = (s: SolutionSpec): string => [...new Set(s.costs.map((c) => c.kind))].sort().join(',');

export function chapterContractViolations(c: ChapterContract): ContractViolation[] {
  const out = new Set<ContractViolation>();
  const dutyIds = c.duties.map((d) => d.id), challengeIds = c.challenges.map((x) => x.id), factIds = c.facts.map((f) => f.id);
  const outcomes: readonly { id: string; produces: readonly string[] }[] = c.id === 'chapter4' ? c.solutions : c.choices;
  const outcomeIds = outcomes.map((o) => o.id), entryIds = c.id === 'chapter4' ? [c.entry.id] : [];
  entryIds.push(...(c.id === 'chapter4' ? [] : ['ch5_start']));    // 第五章的"开始"由势力使者办理，也是一个合法的服务目标 / 事实产生者
  const producers = new Set([...outcomeIds, ...entryIds]), factSet = new Set(factIds);
  const serveTargets = new Set([...outcomeIds, ...entryIds, ...challengeIds, ...c.consumers.map((k) => k.id)]);
  const consumerTargets = new Set([...outcomeIds, ...c.consumers.map((k) => k.id)]);
  const scopeOf = (id: string): FactScope | undefined => c.facts.find((f) => f.id === id)?.scope;

  if (c.switch.defaultOn !== false || c.switch.name !== CHAPTER_SWITCHES[c.id]) out.add('switch_not_default_off');
  if (c.stage !== CHAPTER_STAGE[c.id]) out.add('bad_stage');
  // 地区：≥3 个有不同职责的 NPC 槽位，每个都真的服务于某个入口 / 解法 / 选择 / 挑战 / 消费者
  if (c.duties.length < MIN_DUTY_NPCS) out.add('few_duty_npcs');
  if (dup(c.duties.map((d) => d.duty)) || dup(dutyIds)) out.add('duplicate_duty');
  for (const d of c.duties) { if (!d.serves.length) out.add('duty_serves_nothing'); if (d.serves.some((s) => !serveTargets.has(s))) out.add('duty_dangling'); }
  // 资源：每个都有真实的获得与消费链
  for (const r of c.resources) {
    if (!r.sources.length) out.add('resource_no_source'); if (!r.consumers.length) out.add('resource_no_consumer');
    if (r.sources.some((s) => !dutyIds.includes(s) && !challengeIds.includes(s) && !outcomeIds.includes(s)) || r.consumers.some((k) => !consumerTargets.has(k))) out.add('resource_dangling');
  }
  // 挑战：至少一个，单人可完成，失败有补救
  if (!c.challenges.length) out.add('no_challenge');
  for (const x of c.challenges) { if (!x.soloCompletable) out.add('challenge_not_solo'); if (!x.failureRemedy) out.add('challenge_no_remedy'); }
  // 事实：不重复；新事实必须有产生者，产生者必须是真实槽位
  if (dup(factIds)) out.add('duplicate_fact');
  for (const f of c.facts) { if (f.from === 'new' && !f.producedBy.length) out.add('fact_unproduced'); if (f.producedBy.some((p) => !producers.has(p))) out.add('fact_producer_unknown'); }
  // 消费者与回访：读已登记的事实；受众不得超过事实的范围
  if (c.consumers.length < MIN_FACT_CONSUMERS) out.add('few_consumers');
  for (const k of c.consumers) {
    if (k.reads.some((r) => !factSet.has(r))) out.add('consumer_reads_unknown_fact');
    if (k.reads.some((r) => { const s = scopeOf(r); return s !== undefined && !SCOPE_MAX_AUDIENCE[s].includes(k.audience); })) out.add('consumer_audience_exceeds_scope');
  }
  for (const v of c.revisits) {
    if ((v.npc !== 'echo' && !dutyIds.includes(v.npc)) || !factSet.has(v.whenFact)) out.add('revisit_dangling');
    const s = scopeOf(v.whenFact); if (s !== undefined && !SCOPE_MAX_AUDIENCE[s].includes(v.audience)) out.add('revisit_audience_exceeds_scope');
  }
  // 每个解法 / 选择都要有挂在它**特有**事实上的回访——挂在"所有结局都会产生的"通用事实上的回访不算，否则任何一个结局缺了回访都查不出来
  const common = new Set(outcomes.length ? outcomes[0].produces.filter((f) => outcomes.every((o) => o.produces.includes(f))) : []);
  for (const o of outcomes) {
    const own = o.produces.filter((f) => !common.has(f)), keyed = own.length ? own : o.produces;
    if (!c.revisits.some((v) => keyed.includes(v.whenFact))) out.add('outcome_without_revisit');
  }
  // 前置：只认已登记的事实，且缺前置时有补救路径
  if (!c.gate.recoverable) out.add('gate_unrecoverable');
  if (c.gate.requiresAny.some((f) => !factSet.has(f))) out.add('gate_fact_unknown');
  if (!c.reward.perChapterOnce || c.reward.secondPays) out.add('reward_not_once');
  if (c.ai !== 'reword_only') out.add('ai_decides');
  if (c.forbiddenReveals.some((x) => c.allowedReveals.includes(x))) out.add('reveal_overlap');
  if (!NPC_CHANGE_MECHANISMS.includes(c.npcChange)) out.add('npc_change_unexecutable');

  if (c.id === 'chapter4') {
    const kinds = c.solutions.map((s) => s.kind).sort().join(','), all = c.solutions;
    if (kinds !== [...SOLUTION_KINDS].sort().join(',')) out.add('solution_set_wrong');
    if (!c.entry.otherwiseCost || !COST_KINDS.includes(c.entry.otherwiseCost)) out.add('entry_unrecoverable');
    for (const s of all) {
      if (!s.costs.length) out.add('solution_no_cost'); if (!s.produces.length) out.add('solution_no_result');
      if (!s.onFailure.remedy || !s.onFailure.retriable) out.add('solution_no_remedy'); if (!s.farmGuard) out.add('solution_no_farm_guard');
      if (s.requires.some((r) => !factSet.has(r))) out.add('solution_requires_unknown');
      const others = all.filter((o) => o.id !== s.id).flatMap((o) => o.produces);
      if (s.requires.some((r) => others.includes(r) && !s.produces.includes(r))) out.add('solution_depends_on_another');
      if (s.challenge !== undefined && !challengeIds.includes(s.challenge)) out.add('solution_challenge_unknown');
      if (s.kind === 'combat' && s.challenge === undefined) out.add('combat_without_challenge');
    }
    if (all.length > 1 && new Set(all.map(kindsOf)).size === 1) out.add('solution_costs_identical');
    if (all.length && !all[0].produces.some((f) => all.every((s) => s.produces.includes(f)))) out.add('no_common_resolution');
  } else {
    if (c.choices.length < MIN_CHOICES) out.add('few_choices');
    if (c.flow.join(',') !== FLOW_ORDER.join(',')) out.add('flow_wrong');
    const sig = c.choices.map((x) => JSON.stringify(x.consequences)); if (dup(sig)) out.add('choices_identical');
    if (new Set(c.choices.flatMap((x) => x.consequences.map((q) => q.kind))).size < 2) out.add('consequence_kinds_narrow');
    for (const x of c.choices) {
      if (!x.consequences.length) out.add('choice_without_consequence'); if (!x.lockedAfter) out.add('choice_not_locked');
      if (x.requires.some((r) => !factSet.has(r))) out.add('choice_requires_unknown');
    }
  }
  return [...out].sort();
}

/** 还没绑定到真实地点 / NPC 的槽位（章节在它们为空之前不能称"可玩"） */
export const unboundSlots = (c: ChapterContract): string[] => c.duties.filter((d) => d.binding.id === undefined).map((d) => d.id);

/* ───────────── 第四章：越州追索（提案） ───────────── */

export const CHAPTER4_CONTRACT: Chapter4Contract = Object.freeze({
  id: 'chapter4', title: '第四章（暂名）《南去》', status: 'PROPOSED', stage: 'nascent',
  switch: Object.freeze({ name: 'LGE_CHAPTER4', defaultOn: false }),
  gate: Object.freeze({ realm: 'nascent', requiresAny: Object.freeze(['ch4_trace_lead']),
    recoverable: '没有第二章尾声线索（south_hint / blue_shoes / supply_link）的玩家，可在新地区的情报职责 NPC 处用灵石换取同一条线索（规则办理，不经 AI）；境界门槛只是下限，更高境界的玩家随时可补做' }),
  duties: Object.freeze([
    Object.freeze({ id: 'duty_intel', duty: '情报驿站（线索梯子、入口线索）', serves: Object.freeze(['ch4_entry', 'ch4_investigate', 'ch4_bulletin']), binding: Object.freeze({ work: 'EXP-MAP-01' as const }) }),
    Object.freeze({ id: 'duty_broker', duty: '地方势力对口人（交涉）', serves: Object.freeze(['ch4_negotiate', 'ch4_access']), binding: Object.freeze({ work: 'EXP-MAP-01' as const }) }),
    Object.freeze({ id: 'duty_clinic', duty: '医治与恢复（战败补救）', serves: Object.freeze(['ch4_combat', 'cache_guard']), binding: Object.freeze({ work: 'EXP-MAP-01' as const }) }),
    Object.freeze({ id: 'duty_quartermaster', duty: '补给与材料（出售战斗 / 交涉所需物资）', serves: Object.freeze(['ch4_combat', 'ch4_negotiate']), binding: Object.freeze({ work: 'EXP-MAP-01' as const }) })
  ]),
  resources: Object.freeze([
    Object.freeze({ id: 'res_trace_sample', name: '封材残样（线索凭据）', sources: Object.freeze(['duty_intel', 'ch4_investigate']), consumers: Object.freeze(['ch4_negotiate']) }),
    Object.freeze({ id: 'res_field_supplies', name: '远行补给', sources: Object.freeze(['duty_quartermaster']), consumers: Object.freeze(['ch4_combat']) }),
    Object.freeze({ id: 'res_regional_pass', name: '地方通行凭证', sources: Object.freeze(['ch4_negotiate', 'ch4_combat', 'ch4_investigate']), consumers: Object.freeze(['ch4_access']) })
  ]),
  challenges: Object.freeze([
    Object.freeze({ id: 'cache_guard', name: '藏货处的守卫', soloCompletable: true, partyOptional: true, real: 'battle_engine' as const, failureRemedy: '战败进入受伤状态，在医治职责处恢复后可再试；线索与已付成本不丢' })
  ]),
  facts: Object.freeze([
    Object.freeze({ id: 'south_hint', text: '坊市有人收走退货信，青布鞋背影的身份仍未知。', scope: 'personal' as const, from: 'prior' as const, producedBy: Object.freeze([]) }),
    Object.freeze({ id: 'blue_shoes', text: '坊市见闻里出现了青布鞋。', scope: 'personal' as const, from: 'prior' as const, producedBy: Object.freeze([]) }),
    Object.freeze({ id: 'supply_link', text: '旧案中的封材用于后山维护。', scope: 'personal' as const, from: 'prior' as const, producedBy: Object.freeze([]) }),
    Object.freeze({ id: 'shared_resolution', text: '本宗封印已经平息。', scope: 'sect' as const, from: 'prior' as const, producedBy: Object.freeze([]) }),
    Object.freeze({ id: 'ch4_trace_lead', text: '追索的起点：买主把封材运往南边。', scope: 'personal' as const, from: 'new' as const, producedBy: Object.freeze(['ch4_entry']) }),
    Object.freeze({ id: 'ch4_buyer_identified', text: '南边来人的身份已查明。', scope: 'personal' as const, from: 'new' as const, producedBy: Object.freeze(['ch4_investigate']) }),
    Object.freeze({ id: 'ch4_cache_reported', text: '截留的封材已报官并由宗门收回。', scope: 'sect' as const, from: 'new' as const, producedBy: Object.freeze(['ch4_investigate']) }),
    Object.freeze({ id: 'ch4_cache_seized', text: '截留的封材被强行夺回。', scope: 'sect' as const, from: 'new' as const, producedBy: Object.freeze(['ch4_combat']) }),
    Object.freeze({ id: 'ch4_buyer_escaped', text: '买主在冲突中脱身，身份仍未查明。', scope: 'personal' as const, from: 'new' as const, producedBy: Object.freeze(['ch4_combat']) }),
    Object.freeze({ id: 'ch4_cache_returned', text: '截留的封材经交涉退还。', scope: 'sect' as const, from: 'new' as const, producedBy: Object.freeze(['ch4_negotiate']) }),
    Object.freeze({ id: 'ch4_resolved', text: '第四章追索已了结（方式见各解法的事实）。', scope: 'personal' as const, from: 'new' as const, producedBy: Object.freeze(['ch4_investigate', 'ch4_combat', 'ch4_negotiate']) })
  ]),
  consumers: Object.freeze([
    Object.freeze({ id: 'ch4_bulletin', kind: 'bulletin' as const, reads: Object.freeze(['ch4_cache_reported', 'ch4_cache_seized', 'ch4_cache_returned']), audience: 'scene' as const, effect: '本宗事务堂公告按了结方式给出不同的一条（规则文本，AI 只润色）' }),
    Object.freeze({ id: 'ch4_access', kind: 'access_rule' as const, reads: Object.freeze(['ch4_cache_reported', 'ch4_cache_seized', 'ch4_cache_returned']), audience: 'self' as const, effect: '新地区一项服务的准入随方式不同：查明→档案查阅；夺回→守备通行；交涉→商路许可（具体服务由 EXP-MAP-01 登记）' }),
    Object.freeze({ id: 'ch4_chapter5_gate', kind: 'next_chapter_gate' as const, reads: Object.freeze(['ch4_resolved']), audience: 'self' as const, effect: '第五章前置读取 ch4_resolved；了结方式如何影响第五章的选项与关系起点，由 EXP-02-F 标定（契约只冻结前置）' })
  ]),
  revisits: Object.freeze([
    Object.freeze({ id: 'rv_investigate', npc: 'duty_intel', whenFact: 'ch4_buyer_identified', lineSource: 'rule_template' as const, audience: 'self' as const }),
    Object.freeze({ id: 'rv_combat', npc: 'duty_clinic', whenFact: 'ch4_buyer_escaped', lineSource: 'rule_template' as const, audience: 'self' as const }),
    Object.freeze({ id: 'rv_negotiate', npc: 'duty_broker', whenFact: 'ch4_cache_returned', lineSource: 'rule_template' as const, audience: 'scene' as const }),
    Object.freeze({ id: 'rv_echo', npc: 'echo', whenFact: 'ch4_resolved', lineSource: 'rule_template' as const, audience: 'self' as const })
  ]),
  reward: Object.freeze({ perChapterOnce: true, secondPays: false }),
  ai: 'reword_only', npcChange: 'move_to_intent',
  forbiddenReveals: Object.freeze(['封印本体', '幕后雇主姓名', '宗主闭关原因', '四年前半招详情']),
  allowedReveals: Object.freeze(['南边来人身份（按解法分级）']),
  entry: Object.freeze({ id: 'ch4_entry', grantedBy: 'duty_intel', freeIfAny: Object.freeze(['south_hint', 'blue_shoes', 'supply_link']), otherwiseCost: 'spirit_stone' as const, produces: Object.freeze(['ch4_trace_lead']) }),
  solutions: Object.freeze([
    Object.freeze({ id: 'ch4_investigate', kind: 'investigate' as const, title: '调查：顺着账与证人查到买主', requires: Object.freeze(['ch4_trace_lead']),
      costs: Object.freeze([Object.freeze({ kind: 'time' as const, note: '每日有限的调查次数' }), Object.freeze({ kind: 'spirit_stone' as const, note: '打点查账' })]),
      produces: Object.freeze(['ch4_buyer_identified', 'ch4_cache_reported', 'ch4_resolved']),
      onFailure: Object.freeze({ remedy: '缺线索时情报职责指出下一处线索在哪，可再查', retriable: true }), farmGuard: '每条线索每名玩家只算一次；整章奖励以 chapter4:<player> 去重' }),
    Object.freeze({ id: 'ch4_combat', kind: 'combat' as const, title: '战斗：夺回截留的封材', requires: Object.freeze(['ch4_trace_lead']), challenge: 'cache_guard',
      costs: Object.freeze([Object.freeze({ kind: 'health' as const, note: '战斗伤势' }), Object.freeze({ kind: 'item_consumed' as const, note: '补给 / 丹药' })]),
      produces: Object.freeze(['ch4_cache_seized', 'ch4_buyer_escaped', 'ch4_resolved']),
      onFailure: Object.freeze({ remedy: '战败后在医治职责处恢复，再次挑战', retriable: true }), farmGuard: '守卫每名玩家只结算一次；整章奖励以 chapter4:<player> 去重' }),
    Object.freeze({ id: 'ch4_negotiate', kind: 'negotiate' as const, title: '交涉：凭宗门与物资事实赎回', requires: Object.freeze(['ch4_trace_lead']),
      costs: Object.freeze([Object.freeze({ kind: 'standing' as const, note: '动用本宗声望' }), Object.freeze({ kind: 'contribution' as const, note: '宗门贡献换取信函' }), Object.freeze({ kind: 'material' as const, note: '赎回所需物资' })]),
      produces: Object.freeze(['ch4_cache_returned', 'ch4_resolved']),
      onFailure: Object.freeze({ remedy: '缺资格时由本宗事务堂以贡献开具证明；缺物资时对口人说明差额，可再谈', retriable: true }), farmGuard: '同一买卖只能谈成一次；整章奖励以 chapter4:<player> 去重' })
  ])
});

/* ───────────── 第五章：分野（提案） ───────────── */

export const CHAPTER5_CONTRACT: Chapter5Contract = Object.freeze({
  id: 'chapter5', title: '第五章（暂名）《分野》', status: 'PROPOSED', stage: 'spirit',
  switch: Object.freeze({ name: 'LGE_CHAPTER5', defaultOn: false }),
  gate: Object.freeze({ realm: 'spirit', requiresAny: Object.freeze(['ch4_resolved']),
    recoverable: '第四章在化神境仍可补做（境界门槛是下限）；缺前置时服务端拒绝并指明去哪里补' }),
  duties: Object.freeze([
    Object.freeze({ id: 'duty_envoy', duty: '势力使者（开场与结算）', serves: Object.freeze(['ch5_start', 'ch5_result_bulletin']), binding: Object.freeze({ work: 'EXP-MAP-03' as const }) }),
    Object.freeze({ id: 'duty_route', duty: '商路主事（商路一方）', serves: Object.freeze(['ch5_back_route', 'ch5_trial']), binding: Object.freeze({ work: 'EXP-MAP-03' as const }) }),
    Object.freeze({ id: 'duty_supply', duty: '灵药供给主事（供给一方）', serves: Object.freeze(['ch5_back_supply', 'ch5_trial']), binding: Object.freeze({ work: 'EXP-MAP-03' as const }) }),
    Object.freeze({ id: 'duty_pact', duty: '宗门互助盟代表（互助一方）', serves: Object.freeze(['ch5_back_pact']), binding: Object.freeze({ work: 'EXP-MAP-03' as const }) })
  ]),
  resources: Object.freeze([
    Object.freeze({ id: 'res_route_token', name: '商路信物', sources: Object.freeze(['ch5_back_route']), consumers: Object.freeze(['ch5_route_rule']) }),
    Object.freeze({ id: 'res_supply_allotment', name: '灵药配额', sources: Object.freeze(['ch5_back_supply']), consumers: Object.freeze(['ch5_supply_rule']) }),
    Object.freeze({ id: 'res_pact_seal', name: '互助印信', sources: Object.freeze(['ch5_back_pact']), consumers: Object.freeze(['ch5_result_bulletin']) })
  ]),
  challenges: Object.freeze([
    Object.freeze({ id: 'ch5_trial', name: '势力试炼（按所选一方变化场景）', soloCompletable: true, partyOptional: true, real: 'battle_engine' as const, failureRemedy: '失败不撤销选择；恢复后可再试，选择在试炼开始后锁定' })
  ]),
  facts: Object.freeze([
    Object.freeze({ id: 'ch4_resolved', text: '第四章追索已了结。', scope: 'personal' as const, from: 'prior' as const, producedBy: Object.freeze([]) }),
    Object.freeze({ id: 'ch5_backed_route', text: '你站在商路一方。', scope: 'public' as const, from: 'new' as const, producedBy: Object.freeze(['ch5_back_route']) }),
    Object.freeze({ id: 'ch5_backed_supply', text: '你站在灵药供给一方。', scope: 'public' as const, from: 'new' as const, producedBy: Object.freeze(['ch5_back_supply']) }),
    Object.freeze({ id: 'ch5_backed_pact', text: '你站在宗门互助一方。', scope: 'public' as const, from: 'new' as const, producedBy: Object.freeze(['ch5_back_pact']) }),
    Object.freeze({ id: 'ch5_resolved', text: '第五章的势力之争已有结果。', scope: 'personal' as const, from: 'new' as const, producedBy: Object.freeze(['ch5_back_route', 'ch5_back_supply', 'ch5_back_pact']) })
  ]),
  consumers: Object.freeze([
    Object.freeze({ id: 'ch5_route_rule', kind: 'price_rule' as const, reads: Object.freeze(['ch5_backed_route']), audience: 'world' as const, effect: '商路通行收费随所选一方改变（服务端规则）' }),
    Object.freeze({ id: 'ch5_supply_rule', kind: 'access_rule' as const, reads: Object.freeze(['ch5_backed_supply']), audience: 'world' as const, effect: '灵药配额随所选一方改变（服务端规则）' }),
    Object.freeze({ id: 'ch5_result_bulletin', kind: 'bulletin' as const, reads: Object.freeze(['ch5_backed_route', 'ch5_backed_supply', 'ch5_backed_pact']), audience: 'world' as const, effect: '势力公告反映谁站在哪一方（只写已发生的选择）' })
  ]),
  revisits: Object.freeze([
    Object.freeze({ id: 'rv_route', npc: 'duty_route', whenFact: 'ch5_backed_route', lineSource: 'rule_template' as const, audience: 'world' as const }),
    Object.freeze({ id: 'rv_supply', npc: 'duty_supply', whenFact: 'ch5_backed_supply', lineSource: 'rule_template' as const, audience: 'world' as const }),
    Object.freeze({ id: 'rv_pact', npc: 'duty_pact', whenFact: 'ch5_backed_pact', lineSource: 'rule_template' as const, audience: 'world' as const })
  ]),
  reward: Object.freeze({ perChapterOnce: true, secondPays: false }),
  ai: 'reword_only', npcChange: 'move_to_intent',
  forbiddenReveals: Object.freeze(['封印本体', '幕后雇主姓名']), allowedReveals: Object.freeze([]),
  flow: FLOW_ORDER,
  choices: Object.freeze([
    Object.freeze({ id: 'ch5_back_route', label: '扶持商路', requires: Object.freeze(['ch4_resolved']),
      consequences: Object.freeze([Object.freeze({ kind: 'rule' as const, note: '商路通行收费下调' }), Object.freeze({ kind: 'relation' as const, note: '商路一方声望上升、灵药供给一方下降' })]),
      produces: Object.freeze(['ch5_backed_route', 'ch5_resolved']), lockedAfter: 'ch5_trial' }),
    Object.freeze({ id: 'ch5_back_supply', label: '保灵药供给', requires: Object.freeze(['ch4_resolved']),
      consequences: Object.freeze([Object.freeze({ kind: 'resource' as const, note: '获得灵药配额' }), Object.freeze({ kind: 'region_state' as const, note: '地区灵药供给变量上升' })]),
      produces: Object.freeze(['ch5_backed_supply', 'ch5_resolved']), lockedAfter: 'ch5_trial' }),
    Object.freeze({ id: 'ch5_back_pact', label: '结宗门互助', requires: Object.freeze(['ch4_resolved']),
      consequences: Object.freeze([Object.freeze({ kind: 'relation' as const, note: '三宗互助声望上升' }), Object.freeze({ kind: 'resource' as const, note: '获得互助印信' })]),
      produces: Object.freeze(['ch5_backed_pact', 'ch5_resolved']), lockedAfter: 'ch5_trial' })
  ])
});

/* ───────────── 冻结的不变量（文字版；EXP-02-B..G 的每条测试对应其中一条） ───────────── */

export interface ChapterInvariant { readonly id: string; readonly rule: string }
export const LATER_CHAPTER_INVARIANTS: readonly ChapterInvariant[] = Object.freeze([
  { id: 'L1', rule: '每章一个默认关的开关（LGE_CHAPTER4 / LGE_CHAPTER5）；关闭只禁新开始与新办理，已有记录照常可读，玩家不会被困在章节里。' },
  { id: 'L2', rule: '前置只认已落库的事实（FactRef / fact:<id> / 任务线阶段），不认客户端传来的境界或选择；境界门槛是下限，缺前置时服务端拒绝并指明补救路径。' },
  { id: 'L3', rule: '章节记录是新的独立账，不写进第二章的 StoryRecord.accounts（它绑死第二章剧情包且畸形即封存）；沿用同样的纪律：版本号、畸形即封存、白名单 id、只读自有属性、容量上限。' },
  { id: 'L4', rule: '整章奖励每名玩家每章只发一次（chapter4:<player>）；第二条解法只产生自己的事实与关系变化，不再发整章奖励。' },
  { id: 'L5', rule: '第四章三种解法各自可独立完成，彼此不是前置；任何一路缺材料 / 缺资格都有明确补救路径，不出现软锁。' },
  { id: 'L6', rule: '挑战必须是真实的：战斗引擎的真实结果或真实调查回执；一个人必须能完成，组队只是可选；不以虚构战报结算。' },
  { id: 'L7', rule: '事实消费者读取已提交的事实，不读文案、不读 AI 输出；受众不得超过事实的范围（personal→self，sect→scene，public→world）。' },
  { id: 'L8', rule: 'AI 只润色规则文本：不判定成败、不写数值、不写知识；关掉 AI 能走完全程。' },
  { id: 'L9', rule: 'NPC 位置 / 职责的改变只经有执行器的路径（今天只有 move_to 意图与规则重配职责），不使用 persist_goal 等没有执行器的意图。' },
  { id: 'L10', rule: '禁剧透：第二章遗留的 forbiddenReveals 在每章逐项声明"仍隐藏"或"本章可揭示"，不重叠。' },
  { id: 'L11', rule: '旧章节不被覆盖：不改第一至第三章的记录、事件文案与奖励；回访只追加。' },
  { id: 'L12', rule: '所有新资源有真实的获得与消费链；槽位未绑定到真实地点 / NPC 之前，章节不得称"可玩"。' }
]);
