/**
 * ★ **World Idle Freeze**（Friends Alpha 运营规则，2026-09-24）—— 无人在线时暂停世界。
 *
 * ## 它要解决什么
 *
 * 3~10 人的共享世界如果 24 小时空转，一夜之间就会自己跑掉几十个时辰、大量 NPC 行动、
 * 世界演化、动态机会与 AI 调用 —— 而这些**没有一个玩家看见过**。本模块只做一件事：
 *
 * ```
 * 在线玩家 > 0            ⇒ running      （世界按当前规则运行，频率一个字不改）
 * 在线玩家 = 0 且未超 grace ⇒ idle_grace  （**不立即暂停**：容忍刷新 / 断网 / 切后台）
 * 在线玩家 = 0 且已超 grace ⇒ frozen      （tick / 演化 / NPC 行动 / 后台 AI 全部不推进）
 * ```
 *
 * ## 三条边界（每一条都决定"最小改动"能不能成立）
 *
 * 1. **纯状态机，没有定时器、没有 IO。** 在线人数与当前刻都由调用方**注入**
 *    （`game/runtime.ts` 注入 `countOnlinePlayers()` 与 `WORLD.tick`）——
 *    于是它可以在任何进程里被单测直接驱动，也不存在"自己的 timer 忘了停"这种坏法。
 *    推进由 `startWorldIdleWatch()` 的**一个** `setInterval` 负责（与 `world-clock` 同一条纪律：
 *    `unref()`，不负责保住进程）。
 *
 * 2. **不新增第二套"在线人数"。** 判据是注入进来的那一个函数，而它在
 *    `db/repositories/player-repo.ts` 里与 `isPlayerOnline()` / `listPlayersAt()`
 *    **共用同一条 SQL 条件**（`online = 1 AND last_seen > now - STALE_MS`）。
 *
 * 3. **绝不因为自己出问题而中断玩法。** 在线人数读不出来（库异常等）⇒ 保持现状、
 *    留一行痕，**不抛**给调用方 —— 与"AI 挂了不能让玩法中断"同一条纪律。
 *
 * ## 与"重启 / 补算"的关系
 *
 * 状态是**运行时的**（running / idle_grace / frozen），权威世界状态仍然只是那个
 * 持久化的 `world tick`。所以：
 *   · 进程停下世界就停（既有事实），重启后**不补算**任何离线时间；
 *   · 重启时若没有在线玩家 ⇒ 起手判一次即进入 grace，`WORLD_TICK_MS`（默认 10 分钟）
 *     远大于 grace（默认 3 分钟）⇒ 实际上冻结**先于**第一次 tick 到来，
 *     也就是"没有发生任何 catch-up"。
 *
 * ⚠️ 本模块**没有** `resume` 的独立入口：恢复的唯一判据就是"在线人数 > 0"，
 * 由 `evaluate()` 一处判定（玩家心跳 / 重新进页时由 `noteActivity()` 立刻触发一次）。
 */

/** 世界闲置状态。只有三态，没有第四态（也不允许出现"半冻结"这种中间态）。 */
export type WorldIdleState = 'running' | 'idle_grace' | 'frozen';

export interface WorldIdleOptions {
  /** 总开关（`WORLD_IDLE_FREEZE_ENABLED`）。关掉 ⇒ 状态恒为 `running`、零日志。 */
  enabled: boolean;
  /** 无人在线后**允许继续运行**的宽限期（毫秒）。0 = 立刻冻结。 */
  graceMs: number;
  /** **在线人数的唯一权威来源**（注入 ⇒ 本模块不碰数据库、不自造第二套在线口径） */
  onlineCount: () => number;
  /** 当前世界刻（只为日志与诊断；**不参与任何判定**） */
  tick: () => number;
  /** 时钟（毫秒）。测试注入假时钟即可获得确定性 */
  now?: () => number;
  /** 日志出口（默认 `console.log`）。只在**状态变化**时打一行，绝不按 tick 刷屏 */
  log?: (line: string) => void;
}

