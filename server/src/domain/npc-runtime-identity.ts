/** C2-09e: rule-owned current identity. Immutable birth identity stays in npc-identity.
 * New systems use this writer; readers keep using npc-registry. No IO or permissions.
 */
import type { WorldState } from './types.ts';
import { markNpcChanged } from './persistence-change.ts';

export interface NpcRuntimeIdentityPatch {
  currentOccupation?: string | null;
  currentFaction?: string | null;
  currentGoals?: readonly string[] | null;
}
export function validRuntimeIdentityText(value: unknown): value is string {
  return typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= 120;
}
export function parseCurrentGoals(value: unknown): string[] | undefined {
  if (typeof value === 'string') { try { value = JSON.parse(value); } catch { return; } }
  if (!Array.isArray(value) || value.length > 16 || ![...value].every(v => typeof v === 'string' && v.length > 0 && v.length <= 120)) return;
  return [...value];
}
/** Validate the entire patch before any mutation. Null clears an override and restores birth fallback. */
export function updateNpcRuntimeIdentity(world: WorldState, npcId: string, patch: NpcRuntimeIdentityPatch): boolean {
  const state = world.npc[npcId];
  if (!state || state.departed || !patch || typeof patch !== 'object' || Array.isArray(patch) ||
    Object.keys(patch).some(k => !['currentOccupation','currentFaction','currentGoals'].includes(k))) return false;
  for (const key of ['currentOccupation','currentFaction'] as const) {
    if (Object.hasOwn(patch, key) && patch[key] !== null && !validRuntimeIdentityText(patch[key])) return false;
  }
  if (Object.hasOwn(patch, 'currentGoals') && patch.currentGoals !== null && !parseCurrentGoals(patch.currentGoals)) return false;
  let changed = false;
  for (const key of ['currentOccupation','currentFaction','currentGoals'] as const) {
    if (!Object.hasOwn(patch, key)) continue;
    const value = patch[key];
    if (value === null) { if (Object.hasOwn(state, key)) { delete state[key]; changed = true; } }
    else if (key === 'currentGoals') {
      const goals = parseCurrentGoals(value)!;
      if (JSON.stringify(state.currentGoals) !== JSON.stringify(goals)) { state.currentGoals = goals; changed = true; }
    } else if (state[key] !== value) { state[key] = value as string; changed = true; }
  }
  if (changed) markNpcChanged(world, npcId);
  return true;
}
