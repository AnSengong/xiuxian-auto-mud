/**
 * NPC **升格**（transient → persistent）—— M5-B / T-049。
 *
 * 依据：架构 **§5.6**（promote 时的快照与权威）· **§7.1**（三档生命周期）· **§7.2**（升级触发条件）·
 * **§7.3**（`loadWorld` 必须改的那一处）· DECISIONS **D-048 / D-049 / D-052 / D-053 / D-054 / D-055**。
 *
 * ## 这个模块存在的理由（为什么不是塞进 `npc-identity`）
 *
 * 架构 §5.6 把"**定稿**"与"**谁值得被定稿**"分得很清：
 *
 * | 问题 | 归谁 |
 * |---|---|
 * | "他此刻是谁 / 什么性格"、"快照长什么样" | `npc-identity`（契约与派生，纯读） |
 * | "**什么时候**该把谁定稿、以什么理由" | 本模块（世界规则，要读事件与关系） |
 *
 * 合成一个文件会让"人物定义的读取口"与"世界规则的判定口"混在一起 ——
 * 而前者的每一条边界（快照优先、词表只增不减）都是被断言钉住的，不该被后者的改动碰到。
 *
 * ## 唯一入口（用户点名的硬约束）
 *
 * **任何地方都不许**直接写 `world.npc[id].persistence = 'persistent'`，
 * 也不许直接写 `world.npcDefs[id] = …` —— 那个"两件事必须一起发生"的时刻只有这里一处。
 * 于是"半成功状态"（改了档位没写快照、或写了快照还是 transient）在结构上写不出来。
 *
 * ## 顺序要求（架构 §5.6 + 用户 2026-09-19 点名）
 *
 * **先 resolve，再改任何东西**：
 *   ① `identityOf` / `personalityOf` 取**升格前玩家实际认识的那个人**；
 *   ② 定稿 + 自校验（序列化往返）；
 *   ③ 最后才写 `npcDefs[id]` 与 `state.persistence`（两步之间不会有失败点 ⇒ 内存层原子）。
 *
 * 反过来的写法（先改 persistence、再重新 resolve）会踩一个很难查的坑：
 * 档位一变，resolver 的**来源**就可能跟着变（例如将来给 persistent 加一条新的回落链），
 * 于是"定稿下来的那个人"与"玩家认识的那个人"不是同一个。
 *
 * ## 升级理由（T-049 落两条，**T-074 补齐到四条**）
 *
 * | 理由 | 判据 | 谁产的原料 |
 * |---|---|---|
 * | `important_event` | 本批里有 `audience === 'world'` 或 `t === 'epic'` 且 `npcId` 点名到他 | 事件本身 |
 * | `relation_band` | 他与**任一玩家**的关系**综合值**跨档（`|score| >= PROMOTE_RELATION_SCORE`） | T-028 / T-054 |
 * | `core_memory` | `npc-memory.hasCoreMemory()`：`layer:'core'` **且**有真实 `eventId` | T-053 |
 * | `key_knowledge` | `keyKnowledgeOf()`：没过期、结构完整、`importance >= KEY_KNOWLEDGE_IMPORTANCE` | T-050 / T-051 / T-055 |
 *
 * 仍恒定 false 的三条（`quest_issuer` / `quest_target` / `mainline_hook`）归 **M5-F**，
 * 由**钉子断言**钉住"它们确实还不生效"。那些系统落地时**只需要把 trigger 接上** ——
 * 入口、快照、落库、恢复、上限一个都不用改（这是本模块存在的意义）。
 *
 * ⚠️ **不许造假系统来证明 promote**：不造 Quest、不造 Mainline。
 * 四条已实现的理由一律走**各自系统的唯一读取口**，本文件不复刻第二套判定。
 */
import type { GameEvent, NpcKnowledgeView, NpcPersistentDef, WorldState } from './types.ts';
import {
  parsePersistentDef, serializePersistentDef, snapshotIdentity, snapshotPersonality,
  storedPersistentDefOf
} from './npc-identity.ts';
import { canPromoteToPersistent, persistentDynamicCount } from './npc-lifecycle.ts';
import { npcDefOf, npcPersistenceOf } from './npc-registry.ts';
/* ★ T-192：过往与人格同一刻定稿（升格后改套件表也不换过往） */
import { snapshotPast } from './npc-past.ts';
/* ★ T-054：关系是**多维向量**，读取必须走唯一口径（`relationOf(...).score`）——
   原先直接 `Object.values(rel)` + `Number.isFinite` 的写法会在 RelationVec 下**静默恒 false**。 */
