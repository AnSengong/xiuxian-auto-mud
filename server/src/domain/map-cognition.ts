import {memoInReadOnlyProjection} from './projection-scope.ts';
const placeViewMemo=Symbol('map-place-read-only');
import { PUBLIC_CLINICS } from './data/ch3-danxia-visitor.ts';
import { CH3_CLINIC_ENABLED } from '../shared/config.ts';
/**
 * ★ 首期「地图认知与逐步发现」（2026-10-06）—— 领域模块。
 *
 * ## 它回答的四个问题
 *
 * | 问题 | 读口 |
 * |---|---|
 * | 这个地方的**名字**他知道吗？ | `isPlaceKnown` |
 * | 这条**走法**他走过 / 被明确指过吗？ | `isRouteKnown` |
 * | 这个出口该显示真名，还是「向南的大路」？ | `exitNameOf` |
 * | 全图 / 区域图要不要下发这一处？ | `placeVisibleTo` |
 *
 * ## 四条硬边界（每条都有定向用例钉着）
 *
 * 1. **认知与到访、门禁分开。**
 *    - 到访 = `players.visited`（`actions/move` 写，实际走过几次）；
 *    - 通行 = `location-danger.locationRefusal`（境界 / 职阶 / 剧情）；
 *    - 认知 = 本模块（名字可不可见 / 这条路知不知道）。
 *    ⇒ 「揭示 ≠ 放行」：`revealPlace(p, 'sect_forbidden')` 只让名字可见，`move` 照样被门禁拒绝。
 * 2. **读侧纯函数，写侧一个入口。**
 *    `isPlaceKnown` / `isRouteKnown` / `exitNameOf` / `placeVisibleTo` **不写任何字节** ——
 *    地图投影、快照、guidance、任务文案可以随便调。写只有 `revealPlace` / `revealRoute`
 *    两个原语（`noteArrival` / `hearingDirections` 只是它们的两处调用口径），
 *    且只在**动作真的成功之后**被调用（move 落地 / explore 产出 / talk 得到指路）。
 * 3. **默认已知是规则投影，不是写进存档的副本。**
 *    小镇公共区、入宗后的宗门公共区、任务提示点到过的地名，都在**读时**从
 *    （`data/map-knowledge.ts` 配置 + `p.quests` + 宗门身份）推出来 ——
 *    于是旧档不需要迁移、登录第一帧就一致（与 `mapAccessOf` 从 visited 推可去同一种做法）。
 *    真正"发现"的东西（走通的路、观察到的岔路）才写 `flags.mapKnowledge`。
 * 4. **按玩家隔离。** 认知住在 `players.flags`（每名玩家自己的行）——
 *    A 走过、看过的东西不会点亮 B 的地图；共享拓扑（`LOCATIONS`）一个字节都不动。
 *
 * ## 存储（复用既有存储方式，不同时加 JSON 与独立列）
 *
 * `flags.mapKnowledge`（既有 `players.flags` JSON 列，**零迁移**；读取白名单见 `player-repo`）：
 *   · `places[loc]`      = 得知来源（`arrive` / `explore` / `directions` / `quest` / `map`），只作留痕与诊断；
 *   · `routes['from>dir']` = 同上（方向出口：本作的角色移动以"出口"为单位）。
 * 到访**不重复存进这里** —— 那是 `visited` 的职责。
 */
import type { Player, ExitDir, MapKnowledge, MapRevealCause } from './types.ts';
import { LOCATIONS } from './world-data.ts';
import {
  DISCOVERIES, EXIT_HINT_OVERRIDES, SECT_UNREVEALED_DEPARTMENTS,
  TOWN_DEFAULT_KNOWN, UNKNOWN_EXIT_NOUN_FALLBACK, UNKNOWN_EXIT_NOUNS,
  type DiscoveryDef
} from './data/map-knowledge.ts';
import { sectPlaceOf } from './data/sects.ts';
import { selectedSectId } from './sect-account.ts';
import { isSectMember } from './sect-membership.ts';
import {advancedDisclosureAllowed} from './post-golden-disclosure.ts';
import { dynamicDiscoveriesAt } from './dynamic-map-registry.ts';

const DIRS: readonly ExitDir[] = ['n', 'e', 's', 'w'];
const DIR_CN: Readonly<Record<ExitDir, string>> = { n: '北', e: '东', s: '南', w: '西' };

/* ============================================================================
 * 一、库里的值不可信：解析器（player-repo 的读取白名单用）
 * ========================================================================== */

