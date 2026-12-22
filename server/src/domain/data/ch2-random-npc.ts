/** C2-97a: pure birthplace/activity-area contract; never spawns or changes an NPC.
 * The caller supplies sect/region configurations and explicit profiles. No active
 * profile, frequency, population, rank, realm, service, AI or identity is granted.
 * C2-97b must preserve this resolved scope when an existing transient is promoted.
 */
import type { SectConfig } from './sects.ts';
import type { LocationDef } from '../types.ts';

/** Ordinary population scope, NOT player entry rules or an NPC permission grant.
 * Deliberately excludes inner rooms, disciplinary/backhill/cliff scenes and the
 * forbidden interior. Some excluded scenes are accessible to players: this list
 * must not be used to replace locationRefusal or any service/sect-membership check.
 */
export const ORDINARY_RANDOM_NPC_DEPARTMENTS = Object.freeze([
  'office', 'garden', 'mine', 'training', 'forge', 'pills', 'teaching',
  'library', 'chores', 'canteen', 'arena'
] as const);
export type OrdinaryRandomNpcDepartment = typeof ORDINARY_RANDOM_NPC_DEPARTMENTS[number];
export type RandomNpcScope = 'sect' | 'region';
export type RandomNpcSectSource = Pick<SectConfig, 'id' | 'departments' | 'locations'>;
export interface RandomNpcRegionSource {
  readonly id: string;
  readonly locations: Readonly<Record<string, LocationDef>>;
}
export interface RandomNpcSources {
  readonly sects: readonly RandomNpcSectSource[];
  readonly regions: readonly RandomNpcRegionSource[];
}
export type RandomNpcAreaConfig = {
  readonly key: string;
  readonly scope: RandomNpcScope;
  readonly owner: string;
  /** Sect: department roles; region: location keys. Both are explicit closed lists. */
  readonly birth: readonly string[];
  readonly activity: readonly string[];
};
export interface RandomNpcArea {
  readonly key: string;
  readonly scope: RandomNpcScope;
  readonly owner: string;
  readonly birthLocations: readonly string[];
  readonly activityLocations: readonly string[];
}
export interface RandomNpcConfigIssue { readonly key: string; readonly reason: string }
export interface RandomNpcAreaCompilation {
  readonly ok: boolean;
  readonly areas: readonly RandomNpcArea[];
  readonly issues: readonly RandomNpcConfigIssue[];
}

const ordinary = new Set<string>(ORDINARY_RANDOM_NPC_DEPARTMENTS);
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0 && v.trim() === v;
const uniqueList = (v: unknown): v is string[] => Array.isArray(v) && v.length > 0 && v.every(text) && new Set(v).size === v.length;
const sorted = (items: readonly string[]) => Object.freeze([...new Set(items)].sort());
const sourceKey = (scope: RandomNpcScope, id: string) => `${scope}:${id}`;

/** Reject the whole configuration on any error: no silently partial population.
 * A region cannot contain a sect's location, and distinct owners cannot alias a
 * location. Existing APIs retain their own permissions; this contract only answers
 * which places a rule-owned random-population profile may occupy.
 */
