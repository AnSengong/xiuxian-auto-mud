import { consistentPledgeQuest, parsePledgeRecord, type CompanionOffer } from './pledge-state.ts';
import { retainQuestLog, compactQuestHistory } from './quest-capacity.ts';
import { interactionForQuest, parseInteraction, templateOf, parseTaskChoice, settleTaskWorldEffects } from './task-interaction.ts';
import { configuredSectPeer } from './data/sects.ts';
import { isPeerQuest, parsePeerCommissionLock, peerQuestInvalidReason, PEER_INQUIRY_RECIPE } from './sect-peer-lock.ts';
import { isSectErrandRecipe } from './data/sect-errands.ts';
import { isDynamicFrontierQuestRecipe } from './dynamic-map-registry.ts';
import { issuerWillEntrust, hasUnfinishedQuestFrom } from './quest-entrust.ts';
/**
 * QuestProposal —— **「AI / 上游只能提案」的那张契约、它的唯一校验器，与它的唯一落地入口**
 * （M5-F / T-064 + T-065）。
 *
 * 依据：`docs/DYNAMIC_WORLD_NPC_INTELLIGENCE_ARCHITECTURE.md`
 * **§20**（QuestProposal 契约 + Validator 检查清单）· **§21.1 / §21.2 / §21.3**（Canon 与 Hook）·
 * **§22**（Progression / Power Band）· `TASKS.yaml` 的 T-064 / T-065 ·
 * 决策见 `D-077`（校验器）与 `D-079`（落地与存储形状）。
 *
 * ============================================================================
 * 一、它是什么、它**不是**什么（先写死边界，再谈实现）
 * ============================================================================
 *
 * ```
 * ✅ 是：AI / 上游**提出**的一条结构化申请 —— 「我打算发布这样一条任务」
 * ✅ 也是：**把通过的申请落地成正式 Quest 的唯一入口** —— `applyQuestProposal()`（T-065）
 * ❌ 不是：奖励的决定者（提案里的一切数值都只是**请求**；给什么由 T-066 的静态表 ∩ Budget 决定）
 * ❌ 不是：世界事实（`validateQuestProposal()` 与 `applyQuestProposal()` **都不写 `world`**）
 * ```
 *
 * ## ★ 两个阶段，两条纪律（别把 T-064 与 T-065 的边界混淆）
 *
 * | 阶段 | 函数 | 它能做什么 | 它**绝不**做什么 |
 * |---|---|---|---|
 * | **校验**（T-064） | `validateQuestProposal(world, raw, ctx)` | 只读、返回新对象 | 不写 world / 不写 player / 不产事件 / 不掷骰 |
 * | **落地**（T-065） | `applyQuestProposal(world, player, raw, budget?)` | 写 `player`（任务簿 + 奖励） | 不写 world / 不绕过校验 / 不绕过 Budget / 不绕过 `gainCult()` |
 *
 * 落地阶段的三条硬约束：
 *
 * 1. **必须先过校验**：`applyQuestProposal()` 内部**只**经 `validateQuestProposal()`
 *    认识提案 —— 没有任何"直接建 Quest"的旁路（源码守卫钉着 `applyQuestProposal`
 *    里必须先出现校验调用）。
 * 2. **奖励必须过 Budget**：本函数自己算一遍 `rewardBudget()`，并把调用方传进来的
 *    Budget 与它**取交集**（`powerCap` 取更小、tag 取更严）⇒ **调用方只可能更严，
 *    绝不可能放宽**。
 * 3. **修为必须走 `gainCult()`**：它是全仓唯一的修为入口（绕开它就是"卡在阈值永不升级"的脏状态）。
 *
 * 三条**结构性**保证（各有定向断言钉着）：
 *
 * | # | 保证 | 怎么保证（不是靠注释） |
 * |---|---|---|
 * | 1 | 校验**纯函数** | `validateQuestProposal()` 只读 `(world, raw, ctx)`，返回新对象；没有 `events.push`、没有赋值、没有 `Math.random`、没有 `Date.now` |
 * | 2 | 校验**不改世界** | 有定向断言：调用前后世界指纹**逐字节相同**（JSON 序列化比字节） |
 * | 3 | 校验**结果确定** | 同一输入两次调用 ⇒ 规范化结果与拒绝原因的 JSON **逐字节相同**；数组一律去重 + 排序（顺序不承载语义的那些） |
 *
 * ============================================================================
 * 二、十一项检查（架构 §20 的清单，逐条对照）
 * ============================================================================
 *
 * | # | 检查（`PROPOSAL_CHECKS`） | 失败即拒的 reason code |
 * |---|---|---|
 * | 1 | `issuer_alive`（NPC 存在且在世） | `issuer_missing` / `issuer_departed` / `unknown_npc` |
 * | 2 | `locations_exist`（Location 存在） | `unknown_location` |
 * | 3 | `issuer_knows_required`（发布者真的知道 `requiredKnownFacts`） | `issuer_ignorant` |
 * | 4 | `locations_reachable`（地点可达） | `location_unreachable` |
 * | 5 | `fact_no_conflict`（不与 World Fact 冲突，`evaluateFact` 反例检查） | `fact_conflict` |
 * | 6 | `canon_refs`（不违反 Canon：物品 / 境界 / 事实 / 世界变量 / 四张闭集） | `unknown_item` · `unknown_realm` · `unknown_fact` · `unknown_world_var` · `world_var_delta_invalid` · `unknown_quest_type` · `unknown_objective_kind` · `unsupported_objective_kind` · `objective_incomplete` · `unknown_consequence` |
 * | 7 | `reward_tags_valid`（奖励合法：tag 在闭集内 + 不超出 Budget + 请求值是有限非负且不超上限） | `unknown_reward_tag` · `reward_request_invalid` · `budget_tag_not_allowed` |
 * | 8 | `band_participable`（境界允许参与 —— 不是"禁止接受"而是"限制兑现"，§22.4） | `band_not_participable` |
 * | 9 | `growth_curve_capped`（不破坏成长曲线：Budget 必须真实有效才能保证封顶） | `budget_invalid` |
 * | 10 | `hooks_valid`（Mainline Hook 有效：Hook 存在于 Canon） | `unknown_hook` |
 * | 11 | `secrets_authorized`（不引用 NPC 不该知道的秘密） | `secret_not_known` |
 *
 * 另有一道**前置形状闸**（`bad_shape`）：它不属于十一项，而是"能不能开始校验"
 * —— 形状都不对时后面每一项都没有意义（`null` / 缺字段 / 类型错 / 越界长度）。
 *
 * ## ★ 缺省上下文（`ctx`）与 `skipped` 的诚实口径
 *
 * 有两项检查依赖**当前还不存在**的对象（T-064 排在 T-066 之前）：
 *
 * | 检查 | 依赖 | 缺省时的处置 |
 * |---|---|---|
 * | 8 `band_participable` | `ctx.band`（Band 的计算归 T-066） | 记入 `skipped`（**明示**，不静默跳过） |
 * | 9 `growth_curve_capped` | `ctx.budget`（Budget 的产出归 T-066） | 记入 `skipped`（同上） |
 *
 * ⚠️ 而 **check 7 的"不超出 Budget"那一半**在 `ctx.budget` 缺省时也不执行 ——
 * 它**不算 skipped**（闭集那一半照跑），但**不可能被绕过**：T-065 的
 * `applyQuestProposal()` **永远带 Budget 调用本函数**，并且自己再做一次
 * `rewardBudget()` 交集（只可能更严，不可能更松）。
 *
 * ============================================================================
 * 三、为什么 `deliver` 在闭集里却被拒（T-064 的特别审计项）
 * ============================================================================
 *
 * 正式 `objective.kind` 闭集含 `deliver`（架构 §20 原文），而当前 `ACTION_TYPES`
 * 里**没有任何 give / 交物动作**。两条路：
 *
 * ```
 * ① 为 deliver 顺手加一个 give 动作  → ❌ 禁止（那是新的 gameplay，独立 TASK）
 * ② 保留闭集 + 确定性拒绝             → ✅ 本 TASK 的选择
 * ```
 *
 * ⇒ `deliver` 得到 `unsupported_objective_kind`：**拒绝理由是精确的**（"这个值我认识，
 * 但当前玩家做不了"），而不是"我不认识这个值"。**不得产生"AI 能生成、玩家永远做不了"的 Quest。**
 *
 * ============================================================================
 * 四、本文件**不**做什么（T-064 + T-065 共同的 out_of_scope）
 * ============================================================================
 *
 * - ❌ 不实现 Reward Budget 的**口径**（归 T-066）—— 只消费它的 `{powerCap, allowedTags}`。
 * - ❌ 不接 Mainline Hook（归 T-067）· 不做 Bridge Quest（归 T-068）· 不做 Quest UI。
 * - ❌ 不应用 `worldVarEffects`（**它只被校验、不被落地**）—— 那需要一条
 *   "世界变量写路径 + 事务"的独立设计；本文件因此**连一行 world 写入都没有**。
 * - ❌ 不调 AI、不调 LLM、不做第二套 AI、不新增 Event Bus / Scheduler / Quest Engine。
 * - ❌ 不写 DB、不读 env（域层无 IO）—— 落库由调用方经 `player-repo` 完成。
 * - ❌ 不写 `Player.quests`（主线那个 `Record<string, number>`）—— 见 `types.ts` 的
 *   `PlayerQuest` 说明与 D-079。
 */
import type {
  ExitDir, GameEvent, NpcKnowledge, Player, PlayerKnowledge, PlayerQuest, QuestClosedReason, QuestObjective,
  QuestWeight, WorldState
} from './types.ts';
import { WORLD_VAR_KEYS } from './types.ts';
import { opportunitiesOf } from './quest-opportunity.ts';
import { tableOf } from './data/explore-tables.ts';
/* ★ T-068：Bridge **只经** mainline 的写入口写玩家知识 —— 绝不另开一条写路径，
   也绝不自己判定"玩家知道什么"（判据的唯一实现在 `mainline.playerKnowsFact`）。 */
import type { MainlineHook } from './mainline.ts';
import {
  grantPlayerKnowledge, isMainlineHookId, playerKnowledgeEntry, playerKnowsFact, selectBridgeHook
} from './mainline.ts';
/* ★ T-065：落地阶段复用 T-066 的三个纯函数 —— **奖励口径一个都不在这里重写**。
   依赖方向是单向的：`progression` 不认识 `quest-proposal`（有源码守卫钉着）。 */
import type { RewardBudget as BudgetResult, RewardGrant } from './progression.ts';
import { grantOf, powerBandOf, rewardBudget, selectRewardTags } from './progression.ts';
import type { RewardTag, ThreatTier } from './data/canon.ts';
import type { CanonGraph } from './data/canon.ts';
import {
  CHAPTERS, CONSEQUENCE_TAGS, CORE_FACTS, CORE_NPC, EXIT_ORDER, HOOKS, MAJOR_SECRETS,
  MILESTONES, OBJECTIVE_KINDS, QUEST_TYPES, REWARD_TAGS, SUPPORTED_OBJECTIVE_KINDS,
  THREAT_TIERS,
  isConsequenceTag, isHookId, isObjectiveKind, isQuestType, isRewardTag,
  isSupportedObjectiveKind, isThreatTier
} from './data/canon.ts';
import { isFactId } from './data/facts.ts';
import { evaluateFact, factVisibilityOf, knowledgeOf } from './facts.ts';
import { BEASTS, ITEMS, LOCATIONS, REALMS } from './world-data.ts';
import { npcDefOf } from './npc-registry.ts';
/* ★ T-193：NPC 作息（发布者睡下不托新事） */
import { isAsleep } from './npc-schedule.ts';
/* ★ 指纹必须与全仓其它确定性派生**同一条哈希**（`hashSeed` 是纯函数、带雪崩混合），
   绝不另写一个 `Math.random` 或 `Date.now` 版本。
   ★ T-065 落地阶段的两个写入口也在这里取：**修为只能走 `gainCult()`**（全仓唯一），
   加物品走 `addItem()` —— 不许在落地逻辑里手写 `p.cult += …` / `p.items.push(…)`。 */
import { addItem, gainCult, hashSeed, removeItem } from './store.ts';
import { addQuestItem, removeQuestItem, reclaimQuestItems } from './quest-items.ts';
/* ★ T-096：`defeat` 目标复用 M7-03 的击杀判据（不开第 7 种判据）与事件实例查询 */
import { hasItem, killEnemyKey } from './quest-judges.ts';
/* ★ C2-52c：私人委托形态的标准化表（白名单/映射）与**托付物查表**（配方行 → 那件物品） */
import { combinationObjectiveOf, PRIVATE_QUEST_FAMILIES } from './data/quest-forms.ts';
import { handoverItemOfRecipe } from './data/npc-commission-recipes.ts';
/* ★ MAP-COG 首期：委托发布 / 接下时把目标地名写进玩家认知（读时投影的持久化副本） */
import { rememberQuestReveals } from './map-cognition.ts';
import { incidentInstanceOver, incidentKindOf, incidentResolvedBy } from './incident.ts';
import { INCIDENTS } from './data/incidents.ts';

/**
 * ★ **C2-52c：存档里那一步 objective 的形状合法吗** —— 判据由**标准化表**给（`data/quest-forms.ts`），
 * 于是加一族时这里**不用再写一个 `if`**（"四处一起改"的第②处只有类型；逻辑在这一处收口）。
 *
 * `talk` 族（寻人回话 / 送物 / 取物）：目标是人 ⇒ `targetId` 必须等于 `c.targetId`；
 * `defeat` 族（野外除害）：目标是**野外怪**（有出没地点）且**不挂实例**；
 * `go` 族（短程调查）：目标是**有可搜表的地点**。
 */
function combinationShapeOk(family: string, o: QuestObjective | undefined, targetId: string): boolean {
  const objective = combinationObjectiveOf(family);
  if (!objective || !o) return false;
  if (objective === 'talk') return o.kind === 'talk' && o.targetId === targetId;
  if (objective === 'defeat') return o.kind === 'defeat' && o.targetId === targetId && o.incidentId === undefined
    && BEASTS.some((b) => b.key === targetId && b.locs.length > 0);
  if (o.kind !== 'go' || o.locId !== targetId || !LOCATIONS[targetId]) return false;
  /* ★ C2-52c：**只有"短程调查"要求那处能细搜**；护送（会合弱化版）的地点只需真实存在 */
  return family === 'escort_meet' ? true : !!tableOf(targetId);
}

/* ============================================================================
 * 一、契约（架构 §20 的 `QuestProposal`，逐字段照抄；形状即**规范化后的结果**）
 * ========================================================================== */

/**
 * 一条目标（`kind` 是闭集，**不是**自由文本）。
 *
 * ★ 形状 = `types.ts` 的 `QuestObjective` —— **只有一份**。
 * 提案里的目标与落进玩家任务簿的目标是同一个形状，于是"提案通过了、
 * 落地时变形了"这件事在类型上就写不出来（T-065 的两个 Phase 共用它）。
 */
export type QuestProposalObjective = QuestObjective;

/** 提案声明的一条世界变量效果（**只是声明**；落地归后续 TASK，本文件只校验） */
export interface WorldVarEffect {
  key: string;
  delta: number;
}

/** 失效条件：按世界刻数，或"某个事实成立时" */
export interface QuestExpiry {
  ticks?: number;
  onFact?: string;
}

/** 提案里的**奖励请求**（不是结果；兑现由 T-066 的 Budget 裁剪） */
export interface ProposalBudgetRequest {
  power: number;
  narrative: number;
}

/**
 * 一条 QuestProposal（**规范化后的形状**）。
 *
 * ⚠️ `requiredKnownFacts` 的元素是 **`canon` factId**（跨重启稳定的引用点，架构 §9）；
 * NPC 的 `Knowledge` 用 `FactRef` 表达，校验时只认 `{kind:'canon', id}` 那一支
 * —— "他是不是真的知道这件事"这件事**只由结构化数据回答**，不解析任何文案。
 */
export interface QuestProposal {
  questType: string;
  issuerNpcId: string;
  premise: string;
  motivation: string;
  requiredKnownFacts: string[];
  objectives: QuestProposalObjective[];
  involvedNpcIds: string[];
  involvedLocations: string[];
  possibleConsequences: string[];
  allowedRewardTags: string[];
  mainlineHooks: string[];
  worldVarEffects: WorldVarEffect[];
  expiryCondition: QuestExpiry;
  threatTier: string;
  progressionBudget: ProposalBudgetRequest;
  /**
   * ★ **可选**的境界引用（对照 `REALMS`）。
   *
   * 为什么会有这个字段：`TASKS.yaml` 的 T-064 明令
   * 「Canon 约束：不得引用不存在的**境界** / 物品 / 地点 / 事实（对照 REALMS / ITEMS / LOCATIONS / FactRegistry）」，
   * 而架构 §20 的最小契约里**没有承载境界引用的字段** —— 于是补一个**可选**字段：
   * 缺省不校验、不改变任何既有行为，而"伪造境界"终于有了一个可被拒绝的落点。
   * 这一处偏离是**登记在案的**（D-077），不是静默扩张 scope。
   */
  requiredRealm?: string;
}

/* ============================================================================
 * 二、拒绝原因 / 检查项（两张闭集，**唯一口径**）
 * ========================================================================== */

