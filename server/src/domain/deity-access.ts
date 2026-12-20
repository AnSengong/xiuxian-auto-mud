import {chapter5Pending} from './chapter5-state.ts';
/** MAP-03: permanent save content; independently checked new admission and activities. */
import type { Action, Player } from './types.ts';
import { DEITY_MIN_LAYER } from './data/deity-region.ts';
import { realmExpansionOpen } from './data/realm-expansion.ts';
import { playerStage } from './cultivation/player-stage.ts';
import { compareCultivation, cultivationName } from './cultivation/stage.ts';

export const isDeityPlace = (loc: string): boolean => Object.hasOwn(DEITY_MIN_LAYER, loc);
export function deityStageRefusal(p: Player, to: string): string {
  if (!isDeityPlace(to)) return '';
  const needed = { version: 1 as const, realmId: 'spirit' as const, layer: DEITY_MIN_LAYER[to]! };
  try { if (compareCultivation(playerStage(p), needed) >= 0) return ''; } catch { /* fail closed */ }
  return '前路神识震荡，须达到' + cultivationName(needed) + '方可进入。';
}
export function deityEntryRefusal(p: Player, to: string): string {
  if (!isDeityPlace(to)) return '';
  if (!realmExpansionOpen() && !isDeityPlace(p.loc) && !chapter5Pending(p)) return '云阙关暂未开放。';
  return deityStageRefusal(p, to);
}
export function deityActivityRefusal(p: Player, loc = p.loc): string {
  if (!isDeityPlace(loc)) return '';
  return realmExpansionOpen() ? deityStageRefusal(p, loc) : '云阙关暂歇，可歇息、服药并沿原路返回。';
}
const NEW_ACTIVITY = new Set<Action['type']>(['explore', 'search', 'hunt', 'fight', 'buy', 'sell', 'board_accept']);
export function deityActionRefusal(p: Player, action: Action): string {
  return NEW_ACTIVITY.has(action.type) ? deityActivityRefusal(p) : '';
}
