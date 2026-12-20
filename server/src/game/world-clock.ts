/**
 * 独立世界时钟（M4 / T-024）。
 *
 * 为什么需要它：M0~M3 的世界**只在玩家行动之后**演化（`runtime.runAction -> worldTick`），
 * 于是没人在线时世界是冻住的 —— PRD §38 的验收「离线一段时间后世界产生新 Event」不成立。
 *
 * 三条设计约束（都是 2026-09-16 用户拍板的，见 D-033）：
 *
 *  1. **世界只演化一次，与在线人数无关。** 所以本模块**不接收、也不传**任何玩家上下文，
 *     更不遍历在线玩家各跑一次 —— 那会让 NPC 走动速率随在线人数倍增，
 *     同一份世界出现 N 种速度。
 *  2. **进程停下，世界就停**（不补算停机期间）。重启后世界时间从存档继续，不回档。
 *     不补算的理由：一次重启会瞬间涌入大量事件与传闻，造出「没人看着也发生了很多事」的
 *     观感；而 M6 公网部署后进程常驻，已足够满足 §38 的验收。
 *  3. **本模块不碰数据库、不 import runtime**。演化与落库由调用方
 *     （`game/runtime.ts` 的 `evolveWorldOnce`）注入 —— 于是它可以在任何进程里
 *     被单测 / 探针直接驱动，也不存在循环依赖。
 *
 * ⚠️ 关于可观测性：定时器最容易被当成「看着像在跑」就算数，所以这里显式留了
 * `fires()`（已触发次数）与启动/停止/异常的日志。探针据此断言，而不是靠"等一会儿看看"。
 */
import { WORLD_TICK_MS } from '../shared/config.ts';

export interface WorldClockOptions {
  /** 演化间隔（毫秒）。缺省取 `shared/config.ts` 的 `WORLD_TICK_MS`（PRD §24-27：5~10 分钟） */
  intervalMs?: number;
  /**
   * 推进世界**一次**。由调用方提供，因为它要落库（那是 runtime 的职责）。
   * 返回值用于日志与探针核对：当前世界刻 + 本次产出的事件条数。
   */
  evolve: () => { tick: number; events: number } | Promise<{ tick: number; events: number }>;
  /** 日志出口（默认 console.log）。测试与探针可换掉它来收集证据 */
  log?: (line: string) => void;
}

export interface WorldClock {
  start(): void;
  stop(): void;
  isRunning(): boolean;
  /** 已触发次数。**这是"真的在跑"的可复现证据**，不是"看着像" */
  fires(): number;
  intervalMs(): number;
  drain(): Promise<void>;
  status(): {inFlight:boolean;busySkipped:number;errors:number};
}

/** 每多少次触发打一行日志。取 12：约等于一个游戏日，既不刷屏也不会几小时没动静 */
const LOG_EVERY = 12;

export function createWorldClock(opts: WorldClockOptions): WorldClock {
  const intervalMs = Math.max(1, opts.intervalMs ?? WORLD_TICK_MS);
  const log = opts.log ?? ((line: string) => { console.log(line); });

  let timer: ReturnType<typeof setInterval> | null = null;
  let fires = 0;
  let generation=0,pending:Promise<void>|null=null;
  let busySkipped=0,errors=0;
  function complete(r:{tick:number;events:number},stamp:number){
    if(stamp!==generation||!timer)return;
    fires++;
    if(fires%LOG_EVERY===1)log('[clock] 第 '+r.tick+' 刻 · 本轮 '+r.events+' 条事件 · 累计触发 '+fires+' 次');
  }
  function failed(e:unknown){log('[clock] 演化异常（本次跳过）：'+(e instanceof Error?e.message:String(e)));}

  return {
    start(): void {
      /* 幂等：重复 start 不该叠出第二个定时器（那是"世界演化速率翻倍"这种脏 bug 的来源） */
      if (timer) return;
      const stamp=++generation;

      timer = setInterval(() => {
        if(pending){busySkipped++;return;} // No backlog or catch-up during asynchronous evolution.
        try {
          const r = opts.evolve();
          if(r&&typeof (r as Promise<unknown>).then==='function'){
            const task=Promise.resolve(r).then(value=>complete(value,stamp),e=>{errors++;failed(e);}).then(()=>undefined);
            pending=task;void task.then(()=>{if(pending===task)pending=null;},()=>{if(pending===task)pending=null;});
          }else complete(r as {tick:number;events:number},stamp);
        } catch (e) {
          /*
           * 一次演化出异常不能让时钟停摆，更不能把进程带走。
           * 但必须**留痕**：静默吞掉会让"世界其实已经不转了"这件事只体现在玩家体感上。
           */
          errors++;failed(e);
        }
      }, intervalMs);

      /*
       * unref：时钟**不负责保住进程**。这样探针/测试里忘了 stop 也不会挂住 event loop，
       * 而真实服务里 HTTP server 本来就撑着进程，行为不受影响。
       */
      timer.unref?.();

      log('[clock] 世界时钟已启动：每 ' + intervalMs + ' ms 演化一次（1 次 = 1 个时辰 · 无玩家上下文）');
    },

    stop(): void {
      generation++;
      if (!timer) return;
      clearInterval(timer);
      timer = null;
      /* 停止时说清"一共转过多少次"—— 否则"停干净了吗"这件事无从核对 */
      log('[clock] 世界时钟已停止（累计触发 ' + fires + ' 次）');
    },

    isRunning(): boolean { return timer !== null; },
    fires(): number { return fires; },
    intervalMs(): number { return intervalMs; },
    drain():Promise<void>{return pending?.then(()=>undefined,()=>undefined)??Promise.resolve();},
    status(){return {inFlight:pending!==null,busySkipped,errors};}
  };
}
