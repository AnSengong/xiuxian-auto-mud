/**
 * 阶段六：固定主干 + 随机任务动态长图（纯规则域模块，零 DB / 网络 IO）。
 *
 * 纪律：
 * 1. 仅在合法户外边地锚点向外生长，严格避开镇内核心铺面、三大宗门殿堂及后金丹预留口（shanlin:w / wangyunpo:e）；
 * 2. 拓扑、确定性 ID、双向边、全图直径（≤ TRAVEL_MAX_HOPS）、危险度、门禁继承、生态锚点与奇物数值全部由规则锁死；
 * 3. LLM 仅拟写片区名、节点地名、场景白描、背景伏笔、发现回执与奇物描写，全部过 world-style-guards 与全服防重名校验；
 * 4. 内存挂接（LOCATIONS / BASE_MAP_PLACEMENTS）与卸载完全成对，确保 resetWorld 与测试零串污染。
 */
import type { ExitDir, LocationDef } from './types.ts';
import { BASE_MAP_PLACEMENTS, type MapPlacement, type MapZone } from './data/map-groups.ts';
import { ZONE_NAMES } from './data/zone-names.ts';
import { LOCATIONS } from './world-data.ts';
import { TRAVEL_MAX_HOPS } from './travel.ts';
import { hashSeed, pickSeeded } from './store.ts';
import { isCleanWorldFlavorText, stripTextWrappers } from './world-style-guards.ts';
import { isDynamicInkPalette, pickRuleInkArtMeta, type DynamicInkPalette } from './dynamic-map-art.ts';
import {
  clearDynamicRegistryData,
  putDynamicBranchRegistry,
  listDynamicLocations,
  type DynamicFeatureKind,
  type DynamicLocationRecord,
  type DynamicMapBranchRecord,
  type DynamicMapTheme,
  type DynamicMapTier
} from './dynamic-map-registry.ts';

export const DYNAMIC_MAP_THEMES: readonly DynamicMapTheme[] = Object.freeze([
  'ruins',
  'herb_hollow',
  'cave',
  'water_cove',
  'shrine',
  'mine_vein'
]);

export const DYNAMIC_THEME_LABELS: Readonly<Record<DynamicMapTheme, string>> = Object.freeze({
  ruins: '古修遗迹',
  herb_hollow: '隐秘药谷',
  cave: '山岩秘窟',
  water_cove: '水岸暗湾',
  shrine: '荒废旧祠',
  mine_vein: '残脉支洞'
});

export const DYNAMIC_FEATURE_KINDS: readonly DynamicFeatureKind[] = Object.freeze([
  'spirit_spring',
  'sealed_cache',
  'ancient_stele'
]);

export const DYNAMIC_FEATURE_LABELS: Readonly<Record<DynamicFeatureKind, string>> = Object.freeze({
  spirit_spring: '古灵泉',
  sealed_cache: '残阵遗藏',
  ancient_stele: '残碑古刻'
});

export interface DynamicAnchorSpec {
  readonly loc: string;
  readonly zone: MapZone;
  readonly allowedDirs: readonly ExitDir[];
  readonly defaultTag: '野' | '山';
  readonly terrain: string;
  readonly preferredThemes: readonly DynamicMapTheme[];
}

/**
 * 合法固定边地锚点白名单（已核实空闲方向，严格避开镇内铺面、宗门殿堂及 hidden-host 预留口 shanlin:w / wangyunpo:e）。
 */
