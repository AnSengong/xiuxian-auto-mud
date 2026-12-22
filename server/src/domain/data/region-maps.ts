/**
 * ★ MAP-COG-2：区域简图 —— **商品与覆盖范围的数据表**（2026-10-06）。
 *
 * ## 一张简图是什么
 *
 * 摊子上卖的"图"，是**已经被人画好、画到哪儿就只知道到哪儿**的东西：
 * 它不代玩家走路（不改 `visited`）、不代玩家进门（不改门禁）、不代玩家发现（不画秘密），
 * 只把**图上标出来的那几处地名与走法**记进他的认知（`flags.mapKnowledge`）。
 *
 * ## 加一张图 = 在这个表里加一条
 *
 * ```
 * { id, item, places: [...], edges: [[a,b], ...], price, desc }
 * ```
 *   · `places` 图上标出的地点（**陌野**；小镇那几处本来就已知，标了也不新增什么）；
 *   · `edges`  图上画出的道路（**无向**：`[a,b]` 表示 a↔b 都要写进认知；
 *              两端都必须真实存在连通 —— 校验在 `domain/region-map.ts` 加载时跑，坏配置直接抛）；
 *   · `desc`   商品说明，**必须把覆盖范围写清楚**（有几处地方、哪些路，以及"图上没有的仍要自己走"）。
 *
 * ## 这个文件为什么只 import type
 *
 * `world-data.ts` 会把下面的 `REGION_MAP_ITEMS` 摊进 `ITEMS`（和 `CH2_MATERIALS` / `REALM_PILLS`
 * 同一个位置），所以本文件**不能** import `world-data`（会成值环：world-data → 本文件 → world-data）。
 * 需要查地图拓扑的校验与揭示逻辑都住在 `domain/region-map.ts`：那边单向 import `world-data`。
 */
import type { ItemDef } from '../types.ts';

export interface RegionMapDef {
  id: string;
  /** 物品名（`ITEMS` 的键；买了在背包里，展开一次用掉一张） */
  item: string;
  /** 图上标出的地点（顺序即揭示顺序） */
  places: readonly string[];
  /** 图上画出的道路（无向边；两端都要真实连通，校验见 `domain/region-map.ts`） */
  edges: readonly (readonly [string, string])[];
  price: number;
  /** 商品说明：覆盖范围必须写清楚（铁律 6：服务端拼好，前端只渲染） */
  desc: string;
}

export const REGION_MAPS: readonly RegionMapDef[] = [
  {
    id: 'zhenwai_shandao',
    item: '镇外山道简图',
    /* 镇外一片：三处陌野 + 进出小镇的两条道（南去官道走镇中心南口，破庙通回春药铺） */
    places: ['shanlin', 'pomeao', 'guandao'],
    edges: [['zhenzhong', 'guandao'], ['guandao', 'shanlin'], ['shanlin', 'pomeao'], ['pomeao', 'yaopu']],
    price: 12,
    desc: '粗纸一张，墨线画到镇外为止：镇后山林、山间破庙、南去官道，以及它们之间的往来道路。'
      + '展开就能把图上所载一一记下；图上没有的地方，仍要自己走。'
  }
];

/**
 * ★ `world-data.ITEMS` 的摊入项（与 `CH2_MATERIALS` / `REALM_PILLS` 同一个位置）。
 *
 * `type:'use'` ⇒ 走既有的 `use` 动作、进背包、可买卖（货单要有它才算数，见 `data/shops.ts`）；
 * `regionMap` ⇒ `actions/use` 认这一支：**先算新增、已尽知不扣物**（MAP-COG-2）。
 */
export const REGION_MAP_ITEMS: Record<string, ItemDef> = Object.fromEntries(
  REGION_MAPS.map((d) => [d.item, { key: d.item, type: 'use' as const, price: d.price, desc: d.desc, regionMap: d.id }])
);