const CAUSES: ReadonlySet<string> = new Set(['arrive', 'explore', 'directions', 'quest', 'map']);
/** 键数上界（现有地图 ~40 地点；坏库不能把内存撑爆 —— 多余的一律丢弃） */
const MAX_KEYS = 512;

/** 只留"键有意义的 → 闭集来源"；一条都不剩 ⇒ `null`（"还没有"与"有但是空的"不是同一件事） */
function pickKnown(v: unknown, ok: (key: string) => boolean): Record<string, MapRevealCause> | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const out: Record<string, MapRevealCause> = {};
  let n = 0;
  for (const [k, cause] of Object.entries(v as Record<string, unknown>)) {
    if (n >= MAX_KEYS) break;
    if (k === '' || !ok(k)) continue;
    if (typeof cause !== 'string' || !CAUSES.has(cause)) continue;
    out[k] = cause as MapRevealCause;
    n++;
  }
  return Object.keys(out).length ? out : null;
}

/** 库里的 `flags.mapKnowledge` → 合法形状（坏值丢弃；一条都不剩 ⇒ `undefined`） */
export function parseMapKnowledge(raw: unknown): MapKnowledge | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const o = raw as Record<string, unknown>;
  const places = pickKnown(o['places'], (k) => Object.hasOwn(LOCATIONS, k));
  const routes = pickKnown(o['routes'], (k) => {
    const [from, dir] = k.split('>');
    return !!from && !!dir && (DIRS as readonly string[]).includes(dir)
      && Object.hasOwn(LOCATIONS[from] ?? {}, 'exits') && !!LOCATIONS[from]?.exits[dir as ExitDir];
  });
  if (!places && !routes) return undefined;
  return { ...(places ? { places } : {}), ...(routes ? { routes } : {}) };
}

/* ============================================================================
 * 二、读：知道什么（**纯函数**，不写任何字节）
 * ========================================================================== */

/** 小镇公共区里的走法：熟悉的小镇连"哪条街通哪条街"一起默认已知（公共地图的应有之义） */
function townRouteKnown(from: string, to: string): boolean {
  return TOWN_DEFAULT_KNOWN.includes(from) && TOWN_DEFAULT_KNOWN.includes(to);
}

/**
 * ★ 入宗后默认已知的宗门公共区（按职责登记，铁律 9）：本宗 + 公共职责 ⇒ 知道。
 * 秘密 / 禁地内部（`SECT_UNREVEALED_DEPARTMENTS`）不在其列 —— 要自己走到或由剧情揭示。
 * 旧档同样适用：身份是既有的（`quests` + `flags.chapter2`），不需要迁移写库。
 */
function sectPublicKnown(p: Player, loc: string): boolean {
  const place = sectPlaceOf(loc);
  if (!place || SECT_UNREVEALED_DEPARTMENTS.includes(place.department)) return false;
  return place.sect.id === selectedSectId(p) && isSectMember(p);
}

/* ============================================================================
 * 二之一、任务口径的"已经告诉过你" —— 由 `questline` 在加载时**注册**进来
 * ========================================================================== */
/*
 * 为什么是注册而不是直接 import `questline`：
 *   `questline` 需要在**任务推进 / 委托发布 / 委托接下**三处把结果落进认知
 *   （`rememberQuestReveals`），也就是它要 import 本模块；
 *   若本模块再 import `questline`，就成了 domain 之间的值环（本仓刻意避免的形状）。
 *   于是：**任务的判定口径住在 questline**，通过下面这个注册表交给本模块的读口用。
 *
 * ⚠️ 注册发生在 `questline.ts` 的模块体里。任何真正玩到游戏的入口都会加载它
 *  （runtime → quest-runner → questline）；只 import 本模块做解析（如 `player-repo`）
 *   时拿不到任务口径 —— 那是**解析路径**，不查可见性，没有影响。
 */
type QuestPlaceOracle = (p: Player, loc: string) => boolean;
let questOracle: QuestPlaceOracle | null = null;

/** ★ 唯一注册口（只有 `questline.ts` 调用；别处调用就是第二套任务口径） */
export function registerQuestPlaceOracle(fn: QuestPlaceOracle): void {
  questOracle = fn;
}

/** 任务口径说"这个名字已经告诉过你了"吗（未注册 ⇒ 一律 false，纯读） */
function questToldPlace(p: Player, loc: string): boolean {
  return questOracle ? questOracle(p, loc) : false;
}

/* ★ T-242：任务提示**逐段说过的走法**（同一个注册理由：口径住在 questline，避免值环） */
type QuestRouteOracle = (p: Player, from: string, dir: ExitDir) => boolean;
let questRouteOracle: QuestRouteOracle | null = null;