/** 十一项检查的名字（架构 §20 的顺序；`skipped` 里出现的也是这些名字） */
export const PROPOSAL_CHECKS = [
  'issuer_alive',
  'locations_exist',
  'issuer_knows_required',
  'locations_reachable',
  'fact_no_conflict',
  'canon_refs',
  'reward_tags_valid',
  'band_participable',
  'growth_curve_capped',
  'hooks_valid',
  'secrets_authorized'
] as const;
export type ProposalCheck = (typeof PROPOSAL_CHECKS)[number];

/** 拒绝原因闭集（**只增**：调用方按名判定，不按文案） */
export const PROPOSAL_REJECTIONS = [
  'bad_shape',
  'unknown_quest_type',
  'unknown_objective_kind',
  'unsupported_objective_kind',
  'objective_incomplete',
  'unknown_consequence',
  'unknown_reward_tag',
  'reward_request_invalid',
  'issuer_missing',
  'issuer_departed',
  'unknown_npc',
  'unknown_location',
  'location_unreachable',
  'unknown_item',
  'unknown_realm',
  'unknown_fact',
  'unknown_world_var',
  'world_var_delta_invalid',
  'unknown_hook',
  'issuer_ignorant',
  'secret_not_known',
  'fact_conflict',
  'budget_tag_not_allowed',
  'budget_invalid',
  'band_not_participable'
] as const;
export type ProposalRejection = (typeof PROPOSAL_REJECTIONS)[number];

const REJECTION_ORDER: Record<string, number> = (() => {
  const m: Record<string, number> = {};
  PROPOSAL_REJECTIONS.forEach((r, i) => { m[r] = i; });
  return m;
})();

/** 每个 reason code 归属哪一项检查（拒绝原因与检查项的**唯一映射**） */
const CODE_TO_CHECK: Record<ProposalRejection, ProposalCheck> = {
  bad_shape: 'canon_refs',                 /* 前置闸：不归十一项，映射只为可追溯（见文件头） */
  unknown_quest_type: 'canon_refs',
  unknown_objective_kind: 'canon_refs',
  unsupported_objective_kind: 'canon_refs',
  objective_incomplete: 'canon_refs',
  unknown_consequence: 'canon_refs',
  unknown_reward_tag: 'reward_tags_valid',
  reward_request_invalid: 'reward_tags_valid',
  issuer_missing: 'issuer_alive',
  issuer_departed: 'issuer_alive',
  unknown_npc: 'issuer_alive',
  unknown_location: 'locations_exist',
  location_unreachable: 'locations_reachable',
  unknown_item: 'canon_refs',
  unknown_realm: 'canon_refs',
  unknown_fact: 'canon_refs',
  unknown_world_var: 'canon_refs',
  world_var_delta_invalid: 'canon_refs',
  unknown_hook: 'hooks_valid',
  issuer_ignorant: 'issuer_knows_required',
  secret_not_known: 'secrets_authorized',
  fact_conflict: 'fact_no_conflict',
  budget_tag_not_allowed: 'reward_tags_valid',
  budget_invalid: 'growth_curve_capped',
  band_not_participable: 'band_participable'
};

/** 某个 reason code 归属的检查项（供报告与测试按名引用） */
export function checkOfRejection(code: ProposalRejection): ProposalCheck {
  return CODE_TO_CHECK[code];
}

/* ============================================================================
 * 三、边界常量（**只写在这里一处**）
 * ========================================================================== */

/** 文本字段长度上限（`premise` / `motivation`） */
export const MAX_TEXT_LEN = 200;
/** 目标条数上界 */
export const MAX_OBJECTIVES = 8;
/** 字符串列表上界（`requiredKnownFacts` / `involvedNpcIds` / … 一律共用它） */
export const MAX_LIST_LEN = 8;
/** Mainline Hook 条数上界（架构 §21.5：不是所有随机任务都围绕主线） */
export const MAX_HOOKS = 4;
/** 世界变量效果条数上界 */
export const MAX_WORLD_VAR_EFFECTS = 8;
/** 单条世界变量变化的绝对值上界（防止"一次任务把世界推翻"） */
export const MAX_WORLD_VAR_DELTA = 20;
/** 失效刻数上界（= 16 个世界日）。★ T-174c：96 → 192 —— 规则委托期限改为 144 刻后，旧上界会把它们整条拒掉 */
export const MAX_EXPIRY_TICKS = 192;
/** 奖励请求数值上界（**结构闸**：AI 写 10^9 这种数值直接是形状错） */
export const MAX_REWARD_REQUEST = 1000;

/** 预算约束（= 架构 §22.3 `rewardBudget()` 返回值的形状；定义在此**避免 T-064 反向依赖 T-066**） */
export interface RewardBudgetConstraint {
  powerCap: number;
  allowedTags: readonly string[];
}

/** 校验上下文（**全部可选**：缺省 = 只做与玩家 / 预算无关的那些检查，并把缺的记进 `skipped`） */
export interface ProposalValidationContext {
  /** 玩家当前所处的 Power Band（**Band 的计算归 T-066**，本文件只消费档位名） */
  band?: string;
  /** Reward Budget（T-066 的产出） */
  budget?: RewardBudgetConstraint;
  /** 地点图（缺省 = 静态 `LOCATIONS`；注入缝只为让"不可达"这条检查可被证明） */
  locations?: CanonGraph;
}

/** 校验结果（**不抛异常**：坏输入是"被拒"，不是"崩掉"） */
export interface ProposalValidation {
  ok: boolean;
  /** 全部拒绝原因（去重 + 按闭集顺序稳定排序） */
  rejected: ProposalRejection[];
  /** 因依赖缺失而**未执行**的检查（明示，绝不静默跳过） */
  skipped: ProposalCheck[];
  /** `ok === true` 时的**规范化**结果；否则 `null` */
  proposal: QuestProposal | null;
}

/* ============================================================================
 * 四、形状闸（`bad_shape`）—— "能不能开始校验"
 * ========================================================================== */

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}
function isNonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v.trim() !== '';
}
function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}
function isPosInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v > 0;
}
function isStringArray(v: unknown, max: number): v is string[] {
  return Array.isArray(v) && v.length <= max && v.every((x) => isNonEmptyString(x));
}

/**
 * 结构化读一张提案。**只判形状**，不判语义（闭集 / Canon / 知识都不在这里）。
 *
 * 返回 `null` ⇒ `bad_shape`，且**后面每一项都不跑** —— 形状都不对时，
 * 逐项报错只会给出 20 条互相重复的噪音。
 */
function readShape(raw: unknown): QuestProposal | null {
  if (!isPlainObject(raw)) return null;

  const questType = raw['questType'];
  const issuerNpcId = raw['issuerNpcId'];
  const premise = raw['premise'];
  const motivation = raw['motivation'];
  if (!isNonEmptyString(questType)) return null;
  if (!isNonEmptyString(issuerNpcId)) return null;
  if (!isNonEmptyString(premise) || premise.trim().length > MAX_TEXT_LEN) return null;
  if (!isNonEmptyString(motivation) || motivation.trim().length > MAX_TEXT_LEN) return null;

  if (!isStringArray(raw['requiredKnownFacts'], MAX_LIST_LEN)) return null;
  if (!isStringArray(raw['involvedNpcIds'], MAX_LIST_LEN)) return null;
  if (!isStringArray(raw['involvedLocations'], MAX_LIST_LEN)) return null;
  if (!isStringArray(raw['possibleConsequences'], MAX_LIST_LEN)) return null;
  if (!isStringArray(raw['allowedRewardTags'], MAX_LIST_LEN)) return null;
  if (!isStringArray(raw['mainlineHooks'], MAX_HOOKS)) return null;

  const rawObjectives = raw['objectives'];
  if (!Array.isArray(rawObjectives) || rawObjectives.length < 1 || rawObjectives.length > MAX_OBJECTIVES) {
    return null;
  }
  const objectives: QuestProposalObjective[] = [];
  for (const o of rawObjectives) {
    if (!isPlainObject(o)) return null;
    const kind = o['kind'];
    if (!isNonEmptyString(kind)) return null;
    const obj: QuestProposalObjective = { kind };
    const targetId = o['targetId'];
    if (targetId !== undefined && !isNonEmptyString(targetId)) return null;
    const locId = o['locId'];
    if (locId !== undefined && !isNonEmptyString(locId)) return null;
    const factId = o['factId'];
    if (factId !== undefined && !isNonEmptyString(factId)) return null;
    const count = o['count'];
    if (count !== undefined && !isPosInt(count)) return null;
    if (targetId !== undefined) obj.targetId = targetId;
    if (locId !== undefined) obj.locId = locId;
    if (factId !== undefined) obj.factId = factId;
    if (count !== undefined) obj.count = count;
    /* ★ T-096：`defeat` 绑定的事件实例（是否指向一个**进行中**的实例由 Validator 判） */
    const incidentId = o['incidentId'];
    if (incidentId !== undefined && !isNonEmptyString(incidentId)) return null;
    if (incidentId !== undefined) obj.incidentId = incidentId;
    objectives.push(obj);
  }

  const rawVars = raw['worldVarEffects'];
  if (!Array.isArray(rawVars) || rawVars.length > MAX_WORLD_VAR_EFFECTS) return null;
  const worldVarEffects: WorldVarEffect[] = [];
  for (const v of rawVars) {
    if (!isPlainObject(v)) return null;
    if (!isNonEmptyString(v['key'])) return null;
    if (!isFiniteNumber(v['delta'])) return null;
    worldVarEffects.push({ key: v['key'], delta: v['delta'] });
  }

  const rawExpiry = raw['expiryCondition'];
  if (!isPlainObject(rawExpiry)) return null;
  const expiryCondition: QuestExpiry = {};
  const ticks = rawExpiry['ticks'];
  if (ticks !== undefined) {
    if (!isPosInt(ticks) || ticks > MAX_EXPIRY_TICKS) return null;
    expiryCondition.ticks = ticks;
  }
  const onFact = rawExpiry['onFact'];
  if (onFact !== undefined) {
    if (!isNonEmptyString(onFact)) return null;
    expiryCondition.onFact = onFact;
  }

  const threatTier = raw['threatTier'];
  if (!isNonEmptyString(threatTier)) return null;

  const rawBudget = raw['progressionBudget'];
  if (!isPlainObject(rawBudget)) return null;
  const power = rawBudget['power'];
  const narrative = rawBudget['narrative'];
  /* ⚠️ 只判"是不是一个非负的有限数"（形状）；**上限**是奖励合法性（检查 7）的事
     —— 两件事分开，"AI 要 10^9 修为"才能给出 `reward_request_invalid` 这个**精确理由**，
     而不是笼统的 `bad_shape`。 */
  if (!isFiniteNumber(power) || power < 0) return null;
  if (!isFiniteNumber(narrative) || narrative < 0) return null;

  const requiredRealm = raw['requiredRealm'];
  if (requiredRealm !== undefined && !isNonEmptyString(requiredRealm)) return null;

  /* ★ 只按**契约键**重建（"不多不少"）：多带的键在这里被丢弃，
     它们不可能顺着校验结果流进 T-065 的 Quest。 */
  const out: QuestProposal = {
    questType: questType.trim(),
    issuerNpcId: issuerNpcId.trim(),
    premise: premise.trim(),
    motivation: motivation.trim(),
    requiredKnownFacts: raw['requiredKnownFacts'] as string[],
    objectives,
    involvedNpcIds: raw['involvedNpcIds'] as string[],
    involvedLocations: raw['involvedLocations'] as string[],
    possibleConsequences: raw['possibleConsequences'] as string[],
    allowedRewardTags: raw['allowedRewardTags'] as string[],
    mainlineHooks: raw['mainlineHooks'] as string[],
    worldVarEffects,
    expiryCondition,
    threatTier: threatTier.trim(),
    progressionBudget: { power, narrative }
  };
  if (requiredRealm !== undefined) out.requiredRealm = requiredRealm.trim();
  return out;
}

/* ============================================================================
 * 五、规范化工具（**顺序不承载语义的数组一律去重 + 排序**）
 * ========================================================================== */

function dedupeSort(list: readonly string[]): string[] {
  return [...new Set(list)].slice().sort();
}

/**
 * 规范化：把形状过关的提案压成**唯一的字节表示**。
 *
 * ⚠️ `objectives` 的顺序**不去重、不排序** —— 它是任务步骤的**先后**，
 * 属于语义（架构 §20 的 `objectives` 是有序数组）。其余数组（事实 / NPC / 地点 /
 * 后果 / 奖励 / Hook）都只是集合，顺序不承载任何东西，于是必须压成同一串字节 ——
 * 否则"同一个提案"会因为 AI 输出的顺序不同而算出两个指纹（幂等就废了）。
 */
function normalize(p: QuestProposal): QuestProposal {
  const out: QuestProposal = {
    questType: p.questType,
    issuerNpcId: p.issuerNpcId,
    premise: p.premise,
    motivation: p.motivation,
    requiredKnownFacts: dedupeSort(p.requiredKnownFacts),
    objectives: p.objectives.map(copyObjective),
    involvedNpcIds: dedupeSort(p.involvedNpcIds),
    involvedLocations: dedupeSort(p.involvedLocations),
    possibleConsequences: dedupeSort(p.possibleConsequences),
    allowedRewardTags: dedupeSort(p.allowedRewardTags),
    mainlineHooks: dedupeSort(p.mainlineHooks),
    worldVarEffects: dedupeByKeyThenSort(p.worldVarEffects),
    expiryCondition: normalizeExpiry(p.expiryCondition),
    threatTier: p.threatTier,
    progressionBudget: { power: p.progressionBudget.power, narrative: p.progressionBudget.narrative }
  };
  if (p.requiredRealm !== undefined) out.requiredRealm = p.requiredRealm;
  return out;
}

/** 世界变量效果：**同 key 只留第一条**（重复声明同一个变量是写错了，不是"叠加两次"），随后按 key 排序 */
function dedupeByKeyThenSort(list: readonly WorldVarEffect[]): WorldVarEffect[] {
  const seen = new Set<string>();
  const out: WorldVarEffect[] = [];
  for (const v of list) {
    if (seen.has(v.key)) continue;
    seen.add(v.key);
    out.push({ key: v.key, delta: v.delta });
  }
  out.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return out;
}

/** 失效条件：键序固定（`ticks` 在前）—— 对象键序不同会让 JSON 字节不同 */
function normalizeExpiry(e: QuestExpiry): QuestExpiry {
  const out: QuestExpiry = {};
  if (e.ticks !== undefined) out.ticks = e.ticks;
  if (e.onFact !== undefined) out.onFact = e.onFact;
  return out;
}

/**
 * **提案指纹** —— 幂等（T-065）与去重（T-068 的 future）靠它。
 *
 * 三条纪律：
 *   ① 只吃**规范化之后**的提案（同一份申请顺序不同 ⇒ 同一串字节 ⇒ 同一个指纹）；
 *   ② 用全仓同一个纯哈希 `hashSeed`（带雪崩），不掷骰、不看时间；
 *   ③ 输出是稳定小串（`qp_` + 8 位十六进制），可以直接进日志 / id。
 */
export function proposalFingerprint(p: QuestProposal): string {
  const h = hashSeed(0, 'quest-proposal', JSON.stringify(p));
  return 'qp_' + (h >>> 0).toString(16).padStart(8, '0');
}

/* ============================================================================
 * 六、地点可达（Canon 图上的 BFS，**确定性**：方向顺序写死）
 * ========================================================================== */

function graphOf(ctx: ProposalValidationContext): CanonGraph {
  return ctx.locations ?? (LOCATIONS as unknown as CanonGraph);
}

/**
 * 从 `from` 出发**可达的地点集合**（含 `from` 自己）。
 *
 * - 边走**声明方向**（`EXIT_ORDER` 固定 n/e/s/w），于是 BFS 的输出顺序与结果都确定；
 * - `from` 不在图里 ⇒ 空数组（"问不出来"与"哪里都到不了"在这里是同一件事，
 *   调用方据 `graph[from]` 自己判"能不能问"）。
 */
export function reachableLocations(from: string, graph: CanonGraph): string[] {
  if (!graph[from]) return [];
  const seen = new Set<string>([from]);
  const out: string[] = [];
  const queue: string[] = [from];
  while (queue.length) {
    const cur = queue.shift()!;
    out.push(cur);
    const node = graph[cur];
    if (!node) continue;
    for (const dir of EXIT_ORDER as readonly ExitDir[]) {
      const to = node.exits[dir];
      if (typeof to !== 'string' || to === '' || seen.has(to)) continue;
      seen.add(to);
      queue.push(to);
    }
  }
  return out;
}

/** `to` 能不能从 `from` 走到（`from === to` 恒真）。`from` 不在图里 ⇒ 恒假。 */
export function locationReachable(from: string, to: string, graph: CanonGraph): boolean {
  if (from === to) return graph[from] !== undefined;
  return reachableLocations(from, graph).includes(to);
}

/* ============================================================================
 * 七、NPC 知识（**唯一读口**：`facts.knowledgeOf`，不自己解析 JSON）
 * ========================================================================== */

/** 这个 NPC 真的知道这个 **canon factId** 吗（只看 `{kind:'canon', id}` 那一支） */
export function npcKnowsFact(world: WorldState, npcId: string, factId: string): boolean {
  const list: readonly NpcKnowledge[] = knowledgeOf(world, npcId);
  for (const k of list) {
    if (k.ref.kind === 'canon' && k.ref.id === factId) return true;
  }
  return false;
}

/* ============================================================================
 * 八、校验器（**唯一实现**）
 * ========================================================================== */

