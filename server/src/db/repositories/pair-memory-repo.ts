/**
 * ★ T-234 / D-253：NPC × 玩家 对话摘要（`npc_player_memory`）的**唯一**读写出口。
 *
 * 一行 = 某位 NPC 对某名玩家的一场对话留下的摘要（T-235 写：规则摘要 / 过闸后的 AI 摘要；
 * T-236 读：活跃区全文 + 目录区标题）。本文件只管「存得下、读得回、有上限、可复现」，
 * **不判断该不该写、写什么**（那是规则层 / 闸门的事）。
 *
 * ## 纪律
 * - 参数（每对上限、标题 / 正文字数）只在 `PAIR_MEMORY` 一处，导出给调用方与测试用。
 * - 写入前：去首尾空白 → **按 code point 截断**（不切坏代理对）→ `source` 闭集校验；
 *   不合格 ⇒ 返回 `null`、一行不写（不抛：后台摘要失败不该打断任何东西）。
 * - 写入后：同一对超过上限就淘汰，**淘汰序 = 读取序的反面**（`created_tick DESC, id DESC` 之外的全删）
 *   —— 同刻多条时删 id 小的，结果只取决于库里的数据，可复现。
 * - `last_used_tick` 只供诊断，**不参与排序 / 淘汰**（D-253：读一次就改序 ⇒ 不可复现）。
 * - 不自开事务：调用方可能已在 `transaction()` 里（node:sqlite 不支持嵌套 BEGIN）。
 *   写入是「INSERT + 一条 DELETE」，淘汰那条 DELETE 本身是幂等的，中途失败最坏多留一条、下次写入再收敛。
 */
import { getDb } from '../driver.ts';

/** 参数唯一出处（D-253） */
export const PAIR_MEMORY = Object.freeze({
  /** 每对（NPC × 玩家）最多留几条 */
  maxPerPair: 12,
  /** 标题上限（code point） */
  titleMax: 20,
  /** 正文上限（code point） */
  contentMax: 120
});

/** 来源闭集：规则摘要 / 过闸后的 AI 摘要 */
export const PAIR_MEMORY_SOURCES = Object.freeze(['rule', 'ai'] as const);
export type PairMemorySource = (typeof PAIR_MEMORY_SOURCES)[number];

export interface PairMemoryInput {
  npcId: string;
  playerId: string;
  title: string;
  content: string;
  source: PairMemorySource;
  /** 缺省 0；非整数按 0 */
  importance?: number;
  /** 世界刻（非负整数） */
  createdTick: number;
}

export interface PairMemoryRow {
  id: number;
  npcId: string;
  playerId: string;
  title: string;
  content: string;
  source: PairMemorySource;
  importance: number;
  createdTick: number;
  /** null = 还没进过 prompt */
  lastUsedTick: number | null;
}

export interface AppendResult {
  /** 新行 id */
  id: number;
  /** 这一行在淘汰后是否还在（插入的是比现存 12 条都旧的摘要时，它自己就是被淘汰的那条） */
  kept: boolean;
  /** 本次淘汰掉几条 */
  evicted: number;
}

/** 按 code point 截断（不切坏代理对；`'abc'.length` 式截断会把 emoji / 生僻字劈成半个） */
export function clipCodePoints(s: string, max: number): string {
  const cps = Array.from(s);
  return cps.length <= max ? s : cps.slice(0, max).join('');
}

function isSource(v: unknown): v is PairMemorySource {
  return typeof v === 'string' && (PAIR_MEMORY_SOURCES as readonly string[]).includes(v);
}

function isTick(v: unknown): v is number {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
}

function isId(v: unknown): v is string {
  return typeof v === 'string' && v !== '';
}

/**
 * 写一条摘要；返回 `null` = 输入不合格、一行没写。
 * 合格 ⇒ 截断后插入，再把这一对收敛到 ≤ `maxPerPair` 条。
 */
