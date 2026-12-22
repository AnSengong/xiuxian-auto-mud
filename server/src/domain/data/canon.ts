/**
 * Canon Skeleton —— 作者控制的**静态世界骨架** + QuestProposal 的四张闭集白名单
 * （M5-F / T-064）。
 *
 * 依据：`docs/DYNAMIC_WORLD_NPC_INTELLIGENCE_ARCHITECTURE.md` **§21.2**（Canon Skeleton）·
 * **§20**（QuestProposal 校验清单）· `TASKS.yaml` 的 T-064。
 *
 * ============================================================================
 * 一、本文件回答什么（一句话）
 * ============================================================================
 *
 * > **哪些东西是"世界里真的有的"** —— AI 只能在这份清单里挑，不能自己造。
 *
 * 于是"AI 不得创建：不存在的神器 / 不存在的境界 / 未经批准的新地图 /
 * 随便生成的主线事实"（架构 §20 硬约束）在**结构上**写不出来：
 * 提案里的每一个引用都必须在这张表里找得到。
 *
 * ============================================================================
 * 二、两类内容（别混）
 * ============================================================================
 *
 * | 类别 | 是什么 | 谁看它 |
 * |---|---|---|
 * | **闭集白名单** | `QUEST_TYPES` / `OBJECTIVE_KINDS` / `CONSEQUENCE_TAGS` / `REWARD_TAGS` / `THREAT_TIERS` | QuestValidator（T-064）· Progression（T-066） |
 * | **Canon 骨架** | `CORE_FACTS` / `CORE_NPC` / `MAJOR_SECRETS` / `CHAPTERS` / `MILESTONES` / `HOOKS` | QuestValidator · Mainline Hook（T-067） |
 *
 * ⚠️ **两处"闭集只增"纪律**（与 `EVENT_KINDS` / `SEMANTIC_KINDS` / `FACTS` 同一条）：
 * 加一个取值 = 在本文件加一行，**不改任何调用方**；删一个取值必须先想清
 * 存量数据里引用它的那些记录怎么办（见 `data/facts.ts` 文件头的同一段话）。
 *
 * ============================================================================
 * 三、本文件**不**做什么（T-064 的 out_of_scope）
 * ============================================================================
 *
 * - ❌ 不创建任何 Quest（那是 T-065 的 `applyQuestProposal()`）。
 * - ❌ 不实现 Reward Budget / Power Band 的计算（那是 T-066 的 `progression.ts`）——
 *   本文件只给**档位名的闭集**，不给出任何数值。
 * - ❌ 不实现 Mainline Hook 的满足判定（那是 T-067 的 `mainline.ts`）——
 *   本文件只登记 Hook 的 **id / 依赖事实 / 里程碑**，让 Validator 能判"有效与否"。
 * - ❌ 不读 DB、不读 env、不掷骰、不写世界（纯数据 + 纯查询）。
 */
import type { ExitDir } from '../types.ts';
import { FACTS, FACT_IDS, isFactId } from './facts.ts';
import { NPCS } from '../world-data.ts';

/* ============================================================================
 * 一、四张闭集白名单（架构 §20 的 `QuestProposal` 逐字对照）
 * ========================================================================== */

/**
 * `questType` 的闭集（架构 §20 原文：`find / escort / investigate / deliver / persuade / rescue`）。
 *
 * ⚠️ `deliver` 在这里**保留**（它是正式闭集的一员），但它在 **objective 侧**不可完成
 * —— 见 `SUPPORTED_OBJECTIVE_KINDS` 与 D-077：**闭集保留 = 能给出精确的拒绝理由**，
 * 而不是"不认识这个值"。两件事别混。
 */
export const QUEST_TYPES = [
  'find', 'escort', 'investigate', 'deliver', 'persuade', 'rescue'
] as const;
export type QuestType = (typeof QUEST_TYPES)[number];

