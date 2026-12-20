import {memoInProjection} from './projection-scope.ts';
/**
 * 走熟的路 —— 只在**去过的地方**之间找路（T-163 / D-186）。
 *
 * 「赶路」= 沿着已踏足的地点一段一段走过去。它**不发现新路**：
 * 没去过的地方仍要玩家自己走出来（找路的发现感留着）；一条路里只要有一个节点没踏足过，就走不通。
 *
 * 纯函数、无 IO、只读：地图边只来自 `LOCATIONS`（与 `move` 判据同源）。
 */
import type { ExitDir, Player } from './types.ts';
import { LOCATIONS } from './world-data.ts';

/** 一次赶路最多几段。目的只是给未来地图长大留一道保险 —— 当前地图上任意两地最短 10 段（河湾村 ↔ 问心殿），
 * 上限必须**不小于地图直径**，否则会出现"走熟了却赶不过去"（守卫见 `tests/t163-travel.test.ts` A⑦）。
 * 时间上不额外占便宜：每一段都是一次完整的移动，与玩家一段一段点的耗时相同
 * ★ C2-28 / D-298：内门片与后山挂上后直径 17（藏经阁里间 ↔ 柳溪镇旧矿坑），随之 16 → 17
 * ★ CH3-G2-FOUNDATION-REGIONS-01：断碑遗墟挂在商道驿站以北，最深一处（遗墟主殿 ↔ 宗门内门深处）20 段，随之 17 → 20
 * ★ EXP-SECT-TOPO-01 / D-EXP-SECT-TRAVEL-CAP-01（用户 2026-10-22 批准）：直径 18、余量只剩 2，装不下新增宗门 → 20 → 30。
 *   单个青云规模宗挂在最偏远的锚点直径也只到 23；上限仍须 ≥ 全图直径，守卫见 `tests/exp-sect-topo-01.test.ts`。 */
export const TRAVEL_MAX_HOPS = 30;

const DIR_ORDER: readonly ExitDir[] = ['n', 'e', 's', 'w'];

/**
 * 从玩家当前位置到 `to` 的最短路（方向序列）。
 *
 * 规则：
 *   · `to` 与当前位置相邻 ⇒ 一段（相邻的地方哪怕没去过也能走 —— 那就是普通的 `move`）；
 *   · 否则 `to` 必须**去过**，且途经每一个节点都必须去过；
 *   · 层层展开的顺序固定（方向 n→e→s→w），同长路径取同一条 ⇒ 结果与遍历顺序无关；
 *   · 超过 `TRAVEL_MAX_HOPS` 段 ⇒ 视为走不通。
 * 无路 / 已在此处 ⇒ `null`。
 */
const ROUTES = Symbol('visited-routes');
export function visitedRoute(p: Player, to: string): ExitDir[] | null {
  const routes = memoInProjection(p, ROUTES, () => visitedRoutes(p));
  return routes ? routes.get(to)?.slice() ?? null : uncachedVisitedRoute(p, to);
}
function uncachedVisitedRoute(p: Player, to: string): ExitDir[] | null {
  if (!LOCATIONS[to] || to === p.loc || !LOCATIONS[p.loc]) return null;
  const seen = (id: string): boolean => (p.visited?.[id] ?? 0) > 0;
  const adjacent = Object.values(LOCATIONS[p.loc]!.exits).includes(to);
  if (!adjacent && !seen(to)) return null;

  const prev = new Map<string, { from: string; dir: ExitDir }>();
  const visited = new Set<string>([p.loc]);
  let frontier: string[] = [p.loc];
  for (let hop = 1; hop <= TRAVEL_MAX_HOPS && frontier.length > 0; hop++) {
    const next: string[] = [];
    for (const node of frontier) {
      const exits = LOCATIONS[node]!.exits;
      for (const dir of DIR_ORDER) {
        const dest = exits[dir];
        if (!dest || !LOCATIONS[dest] || visited.has(dest)) continue;
        /* 途经的节点必须去过；终点已在上面判过（相邻例外） */
        if (dest !== to && !seen(dest)) continue;
        visited.add(dest);
        prev.set(dest, { from: node, dir });
        if (dest === to) {
          const path: ExitDir[] = [];
          for (let cur = to; cur !== p.loc;) {
            const step = prev.get(cur)!;
            path.unshift(step.dir);
            cur = step.from;
          }
          return path;
        }
        next.push(dest);
      }
    }
    frontier = next;
  }
  return null;
}

/** The same n/e/s/w BFS, shared by all destinations in one snapshot. Unseen adjacent nodes are endpoints only. */
function visitedRoutes(p: Player): Map<string, ExitDir[]> {
  const paths = new Map<string, ExitDir[]>();
  if (!LOCATIONS[p.loc]) return paths;
  const seen = new Set([p.loc]);
  let frontier = [p.loc];
  for (let hop = 1; hop <= TRAVEL_MAX_HOPS && frontier.length; hop++) {
    const next: string[] = [];
    for (const at of frontier) for (const dir of DIR_ORDER) {
      const to = LOCATIONS[at]!.exits[dir];
      if (!to || !LOCATIONS[to] || seen.has(to)) continue;
      const known = (p.visited?.[to] ?? 0) > 0;
      if (!known && at !== p.loc) continue;
      seen.add(to); paths.set(to, [...(paths.get(at) ?? []), dir]);
      if (known) next.push(to);
    }
    frontier = next;
  }
  return paths;
}
