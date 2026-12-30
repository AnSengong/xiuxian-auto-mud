/**
 * AI Context 的**只读视图**（M5-A / T-042）—— 把 D-040 的冲突 C4 从"约定"变成"结构"。
 *
 * ## 它修的是什么
 *
 * 修之前：`domain/ai.ts` 的 `AiContext` **整个对象**在手，里面含完整的 `Player`。
 * 今天之所以没泄漏，只是因为 `game/ai-provider.ts` **手工挑了 5 个字段**才发出去 ——
 * 那是**约定，不是结构**：谁往请求体里加一行 `player: ctx.player`，
 * 整套玩家状态（含 `token`）就一次性上网，**而且不会有任何测试变红**。
 *
 * 修之后：**能到达 Provider 的只有本文件里的这些类型**，它们：
 *   1. **只读**（`Readonly` + `Object.freeze`），且都是**原始值**，没有任何可变引用；
 *   2. **不含** `token` / `secret` / `Repo` / `flags` 等内部字段；
 *   3. **按 kind 分开**（`DialogueView` / `NarrativeView`），
 *      而不是一个"万能大 Context" —— 万能 Context 迟早会被塞满，那正是 C4 复发的方式。
 *
 * ## 与「只给当前用途真正需要的字段」的关系
 *
 * 明确**不**放进视图的东西（用户点名要求，逐条对应）：
 *   · ❌ 全量 inventory（`items` / `equip`）—— 润色一句台词不需要知道背包
 *   · ❌ 全量 quest history（`quests`）
 *   · ❌ 全量 chat history —— 短程会话由 M5-C 的独立滑窗提供，不从这里过
 *   · ❌ 全量 world state（`WorldState` 一个字段都不进）
 *   · ❌ 其他 NPC 的私有 Knowledge（M5-C 起才有，且按 NPC 自身权限装配）
 *   · ❌ `token` · `flags`（含 `limuSecret` 这类内部标志）· `visited` · `hp` / `mp` / `atk` / `stones`
 *
 * ## 为什么 kind 与 view 必须**配对**
 *
 * `AgentView` 是**判别联合**，每个成员自带 `kind` 字面量。
 * `game/ai-gateway.ts` 会在发请求前校验 `view.kind === req.kind` ——
 * 于是"拿台词视图去发叙述请求"这种串台在运行期也发不出去。
 *
 * ## 新增 kind 时的规矩
 *
 * 想让一个新的 kind 真的能拿到上下文，必须：
 *   ① 在 `AgentViewRegistry` 里给它加一个**明确的**视图类型；
 *   ② 把它从 `VIEW_UNIMPLEMENTED_KINDS` 里移除。
 * 两处都有断言盯着（`tests/ai-view.test.ts`）—— **新增 kind 必须显式登记**这条纪律，
 * 在"上下文"这一侧同样成立。
 */
import type { EventAudience, NpcKnowledgeView } from './types.ts';
import type { Player } from './types.ts';
import { REALMS } from './world-data.ts';
import { playerStageName } from './cultivation/player-stage.ts';

/* ================= 玩家视图 ================= */

/**
 * 玩家在 AI 上下文里的**最小**投影。
 *
 * 字段取法的理由（不是"看起来该有"）：
 *   · `id` / `name` —— 说话对象是谁，台词要称呼得上；
 *   · `realm` / `realmName` —— 境界决定语气与"他该不该懂"（M5-C 的理解能力也会用它）；
 *   · `root` —— 灵根（规则文本库 `RULES.cultivate` 已经在用它做措辞分支）；
 *   · `loc` —— 地点（叙述要说得像这个地方）。
 *
 * ⚠️ 这里**没有** `token`。这不是疏忽：`PlayerView` 是唯一能进 Provider 的玩家形状，
 * 把 token 放进来，铁律 4（Key/凭据不下发）就会从"客户端"漏成"模型侧"。
 */
export interface PlayerView {
  readonly id: string;
  readonly name: string;
  readonly realm: number;
  readonly realmName: string;
  readonly root: string;
  readonly loc: string;
}