/**
 * `objectives[].kind` 的**正式闭集**（架构 §20 原文，六个）。
 *
 * ★ 与 `SUPPORTED_OBJECTIVE_KINDS` 的分工（本 TASK 最容易被问的一件事）：
 *
 * | 集合 | 含义 | 谁用 |
 * |---|---|---|
 * | `OBJECTIVE_KINDS` | 正式**声明**的闭集（架构原文） | 判"这个值认不认识" |
 * | `SUPPORTED_OBJECTIVE_KINDS` | **当前 Action 层真的做得到**的子集 | 判"这个值可不可采纳" |
 *
 * 审计结论（T-064 开工前，逐条对照 `ACTION_TYPES` 与动作实现体）：
 *
 * | kind | 当前承载动作 | 可采纳 |
 * |---|---|---|
 * | `talk` | `talk`（已有） | ✅ |
 * | `go` | `move`（已有） | ✅ |
 * | `get` | `buy` / `hunt` / `explore`（已有） | ✅ |
 * | `observe` | `look` / `search`（已有） | ✅ |
 * | `discover` | 事实 / Knowledge 判定（已有：`facts.ts`） | ✅ |
 * | `deliver` | **`ACTION_TYPES` 里没有任何 give / 交物动作** | ❌ |
 *
 * ⇒ 于是"AI 能生成、玩家永远做不了"的任务在结构上写不出来：
 * `deliver` 会被 Validator **确定性拒绝**（`unsupported_objective_kind`），
 * 而**不是为了它顺手加一个 give 动作**（那是独立 TASK，见 D-077）。
 */
export const OBJECTIVE_KINDS = [
  'talk', 'go', 'get', 'observe', 'discover', 'deliver',
  'defeat'   /* ★ T-096：接下之后击败某个事件实例里的那一头（事件型判据，只由结算扫描打点） */
] as const;
export type ObjectiveKind = (typeof OBJECTIVE_KINDS)[number];

/** 当前 Alpha **可采纳**的 objective 闭集（= 每一个都能映射到真实存在的玩家动作或既有判定） */
export const SUPPORTED_OBJECTIVE_KINDS = [
  'talk', 'go', 'get', 'observe', 'discover', 'defeat'
] as const;
export type SupportedObjectiveKind = (typeof SUPPORTED_OBJECTIVE_KINDS)[number];

/**
 * `possibleConsequences` 的闭集 —— **纯叙事后果标签**（不承载数值）。
 *
 * ★ 它**不是**奖励：奖励是 `allowedRewardTags`（走 Budget 与静态表）。
 * 这条边界很重要 —— 混起来会让"叙事很慷慨"被误当成"战力很慷慨"（架构 §22.2）。
 *
 * `direct_conflict` 是**唯一带规则含义**的一条：它声明"这条任务的完成方式包含正面战斗"，
 * 于是 §22.4 的"`OVERWHELMING` 不允许正面战斗"有了**结构化**的判据
 * （QuestValidator 的第 8 项检查读它，不解析任何文案）。
 */
export const CONSEQUENCE_TAGS = [
  'knowledge_gain',   /* 玩家 / NPC 学到东西 */
  'relation_shift',   /* 关系变化 */
  'reputation_gain',  /* 名声 */
  'world_var_shift',  /* 世界变量变化 */
  'npc_attention',    /* 某个 NPC 开始注意你 */
  'mainline_progress',/* 可能推动主线 Hook（T-067 消费） */
  'direct_conflict'   /* ★ 完成方式包含正面战斗（§22.4 的判据） */
] as const;
export type ConsequenceTag = (typeof CONSEQUENCE_TAGS)[number];

/**
 * `allowedRewardTags` 的闭集 —— **奖励标签**（架构 §20 + §22.3）。
 *
 * ★ 它是"奖励类别"，**不是**自由文本、也不是数值：具体给多少由
 * `domain/data/rewards.ts` 的**静态奖励表**（T-066）说了算，AI 一个字都改不了。
 *
 * ⚠️ **本文件是这张闭集的唯一来源**：T-066 的奖励表以它为键，
 * 于是"表外 tag 零产出"在结构上成立（表里根本插不进一个表外键）。
 */
export const REWARD_TAGS = [
  'cult_minor',       /* 修为（小） */
  'cult_major',       /* 修为（大） */
  'stones_minor',     /* 灵石（小） */
  'stones_major',     /* 灵石（大） */
  'item_common',      /* 寻常器物 */
  'item_fine',        /* 上等器物 */
  'knowledge_note',   /* 只给见闻（叙事类） */
  'relation_warmth',  /* 只给人情（叙事类） */
  'reputation_rise'   /* 只给名声（叙事类） */
] as const;
export type RewardTag = (typeof REWARD_TAGS)[number];

/**
 * `threatTier` 的闭集 = **Power Band 四档**（架构 §20 字段 + §22.4 表格）。
 *
 * ⚠️ 命名与数值**都不在这里**：本文件只给档位名的闭集，给多少由 T-066 定。
 * 这样"四档"这件事只有一个名字来源，`progression.ts` 不再抄第二份。
 */
