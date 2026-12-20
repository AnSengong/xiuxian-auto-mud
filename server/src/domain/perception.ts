/**
 * Interpretation —— 「他看见了」 → 「他看懂成了什么」（M5-C / T-052）。
 *
 * 依据：架构 §11（NPC 理解能力）· §11.3（永不调 LLM）· §9.4（Knowledge 契约）·
 * D-057（provenance 不可编造）· D-059 / D-061（parity 口径）·
 * 用户 2026-09-21 的 T-052 施工口径（§一 ~ §二十五）。
 *
 * ============================================================================
 * 一、四层不要重新合并（本文件只负责第二层）
 * ============================================================================
 *
 * ```
 * Observation      「谁看见了？」           —— observation.ts（T-051，已落地）
 * Interpretation   「他实际看懂成了什么？」   —— 本文件（T-052）
 * Knowledge        「他最终相信/持有什么？」  —— facts.ts 的 NpcState.knowledge（T-050）
 * Propagation      「他怎么把它传给别人？」   —— T-055（**本轮不做**）
 * ```
 *
 * ★ **Observation eligibility ≠ Interpretation capability。**
 * 本模块**不决定谁在场**（那是 `witnessRoleOf` 的事，一个字节都不改）。
 * "他看不懂"**绝不**等于"他没观察到" —— 看不懂的人照样形成 Knowledge，
 * 只是那条 Knowledge 的 `perceived` 更粗。把这两件事混在一起，
 * 就会出现"凡人亲眼看着天上劈下一道光，却什么都没记住"这种荒谬的世界。
 *
 * ============================================================================
 * 二、唯一入口 + 它只能读什么（**绝对禁止上帝视角**）
 * ============================================================================
 *
 * 本模块对外只有**一个** Interpretation 原语：
 *
 * ```ts
 * interpretObservation(world, npcId, event, baseKnowledge) → NpcKnowledge
 * ```
 *
 * 它能读的东西**只有四类**（多一类都是越权）：
 *
 * | # | 允许 | 从哪来 |
 * |---|---|---|
 * | ① | 这个 NPC 自己的**当前**状态 | `npcDefOf()` —— 见下 §三 |
 * | ② | 这条**已经真实发生**的结构化事件 | `event.t` / `event.semantic` |
 * | ③ | 必要的静态规则表 | `data/perception.ts` |
 * | ④ | 调用方交进来的那条 **base Knowledge** | `observation.ts` 构造的 T-051 初值 |
 *
 * 它**不许**读：全局 Fact Registry（`evaluateFact` 的世界真值）、别的 NPC 的知识、
 * 玩家的知识、未发生的事件、任何 AI / LLM 推断。
 *
 * ★ 一句话记住：
 *
 * > **世界知道真相 ≠ NPC 理解了真相。**
 *
 * 所以本文件**不 import** `ai.ts`（理解永不调 LLM，架构 §11.3 / 铁律 8）、
 * **不 import** `facts.ts`（不去查世界真值，也不替谁写知识）、
 * **不 import** `relations.ts` / `npc-promotion.ts`（不写记忆 / 关系 / 不触发升格）。
 * 这几条各有源码级断言与变异探针钉着。
 *
 * ============================================================================
 * 三、能力一律读**当前值**（不是出身值）
 * ============================================================================
 *
 * T-046 / T-049 已经钉死：带 `0` 后缀的那几个字段是**出身初值**（只读不可变）；
 * "他现在懂不懂"必须看**当前值**。本模块因此**只**经
 * `npcDefOf(world, npcId)` 取当前值（`realm` / `currentOccupation` / `tier`），
 * 并且**一次都不去读**那几个出身属性（有源码守卫钉着这条 —— 写回出身值会当场变红）。
 *
 * ============================================================================
 * 四、具体名称不能凭空出现
 * ============================================================================
 *
 * 事件的语义标签可以带一个 `EventNameRef{id,label}`（例如 `青冥剑诀`）。规则是硬的：
 *
 * | 谁 | 看到什么 |
 * |---|---|
 * | 够格的人 | `named` 档：句子里填 `label` |
 * | 不够格的人 | `outside` 档：**连 `name` 都不碰**，只描述现象 |
 * | 任何人 | **永远看不到 `id`**（内部标识泄漏成世界观 = 明令禁止） |
 *
 * 判据只用**结构化字段**（`event.semantic.kind` + 当前修为 / 职业 + 静态门槛表），
 * **绝不**去看事件原文做 `includes` / 正则 / 关键词扫描 —— 那是**匹配文案**，
 * 改一次旁白就静默失效（T-025 / T-028 / T-051 各定过一次的同一条纪律）。
 * 本文件里连"读取事件自然语言"的写法都不出现（有源码守卫钉着）。
 *
 * ============================================================================
 * 五、失败 = 安全降级（**不是**丢 Observation）
 * ============================================================================
 *
 * 遇到任何"解释不了"的情形 —— 事件没有语义标签、语义标签没登记、世界的注册表不认识
 * 这个 npcId、名称字段形状是坏的 —— 一律**原样返回 base**：
 *
 * ```
 * Interpretation failure ≠ Observation failure
 * ```
 *
 * 他至少还知道"自己看见了一件事"（T-051 的原文）。**绝不**抛异常、绝不丢知识、
 * 绝不猜一个专业解释。这条由定向断言与变异探针（去掉 fallback）双重钉着。
 *
 * ============================================================================
 * 六、置信与重要度：v1 **一律沿用 T-051**（有意的保守）
 * ============================================================================
 *
 * - `confidence` 的语义是"**他对自己这条说法有多信**"，不是"这条说法离客观真相多近"。
 *   亲眼看见就必须高（0.9），哪怕他叫不出名字 —— 所以
 *   **"理解粒度低"绝不等于"confidence 必须低"**，把 `没看懂` 写成 `confidence -= 0.5`
 *   是错的（用户 §八 点名的反例）。
 * - `importance` 的语义是"这件事对他多值得记住"，与"他懂不懂"**无关**：
 *   伙夫看不懂剑诀，照样会记住"有人一剑劈掉了屋顶"。没有明确业务必要就不动它（用户 §九）。
 *
 * 所以 v1 只改 `perceived` —— 一个字段，一条规则，可被逐字节断言。
 * 谁要引入"认出名称 ⇒ 置信略降"这类规则（`inferred` 那一档，归 T-055），
 * 在本文件加一条**有据可依**的规则即可，但**不许**把它混进"没看懂"里。
 *
 * ============================================================================
 * 七、确定性
 * ============================================================================
 *
 * - **无随机**：不掷骰、不读时间（本文件里没有任何随机源 —— 有源码守卫钉着）。
 * - **无遍历顺序**：只看这一个 NPC 自己，不扫别人的知识。
 * - **与玩家无关**：本文件不 import 玩家类型，也不读在线名单 ——
 *   "有没有人在看"不改变任何 NPC 看懂成什么（与 T-048 的生成、T-051 的观察同一条红线）。
 * - ⇒ 同 NPC + 同 world 当前值 + 同事件 ⇒ **逐字节相同**的 interpretation。
 */
