import type { LocationDef, NpcDef, ExitDir } from '../types.ts';
import type { SectConfig, SectRole } from './sects.ts';
import { BASE_MAP_PLACEMENTS, DEPARTMENT_MAP_SECTIONS, sectMapPlacements } from './map-groups.ts';
import type { MapPlacement } from './map-groups.ts';
import { validateMapPlacements } from '../map-view.ts';
import { stageFromLegacyRealm } from '../cultivation/stage.ts';

// Saved Qingyun IDs are immutable. Only these authored legacy IDs lack the sect prefix.
const LEGACY_LOCATIONS = new Set('sect_office sect_garden sect_mine sect_training sect_forge sect_pills sect_teaching sect_library sect_archive sect_discipline sect_hall sect_quarters sect_backhill sect_cliff sect_chores sect_canteen sect_arena sect_forbidden'.split(' '));
const LEGACY_NPCS = new Set('fangshouyi yanlao sunboyong liushen shida lutie qianbanliang hesi guxiaoman shenqinghe luyuanzhou yezhiqiu hanzhao duheng wenshuyao guisao qinsu linmu'.split(' '));
const ROLES: readonly SectRole[] = ['officer', 'gardener', 'miner', 'forger', 'pillVendor', 'lecturer', 'librarian'];
const OPPOSITE: Record<ExitDir, ExitDir> = { n: 's', s: 'n', e: 'w', w: 'e' };
const safeId = (id: string) => /^[a-z][a-z0-9_-]{0,95}$/.test(id) && !['constructor', 'prototype', '__proto__'].includes(id);
function requireConfig(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new Error('sect_registration:' + reason);
}
function identity(id: string, key: string, sect: string, kind: 'locations' | 'npcs'): void {
  requireConfig(safeId(id) && id === key, 'invalid_' + kind + '_id:' + sect + ':' + id);
  const legacy = kind === 'locations' ? LEGACY_LOCATIONS : LEGACY_NPCS;
  requireConfig(id.startsWith(sect + '_') || (sect === 'qingyun' && legacy.has(id)), 'unscoped_' + kind + '_id:' + sect + ':' + id);
}

/** Build an unpublished result; collisions never overwrite an earlier sect or the base world.
 * Preserve the historical iteration order (sects first, then base) for seeded world simulation.
 */
export function mergeSectDefinitions<K extends 'locations' | 'npcs'>(
  sects: Readonly<Record<string, SectConfig>>, kind: K,
  base: SectConfig[K] = {} as SectConfig[K],
): SectConfig[K] {
  const result: Record<string, LocationDef | NpcDef> = {};
  for (const [sectId, sect] of Object.entries(sects)) {
    requireConfig(safeId(sectId) && sectId === sect.id, 'invalid_sect_id:' + sectId);
    for (const [id, def] of Object.entries(sect[kind])) {
      identity(id, def.key, sectId, kind);
      requireConfig(!Object.hasOwn(result, id) && !Object.hasOwn(base, id), 'duplicate_' + kind + ':' + id);
      result[id] = def;
    }
  }
  return { ...result, ...base } as SectConfig[K];
}

/** Validate the entire batch before returning cloned entry locations; never edit input exits. */
export function connectSectEntries(sects: Readonly<Record<string, SectConfig>>, locations: Record<string, LocationDef>): Record<string, LocationDef> {
  const result = { ...locations };
  const used = new Set<string>();
  for (const sect of Object.values(sects)) {
    const entry = sect.entry;
    requireConfig(entry && Object.hasOwn(OPPOSITE, entry.dir), 'missing_entry:' + sect.id);
    const from = result[entry.from], office = result[sect.departments.office];
    requireConfig(from && office && entry.from !== office.key, 'invalid_entry:' + sect.id);
    const slot = entry.from + ':' + entry.dir;
    requireConfig(!used.has(slot), 'duplicate_entry:' + slot);
    used.add(slot);
    requireConfig(from.exits[entry.dir] === undefined || from.exits[entry.dir] === office.key, 'occupied_entry:' + slot);
    requireConfig(office.exits[OPPOSITE[entry.dir]] === entry.from, 'missing_return:' + sect.id);
    result[entry.from] = { ...from, exits: { ...from.exits, [entry.dir]: office.key } };
  }
  return result;
}

/** Startup preflight for authored configuration, before any DB/world boot.
 * Persistent dynamic identities and population admission belong to REG-B/CAP, not this check.
 */
