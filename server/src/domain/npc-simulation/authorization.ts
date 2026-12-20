import type { RuleGrantDraft } from './configuration.ts';
import type { RuleCandidate, RulePermission, SimulationResult } from './contracts.ts';
import type { SimulationReadPort } from './ports.ts';
import {routineAt} from './routines.ts';
import { canonical, frozen, positive, record, text } from './shape.ts';
import { isCompiled, parseCandidate, parseGrantDraft, RULE_LIMITS, type CompiledConfiguration } from './validation.ts';

/** Server-owned review input. This table is never accepted from NPC/HTTP configuration. */
export interface ReviewedRuleGrant {
  readonly draft: RuleGrantDraft;
  readonly configurationFingerprint: string;
  readonly reviewDecisionId: string;
  readonly revision: number;
}
export interface RulePermit { readonly kind: 'npc_rule_life' }
const required: Readonly<Record<string, RulePermission>> = Object.freeze({ stay: 'rule_life', rest: 'rule_life', perform_routine:'rule_life', perform_plan_step:'rule_life',
  move_to: 'rule_move', maintain_station: 'station_maintenance', exchange_known_fact: 'known_fact_exchange', observe_here: 'patrol_observation' });

export function createRuleAuthority(initial: readonly ReviewedRuleGrant[] = []) {
  let grants: readonly ReviewedRuleGrant[] = [], generation = 0;
  const permits = new WeakMap<RulePermit, { candidate: string; fingerprint: string; generation: number; consumed: boolean }>();
  function replaceReviewedManifest(next: readonly ReviewedRuleGrant[]): void {
    if (!Array.isArray(next) || next.length > RULE_LIMITS.actors) throw Error('invalid_reviewed_manifest');
    const ids = new Set<string>();
    for (const entry of next) {
      if (!record(entry, ['draft', 'configurationFingerprint', 'reviewDecisionId', 'revision'])) throw Error('invalid_reviewed_manifest');
      const draft = parseGrantDraft(entry.draft);
      if (!draft.ok || typeof entry.configurationFingerprint !== 'string' || !entry.configurationFingerprint
        || !text(entry.reviewDecisionId, 160) || !positive(entry.revision) || ids.has(draft.value.id)) throw Error('invalid_reviewed_manifest');
      ids.add(draft.value.id);
    }
    grants = frozen([...next]); generation++;
  }
  function permissions(config: CompiledConfiguration): readonly RulePermission[] {
    if (!isCompiled(config)) return [];
    const grant = grants.find(g => g.draft.id === config.binding.ruleGrantRef && g.draft.npcId === config.binding.id
      && g.configurationFingerprint === config.fingerprint && g.revision === config.revision
      && canonical(g.draft.scope) === canonical(config.binding.scope)
      && canonical([...g.draft.locations].sort()) === canonical([...config.binding.allowedLocations].sort()));
    if (!grant) return [];
    return grant.draft.permissions.filter(p => config.profession.permissionsRequested.includes(p));
  }
  function check(config: CompiledConfiguration, raw: unknown, read: SimulationReadPort): SimulationResult<RuleCandidate> {
    const parsed = parseCandidate(raw);
    if (!isCompiled(config) || !parsed.ok) return { ok: false, reason: 'invalid_config' };
    const c = parsed.value, b = config.binding, allowed = permissions(config);
    if (!allowed.includes('rule_life') || !allowed.includes(required[c.command.action])) return { ok: false, reason: 'unreviewed' };
    if (c.npcId !== b.id || c.configRevision !== config.revision || !config.profession.capabilities.includes(c.capabilityId)) return { ok: false, reason: 'scope_denied' };
    if (b.intelligence.product === 'T0' && c.sources.some(s => s.kind !== 'schedule')) return { ok: false, reason: 'scope_denied' };
    const current = read.revalidate(c); if (!current.ok) return current;
    const s = current.value;
    if (s.npcId !== b.id || s.configRevision !== config.revision || s.actorAt !== c.actorAt) return { ok: false, reason: 'stale' };
    if (!Number.isSafeInteger(s.worldTick) || s.worldTick < c.basedOnTick || s.worldTick - c.basedOnTick > RULE_LIMITS.staleTicks) return { ok: false, reason: 'stale' };
    if (s.worldTick > c.expiresAtTick) return { ok: false, reason: 'expired' };
    if (s.departed || s.asleep || s.headingHome || !b.allowedLocations.includes(s.actorAt)) return { ok: false, reason: 'actor_unavailable' };
    if (s.strongOwners.length) return { ok: false, reason: 'owner_conflict' };
    for (const source of c.sources) if (!read.verifySource(b.id, source).ok) return { ok: false, reason: 'source_invalid' };
    const command = c.command;
    if(command.action==='perform_routine'&&(!routineAt(config,command.routineId,s.hour,s.actorAt)
      ||c.sources.length!==1||c.sources[0].kind!=='schedule'))return {ok:false,reason:'scope_denied'};
    if (command.action === 'move_to' && (!b.allowedLocations.includes(command.targetLocationId)
      || !s.legalMoveTargets.includes(command.targetLocationId))) return { ok: false, reason: 'route_unreachable' };
    if (command.action === 'maintain_station' && (!b.stations.some(x => x.id === command.stationId && x.locationId === s.actorAt)
      || !s.usableStationIds.includes(command.stationId))) return { ok: false, reason: 'scope_denied' };
    if (command.action === 'exchange_known_fact' && (!s.visibleNpcIds.includes(command.targetNpcId)
      || !s.knownSources.some(k => canonical(k.ref) === canonical(command.source) && k.canSay && k.canUseForDecision))) return { ok: false, reason: 'source_invalid' };
    return { ok: true, value: c };
  }
  function issue(config: CompiledConfiguration, c: RuleCandidate, read: SimulationReadPort): SimulationResult<RulePermit> {
    try {
      const checked = check(config, c, read); if (!checked.ok) return checked;
      const token = Object.freeze({ kind: 'npc_rule_life' as const });
      permits.set(token, { candidate: canonical(checked.value), fingerprint: config.fingerprint, generation, consumed: false });
      return { ok: true, value: token };
    } catch { return { ok: false, reason: 'invalid_config' }; }
  }
  function consume(token: RulePermit, config: CompiledConfiguration, c: RuleCandidate, read: SimulationReadPort): SimulationResult<RuleCandidate> {
    try {
    const saved = permits.get(token);
    if (!saved || saved.consumed || saved.generation !== generation || saved.fingerprint !== config.fingerprint
      || saved.candidate !== canonical(c)) return { ok: false, reason: 'unreviewed' };
    saved.consumed = true;
    return check(config, c, read);
    } catch { return { ok: false, reason: 'invalid_config' }; }
  }
  replaceReviewedManifest(initial);
  return { permissions, issue, consume, replaceReviewedManifest };
}
export type RuleAuthority = ReturnType<typeof createRuleAuthority>;
