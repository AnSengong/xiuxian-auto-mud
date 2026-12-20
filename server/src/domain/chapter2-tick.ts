import type { GameEvent, WorldState } from './types.ts';
import { CHAPTER2_VAR_KEYS, CHAPTER2_THRESHOLDS, CHAPTER2_DAILY, SEAL_PHASES, type Chapter2Clock } from './data/chapter2-world.ts';
import { clampVar, WORLD_VAR_META } from './data/world-vars.ts';
import { markMetaChanged } from './persistence-change.ts';
import { tickScopedWorld } from './scoped-world.ts';

export function parseChapter2Clock(raw: unknown): Chapter2Clock | undefined {
  if (typeof raw === 'string') { try { raw = JSON.parse(raw); } catch { return; } }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
  const v = raw as Record<string, unknown>;
  if (!Number.isSafeInteger(v.throughDay) || (v.throughDay as number) < 1 || !SEAL_PHASES.includes(v.sealPhase as Chapter2Clock['sealPhase'])) return;
  if (!v.values || typeof v.values !== 'object' || Array.isArray(v.values)) return;
  const values = v.values as Record<string, unknown>;
  if (CHAPTER2_VAR_KEYS.some(k => typeof values[k] !== 'number' || !Number.isInteger(values[k]) || (values[k] as number) < 0 || (values[k] as number) > 100)) return;
  return { throughDay: v.throughDay as number, sealPhase: v.sealPhase as Chapter2Clock['sealPhase'], values: Object.fromEntries(CHAPTER2_VAR_KEYS.map(k => [k, values[k]])) as Chapter2Clock['values'] };
}

/** 初始化旧档时只锚定当前世界日，不补算升级前的历史，更不补算现实离线时长。 */
export function ensureChapter2Clock(w: WorldState): Chapter2Clock {
  if (!w.chapter2Clock || w.chapter2Clock.throughDay > w.day) {
    w.chapter2Clock = { throughDay: w.day, sealPhase: 'dormant', values: Object.fromEntries(CHAPTER2_VAR_KEYS.map(k => [k, w.vars[k]])) as Chapter2Clock['values'] };
    markMetaChanged(w, 'chapter2Clock');
  }
  return w.chapter2Clock;
}

/** Compatibility entry points. Settlement and scope rules live in one reusable adapter. */
export function chapter2ThresholdEvents(w: WorldState, events: GameEvent[]): void {
  tickScopedWorld(w, events);
}
export function tickChapter2(w: WorldState, events: GameEvent[]): void {
  tickScopedWorld(w, events);
}