import { relationEntriesOf, relationOf } from './relations.ts';
/* ★ T-074：两条新判据的**原料**分别来自 T-053 与 T-050 的**既有唯一口径** ——
   本文件不另读 `st.memory` / `st.knowledge`（那会绕开"坏项丢弃 / 层归一 / TTL"那些既有保证）。 */
import { coreMemoryOf, hasCoreMemory as memoryHasCoreMemory } from './npc-memory.ts';
import { isKnowledgeExpired, knowledgeKey, knowledgeOf } from './facts.ts';
/* ★ PERF-P1：升格是"两件事必须一起发生"的那一处（快照 + 档位；用户 §十五）。
   持久化层据此把 `npcdef:<id>` 与它的 `world_npcs` 行写进**同一次事务** ——
   "快照有、行没有"（或反过来）在结构上写不出来。 */
import { markNpcDefChanged } from './persistence-change.ts';

/* ============================================================================
 * 一、升级理由的**闭集**（架构 §7.2 的七条，逐字对上）
 * ========================================================================== */

export const PROMOTE_REASONS = [
  'important_event',     /* ✅ 实现（T-049）：世界级 / 重头戏事件点名到他 */
  'relation_band',       /* ✅ 实现（T-049，T-054 修正读取口）：与某玩家的关系跨档（读 `score` 轴） */
  'quest_issuer',        /* ⏳ 预留：M5-F（T-064~T-069） */
  'quest_target',        /* ⏳ 预留：M5-F */
  'core_memory',         /* ✅ 实现（T-074）：他有"不该遗忘的经历"（T-053 产出） */
  'key_knowledge',       /* ✅ 实现（T-074）：他知道了关键的事（T-050 产出） */
  'mainline_hook'        /* ⏳ 预留：M5-F（T-067） */
] as const;

/**
 * 升级理由的类型 = **上面那张表的字面量联合**（从表推出来，不另写一份 union）。
 *
 * ⚠️ 刻意**不**把它放进 `types.ts` 的 `NpcPersistentDef.reason` 里当类型：
 * 那样"闭集"就会有两处（契约层一份 union、规则层一张表），必然漂移。
 * 快照里的 `reason` 是 `string`，闭集校验只发生在**写入侧**（本文件）。
 */
export type PromoteReason = (typeof PROMOTE_REASONS)[number];

/**
 * **真正会由 trigger 产出的**那四条（**优先级顺序见 `evaluatePromotionReasons`**）。
 *
 * 为什么要把这张表单独列出来（而不是靠注释）：测试要能断言
 * "**除这四条之外，触发器一律不产出理由**" —— 将来谁偷偷接上第五条，
 * 那条断言会红，逼着他回来同步文档与钉子（与 M4 那两条缺口钉子同法）。
 *
 * ★ **T-074 更新**：从两条扩到四条（`core_memory` / `key_knowledge` 上线）。
 * `quest_issuer` / `quest_target` / `mainline_hook` 仍恒 false（归 M5-F）。
 */
export const IMPLEMENTED_PROMOTE_REASONS: readonly PromoteReason[] = [
  'important_event', 'relation_band', 'core_memory', 'key_knowledge'
];

/**
 * 关系跨到哪一档才算"够重"：`|score| >= 4`。
 *
 * 4 不是随手取的 —— 它是 `relations.relationBand()` 的分档边界：
 * `>= 4` 是「亲近」（正）与「结怨」（负，`<= -4`），`1~3` 只是「面熟」/「提防你」。
 * 也就是说这条判据是**档位**判据，不是"分数到了某个我编的数"。
 *
 * 量级感受（`MAX_PER_PAIR_PER_DAY = 3`）：同一玩家同一天最多留下 3 条记忆，
 * 每次交谈 +1 ⇒ 一个路人要在玩家眼里变成「亲近」，得**跨两个世界日**反复打交道 ——
 * 而 transient 的 TTL 是 24 刻（= 2 个世界日）。
 * ⇒ 这条线**够得着**，但要玩家真的在意他；不是"聊一次就永久"。
 */
export const PROMOTE_RELATION_SCORE = 4;

