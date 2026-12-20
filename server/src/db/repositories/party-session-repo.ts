/** TEAM-01-E. Every mutation runs inside the original Runtime world transaction. */
import { getDb } from '../driver.ts';
import { loadPlayerById, isPlayerOnline, lastSeenAt, STALE_MS, savePlayerPreservingPresence } from './player-repo.ts';
import { appendEventsWithIds } from './event-repo.ts';
import { applyPartySystemCommand, loadParty, partyOfMember, registerPartyInstanceLifecycle, replayPartyRequest, savePartyReceipt, type PartyOutcome, type PartyReceipt } from './party-repo.ts';
import { advanceTeamRound, parseTeamSession, PARTY_ROUND_MS, sessionOpen, submitTeamCommand, type TeamSession, type SessionResult } from '../../domain/party/session.ts';
import { memberKey } from '../../domain/party/contracts.ts';
import { battleContent } from '../../domain/battle/content.ts';
import { battleItemCounts } from '../../domain/battle/attributes.ts';
import { applyToPlayer } from '../../domain/battle/session.ts';
import { commandOptions } from '../../domain/battle/engine.ts';
import type { BattleEvent, TeamBattleEvent } from '../../domain/battle/types.ts';
import type { WorldState } from '../../domain/types.ts';
import type { PartyBattlePlan } from '../../domain/actions/party-battle.ts';
import { finalDungeonStage } from '../../domain/party/instance.ts';

type Row=Record<string,unknown>;
interface ManagedPartyAdapter {owns(s:TeamSession):boolean;waiting?(s:TeamSession,now:number):boolean;maintain(w:WorldState,s:TeamSession,now:number):void;lifecycle(w:WorldState,s:TeamSession,before:import('../../domain/party/rules.ts').PartyBook,result:Extract<import('../../domain/party/rules.ts').PartyResult,{ok:true}>,now:number,command:import('../../domain/party/rules.ts').PartyCommand):void}
let managed:ManagedPartyAdapter|undefined;
export function registerManagedPartyAdapter(adapter:ManagedPartyAdapter){managed=adapter;}

