/**
 * 阶段六：固定主干 + 随机任务动态长图业务服务。
 *
 * 职责：
 * 1. 启动装图（loadDynamicMapIntoRuntime）与世界重置卸载（unloadDynamicMapFromRuntime）；
 * 2. 随机奇遇匹配器（resolveFrontierContext）：同区未探动态地界优先复用，配额与锚点合法时才开放辟地；
 * 3. 事务外短超时 AI 锻造（prepareDynamicPlaceForge）+ 防幻觉防重名校验 + 确定性规则兜底；
 * 4. 事务内原子落库与并发重检（materializeDynamicPlaceInTx）+ afterCommit 挂载；
 * 5. 深处奇物点交互服务（interactDynamicFeature）：古灵泉 / 残阵遗藏 / 残碑古刻（每人限一次幂等 + 首探留痕）。
 */
import { transaction } from '../db/driver.ts';
import { appendEventsWithIds } from '../db/repositories/event-repo.ts';
import { progressOf, rememberEntry, saveProgress } from '../db/repositories/llm-world-state-repo.ts';
import { loadPlayerById, savePlayer } from '../db/repositories/player-repo.ts';
import {
  clearAllDynamicMapData,
  countDynamicMapUsage,
  countPlayerDynamicBranchesOnDay,
  findDynamicBranchByOriginEvent,
  findDynamicLocationsByBranch,
  findExistingDynamicLocationNames,
  findOccupiedAnchorLocs,
  getDynamicFeatureClaim,
  getDynamicFeatureWorldFirst,
  hasAnyDynamicFeatureClaim,
  insertDynamicBranchInTx,
  loadAllDynamicLocations,
  loadAllDynamicMapBranches,
  recordDynamicFeatureClaimInTx
} from '../db/repositories/dynamic-map-repo.ts';
import { BASE_MAP_PLACEMENTS, type MapZone } from '../domain/data/map-groups.ts';
import { ZONE_NAMES } from '../domain/data/zone-names.ts';
import { LOCATIONS } from '../domain/world-data.ts';
import { checkAttr } from '../domain/check.ts';
import { dangerOf, locationRefusal } from '../domain/location-danger.ts';
import { isPlaceKnown, revealDynamicFrontierInTx, revealPlace, revealRoute } from '../domain/map-cognition.ts';
import { hashSeed, pickSeeded, worldSeedOf } from '../domain/store.ts';
import { playerAgeViewOf } from '../domain/age-lifespan.ts';
import {
  allExistingLocationNames,
  branchFitsTravelLimit,
  buildDynamicBranchRecords,
  buildRuleDynamicBranchDraft,
  DYNAMIC_FEATURE_LABELS,
  DYNAMIC_MAP_ANCHORS,
  DYNAMIC_MAP_THEMES,
  DYNAMIC_THEME_LABELS,
  inspectDynamicForgePayload,
  isDynamicMapTheme,
  makeDynamicBranchId,
  mountDynamicBranchInMemory,
  pickDynamicFeatureKind,
  registerDynamicMapInMemory,
  resolveDynamicMapTier,
  unregisterDynamicMapFromMemory,
  type DynamicAnchorSpec,
  type DynamicForgeDraft
} from '../domain/dynamic-map.ts';
import {
  dynamicBranchByLocation,
  dynamicBranchOf,
  dynamicLocationMetaOf,
  dynamicNodesOfBranch,
  isDynamicLocation,
  listDynamicBranches,
  listDynamicLocations,
  type DynamicFeatureKind,
  type DynamicLocationRecord,
  type DynamicMapBranchRecord,
  type DynamicMapTheme,
  type DynamicMapTier
} from '../domain/dynamic-map-registry.ts';
import type { ExitDir, Player, WorldState } from '../domain/types.ts';
import { AI_TIMEOUT_MS } from '../shared/config.ts';
import { isDynamicMapEnabled, isWorldModuleAiEnabled, worldModuleTunables } from '../shared/world-modules.ts';
import { isDynamicImageGenConfigured, maybeScheduleDynamicBranchInkArt } from './dynamic-map-art-service.ts';
import { aiBudget, isAiEnabled, requestAi, takeStructured } from './ai-gateway.ts';
import { structuredOfResult } from './cognition-runner.ts';
import { domainLog } from './domain-log.ts';
import { grantInTransaction } from './reward-service.ts';
import { world } from './runtime.ts';
import { itemPool } from './world-event-options.ts';

const MAX_BRANCHES_PER_ZONE = 2;

export function zoneOfLocation(loc: string): MapZone | null {
  const dyn = dynamicLocationMetaOf(loc);
  if (dyn) return dyn.zone;
  const hit = BASE_MAP_PLACEMENTS.find(p => p.locationId === loc);
  return hit?.zone ?? null;
}