/**
 * 「关键知识」的门槛：`importance >= 0.8`（**T-074 建立，只此一处**）。
 *
 * ## 为什么是 `importance` 而不是 `confidence`
 *
 * 两者是**正交**维度（T-050 §9.4.1，已写进 `NpcKnowledge` 的契约）：
 *
 * | 字段 | 回答 | 高值意味着 |
 * |---|---|---|
 * | `importance` | 这件事**有多值得记住** | 关系到生死 / 重头戏 ⇒ 高 |
 * | `confidence` | 他**有多信**这件事 | 亲眼见 0.9 / 听说的 0.54 / 三手传闻 0.32 |
 *
 * "关键知识"问的是**这件事本身重不重要**，与"他信不信任这条消息"无关 ——
 * 拿 `confidence` 当判据会得出"越是一手亲历越关键"这种与设计相反的结论，
 * 而且会让 T-055 传播来的二手消息（`confidence` 恒定被 ×0.6 衰减）**永远够不着**，
 * 于是"他听说了要命的事却不算关键" —— 正是本 TASK 要防的漏接。
 *
 * ## 0.8 的来历（对着 `observation.IMPORTANCE_BY_KIND` + 角色加成算出来的）
 *
 * ```
 * 基础档位（事件本身重不重要）   角色加成          可达值
 *   unit_died / epic  0.70      directed +0.20    0.90  ← 这事就发生在他身上
 *                               witness  +0.10    0.80  ← 他亲眼看见
 *                               public   +0.00    0.70  （天下皆知，离得最远）
 *   combat_start      0.60      directed +0.20    0.80
 *   good / sys / bad  0.30~0.40 …                 0.50~0.60  ← 日常永远够不着
 * ```
 *
 * ⇒ 0.8 恰好切在"**生死 / 重头戏**"与"日常"之间：它只放行「被点名的重头戏」与
 * 「亲眼见到的死人 / 动手」，而搭话、买卖、探索这类日常**永远够不着**。
 * 这个数**不是"我编的阈值"**，它是 `observation` 那张表的一个可解释切点。
 */
export const KEY_KNOWLEDGE_IMPORTANCE = 0.8;

/* ============================================================================
 * 二、结果与入口
 * ========================================================================== */

/**
 * 一次升格尝试的结果 —— **闭集**，调用方按它分流（不许靠"有没有改世界"猜）。
 *
 * | 结果 | 含义 | 世界变了吗 |
 * |---|---|---|
 * | `promoted` | 成功 | 变了（快照 + 档位） |
 * | `already_persistent` | 已经是持久 NPC（或已有快照）⇒ **幂等返回** | **没变** |
 * | `not_found` | 整个世界都不认识这个 id | 没变 |
 * | `not_transient` | 是固定卡司（`static`）⇒ 不走动态升格 | 没变 |
 * | `capacity_full` | 达到 `MAX_PERSISTENT_DYNAMIC` ⇒ 拒绝（**不淘汰已有的**） | 没变 |
 * | `invalid` | 参数/理由非法，或身份/人格定稿失败、快照校验不过 | 没变 |
 */
export type PromoteOutcome =
  | 'promoted' | 'already_persistent' | 'not_found' | 'not_transient' | 'capacity_full' | 'invalid';

export interface PromoteOptions {
  /** 世界刻。缺省取 `world.tick` —— 传它是为了"事后补生成"这类场景能写对 `promotedAt` */
  tick?: number;
  /** 触发这次升级的**真实事件 id**（`world_events` 主键）。拿不到就**不传**，不编 */
  sourceEventId?: number;
}

function isPromoteReason(v: unknown): v is PromoteReason {
  return typeof v === 'string' && (PROMOTE_REASONS as readonly string[]).includes(v);
}

/**
 * **升格一个动态 NPC —— 全仓唯一入口。**
 *
 * 判据顺序（**每一步失败都"什么都不改"**，见文件头"顺序要求"）：
 *
 * 1. `npcId` 非空 + `reason` 在闭集里 ⇒ 否则 `invalid`；
 * 2. **已有快照** ⇒ `already_persistent`（幂等：不改人格、不更新 `promotedAt`、不占第二个名额）；
 * 3. 注册表认不认识他 ⇒ 不认识 `not_found`；
 * 4. 当前档位不是 `transient` ⇒ `static` 给 `not_transient`、`persistent` 给 `already_persistent`；
 * 5. **额度**：`canPromoteToPersistent` ⇒ 满则 `capacity_full`（**拒绝**，不淘汰、不延期写入）；
 * 6. 定稿身份 + 人格（**升格前的那一刻**）⇒ 任一半取不到 `invalid`；
 * 7. 序列化往返自校验 ⇒ 不过 `invalid`（**坏快照绝不进世界**）；
 * 8. 写入：`npcDefs[id]` + `state.persistence = 'persistent'`（两步相邻、中间无失败点）。
 *
 * ⚠️ 第 4 步用的是**注册表解析出来的当前档位**（不是直接读 `NpcState`）——
 * "当前值只有一个真相"（D-051 决策二），否则读出来的是"没写过"（undefined）而不是 `'transient'`。
 *
 * ⚠️ 本函数**不产出任何事件**：升格是记账，不是叙事事实。
 * "他被世界记住了"不该变成一条玩家看得见的旁白（同 T-073 的"无意义 Domain Event"口径）。
 * 记的是 `reason` / `sourceEventId`（第 8 步写进快照）。
 */
