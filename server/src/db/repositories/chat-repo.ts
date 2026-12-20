/**
 * Chat Repository —— 附近聊天。
 * 可见范围 = 同地点。这是 M2「附近聊天」的全部实现依据。
 *
 * 真人试玩第二轮（P2）：加「对谁说」三个可空列（target_id / target_type / target_name）。
 * NULL = 对附近所有人说（既有语义，存量行不需要任何迁移）。
 * target_name 由服务端在写入前解析成显示名 —— 读侧（前端）只渲染、不查表（铁律 6）。
 */
import { getDb } from '../driver.ts';

/** 交谈对象（可空：undefined = 对附近所有人说） */
export interface ChatTarget {
  type: 'player' | 'npc';
  id: string;
  name: string;
}

export interface StoredChat {
  id: number;
  at: number;
  speaker: string;
  actor: string;
  loc: string;
  text: string;
  targetId?: string;
  targetType?: 'player' | 'npc';
  targetName?: string;
}

function rowToChat(r: Record<string, unknown>): StoredChat {
  const out: StoredChat = {
    id: Number(r['id'] ?? 0),
    at: Number(r['at'] ?? 0),
    speaker: String(r['speaker'] ?? ''),
    actor: String(r['actor'] ?? ''),
    loc: String(r['loc'] ?? ''),
    text: String(r['text'] ?? '')
  };
  /* 与 event-repo 的 cause_event_id 同一条往返对称纪律：
     NULL 不写字段，读回来 === undefined，"没对象"在数据里看得出来。 */
  if (r['target_id'] !== null && r['target_id'] !== undefined) out.targetId = String(r['target_id']);
  if (r['target_type'] !== null && r['target_type'] !== undefined) {
    out.targetType = String(r['target_type']) === 'npc' ? 'npc' : 'player';
  }
  if (r['target_name'] !== null && r['target_name'] !== undefined) out.targetName = String(r['target_name']);
  return out;
}

export function appendChat(
  speaker: string,
  actor: string,
  loc: string,
  text: string,
  target?: ChatTarget
): number {
  const db = getDb();
  db.prepare(
    'INSERT INTO chat_messages (at, speaker, actor, loc, text, target_id, target_type, target_name) VALUES (?,?,?,?,?,?,?,?)'
  ).run(
    Date.now(), speaker, actor, loc, text,
    target?.id ?? null,
    target?.type ?? null,
    target?.name ?? null
  );
  const row = db.prepare('SELECT last_insert_rowid() AS id').get() as { id?: number } | undefined;
  return Number(row?.id ?? 0);
}

/**
 * ★ T-251：清理聊天记录 —— 超过 `days` 天的删掉；每个地点只留最新 `perLoc` 行。
 * 返回删了几行（调用方只记日志）。不动近期消息：`chatRecent` 的 30 分钟窗口远在保留期内。
 */
export function pruneChat(nowMs: number, days: number, perLoc: number): number {
  const db = getDb();
  let n = Number(db.prepare('DELETE FROM chat_messages WHERE at < ?').run(nowMs - days * 86_400_000).changes);
  const locs = db.prepare('SELECT loc FROM chat_messages GROUP BY loc HAVING COUNT(*) > ?').all(perLoc) as Array<{ loc: string }>;
  for (const { loc } of locs) {
    n += Number(db.prepare(
      'DELETE FROM chat_messages WHERE loc = ? AND id <= (SELECT id FROM chat_messages WHERE loc = ? ORDER BY id DESC LIMIT 1 OFFSET ?)'
    ).run(loc, loc, perLoc).changes);
  }
  return n;
}

export function chatSince(since: number, loc: string, limit = 60): StoredChat[] {
  const rows = getDb()
    .prepare('SELECT * FROM chat_messages WHERE id > ? AND loc = ? ORDER BY id ASC LIMIT ?')
    .all(since, loc, limit) as Array<Record<string, unknown>>;
  return rows.map(rowToChat);
}

/**
 * 刚走进一个地点时拉「最近一小段」聊天。
 *
 * 为什么不直接用 chatSince(0)：那是全量历史，房间越老越长。
 * 为什么不沿用上一个地点的游标：id 是全局空间，换地点后游标语义就错了
 * （组 A 修正：之前前端换地点既不重置游标也不清空列表，
 *  导致旧地点的聊天被带走、新地点的历史又收不到）。
 * 这里用**时间窗 + 条数**双限，语义清楚且与 id 空间无关。
 */
export function chatRecent(loc: string, limit = 40, windowMs = 30 * 60 * 1000): StoredChat[] {
  const rows = getDb()
    .prepare('SELECT * FROM chat_messages WHERE loc = ? AND at > ? ORDER BY id DESC LIMIT ?')
    .all(loc, Date.now() - windowMs, limit) as Array<Record<string, unknown>>;
  return rows.map(rowToChat).reverse();
}

/**
 * 某地点当前最新的聊天 id（**不受时间窗限制** —— 是"增量从哪继续"的锚点）。
 *
 * 真人试玩第二轮（P1/F）的修复点：`GET /chat/recent` 把它作为 `cursor` 一并下发，
 * 前端**无论 messages 是否为空都**用它对齐游标。此前前端在"最近窗口内没人说话"
 * 时把游标留在 0，之后每 3 秒的增量轮询就变成 `since=0` 全量扫描该地点历史
 * （服务端 chatSince 没有时间窗），既浪费带宽又把 30 分钟窗外的旧话拉了回来。
 */
export function lastChatId(loc: string): number {
  const row = getDb()
    .prepare('SELECT COALESCE(MAX(id), 0) AS id FROM chat_messages WHERE loc = ?')
    .get(loc) as { id?: number } | undefined;
  return Number(row?.id ?? 0);
}