/** 启动时优先于玩家读档将 SQLite 中全部已落库的动态地图挂入内存 LOCATIONS。 */
export function loadDynamicMapIntoRuntime(): { enabled: boolean; branches: number; locations: number } {
  if (!isDynamicMapEnabled()) {
    unregisterDynamicMapFromMemory();
    return { enabled: false, branches: 0, locations: 0 };
  }
  const branches = loadAllDynamicMapBranches();
  const locations = loadAllDynamicLocations();
  const mounted = registerDynamicMapInMemory(branches, locations);
  domainLog('DYNAMIC_MAP_LOADED', { branches: mounted, locations: locations.length });
  return { enabled: true, branches: mounted, locations: locations.length };
}

/** 世界重置 / 测试清理：卸载全部动态地点挂载，可选清空动态地图表。 */
export function unloadDynamicMapFromRuntime(clearDb = false): void {
  unregisterDynamicMapFromMemory();
  if (clearDb) {
    try {
      const cleared = clearAllDynamicMapData();
      domainLog('DYNAMIC_MAP_CLEARED', cleared);
    } catch (e) {
      domainLog('DYNAMIC_MAP_CLEAR_FAILED', { reason: e instanceof Error ? e.message : String(e) });
    }
  }
}

/** 查找距离玩家当前位置 0..3 跳内的同大区合法空闲锚点（确定性排序，零随机，覆盖城镇核心至边地）。 */
function findCandidateAnchorsNear(
  p: Player,
  zone: MapZone,
  occupiedAnchors: ReadonlySet<string>
): Array<{ anchor: DynamicAnchorSpec; dir: ExitDir; hops: number }> {
  const dist = new Map<string, number>([[p.loc, 0]]);
  const queue: string[] = [p.loc];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    const d = dist.get(cur)!;
    if (d >= 3) continue;
    const exits = LOCATIONS[cur]?.exits;
    if (!exits) continue;
    for (const dir of ['n', 'e', 's', 'w'] as const) {
      const to = exits[dir];
      if (!to || !LOCATIONS[to] || dist.has(to)) continue;
      dist.set(to, d + 1);
      queue.push(to);
    }
  }

  const out: Array<{ anchor: DynamicAnchorSpec; dir: ExitDir; hops: number }> = [];
  for (const anchor of DYNAMIC_MAP_ANCHORS) {
    if (anchor.zone !== zone) continue;
    const hops = dist.get(anchor.loc);
    if (hops === undefined) continue;
    if (occupiedAnchors.has(anchor.loc)) continue;
    const locDef = LOCATIONS[anchor.loc];
    if (!locDef) continue;
    if (locationRefusal(p, anchor.loc) !== '') continue;
    const freeDir = anchor.allowedDirs.find(d => !locDef.exits[d] && branchFitsTravelLimit(anchor.loc, d, 1));
    if (!freeDir) continue;
    out.push({ anchor, dir: freeDir, hops });
  }
  out.sort((a, b) => a.hops - b.hops || a.anchor.loc.localeCompare(b.anchor.loc));
  return out;
}

export interface FrontierContext {
  readonly mode: 'inside_dynamic' | 'reuse_existing' | 'can_grow' | 'none';
  readonly canDiscoverNew: boolean;
  readonly currentDynamic?: {
    readonly branchId: string;
    readonly branchTitle: string;
    readonly lore: string;
    readonly discovererName: string;
    readonly originTitle: string;
    readonly nodeName: string;
    readonly featureName?: string;
    readonly featureClaimed?: boolean;
  };
  readonly reusableBranch?: {
    readonly branchId: string;
    readonly title: string;
    readonly lore: string;
    readonly anchorLoc: string;
    readonly anchorName: string;
    readonly anchorDir: ExitDir;
    readonly entryId: string;
    readonly entryName: string;
    readonly discovererName: string;
  };
  readonly growthHint?: {
    readonly zone: MapZone;
    readonly zoneTitle: string;
    readonly anchorLoc: string;
    readonly anchorName: string;
    readonly anchorDir: ExitDir;
    readonly anchorTerrain: string;
    readonly remainingZoneNodes: number;
    readonly remainingGlobalNodes: number;
    readonly preferredThemes: readonly DynamicMapTheme[];
  };
}

/**
 * 为奇遇引擎解析当前动态地界上下文（纯只读且确定性，roll 与 resolve 两次调用结果一致）：
 * 1. 身处动态地点内 → 注入该地界背景反哺奇遇；
 * 2. 当前大区已有本玩家未发现的动态支线 → 优先引导复用（揭示已有地界，避免重复生长）；
 * 3. 配额未满 + 当日未超限 + 0..2 跳内有合法空闲固定锚点 → 开放 `discover_place`。
 */
