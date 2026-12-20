/**
 * ★ MAP-COG-2：区域简图（**校验 + 预览 + 揭示**；2026-10-06）。
 *
 * 一张简图回答三件事，走的是 MAP-COG 首期那套统一入口，不新开一条链：
 *
 * | 问题 | 读口 / 写口 |
 * |---|---|
 * | 图上画着什么、坏配置会不会带病上线？ | 加载时 `validate()`（本文件模块体） |
 * | 展开能补多少（背包详情 / 行事栏提示）？ | `regionMapPreviewOf`（**纯读**） |
 * | 展开之后记下了什么？ | `applyRegionMap`（写 `flags.mapKnowledge`，cause `map`） |
 *
 * ## 四条硬边界（每条都有定向用例钉着）
 *
 * 1. **只见所知，不见权限。** 只调 `map-cognition` 的两个写口（`revealPlace` / `revealRoute`）——
 *    `visited`（到访）不改、门禁（`location-refusal`）照旧、**赶路资格不给**：
 *    赶路只认 `travel.visitedRoute`（自己走过的那几段），与认知是两笔账。
 * 2. **不代玩家发现。** 图上不许出现观察 / 探索的发现内容（东岔驿道）、宗门内部、上山路、
 *    第二章区域 —— `REGION_MAP_DENY` + `sectPlaceOf` + `CH2_LOCATIONS` 三重校验，坏配置**加载即抛**。
 *    "同区域里没画上的地方"当然保持未知：地图只写它自己那几条。
 * 3. **不揭示动态世界。** 图只画地名与连接，不读 `world`：当前有什么人、什么事、什么宝物一概不知。
 * 4. **先算后扣。** 调用方（`actions/use`）先问 `regionMapPreviewOf`：
 *    `none` ⇒ 只回一句话、**不扣物**；有新增才 `applyRegionMap` + `removeItem`。
 *    与冲关丹"先问能不能破，再扣丹"是同一种顺序（扣物与生效在同一次动作里，失败不丢物品）。
 */
import type { ExitDir, Player } from './types.ts';
import { LOCATIONS } from './world-data.ts';
import { REGION_MAPS, type RegionMapDef } from './data/region-maps.ts';
import { TOWN_DEFAULT_KNOWN } from './data/map-knowledge.ts';
import { isPlaceKnown, isRouteKnown, revealPlace, revealRoute } from './map-cognition.ts';
import { sectPlaceOf } from './data/sects.ts';
import { CH2_LOCATIONS } from './data/ch2-locations.ts';

const DIRS: readonly ExitDir[] = ['n', 'e', 's', 'w'];

/**
 * 简图**永远不画**的地方（政策，不是技术限制）。
 *
 *   · `dongyi` 东岔驿道 —— 首期"观察 / 探索"的发现内容：**地图不许代玩家发现**；
 *   · 上山路与宗门内部 —— 主线逐级点名（第 8 级山门、第 9 级演武台…），简图不越俎。
 */
export const REGION_MAP_DENY: readonly string[] = [
  'dongyi', 'shanxia', 'qingyun_men', 'qingyun_yantai', 'qingyun_shilian', 'qingyun_dian'
];

/** 宗门内部（按 `data/sects.ts` 的职责表）与第二章区域（`CH2_LOCATIONS`）同样不许画 */
function denied(loc: string): boolean {
  return REGION_MAP_DENY.includes(loc) || !!sectPlaceOf(loc) || Object.hasOwn(CH2_LOCATIONS, loc);
}

/** `from` 的哪个出口通向 `to`（真实拓扑；不存在 ⇒ `undefined`） */
export function dirBetween(from: string, to: string): ExitDir | undefined {
  for (const d of DIRS) if (LOCATIONS[from]?.exits[d] === to) return d;
  return undefined;
}

/**
 * **加载即校验**（坏配置在这里抛，不留到玩家手里）。
 *
 * 与"敌人模板坏配置加载即报错""货名必须在 `ITEMS` 且有标价"是同一种纪律：
 * 图上的每一处、每一条路都必须是**真实存在**的；每一处都不许踩政策红线；
 * 每条边的两端都要么在图上、要么是默认已知的小镇（免得"一条路"顺手泄漏一个没画的地名）。
 */
export function validateRegionMaps(defs: readonly RegionMapDef[]): void {
  const ids = new Set<string>();
  const items = new Set<string>();
  for (const d of defs) {
    if (ids.has(d.id)) throw new Error('region map id duplicated: ' + d.id);
    if (items.has(d.item)) throw new Error('region map item duplicated: ' + d.item);
    ids.add(d.id); items.add(d.item);
    if (!d.places.length || !d.edges.length) throw new Error('region map covers nothing: ' + d.id);
    for (const loc of d.places) {
      if (!Object.hasOwn(LOCATIONS, loc)) throw new Error('region map place missing: ' + d.id + ' / ' + loc);
      if (denied(loc)) throw new Error('region map covers a place it must not: ' + d.id + ' / ' + loc);
    }
    for (const [a, b] of d.edges) {
      if (!Object.hasOwn(LOCATIONS, a) || !Object.hasOwn(LOCATIONS, b)) throw new Error('region map edge endpoint missing: ' + d.id + ' / ' + a + '-' + b);
      if (!dirBetween(a, b) || !dirBetween(b, a)) throw new Error('region map edge is not a real two-way connection: ' + d.id + ' / ' + a + '-' + b);
      for (const loc of [a, b]) {
        if (denied(loc)) throw new Error('region map edge reaches a place it must not: ' + d.id + ' / ' + loc);
        if (!d.places.includes(loc) && !TOWN_DEFAULT_KNOWN.includes(loc)) {
          throw new Error('region map edge reaches a place that is not on the map: ' + d.id + ' / ' + loc);
        }
      }
    }
  }
}
validateRegionMaps(REGION_MAPS);