export function promoteNpcPersistence(
  world: WorldState,
  npcId: string,
  reason: PromoteReason,
  opts: PromoteOptions = {}
): PromoteOutcome {
  if (!npcId || !isPromoteReason(reason)) return 'invalid';

  /* ② 幂等：快照一旦存在就是权威，**绝不覆盖**（也不"顺便刷新一下 promotedAt"） */
  if (storedPersistentDefOf(world, npcId)) return 'already_persistent';

  /* ③④ 认不认识 / 现在哪一档 —— 都问注册表 */
  const def = npcDefOf(world, npcId);
  if (!def) return 'not_found';
  if (def.persistence === 'persistent') return 'already_persistent';
  if (def.persistence !== 'transient') return 'not_transient';

  /* ⑤ 上限：满了就拒绝。**不淘汰已有的人**（用户明令），所以是一次干净的失败 */
  if (!canPromoteToPersistent(world)) return 'capacity_full';

  /* ⑥ 先 resolve —— 定稿的必须是**升格前**玩家实际认识的那个人 */
  const identity = snapshotIdentity(world, npcId);
  const personality = snapshotPersonality(world, npcId);
  if (!identity || !personality) return 'invalid';
  const past = snapshotPast(world, npcId);

  const tick = Number.isFinite(opts.tick) ? opts.tick : world.tick;
  const src = opts.sourceEventId;

  /* ⑦ 自校验：走一遍"落库 → 读回"的往返，形状不合法就当场放弃。
       用往返后的那一份去写库 —— 于是"我们写的"与"将来读出来的"是同一份字节。 */
  const draft: NpcPersistentDef = {
    identity,
    personality,
    ...(past ? { past } : {}),
    ...(Number.isFinite(tick) ? { promotedAt: tick } : {}),
    reason,
    ...(Number.isFinite(src) && (src ?? 0) > 0 ? { sourceEventId: src } : {})
  };
  const frozen = parsePersistentDef(serializePersistentDef(draft));
  if (!frozen) return 'invalid';

  /* ⑧ 写入。这两步之间**没有任何可能失败的调用** ⇒ 内存层原子 */
  (world.npcDefs ?? (world.npcDefs = {}))[npcId] = frozen;
  world.npc[npcId]!.persistence = 'persistent';
  markNpcDefChanged(world, npcId);       /* ★ PERF-P1：快照 + 行，一起脏（同一次事务写） */
  return 'promoted';
}

/* ============================================================================
 * 三、触发判定
 * ========================================================================== */

/** 一次触发判定的结果：理由 + 它的**真实来源**（两种取法，见下） */
export interface PromoteTrigger {
  reason: PromoteReason;
  /** 命中的事件下标；`-1` = 不是由单条事件触发的（例如关系累积 / core 记忆 / 知识） */
  sourceIndex: number;
  /**
   * ★ **T-074**：这条理由**在世界状态里直接握着的**真实事件 id ——
   * core memory 的 `eventId` / key knowledge 的 `sourceEventId`。
   *
   * 两种来源**互斥**、且都必须是**真实**的：
   *   · `important_event` ⇒ 用 `sourceIndex` 去本批的 id 表里取；
   *   · `core_memory` / `key_knowledge` ⇒ 用这里直接带着的真实 id；
   *   · `relation_band` / 未来的 Quest / Mainline ⇒ **没有**单条来源 ⇒ **不填**。
   *
   * ⚠️ **绝不编**：取不到就是 `undefined`，快照里连这个键都不会出现。
   */
  sourceEventId?: number;
}

/* --- 判据函数：四条已实现（T-049 两条 + T-074 两条），三条仍恒定 false（M5-F）-----

   ⚠️ **不许为了"证明 promote 能用"去造假 Memory / Quest / Mainline。**
   已实现的两条走的是**各自系统的唯一读取口**（`npc-memory.hasCoreMemory` /
   `facts.knowledgeOf`），本文件不复刻第二套"什么是 core 记忆 / 什么是关键知识"的判定。 */