export const THREAT_TIERS = ['TRIVIAL', 'NORMAL', 'DANGEROUS', 'OVERWHELMING'] as const;
export type ThreatTier = (typeof THREAT_TIERS)[number];

/** 闭集判定（**唯一实现**，调用方不要自己写 `includes`） */
function inSet<T extends string>(set: readonly T[], v: unknown): v is T {
  return typeof v === 'string' && (set as readonly string[]).includes(v);
}

export function isQuestType(v: unknown): v is QuestType {
  return inSet(QUEST_TYPES, v);
}
export function isObjectiveKind(v: unknown): v is ObjectiveKind {
  return inSet(OBJECTIVE_KINDS, v);
}
export function isSupportedObjectiveKind(v: unknown): v is SupportedObjectiveKind {
  return inSet(SUPPORTED_OBJECTIVE_KINDS, v);
}
export function isConsequenceTag(v: unknown): v is ConsequenceTag {
  return inSet(CONSEQUENCE_TAGS, v);
}
export function isRewardTag(v: unknown): v is RewardTag {
  return inSet(REWARD_TAGS, v);
}
export function isThreatTier(v: unknown): v is ThreatTier {
  return inSet(THREAT_TIERS, v);
}

/* ============================================================================
 * 二、Canon 骨架（架构 §21.2）
 *
 * ⚠️ 这六张表**全部只登记"世界里真的有的东西"**，一个字节的内容都不新造：
 * 事实来自 `data/facts.ts` 的登记表、人物来自 `world-data.ts` 的固定卡司。
 * ========================================================================== */

/**
 * **关键事实** —— 主线 / Hook 依赖的那几条。
 *
 * ★ 它**不是** `FACT_IDS` 的别名：登记表里有"派生用的辅助事实"（如
 * `qingyun_anomaly_high`），而 CORE 只收"主线因果线真正压在上面的那几条"。
 * 两者的关系由 `canonSelfCheck()` 保证（CORE ⊆ 登记表）。
 */
export const CORE_FACTS: readonly string[] = [
  'qingyun_sect_exists',
  'cultivation_exists',
  'blackwind_fort_exists',
  'supply_line_exposed',
  'bandit_leader_fallen'
];

/** **关键人物** —— 固定卡司里承担因果线的那几位（必须真的在 `NPCS` 里） */
export const CORE_NPC: readonly string[] = [
  'limubai', 'wangzhanggui', 'xuanqingzi', 'zhoudatyan', 'zhaotieshan', 'chenyaoshi'
];

/**
 * **秘密** —— `visibility: 'secret'` 的事实（架构 §21.2 `MAJOR_SECRETS`）。
 *
 * ★ **从登记表派生，不手抄**：手抄一份迟早与 `data/facts.ts` 漂移，
 * 而"哪几条是秘密"的权威只能是登记表本身（`FactVisibility`）。
 * 派生结果是确定的（`FACT_IDS` 已排序），因此它的字节是稳定的。
 */
export const MAJOR_SECRETS: readonly string[] = FACT_IDS
  .filter((id) => FACTS[id]?.visibility === 'secret');

/**
 * **章节骨架** —— 与 `questline.ts` 的状态机一一对应（架构 §21.4：那是第一章的实现）。
 *
 * ★ **M7-05：从六级扩到十一级**（规格 §1.3）。仍然**一级一条、顺序即契约**，
 * CANON_SUMMARY.chapters沿用此legacy词表；它不表示全游戏故事章号。
 */
export const CHAPTERS: readonly string[] = [
  'chapter_1_rumor',    /* 酒肆传闻 */
  'chapter_2_guide',    /* 有人指路 */
  'chapter_3_forest',   /* 山林痕迹 */
  'chapter_4_ambush',   /* 商队遇袭 */
  'chapter_5_art',      /* 得功法 */
  'chapter_6_qi',       /* 炼气 */
  'chapter_7_recruit',  /* 山门有名册（M7-05） */
  'chapter_8_climb',    /* 登山入门（M7-05） */
  'chapter_9_trial',    /* 试炼（M7-05） */
  'chapter_10_heart',   /* 问心（M7-05） */
  'chapter_11_entry'    /* 入宗（M7-05） */
];

/** C2-09c: preserve legacy IDs/save data while making chapter vs stage explicit. */
export const FIRST_CHAPTER_STAGES = Object.freeze(CHAPTERS.map((legacyId, i) =>
  Object.freeze({ legacyId, storyChapter: 1 as const, line: 'qiuxian' as const, stage: i + 1 })));
