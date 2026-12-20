/**
 * ★ SITUATION-v2：局势层（势力关系 + 府衙告示）。依据 `docs/world-situation/PLAN.md`、决策 D-SITUATION-01。
 *
 * 它做三件事，全部是**纯规则、零随机、零 AI**：
 *
 *   ① 日级结算势力关系：向各自的初始值（基准）回拉，并受**真实世界变量**轻推（官道不靖 ⇒ 坊市对黑风寨更恨……）。
 *      推移有界（偏离基准最多 `MAX_OFFSET`），三宗与上级总宗的上下级为**固定对**，不漂移；
 *   ② 关系跨档时，在城镇里留一句「听人说」（现场事件，区域投递，随 NPC 走动传开，不新增传播层）；
 *   ③ 每 7 个世界日在云集坊市（郡城坊市区）挂出一期青岚郡府告示，内容读自当前世界变量与关系档位。
 *
 * ★ 不做的事（与 PLAN §5 一致）：不存任何势力「实力值」；不新增世界时钟（只用 `w.day`）；
 *   不写任何世界变量与玩家数据；不调 AI。`SITUATION` 开关关着时本模块是纯 no-op（连状态对象都不建）。
 *
 * 状态落 `world_meta` 的 `situation_v1` 单键（零迁移）。首见只**锚定当日**，不回补历史；
 * 世界日倒退 ⇒ 重锚并撤下未来期号；坏数据读档即失败（fail closed，与宗门公告同一口径）。
 */
import type { GameEvent, WorldState } from './types.ts';
import { FACTION_IDS, factionOf } from './data/factions.ts';
import {
  RELATION_BANDS, RELATION_MAX, RELATION_MIN, SEED_BY_KEY, VARIABLE_PAIR_KEYS,
  pairKey, relationBandOf, type RelationBand
} from './data/faction-relations.ts';
import {
  YAMEN_BODIES, YAMEN_FACT_ORDER, YAMEN_INTERVAL_DAYS, YAMEN_KEEP, YAMEN_LEADS, YAMEN_LINE_POOL,
  YAMEN_MAX_LINES, YAMEN_TITLE, TIES_NEWS
} from './data/yamen-bulletin.ts';
import { CH2_PLACEMENTS } from './data/ch2-locations.ts';
import { LEGACY_MARKET_SCOPE, worldScopeDefinitions } from './data/sect-world-scopes.ts';
import { DEFAULT_SECT_ID } from './data/sects.ts';
import { CANGLING_SECT_ID } from './data/sects/cangling.ts';
import { DANXIA_SECT_ID } from './data/sects/danxia.ts';
import { sealPhaseOf } from './seal/state.ts';
import { worldScopeValues } from './scoped-world.ts';
import { hashSeed, worldSeedOf } from './store.ts';
import { markMetaChanged } from './persistence-change.ts';

export const SITUATION_META_KEY = 'situation_v1';
/** 偏离基准的最大幅度：推力在这个范围内才生效，免得长期失衡 */
export const MAX_OFFSET = 30;
/** 每隔几个世界日向基准回拉 1 点 */
export const DRIFT_EVERY_DAYS = 2;
/** 一次结算最多处理多少个世界日（离线很久再回来时不补全，只处理最近这几天） */
export const MAX_CATCHUP_DAYS = 14;

export interface YamenIssue { n: number; day: number; lines: string[] }
export interface SituationState {
  version: 1;
  /** 已结算到哪个世界日 */
  throughDay: number;
  /** 可变对的当前值；固定对不在这里 */
  relations: Record<string, number>;
  /** 可变对当前所处档位（带迟滞，防抖） */
  bands: Record<string, RelationBand>;
  yamen: { lastIssue: number; issues: YamenIssue[] };
}

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v);
const rec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** 全新状态：以当日锚定，关系取初始值，告示游标取当前期号（不补发历史） */
export function initialSituation(day: number): SituationState {
  const relations: Record<string, number> = {};
  const bands: Record<string, RelationBand> = {};
  for (const key of VARIABLE_PAIR_KEYS) {
    const v = SEED_BY_KEY.get(key)!.value;
    relations[key] = v;
    bands[key] = relationBandOf(v);
  }
  return { version: 1, throughDay: day, relations, bands, yamen: { lastIssue: Math.floor(day / YAMEN_INTERVAL_DAYS), issues: [] } };
}