/** 允许出现在 `PlayerView` 里的键的**权威清单**（测试据此扫描，防止有人悄悄加字段） */
export const PLAYER_VIEW_KEYS = ['id', 'name', 'realm', 'realmName', 'root', 'loc'] as const;

/**
 * 把 `Player` 投影成只读视图。
 *
 * 两个刻意的做法：
 *   · **逐个字段手写**，不用 `{...p}` 或 `pick` —— 展开写法在 `Player` 加字段时会
 *     **静默**把新字段带出去（正是 C4 的复发路径）。手写则新字段必须显式来加。
 *   · `Object.freeze` —— 视图一旦产出就不可改。它不是活引用，
 *     下游就算误改也改不到世界状态（"不允许通过 AI Context 获得修改世界状态的能力"）。
 */
export function playerViewOf(p: Player): PlayerView {
  return Object.freeze({
    id: p.id,
    name: p.name,
    realm: p.realm,
    realmName: p.cultivation ? playerStageName(p) : REALMS[p.realm] ?? '凡人',
    root: p.root,
    loc: p.loc
  });
}

/* ================= NPC 视图 ================= */

export interface NpcView {
  readonly id: string;
  readonly name: string;
  /** tier 决定"能不能走远端"与"该用什么语气"；它不是秘密，但也不是随便给的 */
  readonly tier: number;
}

export const NPC_VIEW_KEYS = ['id', 'name', 'tier'] as const;

export function npcViewOf(def: { key: string; name: string; tier: number }): NpcView {
  return Object.freeze({ id: def.key, name: def.name, tier: def.tier as number });
}

/* ================= 按 kind 的视图 ================= */

/**
 * NPC 台词润色 / 生成（kind: `npc_dialogue`）。
 * 需要：规则台词底稿 + 说话人 + （可选）听话的人。
 */
export interface DialogueView {
  readonly kind: 'npc_dialogue';
  /** 规则文本底稿：AI **只能改写措辞，不能新增事实**（铁律 3） */
  readonly ruleText: string;
  readonly npc: NpcView;
  readonly player?: PlayerView;
  readonly loc?: string;
}

/**
 * 事件叙述润色（kind: `event_polish`）。
 * 需要：规则文本底稿 + 这条事实的可见范围 + 地点。
 * ⚠️ **不含**任何玩家/NPC 私有状态 —— 叙述世界事实不需要知道谁身上有几块灵石。
 */
export interface NarrativeView {
  readonly kind: 'event_polish';
  readonly ruleText: string;
  readonly audience: EventAudience;
  readonly loc?: string;
}

/**
 * ★ **核心 NPC 认知（kind: `cognition`）** —— M5-E / T-062 落地。
 *
 * 它是 `VIEW_UNIMPLEMENTED_KINDS` 里 `cognition` 那一项的**正式落地**（架构 §15.4 / §16）：
 * 只读、按 kind 分开，且**只给这一个 NPC 自己确实拥有的东西**。
 *
 * ## 明确**不**放进来的（用户 T-062 口径 §6 的红线，逐条对应）
 *
 *   · ❌ 完整 `WorldState`（一个字段都不进）
 *   · ❌ 其他 NPC 的 `knowledge` / `memory` / `relation`（只给自己的）
 *   · ❌ 全体玩家数据 —— 连 `PlayerView` 都不出现在本类型里：
 *        "他现在想做什么"是**世界**层面的事，不是为某个玩家服务的动作
 *   · ❌ 全局 Quest / 世界真相表 / DB dump
 *   · ❌ `FactRegistry` / `evaluateFact()` —— 那是**上帝视角**（见 `NpcKnowledgeView` 的说明）
 *
 * ## 三处刻意的设计
 *
 * 1. **`knownFacts` 只收 `NpcKnowledgeView[]`** —— `types.ts` 早就把这条路写死了：
 *    "未来的 `CognitionView` / `quest_proposal` 上下文**只许**拿这个"。
 *    本类型照办，于是"AI 拿到整个世界的事实表"在**类型上**写不出来。
 * 2. **`allowedIntents` / `allowedLocations` 是闭集**：把对端能选的**动作**与**落点**
 *    先收窄 —— 与"`intentType` 是闭集"（T-060）是同一条纪律。
 *    `allowedIntents` 只列**今天真的执行得了**的类型（由 T-061 的执行器表 `hasIntentExecutor`
 *    在**装配侧**推导），所以"AI 挑了一个闸门必然拒绝的类型"这件事也是**结构上**不可能。
 * 3. **`ruleText` 在认知上是「任务载荷」**：由 `cognition-runner` 用**上面这些白名单字段**
 *    确定性装配（见 `renderCognitionPayload`）。保留这个名字是为了**不改
 *    `game/ai-provider.ts` 的 `bodyOf` 既有请求契约** —— 那个文件不在本 TASK 的
 *    `files_owned` 里，扩它的请求形状等于改与对端的契约（登记在 D-075）。
 */
