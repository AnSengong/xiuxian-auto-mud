/** A student's explicit face-to-face request, never remote knowledge or a reward. */
import type {GameState} from './types.ts';
import {hasInnerProof} from './ch3-inner.ts';
import {activeMentorLife} from './ch3-mentor-autonomy.ts';
import {livingWorldActorAvailable} from './living-world/intent-capability.ts';
export interface MentorReturnRequest {version:1;actor:string;sectId:string;npcId:string;contractId:string;profileRef:string;home:string;tick:number;until:number;status:'pending'|'holding';holdUntil?:number;}
export const MENTOR_RETURN_REPLY='师傅已答应回授课处候课；会按原路线逐步返回，当前会面与职责优先，不会瞬间到达。';
export function parseMentorReturn(v:unknown):MentorReturnRequest|undefined {
 if(!v||typeof v!=='object'||Array.isArray(v)||![Object.prototype,null].includes(Object.getPrototypeOf(v)))return;
 const x=v as MentorReturnRequest,keys=['version','actor','sectId','npcId','contractId','profileRef','home','tick','until','status',...(x.status==='holding'?['holdUntil']:[])];
 if(Reflect.ownKeys(x).length!==keys.length||!keys.every(k=>Object.hasOwn(x,k)&&'value'in Object.getOwnPropertyDescriptor(x,k)!))return;
 if(x.version!==1||![x.actor,x.sectId,x.npcId,x.contractId,x.home].every(id=>typeof id==='string'&&/^[A-Za-z0-9_.:-]{1,160}$/.test(id)&&!['constructor','prototype','__proto__'].includes(id))||!/^profile:v1:[a-f0-9]{64}$/.test(x.profileRef)||!Number.isSafeInteger(x.tick)||x.tick<0||x.until!==x.tick+12||!['pending','holding'].includes(x.status))return;
 if(x.status==='holding'&&(!Number.isSafeInteger(x.holdUntil)||x.holdUntil!<x.tick||x.holdUntil!>x.until))return;
 return structuredClone(x);
}
export function planMentorReturn(s:GameState,key:string,input:Record<string,unknown>):MentorReturnRequest|undefined {
 const x=s.schoolContext,c=x?.mentor.contract,m=x?.k.mentors.find(m=>m.key===key);
 if(!x||!c||c.endedTick!==undefined||c.mentorKey!==key||c.id!==x.effectiveContractId||m?.kind!=='independent'||c.mentorId!==m.profile.binding.npcId||
  !hasInnerProof(s.player,x.c,x.k,x.inner,x.innerSource)||input.revision!==x.mentor.revision||input.profileRef!==m.profileRef||input.contractId!==c.id||
  s.player.hp<=0||s.player.flags.battle||s.player.flags.journey)return;
 const actor=activeMentorLife(s.world,c.mentorId),st=s.world.npc[c.mentorId];
 if(!actor||actor.sect.id!==x.c.id||!st||st.loc!==s.player.loc||!livingWorldActorAvailable(s.world,c.mentorId))return;
 return {version:1,actor:s.player.id,sectId:x.c.id,npcId:c.mentorId,contractId:c.id,profileRef:m.profileRef,home:m.profile.home,tick:s.world.tick,until:s.world.tick+12,status:'pending'};
}