export const DYNAMIC_MAP_ANCHORS: readonly DynamicAnchorSpec[] = Object.freeze([
  /* 青石镇（凡人～炼气初） */
  { loc: 'shanlin', zone: 'qingshi', allowedDirs: ['s'], defaultTag: '野', terrain: '镇后密林深处', preferredThemes: ['herb_hollow', 'cave', 'shrine'] },
  { loc: 'pomeao', zone: 'qingshi', allowedDirs: ['n', 'e'], defaultTag: '野', terrain: '山间破庙荒坡', preferredThemes: ['shrine', 'ruins', 'cave'] },
  { loc: 'wangyunpo', zone: 'qingshi', allowedDirs: ['n', 'w'], defaultTag: '山', terrain: '望云坡背风崖谷', preferredThemes: ['cave', 'ruins', 'herb_hollow'] },
  /* 青云山（炼气 1-3 层） */
  { loc: 'qy_zhulin', zone: 'qingyun', allowedDirs: ['s'], defaultTag: '野', terrain: '老竹林幽径', preferredThemes: ['herb_hollow', 'shrine'] },
  { loc: 'qy_qiaojing', zone: 'qingyun', allowedDirs: ['e', 'w'], defaultTag: '山', terrain: '樵夫径侧谷', preferredThemes: ['cave', 'herb_hollow'] },
  { loc: 'qy_songlin', zone: 'qingyun', allowedDirs: ['e', 'w'], defaultTag: '山', terrain: '断崖松林崖缝', preferredThemes: ['cave', 'ruins'] },
  /* 云集坊市（炼气 2-4 层） */
  { loc: 'yj_shangdao', zone: 'yunji', allowedDirs: ['w'], defaultTag: '野', terrain: '坊市郊荒道', preferredThemes: ['shrine', 'ruins'] },
  { loc: 'yj_huozhan', zone: 'yunji', allowedDirs: ['s', 'e', 'w'], defaultTag: '野', terrain: '废货栈荒洼', preferredThemes: ['ruins', 'mine_vein', 'shrine'] },
  /* 柳溪镇（炼气 3-5 层） */
  { loc: 'lz_huangcun', zone: 'neighbor', allowedDirs: ['n', 'e', 'w'], defaultTag: '野', terrain: '荒村背山沟壑', preferredThemes: ['shrine', 'herb_hollow', 'ruins'] },
  { loc: 'lz_tiangeng', zone: 'neighbor', allowedDirs: ['n', 's'], defaultTag: '野', terrain: '田埂地气裂隙', preferredThemes: ['mine_vein', 'herb_hollow'] },
  { loc: 'lz_jiudu', zone: 'neighbor', allowedDirs: ['s', 'e', 'w'], defaultTag: '野', terrain: '旧渡口河湾暗滩', preferredThemes: ['water_cove', 'ruins'] },
  /* 黑水泽（炼气 4-7 / 筑基 1-3） */
  { loc: 'hs_wulin', zone: 'heishui', allowedDirs: ['n', 's'], defaultTag: '野', terrain: '黑水雾林深沼', preferredThemes: ['water_cove', 'herb_hollow', 'shrine'] },
  { loc: 'fd_mire', zone: 'heishui', allowedDirs: ['n', 's', 'e'], defaultTag: '野', terrain: '磷火雾沼荒洲', preferredThemes: ['water_cove', 'ruins'] },
  { loc: 'fd_hold', zone: 'heishui', allowedDirs: ['s', 'e', 'w'], defaultTag: '野', terrain: '沉船水底暗礁', preferredThemes: ['water_cove', 'ruins'] },
  /* 苍岭（炼气 6-9 / 筑基 1-3） */
  { loc: 'cl_yingchou', zone: 'cangling', allowedDirs: ['n', 's'], defaultTag: '山', terrain: '鹰愁涧崖侧裂谷', preferredThemes: ['cave', 'ruins'] },
  { loc: 'fd_den', zone: 'cangling', allowedDirs: ['n', 'e', 'w'], defaultTag: '山', terrain: '兽穴深窟岩脉', preferredThemes: ['cave', 'mine_vein'] },
  { loc: 'fd_aerie', zone: 'cangling', allowedDirs: ['n', 's'], defaultTag: '山', terrain: '鹰巢高崖隐道', preferredThemes: ['cave', 'ruins'] },
  /* 断碑遗墟（筑基 4/7 层） */
  { loc: 'fd_sword', zone: 'foundation', allowedDirs: ['n', 's', 'e'], defaultTag: '山', terrain: '断剑冢侧谷', preferredThemes: ['ruins', 'mine_vein'] },
  { loc: 'fd_stele', zone: 'foundation', allowedDirs: ['e', 'w'], defaultTag: '山', terrain: '碑林荒廊', preferredThemes: ['ruins', 'shrine'] },
  { loc: 'fd_vein', zone: 'foundation', allowedDirs: ['n', 's', 'e'], defaultTag: '山', terrain: '灵脉裂口深缝', preferredThemes: ['mine_vein', 'cave'] },
  /* 烬灯原（金丹 1/4/7 层） */
  { loc: 'gd_ash_vale', zone: 'golden', allowedDirs: ['n', 's', 'w'], defaultTag: '山', terrain: '灯灰谷断壑', preferredThemes: ['ruins', 'shrine'] },
  { loc: 'gd_bell_tower', zone: 'golden', allowedDirs: ['n', 'e', 'w'], defaultTag: '山', terrain: '无舌钟楼后峡', preferredThemes: ['ruins', 'cave'] },
  { loc: 'gd_ridge_vein', zone: 'golden', allowedDirs: ['n', 'e', 'w'], defaultTag: '山', terrain: '地脉主干岩槽', preferredThemes: ['mine_vein', 'cave'] },
  /* 照夜渡（元婴 1/4/7 层） */
  { loc: 'ns_reed', zone: 'nascent', allowedDirs: ['s', 'e'], defaultTag: '野', terrain: '潮纹芦滩暗湾', preferredThemes: ['water_cove', 'herb_hollow'] },
  { loc: 'ns_watch', zone: 'nascent', allowedDirs: ['n', 'w'], defaultTag: '山', terrain: '照夜守望坡侧壁', preferredThemes: ['ruins', 'cave'] },
  /* 云阙山境（化神 1/4/7 层） */
  { loc: 'dy_marsh', zone: 'deity', allowedDirs: ['s', 'e'], defaultTag: '野', terrain: '回光浅滩云洲', preferredThemes: ['water_cove', 'ruins'] },
  { loc: 'dy_watch', zone: 'deity', allowedDirs: ['n', 'w'], defaultTag: '山', terrain: '定风台绝壁', preferredThemes: ['ruins', 'cave'] }
]);

