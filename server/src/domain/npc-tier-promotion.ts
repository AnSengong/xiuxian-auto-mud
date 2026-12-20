/**
 * NPC **分层晋升**（`tier ≤ 1` → `tier 2`）—— T-129 / D-157。
 *
 * ============================================================================
 * 一、它解决什么（用户 2026-09-27 点名）
 * ============================================================================
 *
 * 测试游玩统计：**自由对话（`npc_reply`）只 1 次**、闲谈（`npc_ambient_chat`）13 次。
 * 根因不是 bug —— 全图能走自由对话的只有 **3 个静态 tier2**（玄清子 / 周大眼 / 宁守拙），
 * 而 tier3 的李慕白走写死脚本、**不计入**任何 AI kind（`dialogue-runner.ts:94-98` 只认 `tier === 2`）。
 *
 * 用户要一个**自动机制**：「某个随机任务后、或大世界演变后，某个 NPC 因此变得重要」。
 * 本模块就是那个机制：把某个 `tier ≤ 1` 的 NPC **单向**提升到 `tier 2`，
 * 于是 `dialogueCovers` 自动放行 —— 他开始能跟玩家**自由对话**。
 *
 * ============================================================================
 * 二、为什么这是「改一个当前值」，不是「改静态表」
 * ============================================================================
 *
 * `NpcState.tier` 本来就是**当前值**（缺省回落静态出身），`world_npcs.tier` 列已存在，
 * `npc-registry.npcDefOf` 的 `runtimeOverride` 读点早已就位（`npc-registry.test.ts`
 * 有一组"运行时覆盖压过出身初值 / 清掉即回落"的定向断言）。
 * **全仓此前没有任何代码写它** —— 本模块是**第一个写入方**，于是**零 schema 迁移**。
 *
 * ⚠️ 三条纪律（都有既有断言钉着，本模块不许破）：
 *   · **不反写静态表 / Identity** —— `NPCS` 与 `identity.tier0` 逐字节不变；
 *   · **只经 `markNpcChanged`** 落盘（`world_npcs` 行，`tier` 列）；
 *   · **不写快照** —— 那是 persistence 升格（`npc-promotion.ts`）的事，两者独立。
 *
 * ============================================================================
 * 三、判据（用户批准的 5 条，见 D-157）
 * ============================================================================
 *
 * ```
 * 够格(tier ≤ 1 且在世)
 *   ∧ 与任一玩家关系跨档（|score| ≥ PROMOTE_RELATION_SCORE = 4）
 *   ∧ （有 core memory ∨ 有关键知识）
 * ```
 *
 * ## 为什么两条证据必须**交叉**（AND），而不是任一即可
 *
 * | 只留一条 | 后果 |
 * |---|---|
 * | 只看「关系跨档」 | 太容易：跟人聊几次就到「亲近」⇒ tier2 迅速被容易聊天的人占满 |
 * | 只看「世界发生了事」 | 一个玩家从没打过照面的路人也能占掉稀缺名额 |
 *
 * 两条交叉 ⇒ 晋升要求「**玩家真的在意他**」**且**「**世界真的在他身上发生过事**」。
 *
 * ## A / B 两个触发口径都落在这套判据上（D-157 §2）
 *
 * | 入口 | 用户口径 | 证据（真实来源） |
 * |---|---|---|
 * | A | 任务完成后 | `quest_settled` 的关系规则写下的 **core memory**（`relations.HELP_MEMORY_WHAT`） |
 * | B | 世界演变后 | 观察 / 传播写下的**关键知识**（`importance ≥ KEY_KNOWLEDGE_IMPORTANCE`） |
 *
 * ⚠️ **A 入口绝不能读 AI 支线**（用户点名要说明的循环依赖），而且本模块的判据**不看委托是谁发的**：
 * 它只读 `hasCoreMemory` —— 而 core memory 由 `deriveRelations` 在**任何已结算的委托**上写下。
 *
 * ★ **T-147 更正（2026-09-29）**：这里原文写的是「AI 支线发布者本身要求 `tier === 2`
 * ⇒ 他要先晋升，才能发那条用来晋升他的委托」。那句话**已不再成立** ——
 * 发布者名单现在含 **tier1 的王掌柜**（`sidequest-context.SIDEQUEST_ISSUERS`，见 **D-175**）。
 * 但它**不是新增的循环**：core memory 在此之前**已经**能由**规则委托**产生
 * （`publishQuestsForPlayer` 的发布者本来就是 `tier 1~2`），所以变化只是「**多了一个来源**」——
 * 即"跟 tier1 的人**聊**出来的委托"也能成为晋升证据。由此产生的**放宽**与它的边界登记在
 * **D-175 §三**；本模块**一行判据都没改**（判据仍是 core memory / 关键知识 / 关系强度）。
 *
 * ⚠️ 判据**不解析文案**：只读结构化状态（`hasCoreMemory` / `keyKnowledgeOf` / `relationOf`），
 * 全是各自系统的**唯一读取口**，本模块不复刻第二套判定。
 *
 * ============================================================================
 * 四、上限与顺序（唯一的两个"口径旋钮"）
 * ============================================================================
 *
 * · **全图上限 `TIER2_CAP = 30`**（D-TIER2-CAP-30，仍含静态卡司）—— 按「**同时存在的总数**」算，
 *   有人离场才腾名额；满了**拒绝**（`capacity_full`），**不淘汰已有的人**。
 * · **单向只升不降**：`tier ≥ 2` 一律跳过；本模块**没有任何**下调路径。
 * · **名额分配**：够格人数 > 剩余名额时，按「关系强度降序 → id 升序」取 ——
 *   确定性、可解释（"跟你关系最深的人先成为重要人物"），**不掷随机数**。
 */
