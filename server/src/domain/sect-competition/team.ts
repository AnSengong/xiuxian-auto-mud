/** M5 outer checkpoint adapter. All numeric combat and party lifecycle remain TEAM's.
 * A trusted host supplies admission/occupancy snapshots; no public endpoint or payout here. */
import {createTeamBattle} from '../party/combat-adapter.ts';
import {newTeamSession,submitTeamCommand,advanceTeamRound,parseTeamSession,PARTY_ROUND_MS,type TeamSession} from '../party/session.ts';
import {applyPartyCommand,bookViolations,type PartyBook,type PartyCommand} from '../party/rules.ts';
import {memberKey,npcPartyRefusal,type NpcPartyFacts,type PartyMember} from '../party/contracts.ts';
import {PARTY_NPC_KITS,partyNpcRoleOf} from '../data/party-npcs.ts';
import {pgxEnemyProfile,pgxEnemyBattleContent,type PgxEnemyProfile} from '../data/post-golden/enemies.ts';
import {freezePgxData} from '../data/post-golden/gear.ts';
import {parseCultivationStage,compareCultivation} from '../cultivation/stage.ts';
import {hashSeed} from '../store.ts';
import {divisionForStage,idOk,uint,requireThat} from './policy.ts';
import type {BattleContent,TeamCommand,Unit,AbilityDef,StatusDef} from '../battle/types.ts';
import type {PgxDivisionId} from './types.ts';
export const teamOpeningStatus=()=>({open:true,reason:'requires_runtime_switch' as const});
export interface TeamTrialPolicy {version:1;id:string;kind:'three_stage_trial';rewardPolicyId:string;
  minimumStage:{version:1;realmId:'golden'|'nascent'|'spirit';layer:number};
  stages:readonly {templateId:string;contextId:string}[];profiles?:readonly PgxEnemyProfile[];content?:{abilities:readonly AbilityDef[];statuses:readonly StatusDef[]}}
export interface TeamMemberSnapshot {
  key:string;stage:unknown;unit:Unit;
  admission?:{worldId:string;ownerId:string;competitionId:string;sourceReceiptId:string;valid:boolean};npcFacts?:NpcPartyFacts;
}
export interface TeamStageContext {worldId:string;playing:boolean;now:number;flags:{pgxEnabled:boolean;competitionsEnabled:boolean;teamEnabled:boolean};
  book:PartyBook;members:readonly TeamMemberSnapshot[]}
interface TeamOrigin {worldId:string;competitionId:string;seasonNo:number;runId:string;seed:number;policy:TeamTrialPolicy;context:TeamStageContext}
export interface TeamCompetitionState {
  partyId:string;divisionId:PgxDivisionId;registrationRoster:readonly PartyMember[];book:PartyBook;
  stageSeeds:readonly number[];started:number;completed:number;status:'checkpoint'|'fighting'|'stopped'|'completed'|'settled';
  session:TeamSession|null;lastSession:TeamSession|null;units:readonly Unit[];departed:string[];departedCompleted:Record<string,number>;revision:number;resultVersion:1;
  people:Record<string,{actions:number;contribution:number;consumed:Record<string,number>;stages:number[]}>;
  releaseNpcIds:readonly string[];
}
export type TeamOperation={t:'start';context:TeamStageContext}|{t:'command';actorId:string;roundRevision:number;round:number;command:TeamCommand;now:number}|
  {t:'advance';now:number}|{t:'presence';playerId:string;online:boolean;now:number}|{t:'sweep';now:number}|{t:'leave';actorId:string;now:number}|{t:'settle';now:number}|{t:'stop';now:number}|{t:'party_command';command:PartyCommand;now:number};
