import {consumableAbilityId} from '../battle/command-id.ts';
import {parseCultivationStage} from '../cultivation/stage.ts';
import {parsePgxRequestBase} from '../sect-affiliation.ts';
import type {GrantScope} from '../sect-affiliation.ts';
import type {Command} from '../battle/types.ts';
import type {CompetitionClock,CompetitionPhase,PgxDivisionId,PgxCompetitionConfig,CompetitionRewardPolicy,PgxCompetitionRequest,AwardKind} from './types.ts';

export const PGX_COMPETITION_POLICY = Object.freeze({version:'pgx-tournament-v3' as const,hoursPerDay:12 as const,
  cycleHours:336 as const,registrationAt:1 as const,lockAt:84 as const,playingAt:85 as const,settleAt:252 as const,maxEntrants:10,maxOpponents:3,maxRounds:30});
export const COMPETITION_DIVISIONS:readonly PgxDivisionId[] = Object.freeze(['golden_early','golden_middle','golden_late','nascent_early','nascent_middle','nascent_late','spirit_early','spirit_middle','spirit_late']);
export const AWARD_KINDS:readonly AwardKind[] = Object.freeze(['participation','performance','first_clear','honor','qualification']);
export const uint=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0;
export const idOk=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(x)&&!['constructor','prototype','__proto__'].includes(x);
export function requireThat(value:unknown,reason:string):asserts value {if(!value)throw Error(reason);}
export function divisionForStage(raw:unknown):PgxDivisionId|undefined {
  const s=parseCultivationStage(raw);if(!s||!['golden','nascent','spirit'].includes(s.realmId))return;
  return `${s.realmId}_${s.layer<=3?'early':s.layer<=6?'middle':'late'}` as PgxDivisionId;
}
export function competitionHour(c:CompetitionClock):number {
  requireThat(c&&uint(c.day)&&uint(c.hour)&&c.hour<12&&uint(c.tick),'invalid_clock');
  const h=c.day*12+c.hour;requireThat(uint(h),'invalid_clock');return h;
}
export function competitionEpoch(c:CompetitionClock):number {
  const h=(Math.floor(competitionHour(c)/12)+1)*12;requireThat(uint(h),'invalid_clock');return h;
}
export function competitionPhaseAt(start:number,c:CompetitionClock):CompetitionPhase {
  const h=competitionHour(c)-start;requireThat(uint(start)&&h>=0,'before_epoch');
  return h<1?'announced':h<84?'registration':h<85?'locked':h<252?'playing':h<336?'settled':'archived';
}
/** Shape reader avoids getters and inherited keys at the Action boundary. */
function shape(raw:unknown):Record<string,unknown>|undefined {
  if(!raw||typeof raw!=='object'||Array.isArray(raw))return;
  if(![Object.prototype,null].includes(Object.getPrototypeOf(raw)))return;
  const d=Object.getOwnPropertyDescriptors(raw);if(Reflect.ownKeys(raw).some(k=>typeof k!=='string'||!('value' in d[k]!)||!d[k]!.enumerable))return;
  return Object.fromEntries(Object.entries(d).map(([k,v])=>[k,v.value]));
}
export function parseCompetitionCommand(raw:unknown):Command|undefined {
  const r=shape(raw);if(!r)return;
  if(r.t==='ability')return Object.keys(r).length===2&&(idOk(r.id)||consumableAbilityId(r.id))?{t:'ability',id:r.id}:undefined;
  return Object.keys(r).length===1&&typeof r.t==='string'&&['attack','defend','flee','auto'].includes(r.t)?{t:r.t} as Command:undefined;
}
export function parseCompetitionRequest(raw:unknown):PgxCompetitionRequest|undefined {
  const r=shape(raw);if(!r)return;
  const b=parsePgxRequestBase({version:r.version,requestId:r.requestId,expectedRevision:r.expectedRevision});
  if(!b.ok||r.kind!=='competition'||!idOk(r.competitionId)||!idOk(r.seasonId))return;
  const keys=['version','requestId','expectedRevision','kind','competitionId','seasonId','op'];
  if(r.op==='register'){keys.push('divisionId');if(!COMPETITION_DIVISIONS.includes(r.divisionId as PgxDivisionId))return;}
  else if(r.op==='start_pair'){keys.push('npcId');if(!idOk(r.npcId))return;}
  else if(r.op==='claim'){keys.push('awardKind');if(!AWARD_KINDS.includes(r.awardKind as AwardKind))return;}
  else if(r.op==='recover_exit'){keys.push('matchId');if(!idOk(r.matchId))return;}
  else if(r.op==='battle_cmd'){
    keys.push('matchId','battleId','bout','round','command');
    if(!idOk(r.matchId)||typeof r.battleId!=='string'||r.battleId.length>240||!uint(r.bout)||r.bout<1||r.bout>3||!uint(r.round)||r.round<1||r.round>30||!parseCompetitionCommand(r.command))return;
  }else if(r.op!=='withdraw')return;
  if(Object.keys(r).length!==keys.length||Object.keys(r).some(k=>!keys.includes(k)))return;
  return structuredClone(r) as unknown as PgxCompetitionRequest;
}
export function parseCompetitionAction(raw:unknown):PgxCompetitionRequest|undefined {
  const r=shape(raw);return r&&Object.keys(r).length===2&&r.type==='pgx'?parseCompetitionRequest(r.pgx):undefined;
}
export function validateCompetitionConfig(c:PgxCompetitionConfig,p:CompetitionRewardPolicy):void {
  requireThat(c?.version===1&&c.policyVersion===PGX_COMPETITION_POLICY.version,'unknown_policy');
  requireThat(['branch_meet','head_tournament','cross_forum'].includes(c.kind),'invalid_kind');
  requireThat([c.competitionId,c.hostInstitutionId,c.venueId,c.returnAnchorId,c.rewardPolicyId,c.opponentPoolId,c.visibilityContentId].every(idOk),'invalid_config_id');
  requireThat(Array.isArray(c.cohostInstitutionIds)&&c.cohostInstitutionIds.every(idOk)&&!c.cohostInstitutionIds.includes(c.hostInstitutionId)&&new Set(c.cohostInstitutionIds).size===c.cohostInstitutionIds.length,'invalid_cohosts');
  requireThat(c.venueId!==c.returnAnchorId,'invalid_return_anchor');
  const clock=c.seasonClock;
  requireThat(clock&&clock.hoursPerDay===12&&clock.cycleHours===336&&clock.registrationAt===1&&clock.lockAt===84&&clock.playingAt===85&&clock.settleAt===252,'invalid_season_clock');
  requireThat(Array.isArray(c.divisions)&&c.divisions.length>0&&new Set(c.divisions).size===c.divisions.length&&c.divisions.every(d=>COMPETITION_DIVISIONS.includes(d)),'invalid_divisions');
  const allowed=c.kind==='branch_meet'?['golden']:c.kind==='head_tournament'?['golden','nascent']:['nascent','spirit'];
  requireThat(c.divisions.every(d=>allowed.includes(d.split('_')[0]!)),'kind_division_mismatch');
  requireThat(c.officials&&Object.keys(c.officials).length===4&&['registration','referee','medical','records'].every(k=>{
    const o=c.officials[k as keyof typeof c.officials];return o&&idOk(o.npcId)&&idOk(o.locationId);
  }),'invalid_officials');
  requireThat(Array.isArray(c.qualificationRoutes)&&c.qualificationRoutes.length>0&&new Set(c.qualificationRoutes.map(r=>r.id)).size===c.qualificationRoutes.length,'invalid_routes');
  for(const r of c.qualificationRoutes)requireThat(idOk(r.id)&&idOk(r.sourceInstitutionId)&&typeof r.allowIndependent==='boolean'&&Array.isArray(r.representingSectIds)&&r.representingSectIds.every(idOk),'invalid_route');
  requireThat(Array.isArray(c.opponents)&&new Set(c.opponents.map(o=>o.npcId)).size===c.opponents.length,'invalid_opponents');
  for(const o of c.opponents)requireThat(idOk(o.npcId)&&c.divisions.includes(o.divisionId)&&['entrant','reserve'].includes(o.kind),'invalid_opponent');
  for(const d of c.divisions)requireThat(c.opponents.filter(o=>o.divisionId===d&&o.kind==='entrant').length===3,'three_opponents_required');
  requireThat(p?.version===1&&p.id===c.rewardPolicyId&&idOk(p.policyFamily)&&p.divisions,'missing_reward_policy');
  for(const d of c.divisions as readonly PgxDivisionId[])for(const k of AWARD_KINDS){
    const b=p.divisions[d]?.[k];requireThat(b&&[b.low,b.cult,b.contribution,b.honor].every(uint)&&b.items&&typeof b.items==='object'&&!Array.isArray(b.items),'invalid_reward');
    requireThat(Object.entries(b.items).every(([id,n])=>idOk(id)&&uint(n)&&n>0),'invalid_reward_item');
    requireThat((k==='honor'||b.honor===0)&&(k==='qualification'||b.qualification===null),'invalid_reward_kind');
    if(b.qualification!==null){const q=b.qualification;requireThat(q&&idOk(q.institutionId)&&idOk(q.programId)&&Array.isArray(q.scopes)&&q.scopes.length>0&&q.scopes.every((s:GrantScope)=>['enter','study','commission','exchange','craft','dungeon','compete'].includes(s.capability)&&idOk(s.resourceId)),'invalid_reward_qualification');}
  }
}

/** Display metadata only; the division itself remains locked by the rules. */
export function competitionDivisionName(id:PgxDivisionId):string{const [realm,band]=id.split("_");return ({golden:"金丹",nascent:"元婴",spirit:"化神"}[realm as "golden"]??"本届")+({early:"初期",middle:"中期",late:"后期"}[band as "early"]??"档");}