import { isContentNpc } from './data/content-npc-access.ts';
import type { NpcTier, WorldState } from './types.ts';
import { npcDefOf, npcTierOf } from './npc-registry.ts';
import { hasCoreMemory } from './npc-memory.ts';
/* ★ 关键知识的判据**只有一处**（`npc-promotion.keyKnowledgeOf`，T-074）——
   本模块**不**再写一遍 `importance >= 0.8` 的判定。
   关系阈值同理复用 `PROMOTE_RELATION_SCORE`（= `relationBand` 的分档边界）。 */
import { PROMOTE_RELATION_SCORE, keyKnowledgeOf } from './npc-promotion.ts';
import { relationEntriesOf } from './relations.ts';
import { markNpcChanged } from './persistence-change.ts';

/* ============================================================================
 * 一、常量与闭集
 * ========================================================================== */

/** 晋升到哪一档（**只此一处**：T-129 的唯一目标档位） */
export const PROMOTED_TIER: NpcTier = 2;

/**
 * **全图 tier2 的同时存在上限**（含静态卡司，D-157 §2 ②③）。
 *
 * C2-08 / D-262：现有静态 tier2 = 3（玄清子 / 周大眼 / 宁守拙），计划再加第二章 6 位。
 * D-TIER2-CAP-20：AnSen批准上限9→20；计划九位全部入场时还剩11个名额。
 * D-TIER2-CAP-30：AnSen 2026-10-22 确认上限 20→30（EXP-SECT 金丝雀：开学宫时青云 12 + 一个全配置宗 9 = 21 装不下）。
 * 30 = 青云 12 + 两个全配置宗各 9，恰好；之后每多一个全配置宗再多要 9 个名额，动态晋升（T-129）只吃剩下的。
 * 不以不存在的计划角色预占名额，也不淘汰已经晋升的角色。
 *
 * ⚠️ 为什么这个数**不是**"费用约束"：认知有全局帽（每世界日 60 次 `dailyCallCap`），
 * tier2 每人每天只占 1 次 ⇒ 即使 10 个 tier2 也才 10 次/天，离 60 还远。
 * 所以这个数**是产品稀缺性的判断**（"人人都重要 = 没有人重要"），不是性能旋钮。
 */
export const TIER2_CAP = 30;

/**
 * 关系跨档的阈值 —— **直接复用** `npc-promotion.PROMOTE_RELATION_SCORE`（= 4）。
 *
 * 4 是 `relations.relationBand()` 的分档边界（`>= 4` 是「亲近」/「结怨」），
 * 不是"我编的数"。本模块**不另立**一个阈值常量，免得两套口径漂移。
 */
export const TIER_PROMOTE_RELATION_SCORE = PROMOTE_RELATION_SCORE;

