/** C2-97b: reusable birth/activity binding. No spawn loop, quota, AI or membership. */
import type { WorldState } from './types.ts';
import { SECTS } from './data/sects.ts';
import { compileRandomNpcAreas, type RandomNpcArea } from './data/ch2-random-npc.ts';

export interface RandomNpcBinding {
  version: 1; areaKey: string; scope: 'sect'; owner: string;
  birthLocation: string; origin: string; activityLocations: readonly string[];
}
const text = (value: unknown): value is string => typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= 240;
export function parseRandomNpcBinding(raw: unknown): RandomNpcBinding | undefined {
  if (typeof raw === 'string') { try { raw = JSON.parse(raw); } catch { return; } }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
  const value = raw as Record<string, unknown>;
  if (Object.keys(value).some(k => !['version','areaKey','scope','owner','birthLocation','origin','activityLocations'].includes(k)) ||
    value.version !== 1 || value.scope !== 'sect' || !text(value.areaKey) || !text(value.owner) ||
    !text(value.birthLocation) || !text(value.origin) || !Array.isArray(value.activityLocations) ||
    value.activityLocations.length === 0 || value.activityLocations.length > 100 ||
    ![...value.activityLocations].every(text) || new Set(value.activityLocations).size !== value.activityLocations.length ||
    !value.activityLocations.includes(value.birthLocation)) return;
  return Object.freeze({ version: 1, areaKey: value.areaKey, scope: 'sect', owner: value.owner,
    birthLocation: value.birthLocation, origin: value.origin, activityLocations: Object.freeze([...value.activityLocations].sort()) });
}

/** Explicit per-sect configuration supplies closed department lists. Empty config stays disabled. */
export function configuredRandomNpcAreas(): readonly RandomNpcArea[] {
  const sects = Object.values(SECTS);
  const configs = sects.flatMap(cfg => cfg.randomNpcs ? [{ key: `sect:${cfg.id}:ordinary`, scope: 'sect' as const, owner: cfg.id,
    birth: cfg.randomNpcs.birth, activity: cfg.randomNpcs.activity }] : []);
  const result = compileRandomNpcAreas(configs, { sects, regions: [] });
  if (!result.ok) throw Error('random_npc_config_invalid: ' + JSON.stringify(result.issues));
  return result.areas;
}
const locationOwner = (loc: string) => Object.values(SECTS).find(cfg => Object.hasOwn(cfg.locations, loc));

/** null = protected/disabled sect location; undefined = legacy non-sect generation unchanged. */
export function randomNpcBirthBinding(loc: string): RandomNpcBinding | null | undefined {
  const owner = locationOwner(loc);
  if (!owner) return undefined;
  const area = configuredRandomNpcAreas().find(a => a.owner === owner.id && a.birthLocations.includes(loc));
  if (!area) return null;
  return parseRandomNpcBinding({ version: 1, areaKey: area.key, scope: 'sect', owner: owner.id,
    birthLocation: loc, origin: owner.name + '一带', activityLocations: area.activityLocations });
}

/** Shared by wandering and intent validation. Stored bounds intersect current config; never widen old scope.
 * Caller still validates real neighboring exits/route and movement cadence.
 */
export function randomNpcMoveAllowed(world: WorldState, npcId: string, from: string, to: string): boolean {
  const state = world.npc[npcId];
  if (!state) return false;
  if (state.randomNpcBinding !== undefined) {
    const binding = parseRandomNpcBinding(state.randomNpcBinding);
    if (!binding) return false;
    const area = configuredRandomNpcAreas().find(a => a.key === binding.areaKey && a.owner === binding.owner);
    return !!area && binding.activityLocations.includes(from) && binding.activityLocations.includes(to) &&
      area.activityLocations.includes(from) && area.activityLocations.includes(to);
  }
  const fromOwner = locationOwner(from), toOwner = locationOwner(to);
  if (!fromOwner && !toOwner) return true; // Original Chapter 1 movement is byte-for-byte unchanged.
  if (!fromOwner || fromOwner.id !== toOwner?.id) return false;
  const area = configuredRandomNpcAreas().find(a => a.owner === fromOwner.id);
  return !!area && area.activityLocations.includes(from) && area.activityLocations.includes(to);
}
