/**
 * ★ 首期「地图认知与逐步发现」的**数据**（2026-10-06）。
 *
 * 规则在 `domain/map-cognition.ts`；本文件只登记"哪些名字默认知道、哪个出口该怎么说、
 * 哪一处观察能发现什么、哪一级任务点到过哪里的名"。一行 = 一次评审
 * （与 `AMBIENT_CHAT_NPCS` / `FRONTIER_EXPLORABLE` 同一种做法）。
 *
 * ## 三条边界（改这里之前先读）
 *
 * 1. **默认已知 ≠ 通行许可**。认知只决定"名字可不可见"；能不能进仍归
 *    `location-danger.locationRefusal`（境界 / 职阶 / 剧情），两件事永远分开。
 * 2. **只登记现有地点与现有连接**。本文件不新增任何拓扑；加地点 / 加出口是另一个 TASK。
 * 3. **不给全图**。只有"熟悉的小镇"与"入宗后的宗门公共区"是默认的；
 *    秘密、禁地内部（见 `SECT_UNREVEALED_DEPARTMENTS`）一律不默认揭示，
 *    第一章主线路径也没有整条设为已知（只跟着任务提示逐级点名，见 `QUEST_MENTION_REVEALS`）。
 *
 * ⚠️ 出口提示语**绝不能出现真实地名**（出口数据、地点描述、地图三处不能互相泄漏）；
 * 有 `tests/map-cognition.test.ts` 的全表守卫钉着。
 */
import type { ExitDir } from '../types.ts';
import type { SectDepartment } from './sects.ts';

/**
 * 熟悉的小镇公共区（出生地一带）：默认知道这些**地点名**与它们之间的**走法**。
 * 依据：PRD §11-13 出生在凡俗小镇；`jiushi` / `zhenzhong` / `yaopu` / `tiepu` / `beimen`
 * 就是玩家睁眼后走得到的那几条街。镇外的官道 / 山林 / 破庙不在这里 —— 要自己走出去。
 */
export const TOWN_DEFAULT_KNOWN: readonly string[] = ['zhenzhong', 'jiushi', 'yaopu', 'tiepu', 'beimen'];

/** 宗门内部**不默认揭示**的职责地点（秘密 / 禁地内部）；其余公共区入宗即知（按职责登记，铁律 9） */
export const SECT_UNREVEALED_DEPARTMENTS: readonly SectDepartment[] = [
  'quarters', 'archive', 'discipline', 'hall', 'backhill', 'cliff', 'forbidden'
];

/**
 * 未揭示出口的提示语覆盖（键 `地点>方向`）。
 * 没登记的方向按「方向 + 目的地场景标签」生成（`map-cognition.unknownExitHintOf`）。
 */
export const EXIT_HINT_OVERRIDES: Readonly<Record<string, string>> = {
  'zhenzhong>s': '向南的大路',
  'zhenzhong>n': '向北的城门',
  'tiepu>w': '向西的巷子',
  'beimen>n': '向北的石阶',
  'guandao>e': '向东的岔路',
  'guandao>s': '向南的林子',
  'shanlin>e': '林间的小路',
  'shanxia>n': '向北的石阶'
};

/** 没登记时按目的地场景标签给的措辞（`LocationDef.tag`） */
export const UNKNOWN_EXIT_NOUNS: Readonly<Record<string, string>> = {
  '镇': '街巷', '野': '小径', '山': '山道', '界': '岔路'
};

/** 标签也没登记时的兜底措辞 */
export const UNKNOWN_EXIT_NOUN_FALLBACK = '去路';

/**
 * 观察 / 探索的**额外发现**（首期一处；以后加一行就是一处）。
 *
 * `via`：`explore` = 四下打量；`search` = 细搜；`both` = 两种都算。
 * 发现是**确定性的**（不掷骰）：第一次观察就发现，之后同一发现不再发回执
 * （幂等判据 = 目标地点与目标连接是否都已知道）。
 */
export interface DiscoveryDef {
  /** 在哪一处观察（必须是现有地点，且有探索表 —— 镇上与关口会被 `explore` 明确拒绝） */
  loc: string;
  via: 'explore' | 'search' | 'both';
  /** 揭示的地点（现有地点 id）；`{place}` 是回执里的名字占位 */
  place?: string;
  /** 揭示的连接（本地点的一个出口方向） */
  dir?: ExitDir;
  /** 明确回执（一条）；`{place}` 由 `commitDiscovery` 替换成真实地名 */
  receipt: string;
}

