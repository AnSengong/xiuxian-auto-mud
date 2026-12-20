import type {WorldState} from './types.ts';
import {authoredNpcDef,npcDefOf,staticNpcDef} from './npc-registry.ts';
import {isWorldNpcFacade} from './npc-world-facades.ts';
import {configuredTradeService} from './data/npc-trade-services.ts';
import {isCh1Merchant} from './ch1-trade.ts';

/** Original fixed cast keeps its compatibility rule. New facades/dynamic actors need an
 * explicit service row; copying a definition or raising tier never grants that service. */
export function permitsNpcTrade(w:WorldState|undefined,id:string,kind:'buy'|'sell'):boolean {
  const service=configuredTradeService(id);
  if(service){
    if(!(kind==='buy'?service.goods.length>0:service.buyback)||!w)return false;
    const actor=w.npc[id],author=authoredNpcDef(id),identity=w.npcDefs?.[id]?.identity;
    return !!actor&&!actor.departed&&!!npcDefOf(w,id)&&service.locations.includes(actor.loc)&&isWorldNpcFacade(id)
      &&author?.name===service.authorName&&identity?.name===service.authorName&&identity.npcId===id;
  }
  if(!authoredNpcDef(id)||isWorldNpcFacade(id))return false;
  const def=w?npcDefOf(w,id):staticNpcDef(id);
  return !!def&&(isCh1Merchant(id)||def.tier===1);
}
