/**
 * ★ **核心因果 NPC 的「开场脚本」** —— 「脚本结清了吗」的**唯一判据来源**（F-2 / T-075）。
 *
 * 依据：`TASKS.yaml` 的 followups **F-2**（用户 2026-09-23 裁决 = 候选 ①「闸门收窄」，
 * 取舍与代价见 `DECISIONS` **D-085**）与用户同一轮点名的三条口径：
 *   ① 闸门必须覆盖**第 12 刻收束前**；
 *   ② 收束后李慕白**照常可以移动**；
 *   ③ 判据的位置**不得**造成 `world-tick.ts` ↔ `npc-intent.ts` 的循环依赖。
 *
 * ============================================================================
 * 一、它要挡的坏法（**真实 API 活世界测试复现过**，不是理论风险）
 * ============================================================================
 *
 * `world-tick.tickCausal` 的开场戏收束判据是**状态式**的：
 *
 * ```
 * w.tick >= 12 && st.loc === 'jiushi'   ⇒  他回破庙 + 产出 world 事件
 * ```
 *
 * 而 `applyNpcIntents` 排在 `worldTick` 的**最前**（架构 §18.3 ①）。于是 AI 只要在收束
 * 之前把他移出酒肆，那次收束就不再成立 —— world 事件
 * 「悦来酒肆角落里那位青衣客，不知何时走了。没人见他起身。」**整条消失**。
 *
 * 证据两处：
 *   · `server/tests/m5e-invariant.test.ts` 的 `[L7]`（T-063 时期是"如实钉住"的钉子）；
 *   · `tools/probe-live-world-ai.cjs` 的真进程实测（2026-09-23）：
 *     A 组 tick=11 出现 `青衣剑客·李慕白走了过来。`，收束事件 **0 条**；
 *     对照 B 组（该轮 AI 没在收束前移动他）收束事件**恰好 1 条**。
 *
 * ============================================================================
 * 二、为什么判据是「**位置**」而不是「刻数」（本模块唯一的设计要点）
 * ============================================================================
 *
 * 直觉写法 `w.tick < 12` **漏掉第 12 刻**。理由（用户点名的时序）：
 *
 * ```
 * evolveWorldOnce： advanceTime(tick 11 → 12) → worldTick
 * worldTick：      applyNpcIntents  ← 此刻看到的已经是 tick === 12
 *                  tickNpcMove
 *                  tickCausal       ← 同一演化内才收束
 * ```
 *
 * ⇒ 第 12 刻那一次移动**同样**会让同一演化里的收束落空。把它算进去之后，
 * "什么时候可以动他"这件事与刻数的关系就不再重要 —— 重要的是**收束发生没有**：
 *
 * ```
 * 收束前：st.loc === 'jiushi'        ⇒ 拒绝他的位置类 Intent
 * 收束后：tickCausal 已写 'pomeao'   ⇒ 位置不在舞台 ⇒ 放行（收束后照常可动）
 * ```
 *
 * ★ **T-082 加的第三档（否则上面那条会变成陷阱）**：他收束后可以**再走回酒肆**
 * （那是他的位置，归他自己）。那时"位置在舞台"重新成立，而脚本**并没有**重新开始 ——
 * 于是判据里补了"**开场戏已收束**"这条一次性世界真值（`stored` fact）：
 *
 * ```
 * 已收束（事实为真）⇒ 无论他站在哪，都不再是"脚本未结清" ⇒ 闸门放行
 * ```
 *
 * 不补这一档的后果是**新引入的**：AI 把他带回酒肆之后，闸门会一直拒他的位置类 Intent
 * ⇒ 他被锁在酒肆里再也走不掉。而"收束后照常可移动"正是用户 2026-09-23 点名的口径。
 *
 * 这个判据顺带覆盖两种"刻数写法"必漏的情形：
 *   · **同演化内的先后**（`applyNpcIntents` 先于 `tickCausal`）——见上；
 *   · **`rest(3)` 跳过 12**（tick 11 → 14）：只要他还在舞台上，收束就还没发生。
 *
 * ⚠️ 它**不复制** `tickCausal` 里的字面量 `12`：判据里根本没有刻数。
 * 三个常量（舞台 / 落点 / 阈值）只是"同一份事实的具名副本"，由一条**结构守卫**
 * 钉住它们与 `tickCausal` 的源码逐字同源（改一处而漏另一处 ⇒ 那条守卫立刻红）。
 *
 * ============================================================================
 * 三、边界（四条，逐条都有定向断言）
 * ============================================================================
 *
 * 1. **只认领「有因果状态的 NPC」**：判据是 `st.patience !== undefined` ——
 *    与 `tickCausal` 开头那一行**同一判据**，不另造第二套"谁算核心 NPC"。
 *    （类判据 `lod.currentTierOf === 3` 归 cognition；本模块只管"他有没有开场脚本"。）
 * 2. **已离场 ⇒ 无脚本可破**：`st.departed` 为真时恒 `false` —— 那时他的位置已由
 *    离场那条线封在 `'shanxia'`，而离场事件**不依赖**他站在哪。
 * 3. **不读玩家 / 不掷骰 / 不看刻数**：纯读世界。于是它既不会把"谁在看"带进这条判定
 *    （D-033 决策二），也不会扰动任何随机序列（parity 的根据）。
 * 4. ★ **T-082：已收束 ⇒ 无论站在哪都放行**。判据读的是**世界真值闩**
 *    （`stored` fact `LIMUBAI_OPENING_CLOSED`，与 `tickCausal` 读的是**同一个**）——
 *    它是"这件事发生过没有"，**不是**"他现在站在哪"。不读它，闸门就会把
 *    收束后自己走回酒肆的他**锁死在酒肆**（见文件头 §二 的 T-082 那一段）。
 *    写入方只有 `world-tick.tickCausal` 一处，且只写 `true`（事实不可回退）。
 *
 * ============================================================================
 * 四、依赖方向（**为什么必须独立成模块**）
 * ============================================================================
 *
 * ```
 * world-tick.ts ──► npc-intent.ts        （既有：applyNpcIntents）
 * world-tick.ts ──► causal-script.ts ◄── npc-intent.ts   （本模块：两边都只依赖它）
 * ```
 *
 * 把判据写进 `world-tick.ts` 会造出 `world-tick ⇄ npc-intent` 的**循环**；
 * 写进 `npc-intent.ts` 则让"脚本的真相"住在消费方里（tickCausal 无从引用）。
 * 独立模块是唯一同时满足"两边共用"与"无环"的位置。
 *
 * ★ **T-082 之后依赖面多了一项**（如实登记，不是"悄悄放宽"）：本模块读**世界真值**，
 * 所以多 import 了 `facts.ts`（读口径 `evaluateFact`）与 `data/facts.ts`（闩的 id）。
 * 两者都在 domain 内部、且**无环**：`facts.ts` / `data/facts.ts` 既不认识本模块，
 * 也不认识 `world-tick` / `npc-intent`；`npc-intent.ts` 自己也早就用 `evaluateFact`
 * 校验 `prerequisite.factIds`（⑥ 那条），所以这不是新的依赖方向。
 */
