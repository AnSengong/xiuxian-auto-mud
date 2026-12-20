/**
 * 请求上下文 —— 让一次 HTTP 请求内（含它派发出去的 fire-and-forget AI 任务）产生的
 * 领域日志都带上同一个 `rid`（请求 id），事后能把 ACTION / DIALOGUE_* / COGNITION_* 等串起来。
 *
 * 只存 rid，不存任何玩家数据。世界时钟等定时器触发的日志没有请求上下文，自然不带 rid。
 */
import { AsyncLocalStorage } from 'node:async_hooks';

export interface RequestContext { rid: string }

export const requestContext = new AsyncLocalStorage<RequestContext>();

export function currentRid(): string | undefined {
  return requestContext.getStore()?.rid;
}
