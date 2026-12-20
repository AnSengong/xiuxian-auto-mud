import type { GameEvent, GameState, Player, PlayerQuest, WorldState } from './types.ts';
import { finishEscort } from './escort.ts';
import { isAsleep } from './npc-schedule.ts';
import { npcDefOf } from './npc-registry.ts';
import { LOCATIONS } from './world-data.ts';
import { PLEDGE_FACT_LINES } from './data/pledge-lines.ts';
import { knowledgeVisibleTo } from './facts.ts';

function close(w:WorldState,p:Player,q:PlayerQuest,stage:'not_witnessed'|'aborted'|'failed'|'expired',out:GameEvent[]) {
  if(!q.pledge||q.pledge.stage!=='en_route')return;
  q.pledge.stage=stage;
  if(stage==='expired')q.expiredTick=w.tick;
  else {q.closedTick=w.tick;q.terminalReason='abandoned';}
  if(p.flags.journey?.escort?.questId===q.id)delete p.flags.journey;
  out.push({t:'sys',text:stage==='expired'?'这一程约定已过期。':stage==='aborted'?'你主动停下了这一程同行。':
    stage==='not_witnessed'?'你们抵达了目的地，这一回没有见到要见的人。':'这一程同行中断，你们走散了。',
    actor:p.id,loc:p.loc,audience:'self',npcId:q.issuerNpcId,dialogueFinal:true,
    ...(stage==='expired'?{outcome:'quest_lapsed' as const}:{pledgePrivate:true as const}),memo:true});
}
/** Adapter at the original escort finish point; captures witnesses before another hop/tick can move them. */
export function finishPledgeEscort(s:GameState,out:GameEvent[],arrived:boolean,aborted=false):void {
  const p=s.player,w=s.world,j=p.flags.journey,q=p.flags.questLog?.find(q=>q.id===j?.escort?.questId);
  if(!q?.pledge){finishEscort(w,p,out,arrived);return;}
  const meta=q.pledge;
  if(meta.stage!=='en_route'){delete p.flags.journey;return;}
  if(q.expiresAt!==undefined&&q.expiresAt<=w.tick){close(w,p,q,'expired',out);return;}
  const actual=arrived&&p.hp>0&&p.loc===meta.destinationId&&w.npc[meta.sourceNpcId]?.loc===p.loc
    &&!w.npc[meta.sourceNpcId]?.departed;
  const mark=out.length;
  finishEscort(w,p,out,actual);
  for(const e of out.slice(mark)){e.pledgePrivate=true;e.dialogueFinal=true;}
  if(!actual){close(w,p,q,aborted?'aborted':'failed',out);return;}
  const witnesses=Object.entries(w.npc).filter(([id,n])=>n&&!n.departed&&n.loc===p.loc&&!isAsleep(w,id)).map(([id])=>id);
  if(!witnesses.includes(meta.recipientNpcId)){close(w,p,q,'not_witnessed',out);return;}
  const receipt=out.at(-1);
  if(receipt?.npcId===meta.sourceNpcId){delete receipt.pledgePrivate;receipt.outcome='quest_settled';receipt.questWeight=s.pledgeRecipes?.find(r=>r.id===meta.recipeId&&r.version===meta.recipeVersion)?.weight??'minor';receipt.memo=true;}
  const names={source:npcDefOf(w,meta.sourceNpcId)!.name,recipient:npcDefOf(w,meta.recipientNpcId)!.name,
    destination:LOCATIONS[meta.destinationId]!.name};
  const text=PLEDGE_FACT_LINES.arrival_fact[0]!.replace(/\{(source|recipient|destination)\}/g,(_,key:keyof typeof names)=>names[key]);
  out.push({t:'sys',text,loc:p.loc,actor:p.id,audience:'scene',knowledgeSource:'pledge_arrival',
    pledgeArrival:{sourceNpcId:meta.sourceNpcId,recipientNpcId:meta.recipientNpcId,destinationId:meta.destinationId},
    presentAtEmission:witnesses});
  // Remain en_route until persistBatch supplies a real event ID and the observation is retained.
}
export function reconcilePledges(s:GameState,out:GameEvent[]):void {
  for(const q of s.player.flags.questLog??[]){
    if(!q.pledge||q.pledge.stage!=='en_route')continue;
    if(out.some(e=>e.knowledgeSource==='pledge_arrival'&&e.actor===s.player.id
      &&e.pledgeArrival?.sourceNpcId===q.pledge!.sourceNpcId))continue;
    if(q.expiresAt!==undefined&&q.expiresAt<=s.world.tick){close(s.world,s.player,q,'expired',out);continue;}
    if(s.player.flags.journey?.escort?.questId!==q.id)close(s.world,s.player,q,'failed',out);
  }
}
export function abandonPledge(s:GameState,out:GameEvent[],questId:string):boolean {
  const q=s.player.flags.questLog?.find(q=>q.id===questId);
  if(!q?.pledge||q.pledge.stage!=='en_route')return false;
  close(s.world,s.player,q,q.expiresAt!==undefined&&q.expiresAt<=s.world.tick?'expired':'aborted',out);
  return true;
}
/** In the same Runtime transaction, AFTER appendEventsWithIds → deriveObservation. */
export function materializePledgeArrival(w:WorldState,p:Player,events:readonly GameEvent[],ids:readonly number[]):boolean {
  let changed=false;
  for(let i=0;i<events.length;i++){
    const e=events[i]!, a=e.pledgeArrival;
    if(e.knowledgeSource!=='pledge_arrival'||!a||e.actor!==p.id)continue;
    const q=p.flags.questLog?.find(q=>q.pledge?.stage==='en_route'&&q.pledge.sourceNpcId===a.sourceNpcId
      &&q.pledge.recipientNpcId===a.recipientNpcId&&q.pledge.destinationId===a.destinationId);
    const id=ids[i];
    if(!q?.pledge||!id||!e.presentAtEmission?.includes(a.recipientNpcId))throw new Error('pledge_arrival_unbound');
    const proof=knowledgeVisibleTo(w,a.recipientNpcId,p.id).some(k=>k.origin?.source==='pledge_arrival'
      &&k.sourceType==='observed'&&k.sourceEventId===id&&k.ref.kind==='event'&&k.ref.id===id
      &&k.origin.pledgeArrival?.sourceNpcId===a.sourceNpcId
      &&k.origin.pledgeArrival.recipientNpcId===a.recipientNpcId&&k.origin.pledgeArrival.destinationId===a.destinationId);
    if(!proof)throw new Error('pledge_observation_missing');
    q.pledge.stage='arrived_witnessed';q.pledge.arrivalEventId=id;q.settledTick=w.tick;
    q.combination!.stage=2;changed=true;
  }
  return changed;
}