import type { EventNameRef, GameEvent, NpcKnowledge, WorldState } from './types.ts';
/* ★ 当前值的唯一来源：注册表把「运行时覆盖 → 出身初值」裁决在同一处。
   本文件**只**问它要当前值（出身值不是当前能力 —— 有源码守卫钉着）。 */
import { npcDefOf } from './npc-registry.ts';
import {
  capabilityOf, NAME_SLOT, passesGate, perceptionDef
} from './data/perception.ts';
import type { PerceptionLevel } from './data/perception.ts';

/* ============================================================================
 * 一、产出形状
 * ========================================================================== */

/**
 * 一次理解的产出 —— 「他看懂成了什么」。
 *
 * ⚠️ 它**不带 provenance**（`ref` / `sourceEventId` / `learnedAt` / …）：
 * 那些是 `base` 的，本模块只被允许改 `perceived` 一个字段。
 * 把 provenance 也放进这个结构，就等于邀请调用方"顺手重建一条来源" —— 不做。
 */
export interface PerceivedText {
  /** 这一条说法（来自闭集表；`named` 档只填过 `label` 一个槽） */
  perceived: string;
  /** 理解粒度（外行 / 行内 / 修士 / 认出了名称） */
  level: PerceptionLevel;
  /** 是否读出了事件携带的**具体名称**（`level === 'specialized'` 的标志位） */
  named: boolean;
}

/* ============================================================================
 * 二、结构化读「事件带来的具体名称」
 * ========================================================================== */

/**
 * 结构化读事件里的名称：**坏形状一律当成"没有名称"**（绝不抛）。
 *
 * 只认 `{id: 非空字符串, label: 非空字符串}`。多带的字段丢掉。
 * ★ 返回的是 `label` —— 内部 `id` 由本函数**在类型上就该看不见**：
 * 下面所有拼装只碰 label，于是"id 泄漏进 perceived"在结构上不可能发生。
 */
function readLabel(name: unknown): string | null {
  if (!name || typeof name !== 'object' || Array.isArray(name)) return null;
  const n = name as Partial<EventNameRef> & Record<string, unknown>;
  const id = n['id'];
  const label = n['label'];
  if (typeof id !== 'string' || id.trim() === '') return null;
  if (typeof label !== 'string' || label.trim() === '') return null;
  return label;
}