export function loadPartySession(id:string):TeamSession|undefined {
  const row=getDb().prepare('SELECT * FROM party_instances WHERE id=?').get(id) as Row|undefined;
  if(!row)return undefined;
  const s=parseTeamSession(String(row.session_json));
  if(s.id!==row.id||s.partyId!==row.party_id||s.revision!==row.revision||s.phase!==row.phase)throw Error('party_session_corrupt');
  return s;
}
export function savePartySession(s:TeamSession,expectedRevision?:number):void {
  parseTeamSession(JSON.stringify(s));
  if(expectedRevision===undefined){
    getDb().prepare('INSERT INTO party_instances(id,party_id,revision,phase,session_json) VALUES(?,?,?,?,?)').run(s.id,s.partyId,s.revision,s.phase,JSON.stringify(s));
    for(const m of s.roster)getDb().prepare('INSERT INTO party_instance_members(instance_id,member_key) VALUES(?,?)').run(s.id,memberKey(m));
  }else{
    const r=getDb().prepare('UPDATE party_instances SET revision=?,phase=?,session_json=? WHERE id=? AND revision=?').run(s.revision,s.phase,JSON.stringify(s),s.id,expectedRevision);
    if(Number(r.changes)!==1)throw Error('party_session_conflict');
  }
}
export function activePartySessions():TeamSession[]{
  return (getDb().prepare("SELECT id FROM party_instances WHERE phase IN ('fighting','stage_clear') ORDER BY id").all() as Row[]).map(r=>loadPartySession(String(r.id))!);
}
export function sessionForMember(playerId:string):TeamSession|undefined {
  const partyId=partyOfMember('player',playerId),book=partyId?loadParty(partyId):undefined;
  return book?.party.instanceId?loadPartySession(book.party.instanceId):undefined;
}
export function latestPartySession(playerId:string):TeamSession|undefined {
  const active=sessionForMember(playerId);if(active)return active;
  const row=getDb().prepare('SELECT i.id FROM party_instances i JOIN party_instance_members m ON m.instance_id=i.id WHERE m.member_key=? ORDER BY i.rowid DESC LIMIT 1').get('player:'+playerId) as Row|undefined;
  return row?loadPartySession(String(row.id)):undefined;
}
/** Trusted start seam for the F dungeon admission; never exposed as a second action route. */
export function startPartySession(world:WorldState,s:TeamSession,actorId:string,partyRevision:number,now:number):void {
  const book=loadParty(s.partyId);if(!book||JSON.stringify(book.party.members)!==JSON.stringify(s.roster))throw Error('party_roster_changed');
  const entered=applyPartySystemCommand(world,s.partyId,{type:'enter_instance',actor:actorId,instanceId:s.id,expectedRevision:partyRevision,now},now,true);
  if(!entered.ok)throw Error(entered.reason);
  savePartySession(s);
}
function syncPlayers(s:TeamSession,events:readonly TeamBattleEvent[]):void {
  const book=loadParty(s.partyId);if(!book)throw Error('party_not_found');
  for(const m of book.party.members){
    if(m.kind!=='player')continue;
    const p=loadPlayerById(m.id),key=memberKey(m),u=[s.battle.player,...s.battle.allies].find(x=>x.id===key);
    if(!p||!u)throw Error('party_player_missing');
    const own=events.filter(e=>e.unitId===key).map(e=>({...e.event,...('unit' in e.event?{unit:'player' as const}:{})})) as BattleEvent[];
    const use:Record<string,number>={};for(const e of own)if(e.t==='item_used')use[e.item]=(use[e.item]??0)+1;
    const stock=battleItemCounts(p);if(Object.entries(use).some(([name,n])=>(stock[name]??0)<n))throw Error('party_resources_changed');
    applyToPlayer(p,{...s.battle,player:u},own);savePlayerPreservingPresence(p);
  }
}
function releaseParty(world:WorldState,s:TeamSession,now:number):void {
  const b=loadParty(s.partyId);
  if(b?.party.instanceId===s.id&&['in_instance','paused'].includes(b.party.status)){
    const result=applyPartySystemCommand(world,s.partyId,{type:'exit_instance',instanceId:s.id,now},now);
    if(!result.ok)throw Error(result.reason);
  }
}
export function closePartySession(world:WorldState,s:TeamSession,phase:'aborted'|'expired'|'settled'|'lost',now:number):TeamSession {
  if(!sessionOpen(s))return s;
  const next=structuredClone(s);next.phase=phase;next.paused=false;next.pending=[];next.revision++;next.updatedAt=now;
  savePartySession(next,s.revision);releaseParty(world,next,now);return next;
}
function persistResolution(world:WorldState,before:TeamSession,result:Extract<SessionResult,{ok:true}>,now:number):TeamSession {
  const next=result.session;if(next===before)return before;
  if(next.phase==='stage_clear'&&finalDungeonStage(next))next.phase='settled';
  if(result.resolved){
    syncPlayers(next,result.events);
    const book=loadParty(next.partyId)!;
    appendEventsWithIds(world,book.party.members.filter(m=>m.kind==='player').map(m=>({t:'combat' as const,actor:m.id,audience:'self' as const,text:`队伍第 ${before.battle.round} 回合已结算${next.battle.ended?'，这一阶段交手结束':'。'}`})));
  }
  savePartySession(next,before.revision);
  if(!sessionOpen(next))releaseParty(world,next,now);
  return next;
}
export function applyPartyBattlePlan(world:WorldState,plan:PartyBattlePlan,now:number):PartyOutcome {
  const fingerprint=JSON.stringify(plan),prior=replayPartyRequest(plan.actorId,plan.requestId,fingerprint);if(prior)return prior;
  if(!['party_round','party_exit'].includes(plan.kind)||!plan.instanceId)return {ok:false,error:'bad_request'};
  const s=loadPartySession(plan.instanceId),book=loadParty(plan.partyId);
  if(!s||!book||s.partyId!==plan.partyId||book.party.instanceId!==s.id)return {ok:false,error:'party_instance_not_found'};
  if(managed?.owns(s))return {ok:false,error:'pgx_team_request_required'};
  if(!book.party.members.some(m=>m.kind==='player'&&m.id===plan.actorId))return {ok:false,error:'not_member'};
  let next:TeamSession;
  if(plan.kind==='party_round'){
    const result=submitTeamCommand(s,plan.actorId,plan.expectedRevision,plan.round!,{unitId:'player:'+plan.actorId,cmd:plan.cmd!,...(plan.targetId?{targetId:plan.targetId}:{})},now,battleContent());
    if(!result.ok)return result;next=persistResolution(world,s,result,now);
  }else{
    if(plan.expectedRevision!==s.revision)return {ok:false,error:'stale_revision'};
    const others=book.party.members.filter(m=>!(m.kind==='player'&&m.id===plan.actorId));
    if(others.length>=2&&others.some(m=>m.kind==='player')){
      const result=applyPartySystemCommand(world,s.partyId,{type:'leave',actor:plan.actorId,now},now);if(!result.ok)return {ok:false,error:result.reason};
      next=loadPartySession(s.id)!;
    }else next=closePartySession(world,s,'aborted',now);
  }
  const receipt:PartyReceipt={actorId:plan.actorId,requestId:plan.requestId,kind:plan.kind,partyId:plan.partyId,instanceId:s.id,revision:next.revision,round:next.battle.round};
  savePartyReceipt(receipt,fingerprint);return {ok:true,receipt,replay:false};
}
export function partySessionsDue():boolean{return !!getDb().prepare("SELECT 1 FROM party_instances WHERE phase IN ('fighting','stage_clear') LIMIT 1").get();}
export function maintainPartySessions(world:WorldState,now:number):void {
  for(const initial of activePartySessions()){
    if(managed?.owns(initial)){managed.maintain(world,initial,now);continue;}
    let book=loadParty(initial.partyId);if(!book)throw Error('party_not_found');
    for(const m of book.party.members.filter(m=>m.kind==='player')){
      const online=isPlayerOnline(m.id),p=loadPlayerById(m.id),seen=lastSeenAt(m.id);
      const at=online?now:Math.min(now,(seen??now)+(p?.online?STALE_MS:0));
      applyPartySystemCommand(world,initial.partyId,{type:'presence',playerId:m.id,online,now:at},now);
    }
    applyPartySystemCommand(world,initial.partyId,{type:'sweep',now},now);
    const s=loadPartySession(initial.id)!;book=loadParty(initial.partyId)!;
    if(!sessionOpen(s))continue;
    if(now>=s.expiresAt){closePartySession(world,s,'expired',now);continue;}
    if(book.party.status==='disbanded'){closePartySession(world,s,'aborted',now);continue;}
    const result=advanceTeamRound(s,now,battleContent(),true);
    if(!result.ok)throw Error(result.error);persistResolution(world,s,result,now);
  }
}
// Register a lifecycle adapter only; no DB calls occur during module import.
registerPartyInstanceLifecycle((_world,before,result,now,command)=>{
  const id=before?.party.instanceId;if(!id)return;
  const s=loadPartySession(id);if(!s||!sessionOpen(s))return;
  if(managed?.owns(s)){if(!before||!command)throw Error('managed_party_command_required');managed.lifecycle(_world,s,before,result,now,command);return;}
  const next=structuredClone(s),p=result.book.party;
  if(result.effects.abortInstanceId){next.phase='aborted';next.pending=[];next.paused=false;}
  else if(!p.instanceId)return;
  else{
    const paused=p.status==='paused';if(next.paused&&!paused)next.roundDeadline=now+PARTY_ROUND_MS;next.paused=paused;
    for(const m of s.roster)if(!p.members.some(n=>memberKey(n)===memberKey(m))){
      const key=memberKey(m);next.participation[key]={...next.participation[key]!,rewardEligibility:'forfeited'};
      next.pending=next.pending.filter(c=>c.unitId!==key);
      const u=[next.battle.player,...next.battle.allies].find(u=>u.id===key);if(u)u.hp=next.battle.rules.lethal?0:1;
    }
  }
  if(JSON.stringify(next)!==JSON.stringify(s)){next.revision++;next.updatedAt=now;savePartySession(next,s.revision);}
},(book,now)=>{
  const s=book.party.instanceId?loadPartySession(book.party.instanceId):undefined;
  return !!s&&!!managed?.owns(s)&&!!managed.waiting?.(s,now);
});