export interface CognitionView {
  readonly kind: 'cognition';
  /** 任务载荷（**由白名单字段确定性装配**；绝不含世界全量数据） */
  readonly ruleText: string;
  readonly npc: NpcView;
  /** 这个 NPC **此刻**所在地（认知的"立足点"） */
  readonly loc: string;
  /** 触发这次认知的机会条件（闭集，来自 `domain/cognition.ts` 的 `COGNITION_CONDITIONS`） */
  readonly condition: string;
  /** 真实原因事件 id（可追溯；指不回去就不发） */
  readonly relatedEventId: number;
  /** ★ **他自己**当前的知识（只读；`NpcKnowledgeView` 是唯一允许的来源） */
  readonly knownFacts: readonly NpcKnowledgeView[];
  /** ★ T-091：**他自己的**经历记忆（分 core / episodic，有界、确定性排序） */
  readonly memory: readonly MemoryView[];
  /** ★ T-091：**他对本次机会 actor 的那一条**关系（多维向量 + 档位；不含 playerId） */
  readonly relationship: readonly RelationView[];
  /** ★ T-091：**他自己**的人格投影（唯一来源 `personalityOf`；不含诊断版本号） */
  readonly personality: PersonalityView | null;
  /** 允许的 `intentType` 闭集（= `NPC_INTENT_TYPES` ∩「今天有执行器」的那些） */
  readonly allowedIntents: readonly string[];
  /** 允许的目标地点（闭集：本人所在地 + 一跳邻居，升序） */
  readonly allowedLocations: readonly string[];
}

/* ---- 认知视图的三个子视图（T-091 / F-3）—— 四者**分字段**，绝不合成一个自由文本 blob ---- */

/**
 * **人格投影**（T-091）。唯一来源 `personalityOf()`（快照 → 作者 → seed）。
 * ⚠️ 不带 `generatorVersion`（诊断字段，对端不需要）；数组一律拷贝 + 冻结。
 */
export interface PersonalityView {
  readonly traits: readonly string[];
  readonly values: readonly string[];
  readonly tendencies: readonly string[];
  readonly temperament: string;
  readonly speechStyle: string;
  readonly coreDrives: readonly string[];
  readonly coreFears: readonly string[];
}
export const PERSONALITY_VIEW_KEYS = [
  'traits', 'values', 'tendencies', 'temperament', 'speechStyle', 'coreDrives', 'coreFears'
] as const;

/**
 * **一条记忆投影**（T-091）。⚠️ **不含** `about`（那是玩家 id —— 玩家私有标识不进视图）与 `eventId`。
 * `layer` = `'core' | 'episodic'`（本模块只搬运，不改写）。
 */
export interface MemoryView {
  readonly layer: string;
  readonly what: string;
  readonly tick: number;
}
export const MEMORY_VIEW_KEYS = ['layer', 'what', 'tick'] as const;

/**
 * **关系投影**（T-091）—— 他对本次机会 actor 的那一条。
 * 保留 `RelationVec` 的**多维结构**（不退化成单值好感度）；**不含** playerId（只给档位 + 各轴）。
 */
