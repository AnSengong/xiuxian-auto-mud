import type { NpcPersonality } from '../types.ts';
import type { RulePermission, RuleCandidate, PerceptionSnapshot, SourceRef, SimulationResult } from './contracts.ts';
import type { RuleGoal } from './lifecycle.ts';
import { canonical, frozen, uint } from './shape.ts';
import { isCompiled, parseCandidate, RULE_LIMITS, type CompiledConfiguration } from './validation.ts';
import {routineAt,completionActionKey} from './routines.ts';

export interface DecisionContext {
  readonly config: CompiledConfiguration;
  readonly snapshot: PerceptionSnapshot;
  readonly personality: NpcPersonality | null;
  readonly permissions: readonly RulePermission[];
  readonly goals: readonly RuleGoal[];
  readonly eventDestinations: readonly { readonly source: SourceRef; readonly locationId: string }[];
  readonly completedToday: readonly string[];
}
export interface RuleDecision {
  readonly selected: RuleCandidate;
  readonly candidates: readonly RuleCandidate[];
  readonly nextWakeTick: number;
}
/** Pure, bounded and deterministic. Source ids are claims; the authority rechecks the live read port. */
export function decideRule(context: DecisionContext): SimulationResult<RuleDecision> {
  try {
    const { config, snapshot: s, permissions: p } = context;
    if (!isCompiled(config) || !uint(s.worldTick, Number.MAX_SAFE_INTEGER - 4) || !uint(s.hour, 11)
      || s.worldDay < 1 || !Number.isSafeInteger(s.worldDay) || s.npcId !== config.binding.id || s.configRevision !== config.revision
      || s.knownSources.length > 32 || s.recall.length > 8 || s.relationships.length > 8 || s.visibleNpcIds.length > 64
      || s.legalMoveTargets.length > 32 || context.eventDestinations.length > 32 || context.goals.length>3
      || context.completedToday.length>6+(config.profession.routines?.length??0)
      || new Set(context.completedToday).size!==context.completedToday.length || p.length>5) return { ok: false, reason: 'invalid_config' };
    if (!p.includes('rule_life')) return { ok: false, reason: 'unreviewed' };
    if (s.departed || s.asleep || s.headingHome || !config.binding.allowedLocations.includes(s.actorAt)) return { ok: false, reason: 'actor_unavailable' };
    if (s.strongOwners.length) return { ok: false, reason: 'owner_conflict' };
    const schedule: SourceRef = { kind: 'schedule', profileId: config.binding.id, configRevision: config.revision, worldDay: s.worldDay, hour: s.hour };
    const slot = config.profession.schedule.find(x => x.hours.includes(s.hour));
    if (!slot) return { ok: false, reason: 'invalid_config' };
    const goal = [...context.goals].filter(g => g.npcId === s.npcId && g.status === 'active' && g.configRevision === config.revision
      && (g.expiresAtTick === null || g.expiresAtTick >= s.worldTick) && (g.retryAfterTick === null || g.retryAfterTick <= s.worldTick))
      .sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)[0];
    const ranked: { c: RuleCandidate; score: number }[] = [];
    const push = (capabilityId: RuleCandidate['capabilityId'], command: RuleCandidate['command'], reasons: string[], score: number, sources: SourceRef[] = [schedule]) => {
      if (!config.profession.capabilities.includes(capabilityId)) return;
      const raw: RuleCandidate = { id: 'rule_' + s.worldTick + '_' + ranked.length, npcId: s.npcId, capabilityId,
        goalId: goal?.id ?? null, command, sources, basedOnTick: s.worldTick, actorAt: s.actorAt,
        configRevision: config.revision, expiresAtTick: s.worldTick + 1, reasons };
      const parsed = parseCandidate(raw); if (parsed.ok) ranked.push({ c: parsed.value, score });
    };
    push('schedule', { action: 'stay' }, ['rule_fallback'], 0);
    const target = config.binding.places[slot.place];
    if (target && target !== s.actorAt && p.includes('rule_move') && s.legalMoveTargets.includes(target))
      push('move', { action: 'move_to', targetLocationId: target }, ['scheduled_destination'], 60);
    if (target === s.actorAt && slot.activity === 'rest') push('rest', { action: 'rest' }, ['scheduled_rest'], 70);
    for(const routine of config.profession.routines??[]){
      const command={action:'perform_routine' as const,routineId:routine.id};
      if(routineAt(config,routine.id,s.hour,s.actorAt)&&!context.completedToday.includes(completionActionKey(command)))
        push('activity',command,['scheduled_routine'],routine.id==='morning'?56:45);
    }
    if (target === s.actorAt && ['service', 'closing'].includes(slot.activity) && p.includes('station_maintenance')
      && !context.completedToday.includes('maintain_station')) {
      const station = config.binding.stations.filter(x => x.locationId === s.actorAt && s.usableStationIds.includes(x.id)).sort((a, b) => a.id.localeCompare(b.id))[0];
      if (station) push('work_service', { action: 'maintain_station', stationId: station.id }, ['scheduled_service'], 50);
    }
    if (slot.activity === 'patrol' && p.includes('patrol_observation') && !context.completedToday.includes('observe_here'))
      push('social_rule', { action: 'observe_here' }, ['scheduled_observation'], 55);
    if (config.binding.intelligence.product !== 'T0') {
      const useful = s.knownSources.filter(k => k.canUseForDecision && k.learnedAtTick <= s.worldTick
        && (k.expiresAtTick === null || k.expiresAtTick >= s.worldTick)).sort((a, b) => canonical(a.ref).localeCompare(canonical(b.ref)));
      const hazard = useful.find(k => k.topic === 'beast_threat');
      const cautious = context.personality?.traits.some(t => ['cautious', 'suspicious', 'timid'].includes(t))
        || context.personality?.tendencies.includes('risk_averse') || context.personality?.coreDrives.includes('preserve_safety');
      const rememberedFailure = s.recall.some(m => m.meaning === 'previous_failure' && m.tick <= s.worldTick);
      if (hazard) {
        const destination = context.eventDestinations.find(d => canonical(d.source) === canonical(hazard.ref))?.locationId;
        if (!cautious && !rememberedFailure && destination && destination !== s.actorAt && p.includes('rule_move')
          && s.legalMoveTargets.includes(destination)) push('move', { action: 'move_to', targetLocationId: destination }, ['known_incident_response'], 90, [hazard.ref]);
        else push('schedule', { action: 'stay' }, [rememberedFailure ? 'remembered_failure' : 'cautious_verify'], 95,
          rememberedFailure ? [hazard.ref,...s.recall.filter(m=>m.meaning==='previous_failure'&&m.tick<=s.worldTick).slice(0,1).map(m=>m.source)] : [hazard.ref]);
      }
      if (p.includes('known_fact_exchange') && !context.completedToday.includes('exchange_known_fact')) {
        const fact = useful.find(k => k.canSay);
        const partners = s.relationships.filter(r => s.visibleNpcIds.includes(r.npcId) && r.trustBand !== 'wary'
          && (r.avoidUntilTick === null || r.avoidUntilTick < s.worldTick))
          .sort((a, b) => Number(b.trustBand === 'trusted') - Number(a.trustBand === 'trusted')
            || Number(b.familiarityBand === 'familiar') - Number(a.familiarityBand === 'familiar') || a.npcId.localeCompare(b.npcId));
        const partner = partners[0];
        if (fact && partner) push('social_rule', { action: 'exchange_known_fact', targetNpcId: partner.npcId, source: fact.ref },
          [partner.trustBand === 'trusted' ? 'trusted_partner' : 'known_partner'], slot.activity === 'social' || slot.activity === 'closing' ? 65 : 40, [fact.ref]);
      }
    }
    ranked.sort((a, b) => b.score - a.score || a.c.id.localeCompare(b.c.id));
    const candidates = ranked.slice(0, RULE_LIMITS.candidates).map(r => r.c);
    return { ok: true, value: frozen({ selected: candidates[0]!, candidates, nextWakeTick: s.worldTick + 1 }) };
  } catch { return { ok: false, reason: 'invalid_config' }; }
}