/**
 * ★★ **校验的唯一实现**（纯函数：不写世界、不掷骰、不产事件、不抛异常）。
 *
 * 输入 `raw` 是 `unknown` —— 它**来自 AI / 上游**，所以类型系统在这里帮不上忙，
 * 必须逐字段结构化读（`readShape`）。这是本模块存在的全部理由。
 */
export function validateQuestProposal(
  world: WorldState,
  raw: unknown,
  ctx: ProposalValidationContext = {}
): ProposalValidation {
  const shaped = readShape(raw);
  if (!shaped) {
    return { ok: false, rejected: ['bad_shape'], skipped: [], proposal: null };
  }

  const rejected = new Set<ProposalRejection>();
  const skipped = new Set<ProposalCheck>();
  const graph = graphOf(ctx);

  /* ---- 检查 1：NPC 存在且在世 ---- */
  const issuer = npcDefOf(world, shaped.issuerNpcId);
  if (!issuer) rejected.add('issuer_missing');
  else if (world.npc[shaped.issuerNpcId]?.departed === true) rejected.add('issuer_departed');
  for (const id of shaped.involvedNpcIds) {
    if (!npcDefOf(world, id)) rejected.add('unknown_npc');
  }

  /* ---- 检查 2：Location 存在 ---- */
  const locations = [...shaped.involvedLocations];
  for (const o of shaped.objectives) if (o.locId) locations.push(o.locId);
  for (const loc of locations) {
    if (!graph[loc]) rejected.add('unknown_location');
  }

  /* ---- 检查 6（前四类）：Canon 引用 + 四张闭集 ---- */
  if (!isQuestType(shaped.questType)) rejected.add('unknown_quest_type');
  for (const o of shaped.objectives) {
    if (!isObjectiveKind(o.kind)) rejected.add('unknown_objective_kind');
    else if (!isSupportedObjectiveKind(o.kind)) rejected.add('unsupported_objective_kind');
    else {
      /* 每种 kind 的**必填引用**（缺了就等于玩家无从下手） */
      if (o.kind === 'talk' && o.targetId === undefined) rejected.add('objective_incomplete');
      if (o.kind === 'go' && o.locId === undefined) rejected.add('objective_incomplete');
      if (o.kind === 'get' && o.targetId === undefined) rejected.add('objective_incomplete');
      if (o.kind === 'discover' && o.factId === undefined) rejected.add('objective_incomplete');
      /* ★ T-096：`defeat` 必须指向一个**正在进行**的事件实例，且目标就是那一头异兽 ——
         否则玩家要么无从下手，要么打一只静态野物就能"完成"（事件型判据被架空）。 */
      if (o.kind === 'defeat' && !defeatObjectiveValid(world, o)) rejected.add('objective_incomplete');
    }
    if (o.kind === 'talk' && o.targetId !== undefined && !npcDefOf(world, o.targetId)) {
      rejected.add('unknown_npc');
    }
    if (o.kind === 'get' && o.targetId !== undefined
      && !Object.prototype.hasOwnProperty.call(ITEMS, o.targetId)) {
      rejected.add('unknown_item');
    }
  }
  for (const c of shaped.possibleConsequences) {
    if (!isConsequenceTag(c)) rejected.add('unknown_consequence');
  }
  for (const f of shaped.requiredKnownFacts) {
    if (!isFactId(f)) rejected.add('unknown_fact');
  }
  for (const o of shaped.objectives) {
    if (o.factId !== undefined && !isFactId(o.factId)) rejected.add('unknown_fact');
  }
  if (shaped.expiryCondition.onFact !== undefined && !isFactId(shaped.expiryCondition.onFact)) {
    rejected.add('unknown_fact');
  }
  if (shaped.requiredRealm !== undefined && !REALMS.includes(shaped.requiredRealm)) {
    rejected.add('unknown_realm');
  }
  for (const v of shaped.worldVarEffects) {
    if (!(WORLD_VAR_KEYS as readonly string[]).includes(v.key)) rejected.add('unknown_world_var');
    else if (Math.abs(v.delta) > MAX_WORLD_VAR_DELTA) rejected.add('world_var_delta_invalid');
  }

  /* ---- 检查 3：发布者**真的知道** `requiredKnownFacts` ---- */
  if (issuer) {
    for (const f of shaped.requiredKnownFacts) {
      if (!isFactId(f)) continue;                    /* 未登记的事实已由检查 6 报过，不重复判"知不知道" */
      if (!npcKnowsFact(world, shaped.issuerNpcId, f)) rejected.add('issuer_ignorant');
    }
  }

  /* ---- 检查 11：不引用**秘密**（`visibility:'secret'` 且该 NPC 无此 Knowledge） ---- */
  if (issuer) {
    const referenced = [
      ...shaped.requiredKnownFacts,
      ...shaped.objectives.map((o) => o.factId).filter((x): x is string => x !== undefined),
      ...(shaped.expiryCondition.onFact !== undefined ? [shaped.expiryCondition.onFact] : [])
    ];
    for (const f of referenced) {
      if (factVisibilityOf(f) !== 'secret') continue;
      if (!npcKnowsFact(world, shaped.issuerNpcId, f)) rejected.add('secret_not_known');
    }
  }

  /* ---- 检查 5：不与 World Fact 冲突（`evaluateFact` 反例检查） ----
     ★ 判据：提案**当作前提**引用的事实，世界真值不得是**已知为假**。
     把一条世界已判定为假的事当任务前提，等于让 AI 凭空改写世界真值（架构 §P1 红线）。
     ⚠️ 支持"基于 NPC 错误信念的任务"需要专门的设计（错误信念 vs 世界假），
        那是独立 TASK；本版**取保守口径**并登记（D-077）。 */
  const premises = [
    ...shaped.requiredKnownFacts,
    ...shaped.objectives.map((o) => o.factId).filter((x): x is string => x !== undefined)
  ];
  for (const f of premises) {
    if (!isFactId(f)) continue;
    if (evaluateFact(world, f).truth === false) rejected.add('fact_conflict');
  }

  /* ---- 检查 4：地点可达（从**发布者当前所在地**出发） ---- */
  const issuerLoc = issuer ? world.npc[shaped.issuerNpcId]?.loc : undefined;
  if (issuer && typeof issuerLoc === 'string' && graph[issuerLoc]) {
    for (const loc of shaped.involvedLocations) {
      if (!graph[loc]) continue;                     /* 不存在的地点已由检查 2 报过 */
      if (!locationReachable(issuerLoc, loc, graph)) rejected.add('location_unreachable');
    }
  } else if (issuer) {
    skipped.add('locations_reachable');
  }

  /* ---- 检查 10：Mainline Hook 有效 ---- */
  for (const h of shaped.mainlineHooks) {
    if (!isHookId(h)) rejected.add('unknown_hook');
  }

  /* ---- 检查 7：奖励合法（闭集 + 不超出 Budget + 请求值形状） ---- */
  for (const t of shaped.allowedRewardTags) {
    if (!isRewardTag(t)) rejected.add('unknown_reward_tag');
  }
  if (!isFiniteNumber(shaped.progressionBudget.power) || !isFiniteNumber(shaped.progressionBudget.narrative)
    || shaped.progressionBudget.power < 0 || shaped.progressionBudget.narrative < 0
    || shaped.progressionBudget.power > MAX_REWARD_REQUEST
    || shaped.progressionBudget.narrative > MAX_REWARD_REQUEST) {
    rejected.add('reward_request_invalid');
  }
  if (ctx.budget) {
    const allowed = budgetAllowedTags(ctx.budget);
    if (!allowed) rejected.add('budget_invalid');
    else {
      for (const t of shaped.allowedRewardTags) {
        if (isRewardTag(t) && !allowed.has(t)) rejected.add('budget_tag_not_allowed');
      }
    }
  }

  /* ---- 检查 9：不破坏成长曲线（Budget 必须真实有效才能保证封顶） ----
     ★ 这里**不拒**"请求超额"：§22.3 的口径是**裁剪**（越级成功 ⇒ Narrative 拉满、
     Power 按 powerCap 封顶），不是拒绝。真正的裁剪发生在 T-065 的奖励选择里；
     本项检查的是"裁剪这件事在本轮**可判定**"：Budget 必须给得出一个合法的 cap。 */
  if (ctx.budget) {
    if (!budgetAllowedTags(ctx.budget)) rejected.add('budget_invalid');
  } else {
    skipped.add('growth_curve_capped');
  }

  /* ---- 检查 8：境界允许参与（§22.4：不是"禁止接受"，而是"限制兑现"） ---- */
  if (ctx.band === undefined) {
    skipped.add('band_participable');
  } else {
    if (!isThreatTier(ctx.band)) rejected.add('band_not_participable');
    else if (ctx.band === 'OVERWHELMING' && shaped.possibleConsequences.includes('direct_conflict')) {
      /* §22.4：明显高于当前能力时**不允许正面战斗**（但允许看 / 旁观 / 调查 / 外围参与） */
      rejected.add('band_not_participable');
    }
  }

  if (rejected.size > 0) {
    return {
      ok: false,
      rejected: [...rejected].sort((a, b) => REJECTION_ORDER[a]! - REJECTION_ORDER[b]!),
      skipped: sortChecks([...skipped]),
      proposal: null
    };
  }

  const proposal = normalize(shaped);
  return { ok: true, rejected: [], skipped: sortChecks([...skipped]), proposal };
}

/** 检查项按闭集顺序稳定排序 */
function sortChecks(list: ProposalCheck[]): ProposalCheck[] {
  return list.slice().sort(
    (a, b) => PROPOSAL_CHECKS.indexOf(a) - PROPOSAL_CHECKS.indexOf(b)
  );
}

/** 校验一份 Budget 是否**合法**（cap 有限非负 + tags 全是闭集内的 tag）；非法 ⇒ `null` */
function budgetAllowedTags(b: RewardBudgetConstraint): Set<string> | null {
  if (!Number.isFinite(b.powerCap) || b.powerCap < 0) return null;
  if (!Array.isArray(b.allowedTags)) return null;
  const out = new Set<string>();
  for (const t of b.allowedTags) {
    if (!isRewardTag(t)) return null;
    out.add(t);
  }
  return out;
}

/* ============================================================================
 * 九、只读报告（给运维 / 排查用；**不是**校验逻辑的一部分）
 * ========================================================================== */

/** 本模块对外承诺的 Canon 面（供报告与测试按名引用，**不复制任何数据**） */
export const CANON_SUMMARY = {
  questTypes: QUEST_TYPES,
  objectiveKinds: OBJECTIVE_KINDS,
  supportedObjectiveKinds: SUPPORTED_OBJECTIVE_KINDS,
  consequenceTags: CONSEQUENCE_TAGS,
  rewardTags: REWARD_TAGS,
  threatTiers: THREAT_TIERS,
  coreFacts: CORE_FACTS,
  coreNpc: CORE_NPC,
  majorSecrets: MAJOR_SECRETS,
  chapters: CHAPTERS,
  milestones: MILESTONES,
  hookIds: HOOKS.map((h) => h.hookId).slice().sort()
} as const;

/* ============================================================================
 * 十、动态任务簿：形状校验与解析（**读取侧最后一道闸**，T-065）
 * ========================================================================== */

/**
 * 每个玩家的动态任务上界。
 *
 * 8 = "一个人同时惦记着的事不该超过这个数"。它是**硬上界**：满了就**确定性拒绝**，
 * 不驱逐旧任务（驱逐等于把玩家已经看得见的任务悄悄抹掉，比拒绝更坏）。
 */
export const MAX_QUEST_LOG = 8;

/**
 * 落地阶段的拒绝原因（**与提案校验的拒绝原因是两套，别混**）：
 *
 * ```
 * ProposalRejection  ："这份提案不行"（形状 / Canon / 知识 / Budget）
 * ApplyRejection     ："提案本身没问题，但**此刻不能落**"（任务簿满了 / 落地中途炸了 / ★ T-127 你近来放过他鸽子）
 * ```
 */
export const APPLY_REJECTIONS = [
  'quest_log_full',        /* 任务簿已满（确定性拒绝，不驱逐旧任务） */
  'player_restore_failed', /* 落地途中抛异常 ⇒ 已整体还原（见 applyQuestProposal 的原子性） */
  'issuer_let_down',       /* ★ T-127：这名玩家近来放过这位发布者的鸽子 ⇒ 他这阵子不再托你（见 `recentLetDownFrom`） */
  'issuer_asleep'          /* ★ T-193：发布者夜里睡下了 ⇒ 不托新事（醒着的人才会主动托你） */
] as const;
export type ApplyRejection = (typeof APPLY_REJECTIONS)[number];

/** 拷贝一条目标（**按固定键序**重建：键序不同会让 JSON 字节不同） */
function copyObjective(o: QuestObjective): QuestObjective {
  const out: QuestObjective = { kind: o.kind };
  if (o.targetId !== undefined) out.targetId = o.targetId;
  if (o.locId !== undefined) out.locId = o.locId;
  if (o.factId !== undefined) out.factId = o.factId;
  if (o.count !== undefined) out.count = o.count;
  if (o.incidentId !== undefined) out.incidentId = o.incidentId;   /* ★ T-096 */
  if (o.metTick !== undefined) out.metTick = o.metTick;
  return out;
}

function asStringList(v: unknown, max: number): string[] | null {
  if (!Array.isArray(v) || v.length > max) return null;
  const out: string[] = [];
  for (const x of v) {
    if (!isNonEmptyString(x)) return null;
    out.push(x);
  }
  return out;
}

/**
 * 结构化读**一条动态任务**。**坏值一律 `null`**（不抛、不静默改小成合法值）。
 *
 * ★ 与 `asKnowledge` / `asQuestOpportunity` 同一条纪律：库里的值**永远不可信**
 * （手改库、旧版本写坏、并发写坏）—— 而"坏一条任务"绝不该让**玩家的存档载不进来**。
 *
 * ⚠️ **输出对象的键序就是磁盘上的字节序**：`applyQuestProposal()` 建任务时
 * 用的是**同一套键序**，于是"存进去 → 读出来 → 再存进去"是**逐字节相同**的
 * （重启往返断言钉着这一点）。
 */