export interface RelationView {
  readonly band: string;
  readonly familiarity: number;
  readonly trust: number;
  readonly affinity: number;
  readonly score: number;
}
export const RELATION_VIEW_KEYS = ['band', 'familiarity', 'trust', 'affinity', 'score'] as const;

/** `CognitionView` 的键白名单（测试据此扫描，防止有人悄悄加字段） */
export const COGNITION_VIEW_KEYS = [
  'kind', 'ruleText', 'npc', 'loc', 'condition', 'relatedEventId',
  'knownFacts', 'memory', 'relationship', 'personality', 'allowedIntents', 'allowedLocations'
] as const;

/**
 * ★ **NPC 自由应答（kind: `npc_reply`）** —— M5-F / T-081 落地。
 *
 * ## 它与 `DialogueView` 的区别（两个 kind 不能合并）
 *
 * | | `npc_dialogue` | `npc_reply`（本类型） |
 * |---|---|---|
 * | 语义 | **润色**一句已经存在的规则台词 | **回答**玩家刚说的话 |
 * | 输入 | 底稿 `ruleText`（AI 只许改措辞） | 任务载荷（玩家原话 + 最近几轮 + 他自己的知识） |
 * | 用法 | `presenter.polishBatch`（落库后回写同一行） | `dialogue-runner`（带外，作为后续展示补进） |
 *
 * 合并成一个 kind 会让 system prompt 分裂（"润色"与"应答"是两条指令），
 * 那是最难查的一类漂移 —— 所以**显式登记一个新 kind**（AI_KINDS 有摩擦是刻意的）。
 *
 * ## 它带来的仍是白名单
 *
 * `ruleText` 由 `game/dialogue-context.ts` 的 `renderDialoguePayload()` **确定性装配**：
 * NPC 身份 / 立足点 / 玩家原话 / 规则兜底台词 / **最近 N 轮（有上界）** / 他自己的知识（有上界）。
 * 没有 `WorldState`、没有别人的知识、没有玩家背包与 token。
 */
export interface ReplyView {
  readonly kind: 'npc_reply';
  /** 任务载荷（**由白名单字段确定性装配**；绝不含世界全量数据） */
  readonly ruleText: string;
  readonly npc: NpcView;
  readonly player?: PlayerView;
  readonly loc?: string;
}

/** `ReplyView` 的键白名单（测试据此扫描，防止有人悄悄加字段） */
export const REPLY_VIEW_KEYS = ['kind', 'ruleText', 'npc', 'player', 'loc'] as const;

/**
 * ★ **普通 NPC 的轻量闲聊（kind: `npc_ambient_chat`）** —— T-087 落地。
 *
 * ## 它为什么不复用 `ReplyView`
 *
 * | | `npc_reply`（T-081） | `npc_ambient_chat`（本类型） |
 * |---|---|---|
 * | 谁 | tier2 重要 NPC | **显式名单**里的 tier0/1 普通 NPC |
 * | 上界 | 4 轮 / 6 条知识 / 200 字 | **2 轮历史** / 2 条知识 / 60 字 |
 * | 时限 | 6s | 4s（更短的"等不到就算了"） |
 * | 关闭 thinking | 否 | **是**（`reasoning:'off'`，实测 3.94s→1.15s） |
 *
 * 两者**字段形状几乎一样**，但语义与预算都不同 —— 合并不是"省一个类型"，
 * 而是把两套上界压成一套，那正是"将来调这个必然影响那个"的来源。
 * `AI_KINDS` 的显式登记（有一条断言盯着"每个 kind 要么有视图、要么在未实现清单里"）
 * 是这条纪律的执行点。
 *
 * ## 它带来的仍是白名单
 *
 * `ruleText` 由 `game/ambient-context.renderAmbientPayload()` **确定性装配**：
 * NPC 身份 / 立足点 / 玩家原话 / 规则兜底台词 / **最近 2 轮（有上界）** / 他自己的知识（≤ 2 条）
 * / 本轮轮次与总轮数。没有 `WorldState`、没有别人的知识、没有玩家背包与 token。
 *
 * ⚠️ **没有** `allowedIntents` / `allowedLocations`：Ambient Chat 不是决策，
 * "AI 决定 NPC 移动"在类型上就写不出来（D-098 §4）。
 */