export function resolveFrontierContext(p: Player, w: WorldState): FrontierContext {
  if (!isDynamicMapEnabled()) return { mode: 'none', canDiscoverNew: false };

  const curDyn = dynamicLocationMetaOf(p.loc);
  if (curDyn) {
    const branch = dynamicBranchOf(curDyn.branchId);
    if (branch) {
      const claim = curDyn.featureKind ? getDynamicFeatureClaim(curDyn.locationId, p.id) : null;
      return {
        mode: 'inside_dynamic',
        canDiscoverNew: false,
        currentDynamic: {
          branchId: branch.branchId,
          branchTitle: branch.title,
          lore: branch.lore,
          discovererName: branch.discovererName,
          originTitle: branch.originTitle,
          nodeName: curDyn.name,
          ...(curDyn.featureName ? { featureName: curDyn.featureName, featureClaimed: !!claim } : {})
        }
      };
    }
  }

  const zone = zoneOfLocation(p.loc);
  if (!zone) return { mode: 'none', canDiscoverNew: false };

  // 先检查同大区是否存在本玩家尚未发现的已有动态支线（复用优先）
  const zoneBranches = listDynamicBranches()
    .filter(b => b.zone === zone)
    .sort((a, b) => a.createdTick - b.createdTick || a.branchId.localeCompare(b.branchId));
  for (const b of zoneBranches) {
    const nodes = dynamicNodesOfBranch(b.branchId);
    const entry = nodes[0];
    if (!entry) continue;
    if (!isPlaceKnown(p, entry.locationId) && locationRefusal(p, b.anchorLoc) === '') {
      return {
        mode: 'reuse_existing',
        canDiscoverNew: false,
        reusableBranch: {
          branchId: b.branchId,
          title: b.title,
          lore: b.lore,
          anchorLoc: b.anchorLoc,
          anchorName: LOCATIONS[b.anchorLoc]?.name ?? b.anchorLoc,
          anchorDir: b.anchorDir,
          entryId: entry.locationId,
          entryName: entry.name,
          discovererName: b.discovererName
        }
      };
    }
  }

  // 检查全服 / 单大区 / 单玩家当日辟地配额
  const tunables = worldModuleTunables();
  const usage = countDynamicMapUsage(zone);
  const remainingGlobalBranches = tunables.dynamicMapMaxBranches - usage.totalBranches;
  const remainingGlobalNodes = tunables.dynamicMapMaxNodes - usage.totalNodes;
  const remainingZoneBranches = MAX_BRANCHES_PER_ZONE - usage.zoneBranches;
  const remainingZoneNodes = tunables.dynamicMapMaxPerZoneNodes - usage.zoneNodes;
  if (
    remainingGlobalBranches <= 0
    || remainingGlobalNodes <= 0
    || remainingZoneBranches <= 0
    || remainingZoneNodes <= 0
  ) {
    return { mode: 'none', canDiscoverNew: false };
  }

  const playerUsedToday = countPlayerDynamicBranchesOnDay(p.id, w.day);
  if (playerUsedToday >= tunables.dynamicMapDailyCapPerPlayer) {
    return { mode: 'none', canDiscoverNew: false };
  }

  const occupied = findOccupiedAnchorLocs();
  const candidates = findCandidateAnchorsNear(p, zone, occupied);
  const best = candidates[0];
  if (!best) return { mode: 'none', canDiscoverNew: false };

  return {
    mode: 'can_grow',
    canDiscoverNew: true,
    growthHint: {
      zone,
      zoneTitle: ZONE_NAMES[zone] ?? zone,
      anchorLoc: best.anchor.loc,
      anchorName: LOCATIONS[best.anchor.loc]?.name ?? best.anchor.loc,
      anchorDir: best.dir,
      anchorTerrain: best.anchor.terrain,
      remainingZoneNodes,
      remainingGlobalNodes,
      preferredThemes: best.anchor.preferredThemes
    }
  };
}

export interface PreparedDynamicPlaceForge {
  readonly anchor: DynamicAnchorSpec;
  readonly anchorDir: ExitDir;
  readonly tier: DynamicMapTier;
  readonly nodeCount: 1 | 2 | 3;
  readonly theme: DynamicMapTheme;
  readonly featureKind: DynamicFeatureKind;
  readonly draft: DynamicForgeDraft;
  readonly source: 'rule' | 'ai';
}

/**
 * 事务外预锻造动态地界文案（短超时调用 `dynamic_place_forge` 快模型；关闭/超时/校验拒收立即走确定性规则兜底）。
 * 绝不写入 DB 或内存，仅产出已过防幻觉与防重名校验的文案草案供后续事务原子提交。
 */