export interface WorldIdleStatus {
  state: WorldIdleState;
  frozen: boolean;
  /** 最近一次**成功**读到的在线人数（还没读过 = `null`，不是 0） */
  onlinePlayers: number | null;
  graceMs: number;
  /** 宽限期到点时刻（仅 `idle_grace` 有值） */
  graceUntilMs: number | null;
  /** 距离冻结还剩多少毫秒（`running` = null；`frozen` = 0） */
  freezeInMs: number | null;
}

export interface WorldIdleController {
  /** **唯一的判据**：世界现在是否冻结（`evolveWorldOnce` 只问这一句） */
  isFrozen(): boolean;
  state(): WorldIdleState;
  status(): WorldIdleStatus;
  /**
   * 判定一次。`nowMs` 缺省用注入的时钟（测试可以喂一个确定的时刻）。
   * 返回**是否发生了状态迁移**（running↔grace↔frozen）——
   * 于是"有没有抖动"可以被断言，而不是靠读日志。
   */
  evaluate(nowMs?: number): boolean;
  /** 有玩家刚刚活跃（心跳 / 进页）的**即时信号**：内部走同一个 `evaluate()` */
  noteActivity(): boolean;
  /** 装配点（`bootstrap()`）用：回到 `running` 且不保留宽限期（**不落库、不影响世界**） */
  reset(): void;
}

export function createWorldIdleController(opts: WorldIdleOptions): WorldIdleController {
  const enabled = opts.enabled;
  const graceMs = Math.max(0, Math.trunc(opts.graceMs));
  const now = opts.now ?? ((): number => Date.now());
  const log = opts.log ?? ((line: string): void => { console.log(line); });

  let state: WorldIdleState = 'running';
  let graceUntilMs: number | null = null;
  let lastOnline: number | null = null;

  /** 唯二的日志之一：恢复。`players` 拿不到时用 `?`（不猜） */
  function resume(players: number | null, why: string): void {
    state = 'running';
    graceUntilMs = null;
    log('[world-idle] resumed tick=' + opts.tick()
      + ' players=' + (players === null ? '?' : players)
      + (why ? ' · ' + why : ''));
  }

  function evaluate(nowMs: number = now()): boolean {
    if (!enabled) {
      /* 关掉时**任何**状态下都回到 running（否则"关掉开关却还是冻着"会变成一个谜） */
      if (state === 'running') return false;
      resume(null, 'WORLD_IDLE_FREEZE_ENABLED=0');
      return true;
    }

    let n: number;
    try {
      n = opts.onlineCount();
    } catch (e) {
      /*
       * ⚠️ 读不出在线人数**绝不**等价于"没人在线"：那会让一次库抖动直接把世界冻住。
       * 保持现状 + 留一行痕即可（这条路径不参与断言，也不改世界）。
       */
      log('[world-idle] online check failed: ' + (e instanceof Error ? e.message : String(e)));
      return false;
    }
    lastOnline = n;

    if (n > 0) {
      if (state === 'running') return false;
      resume(n, '');
      return true;
    }

    /* n === 0 */
    if (state === 'running') {
      state = 'idle_grace';
      graceUntilMs = nowMs + graceMs;
      /* 与规格的日志口径逐字一致（不刷屏：只在状态变化时一行） */
      log('[world-idle] grace started players=0');
      return true;
    }
    if (state === 'idle_grace' && nowMs >= (graceUntilMs ?? nowMs)) {
      state = 'frozen';
      graceUntilMs = null;
      log('[world-idle] frozen tick=' + opts.tick());
      return true;
    }
    return false;
  }

  return {
    isFrozen(): boolean { return state === 'frozen'; },
    state(): WorldIdleState { return state; },

    status(): WorldIdleStatus {
      const frozen = state === 'frozen';
      return {
        state,
        frozen,
        onlinePlayers: lastOnline,
        graceMs,
        graceUntilMs,
        freezeInMs: state === 'running'
          ? null
          : (graceUntilMs === null ? 0 : Math.max(0, graceUntilMs - now()))
      };
    },

    evaluate,
    /* 即时信号走**同一个判定**（此刻 `touchSeen` 已经写过库 ⇒ 这位玩家已经在计数里），
       于是"上线即恢复"不需要第二条判据、也不会与 watchdog 打架。 */
    noteActivity(): boolean { return evaluate(); },

    reset(): void {
      state = 'running';
      graceUntilMs = null;
      lastOnline = null;
    }
  };
}