export interface AmbientChatView {
  readonly kind: 'npc_ambient_chat';
  /** 任务载荷（**由白名单字段确定性装配**；绝不含世界全量数据） */
  readonly ruleText: string;
  readonly npc: NpcView;
  readonly player?: PlayerView;
  readonly loc?: string;
}

/** `AmbientChatView` 的键白名单（测试据此扫描，防止有人悄悄加字段） */
export const AMBIENT_CHAT_VIEW_KEYS = ['kind', 'ruleText', 'npc', 'player', 'loc'] as const;

/**
 * ★ **任务提案（kind: `quest_proposal`）** —— M7-07 落地。
 *
 * 它是 `VIEW_UNIMPLEMENTED_KINDS` 里 `quest_proposal` 那一项的**正式落地**：
 * 只读、按 kind 分开，而且与 `CognitionView` 最大的不同是 ——
 * **它下发的不只是上下文，而是一份"可选项的枚举"**。
 *
 * ## 为什么候选集合必须在视图里（而不是写在提示词里）
 *
 * "只在白名单里选"如果只写在提示词里，那就是**靠模型自觉**：它照样会把
 * `itemKey: '筑基丹'` 编出来，而校验只能事后拒绝 —— 拒得掉，但那不是"收窄"，
 * 是"打地鼠"。把候选集合放进视图之后，越界的选择变成**一次可被断言的输入违约**：
 * `sidequest-context` 拿 candidates 逐项核对，不在集合里就是一票否决，且给出理由。
 *
 * ## 它**没有**什么
 *
 * 没有 `WorldState`、没有 FactRegistry、没有别人的知识、没有玩家背包与 token ——
 * 与 `ReplyView` / `AmbientChatView` 同一条纪律（`types.ts` 早把这条路写死了）。
 */
export interface QuestProposalView {
  readonly kind: 'quest_proposal';
  /** 任务载荷（**由白名单字段确定性装配**；绝不含世界全量数据） */
  readonly ruleText: string;
  readonly npc: NpcView;
  readonly player?: PlayerView;
  readonly loc?: string;
  /** ★ **候选集合**：模型只能从这里挑；挑了集合外的，校验当场拒并给理由 */
  readonly candidates: {
    readonly issuerNpcId: string;
    /** 允许的目标类型（闭集，来自 `QUEST_OBJECTIVE_KINDS`） */
    readonly objectiveKinds: readonly string[];
    readonly locations: readonly string[];
    readonly enemyKeys: readonly string[];
    readonly itemKeys: readonly string[];
    /** 允许的奖励标签（**已砍掉全部 `cult_*`**） */
    readonly rewardTags: readonly string[];
    readonly threatTiers: readonly string[];
    readonly maxObjectives: number;
    readonly maxTextLen: number;
  };
  /** 输出契约：顶层键的**闭集**（多一个键就算形状违约） */
  readonly outputKeys: readonly string[];
}

/** `QuestProposalView` 的键白名单（测试据此扫描，防止有人悄悄加字段） */
export const QUEST_PROPOSAL_VIEW_KEYS = [
  'kind', 'ruleText', 'npc', 'player', 'loc', 'candidates', 'outputKeys'
] as const;

/**
 * ★ **NPC ↔ NPC 的社会场景对白（kind: `social_scene`）** —— SOC / T-157 落地。
 *
 * ## 它为什么不复用 `AmbientChatView`
 *
 * | | `npc_ambient_chat` | `social_scene`（本类型） |
 * |---|---|---|
 * | 谁在说 | **一个** NPC 对**玩家**说 | **两个** NPC 之间说 |
 * | 输出 | 一句话（`text`） | **2~4 句结构化 lines**（`{speaker,text}`） |
 * | 触发 | 玩家开口 | 玩家**进门看见**一场正在发生的戏 |
 * | 落点 | 展示通道（一条） | 展示通道（多句，且**至多生成一次/场景**） |
 *
 * ## 白名单（仍然是白名单）
 *
 * `ruleText` 由 `game/social-scene-context.renderSocialScenePayload()` 确定性装配：
 * 场景类别 / 话题 / **来源事件原文（唯一事实）** / 两位在场者的身份与口吻 /
 * **各自能被听到的 ≤1 条知识** / 输出契约 / 规则兜底台词。
 * 没有 `WorldState`、没有别人的知识（查看者是**看戏的玩家** —— 与 T-092 的隐私读口同一条），
 * 没有玩家背包与 token。
 */
