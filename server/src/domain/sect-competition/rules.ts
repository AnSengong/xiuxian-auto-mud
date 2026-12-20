/** Pure v3 plans. The future Repository/Gateway owns authenticated inputs, request replay and atomic commits. */
import {parseCultivationStage} from '../cultivation/stage.ts';
import {resolvePgxAccess} from '../sect-permissions.ts';
import type {BattleContent,Unit} from '../battle/types.ts';
import {AWARD_KINDS,competitionHour,competitionPhaseAt,divisionForStage,idOk,parseCompetitionRequest,requireThat,uint,validateCompetitionConfig} from './policy.ts';
import {competitionBattleId,competitionMatchResult,createCompetitionMatch,recoverCompetitionMatch,stepCompetitionMatch,validateCompetitionUnit} from './match.ts';
import type {AwardKind,CompetitionActor,CompetitionAward,CompetitionClock,CompetitionEffect,CompetitionEntry,CompetitionFlags,CompetitionMatch,CompetitionMatchProof,CompetitionMatchStep,CompetitionNpc,CompetitionPlan,CompetitionRequestFor,CompetitionRewardPolicy,CompetitionSeason,PgxCompetitionConfig,PgxCompetitionRequest,RewardBundle} from './types.ts';

const no=(reason:string):{ok:false;reason:string}=>({ok:false,reason});
const enabled=(f:CompetitionFlags)=>f?.pgxEnabled===true&&f.competitionsEnabled===true;
function attempt<T>(fn:()=>CompetitionPlan<T>):CompetitionPlan<T>{try{return fn();}catch(e){return no(e instanceof Error?e.message:'invalid_season');}}
function guard(s:CompetitionSeason,clock:CompetitionClock):void{
  requireThat(s?.version===1&&s.policyVersion==='pgx-tournament-v3','unknown_policy');
  validateCompetitionConfig(s.configSnapshot,s.rewardPolicySnapshot);
  requireThat(idOk(s.worldId)&&idOk(s.seasonId)&&s.competitionId===s.configSnapshot.competitionId&&uint(s.revision)&&uint(s.seasonNo)&&uint(s.epochWorldHour)&&s.epochWorldHour%12===0&&s.startWorldHour===s.epochWorldHour+s.seasonNo*336,'invalid_season');
  requireThat(competitionHour(clock)>=competitionHour(s.lastClock)&&clock.tick>=s.lastClock.tick,'clock_rollback');
  requireThat(Array.isArray(s.entries)&&s.entries.length<=10&&new Set(s.entries.map(e=>e.ownerId)).size===s.entries.length&&s.entries.every(e=>uint(e.revision)&&s.configSnapshot.divisions.includes(e.divisionId)),'invalid_entries');
}
function ready(s:CompetitionSeason,c:CompetitionClock):CompetitionSeason{guard(s,c);const n=structuredClone(s);n.lastClock={...c};n.phase=competitionPhaseAt(n.startWorldHour,c);return n;}
function done<T>(s:CompetitionSeason,n:CompetitionSeason,value:T,ownerId?:string):CompetitionPlan<T>{
  n.revision=s.revision+1;requireThat(uint(n.revision),'revision_overflow');
  const before=ownerId?s.entries.find(e=>e.ownerId===ownerId):undefined;
  if(before){const e=n.entries.find(e=>e.ownerId===ownerId)!;e.revision=before.revision+1;requireThat(uint(e.revision),'revision_overflow');}
  requireThat(n.entries.every(e=>uint(e.revision)),'revision_overflow');
  return {ok:true,season:n,expectedRevision:s.revision,...(before?{expectedEntryRevision:{ownerId:before.ownerId,revision:before.revision}}:{}),value};
}
function replay<T>(s:CompetitionSeason,value:T):CompetitionPlan<T>{return {ok:true,season:structuredClone(s),expectedRevision:s.revision,value};}
function request(s:CompetitionSeason,r:PgxCompetitionRequest,op:PgxCompetitionRequest['op'],revision:number):void{
  requireThat(parseCompetitionRequest(r)?.op===op,'invalid_request');
  requireThat(r.competitionId===s.competitionId&&r.seasonId===s.seasonId,'scope_mismatch');
  requireThat(r.expectedRevision===revision,'stale');
}
function actorScope(s:CompetitionSeason,a:CompetitionActor):void{
  requireThat(a?.access?.worldId===s.worldId&&idOk(a.access.ownerId),'scope_mismatch');
  requireThat(a.formalSectId===null||idOk(a.formalSectId),'invalid_identity');
}
function entryOf(s:CompetitionSeason,a:CompetitionActor):CompetitionEntry{
  actorScope(s,a);const e=s.entries.find(e=>e.ownerId===a.access.ownerId);requireThat(e,'not_registered');return e;
}
function boundAccess(s:CompetitionSeason,a:CompetitionActor,e?:CompetitionEntry){
  return resolvePgxAccess(a.access,s.configSnapshot.hostInstitutionId,'compete',s.competitionId,e?{grantId:e.grantId,grantRevision:e.grantRevision}:undefined);
}
function representationValid(e:CompetitionEntry,a:CompetitionActor):boolean{return e.representative.kind==='independent'||e.representative.sectId===a.formalSectId;}
function endEntry(e:CompetitionEntry,status:CompetitionEntry['status']):void{
  e.status=status;for(const row of e.schedule)if(!row.started&&!row.result)row.result={outcome:'not_started',realWin:false,playedBouts:0};
}
function markRecovery(s:CompetitionSeason,e:CompetitionEntry,a:CompetitionActor,reason:'expired'|'feature_off'|'incompatible'|null):void{
  if(reason==='feature_off'){s.closed=true;endEntry(e,'cancelled');}
  else if(reason==='expired')endEntry(e,'cancelled');
  else if(reason==='incompatible')endEntry(e,divisionForStage(a.stage)!==e.divisionId?'promoted_out':'permission_ended');
}
export function createCompetitionSeason(input:{config:PgxCompetitionConfig;rewardPolicy:CompetitionRewardPolicy;worldId:string;seasonId:string;epochWorldHour:number;clock:CompetitionClock;seed:number;flags:CompetitionFlags}):CompetitionPlan<undefined>{
  return attempt(()=>{
    const {config:c,rewardPolicy:p,epochWorldHour:epoch,clock}=input;validateCompetitionConfig(c,p);
    requireThat(enabled(input.flags),'feature_off');requireThat(idOk(input.worldId)&&idOk(input.seasonId)&&input.seasonId.length<=60&&uint(input.seed)&&input.seed<=0xffffffff,'invalid_identity');
    const h=competitionHour(clock);requireThat(uint(epoch)&&epoch%12===0&&h>=epoch,'before_epoch');
    const seasonNo=Math.floor((h-epoch)/336),startWorldHour=epoch+seasonNo*336;
    const s:CompetitionSeason={version:1,worldId:input.worldId,seasonId:input.seasonId,competitionId:c.competitionId,policyVersion:'pgx-tournament-v3',seasonNo,epochWorldHour:epoch,startWorldHour,lastClock:{...clock},phase:competitionPhaseAt(startWorldHour,clock),revision:0,configSnapshot:structuredClone(c),rewardPolicySnapshot:structuredClone(p),rosterSnapshot:[],rosterLocked:false,seed:input.seed,entries:[],awardEntitlements:[],awardsPrepared:false,closed:false,publicationReceiptId:null};
    // expectedRevision -1 denotes a new row; STORE must use INSERT uniqueness, never UPDATE a prior season.
    return {ok:true,season:s,expectedRevision:-1,value:undefined};
  });
}
export function advanceCompetitionSeason(s:CompetitionSeason,c:CompetitionClock):CompetitionPlan{return attempt(()=>done(s,ready(s,c),undefined));}
export function registerCompetition(s:CompetitionSeason,c:CompetitionClock,a:CompetitionActor,r:CompetitionRequestFor<'register'>,flags:CompetitionFlags):CompetitionPlan<{entry:CompetitionEntry}>{
  return attempt(()=>{
    const n=ready(s,c);actorScope(s,a);request(s,r,'register',s.revision);
    requireThat(enabled(flags)&&!s.closed,'feature_off');requireThat(a.known===true,'unavailable');
    requireThat(n.phase==='registration'&&!n.rosterLocked,'registration_closed');
    requireThat(!n.entries.some(e=>e.ownerId===a.access.ownerId),'already_registered');requireThat(n.entries.length<10,'capacity');
    requireThat(a.busy===false&&a.otherActiveCompetition===false,'busy');
    requireThat(a.locationId===s.configSnapshot.officials.registration.locationId&&a.registrationAvailable===true,'not_present');
    const stage=parseCultivationStage(a.stage),division=divisionForStage(a.stage);
    requireThat(stage&&division===r.divisionId&&s.configSnapshot.divisions.includes(division),'division_unavailable');
    const access=boundAccess(s,a);requireThat(access.allowed,access.allowed?'':access.code);
    const route=s.configSnapshot.qualificationRoutes.find(route=>a.qualificationReceipts.some(proof=>proof.routeId===route.id&&a.access.sourceReceiptRefs.some(src=>src.id===proof.sourceReceiptId&&!src.sealed&&src.worldId===s.worldId&&src.ownerId===a.access.ownerId&&src.institutionId===route.sourceInstitutionId))&&(route.allowIndependent||a.formalSectId!==null&&route.representingSectIds.includes(a.formalSectId)));
    requireThat(route,'qualification_required');
    const qualification=a.qualificationReceipts.find(p=>p.routeId===route.id&&a.access.sourceReceiptRefs.some(src=>src.id===p.sourceReceiptId&&!src.sealed&&src.institutionId===route.sourceInstitutionId))!;
    const representative=a.formalSectId!==null&&route.representingSectIds.includes(a.formalSectId)?{kind:'sect' as const,sectId:a.formalSectId}:{kind:'independent' as const};
    const e:CompetitionEntry={ownerId:a.access.ownerId,revision:0,registeredStage:stage,divisionId:division,representative,hostInstitutionId:s.configSnapshot.hostInstitutionId,grantId:access.grantId,grantRevision:access.grantRevision,sourceReceiptId:access.sourceReceiptId,qualificationReceiptId:qualification.sourceReceiptId,requestId:r.requestId,registeredWorldHour:competitionHour(c),status:'registered',schedule:[]};
    n.entries.push(e);return done(s,n,{entry:structuredClone(e)});
  });
}
export function withdrawCompetition(s:CompetitionSeason,c:CompetitionClock,a:CompetitionActor,r:CompetitionRequestFor<'withdraw'>):CompetitionPlan{
  return attempt(()=>{
    const n=ready(s,c),e=entryOf(n,a);request(s,r,'withdraw',e.revision);
    requireThat(['registration','locked','playing'].includes(n.phase)&&!s.closed,'season_closed');
    requireThat(e.status==='registered','entry_ended');requireThat(!e.schedule.some(m=>m.started&&!m.result),'match_busy');
    endEntry(e,'withdrawn');return done(s,n,undefined,e.ownerId);
  });
}
export function lockCompetition(s:CompetitionSeason,c:CompetitionClock,npcs:ReadonlyMap<string,CompetitionNpc>,officialsAvailable:ReadonlySet<string>,content:BattleContent,flags:CompetitionFlags):CompetitionPlan{
  return attempt(()=>{
    const n=ready(s,c);requireThat(enabled(flags)&&!n.closed,'feature_off');
    if(n.rosterLocked)return replay(s,undefined);
    requireThat(['locked','playing'].includes(n.phase),'not_lock_time');
    requireThat(Object.values(n.configSnapshot.officials).every(o=>officialsAvailable.has(o.npcId)),'official_unavailable');
    n.entries.sort((a,b)=>a.ownerId<b.ownerId?-1:a.ownerId>b.ownerId?1:0);
    for(const division of n.configSnapshot.divisions){
      const defs=n.configSnapshot.opponents.filter(o=>o.divisionId===division).sort((a,b)=>a.kind===b.kind?0:a.kind==='entrant'?-1:1);
      const selected=defs.filter(d=>{const npc=npcs.get(d.npcId);if(!npc||npc.npcId!==d.npcId||npc.available!==true||divisionForStage(npc.stage)!==division)return false;try{validateCompetitionUnit(npc.unit,'enemy',npc.npcId,content);return true;}catch{return false;}}).slice(0,3);
      const entries=n.entries.filter(e=>e.divisionId===division&&e.status==='registered');
      if(selected.length!==3){for(const e of entries){endEntry(e,'cancelled');e.revision++;}continue;}
      for(const d of selected){const npc=npcs.get(d.npcId)!;n.rosterSnapshot.push({npcId:d.npcId,kind:d.kind,stage:parseCultivationStage(npc.stage)!,unit:structuredClone(npc.unit)});}
      for(const e of entries){const i=n.entries.indexOf(e);e.schedule=selected.map((npc,j)=>({npcId:npc.npcId,matchId:`m_${n.seasonId}_${i}_${j}`,seed:(n.seed+n.seasonNo*101+i*31+j)>>>0,started:false,result:null}));e.revision++;}
    }
    n.rosterLocked=true;if(n.entries.length&&n.entries.every(e=>e.status!=='registered'))n.closed=true;
    return done(s,n,undefined);
  });
}
export type PairStart={kind:'started';match:CompetitionMatch}|{kind:'entry_ended';reason:'promoted_out'|'permission_ended'};
export function startCompetitionPair(s:CompetitionSeason,c:CompetitionClock,a:CompetitionActor,r:CompetitionRequestFor<'start_pair'>,player:Unit,currentNpc:CompetitionNpc,content:BattleContent,flags:CompetitionFlags):CompetitionPlan<PairStart>{
  return attempt<PairStart>(()=>{
    const n=ready(s,c),e=entryOf(n,a);request(s,r,'start_pair',e.revision);
    requireThat(enabled(flags)&&!n.closed,'feature_off');requireThat(n.phase==='playing'&&n.rosterLocked,'not_playing');requireThat(e.status==='registered','entry_ended');
    requireThat(!e.schedule.some(m=>m.started&&!m.result)&&a.busy===false&&!a.otherActiveCompetition,'match_busy');
    requireThat(a.locationId===n.configSnapshot.venueId&&a.refereeAvailable===true,'not_present');
    requireThat(divisionForStage(a.stage)!==undefined,'invalid_stage');
    if(divisionForStage(a.stage)!==e.divisionId){endEntry(e,'promoted_out');return done(s,n,{kind:'entry_ended',reason:'promoted_out'},e.ownerId);}
    if(!boundAccess(s,a,e).allowed||!representationValid(e,a)){endEntry(e,'permission_ended');return done(s,n,{kind:'entry_ended',reason:'permission_ended'},e.ownerId);}
    const row=e.schedule.find(m=>m.npcId===r.npcId),npc=n.rosterSnapshot.find(x=>x.npcId===r.npcId);
    requireThat(row&&npc&&!row.started&&!row.result,'match_unavailable');
    requireThat(currentNpc.npcId===r.npcId&&currentNpc.available===true&&divisionForStage(currentNpc.stage)===e.divisionId,'opponent_unavailable');
    const match=createCompetitionMatch({worldId:n.worldId,competitionId:n.competitionId,seasonId:n.seasonId,seasonNo:n.seasonNo,ownerId:e.ownerId,npcId:row.npcId,divisionId:e.divisionId,matchId:row.matchId,seed:row.seed,policyVersion:n.policyVersion},player,npc.unit,{hp:player.hp,mp:player.mp},n.startWorldHour+252,content);
    row.started=true;return done(s,n,{kind:'started',match},e.ownerId);
  });
}
export function recordCompetitionPair(s:CompetitionSeason,c:CompetitionClock,proof:CompetitionMatchProof):CompetitionPlan<{replay:boolean}>{
  return attempt<{replay:boolean}>(()=>{
    const n=ready(s,c),result=competitionMatchResult(proof);requireThat(result,'untrusted_result');
    requireThat(result.worldId===s.worldId&&result.competitionId===s.competitionId&&result.seasonId===s.seasonId&&result.seasonNo===s.seasonNo&&result.policyVersion===s.policyVersion,'scope_mismatch');
    const e=n.entries.find(x=>x.ownerId===result.ownerId),row=e?.schedule.find(x=>x.matchId===result.matchId);
    requireThat(e&&row&&row.started&&row.npcId===result.npcId&&row.seed===result.seed&&e.divisionId===result.divisionId,'unknown_match');
    if(row.result){requireThat(JSON.stringify(row.result)===JSON.stringify(result),'result_conflict');return replay(s,{replay:true});}
    requireThat(!n.awardsPrepared&&(n.phase==='playing'||result.outcome==='forfeited'),'season_closed');
    requireThat(e.status==='registered'||result.outcome==='forfeited','entry_ended');
    row.result=result;
    if(e.status==='registered'&&e.schedule.every(x=>x.result))e.status='completed';
    return done(s,n,{replay:false},e.ownerId);
  });
}
/** One pure plan for a current v3 battle command, including abnormal stage/permission recovery. */
export function playCompetitionPair(s:CompetitionSeason,c:CompetitionClock,a:CompetitionActor,m:CompetitionMatch,r:CompetitionRequestFor<'battle_cmd'>,content:BattleContent,flags:CompetitionFlags,currentMax:{hp:number;mp:number}):CompetitionPlan<Extract<CompetitionMatchStep,{ok:true}>>{
  return attempt(()=>{
    const n=ready(s,c),e=entryOf(n,a);request(s,r,'battle_cmd',m.revision);
    requireThat(m.worldId===s.worldId&&m.seasonId===s.seasonId&&m.ownerId===e.ownerId&&e.schedule.some(row=>row.matchId===m.matchId&&row.started&&!row.result),'unknown_match');
    requireThat(r.matchId===m.matchId,'scope_mismatch');
    requireThat(r.battleId===competitionBattleId(m)&&r.bout===m.bout&&r.round===m.battle.round,'stale');
    requireThat(Number.isFinite(currentMax.hp)&&currentMax.hp>0&&Number.isFinite(currentMax.mp)&&currentMax.mp>=0,'invalid_restore');
    const incompatible=!m.contentSnapshot||divisionForStage(a.stage)!==e.divisionId||!boundAccess(s,a,e).allowed||!representationValid(e,a)||a.locationId!==s.configSnapshot.venueId;
    const reason=!enabled(flags)||n.closed?'feature_off':incompatible?'incompatible':competitionHour(c)>=m.deadlineHour?'expired':null;
    const step=reason?recoverCompetitionMatch(m,r.expectedRevision,reason,competitionHour(c),currentMax):stepCompetitionMatch(m,r,competitionHour(c),content);
    requireThat(step.ok,step.ok?'':step.reason);
    if(step.restore)step.restore={hp:Math.min(step.restore.hp,currentMax.hp),mp:Math.min(step.restore.mp,currentMax.mp)};
    if(step.proof){const recorded=recordCompetitionPair(s,c,step.proof);requireThat(recorded.ok,recorded.ok?'':recorded.reason);const result=recorded.season.entries.find(x=>x.ownerId===e.ownerId)!;
      markRecovery(recorded.season,result,a,reason);
      return {...recorded,value:step};}
    return done(s,n,step);
  });
}
/** User-visible recovery intent is permitted only for an existing match requiring system recovery. */
export function recoverCompetitionPair(s:CompetitionSeason,c:CompetitionClock,a:CompetitionActor,m:CompetitionMatch,r:CompetitionRequestFor<'recover_exit'>,flags:CompetitionFlags,currentMax:{hp:number;mp:number}):CompetitionPlan<Extract<CompetitionMatchStep,{ok:true}>>{
  return attempt(()=>{
    ready(s,c);const e=entryOf(s,a);request(s,r,'recover_exit',m.revision);
    requireThat(m.worldId===s.worldId&&m.seasonId===s.seasonId&&m.ownerId===e.ownerId&&r.matchId===m.matchId&&e.schedule.some(row=>row.matchId===m.matchId&&row.started&&!row.result),'unknown_match');
    const incompatible=!m.contentSnapshot||divisionForStage(a.stage)!==e.divisionId||!boundAccess(s,a,e).allowed||!representationValid(e,a)||a.locationId!==s.configSnapshot.venueId;
    const reason=!enabled(flags)||s.closed?'feature_off':incompatible?'incompatible':competitionHour(c)>=m.deadlineHour?'expired':null;
    requireThat(reason,'recovery_unavailable');
    const step=recoverCompetitionMatch(m,r.expectedRevision,reason,competitionHour(c),currentMax);requireThat(step.ok,step.ok?'':step.reason);
    const recorded=recordCompetitionPair(s,c,step.proof!);requireThat(recorded.ok,recorded.ok?'':recorded.reason);
    markRecovery(recorded.season,recorded.season.entries.find(x=>x.ownerId===e.ownerId)!,a,reason);
    return {...recorded,value:step};
  });
}
/** Explicit OFF/deadline close requires every active persisted match; no synthetic winner/partial commit. */
export function closeCompetition(s:CompetitionSeason,c:CompetitionClock,matches:readonly CompetitionMatch[],currentMax:ReadonlyMap<string,{hp:number;mp:number}>,reason:'feature_off'|'expired'):CompetitionPlan<{recoveries:Extract<CompetitionMatchStep,{ok:true}>[]}>{
  return attempt(()=>{
    const n=ready(s,c);if(reason==='expired')requireThat(competitionHour(c)>=n.startWorldHour+252,'not_expired');
    const active=n.entries.flatMap(e=>e.schedule.filter(m=>m.started&&!m.result).map(m=>({e,m}))),recoveries:Extract<CompetitionMatchStep,{ok:true}>[]=[];
    requireThat(matches.length===active.length&&new Set(matches.map(m=>m.matchId)).size===matches.length,'active_match_set_mismatch');
    for(const {e,m:row}of active){const m=matches.find(m=>m.matchId===row.matchId);requireThat(m&&m.worldId===s.worldId&&m.seasonId===s.seasonId&&m.ownerId===e.ownerId&&m.npcId===row.npcId&&m.seed===row.seed,'active_match_missing');
      const max=currentMax.get(e.ownerId);requireThat(max,'restore_context_missing');const step=recoverCompetitionMatch(m,m.revision,reason,competitionHour(c),max);requireThat(step.ok,step.ok?'':step.reason);row.result=competitionMatchResult(step.proof!)!;recoveries.push(step);}
    if(n.closed&&!active.length&&!n.entries.some(e=>e.status==='registered'))return replay(s,{recoveries:[]});
    for(const e of n.entries)if(e.status==='registered'){endEntry(e,'cancelled');e.revision++;}
    n.closed=true;return done(s,n,{recoveries});
  });
}
function completedPairs(e:CompetitionEntry){return e.schedule.filter(m=>m.result&&m.result.playedBouts>0&&m.result.outcome!=='forfeited'&&m.result.outcome!=='not_started');}
export function competitionStandings(s:CompetitionSeason):{ownerId:string;divisionId:CompetitionEntry['divisionId'];wins:number;bouts:number;rank:number|null}[]{
  const rows=s.entries.map(e=>({ownerId:e.ownerId,divisionId:e.divisionId,wins:e.schedule.filter(m=>m.result?.realWin).length,bouts:e.schedule.reduce((sum,m)=>sum+(m.result&&'ends' in m.result&&m.result.outcome!=='forfeited'?m.result.ends.filter(x=>x==='player_won').length:0),0),eligible:completedPairs(e).length>0}));
  return rows.map(e=>({ownerId:e.ownerId,divisionId:e.divisionId,wins:e.wins,bouts:e.bouts,rank:e.eligible?1+rows.filter(o=>o.eligible&&o.divisionId===e.divisionId&&(o.wins>e.wins||o.wins===e.wins&&o.bouts>e.bouts)).length:null}));
}
export const firstClearKey=(s:CompetitionSeason,ownerId:string):string=>JSON.stringify([ownerId,s.competitionId,s.rewardPolicySnapshot.policyFamily]);
function multiplied(b:RewardBundle,count:number):RewardBundle{
  const n=structuredClone(b);for(const k of ['low','cult','contribution','honor'] as const){n[k]*=count;requireThat(uint(n[k]),'reward_overflow');}
  n.items=Object.fromEntries(Object.entries(n.items).map(([key,v])=>{requireThat(uint(v*count),'reward_overflow');return [key,v*count];}));return n;
}
export function settleCompetition(s:CompetitionSeason,c:CompetitionClock,claimedFirstClears:ReadonlySet<string>):CompetitionPlan<{replay:boolean}>{
  return attempt<{replay:boolean}>(()=>{
    const n=ready(s,c);requireThat(n.closed||['settled','archived'].includes(n.phase),'not_settlement_time');
    if(n.awardsPrepared)return replay(s,{replay:true});
    requireThat(!n.entries.some(e=>e.schedule.some(m=>m.started&&!m.result)),'active_match_requires_recovery');
    for(const e of n.entries){
      for(const row of e.schedule)if(!row.result)row.result={outcome:'not_started',realWin:false,playedBouts:0};
      const played=completedPairs(e),full=played.length===3&&e.schedule.length===3,wins=played.filter(m=>m.result!.realWin).length;
      const counts:Record<AwardKind,number>={participation:played.length?1:0,performance:wins,first_clear:full&&!claimedFirstClears.has(firstClearKey(n,e.ownerId))?1:0,honor:full&&wins===3&&e.status==='completed'&&e.representative.kind==='sect'?1:0,qualification:full?1:0};
      for(const k of AWARD_KINDS)if(counts[k]){
        const bundle=multiplied(n.rewardPolicySnapshot.divisions[e.divisionId]![k],counts[k]);
        const beneficiaryId=k==='honor'&&e.representative.kind==='sect'?e.representative.sectId:e.ownerId;
        const award:CompetitionAward={key:JSON.stringify([n.worldId,n.competitionId,n.seasonNo,e.ownerId,k,beneficiaryId]),ownerId:e.ownerId,awardKind:k,beneficiaryId,divisionId:e.divisionId,bundle,firstClearKey:k==='first_clear'?firstClearKey(n,e.ownerId):null,sourceMatchIds:played.map(m=>m.matchId),claimed:false};n.awardEntitlements.push(award);
      }
      if(e.status==='registered')e.status='completed';e.revision++;
    }
    n.awardsPrepared=true;return done(s,n,{replay:false});
  });
}
export interface ClaimHistory {firstClears:ReadonlySet<string>;qualifications:ReadonlySet<string>}
export function claimCompetitionAward(s:CompetitionSeason,c:CompetitionClock,a:CompetitionActor,r:CompetitionRequestFor<'claim'>,history:ClaimHistory):CompetitionPlan<{replay:boolean;effects:CompetitionEffect[];businessKey:string}>{
  return attempt(()=>{
    const n=ready(s,c),e=entryOf(n,a);request(s,r,'claim',e.revision);requireThat(n.awardsPrepared,'not_settled');
    const award=n.awardEntitlements.find(x=>x.ownerId===e.ownerId&&x.awardKind===r.awardKind);requireThat(award,'no_award');
    if(award.claimed)return replay(s,{replay:true,effects:[],businessKey:award.key});
    if(award.awardKind==='honor')requireThat(e.representative.kind==='sect'&&a.formalSectId===e.representative.sectId&&award.beneficiaryId===e.representative.sectId,'wrong_sect');
    const effects:CompetitionEffect[]=[],b=award.bundle,suppressed=award.firstClearKey!==null&&history.firstClears.has(award.firstClearKey);
    if(!suppressed){
      if(b.low)effects.push({kind:'currency',ownerId:e.ownerId,currency:'low',amount:b.low});if(b.cult)effects.push({kind:'cultivation',ownerId:e.ownerId,amount:b.cult});
      if(b.contribution)effects.push({kind:'institution_contribution',ownerId:e.ownerId,institutionId:n.configSnapshot.hostInstitutionId,amount:b.contribution});
      if(b.honor)effects.push({kind:'sect_honor',ownerId:e.ownerId,sectId:award.beneficiaryId,amount:b.honor});
      for(const [itemKey,count]of Object.entries(b.items))if(count)effects.push({kind:'item',ownerId:e.ownerId,itemKey,count});
      if(b.qualification&&!history.qualifications.has(JSON.stringify([e.ownerId,b.qualification.institutionId,b.qualification.programId])))effects.push({kind:'qualification',ownerId:e.ownerId,qualification:structuredClone(b.qualification)});
      if(award.firstClearKey)effects.push({kind:'first_clear',businessKey:award.firstClearKey});
    }
    award.claimed=true;return done(s,n,{replay:suppressed,effects,businessKey:award.key},e.ownerId);
  });
}