const ANCHOR_BY_LOC = new Map<string, DynamicAnchorSpec>(DYNAMIC_MAP_ANCHORS.map(a => [a.loc, a]));

export function dynamicAnchorSpecOf(loc: string): DynamicAnchorSpec | undefined {
  return ANCHOR_BY_LOC.get(loc);
}

export function oppositeDir(dir: ExitDir): ExitDir {
  switch (dir) {
    case 'n': return 's';
    case 's': return 'n';
    case 'e': return 'w';
    case 'w': return 'e';
  }
}

const CLOCKWISE_DIR: Readonly<Record<ExitDir, ExitDir>> = Object.freeze({
  n: 'e',
  e: 's',
  s: 'w',
  w: 'n'
});

/** 根据任务级别（是否带事件链、效果幅度）与剩余配额决定生长格数（1/2/3）。 */
export function resolveDynamicMapTier(input: {
  hasChain: boolean;
  magnitude: 'small' | 'medium' | 'large';
  remainingZoneNodes: number;
  remainingGlobalNodes: number;
}): { tier: DynamicMapTier; nodeCount: 1 | 2 | 3 } {
  const cap = Math.min(input.remainingZoneNodes, input.remainingGlobalNodes);
  if (cap <= 1 || (!input.hasChain && input.magnitude === 'small')) {
    return { tier: 'spot', nodeCount: 1 };
  }
  if (input.hasChain && input.magnitude === 'large' && cap >= 3) {
    return { tier: 'deep_branch', nodeCount: 3 };
  }
  if ((input.hasChain || input.magnitude !== 'small') && cap >= 2) {
    return { tier: 'branch', nodeCount: 2 };
  }
  return { tier: 'spot', nodeCount: 1 };
}

export function isDynamicMapTheme(v: unknown): v is DynamicMapTheme {
  return typeof v === 'string' && (DYNAMIC_MAP_THEMES as readonly string[]).includes(v);
}

/** 计算节点在静态 + 给定候选新增边后的最远距离，确保全图直径不超过 TRAVEL_MAX_HOPS。 */
export function maxDistanceWithExtraBranch(
  anchorLoc: string,
  anchorDir: ExitDir,
  extraNodeCount: number
): number {
  const dist = new Map<string, number>([[anchorLoc, 0]]);
  const queue: string[] = [anchorLoc];
  let farthestFromAnchor = 0;
  while (queue.length > 0) {
    const cur = queue.shift()!;
    const d = dist.get(cur)!;
    if (d > farthestFromAnchor) farthestFromAnchor = d;
    const exits = LOCATIONS[cur]?.exits;
    if (!exits) continue;
    for (const dir of ['n', 'e', 's', 'w'] as const) {
      const to = exits[dir];
      if (!to || !LOCATIONS[to] || dist.has(to)) continue;
      dist.set(to, d + 1);
      queue.push(to);
    }
  }
  // 新增支线从 anchorLoc 外延 extraNodeCount 步，最深点到全图任意节点的最远距离 = farthestFromAnchor + extraNodeCount
  // （anchorDir 不在现有图上形成回环，这是精确上界）
  void anchorDir;
  return farthestFromAnchor + extraNodeCount;
}

export function branchFitsTravelLimit(
  anchorLoc: string,
  anchorDir: ExitDir,
  nodeCount: number
): boolean {
  return maxDistanceWithExtraBranch(anchorLoc, anchorDir, nodeCount) <= TRAVEL_MAX_HOPS;
}

export interface DynamicForgeNodeDraft {
  name: string;
  desc: string;
}

export interface DynamicForgeDraft {
  branchTitle: string;
  lore: string;
  discoveryReceipt: string;
  nodes: DynamicForgeNodeDraft[];
  featureName: string;
  featureDesc: string;
  artPoem: string;
  artPalette: DynamicInkPalette;
}

