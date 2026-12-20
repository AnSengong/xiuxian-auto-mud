import { finishEscort } from './escort.ts';
/**
 * Action Kernel —— Action Gateway 的扩展点。
 *
 * 它存在的唯一理由：让「新增一个动作」**不再需要修改任何既有文件**。
 *   新动作 = 新建 domain/actions/<name>.ts
 *          + 在文件末尾 registerAction(...)
 *          + 在 actions.ts 顶部加一行副作用 import
 * 注册表本身不动，所以多个 TASK 可以各写各的动作模块而互不冲突 ——
 * 这正是 T-014「扩展点前置」要买到的东西。
 *
 * 依赖方向严格单向：
 *   actions.ts -> actions/*.ts -> action-kernel.ts -> {store, world-tick, ai}
 * kernel **不** import actions.ts（否则成环）。
 *
 * 与 domain 的其余部分一样：**无 IO**，不碰数据库、不发网络请求，可完整单测。
 */
import type { Action, ActionType, GameEvent, GameState } from './types.ts';
import { advanceTime } from './store.ts';
import { tickClock, worldTick, tickPlayerContext } from './world-tick.ts';

/**
 * 动作处理函数签名 —— 统一为 `(state, events, action)`。
 *
 * 各动作从 action 里取自己需要的字段（dir / id / name / text），
 * 于是注册表可以是一张同构的表，不必为每个动作定制调用形式。
 * 迁移时既有函数体**一字未改**，只把取参方式换成从 action 上取。
 */
export type ActionHandler = (state: GameState, events: GameEvent[], action: Action) => void;

const TABLE = new Map<ActionType, ActionHandler>();

/** 注册动作实现。各动作模块在**模块求值时**调用（见 actions.ts 的副作用导入）。 */
export function registerAction(type: ActionType, handler: ActionHandler): void {
  TABLE.set(type, handler);
}

/** 取 handler；未注册返回 undefined，由 Gateway 决定报什么错 */
export function getActionHandler(type: string): ActionHandler | undefined {
  return TABLE.get(type as ActionType);
}

/** 已注册的动作类型（诊断用；`tools/probe-dead-exports.cjs` 也看得到这个引用） */
export function registeredActions(): ActionType[] {
  return [...TABLE.keys()];
}

/* ================= 动作共享基础设施 ================= */

/**
 * 推进世界时间 + 场景演化。**所有动作共用这一份**。
 *
 * 每个 tick 都要跑一次时钟判定（`tickClock`），否则一次 `rest` 跨 3 个 tick
 * 会让「每 6 个时辰生成传闻」「每 10 个时辰耐心减一」这类周期判定被整步跳过
 * （审计 P1-1）。场景演化（NPC 走动、环境、因果）仍是每次行动一次，避免刷屏。
 *
 * 时间推进本身复用 `store.advanceTime`，不在这里手抄一份循环。
 */
export function afterAction(state: GameState, events: GameEvent[], steps = 1): void {
  state.acted = true;
  /*
   * ★ **T-174b：真实时间模型**（`state.now` 由 runtime 注入 ⇒ 生产路径；设计稿 `docs/TIME-MODEL-SPEC.md` §2.1）。
   *
   * 世界钟只按真实时间走（`evolveWorldOnce`，每 `WORLD_TICK_MS` 一拍）：NPC 走动 / 本职 / 传播 / 因果 / 场景
   * 全在钟上跑，**玩家的动作不再推进全服时辰**（审查 P0-1：任何人的任何动作都把所有人的世界往前推）。
   * 动作这一侧只跑**需要这名玩家在场**的那几件（环境白描 · 李慕白的私密台词），不推时辰、不动 NPC。
   *
   * 没注入 `now`（parity 探针 · 规则测试）⇒ 下面这条**确定性驱动**：每个成立的动作推进 `steps` 个时辰 + 一次演化。
   * 规则（NPC 怎么走、消息怎么传）在两种驱动下是同一套函数；变的只是谁来调、多久调一次。
   */
  if (state.now !== undefined) {
    tickPlayerContext(state, events);
    return;
  }
  advanceTime(state.world, steps, (w) => {
    tickClock({ player: state.player, world: w }, events);
  });
  worldTick(state, events);
}

/* 注：原先这里有个 `npcsAtLoc(state, loc)`（转发 `store.npcsAt`）。
   T-071 之后，"此地有谁 + 他们叫什么"一律经 `npc-registry.npcDefsAt` 一次解析完
   （静态之外的人也要解析得出来），它仅有的两个调用方都改走了那条路 ——
   留着它就会变成一条新的零引用导出（`tools/probe-dead-exports.cjs` 会报）。 */

/** 死亡收尾。由 Gateway 在动作结束后统一调用（不是玩家能主动发起的动作）。 */
export function onDeath(state: GameState, events: GameEvent[]): void {
  finishEscort(state.world, state.player, events, false);
  const p = state.player;
  p.hp = 0;
  events.push({ t: 'epic', text: '你眼前一黑。', loc: p.loc, actor: p.id, memo: true });
  events.push({
    t: 'sys',
    text: events.some(e => e.t === 'combat_start' && e.loc === 'qingyun_shilian' && e.foeKind === 'beast' && e.actor === p.id) ? '你醒在悦来酒肆。掌柜没问，只给你端了碗粥：“山还在，人也还在。”' : '再醒来时，你在悦来酒肆的后院。王掌柜蹲在旁边，往你嘴里灌了口热汤。',
    loc: 'jiushi', actor: p.id
  });

  p.loc = 'jiushi';
  p.hp = Math.round(p.hpMax * 0.3);
  const fee = Math.min(p.stones, 20);
  p.stones -= fee;
  if (fee > 0) {
    events.push({ t: 'bad', text: '他抹了把手：' + fee + ' 块灵石，医药钱。', loc: 'jiushi', actor: p.id });
  }
}
