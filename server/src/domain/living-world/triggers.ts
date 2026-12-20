/** Pure post-COMMIT filtering. Persistence/visibility/truth ownership stays in Runtime. */
import type { NpcKnowledgeView } from '../types.ts';
import { isKnowledgeExpired } from '../facts.ts';
import { LW_PROFILE_VERSION } from './contracts.ts';
import { authoredPublicFact } from '../event-delivery.ts';
import type { CommittedTrigger, LwResult, LwSnapshot, PlanningRequest, ReviewedProfile } from './contracts.ts';

const CONTEXT_SOURCES = new Set(['world_seed', 'world_daily', 'npc_routine',
  'world_evolution', 'world_vars', 'npc_intent', 'world_incident']);
const posId = (id: number): boolean => Number.isSafeInteger(id) && id > 0;
const tick = (value: number): boolean => Number.isSafeInteger(value) && value >= 0;

function admissibleFact(f: NpcKnowledgeView, s: LwSnapshot): boolean {
  if (!f.origin || f.origin.aboutPlayer !== undefined || !CONTEXT_SOURCES.has(f.origin.source)
    || f.state === 'past' || f.state === 'doubted' || !tick(f.learnedAt) || f.learnedAt > s.worldTick
    || !Number.isFinite(f.confidence) || f.confidence <= 0 || f.confidence > 1
    || !Number.isFinite(f.importance) || f.importance < 0 || f.importance > 1
    || typeof f.perceived !== 'string' || f.perceived.length > 2000) return false;
  if (f.ttl !== undefined && (!Number.isFinite(f.ttl) || f.ttl <= 0
    || isKnowledgeExpired(f, s.worldTick))) return false;
  if (f.ref.kind === 'event' && (!posId(f.ref.id) || !s.validEventIds.includes(f.ref.id))) return false;
  if (f.ref.kind === 'canon' && (!f.ref.id || !s.validCanonIds.includes(f.ref.id))) return false;
  if (f.ref.kind !== 'event' && f.ref.kind !== 'canon') return false;
  if (!['observed', 'heard', 'rumor', 'inferred', 'public'].includes(f.sourceType)) return false;
  if (!['self', 'npc', 'event', 'canon'].includes(f.sourceRef.kind)) return false;
  if (f.sourceEventId !== undefined && (!posId(f.sourceEventId) || !s.validEventIds.includes(f.sourceEventId))) return false;
  if (['observed', 'heard', 'rumor'].includes(f.sourceType) && !posId(f.sourceEventId ?? 0)) return false;
  if (f.sourceRef.kind === 'event' && (!f.sourceRef.id || !s.validEventIds.some(id => String(id) === f.sourceRef.id))) return false;
  if (f.sourceRef.kind === 'canon' && (!f.sourceRef.id || !s.validCanonIds.includes(f.sourceRef.id))) return false;
  if (f.sourceRef.kind === 'npc' && !f.sourceRef.id) return false;
  return true;
}

const factKey = (f: NpcKnowledgeView): string => `${f.ref.kind}:${f.ref.id}:${f.sourceRef.kind}:${f.sourceRef.id ?? ''}`;
const compare = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0;
function copyFact(f: NpcKnowledgeView): NpcKnowledgeView {
  // Closed projection deliberately drops extension fields, heardFrom and private identifiers.
  const ref = f.ref.kind === 'event' ? { kind: 'event' as const, id: f.ref.id }
    : { kind: 'canon' as const, id: f.ref.id };
  return Object.freeze({ ref: Object.freeze(ref), perceived: f.perceived,
    confidence: f.confidence, importance: f.importance, sourceType: f.sourceType,
    sourceRef: Object.freeze({ kind: f.sourceRef.kind, ...(f.sourceRef.id ? { id: f.sourceRef.id } : {}) }),
    ...(f.sourceEventId !== undefined ? { sourceEventId: f.sourceEventId } : {}),
    learnedAt: f.learnedAt, ...(f.ttl !== undefined ? { ttl: f.ttl } : {}),
    origin: Object.freeze({ source: f.origin!.source }), ...(f.state ? { state: f.state } : {}) });
}