export async function prepareDynamicPlaceForge(input: {
  player: Player;
  world: WorldState;
  eventId: string;
  originTitle: string;
  originNarrative: string;
  hasChain: boolean;
  magnitude: 'small' | 'medium' | 'large';
  requestedTheme?: string;
}): Promise<PreparedDynamicPlaceForge | null> {
  const ctx = resolveFrontierContext(input.player, input.world);
  if (ctx.mode !== 'can_grow' || !ctx.growthHint) return null;
  const anchor = DYNAMIC_MAP_ANCHORS.find(a => a.loc === ctx.growthHint!.anchorLoc);
  if (!anchor) return null;
  const anchorDir = ctx.growthHint.anchorDir;

  let { tier, nodeCount } = resolveDynamicMapTier({
    hasChain: input.hasChain,
    magnitude: input.magnitude,
    remainingZoneNodes: ctx.growthHint.remainingZoneNodes,
    remainingGlobalNodes: ctx.growthHint.remainingGlobalNodes
  });
  while (nodeCount > 1 && !branchFitsTravelLimit(anchor.loc, anchorDir, nodeCount)) {
    nodeCount = (nodeCount - 1) as 1 | 2;
    tier = nodeCount === 2 ? 'branch' : 'spot';
  }
  if (!branchFitsTravelLimit(anchor.loc, anchorDir, nodeCount)) return null;

  const seed = hashSeed(worldSeedOf(input.world), `dyn_forge:${anchor.loc}:${input.eventId}`);
  const theme: DynamicMapTheme = isDynamicMapTheme(input.requestedTheme)
    ? input.requestedTheme
    : pickSeeded(anchor.preferredThemes, seed, 'theme');
  const featureKind = pickDynamicFeatureKind(seed, theme);
  const usedNames = allExistingLocationNames();
  for (const n of findExistingDynamicLocationNames()) usedNames.add(n);

  const ruleDraft = buildRuleDynamicBranchDraft({
    seed,
    zone: anchor.zone,
    anchorName: LOCATIONS[anchor.loc]?.name ?? anchor.loc,
    anchorDir,
    theme,
    nodeCount,
    featureKind,
    usedNames
  });

  if (!isAiEnabled() || !isWorldModuleAiEnabled('dynamic_map')) {
    return { anchor, anchorDir, tier, nodeCount, theme, featureKind, draft: ruleDraft, source: 'rule' };
  }

  try {
    const payload = {
      zone_name: ZONE_NAMES[anchor.zone] ?? anchor.zone,
      anchor_name: LOCATIONS[anchor.loc]?.name ?? anchor.loc,
      anchor_terrain: anchor.terrain,
      anchor_dir: ({ n: '北', s: '南', e: '东', w: '西' } as const)[anchorDir],
      theme,
      theme_label: DYNAMIC_THEME_LABELS[theme],
      node_count: nodeCount,
      feature_kind: featureKind,
      feature_label: DYNAMIC_FEATURE_LABELS[featureKind],
      origin_title: input.originTitle.slice(0, 32),
      origin_hint: input.originNarrative.slice(0, 96),
      existing_names: [...usedNames].slice(0, 48)
    };
    const res = await requestAi({
      kind: 'dynamic_place_forge',
      view: {
        kind: 'dynamic_place_forge',
        ruleText: JSON.stringify(payload),
        loc: anchor.loc
      },
      accounting: { scope: 'shared' },
      budget: { ...aiBudget('light', Math.min(AI_TIMEOUT_MS, 4500), 'off'), maxRetries: 0, maxOutputTokens: 500 }
    });
    let rejectReason = res.ok ? 'validator_reject' : (res.error ?? 'ai_failed');
    const validated = takeStructured({ ...res, json: structuredOfResult(res) }, raw => {
      const checked = inspectDynamicForgePayload(raw, nodeCount, usedNames, {
        poem: ruleDraft.artPoem,
        palette: ruleDraft.artPalette
      });
      if (checked.ok) return checked.draft;
      rejectReason = checked.reason;
      return null;
    });
    if (validated) {
      return { anchor, anchorDir, tier, nodeCount, theme, featureKind, draft: validated, source: 'ai' };
    }
    domainLog('DYNAMIC_PLACE_FORGE_REJECTED', { anchor: anchor.loc, reason: rejectReason });
  } catch (e) {
    domainLog('DYNAMIC_PLACE_FORGE_ERROR', { anchor: anchor.loc, reason: e instanceof Error ? e.message : String(e) });
  }

  return { anchor, anchorDir, tier, nodeCount, theme, featureKind, draft: ruleDraft, source: 'rule' };
}

export type MaterializeDynamicPlaceResult =
  | {
      readonly created: true;
      readonly branch: DynamicMapBranchRecord;
      readonly nodes: DynamicLocationRecord[];
      readonly entryId: string;
      readonly entryName: string;
      readonly deepId: string;
      readonly deepName: string;
      readonly anchorName: string;
      readonly anchorDir: ExitDir;
    }
  | { readonly created: false; readonly reason: string };

/**
 * 仅可在 `BEGIN IMMEDIATE` 事务内调用（零网络 IO）：
 * 重检并发配额/锚点/防重名 → 原子写表 → 点亮触发者认知 → 在 `afterCommit` 挂入内存 LOCATIONS。
 */