/**
 * 晋升理由的**闭集**（与 A / B 两个触发口径一一对应，D-157 §2 ①）。
 *
 * ⚠️ 刻意**中性的命名**（`core_memory` / `key_knowledge`）而不是 `quest_fulfilled`：
 * core memory 的写入方**不止** `quest_settled` —— "一同经过大事"（`epic`，`layer: 'core'`）
 * 与"目击他动手"（`violence`，`layer: 'core'`）同样会写（见 `relations.ts` 的记忆规则表）。
 * 也就是说这两条理由**各自覆盖的比单个入口更宽** —— 用入口名去命名会撒谎。
 */
export const TIER_PROMOTE_REASONS = ['core_memory', 'key_knowledge'] as const;
export type TierPromoteReason = (typeof TIER_PROMOTE_REASONS)[number];

function isTierPromoteReason(v: unknown): v is TierPromoteReason {
  return typeof v === 'string' && (TIER_PROMOTE_REASONS as readonly string[]).includes(v);
}

/* ============================================================================
 * 二、结果与入口
 * ========================================================================== */

/**
 * 一次晋升尝试的结果 —— **闭集**，调用方按它分流（不许靠"有没有改世界"猜）。
 *
 * | 结果 | 含义 | 世界变了吗 |
 * |---|---|---|
 * | `promoted` | 成功 | 变了（`tier` 覆盖 + 脏标记） |
 * | `already_tier2` | 已经是 tier2 ⇒ **幂等返回** | **没变** |
 * | `tier3_fixed` | 是核心因果 NPC（tier3）⇒ 脚本线专属，不走本机制 | 没变 |
 * | `not_found` | 世界 / 注册表都不认识这个 id | 没变 |
 * | `not_eligible` | 判据不成立（关系没跨档 / 世界没在他身上发生过事） | 没变 |
 * | `capacity_full` | 达到 `TIER2_CAP` ⇒ 拒绝（**不淘汰已有的**） | 没变 |
 * | `invalid` | 理由不在闭集里 | 没变 |
 */
export type TierPromoteOutcome =
  | 'promoted' | 'already_tier2' | 'tier3_fixed' | 'not_found' | 'not_eligible' | 'capacity_full' | 'invalid';

/* ============================================================================
 * 三、判定（**纯查询**：不改世界、不动账本、不写库、不产事件、不调 AI）
 * ========================================================================== */

/** 他与**任一玩家**关系里最大的那个 `|score|`（没有关系 ⇒ 0） */
export function relationStrengthOf(world: WorldState, npcId: string): number {
  const st = world.npc[npcId];
  if (!st) return 0;
  let max = 0;
  for (const [, vec] of relationEntriesOf(st)) {
    const a = Math.abs(vec.score);
    if (a > max) max = a;
  }
  return max;
}

/**
 * **他够不够格晋升为 tier2**（纯判定）—— 返回命中的理由，不够格返回 `null`。
 *
 * 判据顺序（**固定、确定**，与遍历顺序 / `Object.keys` 顺序无关）：
 * ```
 * ① 注册表认识他、在世、当前 tier ≤ 1            —— 否则 null（已 tier2/3 一律跳过 = 单向只升不降）
 * ② 与任一玩家关系跨档（|score| ≥ 4）            —— 否则 null（"玩家真的在意他"）
 * ③ 有 core memory ⇒ 'core_memory'              —— A 口径的证据（任务办成 / 一同经过大事 / 目击动手）
 * ④ 有关键知识     ⇒ 'key_knowledge'            —— B 口径的证据（观察 / 传播）
 * ⑤ 都没有 ⇒ null（"世界没在他身上发生过事"）
 * ```
 *
 * ⚠️ `departed === true`（已离场）的不晋升 —— 晋升是"他将参与将来的对话"，
 * 与 `ambientCovers` / `sideQuestCovers` 的"在世"判据同一条理由。
 */
