import type { Action, GameState } from '../types.ts';
import type { Command } from '../battle/types.ts';
import { partyIdValid } from './party.ts';

export const PARTY_BATTLE_ACTIONS = ['party_round','party_exit','party_ready','party_enter','party_next','party_reward'] as const;
export type PartyBattleKind = typeof PARTY_BATTLE_ACTIONS[number];
export interface PartyBattlePlan {
  kind:PartyBattleKind; actorId:string; requestId:string; partyId:string; instanceId?:string; expectedRevision:number;
  round?:number; cmd?:Command; targetId?:string; templateId?:string; ready?:boolean;
}
export const isPartyBattleAction=(kind:string):kind is PartyBattleKind=>(PARTY_BATTLE_ACTIONS as readonly string[]).includes(kind);
export function partyBattlePlan(state:GameState,action:Action):{ok:true;plan:PartyBattlePlan}|{ok:false;error:string}{
  const bad=(error='bad_request')=>({ok:false as const,error});
  if(!isPartyBattleAction(action.type)||state.partyContext?.ownerId!==state.player.id)return bad('party_unavailable');
  if(typeof action.text!=='string'||action.text.length>2048)return bad();
  let v:Record<string,unknown>;try{v=JSON.parse(action.text);}catch{return bad();}
  if(!v||typeof v!=='object'||Array.isArray(v))return bad();
  if(v.owner!==state.player.id)return bad('wrong_actor');
  const admission=action.type==='party_ready'||action.type==='party_enter';
  if(admission&&!state.partyContext.enabled)return bad('switch_off');
  const required=['owner','requestId','partyId','expectedRevision',...(admission?['templateId']:['instanceId']),...(action.type==='party_round'?['round','cmd']:[]),...(action.type==='party_ready'?['ready']:[])];
  const optional=action.type==='party_round'?['targetId']:[];
  if(required.some(k=>!Object.hasOwn(v,k))||Object.keys(v).some(k=>!required.includes(k)&&!optional.includes(k)))return bad();
  if(!['requestId','partyId',admission?'templateId':'instanceId'].every(k=>partyIdValid(v[k]))||!Number.isSafeInteger(v.expectedRevision)||Number(v.expectedRevision)<0||action.type==='party_ready'&&typeof v.ready!=='boolean')return bad();
  if(action.type==='party_round'){
    if(!Number.isSafeInteger(v.round)||Number(v.round)<1||!v.cmd||typeof v.cmd!=='object'||Array.isArray(v.cmd))return bad();
    const c=v.cmd as Record<string,unknown>;
    if(Object.keys(c).some(k=>!['t','id'].includes(k))||!['attack','ability','defend','flee'].includes(String(c.t))||(c.t==='ability'?typeof c.id!=='string'||c.id.length>128:c.id!==undefined))return bad();
    if(v.targetId!==undefined&&(typeof v.targetId!=='string'||v.targetId.length>128))return bad();
  }
  return {ok:true,plan:{kind:action.type,actorId:state.player.id,requestId:v.requestId as string,partyId:v.partyId as string,...(admission?{templateId:v.templateId as string,...(action.type==='party_ready'?{ready:v.ready as boolean}:{})}:{instanceId:v.instanceId as string}),expectedRevision:v.expectedRevision as number,
    ...(action.type==='party_round'?{round:v.round as number,cmd:v.cmd as Command,...(v.targetId!==undefined?{targetId:v.targetId as string}:{})}:{})}};
}