/** 读档解析：任何一处不合法就整份拒绝（调用方 fail closed）；新增的可变对按初始值补齐 */
export function parseSituationState(raw: unknown): SituationState | undefined {
  if (typeof raw === 'string') { try { raw = JSON.parse(raw); } catch { return undefined; } }
  if (!rec(raw) || raw.version !== 1 || !isInt(raw.throughDay) || raw.throughDay < 0) return undefined;
  if (!rec(raw.relations) || !rec(raw.bands) || !rec(raw.yamen)) return undefined;
  const known = new Set(VARIABLE_PAIR_KEYS);
  const base = initialSituation(raw.throughDay);
  const relations = { ...base.relations };
  const bands = { ...base.bands };
  for (const [k, v] of Object.entries(raw.relations)) {
    if (!known.has(k) || !isInt(v) || v < RELATION_MIN || v > RELATION_MAX) return undefined;
    relations[k] = v;
  }
  for (const [k, v] of Object.entries(raw.bands)) {
    if (!known.has(k) || typeof v !== 'string' || !(RELATION_BANDS as readonly string[]).includes(v)) return undefined;
    bands[k] = v as RelationBand;
  }
  const y = raw.yamen;
  if (!isInt(y.lastIssue) || y.lastIssue < 0 || !Array.isArray(y.issues) || y.issues.length > YAMEN_KEEP) return undefined;
  const issues: YamenIssue[] = [];
  for (const i of y.issues) {
    if (!rec(i) || !isInt(i.n) || i.n < 1 || !isInt(i.day) || i.day !== i.n * YAMEN_INTERVAL_DAYS || i.n > (y.lastIssue as number)
      || !Array.isArray(i.lines) || i.lines.length < 1 || i.lines.length > YAMEN_MAX_LINES
      || i.lines.some(l => typeof l !== 'string' || !YAMEN_LINE_POOL.has(l))
      || (issues.length > 0 && i.n <= issues.at(-1)!.n)) return undefined;
    issues.push({ n: i.n, day: i.day, lines: [...(i.lines as string[])] });
  }
  return { version: 1, throughDay: raw.throughDay, relations, bands, yamen: { lastIssue: y.lastIssue as number, issues } };
}

/* ============================================================================
 * 一、读口
 * ========================================================================== */

/** 两势力当前关系值：固定对读初始值；可变对读状态；没登记 ⇒ 0；状态未建（开关关着）⇒ undefined */
export function relationValue(w: WorldState, a: string, b: string): number | undefined {
  const key = pairKey(a, b);
  const seed = SEED_BY_KEY.get(key);
  if (!seed) return w.situation ? 0 : undefined;
  if (seed.fixed) return seed.value;
  return w.situation ? w.situation.relations[key] ?? seed.value : undefined;
}

/** 两势力当前关系档位；状态未建 ⇒ undefined（调用方据此不出任何局势文案，行为与开关关着时逐字节一致） */
export function relationBand(w: WorldState, a: string, b: string): RelationBand | undefined {
  const key = pairKey(a, b);
  const seed = SEED_BY_KEY.get(key);
  if (!seed) return w.situation ? 'neutral' : undefined;
  if (seed.fixed) return relationBandOf(seed.value);
  return w.situation ? w.situation.bands[key] ?? relationBandOf(seed.value) : undefined;
}

/* ============================================================================
 * 二、日级结算
 * ========================================================================== */

type Push = -1 | 0 | 1;
interface Pressure { readonly a: string; readonly b: string; readonly push: (w: WorldState) => Push }

function qingyunSealNeedsAid(w: WorldState): boolean {
  const phase = sealPhaseOf(w, DEFAULT_SECT_ID);
  return phase === 'worsening' || phase === 'critical';
}

