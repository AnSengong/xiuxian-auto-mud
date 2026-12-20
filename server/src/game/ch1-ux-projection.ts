/** 独立HTTP展示装配，避免写入由地图工作流持有的runtime/world-atlas。 */
import type { Snapshot } from './runtime.ts';
import type { Player } from '../domain/types.ts';
import { ch1AffairsOf, ch1NavigationOf } from '../domain/ch1-ux-view.ts';
export function withCh1Ux(snapshot: Snapshot, p: Player) {
  const ch1Navigation = ch1NavigationOf(p);
  const atlas = snapshot.atlas ? { ...snapshot.atlas, regions: snapshot.atlas.regions.map(r => ({ ...r,
    places: r.places.map(place => {
      const hint = ch1Navigation.find(h => h.targetId === place.key);
      return hint && place.access.state === 'unavailable' && hint.firstStep
        ? { ...place, access: { ...place.access, reason: hint.firstStep.label + '。' + hint.reason } } : place;
    }) })) } : undefined;
  return { ...snapshot, ...(atlas ? { atlas } : {}), ch1Navigation,
    ch1Affairs: ch1AffairsOf(snapshot.guidance, snapshot.questView) };
}
