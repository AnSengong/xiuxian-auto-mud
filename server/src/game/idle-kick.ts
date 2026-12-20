/**
 * ★ **无操作自动下线**（T-106，Friends Alpha 运营规则，用户 2026-09-26：「30 分钟无任何操作，自动踢下线」）。
 *
 * ## 为什么需要它（与 World Idle Freeze 的分工）
 *
 * `world-idle.ts` 在"在线人数 = 0 超过 3 分钟"时冻结世界；而"在线"的判据是**心跳**
 * （`online = 1 AND last_seen > now - 90s`），页面开着就每 3 秒轮询一次 ——
 * 于是**一个忘了关的标签页**就能让世界一直跑。本模块只回答一个问题：
 * **这个人多久没有真操作了**。超过 `IDLE_KICK_MS`（默认 30 分钟），下一次轮询就把他请下线，
 * 世界随后按 Idle Freeze 的既有口径进入 grace → 冻结。
 *
 * ## 什么算"操作"（`noteActive` 的调用点，全部在 `routes/`）
 *
 * | 算 | 不算 |
 * |---|---|
 * | `POST /action`（一切游戏动作）· `POST /chat`（说话）· `POST /auth/guest`（进入 / 复归）· `POST /character/roll`（掷命） | `GET /world` 等轮询 · `GET /me` · `POST /presence` · 切换面板（纯前端，服务端看不见） |
 *
 * ⚠️ 轮询**绝不**算操作 —— 那正是本模块要区分的东西（定向断言钉着）。
 *
 * ## 踢下线之后（"粘性"是关键）
 *
 * 心跳入口 `markSeen()` 会把 `online` 置回 1。所以踢人不能只改一个字段 ——
 * 否则下一次轮询就把他拉回来了。做法：**会复活在线状态的读接口**（`GET /world` · `GET /me`）
 * 先问 `idleKickDue()`，到期就回 `409 idle_kicked`、**不再调 `markSeen`**；
 * 只有真操作（上表"算"的那一列）才会把他拉回来。前端收到 409 停止轮询、**保留令牌**
 * （游客没有令牌就等于丢了角色），回登录页；按「进入游戏」即原角色复归。
 *
 * ## 状态为什么在内存里（不落库）
 *
 * 它是**会话层**的事实，不是世界状态：服务重启时 `markAllOffline()` 本来就把全员置离线，
 * 重启后第一次见到某人就从那一刻起算（`idleMsOf` 的基线）—— 最坏情况是多给一个 30 分钟，
 * 不会误踢。于是不需要改 schema，也不进 parity / 世界快照。
 */
import { IDLE_KICK_MS } from '../shared/config.ts';

const lastActiveAt = new Map<string, number>();
let clock: () => number = () => Date.now();
let limitMs: number = IDLE_KICK_MS;

/** 玩家刚做了一次**真操作**（调用点见文件头的表） */
export function noteActive(playerId: string): void {
  lastActiveAt.set(playerId, clock());
}

/**
 * 这个人已经多久没操作了（毫秒）。
 * 从没记过（新进程第一次见到他）⇒ **从此刻起算**并返回 0 —— 宁可多给一段，不误踢。
 */
export function idleMsOf(playerId: string): number {
  const now = clock();
  const t = lastActiveAt.get(playerId);
  if (t === undefined) {
    lastActiveAt.set(playerId, now);
    return 0;
  }
  return Math.max(0, now - t);
}

/** 到没到该请下线的时候（`limitMs = 0` ⇒ 功能关闭，恒 false） */
export function idleKickDue(playerId: string): boolean {
  return limitMs > 0 && idleMsOf(playerId) >= limitMs;
}

/** 当前生效的上限（毫秒；0 = 关）。给响应体与启动日志用 */
export function idleKickLimitMs(): number {
  return limitMs;
}

/**
 * 被请下线时的响应体（三道闸共用这一份，配 HTTP 409）。
 * `idleMinutes` 给前端文案用（不在前端写死 30）；至少 1 —— 短上限（探针 / 测试）不会显示成"0 分钟"。
 */
export function idleKickedBody(): { ok: false; error: 'idle_kicked'; idleMinutes: number } {
  return { ok: false, error: 'idle_kicked', idleMinutes: Math.max(1, Math.round(limitMs / 60000)) };
}

/* ---------------- 仅供测试 / 探针 ---------------- */

/** 注入假时钟（`null` = 恢复 `Date.now`） */
export function setIdleKickClockForTest(fn: (() => number) | null): void {
  clock = fn ?? ((): number => Date.now());
}

/** 临时改上限（`null` = 恢复 `IDLE_KICK_MS`） */
export function setIdleKickLimitForTest(ms: number | null): void {
  limitMs = ms === null ? IDLE_KICK_MS : Math.max(0, Math.trunc(ms));
}

/** 清空全部记录 */
export function clearIdleActivityForTest(): void {
  lastActiveAt.clear();
}