export interface TeamCompetitionRun {version:1;origin:TeamOrigin;operations:readonly TeamOperation[];state:TeamCompetitionState}
const unitKeys=(units:readonly Unit[])=>units.map(u=>u.id);
function policyOk(p:TeamTrialPolicy){
  requireThat(p.version===1&&p.kind==='three_stage_trial'&&idOk(p.id)&&idOk(p.rewardPolicyId)&&divisionForStage(p.minimumStage),'unknown_team_policy');
  requireThat(p.stages.length===3&&p.stages.every(s=>profileFor(p,s.templateId,s.contextId)),'missing_team_profile');
}
function profileFor(p:TeamTrialPolicy,id:string,ctx:string){return p.profiles?.find(x=>x.templateId===id&&x.profileSource===ctx)??(!p.profiles?pgxEnemyProfile(id,ctx):undefined);}
function stageContentFor(p:TeamTrialPolicy,id:string,ctx:string,content:BattleContent){const frozen=p.content?{abilities:new Map(p.content.abilities.map(a=>[a.id,a])),statuses:new Map(p.content.statuses.map(s=>[s.id,s]))}:content;return pgxEnemyBattleContent(id,ctx,frozen,profileFor(p,id,ctx));}
function partyGate(c:TeamStageContext,world:string,competition:string){
  requireThat(c.worldId===world&&uint(c.now)&&c.playing&&c.flags.pgxEnabled&&c.flags.competitionsEnabled&&c.flags.teamEnabled,'team_opening_closed');
  requireThat(c.book.party.status==='ready'&&!bookViolations(c.book,c.now).length,'team_not_ready');
  const keys=c.book.party.members.map(memberKey);requireThat(keys.length>=2&&keys.length<=4&&new Set(c.members.map(m=>m.key)).size===keys.length&&c.members.length===keys.length,'team_bad_roster');
  for(const m of c.book.party.members){
    const key=memberKey(m),s=c.members.find(x=>x.key===key);requireThat(s&&s.unit.id===key&&s.unit.side==='player'&&parseCultivationStage(s.stage),'team_missing_unit');
    if(m.kind==='player')requireThat(s.admission?.valid&&s.admission.worldId===world&&s.admission.ownerId===m.id&&s.admission.competitionId===competition&&idOk(s.admission.sourceReceiptId),'team_missing_admission');
    else {
      const kit=PARTY_NPC_KITS[m.id];requireThat(kit&&partyNpcRoleOf(m.id)===m.role,'team_missing_npc_kit');
      requireThat(c.book.invites.some(i=>i.targetKind==='npc'&&i.targetId===m.id&&i.partyId===c.book.party.id&&i.consent==='accepted'&&i.consentScope==='party_combat'),'team_npc_consent');
      requireThat(s.npcFacts&&!npcPartyRefusal({...s.npcFacts,alreadyInThisParty:false,occupiedBy:s.npcFacts.occupiedBy===c.book.party.id?undefined:s.npcFacts.occupiedBy}),'team_npc_unavailable');
      requireThat(s.unit.abilities.every(a=>kit.abilities.includes(a))&&Object.entries(s.unit.items).every(([id,n])=>uint(n)&&n<=(kit.items[id]??0)),'team_npc_kit_changed');
    }
  }
}
function divisionRank(d:PgxDivisionId){return ['golden_early','golden_middle','golden_late','nascent_early','nascent_middle','nascent_late','spirit_early','spirit_middle','spirit_late'].indexOf(d);}
export function prepareTeamCompetition(origin:TeamOrigin):TeamCompetitionRun {
  policyOk(origin.policy);requireThat([origin.worldId,origin.competitionId,origin.runId].every(idOk)&&origin.runId.length<=52&&uint(origin.seasonNo)&&uint(origin.seed)&&origin.seed<=0xffffffff,'invalid_team_identity');
  partyGate(origin.context,origin.worldId,origin.competitionId);
  const humans=origin.context.book.party.members.filter(m=>m.kind==='player');
  const divisions=humans.map(m=>{const s=origin.context.members.find(x=>x.key===memberKey(m))!;
    const stage=parseCultivationStage(s.stage);requireThat(stage&&compareCultivation(stage,origin.policy.minimumStage)>=0,'team_stage_required');
    const d=divisionForStage(s.stage);requireThat(d,'team_stage_required');return d;});
  const division=divisions.sort((a,b)=>divisionRank(b)-divisionRank(a))[0]!;
  for(const m of origin.context.members){const d=divisionForStage(m.stage);requireThat(!d||divisionRank(d)<=divisionRank(division),'team_npc_above_division');}
  const book=structuredClone(origin.context.book),roster=book.party.members;
  return freezePgxData({version:1,origin:structuredClone(origin),operations:[],state:{partyId:book.party.id,divisionId:division,registrationRoster:structuredClone(roster),book,
    stageSeeds:[0,1,2].map(i=>hashSeed(origin.seed,origin.runId,i)>>>0),started:0,completed:0,status:'checkpoint',session:null,lastSession:null,
    units:roster.map(m=>structuredClone(origin.context.members.find(x=>x.key===memberKey(m))!.unit)),departed:[],departedCompleted:{},revision:0,resultVersion:1,
    people:Object.fromEntries(humans.map(m=>[memberKey(m),{actions:0,contribution:0,consumed:{},stages:[]}])),releaseNpcIds:[]}});
}
function finishStage(state:TeamCompetitionState,now:number){
  const s=state.session!;state.units=[s.battle.player,...s.battle.allies].map(u=>structuredClone(
    state.departed.includes(u.id)?state.units.find(old=>old.id===u.id)??u:u));
  if(s.phase==='fighting')return;
  if(s.phase==='stage_clear'){state.completed++;state.status=state.completed===3?'completed':'checkpoint';}
  else state.status='stopped';
  const out=applyPartyCommand(state.book,{type:'exit_instance',instanceId:s.id,now},{switchOn:true});
  requireThat(out.ok,'team_exit_failed');state.book=out.book;state.releaseNpcIds=out.effects.releaseNpcIds;state.lastSession=structuredClone(s);state.lastSession.phase=s.phase==='stage_clear'?'settled':s.phase;state.session=null;
}
function account(state:TeamCompetitionState,old:TeamSession,next:TeamSession){
  for(const [key,p] of Object.entries(next.participation)){
    const own=state.people[key],before=old.participation[key];if(!own||!before)continue;
    own.actions+=p.actions-before.actions;own.contribution+=p.contribution-before.contribution;
    for(const [id,n]of Object.entries(p.resourceConsumption))own.consumed[id]=(own.consumed[id]??0)+n-(before.resourceConsumption[id]??0);
    if(p.actions>0&&!own.stages.includes(state.started))own.stages.push(state.started);
  }
}
/** Last accepted server UTC, including registration before the first operation. */
export function teamCompetitionLastUtc(run:TeamCompetitionRun):number {
  const last=run.operations.at(-1);return last?(last.t==='start'?last.context.now:last.now):run.origin.context.now;
}
/** Every transition accepts only server-side TEAM snapshots. Gateway + transactional receipts are WIRE. */
export function applyTeamCompetition(run:TeamCompetitionRun,op:TeamOperation,content:BattleContent):TeamCompetitionRun {
  requireThat(run.operations.length<1000,'team_journal_limit');
  const keys:Record<TeamOperation['t'],readonly string[]>={start:['t','context'],command:['t','actorId','roundRevision','round','command','now'],advance:['t','now'],presence:['t','playerId','online','now'],sweep:['t','now'],leave:['t','actorId','now'],settle:['t','now'],stop:['t','now'],party_command:['t','command','now']};
  const expected=keys[op?.t];requireThat(expected&&Object.keys(op).length===expected.length&&Object.keys(op).every(k=>expected.includes(k)),'unknown_team_operation');
  if(op.t==='presence')requireThat(idOk(op.playerId)&&typeof op.online==='boolean','invalid_team_presence');
  const state=structuredClone(run.state),o=run.origin;state.releaseNpcIds=[];
  const now=op.t==='start'?op.context.now:op.now;requireThat(uint(now),'invalid_team_clock');
  const previousNow=teamCompetitionLastUtc(run);
  requireThat(now>=previousNow,'team_clock_reversed');
  if(state.session&&now>=state.session.expiresAt){state.session.phase='expired';state.session.pending=[];finishStage(state,now);}
  if(run.state.session&&!state.session&&op.t!=='settle'){
    state.revision++;return freezePgxData({version:1,origin:run.origin,operations:[...run.operations,structuredClone(op)],state});
  }
  if(op.t==='start'){
    requireThat(state.status==='checkpoint'&&state.started===state.completed&&state.started<3,'team_stage_not_restartable');
    const c=op.context;partyGate(c,o.worldId,o.competitionId);requireThat(c.book.party.id===state.partyId,'team_wrong_party');
    const oldHumans=state.registrationRoster.filter(m=>m.kind==='player'&&!state.departed.includes(memberKey(m))).map(memberKey).sort(),newHumans=c.book.party.members.filter(m=>m.kind==='player').map(memberKey).sort();
    requireThat(JSON.stringify(oldHumans)===JSON.stringify(newHumans),'team_human_roster_changed');
    const roster=c.book.party.members,units:Unit[]=[];
    for(const m of roster){const key=memberKey(m),fresh=c.members.find(x=>x.key===key)!,old=state.units.find(u=>u.id===key);
      if(m.kind==='player'){
        const stage=parseCultivationStage(fresh.stage);
        requireThat(stage&&divisionForStage(stage)&&divisionRank(divisionForStage(stage)!)<=divisionRank(state.divisionId)&&compareCultivation(stage,o.policy.minimumStage)>=0,'team_stage_changed');
      }
      if(old){
        if(m.kind==='npc'){const original=o.context.members.find(x=>x.key===key);requireThat(original&&JSON.stringify(original.stage)===JSON.stringify(fresh.stage),'team_npc_stage_changed');}
        units.push({...structuredClone(old),...(m.kind==='player'?{hp:Math.min(old.hpMax,fresh.unit.hp),mp:Math.min(old.mpMax,fresh.unit.mp),items:structuredClone(fresh.unit.items)}:{}),statuses:[],shields:[],cooldowns:{},immuneUntil:{}});
      }
      else {
        requireThat(m.kind==='npc','team_human_roster_changed');
        const substituteFor=state.registrationRoster.find(x=>x.kind==='npc'&&x.role===m.role&&!roster.some(y=>memberKey(y)===memberKey(x)));
        const original=substituteFor&&o.context.members.find(x=>x.key===memberKey(substituteFor));
        requireThat(original&&JSON.stringify(parseCultivationStage(original.stage))===JSON.stringify(parseCultivationStage(fresh.stage)),'team_invalid_substitute');units.push(structuredClone(fresh.unit));
      }
    }
    const index=state.started,profile=o.policy.stages[index]!,enemy=profileFor(o.policy,profile.templateId,profile.contextId);requireThat(enemy,'missing_team_profile');
    const stageContent=stageContentFor(o.policy,profile.templateId,profile.contextId,content)!;
    const sessionId=o.runId+'_stage_'+index,battle=createTeamBattle(units,structuredClone(enemy.unit),{lethal:false,allowFlee:true,maxRounds:60},state.stageSeeds[index]!,stageContent);
    const enter=applyPartyCommand(c.book,{type:'enter_instance',actor:c.book.party.leaderPlayerId,instanceId:sessionId,now,expectedRevision:c.book.party.revision},{switchOn:true});
    requireThat(enter.ok,'team_enter_failed');state.book=enter.book;state.session=newTeamSession(sessionId,state.partyId,o.runId,roster,battle,now);state.session.stageIndex=index;
    parseTeamSession(JSON.stringify(state.session));state.started++;state.status='fighting';
  }else if(op.t==='stop'){requireThat(state.session,'team_no_active_stage');state.session.phase='aborted';state.session.pending=[];state.session.paused=false;state.session.updatedAt=now;state.session.revision++;finishStage(state,now);
  }else if(op.t==='settle'){
    requireThat(!state.session,'team_still_fighting');state.status='settled';
  }else if(state.session){
    const old=structuredClone(state.session);
    if(op.t==='presence'||op.t==='sweep'||op.t==='leave'||op.t==='party_command'){
      const command=op.t==='party_command'?op.command:op.t==='presence'?{type:'presence' as const,playerId:op.playerId,online:op.online,now}:op.t==='sweep'?{type:'sweep' as const,now}:{type:'leave' as const,actor:op.actorId,now};
      const result=applyPartyCommand(state.book,command,{switchOn:true});requireThat(result.ok,'team_party_command_refused');state.book=result.book;
      if(command.type==='leave'){
        const key='player:'+command.actor;state.departed.push(key);state.departedCompleted[key]=state.completed;state.session.participation[key]={...state.session.participation[key]!,rewardEligibility:'forfeited'};
        // Same off-board projection as the original party-session-repo lifecycle hook.
        // WIRE must persist the leaving player's real resources BEFORE this instance-only marker.
        state.session.pending=state.session.pending.filter(c=>c.unitId!==key);
        const unit=[state.session.battle.player,...state.session.battle.allies].find(u=>u.id===key);if(unit)unit.hp=state.session.battle.rules.lethal?0:1;
      }
      if(state.session.paused&&state.book.party.status!=='paused')state.session.roundDeadline=now+PARTY_ROUND_MS;
      state.session.paused=state.book.party.status==='paused';
      state.session.updatedAt=now;state.session.revision++;
      if(result.effects.abortInstanceId){state.session.phase='aborted';state.session.pending=[];state.status='stopped';state.releaseNpcIds=result.effects.releaseNpcIds;state.lastSession=structuredClone(state.session);state.session=null;}
    }else{
      const profile=o.policy.stages[state.started-1]!,stageContent=stageContentFor(o.policy,profile.templateId,profile.contextId,content)!;
      const next=op.t==='command'?submitTeamCommand(state.session,op.actorId,op.roundRevision,op.round,op.command,now,stageContent):advanceTeamRound(state.session,now,stageContent,true);
      requireThat(next.ok,next.ok?'':'team_'+next.error);account(state,old,next.session);state.session=next.session;finishStage(state,now);
    }
  }else requireThat(op.t==='advance','team_no_active_stage');
  state.revision++;return freezePgxData({version:1,origin:run.origin,operations:[...run.operations,structuredClone(op)],state});
}
/** Replay every real command to reject edited victories/consumption/checkpoints. Read trusted DB rows only. */
export function restoreTeamCompetition(raw:string,content:BattleContent):TeamCompetitionRun {
  requireThat(raw.length<=5_000_000,'team_snapshot_too_large');const v=JSON.parse(raw) as TeamCompetitionRun;
  requireThat(v.version===1&&Object.keys(v).sort().join(',')==='operations,origin,state,version'&&Array.isArray(v.operations)&&v.operations.length<=1000,'team_snapshot_corrupt');
  let run=prepareTeamCompetition(v.origin);for(const op of v.operations)run=applyTeamCompetition(run,op,content);
  requireThat(JSON.stringify(run)===JSON.stringify(v),'team_snapshot_tampered');return run;
}
export function teamPersonalResult(run:TeamCompetitionRun,ownerId:string){
  const key='player:'+ownerId,p=run.state.people[key];requireThat(p,'team_not_registered');
  const unit=run.state.units.find(u=>u.id===key)!;
  return {ownerId,completedStages:p.stages.filter(i=>i<=Math.min(run.state.completed,run.state.departedCompleted[key]??run.state.completed)).length,actualActions:p.actions,contribution:p.contribution,consumed:structuredClone(p.consumed),
    remaining:{hp:unit.hp,mp:unit.mp,items:structuredClone(unit.items)},
    participationEligible:p.actions>0,fullCourseEligible:!run.state.departed.includes(key)&&run.state.completed===3&&[1,2,3].every(i=>p.stages.includes(i)),departed:run.state.departed.includes(key)};
}

export function teamCompetitionBattleContent(run:TeamCompetitionRun,base:BattleContent){const profile=run.origin.policy.stages[run.state.started-1];if(!profile)throw Error('team_no_active_stage');return stageContentFor(run.origin.policy,profile.templateId,profile.contextId,base)!;}
