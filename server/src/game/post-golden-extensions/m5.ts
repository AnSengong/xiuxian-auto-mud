/** Original Gateway, alchemy and TEAM engines. Every write joins Runtime's transaction. */
import {pgxTeamBattleOptions} from './battle-view.ts';
import {partyEnabled} from '../party-runtime.ts';
import {LGE_ALCHEMY_ENABLED} from '../../shared/config.ts';
import {randomInt} from 'node:crypto';
import type {Action,GameState,Player,WorldState} from '../../domain/types.ts';
import {currentTransactionContext,type TransactionContext} from '../../db/driver.ts';
import type {PgxM5Request} from '../../shared/post-golden-m5-request.ts';
import type {PgxReceipt,PgxGrant,PgxAccountEntry} from '../../domain/sect-affiliation.ts';
import type {PgxSectionView,PgxActionView} from '../../shared/post-golden-view.ts';
import type {ExtensionTemplate} from '../../shared/post-golden-extension-view.ts';
import {loadExtension,saveExtension,type ExtensionDocument} from '../../db/repositories/post-golden-extension-repo.ts';
import {loadPlayerById,savePlayerPreservingPresence,isPlayerOnline} from '../../db/repositories/player-repo.ts';
import {listStoryFacts,loadReceipt,loadIdentity,loadAccount} from '../../db/repositories/sect-affiliation-repo.ts';
import {ensureCompetitionEpoch,competitionEpochOf} from '../../db/repositories/sect-competition-repo.ts';
import {pgxWorldId,pgxPackets,pgxContentPackets,pgxReceiptId,pgxEntryHandle,pgxEnabled,pgxCompetitionsEnabled,pgxCraftEnabled,pgxTeamEnabled} from '../post-golden-runtime.ts';
import {pgxPermissionContext} from '../post-golden-visibility.ts';
import {contentFor} from '../../domain/post-golden-content.ts';
import {m5Topics,M5_AWARDS} from '../../domain/data/competitions/m5.ts';
import {prepareCraftRun,parseCraftRun,planCraftBatch,craftScore,closeCraftRun,type CraftCompetitionRun} from '../../domain/sect-competition/craft.ts';
import {prepareTeamCompetition,applyTeamCompetition,teamCompetitionLastUtc,teamCompetitionBattleContent,restoreTeamCompetition,teamPersonalResult,type TeamCompetitionRun,type TeamOperation,type TeamStageContext} from '../../domain/sect-competition/team.ts';
import {competitionEpoch,competitionHour,competitionDivisionName} from '../../domain/sect-competition/policy.ts';
import {resolvePgxAccess} from '../../domain/sect-permissions.ts';
import {meetsStageRequirement} from '../../domain/cultivation/stage-access.ts';
import {playerStage} from '../../domain/cultivation/player-stage.ts';
import {compareCultivation,stageFromLegacyRealm} from '../../domain/cultivation/stage.ts';
import {battleContent} from '../../domain/battle/content.ts';
import {teamCommandBlock} from '../../domain/battle/engine.ts';
import {battleItemCounts} from '../../domain/battle/attributes.ts';
import {removeItem} from '../../domain/store.ts';
import {ALCHEMY} from '../../domain/data/alchemy.ts';
import {alchemyRecord} from '../../domain/alchemy.ts';
import {hiddenAsleep,headingHome} from '../../domain/npc-schedule.ts';
import {isEscorted} from '../../domain/escort.ts';
import {npcDefOf} from '../../domain/npc-registry.ts';
import {applyPartyCommand} from '../../domain/party/rules.ts';
import {partyRosterUnits} from '../../domain/party/instance.ts';
import {npcPartyFactsOf} from '../../domain/party/npc-availability.ts';
import {memberKey} from '../../domain/party/contracts.ts';
import {loadParty,partyOfMember,partyOccupancies,commitPartySnapshot} from '../../db/repositories/party-repo.ts';
import {savePartySession,loadPartySession,sessionForMember,registerManagedPartyAdapter} from '../../db/repositories/party-session-repo.ts';
import {commitExtensionReceipt,extensionFact} from './common.ts';
let alchemyAvailable=LGE_ALCHEMY_ENABLED;
export function configureM5Alchemy(enabled:boolean){alchemyAvailable=enabled;}
const craftOn=()=>pgxCraftEnabled()&&alchemyAvailable,teamOn=()=>pgxTeamEnabled()&&partyEnabled();
const runPrefix=()=> 'pgxm5_'+pgxReceiptId({id:'m5_world_scope'}as Player,'world_scope_binding').slice(5,17)+'_';
const systemOwner='m5_host',flags=()=>({pgxEnabled:pgxEnabled(),competitionsEnabled:pgxCompetitionsEnabled(),craftEnabled:craftOn(),teamEnabled:teamOn()});
interface Ref {id:string;ownerId:string;kind:'craft'|'team'}
interface CraftSaved {run:CraftCompetitionRun;claimed:boolean;award:typeof M5_AWARDS;closeHour:number;institutionId:string}
interface TeamSaved {run:TeamCompetitionRun;claimed:readonly string[];award:typeof M5_AWARDS;closeHour:number;institutionId:string}
const index=()=>loadExtension<Ref[]>(pgxWorldId(),systemOwner,'m5_index','runs');
function addRef(tx:TransactionContext,ref:Ref){const old=index(),rows=old?.value??[];if(rows.some(r=>r.id===ref.id))throw Error('m5_duplicate');if(rows.length>=256)throw Error('m5_history_full');saveExtension(tx,{worldId:pgxWorldId(),ownerId:systemOwner,kind:'m5_index',id:'runs'},old?.revision??null,[...rows,ref]);}
function craft(ref:Ref){const d=loadExtension<CraftSaved>(pgxWorldId(),ref.ownerId,'m5_craft',ref.id);if(!d)throw Error('m5_missing');parseCraftRun(JSON.stringify(d.value.run));return d;}
function team(id:string){const d=loadExtension<TeamSaved>(pgxWorldId(),systemOwner,'m5_team',id);if(!d)throw Error('m5_missing');restoreTeamCompetition(JSON.stringify(d.value.run),battleContent());return d;}
const clockWaiting=(run:TeamCompetitionRun,now:number)=>now<teamCompetitionLastUtc(run);
const CLOCK_WAIT='试炼正在等候计时恢复，进度与消耗已保留，请稍后重试。';
const hour=(w:WorldState)=>competitionHour({day:w.day,hour:w.hour,tick:w.tick});
function season(w:WorldState,org:string,kind:'craft'|'team'){const id=org+'_'+kind,epoch=competitionEpochOf(pgxWorldId(),id);return epoch===undefined||hour(w)<epoch?null:{no:Math.floor((hour(w)-epoch)/336),close:epoch+(Math.floor((hour(w)-epoch)/336)+1)*336};}
function head(org:string){const h=pgxPackets().find(h=>h.institution.id===org);if(!h)throw Error('unknown_institution');return h;}
function present(p:Player,w:WorldState,npc:string,loc:string){const n=w.npc[npc];return p.loc===loc&&!!n&&n.loc===loc&&!n.departed&&!hiddenAsleep(w,p,npc)&&!headingHome(w,npc)&&!isEscorted(w,npc);}
export function ownSources(p:Player,org:string){const out:import('../../db/repositories/sect-affiliation-repo.ts').PgxStoryFact[]=[];let cursor:string|null=null;do{const page=listStoryFacts(pgxWorldId(),p.id,org,cursor);out.push(...page.items);cursor=page.nextCursor;}while(cursor);return out.filter(f=>['study_admitted','commission_completed','competition_result'].includes(f.kind)&&loadReceipt(pgxWorldId(),p.id,f.sourceReceiptId)?.effectRefs.some(e=>e.kind==='story_fact'&&e.id===f.id));}
function allowed(p:Player,org:string,kind:'craft'|'team'){const access=pgxPermissionContext(p);return !!access&&resolvePgxAccess(access,org,'compete',org+'_'+kind).allowed;}
function admissionSource(p:Player,org:string){const access=pgxPermissionContext(p),grant=access&&resolvePgxAccess(access,org,'compete',org+'_team');if(!grant||!grant.allowed)throw Error('team_missing_admission');return grant.sourceReceiptId;}
function requireFree(p:Player){if(p.hp<=0||p.flags.battle||p.flags.journey||p.flags.secretRealm?.run)throw Error('busy');}
function admission(tx:TransactionContext,s:GameState,q:Extract<PgxM5Request,{op:'admit'}>,a:Action,emit:(t:string)=>readonly number[],forgeAdmission=false){
 const org=q.institutionId,h=head(org),p=s.player,k=q.kind==='craft_competition'?'craft':'team';if(!(k==='craft'?(craftOn()||forgeAdmission):teamOn()))throw Error('feature_off');
 if(!meetsStageRequirement(p,{realm:'golden',layer:k==='team'?4:1})||!present(p,s.world,h.institution.roles.officer!,h.institution.departments.office!))throw Error('not_present_or_stage');
 if((loadIdentity(pgxWorldId(),p.id,org)?.revision??0)!==q.expectedRevision)throw Error('stale');
 if(!ownSources(p,org).some(f=>f.sourceReceiptId===q.sourceReceiptId)||allowed(p,org,k))throw Error('source_unproven_or_admitted');
 const access=pgxPermissionContext(p)!,program=access.registry.institutions[org]?.programs.find(pr=>pr.id===org+'_'+k+'_admission');if(!program)throw Error('missing_m5_program');
 const grant:PgxGrant={version:1,id:'g_'+pgxReceiptId(p,q.requestId),worldId:pgxWorldId(),ownerId:p.id,institutionId:org,programId:program.id,kind:'guest',status:'active',revision:1,sourceReceiptId:pgxReceiptId(p,q.requestId),issuedAtUtc:s.now!,endedAtUtc:null,primaryStudy:false,scopes:program.scopes};
 return commitExtensionReceipt(tx,p,org,a,s.now!,emit('已按本人实际履历核验本赛种资格；不会占用或替换正式宗籍。'),[],{grants:[{grant,expectedRevision:null}]});
}
/** Called only by the Forge Gateway after its independent switch is checked. Same source/revision/role guard. */
export function admitCraftForForge(tx:TransactionContext,s:GameState,q:Extract<PgxM5Request,{op:'admit'}>,a:Action,emit:(t:string)=>readonly number[]){
 if(q.kind!=='craft_competition'||!pgxCraftEnabled())throw Error('forge_admission_unavailable');
 return admission(tx,s,q,a,emit,true);
}
function accountAward(p:Player,org:string,id:string,n:number):PgxAccountEntry[]{if(!n)return [];const account=loadAccount(pgxWorldId(),p.id,org),available=account?.available??0,total=account?.total??0;return [{version:1,id:'a_'+id,worldId:pgxWorldId(),ownerId:p.id,institutionId:org,operation:'grant',source:'competition',sourceReceiptId:id,businessKey:'m5_award_'+id,amount:n,beforeAvailable:available,afterAvailable:available+n,beforeTotal:total,afterTotal:total+n}];}
function teamContext(w:WorldState,partyId:string,org:string,now:number):TeamStageContext{
 const b=loadParty(partyId);if(!b)throw Error('party_missing');const humans=b.party.members.filter(m=>m.kind==='player').map(m=>loadPlayerById(m.id)!);if(humans.some(p=>!p))throw Error('party_player_missing');
 for(const p of humans){requireFree(p);if(!isPlayerOnline(p.id)||p.loc!==head(org).institution.departments.training||!allowed(p,org,'team')||sessionForMember(p.id))throw Error('team_member_unavailable');}
 const units=partyRosterUnits(b.party.members,humans,w),occupied=partyOccupancies();
 return {worldId:pgxWorldId(),playing:teamOn(),now,flags:flags(),book:b,members:b.party.members.map((m,i)=>({key:memberKey(m),stage:m.kind==='player'?playerStage(humans.find(p=>p.id===m.id)!):stageFromLegacyRealm(npcDefOf(w,m.id)?.realm),unit:{...units[i]!,id:memberKey(m)},...(m.kind==='player'?{admission:{worldId:pgxWorldId(),ownerId:m.id,competitionId:org+'_team',sourceReceiptId:admissionSource(humans.find(p=>p.id===m.id)!,org),valid:true}}:{npcFacts:npcPartyFactsOf(w,m.id,{inviterLoc:head(org).institution.departments.training!,occupancy:occupied,partyId,partyNpcIds:b.party.members.filter(m=>m.kind==='npc').map(m=>m.id)})})}))};
}
function persistTeam(tx:TransactionContext,old:ExtensionDocument<TeamSaved>,run:TeamCompetitionRun,now:number,bookWritten=false){
 const before=old.value.run.state,after=run.state;
 if(bookWritten){if(JSON.stringify(loadParty(after.partyId))!==JSON.stringify(after.book))throw Error('team_party_drift');}
 else if(JSON.stringify(before.book)!==JSON.stringify(after.book))commitPartySnapshot(tx,run.operations.at(-1)?.t==='start'?(run.operations.at(-1)! as Extract<TeamOperation,{t:'start'}>).context.book:before.book,after.book,now);
 const shadow=after.session??after.lastSession;
 if(shadow){const saved=loadPartySession(shadow.id);if(JSON.stringify(saved)!==JSON.stringify(shadow))savePartySession(shadow,saved?.revision);}
 for(const member of run.origin.context.book.party.members.filter(m=>m.kind==='player')){
  const key=memberKey(member),p=loadPlayerById(member.id),u=(after.session?[after.session.battle.player,...after.session.battle.allies]:after.units).find(u=>u.id===key);if(!p||!u)throw Error('team_player_missing');
  if(!after.departed.includes(key)){p.hp=Math.min(p.hpMax,u.hp);p.mp=Math.min(p.mpMax,u.mp);}
  const previous=before.people[key]?.consumed??{},next=after.people[key]?.consumed??{};
  for(const [item,count]of Object.entries(next)){const n=count-(previous[item]??0);if(n<0||n>0&&!removeItem(p,item,n))throw Error('team_inventory_changed');}
  savePlayerPreservingPresence(p);
 }
 return saveExtension(tx,{worldId:pgxWorldId(),ownerId:systemOwner,kind:'m5_team',id:old.id},old.revision,{...old.value,run});
}
export function activeM5Team(p:Player){const session=sessionForMember(p.id);return session?.templateId.startsWith('pgxm5_')?session:null;}
export function maintainM5(tx:TransactionContext,w:WorldState,now:number){
 if(Number.isSafeInteger(w.hour)&&w.hour>=0&&w.hour<12&&pgxCompetitionsEnabled())for(const h of pgxPackets())for(const k of ['craft','team']as const)if(k==='craft'?craftOn():teamOn())ensureCompetitionEpoch(tx,pgxWorldId(),h.institution.id+'_'+k,competitionEpoch({day:w.day,hour:w.hour,tick:w.tick}));
 for(const ref of index()?.value??[]){
  if(ref.kind==='craft'){const d=craft(ref);if(!d.value.run.closed&&(!craftOn()||hour(w)>=d.value.closeHour))saveExtension(tx,{worldId:pgxWorldId(),ownerId:ref.ownerId,kind:'m5_craft',id:ref.id},d.revision,{...d.value,run:closeCraftRun(d.value.run)});}
  else {const d=team(ref.id);if(d.value.run.state.status==='settled'||clockWaiting(d.value.run,now))continue;if(!teamOn()||hour(w)>=d.value.closeHour){let run=d.value.run;if(!run.state.session){run=applyTeamCompetition(run,{t:'settle',now},battleContent());saveExtension(tx,{worldId:pgxWorldId(),ownerId:systemOwner,kind:'m5_team',id:d.id},d.revision,{...d.value,run});continue;}if(run.state.session)run=applyTeamCompetition(run,{t:'stop',now},battleContent());run=applyTeamCompetition(run,{t:'settle',now},battleContent());persistTeam(tx,d,run,now);}}
 }
}
export function executeM5(tx:TransactionContext,s:GameState,q:PgxM5Request,a:Action,emit:(t:string|readonly import('../../domain/types.ts').GameEvent[])=>readonly number[]):PgxReceipt{
 const p=s.player,h=pgxPackets().find(h=>h.institution.id===q.institutionId||pgxEntryHandle(p,h.institution.id)===q.institutionId);if(!h)throw Error('unknown_institution');const org=h.institution.id;q={...q,institutionId:org};const kind=q.kind==='craft_competition'?'craft':'team',now=s.now!;
 if(q.op==='admit')return admission(tx,s,q,a,emit);
 requireFree(p);
 if(q.op==='register'){
  if(!(kind==='craft'?craftOn():teamOn())||!allowed(p,org,kind)||!present(p,s.world,h.institution.roles.officer!,h.institution.departments.office!))throw Error('m5_registration_unavailable');
  if((loadIdentity(pgxWorldId(),p.id,org)?.revision??0)!==q.expectedRevision)throw Error('stale');
  const cycle=season(s.world,org,kind);if(!cycle)throw Error('m5_not_announced');const slot=org+'_'+cycle.no;if(loadExtension(pgxWorldId(),p.id,'m5_'+kind+'_slot',slot))throw Error('already_registered');
  const packet=contentFor([h],pgxContentPackets())[0]!,topics=m5Topics(h,packet,battleContent()),id=runPrefix()+pgxReceiptId(p,q.requestId).slice(5,25);
  if(kind==='craft'){
   const run=prepareCraftRun({worldId:pgxWorldId(),ownerId:p.id,competitionId:org+'_craft',seasonNo:cycle.no,entryId:id,policy:topics.craft});
   saveExtension(tx,{worldId:pgxWorldId(),ownerId:p.id,kind:'m5_craft',id},null,{run,claimed:false,award:M5_AWARDS,closeHour:cycle.close,institutionId:org} satisfies CraftSaved);addRef(tx,{id,ownerId:p.id,kind});saveExtension(tx,{worldId:pgxWorldId(),ownerId:p.id,kind:'m5_craft_slot',id:slot},null,{id});
  }else {
   const partyId=partyOfMember('player',p.id),b=partyId?loadParty(partyId):null;if(!b||b.party.leaderPlayerId!==p.id||b.party.status!=='ready')throw Error('team_not_ready');
   // Registration fixes people/division. Stage admission later checks every real member on site again.
   const destination=h.institution.departments.training!,originalLoc=p.loc;const members=b.party.members.filter(m=>m.kind==='player').map(m=>loadPlayerById(m.id)!);if(members.some(member=>!member||!isPlayerOnline(member.id)||member.loc!==originalLoc||!allowed(member,org,'team')))throw Error('team_member_unavailable');
   const units=partyRosterUnits(b.party.members,members,s.world),occupied=partyOccupancies();
   const context:TeamStageContext={worldId:pgxWorldId(),playing:true,now,flags:flags(),book:b,members:b.party.members.map((m,i)=>({key:memberKey(m),stage:m.kind==='player'?playerStage(members.find(member=>member.id===m.id)!):stageFromLegacyRealm(npcDefOf(s.world,m.id)?.realm),unit:{...units[i]!,id:memberKey(m)},...(m.kind==='player'?{admission:{worldId:pgxWorldId(),ownerId:m.id,competitionId:org+'_team',sourceReceiptId:admissionSource(members.find(member=>member.id===m.id)!,org),valid:true}}:{npcFacts:npcPartyFactsOf(s.world,m.id,{inviterLoc:originalLoc,occupancy:occupied,partyId:b.party.id,partyNpcIds:b.party.members.filter(m=>m.kind==='npc').map(m=>m.id)})})}))};
   const st=members.map(playerStage).sort(compareCultivation).at(-1)!,topic=topics.teams.find(t=>t.minimumStage.realmId===st.realmId)??topics.teams[0]!;
   const run=prepareTeamCompetition({worldId:pgxWorldId(),competitionId:org+'_team',seasonNo:cycle.no,runId:id,seed:randomInt(0x100000000),policy:topic,context});
   for(const member of members){if(loadExtension(pgxWorldId(),member.id,'m5_team_slot',slot))throw Error('team_member_already_registered');saveExtension(tx,{worldId:pgxWorldId(),ownerId:member.id,kind:'m5_team_slot',id:slot},null,{id});}
   saveExtension(tx,{worldId:pgxWorldId(),ownerId:systemOwner,kind:'m5_team',id},null,{run,claimed:[],award:M5_AWARDS,closeHour:cycle.close,institutionId:org} satisfies TeamSaved);addRef(tx,{id,ownerId:systemOwner,kind});
  }
  return commitExtensionReceipt(tx,p,org,a,now,emit(kind==='craft'?'本届疗伤丹三炉已登记，请在回春药铺向陈药师借原炉，材料、费用与成丹率照原规则。':'本届真人名单与档位已固定；到本宗演武场后逐段开始，仍需原队伍就绪与真实同意。'));
 }
 if(!q.runId)throw Error('run_required');let earned:{stones:number;contribution:number}|undefined;
 if(kind==='craft'){
  const d=craft({id:q.runId,ownerId:p.id,kind});if(d.value.institutionId!==org||d.revision!==q.expectedRevision)throw Error('stale');let run=d.value.run,claimed=d.value.claimed;
  if(q.op==='batch'){
   if(!craftOn()||hour(s.world)>=d.value.closeHour||!allowed(p,org,'craft')||p.loc!==ALCHEMY.loc||!s.alchemyEnabled)throw Error('craft_unavailable');
   const record=alchemyRecord(p);if(!record?.learned.includes(run.policy.recipeId))throw Error('learn_recipe_at_original_teacher');
   const marker=emit('本届第 '+(run.proofs.length+1)+' 炉开始，结果只按本次实际炼制记分。')[0];if(!marker)throw Error('event_missing');
   const clean:GameState={player:structuredClone(p),world:structuredClone(s.world),now,alchemyEnabled:s.alchemyEnabled};
   const planned=planCraftBatch(run,{worldId:pgxWorldId(),state:clean,action:{type:'alchemy_craft',id:ALCHEMY.npcId,name:run.policy.recipeId,text:JSON.stringify({owner:p.id,seq:record.seq,revision:run.policy.recipeRevision})},sourceEventId:'event_'+marker,expectedRevision:run.revision,flags:flags()});
   Object.assign(p,planned.state.player);Object.assign(s.world,planned.state.world);emit(planned.events);run=planned.run;if(run.proofs.length===3)run=closeCraftRun(run);
  }else if(q.op==='finish')run=closeCraftRun(run);
  else if(q.op==='claim'){
   if(!run.closed||claimed)throw Error('no_reward');const score=craftScore(run),policy=d.value.award.craft;if(!score.participated)throw Error('no_actual_batch');earned={stones:policy.participation.stones+score.score*policy.perScore.stones,contribution:policy.participation.contribution+score.score*policy.perScore.contribution};claimed=true;
  }else throw Error('invalid_operation');
  saveExtension(tx,{worldId:pgxWorldId(),ownerId:p.id,kind:'m5_craft',id:q.runId},d.revision,{...d.value,run,claimed});
 }else {
  const d=team(q.runId),run=d.value.run;if(d.value.institutionId!==org||d.revision!==q.expectedRevision||!run.origin.context.book.party.members.some(m=>m.kind==='player'&&m.id===p.id))throw Error('stale_or_foreign_run');
  if(clockWaiting(run,now))throw Error('team_clock_recovering');
  if(q.op==='claim'){
   if(run.state.session||d.value.claimed.includes(p.id)||!['completed','stopped','settled'].includes(run.state.status))throw Error('no_reward');const own=teamPersonalResult(run,p.id);if(!own.participationEligible)throw Error('no_actual_action');
   const policy=d.value.award.team,first=loadExtension(pgxWorldId(),p.id,'m5_first_full','team_v1'),full=own.fullCourseEligible&&!first;
   earned={stones:policy.participation.stones+own.completedStages*policy.perStage.stones+(full?policy.firstFull.stones:0),contribution:policy.participation.contribution+own.completedStages*policy.perStage.contribution+(full?policy.firstFull.contribution:0)};
   if(full)saveExtension(tx,{worldId:pgxWorldId(),ownerId:p.id,kind:'m5_first_full',id:'team_v1'},null,{runId:q.runId,receiptId:pgxReceiptId(p,q.requestId)});
   saveExtension(tx,{worldId:pgxWorldId(),ownerId:systemOwner,kind:'m5_team',id:q.runId},d.revision,{...d.value,claimed:[...d.value.claimed,p.id]});
  }else {
   const b=loadParty(run.state.partyId);if(!b||b.party.leaderPlayerId!==p.id&&q.op!=='command')throw Error('not_leader');let op:TeamOperation;
   if(q.op==='start'){if(!teamOn()||hour(s.world)>=d.value.closeHour)throw Error('feature_off');op={t:'start',context:teamContext(s.world,b.party.id,org,now)};}
   else if(q.op==='command'){if(!teamOn()||q.command.unitId!=='player:'+p.id)throw Error('invalid_command_owner');op={t:'command',actorId:p.id,roundRevision:q.roundRevision,round:q.round,command:q.command,now};}
   else if(q.op==='stop'){op=run.state.session?{t:'stop',now}:{t:'settle',now};}
   else throw Error('invalid_operation');persistTeam(tx,d,applyTeamCompetition(run,op,battleContent()),now);Object.assign(p,loadPlayerById(p.id)!);
  }
 }
 const facts=earned?[extensionFact(p,org,'competition_result',q.runId,q.requestId,now,{competitionId:org+'_'+kind,representingSectId:null,result:'participant'})]:[];
 if(earned)p.stones+=earned.stones;return commitExtensionReceipt(tx,p,org,a,now,emit(earned?'本届本人实际成绩已兑现：'+earned.stones+' 下品灵石、'+earned.contribution+' 本机构贡献。':'本次实际进度已保存，未做的炉次或阶段不记成功。'),facts,{entries:earned?accountAward(p,org,pgxReceiptId(p,q.requestId),earned.contribution):[]});
}
/** Register capabilities only. There are no reads, migrations or writes during import. */
registerManagedPartyAdapter({owns:s=>s.templateId.startsWith('pgxm5_'),waiting:(s,now)=>s.templateId.startsWith(runPrefix())&&clockWaiting(team(s.templateId).value.run,now),maintain(w,s,now){
 if(!s.templateId.startsWith(runPrefix()))return;const d=team(s.templateId);let run=d.value.run;if(clockWaiting(run,now))return;for(const m of run.state.book.party.members.filter(m=>m.kind==='player'))if(run.state.session){const online=isPlayerOnline(m.id);if((run.state.book.offlineSince[m.id]===undefined)!==online)run=applyTeamCompetition(run,{t:'presence',playerId:m.id,online,now},battleContent());}
 if(run.state.session){const result=applyPartyCommand(run.state.book,{type:'sweep',now},{switchOn:false});if(result.ok&&JSON.stringify(result.book)!==JSON.stringify(run.state.book))run=applyTeamCompetition(run,{t:'sweep',now},battleContent());}
 if(run.state.session&&(now>=run.state.session.expiresAt||!run.state.session.paused&&now>=run.state.session.roundDeadline))run=applyTeamCompetition(run,{t:'advance',now},battleContent());
 if(JSON.stringify(run)!==JSON.stringify(d.value.run))persistTeam(currentTransactionContext(),d,run,now);
 },lifecycle(w,s,before,result,now,command){if(!s.templateId.startsWith(runPrefix()))throw Error('m5_foreign_world');const d=team(s.templateId);if(clockWaiting(d.value.run,now))throw Error('team_clock_recovering');if(JSON.stringify(d.value.run.state.book)!==JSON.stringify(before))throw Error('team_party_drift');const run=applyTeamCompetition(d.value.run,{t:'party_command',command,now},battleContent());persistTeam(currentTransactionContext(),d,run,now,true);}});