export function materializeDynamicPlaceInTx(input: {
  world: WorldState;
  player: Player;
  eventId: string;
  originTitle: string;
  hasChain: boolean;
  magnitude: 'small' | 'medium' | 'large';
  requestedTheme?: string;
  prepared?: PreparedDynamicPlaceForge | null;
  afterCommit: Array<() => void>;
}): MaterializeDynamicPlaceResult {
  if (!isDynamicMapEnabled()) return { created: false, reason: 'disabled' };

  // 幂等保护：同一 originEventId 绝不重复长图
  const existingBranch = findDynamicBranchByOriginEvent(input.eventId);
  if (existingBranch) {
    const existingNodes = findDynamicLocationsByBranch(existingBranch.branchId);
    const entry = existingNodes[0];
    const deep = existingNodes[existingNodes.length - 1];
    if (entry && deep) {
      return {
        created: true,
        branch: existingBranch,
        nodes: existingNodes,
        entryId: entry.locationId,
        entryName: entry.name,
        deepId: deep.locationId,
        deepName: deep.name,
        anchorName: LOCATIONS[existingBranch.anchorLoc]?.name ?? existingBranch.anchorLoc,
        anchorDir: existingBranch.anchorDir
      };
    }
  }

  const zone = zoneOfLocation(input.player.loc);
  if (!zone) return { created: false, reason: 'no_zone' };

  const tunables = worldModuleTunables();
  const usage = countDynamicMapUsage(zone);
  const remainingGlobalBranches = tunables.dynamicMapMaxBranches - usage.totalBranches;
  const remainingGlobalNodes = tunables.dynamicMapMaxNodes - usage.totalNodes;
  const remainingZoneBranches = MAX_BRANCHES_PER_ZONE - usage.zoneBranches;
  const remainingZoneNodes = tunables.dynamicMapMaxPerZoneNodes - usage.zoneNodes;
  if (
    remainingGlobalBranches <= 0
    || remainingGlobalNodes <= 0
    || remainingZoneBranches <= 0
    || remainingZoneNodes <= 0
  ) {
    return { created: false, reason: 'quota_full' };
  }
  if (countPlayerDynamicBranchesOnDay(input.player.id, input.world.day) >= tunables.dynamicMapDailyCapPerPlayer) {
    return { created: false, reason: 'player_daily_cap' };
  }

  const occupied = findOccupiedAnchorLocs();
  let anchor: DynamicAnchorSpec | undefined;
  let anchorDir: ExitDir | undefined;
  let canReusePrepared = false;

  if (
    input.prepared
    && input.prepared.anchor.zone === zone
    && !occupied.has(input.prepared.anchor.loc)
    && LOCATIONS[input.prepared.anchor.loc]
    && !LOCATIONS[input.prepared.anchor.loc]!.exits[input.prepared.anchorDir]
    && locationRefusal(input.player, input.prepared.anchor.loc) === ''
  ) {
    anchor = input.prepared.anchor;
    anchorDir = input.prepared.anchorDir;
    canReusePrepared = true;
  } else {
    const fallback = findCandidateAnchorsNear(input.player, zone, occupied)[0];
    if (!fallback) return { created: false, reason: 'no_free_anchor' };
    anchor = fallback.anchor;
    anchorDir = fallback.dir;
  }

  let { tier, nodeCount } = resolveDynamicMapTier({
    hasChain: input.hasChain,
    magnitude: input.magnitude,
    remainingZoneNodes,
    remainingGlobalNodes
  });
  while (nodeCount > 1 && !branchFitsTravelLimit(anchor.loc, anchorDir, nodeCount)) {
    nodeCount = (nodeCount - 1) as 1 | 2;
    tier = nodeCount === 2 ? 'branch' : 'spot';
  }
  if (!branchFitsTravelLimit(anchor.loc, anchorDir, nodeCount)) {
    return { created: false, reason: 'diameter_limit' };
  }

  const usedNames = allExistingLocationNames();
  for (const n of findExistingDynamicLocationNames()) usedNames.add(n);

  const seed = hashSeed(worldSeedOf(input.world), `dyn_branch:${anchor.loc}:${input.eventId}`);
  const theme: DynamicMapTheme = canReusePrepared && input.prepared
    ? input.prepared.theme
    : isDynamicMapTheme(input.requestedTheme)
      ? input.requestedTheme
      : pickSeeded(anchor.preferredThemes, seed, 'theme');
  const featureKind = canReusePrepared && input.prepared
    ? input.prepared.featureKind
    : pickDynamicFeatureKind(seed, theme);

  let draft: DynamicForgeDraft;
  let source: 'rule' | 'ai';
  if (
    canReusePrepared
    && input.prepared
    && input.prepared.nodeCount === nodeCount
    && input.prepared.draft.nodes.every(n => !usedNames.has(n.name))
  ) {
    draft = input.prepared.draft;
    source = input.prepared.source;
  } else {
    draft = buildRuleDynamicBranchDraft({
      seed,
      zone: anchor.zone,
      anchorName: LOCATIONS[anchor.loc]?.name ?? anchor.loc,
      anchorDir,
      theme,
      nodeCount,
      featureKind,
      usedNames
    });
    source = 'rule';
  }

  const branchId = makeDynamicBranchId(worldSeedOf(input.world), anchor.loc, input.eventId);
  const anchorDanger = dangerOf(anchor.loc);
  const { branch, nodes } = buildDynamicBranchRecords({
    branchId,
    anchor,
    anchorDir,
    anchorDanger,
    tier,
    theme,
    featureKind,
    draft,
    discovererPlayerId: input.player.id,
    discovererName: input.player.name,
    originEventId: input.eventId,
    originTitle: input.originTitle,
    source,
    createdDay: input.world.day,
    createdTick: input.world.tick
  });

  insertDynamicBranchInTx(branch, nodes);

  const entry = nodes[0]!;
  const deep = nodes[nodes.length - 1]!;
  revealDynamicFrontierInTx(input.player, {
    entryId: entry.locationId,
    deepId: input.hasChain ? deep.locationId : undefined,
    anchorLoc: anchor.loc,
    anchorDir,
    cause: 'quest'
  });

  input.afterCommit.push(() => {
    mountDynamicBranchInMemory(branch, nodes);
    maybeScheduleDynamicBranchInkArt(branch.branchId);
    domainLog('DYNAMIC_MAP_GROWN', {
      branchId: branch.branchId,
      zone: branch.zone,
      anchorLoc: branch.anchorLoc,
      anchorDir: branch.anchorDir,
      nodes: nodes.length,
      source: branch.source,
      discoverer: branch.discovererPlayerId
    });
  });

  return {
    created: true,
    branch,
    nodes,
    entryId: entry.locationId,
    entryName: entry.name,
    deepId: deep.locationId,
    deepName: deep.name,
    anchorName: LOCATIONS[anchor.loc]?.name ?? anchor.loc,
    anchorDir
  };
}