export function validateSectRegistry(sects: Readonly<Record<string, SectConfig>>, locations: Record<string, LocationDef>, npcs: Record<string, NpcDef>, basePlacements: readonly MapPlacement[] = BASE_MAP_PLACEMENTS): void {
  // Check cross-sect namespace ownership even when the caller already constructed an overlay.
  mergeSectDefinitions(sects, 'locations'); mergeSectDefinitions(sects, 'npcs');
  const placements = [...basePlacements];
  const reservedMentors = new Set<string>();
  for (const sect of Object.values(sects)) {
    const ownNpc = (id: string) => Object.hasOwn(sect.npcs, id);
    const department = (key: string) => Object.hasOwn(sect.departments, key) && Object.hasOwn(sect.locations, sect.departments[key as keyof SectConfig['departments']]);
    requireConfig(sect.name?.trim(), 'missing_name:' + sect.id);
    requireConfig(sect.admission?.questLine?.trim() && Number.isSafeInteger(sect.admission.minStage) && sect.admission.minStage >= 0 && stageFromLegacyRealm(sect.admission.minRealm), 'invalid_admission:' + sect.id);
    requireConfig(Object.keys(sect.departments).length === Object.keys(DEPARTMENT_MAP_SECTIONS).length && Object.keys(DEPARTMENT_MAP_SECTIONS).every(department), 'invalid_departments:' + sect.id);
    requireConfig(new Set(Object.values(sect.departments)).size === Object.keys(DEPARTMENT_MAP_SECTIONS).length, 'duplicate_department:' + sect.id);
    requireConfig(Object.keys(sect.roles).length === ROLES.length && ROLES.every(r => ownNpc(sect.roles[r]) && sect.npcs[sect.roles[r]]!.tier === 1), 'invalid_roles:' + sect.id);
    for (const [id, def] of Object.entries(sect.locations)) {
      requireConfig(locations[id] && locations[id]!.key === id, 'missing_location:' + id);
      for (const [dir, to] of Object.entries(def.exits)) requireConfig(Object.hasOwn(OPPOSITE, dir) && Object.hasOwn(locations, to), 'invalid_exit:' + id + ':' + dir);
      for (const npc of def.npcs) requireConfig(Object.hasOwn(npcs, npc), 'missing_location_npc:' + id + ':' + npc);
    }
    for (const [id, def] of Object.entries(sect.npcs)) {
      requireConfig(npcs[id] && npcs[id]!.key === id, 'missing_npc:' + id);
      requireConfig(Object.hasOwn(sect.locations, def.loc) && (!def.home || Object.hasOwn(sect.locations, def.home)), 'invalid_npc_home:' + id);
    }
    for (const peer of sect.peers ?? []) requireConfig(ownNpc(peer.npcId) && [peer.day, peer.evening, peer.home].every(department), 'invalid_peer:' + peer.npcId);
    for (const cast of sect.publicCast ?? []) requireConfig(ownNpc(cast.npcId) && department(cast.department), 'invalid_cast:' + cast.npcId);
    for (const foe of sect.arena?.foes ?? []) requireConfig(ownNpc(foe.npcId), 'invalid_arena:' + foe.npcId);
    for (const id of Object.values(sect.wishline ?? {})) requireConfig(ownNpc(id), 'invalid_wishline:' + id);
    for (const errand of sect.errands ?? []) requireConfig(ownNpc(errand.npcId) && errand.talk.every(r => ROLES.includes(r)) && errand.meet.every(department) && (errand.talkNpcs ?? []).every(ownNpc), 'invalid_errand:' + errand.npcId);
    for (const mentor of sect.mentors?.members ?? []) {
      identity(mentor.npcId, mentor.npcId, sect.id, 'npcs');
      requireConfig(department(mentor.department) && !reservedMentors.has(mentor.npcId) && !Object.hasOwn(npcs, mentor.npcId), 'mentor_id_collision:' + mentor.npcId);
      reservedMentors.add(mentor.npcId);
    }
    const zone = sect.mapZone ?? basePlacements.find(p => p.locationId === sect.entry?.from)?.zone;
    requireConfig(zone, 'missing_map_zone:' + sect.id);
    placements.push(...sectMapPlacements(sect, zone));
  }
  connectSectEntries(sects, locations);
  validateMapPlacements(locations, placements);
}