const ZONE_PREFIXES: Readonly<Record<MapZone, readonly string[]>> = Object.freeze({
  qingshi: ['青石', '松雾', '古槐', '野溪', '寒苔', '云麓'],
  qingyun: ['青云', '幽竹', '翠微', '松涛', '绝壁', '云径'],
  yunji: ['商道', '荒驿', '旧栈', '风沙', '尘墟', '古道'],
  neighbor: ['柳溪', '矿崖', '浅渡', '枯井', '荒坡', '老渡'],
  heishui: ['黑水', '磷雾', '沉洲', '寒苇', '暗泽', '幽滩'],
  cangling: ['苍岭', '寒崖', '裂峰', '兽径', '断涧', '峻壁'],
  foundation: ['断碑', '残阵', '古墟', '剑蚀', '雷纹', '灵隙'],
  golden: ['烬灯', '暗灰', '无舌', '伏蛟', '熄火', '寒钟'],
  nascent: ['照夜', '潮纹', '空鸣', '微光', '幽渡', '晶汐'],
  deity: ['云阙', '回光', '定风', '寂雷', '玄云', '天隙']
});

const THEME_SUFFIXES: Readonly<Record<DynamicMapTheme, readonly [readonly string[], readonly string[], readonly string[]]>> = Object.freeze({
  ruins: [
    ['残垣', '旧阶', '荒廊', '断门'],
    ['石室', '废庭', '残殿', '暗廊'],
    ['古修遗室', '残阵秘庭', '旧修藏室', '秘窟遗厅']
  ],
  herb_hollow: [
    ['藤径', '雾沟', '草隙', '隐坳'],
    ['幽谷', '药坡', '湿壑', '苔弯'],
    ['旧药窖', '隐灵药谷', '荒药石室', '秘芝幽壑']
  ],
  cave: [
    ['石缝', '岩口', '暗罅', '裂道'],
    ['幽洞', '岩廊', '风窟', '暗道'],
    ['寒岩秘窟', '古修石洞', '灵息岩穴', '幽深石室']
  ],
  water_cove: [
    ['苇口', '暗滩', '浅湾', '水径'],
    ['雾洲', '沉礁', '寒塘', '隐渚'],
    ['沉舟暗湾', '水雾孤洲', '幽潭秘岸', '寒水暗窟']
  ],
  shrine: [
    ['荒阶', '旧碑口', '残墙径', '枯林道'],
    ['废院', '偏祠', '枯廊', '旧坛'],
    ['荒废旧祠', '无名古庙', '断香秘殿', '尘封山祠']
  ],
  mine_vein: [
    ['塌口', '碎矿径', '旧槽', '石罅'],
    ['支坑', '矿道', '暗脉', '岩巷'],
    ['残脉支洞', '废矿灵隙', '旧脉石室', '暗脉秘窟']
  ]
});

const THEME_NODE_DESCS: Readonly<Record<DynamicMapTheme, readonly [string, string, string]>> = Object.freeze({
  ruins: [
    '荒草掩着半截青石旧阶，石缝里露出残缺的刻纹。四下风声沉缓，像是早年某座修真旧址的外缘。',
    '两侧残墙斜倾，地上散着风化的瓦砾与断柱。空气里残留着一丝极淡的阵石寒意，脚印在这里显得格外清晰。',
    '内里是一方半塌的旧修静室，石壁上仍隐约留有前人刻画的阵痕。尘土积得颇厚，却仍能感到微弱灵机在石隙间回旋。'
  ],
  herb_hollow: [
    '湿润的荒藤后藏着一道窄窄的山坳，草叶上挂着冷露。风里夹着若有似无的苦药香，与外头野林气息迥异。',
    '谷势向内微收，背风岩壁下生着成片厚实的青苔。石阶虽已被草根顶歪，仍能看出昔日采药人常走的痕迹。',
    '坳底围出一小片避风洼地，旧木架与石槽倾颓在岩荫下。潮润的泥土间偶有淡淡药气蒸腾，显得幽静而隐秘。'
  ],
  cave: [
    '山岩裂开一道容身而过的窄缝，石壁沁着微凉水汽。岩面上留有模糊的旧凿痕，往里去光线渐渐暗了下来。',
    '岩洞深处地势略缓，顶壁垂着细长的石乳。洞风擦过石棱发出低微呜咽，地面碎砾被踩出一条若有若无的小径。',
    '洞腹豁然开出一间天然石室，四周岩纹如波。空气沉静微凉，墙角尚存几块早年修士落脚时垒起的平整青石。'
  ],
  water_cove: [
    '枯苇与湿石掩住一道偏僻水湾，水面浮着薄薄灰雾。岸边泥滩里半陷着朽木桩，像是多年前有人藏船落脚之处。',
    '涉过浅滩往里，几块黑礁围出一条隐蔽水径。雾气贴着水皮缓缓打转，隐约能闻见水底寒苔与铁锈混杂的气味。',
    '暗湾尽头藏着一处背风孤洲，半截朽烂的船板靠在岩壁旁。四周水声寂然，唯有寒雾终日聚在洲心不散。'
  ],
  shrine: [
    '林影尽头露出半堵斑驳残墙，门楣早已塌落。石阶上覆着厚厚枯叶，唯有几道新近压出的折草痕通向里面。',
    '偏院里野草及膝，一口干涸的石槽歪在廊下。廊柱漆色剥落殆尽，风穿过破窗时带起一阵细碎灰尘。',
    '荒祠正殿空荡冷清，神案早已倾斜，唯余底座刻着几道古旧云纹。香灰虽冷，墙隅却透着一缕久未散尽的奇异气息。'
  ],
  mine_vein: [
    '山坡塌方处露出一道斜斜向下的旧矿缝，碎石间夹着零星发暗的矿屑。洞口木撑早已腐朽，只余石壁勉强拱着通道。',
    '沿着残脉支道往里，岩壁渐显青铁色泽。空气里带着干燥的石粉与地气微温，偶有细砂从顶壁簌簌滑落。',
    '支洞尽头聚出一处狭窄矿室，岩缝里隐隐透出一点温润灵气。地上还丢着半截锈死的铁凿，似是当年仓促弃坑所留。'
  ]
});

