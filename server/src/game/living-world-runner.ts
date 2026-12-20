/** Post-COMMIT orchestration. Model completion only prepares the existing IntentQueue. */
import { createHash } from 'node:crypto';
import { socialExchangeActors,prepareSocialMovement,SOCIAL_ZHAO,type SocialSources,type SocialMovementOutcome } from '../domain/living-world/social-exchange.ts';
import {activeMentorLife} from '../domain/ch3-mentor-autonomy.ts';
import {personalityOf} from '../domain/npc-identity.ts';
import {npcHasActiveSocialSession} from '../domain/social.ts';
import {mentorPlannerState,mentorReviewedProfiles,planningContext} from './ch3-mentor-life-integration.ts';
import {mentorPairs,planMentorLife} from '../domain/ch3-mentor-life.ts';
import type { GameEvent, WorldState } from '../domain/types.ts';
import type { PlanningRequest, RulePolicy, ReviewedProfile, LwResult, LwError } from '../domain/living-world/contracts.ts';
import { LW_PROFILES } from '../domain/living-world/profiles.ts';
import { resolveAutonomy, validateProfiles, type ResolveAutonomyOptions } from '../domain/living-world/registry.ts';
import { filterTrigger } from '../domain/living-world/triggers.ts';
import { planRuleFirst } from '../domain/living-world/planner.ts';
import { livingWorldActorAvailable, permitLivingWorldIntent, type LivingWorldIntentPermit } from '../domain/living-world/intent-capability.ts';
import { knowledgeVisibleTo, evaluateFact, factVisibilityOf, isKnowledgeExpired } from '../domain/facts.ts';
import { npcDefOf } from '../domain/npc-registry.ts';
import { stepToward } from '../domain/npc-move.ts';
import { asNpcIntent, factKeyOf, validateNpcIntent, type NpcIntent, type NpcIntentBatchResult } from '../domain/npc-intent.ts';
import { enqueueIntent, type IntentQueue } from './intent-queue.ts';
import { ruleEventRow,publicFactRow } from '../db/repositories/event-repo.ts';
import { authoredPublicFact } from '../domain/event-delivery.ts';
import { claimLivingWorldAttempt, livingWorldIdentity, markLivingWorldAttempt } from '../db/repositories/living-world-repo.ts';
import { admitLivingWorldAi, prepareLivingWorldAi, invokeLivingWorldAi, settleLivingWorldAi, type LivingWorldAiGrant, type AiRequest } from './ai-gateway.ts';

export interface LivingWorldConfiguration {
  enabled: boolean;
  profiles?: readonly ReviewedProfile[];
  tier1Reviewed?: boolean;
  mentorReviewed?: boolean;
  /** Server rule strategy, never a model/client callback. Undefined uses root event location. */
  rulePolicy?: RulePolicy;
  /** Optional independent owner permission; rechecked before claim, dispatch and execution. */
  planningGuard?: import('../domain/living-world/contracts.ts').LwPlanningGuard;
}
interface Pending { request: PlanningRequest; intent: NpcIntent; permit: LivingWorldIntentPermit }
/** Reuse this existing Intent producer boundary for the rule-only exchange proposal. */
export function prepareSocialMovementIntent(w:WorldState,sources:SocialSources,conflicts:readonly NpcIntent[]){
  const proposal=prepareSocialMovement(w,sources,conflicts);
  if(!proposal)return null;
  const intent=asNpcIntent({seq:w.tick,actorId:SOCIAL_ZHAO,intentType:'move_to',targetLocation:proposal.targetLocation,
    reason:'npc_social_exchange',basedOnWorldTick:proposal.basedOnTick,validUntilTick:w.tick+1,confidence:1,
    basedOnFacts:[`event:${proposal.rootId}`],prerequisite:{actorAt:proposal.actorAt}});
  if(!intent)return null;
  const profiles=LW_PROFILES.filter(p=>p.npcId===SOCIAL_ZHAO).map(p=>({...p,enabled:true}));
  const permit=permitLivingWorldIntent(w,intent,{globalEnabled:true,tier1Reviewed:true,profiles});
  return permit?{intent,permit}:null;
}
export function socialMovementOutcome(applied:NpcIntentBatchResult):SocialMovementOutcome|null{
  const own=applied.outcomes.find(o=>o.intent?.reason==='npc_social_exchange');
  return own?{ok:own.ok,reason:own.reason,...(own.movedId?{movedId:own.movedId}:{})}:null;
}
const keyOf = (i: NpcIntent): string => `${i.actorId}:${i.seq}`;
const hash = (s: string): string => createHash('sha256').update(s).digest('hex');
const invalidPermit: LivingWorldIntentPermit = Object.freeze({ kind: 'living_world' });
function mentorRelations(w:WorldState,id:string){
 if(!activeMentorLife(w,id))return [];
 return mentorPairs(Object.values(w.mentorLife!.profiles)).filter(pair=>pair.a===id||pair.b===id).map(pair=>{
  const other=pair.a===id?pair.b:pair.a;return {other,stance:pair.stance,topic:pair.topic,...(w.npc[id]!.ties?.[other]?{actualTie:w.npc[id]!.ties![other]}:{})};
 });
}