export function asPlayerQuest(v: unknown): PlayerQuest | null {
  if (!isPlainObject(v)) return null;

  const id = v['id'];
  const questType = v['questType'];
  const issuerNpcId = v['issuerNpcId'];
  const premise = v['premise'];
  const motivation = v['motivation'];
  const fingerprint = v['fingerprint'];
  if (v['pledge'] !== undefined && !parsePledgeRecord(v['pledge'])) return null;
  if (!isNonEmptyString(id)) return null;
  if (!isQuestType(questType)) return null;
  if (!isNonEmptyString(issuerNpcId)) return null;
  if (!isNonEmptyString(premise)) return null;
  if (!isNonEmptyString(motivation)) return null;
  if (!isNonEmptyString(fingerprint)) return null;

  const rawObjectives = v['objectives'];
  if (!Array.isArray(rawObjectives) || rawObjectives.length < 1 || rawObjectives.length > MAX_OBJECTIVES) {
    return null;
  }
  const objectives: QuestObjective[] = [];
  for (const o of rawObjectives) {
    if (!isPlainObject(o)) return null;
    const kind = o['kind'];
    /* ★ 只收**可采纳**的 kind：一条写着 `deliver` 的任务在库里等于"玩家永远做不完" */
    if (!isSupportedObjectiveKind(kind)) return null;
    const obj: QuestObjective = { kind };
    const targetId = o['targetId'];
    if (targetId !== undefined) {
      if (!isNonEmptyString(targetId)) return null;
      obj.targetId = targetId;
    }
    const locId = o['locId'];
    if (locId !== undefined) {
      if (!isNonEmptyString(locId)) return null;
      obj.locId = locId;
    }
    const factId = o['factId'];
    if (factId !== undefined) {
      if (!isNonEmptyString(factId)) return null;
      obj.factId = factId;
    }
    const count = o['count'];
    if (count !== undefined) {
      if (!isPosInt(count)) return null;
      obj.count = count;
    }
    /* ★ T-096：`defeat` 的实例 id 与"接下后达成"的打点（坏值 ⇒ 整条作废：它们是完成判据，不能被静默丢掉） */
    const incidentId = o['incidentId'];
    if (incidentId !== undefined) {
      if (!isNonEmptyString(incidentId)) return null;
      obj.incidentId = incidentId;
    }
    const metTick = o['metTick'];
    if (metTick !== undefined) {
      if (!(typeof metTick === 'number' && Number.isInteger(metTick) && metTick >= 0)) return null;
      obj.metTick = metTick;
    }
    objectives.push(obj);
  }

  const involvedNpcIds = asStringList(v['involvedNpcIds'], MAX_LIST_LEN);
  if (!involvedNpcIds) return null;
  const involvedLocations = asStringList(v['involvedLocations'], MAX_LIST_LEN);
  if (!involvedLocations) return null;

  const rawTags = v['rewardTags'];
  if (!Array.isArray(rawTags) || rawTags.length > MAX_LIST_LEN) return null;
  const rewardTags: string[] = [];
  for (const t of rawTags) {
    if (!isRewardTag(t)) return null;              /* 奖励 tag 必须仍在闭集里（闭集只增） */
    rewardTags.push(t);
  }

  /* ★ T-068：声明的 Hook 与 Bridge 标记都是**可选**字段 —— 坏值只丢这一个字段、
     不废掉整条任务（与 `asQuestOpportunity` 丢掉坏的可选 `relatedFact` 是同一条宽容口径）。
     `mainlineHooks` 这里只判"是不是非空字符串数组"：它**是不是 Canon Hook**
     由 Bridge 落地时**再验一次**（"Proposal 只能引用白名单，Rules 最终再验证"）。 */
  const rawHooks = v['mainlineHooks'];
  let mainlineHooks: string[] | undefined;
  if (rawHooks !== undefined && rawHooks !== null) {
    const parsedHooks = asStringList(rawHooks, MAX_HOOKS);
    if (parsedHooks) mainlineHooks = parsedHooks;
  }
  const rawBridgedDay = v['bridgedDay'];
  let bridgedDay: number | undefined;
  if (rawBridgedDay !== undefined && rawBridgedDay !== null) {
    if (typeof rawBridgedDay === 'number' && Number.isInteger(rawBridgedDay) && rawBridgedDay >= 0) {
      bridgedDay = rawBridgedDay;
    }
    /* 坏值 ⇒ 当成"没 Bridge 过"（宁可多给一次额度，也不把整条任务删掉） */
  }

  const threatTier = v['threatTier'];
  if (!isThreatTier(threatTier)) return null;

  const createdAtTick = v['createdAtTick'];
  if (!(typeof createdAtTick === 'number' && Number.isInteger(createdAtTick) && createdAtTick >= 0)) {
    return null;
  }

  /*
   * ★ T-078 / T-080：四个**可选**的刻标记。
   *
   * 口径与上面两个可选键**逐字相同**：坏值只丢这一个字段（当成"没有这个标记"），
   * 绝不因为它把整条任务废掉 —— "坏一条任务"绝不该让玩家存档载不进来。
   */
  const acceptedTick = readOptionalTick(v['acceptedTick']);
  const expiresAt = readOptionalTick(v['expiresAt']);
  const settledTick = readOptionalTick(v['settledTick']);
  const expiredTick = readOptionalTick(v['expiredTick']);
  /* ★ T-096：已了结（坏值只丢这两个字段，与上面四个刻标记同一条口径） */
  const closedTick = readOptionalTick(v['closedTick']);
  const rawReason = v['closedReason'];
  const closedReason = rawReason === 'resolved_by_other' || rawReason === 'resolved_by_self_unaccepted'
    ? rawReason as QuestClosedReason : undefined;

  // A corrupt new plan must not silently become a legacy "historical talk = done" quest.
  let combination: PlayerQuest['combination'];
  if (v['combination'] !== undefined) {
    const c = v['combination'];
    if (!isPlainObject(c) || !PRIVATE_QUEST_FAMILIES.includes(c.family as string) || typeof c.recipeId !== 'string' ||
        !/^[a-z][a-z0-9_]{0,63}$/.test(c.recipeId) || !Number.isSafeInteger(c.revision) || (c.revision as number) < 1 ||
        !isNonEmptyString(c.opportunityKey) || !isNonEmptyString(c.targetId) || c.targetId === issuerNpcId ||
        /* ★ C2-52c：一族的形状由**标准化表**判（`combinationShapeOk`）—— 加族时这里不再各写一个 if */
        objectives.length !== 1 || !combinationShapeOk(c.family as string, objectives[0], c.targetId as string) ||
        typeof c.title !== 'string' || !c.title.trim() || [...c.title].length > 24 || /[\r\n<>{}]/.test(c.title) ||
        !Array.isArray(c.stepTexts) || c.stepTexts.length !== 2 || !c.stepTexts.every(t => typeof t === 'string' && t.trim() && [...t].length <= 60 && !/[\r\n<>{}]/.test(t)) ||
        ![0, 1, 2].includes(c.stage as number) || (acceptedTick === undefined && c.stage !== 0) ||
        !Number.isSafeInteger(c.targetTalks) || (c.targetTalks as number) < 0 ||
        !Number.isSafeInteger(c.issuerTalks) || (c.issuerTalks as number) < 0) return null;
    combination = { recipeId: c.recipeId, revision: c.revision as number, family: c.family as 'npc_commission' | 'field_inquiry' | 'field_hunt',
      opportunityKey: c.opportunityKey, targetId: c.targetId, title: c.title, stepTexts: [...c.stepTexts] as string[],
      stage: c.stage as 0 | 1 | 2, targetTalks: c.targetTalks as number, issuerTalks: c.issuerTalks as number };
    if (c.handoverVersion !== undefined) {
      if (!['item_delivery', 'item_fetch'].includes(String(c.family)) || c.handoverVersion !== 1) return null;
      combination.handoverVersion = 1;
    }
    if (c.escort !== undefined) {
      const e = c.escort;
      if (c.family !== 'escort_meet' || !isPlainObject(e) || !isNonEmptyString(e.npcId)
        || !['travelling', 'arrived', 'lost'].includes(String(e.status))) return null;
      combination.escort = { npcId: e.npcId, status: e.status as 'travelling' | 'arrived' | 'lost' };
    }
    /* ★ AIQ-13：宗门差事与动态探秘委托（独立配方、无核对当值锁）不走同门锁解析；若它却带了 peer 字段仍按锁严格校验 */
    if(c.recipeId===PEER_INQUIRY_RECIPE || c.peer!==undefined || (configuredSectPeer(issuerNpcId) && !isSectErrandRecipe(c.recipeId) && !isDynamicFrontierQuestRecipe(c.recipeId))) {
      const peer=parsePeerCommissionLock(c.peer);if(!peer)return null;combination.peer=peer;
    }
  }

  if(configuredSectPeer(issuerNpcId) && !combination?.peer && !isSectErrandRecipe(combination?.recipeId) && !isDynamicFrontierQuestRecipe(combination?.recipeId))return null;
  const rawTerminal=v['terminalReason'];
  let terminalReason:PlayerQuest['terminalReason'];
  if(rawTerminal!==undefined){
    const declinedOrdinary=!combination?.peer&&rawTerminal==='declined'&&expiredTick!==undefined&&closedTick===undefined
      &&acceptedTick===undefined&&settledTick===undefined&&closedReason===undefined;
    if(!declinedOrdinary&&((!combination?.peer && !(rawTerminal==='abandoned' && (parsePledgeRecord(v['pledge']) || ['item_delivery','item_fetch'].includes(combination?.family ?? '')))) || closedTick===undefined ||
      (rawTerminal!=='declined' && rawTerminal!=='abandoned') || settledTick!==undefined || expiredTick!==undefined || closedReason!==undefined ||
      (rawTerminal==='declined'?acceptedTick!==undefined:acceptedTick===undefined)))return null;
    terminalReason=rawTerminal;
  }
  if(combination?.peer && v['closedTick']!==undefined && closedReason===undefined && terminalReason===undefined)return null;
  const interaction = parseInteraction(v['interaction']);
  if (v['interaction'] !== undefined && (!interaction || (acceptedTick !== undefined && !interaction.choiceId))) return null;
  const result:PlayerQuest = {
    id,
    questType,
    issuerNpcId,
    premise,
    motivation,
    objectives,
    involvedNpcIds,
    involvedLocations,
    rewardTags,
    /* ⚠️ 可选键的位置必须与 `applyQuestProposal()` 的构造顺序**逐字对齐**：
       磁盘字节往返才能一致（有重启往返的逐字节断言钉着）。 */
    ...(mainlineHooks !== undefined ? { mainlineHooks } : {}),
    threatTier,
    createdAtTick,
    fingerprint,
    ...(bridgedDay !== undefined ? { bridgedDay } : {}),
    ...(acceptedTick !== undefined ? { acceptedTick } : {}),
    ...(expiresAt !== undefined ? { expiresAt } : {}),
    ...(settledTick !== undefined ? { settledTick } : {}),
    ...(expiredTick !== undefined ? { expiredTick } : {}),
    ...(closedTick !== undefined && (closedReason !== undefined || terminalReason !== undefined) ? { closedTick } : {}),
    ...(closedReason !== undefined && closedTick !== undefined ? { closedReason } : {}),
    ...(terminalReason !== undefined ? { terminalReason } : {}),
    ...(combination ? { combination } : {}),
    ...(interaction ? { interaction } : {}),
    ...(parsePledgeRecord(v['pledge']) ? { pledge: parsePledgeRecord(v['pledge'])! } : {})
  };
  return consistentPledgeQuest(result)?result:null;
}

/** 读一个可选的**非负整数世界刻**；坏值 / 缺省一律 `undefined`（不抛、不夹到 0） */
function readOptionalTick(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : undefined;
}

/**
 * 解析任务簿（`flags.questLog` 的原文）。
 *
 * 三条口径与 `parseKnowledgeColumn` / `parseOpportunityColumn` 完全一致：
 *   ① 空 / 坏 JSON / 非数组 ⇒ `[]`（"还没有"）；
 *   ② 逐条校验，**坏条目丢弃**（其余照收）；
 *   ③ 全部未了任务保留；普通终态历史保留64条，另保护冷却与当日桥接凭据；归档指纹由Repository保留。
 *
 * ⚠️ 空结果 ⇒ **不写这个键**（由调用方决定）：`undefined` 与 `[]` 在语义上不同
 * （"还没有动态任务" vs "有但是空的"），在字节上也不同。
 */
export function parseQuestLog(raw: unknown): PlayerQuest[] {
  if (raw === null || raw === undefined) return [];
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    if (raw.trim() === '') return [];
    try { parsed = JSON.parse(raw); } catch { return []; }
  }
  if (!Array.isArray(parsed)) return [];
  const out: PlayerQuest[] = [];
  for (const item of parsed) {
    const q = asPlayerQuest(item);
    if (q) out.push(q);
  }
  return retainQuestLog(out);
}

/* ============================================================================
 * 十一、applyQuestProposal() —— **正式 Quest 的唯一产生者**（T-065）
 * ========================================================================== */

/** 落地结果 */
export interface ApplyQuestProposalResult {
  ok: boolean;
  /** 这一次调用**真的写下了**一条新任务（幂等命中 ⇒ `false`） */
  applied: boolean;
  /** 幂等命中：同指纹的任务已经在任务簿里（此时 `ok === true` 且玩家一个字节没动） */
  duplicate: boolean;
  /** 全部拒绝原因（提案侧的 + 落地侧的） */
  rejected: (ProposalRejection | ApplyRejection)[];
  /** 因依赖缺失而未执行的检查（明示） */
  skipped: ProposalCheck[];
  /** 通过时建立 / 命中的那条动态任务 */
  quest: PlayerQuest | null;
  /**
   * ★ **创建时锁定**的奖励 tag（空数组 = 这条任务没有奖励）。
   *
   * ⚠️ T-078 起语义变更（登记在 D-087）：它曾经是"**实际发出**"，
   * 现在是"**锁在这里、完成时兑现**"。两者都不是"提案请求的那一串"
   * —— 它已经过静态表 ∩ Budget 裁剪，所以完成时**不会**再变。
   */
  rewards: RewardTag[];
  /** 锁定的**具体产出**（诊断 / 展示用；真正写 Player 的是 `settleQuestRewards()`） */
  grant: RewardGrant;
  /**
   * ★ **这一次调用有没有真的把奖励发给玩家**。
   *
   * T-065 时期恒为 `true`（创建即发）；T-078 起**恒为 `false`** ——
   * 唯一的发放点是 `settleQuestRewards()`。保留这个字段是为了让
   * "创建没有发奖"成为**可断言的事实**，而不是一句注释。
   */
  paid: boolean;
}

function zeroGrant(): RewardGrant {
  return { power: 0, cult: 0, stones: 0, items: [] };
}

function failResult(
  rejected: readonly (ProposalRejection | ApplyRejection)[],
  skipped: readonly ProposalCheck[]
): ApplyQuestProposalResult {
  return {
    ok: false,
    applied: false,
    duplicate: false,
    rejected: [...rejected],
    skipped: [...skipped],
    quest: null,
    rewards: [],
    grant: zeroGrant(),
    paid: false
  };
}

/**
 * ★ **Budget 取交集**（"调用方只可能更严"的落点）。
 *
 * 为什么不做成"调用方传什么都照用"：那样任何一处调用方都能塞一个
 * `{powerCap: 9999, allowedTags: 全表}` 把封顶绕过去 —— 而"绕过 rewardBudget"
 * 正是 T-065 的强制停止条件之一。取交集之后，**传进来的 Budget 只能收窄**。
 */
function intersectBudget(computed: BudgetResult, provided: RewardBudgetConstraint): BudgetResult {
  const allowed = new Set<string>(provided.allowedTags);
  const cap = Number.isFinite(provided.powerCap) && provided.powerCap >= 0
    ? Math.min(computed.powerCap, provided.powerCap)
    : 0;                                            /* 非法 cap ⇒ 最保守（校验器也会拒） */
  return {
    powerCap: cap,
    allowedTags: computed.allowedTags.filter((t) => allowed.has(t)),
    band: computed.band
  };
}

/** 把玩家还原成 `snapshot` 那一刻的样子（含**删掉新增的键**） */
function restorePlayer(p: Player, snapshot: string): void {
  const saved = JSON.parse(snapshot) as Record<string, unknown>;
  const cur = p as unknown as Record<string, unknown>;
  for (const k of Object.keys(cur)) {
    if (!Object.prototype.hasOwnProperty.call(saved, k)) delete cur[k];
  }
  Object.assign(cur, saved);
}

function worldTickOf(world: WorldState): number {
  const t = world.tick;
  return typeof t === 'number' && Number.isFinite(t) ? Math.trunc(t) : 0;
}

/**
 * ★★ **正式动态 Quest 的唯一产生者**（架构 §21.1 的签名）。
 *
 * ```
 * QuestProposal → validateQuestProposal() → rewardBudget() → 落地（任务簿 + 奖励）
 * ```
 *
 * ## 四次"必须先"（缺一条就不是这个函数了）
 *
 * | # | 纪律 | 落法 |
 * |---|---|---|
 * | 1 | 先过 Validator | 第 ① 步；失败 ⇒ **一个字节都不写** |
 * | 2 | 奖励先过 Budget | 自己算 `rewardBudget()`，与调用方传的**取交集** |
 * | 3 | 修为走 `gainCult()` | 唯一的修为写入口（不许 `p.cult += …`） |
 * | 4 | 要么全成、要么全不动 | 见下 |
 *
 * ## 幂等
 *
 * 同指纹的任务已在任务簿里 ⇒ **`applied: false` 的 no-op**（`ok: true`、`duplicate: true`），
 * 玩家 JSON **逐字节不变** —— 不重复建任务、不重复发修为 / 灵石 / 物品。
 *
 * ## 原子性（failure atomicity）
 *
 * 落地三步（推任务 → 发奖励 → 记 tick）全部在**同一个 `try`** 里，开工前记一份
 * `JSON.stringify(player)` 快照；任何一步抛异常 ⇒ **整体还原**并返回
 * `player_restore_failed`。于是下面这些"半个状态"在结构上不可能出现：
 * 「Quest 已创建但奖励没落」/「奖励落了但 Quest 没建」/「Player JSON 半写」。
 *
 * ## 它**不写 world**
 *
 * 提案里的 `worldVarEffects` **只被校验、不被落地**（见文件头 §四）。因此本函数
 * 连一条世界写入路径都没有 —— 未接线时 parity 结构性不变。
 *
 * @param budget 可选的**额外**约束（T-066 的 `rewardBudget()` 产出形状）。缺省时只用
 *               本函数自己算出来的那一份；**提供了也只会更严**（取交集）。
 */
