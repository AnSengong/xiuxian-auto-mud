import { asPersonality } from '../data/persona.ts';
import { NPC_SIMULATION_MODULES } from '../data/npc-simulation/modules.ts';
import type { NpcLifeBinding, ProfessionTemplate, RuleGrantDraft } from './configuration.ts';
import type { CandidateCommand, RuleCandidate, SimulationResult, SourceRef } from './contracts.ts';
import { array, canonical, frozen, id, positive, record, strings, text, uint } from './shape.ts';
import {isRoutineId,validRoutines} from './routines.ts';

export const RULE_LIMITS = Object.freeze({ candidates: 8, recall: 8, knownSources: 32, relationships: 8,
  longGoals: 1, mediumGoals: 2, steps: 4, retries: 2, resumes: 1, staleTicks: 3, actors: 100 });
const permissions = ['rule_life', 'rule_move', 'station_maintenance', 'known_fact_exchange', 'patrol_observation'];
const places = ['home', 'work', 'social', 'office'];
const roles = ['household', 'counter', 'workbench', 'patrol_post', 'practice', 'teaching'];
const catalog = frozen(NPC_SIMULATION_MODULES);
const capabilities = new Map(catalog.map(m => [m.id as string, m]));
const validated = new WeakSet<object>();
export interface CompiledConfiguration {
  readonly binding: NpcLifeBinding;
  readonly profession: ProfessionTemplate;
  readonly revision: number;
  readonly fingerprint: string;
}
export function isCompiled(v: unknown): v is CompiledConfiguration { return !!v && typeof v === 'object' && validated.has(v); }
const fail = <T>(): SimulationResult<T> => ({ ok: false, reason: 'invalid_config' });
const member = (v: unknown, values: readonly string[]): v is string => typeof v === 'string' && values.includes(v);
function scope(v: unknown): boolean {
  return record(v, ['kind'], ['sectId']) && (v.kind === 'town' ? !Object.hasOwn(v, 'sectId') : v.kind === 'sect' && id(v.sectId));
}
export function validSource(v: unknown): v is SourceRef {
  if (!v || typeof v !== 'object') return false;
  if (record(v, ['kind', 'eventId'])) return v.kind === 'event' && positive(v.eventId);
  if (record(v, ['kind', 'profileId', 'configRevision', 'worldDay', 'hour'])) return v.kind === 'schedule'
    && id(v.profileId) && positive(v.configRevision) && positive(v.worldDay) && uint(v.hour, 11);
  return record(v, ['kind', 'owner', 'receiptId', 'eventIds']) && v.kind === 'receipt'
    && member(v.owner, ['daily', 'social', 'mentor', 'rule_life']) && id(v.receiptId)
    && array(v.eventIds, 4) && v.eventIds.length > 0 && v.eventIds.every(positive) && new Set(v.eventIds).size === v.eventIds.length;
}
function validProfession(v: unknown): v is ProfessionTemplate {
  if (!record(v, ['id', 'version', 'label', 'capabilities', 'goals', 'schedule', 'placeRoles', 'stationRole',
    'permissionsRequested', 'memoryFocus', 'workOutcome', 'fallbackActivity', 'deferred'],['routines'])
    || !id(v.id) || v.version !== 1 || !text(v.label, 60) || !strings(v.capabilities, 11) || !v.capabilities.length
    || v.capabilities.some(k => !capabilities.has(k)) || !strings(v.placeRoles, 4, (x): x is string => member(x, places))
    || !v.placeRoles.includes('home') || !v.placeRoles.includes('work') || !member(v.stationRole, roles)
    || !strings(v.permissionsRequested, 5, (x): x is string => member(x, permissions)) || !v.permissionsRequested.includes('rule_life')
    || !strings(v.memoryFocus, 8) || v.workOutcome !== 'maintenance_only_no_items' || v.fallbackActivity !== 'original_schedule'
    || !strings(v.deferred, 5, (x): x is string => member(x, ['production', 'npc_purchase', 'npc_trade', 'cultivation_settlement', 'autonomous_combat']))) return false;
  const placeRoles=v.placeRoles;
  if(Object.hasOwn(v,'routines')&&(!validRoutines(v.routines)||!v.capabilities.includes('activity')
    ||v.routines.some(r=>!placeRoles.includes(r.place))))return false;
  const configuredCapabilities = v.capabilities;
  const visiting = new Set<string>(), visited = new Set<string>();
  const visit = (k: string): boolean => {
    if (visiting.has(k) || !configuredCapabilities.includes(k)) return false;
    if (visited.has(k)) return true;
    visiting.add(k); if (!capabilities.get(k)!.requires.every(visit)) return false;
    visiting.delete(k); visited.add(k); return true;
  };
  if (!v.capabilities.every(visit) || !array(v.schedule, 12) || !v.schedule.length || !array(v.goals, 3) || !v.goals.length) return false;
  const hours: number[] = [];
  for (const slot of v.schedule) {
    if (!record(slot, ['hours', 'activity', 'place']) || !array(slot.hours, 12) || !slot.hours.length || !slot.hours.every(h => uint(h, 11))
      || !member(slot.activity, ['rest', 'service', 'closing', 'patrol', 'practice', 'social']) || !member(slot.place, v.placeRoles)) return false;
    hours.push(...slot.hours as number[]);
  }
  if (hours.length !== 12 || new Set(hours).size !== 12) return false;
  let long = 0, medium = 0; const goalIds = new Set<string>();
  for (const g of v.goals) {
    if (!record(g, ['id', 'horizon', 'purpose', 'completion', 'maxSteps']) || !id(g.id) || goalIds.has(g.id)
      || !member(g.horizon, ['long', 'medium']) || !member(g.purpose, ['maintain_service', 'complete_shift', 'known_fact_followup', 'complete_patrol', 'practice_review'])
      || g.completion !== 'committed_activity_receipt' || g.maxSteps !== 4) return false;
    goalIds.add(g.id); if (g.horizon === 'long') long++; else medium++;
  }
  return long <= 1 && medium <= 2;
}
function validBinding(v: unknown, profession: ProfessionTemplate): v is NpcLifeBinding {
  if (!record(v, ['id', 'version', 'identity', 'professionId', 'intelligence', 'scope', 'places', 'allowedLocations', 'stations', 'ruleGrantRef', 'sourcePolicy', 'activation'])
    || !id(v.id) || v.id.length > 64 || v.version !== 1 || v.professionId !== profession.id || !scope(v.scope)
    || !id(v.ruleGrantRef) || v.sourcePolicy !== 'new_rule_activity_completion' || v.activation !== 'contract_only_unregistered'
    || !strings(v.allowedLocations, 32) || !v.allowedLocations.length || !record(v.places, ['home', 'work'], ['social', 'office'])
    || !array(v.stations, 8) || !v.stations.length) return false;
  const allowedLocations = v.allowedLocations, boundPlaces = v.places;
  if (Object.values(boundPlaces).some(p => !id(p) || !allowedLocations.includes(p))) return false;
  const identity = v.identity;
  if (record(identity, ['kind', 'npcId', 'personality']) && identity.kind === 'existing') {
    if (identity.npcId !== v.id || identity.personality !== 'original_personalityOf') return false;
  } else {
    if (!record(identity, ['kind', 'npcId', 'definitionRef', 'personality']) || identity.kind !== 'authored_draft'
      || identity.npcId !== v.id || !id(identity.definitionRef) || !record(identity.personality,
        ['traits', 'values', 'tendencies', 'temperament', 'speechStyle', 'coreDrives', 'coreFears', 'generatorVersion'])
      || !strings(identity.personality.traits,16) || !strings(identity.personality.values,16) || !strings(identity.personality.tendencies,16)
      || !strings(identity.personality.coreDrives,16) || !strings(identity.personality.coreFears,16)
      || !asPersonality(identity.personality) || canonical(asPersonality(identity.personality)) !== canonical(identity.personality)) return false;
  }
  if (!record(v.intelligence, ['product', 'aiGrantRequest']) || !member(v.intelligence.product, ['T0', 'T1', 'T2', 'T3'])) return false;
  if (v.intelligence.aiGrantRequest !== null && (['T0', 'T1'].includes(v.intelligence.product)
    || !record(v.intelligence.aiGrantRequest, ['serverGrantRef']) || !id(v.intelligence.aiGrantRequest.serverGrantRef))) return false;
  const stationIds = new Set<string>();
  for (const s of v.stations) {
    if (!record(s, ['id', 'locationId', 'role', 'capacity']) || !id(s.id) || stationIds.has(s.id)
      || !id(s.locationId) || !v.allowedLocations.includes(s.locationId) || s.role !== profession.stationRole || s.capacity !== 1) return false;
    stationIds.add(s.id);
  }
  return profession.schedule.every(slot => !!boundPlaces[slot.place])
    && (profession.routines??[]).every(r=>!!boundPlaces[r.place]);
}
/** Does not register an NPC, approve a grant, enable AI or install an executor. */
export function compileConfiguration(binding: unknown, profession: unknown, revision = 1): SimulationResult<CompiledConfiguration> {
  try {
    if (!positive(revision) || !validProfession(profession) || !validBinding(binding, profession)) return fail();
    const value = frozen({ binding, profession, revision, fingerprint: canonical({ binding, profession, revision }) });
    validated.add(value); return { ok: true, value };
  } catch { return fail(); }
}
export function parseGrantDraft(raw: unknown): SimulationResult<RuleGrantDraft> {
  try {
    if (!record(raw, ['id', 'npcId', 'permissions', 'locations', 'scope', 'status']) || !id(raw.id) || !id(raw.npcId)
      || !strings(raw.permissions, 5, (x): x is string => member(x, permissions)) || !raw.permissions.includes('rule_life')
      || !strings(raw.locations, 32) || !raw.locations.length || !scope(raw.scope) || raw.status !== 'pending_runtime_review') return fail();
    return { ok: true, value: frozen(raw as unknown as RuleGrantDraft) };
  } catch { return fail(); }
}
export function validCommand(v: unknown): v is CandidateCommand {
  if(record(v,['action','planId','stepIndex']))return v.action==='perform_plan_step'&&id(v.planId)&&uint(v.stepIndex,2);
  if (record(v,['action','routineId']))return v.action==='perform_routine'&&isRoutineId(v.routineId);
  if (record(v, ['action'])) return member(v.action, ['stay', 'rest', 'observe_here']);
  if (record(v, ['action', 'targetLocationId'])) return v.action === 'move_to' && id(v.targetLocationId);
  if (record(v, ['action', 'stationId'])) return v.action === 'maintain_station' && id(v.stationId);
  return record(v, ['action', 'targetNpcId', 'source']) && v.action === 'exchange_known_fact' && id(v.targetNpcId) && validSource(v.source);
}
export function parseCandidate(raw: unknown): SimulationResult<RuleCandidate> {
  try {
    if (!record(raw, ['id', 'npcId', 'capabilityId', 'goalId', 'command', 'sources', 'basedOnTick', 'actorAt', 'configRevision', 'expiresAtTick', 'reasons'])
      || !id(raw.id) || !id(raw.npcId) || !member(raw.capabilityId, [...capabilities.keys()]) || !(raw.goalId === null || id(raw.goalId))
      || !validCommand(raw.command) || !array(raw.sources, 8) || !raw.sources.length || !raw.sources.every(validSource)
      || !uint(raw.basedOnTick) || !id(raw.actorAt) || !positive(raw.configRevision) || !uint(raw.expiresAtTick)
      || raw.expiresAtTick < raw.basedOnTick || raw.expiresAtTick - raw.basedOnTick > RULE_LIMITS.staleTicks
      || !strings(raw.reasons, 8) || !raw.reasons.length) return fail();
    const module = capabilities.get(raw.capabilityId)!;
    if (!module.proposes.includes(raw.command.action as never)) return fail();
    return { ok: true, value: frozen(raw as unknown as RuleCandidate) };
  } catch { return fail(); }
}
