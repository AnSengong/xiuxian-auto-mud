/**
 * 阶段六：动态地图持久化仓储（dynamic_map_branches / dynamic_locations / dynamic_location_claims）。
 */
import { getDb } from '../driver.ts';
import type { ExitDir } from '../../domain/types.ts';
import type { MapZone } from '../../domain/data/map-groups.ts';
import type {
  DynamicFeatureKind,
  DynamicLocationRecord,
  DynamicMapBranchRecord,
  DynamicMapTheme,
  DynamicMapTier
} from '../../domain/dynamic-map-registry.ts';

function toStr(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}

function toInt(v: unknown, fallback = 0): number {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

function rowToBranch(r: Record<string, unknown>): DynamicMapBranchRecord {
  return {
    branchId: toStr(r['branch_id']),
    zone: toStr(r['zone']) as MapZone,
    anchorLoc: toStr(r['anchor_loc']),
    anchorDir: toStr(r['anchor_dir']) as ExitDir,
    tier: toStr(r['tier']) as DynamicMapTier,
    theme: toStr(r['theme']) as DynamicMapTheme,
    title: toStr(r['title']),
    lore: toStr(r['lore']),
    discoveryReceipt: toStr(r['discovery_receipt']),
    discovererPlayerId: toStr(r['discoverer_player_id']),
    discovererName: toStr(r['discoverer_name']),
    originEventId: toStr(r['origin_event_id']),
    originTitle: toStr(r['origin_title']),
    source: toStr(r['source'], 'rule') === 'ai' ? 'ai' : 'rule',
    artPoem: toStr(r['art_poem'], ''),
    artPalette: toStr(r['art_palette'], 'mist_jade'),
    artFile: typeof r['art_file'] === 'string' && r['art_file'] ? (r['art_file'] as string) : null,
    artSource: toStr(r['art_source'], 'svg') === 'ai_image' ? 'ai_image' : 'svg',
    createdDay: toInt(r['created_day'], 1),
    createdTick: toInt(r['created_tick'], 0)
  };
}

function rowToLocation(r: Record<string, unknown>): DynamicLocationRecord {
  let exits: Partial<Record<ExitDir, string>> = {};
  try {
    const parsed = JSON.parse(toStr(r['exits_json'], '{}')) as Record<string, unknown>;
    for (const d of ['n', 's', 'e', 'w'] as const) {
      if (typeof parsed[d] === 'string' && parsed[d]) exits[d] = parsed[d] as string;
    }
  } catch {
    exits = {};
  }
  const fk = r['feature_kind'];
  return {
    locationId: toStr(r['location_id']),
    branchId: toStr(r['branch_id']),
    depth: toInt(r['depth'], 0),
    name: toStr(r['name']),
    tag: (toStr(r['tag'], '野') as '野' | '山' | '界'),
    desc: toStr(r['desc']),
    exits,
    zone: toStr(r['zone']) as MapZone,
    danger: toInt(r['danger'], 1),
    inheritGateLoc: toStr(r['inherit_gate_loc']),
    ecologyAnchor: toStr(r['ecology_anchor']),
    featureKind: typeof fk === 'string' && fk ? (fk as DynamicFeatureKind) : null,
    featureName: typeof r['feature_name'] === 'string' ? (r['feature_name'] as string) : null,
    featureDesc: typeof r['feature_desc'] === 'string' ? (r['feature_desc'] as string) : null,
    createdTick: toInt(r['created_tick'], 0)
  };
}

export function loadAllDynamicMapBranches(): DynamicMapBranchRecord[] {
  const rows = getDb()
    .prepare('SELECT * FROM dynamic_map_branches ORDER BY created_tick ASC, branch_id ASC')
    .all() as Record<string, unknown>[];
  return rows.map(rowToBranch);
}

export function loadAllDynamicLocations(): DynamicLocationRecord[] {
  const rows = getDb()
    .prepare('SELECT * FROM dynamic_locations ORDER BY created_tick ASC, branch_id ASC, depth ASC')
    .all() as Record<string, unknown>[];
  return rows.map(rowToLocation);
}

export function countDynamicMapUsage(zone?: string): {
  totalBranches: number;
  totalNodes: number;
  zoneBranches: number;
  zoneNodes: number;
} {
  const db = getDb();
  const tb = toInt((db.prepare('SELECT COUNT(*) AS c FROM dynamic_map_branches').get() as { c?: unknown })?.c);
  const tn = toInt((db.prepare('SELECT COUNT(*) AS c FROM dynamic_locations').get() as { c?: unknown })?.c);
  if (!zone) return { totalBranches: tb, totalNodes: tn, zoneBranches: 0, zoneNodes: 0 };
  const zb = toInt((db.prepare('SELECT COUNT(*) AS c FROM dynamic_map_branches WHERE zone = ?').get(zone) as { c?: unknown })?.c);
  const zn = toInt((db.prepare('SELECT COUNT(*) AS c FROM dynamic_locations WHERE zone = ?').get(zone) as { c?: unknown })?.c);
  return { totalBranches: tb, totalNodes: tn, zoneBranches: zb, zoneNodes: zn };
}

export function countPlayerDynamicBranchesOnDay(playerId: string, day: number): number {
  const row = getDb()
    .prepare('SELECT COUNT(*) AS c FROM dynamic_map_branches WHERE discoverer_player_id = ? AND created_day = ?')
    .get(playerId, day) as { c?: unknown } | undefined;
  return toInt(row?.c);
}

export function findOccupiedAnchorLocs(): Set<string> {
  const rows = getDb()
    .prepare('SELECT anchor_loc FROM dynamic_map_branches')
    .all() as Array<{ anchor_loc?: unknown }>;
  return new Set(rows.map(r => toStr(r.anchor_loc)).filter(Boolean));
}

export function findExistingDynamicLocationNames(): Set<string> {
  const rows = getDb()
    .prepare('SELECT name FROM dynamic_locations')
    .all() as Array<{ name?: unknown }>;
  return new Set(rows.map(r => toStr(r.name)).filter(Boolean));
}

export function findDynamicBranchByOriginEvent(originEventId: string): DynamicMapBranchRecord | null {
  const row = getDb()
    .prepare('SELECT * FROM dynamic_map_branches WHERE origin_event_id = ?')
    .get(originEventId) as Record<string, unknown> | undefined;
  return row ? rowToBranch(row) : null;
}

export function findDynamicLocationsByBranch(branchId: string): DynamicLocationRecord[] {
  const rows = getDb()
    .prepare('SELECT * FROM dynamic_locations WHERE branch_id = ? ORDER BY depth ASC')
    .all(branchId) as Record<string, unknown>[];
  return rows.map(rowToLocation);
}

/** 关闭动态长图开关时，为滞留在失效动态地点的玩家查询其安全回退锚点。 */
export function findAnchorFallbackForLocation(locationId: string): string | null {
  try {
    const row = getDb()
      .prepare('SELECT ecology_anchor FROM dynamic_locations WHERE location_id = ?')
      .get(locationId) as { ecology_anchor?: unknown } | undefined;
    return typeof row?.ecology_anchor === 'string' && row.ecology_anchor ? row.ecology_anchor : null;
  } catch {
    return null;
  }
}

/** 仅可在已有事务内调用：原子写入支线与全部节点。 */
export function insertDynamicBranchInTx(
  branch: DynamicMapBranchRecord,
  nodes: readonly DynamicLocationRecord[]
): void {
  const db = getDb();
  db.prepare(`
    INSERT INTO dynamic_map_branches (
      branch_id, zone, anchor_loc, anchor_dir, tier, theme, title, lore,
      discovery_receipt, discoverer_player_id, discoverer_name,
      origin_event_id, origin_title, source, art_poem, art_palette, art_file, art_source,
      created_day, created_tick
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    branch.branchId, branch.zone, branch.anchorLoc, branch.anchorDir, branch.tier,
    branch.theme, branch.title, branch.lore, branch.discoveryReceipt,
    branch.discovererPlayerId, branch.discovererName, branch.originEventId,
    branch.originTitle, branch.source, branch.artPoem, branch.artPalette, branch.artFile, branch.artSource,
    branch.createdDay, branch.createdTick
  );

  const stmt = db.prepare(`
    INSERT INTO dynamic_locations (
      location_id, branch_id, depth, name, tag, desc, exits_json,
      zone, danger, inherit_gate_loc, ecology_anchor,
      feature_kind, feature_name, feature_desc, created_tick
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const n of nodes) {
    stmt.run(
      n.locationId, n.branchId, n.depth, n.name, n.tag, n.desc, JSON.stringify(n.exits),
      n.zone, n.danger, n.inheritGateLoc, n.ecologyAnchor,
      n.featureKind, n.featureName, n.featureDesc, n.createdTick
    );
  }
}

export interface DynamicFeatureClaimRecord {
  readonly locationId: string;
  readonly playerId: string;
  readonly claimedTick: number;
  readonly isWorldFirst: boolean;
  readonly rewardSummary: string;
}

export function getDynamicFeatureClaim(locationId: string, playerId: string): DynamicFeatureClaimRecord | null {
  const row = getDb()
    .prepare('SELECT * FROM dynamic_location_claims WHERE location_id = ? AND player_id = ?')
    .get(locationId, playerId) as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    locationId: toStr(row['location_id']),
    playerId: toStr(row['player_id']),
    claimedTick: toInt(row['claimed_tick']),
    isWorldFirst: toInt(row['is_world_first']) === 1,
    rewardSummary: toStr(row['reward_summary'])
  };
}

export function getDynamicFeatureWorldFirst(locationId: string): { playerId: string; playerName: string } | null {
  const row = getDb()
    .prepare(`
      SELECT c.player_id, p.name AS player_name
      FROM dynamic_location_claims c
      LEFT JOIN players p ON p.id = c.player_id
      WHERE c.location_id = ? AND c.is_world_first = 1
      LIMIT 1
    `)
    .get(locationId) as { player_id?: unknown; player_name?: unknown } | undefined;
  if (!row || typeof row.player_id !== 'string') return null;
  return {
    playerId: row.player_id,
    playerName: typeof row.player_name === 'string' && row.player_name ? row.player_name : '无名道友'
  };
}

export function hasAnyDynamicFeatureClaim(locationId: string): boolean {
  const row = getDb()
    .prepare('SELECT 1 AS ok FROM dynamic_location_claims WHERE location_id = ? LIMIT 1')
    .get(locationId) as { ok?: unknown } | undefined;
  return !!row?.ok;
}

/** 在事务内幂等写入奇物点领取记录；已领过返回 false。 */
export function recordDynamicFeatureClaimInTx(input: {
  locationId: string;
  playerId: string;
  claimedTick: number;
  isWorldFirst: boolean;
  rewardSummary: string;
}): boolean {
  const res = getDb().prepare(`
    INSERT OR IGNORE INTO dynamic_location_claims (
      location_id, player_id, claimed_tick, is_world_first, reward_summary
    ) VALUES (?, ?, ?, ?, ?)
  `).run(
    input.locationId,
    input.playerId,
    input.claimedTick,
    input.isWorldFirst ? 1 : 0,
    input.rewardSummary
  );
  return res.changes > 0;
}

export function updateDynamicBranchArt(
  branchId: string,
  artFile: string | null,
  artSource: 'svg' | 'ai_image'
): boolean {
  const res = getDb()
    .prepare('UPDATE dynamic_map_branches SET art_file = ?, art_source = ? WHERE branch_id = ?')
    .run(artFile, artSource, branchId);
  return Number(res.changes) > 0;
}

/** 仅在 resetWorld 时清理全部动态地图数据（与 pair_memory / self_facts 同步重置）。 */
export function clearAllDynamicMapData(): { branches: number; locations: number; claims: number } {
  const db = getDb();
  const claims = Number(db.prepare('DELETE FROM dynamic_location_claims').run().changes);
  const locations = Number(db.prepare('DELETE FROM dynamic_locations').run().changes);
  const branches = Number(db.prepare('DELETE FROM dynamic_map_branches').run().changes);
  return { branches, locations, claims };
}
