/**
 * ★ C2-11d / D-310：破境资料 / 经历的 AI 展示缓存（表 `realm_ai_text`，见 schema.sql）。
 *
 * 一行 = 某位玩家的一个 rule-owned 实例的那一次改写。规则原文（玩家存档里的 note.text / 经历描述）是权威，
 * 这里只存「另一种说法」，由 runtime 在快照里**只读叠加**；规则层不读本表。
 *
 * 三个写口，对应三条纪律：
 *  · `claimRealmAiText`  —— 先记「机会用掉了」再发请求：同实例同 anchor 只能 claim 成功一次（重启也一样）；
 *                           anchor 不同 ⇒ 视为新实例，整行重置为 pending（旧实例的迟到回调随之失效）。
 *  · `settleRealmAiText` —— 只更新 **anchor 相同且仍在 pending** 的那一行（迟到回调不能覆盖新实例 / 已定稿）。
 *  · `deleteRealmAiTextForPlayer` —— 删号级联。
 * 读失败当成「没有」（展示缓存不能让快照出错）；写口的异常由调用方（runner）吞掉并回退规则文本。
 */
import { getDb } from '../driver.ts';

export type RealmAiSubtemplate = 'realm_note' | 'realm_experience';
export type RealmAiStatus = 'pending' | 'ok' | 'rejected' | 'failed';
const STATUSES: ReadonlySet<string> = new Set(['pending', 'ok', 'rejected', 'failed']);
export const REALM_AI_TEXT_MAX = 240;

export interface RealmAiTextRow {
  instanceId: string;
  subtemplate: RealmAiSubtemplate;
  anchor: string;
  status: RealmAiStatus;
  /** 只有 status === 'ok' 时才有 */
  text?: string;
}

/** 占用这一次机会。返回 true = 本次新占到（可以发请求）；false = 同实例同 anchor 已用过 */
export function claimRealmAiText(playerId: string, instanceId: string, subtemplate: RealmAiSubtemplate, anchor: string, now: number): boolean {
  const r = getDb().prepare(
    `INSERT INTO realm_ai_text (player_id, instance_id, subtemplate, anchor, status, text, requested_at, updated_at)
     VALUES (?, ?, ?, ?, 'pending', NULL, ?, ?)
     ON CONFLICT(player_id, instance_id) DO UPDATE SET
       subtemplate = excluded.subtemplate, anchor = excluded.anchor, status = 'pending', text = NULL,
       requested_at = excluded.requested_at, updated_at = excluded.updated_at
     WHERE realm_ai_text.anchor <> excluded.anchor`
  ).run(playerId, instanceId, subtemplate, anchor, now, now);
  return Number(r.changes) === 1;
}

/** 定稿（通过 ⇒ ok + 文本；否则 rejected / failed、文本为空）。返回是否真的写进了同实例同 anchor 的 pending 行 */
export function settleRealmAiText(playerId: string, instanceId: string, anchor: string,
  status: Exclude<RealmAiStatus, 'pending'>, text: string | null, now: number): boolean {
  const t = status === 'ok' && typeof text === 'string' && text.length > 0 && [...text].length <= REALM_AI_TEXT_MAX ? text : null;
  if (status === 'ok' && !t) return false;
  const r = getDb().prepare(
    `UPDATE realm_ai_text SET status = ?, text = ?, updated_at = ?
      WHERE player_id = ? AND instance_id = ? AND anchor = ? AND status = 'pending'`
  ).run(status, t, now, playerId, instanceId, anchor);
  return Number(r.changes) === 1;
}

/** 这名玩家的全部缓存行（每人至多 54 份资料 + 2 段经历）。读失败 ⇒ 空 */
export function listRealmAiText(playerId: string): RealmAiTextRow[] {
  try {
    const rows = getDb().prepare(
      'SELECT instance_id, subtemplate, anchor, status, text FROM realm_ai_text WHERE player_id = ?'
    ).all(playerId) as Array<Record<string, unknown>>;
    const out: RealmAiTextRow[] = [];
    for (const row of rows) {
      const status = String(row['status'] ?? '');
      const sub = row['subtemplate'];
      if (!STATUSES.has(status) || (sub !== 'realm_note' && sub !== 'realm_experience')) continue;
      const text = typeof row['text'] === 'string' && row['text'] !== '' ? row['text'] : undefined;
      out.push({
        instanceId: String(row['instance_id'] ?? ''), subtemplate: sub, anchor: String(row['anchor'] ?? ''),
        status: status as RealmAiStatus, ...(status === 'ok' && text ? { text } : {})
      });
    }
    return out;
  } catch {
    return [];
  }
}

/** 删号级联。返回删了几行 */
export function deleteRealmAiTextForPlayer(playerId: string): number {
  return Number(getDb().prepare('DELETE FROM realm_ai_text WHERE player_id = ?').run(playerId).changes);
}
