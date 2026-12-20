/** G6-RULE: pure plans. Repository/Runtime must commit the returned revision and effects atomically. */
import { tournamentDivisions, tournamentRosterPreview, validateTournamentConfig,
  type TournamentConfig, type TournamentDivisionId, type TournamentNpcSnapshot } from './data/ch3-tournament.ts';
import { clockHour, divisionForStage, TOURNAMENT_POLICY, GOLDEN_TOURNAMENT_POLICY,tournamentPolicy, tournamentIdOk, tournamentActorIdOk, tournamentPhaseAt,
  type TournamentClock, type TournamentPhase, uint } from './ch3-tournament-policy.ts';
import { createTournamentMatch, tournamentMatchResult, type TournamentMatch,
  type TournamentMatchProof, type TournamentMatchResult } from './ch3-tournament-match.ts';
import type { CultivationStage } from './cultivation/stage.ts';
import type { BattleContent, Unit } from './battle/types.ts';

export interface TournamentSchedule {
  matchId:string;npcId:string;seed:number;entryKind:'entrant'|'reserve';started:boolean;
  result?:TournamentMatchResult | {outcome:'not_started'|'forfeited';playedBouts:0;realWin:false};
}
export interface TournamentEntry {
  playerId:string;divisionId:TournamentDivisionId;registeredStage:CultivationStage;sectId?:string;
  requestId:string;withdrawn:boolean;schedule:TournamentSchedule[];
}
export interface TournamentAward {
  key:string;playerId:string;divisionId:TournamentDivisionId;wins:number;rank:number|null;
  cult:number;contribution:number;contributionSectId?:string;title:'champion'|'participant'|null;
  sourceMatchIds:string[];publicClaimed:boolean;contributionClaimed:boolean;
}
export interface TournamentSeason {
  version:1;worldId:string;config:TournamentConfig;policyVersion:string;seasonNo:number;startDay:number;
  lastClock:TournamentClock;phase:TournamentPhase;revision:number;rosterLocked:boolean;
  entries:TournamentEntry[];awards:TournamentAward[];seed:number;awardsPrepared:boolean;
  publicationPolicy?:'aggregate_v2';
  publication?:{eventId:number;tick:number;text:string;version?:2};
}
/** Public protocol: aggregate completed pairs only, never private participant/lesson rows. */
export function tournamentPublicationText(s:TournamentSeason):string {
 const count=s.entries.reduce((n,e)=>n+e.schedule.filter(m=>m.result&&m.result.playedBouts>0&&m.result.outcome!=='forfeited').length,0);
 const title=`${s.config.title}第${s.seasonNo}届赛果已公布，共完成${count}对实际交手；未完成对阵按原规记载，个人对阵与师门课程由本人查阅。`;
 if(s.publicationPolicy!=='aggregate_v2')return title;
 const groups=tournamentDivisions(s.config).map(d=>{const matches=s.entries.filter(e=>e.divisionId===d.id).flatMap(e=>e.schedule);
  if(!matches.length)return undefined;
  const n=(outcome:string)=>matches.filter(m=>m.result?.outcome===outcome).length;
  return `${d.title}：参赛修士实际胜${n('player_won')}对、实际负${n('player_lost')}对、未分胜负${n('draw')}对、弃权${n('forfeited')}对、未开打${n('not_started')}对`;
 }).filter(Boolean);
 return title+(groups.length?' '+groups.join('；')+'。':' 本届没有实际排入的对阵。');
}
export type TournamentPlan<T=undefined> = {ok:false;reason:string} | {ok:true;season:TournamentSeason;expectedRevision:number;value:T};
function guard(s:TournamentSeason,clock:TournamentClock):void {
  const policy=tournamentPolicy(s.policyVersion);
  if(s.version!==1||s.policyVersion!==(s.config.rules==='golden_v2'?GOLDEN_TOURNAMENT_POLICY.version:TOURNAMENT_POLICY.version)||!uint(s.revision)||!uint(s.seasonNo)
    ||!uint(s.startDay)||!tournamentIdOk(s.worldId)||s.entries.length>policy.maxEntrants
    ||s.publicationPolicy!==undefined&&s.publicationPolicy!=='aggregate_v2')throw Error('invalid_tournament_season');
  validateTournamentConfig(s.config);
  if(s.entries.some(e=>!tournamentDivisions(s.config).some(d=>d.id===e.divisionId)))throw Error('invalid_tournament_division');
  if(clockHour(clock)<clockHour(s.lastClock)||clock.tick<s.lastClock.tick)throw Error('clock_rollback');
}
const no=(reason:string):{ok:false;reason:string}=>({ok:false,reason});
function ok<T>(prev:TournamentSeason,next:TournamentSeason,value:T):TournamentPlan<T> {
  next.revision=prev.revision+1;return {ok:true,season:next,expectedRevision:prev.revision,value};
}
function ready(s:TournamentSeason,clock:TournamentClock):TournamentSeason {
  guard(s,clock);const next=structuredClone(s);next.lastClock={day:clock.day,hour:clock.hour,tick:clock.tick};next.phase=tournamentPhaseAt(s.startDay,clock);return next;
}
export function createTournamentSeason(config:TournamentConfig,worldId:string,clock:TournamentClock,seed:number,
  activation?:{tournamentEnabled:boolean;goldenEnabled:boolean;activationSeasonNo:number}):TournamentSeason {
  validateTournamentConfig(config);clockHour(clock);
  if(!tournamentIdOk(worldId)||!uint(seed)||seed>0xffffffff)throw Error('invalid_tournament_identity');
  const seasonNo=Math.floor(clock.day/config.cycleDays),startDay=seasonNo*config.cycleDays;
  if(config.rules==='golden_v2'&&(!activation||activation.tournamentEnabled!==true||activation.goldenEnabled!==true
    ||!uint(activation.activationSeasonNo)||seasonNo<activation.activationSeasonNo||clockHour(clock)!==startDay*12))throw Error('golden_tournament_not_activated');
  return {version:1,worldId,config:structuredClone(config),policyVersion:config.rules==='golden_v2'?GOLDEN_TOURNAMENT_POLICY.version:TOURNAMENT_POLICY.version,seasonNo,startDay,
    phase:tournamentPhaseAt(startDay,clock),lastClock:{day:clock.day,hour:clock.hour,tick:clock.tick},revision:0,rosterLocked:false,entries:[],awards:[],seed,awardsPrepared:false,publicationPolicy:'aggregate_v2'};
}
export function advanceTournamentSeason(s:TournamentSeason,clock:TournamentClock):TournamentPlan {
  try {return ok(s,ready(s,clock),undefined);}catch(e){return no(e instanceof Error?e.message:'invalid_season');}
}
export function registerTournament(s:TournamentSeason,clock:TournamentClock,
  input:{worldId:string;playerId:string;requestId:string;stage:CultivationStage;divisionId:TournamentDivisionId;sectId?:string}):TournamentPlan<{replay:boolean}> {
  try {
    guard(s,clock);
    if(input.worldId!==s.worldId)return no('scope_mismatch');
    if(!tournamentActorIdOk(input.playerId)||!tournamentIdOk(input.requestId))return no('invalid_request');
    const old=s.entries.find(e=>e.playerId===input.playerId);
    if(old){
      if(old.requestId===input.requestId&&old.divisionId===input.divisionId)return {ok:true,season:structuredClone(s),expectedRevision:s.revision,value:{replay:true}};
      return no(old.requestId===input.requestId?'payload_conflict':'already_registered');
    }
    const next=ready(s,clock);
    if(next.phase!=='registration'||next.rosterLocked)return no('registration_closed');
    const divisions=tournamentDivisions(s.config),from=divisionForStage(input.stage,s.policyVersion),a=divisions.findIndex(d=>d.id===from),b=divisions.findIndex(d=>d.id===input.divisionId);
    if(a<0||b<0)return no('division_unavailable');
    if(b<a)return no('downward_registration');
    if(next.entries.length>=tournamentPolicy(s.policyVersion).maxEntrants)return no('capacity');
    const sectId=next.config.sponsors.find(x=>x.authority==='sect'&&x.id===input.sectId)?.id;
    next.entries.push({playerId:input.playerId,requestId:input.requestId,divisionId:input.divisionId,
      registeredStage:structuredClone(input.stage),...(sectId?{sectId}:{}),withdrawn:false,schedule:[]});
    return ok(s,next,{replay:false});
  }catch(e){return no(e instanceof Error?e.message:'invalid_registration');}
}
export function withdrawTournament(s:TournamentSeason,clock:TournamentClock,worldId:string,playerId:string):TournamentPlan {
  try {
    const next=ready(s,clock);if(worldId!==s.worldId)return no('scope_mismatch');
    const e=next.entries.find(e=>e.playerId===playerId);if(!e)return no('not_registered');
    if(['settled','archived'].includes(next.phase))return no('season_closed');
    e.withdrawn=true;for(const match of e.schedule)if(!match.result)match.result={outcome:match.started?'forfeited':'not_started',playedBouts:0,realWin:false};
    return ok(s,next,undefined);
  }catch(e){return no(e instanceof Error?e.message:'invalid_withdrawal');}
}
export function lockTournament(s:TournamentSeason,clock:TournamentClock,snapshot:ReadonlyMap<string,TournamentNpcSnapshot>):TournamentPlan {
  try {
    const next=ready(s,clock);
    if(next.rosterLocked)return {ok:true,season:structuredClone(s),expectedRevision:s.revision,value:undefined};
    if(!['locked','playing'].includes(next.phase))return no('not_lock_time');
    const roster=tournamentRosterPreview(next.config,snapshot);
    if(!roster.officials.every(o=>o.available))return no('official_unavailable');
    next.entries.sort((a,b)=>a.playerId<b.playerId?-1:a.playerId>b.playerId?1:0);
    for(const [i,e]of next.entries.entries()){
      if(e.withdrawn)continue;
      const group=roster.divisions.find(d=>d.id===e.divisionId);
      if(!group?.opponents.length)return no('no_opponents');
      if(group.opponents.length>tournamentPolicy(s.policyVersion).maxOpponents)return no('opponent_capacity');
      e.schedule=group.opponents.map((npc,j)=>({npcId:npc.npcId,matchId:`match_${next.seasonNo}_${i}_${j}`,
        seed:(next.seed+next.seasonNo*101+i*31+j)>>>0,entryKind:npc.entryKind,started:false}));
    }
    next.rosterLocked=true;return ok(s,next,undefined);
  }catch(e){return no(e instanceof Error?e.message:'invalid_lock');}
}
export function startTournamentPair(s:TournamentSeason,clock:TournamentClock,input:{worldId:string;playerId:string;npcId:string;
  player:Unit;enemy:Unit;restore:{hp:number;mp:number};playerAvailable:boolean;npc:TournamentNpcSnapshot},content:BattleContent):TournamentPlan<TournamentMatch> {
  try {
    const next=ready(s,clock);if(input.worldId!==s.worldId)return no('scope_mismatch');
    if(next.phase!=='playing'||!next.rosterLocked)return no('not_playing');
    const entry=next.entries.find(e=>e.playerId===input.playerId);
    if(!entry||entry.withdrawn)return no('not_registered');
    if(entry.schedule.some(m=>m.started&&!m.result))return no('match_busy');
    const row=entry.schedule.find(m=>m.npcId===input.npcId);
    if(!row||row.result||row.started)return no('match_unavailable');
    const division=tournamentDivisions(next.config).find(d=>d.id===entry.divisionId)!;
    if(input.playerAvailable!==true||input.npc.npcId!==row.npcId||input.npc.available!==true)return no('actor_unavailable');
    if(!uint(input.npc.rank)||input.npc.rank<division.minRank||input.npc.rank>division.maxRank)return no('npc_division_changed');
    row.started=true;
    const match=createTournamentMatch({worldId:next.worldId,tournamentId:next.config.id,seasonNo:next.seasonNo,
      playerId:entry.playerId,npcId:row.npcId,divisionId:entry.divisionId,matchId:row.matchId,seed:row.seed,policyVersion:next.policyVersion},
      input.player,input.enemy,input.restore,next.startDay*12+tournamentPolicy(next.policyVersion).settleAt,content);
    return ok(s,next,match);
  }catch(e){return no(e instanceof Error?e.message:'invalid_match');}
}
export function recordTournamentPair(s:TournamentSeason,clock:TournamentClock,proof:TournamentMatchProof):TournamentPlan<{replay:boolean}> {
  try {
    const next=ready(s,clock),result=tournamentMatchResult(proof);
    if(!result)return no('untrusted_result');
    if(result.worldId!==next.worldId||result.tournamentId!==next.config.id||result.seasonNo!==next.seasonNo||result.policyVersion!==next.policyVersion)return no('scope_mismatch');
    const entry=next.entries.find(e=>e.playerId===result.playerId),row=entry?.schedule.find(m=>m.matchId===result.matchId);
    if(!entry||!row||row.npcId!==result.npcId||row.seed!==result.seed||entry.divisionId!==result.divisionId||!row.started)return no('unknown_match');
    if(row.result)return JSON.stringify(row.result)===JSON.stringify(result)
      ?{ok:true,season:structuredClone(s),expectedRevision:s.revision,value:{replay:true}}:no('result_conflict');
    if((next.phase!=='playing'&&!(result.outcome==='forfeited'&&['settled','archived'].includes(next.phase)&&!next.awardsPrepared))||entry.withdrawn)return no('season_closed');
    row.result=result;return ok(s,next,{replay:false});
  }catch(e){return no(e instanceof Error?e.message:'invalid_result');}
}
/** Generates immutable entitlements; it never adds a player resource. */
export function settleTournament(s:TournamentSeason,clock:TournamentClock):TournamentPlan<{replay:boolean}> {
  try {
    const next=ready(s,clock);if(!['settled','archived'].includes(next.phase))return no('not_settlement_time');
    if(next.awardsPrepared)return {ok:true,season:structuredClone(s),expectedRevision:s.revision,value:{replay:true}};
    for(const e of next.entries)for(const m of e.schedule)if(!m.result)m.result={outcome:m.started?'forfeited':'not_started',playedBouts:0,realWin:false};
    const score=(e:TournamentEntry)=>e.schedule.filter(m=>m.result?.outcome==='player_won').length;
    const eligible=(e:TournamentEntry)=>!e.withdrawn&&e.schedule.some(m=>m.result&&m.result.playedBouts>0&&m.result.outcome!=='forfeited');
    next.awards=next.entries.map(e=>{
      const wins=score(e),played=e.schedule.filter(m=>m.result&&m.result.playedBouts>0&&m.result.outcome!=='forfeited');
      const di=tournamentDivisions(next.config).findIndex(d=>d.id===e.divisionId),policy=tournamentPolicy(next.policyVersion);
      const full=e.schedule.length>0&&e.schedule.every(m=>m.result?.outcome==='player_won'&&m.result.realWin);
      const active=played.length>0&&!e.withdrawn;
      return {key:JSON.stringify([next.worldId,next.config.id,next.seasonNo,e.playerId]),playerId:e.playerId,divisionId:e.divisionId,
        wins,rank:active?1+next.entries.filter(other=>other.divisionId===e.divisionId&&eligible(other)&&score(other)>wins).length:null,
        cult:active?policy.cultivationCaps[di]!:0,
        contribution:active&&e.sectId?Math.min(policy.contributionCaps[di]!,wins+(full?1:0)):0,
        ...(e.sectId?{contributionSectId:e.sectId}:{}),title:active?(full?'champion':'participant'):null,
        sourceMatchIds:played.map(m=>m.matchId),publicClaimed:false,contributionClaimed:false};
    });
    next.awardsPrepared=true;return ok(s,next,{replay:false});
  }catch(e){return no(e instanceof Error?e.message:'invalid_settlement');}
}
export interface TournamentRewardEffects {cult:number;contribution:number;sectId?:string;title: string|null;receiptKey:string;replay:boolean}
export function claimTournamentReward(s:TournamentSeason,clock:TournamentClock,input:{worldId:string;playerId:string;kind:'public'|'contribution';currentSectId?:string}):TournamentPlan<TournamentRewardEffects> {
  try {
    const next=ready(s,clock);if(input.worldId!==next.worldId)return no('scope_mismatch');
    if(!['settled','archived'].includes(next.phase))return no('not_settled');
    if(input.kind!=='public'&&input.kind!=='contribution')return no('invalid_reward_kind');
    const a=next.awards.find(a=>a.playerId===input.playerId);if(!a)return no('no_award');
    if(input.kind==='contribution'&&(!a.contributionSectId||a.contributionSectId!==input.currentSectId))return no('wrong_sect');
    const key=input.kind==='public'?'publicClaimed':'contributionClaimed';
    const receiptKey=JSON.stringify([a.key,input.kind,input.kind==='contribution'?a.contributionSectId:null]);
    if(a[key])return {ok:true,season:structuredClone(s),expectedRevision:s.revision,value:{cult:0,contribution:0,title:null,receiptKey,replay:true}};
    a[key]=true;
    return ok(s,next,{cult:input.kind==='public'?a.cult:0,contribution:input.kind==='contribution'?a.contribution:0,
      ...(input.kind==='contribution'?{sectId:a.contributionSectId}:{}),title:input.kind==='public'?a.title:null,receiptKey,replay:false});
  }catch(e){return no(e instanceof Error?e.message:'invalid_claim');}
}
