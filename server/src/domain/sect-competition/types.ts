import type { CultivationStage } from '../cultivation/stage.ts';
import type { Unit, BattleState, BattleEnd, BattleEvent, Command, AbilityDef, StatusDef } from '../battle/types.ts';
import type { GrantScope, PgxRequestBase } from '../sect-affiliation.ts';
import type { PgxAccessContext } from '../sect-permissions.ts';

export type PgxDivisionId = `${'golden'|'nascent'|'spirit'}_${'early'|'middle'|'late'}`;
export type CompetitionPhase = 'announced'|'registration'|'locked'|'playing'|'settled'|'archived';
export type AwardKind = 'participation'|'performance'|'first_clear'|'honor'|'qualification';
export interface CompetitionClock { day:number; hour:number; tick:number }
export interface CompetitionFlags { pgxEnabled:boolean; competitionsEnabled:boolean }
export interface QualificationReward { institutionId:string; programId:string; scopes:readonly GrantScope[] }
export interface RewardBundle {
  low:number; cult:number; contribution:number; honor:number;
  items:Readonly<Record<string,number>>; qualification:QualificationReward|null;
}
export interface CompetitionRewardPolicy {
  version:1; id:string; policyFamily:string;
  divisions:Partial<Record<PgxDivisionId,Record<AwardKind,RewardBundle>>>;
}
export interface PgxCompetitionConfig {
  version:1; policyVersion:'pgx-tournament-v3'; competitionId:string;
  kind:'branch_meet'|'head_tournament'|'cross_forum'; hostInstitutionId:string;
  cohostInstitutionIds:readonly string[]; venueId:string; returnAnchorId:string;
  officials:Record<'registration'|'referee'|'medical'|'records',{npcId:string;locationId:string}>;
  divisions:readonly PgxDivisionId[];
  qualificationRoutes:readonly {id:string; sourceInstitutionId:string; allowIndependent:boolean; representingSectIds:readonly string[]}[];
  seasonClock:{hoursPerDay:12;cycleHours:336;registrationAt:1;lockAt:84;playingAt:85;settleAt:252};
  rewardPolicyId:string; opponentPoolId:string; visibilityContentId:string;
  opponents:readonly {npcId:string;divisionId:PgxDivisionId;kind:'entrant'|'reserve'}[];
}
export interface CompetitionActor {
  access:PgxAccessContext; stage:unknown; formalSectId:string|null;
  qualificationReceipts:readonly {routeId:string;sourceReceiptId:string}[];
  known:boolean; locationId:string; registrationAvailable:boolean; refereeAvailable:boolean;
  busy:boolean; otherActiveCompetition:boolean;
}
export type CompetitionRepresentative = {kind:'sect';sectId:string}|{kind:'independent'};
export interface CompetitionNpc { npcId:string;stage:unknown;available:boolean;unit:Unit }
export interface CompetitionNpcSnapshot {npcId:string;stage:CultivationStage;unit:Unit;kind:'entrant'|'reserve'}
export type PgxCompetitionRequest = PgxRequestBase & {kind:'competition';competitionId:string;seasonId:string} & (
  |{op:'register';divisionId:PgxDivisionId}|{op:'withdraw'}|{op:'start_pair';npcId:string}
  |{op:'claim';awardKind:AwardKind}|{op:'recover_exit';matchId:string}
  |{op:'battle_cmd';matchId:string;battleId:string;bout:number;round:number;command:Command});
export type CompetitionRequestFor<T extends PgxCompetitionRequest['op']> = Extract<PgxCompetitionRequest,{op:T}>;
export interface CompetitionMatchIdentity {
  worldId:string;competitionId:string;seasonId:string;seasonNo:number;ownerId:string;npcId:string;
  divisionId:PgxDivisionId;matchId:string;seed:number;policyVersion:'pgx-tournament-v3';
}
export interface CompetitionMatch extends CompetitionMatchIdentity {
  version:1;contentSnapshot?:{version:1;abilities:readonly AbilityDef[];statuses:readonly StatusDef[]};revision:number;bout:number;deadlineHour:number;player:Unit;enemy:Unit;
  restore:{hp:number;mp:number};battle:BattleState;ends:BattleEnd[];finished:boolean;
  finishReason:'played'|'withdrawn'|'expired'|'feature_off'|'incompatible'|null;
}
export interface CompetitionMatchResult extends CompetitionMatchIdentity {
  outcome:'player_won'|'player_lost'|'draw'|'forfeited';ends:readonly BattleEnd[];
  realWin:boolean;playedBouts:number;finishReason:NonNullable<CompetitionMatch['finishReason']>;
}
export interface CompetitionMatchProof {readonly kind:'pgx_competition_match_proof'}
export interface CompetitionPair {
  matchId:string;npcId:string;seed:number;started:boolean;
  result:CompetitionMatchResult|{outcome:'not_started';realWin:false;playedBouts:0}|null;
}
export interface CompetitionEntry {
  ownerId:string;revision:number;registeredStage:CultivationStage;divisionId:PgxDivisionId;
  representative:CompetitionRepresentative;hostInstitutionId:string;grantId:string;grantRevision:number;
  sourceReceiptId:string;qualificationReceiptId:string;requestId:string;registeredWorldHour:number;
  status:'registered'|'withdrawn'|'promoted_out'|'permission_ended'|'cancelled'|'completed';
  schedule:CompetitionPair[];
}
export interface CompetitionAward {
  key:string;ownerId:string;awardKind:AwardKind;beneficiaryId:string;divisionId:PgxDivisionId;
  bundle:RewardBundle;firstClearKey:string|null;sourceMatchIds:string[];claimed:boolean;
}
export interface CompetitionSeason {
  version:1;worldId:string;seasonId:string;competitionId:string;policyVersion:'pgx-tournament-v3';
  seasonNo:number;epochWorldHour:number;startWorldHour:number;lastClock:CompetitionClock;
  phase:CompetitionPhase;revision:number;configSnapshot:PgxCompetitionConfig;
  rewardPolicySnapshot:CompetitionRewardPolicy;rosterSnapshot:CompetitionNpcSnapshot[];rosterLocked:boolean;
  seed:number;entries:CompetitionEntry[];awardEntitlements:CompetitionAward[];awardsPrepared:boolean;
  closed:boolean;publicationReceiptId:string|null;
}
export type CompetitionEffect =
  |{kind:'currency';ownerId:string;currency:'low';amount:number}
  |{kind:'cultivation';ownerId:string;amount:number}
  |{kind:'item';ownerId:string;itemKey:string;count:number}
  |{kind:'institution_contribution';ownerId:string;institutionId:string;amount:number}
  |{kind:'sect_honor';ownerId:string;sectId:string;amount:number}
  |{kind:'qualification';ownerId:string;qualification:QualificationReward}
  |{kind:'first_clear';businessKey:string};
export type CompetitionPlan<T=undefined> = {ok:false;reason:string}|{
  ok:true;season:CompetitionSeason;expectedRevision:number;
  expectedEntryRevision?:{ownerId:string;revision:number};value:T;
};
export type CompetitionMatchStep = {ok:false;reason:string}|{
  ok:true;match:CompetitionMatch;expectedRevision:number;consumed:Record<string,number>;
  events:BattleEvent[];proof?:CompetitionMatchProof;restore?:{hp:number;mp:number};
};