/**
 * **他有没有"不该遗忘的经历"** —— `core_memory` 判据（T-074 接线）。
 *
 * 判据**完全**由 T-053 的 `npc-memory.hasCoreMemory()` 给出，逐字对应 TASKS 的 T-074 原文：
 * `layer === 'core'` **且**有真实 `eventId` 可指回源头。
 *
 * ⚠️ 三条禁令（用户 §二）：
 *   · **不解析 `what` 文本**（`what.includes('救')` 一律禁止 —— 改一次句式就静默失效）；
 *   · **episodic 绝不能触发**（普通经历不该让一个人被世界记住）；
 *   · **没有真实 eventId 的 core 不算**（指不回去 = 这条记忆无法回查）。
 */
function hasCoreMemory(world: WorldState, npcId: string): boolean {
  return memoryHasCoreMemory(world, npcId);
}

/**
 * 该 NPC 当前**够格当升格依据**的最重要的一条 Knowledge（没有 ⇒ `null`）。
 *
 * 判据（**唯一实现**，`hasKeyKnowledge` 与 `sourceEventId` 都从这里取）：
 *
 * ```
 * ① 必须是一条**结构完整**的知识（`isPromotableKnowledge`；纵深防御，见下）
 * ② 必须**没过期**（`isKnowledgeExpired` —— 他会忘）
 * ③ importance >= KEY_KNOWLEDGE_IMPORTANCE（**只看 importance，不看 confidence**）
 * ```
 *
 * 多条命中时取**确定性最优**的一条（`importance↓ → learnedAt↑ → 规范化键↑`）——
 * 于是"用哪条的 `sourceEventId`"也是确定的，不依赖 `knowledge` 数组的顺序。
 *
 * ⚠️ `knowledgeOf()` 已经把非法项挡在外面了（T-050 的 `asKnowledge`），
 * 这里的 `isPromotableKnowledge` 是**纵深防御**：升格是"把人写进世界"的动作，
 * 它不该把"这条数据能不能信"的责任全押在另一层的校验上。
 */
export function keyKnowledgeOf(world: WorldState, npcId: string): NpcKnowledgeView | null {
  const now = typeof world.tick === 'number' && Number.isFinite(world.tick) ? world.tick : 0;
  const cands: NpcKnowledgeView[] = [];
  for (const k of knowledgeOf(world, npcId)) {
    if (!isPromotableKnowledge(k)) continue;
    if (isKnowledgeExpired(k, now)) continue;
    if (!(k.importance >= KEY_KNOWLEDGE_IMPORTANCE)) continue;
    cands.push(k);
  }
  if (!cands.length) return null;
  cands.sort((a, b) =>
    b.importance - a.importance
    || a.learnedAt - b.learnedAt                       /* 同重要度：先知道的（更"根基"） */
    || cmpKey(knowledgeKey(a) + '|' + a.perceived, knowledgeKey(b) + '|' + b.perceived)
  );
  return cands[0]!;
}

