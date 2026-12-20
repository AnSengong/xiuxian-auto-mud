/**
 * ★ T-237 / D-260：NPC 自述事实（`npc_self_facts`）的**唯一**读写出口。
 *
 * 一行 = 某位 NPC 第一次亲口说出的一条关于自己的事。本文件只管「存得下、读得回、**不可覆盖**」，
 * **不判断该不该锁**（那是 `domain/self-facts.judgeSelfFacts` 的事；写库由对话装配层在回复被采纳后调用）。
 *
 * ## 纪律
 * - 写入 = `INSERT OR IGNORE`：同一 (npc_id, fact_key) 第二次写**不改原值**（返回 false）。
 * - 写入前：键 / 来源闭集校验、去首尾空白、按 code point 截断到 40 字；不合格 ⇒ 返回 false、一行不写（不抛）。
 * - ⚠️ 铁律 3：读它的只能是"组装 prompt / 自述裁决"，**不许**进任何判定 / 剧情 / 数值（有源码守卫）。
 */
import { getDb } from '../driver.ts';

export const SELF_FACT_REPO = Object.freeze({ valueMax: 40 });

/** 键闭集（与 `domain/self-facts.ALL_SELF_FACT_KEYS` 逐项相同，有断言；db 层不反向依赖规则层） */
export const SELF_FACT_ROW_KEYS = Object.freeze(['origin', 'master', 'age_band', 'past_event:1', 'past_event:2', 'past_event:3'] as const);
export const SELF_FACT_SOURCES = Object.freeze(['preset', 'ai'] as const);
export type SelfFactSource = (typeof SELF_FACT_SOURCES)[number];

export interface SelfFactInput {
  npcId: string;
  factKey: string;
  value: string;
  firstTick: number;
  source: SelfFactSource;
  sourceRef?: string;
}

export interface SelfFactRow {
  npcId: string;
  factKey: string;
  value: string;
  firstTick: number;
  source: SelfFactSource;
  sourceRef: string | null;
}

function clipCodePoints(s: string, max: number): string {
  const cps = Array.from(s);
  return cps.length <= max ? s : cps.slice(0, max).join('');
}

/** 锁一条。返回 true = 真的写进去了；false = 不合格 / 已有（不覆盖） */
export function lockSelfFact(f: SelfFactInput): boolean {
  if (!f || typeof f.npcId !== 'string' || f.npcId === '') return false;
  if (!(SELF_FACT_ROW_KEYS as readonly string[]).includes(f.factKey)) return false;
  if (!(SELF_FACT_SOURCES as readonly string[]).includes(f.source)) return false;
  if (typeof f.firstTick !== 'number' || !Number.isSafeInteger(f.firstTick) || f.firstTick < 0) return false;
  if (typeof f.value !== 'string') return false;
  const value = clipCodePoints(f.value.trim(), SELF_FACT_REPO.valueMax);
  if (value === '') return false;
  const r = getDb()
    .prepare(
      `INSERT OR IGNORE INTO npc_self_facts (npc_id, fact_key, value, first_tick, source, source_ref)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(f.npcId, f.factKey, value, f.firstTick, f.source, typeof f.sourceRef === 'string' ? f.sourceRef : null);
  return Number(r.changes) > 0;
}

/** 读某位 NPC 的全部已锁事实（fact_key 升序 —— 稳定） */
export function listSelfFacts(npcId: string): SelfFactRow[] {
  const rows = getDb()
    .prepare('SELECT * FROM npc_self_facts WHERE npc_id = ? ORDER BY fact_key ASC')
    .all(npcId) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    npcId: String(r['npc_id']),
    factKey: String(r['fact_key']),
    value: String(r['value']),
    firstTick: Number(r['first_tick']),
    source: r['source'] === 'preset' ? 'preset' : 'ai',
    sourceRef: r['source_ref'] == null ? null : String(r['source_ref'])
  }));
}

/** 计数：不给 = 全表；给 npcId = 这一位 */
export function countSelfFacts(npcId?: string): number {
  const db = getDb();
  const row = (npcId === undefined
    ? db.prepare('SELECT COUNT(*) AS n FROM npc_self_facts').get()
    : db.prepare('SELECT COUNT(*) AS n FROM npc_self_facts WHERE npc_id = ?').get(npcId)) as { n?: number } | undefined;
  return Number(row?.n ?? 0);
}

/**
 * ★ T-238：世界重置时清空整张表（与 `clearAllPairMemory` 同一时机）。
 * 重置后 NPC 回到出身初值、升格的路人消失；他在旧世界里说过的自述不该带进新世界。返回删了几行。
 */
export function clearAllSelfFacts(): number {
  return Number(getDb().prepare('DELETE FROM npc_self_facts').run().changes);
}
