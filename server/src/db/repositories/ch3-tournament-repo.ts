import {preparedStatement} from '../prepared-statement.ts';
/** All G6 SQL lives here. Called within the original world/player/event transaction. */
import {createHash} from 'node:crypto';
import {getDb} from '../driver.ts';
import {validateTournamentConfig,type TournamentConfig,type TournamentHistoryRow,type TournamentHistorySource} from '../../domain/data/ch3-tournament.ts';
import {advanceTournamentSeason,tournamentPublicationText,settleTournament,claimTournamentReward,type TournamentSeason} from '../../domain/ch3-tournament.ts';
import type {TournamentMatch} from '../../domain/ch3-tournament-match.ts';
import {parseBattleRecord} from '../../domain/battle/session.ts';
import type {TournamentMutation} from '../../domain/ch3-tournament-runtime.ts';
import type {GameEvent} from '../../domain/types.ts';
import {SchoolDraftRepository} from './ch3-school-draft-repo.ts';
import {parseSchoolSource} from '../../domain/ch3-school-types.ts';
import {validateGoldenTournamentAuthor,type GoldenTournamentAuthor} from '../../domain/data/ch3-golden-tournament.ts';
const digest=(s:string)=>createHash('sha256').update(s).digest('hex');
const canonical=(v:unknown)=>JSON.stringify(v,(_,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])):x);
const scope=(s:TournamentSeason)=>[s.worldId,s.config.id,s.seasonNo];
function decode(row:Record<string,unknown>):any {
 if(typeof row.body!=='string'||row.body.length>524288||digest(row.body)!==row.digest)throw Error('corrupt_tournament_row');
 try{return JSON.parse(row.body);}catch{throw Error('corrupt_tournament_json');}
}
export class TournamentRepository {
 private db:ReturnType<typeof getDb>;
 constructor(db=getDb()){this.db=db;}
 goldenAuthor(worldId:string,seed:number,tournamentId:string):{version:1;author:GoldenTournamentAuthor;activationSeasonNo:number}|undefined {
  const key=JSON.stringify(['ch3_tournament_gold',worldId,seed,tournamentId]);
  const row=preparedStatement(this.db,'SELECT value FROM world_meta WHERE key=?').get(key);if(!row)return;
  try{if(typeof row.value!=='string'||row.value.length>65536)throw Error();const r=JSON.parse(row.value);
   if(r.version!==1||!Number.isSafeInteger(r.activationSeasonNo)||r.activationSeasonNo<0)throw Error();validateGoldenTournamentAuthor(r.author,[]);return r;
  }catch{throw Error('corrupt_golden_tournament_author');}
 }
 saveGoldenAuthor(worldId:string,seed:number,tournamentId:string,record:{version:1;author:GoldenTournamentAuthor;activationSeasonNo:number}):void {
  if(!Number.isSafeInteger(seed)||!Number.isSafeInteger(record.activationSeasonNo)||record.activationSeasonNo<0)throw Error('invalid_golden_tournament_activation');
  validateGoldenTournamentAuthor(record.author,[]);const key=JSON.stringify(['ch3_tournament_gold',worldId,seed,tournamentId]);
  preparedStatement(this.db,'INSERT INTO world_meta(key,value) VALUES(?,?) ON CONFLICT(key) DO NOTHING').run(key,JSON.stringify(record));
  if(JSON.stringify(this.goldenAuthor(worldId,seed,tournamentId))!==JSON.stringify(record))throw Error('golden_tournament_author_conflict');
 }
 load(c:Pick<TournamentConfig,'id'>,worldId:string,seasonNo:number):TournamentSeason|undefined {
  const row=preparedStatement(this.db,'SELECT * FROM ch3_tournament_seasons WHERE world_id=? AND tournament_id=? AND season_no=?').get(worldId,c.id,seasonNo);if(!row)return;
  const s=decode(row) as TournamentSeason;
  try{
   // Older hosts passed WorldState as a structurally compatible clock. Verify the
   // original body digest above, then retain only the rule-owned clock fields.
   s.lastClock={day:s.lastClock.day,hour:s.lastClock.hour,tick:s.lastClock.tick};
   validateTournamentConfig(s.config);
   if(s.worldId!==worldId||s.config.id!==c.id||s.seasonNo!==seasonNo||s.revision!==row.revision||!advanceTournamentSeason(s,s.lastClock).ok
    ||!Array.isArray(s.awards)||new Set(s.entries.map(e=>e.playerId)).size!==s.entries.length)throw Error();
   for(const e of s.entries)if(!Array.isArray(e.schedule)||typeof e.withdrawn!=='boolean'||!s.config.opponents.some(o=>o.divisionId===e.divisionId))throw Error();
   for(const a of s.awards)if(!s.entries.some(e=>e.playerId===a.playerId)||![a.cult,a.contribution,a.wins].every(n=>Number.isSafeInteger(n)&&n>=0)
    ||typeof a.publicClaimed!=='boolean'||typeof a.contributionClaimed!=='boolean')throw Error();
  }catch{throw Error('corrupt_tournament_season');}
  if(s.publication&&!this.publicationMatches(s,s.publication))throw Error('corrupt_tournament_publication');return s;
 }
 private publicationMatches(s:TournamentSeason,p:NonNullable<TournamentSeason['publication']>):boolean {
  if(!s.awardsPrepared||!Number.isSafeInteger(p.eventId)||p.eventId<=0||!Number.isSafeInteger(p.tick)||p.tick<0||p.tick>s.lastClock.tick||p.text!==tournamentPublicationText(s))return false;
  if((s.publicationPolicy==='aggregate_v2'?2:undefined)!==p.version)return false;
  const event=preparedStatement(this.db,'SELECT kind,text,tick,loc,actor,audience FROM world_events WHERE id=?').get(p.eventId);
  return !!event&&event.kind==='sys'&&event.text===p.text&&event.tick===p.tick&&event.loc===s.config.venue.id&&event.actor===null&&event.audience==='scene';
 }
 publication(s:TournamentSeason,eventId:number,event:GameEvent,tick:number):TournamentSeason {
  if(s.publication)return s;const p={eventId,text:event.text,tick,...(s.publicationPolicy==='aggregate_v2'?{version:2 as const}:{})};if(!this.publicationMatches(s,p))throw Error('invalid_tournament_publication');
  return {...s,revision:s.revision+1,publication:p};
 }
 /** Private, read-only evidence projection. A real event JOIN is required for each consumed school source. */
 courseEvidence(actor:string){
  const school=new SchoolDraftRepository(),contract=school.effective(actor);if(!contract)return;
  for(const lesson of school.lessons(actor,contract.sectId).filter(l=>l.contractId===contract.id&&l.completedTick!==undefined)){
   const sources=[['learn',lesson.learnId],['practice',lesson.practiceId],['fulfill',lesson.fulfillId]] as const;
   const ids:number[]=[];let valid=true;
   for(const [kind,id]of sources){
    if(!id){valid=false;break;}
    const rows=preparedStatement(this.db,'SELECT s.body,e.id,e.actor,e.audience FROM ch3_school_sources s JOIN ch3_school_source_events l ON l.source_id=s.id JOIN world_events e ON e.id=l.event_id WHERE s.id=? AND s.player_id=? AND s.sect_id=?').all(id,actor,contract.sectId);
    const row=rows.length===1?rows[0]:undefined;let source;try{source=row&&parseSchoolSource(JSON.parse(String(row.body)));}catch{}
    if(!row||row.actor!==actor||row.audience!=='self'||!source||source.actor!==actor||source.sectId!==contract.sectId||source.bindingId!==lesson.id||source.id!==id
     ||(kind!=='fulfill'&&source.detail.lessonKey!==lesson.lessonKey)||(source.kind!==kind&&!(kind==='practice'&&source.kind==='exercise'))){valid=false;break;}
    ids.push(Number(row.id));
   }
   if(valid&&new Set(ids).size===ids.length)return {contract,lesson,eventIds:ids};
  }
 }
 seasons(c:TournamentConfig,worldId:string):TournamentSeason[]{
  return preparedStatement(this.db,'SELECT season_no FROM ch3_tournament_seasons WHERE world_id=? AND tournament_id=? ORDER BY season_no DESC').all(worldId,c.id)
   .map(r=>this.load(c,worldId,Number(r.season_no))!);
 }
 /** Private original settlement + actual pair events + immutable public-claim receipt; rank alone is never a sweep. */
 personalSweep(worldId:string,actor:string,day:number,tick:number):boolean {
  const rows=preparedStatement(this.db,"SELECT DISTINCT s.tournament_id,s.season_no FROM ch3_tournament_seasons s JOIN json_each(s.body,'$.entries') e WHERE s.world_id=? AND json_extract(e.value,'$.playerId')=? ORDER BY s.season_no DESC").all(worldId,actor);
  for(const row of rows){
   const s=this.load({id:String(row.tournament_id)},worldId,Number(row.season_no));
   if(!s||!s.awardsPrepared||!s.publication||s.lastClock.day>day||s.lastClock.tick>tick)continue;
   const entry=s.entries.find(e=>e.playerId===actor),award=s.awards.find(a=>a.playerId===actor);
   if(!entry||entry.withdrawn||!entry.schedule.length||!award?.publicClaimed||award.title!=='champion'
    ||entry.schedule.some(m=>m.result?.outcome!=='player_won'||m.result.realWin!==true||m.result.playedBouts<2))continue;
   const calculated=settleTournament({...s,awardsPrepared:false,awards:[]},s.lastClock);
   const expected=calculated.ok?calculated.season.awards.find(a=>a.playerId===actor):undefined;
   if(!expected||canonical({...award,publicClaimed:false,contributionClaimed:false})!==canonical(expected))continue;
   const reward=claimTournamentReward({...s,awards:s.awards.map(a=>a.playerId===actor?{...a,publicClaimed:false}:a)},s.lastClock,{worldId,playerId:actor,kind:'public'});
   if(!reward.ok)continue;
   const stored=preparedStatement(this.db,'SELECT * FROM ch3_tournament_receipts WHERE receipt_key=? AND world_id=? AND tournament_id=? AND season_no=?').get(reward.value.receiptKey,worldId,s.config.id,s.seasonNo);
   if(!stored||canonical(decode(stored))!==canonical(reward.value))continue;
   const pairs=preparedStatement(this.db,'SELECT event_id FROM ch3_tournament_sources WHERE world_id=? AND tournament_id=? AND season_no=? AND player_id=?').all(worldId,s.config.id,s.seasonNo,actor)
    .map(r=>this.source(worldId,Number(r.event_id)));
   if(entry.schedule.every(m=>pairs.some(p=>p?.matchId===m.matchId&&p.npcId===m.npcId&&p.outcome==='npc_lost'&&p.committed)))return true;
  }
  return false;
 }
 match(s:TournamentSeason,playerId:string):{match:TournamentMatch;revision:number}|undefined {
  const row=preparedStatement(this.db,'SELECT * FROM ch3_tournament_matches WHERE world_id=? AND tournament_id=? AND season_no=? AND player_id=?').get(...scope(s),playerId);if(!row)return;
  const m=decode(row) as TournamentMatch;
  const schedule=s.entries.find(e=>e.playerId===playerId)?.schedule.find(r=>r.matchId===m.matchId);
  const battle=structuredClone(m.battle);if(m.finished)delete battle.ended;
  const rec=parseBattleRecord({v:1,id:'validate',kind:'ch3_tournament',meta:{},startedAt:0,lastAt:0,state:battle,restore:m.restore});
  if(!rec||m.worldId!==s.worldId||m.tournamentId!==s.config.id||m.seasonNo!==s.seasonNo||m.playerId!==playerId||!schedule
   ||schedule.seed!==m.seed||schedule.npcId!==m.npcId||m.bout<1||m.bout>3||!Array.isArray(m.ends)||m.ends.length>3||typeof m.finished!=='boolean'
   ||m.battle.player.id!==m.playerId||m.battle.enemy.id!==m.npcId||m.player.id!==m.playerId||m.enemy.id!==m.npcId
   ||m.divisionId!==s.entries.find(e=>e.playerId===playerId)?.divisionId
   ||m.policyVersion!==s.policyVersion||!Number.isSafeInteger(row.revision))throw Error('corrupt_tournament_match');
  return {match:m,revision:Number(row.revision)};
 }
 save(m:TournamentMutation):void {
  const s=m.season,body=JSON.stringify(s),args=scope(s);
  if(m.expectedRevision===null){preparedStatement(this.db,'INSERT INTO ch3_tournament_seasons(world_id,tournament_id,season_no,revision,body,digest) VALUES(?,?,?,?,?,?)').run(...args,s.revision,body,digest(body));}
  else if(s.revision!==m.expectedRevision){
   const r=preparedStatement(this.db,'UPDATE ch3_tournament_seasons SET revision=?,body=?,digest=? WHERE world_id=? AND tournament_id=? AND season_no=? AND revision=?').run(s.revision,body,digest(body),...args,m.expectedRevision);
   if(Number(r.changes)!==1)throw Error('stale_tournament_revision');
  }else{
   const row=preparedStatement(this.db,'SELECT revision FROM ch3_tournament_seasons WHERE world_id=? AND tournament_id=? AND season_no=?').get(...args);
   if(row?.revision!==m.expectedRevision)throw Error('stale_tournament_revision');
  }
  if(m.match){const b=JSON.stringify(m.match),r=m.matchRevision;
   if(r===undefined){if(Number(preparedStatement(this.db,'INSERT INTO ch3_tournament_matches(world_id,tournament_id,season_no,player_id,revision,body,digest) VALUES(?,?,?,?,?,?,?) ON CONFLICT(world_id,tournament_id,season_no,player_id) DO UPDATE SET revision=excluded.revision,body=excluded.body,digest=excluded.digest WHERE json_extract(ch3_tournament_matches.body,\'$.finished\')=1').run(...args,m.match.playerId,0,b,digest(b)).changes)!==1)throw Error('active_tournament_match_conflict');}
   else if(Number(preparedStatement(this.db,'UPDATE ch3_tournament_matches SET revision=revision+1,body=?,digest=? WHERE world_id=? AND tournament_id=? AND season_no=? AND player_id=? AND revision=?').run(b,digest(b),...args,m.match.playerId,r).changes)!==1)throw Error('stale_tournament_match');
  }
  if(m.reward&&!m.reward.replay){const b=JSON.stringify(m.reward);
   preparedStatement(this.db,'INSERT INTO ch3_tournament_receipts(receipt_key,world_id,tournament_id,season_no,body,digest) VALUES(?,?,?,?,?,?)').run(m.reward.receiptKey,...args,b,digest(b));
  }
 }
 link(s:TournamentSeason,m:TournamentMatch,event:GameEvent,eventId:number,tick:number):void {
  const row=preparedStatement(this.db,'SELECT kind,text,actor,audience,tick FROM world_events WHERE id=?').get(eventId);
  if(!row||row.kind!==event.t||row.text!==event.text||row.actor!==m.playerId||row.audience!=='self'||row.tick!==tick)throw Error('invalid_tournament_source');
  const result=s.entries.find(e=>e.playerId===m.playerId)!.schedule.find(r=>r.matchId===m.matchId)!.result!;
  const source:TournamentHistoryRow={worldId:s.worldId,tournamentId:s.config.id,seasonNo:s.seasonNo,matchId:m.matchId,npcId:m.npcId,
   opponentId:m.playerId,divisionId:m.divisionId,outcome:result.outcome==='player_won'?'npc_lost':result.outcome==='player_lost'?'npc_won':result.outcome==='draw'?'draw':'opponent_forfeited',sourceEventId:eventId};
  const body=JSON.stringify({source,event,tick});
  preparedStatement(this.db,'INSERT INTO ch3_tournament_sources(world_id,tournament_id,season_no,match_id,player_id,npc_id,event_id,body,digest) VALUES(?,?,?,?,?,?,?,?,?)').run(...scope(s),m.matchId,m.playerId,m.npcId,eventId,body,digest(body));
 }
 history(c:TournamentConfig,worldId:string,playerId:string,npcId:string):TournamentHistoryRow[]{
  return preparedStatement(this.db,'SELECT event_id FROM ch3_tournament_sources WHERE world_id=? AND tournament_id=? AND player_id=? AND npc_id=? ORDER BY season_no DESC LIMIT 2').all(worldId,c.id,playerId,npcId)
   .flatMap(r=>{const s=this.source(worldId,Number(r.event_id));return s?[s]:[];});
 }
 source(worldId:string,eventId:number):TournamentHistorySource|undefined {
  const row=preparedStatement(this.db,'SELECT * FROM ch3_tournament_sources WHERE world_id=? AND event_id=?').get(worldId,eventId);if(!row)return;
  const {source,event,tick}=decode(row),actual=preparedStatement(this.db,'SELECT kind,text,actor,audience,tick FROM world_events WHERE id=?').get(eventId);
  if(!actual||source.worldId!==worldId||source.sourceEventId!==eventId||source.tournamentId!==row.tournament_id||source.seasonNo!==row.season_no
   ||source.matchId!==row.match_id||source.opponentId!==row.player_id||source.npcId!==row.npc_id||actual.kind!==event.t||actual.text!==event.text||actual.actor!==source.opponentId||actual.audience!=='self'||actual.tick!==tick)return;
  const storedSeason=preparedStatement(this.db,'SELECT * FROM ch3_tournament_seasons WHERE world_id=? AND tournament_id=? AND season_no=?').get(worldId,source.tournamentId,source.seasonNo);
  if(!storedSeason)return;const season=decode(storedSeason) as TournamentSeason;
  const entry=season.entries.find(e=>e.playerId===source.opponentId),match=entry?.schedule.find(m=>m.matchId===source.matchId),result=match?.result;
  const expected=result?.outcome==='player_won'?'npc_lost':result?.outcome==='player_lost'?'npc_won':result?.outcome==='draw'?'draw':'opponent_forfeited';
  if(!match||!result||entry?.divisionId!==source.divisionId||match.npcId!==source.npcId||source.outcome!==expected)return;
  return {...source,committed:true,audience:{kind:'private',viewerIds:[source.opponentId]}};
 }
}