export interface SocialSceneView {
  readonly kind: 'social_scene';
  /** 任务载荷（**由白名单字段确定性装配**） */
  readonly ruleText: string;
  /** 主说话人（两位里 id 较小的那位；载荷里两人都在） */
  readonly npc: NpcView;
  /** 看戏的玩家（隐私读口的查看者） */
  readonly player?: PlayerView;
  readonly loc?: string;
}

/** `SocialSceneView` 的键白名单（测试据此扫描，防止有人悄悄加字段） */
export const SOCIAL_SCENE_VIEW_KEYS = ['kind', 'ruleText', 'npc', 'player', 'loc'] as const;

/**
 * ★ **T-191 / D-210：机缘自述（kind: `npc_fortune_tale`）** —— 普通 NPC 讲他自己撞上的那桩机缘。
 *
 * 铁律 8 的**第二个显式例外**（D-207）：每桩机缘至多一次调用，玩家真遇上才生成。
 * `ruleText` 由 `game/fortune-tale-context.renderFortunePayload()` 确定性装配：他是谁、性情与说话方式、
 * 秉性、过往（旧行当 / 身世 / 口头禅）、这桩机缘（种类 / 地点 / 结果 —— **唯一事实**）、规则兜底台词。
 * 没有 `WorldState`、没有知识与记忆、没有玩家背包与 token；也**没有** `allowedIntents`（不是决策）。
 */
export interface FortuneTaleView {
  readonly kind: 'npc_fortune_tale';
  readonly ruleText: string;
  readonly npc: NpcView;
  readonly player?: PlayerView;
  readonly loc?: string;
}

/** `FortuneTaleView` 的键白名单（测试据此扫描，防止有人悄悄加字段） */
export const FORTUNE_TALE_VIEW_KEYS = ['kind', 'ruleText', 'npc', 'player', 'loc'] as const;

/**
 * ★ **T-235 / D-253：会话摘要（kind: `memory_summary`）** —— tier2/3 一场对话结束后，他心里留下的那句印象。
 *
 * 只在后台生成（关思考、10s、同一对玩家×NPC 串行），过三道闸才落库（`game/summary-runner.ts`）。
 * `ruleText` 由 `summary-runner.renderSummaryPayload()` 确定性装配：他是谁 / 地点 / 本场话题措辞（闭集）/
 * 打字次数 / 他细没细说 / **本场对话历史快照（≤12 句，派发那一刻取）** / 规则摘要兜底 / 字数上限。
 * 没有 `WorldState`、没有知识与记忆、没有玩家背包与 token；`player` 只供用量归因（不进请求体）。
 */
export interface MemorySummaryView {
  readonly kind: 'memory_summary';
  readonly ruleText: string;
  readonly npc: NpcView;
  readonly player?: PlayerView;
  readonly loc?: string;
}

/** `MemorySummaryView` 的键白名单（测试据此扫描，防止有人悄悄加字段） */
export const MEMORY_SUMMARY_VIEW_KEYS = ['kind', 'ruleText', 'npc', 'player', 'loc'] as const;