/** Private command/inventory projection; no raw opponent or teammate inventories. */
export function partySessionView(playerId:string,npcName:(id:string)=>string=()=>'随队同门'){
  const s=latestPartySession(playerId);if(!s||managed?.owns(s))return undefined;
  const key='player:'+playerId,u=[s.battle.player,...s.battle.allies].find(u=>u.id===key);if(!u)return undefined;
  const book=loadParty(s.partyId),members=[s.battle.player,...s.battle.allies];
  return {id:s.id,partyId:s.partyId,templateId:s.templateId,phase:s.phase,stageIndex:s.stageIndex,round:s.battle.round,revision:s.revision,roundRevision:s.roundRevision,paused:s.paused,roundDeadline:s.roundDeadline,
    pending:s.pending.map(c=>c.unitId),members:members.map(x=>({id:x.id,name:x.id.startsWith('npc:')?npcName(x.id.slice(4)):x.name,hp:x.hp,hpMax:x.hpMax,online:x.id.startsWith('npc:')||isPlayerOnline(x.id.slice(7))})),
    enemy:{id:s.battle.enemy.id,name:s.battle.enemy.name,hp:s.battle.enemy.hp,hpMax:s.battle.enemy.hpMax},
    own:{mp:u.mp,mpMax:u.mpMax,participation:s.participation[key]},leaderPlayerId:book?.party.leaderPlayerId,
    options:commandOptions({...s.battle,player:u},battleContent()).filter(o=>o.cmd.t!=='auto'),
    // These facts include remaining private resources; keep them only for their owner.
    history:s.history.map(h=>({...h,events:h.events.filter(e=>
      e.event.t==='mp_restore'?e.targetId===key:
      e.event.t==='mp_cost'||e.event.t==='item_used'?e.unitId===key:true)}))};
}
