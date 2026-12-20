import { MAP_ZONES, SECT_MAP_SECTIONS } from './data/map-groups.ts';
import type { MapPlacement } from './data/map-groups.ts';
import type { MapAccess, MapPlaceView, SectMapView } from '../shared/map-view.ts';

type MapLocations = Readonly<Record<string, { key: string; name: string }>>;
/** Config validation is separate from live movement. Unknown and duplicate IDs are errors. */
export function validateMapPlacements(locations: MapLocations, placements: readonly MapPlacement[]): void {
  const seen = new Set<string>();
  for (const p of placements) {
    if (!Object.hasOwn(locations, p.locationId)) throw new Error(`Map location missing: ${p.locationId}`);
    if (seen.has(p.locationId)) throw new Error(`Map location repeated: ${p.locationId}`);
    if (!MAP_ZONES.some(z => z.key === p.zone)) throw new Error(`Map zone unknown: ${p.zone}`);
    if (!!p.sectId !== !!p.subMap || (p.subMap && !SECT_MAP_SECTIONS.some(s => s.key === p.subMap)) || (p.entry && !p.sectId)) {
      throw new Error(`Map section invalid: ${p.locationId}`);
    }
    seen.add(p.locationId);
  }
  for (const id of Object.keys(locations)) if (!seen.has(id)) throw new Error(`Map location ungrouped: ${id}`);
}

/**
 * ★ 首期地图认知：`visible` 是**可选的可见性过滤**（`map-cognition.placeVisibleTo`），
 * 未知地点的名字不下发（服务端过滤，前端只渲染）；不传 ⇒ 行为与从前逐字节相同
 * （`tools/check-c220-map.mts` / `check-world-atlas.mts` 的既有调用不受影响）。
 */
export function regionalMapView(locations: MapLocations, placements: readonly MapPlacement[], visible?: (locationId: string) => boolean) {
  validateMapPlacements(locations, placements);
  return MAP_ZONES.map(zone => ({ ...zone, places: placements.filter(p => p.zone === zone.key && (!p.sectId || p.entry) && (visible ? visible(p.locationId) : true))
    .map(p => ({ ...p, name: locations[p.locationId]!.name })) }));
}

/** Access must come from the server's route/gate resolver. Never infer it from exits or rank here. */
export function sectMapView(input: {
  sectId: string; title: string; notice: string;
  locations: MapLocations; placements: readonly MapPlacement[];
  access: Readonly<Record<string, MapAccess | undefined>>;
  /** ★ 首期地图认知：同 `regionalMapView`（未知地点不下发；不传 = 现有行为） */
  visible?: (locationId: string) => boolean;
}): SectMapView {
  validateMapPlacements(input.locations, input.placements);
  const places = (section: string): MapPlaceView[] => input.placements
    .filter(p => p.sectId === input.sectId && p.subMap === section && (input.visible ? input.visible(p.locationId) : true))
    .map(p => ({ key: p.locationId, name: input.locations[p.locationId]!.name,
      ...(p.landmark ? { landmark: p.landmark } : {}),
      access: structuredClone(input.access[p.locationId] ?? {
        state: 'unavailable', label: '暂不可前往', reason: '尚未取得服务端通行信息。'
      }) }));
  return { sectId: input.sectId, title: input.title, notice: input.notice,
    sections: SECT_MAP_SECTIONS.map(s => ({ ...s, places: places(s.key) })) };
}