export function applyQuestProposal(
  world: WorldState,
  player: Player,
  raw: unknown,
  budget?: RewardBudgetConstraint,
  pledgeOffer?: CompanionOffer
): ApplyQuestProposalResult {
  /* ---- ① 先过一遍"与玩家无关"的检查，拿到**规范化提案** ---- */
  const first = validateQuestProposal(world, raw);
  if (!first.ok || !first.proposal) return failResult(first.rejected, first.skipped);
  const shaped = first.proposal;

  /* ---- ② 算本轮真正生效的 Budget（相对档位 + 收窄规则），再带上它做**完整**十一项校验 ---- */
  const tier = shaped.threatTier as ThreatTier;      /* 校验器已保证在闭集内 */
  const band = powerBandOf(player, tier);
  const computed = rewardBudget(player, band, tier);
  const effective = budget ? intersectBudget(computed, budget) : computed;

  const check = validateQuestProposal(world, raw, { band, budget: effective });
  if (!check.ok || !check.proposal) return failResult(check.rejected, check.skipped);
  const proposal = check.proposal;
  if (pledgeOffer && (player.flags.pendingCompanionOffer?.offerId !== pledgeOffer.offerId
    || pledgeOffer.playerId !== player.id || pledgeOffer.sourceNpcId !== proposal.issuerNpcId
    || proposal.allowedRewardTags.length || proposal.mainlineHooks.length
    || !proposal.involvedNpcIds.includes(pledgeOffer.recipientNpcId)
    || !proposal.involvedLocations.includes(pledgeOffer.destinationId))) return failResult(['quest_log_full'], check.skipped);
  const sourceFingerprint = proposalFingerprint(proposal) + (pledgeOffer ? ':p0:' + pledgeOffer.offerId : '');

  /* ---- ③ 幂等：同指纹已在任务簿里 ⇒ no-op（**一个字节都不动**） ---- */
  const log = player.flags?.questLog;
  const existing = Array.isArray(log)
    ? log.find((q) => q.fingerprint === sourceFingerprint)
    : undefined;
  if (!existing && player.flags.questArchive?.includes(sourceFingerprint)) return { ok: true, applied: false, duplicate: true, rejected: [], skipped: check.skipped, quest: null, rewards: [], grant: zeroGrant(), paid: false };
  if (existing) {
    return {
      ok: true,
      applied: false,
      duplicate: true,
      rejected: [],
      skipped: check.skipped,
      quest: existing,
      rewards: [],
      grant: zeroGrant(),
      paid: false
    };
  }

  /* ---- ③½ ★ T-127：近来放过他鸽子 ⇒ 他不托你（规则模板与 AI 支线**同一道闸**；幂等命中不受影响） ---- */
  if (recentLetDownFrom(world, player, proposal.issuerNpcId)) return failResult(['issuer_let_down'], check.skipped);
  /* ★ T-193：他睡下了 ⇒ 不托新事（规则模板与 AI 支线同一道闸；幂等命中在上面，已接的照旧） */
  if (isAsleep(world, proposal.issuerNpcId)) return failResult(['issuer_asleep'], check.skipped);

  /* ---- ④ 上界：满了就确定性拒绝（不驱逐旧任务） ---- */
  const used = Array.isArray(log) ? log.filter(q => ['offered', 'active'].includes(questStateOf(world, player, q))).length : 0;
  if (used >= MAX_QUEST_LOG) return failResult(['quest_log_full'], check.skipped);

  /* ---- ⑤ 奖励：静态表 ∩ Budget（**提案里的数值一个都不生效**） ----
     ★ T-078：**只锁定、不发放**（"完成后才结算"的唯一落点是 `settleQuestRewards()`）。 */
  const rewards = selectRewardTags(proposal.allowedRewardTags, effective);
  const grant = grantOf(rewards);

  const fingerprint = sourceFingerprint;
  const createdAtTick = worldTickOf(world);
  const quest: PlayerQuest = {
    /* ⚠️ 键序与 `asPlayerQuest()` 的输出**逐字对齐**：磁盘字节往返才能一致 */
    id: fingerprint,
    questType: proposal.questType,
    issuerNpcId: proposal.issuerNpcId,
    premise: proposal.premise,
    motivation: proposal.motivation,
    objectives: proposal.objectives.map(copyObjective),
    involvedNpcIds: [...proposal.involvedNpcIds],
    involvedLocations: [...proposal.involvedLocations],
    rewardTags: [...rewards],
    /* ★ T-068：把提案声明的 Hook 一并落到任务上（Bridge 的候选来源）。
       ⚠️ 键的位置与 `asPlayerQuest()` 的输出**逐字对齐**（磁盘字节往返）。
       ⚠️ **不在创建时**写任何知识、也不改主线 —— 创建 ≠ 完成（用户 §14）。 */
    ...(proposal.mainlineHooks.length ? { mainlineHooks: [...proposal.mainlineHooks] } : {}),
    threatTier: proposal.threatTier,
    createdAtTick,
    fingerprint,
    /*
     * ★ T-078：到期刻在**创建时**就算成**绝对值**（`expiryCondition.ticks` ⇒ 刻）。
     * 相对值（"还剩 24 刻"）每次读都要"现在几点"才能解释，重启 / 回放 / 视图三处
     * 迟早算出三个答案 —— 绝对值只有一个解释方式。
     * ⚠️ 只有 `ticks` 形态会被落地；`onFact`（"某事实成立时失效"）尚无可执行的判据链，
     * 本版**不实现**（如实登记，不假装支持）。
     */
    ...(typeof proposal.expiryCondition.ticks === 'number'
      ? { expiresAt: createdAtTick + proposal.expiryCondition.ticks }
      : {}),
    /*
     * ⚠️ **刻意不写 `acceptedTick`**：创建 = NPC 当面**委托**（offered）。
     * "我接下了"是玩家的意图，只能由 `quest_accept` 动作写（T-080）。
     */
  };

  /* ---- ⑥ 原子落地：**只推任务**（奖励锁在任务上，完成时才发） ---- */
  const snapshot = JSON.stringify(player);
  try {
    if (!player.flags) player.flags = { met: {}, talked: {} };
    const interaction = interactionForQuest(quest);
    if (interaction) quest.interaction = interaction;
    compactQuestHistory(player);
    const list = player.flags.questLog;
    if (Array.isArray(list)) list.push(quest);
    else player.flags.questLog = [quest];
    /* ★ MAP-COG 首期：委托一发布，面板就把目标地名写出来了（"前往X"）——
       同一刻把它记进认知（写实；之后过期 / 被移除仍保留）。 */
    rememberQuestReveals(player);
  } catch {
    restorePlayer(player, snapshot);
    return failResult(['player_restore_failed'], check.skipped);
  }

  return {
    ok: true,
    applied: true,
    duplicate: false,
    rejected: [],
    skipped: check.skipped,
    quest,
    rewards,
    grant,
    paid: false
  };
}

/* ============================================================================
 * 十二、Dynamic Quest → Mainline Bridge（T-068）
 *
 * ```
 * 动态 Quest 被玩家**真实完成**（目标由玩家状态判定）
 *   → 声明的 Hook 必须是 Canon（Rules **再验一次**）
 *   → 每世界日 ≤ 1 条 Bridge（配额读任务簿，不用新字段 / 不用墙钟 / 不用随机）
 *   → 写玩家知识（**只经** `mainline.grantPlayerKnowledge`）
 *   → 标记这条任务（`bridgedDay`）
 * ```
 *
 * ★ 四条边界（每条都有定向断言）：
 *   ① **创建 ≠ 完成**：`applyQuestProposal()` 不写知识、不改主线；只有这里能写。
 *   ② **Bridge 不推进 stage**：它只写知识；推进仍由 `questline.advanceQuests()` 按六级判据做。
 *   ③ **绝大多数动态任务不是 Bridge**：声明里没有"Canon + bridgeable"的 Hook ⇒ 正常结果，不是错误。
 *   ④ **要么全成要么全不动**：知识写不成功就**不标记** `bridgedDay`（配额不被半途消耗）。
 * ========================================================================== */

/** Bridge 的拒绝原因（闭集） */
export const BRIDGE_REJECTIONS = [
  'player_missing',          /* 玩家对象不可用（"Player 不存在"） */
  'quest_not_found',         /* 任务簿里没有这条任务 */
  'quest_not_completed',     /* ★ 未完成 ⇒ 绝不写 Hook */
  'hook_not_canon',          /* 声明里出现了 Canon 不承认的 Hook（Rules 再验一次） */
  'hook_not_bridgeable',     /* Hook 存在，但不允许由随机任务演化（双保险） */
  'hook_already_satisfied',  /* 玩家已经知道 ⇒ no-op/拒绝（幂等；**不消耗配额**） */
  'bridge_quota_exhausted',  /* 本世界日的额度已用完 */
  'knowledge_rejected',      /* 知识写入口拒绝（形状坏 / 知识簿满） */
  'knowledge_not_effective'  /* 写入是"同一条更弱的旧知识"的重复 ⇒ Hook 其实没成立 ⇒ 不标记 */
] as const;
export type BridgeRejection = (typeof BRIDGE_REJECTIONS)[number];

/** 每个**世界日**允许的 Bridge 条数（上限只写在这里一处） */
export const MAX_BRIDGES_PER_WORLD_DAY = 1;

/**
 * Bridge 写下的知识的固定文案与置信度。
 *
 * ⚠️ 这是**规则文本**（写死在代码里），不是 AI 文本 —— "AI 不参与数值与事实"这条铁律
 * 在文案上也不例外：谁都不能让 Bridge 说出不一样的话。
 */
export const BRIDGE_KNOWLEDGE_PERCEIVED = '这件事是我亲手弄清楚的。';
export const BRIDGE_KNOWLEDGE_CONFIDENCE = 0.9;

export interface BridgeOutcome {
  ok: boolean;
  /** 这一次**真的**发生了一次 Bridge（写下了知识 + 标记了任务） */
  bridged: boolean;
  rejected: BridgeRejection[];
  /** 命中的 Hook（没有 Bridge 时为 null；"已经知道"那一支也会给出它，便于排查） */
  hookId: string | null;
  knowledge: PlayerKnowledge | null;
  /** 该 Hook 声明的里程碑（**只是声明**：主线推进仍由 questline 决定） */
  milestone: string | null;
  /** 判定时的世界日 */
  day: number;
}

function worldDayOf(world: WorldState): number {
  const d = world?.day;
  return typeof d === 'number' && Number.isFinite(d) ? Math.trunc(d) : 0;
}

/**
 * **完成判定的唯一实现**：这条目标被玩家的**真实状态**满足了吗。
 *
 * | kind | 判据（全部读既有状态，**不新增任何字段**） |
 * |---|---|
 * | `talk` | `flags.talked[npcId] > 0`（只有 talk 的实现体会写它） |
 * | `go` | `visited[locId] > 0`（走到过） |
 * | `observe` | 有 `locId` ⇒ 到过该地；**没有** ⇒ 到过任意地点（弱目标，见 D-081） |
 * | `get` | `items` 里该物品数量 ≥ `count ?? 1`（在背包里就算拿到了） |
 * | `discover` | 玩家的**正式知识**里有这个事实（T-067 的读口） |
 *
 * ⚠️ 不在表里的 kind（如 `deliver`）恒 `false` —— 它们连 Validator 都过不去，
 * 这里再挡一次只是"绝不产生做不完的任务"的第二道锁。
 */
/**
 * ★ T-096：一条 `defeat` 目标合法吗 —— 实例正在进行、且 `targetId` 就是那次出没的异兽。
 */
export function defeatObjectiveValid(world: WorldState, o: QuestObjective): boolean {
  if (o.kind !== 'defeat' || o.targetId === undefined) return false;
  /*
   * ★ **C2-52c（野外除害）：不挂世界事件实例的那条支**。
   *
   * AnSen 2026-10-08 定：除害**不走世界事件那条**，完成判定按「**本人击杀该种怪**」认。
   * 于是合法性只剩一条 —— 目标必须是**野外怪**：`BEASTS` 里有它、而且它有出没地点。
   * ⚠️ 这一条顺带挡住两类"不该被算作除害"的对手（都有源码依据，不是猜测）：
   *   · **试炼石傀**：`locs: []`（静态对手，走 `settleBeast` 却也产 `beastKey`）；
   *   · **秘境守关 / 压封印**：那两处是**非致死战斗**（`lethal:false`），本就不推 `unit_died`、不产击杀事实。
   */
  if (o.incidentId === undefined) return BEASTS.some((b) => b.key === o.targetId && b.locs.length > 0);
  if (incidentInstanceOver(world, o.incidentId)) return false;
  const kind = incidentKindOf(o.incidentId);
  return kind !== null && INCIDENTS[kind].beast.key === o.targetId;
}

/**
 * ★★ **T-096：`defeat` 目标的唯一打点处**（结算扫描之前调用；纯函数，只写玩家）。
 *
 * 只给**已接下、未结算、未失效、未了结**的委托打点，且必须在**本批**里见到
 * "本人击败了这一头、属于这一次实例"（判据复用 M7-03 的 `killEnemyKey`，不开第 7 种判据）。
 * 于是：先击败、后接下 ⇒ 接下时本批里没有那条击杀 ⇒ 永远打不上点。
 */
export function markDefeatObjectives(world: WorldState, player: Player, events: readonly GameEvent[]): number {
  const log = player?.flags?.questLog;
  if (!Array.isArray(log) || !log.length) return 0;
  let marked = 0;
  const tick = worldTickOf(world);
  for (let i = 0; i < log.length; i++) {
    const q = log[i]!;
    if (q.acceptedTick === undefined || q.settledTick !== undefined
      || q.expiredTick !== undefined || q.closedTick !== undefined) continue;
    let changed = false;
    const objectives = q.objectives.map((o) => {
      if (o.kind !== 'defeat' || o.metTick !== undefined || o.targetId === undefined) return o;
      if (!killEnemyKey(events, player.id, o.targetId)) return o;
      /* ★ C2-52c：野外除害那条**没有实例**（只要本人击杀了该种怪）；挂实例的老路照旧要求"属于这一次出没" */
      if (o.incidentId !== undefined
        && !events.some((e) => e.beastKey === o.targetId && e.actor === player.id && e.incidentId === o.incidentId)) return o;
      changed = true;
      return { ...o, metTick: tick };
    });
    if (!changed) continue;
    log[i] = canonicalQuest({ ...q, objectives });
    marked++;
  }
  return marked;
}

export function isObjectiveSatisfied(player: Player, objective: QuestObjective): boolean {
  if (!player || !objective) return false;
  switch (objective.kind) {
    case 'defeat':
      /* ★ T-096：事件型判据 —— 只认结算扫描写下的打点（见 `markDefeatObjectives`） */
      return objective.metTick !== undefined;
    case 'talk':
      return objective.targetId !== undefined
        && (player.flags?.talked?.[objective.targetId] ?? 0) > 0;
    case 'go':
      return objective.locId !== undefined && (player.visited?.[objective.locId] ?? 0) > 0;
    case 'observe':
      if (objective.locId !== undefined) return (player.visited?.[objective.locId] ?? 0) > 0;
      return Object.keys(player.visited ?? {}).length > 0;
    case 'get': {
      if (objective.targetId === undefined) return false;
      const need = objective.count ?? 1;
      const stack = (player.items ?? []).find((x) => x.name === objective.targetId && x.quest === undefined);
      return (stack?.n ?? 0) >= need;
    }
    case 'discover':
      return objective.factId !== undefined && playerKnowsFact(player, objective.factId, 0);
    default:
      return false;
  }
}

/** 这条动态任务**正式完成**了吗（所有目标都成立；目标为空 ⇒ 不算完成） */
export function isQuestCompleted(player: Player, quest: PlayerQuest): boolean {
  if (quest.pledge) return quest.pledge.stage === 'arrived_witnessed' && !!quest.pledge.arrivalEventId;
  if (quest.combination) return quest.acceptedTick !== undefined && quest.combination.stage === 2;
  const objs = quest?.objectives;
  if (!Array.isArray(objs) || objs.length === 0) return false;
  return objs.every((o) => isObjectiveSatisfied(player, o));
}

/** 这名玩家在**该世界日**已经 Bridge 过的任务指纹（配额判据的读数；排序稳定） */
export function bridgedQuestsOnDay(player: Player, day: number): string[] {
  const log = player.flags?.questLog;
  if (!Array.isArray(log)) return [];
  const d = Number.isFinite(day) ? Math.trunc(day) : 0;
  return log.filter((q) => q.bridgedDay === d).map((q) => q.fingerprint).sort();
}

function bridgeFail(reasons: BridgeRejection[], day: number): BridgeOutcome {
  return { ok: false, bridged: false, rejected: reasons, hookId: null, knowledge: null, milestone: null, day };
}

function bridgeNoop(hook: MainlineHook | null, day: number): BridgeOutcome {
  return {
    ok: true,
    bridged: false,
    rejected: [],
    hookId: hook ? hook.hookId : null,
    knowledge: null,
    milestone: hook ? hook.advancesMilestone : null,
    day
  };
}

/**
 * ★★ **动态任务 → 主线 Bridge 的唯一入口**（T-068）。
 *
 * ⚠️ 它**不推进 `stage`**：只写玩家知识并标记这条任务。
 * 主线推进仍然是 `questline.advanceQuests()` 在玩家下一次动作之后按六级判据做的事 ——
 * 于是"AI 直接改主线"在结构上依然不可能（这里连 `p.quests` 都不出现）。
 */
export function resolveQuestCompletion(
  world: WorldState,
  player: Player,
  fingerprint: string
): BridgeOutcome {
  const day = worldDayOf(world);
  const tick = worldTickOf(world);

  if (!player || typeof player !== 'object' || typeof player.id !== 'string' || player.id === '') {
    return bridgeFail(['player_missing'], day);
  }
  const log = player.flags?.questLog;
  const idx = Array.isArray(log) ? log.findIndex((q) => q.fingerprint === fingerprint) : -1;
  if (!Array.isArray(log) || idx < 0) return bridgeFail(['quest_not_found'], day);
  const quest = log[idx]!;

  /* ① 幂等：这条任务已经 Bridge 过 ⇒ 直接 no-op（**不重复写知识、不重复消耗配额**） */
  if (quest.bridgedDay !== undefined) return bridgeNoop(null, day);

  /* ② 只有**真实完成**才继续（用户 §14：创建 / 接受 / AI 建议 / Cognition 都不算） */
  if (!isQuestCompleted(player, quest)) return bridgeFail(['quest_not_completed'], day);

  /* ③ Rules **再验一次**声明的 Hook（Proposal 侧已校验，这里不信任任何已存数据） */
  const declared = Array.isArray(quest.mainlineHooks) ? quest.mainlineHooks : [];
  for (const id of declared) {
    if (!isMainlineHookId(id)) return bridgeFail(['hook_not_canon'], day);
  }
  const hook = selectBridgeHook(declared);
  /* 没声明 Hook ⇒ **绝大多数动态任务到这里就结束**：不是错误，它就是一条杂事 */
  if (!hook) return bridgeNoop(null, day);
  /* ★ 登记过但 Canon 说"不许由随机任务演化" ⇒ **明确拒绝**（不静默吞掉） */
  if (!hook.bridgeable) return bridgeFail(['hook_not_bridgeable'], day);

  /* ④ 已经知道 ⇒ no-op（幂等；**不消耗配额** —— 换一条任务声明同一 Hook 也不会重复计） */
  if (playerKnowsFact(player, hook.requires.factId, hook.requires.minConfidence)) {
    return bridgeNoop(hook, day);
  }

  /* ⑤ 配额：本世界日已经 Bridge 过 ≥ 上限 ⇒ 确定性拒绝 */
  if (bridgedQuestsOnDay(player, day).length >= MAX_BRIDGES_PER_WORLD_DAY) {
    return bridgeFail(['bridge_quota_exhausted'], day);
  }

  /* ⑥ 写知识 —— **只经 T-067 的唯一写入口**（不另开路径、不自己拼结构） */
  const granted = grantPlayerKnowledge(
    player,
    playerKnowledgeEntry(
      hook.requires.factId, BRIDGE_KNOWLEDGE_PERCEIVED, BRIDGE_KNOWLEDGE_CONFIDENCE, tick
    ),
    tick
  );
  if (!granted.ok) return bridgeFail(['knowledge_rejected'], day);
  /* 写进去的是"同一条但更弱"的旧知识（重复）⇒ Hook 其实没成立 ⇒ **不标记**，避免半状态 */
  if (!playerKnowsFact(player, hook.requires.factId, hook.requires.minConfidence)) {
    return bridgeFail(['knowledge_not_effective'], day);
  }

  /*
   * ⑦ 标记这条任务（配额判据的落点）—— 在知识**确实生效之后**。
   *
   * ★ T-078：这里从"就地赋值 `quest.bridgedDay = day`"改成**规范键序重建**。
   * 为什么：T-078 给任务加了 `expiresAt`，而就地赋值会把 `bridgedDay` 追加到
   * `expiresAt` **之后** —— 与 `asPlayerQuest()` 的规范序（bridgedDay 在前）不一致，
   * 于是"存 → 读 → 再存"的字节序会漂移一次（实测：T-068 ⑳ 与 T-069 ⑰ 当场变红）。
   */
  log[idx] = canonicalQuest({ ...quest, bridgedDay: day });
  return {
    ok: true,
    bridged: true,
    rejected: [],
    hookId: hook.hookId,
    knowledge: granted.entry,
    milestone: hook.advancesMilestone,
    day
  };
}