/** 已实现视图的 kind（**新增一个必须显式来这里登记**） */
export interface SectDeedRetellVoiceView {
 readonly kind:'sect_deed_retell_voice'; readonly ruleText:string; readonly npc:NpcView; readonly loc:string; readonly sectId:string;
}
export interface SectFacilityVoiceView {
 readonly kind:'sect_facility_voice'; readonly ruleText:string; readonly npc:NpcView; readonly loc:string; readonly sectId:string;
}
export interface SectTaskVoiceView {
  readonly kind: 'sect_task_voice'; readonly ruleText: string;
  readonly npc: NpcView; readonly protectedFacts: readonly string[];
  readonly loc?: string;
}
/** D-263③ immutable bounded wording context. */
export interface SectProactiveVoiceView {
  readonly kind: 'sect_proactive_voice'; readonly ruleText: string;
  readonly npc: NpcView; readonly loc: string;
}
/** T-139: test tooling receives only serialized browser-visible text and buttons. */
export interface PlaytestAgentView {
  readonly kind: 'playtest_agent';
  readonly ruleText: string;
  readonly loc?: string;
}
export interface SectRumorReasonView {
  readonly kind:'sect_rumor_reason'; readonly ruleText:string; readonly loc:string;
  readonly sectId:string; readonly instanceId:string; readonly eventId:number;
}
/** Explicit tier2 mentor purpose: bounded own-player rule projection, no mutation capability. */
export interface MentorGuidanceView {readonly kind:'npc_mentor_guidance';readonly ruleText:string;readonly npc:NpcView;readonly loc:string;}
/** Auction voice: the rule-owned scene line is final; AI may only rephrase it. */
export interface AuctionVoiceView {
  readonly kind: 'auction_voice';
  readonly ruleText: string;
  readonly npc: NpcView;
  readonly loc: string;
  readonly instanceId: string;
}
/**
 * D-323：坊市 NPC 竞价决策。
 * 规则先算好合法集合；AI 只能选一个序号（或 pass），**不返回金额**。
 */
export interface AuctionBidDecisionView {
  readonly kind: 'auction_bid_decision';
  readonly ruleText: string;
  readonly npc: NpcView;
  readonly listing: {
    readonly itemKey: string;
    readonly count: number;
    readonly currency: 'low' | 'mid' | 'high';
    readonly startPrice: number;
    readonly highestBid: number | null;
    readonly endsAtUtc: number;
  };
  readonly options: readonly number[];
  readonly round: number;
  readonly loc: string;
}

/** D-NPC-LIFE-09: serialized allowed candidates only; IDs here are Usage attribution, not wire context. */
export interface ChatAdjudicationView {
  readonly kind: 'npc_chat_adjudication';
  readonly ruleText: string;
  readonly npc: NpcView;
  readonly player: Readonly<{ id: string }>;
  readonly sectId?: string;
}

/** D-NPC-LIFE-AI-01: serialized persona/recap/allow-lists only. No player data; npcId is Usage attribution. */
export interface LifeAiArcView {
  readonly kind: 'npc_life_ai_arc';
  readonly ruleText: string;
  readonly npcId: string;
}

/** 自由随机奇遇提案：只给裁剪后的世界事实快照文本，不含完整世界/玩家内部字段。 */
export interface FreeEncounterView {
  readonly kind: 'free_encounter_proposal';
  readonly ruleText: string;
  readonly loc: string;
}

/** 奇遇结果演绎：规则层已结算的事实文本是唯一依据。 */
export interface FreeEncounterResultView {
  readonly kind: 'free_encounter_result';
  readonly ruleText: string;
  readonly loc: string;
}

/** 托管日常自主念头：只给裁剪后的合法候选与当下公开情境，不含敏感/全量状态。 */
export interface HostDailyIntentView {
  readonly kind: 'host_daily_intent';
  readonly ruleText: string;
  readonly loc: string;
}

/** 托管途中手记：只给最近数步已落库的真实事实列表，不含敏感/全量状态。 */
export interface HostTravelNoteView {
  readonly kind: 'host_travel_note';
  readonly ruleText: string;
  readonly loc: string;
}

/** 动态落户 NPC 人设深化：只给本次结缘/结怨的原型、姓名、地点与简短事实，不含敏感状态。 */
export interface NpcPersonaSeedView {
  readonly kind: 'npc_persona_seed';
  readonly ruleText: string;
  readonly loc: string;
}

