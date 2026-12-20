/** Capture scene observers in the same transaction as dialogue and its goal. */
import type { GameEvent,WorldState } from '../domain/types.ts';
import { listPlayersAt } from '../db/repositories/player-repo.ts';
import { recordSocialWitness } from '../domain/living-world/social-exchange.ts';
export function recordSocialExchangeWitnesses(w:WorldState,batch:{authoritative:readonly GameEvent[];ids:readonly number[]}):void{
  if(!w.npcSocialExchangeEnabled)return;
  const byLocation=new Map<string,number[]>();
  batch.authoritative.forEach((e,index)=>{
    const id=batch.ids[index];
    if(e.npcSocialExchange!==true||e.audience!=='scene'||e.actor!==undefined||!e.loc||!Number.isSafeInteger(id)||!id)return;
    byLocation.set(e.loc,[...(byLocation.get(e.loc)??[]),id]);
  });
  for(const [loc,ids]of byLocation)for(const observer of listPlayersAt(loc,''))recordSocialWitness(w,observer.id,ids);
}