/** 复用同区已有未探动态支线：将入口名与锚点入口方向点亮给该玩家。 */
export function revealReusableFrontierInTx(p: Player, branchId: string): { revealed: boolean; entryName?: string; anchorName?: string } {
  const b = dynamicBranchOf(branchId);
  if (!b) return { revealed: false };
  const entry = dynamicNodesOfBranch(branchId)[0];
  if (!entry) return { revealed: false };
  const r1 = revealPlace(p, entry.locationId, 'quest');
  const r2 = revealRoute(p, b.anchorLoc, b.anchorDir, 'quest');
  return {
    revealed: r1 || r2,
    entryName: entry.name,
    anchorName: LOCATIONS[b.anchorLoc]?.name ?? b.anchorLoc
  };
}

/* ================= 快照视图投影（供 runtime.ts 与前端展示） ================= */

export function dynamicMapNodeMetaForSnapshot(locId: string): {
  dynamic?: true;
  branchId?: string;
  branchTitle?: string;
  lore?: string;
  artUrl?: string;
  artSource?: 'svg' | 'ai_image';
  discoverer?: string;
  originTitle?: string;
} {
  if (!isDynamicLocation(locId)) return {};
  const b = dynamicBranchByLocation(locId);
  if (!b) return { dynamic: true };
  return {
    dynamic: true,
    branchId: b.branchId,
    branchTitle: b.title,
    lore: b.lore,
    artUrl: `/api/dynamic-map/art/${b.branchId}`,
    artSource: b.artSource,
    discoverer: b.discovererName,
    originTitle: b.originTitle
  };
}

export interface DynamicPlaceSnapshotView {
  readonly branchId: string;
  readonly branchTitle: string;
  readonly lore: string;
  readonly discovererName: string;
  readonly originTitle: string;
  readonly artUrl: string;
  readonly artPoem: string;
  readonly artPalette: string;
  readonly artSource: 'svg' | 'ai_image';
  readonly canGenerateAiArt: boolean;
}

export function dynamicPlaceViewForPlayer(locId: string): DynamicPlaceSnapshotView | undefined {
  const meta = dynamicLocationMetaOf(locId);
  if (!meta) return undefined;
  const b = dynamicBranchOf(meta.branchId);
  if (!b) return undefined;
  return {
    branchId: b.branchId,
    branchTitle: b.title,
    lore: b.lore,
    discovererName: b.discovererName,
    originTitle: b.originTitle,
    artUrl: `/api/dynamic-map/art/${b.branchId}`,
    artPoem: b.artPoem,
    artPalette: b.artPalette,
    artSource: b.artSource,
    canGenerateAiArt: b.artSource !== 'ai_image' && isDynamicImageGenConfigured()
  };
}

