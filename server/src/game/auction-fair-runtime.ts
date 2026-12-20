import type { Action, Player, WorldState } from '../domain/types.ts';
import { isFairAction } from '../domain/auction/fair.ts';
import { performAction } from '../domain/actions.ts';
import { LGE_AUCTION_FAIR_ENABLED, WORLD_TICK_MS } from '../shared/config.ts';
import { actFair, advanceFair, currentFair, fairLots, fairView, reserveFairCall, runFairProxy } from '../db/repositories/auction-fair-repo.ts';
import { loadAuctionBid, placeNpcBid, previewNpcBid } from '../db/repositories/auction-repo.ts';
import { auctionBidEnabled, auctionNpcBidEnabled } from './auction-runtime.ts';
import { isAiEnabled } from './ai-gateway.ts';
import { requestNpcBidChoice } from './auction-bid-ai.ts';
import { polishAuctionVoice } from './auction-voice-runner.ts';

let override:boolean|null=null;
export function configureAuctionFair(enabled:boolean|null):void {override=enabled;}
export function auctionFairEnabled():boolean {return (override??LGE_AUCTION_FAIR_ENABLED)&&auctionBidEnabled();}
export function auctionFairViewFor(p:Player,now=Date.now()) {return auctionFairEnabled()?fairView(p,now):null;}
export function runFairAction(w:WorldState,p:Player,action:Action,now=Date.now()) {
  if(!auctionFairEnabled())return {ok:false as const,error:'fair_disabled'};
  const planned=performAction({player:p,world:w,now,auctionContext:{enabled:true,ownerId:p.id}},action);
  if(!planned.ok||!planned.auctionFairPlan)return {ok:false as const,error:planned.error??'fair_invalid_request'};
  return actFair(w,p.id,planned.auctionFairPlan,now);
}
let inFlight=false;
let clockGeneration=0;
/** AI runs after all rule transactions commit, and stale answers re-enter rule validation. */
async function fairNpcBid(w:WorldState,now:number):Promise<void> {
  const generation=clockGeneration;
  const f=currentFair();if(!f||f.phase!=='lot_active'||!auctionNpcBidEnabled())return;
  const lot=fairLots(f.id).find(l=>l.seq===f.current_seq)!;
  const bid=loadAuctionBid(lot.listing_id!);if(!bid||now>=bid.endsAtUtc)return;
  if(!isAiEnabled()) {placeNpcBid(w,bid.id,now);return;}
  const preview=previewNpcBid(bid.id,now);if(!preview||!reserveFairCall(f.id,lot.seq,'decision',now))return;
  const decision=await requestNpcBidChoice(preview,now);
  if(generation!==clockGeneration||!auctionFairEnabled()||!auctionNpcBidEnabled())return;
  // Wall time is read after the model, so an answer cannot backdate a bid past the deadline.
  const result=placeNpcBid(w,bid.id,Date.now(),true,decision.choice??-1);
  if(!result.ok)return;
  if(result.eventId&&result.template&&reserveFairCall(f.id,lot.seq,'voice',Date.now())) await polishAuctionVoice(w,{
    eventId:result.eventId,npcId:result.npcKey!,npcName:result.displayName!,tier:result.npcKey!.startsWith('named:')?2:1,scene:'bid_raise',
    template:result.template,itemKey:lot.item_key,count:lot.count,price:result.amount!,loc:'yj_jie',
  });
  if(result.sideVoice&&reserveFairCall(f.id,lot.seq,'voice',Date.now()))await polishAuctionVoice(w,{
    eventId:result.sideVoice.eventId,npcId:result.sideVoice.npcKey,npcName:result.sideVoice.npcName,tier:result.sideVoice.npcKey.startsWith('named:')?2:1,
    scene:result.sideVoice.scene,template:result.sideVoice.template,itemKey:result.sideVoice.itemKey,count:result.sideVoice.count,price:result.sideVoice.price,loc:'yj_jie',
  });
}
/** No player action or snapshot calls this worker. Errors preserve the committed phase for retry. */
export function advanceAuctionFair(w:WorldState,now=Date.now(),recover=false):void {
  if(!auctionFairEnabled())return;
  try {
    const fair=advanceFair(w,now,WORLD_TICK_MS,recover);
    if(fair.phase==='lot_active') {
      runFairProxy(w,fair.id,now);
      if(!inFlight){inFlight=true;void fairNpcBid(w,now).catch(e=>console.error('[fair] npc:',String(e))).finally(()=>{inFlight=false;});}
    }
  }catch(e){console.error('[fair] phase:',e instanceof Error?e.message:String(e));}
}
let heartbeat:ReturnType<typeof setInterval>|null=null;
export function startAuctionFairClock(world:()=>WorldState):void {
  if(heartbeat||!auctionFairEnabled())return;
  clockGeneration++;
  heartbeat=setInterval(()=>advanceAuctionFair(world()),2000);
  heartbeat.unref();
}
export function stopAuctionFairClock():void {clockGeneration++;if(heartbeat)clearInterval(heartbeat);heartbeat=null;}
export { isFairAction };