function marketMaterialPrice(w: WorldState): number | undefined {
  const scope = `region:${LEGACY_MARKET_SCOPE}` as const;
  const defs = worldScopeDefinitions();
  return defs[scope] ? worldScopeValues(w, scope, defs).market_material_price : undefined;
}

/**
 * 世界信号对关系的推力（每对每个世界日至多 ±1）。只读世界状态。
 * 每对一条规则；固定对、总宗与隐世不在此列。
 */
const PRESSURES: readonly Pressure[] = Object.freeze([
  { a: 'blackwind', b: 'qinglan_yamen', push: ({ vars: v }) => (v.bandit_power >= 60 ? -1 : 0) },
  { a: 'blackwind', b: 'yunji_market', push: ({ vars: v }) => (v.route_safety <= 30 ? -1 : v.route_safety >= 55 ? 1 : 0) },
  { a: 'qinglan_yamen', b: 'yunji_market', push: ({ vars: v }) => (v.route_safety <= 30 ? -1 : v.zhen_prosperity >= 55 ? 1 : 0) },
  { a: 'qinglan_yamen', b: 'qingyun', push: ({ vars: v }) => (v.qingyun_anomaly >= 70 ? 1 : 0) },
  { a: 'blackwind', b: 'sanxiu', push: ({ vars: v }) => (v.route_safety <= 30 ? -1 : 0) },
  { a: 'sanxiu', b: 'yunji_market', push: ({ vars: v }) => (v.zhen_prosperity >= 55 ? 1 : v.zhen_prosperity <= 30 ? -1 : 0) },
  { a: DEFAULT_SECT_ID, b: DANXIA_SECT_ID, push: w => (qingyunSealNeedsAid(w) ? 1 : 0) },
  { a: DEFAULT_SECT_ID, b: CANGLING_SECT_ID, push: w => {
    const aid = qingyunSealNeedsAid(w);
    const competition = (marketMaterialPrice(w) ?? 0) >= 65;
    // 同日的援手与争价相抵，净推力为零，照常回拉。
    return aid === competition ? 0 : aid ? 1 : -1;
  } },
  { a: CANGLING_SECT_ID, b: 'qinglan_yamen', push: w => (w.vars.bandit_power >= 60 ? 1 : 0) },
  { a: DANXIA_SECT_ID, b: 'qinglan_yamen', push: w => (w.vars.zhen_food_pressure >= 70 ? 1 : 0) },
  { a: CANGLING_SECT_ID, b: DANXIA_SECT_ID, push: w => (w.vars.bandit_power >= 60 ? 1 : 0) }
]);

/** 推力表引用的势力必须是登记过的势力、且是可变对（由测试守卫） */
export const SITUATION_PRESSURE_PAIRS: readonly string[] = Object.freeze(PRESSURES.map(p => pairKey(p.a, p.b)));

function settleOneDay(w: WorldState, st: SituationState, day: number): void {
  const pushed = new Set<string>();
  for (const p of PRESSURES) {
    const key = pairKey(p.a, p.b);
    const seed = SEED_BY_KEY.get(key);
    if (!seed || seed.fixed) continue;
    const dir = p.push(w);
    if (dir === 0) continue;
    const cur = st.relations[key] ?? seed.value;
    const off = cur - seed.value;
    pushed.add(key);                                          /* 推力仍在 ⇒ 这一天不回拉（否则在封顶处来回抖） */
    /* 偏离已到上限、且继续往外推 ⇒ 不再推；往回推始终允许 */
    if (Math.abs(off) >= MAX_OFFSET && Math.sign(off) === dir) continue;
    st.relations[key] = Math.max(RELATION_MIN, Math.min(RELATION_MAX, cur + dir));
  }
  if (day % DRIFT_EVERY_DAYS !== 0) return;
  for (const key of VARIABLE_PAIR_KEYS) {
    if (pushed.has(key)) continue;
    const base = SEED_BY_KEY.get(key)!.value;
    const cur = st.relations[key] ?? base;
    if (cur !== base) st.relations[key] = cur + Math.sign(base - cur);
  }
}

