import type { Player, ExitDir, WorldState } from './types.ts';
import type { MapAccess, MapCarriage, MapSword, WorldAtlasView } from '../shared/map-view.ts';
import { swordQuoteOf } from './flying-sword.ts';
import { mpNameOf } from './data/foundation.ts';
import { LOCATIONS } from './world-data.ts';
import { SECTS } from './data/sects.ts';
import { BASE_MAP_PLACEMENTS, sectMapPlacements } from './data/map-groups.ts';
import { regionalMapView, sectMapView } from './map-view.ts';
import { locationRefusal } from './location-danger.ts';
import { visitedRoute } from './travel.ts';
import { carriageQuoteOf } from './carriage.ts';
import { knownFirstDir } from './ch1-ux-view.ts';
/* ★ MAP-COG 首期（MAP-COG-1b）：区域 / 宗门片按玩家认知过滤（未知地名不下发；通行状态照旧由门禁与 visited 给） */
import { isRouteKnown, placeVisibleTo } from './map-cognition.ts';
import { selectedSectId } from './sect-account.ts';
import { sectRankOf } from './sect-membership.ts';
import { CH3_REGIONS, parentRegionOf } from './data/ch3-regions.ts';

/**
 * C2-24: the carriage offer uses carriageQuoteOf, the same check the travel action re-runs on submit.
 * Only an applicable quote is shown (same rule as the legacy map); its wording comes from the server.
 */
function carriageOf(p: Player, to: string, now?: number, world?: WorldState): MapCarriage | undefined {
  const q = carriageQuoteOf(p, to, now, world);
  if (q?.applicable !== true) return undefined;
  const price = { cost: q.cost, seconds: q.seconds, stamina: q.stamina };
  return q.ok
    ? { ok: true, label: '车马前往 · ' + q.cost + ' 下品灵石 · 约 ' + q.seconds + ' 秒', ...price, action: { type: 'travel', id: to, name: 'carriage' } }
    : { ok: false, label: '车马 · ' + (q.reason ?? ''), reason: q.reason ?? '', ...price };
}

/**
 * FLYING-SWORD-01: the sword offer uses swordQuoteOf, the same check the travel action re-runs on submit.
 * `text` carries the quoted sword's item name, so the submit uses exactly the sword the player was shown.
 * An unusable offer (no sword, low mana) is shown greyed with the server's reason; non-applicable routes show nothing.
 */
function swordOf(p: Player, to: string, now?: number): MapSword | undefined {
  const q = swordQuoteOf(p, to, now);
  if (q?.applicable !== true) return undefined;
  /* 原因只在按钮下面的小字里说一遍（按钮上不重复） */
  if (!q.ok) return { ok: false, label: '御剑 · 暂不可用', reason: q.reason ?? '', ...(q.item ? { item: q.item, seconds: q.seconds!, stamina: q.stamina!, mp: q.mp!, durabilityNote: q.durabilityNote } : {}) };
  return {
    ok: true, item: q.item!, seconds: q.seconds!, stamina: q.stamina!, mp: q.mp!, durabilityNote: q.durabilityNote,
    label: '御剑前往 · ' + q.item + ' · 约 ' + q.seconds + ' 秒 · 精力' + q.stamina + ' · ' + mpNameOf(p) + q.mp,
    action: { type: 'travel', id: to, name: 'sword', text: q.item! }
  };
}

/** Shares real movement gates and routes, including every intermediate location. `now` enables stamina-dependent carriage checks. */
export function mapAccessOf(p: Player, to: string, now?: number, world?: WorldState): MapAccess {
  if (to === p.loc) return { state: 'current', label: '当前位置' };
  const refusal = locationRefusal(p, to);
  if (refusal) return { state: 'locked', label: '尚不可进入', reason: refusal };
  const route = visitedRoute(p, to);
  /* NEW-01：知道走法但还没走熟（如看过路图）⇒ 与「已知路线 · 下一站」同一口径，不说成「走不通」；仍不能直达或赶路 */
  if (!route) return knownFirstDir(p, to)
    ? { state: 'unavailable', label: '可逐段前往', reason: '已知走法，但尚未走熟：可在「已知路线 · 下一站」逐站前往；走熟后才能赶路。' }
    : { state: 'unavailable', label: '尚未走通', reason: '请从相邻地点逐段探索；走熟的路才能赶路。' };
  let at = p.loc;
  for (const dir of route) {
    const next = LOCATIONS[at]!.exits[dir]!;
    const reason = locationRefusal(p, next);
    if (reason) return { state: 'locked', label: '途中尚不可通行', reason };
    at = next;
  }
  if (route.length === 1) return { state: 'available', label: '前往此处', action: { type: 'move', dir: route[0] as ExitDir } };
  const carriage = carriageOf(p, to, now, world);
  const sword = swordOf(p, to, now);
  const nextId = LOCATIONS[p.loc]!.exits[route[0]!]!;
  return { state: 'available', label: `赶路前往 · ${route.length} 段`, action: { type: 'travel', id: to },
    firstStep: { name: LOCATIONS[nextId]!.name, nextId, segments: route.length, action: { type: 'move', dir: route[0]! } },
    ...(carriage ? { carriage } : {}), ...(sword ? { sword } : {}) };
}