export interface DynamicFeatureSnapshotView {
  readonly locationId: string;
  readonly branchTitle: string;
  readonly lore: string;
  readonly discovererName: string;
  readonly originTitle: string;
  readonly kind: DynamicFeatureKind;
  readonly kindLabel: string;
  readonly name: string;
  readonly desc: string;
  readonly actionLabel: string;
  readonly claimed: boolean;
  readonly worldFirstBy?: string;
  readonly rewardSummary?: string;
}

const FEATURE_ACTION_LABELS: Readonly<Record<DynamicFeatureKind, string>> = Object.freeze({
  spirit_spring: '汲饮古灵泉',
  sealed_cache: '试启残阵遗藏',
  ancient_stele: '静心参悟残碑'
});

export function dynamicFeatureViewForPlayer(p: Player, locId: string): DynamicFeatureSnapshotView | undefined {
  const meta = dynamicLocationMetaOf(locId);
  if (!meta) return undefined;
  const branch = dynamicBranchOf(meta.branchId);
  if (!branch || !meta.featureKind || !meta.featureName || !meta.featureDesc) return undefined;
  const claim = getDynamicFeatureClaim(locId, p.id);
  const first = getDynamicFeatureWorldFirst(locId);
  return {
    locationId: locId,
    branchTitle: branch.title,
    lore: branch.lore,
    discovererName: branch.discovererName,
    originTitle: branch.originTitle,
    kind: meta.featureKind,
    kindLabel: DYNAMIC_FEATURE_LABELS[meta.featureKind],
    name: meta.featureName,
    desc: meta.featureDesc,
    actionLabel: FEATURE_ACTION_LABELS[meta.featureKind],
    claimed: !!claim,
    ...(first ? { worldFirstBy: first.playerName } : {}),
    ...(claim ? { rewardSummary: claim.rewardSummary } : {})
  };
}

/* ================= 阶段三：深处奇物点交互结算（每人限一次幂等 + 首探留痕） ================= */

export interface DynamicFeatureInteractResult {
  readonly ok: boolean;
  readonly error?: string;
  readonly alreadyClaimed?: boolean;
  readonly claimed?: boolean;
  readonly isWorldFirst?: boolean;
  readonly message?: string;
  readonly rewardSummary?: string;
  readonly check?: ReturnType<typeof checkAttr>;
}