const FEATURE_RULE_DEFAULTS: Readonly<Record<DynamicFeatureKind, { name: string; desc: string }>> = Object.freeze({
  spirit_spring: {
    name: '岩隙古灵泉',
    desc: '石壁裂隙下蓄着一汪清冽微温的泉水，水面凝着淡淡灵雾，在此引气或打坐都觉神清气爽。'
  },
  sealed_cache: {
    name: '残阵石匣',
    desc: '角落青石下压着一只沾满灰尘的旧石匣，匣口留有半残禁制纹路，细加辨识或许能试着启封。'
  },
  ancient_stele: {
    name: '风蚀残碑',
    desc: '一块半埋在碎石里的灰青残碑，碑面虽已被岁月磨去大半，仍存几行劲瘦刻痕可供静心参悟。'
  }
});

export function pickDynamicFeatureKind(seed: number, theme: DynamicMapTheme): DynamicFeatureKind {
  if (theme === 'herb_hollow' || theme === 'water_cove') {
    return pickSeeded(['spirit_spring', 'sealed_cache', 'ancient_stele'] as const, seed, 'feat:wet');
  }
  if (theme === 'ruins' || theme === 'shrine') {
    return pickSeeded(['ancient_stele', 'sealed_cache', 'spirit_spring'] as const, seed, 'feat:old');
  }
  return pickSeeded(['sealed_cache', 'spirit_spring', 'ancient_stele'] as const, seed, 'feat:rock');
}

/** 确定性构造规则兜底文案（保证永不重名、零幻觉、离线/关 AI 100% 可用）。 */
export function buildRuleDynamicBranchDraft(input: {
  seed: number;
  zone: MapZone;
  anchorName: string;
  anchorDir: ExitDir;
  theme: DynamicMapTheme;
  nodeCount: 1 | 2 | 3;
  featureKind: DynamicFeatureKind;
  usedNames: ReadonlySet<string>;
}): DynamicForgeDraft {
  const prefixes = ZONE_PREFIXES[input.zone] ?? ['荒野', '幽谷', '古崖'];
  const suffixTiers = THEME_SUFFIXES[input.theme];
  const descs = THEME_NODE_DESCS[input.theme];
  const taken = new Set<string>(input.usedNames);

  const pickUniqueName = (tierIdx: 0 | 1 | 2, salt: number): string => {
    const suffixes = suffixTiers[tierIdx];
    for (let attempt = 0; attempt < 48; attempt++) {
      const p = prefixes[(Math.abs(input.seed + salt * 7 + attempt * 3)) % prefixes.length]!;
      const s = suffixes[(Math.abs(input.seed + salt * 13 + attempt * 5)) % suffixes.length]!;
      const candidate = (p + s).length <= 6 ? p + s : p.slice(0, 2) + s.slice(-2);
      if (/^[\u4e00-\u9fff]{2,6}$/.test(candidate) && !taken.has(candidate)) {
        taken.add(candidate);
        return candidate;
      }
    }
    const fallbackChars = ['幽', '隐', '古', '寒', '苍', '灵', '残', '秘'];
    for (let i = 0; i < 64; i++) {
      const c1 = fallbackChars[(Math.abs(input.seed + i + salt)) % fallbackChars.length]!;
      const c2 = fallbackChars[(Math.abs(input.seed + i * 3 + salt + 2)) % fallbackChars.length]!;
      const tail = suffixTiers[tierIdx][i % suffixTiers[tierIdx].length]!.slice(-2);
      const cand = c1 + c2 + tail;
      if (!taken.has(cand)) {
        taken.add(cand);
        return cand;
      }
    }
    return '隐秘石室';
  };

  const nodes: DynamicForgeNodeDraft[] = [];
  if (input.nodeCount === 1) {
    nodes.push({ name: pickUniqueName(2, 1), desc: descs[2] });
  } else if (input.nodeCount === 2) {
    nodes.push({ name: pickUniqueName(0, 1), desc: descs[0] });
    nodes.push({ name: pickUniqueName(2, 2), desc: descs[2] });
  } else {
    nodes.push({ name: pickUniqueName(0, 1), desc: descs[0] });
    nodes.push({ name: pickUniqueName(1, 2), desc: descs[1] });
    nodes.push({ name: pickUniqueName(2, 3), desc: descs[2] });
  }

  const deepName = nodes[nodes.length - 1]!.name;
  const dirCn = ({ n: '北', s: '南', e: '东', w: '西' } as const)[input.anchorDir];
  const zoneTitle = ZONE_NAMES[input.zone] ?? '边地';
  const feat = FEATURE_RULE_DEFAULTS[input.featureKind];
  const ink = pickRuleInkArtMeta(input.seed, input.theme);

  return {
    branchTitle: deepName,
    lore: `${zoneTitle}${input.anchorName}外围隐蔽处的${DYNAMIC_THEME_LABELS[input.theme]}，久经风雨掩埋，近来方才露出痕迹。`,
    discoveryReceipt: `你在${input.anchorName}${dirCn}侧拨开荒草碎石，辨出一条前人踏过的隐径，直通【{place}】。`,
    nodes,
    featureName: feat.name,
    featureDesc: feat.desc,
    artPoem: ink.poem,
    artPalette: ink.palette
  };
}