export function worldAtlasOf(p: Player, now?: number, world?: WorldState): WorldAtlasView {
  const configs = Object.values(SECTS);
  const placements = [...BASE_MAP_PLACEMENTS, ...configs.flatMap(c => {
    const entry = BASE_MAP_PLACEMENTS.find(v => v.locationId === c.entry?.from || v.sectId === c.id);
    const zone = c.mapZone ?? entry?.zone;
    if (!zone) throw new Error(`Map region missing for sect: ${c.id}`);
    return sectMapPlacements(c, zone);
  })];
  const current = placements.find(v => v.locationId === p.loc);
  /* ★ MAP-COG-1b：只下发"他认得名字"的地点（当前所在地永远可见）；
     宗门入口按钮（`sectIds`）**照旧**按归组配置给 —— 那是"这一带有座宗门"的公开信息，不是地图内容。 */
  const visible = (loc: string) => placeVisibleTo(p, loc);
  // Hidden locations never consume access in either map view. Configuration validation still examines every placement.
  const access = Object.fromEntries(placements.filter(v => visible(v.locationId)).map(v => [v.locationId, mapAccessOf(p, v.locationId, now, world)]));
  return {
    current: { zone: current?.zone ?? '', ...(current?.sectId ? { sectId: current.sectId, subMap: current.subMap } : {}) },
    county: { id: 'qinglan', title: '青岚郡', currentRegionId: current ? parentRegionOf(current.zone) : undefined, domains: CH3_REGIONS.map(r => ({ ...r, zones: r.zones.filter(z=>!['foundation','golden','nascent','deity'].includes(z)||placements.some(v=>v.zone===z&&visible(v.locationId))) })).filter(r=>r.zones.length>0) },
    regions: regionalMapView(LOCATIONS, placements, visible).filter(r=>r.places.length>0||!['foundation','golden','nascent','deity'].includes(r.key)).map(r => ({ key: r.key, title: r.title,
      places: r.places.map(v => ({ key: v.locationId, name: v.name, access: access[v.locationId]!,
        routes: Object.entries(LOCATIONS[v.locationId]!.exits)
          .filter(([dir, to]) => !!to && visible(to) && isRouteKnown(p, v.locationId, dir as ExitDir))
          .map(([dir, to]) => ({ key: to!, name: LOCATIONS[to!]!.name, direction: ({ n: '向北', s: '向南', e: '向东', w: '向西' } as Record<string, string>)[dir]! })) })),
      sectIds: [...new Set(placements.filter(v => v.zone === r.key && v.sectId&&visible(v.locationId)).map(v => v.sectId!))] })),
    sects: configs.map(c => {
      const member = selectedSectId(p) === c.id && !!sectRankOf(p);
      const view = sectMapView({ sectId: c.id, title: c.name,
        notice: member ? '选看地图不改变所在位置；已知地点的通行资格仍分别核对。'
          : '尚未取得本宗弟子身份。已获知的地点仍可查看，进入资格以地点说明为准；当前入门线索可在游历页继续。',
        locations: LOCATIONS, placements, access, visible });
      for (const section of view.sections) if (!section.places.length) {
        const hasContent = placements.some(v => v.sectId === c.id && v.subMap === section.key);
        section.emptyText = !hasContent ? '这片区域目前尚未开放内容。'
          : member ? '这片区域尚没有你已获知的地点。可以按当前线索或从眼前出口继续探索。'
          : '尚未入此宗门，这片内部地点还未获知。先继续当前入门线索；不会因查看地图而获得通行资格。';
      }
      return view;
    })
  };
}