export function m5Sections(p:Player,w:WorldState):PgxSectionView[]{
 if(!meetsStageRequirement(p,{realm:'golden',layer:1}))return [];const sections:PgxSectionView[]=[];
 const action=(key:string,label:string,q:ExtensionTemplate,cost:string[]=[]):PgxActionView=>({key,label,enabled:true,reason:null,bodyTemplate:{type:'pgx',pgx:q},confirmation:cost.length?'cost':'none',costLines:cost,consequenceLines:[]});
 for(const h of pgxPackets())for(const kind of ['craft','team']as const){const org=h.institution.id,on=kind==='craft'?craftOn():teamOn(),cycle=season(w,org,kind);if(!on||!cycle||p.loc!==h.institution.departments.office||!present(p,w,h.institution.roles.officer!,p.loc))continue;
  if(kind==='team'&&!meetsStageRequirement(p,{realm:'golden',layer:4}))continue;const sources=ownSources(p,org);if(!sources.length)continue;const admitted=allowed(p,org,kind),slot=loadExtension(pgxWorldId(),p.id,'m5_'+kind+'_slot',org+'_'+cycle.no);if(slot)continue;
  const base={version:1 as const,kind:kind==='craft'?'craft_competition' as const:'team_competition' as const,institutionId:org,runId:null,expectedRevision:loadIdentity(pgxWorldId(),p.id,org)?.revision??0};
  sections.push({key:org+'_m5_'+kind,kind:'competition',title:h.name+(kind==='craft'?'丹道三炉':'三段协作试炼'),summary:kind==='craft'?'题目：疗伤丹；原药铺借炉，三次实际炼制，失手也真实扣料。':'复用原组队；真人逐人核验，原NPC保持真实境界与有限物资。',state:'ready',stateText:admitted?'可报名':'待核验',detailLines:['第 '+(cycle.no+1)+' 届，按世界时辰推进。'],actions:[action(org+'_m5_'+kind,admitted?'报名本届':'核验本人资格',admitted?{...base,op:'register'}:{...base,op:'admit',sourceReceiptId:sources[0]!.sourceReceiptId})],clock:null,sourceReceiptId:null});
 }
 for(const ref of index()?.value??[]){
  if(ref.kind==='craft'&&ref.ownerId===p.id){const d=craft(ref),v=d.value,r=v.run;if(v.claimed)continue;const actions:PgxActionView[]=[],base={version:1 as const,kind:'craft_competition' as const,institutionId:pgxEntryHandle(p,v.institutionId),runId:ref.id,expectedRevision:d.revision},score=craftScore(r);
   if(!r.closed){if(craftOn()&&p.loc===ALCHEMY.loc)actions.push(action('m5_batch','实际开下一炉',{...base,op:'batch'},r.policy.recipeSnapshot!.materials.map(m=>m.name+' × '+m.n)));actions.push(action('m5_finish','结束本届炼制',{...base,op:'finish'},['未炼炉次不计分，已付材料不退。']));}
   else if(score.participated)actions.push(action('m5_craft_claim','领取本人丹道成绩',{...base,op:'claim'}));
   sections.push({key:ref.id,kind:'competition',title:'丹道三炉',summary:'已实炼 '+score.actualBatches+' / 3 炉，得分 '+score.score+'。',state:r.closed?'completed':'in_progress',stateText:r.closed?'已封卷':'可继续炼制',detailLines:['题目为疗伤丹；先向回春药铺陈药师学会原丹方，再借同一座炉。','普通成丹 1 分，精炼 2 分，失手 0 分；原配方费用和成丹规则保持。'],actions,clock:null,sourceReceiptId:null});
  }else if(ref.kind==='team'){
   const d=team(ref.id),v=d.value,r=v.run;if(!r.origin.context.book.party.members.some(m=>m.kind==='player'&&m.id===p.id)||v.claimed.includes(p.id))continue;
   const waiting=clockWaiting(r,Date.now());
   const b=loadParty(r.state.partyId),session=r.state.session,base={version:1 as const,kind:'team_competition' as const,institutionId:pgxEntryHandle(p,v.institutionId),runId:ref.id,expectedRevision:d.revision},actions:PgxActionView[]=[];
   if(session&&teamOn()&&!session.paused){const content=teamCompetitionBattleContent(r,battleContent());for(const option of pgxTeamBattleOptions(session.battle,'player:'+p.id,content)){const offer=action('m5_team_'+option.key,option.label,{...base,op:'command',roundRevision:session.roundRevision,round:session.battle.round,command:option.command});offer.enabled=option.enabled;offer.reason=option.reason;actions.push(offer);}}
   if(!session&&r.state.status==='checkpoint'&&b?.party.leaderPlayerId===p.id&&teamOn()&&p.loc===head(v.institutionId).institution.departments.training){const offer=action('m5_team_start','开始下一段',{...base,op:'start'},['按当前真实气血、法力与自备药品入场，不补满。']);try{applyTeamCompetition(r,{t:'start',context:teamContext(w,b.party.id,v.institutionId,Date.now())},battleContent());}catch{offer.enabled=false;offer.reason='先按原组队规则补齐在场成员并取得同意，确认各人资格与当前资源。';}actions.push(offer);}
   if(['checkpoint','fighting'].includes(r.state.status)&&b?.party.leaderPlayerId===p.id)actions.push(action('m5_team_stop','结束本届团队尝试',{...base,op:'stop'},['本次实际消耗保留，未完成阶段不记成功。']));
   if(!session&&['completed','stopped','settled'].includes(r.state.status)&&teamPersonalResult(r,p.id).participationEligible)actions.push(action('m5_team_claim','领取本人团队成绩',{...base,op:'claim'}));
   if(waiting)for(const offer of actions){offer.enabled=false;offer.reason=CLOCK_WAIT;}
   sections.push({key:ref.id,kind:'competition',title:'三段协作试炼',summary:'完成 '+r.state.completed+' / 3 段；本届档位 '+competitionDivisionName(r.state.divisionId),state:session?'in_progress':r.state.status==='checkpoint'?'ready':'completed',stateText:waiting?'等候计时恢复':session?.paused?'队长离线，已暂停':session?'交战中':r.state.status==='checkpoint'?'阶段外休整':'已收场',detailLines:[...(waiting?[CLOCK_WAIT]:[]),'下一段地点：'+head(v.institutionId).locations[head(v.institutionId).institution.departments.training!]!.name,...(session?[`第 ${session.battle.round} 回合；敌方气血 ${session.battle.enemy.hp}/${session.battle.enemy.hpMax}`]:[])],actions,clock:session?{basis:'utc',label:'回合截止',remainingText:new Date(session.roundDeadline).toISOString(),frozen:waiting}:null,sourceReceiptId:null});
  }
 }return sections;
}
