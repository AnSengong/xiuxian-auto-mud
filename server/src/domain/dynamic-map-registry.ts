/**
 * 动态长图只读内存注册表（零运行时外部依赖的叶子域模块，杜绝循环引用）。
 *
 * 供 location-danger / fight / explore-tables / meditate / map-cognition / runtime 只读查询；
 * 写入仅由 domain/dynamic-map.ts 在启动装图、事务 afterCommit 挂图与 resetWorld 卸载时驱动。
 */
import type { ExitDir } from './types.ts';
import type { MapZone } from './data/map-groups.ts';

export type DynamicMapTier = 'spot' | 'branch' | 'deep_branch';

export type DynamicMapTheme =
  | 'ruins'
  | 'herb_hollow'
  | 'cave'
  | 'water_cove'
  | 'shrine'
  | 'mine_vein';

export type DynamicFeatureKind =
  | 'spirit_spring'
  | 'sealed_cache'
  | 'ancient_stele';

/** 阶段六·二期：NPC 探秘委托专用配方标识（不挂世界机会池，与宗门差事同等豁免机会时效校验）。 */
export const DYNAMIC_FRONTIER_QUEST_RECIPE = 'dynamic_frontier_inquiry';

export function isDynamicFrontierQuestRecipe(recipeId: string | undefined): boolean {
  return recipeId === DYNAMIC_FRONTIER_QUEST_RECIPE;
}

export interface DynamicMapBranchRecord {
  readonly branchId: string;
  readonly zone: MapZone;
  readonly anchorLoc: string;
  readonly anchorDir: ExitDir;
  readonly tier: DynamicMapTier;
  readonly theme: DynamicMapTheme;
  readonly title: string;
  readonly lore: string;
  readonly discoveryReceipt: string;
  readonly discovererPlayerId: string;
  readonly discovererName: string;
  readonly originEventId: string;
  readonly originTitle: string;
  readonly source: 'rule' | 'ai';
  readonly artPoem: string;
  readonly artPalette: string;
  readonly artFile: string | null;
  readonly artSource: 'svg' | 'ai_image';
  readonly createdDay: number;
  readonly createdTick: number;
}

export interface DynamicLocationRecord {
  readonly locationId: string;
  readonly branchId: string;
  readonly depth: number;
  readonly name: string;
  readonly tag: '野' | '山' | '界';
  readonly desc: string;
  readonly exits: Partial<Record<ExitDir, string>>;
  readonly zone: MapZone;
  readonly danger: number;
  readonly inheritGateLoc: string;
  readonly ecologyAnchor: string;
  readonly featureKind: DynamicFeatureKind | null;
  readonly featureName: string | null;
  readonly featureDesc: string | null;
  readonly createdTick: number;
}

export interface DynamicDiscoveryEntry {
  readonly loc: string;
  readonly via: 'both';
  readonly place: string;
  readonly dir: ExitDir;
  readonly receipt: string;
}

/** 古灵泉温和打坐倍率（严格受限，且不与宗门修炼室叠加） */
export const SPIRIT_SPRING_MEDITATE_MUL = 1.12;

const branchesById = new Map<string, DynamicMapBranchRecord>();
const branchesByAnchor = new Map<string, DynamicMapBranchRecord>();
const locationsById = new Map<string, DynamicLocationRecord>();
const locationsByBranch = new Map<string, DynamicLocationRecord[]>();
const discoveriesByAnchor = new Map<string, DynamicDiscoveryEntry[]>();

export function clearDynamicRegistryData(): void {
  branchesById.clear();
  branchesByAnchor.clear();
  locationsById.clear();
  locationsByBranch.clear();
  discoveriesByAnchor.clear();
}

export function putDynamicBranchRegistry(
  branch: DynamicMapBranchRecord,
  nodes: readonly DynamicLocationRecord[]
): void {
  branchesById.set(branch.branchId, branch);
  branchesByAnchor.set(branch.anchorLoc, branch);
  const sorted = [...nodes].sort((a, b) => a.depth - b.depth);
  locationsByBranch.set(branch.branchId, sorted);
  for (const n of sorted) locationsById.set(n.locationId, n);
  const entry = sorted[0];
  if (entry) {
    const list = discoveriesByAnchor.get(branch.anchorLoc) ?? [];
    if (!list.some(d => d.place === entry.locationId && d.dir === branch.anchorDir)) {
      list.push({
        loc: branch.anchorLoc,
        via: 'both',
        place: entry.locationId,
        dir: branch.anchorDir,
        receipt: branch.discoveryReceipt
      });
      discoveriesByAnchor.set(branch.anchorLoc, list);
    }
  }
}

export function isDynamicLocation(loc: string): boolean {
  return locationsById.has(loc);
}

export function dynamicLocationMetaOf(loc: string): DynamicLocationRecord | undefined {
  return locationsById.get(loc);
}

export function dynamicBranchOf(branchId: string): DynamicMapBranchRecord | undefined {
  return branchesById.get(branchId);
}

/** 仅在 AI 水墨图生成落盘后原地刷新内存支线的画卷元数据。 */
export function updateDynamicBranchArtInRegistry(
  branchId: string,
  artFile: string | null,
  artSource: 'svg' | 'ai_image'
): DynamicMapBranchRecord | undefined {
  const cur = branchesById.get(branchId);
  if (!cur) return undefined;
  const next: DynamicMapBranchRecord = { ...cur, artFile, artSource };
  branchesById.set(branchId, next);
  branchesByAnchor.set(cur.anchorLoc, next);
  return next;
}

export function dynamicBranchByAnchor(anchorLoc: string): DynamicMapBranchRecord | undefined {
  return branchesByAnchor.get(anchorLoc);
}

export function dynamicBranchByLocation(loc: string): DynamicMapBranchRecord | undefined {
  const meta = locationsById.get(loc);
  return meta ? branchesById.get(meta.branchId) : undefined;
}

export function dynamicNodesOfBranch(branchId: string): readonly DynamicLocationRecord[] {
  return locationsByBranch.get(branchId) ?? [];
}

export function listDynamicBranches(): DynamicMapBranchRecord[] {
  return [...branchesById.values()];
}

export function listDynamicLocations(): DynamicLocationRecord[] {
  return [...locationsById.values()];
}

/** 供 fight / explore-tables 查询动态地点的生态继承锚点；静态地点一律返回 undefined。 */
export function dynamicEcologyAnchorOf(loc: string): string | undefined {
  return locationsById.get(loc)?.ecologyAnchor;
}

/** 供 map-cognition.discoverOnExplore 查询锚点上挂接的动态地界发现项。 */
export function dynamicDiscoveriesAt(loc: string): readonly DynamicDiscoveryEntry[] {
  return discoveriesByAnchor.get(loc) ?? [];
}

/** 供 meditate 查询古灵泉温和打坐加成倍率；非灵泉一律返回 1。 */
export function dynamicMeditationMultiplierAt(loc: string): number {
  return locationsById.get(loc)?.featureKind === 'spirit_spring' ? SPIRIT_SPRING_MEDITATE_MUL : 1;
}
