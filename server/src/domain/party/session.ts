/** Persistent multiplayer round assembly; no IO and no second numeric resolver. */
import type { BattleContent, TeamBattleEvent, TeamBattleState, TeamCommand } from '../battle/types.ts';
import { resolveTeamRound, teamCommandBlock, teamStanding } from '../battle/engine.ts';
import { parseTeamBattle } from './combat-adapter.ts';
import { memberKey, type PartyMember, type Participation } from './contracts.ts';
import { partyNpcCommand } from './npc-policy.ts';

export const PARTY_ROUND_MS = 90_000;
export const PARTY_INSTANCE_MS = 2 * 60 * 60_000;
export type SessionPhase = 'fighting'|'stage_clear'|'settled'|'lost'|'aborted'|'expired';
export interface TeamSession {
  v: 1; id: string; partyId: string; templateId: string;
  roster: PartyMember[]; stageIndex: number; battle: TeamBattleState;
  phase: SessionPhase; revision: number; roundRevision: number;
  createdAt: number; updatedAt: number; expiresAt: number; roundDeadline: number;
  paused: boolean; pending: TeamCommand[];
  participation: Record<string, Participation>;
  history: Array<{stageIndex: number; round: number; enemyId: string; events: TeamBattleEvent[]}>;
}
export function newTeamSession(id:string, partyId:string, templateId:string, roster:readonly PartyMember[], battle:TeamBattleState, now:number): TeamSession {
  return {v:1,id,partyId,templateId,roster:structuredClone([...roster]),stageIndex:0,battle:structuredClone(battle),phase:'fighting',revision:0,roundRevision:0,
    createdAt:now,updatedAt:now,expiresAt:now+PARTY_INSTANCE_MS,roundDeadline:now+PARTY_ROUND_MS,paused:false,pending:[],history:[],
    participation:Object.fromEntries(roster.map(m=>[memberKey(m),{memberKey:memberKey(m),actions:0,contribution:0,resourceConsumption:{},rewardEligibility:m.kind==='player'?'eligible':'ineligible'}]))};
}
export function sessionOpen(s:TeamSession):boolean {return s.phase==='fighting'||s.phase==='stage_clear';}
export function sessionHumanKeys(s:TeamSession):string[] {
  return s.roster.filter(m=>m.kind==='player'&&s.participation[memberKey(m)]?.rewardEligibility!=='forfeited')
    .map(memberKey).filter(key=>[s.battle.player,...s.battle.allies].some(u=>u.id===key&&teamStanding(s.battle,u)));
}
export type SessionResult = {ok:true;session:TeamSession;events:TeamBattleEvent[];resolved:boolean}|{ok:false;error:string};
export function submitTeamCommand(s:TeamSession, actorId:string, expectedRevision:number, round:number, input:TeamCommand, now:number, content:BattleContent):SessionResult {
  if(s.phase!=='fighting'||s.paused)return {ok:false,error:s.paused?'party_paused':'party_not_fighting'};
  if(expectedRevision!==s.roundRevision||round!==s.battle.round)return {ok:false,error:'stale_round'};
  if(now>=s.roundDeadline)return {ok:false,error:'round_deadline'};
  const key='player:'+actorId;
  if(input.unitId!==key||!sessionHumanKeys(s).includes(key))return {ok:false,error:'not_member'};
  if(s.pending.some(p=>p.unitId===key))return {ok:false,error:'already_submitted'};
  const reason=teamCommandBlock(s.battle,input,content);if(reason)return {ok:false,error:'command_'+reason};
  const next=structuredClone(s);next.pending.push(structuredClone(input));next.revision++;next.updatedAt=now;
  return advanceTeamRound(next,now,content,false);
}
export function advanceTeamRound(s:TeamSession, now:number, content:BattleContent, allowTimeout:boolean):SessionResult {
  if(s.phase!=='fighting'||s.paused)return {ok:true,session:s,events:[],resolved:false};
  const humans=sessionHumanKeys(s), ready=humans.every(id=>s.pending.some(p=>p.unitId===id));
  if(!ready&&!(allowTimeout&&now>=s.roundDeadline))return {ok:true,session:s,events:[],resolved:false};
  const commands:TeamCommand[]=[];
  for(const m of s.roster){
    const key=memberKey(m),u=[s.battle.player,...s.battle.allies].find(x=>x.id===key);
    if(!u||!teamStanding(s.battle,u)||s.participation[key]?.rewardEligibility==='forfeited')continue;
    commands.push(m.kind==='npc'?partyNpcCommand(s.battle,key,m.role!,content):s.pending.find(p=>p.unitId===key)??{unitId:key,cmd:{t:'defend'}});
  }
  const result=resolveTeamRound(s.battle,commands,content);
  if(!result.ok)return {ok:false,error:'command_'+result.reason};
  const next=structuredClone(s);next.battle=result.state;next.pending=[];next.updatedAt=now;next.revision++;next.roundRevision=next.revision;next.roundDeadline=now+PARTY_ROUND_MS;
  for(const e of result.events){
    const key=e.unitId,p=key?next.participation[key]:undefined;if(!p)continue;
    let actions=p.actions,contribution=p.contribution,resourceConsumption={...p.resourceConsumption};
    if(e.event.t==='act'&&s.pending.some(x=>x.unitId===key)){actions++;contribution++;}
    if(e.event.t==='damage'&&e.targetId===s.battle.enemy.id)contribution+=e.event.dmg;
    if(e.event.t==='heal')contribution+=e.event.amount;
    if(e.event.t==='shield')contribution+=e.event.amount;
    if(e.event.t==='item_used')resourceConsumption[e.event.item]=(resourceConsumption[e.event.item]??0)+1;
    next.participation[key!]={...p,actions,contribution,resourceConsumption};
  }
  next.history.push({stageIndex:s.stageIndex,round:s.battle.round,enemyId:s.battle.enemy.id,events:result.events});
  if(next.history.length>100)next.history=next.history.slice(-100);
  if(result.state.ended)next.phase=result.state.ended==='player_won'?'stage_clear':result.state.ended==='player_fled'?'aborted':'lost';
  return {ok:true,session:next,events:result.events,resolved:true};
}

