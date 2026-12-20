import type { WorldState } from './types.ts';
import { markMetaChanged } from './persistence-change.ts';

export const BACKGROUND_META_KEY = 'background_events_v1';
export const BACKGROUND_EVENTS = [
  { npc: 'zhaotieshan', kind: 'smith_tools', loc: 'tiepu', text: '赵铁山新打了一批锄头，说是给北边村子预备的。', interval: 84 },
  { npc: 'wangzhanggui', kind: 'inn_visitors', loc: 'jiushi', text: '酒肆昨夜里来了几个外乡人，天没亮就走了。', interval: 84 },
  { npc: 'chenyaoshi', kind: 'medicine_stock', loc: 'yaopu', text: '药铺进了一批南边来的药材，陈药师说成色比往年差。', interval: 84 },
  { npc: 'huolang', kind: 'peddler_stock', loc: 'guandao', text: '货郎新进了一批南边的针线和胭脂，逢人就打开担子给人看。', interval: 84 }
] as const;
export interface BackgroundAccount { version: 1; last: Record<string, number>; }
export function backgroundKey(kind: string, loc: string): string { return JSON.stringify([kind, loc]); }
export function parseBackgroundAccount(raw: string, tick: number): BackgroundAccount {
  let value: BackgroundAccount;
  try { value = JSON.parse(raw); } catch { throw Error('background_storage_invalid'); }
  if (!value || value.version !== 1 || !value.last || typeof value.last !== 'object' || Array.isArray(value.last)) throw Error('background_storage_invalid');
  for (const [key, at] of Object.entries(value.last)) {
    let pair: unknown; try { pair = JSON.parse(key); } catch { throw Error('background_storage_invalid'); }
    if (!Array.isArray(pair) || pair.length !== 2 || !BACKGROUND_EVENTS.some(c => c.kind === pair[0]) || typeof pair[1] !== 'string' || !pair[1] || backgroundKey(pair[0], pair[1]) !== key || !Number.isSafeInteger(at) || at < 0 || at > tick) throw Error('background_storage_invalid');
  }
  return value;
}
export function claimBackground(world: WorldState, kind: string, loc: string, interval: number): boolean {
  const key = backgroundKey(kind, loc), last = world.backgroundEvents?.last[key];
  if (last !== undefined && world.tick - last < interval) return false;
  world.backgroundEvents ??= { version: 1, last: {} };
  world.backgroundEvents.last[key] = world.tick;
  markMetaChanged(world, 'backgroundEvents');
  return true;
}
/** Only authored world/sys backgrounds qualify; legacy lookup uses rule text, never polished prose.
 * EVENT-SCOPE-READERS-01: those rows are now delivered (and read back) as `scene` at their place; the
 * placed, actorless, catalogue-matched shape below is what still identifies them. */
export function backgroundKindOf(e: { t: string; audience?: string; loc?: string | null; actor?: string | null; speaker?: string | null; text: string; backgroundKind?: string | null }): string | undefined {
  if (e.t !== 'sys' || (e.audience !== 'world' && e.audience !== 'scene') || !e.loc || e.actor || e.speaker) return;
  if (e.backgroundKind) return BACKGROUND_EVENTS.some(c => c.kind === e.backgroundKind) ? e.backgroundKind : undefined;
  return BACKGROUND_EVENTS.find(c => c.text === e.text && c.loc === e.loc)?.kind;
}
