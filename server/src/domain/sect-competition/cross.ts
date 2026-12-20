/** 跨宗论道 content adapter. Original v3 owns admission, real BO3, awards and recovery. No IO. */
import {divisionForStage,competitionHour} from './policy.ts';
import {bindCrossCompetition,crossHostForSeason,type CrossCompetitionAuthor} from '../data/competitions/cross.ts';
import {createCompetitionSeason,competitionStandings} from './rules.ts';
import type {CompetitionNpc,CompetitionClock,CompetitionFlags,CompetitionSeason,CompetitionPlan} from './types.ts';
export function createCrossCompetition(input:{author:CrossCompetitionAuthor;roster:readonly CompetitionNpc[];worldId:string;seasonId:string;
  epochWorldHour:number;clock:CompetitionClock;seed:number;flags:CompetitionFlags}):CompetitionPlan{
  try{const seasonNo=Math.floor((competitionHour(input.clock)-input.epochWorldHour)/336);
    if(crossHostForSeason(seasonNo).hostInstitutionId!==input.author.hostInstitutionId)return {ok:false,reason:'wrong_rotating_host'};
    const {config,policy}=bindCrossCompetition(input.author,input.roster);
    return createCompetitionSeason({config,rewardPolicy:policy,worldId:input.worldId,seasonId:input.seasonId,
      epochWorldHour:input.epochWorldHour,clock:input.clock,seed:input.seed,flags:input.flags});
  }catch(e){return{ok:false,reason:e instanceof Error?e.message:'invalid_content'};}
}
/** Receipt refs must be freshly read by Repository. This draft is private narrative, never a new award or grant. */
export function crossCompetitionReturn(season:CompetitionSeason,ownerId:string,source:{worldId:string;ownerId:string;seasonId:string;receiptId:string}){
  if(season.configSnapshot.kind!=='cross_forum'||!season.awardsPrepared||!(season.closed||['settled','archived'].includes(season.phase))||
    source.worldId!==season.worldId||source.ownerId!==ownerId||source.seasonId!==season.seasonId||!source.receiptId)return null;
  const entry=season.entries.find(e=>e.ownerId===ownerId),row=competitionStandings(season).find(e=>e.ownerId===ownerId);
  if(!entry||!row||row.rank===null)return null;
  const played=entry.schedule.filter(m=>m.result&&m.result.playedBouts>0&&!['forfeited','not_started'].includes(m.result.outcome)).length;
  const result=played===3&&row.wins===3?'winner' as const:row.wins>0?'advanced' as const:'participant' as const;
  const representingSectId=entry.representative.kind==='sect'?entry.representative.sectId:null;
  return{version:1 as const,audience:'self' as const,sourceReceiptId:source.receiptId,subjectId:season.seasonId,
    institutionId:season.configSnapshot.hostInstitutionId,payload:{competitionId:season.competitionId,representingSectId,result},
    text:representingSectId?'本届以原分宗代表身份出场，实际交手与付出已有记录；原师门与宗籍保持。':'本届以受邀修士身份出场，实际赛果已有记录；不冒领主办宗门或他宗荣誉。'};
}

/** Private source references come from Repository; no public map, grant or inheritance is emitted. */
export function crossVisitorView(input:{worldId:string;ownerId:string;stage:unknown;sources:readonly {
  worldId:string;ownerId:string;chainId:'pgx_wuxiang_lamp'|'pgx_guicang_casket';phase:'clue'|'recognized'|'revisited';sourceReceiptId:string}[]}) {
  const d=divisionForStage(input.stage);if(!d||!['nascent','spirit'].includes(d.split('_')[0]!))return [];
  return (['pgx_wuxiang_lamp','pgx_guicang_casket'] as const).map(chainId=>{
    const rank={clue:1,recognized:2,revisited:3};
    const own=input.sources.filter(s=>s.worldId===input.worldId&&s.ownerId===input.ownerId&&s.chainId===chainId&&s.sourceReceiptId&&rank[s.phase])
      .sort((a,b)=>rank[b.phase]-rank[a.phase])[0];
    if(!own)return {name:'一位论道来客',text:'来客只谈眼前功课，未向你透露师承与去处。'};
    return {name:'曾有一面之缘的来客',text:own.phase==='clue'?'旧闻尚待本人查证；赛果不能替代机缘考验。':'对方只与你核对曾学过的方法；原来的考验与回访仍按本人履历办理。'};
  });
}
