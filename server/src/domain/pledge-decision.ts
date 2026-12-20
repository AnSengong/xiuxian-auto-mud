/**
 * P0-PLEDGE-B: rule-only willingness, not an Offer, permission token or action.
 * Call only with a server-owned recipe and fresh world/player/quota projections.
 * Runtime must rebuild the existing escort projection before evaluating/confirming.
 * No state is reserved by this result; confirmation must run every check again.
 */
import type { Player, WorldState } from './types.ts';
import { npcDefOf } from './npc-registry.ts';
import { escortable, isEscorted } from './escort.ts';
import { headingHome, isAsleep } from './npc-schedule.ts';
import { npcDutyOf } from './sect-duty-schedule.ts';
import { dutyOf, familiarityOf } from './social.ts';
import { socialActorReserved, socialGoalOwnsNpc } from './living-world/social-reservation.ts';
import { visitedRoute } from './travel.ts';
import { locationRefusal } from './location-danger.ts';
import { staminaOf } from './stamina.ts';
import { cultivationAccessRefusal } from './cultivation/stage-access.ts';
import { MAX_QUEST_LOG, questStateOf, recentLetDownFrom } from './quest-proposal.ts';
import { personalityOf } from './npc-identity.ts';
import { relationOf } from './relations.ts';
import { LOCATIONS } from './world-data.ts';

export const PLEDGE_REASON_CODES = [
  'willing', 'disabled', 'unauthorized', 'invalid_context',
  'source_absent', 'source_unavailable', 'source_ineligible', 'recipient_unavailable',
  'already_escorted', 'player_unavailable', 'player_busy', 'same_destination',
  'unknown_route', 'insufficient_stamina', 'asleep', 'returning_home', 'on_duty',
  'busy', 'social_reserved', 'relationship', 'daily_limit', 'quest_capacity'
] as const;
export type PledgeReasonCode = typeof PLEDGE_REASON_CODES[number];
export type PledgeDecision = Readonly<{
  stance: 'willing' | 'decline' | 'defer';
  reasonCode: PledgeReasonCode;
}>;

/** P0 willingness only: cautious people need either a little familiarity or positive trust.
 * This is not the automatic-commission issuerWillEntrust floor and never overrides eligibility. */
export const PLEDGE_CAUTIOUS_FAMILIARITY = 3;
export const PLEDGE_CAUTIOUS_TRUST = 1;

export interface PledgeDecisionInput {
  readonly world: WorldState;
  readonly player: Player;
  /** These IDs and authorization are resolved from server configuration, never action fields. */
  readonly sourceNpcId: string;
  readonly recipientNpcId: string;
  readonly destinationId: string;
  readonly enabled?: boolean;
  readonly authorized?: boolean;
  readonly nowMs: number;
  /** Server-derived count of confirmed pledges for this source/player on this world day.
   * No counter is created here and there is no recipe-lifetime limit. */
  readonly dailyQuota: Readonly<{ day: number; confirmed: number; limit: number }>;
}

function decline(reasonCode: PledgeReasonCode): PledgeDecision {
  return { stance: 'decline', reasonCode };
}
function defer(reasonCode: PledgeReasonCode): PledgeDecision {
  return { stance: 'defer', reasonCode };
}
function naturalNumber(n: unknown): n is number {
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
}
function id(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.trim() === value;
}

/** Same authoritative input gives the same answer; no random draw, clock read or mutation.
 * Hard eligibility precedes availability, route/capacity, personality/relationship and quota.
 * A willing response is only an intention. It cannot establish or start a pledge.
 */