/** 人物命格与历练词条执笔：只给脱敏的出身/境界/事件事实与规则定好的倾向，不含数值与密钥。 */
export interface PlayerTraitForgeView {
  readonly kind: 'player_trait_forge';
  readonly ruleText: string;
  readonly loc: string;
}

/** 小镇周期风貌与坊间流言执笔：只给公开小镇名、世界日档位与规则定好的时局种子，不含内部数值。 */
export interface TownGazetteView {
  readonly kind: 'town_gazette';
  readonly ruleText: string;
  readonly loc: string;
}

/** 核心宗门周期风波执笔：只给宗门名、当期风波类型与公开局势档位，不含敏感数据。 */
export interface SectAffairGenView {
  readonly kind: 'sect_affair_gen';
  readonly ruleText: string;
  readonly loc: string;
}

/** 江湖随机中小宗门/洞府执笔：只给流派、倾向、地貌锚点与规则参考，不含敏感数据。 */
export interface DynamicSectForgeView {
  readonly kind: 'dynamic_sect_forge';
  readonly ruleText: string;
  readonly loc: string;
}

/** 隐世家族底蕴执笔：只给姓氏、传承、立场、锚点地貌与规则参考，不含玩家私密状态。 */
export interface HiddenClanForgeView {
  readonly kind: 'hidden_clan_forge';
  readonly ruleText: string;
  readonly loc: string;
}

/** 固定主干外围动态地界锻造：只给锚点地貌、大区、主题、格数、奇物类型与避重地名样本，不含敏感数据。 */
export interface DynamicPlaceForgeView {
  readonly kind: 'dynamic_place_forge';
  readonly ruleText: string;
  readonly loc: string;
}

/** 活世界 NPC 叙事润色（动态续信 / 纠纷调停 / 寿终衣钵 / 挚交宿敌台词）：只给已落库规则事实，不改数值。 */
export interface LivingNpcVoiceView {
  readonly kind: 'living_npc_voice';
  readonly ruleText: string;
  readonly loc: string;
}

export type AgentView =
  | LifeAiArcView | MentorGuidanceView | DialogueView | NarrativeView | CognitionView | ReplyView | AmbientChatView | QuestProposalView
  | SocialSceneView | FortuneTaleView | MemorySummaryView | SectFacilityVoiceView | SectDeedRetellVoiceView | SectTaskVoiceView | SectProactiveVoiceView | PlaytestAgentView | SectRumorReasonView | AuctionVoiceView
  | AuctionBidDecisionView | ChatAdjudicationView | FreeEncounterView | FreeEncounterResultView
  | HostDailyIntentView | HostTravelNoteView | NpcPersonaSeedView | PlayerTraitForgeView | TownGazetteView
  | SectAffairGenView | DynamicSectForgeView | HiddenClanForgeView | DynamicPlaceForgeView | LivingNpcVoiceView;

/**
 * 还没有视图的 kind。它们的请求**造不出上下文**（拿不到符合契约的 view）。
 *
 * 这不是"预留接口"，而是一条**显式登记**：M5-C / M5-E / M5-F 落地时，
 * 要先把对应 kind 从这张表里移除、并在 `AgentView` 里加一个明确的只读视图。
 * 断言在 `tests/ai-view.test.ts`。
 *
 * ★ **M5-E / T-062（2026-09-23）**：`cognition` 已从这里移除，视图见 `CognitionView`。
 * ★ **M7-07（2026-09-25）**：`quest_proposal` 已从这里移除，视图见 `QuestProposalView`。
 * ★ **T-235（2026-10-04）**：`memory_summary` 已从这里移除，视图见 `MemorySummaryView`。
 *   清单现在为空；常量保留 —— 以后新增 kind 而暂无视图时仍先登记在这里。
 */
export const VIEW_UNIMPLEMENTED_KINDS: readonly string[] = [];

/** 视图 → 它必须匹配的 kind（网关据此拒绝"串台"的请求） */
export function kindOfView(v: AgentView): AgentView['kind'] {
  return v.kind;
}
