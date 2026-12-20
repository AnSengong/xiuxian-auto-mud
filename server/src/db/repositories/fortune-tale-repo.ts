/**
 * ★ **T-191 / D-210：机缘自述的展示缓存**（`world_meta` 的 `fortune_tale:<npcId>:<realm>:<tick>` 键）。
 *
 * 它存两件事：**这桩机缘的那一次 AI 机会用掉了没有**（`requested`）与**生成出来的那句话**（`text`）。
 *
 * ## 为什么不放进 `WorldState`
 * AI 文本是**展示**，不是世界事实（铁律 3 / D-069）：它不该进世界状态、不该被规则读到、
 * 不该进 Knowledge / 传闻。与 `world_events.polish_text`（事件润色）同一种东西：规则原文是权威，
 * AI 文本只是另一种说法。所以它与 `ai-config-repo` 一样**只读写自己的键**，不进 `saveWorld` 的账本。
 *
 * ## 为什么键里带 tick，记录里带 kind / loc
 * `runtime.resetWorld()` 不清 `world_meta`（见 `ai-config-repo` 文件头的核实）。只用 `npcId:realm`
 * 做键，重置后新世界里同一个人的同一层机缘会回放旧世界那句话。带上机缘发生的世界刻，并在读时核对
 * 种类与地点 —— 对不上就当没有。
 *
 * ## 三条纪律（同 `ai-config-repo`）
 * 只读写自己的键 · 读失败当成"没有" · **绝不抛**（展示缓存不该让对话出错）。
 */
import { getDb } from '../driver.ts';
import type { FortuneTale } from '../../domain/types.ts';

const PREFIX = 'fortune_tale:';

export interface FortuneTaleRecord {
  /** 已派发过一次 AI（不论成败）—— 此后这桩机缘**永不再调** */
  requested: true;
  /** 生成成功后的那句话（失败 / 在飞 ⇒ 没有） */
  text?: string;
  kind: string;
  loc: string;
}

function keyOf(t: FortuneTale): string {
  return PREFIX + t.npcId + ':' + t.realm + ':' + t.tick;
}

/** 读这桩机缘的记录；没有 / 坏 / 种类地点对不上 ⇒ `null` */
export function readFortuneTale(t: FortuneTale): FortuneTaleRecord | null {
  try {
    const row = getDb().prepare('SELECT value FROM world_meta WHERE key = ?').get(keyOf(t)) as { value?: unknown } | undefined;
    if (!row || typeof row.value !== 'string' || row.value === '') return null;
    const o = JSON.parse(row.value) as Record<string, unknown>;
    if (!o || o['requested'] !== true || o['kind'] !== t.kind || o['loc'] !== t.loc) return null;
    const text = typeof o['text'] === 'string' && o['text'] !== '' ? o['text'] : undefined;
    return { requested: true, kind: t.kind, loc: t.loc, ...(text ? { text } : {}) };
  } catch {
    return null;
  }
}

/** 写记录（存在即替换）。失败吞掉：最坏情况是这桩机缘之后的听众听到规则台词 */
export function writeFortuneTale(t: FortuneTale, text?: string): void {
  try {
    const rec: FortuneTaleRecord = { requested: true, kind: t.kind, loc: t.loc, ...(text ? { text } : {}) };
    getDb()
      .prepare('INSERT INTO world_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(keyOf(t), JSON.stringify(rec));
  } catch {
    /* 库不在 ⇒ 不缓存 */
  }
}