export function chapterStageIdentity(legacyId: string) {
  return FIRST_CHAPTER_STAGES.find(x => x.legacyId === legacyId);
}

/**
 * **里程碑** —— Hook 满足后推进到的那几格（T-067 消费；本表只登记）。
 *
 * ★ **M7-05 追加两条**，但它们**没有 Hook 指向**（第 7~11 级不开 Hook 入口，
 * `STAGE_HOOKS` 不变、`MAX_HOOK_REACHABLE_STAGE` 维持 4）——
 * 登记理由是**这两格真的会发生**（试炼成 / 入宗），而"里程碑表里查不到"会让
 * 将来做第二章的人以为这两件事不存在。
 *
 * ⚠️ 副作用（如实登记）：`quest_proposal` 用它当候选词表 ⇒ 候选集大了两格。
 * 可接受：AI 支线的**实际**允许集由 M7-07 的白名单再收一次（规格 §8.2）。
 */
export const MILESTONES: readonly string[] = [
  'milestone_limubai_waits',   /* 知道那位青衣客在等人 */
  'milestone_learn_art',       /* 走上修行这条路 */
  'milestone_enter_qi',        /* 入炼气 */
  'milestone_blackwind_supply',/* 摸到黑风寨的补给线 */
  'milestone_sect_trial',      /* 过了宗门试炼（M7-05 登记） */
  'milestone_sect_entry'       /* 正式入宗（M7-05 登记） */
];

/**
 * 一条 **Mainline Hook 的 Canon 登记**（架构 §21.3 的最小登记面）。
 *
 * ⚠️ **完整的 `MainlineHook` 契约归 T-067 的 `mainline.ts`** —— 那里还要有
 * `minConfidence` 判据与"玩家 Knowledge 怎么落"的实现。本 TASK 只登记
 * **Validator 判"这条 Hook 有效吗"所需的三件事**：id、依赖事实、推进到哪。
 * ⇒ 于是 T-064 不预支 T-067 的设计，也不会让 T-067 回头改本文件（它只读）。
 */
export interface CanonHook {
  /** Hook 的稳定 id（`proposal.mainlineHooks` 引用它） */
  hookId: string;
  /** 满足方式：玩家**知道**这个事实（架构 §21.3 的 `requires.factId`） */
  requiresFactId: string;
  /** 满足后推进到的里程碑（`MILESTONES` 闭集内） */
  advancesMilestone: string;
  /** 是否允许由随机 Quest 演化为 Bridge Quest（架构 §21.5；**命中率上限归 T-068**） */
  bridgeable: boolean;
}

export const HOOKS: readonly CanonHook[] = [
  {
    hookId: 'hook_limubai_waits',
    requiresFactId: 'limubai_departed',
    advancesMilestone: 'milestone_limubai_waits',
    bridgeable: true
  },
  {
    hookId: 'hook_cultivation_path',
    requiresFactId: 'cultivation_exists',
    advancesMilestone: 'milestone_learn_art',
    bridgeable: false
  },
  {
    hookId: 'hook_blackwind_fort',
    requiresFactId: 'blackwind_fort_exists',
    advancesMilestone: 'milestone_blackwind_supply',
    bridgeable: true
  },
  {
    hookId: 'hook_supply_line',
    requiresFactId: 'supply_line_exposed',
    advancesMilestone: 'milestone_blackwind_supply',
    bridgeable: true
  }
];

/**
 * Hook id 的**稳定闭集**（排序后）。
 *
 * ★ 排序不是装饰：本仓库的确定性红线是"结果不得依赖 `Object.keys` / 数组的书写顺序"
 * （T-073 / T-048 / T-050 各踩过一次）。`HOOKS` 是人手维护的表，书写顺序随时可能被调整。
 */
export const HOOK_IDS: readonly string[] = HOOKS.map((h) => h.hookId).slice().sort();

export function canonHook(hookId: string): CanonHook | undefined {
  return HOOKS.find((h) => h.hookId === hookId);
}

export function isHookId(v: unknown): v is string {
  return typeof v === 'string' && HOOK_IDS.includes(v);
}

/** 这条事实在不在 **CORE_FACTS** 里（`evaluateFact` 的登记面比它宽，别混） */
export function isCoreFactId(v: unknown): v is string {
  return typeof v === 'string' && CORE_FACTS.includes(v);
}

