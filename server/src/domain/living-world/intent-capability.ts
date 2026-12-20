/** A server-owned, opaque permit. No model field can mint execution authority. */
import type { WorldState } from '../types.ts';
import { resolveAutonomy, type ResolveAutonomyOptions } from './registry.ts';
import { isEscorted } from '../escort.ts';
import { npcDutyOf } from '../sect-duty-schedule.ts';
import { isAsleep, headingHome } from '../npc-schedule.ts';
import { stepToward } from '../npc-move.ts';
import { dutyOf } from '../social.ts';

export interface LivingWorldIntentPermit { readonly kind: 'living_world' }
interface Shape { actorId: string; intentType: string; targetLocation?: string }
const permits = new WeakMap<LivingWorldIntentPermit, { shape: string; options: ResolveAutonomyOptions }>();
export function livingWorldActorAvailable(w: WorldState, id: string): boolean {
  return !!w.npc[id] && !w.npc[id]!.departed && !isEscorted(w, id)
    && !npcDutyOf(w, id) && !isAsleep(w, id) && !headingHome(w, id) && dutyOf(w, id).busy < 2;
}
function allowed(w: WorldState, intent: Shape, options: ResolveAutonomyOptions): boolean {
  const auth = resolveAutonomy(w, intent.actorId, options);
  if (!auth.ok || !livingWorldActorAvailable(w, intent.actorId) || intent.intentType !== 'move_to'
    || !intent.targetLocation || !auth.value.allowedLocationIds.includes(intent.targetLocation)) return false;
  const at = w.npc[intent.actorId]!.loc;
  return auth.value.allowedLocationIds.includes(at) && at !== intent.targetLocation
    && stepToward(at, intent.targetLocation)?.dest === intent.targetLocation;
}
export function permitLivingWorldIntent(w: WorldState, intent: Shape,
  options: ResolveAutonomyOptions): LivingWorldIntentPermit | undefined {
  if (!allowed(w, intent, options)) return undefined;
  const permit = Object.freeze({ kind: 'living_world' as const });
  permits.set(permit, { shape: JSON.stringify(intent), options: structuredClone(options) });
  return permit;
}
export function acceptsLivingWorldIntent(w: WorldState, intent: Shape,
  permit: LivingWorldIntentPermit): boolean {
  const saved = permits.get(permit);
  return !!saved && saved.shape === JSON.stringify(intent) && allowed(w, intent, saved.options);
}
/** Only reviewed mentor permits may leave an anchored teaching home. */
export function acceptsMentorAnchoredIntent(w:WorldState,intent:Shape,permit:LivingWorldIntentPermit):boolean {
 const saved=permits.get(permit);if(!saved||!acceptsLivingWorldIntent(w,intent,permit))return false;
 const auth=resolveAutonomy(w,intent.actorId,saved.options);
 return auth.ok&&auth.value.autonomyCapability==='tier2_mentor_reviewed';
}