export function createLivingWorldRunner(world: () => WorldState, queue: IntentQueue,
  configuration: LivingWorldConfiguration = { enabled: false }) {
  const manifest = validateProfiles(configuration.profiles ?? LW_PROFILES);
  const options: ResolveAutonomyOptions = { globalEnabled: configuration.enabled && manifest.ok,
    profiles: manifest.ok ? manifest.value : [], tier1Reviewed: configuration.tier1Reviewed === true, mentorReviewed:configuration.mentorReviewed===true };
  const pending = new Map<string, Pending>();
  let ownedRoots: { npcId: string; eventId: number }[] = [];
  let stopped = false;
  let active: Promise<void> | null = null;
  let prepared = 0;
  let rejected = 0;
  const rulePolicy = configuration.rulePolicy;
  const planningGuard = configuration.planningGuard;
  const attributions = new WeakMap<PlanningRequest, import('../domain/living-world/contracts.ts').LwPlanningAttribution>();

  function snapshot(id: string) {
    const w = world();
    const auth = resolveAutonomy(w, id, options);
    if (!auth.ok) return auth;
    const at = w.npc[id]!.loc;
    const knownFacts = knowledgeVisibleTo(w, id, null).filter(f => {
      if (isKnowledgeExpired(f, w.tick) || f.origin?.aboutPlayer !== undefined) return false;
      if (f.ref.kind === 'canon') return factVisibilityOf(f.ref.id) === 'public' && evaluateFact(w, f.ref.id).truth === true;
      const row = ruleEventRow(f.ref.id);
      return !!row && row.actor === null && publicFactRow(row) && row.text === f.perceived
        && row.tick <= w.tick && f.sourceEventId === row.id;
    });
    const validEventIds = knownFacts.flatMap(f => f.ref.kind === 'event' ? [f.ref.id] : []);
    const validCanonIds = knownFacts.flatMap(f => f.ref.kind === 'canon' ? [f.ref.id] : []);
    const mentorPlan=auth.value.autonomyCapability==='tier2_mentor_reviewed'?mentorPlannerState(w,id):undefined;
    const allowedMoves = auth.value.allowedLocationIds.filter(loc => (!mentorPlan||mentorPlan.targets.includes(loc))&&loc !== at
      && auth.value.allowedLocationIds.includes(at) && stepToward(at, loc)?.dest === loc)
      .map(targetLocation => ({ candidateId: `move:${targetLocation}`, targetLocation }));
    const available = livingWorldActorAvailable(w, id) && !npcHasActiveSocialSession(w,id) && (npcDefOf(w,id)?.anchored!==true || auth.value.autonomyCapability==='tier2_mentor_reviewed')
      && !socialExchangeActors(w).has(id);
    const relevantStateHash = hash(JSON.stringify({ at, available, profile: auth.value,
      tier: npcDefOf(w, id)?.tier, goals: w.npc[id]!.currentGoals ?? [],
      occupation: w.npc[id]!.currentOccupation ?? null, mentor:activeMentorLife(w,id)?.profile??null,...(activeMentorLife(w,id)?{mentorRelationships:mentorRelations(w,id)}:{}), facts: knownFacts, allowedMoves }));
    return { ok: true as const, value: { npcId: id, actorAt: at, worldTick: w.tick,
      relevantStateHash, available, knownFacts, allowedMoves, validEventIds, validCanonIds } };
  }
  function revalidate(request: PlanningRequest): LwResult<true> {
    if (stopped || !options.globalEnabled) return { ok: false, reason: 'disabled' };
    const now = snapshot(request.npcId);
    if (!now.ok) return now;
    if (!now.value.available) return { ok: false, reason: 'actor_busy' };
    if (now.value.worldTick > request.validUntilTick) return { ok: false, reason: 'expired' };
    if (now.value.worldTick < request.basedOnWorldTick || now.value.worldTick - request.basedOnWorldTick > 3
      || now.value.relevantStateHash !== request.relevantStateHash) return { ok: false, reason: 'stale_state' };
    if (planningGuard) {
      try {
        const checked=planningGuard(request);if(!checked.ok)return checked;
        const previous=attributions.get(request);
        if(previous&&JSON.stringify(previous)!==JSON.stringify(checked.value))return {ok:false,reason:'capability_unreviewed'};
        if(!previous)attributions.set(request,Object.freeze(structuredClone(checked.value)));
      } catch { return {ok:false,reason:'capability_unreviewed'}; }
    }
    return { ok: true, value: true };
  }
  function aiRequest(request: PlanningRequest): AiRequest {
    const def = npcDefOf(world(), request.npcId)!;
    const npc = { id: request.npcId, name: def.name, tier: def.tier };
    const locations = request.allowedMoves.map(m => m.targetLocation);
    const ruleText = JSON.stringify({ npc, at: request.actorAt, knownFacts: request.knownFacts,
      choices: [{ decision: 'stay' }, ...locations.map(targetLocation => ({ intentType: 'move_to', targetLocation }))],
      ...(activeMentorLife(world(),request.npcId)?{personality:personalityOf(world(),request.npcId),teaching:activeMentorLife(world(),request.npcId)!.profile.principles,currentGoal:mentorPlannerState(world(),request.npcId)?.goal,
        mentorRelationships:mentorRelations(world(),request.npcId)}:{}),
      output: '只输出choices中的一个JSON对象，不添加键，不声称行动已发生。' });
    return { kind: 'cognition', accounting: { scope: 'shared', npcId: request.npcId },
      ...(attributions.has(request)?{planningAttribution:attributions.get(request)!}:{}),
      view: { kind: 'cognition', ruleText, npc, loc: request.actorAt, condition: 'world_daily_fact',
        relatedEventId: request.triggerEventId, knownFacts: request.knownFacts, memory: [], relationship: [],
        personality: activeMentorLife(world(),request.npcId)?personalityOf(world(),request.npcId):null, allowedIntents: ['move_to'], allowedLocations: locations },
      budget: { maxModelCalls: 1, timeoutMs: 6000, profile: 'light', reasoning: 'off', maxRetries: 0, maxOutputTokens: 500 } };
  }
  async function plan(request: PlanningRequest, event: GameEvent): Promise<void> {
    const grants = new Map<string, LivingWorldAiGrant>();
    const outcome = await planRuleFirst(request, rulePolicy ?? (r => {
      const mentor=mentorPlannerState(world(),r.npcId);if(mentor)return mentor.decision;
      // A rule-authored location selects a unique legal move; otherwise staying is a legitimate alternative.
      return event.loc && r.allowedMoves.some(m => m.targetLocation === event.loc)
        ? { kind: 'move', targetLocation: event.loc } : { kind: 'ambiguous' };
    }), {
      revalidate,
      async reserve(r) {
        await prepareLivingWorldAi(aiRequest(r));
        const live = revalidate(r);
        if (!live.ok) return live;
        const admitted = admitLivingWorldAi(aiRequest(r), `lw:${hash(r.requestId)}`);
        if (!admitted.ok) return admitted;
        grants.set(admitted.value.reservation.id, admitted.value);
        markLivingWorldAttempt(r, 'reserved');
        return { ok: true, value: admitted.value.reservation };
      },
      async invoke(r, reservation) {
        markLivingWorldAttempt(r, 'dispatched');
        const result = await invokeLivingWorldAi(grants.get(reservation.id)!);
        markLivingWorldAttempt(r, 'model_returned');
        return { ok: result.ok, raw: result.json ?? result.text,
          reason: result.error === 'timeout' ? 'provider_timeout' : 'provider_failed',
          inputTokens: result.inputTokens ?? null, outputTokens: result.outputTokens ?? null };
      },
      settle(reservation) { settleLivingWorldAi(grants.get(reservation.id)!); }
    });
    if (outcome.kind === 'stay') { rejected++; markLivingWorldAttempt(request, 'proposal_rejected', outcome.reason); return; }
    if (outcome.kind === 'rule') markLivingWorldAttempt(request, 'rule_planned');
    const live = revalidate(request);
    if (!live.ok) { rejected++; markLivingWorldAttempt(request, 'proposal_rejected', live.reason); return; }
    const intent = asNpcIntent({ seq: request.triggerEventId, actorId: request.npcId, intentType: 'move_to',
      targetLocation: outcome.proposal.selected.targetLocation, reason: 'living_world',
      basedOnWorldTick: request.basedOnWorldTick, validUntilTick: request.validUntilTick,
      confidence: 1, basedOnFacts: outcome.proposal.basedOnFactRefs.map(factKeyOf),
      prerequisite: { actorAt: request.actorAt, factIds: outcome.proposal.basedOnFactRefs
        .flatMap(ref => ref.kind === 'canon' ? [ref.id] : []) } });
    if (!intent) throw new Error('living_world invalid prepared intent');
    const permit = permitLivingWorldIntent(world(), intent, options);
    if (!permit || !validateNpcIntent(world(), intent, { permitFor: () => permit }).ok) {
      rejected++; markLivingWorldAttempt(request, 'proposal_rejected', 'action_rejected'); return;
    }
    markLivingWorldAttempt(request, 'prepared');
    if (enqueueIntent(queue, intent) !== 'ok') {
      rejected++; markLivingWorldAttempt(request, 'proposal_rejected', 'planner_busy'); return;
    }
    pending.set(keyOf(intent), { request, intent, permit });
    prepared++;
  }
  return {
    dispatch(events: readonly GameEvent[], ids: readonly number[]): number {
      ownedRoots = [];
      if (stopped || !options.globalEnabled) return 0;
      let claimed = 0;
      for (let index = 0; index < events.length; index++) {
        const event = events[index]!;
        if (event.knowledgeSource !== 'world_daily' || event.t !== 'sys' || !authoredPublicFact(event)
          || event.actor != null || !event.npcId) continue;
        const id = ids[index];
        if (!id) continue;
        const row = ruleEventRow(id);
        if (!row || row.kind !== event.t || row.audience !== event.audience || row.actor !== null
          || row.text !== event.text || row.tick > world().tick) continue;
        for (const profile of options.profiles ?? []) {
          const state = snapshot(profile.npcId);
          if (!state.ok) continue;
          const identity = livingWorldIdentity();
          const filtered = filterTrigger({ rootId: `${identity}:${id}`, worldIdentity: identity, eventId: id,
            event, worldTick: row.tick, hop: 0, scope: { kind: 'shared' }, committed: true }, profile, state.value);
          if (!filtered.ok) continue;
          const request = filtered.value;
          if (planningGuard && !revalidate(request).ok) { rejected++; continue; }
          ownedRoots.push({ npcId: profile.npcId, eventId: id });
          const claim = claimLivingWorldAttempt(request);
          if (!claim.ok) continue;
          claimed++;
          if (active || pending.size) { markLivingWorldAttempt(request, 'proposal_rejected', 'planner_busy'); continue; }
          active = plan(request, structuredClone(event)).catch(() => {
            rejected++;
            try { markLivingWorldAttempt(request, 'abandoned', 'persistence_failed'); } catch { /* fail closed on next root */ }
          }).finally(() => { active = null; });
        }
      }
      return claimed;
    },
    permitFor(intent: NpcIntent): LivingWorldIntentPermit | undefined {
      const item = pending.get(keyOf(intent));
      if (!item) return undefined;
      if (!revalidate(item.request).ok || JSON.stringify(intent) !== JSON.stringify(item.intent)) return invalidPermit;
      return item.permit;
    },
    /** Invoked inside the same world/event transaction, before its COMMIT. */
    finishInsideTransaction(applied: NpcIntentBatchResult, batch: { authoritative: GameEvent[]; ids: number[] }): void {
      for (const outcome of applied.outcomes) {
        if (!outcome.intent) continue;
        const item = pending.get(keyOf(outcome.intent));
        if (!item) continue;
        const ids = outcome.events.map(e => batch.ids[batch.authoritative.indexOf(e)]!).filter(Number.isSafeInteger);
        if (outcome.ok && outcome.movedId && ids.length === 1) {
          markLivingWorldAttempt(item.request, 'committed', undefined, ids);
        } else markLivingWorldAttempt(item.request, 'proposal_rejected', 'action_rejected');
      }
    },
    afterCommit(applied: NpcIntentBatchResult): void {
      for (const outcome of applied.outcomes) if (outcome.intent) pending.delete(keyOf(outcome.intent));
    },
    rolledBack(intents: readonly NpcIntent[]): void {
      for (const intent of intents) {
        const item = pending.get(keyOf(intent));
        if (!item) continue;
        try { markLivingWorldAttempt(item.request, 'rolled_back', 'persistence_failed'); } finally { pending.delete(keyOf(intent)); }
      }
    },
    ownedRoots() { return ownedRoots.map(root => ({ ...root })); },
    idle(): Promise<void> { return active ?? Promise.resolve(); },
    stop(): void {
      stopped = true;
      queue.items = queue.items.filter(intent => !pending.has(keyOf(intent)));
      for (const item of pending.values()) {
        try { markLivingWorldAttempt(item.request, 'abandoned', 'disabled'); } catch { /* retained highwater fails closed */ }
      }
      pending.clear();
    },
    status() { return { enabled: options.globalEnabled, prepared, rejected, pending: pending.size, planning: !!active }; }
  };
}