export function filterTrigger(trigger: CommittedTrigger, profile: ReviewedProfile,
  snapshot: LwSnapshot): LwResult<PlanningRequest> {
  if (!profile.enabled) return { ok: false, reason: 'disabled' };
  if (profile.profileVersion !== LW_PROFILE_VERSION || !profile.npcId || !profile.plannerProfileId
    || profile.dailyPlanningLimit !== 4) return { ok: false, reason: 'profile_invalid' };
  if (snapshot.npcId !== profile.npcId) return { ok: false, reason: 'unknown_npc' };
  if (!trigger.scope || trigger.scope.kind !== 'shared' || Object.keys(trigger.scope).length !== 1
    || trigger.event.actor !== undefined && trigger.event.actor !== null) return { ok: false, reason: 'scope_denied' };
  if (trigger.committed !== true || !posId(trigger.eventId) || !trigger.rootId || !trigger.worldIdentity
    || !snapshot.validEventIds.includes(trigger.eventId)) return { ok: false, reason: 'event_uncommitted' };
  if (trigger.hop !== 0 || !authoredPublicFact(trigger.event) || trigger.event.t !== 'sys'
    || trigger.event.knowledgeSource !== 'world_daily'
    || !profile.allowedTriggerKinds.includes('world_daily_fact')
    || !trigger.event.npcId || !profile.watchedNpcIds.includes(trigger.event.npcId)) return { ok: false, reason: 'trigger_not_allowed' };
  if (!tick(trigger.worldTick) || !tick(snapshot.worldTick) || trigger.worldTick > snapshot.worldTick
    || snapshot.worldTick - trigger.worldTick > 3 || !snapshot.relevantStateHash
    || !snapshot.actorAt) return { ok: false, reason: 'stale_state' };
  if (!snapshot.available) return { ok: false, reason: 'actor_busy' };

  const facts = snapshot.knownFacts.filter(f => admissibleFact(f, snapshot));
  const rootFact = facts.filter(f => f.ref.kind === 'event' && f.ref.id === trigger.eventId
    && f.origin?.source === 'world_daily' && f.sourceEventId === trigger.eventId)
    .sort((a, b) => b.confidence - a.confidence || compare(factKey(a), factKey(b)))[0];
  if (!rootFact) return { ok: false, reason: 'knowledge_unavailable' };
  if (!profile.allowedActionIds.includes('move_to')) return { ok: false, reason: 'no_legal_action' };
  const seen = new Set<string>();
  const moves = snapshot.allowedMoves.filter(m => {
    if (!m.candidateId || m.targetLocation === snapshot.actorAt
      || !profile.allowedLocationIds.includes(m.targetLocation) || seen.has(m.targetLocation)) return false;
    seen.add(m.targetLocation);
    return true;
  }).sort((a, b) => compare(a.targetLocation, b.targetLocation));
  if (!moves.length) return { ok: false, reason: 'no_legal_action' };
  // Keep the triggering fact even when it ranks below eight other context facts.
  const knownFacts = [rootFact, ...facts.filter(f => f !== rootFact)
    .sort((a, b) => b.importance - a.importance || compare(factKey(a), factKey(b)))].slice(0, 8).map(copyFact);
  const request: PlanningRequest = Object.freeze({ rootId: trigger.rootId, worldIdentity: trigger.worldIdentity,
    requestId: JSON.stringify([trigger.worldIdentity, profile.npcId, trigger.eventId, profile.profileVersion]),
    npcId: profile.npcId, triggerEventId: trigger.eventId, profileVersion: profile.profileVersion,
    basedOnWorldTick: snapshot.worldTick, relevantStateHash: snapshot.relevantStateHash, actorAt: snapshot.actorAt,
    knownFacts: Object.freeze(knownFacts), allowedMoves: Object.freeze(moves.map(m => Object.freeze({
      candidateId: m.candidateId, targetLocation: m.targetLocation }))), scope: Object.freeze({ kind: 'shared' as const }),
    validUntilTick: snapshot.worldTick + 6 });
  return { ok: true, value: request };
}