export function interactDynamicFeature(playerId: string): DynamicFeatureInteractResult {
  if (!isDynamicMapEnabled()) return { ok: false, error: 'dynamic_map_disabled' };

  return transaction<DynamicFeatureInteractResult>(() => {
    const p = loadPlayerById(playerId);
    if (!p) return { ok: false, error: 'player_not_found' };
    if (p.flags.battle) return { ok: false, error: 'in_battle' };
    const meta = dynamicLocationMetaOf(p.loc);
    if (!meta || !meta.featureKind || !meta.featureName) {
      return { ok: false, error: 'no_feature_here' };
    }
    const branch = dynamicBranchOf(meta.branchId);
    if (!branch) return { ok: false, error: 'branch_missing' };

    const existing = getDynamicFeatureClaim(meta.locationId, p.id);
    if (existing) {
      const hint = meta.featureKind === 'spirit_spring'
        ? `你早年已汲饮过${meta.featureName}的初泉灵气，如今仍可在此静坐闭关，借泉脉余韵微增进境。`
        : `你先前已经探明过${meta.featureName}，此地已无更多遗留可取。`;
      return {
        ok: true,
        alreadyClaimed: true,
        claimed: true,
        message: hint,
        rewardSummary: existing.rewardSummary
      };
    }

    const w = world();
    const tick = w.tick;
    const isFirst = !hasAnyDynamicFeatureClaim(meta.locationId);
    let summary = '';
    let message = '';
    let checkRes: ReturnType<typeof checkAttr> | undefined;

    if (meta.featureKind === 'spirit_spring') {
      p.hp = p.hpMax;
      p.mp = p.mpMax;
      const cultGain = Math.max(12, Math.floor(24 * (1 + Math.min(p.realm, 10) / 10)));
      const grant = grantInTransaction(p, `dyn_feature:${meta.locationId}:${p.id}:spring`, {
        cult: cultGain,
        reason: `秘地奇物「${meta.featureName}」`
      }, tick);
      const gotCult = grant.applied?.cult ?? 0;
      summary = `气血法力回盈${gotCult > 0 ? `，修为 +${gotCult}` : ''}`;
      message = `你俯身引气汲饮${meta.featureName}，清冽灵息游走周身，气血与法力尽数回盈${gotCult > 0 ? `，修为精进 ${gotCult} 点` : ''}。日后在此打坐吐纳亦可得灵泉余韵微助。`;
    } else if (meta.featureKind === 'sealed_cache') {
      const mpCost = Math.min(p.mp, 4);
      p.mp = Math.max(0, p.mp - mpCost);
      const dc = Math.min(18, 10 + meta.danger * 2);
      const seed = `dyn_cache:${meta.locationId}:${p.id}:${tick}:${p.visited[meta.locationId] ?? 0}`;
      checkRes = checkAttr(p, 'sense', dc, seed);
      const passed = checkRes.outcome === 'success' || checkRes.outcome === 'crit_success' || checkRes.outcome === 'partial';
      if (!passed) {
        savePlayer(p);
        appendEventsWithIds(w, [{
          t: 'sys',
          actor: p.id,
          loc: meta.locationId,
          audience: 'self',
          text: `你试着辨识${meta.featureName}上的残阵纹路，灵力耗去少许却未能破开禁制，只得暂缓，待休整后再试。`
        }]);
        return {
          ok: true,
          claimed: false,
          check: checkRes,
          message: `禁制反震，你未能启封${meta.featureName}（灵力耗去 ${mpCost} 点），可休整后再来一试。`
        };
      }
      const pool = itemPool(p);
      const rewardItem = pool.length ? pool[Math.abs(hashSeed(tick, `${p.id}:${meta.locationId}`)) % pool.length]! : '灵芝草';
      const stonesGain = Math.max(8, 10 + meta.danger * 6);
      const grant = grantInTransaction(p, `dyn_feature:${meta.locationId}:${p.id}:cache`, {
        stones: stonesGain,
        items: [{ name: rewardItem, n: 1 }],
        reason: `秘地遗藏「${meta.featureName}」`
      }, tick);
      const bagged = grant.applied?.items?.map(i => `${i.name}×${i.n}`).join('、');
      const pending = grant.pending?.map(i => `${i.itemName}×${i.quantity}（待领）`).join('、');
      const itemPart = [bagged, pending].filter(Boolean).join('、');
      summary = `灵石 +${grant.applied?.stones ?? stonesGain}${itemPart ? `，得 ${itemPart}` : ''}`;
      message = `你顺着残纹化解禁制，启封了${meta.featureName}：${summary}。`;
    } else {
      // ancient_stele
      const cultGain = Math.max(15, Math.floor(30 * (1 + Math.min(p.realm, 10) / 10)));
      const grant = grantInTransaction(p, `dyn_feature:${meta.locationId}:${p.id}:stele`, {
        cult: cultGain,
        reason: `秘地参悟「${meta.featureName}」`
      }, tick);
      const gotCult = grant.applied?.cult ?? 0;
      summary = `参悟残碑${gotCult > 0 ? `，修为 +${gotCult}` : ''}，并记下旧地线索`;
      message = `你在${meta.featureName}前静立半晌，辨出几分前人行气余意${gotCult > 0 ? `（修为 +${gotCult}）` : ''}，并将残碑上隐约指向的前尘线索记入心中。`;
    }

    const inserted = recordDynamicFeatureClaimInTx({
      locationId: meta.locationId,
      playerId: p.id,
      claimedTick: tick,
      isWorldFirst: isFirst,
      rewardSummary: summary
    });
    if (!inserted) {
      return { ok: true, alreadyClaimed: true, claimed: true, message: `你先前已探明过${meta.featureName}。` };
    }

    const factIds = appendEventsWithIds(w, [{
      t: 'epic',
      actor: p.id,
      loc: meta.locationId,
      audience: 'self',
      memo: true,
      text: `${meta.name}·${meta.featureName}：${summary}${isFirst ? '（全服首探）' : ''}。`
    }]).ids;
    const factId = factIds[0] ?? 0;

    if (meta.featureKind === 'ancient_stele') {
      const st = progressOf(p.id, tick);
      st.clues.push({
        title: `${meta.name}·${meta.featureName}`,
        hint: `${meta.name}：${branch.lore.slice(0, 40)}`,
        expiresAt: tick + 90,
        factId
      });
      saveProgress(p.id, tick, st);
    }

    rememberEntry(p.id, {
      id: `dyn_feat_${meta.locationId}_${p.id}`,
      tick,
      day: w.day,
      title: `秘地奇物·${meta.featureName}`,
      body: `于${meta.name}探得${meta.featureName}（${summary}）${isFirst ? '，为全服首探之人' : ''}。`,
      factId,
      eventType: 'discovery',
      playerAge: playerAgeViewOf(p, w.day).ageYears
    });

    savePlayer(p);
    return {
      ok: true,
      claimed: true,
      isWorldFirst: isFirst,
      message,
      rewardSummary: summary,
      ...(checkRes ? { check: checkRes } : {})
    };
  });
}

export function dynamicMapDiagnostics(): {
  enabled: boolean;
  aiEnabled: boolean;
  branches: number;
  locations: number;
  limits: ReturnType<typeof worldModuleTunables>;
} {
  return {
    enabled: isDynamicMapEnabled(),
    aiEnabled: isWorldModuleAiEnabled('dynamic_map'),
    branches: listDynamicBranches().length,
    locations: listDynamicLocations().length,
    limits: worldModuleTunables()
  };
}