/* ============================================================================
 * 十三、**完成后才结算**（T-078）与"发布 ≠ 接受"（T-080）
 *
 * 依据：`TASKS.yaml` 的 T-078 / T-080 · 用户 2026-09-23 口径
 *   （"完成后才发奖励" · "不能把自动发布称为玩家已接任务"）· 取舍见 **D-087**。
 *
 * ```
 * 发布（T-076）      → 任务落簿（offered，**不发奖**）
 * quest_accept       → acceptedTick（玩家应下了）
 * 真实行动           → 目标由 isObjectiveSatisfied 判定
 * settleCompletedQuests() → 全达成 ⇒ 走 settleQuestRewards() —— **唯一的发放点**
 * expireQuests()     → 到刻未达成 ⇒ 零奖励、零副作用
 * ```
 *
 * ⚠️ **没接下的任务不会被结算**：`acceptedTick === undefined` ⇒ 直接跳过。
 * 于是"NPC 一开口奖励就到手"这件事在结构上不可能。
 * ========================================================================== */

/** 结算 / 接受 / 失效的拒绝原因闭集（与提案侧的拒绝原因是两套，别混） */
export const SETTLE_REJECTIONS = [
  'quest_not_found',        /* 任务簿里没有这条 */
  'quest_not_accepted',     /* 玩家还没接下（offered）⇒ 不结算 */
  'quest_choice_invalid',
  'quest_choice_locked',
  'quest_expired',          /* 已过期 ⇒ 不结算、不可再接 */
  'quest_not_completed',    /* 目标还没达成 */
  'player_restore_failed',  /* 发放途中抛异常 ⇒ 已整体还原 */
  'quest_unachievable'      /* ★ T-096：结构上已经做不成（例如事件已被了结）⇒ 不可接下 */
] as const;
export type SettleRejection = (typeof SETTLE_REJECTIONS)[number];

/** 一条动态任务**此刻的处境**（面板据此分组；与 `status` 的分工见 `QuestView`） */
export type QuestState = 'offered' | 'active' | 'completed' | 'expired' | 'closed';   /* ★ T-096：closed = 已了结（非我完成） */

/**
 * 这条任务算不算"已经过期了"（**唯一判据**）。
 *
 * ★ **真人试玩第一轮修复（PT-02）**：三条闸门，缺一不可 ——
 *   ① 有到期刻；② 未结算；③ **玩家已经接下了**（`acceptedTick !== undefined`）。
 *
 * ## 为什么第三条是必须的（这是「到手已过期」的根因）
 *
 * 在这之前判据只有 ①+②，而 `expiresAt` 是在**发布那一刻**算出来的
 * （`createdAtTick + ticks`）。可是发布是 `talk` 的**自动副作用** ——
 * 玩家并不知道自己刚被托付了一件事，等他打开「受 托」页时，
 * 那段"有效期"早已在公告板上被消耗掉了（实测：发布于第 145 刻、玩家第 164 刻才看到、
 * 第 184 刻点开时已是「已过期」，而他从头到尾没机会应下）。
 *
 * 于是本函数把**时间基准**从"发布"挪到"**应下**"：
 *   · **未接下** ⇒ 它是一张还摆在案上的邀请，**不因时间流逝作废**（只可能因"永远做不了"作废，
 *     见 `isQuestAchievable` / `expireQuests`）；
 *   · **已接下** ⇒ 倒计时按 `acceptQuest` 重新锚定的绝对到期刻判（同一条时限长度，
 *     基准换成 `acceptedTick`）。
 *
 * 全仓**只有这一处**判"到点失效"—— `expireQuests` / `questStateOf` / `settleQuestRewards`
 * 都经由它，改基准只需改这里（"过期判断使用的时间基准是否一致"那条口径的落点）。
 */
export function isQuestExpired(world: WorldState, quest: PlayerQuest): boolean {
  if (quest.expiresAt === undefined) return false;
  if (quest.settledTick !== undefined) return false;
  if (quest.closedTick !== undefined) return false;          /* ★ T-096：已了结 ≠ 过期（优先级：结算 > 了结 > 超时） */
  /* ★ 未接下的委托**不计时**：它的时钟还没开始走（见本函数说明与 D-091） */
  if (quest.acceptedTick === undefined) return false;
  return quest.expiresAt <= worldTickOf(world);
}

/**
 * ★ **这条委托现在还做得成吗**（纯读）—— F-5 收口的"可完成性"判据。
 *
 * 只判**结构上永远做不到**的那一类（不是"玩家还没去做"）：
 *
 * | 目标 | 永远做不到的情形 |
 * |---|---|
 * | `talk` | 目标 NPC **不在册** / **已离场** / 落脚点不是有效地点（玩家永远无法与他同处一地） |
 *
 * 为什么必须有它：离场 NPC 的 `talk` 只会回"他往哪去了"，这种委托**没有终点**——
 * 它不像"没做完"那样靠时间到期收场，而是**永远做不完**，还会一直占着面板与
 * `MAX_QUEST_LOG` 的额度。发布侧（`quest-runner.objectivesFor`）已经不再发布这类目标，
 * 本函数是**发布之后才离场**那种情况的兜底（同一条命题的两道闸）。
 *
 * ⚠️ 其余 kind **一律返回 true**：`go` / `observe` 的地点永远可达（Canon 图不变）、
 * `get` 的物品永远存在（Validator 保证）、`discover` 的事实永远可查。
 * 刻意不判"距离远近"与"难度"——那不是可完成性，是玩法。
 */
export function isQuestAchievable(world: WorldState, quest: PlayerQuest): boolean {
  if (quest.combination) {
    if (quest.combination.family === 'field_inquiry' && (!LOCATIONS[quest.combination.targetId] || !tableOf(quest.combination.targetId))) return false;
    /* ★ C2-52c：除害只要求"那种野外怪还在表里且是野外种" —— 它不像调查那样依赖某处有可搜表 */
    if (quest.combination.family === 'field_hunt' && !BEASTS.some((b) => b.key === quest.combination!.targetId && b.locs.length > 0)) return false;
    /* ★ C2-52c：护送（会合弱化版）只要求"会合地点还在"（不要求它有可搜表） */
    if (quest.combination.family === 'escort_meet' && !LOCATIONS[quest.combination.targetId]) return false;
    /*
     * ★ C2-52c：送物 / 取物在 stage0 都要**去目标那里**（和寻人回话同形）⇒ 目标与发布者都得在场且可达。
     * ⚠️ 托付物**不在这里判**：它由族的 stage 判据在交接那一刻校验（`markCommissionProgress`），
     * 而"东西拿不回来"的兜底是既有的**过期**机制 —— 本函数是纯函数（没有 `player` 入参，也就看不到背包）。
     */
    const fam = quest.combination.family;
    const atTarget = quest.combination.stage === 0
      && (fam === 'npc_commission' || fam === 'item_delivery' || fam === 'item_fetch');
    const ids = atTarget ? [quest.combination.targetId, quest.issuerNpcId] : [quest.issuerNpcId];
    return ids.every(id => !!npcDefOf(world, id) && !!world.npc[id] && world.npc[id]!.departed !== true && !!LOCATIONS[world.npc[id]!.loc]);
  }
  const objs = quest?.objectives;
  if (!Array.isArray(objs)) return false;
  for (const o of objs) {
    /* ★ T-096：`defeat` 只在它的事件实例还在进行时做得成（了结 / 换了新一次 ⇒ 永远做不成了） */
    if (o.kind === 'defeat') {
      if (o.metTick === undefined && (o.incidentId === undefined || incidentInstanceOver(world, o.incidentId))) return false;
      continue;
    }
    if (o.kind !== 'talk') continue;
    const id = o.targetId;
    if (id === undefined) return false;
    if (!npcDefOf(world, id)) return false;
    const st = world.npc[id];
    if (!st || st.departed === true) return false;
    if (typeof st.loc !== 'string' || !LOCATIONS[st.loc]) return false;
  }
  return true;
}

/**
 * 这条任务**此刻的处境**（纯读）。
 *
 * 四条判据的顺序是刻意的（后写的覆盖先写的会给出错误的答案）：
 *   ① 已结算 ⇒ `completed`（奖励都发了，别的都不重要）；
 *   ② 已过期 ⇒ `expired`；
 *   ③ 还没接下 ⇒ `offered`（**即使目标已经满足** —— 那是"我顺手做过了"，
 *      但委托还没应下，所以它既不是 active 也不是 completed）；
 *   ④ 目标全达成 ⇒ `completed`；否则 `active`。
 */
/**
 * ★★ **T-096：这条委托是否"已了结"、原因是什么**（纯读；多人结局的唯一判据，D-115 §4）。
 *
 * 已写下的 ⇒ 原样返回；还没写下的 ⇒ 现算：
 *   · 没结算、它的 `defeat` 目标还没打点、而它的事件实例已经结束 ⇒ 已了结；
 *   · 若记录里的了结者就是我（且是这一次实例）⇒ `resolved_by_self_unaccepted`，否则 `resolved_by_other`。
 *
 * 为什么不需要保存"谁了结了哪一次"的历史：解决者自己的委托在解决的那次动作里就写入了存档；
 * 其余人的委托只要问"这个实例还在不在进行"。实例 id 永不复用 ⇒ 新一次出现不会改写旧结局。
 */
export function incidentClosedReasonOf(world: WorldState, player: Player, quest: PlayerQuest): QuestClosedReason | null {
  if (quest.closedReason !== undefined) return quest.closedReason;
  if (quest.settledTick !== undefined) return null;
  for (const o of quest.objectives ?? []) {
    if (o.kind !== 'defeat' || o.incidentId === undefined || o.metTick !== undefined) continue;
    if (!incidentInstanceOver(world, o.incidentId)) continue;
    return incidentResolvedBy(world, o.incidentId) === player.id ? 'resolved_by_self_unaccepted' : 'resolved_by_other';
  }
  return null;
}

export function questStateOf(world: WorldState, player: Player, quest: PlayerQuest): QuestState {
  if (quest.settledTick !== undefined) return 'completed';
  /* ★ T-096：已了结（写下的，或还没写下但实例已结束 —— 快照现算，立即可见） */
  if (quest.closedTick !== undefined || incidentClosedReasonOf(world, player, quest) !== null) return 'closed';
  if (isQuestExpired(world, quest) || quest.expiredTick !== undefined) return 'expired';
  if (quest.acceptedTick === undefined) return 'offered';
  return isQuestCompleted(player, quest) ? 'completed' : 'active';
}

/**
 * 把一条任务重建成**规范键序**的对象。
 *
 * 为什么每次改动都要重建（而不是就地赋值）：`quest.bridgedDay = day` 这种就地赋值
 * 会把新键**追加到末尾**，于是"存 → 读 → 再存"的字节序会漂移一次。
 * `asPlayerQuest()` 的输出顺序才是规范序，本函数与它**逐字对齐**。
 */
export function canonicalQuest(q: PlayerQuest): PlayerQuest {
  const out: PlayerQuest = {
    id: q.id,
    questType: q.questType,
    issuerNpcId: q.issuerNpcId,
    premise: q.premise,
    motivation: q.motivation,
    objectives: q.objectives.map(copyObjective),
    involvedNpcIds: [...q.involvedNpcIds],
    involvedLocations: [...q.involvedLocations],
    rewardTags: [...q.rewardTags],
    ...(Array.isArray(q.mainlineHooks) ? { mainlineHooks: [...q.mainlineHooks] } : {}),
    threatTier: q.threatTier,
    createdAtTick: q.createdAtTick,
    fingerprint: q.fingerprint,
    ...(q.bridgedDay !== undefined ? { bridgedDay: q.bridgedDay } : {}),
    ...(q.acceptedTick !== undefined ? { acceptedTick: q.acceptedTick } : {}),
    ...(q.expiresAt !== undefined ? { expiresAt: q.expiresAt } : {}),
    ...(q.settledTick !== undefined ? { settledTick: q.settledTick } : {}),
    ...(q.expiredTick !== undefined ? { expiredTick: q.expiredTick } : {}),
    ...(q.closedTick !== undefined && (q.closedReason !== undefined || q.terminalReason !== undefined) ? { closedTick: q.closedTick } : {}),
    ...(q.closedReason !== undefined && q.closedTick !== undefined ? { closedReason: q.closedReason } : {}),
    ...(q.terminalReason !== undefined ? { terminalReason: q.terminalReason } : {}),
    ...(q.combination ? { combination: { ...q.combination, stepTexts: [...q.combination.stepTexts],
      ...(q.combination.peer ? { peer: { ...q.combination.peer } } : {}) } } : {}),
    ...(q.interaction ? { interaction: { ...q.interaction } } : {}),
    ...(q.pledge ? { pledge: { ...q.pledge } } : {})
  };
  return out;
}

/** 把锁定的奖励 tag 说成**一句规则文本**（展示用；数值来自静态表，不是 AI 文本） */
export function rewardTextOf(tags: readonly string[]): string {
  const g = grantOf(tags);
  const parts: string[] = [];
  if (g.cult > 0) parts.push('修为 +' + String(g.cult));
  if (g.stones > 0) parts.push('灵石 +' + String(g.stones));
  for (const it of g.items) parts.push(it + '×1');
  return parts.length ? parts.join('，') : '见识长了些';
}

/* ---------------- 接下（T-080）：**唯一**能写 `acceptedTick` 的地方 ---------------- */

export interface AcceptOutcome {
  ok: boolean;
  /** 这一次**真的**把状态从 offered 改成了 accepted */
  accepted: boolean;
  rejected: SettleRejection[];
  quest: PlayerQuest | null;
}

/**
 * ★ **玩家接下一条委托**（纯函数：只写 `player`，不写 world）。
 *
 * 幂等：同一条已接下的再调一次 ⇒ `accepted: false` 的 no-op（玩家 JSON 逐字节不变）。
 * ⚠️ 它**不结算**、也**不检查完成度** —— "接下"与"完成"是两件事，混在一起
 * 就会长出"一接下就发奖"这种坏法。
 */
