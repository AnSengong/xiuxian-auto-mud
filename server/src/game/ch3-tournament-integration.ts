/** Original Runtime bridge; feature off performs no G6 reads/writes or registrations. */
import {CH3_TOURNAMENT_ENABLED} from '../shared/config.ts';
import {TournamentRepository} from '../db/repositories/ch3-tournament-repo.ts';
import {SECTS} from '../domain/data/sects.ts';
import {SWORD_VISITOR} from '../domain/data/ch3-visitor.ts';
import {DANXIA_VISITOR} from '../domain/data/ch3-danxia-visitor.ts';
import {makeRegionalTournament,tournamentDivisions,tournamentRevisit,type TournamentConfig,type TournamentNpcSnapshot} from '../domain/data/ch3-tournament.ts';
import {GOLDEN_TOURNAMENT_AUTHORS,defaultGoldenAuthor,registerGoldenTournament,newTournamentConfig,savedGoldenAuthor} from './ch3-tournament-golden.ts';
import {goldenBaseline} from '../domain/data/ch3-golden.ts';
import {divisionForStage} from '../domain/ch3-tournament-policy.ts';
import {playerStage} from '../domain/cultivation/player-stage.ts';
import {createTournamentSeason,advanceTournamentSeason,lockTournament,settleTournament,recordTournamentPair,tournamentPublicationText,type TournamentSeason} from '../domain/ch3-tournament.ts';
import {expireTournamentMatch} from '../domain/ch3-tournament-match.ts';
import {clockHour,tournamentPhaseAt} from '../domain/ch3-tournament-policy.ts';
import {playerUnit} from '../domain/battle/attributes.ts';
import {enemyUnit} from '../domain/battle/enemy.ts';
import {layerBaseline} from '../domain/data/enemy-tiers.ts';
import {CH3_FOUNDATION,CH3_FOUNDATION_LAYERS,foundationMagicBaseOf} from '../domain/data/ch3-foundation.ts';
import {npcRankOf} from '../domain/enemy-catalog.ts';
import {npcDefOf} from '../domain/npc-registry.ts';
import {isEscorted} from '../domain/escort.ts';
import {isAsleep,headingHome} from '../domain/npc-schedule.ts';
import {npcDutyOf} from '../domain/sect-duty-schedule.ts';
import {dutyOf} from '../domain/social.ts';
import {LOCATIONS} from '../domain/world-data.ts';
import {BASE_MAP_PLACEMENTS,type MapPlacement} from '../domain/data/map-groups.ts';
import {markMetaChanged} from '../domain/persistence-change.ts';
import {recordTournamentDeed} from '../domain/deeds.ts';
import {displayNameOf} from '../domain/acquaintance.ts';
import {isSectMember} from '../domain/sect-membership.ts';
import {selectedSectId} from '../domain/sect-account.ts';
import {isStudyKey,studyRowOf} from '../domain/data/sect-lessons.ts';
import type {Action,GameEvent,GameState,Player,WorldState} from '../domain/types.ts';
import type {TournamentContext} from '../domain/ch3-tournament-runtime.ts';
const WORLD_ID='shared';
/** Mutable registry follows existing author-config registries; tests add a second config only. */
export const TOURNAMENTS:TournamentConfig[]=[makeRegionalTournament(SECTS.qingyun!,SWORD_VISITOR,DANXIA_VISITOR)];
for(const c of TOURNAMENTS){const a=defaultGoldenAuthor(c);if(a)GOLDEN_TOURNAMENT_AUTHORS.set(c.id,a);}
const repo=()=>new TournamentRepository();
export function registerTournamentWorld(w:WorldState):void {
 if(!CH3_TOURNAMENT_ENABLED)return;
 for(const c of TOURNAMENTS){const v=c.venue,anchor=LOCATIONS[v.anchor.locationId];
  if(!anchor||anchor.exits[v.anchor.dir]&&anchor.exits[v.anchor.dir]!==v.id)throw Error('tournament_route_conflict');
  if(LOCATIONS[v.id]&&LOCATIONS[v.id]!.exits[v.returnDir]!==v.anchor.locationId)throw Error('tournament_venue_conflict');
  LOCATIONS[v.id]??={key:v.id,name:v.name,desc:v.desc,tag:'界',npcs:[],exits:{[v.returnDir]:v.anchor.locationId}};
  anchor.exits[v.anchor.dir]=v.id;
  if(!BASE_MAP_PLACEMENTS.some(p=>p.locationId===v.id))(BASE_MAP_PLACEMENTS as MapPlacement[]).push({locationId:v.id,zone:v.zone});
  registerGoldenTournament(c,w);
 }
}
function snapshot(w:WorldState,c:TournamentConfig):Map<string,TournamentNpcSnapshot>{
 const out=new Map<string,TournamentNpcSnapshot>();
 const officials=[...c.officials,...(c.goldenReferee?[c.goldenReferee]:[])];
 for(const id of new Set([...officials.map(o=>o.npcId),...c.opponents.map(o=>o.npcId)])){
  const d=npcDefOf(w,id),n=w.npc[id];if(!d||!n)continue;
  const home=officials.find(o=>o.npcId===id)?.homeLocationId;
  const shift=npcDutyOf(w,id);
  // This is an explicit onsite service, not permission to leave an anchored/duty location.
  // A scheduled actor must already be at that schedule's target; urgent nonofficial work blocks sparring.
  out.set(id,{npcId:id,name:d.name,rank:npcRankOf(d.realm),available:!n.departed&&!isEscorted(w,id)&&!isAsleep(w,id)&&!headingHome(w,id)
   &&!!LOCATIONS[n.loc]&&(!shift||n.loc===shift.target)&&(!home||n.loc===home)&& (!!home||dutyOf(w,id).busy<2)});
 }return out;
}
function createCurrentSeason(c:TournamentConfig,w:WorldState){const selected=newTournamentConfig(c,w);return createTournamentSeason(selected.config,WORLD_ID,w,Math.imul(Math.floor(w.day/7)+1,2654435761)>>>0,selected.activation);}
function registrationFor(c:TournamentConfig,divisionId?:string){return divisionId?.startsWith('golden_')&&c.goldenReferee?c.goldenReferee:c.officials.find(o=>o.duty==='registration')!;}
function prepared(c:TournamentConfig,w:WorldState,seasonNo:number):{season:TournamentSeason;expectedRevision:number|null}{
 const old=repo().load(c,WORLD_ID,seasonNo),s=old??createCurrentSeason(c,w);
 let next=s;
 const advance=advanceTournamentSeason(next,w);if(!advance.ok)throw Error(advance.reason);next=advance.season;
 if(!next.rosterLocked&&['locked','playing'].includes(next.phase)){const lock=lockTournament(next,w,snapshot(w,next.config));if(lock.ok)next=lock.season;}
 // Active pairs close through the original Gateway before immutable award preparation.
 if(['settled','archived'].includes(next.phase)&&!next.awardsPrepared&&!next.entries.some(e=>e.schedule.some(m=>m.started&&!m.result))){
  const p=settleTournament(next,w);if(p.ok)next=p.season;
 }
 return {season:next,expectedRevision:old?.revision??null};
}
export function maintainTournaments(w:WorldState,append:(event:GameEvent)=>number):void {
 if(!CH3_TOURNAMENT_ENABLED)return;
 for(const c of TOURNAMENTS){
  const n=Math.floor(w.day/c.cycleDays),current=repo().load(c,WORLD_ID,n);
  if(!current)repo().save({season:createCurrentSeason(c,w),expectedRevision:null});
  for(const s of repo().seasons(c,WORLD_ID).filter(s=>!s.awardsPrepared||!s.publication)){
   for(const entry of s.entries){const stored=repo().match(s,entry.playerId);if(!stored||stored.match.finished||clockHour(w)<stored.match.deadlineHour)continue;
    const step=expireTournamentMatch(stored.match,clockHour(w));if(!step.ok||!step.proof)throw Error('tournament_expiry_failed');
    const old=repo().load(c,WORLD_ID,s.seasonNo)!,plan=recordTournamentPair(old,w,step.proof);if(!plan.ok)throw Error(plan.reason);
    repo().save({season:plan.season,expectedRevision:old.revision,match:step.match,matchRevision:stored.revision});
    const event:GameEvent={t:'sys',actor:entry.playerId,audience:'self',loc:c.venue.id,memo:true,text:`第${s.seasonNo}届地区试会，对阵履约时间已截止，未完成的整对记为弃权。`};
    repo().link(plan.season,step.match,event,append(event),w.tick);
   }
   const p=prepared(c,w,s.seasonNo);
   if(p.season.awardsPrepared&&!p.season.publication){
    const event:GameEvent={t:'sys',loc:c.venue.id,audience:'scene',text:tournamentPublicationText(p.season)};
    p.season=repo().publication(p.season,append(event),event,w.tick);
   }
   repo().save(p);
  }
 }
}
function context(s:GameState,c:TournamentConfig,seasonNo:number,a:Action):TournamentContext {
 const p=s.player,w=s.world,base=prepared(c,w,seasonNo);c=base.season.config;
 const npcs=snapshot(w,c),units=new Map<string,ReturnType<typeof enemyUnit>>(),author=c.rules==='golden_v2'?savedGoldenAuthor(c,w)?.author:undefined;
 for(const o of c.opponents){const n=npcs.get(o.npcId),d=npcDefOf(w,o.npcId);if(!n||!d)continue;
  const rank=n.rank;
  if(rank>=28&&rank<=36){const e=author?.entrants.find(e=>e.npc.key===o.npcId);if(!e)continue;
   const stats=goldenBaseline(rank-27,'mid'),u=enemyUnit({key:o.npcId,name:displayNameOf(w,p,o.npcId),hp:stats.hp,atk:stats.atk});u.id=o.npcId;u.mp=u.mpMax=stats.mp;u.magic=stats.mp;u.res=Math.floor(stats.mp*.25);u.abilities=[...e.abilities];units.set(o.npcId,u);continue;}
  const qi=layerBaseline(Math.min(9,rank));let hp=qi.hp,atk=qi.atk;
  if(rank>=10){hp=Math.round((hp+CH3_FOUNDATION.hpGrowth)*(1+CH3_FOUNDATION_LAYERS.hpPct)**(rank-10));atk+=CH3_FOUNDATION.atkGrowth+(rank-10)*CH3_FOUNDATION_LAYERS.atkStep;}
  const u=enemyUnit({key:o.npcId,name:displayNameOf(w,p,o.npcId),hp,atk});u.id=o.npcId;
  if(rank>=10){u.mp=u.mpMax=foundationMagicBaseOf(rank-9);u.magic=u.mpMax;u.res=Math.floor(u.magic*.25);u.abilities=[CH3_FOUNDATION.abilityId];}
  units.set(o.npcId,u);
 }
 const entry=base.season.entries.find(e=>e.playerId===p.id),stored=repo().match(base.season,p.id),division=entry?.divisionId??a.tournament?.divisionId??divisionForStage(playerStage(p),base.season.policyVersion),registration=registrationFor(c,division);
 return {...base,enabled:CH3_TOURNAMENT_ENABLED,npcs,units,player:playerUnit(p,.5),
  ...(stored?{match:stored.match,matchRevision:stored.revision}:{}),atVenue:p.loc===c.venue.id,
  registrationAvailable:npcs.get(registration.npcId)?.available===true,
  refereeAvailable:entry?.divisionId.startsWith('golden_')?npcs.get(c.goldenReferee!.npcId)?.available===true:undefined,
  registrationLocation:registration.homeLocationId,opponentLocations:new Map(c.opponents.map(o=>[o.npcId,w.npc[o.npcId]?.loc??'']))};
}
export function attachTournament(s:GameState,a:Action):void {
 if(!CH3_TOURNAMENT_ENABLED){s.tournamentDisabled=true;
  const c=TOURNAMENTS.find(c=>c.venue.id===s.player.loc);if(c&&!LOCATIONS[c.venue.id])s.tournamentDisabledExit={venue:c.venue.id,anchor:c.venue.anchor.locationId};return;}
 const battle=s.player.flags.battle,request=a.tournament;
 const c=TOURNAMENTS.find(c=>c.id===(battle?.kind==='ch3_tournament'?battle.meta.tournamentId:request?.tournamentId))
  ??TOURNAMENTS.find(c=>c.opponents.some(o=>o.npcId===a.id))
  ??TOURNAMENTS.find(c=>a.id&&savedGoldenAuthor(c,s.world)?.author.entrants.some(e=>e.npc.key===a.id))
  ??(a.type==='talk'?TOURNAMENTS.find(c=>repo().seasons(c,WORLD_ID).some(season=>season.entries.some(e=>e.playerId===s.player.id))):undefined);
 if(!c)return;
 const n=battle?.kind==='ch3_tournament'?Number(battle.meta.seasonNo):request?.seasonNo??Math.floor(s.world.day/7);
 if(!Number.isSafeInteger(n)||n<0||n>Math.floor(s.world.day/7))return;
 if(!repo().load(c,WORLD_ID,n)&&n!==Math.floor(s.world.day/7))return;
 s.tournamentContext=context(s,c,n,a);
 if(a.type==='talk'&&a.id){const rows=repo().history(c,WORLD_ID,s.player.id,a.id);
  const historical=historyConfig(c,a.id);if(historical.opponents.some(o=>o.npcId===a.id))s.tournamentContext.historyText=tournamentRevisit(historical,a.id,s.player.id,{worldId:WORLD_ID,currentSeasonNo:Math.floor(s.world.day/7)},rows,(w,id)=>repo().source(w,id)).text;
  // Explicit player request authorizes this one private review; ordinary talk shares no match/course facts.
  const review=a.text==='请师傅复盘这次试会'?mentorReview(s.player,s.world,c):undefined;
  if(review?.mentorId===a.id)s.tournamentContext.mentorReviewText=review.text;
 }
}
function historyConfig(c:TournamentConfig,npcId:string){return repo().seasons(c,WORLD_ID).find(s=>s.config.opponents.some(o=>o.npcId===npcId))?.config??c;}
function historyOpponents(c:TournamentConfig){return [...new Map([c,...repo().seasons(c,WORLD_ID).map(s=>s.config)].flatMap(c=>c.opponents).map(o=>[o.npcId,o])).values()];}
function mentorReview(p:Player,w:WorldState,c:TournamentConfig){
 if(!isSectMember(p))return;
 const evidence=repo().courseEvidence(p.id);if(!evidence||evidence.contract.sectId!==selectedSectId(p))return;
 const id=evidence.contract.mentorId,npc=w.npc[id];if(!npc||npc.loc!==p.loc||npc.departed||p.flags.journey||p.flags.battle||p.hp<=0)return;
 const history=historyOpponents(c).flatMap(o=>repo().history(c,WORLD_ID,p.id,o.npcId)).filter(r=>r.seasonNo<=Math.floor(w.day/7));
 if(!history.length)return;
 const latest=history.sort((a,b)=>b.seasonNo-a.seasonNo||b.sourceEventId-a.sourceEventId)[0]!;
 const title=isStudyKey(evidence.lesson.lessonKey)?studyRowOf(evidence.lesson.lessonKey).name:'本门课程';
 const outcome=latest.outcome==='npc_lost'?'实际赢下整对':latest.outcome==='npc_won'?'实际告负':latest.outcome==='draw'?'未分胜负':'未完成整对，按弃权记载';
 return {mentorId:id,name:displayNameOf(w,p,id),courseEventIds:evidence.eventIds,matchEventIds:[latest.sourceEventId],
  text:`${title}的修习、实练与履约都有回执。第${latest.seasonNo}届试会，你${outcome}；课程完成与赛场胜负分开记。下次照实际交手复盘，不凭传言改旧账。`};
}
export function commitTournament(s:GameState,events:GameEvent[],ids:number[]):void {
 const m=s.tournamentMutation;if(!CH3_TOURNAMENT_ENABLED||!m)return;
 repo().save(m);
 if(m.result){const index=events.indexOf(m.result.event);if(index<0||!ids[index])throw Error('missing_tournament_event');
  repo().link(m.season,m.result.match,m.result.event,ids[index]!,s.world.tick);
 }
 if(m.reward?.title==='champion'){
  const index=events.findIndex(e=>e===m.deedEvent);if(index<0||!ids[index])throw Error('missing_tournament_deed_source');
  const entry=m.season.entries.find(e=>e.playerId===s.player.id)!;
  if(entry.sectId){const r=recordTournamentDeed(s.world.sectDeeds??[],{eventId:ids[index]!,worldDay:s.world.day,sectId:entry.sectId,actorId:s.player.id,
   tournamentKey:JSON.stringify([m.season.worldId,m.season.config.id,m.season.seasonNo])},s.world.day);
   if(!r.ok)throw Error('tournament_deed_rejected');s.world.sectDeeds=r.ledger;markMetaChanged(s.world,'sectDeeds');}
 }
}
const labels={announced:'公告',registration:'报名中',locked:'名单已锁定',playing:'比试中',settled:'可结算领奖',archived:'已归档'};
export function tournamentView(p:Player,w:WorldState){
 if(!CH3_TOURNAMENT_ENABLED)return;
 const c=TOURNAMENTS.find(c=>p.loc===c.venue.id||c.officials.some(o=>o.homeLocationId===p.loc)||c.opponents.some(o=>w.npc[o.npcId]?.loc===p.loc)||savedGoldenAuthor(c,w)?.author.referee.homeLocationId===p.loc)
  ??TOURNAMENTS.find(c=>repo().seasons(c,WORLD_ID).some(s=>s.entries.some(e=>e.playerId===p.id)));if(!c)return;
 const n=Math.floor(w.day/7),seasons=repo().seasons(c,WORLD_ID),s=seasons.find(s=>s.seasonNo===n),phase=tournamentPhaseAt(s?.startDay??n*c.cycleDays,w);
 const effective=s?.config??c,divisions=tournamentDivisions(effective),own=divisionForStage(playerStage(p),s?.policyVersion),ownIndex=divisions.findIndex(d=>d.id===own);
 const entry=s?.entries.find(e=>e.playerId===p.id),registration=registrationFor(effective,entry?.divisionId??own),npcs=snapshot(w,effective);
 const free=!p.flags.battle&&!p.flags.journey&&!p.flags.secretRealm?.run&&p.hp>0;
 const choices=divisions.filter((_,i)=>ownIndex<0||i>=ownIndex).map(d=>{const officer=registrationFor(effective,d.id);return {id:d.id,title:d.title,
  registrationPlace:LOCATIONS[officer.homeLocationId]?.name??'登记岗位',canRegister:free&&ownIndex>=0&&phase==='registration'&&!entry&&p.loc===officer.homeLocationId&&npcs.get(officer.npcId)?.available===true};});
 const active=s&&p.flags.battle?.kind==='ch3_tournament'?repo().match(s,p.id)?.match:undefined;
 return {id:c.id,title:c.title,seasonNo:n,status:labels[phase],venue:c.venue.id,registrationLocation:registration.homeLocationId,registrationPlace:LOCATIONS[registration.homeLocationId]?.name??'登记岗位',
  notice:'七个世界日一届，三局两胜；报名后锁档。登记到职事原岗位，对阵须与本人同地且双方有空。'+(effective.rules==='golden_v2'?'本届另设金丹三档。':'本届开放炼气、筑基六档。')+(s?.publicationPolicy==='aggregate_v2'||!s?'结算公开各档匿名胜负对数，个人身份、逐场对阵与课程仅本人可查。':'本届仅公开完成对数，个人对阵与师门课程仅本人可查。'),
  publications:seasons.filter(s=>s.publication).slice(0,2).map(s=>({seasonNo:s.seasonNo,text:s.publication!.text})),
  mentorReview:mentorReview(p,w,c),
  divisions:choices,
  canRegister:choices.some(d=>d.canRegister),
  registered:entry?divisions.find(d=>d.id===entry.divisionId)?.title:undefined,
  withdrawn:entry?.withdrawn??false,
  referee:s?.config.goldenReferee?{name:displayNameOf(w,p,s.config.goldenReferee.npcId),place:LOCATIONS[s.config.goldenReferee.homeLocationId]?.name??'裁判岗位'}:undefined,
  activeMatch:active&&!active.finished?{bout:active.bout,score:`本人 ${active.ends.filter(e=>e==='player_won'||e==='enemy_fled').length} 胜，对手 ${active.ends.filter(e=>e==='player_lost').length} 胜`}:undefined,
  canWithdraw:free&&!!entry&&!entry.withdrawn&&['registration','locked','playing'].includes(phase),
  matches:entry?.schedule.map(m=>({npcId:m.npcId,name:displayNameOf(w,p,m.npcId),locationId:w.npc[m.npcId]?.loc,
   place:LOCATIONS[w.npc[m.npcId]?.loc??'']?.name??'去向未明',outcome:m.result?.outcome??(m.started?'进行中':'待交手'),canStart:free&&!entry.withdrawn&&phase==='playing'&&!m.started&&!m.result&&p.loc===w.npc[m.npcId]?.loc&&npcs.get(m.npcId)?.available===true&&(!entry.divisionId.startsWith('golden_')||npcs.get(effective.goldenReferee!.npcId)?.available===true)}))??[],
  awards:seasons.flatMap(s=>s.awards.filter(a=>a.playerId===p.id).map(a=>{const where=registrationFor(s.config,a.divisionId).homeLocationId;return {seasonNo:s.seasonNo,cult:a.cult,contribution:a.contribution,title:a.title,rank:a.rank,
   canPublic:free&&!a.publicClaimed&&(p.loc===s.config.venue.id||p.loc===where),canContribution:free&&!a.contributionClaimed&&isSectMember(p)&&a.contributionSectId===selectedSectId(p)&&(p.loc===s.config.venue.id||p.loc===where),publicClaimed:a.publicClaimed,contributionClaimed:a.contributionClaimed};})),
  histories:historyOpponents(c).flatMap(o=>{if(w.npc[o.npcId]?.loc!==p.loc)return [];const rows=repo().history(c,WORLD_ID,p.id,o.npcId);if(!rows.length)return [];
   return [{npcId:o.npcId,name:displayNameOf(w,p,o.npcId),...tournamentRevisit(historyConfig(c,o.npcId),o.npcId,p.id,{worldId:WORLD_ID,currentSeasonNo:n},rows,(world,id)=>repo().source(world,id))}];})};
}