/**
 * 首期登记：**南去官道 → 东岔驿道**。
 *
 * 为什么选这一处（而不是破庙 / 山林）：官道是往南出镇必经之地（主线第 3~4 级、
 * 新手线第 4 级都会走到），而东岔驿道是**不在任何早期提示里**的岔路 ——
 * 自己观察出来的名字，才是"发现"；破庙的名字在第 1 级传闻里已经听过（那属于"被告诉"）。
 */
export const DISCOVERIES: readonly DiscoveryDef[] = [
  { loc: 'dy_marsh', via: 'search', place: 'dy_peak', dir: 'n', receipt: '你细辨石间的回光，认出北面的山径通向【{place}】。前路灵压仍须修为足够方能抵近。' },
  { loc: 'ns_reed', via: 'search', place: 'ns_crag', dir: 'n', receipt: '你细看芦根间的石径，辨出通向北面崖壁的路：【{place}】。崖间灵压仍须修为足够才可抵近。' },
  {
    loc: 'guandao', via: 'both', place: 'dongyi', dir: 'e',
    receipt: '你拨开岔口那片半人高的荒草，看清了一条岔出去的窄路：路面被驮货的蹄印踩得发硬，一路往东去了。【{place}】'
  }
];

/**
 * 任务提示里点到过、又不在「去哪」表（`data/quest-go.ts`）里的地名。
 *
 * 只揭示**名称**（"有人告诉过你这个地方"）；路线仍只认实际走通或被明确指路 ——
 * "只提到地名"绝不等于"知道怎么走"。每行 = 该级剧情文本里确实出现过的现有地点。
 * 末级（正在引导的那一级）只走 `STAGE_GO`；这里登记的是**已经到过的那一级**说过的名字。
 */
export const QUEST_MENTION_REVEALS: Readonly<Record<string, Readonly<Record<number, readonly string[]>>>> = {
  /* 第 1 级传闻与提及都说到「北边破庙那位」；第 2 级叙述「南出青石镇，循官道而行」；第 8 级提示「进青云山门」 */
  qiuxian: { 1: ['pomeao'], 2: ['guandao'], 8: ['qingyun_men'] }
};

/**
 * ★ T-242：任务提示里**逐段说出口的走法**（键 `from>dir`，与 `routes` 同粒度）。
 *
 * 这就是 `isRouteKnown` 说的「被明确指过」：提示写着「出镇往南，走官道，进镇后山林」，
 * 玩家等于被人指了路 —— 却因为没亲自走过，「前往」按钮算不出第一步（T-139：新手在铁匠铺 /
 * 青云山门一带转上百步，焦点卡始终没有按钮）。
 *
 * 口径与 `QUEST_MENTION_REVEALS` 不同的一处：**正在引导的那一级也算**（那句话此刻就在屏幕上）。
 * 只登记 hint 原文里**每一段都说到了**的连接；只说了终点的不登记（「只提地名 ≠ 知道怎么走」）。
 * 读时投影，不写存档（`map-cognition.isRouteKnown` 经注册口查它）。
 */
export const QUEST_ROUTE_REVEALS: Readonly<Record<string, Readonly<Record<number, readonly string[]>>>> = {
  /* 第 3 级：「出镇往南，走官道，进镇后山林」 */
  /* 第 7 级「宗门收徒」（T-253）：「出镇北门往北，到青云山脚」—— 镇内街巷本就默认已知，只缺出镇这一段 beimen>n；
     此前 hint 只说终点，T-247 复测 3/3 局在第 6 级卡 41~79 步（Oracle 只要 3 次移动）。 */
  qiuxian: { 3: ['zhenzhong>s', 'guandao>s'], 7: ['beimen>n'] },
  /* 第 4 级：「从镇中心向南到官道」 */
  churujianghu: { 4: ['zhenzhong>s'] },
  /* 山狼段：「出镇往南过官道，再往南进镇后山林」（两条支线同一处） */
  sq_tiepu: { 2: ['zhenzhong>s', 'guandao>s'] },
  sq_daoshi: { 2: ['zhenzhong>s', 'guandao>s'] }
};
