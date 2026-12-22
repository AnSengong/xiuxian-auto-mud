/**
 * ★ T-251：玩家 say 聊天的限速与保留 —— 唯一参数入口（AnSen 2026-10-09 定：8 句 / 10 秒；保留 7 天 + 每地点行数上限）。
 *
 * 数据只负责「是多少」，规则在 `domain/say-limit.ts`（限速）与 `db/repositories/chat-repo.ts` / `event-repo.ts`（清理）。
 * 起因：T-244 压测（tools/ai-playtest/say-pressure.mts）3000 句 3000 全收、每句约 1.7KB、无限速无保留 ——
 * 一人刷 10 万句约 170MB。
 */
export const SAY_RATE = Object.freeze({
  /** 滑动窗口内最多几句 */
  max: 8,
  /** 窗口长度（毫秒） */
  windowMs: 10_000
});

export const CHAT_RETENTION = Object.freeze({
  /** 聊天记录保留天数（按真实时间） */
  days: 7,
  /** 每个地点最多保留几行（chat_messages 与 world_events 里 kind='chat' 的行各自按此封顶） */
  perLoc: 500,
  /** 两次清理之间至少隔多久（毫秒）：开机一次，之后随世界时钟顺带，不阻塞玩家请求 */
  everyMs: 60 * 60 * 1000
});

/** 超限时玩家看到的话（服务端拼，前端只显示） */
export const SAY_TOO_FAST_TEXT = '说得太快了，歇口气再说。';
