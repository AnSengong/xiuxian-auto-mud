/**
 * C2-62 封印账的读写原语：解析（读档白名单）· 首见锚定 · 读档位。
 *
 * 档位读口与 C2-83b 封印裂隙同一口径：按宗分账优先；默认宗门退回旧的全局章钟；都没有 ⇒ 沉寂。
 */
import type { WorldState } from '../types.ts';
import { SEAL_PHASES, type SealPhase } from '../data/chapter2-world.ts';
import { DEFAULT_SECT_ID } from '../data/sects.ts';
import { markMetaChanged } from '../persistence-change.ts';
import type { SealLedger, SectSealState } from './types.ts';

export const SEAL_META_KEY = 'seal';

/** 这个宗门此刻的封印档位（纯读，不初始化任何东西） */
export function sealPhaseOf(w: WorldState, sectId: string): SealPhase {
  const scoped = w.scopedWorld?.scopes[`sect:${sectId}`]?.sealPhase;
  if (scoped && SEAL_PHASES.includes(scoped)) return scoped;
  return (sectId === DEFAULT_SECT_ID ? w.chapter2Clock?.sealPhase : undefined) ?? 'dormant';
}

const int = (n: unknown, min = 0): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= min;
const rec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const idOk = (k: string) => /^[A-Za-z0-9_:-]{1,80}$/.test(k);

function parseSect(v: unknown): SectSealState | undefined {
  if (!rec(v)) return;
  if (!int(v.throughDay, 1) || !int(v.phaseDay, 1) || !int(v.pressure) || !int(v.progress) || !int(v.relief) || !int(v.grids)) return;
  if (!rec(v.contrib) || !rec(v.daily)) return;
  const contrib: Record<string, number> = {};
  for (const [k, n] of Object.entries(v.contrib)) { if (!idOk(k) || !int(n, 1)) return; contrib[k] = n; }
  const daily: Record<string, [number, number]> = {};
  for (const [k, d] of Object.entries(v.daily)) {
    if (!idOk(k) || !Array.isArray(d) || d.length !== 2 || !int(d[0]) || !int(d[1], 1)) return;
    daily[k] = [d[0], d[1]];
  }
  const out: SectSealState = { throughDay: v.throughDay, pressure: v.pressure, phaseDay: v.phaseDay, progress: v.progress, relief: v.relief, grids: v.grids, contrib, daily };
  if (v.resolvedDay !== undefined) { if (!int(v.resolvedDay, 1)) return; out.resolvedDay = v.resolvedDay; }
  if (v.top !== undefined) {
    if (!Array.isArray(v.top) || v.top.some((x) => typeof x !== 'string' || !idOk(x))) return;
    out.top = [...v.top as string[]];
  }
  return out;
}

/** 读档：坏数据一律 `undefined`（调用方 fail closed，不静默修复） */
export function parseSealLedger(raw: unknown): SealLedger | undefined {
  if (typeof raw === 'string') { try { raw = JSON.parse(raw); } catch { return; } }
  if (!rec(raw) || raw.version !== 1 || !rec(raw.sects)) return;
  const sects: Record<string, SectSealState> = {};
  for (const [id, v] of Object.entries(raw.sects)) {
    if (!/^[a-z][a-z0-9_-]{0,79}$/i.test(id)) return;
    const s = parseSect(v);
    if (!s) return;
    sects[id] = s;
  }
  return { version: 1, sects };
}

/** 取（必要时锚定）一个宗门的封印账；首见锚定当日、压力从零起，不补算历史 */
export function sectSeal(w: WorldState, sectId: string): SectSealState {
  const ledger = (w.seal ??= { version: 1, sects: {} });
  let s = ledger.sects[sectId];
  if (!s) {
    s = { throughDay: Math.max(1, w.day), pressure: 0, phaseDay: Math.max(1, w.day), progress: 0, relief: 0, grids: 0, contrib: {}, daily: {} };
    ledger.sects[sectId] = s;
    markMetaChanged(w, 'seal');
  }
  return s;
}

/** 这一档里压力的下限：已过世界日 × minRise（封顶 pressureMax-1）—— 卸压只能拖慢推档，不能把剧情冻住 */
export function pressureFloor(st: SectSealState, day: number, minRise: number, max: number): number {
  return Math.max(0, Math.min(max - 1, (day - st.phaseDay) * minRise));
}

/** 纯读：没有账 ⇒ undefined（面板用，不初始化） */
export function peekSectSeal(w: WorldState, sectId: string): SectSealState | undefined {
  return w.seal?.sects[sectId];
}