/** 这件物品是不是简图；是 ⇒ 给出它的图（不是 ⇒ `undefined`，调用方保持原行为） */
export function regionMapDefOf(itemName: string): RegionMapDef | undefined {
  return REGION_MAPS.find((d) => d.item === itemName);
}

/** 图上的**全部方向出口**（无向边 → 两个方向；真实存在性已由 `validate` 保证） */
function routeKeysOf(def: RegionMapDef): Array<readonly [string, ExitDir]> {
  const out: Array<readonly [string, ExitDir]> = [];
  for (const [a, b] of def.edges) {
    const ab = dirBetween(a, b), ba = dirBetween(b, a);
    if (ab) out.push([a, ab]);
    if (ba) out.push([b, ba]);
  }
  return out;
}

export interface RegionMapPreview {
  def: RegionMapDef;
  /** 还不知道的地点 id（顺序 = 配置顺序；`placeNames` 是对应的中文名） */
  places: string[];
  placeNames: string[];
  /** 还不知道的走法（方向出口键 `from>dir`；写认知用 —— 对玩家说的是 `roads` **段**路） */
  routes: string[];
  /** 还不知道的**路段数**（无向：一条路两个方向里有一个不知道，就还差这一条） */
  roads: number;
  totals: { places: number; roads: number };
  /** 图上所载**全都已经知道**（展开无新增 —— 调用方据此不扣物） */
  none: boolean;
}

/**
 * 展开这张图**能补多少**（纯读：投影层 / 背包详情 / 行事栏提示都可以随便调，不写一个字节）。
 * 不是简图 ⇒ `null`。
 */
export function regionMapPreviewOf(p: Player, itemName: string): RegionMapPreview | null {
  const def = regionMapDefOf(itemName);
  if (!def) return null;
  const places = def.places.filter((loc) => !isPlaceKnown(p, loc));
  const routes = routeKeysOf(def).filter(([from, dir]) => !isRouteKnown(p, from, dir)).map(([from, dir]) => from + '>' + dir);
  const roads = def.edges.filter(([a, b]) => {
    const ab = dirBetween(a, b), ba = dirBetween(b, a);
    return (ab !== undefined && !isRouteKnown(p, a, ab)) || (ba !== undefined && !isRouteKnown(p, b, ba));
  }).length;
  return {
    def,
    places,
    placeNames: places.map((loc) => LOCATIONS[loc]?.name ?? loc),
    routes,
    roads,
    totals: { places: def.places.length, roads: def.edges.length },
    none: !places.length && !routes.length
  };
}

/** 背包详情里的一行（服务端拼好，前端只渲染 —— 铁律 6） */
export function regionMapNoteOf(preview: RegionMapPreview): string {
  return preview.none
    ? '图上所载你已尽知（无新增信息，展开不会消耗它）。'
    : '按图可补全 ' + preview.places.length + ' 处地点、' + preview.roads + ' 段路。';
}

/** 行事栏按钮上的短提示（同上：谁都别在客户端再算一遍） */
export function regionMapShortNoteOf(preview: RegionMapPreview): string {
  return preview.none ? '已尽知' : '可补 ' + preview.places.length + ' 处 · ' + preview.roads + ' 段';
}

/**
 * 把图上所载写进认知（幂等；返回**新写入**的条数）。
 *
 * ⚠️ **不扣物**：扣物归调用方（`actions/use`），顺序是"先算新增 → 有新增才 apply + removeItem"。
 * 于是"扣了图却没展开"与"展开了却没扣图"这两种最坏的坏法都进不去。
 */
export function applyRegionMap(p: Player, itemName: string): number {
  const def = regionMapDefOf(itemName);
  if (!def) return 0;
  let n = 0;
  for (const loc of def.places) if (revealPlace(p, loc, 'map')) n++;
  for (const [from, dir] of routeKeysOf(def)) if (revealRoute(p, from, dir, 'map')) n++;
  return n;
}

/** 展开后的回执（人话在这里，规则在上头；调用方补一句"余 N 份"） */
export function regionMapReceiptOf(preview: RegionMapPreview): string {
  const said = [
    preview.placeNames.join('、'),
    preview.routes.length ? preview.roads + ' 段走法' : ''
  ].filter(Boolean).join('与');
  /* NEW-01：图上画着的地方都点名（物品说明里写了的，回执里也看得到）；已经知道的单独说明，不让人以为图上漏了 */
  const known = preview.def.places.filter((loc) => !preview.places.includes(loc)).map((loc) => LOCATIONS[loc]?.name ?? loc);
  return '你展开' + preview.def.item + '，顺着墨线把' + said + '一一看过。'
    + (known.length ? '图上还画着' + known.join('、') + '，这些你先前已经知道。' : '');
}

/** 已尽知时的回执（**不扣物**，所以要把这件事说明白） */
export function regionMapNothingNewTextOf(itemName: string): string {
  return '这图上的地方你已尽知，再看也无新得；' + itemName + '还在你身上。';
}