function exactKeys(obj: Record<string, unknown>, allowed: readonly string[]): boolean {
  const keys = Object.keys(obj);
  return keys.length === allowed.length && keys.every(k => allowed.includes(k));
}

/** 严格校验大模型产出的 dynamic_place_forge JSON；任意不合规均返回拒绝原因，由调用方静默退回规则兜底。 */
export function inspectDynamicForgePayload(
  raw: unknown,
  expectedNodeCount: 1 | 2 | 3,
  usedNames: ReadonlySet<string>,
  fallbackArt?: { poem: string; palette: DynamicInkPalette }
): { ok: true; draft: DynamicForgeDraft } | { ok: false; reason: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, reason: 'not_object' };
  const o = raw as Record<string, unknown>;
  const reqKeys = ['branch_title', 'lore', 'discovery_receipt', 'nodes', 'feature_name', 'feature_desc'];
  const optKeys = ['poem_line', 'palette'];
  const keys = Object.keys(o);
  if (!reqKeys.every(k => keys.includes(k)) || keys.some(k => !reqKeys.includes(k) && !optKeys.includes(k))) {
    return { ok: false, reason: 'bad_keys' };
  }
  const branchTitle = typeof o.branch_title === 'string' ? stripTextWrappers(o.branch_title) : '';
  const lore = typeof o.lore === 'string' ? stripTextWrappers(o.lore) : '';
  const discoveryReceipt = typeof o.discovery_receipt === 'string' ? stripTextWrappers(o.discovery_receipt) : '';
  const featureName = typeof o.feature_name === 'string' ? stripTextWrappers(o.feature_name) : '';
  const featureDesc = typeof o.feature_desc === 'string' ? stripTextWrappers(o.feature_desc) : '';

  if (branchTitle.length < 2 || branchTitle.length > 10 || !isCleanWorldFlavorText(branchTitle, { claimScope: 'dynamicMap' })) {
    return { ok: false, reason: 'bad_branch_title' };
  }
  if (lore.length < 18 || lore.length > 100 || !isCleanWorldFlavorText(lore, { claimScope: 'dynamicMap' })) {
    return { ok: false, reason: 'bad_lore' };
  }
  if (
    discoveryReceipt.length < 14
    || discoveryReceipt.length > 90
    || !discoveryReceipt.includes('{place}')
    || !isCleanWorldFlavorText(discoveryReceipt.replace(/\{place\}/g, ''), { claimScope: 'dynamicMap' })
  ) {
    return { ok: false, reason: 'bad_discovery_receipt' };
  }
  if (featureName.length < 2 || featureName.length > 8 || !isCleanWorldFlavorText(featureName, { claimScope: 'dynamicMap' })) {
    return { ok: false, reason: 'bad_feature_name' };
  }
  if (featureDesc.length < 14 || featureDesc.length > 80 || !isCleanWorldFlavorText(featureDesc, { claimScope: 'dynamicMap' })) {
    return { ok: false, reason: 'bad_feature_desc' };
  }

  if (!Array.isArray(o.nodes) || o.nodes.length !== expectedNodeCount) {
    return { ok: false, reason: 'bad_node_count' };
  }
  const localNames = new Set<string>();
  const nodes: DynamicForgeNodeDraft[] = [];
  for (const item of o.nodes) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return { ok: false, reason: 'bad_node_item' };
    const rec = item as Record<string, unknown>;
    if (!exactKeys(rec, ['name', 'desc'])) return { ok: false, reason: 'bad_node_keys' };
    const name = typeof rec.name === 'string' ? stripTextWrappers(rec.name) : '';
    const desc = typeof rec.desc === 'string' ? stripTextWrappers(rec.desc) : '';
    if (!/^[\u4e00-\u9fff]{2,6}$/.test(name) || !isCleanWorldFlavorText(name, { claimScope: 'dynamicMap' })) {
      return { ok: false, reason: 'bad_node_name' };
    }
    if (usedNames.has(name) || localNames.has(name)) {
      return { ok: false, reason: 'duplicate_node_name' };
    }
    if (desc.length < 22 || desc.length > 120 || !isCleanWorldFlavorText(desc, { claimScope: 'dynamicMap' })) {
      return { ok: false, reason: 'bad_node_desc' };
    }
    // 发现回执不可提前泄漏任何本支线真实地名（必须使用 {place} 占位）
    if (discoveryReceipt.includes(name)) {
      return { ok: false, reason: 'receipt_leaks_name' };
    }
    localNames.add(name);
    nodes.push({ name, desc });
  }

  const rawPoem = typeof o.poem_line === 'string' ? stripTextWrappers(o.poem_line) : '';
  const artPoem = rawPoem.length >= 6 && rawPoem.length <= 24 && isCleanWorldFlavorText(rawPoem, { claimScope: 'dynamicMap' })
    ? rawPoem
    : (fallbackArt?.poem ?? '云深不知处，苔痕锁旧年');
  const artPalette: DynamicInkPalette = isDynamicInkPalette(o.palette)
    ? o.palette
    : (fallbackArt?.palette ?? 'mist_jade');

  return {
    ok: true,
    draft: { branchTitle, lore, discoveryReceipt, nodes, featureName, featureDesc, artPoem, artPalette }
  };
}

