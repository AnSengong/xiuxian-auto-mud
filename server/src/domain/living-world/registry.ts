/** Pure registration checks; movement, occupation and story guards remain with rules. */
import { npcDefOf, staticNpcDef } from '../npc-registry.ts';
import { LOCATIONS, NPCS } from '../world-data.ts';
import type { WorldState } from '../types.ts';
import { LW_PROFILE_VERSION } from './contracts.ts';
import type { LwResult, ReviewedProfile } from './contracts.ts';
import { LW_PROFILES } from './profiles.ts';
import {authenticMentorAutonomy} from '../ch3-mentor-autonomy.ts';

const PROFILE_KEYS = [
  'npcId', 'profileVersion', 'enabled', 'plannerProfileId', 'allowedTriggerKinds',
  'watchedNpcIds', 'allowedActionIds', 'allowedLocationIds', 'dailyPlanningLimit',
  'autonomyCapability'
] as const;
const CONFIG_ID = /^[a-z][a-z0-9_-]{0,63}$/;

/** Refuse accessor properties, symbols, custom prototypes and unexpected fields. */
function dataObject(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return false;
  const own = Reflect.ownKeys(value);
  return own.length === keys.length && own.every(key =>
    typeof key === 'string' && keys.includes(key) &&
    Object.getOwnPropertyDescriptor(value, key)?.get === undefined &&
    Object.getOwnPropertyDescriptor(value, key)?.set === undefined
  );
}

/** Dense plain arrays only; reject extra keys instead of silently discarding them. */
function dataArray(value: unknown): value is unknown[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) return false;
  if (Reflect.ownKeys(value).length !== value.length + 1) return false;
  for (let index = 0; index < value.length; index++) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
    if (!descriptor || !('value' in descriptor)) return false;
  }
  return true;
}

function stringSet(value: unknown, accepts: (id: string) => boolean): value is string[] {
  return dataArray(value) && value.length > 0 &&
    value.every(id => typeof id === 'string' && accepts(id)) &&
    new Set(value).size === value.length;
}

function fixedNpc(id: string): boolean {
  // The existing static lookup indexes a plain object; exclude prototype names first.
  return Object.hasOwn(NPCS, id) && staticNpcDef(id) !== null;
}

function snapshot(profile: ReviewedProfile): ReviewedProfile {
  return Object.freeze({
    ...profile,
    allowedTriggerKinds: Object.freeze([...profile.allowedTriggerKinds]),
    watchedNpcIds: Object.freeze([...profile.watchedNpcIds]),
    allowedActionIds: Object.freeze([...profile.allowedActionIds]),
    allowedLocationIds: Object.freeze([...profile.allowedLocationIds])
  });
}

/** Runtime validation also applies when a JS/config boundary bypasses TS typing. */
export function validateProfiles(profiles: readonly ReviewedProfile[]): LwResult<readonly ReviewedProfile[]> {
  try {
    if (!dataArray(profiles)) return { ok: false, reason: 'profile_invalid' };
    const ids = new Set<string>();
    const validated: ReviewedProfile[] = [];
    for (const raw of profiles as readonly unknown[]) {
      if (!dataObject(raw, PROFILE_KEYS)) return { ok: false, reason: 'profile_invalid' };
      if (typeof raw.npcId !== 'string' || !CONFIG_ID.test(raw.npcId) || ids.has(raw.npcId)) {
        return { ok: false, reason: 'profile_invalid' };
      }
      if (!fixedNpc(raw.npcId)) return { ok: false, reason: 'unknown_npc' };
      if (raw.profileVersion !== LW_PROFILE_VERSION || typeof raw.enabled !== 'boolean' ||
          typeof raw.plannerProfileId !== 'string' || !CONFIG_ID.test(raw.plannerProfileId) ||
          raw.dailyPlanningLimit !== 4 ||
          !stringSet(raw.allowedTriggerKinds, id => id === 'world_daily_fact') ||
          !stringSet(raw.allowedActionIds, id => id === 'move_to') ||
          !stringSet(raw.watchedNpcIds, fixedNpc) ||
          !stringSet(raw.allowedLocationIds, id => Object.hasOwn(LOCATIONS, id))) {
        return { ok: false, reason: 'profile_invalid' };
      }
      const tier = staticNpcDef(raw.npcId)!.tier;
      if (!((['tier2_existing','tier2_mentor_reviewed'].includes(String(raw.autonomyCapability)) && tier === 2) ||
            (raw.autonomyCapability === 'tier1_reviewed' && tier === 1))) {
        return { ok: false, reason: 'profile_invalid' };
      }
      ids.add(raw.npcId);
      validated.push(snapshot(raw as unknown as ReviewedProfile));
    }
    return { ok: true, value: Object.freeze(validated) };
  } catch {
    // A throwing descriptor/proxy cannot turn an untrusted manifest into a capability.
    return { ok: false, reason: 'profile_invalid' };
  }
}

export interface ResolveAutonomyOptions {
  globalEnabled: boolean;
  profiles?: readonly ReviewedProfile[];
  tier1Reviewed?: boolean;
  mentorReviewed?: boolean;
}

/** Only authenticates the manifest and current tier; it never executes an action. */
export function resolveAutonomy(
  world: WorldState, npcId: string, options: ResolveAutonomyOptions
): LwResult<ReviewedProfile> {
  try {
    const optionKeys = Reflect.ownKeys(options);
    if (!optionKeys.includes('globalEnabled') || !dataObject(options, optionKeys.filter(
      (key): key is string => typeof key === 'string'
    )) || optionKeys.some(key => !['globalEnabled', 'profiles', 'tier1Reviewed','mentorReviewed'].includes(String(key))) ||
        typeof options.globalEnabled !== 'boolean' ||
        (options.tier1Reviewed !== undefined && typeof options.tier1Reviewed !== 'boolean') ||
        (options.mentorReviewed !== undefined && typeof options.mentorReviewed !== 'boolean')) {
      return { ok: false, reason: 'profile_invalid' };
    }
    if (!options.globalEnabled) return { ok: false, reason: 'disabled' };
    const manifest = validateProfiles(options.profiles === undefined ? LW_PROFILES : options.profiles);
    if (!manifest.ok) return manifest;
    if (typeof npcId !== 'string') return { ok: false, reason: 'unknown_npc' };
    const profile = manifest.value.find(entry => entry.npcId === npcId);
    if (!profile) return { ok: false, reason: 'unregistered_npc' };
    if (!profile.enabled) return { ok: false, reason: 'disabled' };
    if (!Object.hasOwn(world.npc, npcId) || !world.npc[npcId]) {
      return { ok: false, reason: 'unknown_npc' };
    }
    const npc = npcDefOf(world, npcId);
    if(profile.autonomyCapability==='tier2_mentor_reviewed'&&(options.mentorReviewed!==true||!authenticMentorAutonomy(world,profile)))return {ok:false,reason:'capability_unreviewed'};
    const expectedTier = profile.autonomyCapability === 'tier1_reviewed' ? 1 : 2;
    // An invalid persisted override must not silently fall back to the authored tier.
    const tierOverride: unknown = world.npc[npcId]!.tier;
    if (!npc || npc.tier !== expectedTier ||
        (tierOverride !== undefined && tierOverride !== expectedTier) ||
        (expectedTier === 1 && options.tier1Reviewed !== true)) {
      return { ok: false, reason: 'capability_unreviewed' };
    }
    return { ok: true, value: profile };
  } catch {
    return { ok: false, reason: 'profile_invalid' };
  }
}
