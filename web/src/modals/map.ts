import { state, rec, arr, str, num, bool, esc } from '../state.ts';

interface MapNodeRec {
  id: string;
  name: string;
  tag: string;
  here: boolean;
  near: boolean;
  visited: boolean;
  hops: number;
  links: Array<{ dir: string; to: string }>;
  raw: Record<string, unknown>;
}

const DIR_VEC: Record<string, [number, number]> = {
  n: [0, -1],
  s: [0, 1],
  e: [1, 0],
  w: [-1, 0]
};

/** 基于服务端已认知节点与可见边构建防剧透 2D 拓扑坐标与交互式 SVG 小地图。 */
function renderTopologySvg(nodes: MapNodeRec[], inJourney: boolean): string {
  if (nodes.length === 0) return '';
  const byId = new Map<string, MapNodeRec>(nodes.map(n => [n.id, n]));
  const coords = new Map<string, [number, number]>();
  const occupied = new Set<string>();

  const claim = (id: string, x: number, y: number): [number, number] => {
    let cx = x;
    let cy = y;
    let radius = 0;
    while (occupied.has(`${cx},${cy}`)) {
      radius++;
      const offsets: Array<[number, number]> = [
        [radius, 0], [-radius, 0], [0, radius], [0, -radius],
        [radius, radius], [-radius, radius], [radius, -radius], [-radius, -radius]
      ];
      let placed = false;
      for (const [dx, dy] of offsets) {
        if (!occupied.has(`${x + dx},${y + dy}`)) {
          cx = x + dx; cy = y + dy; placed = true; break;
        }
      }
      if (placed) break;
    }
    occupied.add(`${cx},${cy}`);
    coords.set(id, [cx, cy]);
    return [cx, cy];
  };

  // 从当前位置（若无则首个节点）做 BFS 展开连通分量；多分量向右平铺
  const roots = [nodes.find(n => n.here)?.id, ...nodes.map(n => n.id)].filter((x): x is string => !!x);
  let nextIslandX = 0;
  for (const rootId of roots) {
    if (coords.has(rootId)) continue;
    claim(rootId, nextIslandX, 0);
    const queue = [rootId];
    while (queue.length) {
      const curId = queue.shift()!;
      const cur = byId.get(curId);
      const [x, y] = coords.get(curId)!;
      if (!cur) continue;
      for (const lk of cur.links) {
        if (!byId.has(lk.to) || coords.has(lk.to)) continue;
        const vec = DIR_VEC[lk.dir] ?? [1, 0];
        claim(lk.to, x + vec[0], y + vec[1]);
        queue.push(lk.to);
      }
    }
    let maxX = nextIslandX;
    for (const [x] of coords.values()) if (x > maxX) maxX = x;
    nextIslandX = maxX + 2;
  }

  const STEP_X = 98;
  const STEP_Y = 58;
  const PAD_X = 64;
  const PAD_Y = 38;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [x, y] of coords.values()) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const width = Math.max(380, (maxX - minX) * STEP_X + PAD_X * 2);
  const height = Math.max(168, (maxY - minY) * STEP_Y + PAD_Y * 2);
  const px = (x: number) => (x - minX) * STEP_X + PAD_X;
  const py = (y: number) => (y - minY) * STEP_Y + PAD_Y;

  // 去重绘制无向通路边
  const edgeKeys = new Set<string>();
  const edgesSvg: string[] = [];
  for (const n of nodes) {
    const p1 = coords.get(n.id);
    if (!p1) continue;
    for (const lk of n.links) {
      const p2 = coords.get(lk.to);
      if (!p2) continue;
      const key = n.id < lk.to ? `${n.id}|${lk.to}` : `${lk.to}|${n.id}`;
      if (edgeKeys.has(key)) continue;
      edgeKeys.add(key);
      const isHereEdge = n.here || byId.get(lk.to)?.here;
      edgesSvg.push(`<line x1="${px(p1[0])}" y1="${py(p1[1])}" x2="${px(p2[0])}" y2="${py(p2[1])}" class="svg-map-edge${isHereEdge ? ' near' : ''}" />`);
    }
  }

  const nodesSvg = nodes.map(n => {
    const p = coords.get(n.id)!;
    const cx = px(p[0]);
    const cy = py(p[1]);
    const canGo = !n.here && !inJourney && (n.near || n.hops > 0);
    const shortName = n.name.length > 5 ? n.name.slice(0, 5) : n.name;
    const cls = n.here ? 'here' : n.near ? 'near' : n.visited ? 'visited' : 'known';
    const actAttrs = canGo ? `data-act="travel-to" data-loc="${esc(n.id)}" role="button" tabindex="0"` : '';
    const tip = n.here ? `${n.name}（此刻在此）` : canGo ? `点击赶往 ${n.name}（${n.near ? '相邻 1 步' : `距 ${n.hops} 步`}）` : `${n.name}（需先沿途走通）`;
    return `<g class="svg-map-node ${cls}${canGo ? ' clickable' : ''}" transform="translate(${cx},${cy})" ${actAttrs}>
      <title>${esc(tip)}</title>
      ${n.here ? '<rect x="-42" y="-17" width="84" height="34" rx="9" class="svg-map-pulse" />' : ''}
      <rect x="-38" y="-14" width="76" height="28" rx="7" class="svg-map-box" />
      <text y="4" text-anchor="middle" class="svg-map-label">${esc(shortName)}</text>
    </g>`;
  }).join('');

  return `<div class="svg-map-wrap">
    <div class="svg-map-legend small muted">
      <span><i class="lg-dot here"></i>此刻在此</span>
      <span><i class="lg-dot near"></i>相邻直达</span>
      <span><i class="lg-dot visited"></i>已探可赶路（点节点直达）</span>
      <span style="margin-left:auto">上北 · 下南 · 左西 · 右东</span>
    </div>
    <div class="svg-map-scroll">
      <svg class="svg-map" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="已探地界拓扑图">
        ${edgesSvg.join('')}
        ${nodesSvg}
      </svg>
    </div>
  </div>`;
}