/** ★ 唯一注册口（只有 `questline.ts` 调用） */
export function registerQuestRouteOracle(fn: QuestRouteOracle): void {
  questRouteOracle = fn;
}

/**
 * 除"当前所在地"以外的已知判据（**写入侧**用它做幂等判断）。
 *
 * ⚠️ 为什么与 `isPlaceKnown` 分开：`actions/move` 是**先把人放到目的地、再记认知**的，
 * 而"我正站在这儿"本身不是一条要落库的认知（当前位置永远可见）——
 * 若写入侧也认"当前所在地"，抵达那一刻会被误判成"已经知道"，目的地就永远写不进去。
 */
function placeKnownByFacts(p: Player, loc: string): boolean {
  if (!loc || !Object.hasOwn(LOCATIONS, loc)) return false;
  if ((p.visited?.[loc] ?? 0) > 0) return true;
  if (p.flags?.mapKnowledge?.places?.[loc] !== undefined) return true;
  if (TOWN_DEFAULT_KNOWN.includes(loc)) return true;
  if (sectPublicKnown(p, loc)) return true;
  return questToldPlace(p, loc);
}

/** 这个地点的**名字**他知道吗？（含：当前所在地 / 实际到访 / 明确发现 / 默认已知 / 任务点过名） */
export function isPlaceKnown(p: Player, loc: string): boolean {
  if (!loc || !Object.hasOwn(LOCATIONS, loc)) return false;
  if(loc.startsWith('pgx_')&&!advancedDisclosureAllowed(p,loc))return false;
  return p.loc === loc || placeKnownByFacts(p, loc);
}

/**
 * 除任务口径以外的走法判据（**写入侧**用它做幂等判断）。
 *
 * ⚠️ 与 `isRouteKnown` 分开的理由（T-242）：任务提示说过的路是**读时投影**，不是发现；
 * 若写入侧也认它，玩家沿着被指过的路走到时 `noteArrival` 就不再记这一步 ——
 * 存档里"实际走通过"的账会因为一句提示而少掉，读侧投影也不该改写入行为。
 */
function routeKnownByFacts(p: Player, from: string, dir: ExitDir): boolean {
  const to = LOCATIONS[from]?.exits[dir];
  if (!to) return false;
  if (p.flags?.mapKnowledge?.routes?.[from + '>' + dir] !== undefined) return true;
  return townRouteKnown(from, to);
}

/** 这个方向出口的**走法**他知道吗？（走过 / 被明确指过 / 小镇内部的街巷 / 任务提示逐段说过） */
export function isRouteKnown(p: Player, from: string, dir: ExitDir): boolean {
  if (routeKnownByFacts(p, from, dir)) return true;
  return !!LOCATIONS[from]?.exits[dir] && !!questRouteOracle?.(p, from, dir);
}

/** 全图 / 区域图投影用：这一处要不要下发（当前所在地永远可见） */
export function placeVisibleTo(p: Player, loc: string): boolean {
  const memo=memoInReadOnlyProjection(p,placeViewMemo,()=>new Map<string,boolean>());
  if(memo?.has(loc))return memo.get(loc)!;
  const value=placeVisibleNow(p,loc);memo?.set(loc,value);return value;
}
function placeVisibleNow(p:Player,loc:string):boolean {
  if(!advancedDisclosureAllowed(p,loc))return false;
  if(loc.startsWith('pgx_'))return true;
  if(!CH3_CLINIC_ENABLED&&loc!==p.loc&&PUBLIC_CLINICS.some(c=>loc===c.outer.id||loc===c.service.id))return false;
  return loc === p.loc || isPlaceKnown(p, loc);
}

/**
 * 未揭示出口的**提示语**（"明显出口可以显示『向北的小径』"）。
 * 优先取 `EXIT_HINT_OVERRIDES`；否则按"方向 + 目的地场景标签"生成。
 * ⚠️ 绝不出现真实地名（有全表守卫钉着 —— 出口数据、描述、地图不能互相泄漏隐藏信息）。
 */
export function unknownExitHintOf(from: string, dir: ExitDir): string | undefined {
  const to = LOCATIONS[from]?.exits[dir];
  if (!to || !LOCATIONS[to]) return undefined;
  const override = EXIT_HINT_OVERRIDES[from + '>' + dir];
  if (override) return override;
  const noun = UNKNOWN_EXIT_NOUNS[LOCATIONS[to]!.tag] ?? UNKNOWN_EXIT_NOUN_FALLBACK;
  return '向' + DIR_CN[dir] + '的' + noun;
}