export function tierPromoteTriggerOf(world: WorldState, npcId: string): TierPromoteReason | null {
  if (!npcId || isContentNpc(npcId)) return null;
  const tier = npcTierOf(world, npcId);
  if (tier === null) return null;
  /* ① 单向：只对 tier ≤ 1 的人动手；tier2 幂等跳过、tier3 是脚本线专属 */
  if (tier >= PROMOTED_TIER) return null;
  if (world.npc[npcId]?.departed === true) return null;

  /* ② 玩家真的在意他 */
  if (relationStrengthOf(world, npcId) < TIER_PROMOTE_RELATION_SCORE) return null;

  /* ③ / ④ 世界真的在他身上发生过事 —— 两条读取口都是既有系统的唯一口径 */
  if (hasCoreMemory(world, npcId)) return 'core_memory';
  if (keyKnowledgeOf(world, npcId)) return 'key_knowledge';
  return null;
}

/** 一次"该晋升谁"的**计划项**：只承载判定的产出，不含任何副作用 */
export interface TierPromotionPlanItem {
  /** 待晋升的 NPC id */
  npcId: string;
  /** 命中的理由（优先级由 `tierPromoteTriggerOf` 唯一决定） */
  reason: TierPromoteReason;
}

/**
 * ★★ **晋升判定的唯一实现（纯查询）** —— 与应用阶段 `promoteTierEligible` 严格同序。
 *
 * ```
 * planTierPromotions(world)     ← 本函数：只读遍历 + 判据 + 排序 ⇒ 计划
 * promoteTierEligible(world)    ← 严格等于"逐条应用这份计划"
 * ```
 *
 * ## 四条边界（与 `npc-promotion.planPromotions` 同一条纪律）
 *
 * | 保证 | 为什么不能破 |
 * |---|---|
 * | **不改 `world` 一个字节** | 否则"计划为空 ⇒ 本轮无 mutation"这条推理不成立 |
 * | **不动账本**（`markNpcChanged`） | 账本是"这一轮改了什么"的证据；纯查询不该留痕 |
 * | **不写库、不产事件、不调 AI** | 它是查询，不是动作（本模块本来就 IO-free） |
 * | **不掷随机数、结果确定** | 同一个世界 ⇒ 同一份计划 |
 *
 * ## 名额分配顺序
 *
 * 够格的人可以多于剩余名额，所以这里定死一个**确定**的顺序：
 * **关系强度（`|score|` 最大者）降序 → id 升序**。
 * 于是"谁先占掉名额"只由世界状态决定，与遍历顺序 / 网络时序无关。
 */
export function planTierPromotions(world: WorldState): TierPromotionPlanItem[] {
  const cands: Array<TierPromotionPlanItem & { strength: number }> = [];
  for (const npcId of Object.keys(world.npc).sort()) {
    const reason = tierPromoteTriggerOf(world, npcId);
    if (!reason) continue;
    cands.push({ npcId, reason, strength: relationStrengthOf(world, npcId) });
  }
  cands.sort((a, b) =>
    (b.strength - a.strength)
    || (a.npcId < b.npcId ? -1 : a.npcId > b.npcId ? 1 : 0));
  return cands.map(({ npcId, reason }) => ({ npcId, reason }));
}

/* ============================================================================
 * 四、应用（**唯一写入口**）
 * ========================================================================== */

/**
 * **全图当前处于 `tier 2` 的 NPC 数量**（含静态卡司）—— 名额占用的**唯一口径**。
 *
 * 读的是**当前值**（`npcDefOf` 的运行时覆盖 + 静态出身），所以静态 3 个与动态晋升的
 * 都在里面。`tier3`（李慕白）**不计**（它是脚本线专属，不占本机制的名额）。
 */
export function tier2Count(world: WorldState): number {
  let n = 0;
  for (const npcId of Object.keys(world.npc)) {
    if (npcTierOf(world, npcId) === PROMOTED_TIER) n++;
  }
  return n;
}

/** 还剩几个晋升名额（诊断 / 展示用；判定仍在 `promoteNpcTier` 里现算） */
export function tier2Remaining(world: WorldState): number {
  return Math.max(0, TIER2_CAP - tier2Count(world));
}