/** 已探区域简图与一键赶路弹窗（SVG 拓扑图 + 分组卡片，严守防剧透原则：只列已认知地界）。 */
export function renderMapModalHtml(): string {
  if (!state.mapOpen) return '';
  const snap = rec(state.status.snapshot);
  const rawItems = arr(snap.map).map(rec);
  const here = rec(snap.here);
  const journey = rec(snap.journey);
  const inJourney = str(journey.to).length > 0;

  const nodes: MapNodeRec[] = rawItems.map(m => ({
    id: str(m.id),
    name: str(m.name, str(m.id)),
    tag: str(m.tag, '地'),
    here: bool(m.here),
    near: bool(m.near),
    visited: bool(m.visited),
    hops: num(m.route),
    links: arr(m.links).map(rec).map(l => ({ dir: str(l.dir), to: str(l.to) })).filter(l => l.dir && l.to),
    raw: m
  })).filter(n => n.id);

  const visitedCount = nodes.filter(m => m.visited || m.here).length;
  const groups = new Map<string, MapNodeRec[]>();
  const TAG_ORDER = ['镇', '坊', '宗', '山', '野', '秘'];
  for (const m of nodes) {
    if (!groups.has(m.tag)) groups.set(m.tag, []);
    groups.get(m.tag)!.push(m);
  }
  const orderedTags = [...groups.keys()].sort((a, b) => {
    const ia = TAG_ORDER.indexOf(a);
    const ib = TAG_ORDER.indexOf(b);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  });

  return `<div class="modal-mask" data-mask="map">
    <div class="modal bio-modal" role="dialog" aria-modal="true" aria-label="已探地界简图">
      <div class="modal-head">
        <h2>已探地界简图 · 拓扑寻路</h2>
        <button class="modal-x" data-act="close-map" aria-label="关闭">×</button>
      </div>
      <div class="bio-fact" style="margin-top:0;margin-bottom:8px">
        当前位置：<strong>${esc(str(here.name, '未知之地'))}</strong> · 已踏足 <strong>${visitedCount}</strong> 处地界（仅展示已走过或已知晓地界，点击图中节点或下方按钮即可一键赶路）。
      </div>
      ${inJourney ? `<div class="party-card" style="margin-bottom:8px">
        <div class="kv small">
          <span>正在赶往 <strong>${esc(str(journey.toName, str(journey.to)))}</strong>（${num(journey.done)} / ${num(journey.total)} 段）</span>
          <span class="bag-acts">
            <button class="btn tiny primary" data-act="travel-step" ${state.busy ? 'disabled' : ''}>推进行程</button>
            <button class="btn tiny ghost" data-act="travel-stop" ${state.busy ? 'disabled' : ''}>停步</button>
          </span>
        </div>
      </div>` : ''}
      ${renderTopologySvg(nodes, inJourney)}
      <div class="bio-list" style="padding:8px 10px;max-height:36vh">
        ${orderedTags.length ? orderedTags.map(tag => {
          const items = groups.get(tag)!;
          return `<div class="section-title" style="margin-top:6px">${esc(tag)} · ${items.length} 处</div>
            <div class="map-grid">
              ${items.map(n => {
                const m = n.raw;
                const carriage = rec(m.carriage);
                const sword = rec(m.sword);
                const canGo = !n.here && !inJourney && (n.near || n.hops > 0);
                return `<div class="map-node ${n.here ? 'here' : n.visited ? 'visited' : ''}">
                  <div class="kv small">
                    <strong>${esc(n.name)}</strong>
                    ${n.here
                      ? '<span class="chip good">此刻在此</span>'
                      : n.near
                        ? '<span class="chip world">相邻 1 步</span>'
                        : n.hops > 0
                          ? `<span class="chip fact">距 ${n.hops} 步</span>`
                          : '<span class="chip">未连通</span>'}
                  </div>
                  <div class="bag-acts" style="margin-top:4px;flex-wrap:wrap">
                    ${canGo ? `<button class="btn tiny primary" data-act="travel-to" data-loc="${esc(n.id)}" ${state.busy ? 'disabled' : ''}>${n.near ? '步往此地' : `赶路（${n.hops}段）`}</button>` : ''}
                    ${!n.here && !inJourney && Object.keys(carriage).length ? `<button class="btn tiny ${bool(carriage.ok) ? 'good' : 'ghost'}" data-act="travel-carriage" data-loc="${esc(n.id)}" title="${esc(str(carriage.reason) || `雇车 ${num(carriage.cost)} 灵石，约 ${num(carriage.seconds)} 秒`)}" ${state.busy || !bool(carriage.ok) ? 'disabled' : ''}>雇车（${num(carriage.cost)}灵石）</button>` : ''}
                    ${!n.here && !inJourney && Object.keys(sword).length ? `<button class="btn tiny ${bool(sword.ok) ? 'good' : 'ghost'}" data-act="travel-sword" data-loc="${esc(n.id)}" title="${esc(str(sword.reason) || `御剑约 ${num(sword.seconds)} 秒`)}" ${state.busy || !bool(sword.ok) ? 'disabled' : ''}>御剑</button>` : ''}
                    ${!n.here && !canGo ? '<span class="small muted">需先沿途走通</span>' : ''}
                  </div>
                </div>`;
              }).join('')}
            </div>`;
        }).join('') : '<div class="empty">尚未探明周边地界。</div>'}
      </div>
      <div class="foot"><button class="btn" data-act="close-map">关闭</button></div>
    </div>
  </div>`;
}