/** 构造一条完整动态支线与其 1..3 格节点的双向拓扑记录（纯函数）。 */
export function buildDynamicBranchRecords(input: {
  branchId: string;
  anchor: DynamicAnchorSpec;
  anchorDir: ExitDir;
  anchorDanger: number;
  tier: DynamicMapTier;
  theme: DynamicMapTheme;
  featureKind: DynamicFeatureKind;
  draft: DynamicForgeDraft;
  discovererPlayerId: string;
  discovererName: string;
  originEventId: string;
  originTitle: string;
  source: 'rule' | 'ai';
  createdDay: number;
  createdTick: number;
}): { branch: DynamicMapBranchRecord; nodes: DynamicLocationRecord[] } {
  const count = input.draft.nodes.length;
  const branch: DynamicMapBranchRecord = {
    branchId: input.branchId,
    zone: input.anchor.zone,
    anchorLoc: input.anchor.loc,
    anchorDir: input.anchorDir,
    tier: input.tier,
    theme: input.theme,
    title: input.draft.branchTitle,
    lore: input.draft.lore,
    discoveryReceipt: input.draft.discoveryReceipt,
    discovererPlayerId: input.discovererPlayerId,
    discovererName: input.discovererName,
    originEventId: input.originEventId,
    originTitle: input.originTitle,
    source: input.source,
    artPoem: input.draft.artPoem,
    artPalette: input.draft.artPalette,
    artFile: null,
    artSource: 'svg',
    createdDay: input.createdDay,
    createdTick: input.createdTick
  };

  const ids = input.draft.nodes.map((_, i) => `dyn_${input.branchId.replace(/^br_/, '')}_${i}`);
  // 规划外延方向：第 1 段沿 anchorDir，第 2 段同向，第 3 段顺时针转 90°，绝不折返
  const stepDirs: ExitDir[] = [
    input.anchorDir,
    input.anchorDir,
    CLOCKWISE_DIR[input.anchorDir]
  ];
  const nodes: DynamicLocationRecord[] = input.draft.nodes.map((n, i) => {
    const isDeepest = i === count - 1;
    const exits: Partial<Record<ExitDir, string>> = {};
    if (i === 0) {
      exits[oppositeDir(input.anchorDir)] = input.anchor.loc;
    } else {
      exits[oppositeDir(stepDirs[i]!)] = ids[i - 1]!;
    }
    if (i < count - 1) {
      exits[stepDirs[i + 1]!] = ids[i + 1]!;
    }
    const danger = isDeepest && count >= 2
      ? Math.min(5, Math.max(1, input.anchorDanger + 1))
      : Math.max(1, input.anchorDanger);
    return {
      locationId: ids[i]!,
      branchId: input.branchId,
      depth: i,
      name: n.name,
      tag: input.anchor.defaultTag,
      desc: n.desc,
      exits,
      zone: input.anchor.zone,
      danger,
      inheritGateLoc: input.anchor.loc,
      ecologyAnchor: input.anchor.loc,
      featureKind: isDeepest ? input.featureKind : null,
      featureName: isDeepest ? input.draft.featureName : null,
      featureDesc: isDeepest ? input.draft.featureDesc : null,
      createdTick: input.createdTick
    };
  });

  return { branch, nodes };
}