/**
 * 出口该显示的名字（服务端投影唯一读口）：
 * **地名知道** ⇒ 真名；否则 ⇒ 提示语。出口不存在 ⇒ `undefined`（调用方保持原行为）。
 *
 * ⚠️ 为什么只看"地名"、不看"走法"：人已经站在路口，这条路通不通、往哪拐是**看得见**的
 * （提示语给的就是这个）；牌子写不写名字，取决于他知不知道那个名字。
 * 路线认知（`isRouteKnown`）是**另一笔账**：他有没有走过 / 被明确指过 ——
 * 那笔账不改变眼前这块牌子，但决定"这条路是不是他自己发现的"
 * （发现回执、以后的已知路线图都读它）。
 * 若这里改成"走法 + 地名都知道才给真名"，会出现任务说过地名、地图也列着该地点，
 * 但"前往"按钮算不出方向的自相矛盾（`world-presentation.directionTo` 按出口名匹配）。
 */
export function exitNameOf(p: Player, from: string, dir: ExitDir): string | undefined {
  const to = LOCATIONS[from]?.exits[dir];
  if (!to || !LOCATIONS[to]) return undefined;
  if(!advancedDisclosureAllowed(p,to))return undefined;
  return to.startsWith('pgx_')||isPlaceKnown(p, to) ? LOCATIONS[to]!.name : unknownExitHintOf(from, dir);
}

/* ============================================================================
 * 三、写：**唯一入口**（只在动作成功之后调用）
 * ========================================================================== */

/** 落一条地点条目（**只写 flags**；幂等判断归调用方 —— 见 `revealPlace` / `rememberQuestReveals`） */
function writePlaceEntry(p: Player, loc: string, cause: MapRevealCause): void {
  const m = (p.flags.mapKnowledge ??= {});
  (m.places ??= {})[loc] = cause;
}

/** 记下"他知道这个地名了"。返回是否**新**写入（已经知道 ⇒ false，不重复写） */
export function revealPlace(p: Player, loc: string, cause: MapRevealCause): boolean {
  if (!Object.hasOwn(LOCATIONS, loc)) return false;
  if (placeKnownByFacts(p, loc)) return false;
  writePlaceEntry(p, loc, cause);
  return true;
}

/**
 * ★ **把"任务已经告诉过你的地方"落进认知**（来源 `quest`）—— 读时投影的**持久化副本**。
 *
 * 为什么要有它：任务口径（`questToldPlace`）是**从 `p.quests` / 委托簿推出来的**，
 * 一旦任务完成得看不见了、委托过期或被移除，那份推导就断了 ——
 * 而"有人告诉过你那个地方"是**发生过的信息**，不该跟着任务一起消失。
 * 于是推进一级 / 发布委托 / 接下委托时各调一次本函数，把当下能推出来的名字**写实**。
 *
 * 三条纪律：
 *   · **幂等**：已经有 `places[loc]` 的不再写；只因任务而知的才写（`visited` / 小镇 / 宗门另有账）；
 *   · **只在权威时刻调用**（任务推进、发布、接下），不挂在任何只读投影上；
 *   · 旧档在**下次动作**时由 `advanceLines` 一次补齐（不需要迁移脚本）。
 *
 * 返回本次**新写入**的条数（诊断用）。
 */
export function rememberQuestReveals(p: Player): number {
  if (!questOracle) return 0;
  let n = 0;
  for (const loc of Object.keys(LOCATIONS)) {
    if (!questOracle(p, loc)) continue;
    if (p.flags?.mapKnowledge?.places?.[loc] !== undefined) continue;
    /* 因为别的原因已经知道 ⇒ 不重复记（那些账各自成立，不依赖任务是否还在） */
    if ((p.visited?.[loc] ?? 0) > 0 || TOWN_DEFAULT_KNOWN.includes(loc) || sectPublicKnown(p, loc)) continue;
    writePlaceEntry(p, loc, 'quest');
    n++;
  }
  return n;
}

/** 记下"他知道这条走法了"（键 `from>dir`，与出口同粒度）。返回是否**新**写入 */
export function revealRoute(p: Player, from: string, dir: ExitDir, cause: MapRevealCause): boolean {
  if (!LOCATIONS[from]?.exits[dir]) return false;
  if (routeKnownByFacts(p, from, dir)) return false;
  const m = (p.flags.mapKnowledge ??= {});
  (m.routes ??= {})[from + '>' + dir] = cause;
  return true;
}

/**
 * 阶段六动态长图事务专用写入口：在 `BEGIN IMMEDIATE` 事务落库前写下即将于 `afterCommit`
 * 挂载的新地点名与入口走法（仅限新长出的 `dyn_*` 节点与已校验的锚点空闲出口，避免事务内提前污染内存 LOCATIONS）。
 */