/* ============================================================================
 * 三、府衙告示
 * ========================================================================== */

const yunjiLocs = new Set(CH2_PLACEMENTS.filter(p => p.zone === 'yunji').map(p => p.locationId));
/** 告示贴出的地点（挂出一期时的现场事件落在这里） */
export const YAMEN_BOARD_LOC = 'yj_jie';

const friendly = (b: RelationBand | undefined) => b === 'cordial' || b === 'allied';
const strained = (b: RelationBand | undefined) => b === 'wary' || b === 'hostile';

/** 前几条固定上榜（最要紧的事实）；事实超过上限时，其余的按期号轮换，让每类事实都有露面的机会 */
const FIXED_HEAD = 3;

/**
 * 此刻的事实键（按 YAMEN_FACT_ORDER，封顶 YAMEN_MAX_LINES）。读 `w.vars` 与关系档位，不写任何状态。
 * `n`（期号）只在事实多于上限时用来轮换后面的几条；缺省不轮换（测试与调用方可不传）。
 */
export function yamenFactKeys(w: WorldState, n?: number): string[] {
  const v = w.vars;
  const out: Record<string, string[]> = { bandit: [], route: [], beast: [], zhen: [], town: [], market: [], ties_sect: [], ties_market: [], calm: [] };
  if (v.bandit_power >= 60) out.bandit!.push('bandit:strong'); else if (v.bandit_power <= 30) out.bandit!.push('bandit:weak');
  out.route!.push(v.route_safety <= 30 ? 'route:unsafe' : v.route_safety >= 55 ? 'route:safe' : 'route:mid');
  if (v.qingyun_anomaly >= 70) out.beast!.push('beast:high'); else if (v.qingyun_anomaly <= 20) out.beast!.push('beast:calm');
  if (v.zhen_safety <= 40) out.zhen!.push('zhen:low'); else if (v.zhen_safety >= 70) out.zhen!.push('zhen:high');
  if (v.zhen_prosperity <= 30) out.town!.push('town:poor'); else if (v.zhen_prosperity >= 55) out.town!.push('town:thriving');
  const price = marketMaterialPrice(w);
  if (price !== undefined) { if (price >= 65) out.market!.push('market:high'); else if (price <= 35) out.market!.push('market:low'); }
  const sect = relationBand(w, 'qinglan_yamen', 'qingyun');
  if (friendly(sect)) out.ties_sect!.push('ties_sect:friendly'); else if (strained(sect)) out.ties_sect!.push('ties_sect:strained');
  const mkt = relationBand(w, 'qinglan_yamen', 'yunji_market');
  if (friendly(mkt)) out.ties_market!.push('ties_market:friendly'); else if (strained(mkt)) out.ties_market!.push('ties_market:strained');
  const keys = YAMEN_FACT_ORDER.flatMap(k => out[k]!).filter(k => !k.startsWith('calm'));
  if (!keys.length) return ['calm:all'];
  if (keys.length <= YAMEN_MAX_LINES) return keys;
  const head = keys.slice(0, FIXED_HEAD), rest = keys.slice(FIXED_HEAD);
  const start = n === undefined ? 0 : ((n % rest.length) + rest.length) % rest.length;
  const picked = new Set(Array.from({ length: YAMEN_MAX_LINES - FIXED_HEAD }, (_, i) => rest[(start + i) % rest.length]!));
  return [...head, ...rest.filter(k => picked.has(k))];                 /* 保持原先后顺序 */
}

/** 一期的正文：确定性选句（同一世界种子 / 期号 / 事实键永远是同一句） */
export function yamenLines(w: WorldState, n: number): string[] {
  const seed = worldSeedOf(w);
  return yamenFactKeys(w, n).map(key => {
    const bodies = YAMEN_BODIES[key]!;
    return YAMEN_LEADS[hashSeed(seed, 'yamen_lead', n, key) % YAMEN_LEADS.length]! + bodies[hashSeed(seed, 'yamen_body', n, key) % bodies.length]!;
  });
}

/* ============================================================================
 * 四、世界时钟入口
 * ========================================================================== */

