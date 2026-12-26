import type { Action, WorldState } from '../domain/types.ts';
import { performAction } from '../domain/actions.ts';
import { loadPlayerById, touchSeen } from '../db/repositories/player-repo.ts';
import { applyPartyPlan, partyOccupancies, replayPartyRequest, type PartyOutcome } from '../db/repositories/party-repo.ts';
import { syncPartyReservations } from '../domain/party/reservation.ts';
import { applyPartyBattlePlan, maintainPartySessions } from '../db/repositories/party-session-repo.ts';
import { applyPartyDungeonPlan } from '../db/repositories/party-dungeon-repo.ts';

let override: boolean | null = null;
export function configureParty(enabled: boolean | null): void { override = enabled; }
export function partyEnabled(): boolean { return override ?? process.env.LGE_PARTY !== '0'; }
export function refreshPartyReservations(world: WorldState): void {
  syncPartyReservations(world, Object.keys(partyOccupancies()));
}
/** Called inside the original Runtime world transaction; all player intent passes performAction. */
export function runPartyAction(world: WorldState, actorId: string, action: Action, now: number): PartyOutcome {
  const fresh = loadPlayerById(actorId);
  if (!fresh) return { ok: false, error: 'not_found' };
  const result = performAction({ player: fresh, world, now, partyContext: { ownerId: fresh.id, enabled: partyEnabled() } }, action);
  const plan = result.partyBattlePlan ?? result.partyPlan;
  if (!result.ok || !plan) return {ok:false,error:result.error??'bad_request'};
  const replay = replayPartyRequest(actorId,plan.requestId,JSON.stringify(plan));
  if (replay) return replay;
  touchSeen(actorId);
  maintainPartySessions(world,now);
  if (result.ok && result.partyBattlePlan) return ['party_round','party_exit'].includes(result.partyBattlePlan.kind)?applyPartyBattlePlan(world,result.partyBattlePlan,now):applyPartyDungeonPlan(world,result.partyBattlePlan,now);
  if (!result.ok || !result.partyPlan) return { ok: false, error: result.error ?? 'bad_request' };
  return applyPartyPlan(world, result.partyPlan, now, partyEnabled());
}
