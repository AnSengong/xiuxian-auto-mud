import type { Player, WorldState } from './types.ts';
import { pledgeCopy } from './pledge-copy.ts';
import { npcDefOf } from './npc-registry.ts';
import { LOCATIONS } from './world-data.ts';
/** Source's own durable agreement only. Callers must emit this privately to its owner. */
export function pledgeReunionLine(w:WorldState,npcId:string,p:Player):string|null {
  const q=p.flags.questLog?.filter(q=>q.pledge?.sourceNpcId===npcId&&q.pledge.playerId===p.id&&q.acceptedTick!==undefined).at(-1);
  if(!q?.pledge)return null;
  const m=q.pledge;
  const stage=m.stage==='en_route'&&q.expiresAt!==undefined&&q.expiresAt<=w.tick?'expired':m.stage;
  return pledgeCopy({...m,stage,mode:'reunion',speakerNpcId:npcId,viewerPlayerId:p.id,
    names:{source:npcDefOf(w,npcId)?.name??'同行者',recipient:npcDefOf(w,m.recipientNpcId)?.name??'要见的人',
      destination:LOCATIONS[m.destinationId]?.name??'目的地'},
    committed:{...m,questId:q.id,committed:true,journeyStarted:true,stage,arrivalEventId:m.arrivalEventId,
      destinationReached:stage==='arrived_witnessed'||stage==='not_witnessed'}}).text;
}