/**
 * 世界时钟调用（只在权威世界时钟里，玩家动作不推）。幂等：同一世界日只结算一次，同一期只出一次。
 * 开关关着（`w.situationOn !== true`）⇒ 纯 no-op：不建状态、不脏、不产事件。
 */
export function tickSituation(w: WorldState, events: GameEvent[]): void {
  if (w.situationOn !== true || !isInt(w.day) || w.day < 0) return;
  let st = w.situation;
  if (!st) {
    w.situation = initialSituation(w.day);
    markMetaChanged(w, 'situation');
    return;                                                  /* 首见：只锚定当日，不回补 */
  }
  let dirty = false;
  const n = Math.floor(w.day / YAMEN_INTERVAL_DAYS);

  if (w.day < st.throughDay) {                               /* 世界日倒退：重锚，撤下未来期号，不出事件 */
    st.throughDay = w.day;
    st.yamen.lastIssue = n;
    st.yamen.issues = st.yamen.issues.filter(i => i.n <= n);
    markMetaChanged(w, 'situation');
    return;
  }

  if (w.day > st.throughDay) {
    const from = Math.max(st.throughDay + 1, w.day - MAX_CATCHUP_DAYS + 1);
    for (let d = from; d <= w.day; d++) settleOneDay(w, st, d);
    st.throughDay = w.day;
    dirty = true;
    for (const key of VARIABLE_PAIR_KEYS) {                  /* 跨档检测（带迟滞）：只在真正跨档时留一句 */
      const prev = st.bands[key];
      const next = relationBandOf(st.relations[key]!, prev);
      if (next === prev) continue;
      st.bands[key] = next;
      const text = TIES_NEWS[key + '|' + next];
      if (text) {
        events.push({
          t: 'sys', text, loc: 'zhenzhong', audience: 'scene',
          delivery: { kind: 'region', id: 'qingshi' }, knowledgeSource: 'world_evolution'
        });
      }
    }
  }

  if (n > st.yamen.lastIssue && n >= 1) {                    /* 出刊：时钟一次跳过好几周只出当前这一期 */
    st.yamen.issues = [...st.yamen.issues, { n, day: n * YAMEN_INTERVAL_DAYS, lines: yamenLines(w, n) }].slice(-YAMEN_KEEP);
    st.yamen.lastIssue = n;
    dirty = true;
    events.push({ t: 'sys', text: '青岚郡府在云集坊市的告示栏挂出了新一期告示。', audience: 'scene', loc: YAMEN_BOARD_LOC });
  } else if (n < st.yamen.lastIssue) {
    st.yamen.lastIssue = n;
    dirty = true;
  }
  if (dirty) markMetaChanged(w, 'situation');
}

/* ============================================================================
 * 五、展示视图（服务端拼好，前端只渲染）
 * ========================================================================== */

export interface YamenBulletinView {
  title: string;
  issueLabel: string;
  lines: string[];
  nextLabel: string;
}

/** 只有人在云集坊市（郡城坊市区）才读得到；没有状态 / 没出过刊 ⇒ null */
export function yamenBulletinViewOf(w: WorldState, loc: string): YamenBulletinView | null {
  if (!w.situation || !yunjiLocs.has(loc)) return null;
  const st = w.situation.yamen;
  const latest = st.issues.at(-1);
  const nextDay = (st.lastIssue + 1) * YAMEN_INTERVAL_DAYS;
  if (!latest) return { title: YAMEN_TITLE, issueLabel: '尚未挂出第一期。', lines: [], nextLabel: '下一期：世界第 ' + nextDay + ' 日。' };
  return {
    title: YAMEN_TITLE,
    issueLabel: '第 ' + latest.n + ' 期 · 世界第 ' + latest.day + ' 日',
    lines: [...latest.lines],
    nextLabel: '下一期：世界第 ' + nextDay + ' 日。'
  };
}

/** 供测试与校验：登记过的势力 id 集合 */
export const KNOWN_FACTION_IDS: ReadonlySet<string> = new Set(FACTION_IDS);
export { factionOf };