export function compileRandomNpcAreas(configs: unknown, sources: RandomNpcSources): RandomNpcAreaCompilation {
  const issues: RandomNpcConfigIssue[] = [];
  const areas: RandomNpcArea[] = [];
  const issue = (key: string, reason: string) => issues.push(Object.freeze({ key, reason }));
  const sourceMap = new Map<string, { scope: RandomNpcScope; source: Record<string, unknown> }>();
  const locationOwners = new Map<string, string>();
  if (!record(sources) || !Array.isArray(sources.sects) || !Array.isArray(sources.regions)) {
    return { ok: false, areas: [], issues: [{ key: 'sources', reason: 'invalid_sources' }] };
  }
  for (const scope of ['sect', 'region'] as const) {
    for (const raw of scope === 'sect' ? sources.sects : sources.regions) {
      if (!record(raw) || !text(raw.id) || !record(raw.locations) || (scope === 'sect' && !record(raw.departments))) {
        issue('sources', 'invalid_source'); continue;
      }
      const id = sourceKey(scope, raw.id);
      if (sourceMap.has(id)) { issue(id, 'duplicate_source'); continue; }
      sourceMap.set(id, { scope, source: raw });
      for (const [key, loc] of Object.entries(raw.locations)) {
        if (!text(key) || !record(loc) || loc.key !== key || !record(loc.exits)) issue(id, 'invalid_location');
        const owner = locationOwners.get(key);
        if (owner && owner !== id) issue(id, 'location_owner_collision');
        locationOwners.set(key, id);
      }
      if (scope === 'sect') {
        const seen = new Map<string, string>();
        for (const [department, loc] of Object.entries(raw.departments as Record<string, unknown>)) {
          if (!text(loc) || !Object.hasOwn(raw.locations, loc)) { issue(id, 'invalid_department_location'); continue; }
          const previous = seen.get(loc);
          // Two ordinary departments may share a building. An excluded scene may
          // not be relabeled by an ordinary role to bypass the profile boundary.
          if (previous && (!ordinary.has(previous) || !ordinary.has(department))) issue(id, 'restricted_department_location_alias');
          seen.set(loc, department);
        }
      }
    }
  }
  if (!Array.isArray(configs)) issue('profiles', 'invalid_profiles');
  const keys = new Set<string>();
  for (const raw of Array.isArray(configs) ? configs : []) {
    const key = record(raw) && text(raw.key) ? raw.key : 'profiles';
    if (!record(raw) || !text(raw.key) || !text(raw.owner) || (raw.scope !== 'sect' && raw.scope !== 'region')) {
      issue(key, 'invalid_profile'); continue;
    }
    // Closed shape prevents smuggling permissions, NPC ids, tiers or AI capabilities.
    if (Object.keys(raw).some(k => !['key', 'scope', 'owner', 'birth', 'activity'].includes(k))) {
      issue(key, 'unknown_profile_field'); continue;
    }
    if (keys.has(raw.key)) { issue(key, 'duplicate_profile'); continue; }
    keys.add(raw.key);
    if (!uniqueList(raw.birth) || !uniqueList(raw.activity)) { issue(key, 'invalid_area_list'); continue; }
    const scope = raw.scope as RandomNpcScope;
    const binding = sourceMap.get(sourceKey(scope, raw.owner));
    if (!binding) { issue(key, 'unknown_owner'); continue; }
    const locations = binding.source.locations as Record<string, unknown>;
    const resolve = (refs: readonly string[]): string[] | null => {
      const result: string[] = [];
      for (const ref of refs) {
        if (scope === 'sect' && !ordinary.has(ref)) { issue(key, 'restricted_department'); return null; }
        const departments = binding.source.departments as Record<string, unknown> | undefined;
        const loc = scope === 'sect' ? departments?.[ref] : ref;
        if (!text(loc) || !Object.hasOwn(locations, loc) || locationOwners.get(loc) !== sourceKey(scope, raw.owner as string)) {
          issue(key, 'location_outside_owner'); return null;
        }
        result.push(loc);
      }
      return result;
    };
    const birth = resolve(raw.birth), activity = resolve(raw.activity);
    if (!birth || !activity) continue;
    if (birth.some(loc => !activity.includes(loc))) { issue(key, 'birth_outside_activity'); continue; }
    areas.push(Object.freeze({ key: raw.key, scope, owner: raw.owner, birthLocations: sorted(birth), activityLocations: sorted(activity) }));
  }
  return Object.freeze({ ok: issues.length === 0, areas: Object.freeze(issues.length ? [] : areas.sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0)), issues: Object.freeze(issues) });
}

/** Scope-only predicate, not an action, route planner, or permission assertion. */
export function randomNpcLocationAllowed(area: RandomNpcArea, loc: string): boolean {
  return area.activityLocations.includes(loc);
}

/** Filter actual neighboring destinations without inventing teleportation or exits.
 * A caller still checks its own authoritative map/permissions before moving.
 */
export function randomNpcActivityDestinations(area: RandomNpcArea, from: string, locations: Readonly<Record<string, LocationDef>>): readonly string[] {
  if (!randomNpcLocationAllowed(area, from) || !Object.hasOwn(locations, from)) return [];
  const candidates = Object.values(locations[from]!.exits).filter((loc): loc is string => typeof loc === 'string' && Object.hasOwn(locations, loc) && randomNpcLocationAllowed(area, loc));
  return sorted([...new Set(candidates)]);
}