import type { WorldState } from './types.ts';
/* ★ T-082：本模块从"只依赖类型"变成"还依赖世界真值的**读口径**" ——
   判据现在读的是 `stored` fact「开场戏已收束」（见下面 §三 ④ 与 §四）。
   两个 import 的方向都是 domain 内部、且**无环**：`facts.ts` 只认识 `types.ts` 与
   `data/facts.ts` + `persistence-change.ts`，它们都不认识本模块，也不认识 world-tick / npc-intent。 */
import { evaluateFact } from './facts.ts';
import { LIMUBAI_OPENING_CLOSED } from './data/facts.ts';

/**
 * 开场戏的**舞台**：他开场时坐着的那个地点。
 *
 * ⚠️ 与 `world-tick.tickCausal` 的收束判据 `st.loc === '<本常量>'` **必须逐字一致**，
 * 由 `tests/m5e-invariant.test.ts` 的 `[G5]` 结构守卫钉着（它读源码核对）。
 */
export const CAUSAL_OPENING_STAGE_LOC = 'jiushi';

/**
 * 开场戏的**落点**：收束时他走去哪（`tickCausal` 的 `st.loc = '<本常量>'`）。
 * 它不是给判据用的 —— 判据只看"还在不在舞台上"；它存在的意义是同一条结构守卫。
 */
export const CAUSAL_OPENING_CLOSE_LOC = 'pomeao';

/**
 * 收束的世界刻（`tickCausal` 的 `w.tick >= <本常量>`）。
 *
 * ⚠️ **本模块的判据刻意不用它**（理由见文件头 §二）—— 它只是具名同源常量，
 * 好让"有人改了阈值而没同步别处"这件事能被守卫抓住，而不是静默漂移。
 */
export const CAUSAL_OPENING_CLOSE_TICK = 12;

/**
 * 这个 NPC 的**开场脚本是否还没结清**（= 他的位置还可以被 AI 改写掉）。
 *
 * @returns `true` ⇒ 位置类 Intent 应当被 `npc-intent.checkNpcIntent` 拒绝
 *
 * ⚠️ **纯读**：不写世界、不掷骰、不看玩家、不看刻数（见文件头 §三）。
 * 取不到这个 NPC（`actor_unknown`）时返回 `false` —— 那种情况由 ② 那条校验负责拒，
 * 本判据不去兼判"他存不存在"（否则同一个坏形状会有两个理由，断言会变得无法定位）。
 *
 * ★ **T-082：③ 这条是新增的，而且必须排在"看位置"之前** ——
 * `LIMUBAI_OPENING_CLOSED` 是 `tickCausal` 在收束那一刻翻转的世界真值（同一个 id、
 * 同一套读口径），它一为真就**永远为真**。于是"他收束后又站在舞台上"不会被误判成
 * "脚本还没开场"（否则他会**被锁在酒肆**：位置类 Intent 被拒、tier3 又不参与随机游走）。
 */
export function causalScriptPending(world: WorldState, npcId: string): boolean {
  const st = world.npc[npcId];
  if (!st) return false;
  /* ① 与 `tickCausal` 的认领判据同一行（"谁被因果线驱动 = 谁有 patience"） */
  if (st.patience === undefined) return false;
  /* ② 已离场 ⇒ 没有开场脚本可破（离场事件不依赖他站在哪） */
  if (st.departed) return false;
  /* ③ ★ T-082：开场戏**已经收束**（世界真值闩）⇒ 脚本不再"待结清"，他站在哪都放行 */
  if (evaluateFact(world, LIMUBAI_OPENING_CLOSED).truth === true) return false;
  /* ④ 还在舞台上 ⇒ 收束尚未发生 */
  return st.loc === CAUSAL_OPENING_STAGE_LOC;
}