/** Shared read-only peer acceptance gate; UI eligibility and explicit acceptance use the same rule. */
export function peerAcceptanceInvalidReason(world:WorldState,player:Player,quest:PlayerQuest):string|null {
  if(!isPeerQuest(quest))return null;
  const log=player.flags.questLog??[];
  return peerQuestInvalidReason(world,player,quest,true) || !issuerWillEntrust(world,player,quest.issuerNpcId) || recentLetDownFrom(world,player,quest.issuerNpcId) ||
    log.filter(q=>q.id!==quest.id).some(q=>q.issuerNpcId===quest.issuerNpcId && entrustedRecently(world,{...player,flags:{...player.flags,questLog:[q]}},quest.issuerNpcId)) ||
    hasUnfinishedQuestFrom({...player,flags:{...player.flags,questLog:log.filter(q=>q.id!==quest.id)}},quest.issuerNpcId,world) ? 'quest_unachievable' : null;
}
export function acceptQuest(
  world: WorldState,
  player: Player,
  questId: string,
  out: GameEvent[] = [],
  choiceId?: string,
  pledgeAuthorizedOfferId?: string
): AcceptOutcome {
  const log = player?.flags?.questLog;
  const idx = Array.isArray(log) ? log.findIndex((q) => q.id === questId || q.fingerprint === questId) : -1;
  if (!Array.isArray(log) || idx < 0) {
    return { ok: false, accepted: false, rejected: ['quest_not_found'], quest: null };
  }
  const quest = log[idx]!;
  if (quest.pledge && (quest.pledge.offerId !== pledgeAuthorizedOfferId
    || player.flags.pendingCompanionOffer?.offerId !== pledgeAuthorizedOfferId
    || quest.pledge.playerId !== player.id)) return {ok:false,accepted:false,rejected:['quest_unachievable'],quest};
  /* 幂等：已经接下 ⇒ no-op（零写入） */
  if (quest.acceptedTick !== undefined) {
    if (choiceId !== undefined && quest.interaction?.choiceId !== choiceId) return { ok: false, accepted: false, rejected: ['quest_choice_locked'], quest };
    return { ok: true, accepted: false, rejected: [], quest };
  }
  if (isQuestExpired(world, quest) || quest.expiredTick !== undefined) {
    return { ok: false, accepted: false, rejected: ['quest_expired'], quest };
  }
  /* ★ T-096：结构上已经做不成（例如事件已被了结 / 已写下了结）⇒ 不许接下 */
  if (quest.closedTick !== undefined || !isQuestAchievable(world, quest)) {
    return { ok: false, accepted: false, rejected: ['quest_unachievable'], quest };
  }
  if (isPeerQuest(quest)) {
    if(peerAcceptanceInvalidReason(world,player,quest)) {
      return {ok:false,accepted:false,rejected:['quest_unachievable'],quest};
    }
  }
  /* ★ AIQ-13：宗门差事与动态探秘委托不挂世界「机会」，接取时豁免机会校验；发布者在场照旧要求 */
  if (quest.combination && !isPeerQuest(quest) && (!npcDefOf(world, quest.issuerNpcId) || world.npc[quest.issuerNpcId]?.loc !== player.loc ||
      (!quest.pledge && !isSectErrandRecipe(quest.combination.recipeId) && !isDynamicFrontierQuestRecipe(quest.combination.recipeId) && !opportunitiesOf(world).some(o => o.key === quest.combination!.opportunityKey && o.expiresAt > world.tick)))) {
    return { ok: false, accepted: false, rejected: ['quest_unachievable'], quest };
  }

  /*
   * ★ **真人试玩第一轮修复（PT-02）：时限从"我应下"这一刻重新起算。**
   *
   * 发布时 `expiresAt = createdAtTick + ticks`（那是**提案的时限长度**的载体）；
   * 玩家应下这一刻，把同一个长度重新锚到 `acceptedTick` 上 ——
   * 于是"我接下的这件事还剩多久"与"它什么时候被 NPC 说出来"彻底解耦。
   *
   * 为什么长度要从 `expiresAt - createdAtTick` 反推，而不是新增一个字段：
   *   · 新增字段要改 `asPlayerQuest` / `canonicalQuest` / 键序断言 / 重启往返断言，
   *     为一个纯派生量付这套成本不划算；
   *   · 而 `expiresAt` 与 `createdAtTick` 本来就在任务上、且都不可变 ⇒ 长度是确定的。
   * ⚠️ 没有 `expiresAt` 的任务（`onFact` 形态 / 无时限）保持"永不到期"。
   */
  const template = quest.interaction && templateOf(quest.interaction);
  const choice = template?.choices.find(c => c.id === (choiceId ?? template.defaultChoice));
  if (choice && !parseTaskChoice(choice)) return { ok: false, accepted: false, rejected: ['quest_choice_invalid'], quest };
  if ((template && !choice) || (!template && choiceId !== undefined)) return { ok: false, accepted: false, rejected: ['quest_choice_invalid'], quest };
  const acceptedTick = worldTickOf(world);
  const duration = quest.expiresAt !== undefined
    ? Math.max(0, quest.expiresAt - quest.createdAtTick)
    : undefined;
  const next = canonicalQuest({
    ...quest,
    acceptedTick,
    ...(choice && quest.interaction ? { interaction: { ...quest.interaction, choiceId: choice.id, contract: parseTaskChoice(choice)! }, rewardTags: choice.keepRewards ? quest.rewardTags : [] } : {}),
    ...(duration !== undefined ? { expiresAt: acceptedTick + duration } : {})
  });
  const snapshot = JSON.stringify(player);
  try {
  if (next.combination) {
    next.combination.stage = 0;
    next.combination.targetTalks = player.flags.talked[next.combination.targetId] ?? 0;
    next.combination.issuerTalks = player.flags.talked[next.issuerNpcId] ?? 0;
    /*
     * ★ **C2-52c：送物 —— 应下这一刻，发布者把托付物交到玩家手里。**
     *
     * 没有这一步，stage0 那条「当面交接 + 手里真有那件东西」的判据永远不成立（没东西可交）。
     * 四条讲究：
     *   ① **幂等**：`acceptedTick !== undefined` 早在上面 no-op 返回了 ⇒ 同一条点两次不会发两份；
     *   ② **原子**：它在 `snapshot` **之后** ⇒ 任一步失败走既有 `restorePlayer` 回滚，物品跟着回滚；
     *   ③ **拒绝路径都在更早 return**（过期 / 不可完成 / 选择卡非法）⇒ 不存在"先给东西再拒绝"；
     *   ④ 物品名只从**配方行**查（`handoverItemOfRecipe`）—— 规则数据一处真相，这里不写死。
     * 取物（`item_fetch`）**不在这里给**：那件东西要玩家自己到目标处取。
     * C2-52e：新接单记录版本并发独立任务物；结束按任务 ID 精确回收。
     */
    if (['item_delivery', 'item_fetch'].includes(next.combination.family)) next.combination.handoverVersion = 1;
    if (next.combination.family === 'item_delivery') {
      const item = handoverItemOfRecipe(next.combination.recipeId);
      if (item) addQuestItem(player, item, next.id, 'delivery');
    }
  }
    log[idx] = next;
    /* ★ MAP-COG 首期：接下的这一刻，委托目标地点进玩家认知（写实；之后委托过期 / 被移除仍保留） */
    rememberQuestReveals(player);
  } catch {
    restorePlayer(player, snapshot);
    return { ok: false, accepted: false, rejected: ['player_restore_failed'], quest: null };
  }

  const issuer = npcDefOf(world, next.issuerNpcId)?.name ?? next.issuerNpcId;
  out.push({
    t: 'sys',
    text: '你应下了' + issuer + '托付的事。',
    loc: player.loc,
    actor: player.id,
    audience: 'self',
    npcId: next.issuerNpcId,
    memo: true,
    outcome: 'quest_accepted'   /* ★ T-096：应下一句话不是"搭过话"（关系规则按结构化结果判） */
  });
  return { ok: true, accepted: true, rejected: [], quest: next };
}

/**
 * ★ **接受失败时的玩家文案**（**唯一实现**）。
 *
 * 为什么要有它：`acceptQuest()` 是纯函数、**不产事件**（成功才由调用方推一条）；
 * 而"接下"今天有**两条入口** —— `quest_accept` 动作（任务面板 / 人物卡走核对弹窗）
 * 与**选择卡的委托分支**（`offer` 动作）。
 * 两处各写一份措辞，就会漂成两种说法（实测：选择卡路径**一句都不说** —— 点了"接下"没反应）。
 * 于是把措辞收在这里一处，两条入口共用；三句文案逐字取自 `actions/quest.ts` 原有实现。
 */
export function acceptRejectionText(rejected: readonly SettleRejection[]): string {
  if (rejected.includes('quest_choice_invalid')) return '请从这件委托的有效选项中选择，再确认接下。';
  if (rejected.includes('quest_choice_locked')) return '这件委托已经接下，不能更换当时的选择。';
  return rejected.includes('quest_not_found')
    ? '你没有这桩事。'
    : rejected.includes('quest_expired')
      ? '这事已经过去了，不必再提。'
      : '此事无从应下。';
}

/**
 * ★ T-196：**婉拒一条还没接下的委托**（纯函数：只写 `player`）。
 *
 * 落法 = 写下 `expiredTick`（与 `expireQuests` 里"未接下、做不成 ⇒ 静默失效"同一形态）：
 *   · 不从任务簿删 —— 指纹留着，同一件事不会再被原样托一次；「他今天托过你一件」照旧算数；
 *   · **不是失约**：从没接下 ⇒ 不进 `recentLetDownFrom`、不带 `outcome`（不扣信任）。
 * 已接下 / 已了结 / 已过去的 ⇒ false，零写入。
 */
export function declineQuest(world: WorldState, player: Player, questId: string): boolean {
  return questDeclineOutcome(world, player, questId).declined;
}

/** C2-52e: explicit cancellation for the two custody families only. */
export function canAbandonHandover(world: WorldState, player: Player, q: PlayerQuest): boolean {
  return ['item_delivery', 'item_fetch'].includes(q.combination?.family ?? '')
    && q.acceptedTick !== undefined && questStateOf(world, player, q) === 'active';
}
export function abandonHandoverQuest(world: WorldState, player: Player, id: string, out: GameEvent[]): boolean {
  const log = player.flags.questLog, i = log?.findIndex(q => q.id === id) ?? -1, q = log?.[i];
  if (!log || !q || !canAbandonHandover(world, player, q)) return false;
  log[i] = canonicalQuest({ ...q, closedTick: world.tick, terminalReason: 'abandoned' });
  reclaimQuestItems(player, q.id);
  out.push({ t: 'sys', text: '你放下了这桩托付，仍由你保管的任务物已归还；不发酬谢。', loc: player.loc, actor: player.id, audience: 'self', npcId: q.issuerNpcId, memo: true });
  return true;
}

/**
 * ★★ **D1（AnSen 2026-10-07 选方案 A）：按任务 id 婉拒 —— 结构化结果**（纯函数：只写 `player`）。
 *
 * ## 它补的是什么
 *
 * T-196 的婉拒只有**选择卡**一条路，而卡是按"`pendingCommissionOf()` 的第一条待接"定位的：
 * ① 任务簿里第 2、3 条 offered **没有任何婉拒入口**；② 卡上的动作在**执行时重新取第一条** ——
 * 陈旧界面 / 重复请求落在两次读取之间的那一条上，就会婉拒到**另一条**委托。
 * 本函数把定位口径改成**只认传入的 `questId`**，"下一条"这个概念在执行路径上不存在。
 *
 * ## 允许操作范围（要求 4：服务器验证所属玩家 / 当前状态 / 许可范围）
 *
 * - **所属玩家**：任务簿是 `player.flags.questLog`（玩家私有）⇒ 传别人的 id 只会 `quest_not_found`；
 * - **当前状态**：一律经 `questStateOf()`（**同一套状态机**，不另写判据）——
 *   `active` / `completed` / `closed` / `expired` 全部拒绝，**只有 `offered` 才可婉拒**；
 * - 于是"已接受的委托不得通过婉拒入口终止"是**结构性**的（`active` ⇒ `quest_accepted`）。
 *
 * ## 幂等（要求 5）
 *
 * 已婉拒（`expiredTick` 已写）⇒ 拒绝原因仍是 `quest_expired`、**零写入、不碰任何别的任务**；
 * 调用方按"不比 `declined` 更坏"的方式给一句说明即可（`declineRejectionText()`）。
 *
 * ## 语义不变（要求 7）
 *
 * 与 T-196 逐字相同：写 `expiredTick`（**静默失效**，不删条目 ⇒ 指纹留着，同一件事不会被原样再托一次）；
 * **不是失约** —— 从没接下 ⇒ 不带 `outcome`、不进 `recentLetDownFrom`、不扣信任/关系。
 */
export const DECLINE_REJECTIONS = [
  /** 任务簿里没有这个 id（伪造 / 已被收敛 / 不是这名玩家的委托） */
  'quest_not_found',
  /** 已经应下了 —— 婉拒入口**不能**用来终止已接受的委托 */
  'quest_accepted',
  /** 已经办成 */
  'quest_settled',
  /** 已被了结（他人解决 / 实例结束） */
  'quest_closed',
  /** 已过期，或**已经婉拒过**（重复婉拒 = 幂等命中，不是错误） */
  'quest_expired'
] as const;
export type DeclineRejection = (typeof DECLINE_REJECTIONS)[number];

export interface DeclineOutcome {
  ok: boolean;
  /** 这一次**真的**把状态从 offered 改成了 expired */
  declined: boolean;
  rejected: DeclineRejection[];
  quest: PlayerQuest | null;
}

export function questDeclineOutcome(world: WorldState, player: Player, questId: string): DeclineOutcome {
  const log = player?.flags?.questLog;
  const idx = Array.isArray(log)
    ? log.findIndex((q) => q.id === questId || q.fingerprint === questId)
    : -1;
  if (!Array.isArray(log) || idx < 0) {
    return { ok: false, declined: false, rejected: ['quest_not_found'], quest: null };
  }
  const q = log[idx]!;
  const state = questStateOf(world, player, q);
  if (state !== 'offered') {
    const rejected: DeclineRejection = state === 'completed' ? 'quest_settled'
      : state === 'closed' ? 'quest_closed'
        : state === 'active' ? 'quest_accepted' : 'quest_expired';
    return { ok: false, declined: false, rejected: [rejected], quest: q };
  }
  log[idx] = isPeerQuest(q)
    ? canonicalQuest({...q,closedTick:worldTickOf(world),terminalReason:'declined'})
    : canonicalQuest({ ...q, expiredTick: worldTickOf(world),terminalReason:'declined' });
  return { ok: true, declined: true, rejected: [], quest: log[idx]! };
}

/** ★ D1：婉拒失败的玩家文案（**唯一实现** —— `quest_decline` 动作与任何入口共用一份措辞）。 */
export function declineRejectionText(rejected: readonly DeclineRejection[]): string {
  return rejected.includes('quest_not_found')
    ? '你没有这桩事。'
    : rejected.includes('quest_accepted')
      ? '已经应下的事，不能这样推掉。'
      : rejected.includes('quest_settled')
        ? '这桩事已经办成了。'
        : rejected.includes('quest_closed')
          ? '这桩事已经有了着落，不必再提。'
          : '这桩事已经不必再提了。';
}

/** ★ D1：婉拒成功的玩家文案（**唯一实现**；与 T-196 的那句逐字相同）。 */
export function declineDoneText(issuerName: string): string {
  return '你婉拒了。' + issuerName + '点点头，此事便不再提。';
}

/* ---------------- 结算（T-078）：**唯一的奖励发放点** ---------------- */

export interface SettleOutcome {
  ok: boolean;
  settled: boolean;
  rejected: SettleRejection[];
  grant: RewardGrant;
}

function settleFail(reasons: readonly SettleRejection[]): SettleOutcome {
  return { ok: false, settled: false, rejected: [...reasons], grant: zeroGrant() };
}

/**
 * ★★ **把一条已完成的委托兑现**（纯函数：只写 `player`）。
 *
 * ## 五次"必须先"（缺一条就不是这个函数了）
 *
 * | # | 纪律 | 落法 |
 * |---|---|---|
 * | 1 | 必须先**被玩家接下** | `acceptedTick === undefined` ⇒ `quest_not_accepted` |
 * | 2 | 必须**真的完成** | `isQuestCompleted()`（T-068 的同一原始判据） |
 * | 3 | 必须**还没过期** | `expiresAt <= tick` ⇒ `quest_expired` |
 * | 4 | 必须**没发过** | `settledTick !== undefined` ⇒ no-op（幂等） |
 * | 5 | 要么全成、要么全不动 | 出错整体还原 ⇒ `player_restore_failed` |
 *
 * 修为仍走 `gainCult()`（全仓唯一），物品仍走 `addItem()` —— 本函数**不改**这两条纪律。
 */
export function settleQuestRewards(
  world: WorldState,
  player: Player,
  quest: PlayerQuest
): SettleOutcome {
  if (!player || !quest) return settleFail(['quest_not_found']);
  /* ① 幂等：发过了 ⇒ no-op（不是错误） */
  if (quest.settledTick !== undefined) return { ok: true, settled: false, rejected: [], grant: zeroGrant() };
  if (quest.acceptedTick === undefined) return settleFail(['quest_not_accepted']);
  if(quest.closedTick!==undefined || quest.terminalReason!==undefined || (isPeerQuest(quest) && peerQuestInvalidReason(world,player,quest,false)))return settleFail(['quest_not_completed']);
  if (isQuestExpired(world, quest) || quest.expiredTick !== undefined) return settleFail(['quest_expired']);
  if (!isQuestCompleted(player, quest)) return settleFail(['quest_not_completed']);

  const tags = Array.isArray(quest.rewardTags) ? quest.rewardTags : [];
  const grant = grantOf(tags);
  const tick = worldTickOf(world);
  const next = canonicalQuest({ ...quest, settledTick: tick });
  const snapshot = JSON.stringify(player);
  try {
    if (grant.cult > 0) gainCult(player, grant.cult);        /* ★ 全仓唯一修为入口 */
    if (grant.stones !== 0) player.stones += grant.stones;   /* 既有灵石字段 */
    for (const item of grant.items) addItem(player, item, 1);
    /* ④ 标记"已发" —— 必须在奖励**确实写进去之后**（半状态在结构上不可能） */
    const log = player.flags!.questLog!;
    const idx = log.findIndex((q) => q.fingerprint === quest.fingerprint || q.id === quest.id);
    if (idx < 0) throw new Error('quest_vanished');
    log[idx] = next;
  } catch {
    restorePlayer(player, snapshot);
    return settleFail(['player_restore_failed']);
  }
  return { ok: true, settled: true, rejected: [], grant };
}

/* ---------------- ★ T-133：委托"分量"的唯一判据（关系后果按它分档） ---------------- */

