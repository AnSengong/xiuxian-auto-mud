/** Pure ownership predicate shared with ordinary NPC scene selection (no import cycle). */
import type { WorldState } from '../types.ts';
const reservations=new WeakMap<WorldState,ReadonlySet<string>>();
/** Scope ordinary simulation reservations to this synchronous worldTick only. */
export function reserveSocialActors(w:WorldState,actors:ReadonlySet<string>):()=>void{
  reservations.set(w,actors);return()=>{reservations.delete(w);};
}
export function socialActorReserved(w:WorldState,id:string):boolean{return reservations.get(w)?.has(id)===true;}
export function socialGoalOwnsNpc(w:WorldState,id:string):boolean{
  const l=w.npcSocialExchange,g=l?.goal;
  return w.npcSocialExchangeEnabled===true&&!l?.invalid&&!!g
    &&!['done','cancelled'].includes(g.stage)&&w.tick<=g.deadline
    &&(id==='zhaotieshan'||id==='wangzhanggui');
}