type Obj=Record<string,unknown>;
const int=(x:unknown):x is number=>Number.isSafeInteger(x)&&Number(x)>=0;
const obj=(x:unknown):x is Obj=>!!x&&typeof x==='object'&&!Array.isArray(x);
const keys=(x:unknown,allowed:string[]):x is Obj=>obj(x)&&Object.keys(x).every(k=>allowed.includes(k))&&allowed.every(k=>Object.hasOwn(x,k));
const EVENT_FIELDS:Record<string,string[]>={round_start:['round','first'],dot:['unit','status','dmg','absorbed','hpLeft'],skip:['unit','status'],act:['unit','cmd'],mp_cost:['unit','amount','mpLeft'],item_used:['unit','item','left'],miss:['unit','target'],damage:['unit','target','kind','dmg','absorbed','hpLeft'],heal:['unit','target','amount','hpLeft'],mp_restore:['unit','target','amount','mpLeft'],shield:['unit','target','kind','amount','refreshed'],status_applied:['unit','target','status','rounds','replaced'],status_resisted:['unit','target','status','reason'],status_removed:['unit','status','reason'],flee_failed:['unit'],down:['unit'],battle_end:['result','round']};
function eventOk(raw:unknown,ids:string[]):boolean {
  if(!obj(raw)||Object.keys(raw).some(k=>!['event','unitId','targetId'].includes(k))||!obj(raw.event))return false;
  const e=raw.event,fields=typeof e.t==='string'?EVENT_FIELDS[e.t]:undefined;if(!fields)return false;
  if(fields.some(k=>!Object.hasOwn(e,k))||Object.keys(e).some(k=>k!=='t'&&!fields.includes(k)&&!(e.t==='act'&&k==='ability')))return false;
  for(const [k,v] of Object.entries(e)){
    if(['round','dmg','absorbed','hpLeft','amount','mpLeft','left','rounds'].includes(k)?!int(v):['refreshed','replaced'].includes(k)?typeof v!=='boolean':typeof v!=='string'||v.length>256)return false;
    if(['unit','target','first'].includes(k)&&!['player','enemy'].includes(String(v)))return false;
  }
  if(('unit' in e)!==(raw.unitId!==undefined)||('target' in e)!==(raw.targetId!==undefined))return false;
  return [raw.unitId,raw.targetId].every(id=>id===undefined||typeof id==='string'&&ids.includes(id));
}
/** A malformed instance is never repaired into an empty, rewardable session. */
export function parseTeamSession(raw:string):TeamSession {
  const bad=():never=>{throw Error('party_session_corrupt');};let v:unknown;try{v=JSON.parse(raw);}catch{return bad();}
  if(!keys(v,['v','id','partyId','templateId','roster','stageIndex','battle','phase','revision','roundRevision','createdAt','updatedAt','expiresAt','roundDeadline','paused','pending','participation','history'])||v.v!==1)return bad();
  if(!['id','partyId','templateId'].every(k=>typeof v[k]==='string'&&/^[a-zA-Z0-9_-]{1,64}$/.test(v[k] as string))||!['stageIndex','revision','roundRevision','createdAt','updatedAt','expiresAt','roundDeadline'].every(k=>int(v[k])))return bad();
  const battle=parseTeamBattle(v.battle);if(!battle||Number(v.roundRevision)>Number(v.revision)||Number(v.expiresAt)<=Number(v.createdAt)||typeof v.paused!=='boolean'||!['fighting','stage_clear','settled','lost','aborted','expired'].includes(String(v.phase)))return bad();
  if(!Array.isArray(v.roster)||v.roster.length<2||v.roster.length>4)return bad();
  for(const m of v.roster){if(!obj(m)||Object.keys(m).some(k=>!['kind','id','joinedAt','role'].includes(k))||!['player','npc'].includes(String(m.kind))||typeof m.id!=='string'||!/^[a-zA-Z0-9_-]{1,64}$/.test(m.id)||!int(m.joinedAt))return bad();
    if(m.kind==='npc'?!['vanguard','support','scout','formation'].includes(String(m.role)):m.role!==undefined)return bad();}
  const roster=v.roster as PartyMember[], ids=roster.map(memberKey),units=[battle.player,...battle.allies];
  if(new Set(ids).size!==ids.length||ids.length!==units.length||ids.some((id,i)=>units[i]?.id!==id)||!roster.some(m=>m.kind==='player'))return bad();
  if(!obj(v.participation)||Object.keys(v.participation).length!==ids.length)return bad();
  for(const id of ids){const p=v.participation[id];if(!keys(p,['memberKey','actions','contribution','resourceConsumption','rewardEligibility'])||p.memberKey!==id||!int(p.actions)||!int(p.contribution)||!obj(p.resourceConsumption)||!Object.entries(p.resourceConsumption).every(([k,n])=>!['__proto__','constructor','prototype'].includes(k)&&int(n))||!['eligible','ineligible','forfeited'].includes(String(p.rewardEligibility))||id.startsWith('npc:')&&p.rewardEligibility==='eligible')return bad();}
  if(!Array.isArray(v.pending)||v.pending.length>4||new Set(v.pending.map(x=>obj(x)?x.unitId:undefined)).size!==v.pending.length)return bad();
  for(const c of v.pending){if(!obj(c)||Object.keys(c).some(k=>!['unitId','cmd','targetId'].includes(k))||!ids.includes(String(c.unitId))||!String(c.unitId).startsWith('player:')||!obj(c.cmd)||Object.keys(c.cmd).some(k=>!['t','id'].includes(k))||!['attack','ability','defend','flee'].includes(String(c.cmd.t))|| (c.cmd.t==='ability'?typeof c.cmd.id!=='string':c.cmd.id!==undefined)||c.targetId!==undefined&&typeof c.targetId!=='string')return bad();}
  if(!Array.isArray(v.history)||v.history.length>100||!v.history.every(h=>keys(h,['stageIndex','round','enemyId','events'])&&int(h.stageIndex)&&int(h.round)&&typeof h.enemyId==='string'&&h.enemyId.length<=128&&Array.isArray(h.events)&&h.events.length<=150&&h.events.every(e=>eventOk(e,[...ids,h.enemyId as string]))))return bad();
  if(v.phase==='fighting'&&battle.ended!==undefined||['stage_clear','settled'].includes(String(v.phase))&&battle.ended!=='player_won'||v.phase!=='fighting'&&v.pending.length>0)return bad();
  // History is a display cache, never an authority for resources, progression or rewards.
  const s=v as unknown as TeamSession;s.battle=battle;return s;
}