/* ================= 内存挂接与对称卸载（仅供 dynamic-map-service 调用） ================= */

const mountedLocationIds = new Set<string>();
const mountedAnchorLinks: Array<{ anchorLoc: string; dir: ExitDir; to: string }> = [];
const mountedPlacements: MapPlacement[] = [];

/** 卸载全部动态地点与锚点连边，把 LOCATIONS 与 BASE_MAP_PLACEMENTS 完整还原至静态基线。 */
export function unregisterDynamicMapFromMemory(): void {
  for (const link of mountedAnchorLinks) {
    const anchor = LOCATIONS[link.anchorLoc];
    if (anchor && anchor.exits[link.dir] === link.to) {
      delete anchor.exits[link.dir];
    }
  }
  mountedAnchorLinks.length = 0;

  for (const id of mountedLocationIds) {
    delete LOCATIONS[id];
  }
  mountedLocationIds.clear();

  const placements = BASE_MAP_PLACEMENTS as unknown as MapPlacement[];
  for (const row of mountedPlacements) {
    const idx = placements.indexOf(row);
    if (idx >= 0) placements.splice(idx, 1);
  }
  mountedPlacements.length = 0;

  clearDynamicRegistryData();
}

/** 增量挂载一条已持久化支线到运行时 LOCATIONS / BASE_MAP_PLACEMENTS / 动态注册表。 */
export function mountDynamicBranchInMemory(
  branch: DynamicMapBranchRecord,
  nodes: readonly DynamicLocationRecord[]
): boolean {
  const sorted = [...nodes].sort((a, b) => a.depth - b.depth);
  const entry = sorted[0];
  if (!entry) return false;
  const anchor = LOCATIONS[branch.anchorLoc];
  if (!anchor) return false;
  const existingExit = anchor.exits[branch.anchorDir];
  if (existingExit && existingExit !== entry.locationId) return false;
  for (const n of sorted) {
    if (Object.hasOwn(LOCATIONS, n.locationId) && !mountedLocationIds.has(n.locationId)) {
      return false;
    }
  }

  const placements = BASE_MAP_PLACEMENTS as unknown as MapPlacement[];
  for (const n of sorted) {
    const def: LocationDef = {
      key: n.locationId,
      name: n.name,
      tag: n.tag,
      desc: n.desc,
      exits: { ...n.exits },
      npcs: []
    };
    LOCATIONS[n.locationId] = def;
    mountedLocationIds.add(n.locationId);
    if (!placements.some(p => p.locationId === n.locationId)) {
      const row: MapPlacement = { locationId: n.locationId, zone: n.zone };
      placements.push(row);
      mountedPlacements.push(row);
    }
  }

  if (anchor.exits[branch.anchorDir] !== entry.locationId) {
    anchor.exits[branch.anchorDir] = entry.locationId;
    mountedAnchorLinks.push({ anchorLoc: branch.anchorLoc, dir: branch.anchorDir, to: entry.locationId });
  }

  putDynamicBranchRegistry(branch, sorted);
  return true;
}

/** 启动全量重装：先清空再按创建时间顺序依次挂入。 */
export function registerDynamicMapInMemory(
  branches: readonly DynamicMapBranchRecord[],
  locations: readonly DynamicLocationRecord[]
): number {
  unregisterDynamicMapFromMemory();
  const byBranch = new Map<string, DynamicLocationRecord[]>();
  for (const l of locations) {
    const arr = byBranch.get(l.branchId) ?? [];
    arr.push(l);
    byBranch.set(l.branchId, arr);
  }
  let mounted = 0;
  for (const b of branches) {
    const nodes = byBranch.get(b.branchId) ?? [];
    if (mountDynamicBranchInMemory(b, nodes)) mounted++;
  }
  return mounted;
}

/** 收集当前全服全部已占用的地名（132 处静态地名 + 已挂载动态地名），用于防重名校验。 */
export function allExistingLocationNames(): Set<string> {
  const names = new Set<string>();
  for (const def of Object.values(LOCATIONS)) names.add(def.name);
  for (const dyn of listDynamicLocations()) names.add(dyn.name);
  return names;
}

/** 构造确定性支线 ID。 */
export function makeDynamicBranchId(worldSeed: number, anchorLoc: string, originEventId: string): string {
  const h = hashSeed(worldSeed, `dyn_branch:${anchorLoc}:${originEventId}`);
  return `br_${anchorLoc.slice(0, 8)}_${(h >>> 0).toString(16).padStart(8, '0')}`;
}
