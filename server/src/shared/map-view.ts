/** Map DTO carried by the server snapshot as `atlas` (C2-20e / C2-29b). */
export interface MapAction {
  type: string;
  id?: string;
  dir?: string;
  name?: string;
  text?: string;
}
/**
 * C2-24 carriage offer for one destination (server-quoted with the same function the action uses).
 * Present only when the route qualifies; `ok: false` is shown with its reason and never submits.
 */
export type MapCarriage =
  | { ok: true; label: string; cost: number; seconds: number; stamina: number; action: MapAction }
  | { ok: false; label: string; reason: string; cost: number; seconds: number; stamina: number };
/**
 * FLYING-SWORD-01 sword-flight offer for one destination (server-quoted with `swordQuoteOf`, the same check the action re-runs).
 * Present only when the route is cross-region and outside sects; `ok: false` keeps its reason and never submits.
 */
export type MapSword =
  | { ok: true; label: string; item: string; seconds: number; stamina: number; mp: number; durabilityNote?: string; action: MapAction }
  | { ok: false; label: string; reason: string; item?: string; seconds?: number; stamina?: number; mp?: number; durabilityNote?: string };
export type MapAccess =
  | { state: 'current'; label: string }
  | { state: 'available'; label: string; action: MapAction; carriage?: MapCarriage; sword?: MapSword; firstStep?: { name: string; nextId: string; segments: number; action: MapAction } }
  | { state: 'locked' | 'unavailable'; label: string; reason: string };
export interface MapPlaceView {
  key: string;
  name: string;
  /** Presentation anchor, assigned by configuration; never grants access. */
  landmark?: string;
  access: MapAccess;
  /** Known directed exits only; names and direction labels come from the server. No access grant. */
  routes?: Array<{ key: string; name: string; direction: string }>;
}
export interface MapSectionView {
  key: string;
  title: string;
  emptyText: string;
  places: MapPlaceView[];
}
export interface SectMapView {
  sectId: string;
  title: string;
  notice: string;
  sections: MapSectionView[];
}
/** Server projection; browsing an atlas never moves the player. */
export interface WorldAtlasView {
  current: { zone: string; sectId?: string; subMap?: string };
  /** Public outlines only; the existing regions still filter individual places by cognition. */
  county?: { id: string; title: string; currentRegionId?: string; domains: Array<{ id: string; title: string; description: string; zones: string[] }> };
  regions: Array<{ key: string; title: string; places: MapPlaceView[]; sectIds: string[] }>;
  sects: SectMapView[];
}
