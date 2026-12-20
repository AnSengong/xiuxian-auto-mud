/**
 * ★ **T-191 / D-210：机缘自述账** —— 撞上机缘的人，会把这件事讲给来搭话的人听。
 *
 * ```
 * npc-fortune（子时，规则层掷中）── recordFortuneTale ──► world.fortuneTales['npcId:realm']
 *                                                          （谁 / 哪种 / 在哪 / 第几层 / 谁听过）
 * talk ── fortuneTaleLineFor ──► 这位玩家还没听过 ⇒ 这一轮讲它（口吻按人格，data/fortune-tale.ts）
 *      ── markTaleHeard ───────► 真讲出口了才记（被婉拒 / 岔开 / 顶替 ⇒ 不记，下次再讲）
 * ```
 *
 * 本模块**只有规则事实**：不调 AI、不碰 `Math.random`、不存任何 AI 文本（D-210：AI 文本是展示，
 * 住在 game 层的 `fortune-tale-repo`）。没有机缘的世界（含 parity 路径）这里全是 no-op。
 */
import type { FortuneTale, Player, WorldState } from './types.ts';
import { LOCATIONS } from './world-data.ts';
import { personalityOf } from './npc-identity.ts';
import { markMetaChanged } from './persistence-change.ts';
import {
  FORTUNE_TALE_HEARD_MAX, FORTUNE_TALE_LINES, FORTUNE_TALE_MAX, toneOf
} from './data/fortune-tale.ts';

export function fortuneTaleKey(npcId: string, realm: number): string {
  return npcId + ':' + realm;
}

/** 机缘当下记一笔（`npc-fortune.tickNpcFortune` 唯一调用方）。超过上界淘汰最早的那桩 */
export function recordFortuneTale(
  w: WorldState, t: Omit<FortuneTale, 'heard'>
): void {
  const book = { ...(w.fortuneTales ?? {}) };
  book[fortuneTaleKey(t.npcId, t.realm)] = { ...t, heard: [] };
  const keys = Object.keys(book).sort((a, b) => book[a]!.tick - book[b]!.tick || (a < b ? -1 : 1));
  while (keys.length > FORTUNE_TALE_MAX) delete book[keys.shift()!];
  w.fortuneTales = book;
  markMetaChanged(w, 'fortuneTales');
}

/** 他最近的那桩机缘（修为最高的那条）；没有 ⇒ null */
export function latestTaleOf(w: WorldState, npcId: string): FortuneTale | null {
  let best: FortuneTale | null = null;
  for (const t of Object.values(w.fortuneTales ?? {})) {
    if (t.npcId === npcId && (!best || t.realm > best.realm)) best = t;
  }
  return best;
}

/** 这桩机缘按他的口吻怎么说（规则句；AI 开着时作底稿） */
export function ruleTaleLine(w: WorldState, t: FortuneTale): string | null {
  const lines = FORTUNE_TALE_LINES[t.kind];
  if (!lines) return null;
  const line = lines[toneOf(personalityOf(w, t.npcId))];
  return line.replace('{loc}', LOCATIONS[t.loc]?.name ?? '山里');
}

/**
 * 这一轮要不要讲：他有一桩机缘、这位玩家还没听过 ⇒ `{ key, line }`。纯读。
 * 只讲**最近**那桩（他又进了一层，讲的是新的这次）。
 */
export function fortuneTaleLineFor(w: WorldState, npcId: string, p: Player): { key: string; line: string } | null {
  const t = latestTaleOf(w, npcId);
  if (!t || t.heard.includes(p.id)) return null;
  const line = ruleTaleLine(w, t);
  return line ? { key: fortuneTaleKey(t.npcId, t.realm), line } : null;
}

/** 真讲出口了才记（每人一次）。账不存在 / 已记过 ⇒ 不动 */
export function markTaleHeard(w: WorldState, key: string, playerId: string): void {
  const t = w.fortuneTales?.[key];
  if (!t || t.heard.includes(playerId)) return;
  t.heard = [...t.heard, playerId].slice(-FORTUNE_TALE_HEARD_MAX);
  markMetaChanged(w, 'fortuneTales');
}

/* ============================ 持久化（world_meta 的 fortune_tales 键） ============================ */

function asTale(v: unknown): FortuneTale | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const str = (x: unknown): x is string => typeof x === 'string' && x !== '';
  const int = (x: unknown): x is number => typeof x === 'number' && Number.isInteger(x) && x >= 0;
  if (!str(o['npcId']) || !int(o['realm']) || !str(o['kind']) || !str(o['loc'])
    || !int(o['day']) || !int(o['tick']) || !Array.isArray(o['heard'])) return null;
  const heard = (o['heard'] as unknown[]).filter(str).slice(-FORTUNE_TALE_HEARD_MAX);
  return {
    npcId: o['npcId'], realm: o['realm'], kind: o['kind'], loc: o['loc'],
    day: o['day'], tick: o['tick'], heard
  };
}

/** 读：坏值 / 空 ⇒ undefined（惰性：不加这个键）；坏条目逐条丢弃，键必须与内容一致 */
export function parseFortuneTales(text: unknown): Record<string, FortuneTale> | undefined {
  if (typeof text !== 'string' || text === '') return undefined;
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return undefined; }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out: Record<string, FortuneTale> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const t = asTale(v);
    if (t && k === fortuneTaleKey(t.npcId, t.realm)) out[k] = t;
  }
  return Object.keys(out).length ? out : undefined;
}

/** 写：没有账 ⇒ 空串（读回来就是"没有"，与 `serializeNpcLife` 同一口径） */
export function serializeFortuneTales(book: Record<string, FortuneTale> | undefined): string {
  return book && Object.keys(book).length ? JSON.stringify(book) : '';
}