/** minor 的那条线：`TRIVIAL` 且没动过手 ⇒ 举手之劳 */
export const MINOR_QUEST_THREAT_TIER = 'TRIVIAL';

/**
 * ★ **这桩委托的分量**（纯函数；判据全是委托自己的结构化字段，不解析任何文案）。
 *
 * ```
 * 目标里有 `defeat`（真动了手）        ⇒ major   ← 哪怕 threatTier 写的是 TRIVIAL（动手就是动手）
 * threatTier !== 'TRIVIAL'（跑远路）  ⇒ major
 * 其余（TRIVIAL 且无战斗）             ⇒ minor   ← 去某处看一眼 / 跟某人说句话
 * ```
 *
 * 用途只有一处：`settleCompletedQuests()` 给 `quest_settled` 事件打上 `questWeight`，
 * 关系规则据此决定"加不加交情"（见 `relations.classify` 的 outcome 分支与 D-161）。
 *
 * 规则模板算出来的效果：`world_threshold` / `faction_changed`（NORMAL）与
 * `incident`（NORMAL + `defeat`）⇒ **加深**；`knowledge_changed` / `relation_band`（TRIVIAL）⇒ **不加深**。
 * AI 支线的威胁档只有 `TRIVIAL` / `NORMAL` ⇒ 它写的委托同样按这条线分（见 D-161 §5）。
 */
export function questWeightOf(q: PlayerQuest): QuestWeight {
  const objs = q?.objectives;
  if (Array.isArray(objs) && objs.some((o) => o.kind === 'defeat')) return 'major';
  return q?.threatTier === MINOR_QUEST_THREAT_TIER ? 'minor' : 'major';
}

/**
 * ★ **一次动作之后的结算扫描**（装配层在 `runAction` 的事务里调用，在 `savePlayer` 之前）。
 *
 * 逐条问三件事：**接下了吗 / 完成了吗 / 发过了吗** —— 三条都为真才兑现，且只在**同一处**兑现。
 * 事件文案是**规则文本**（数值来自静态表，见 `rewardTextOf`），不是 AI 文本。
 */
export function settleCompletedQuests(
  world: WorldState,
  player: Player,
  out: GameEvent[] = []
): SettleOutcome[] {
  const log = player?.flags?.questLog;
  if (!Array.isArray(log) || !log.length) return [];
  const results: SettleOutcome[] = [];
  /* 下标扫描：`settleQuestRewards` 会**替换**数组元素（规范键序），不影响遍历 */
  /* ★ T-096：先给 `defeat` 目标打点（本批里见到"本人击败了这一只"），再逐条结算 */
  markDefeatObjectives(world, player, out);
  markCommissionProgress(world, player, out);
  for (let i = 0; i < log.length; i++) {
    const q = log[i];
    if (!q || q.pledge || q.settledTick !== undefined) continue;
    const r = settleQuestRewards(world, player, q);
    results.push(r);
    if (!r.settled) continue;
    const issuer = npcDefOf(world, q.issuerNpcId)?.name ?? q.issuerNpcId;
    out.push({
      t: 'good',
      text: issuer + '托付的事办妥了。' + rewardTextOf(q.rewardTags),
      loc: player.loc,
      actor: player.id,
      audience: 'self',
      npcId: q.issuerNpcId,
      memo: true,
      ...(q.interaction ? { taskInteraction: q.interaction } : {}),
      outcome: 'quest_settled',  /* ★ T-096：替他办成了 ⇒ 关系规则 help（core 记忆） */
      /* ★ T-133：带上分量 —— 举手之劳只记一笔，真有分量才加深交情（判据见 `questWeightOf`） */
      questWeight: questWeightOf(q)
    });
    settleTaskWorldEffects(world, player, q, out);
  }
  return results;
}

export function markCommissionProgress(world: WorldState, player: Player, events: readonly GameEvent[]): void {
  for (const q of player.flags.questLog ?? []) {
    if (q.pledge) continue;
    const c = q.combination;
    if(isPeerQuest(q) && peerQuestInvalidReason(world,player,q,false))continue;
    if (!c || c.stage === 2 || q.acceptedTick === undefined || q.settledTick !== undefined || q.expiredTick !== undefined ||
        q.closedTick !== undefined || isQuestExpired(world, q)) continue;
    /*
     * ★ **C2-52c：送物 / 取物**。两族共用一条判据 ——「**当面交接** + 手里真有那件东西」，
     * 差别只在**方向**：送物把托付物**交出去**（扣物），取物从对方手里**取来**（得物）。
     *
     * 那件物品由**配方行**（`c.recipeId`）查回：它是规则数据，不是玩家能伪造的输入。
     * 东西卖了 / 丢了 ⇒ 这一步**不推进**（也不扣）—— 宁可卡着让他再找一件，也不发假奖励。
     * ⚠️ 这里**不推事件**：`events` 是只读入参（与另两族同一形状），物品换手是状态变化，
     * 玩家侧由对话与任务进度可见；要留痕得先改签名，那属于另一件事。
     */
    if ((c.family === 'item_delivery' || c.family === 'item_fetch') && c.stage === 0) {
      const item = handoverItemOfRecipe(c.recipeId);
      const met = events.some((e) => e.actor === player.id && !e.presentation
        && e.questTalk?.questId === q.id && e.questTalk.npcId === c.targetId);
      if (item && met && world.npc[c.targetId]?.loc === player.loc) {
        if (c.family === 'item_delivery') {
          // New quests require their own parcel; accepted legacy quests retain the old ordinary-item contract.
          if (c.handoverVersion === 1 ? removeQuestItem(player, item, q.id, 'delivery') : hasItem(player, item, 1) && removeItem(player, item, 1)) {
            c.stage = 1; c.issuerTalks = player.flags.talked[q.issuerNpcId] ?? 0;
          }
        } else {
          if (c.handoverVersion === 1) addQuestItem(player, item, q.id, 'fetch');
          else addItem(player, item, 1);
          c.stage = 1; c.issuerTalks = player.flags.talked[q.issuerNpcId] ?? 0;
        }
      }
      continue;
    }
    /*
     * ★ **C2-52c：野外除害的 stage0 = 本人击杀该种怪**（批内 `beastKey`，客户端伪造不了、也不落库）。
     * 结算后接下面既有的 talk 分支回报（stage1 → 2）—— 回报口径与另两族完全一致，不另造一套。
     */
    if (c.family === 'field_hunt' && c.stage === 0) {
      if (killEnemyKey(events, player.id, c.targetId)) {
        c.stage = 1; c.issuerTalks = player.flags.talked[q.issuerNpcId] ?? 0;
      }
      continue;
    }
    /* ★ C2-52c：护送（会合弱化版）的 stage0 = **到达约定地点**（到了就算；真"跟随"不做） */
    if (c.family === 'escort_meet' && c.stage === 0) {
      if (player.loc === c.targetId && (!c.escort || c.escort.status === 'arrived')) { c.stage = 1; c.issuerTalks = player.flags.talked[q.issuerNpcId] ?? 0; }
      continue;
    }
    if (c.family === 'field_inquiry' && c.stage === 0) {
      if (player.loc === c.targetId && events.some(e => e.actor === player.id && !e.presentation &&
          e.questInvestigation?.questId === q.id && e.questInvestigation.locId === c.targetId)) {
        c.stage = 1; c.issuerTalks = player.flags.talked[q.issuerNpcId] ?? 0;
      }
      continue;
    }
    const id = c.stage === 0 ? c.targetId : q.issuerNpcId;
    const before = c.stage === 0 ? c.targetTalks : c.issuerTalks;
    const count = player.flags.talked[id] ?? 0;
    if (count <= before || !events.some(e => e.actor === player.id && !e.presentation && e.questTalk?.questId === q.id && e.questTalk.npcId === id)) continue;
    if (c.stage === 0) {
      c.stage = 1;
      c.targetTalks = count;
      // A premature talk with the issuer cannot satisfy the future return stage.
      c.issuerTalks = player.flags.talked[q.issuerNpcId] ?? 0;
    } else {
      /* ★ C2-52c：**取物的回报那一步要交出东西** —— 手里没有（卖了 / 丢了）⇒ 不推进，也不扣 */
      if (c.family === 'item_fetch') {
        const item = handoverItemOfRecipe(c.recipeId);
        if (!item || !(c.handoverVersion === 1 ? removeQuestItem(player, item, q.id, 'fetch') : hasItem(player, item, 1) && removeItem(player, item, 1))) continue;
      }
      c.stage = 2;
      c.issuerTalks = count;
    }
  }
}

/**
 * ★ **失效判定**（惰性，写在 `runAction` 的事务里）。
 *
 * ★ **一轮修复（PT-02）后的口径** —— 只收两种"这桩事黄了"：
 *
 * | 情形 | 判据 | 处置 |
 * |---|---|---|
 * | **已接下的到点** | `isQuestExpired`（`acceptedTick` 起算的绝对到期刻 ≤ 现在） | 标 `expiredTick` **并产一条事件**（玩家该知道自己错过了什么） |
 * | ★ **结构上永远做不到**（NPC 离场 / 不在册 / 落脚点非法） | `isQuestAchievable === false` | **立刻**失效，不等到期；同样只在"已接下"时才说一句 |
 *
 * ⚠️ **"从未接下的委托到期"不再是一种情形**（这正是 PT-02 的修法）：
 * 未接下的委托**不计时**。在修复之前它会被静默标成 `expiredTick`，
 * 于是玩家第一次打开「受 托」页看到的就是一片「已过期」——
 * 而那些事他从头到尾没机会应下。现在它作为**一张还摆在案上的邀请**留着，
 * 直到玩家应下（时钟才起走）或它结构上永远做不了。
 *
 * 幂等：已标过的跳过；已结算的跳过（发过奖的任务不会因为时间倒流而失效）。
 */
export function expireQuests(
  world: WorldState,
  player: Player,
  out: GameEvent[] = []
): PlayerQuest[] {
  const log = player?.flags?.questLog;
  if (!Array.isArray(log) || !log.length) return [];
  const expired: PlayerQuest[] = [];
  const tick = worldTickOf(world);
  for (let i = 0; i < log.length; i++) {
    const q = log[i];
    if (!q || q.pledge || q.settledTick !== undefined || q.expiredTick !== undefined) continue;
    if (q.closedTick !== undefined) continue;
    /*
     * ★ T-096：**事件已了结** ⇒ 这条委托"用不着了"（closed），而**不是**过期：
     * 优先级 结算 > 了结 > 超时。别人先解决时，已接下者不被判失约、不扣信任。
     */
    const closedReason = incidentClosedReasonOf(world, player, q);
    if (closedReason !== null) {
      const closedQ = canonicalQuest({ ...q, closedTick: tick, closedReason });
      log[i] = closedQ;
      reclaimQuestItems(player, q.id);
      if (q.acceptedTick !== undefined && closedReason === 'resolved_by_other') {
        const who = npcDefOf(world, q.issuerNpcId)?.name ?? q.issuerNpcId;
        out.push({
          t: 'sys',
          text: who + '托付的那件事，已经被人了结了 —— 用不着你了。',
          loc: player.loc, actor: player.id, audience: 'self',
          npcId: q.issuerNpcId, memo: true, outcome: 'quest_closed'
        });
      }
      continue;
    }
    /* ★ PT-02：判据**统一**走 `isQuestExpired`（唯一时间基准 = 已接下的 `expiresAt`）——
       这里不再自己写一遍 `expiresAt <= tick`，否则"未接下的不计时"会在这一处漏掉，
       两个基准并存正是"到手已过期"能长出来的土壤。 */
    const byTime = isQuestExpired(world, q);
    /* ★ 不可达 ⇒ 立刻失效（`byTime` 那一条保持原样：到点的仍然到点才能收） */
    // A corrupt accepted lock keeps its safe abandon exit until natural timeout.
    const peerInvalid=isPeerQuest(q)?peerQuestInvalidReason(world,player,q,q.acceptedTick===undefined):null;
    if(!byTime && q.acceptedTick!==undefined && peerInvalid && peerInvalid!=='peer_unreachable' && peerInvalid!=='peer_issuer_unavailable')continue;
    if (!byTime && isQuestAchievable(world, q) && !peerInvalid) continue;
    const wasAccepted = q.acceptedTick !== undefined;
    const next = canonicalQuest({ ...q, expiredTick: tick });
    log[i] = next;
    expired.push(next);
    reclaimQuestItems(player, q.id);
    if (!wasAccepted) continue;
    const issuer = npcDefOf(world, next.issuerNpcId)?.name ?? next.issuerNpcId;
    out.push({
      t: 'sys',
      text: issuer + '托付的那件事，时过境迁了。',
      loc: player.loc,
      actor: player.id,
      audience: 'self',
      npcId: next.issuerNpcId,
      memo: true,
      /* ★ T-096：只有"接下后超时"才算失约（let_down）；"结构上做不成"（他离场了等）不是玩家的错 */
      outcome: byTime ? 'quest_lapsed' : 'quest_closed'
    });
  }
  return expired;
}

/**
 * ★ **T-127：失约之后，同一位发布者多久内不再把事托给你**（3 个世界日）。
 *
 * 比 T-122 的"一天至多托一件"（12 刻）长：那条管的是"别刷单"，这条管的是"你让他失望了"。
 * 有期限而不是永久 —— 永久拒绝会把规则模板的委托（例如山林异兽）变成死路。
 */
export const LET_DOWN_GRUDGE_TICKS = 36;

/**
 * ★ **T-127：这名玩家近来有没有放过这位发布者的鸽子** —— 有 ⇒ 返回最近那一条，没有 ⇒ `null`。
 *
 * "放鸽子"= 上面 `expireQuests` 里 `outcome: 'quest_lapsed'` 的那一类（也是 `relations` 扣信任的那一类）：
 *   **接下了**（`acceptedTick`）· **到点了**（`expiresAt <= expiredTick`）· 没结算 · 没了结。
 * "结构上做不成"（他离场了等）不是玩家的错 —— 它的 `expiredTick` 早于 `expiresAt`，不算；
 * 从没接下的邀请也不算（玩家根本没应过）。
 *
 * 判据**只读任务簿**（`MAX_QUEST_LOG` 不驱逐旧任务 ⇒ 失约记录一直在）⇒ 零新状态、重启后天然正确。
 * 世界重置导致刻回退（`tick < expiredTick`）时不算 —— 与 T-122 的冷却同一口径。
 */
export function recentLetDownFrom(world: WorldState, player: Player, issuerNpcId: string): PlayerQuest | null {
  const log = player?.flags?.questLog;
  if (!Array.isArray(log) || !log.length) return null;
  const tick = worldTickOf(world);
  let latest: PlayerQuest | null = null;
  for (const q of log) {
    if (!q || q.issuerNpcId !== issuerNpcId) continue;
    if (q.acceptedTick === undefined || q.expiredTick === undefined || q.expiresAt === undefined) continue;
    if (q.settledTick !== undefined || q.closedTick !== undefined) continue;
    if (q.expiresAt > q.expiredTick) continue;
    if (tick < q.expiredTick || tick - q.expiredTick >= LET_DOWN_GRUDGE_TICKS) continue;
    if (!latest || q.expiredTick > latest.expiredTick!) latest = q;
  }
  return latest;
}

/* ---------------- ★ T-130：他今天已经托过你一件了吗（AI 与规则共用，世界事件不算） ---------------- */

/**
 * ★ **T-130：同一个人，一个世界日之内至多托你一件**（AI 写的与规则发的**都算**）。
 *
 * 病灶（2026-09-28 真人试玩）：T-122 的"一天至多一件"只拦 AI 写的那一条 ——
 * 玄清子刚给了一件 AI 委托，几分钟后又能发一件规则委托（实测 10:28 → 10:33）。
 *
 * 三条口径：
 *   · **世界事件带来的委托不算**（`defeat` + 绑定了事件实例，例如山林异兽）——
 *     那是"出了事才来找你"：既不受这道闸管，**也不占当天的名额**
 *     （否则异兽委托一落地，同一个人当天就再也开不了口）；
 *   · **一个世界日 = `ENTRUST_PER_ISSUER_TICKS` 刻**（12，与 T-122 的滚动窗口同口径）；
 *   · 判据**只读任务簿**（`issuerNpcId` + `createdAtTick`）⇒ 零新状态、重启后天然正确；
 *     世界重置导致刻回退（`tick < createdAtTick`）时不算（与 T-122 / T-127 同口径）。
 */
export const ENTRUST_PER_ISSUER_TICKS = 12;

/** ★ T-130：这是一条**世界事件带来的**委托吗（`defeat` 目标 + 绑定了事件实例） */
export function isIncidentQuest(q: PlayerQuest): boolean {
  const objs = q?.objectives;
  if (!Array.isArray(objs)) return false;
  return objs.some((o) => o.kind === 'defeat' && o.incidentId !== undefined);
}

/** ★ T-130：这位发布者在**这个世界日**已经托过你一件（世界事件的不算）吗 */
export function entrustedRecently(world: WorldState, player: Player, issuerNpcId: string): boolean {
  const log = player?.flags?.questLog;
  if (!Array.isArray(log) || !log.length) return false;
  const tick = worldTickOf(world);
  return log.some((q) => q.issuerNpcId === issuerNpcId
    && !isIncidentQuest(q)
    && typeof q.createdAtTick === 'number'
    && tick >= q.createdAtTick
    && tick - q.createdAtTick < ENTRUST_PER_ISSUER_TICKS);
}
