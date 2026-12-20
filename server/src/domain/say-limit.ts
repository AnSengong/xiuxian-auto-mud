/**
 * ★ T-251：say 发言限速（滑动窗口，每玩家）。
 *
 * 为什么放进程内存、不落库：它只防「刷屏」这一种滥用，重启清零无害；落库反而把每条被拒的话也写进表。
 * 被拒的话**不计入窗口**（等一会儿就能再说），也不产生 chat 事件、不入库。
 * 参数见 `data/chat-limits.ts`。
 */
import { SAY_RATE } from './data/chat-limits.ts';

const hits = new Map<string, number[]>();
/** 进程内最多记多少个玩家（防极端多玩家时内存无界；超出就清掉最旧的一半） */
const MAX_PLAYERS = 5000;

/** 这一句能不能说；能说就记入窗口。`now` 为毫秒时间戳（测试可注入）。 */
export function sayAllowed(playerId: string, now: number = Date.now()): boolean {
  const cutoff = now - SAY_RATE.windowMs;
  const list = (hits.get(playerId) ?? []).filter((t) => t > cutoff);
  if (list.length >= SAY_RATE.max) { hits.set(playerId, list); return false; }
  list.push(now);
  hits.set(playerId, list);
  if (hits.size > MAX_PLAYERS) {
    for (const k of [...hits.keys()].slice(0, Math.floor(MAX_PLAYERS / 2))) hits.delete(k);
  }
  return true;
}

/** 测试用：清空窗口 */
export function resetSayLimit(): void { hits.clear(); }