export function decidePledge(input: PledgeDecisionInput): PledgeDecision {
  if (input.enabled !== true) return decline('disabled');
  if (input.authorized !== true) return decline('unauthorized');
  const { world: w, player: p, sourceNpcId: source, recipientNpcId: recipient, destinationId: to } = input;
  const quota = input.dailyQuota;
  if (!w?.npc || !p?.flags || !id(p.id) || !id(source) || !id(recipient) || !id(to)
    || source === recipient || !Object.hasOwn(LOCATIONS, p.loc) || !Object.hasOwn(LOCATIONS, to)
    || !naturalNumber(w.tick) || !naturalNumber(w.day) || !naturalNumber(w.hour) || w.hour > 11
    || !Number.isFinite(input.nowMs) || input.nowMs < 0
    || !quota || !naturalNumber(quota.day) || quota.day !== w.day
    || !naturalNumber(quota.confirmed) || !naturalNumber(quota.limit)) {
    return decline('invalid_context');
  }

  const st = Object.hasOwn(w.npc, source) ? w.npc[source] : undefined;
  if (!st || st.departed || !Object.hasOwn(LOCATIONS, st.loc) || !npcDefOf(w, source)) {
    return decline('source_unavailable');
  }
  if (st.loc !== p.loc) return decline('source_absent');
  if (!escortable(w, source)) return decline('source_ineligible');
  const receiver = Object.hasOwn(w.npc, recipient) ? w.npc[recipient] : undefined;
  if (!receiver || receiver.departed || !Object.hasOwn(LOCATIONS, receiver.loc) || !npcDefOf(w, recipient)) {
    return decline('recipient_unavailable');
  }
  // Recipient existence is not evidence of their presence at the destination or of a meeting.
  if (isEscorted(w, source)) return defer('already_escorted');
  if (!Number.isFinite(p.hp) || p.hp <= 0 || cultivationAccessRefusal(p)) return decline('player_unavailable');
  if (p.flags.battle || p.flags.secretRealm?.run || p.flags.journey) return defer('player_busy');

  // The existing schedule owns NEVER_SLEEP and duty exceptions. Do not invent sleep flags.
  if (isAsleep(w, source)) return defer('asleep');
  const duty = npcDutyOf(w, source);
  if (headingHome(w, source) || (duty && !duty.onDuty && st.loc !== duty.rest)) return defer('returning_home');
  if (duty?.onDuty) return defer('on_duty');
  if (dutyOf(w, source).busy >= 2) return defer('busy');
  if (socialActorReserved(w, source) || socialGoalOwnsNpc(w, source)) return defer('social_reserved');

  if (to === p.loc) return decline('same_destination');
  const route = visitedRoute(p, to);
  if (!route) return decline('unknown_route');
  let at = p.loc;
  for (const direction of route) {
    const next = LOCATIONS[at]?.exits[direction];
    if (!next || locationRefusal(p, next)) return decline('unknown_route');
    at = next;
  }
  let stamina: number;
  try { stamina = staminaOf(p, input.nowMs); }
  catch { return decline('player_unavailable'); }
  if (!Number.isFinite(stamina) || stamina < route.length) return defer('insufficient_stamina');

  const used = (p.flags.questLog ?? [])
    .filter(q => ['offered', 'active'].includes(questStateOf(w, p, q))).length;
  if (used >= MAX_QUEST_LOG) return defer('quest_capacity');

  // Wariness uses the existing relation projection. Recent let-down is applyQuestProposal's gate.
  // issuerWillEntrust's automatic-commission familiarity floor is not a generic acceptance rule.
  const relation = relationOf(st, p.id);
  if (familiarityOf(relation) === 'wary' || recentLetDownFrom(w, p, source)) return decline('relationship');
  const personality = personalityOf(w, source);
  if (!personality) return decline('source_unavailable');
  const cautious = personality.traits.some(t => ['cautious', 'suspicious', 'timid'].includes(t))
    || personality.tendencies.some(t => ['risk_averse', 'slow_to_trust'].includes(t));
  if (cautious && relation.familiarity < PLEDGE_CAUTIOUS_FAMILIARITY
    && relation.trust < PLEDGE_CAUTIOUS_TRUST) return defer('relationship');
  if (quota.confirmed >= quota.limit) return defer('daily_limit');
  return { stance: 'willing', reasonCode: 'willing' };
}