/** 字符串全序（稳定 tie-break，与数组顺序无关） */
function cmpKey(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** 一条知识**结构上**够不够格当升格依据（坏值一律不算 —— 纵深防御，见 `keyKnowledgeOf`） */
function isPromotableKnowledge(k: NpcKnowledgeView): boolean {
  return Number.isFinite(k.importance) && k.importance >= 0 && k.importance <= 1
    && Number.isFinite(k.confidence) && k.confidence >= 0 && k.confidence <= 1
    && typeof k.perceived === 'string' && k.perceived.trim() !== ''
    && typeof k.sourceType === 'string';
}

/** **他知道了关键的事** —— `key_knowledge` 判据（T-074 接线） */
function hasKeyKnowledge(world: WorldState, npcId: string): boolean {
  return keyKnowledgeOf(world, npcId) !== null;
}

/** ⏳ 预留：Quest 发布者 / 目标（M5-F / T-064~T-069）。今天没有 Quest 系统 */
function isQuestParty(): boolean { return false; }
/** ⏳ 预留：Mainline Hook（M5-F / T-067）。今天没有 Canon / 主线引用 */
function hasMainlineHook(): boolean { return false; }

/** 事件 id 必须**真的是** `world_events.id` 该有的样子（正整数）—— 编不出来 */
function isRealEventId(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v > 0;
}

/**
 * 关系里有没有跨档的（正负两边都算）。
 *
 * ★ **T-054 修掉的隐藏耦合**：`NpcState.relation` 从 `Record<playerId, number>` 变成了
 * `Record<playerId, RelationVec>`，而这里原先的写法是
 * `for (const score of Object.values(rel))` + `Number.isFinite(score)` ——
 * 它对**数字**才成立。关系一变向量，`Number.isFinite({...})` 恒为 false ⇒
 * 这个判据会**静默恒 false**，`relation_band` 这条升格理由从此再也不触发
 * （不报错、不变红、只是世界悄悄不再记住那些"关系够深"的路人）。
 *
 * 修法是**只认一个口径的读取入口**：`relationOf(st, playerId).score` ——
 * 它内部走 `asRelationVec`，于是"旧存档里的数字"与"新存档里的向量"读出来是同一个形状，
 * 而分档阈值（`PROMOTE_RELATION_SCORE = 4`）与 `relations.relationBand()` 的边界**一个字都没改**。
 *
 * ⚠️ 判据读的是 **`score` 那一个轴**（用户 §二十三：v1 不改变旧的 promotion threshold）。
 * `trust` / `affinity` / `familiarity` 提供**未来的语义**，但本轮谁都不许拿它们改升格口径。
 */
function crossedRelationBand(world: WorldState, npcId: string): boolean {
  const st = world.npc[npcId];
  if (!st?.relation) return false;
  for (const [playerId] of relationEntriesOf(st)) {
    if (Math.abs(relationOf(st, playerId).score) >= PROMOTE_RELATION_SCORE) return true;
  }
  return false;
}

/** 本批事件里第一条"点名到他、且是天下皆知/重头戏"的事件下标（找不到返回 -1） */
function importantEventIndexOf(events: readonly GameEvent[], npcId: string): number {
  for (let i = 0; i < events.length; i++) {
    const e = events[i]!;
    if (e.npcId !== npcId) continue;
    if (e.audience === 'world' || e.t === 'epic') return i;
  }
  return -1;
}

/** 一次评估能吃到的上下文：**本批事件**是可选的（世界时钟那一支可能一条都没有） */
export interface PromotionContext {
  /** 本批事件。**给不出时 `important_event` 无从判定** —— 不是"没有"，是"不知道" */
  events?: readonly GameEvent[];
  /** 本批事件的真实 id 表（`appendEventsWithIds` 给出），用来填 `important_event` 的来源 */
  ids?: readonly number[];
}

/**
 * **升格评估的唯一入口**（T-074）—— 纯函数：只读世界与这批事件，**不改任何状态**。
 *
 * 返回**命中的最高优先级理由**（没有命中就 `null`）。一个 NPC 同时够格多条时，
 * 这里只返回**一条** —— 于是"只升一次、只写一份快照、只占一个名额"是**结构上**成立的
 * （调用方拿不到"第二理由"，也就没法重复 promote）。见 `promoteEligible`。
 *
 * ## 优先级（**固定顺序，与调用顺序 / `Object.keys` 顺序 / 事件顺序无关**）
 *
 * ```
 * ① important_event   本批里点名他的世界级 / 重头戏事件   —— 有具体事件、能指回源头
 * ② relation_band     与任一玩家的关系（score）跨档        —— 累积而来、无单条来源
 * ③ core_memory       他有"不该遗忘的经历"（T-053）
 * ④ key_knowledge     他知道了关键的事（T-050）
 * ⑤ quest_issuer / quest_target / mainline_hook          —— ⏳ 仍恒定不触发（M5-F）
 * ```
 *
 * 为什么"有具体事件"的两条排在前面：它们是**一次性**的（这一批没升，那条事件就再也见不到了），
 * 而 core_memory / key_knowledge / relation_band 是**持续状态**（下一轮还在，随时可以再评）。
 * 所以优先把"转瞬即逝"的理由记进快照 —— 这条顺序是**产品口径**，不是实现顺序。
 */
export function evaluatePromotionReasons(
  world: WorldState,
  npcId: string,
  ctx: PromotionContext = {}
): PromoteTrigger | null {
  const events = ctx.events ?? [];

  const idx = importantEventIndexOf(events, npcId);
  if (idx >= 0) return { reason: 'important_event', sourceIndex: idx };

  if (crossedRelationBand(world, npcId)) return { reason: 'relation_band', sourceIndex: -1 };

  if (hasCoreMemory(world, npcId)) {
    /* 来源 = **那条 core 记忆指回的真实事件**（取最新的一条有真实 id 的 core） */
    const src = coreMemoryOf(world, npcId).find((m) => isRealEventId(m.eventId));
    return {
      reason: 'core_memory', sourceIndex: -1,
      ...(src ? { sourceEventId: src.eventId as number } : {})
    };
  }

  const knowledge = keyKnowledgeOf(world, npcId);
  if (knowledge) {
    return {
      reason: 'key_knowledge', sourceIndex: -1,
      /* 知识的来源事件**有则带上、没有就留空**（`public` / `inferred` 本来就没有唯一来源） */
      ...(isRealEventId(knowledge.sourceEventId) ? { sourceEventId: knowledge.sourceEventId } : {})
    };
  }

  /* ⏳ 三条预留：**仍恒定不触发**。接上那天钉子会红（逼回来同步文档与 `IMPLEMENTED_PROMOTE_REASONS`） */
  if (isQuestParty()) return { reason: 'quest_issuer', sourceIndex: -1 };
  if (hasMainlineHook()) return { reason: 'mainline_hook', sourceIndex: -1 };

  return null;
}

/**
 * `promotionTriggerOf` —— **T-049 的公开入口，保留为薄转发**（既有调用方一字不改）。
 *
 * 语义完全等价于 `evaluatePromotionReasons(world, npcId, { events })`：
 * 它回答的是"他**此刻**够不够格、以什么理由"。
 */
export function promotionTriggerOf(
  world: WorldState,
  npcId: string,
  events: readonly GameEvent[]
): PromoteTrigger | null {
  return evaluatePromotionReasons(world, npcId, { events });
}

/**
 * 一次"该升格谁"的**计划项**。
 *
 * 它只承载"判定"的产出，不含任何副作用 —— 真正的写入在 `promoteEligible` 的应用阶段。
 */
export interface PromotionPlanItem {
  /** 待升格的 NPC id（计划内按 id **升序**，与历史遍历顺序一致） */
  npcId: string;
  /** 命中的理由（优先级由 `evaluatePromotionReasons` 唯一决定 —— 本模块不加第二套排序） */
  reason: PromoteReason;
  /**
   * 触发这次升格的**真实事件 id**。
   *
   * 与 `PromoteOptions.sourceEventId` **同一条口径**：取不到就**不带这个字段**（绝不编一个）。
   * 来源有两个：本批事件的 id 表，或世界状态里直接握着的真实 id（core 记忆 / 关键知识）。
   */
  sourceEventId?: number;
}

/**
 * ★★ **PERF-P2 / P2-3-safe：升格判定的唯一实现（纯查询）**。
 *
 * ```
 * planPromotions(world, ctx)    ← 本函数：只读遍历 + 前置过滤 + evaluatePromotionReasons ⇒ 计划
 * promoteEligible(world, ctx)   ← 严格等于"逐条应用这份计划"（见下）
 * ```
 *
 * ## 为什么必须把"判定"与"应用"分开（而不是让调用方自己再判一次）
 *
 * `runtime.markSeen` 的心跳路径要回答一个问题：
 *
 * > **这一轮到底会不会改 WORLD？**
 *
 * 它的判据只能是"**升格计划为空 ⇒ `promoteEligible` 必然一个字节都不动**"——
 * 而这条推理只有在"计划与实际写入出自**同一个判定**"时才成立。
 * 若让 `markSeen` 复写一遍 eligibility（遍历 + `persistence === 'transient'` + 四条理由），
 * 那就是**第二套 promotion engine**：它一旦与这里漂移，"计划为空"就成了一句假话，
 * 而假话的代价是**心跳路径改了世界却没有快照**（回滚语义静默失效 —— 正是 P2-3 明令禁止的）。
 *
 * ⇒ 判定**只此一处**：`markSeen` 调的就是本函数，`promoteEligible` 也调它。
 *
 * ## 四条边界（逐条都有定向断言与变异探针）
 *
 * | 保证 | 为什么不能破 |
 * |---|---|
 * | **不改 `world` 一个字节** | 否则"计划为空 ⇒ 无 mutation"这条推理不成立 |
 * | **不动账本**（`markNpcChanged` 等） | 账本是"这一轮改了什么"的证据；纯查询不该留痕 |
 * | **不写库、不产事件、不调 AI** | 它是查询，不是动作（本模块本来就 IO-free） |
 * | **不掷随机数、结果确定** | 同一个世界 ⇒ 同一份计划（"心跳跳没跳"不得改变升格结果） |
 *
 * ★ 与应用阶段**同序**：都按 `Object.keys(world.npc).sort()` 升序、每个 id 只判一次。
 * 于是"计划里第 1 条先落地"，与历史实现逐字段一致（含 `capacity_full` 这类
 * "前面的人先占掉名额"的顺序语义）。
 */
export function planPromotions(world: WorldState, ctx: PromotionContext = {}): PromotionPlanItem[] {
  const events = ctx.events ?? [];
  const ids = ctx.ids ?? [];
  const plan: PromotionPlanItem[] = [];

  for (const npcId of Object.keys(world.npc).sort()) {
    /* 候选只可能是 transient：固定卡司不走动态升格，已是 persistent 的一律跳过（幂等） */
    if (npcPersistenceOf(world, npcId) !== 'transient') continue;

    const trigger = evaluatePromotionReasons(world, npcId, { events, ids });
    if (!trigger) continue;

    /* 来源：本批事件表 或 世界状态里直接握着的真实 id —— 取不到就**不传**（不编一个） */
    const eid = trigger.sourceIndex >= 0 ? ids[trigger.sourceIndex] : trigger.sourceEventId;
    plan.push(isRealEventId(eid)
      ? { npcId, reason: trigger.reason, sourceEventId: eid }
      : { npcId, reason: trigger.reason });
  }
  return plan;
}

/**
 * 扫一遍世界：**所有够格的 transient 都升格**，返回真正升格的 id（升序）。
 *
 * ## 为什么有一批事件时是"所有"而不是"一次一个"
 *
 * 触发器吃的输入里有一条（`important_event`）是**一次性**的：这一批没升格的人，
 * 下一批再也看不到那条事件。压着不升，等于"世界把他忘了"，而那正是本模块要防的事。
 * 真正的界是 `MAX_PERSISTENT_DYNAMIC`（32），不是"每批几个"。
 *
 * ## ★ 为什么 **`events` 为空也要调**（T-074 的关键接线，用户 §六）
 *
 * 另外三条理由是**持续状态**，它们的**写入方不在本批事件里**：
 *
 * | 理由 | 谁写的 | 什么时候写 |
 * |---|---|---|
 * | `core_memory` / `relation_band` | `persistBatch` → `deriveRelations` | 同一处（本批事件刚写） |
 * | **`key_knowledge`** | `persistBatch` → `deriveObservation` **或** `tickClock` → **T-055 传播** | **传播那条不属于本批事件** |
 *
 * ⇒ 世界时钟那一支（`evolveWorldOnce` → `tickClock` → `propagateKnowledge`）可能会给某个
 * transient 塞进一条高重要度的 `heard` 知识，而**那一轮的 evolve 事件列表可以是空的**。
 * 如果评估只挂在"有事件"那一支上，这个人就得等**下一次无关的 persistBatch** 才碰巧升格 ——
 * 或者永远不升。所以空批也必须评估一遍（`runtime.persistBatch` 里就那样接的）。
 *
 * ## 顺序与幂等
 *
 * - 候选按 id **排序**遍历（沿用 T-073 的确定性纪律：不依赖 `Object.keys` 的插入顺序）；
 * - 每个候选**只调一次** `promoteNpcPersistence`（理由取最高优先级的那条）⇒
 *   一份快照、一个名额、返回列表里**不重复**；
 * - 已 persistent / 固定卡司一律跳过；
 * - `capacity_full` 时**什么都不改**（不淘汰、不删除、不回滚）⇒ 腾出名额后**可以重新评估**。
 *
 * ## ★ PERF-P2 / P2-3-safe：本函数是 `planPromotions` 的**应用阶段**
 *
 * 判定（遍历 · 前置过滤 · 四条理由 · 理由优先级）**一个字都不在这里** ——
 * 于是"有没有人要升格？"这个问题在全仓**只有 `planPromotions` 一个答案**。
 * `runtime.markSeen` 的心跳快路径就建立在这一点上（"计划为空 ⇒ 本轮不 mutation ⇒ 不必快照"），
 * 见那里的完整论证。
 *
 * @returns 本次真正升格的 id（升序），供调用方记日志 / 断言
 */
export function promoteEligible(world: WorldState, ctx: PromotionContext = {}): string[] {
  const promoted: string[] = [];

  for (const item of planPromotions(world, ctx)) {
    const outcome = promoteNpcPersistence(world, item.npcId, item.reason,
      item.sourceEventId === undefined ? {} : { sourceEventId: item.sourceEventId });
    if (outcome === 'promoted') promoted.push(item.npcId);
  }
  return promoted;
}

/**
 * `promoteFromBatch` —— **T-049 的公开入口，保留为薄转发**（既有调用方一字不改）。
 *
 * ⚠️ 它与 `promoteEligible(world, { events, ids })` 完全等价 ——
 * **不要**在这里再写一遍"遍历 + 判据 + 调 promote"（那就会长出第二套 promotion engine）。
 */
export function promoteFromBatch(
  world: WorldState,
  events: readonly GameEvent[],
  ids: readonly number[] = []
): string[] {
  return promoteEligible(world, { events, ids });
}

/** 诊断用：现在有几个动态 persistent（= 占掉的名额）。T-073 的唯一口径，这里只是转发 */
export function promotionCapacityUsed(world: WorldState): number {
  return persistentDynamicCount(world);
}
