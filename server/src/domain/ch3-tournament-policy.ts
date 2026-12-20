import { TOURNAMENT_DIVISIONS, type TournamentDivisionId } from './data/ch3-tournament.ts';
import { parseCultivationStage, rankOf, type CultivationStage } from './cultivation/stage.ts';
import type { Unit } from './battle/types.ts';
import { GOLDEN_TOURNAMENT_DIVISIONS } from './data/ch3-golden-tournament.ts';

/** v1 engineering choices: measured by tools/ch3-g6/balance.mts, not natural-player results. */
export const TOURNAMENT_POLICY = Object.freeze({
  version: 'tournament-rules-v1', hoursPerDay: 12, cycleDays: 7,
  registrationAt: 1, lockAt: 12, playAt: 13, settleAt: 72, archiveAt: 84,
  maxEntrants: 10, maxOpponents: 8, maxRounds: 30,
  contributionCaps: Object.freeze([2, 3, 4, 5, 6, 7]),
  cultivationCaps: Object.freeze([1, 1, 2, 2, 3, 3])
});
/** v1 stays byte-for-byte in value; dispatch by the persisted season/match policy. */
export const GOLDEN_TOURNAMENT_POLICY = Object.freeze({
  ...TOURNAMENT_POLICY,version:'tournament-rules-v2',
  contributionCaps:Object.freeze([...TOURNAMENT_POLICY.contributionCaps,...GOLDEN_TOURNAMENT_DIVISIONS.map(d=>d.contributionCap)]),
  cultivationCaps:Object.freeze([...TOURNAMENT_POLICY.cultivationCaps,...GOLDEN_TOURNAMENT_DIVISIONS.map(d=>d.cult)])
});
export function tournamentPolicy(version:string) {
  if(version===TOURNAMENT_POLICY.version)return TOURNAMENT_POLICY;
  if(version===GOLDEN_TOURNAMENT_POLICY.version)return GOLDEN_TOURNAMENT_POLICY;
  throw Error('unknown_tournament_policy');
}
export function tournamentPolicyDivisions(version:string) {
  const p=tournamentPolicy(version);
  return [...TOURNAMENT_DIVISIONS,...(p.version===GOLDEN_TOURNAMENT_POLICY.version?GOLDEN_TOURNAMENT_DIVISIONS:[])];
}
export type TournamentClock = Readonly<{ day: number; hour: number; tick: number }>;
export type TournamentPhase = 'announced' | 'registration' | 'locked' | 'playing' | 'settled' | 'archived';
export const TOURNAMENT_PHASES: readonly TournamentPhase[] = ['announced','registration','locked','playing','settled','archived'];
export const uint = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
export const tournamentIdOk = (s: unknown): s is string => typeof s === 'string' && /^[a-z][a-z0-9_-]{0,95}$/.test(s);
/** Real authenticated player IDs are UUIDs; authored config IDs retain their stricter grammar. */
export const tournamentActorIdOk = (s:unknown):s is string => typeof s==='string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/.test(s);
export function clockHour(c: TournamentClock): number {
  if (!uint(c.day) || !uint(c.hour) || c.hour >= 12 || !uint(c.tick) || !Number.isSafeInteger(c.day * 12 + c.hour)) throw Error('invalid_tournament_clock');
  return c.day * 12 + c.hour;
}
export function divisionForStage(raw: CultivationStage,policyVersion:string=TOURNAMENT_POLICY.version): TournamentDivisionId | undefined {
  const stage = parseCultivationStage(raw);
  const policy=tournamentPolicy(policyVersion),golden=policy.version===GOLDEN_TOURNAMENT_POLICY.version;
  if (!stage || (stage.realmId !== 'qi' && stage.realmId !== 'foundation'&&!(golden&&stage.realmId==='golden'))) return;
  const rank = rankOf(stage);
  return tournamentPolicyDivisions(policyVersion).find(d => rank >= d.minRank && rank <= d.maxRank)?.id;
}
export function tournamentPhaseAt(startDay: number, clock: TournamentClock): TournamentPhase {
  const offset = clockHour(clock) - startDay * 12;
  if (offset < 0) throw Error('clock_rollback');
  return offset < 1 ? 'announced' : offset < 12 ? 'registration' : offset < 13 ? 'locked'
    : offset < 72 ? 'playing' : offset < 84 ? 'settled' : 'archived';
}
/** Prepared light-step skill, not evade chance and not a new persisted player statistic. */
export function tournamentAgility(unit: Unit): number { return unit.abilities.includes('art_step') ? 1 : 0; }