export function appendPairMemory(entry: PairMemoryInput): AppendResult | null {
  if (!entry || !isId(entry.npcId) || !isId(entry.playerId)) return null;
  if (!isSource(entry.source) || !isTick(entry.createdTick)) return null;
  if (typeof entry.title !== 'string' || typeof entry.content !== 'string') return null;
  const title = clipCodePoints(entry.title.trim(), PAIR_MEMORY.titleMax);
  const content = clipCodePoints(entry.content.trim(), PAIR_MEMORY.contentMax);
  if (title === '' || content === '') return null;
  const importance = Number.isSafeInteger(entry.importance) ? (entry.importance as number) : 0;

  const db = getDb();
  const ins = db
    .prepare(
      `INSERT INTO npc_player_memory (npc_id, player_id, title, content, source, importance, created_tick)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(entry.npcId, entry.playerId, title, content, entry.source, importance, entry.createdTick);
  const id = Number(ins.lastInsertRowid);

  const del = db
    .prepare(
      `DELETE FROM npc_player_memory
        WHERE npc_id = ? AND player_id = ?
          AND id NOT IN (
            SELECT id FROM npc_player_memory
             WHERE npc_id = ? AND player_id = ?
             ORDER BY created_tick DESC, id DESC
             LIMIT ?
          )`
    )
    .run(entry.npcId, entry.playerId, entry.npcId, entry.playerId, PAIR_MEMORY.maxPerPair);
  const evicted = Number(del.changes);

  const still = db.prepare('SELECT 1 AS v FROM npc_player_memory WHERE id = ?').get(id);
  return { id, kept: !!still, evicted };
}

function rowOf(r: Record<string, unknown>): PairMemoryRow {
  const lu = r['last_used_tick'];
  return {
    id: Number(r['id']),
    npcId: String(r['npc_id']),
    playerId: String(r['player_id']),
    title: String(r['title']),
    content: String(r['content']),
    source: isSource(r['source']) ? r['source'] : 'rule',
    importance: Number(r['importance']) || 0,
    createdTick: Number(r['created_tick']),
    lastUsedTick: typeof lu === 'number' ? lu : lu == null ? null : Number(lu)
  };
}

/**
 * 读这一对的摘要，新的在前（`created_tick DESC, id DESC`）。
 * `limit` 收在 [0, maxPerPair]；缺省 = maxPerPair。
 */
export function listPairMemory(npcId: string, playerId: string, limit: number = PAIR_MEMORY.maxPerPair): PairMemoryRow[] {
  const n = Number.isFinite(limit) ? Math.max(0, Math.min(PAIR_MEMORY.maxPerPair, Math.trunc(limit))) : PAIR_MEMORY.maxPerPair;
  if (n === 0) return [];
  const rows = getDb()
    .prepare(
      `SELECT * FROM npc_player_memory
        WHERE npc_id = ? AND player_id = ?
        ORDER BY created_tick DESC, id DESC
        LIMIT ?`
    )
    .all(npcId, playerId, n) as Array<Record<string, unknown>>;
  return rows.map(rowOf);
}

/** 记「这几条刚进过 prompt」（诊断用；不影响排序 / 淘汰）。返回实际改到几行 */
export function touchPairMemory(ids: readonly number[], tick: number): number {
  if (!isTick(tick)) return 0;
  const st = getDb().prepare('UPDATE npc_player_memory SET last_used_tick = ? WHERE id = ?');
  let n = 0;
  for (const id of new Set(ids)) {
    if (!Number.isSafeInteger(id)) continue;
    n += Number(st.run(tick, id).changes);
  }
  return n;
}

/**
 * ★ T-235：把同一场的**规则摘要**原地换成过闸后的 AI 摘要（同一行：id / created_tick / importance 不变 ⇒
 * 排序与淘汰口径不变，一场只占一条）。只换 `source='rule'` 且属于这一对的那行；
 * 输入不合格 / 那行已不在（被淘汰）/ 已经换过 ⇒ 返回 `false`、一行不改（不抛）。
 */
export function replacePairMemory(
  id: number, npcId: string, playerId: string,
  next: { title: string; content: string; source: PairMemorySource }
): boolean {
  if (!Number.isSafeInteger(id) || !isId(npcId) || !isId(playerId) || !next || !isSource(next.source)) return false;
  if (typeof next.title !== 'string' || typeof next.content !== 'string') return false;
  const title = clipCodePoints(next.title.trim(), PAIR_MEMORY.titleMax);
  const content = clipCodePoints(next.content.trim(), PAIR_MEMORY.contentMax);
  if (title === '' || content === '') return false;
  const r = getDb()
    .prepare(
      `UPDATE npc_player_memory SET title = ?, content = ?, source = ?
        WHERE id = ? AND npc_id = ? AND player_id = ? AND source = 'rule'`
    )
    .run(title, content, next.source, id, npcId, playerId);
  return Number(r.changes) === 1;
}

/** 删号级联：清掉这名玩家在所有 NPC 那里的摘要。返回删了几行 */
export function deletePairMemoryForPlayer(playerId: string): number {
  return Number(getDb().prepare('DELETE FROM npc_player_memory WHERE player_id = ?').run(playerId).changes);
}

/** 计数：不给 = 全表；给 npcId / playerId = 按其过滤（两个都给 = 这一对） */
export function countPairMemory(filter: { npcId?: string; playerId?: string } = {}): number {
  const db = getDb();
  const { npcId, playerId } = filter;
  let row: { n?: number } | undefined;
  if (npcId !== undefined && playerId !== undefined) {
    row = db.prepare('SELECT COUNT(*) AS n FROM npc_player_memory WHERE npc_id = ? AND player_id = ?').get(npcId, playerId) as { n?: number } | undefined;
  } else if (npcId !== undefined) {
    row = db.prepare('SELECT COUNT(*) AS n FROM npc_player_memory WHERE npc_id = ?').get(npcId) as { n?: number } | undefined;
  } else if (playerId !== undefined) {
    row = db.prepare('SELECT COUNT(*) AS n FROM npc_player_memory WHERE player_id = ?').get(playerId) as { n?: number } | undefined;
  } else {
    row = db.prepare('SELECT COUNT(*) AS n FROM npc_player_memory').get() as { n?: number } | undefined;
  }
  return Number(row?.n ?? 0);
}

/**
 * ★ T-238：世界重置时清空整张表。重置会让 NPC 的关系与记忆归零、世界刻回到 0，
 * 若摘要还在，就会出现「他不认得你，却记得和你聊过什么」，且 created_tick 落在新世界的「未来」。返回删了几行。
 */
export function clearAllPairMemory(): number {
  return Number(getDb().prepare('DELETE FROM npc_player_memory').run().changes);
}