/** Fresh hourly schedule enters the same original Intent batch; no direct location write. */
export function prepareMentorLifeIntents(w:WorldState,conflicts:readonly NpcIntent[]){
 return mentorReviewedProfiles(w).flatMap(profile=>{
  if(conflicts.some(i=>i.actorId===profile.npcId))return [];const x=activeMentorLife(w,profile.npcId)!,ctx=planningContext(w,profile.npcId)!,plan=planMentorLife(x.profile,x.sect,ctx);
  if(plan.kind!=='move_to')return [];const intent=asNpcIntent({seq:w.tick,actorId:profile.npcId,intentType:'move_to',targetLocation:plan.target,reason:'mentor_life_schedule',basedOnWorldTick:w.tick,validUntilTick:w.tick,confidence:1,basedOnFacts:plan.sourceEventId?[`event:${plan.sourceEventId}`]:[],prerequisite:{actorAt:ctx.at}});
  if(!intent)return [];const permit=permitLivingWorldIntent(w,intent,{globalEnabled:true,mentorReviewed:true,profiles:[profile]});return permit?[{intent,permit,stateHash:plan.stateHash}]:[];
 });
}
export function mentorSchedulePermit(w:WorldState,move:ReturnType<typeof prepareMentorLifeIntents>[number],intent:NpcIntent){
 const x=activeMentorLife(w,intent.actorId),ctx=planningContext(w,intent.actorId);
 if(!x||!ctx||JSON.stringify(move.intent)!==JSON.stringify(intent))return undefined;
 const plan=planMentorLife(x.profile,x.sect,ctx);
 return plan.stateHash===move.stateHash&&plan.kind==='move_to'&&plan.target===intent.targetLocation?move.permit:undefined;
}