/**
 * ★ **Canon 自洽检查**（纯函数，返回违规清单；空数组 = 自洽）。
 *
 * 为什么要有它：本文件的六张表**互相引用**（Hook → 事实 → 登记表；Hook → 里程碑）。
 * 手改一行写错一个 id，症状会晚到很晚才出现（某条合法提案被莫名拒绝）。
 * 于是把"这份骨架自洽吗"变成一个**可断言的纯函数** —— 测试直接断言它返回空。
 *
 * ⚠️ 它**只读**，不改任何表：本文件**不许在模块顶层抛异常**
 * （AGENTS §八：顶层抛异常会让 import 阶段断掉整批测试输出）。
 */
export function canonSelfCheck(): string[] {
  const bad: string[] = [];
  const dup = (label: string, list: readonly string[]): void => {
    const seen = new Set<string>();
    for (const x of list) {
      if (seen.has(x)) bad.push(label + ' 重复取值: ' + x);
      seen.add(x);
    }
  };

  dup('CORE_FACTS', CORE_FACTS);
  dup('CORE_NPC', CORE_NPC);
  dup('CHAPTERS', CHAPTERS);
  dup('FIRST_CHAPTER_STAGES', FIRST_CHAPTER_STAGES.map(x => [x.storyChapter, x.line, x.stage].join(':')));
  if (FIRST_CHAPTER_STAGES.length !== CHAPTERS.length || FIRST_CHAPTER_STAGES.some((x,i) => x.legacyId !== CHAPTERS[i] || x.stage !== i + 1)) bad.push('FIRST_CHAPTER_STAGES legacy映射不一致');
  dup('MILESTONES', MILESTONES);
  dup('HOOK_IDS', HOOK_IDS);
  dup('QUEST_TYPES', QUEST_TYPES);
  dup('OBJECTIVE_KINDS', OBJECTIVE_KINDS);
  dup('SUPPORTED_OBJECTIVE_KINDS', SUPPORTED_OBJECTIVE_KINDS);
  dup('CONSEQUENCE_TAGS', CONSEQUENCE_TAGS);
  dup('REWARD_TAGS', REWARD_TAGS);
  dup('THREAT_TIERS', THREAT_TIERS);

  for (const id of CORE_FACTS) {
    if (!isFactId(id)) bad.push('CORE_FACTS 引用了未登记的事实: ' + id);
  }
  for (const id of MAJOR_SECRETS) {
    if (FACTS[id]?.visibility !== 'secret') bad.push('MAJOR_SECRETS 里有非秘密: ' + id);
  }
  for (const id of CORE_NPC) {
    if (!Object.prototype.hasOwnProperty.call(NPCS, id)) bad.push('CORE_NPC 引用了不存在的 NPC: ' + id);
  }
  for (const k of SUPPORTED_OBJECTIVE_KINDS) {
    if (!OBJECTIVE_KINDS.includes(k)) bad.push('SUPPORTED_OBJECTIVE_KINDS 不在正式闭集内: ' + k);
  }
  for (const h of HOOKS) {
    if (!isFactId(h.requiresFactId)) bad.push('Hook 引用了未登记的事实: ' + h.hookId + ' -> ' + h.requiresFactId);
    if (!MILESTONES.includes(h.advancesMilestone)) {
      bad.push('Hook 推进到未登记的里程碑: ' + h.hookId + ' -> ' + h.advancesMilestone);
    }
  }

  return bad;
}

/* ============================================================================
 * 三、地点图（Canon 的一部分：可达性判据的输入）
 * ========================================================================== */

/**
 * 可达性判据能接受的最小图契约。
 *
 * ★ 为什么单独立一个（而不直接收 `LocationDef`）：QuestValidator 是**纯函数**，
 * 而"地点不可达"这条检查在当前 9 个地点上**永远不成立**（它们两两强连通）。
 * 于是给它留一个**可注入的图**：测试能构造一座孤岛来证明这条检查真的会红，
 * 而不是靠"改一次静态地图"去碰运气。缺省永远是静态 `LOCATIONS`。
 */
export interface CanonGraphNode {
  exits: Partial<Record<ExitDir, string>>;
}
export type CanonGraph = Readonly<Record<string, CanonGraphNode>>;

/** 出边方向的**稳定顺序**（BFS 的访问顺序必须是确定的，不许依赖对象键顺序） */
export const EXIT_ORDER: readonly ExitDir[] = ['n', 'e', 's', 'w'];
