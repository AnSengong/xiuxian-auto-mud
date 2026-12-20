import {chapter5Pending} from './chapter5-state.ts';
import {chapter4Pending} from './chapter4-investigation.ts';
import { isDeityPlace } from './deity-access.ts';
/** MAP-02: admission is separate from permanent content/save registration. No IO. */
import type { Action, Player } from './types.ts';
import { NASCENT_MIN_LAYER } from './data/nascent-region.ts';
import { realmExpansionOpen } from './data/realm-expansion.ts';
import { playerStage } from './cultivation/player-stage.ts';
import { compareCultivation, cultivationName } from './cultivation/stage.ts';

export const isNascentPlace = (loc: string): boolean => Object.hasOwn(NASCENT_MIN_LAYER, loc);
export function nascentStageRefusal(p: Player, to: string): string {
  if (!isNascentPlace(to)) return '';
  const needed = { version: 1 as const, realmId: 'nascent' as const, layer: NASCENT_MIN_LAYER[to]! };
  try { if (compareCultivation(playerStage(p), needed) >= 0) return ''; } catch { /* fail closed */ }
  return '前路灵压沉重，须达到' + cultivationName(needed) + '方可进入。';
}
export function nascentEntryRefusal(p: Player, to: string): string {
  if (!isNascentPlace(to)) return '';
  // OFF retains stage-appropriate internal return routes, never grants deeper admission.
  if (!realmExpansionOpen() && !isNascentPlace(p.loc) && !isDeityPlace(p.loc) && !chapter4Pending(p) && !chapter5Pending(p)) return '照夜渡暂未开放。';
  return nascentStageRefusal(p, to);
}
export function nascentActivityRefusal(p: Player, loc = p.loc): string {
  if (!isNascentPlace(loc)) return '';
  return realmExpansionOpen() ? nascentStageRefusal(p, loc) : '照夜渡暂歇，可歇息、服药并沿原路返回。';
}
const NEW_ACTIVITY = new Set<Action['type']>(['explore', 'search', 'hunt', 'fight', 'buy', 'sell', 'board_accept']);
export function nascentActionRefusal(p: Player, action: Action): string {
  // Existing battles and accepted board receipts can finish via the original handlers.
  return NEW_ACTIVITY.has(action.type) ? nascentActivityRefusal(p) : '';
}