/**
 * **晋升一个 NPC 到 tier2 —— 全仓唯一入口。**
 *
 * 判据顺序（**每一步失败都"什么都不改"**）：
 *
 * 1. `npcId` 非空 + `reason` 在闭集里 ⇒ 否则 `invalid`；
 * 2. 注册表认不认识他 ⇒ 不认识 `not_found`；
 * 3. 当前档位：已经是 tier2 ⇒ `already_tier2`（幂等）；tier3 ⇒ `tier3_fixed`（单向）；
 * 4. **名额**：`tier2Count >= TIER2_CAP` ⇒ `capacity_full`（**拒绝**，不淘汰、不挤走已有的）；
 * 5. **判据**：`tierPromoteTriggerOf` 现算一遍（**不信任调用方**；与计划阶段同一个判定）
 *    ⇒ 不成立 `not_eligible`；
 * 6. 写入：`world.npc[npcId].tier = PROMOTED_TIER` + `markNpcChanged`（两步相邻、中间无失败点）。
 *
 * ⚠️ 第 5 步**不是重复劳动**：它让本函数成为"可以被任何调用方安全直接调用"的唯一入口 ——
 * 而 `promoteTierEligible` 只是"扫一遍世界、逐条调它"。判定因此**只有一处**。
 *
 * ⚠️ 本函数**不产出任何事件**：晋升是记账，不是叙事事实（同 `promoteNpcPersistence` 的
 * D-052 口径 —— 玩家不该收到"某某被世界记住了"这种旁白）。
 */
export function promoteNpcTier(
  world: WorldState,
  npcId: string,
  reason: TierPromoteReason
): TierPromoteOutcome {
  if (!npcId || !isTierPromoteReason(reason)) return 'invalid';

  const def = npcDefOf(world, npcId);
  if (!def) return 'not_found';
  /* ③ 单向：已经够高的一律不动（tier2 幂等、tier3 是脚本线专属） */
  if (def.tier === PROMOTED_TIER) return 'already_tier2';
  if (def.tier > PROMOTED_TIER) return 'tier3_fixed';

  /* ④ 上限：满了就拒绝。**不淘汰已有的人**（用户明令），所以是一次干净的失败 */
  if (tier2Count(world) >= TIER2_CAP) return 'capacity_full';

  /* ⑤ 判据现算（唯一实现）—— 调用方绕不过去 */
  if (tierPromoteTriggerOf(world, npcId) === null) return 'not_eligible';

  /* ⑥ 写入：`world.npc` 一定存在（`newWorld` 为每位在册 NPC 建了 state） */
  const st = world.npc[npcId];
  if (!st) return 'not_found';
  st.tier = PROMOTED_TIER;
  markNpcChanged(world, npcId);          /* ★ 只此一处落盘（`world_npcs.tier` 列） */
  return 'promoted';
}

/**
 * 扫一遍世界：**所有够格的 `tier ≤ 1` 都晋升**（受名额约束），返回真正晋升的 id。
 *
 * ## 与应用阶段同序
 *
 * 遍历与排序**一个字都不在这里**（那是 `planTierPromotions` 的事）——
 * 于是"谁先占名额"在全仓**只有一个答案**。
 *
 * ## 为什么不需要 `events` / `ids` 参数
 *
 * 判据**只读世界状态**（core memory / 关键知识 / 关系），不读"本批事件" ——
 * 那三类状态的写入方（`deriveRelations` / `deriveObservation` / 传播）都在
 * `persistBatch` 之内或之前完成。所以签名与 `npc-promotion.planPromotions` 的
 * `PromotionContext` 不同：**这里没有"本批事件"这个输入**。
 *
 * ⚠️ 与 T-074 同一条接线理由：**空批也必须评估** ——
 * 关键知识的另一个写入方 T-055 传播挂在 `tickClock`，那一轮的 evolve 事件列表**可以是空的**。
 *
 * @returns 本次真正晋升的 id，按**计划顺序**（强度降序 → id 升序）
 */
export function promoteTierEligible(world: WorldState): string[] {
  const promoted: string[] = [];
  for (const item of planTierPromotions(world)) {
    if (promoteNpcTier(world, item.npcId, item.reason) === 'promoted') promoted.push(item.npcId);
  }
  return promoted;
}

/* ——— 说明：本模块**刻意没有**按天的节流（如 cognition 的 `dailyCallCap`）——
   名额上限（`TIER2_CAP`）本身就是节流：一旦占满就不再晋升，且是**永久**的
   （单向、不降级）。这与"今天想几次"不同 —— "谁够格成为重要人物"不该按天复位。 */