export function revealDynamicFrontierInTx(
  p: Player,
  input: { entryId: string; deepId?: string; anchorLoc: string; anchorDir: ExitDir; cause?: MapRevealCause }
): void {
  const cause = input.cause ?? 'quest';
  const m = (p.flags.mapKnowledge ??= {});
  const places = (m.places ??= {});
  const routes = (m.routes ??= {});
  if (places[input.entryId] === undefined) places[input.entryId] = cause;
  if (input.deepId && input.deepId !== input.entryId && places[input.deepId] === undefined) {
    places[input.deepId] = cause;
  }
  const routeKey = input.anchorLoc + '>' + input.anchorDir;
  if (routes[routeKey] === undefined) routes[routeKey] = cause;
}

/**
 * ★ **抵达**（`actions/move` 在落地后调用）：记下**真实走通的这一步与回程那一步**
 * （原路当然认得回去 —— "已知返回路线保持可用"）。
 *
 * ⚠️ **不写地名**：抵达的地名由 `visited` 承担（`isPlaceKnown` 读它）——
 * 这里再写一遍就是同一件事存两处，正是"避免同时增加 JSON 状态和重复记录"要挡的形状。
 * 只认真实走通的那一步（`from` 的该出口确实通向 `to`）。
 */
export function noteArrival(p: Player, from: string, dir: ExitDir, to: string): boolean {
  if (LOCATIONS[from]?.exits[dir] !== to || !Object.hasOwn(LOCATIONS, to)) return false;
  let changed = revealRoute(p, from, dir, 'arrive');
  for (const back of DIRS) {
    if (LOCATIONS[to]!.exits[back] === from) {
      if (revealRoute(p, to, back, 'arrive')) changed = true;
      break;
    }
  }
  return changed;
}

/**
 * 实际得到指路时（`actions/talk`；目前唯一结构化来源是周大眼的问路）揭示**被说出口的东西**：
 * 目标地名 + 他说的那一步（`from>dir` 到 `next`；`next` 的名字也在那句话里，一并揭示）。
 * 只认结构化的那一步 —— AI 改写、只提地名都不写认知。
 */
export function hearingDirections(p: Player, route: { from: string; target: string; dir: ExitDir; next: string }): boolean {
  if (LOCATIONS[route.from]?.exits[route.dir] !== route.next) return false;
  let changed = revealPlace(p, route.target, 'directions');
  if (revealPlace(p, route.next, 'directions')) changed = true;
  if (revealRoute(p, route.from, route.dir, 'directions')) changed = true;
  return changed;
}

/* ============================================================================
 * 四、观察 / 探索的额外发现（确定性、幂等；调用方是 `actions/explore`）
 * ========================================================================== */

/**
 * 这一处、这次观察，有没有**新**发现？没有 ⇒ `null`（调用方一个字都不加）。
 *
 * 判据 = 该发现的"目标地点 + 目标连接"是否**都**已经知道 —— 都知道了就不再发现，
 * 于是"重复观察不重复发发现事件"由状态保证，而不是靠计数或随机。
 * **不掷任何随机数**：第一次观察就发现（"不通过刷新或无限点击随机刷发现"）。
 */
export function discoverOnExplore(p: Player, loc: string, deep: boolean): DiscoveryDef | null {
  for (const d of DISCOVERIES) {
    if (d.loc !== loc) continue;
    if (d.via === 'search' && !deep) continue;
    if (d.via === 'explore' && deep) continue;
    const placeSeen = d.place === undefined || isPlaceKnown(p, d.place);
    const routeSeen = d.dir === undefined || isRouteKnown(p, loc, d.dir);
    if (placeSeen && routeSeen) continue;
    return d;
  }
  for (const d of dynamicDiscoveriesAt(loc)) {
    if (!Object.hasOwn(LOCATIONS, d.place)) continue;
    const placeSeen = isPlaceKnown(p, d.place);
    const routeSeen = isRouteKnown(p, loc, d.dir);
    if (placeSeen && routeSeen) continue;
    return d;
  }
  return null;
}

/** 落定一次发现（写入认知）并给出**明确回执**（`{place}` 换成真实地名；只揭名称，不代走） */
export function commitDiscovery(p: Player, d: DiscoveryDef): string {
  if (d.place) revealPlace(p, d.place, 'explore');
  if (d.dir) revealRoute(p, d.loc, d.dir, 'explore');
  return d.receipt.replace('{place}', d.place ? (LOCATIONS[d.place]?.name ?? '') : '');
}