/* ============================================================================
 * 三、核心：一条事件 → 这一个 NPC 看懂成什么
 * ========================================================================== */

/**
 * 「这个 NPC 把这条事件看懂成了什么」。**纯函数**（只读 world），可单测。
 *
 * 返回 `null` 的唯一含义是：**没有可解释的结构化语义** ⇒ 调用方保留 T-051 的原文。
 * 它不是"失败" —— 绝大多数事件（走动 / 打招呼 / 进出）本就该人人看到同一句话。
 *
 * 判定顺序（每一步都只用结构化字段）：
 *
 * ```
 * ① 事件有没有语义标签？      没有 ⇒ null（安全降级）
 * ② 这个 kind 登记过吗？      没登记 ⇒ null（安全降级）
 * ③ 世界认识这个 npcId 吗？   不认识 ⇒ null（安全降级）
 * ④ 他够格吗？（当前修为 / 当前职业 vs 静态门槛表）
 *      不够格            ⇒ outside 档（**不碰 name**）
 *      够格 + 事件有名   ⇒ named 档（填 label，level = specialized）
 *      够格 + 事件无名   ⇒ informed 档（说不出是哪一门）
 * ```
 */
export function perceiveEvent(
  world: WorldState,
  npcId: string,
  event: GameEvent
): PerceivedText | null {
  const semantic = event ? event.semantic : undefined;
  if (!semantic || typeof semantic !== 'object') return null;

  /* ② 闭集判定：不认识的语义类别 ⇒ 安全降级（不是猜一个） */
  const rule = perceptionDef((semantic as { kind?: unknown }).kind);
  if (!rule) return null;

  /* ③ 当前值：**唯一**来源是注册表（运行时覆盖 → 出身兜底）。
        ⚠️ 这里刻意只用当前值 —— 出身不是当前能力（源码守卫钉着）。 */
  const def = npcDefOf(world, npcId);
  if (!def) return null;

  const qualified = passesGate(rule.gate, def.realm, def.currentOccupation);

  /* ④a 不够格：只描述现象。**连 name 都不读** —— 不够格的人不可能说出名称。 */
  if (!qualified) {
    return { perceived: rule.outside, level: 'generic', named: false };
  }

  /* ④b 够格且有名称：这是唯一允许出现具体名称的一档，且只填 label */
  const label = readLabel((semantic as { name?: unknown }).name);
  if (label !== null) {
    return {
      perceived: rule.named.replace(NAME_SLOT, label),
      level: 'specialized',
      named: true
    };
  }

  /* ④c 够格但事件没给名称：知道是哪一路，说不出哪一门 */
  const level = capabilityOf(def.realm, def.currentOccupation);
  return { perceived: rule.informed, level, named: false };
}

/* ============================================================================
 * 四、唯一入口：把 base Knowledge 变成"他理解后的" Knowledge
 * ========================================================================== */

/**
 * **T-052 的唯一 Interpretation primitive**。
 *
 * 谁调：`observation.ts`（T-051）—— 且**必须**在它构造出 base Knowledge 之后、写库之前。
 * 未来 T-055（传播 / 听说）若需要同一套理解，也调**这一个**（不许各写一套 interpret）。
 *
 * ## 它能改什么（就一个字段）
 *
 * ```
 * perceived     ← 可能被换成本 NPC 看懂后的那一句
 * 其余全部字段   ← 原样来自 base（含 ref / sourceType / sourceRef /
 *                  sourceEventId / learnedAt / learnedLoc / confidence / importance）
 * ```
 *
 * ★ **传进来的 `base` 一个字节都不被改**：返回的是**新对象**（浅拷贝 + 覆盖 perceived），
 * 所以调用方手里的 base 仍是原样 —— "Interpretation 篡改 provenance" 在结构上不可能。
 *
 * ★ 误解仍然是"**对真实 Event #id 的错误 / 不完整认知**"：`ref` 与 `sourceEventId`
 * 仍然指着那条真事件。**绝不**因为某个 NPC 理解错了就给它编一条假的事实引用。
 *
 * ## 安全降级（见文件头 §五）
 *
 * `perceiveEvent()` 返回 `null` 时**原样返回 base** —— 不抛、不丢、不猜。
 */
export function interpretObservation(
  world: WorldState,
  npcId: string,
  event: GameEvent,
  base: NpcKnowledge
): NpcKnowledge {
  const outcome = perceiveEvent(world, npcId, event);
  if (!outcome) return base;
  return { ...base, perceived: outcome.perceived };
}
