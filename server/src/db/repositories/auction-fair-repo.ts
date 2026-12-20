/** FAIR durable state, escrow and receipts. Every mutation holds the auction write lock. */
import { getDb } from '../driver.ts';
import { auctionAtomic } from './auction-atomic.ts';
import { loadPlayerById, savePlayer } from './player-repo.ts';
import { appendEventsWithIds } from './event-repo.ts';
import { addItem, removeItem } from '../../domain/store.ts';
import { changeStones, stoneBalance } from '../../domain/stone-wallet.ts';
import { auctionItemOptions } from '../../domain/auction/listings.ts';
import { listingFee } from '../../domain/auction/contracts.ts';
import { FAIR_RULES, fairDaytime, fairDeposit, fairFee, fairRoster, fairSchedule, fairSlot, parseFairPlan, type FairPhase, type FairPlan } from '../../domain/auction/fair.ts';
import { nextBidFloor } from '../../domain/data/auction-policy.ts';
import { ITEMS } from '../../domain/world-data.ts';
import { npcHash } from '../../domain/auction/npc-bidders.ts';
import type { Player, WorldState } from '../../domain/types.ts';
import type { AuctionFairView } from '../../shared/auction-fair-view.ts';
import { auctionBidEscrowOf, loadAuctionBid, npcDisplayNameOf, placeAuctionBid, settleAuctionBid } from './auction-repo.ts';
import { createHash } from 'node:crypto';

type Grade='low'|'mid'|'high';
export interface FairRow {id:string;cycle_index:number;venue_loc:string;start_slot:number;scheduled_start_utc:number;projected_slot:number;projected_at_utc:number;phase:FairPhase;current_seq:number;opened_at_utc:number|null;closed_at_utc:number|null;created_at_utc:number}
export interface FairLot {fair_id:string;seq:number;listing_id:string|null;source:'player'|'system'|'npc';owner_id:string|null;item_key:string;count:number;currency:Grade;start_price:number;status:'queued'|'active'|'sold'|'no_bids'|'withdrawn';winner_id:string|null;winner_kind:string|null;amount:number|null;settled_at_utc:number|null}
interface ProxyRow {fair_id:string;lot_seq:number;player_id:string;ceiling_price:number;deposit:number;fee_held:number;fee_bp:number;status:string;created_at_utc:number}
export type FairOutcome={ok:true;text:string;replay:boolean}|{ok:false;error:string};
class Refusal extends Error {}
function reject(code:string):never {throw new Refusal(code);}
export function currentFair():FairRow|null {return (getDb().prepare("SELECT * FROM auction_fairs ORDER BY cycle_index DESC LIMIT 1").get() as unknown as FairRow)??null;}
export function fairById(id:string):FairRow|null {return (getDb().prepare('SELECT * FROM auction_fairs WHERE id=?').get(id) as unknown as FairRow)??null;}
export function fairLots(id:string):FairLot[] {return getDb().prepare('SELECT * FROM auction_fair_lots WHERE fair_id=? ORDER BY seq').all(id) as unknown as FairLot[];}
function lotOf(id:string,seq:number|undefined):FairLot {const lot=fairLots(id).find(l=>l.seq===seq);if(!lot)reject('fair_lot_missing');return lot;}
function proxyRows(id:string,seq:number):ProxyRow[] {return getDb().prepare('SELECT * FROM auction_fair_proxies WHERE fair_id=? AND lot_seq=? ORDER BY created_at_utc,player_id').all(id,seq) as unknown as ProxyRow[];}
function player(id:string):Player {const p=loadPlayerById(id);if(!p)reject('fair_player_missing');return p;}
function money(id:string,currency:Grade,delta:number):void {if(!Number.isSafeInteger(delta))reject('fair_overflow');const p=player(id);if(!changeStones(p,{[currency]:delta}))reject('fair_insufficient_funds');savePlayer(p);}
function event(w:WorldState,text:string,actor?:string):void {appendEventsWithIds(w,[{t:'sys',text,loc:FAIR_RULES.venue,audience:actor?'self':'scene',...(actor?{actor}:{})}]);}
function ledger(fairId:string,seq:number,kind:string,now:number,currency:Grade|null=null,amount=0,item:string|null=null,count=0):void {
  getDb().prepare('INSERT INTO auction_fair_ledger(fair_id,lot_seq,kind,currency,amount,item_key,count,at_utc) VALUES(?,?,?,?,?,?,?,?)').run(fairId,seq,kind,currency,amount,item,count,now);
}
function schedule(w:WorldState,now:number,tickMs:number,previous:FairRow|null):FairRow {
  const cycle=(previous?.cycle_index??0)+1;
  const slot=fairSchedule(cycle,fairSlot(w),previous?.start_slot);
  getDb().prepare("INSERT INTO auction_fairs(id,cycle_index,venue_loc,start_slot,scheduled_start_utc,projected_slot,projected_at_utc,phase,created_at_utc) VALUES(?,?,?,?,?,?,?,'scheduled',?)")
    .run('fair-'+cycle,cycle,FAIR_RULES.venue,slot,now+Math.max(0,slot-fairSlot(w))*tickMs,fairSlot(w),now,now);
  return currentFair()!;
}
function phase(f:FairRow,next:FairPhase):void {getDb().prepare('UPDATE auction_fairs SET phase=? WHERE id=?').run(next,f.id);}
function addSystemLots(f:FairRow,now:number):void {
  // Reviewed, finite supply. No random item lookup can mint quest or bound objects.
  const pool=[{item:'聚气丹',price:60},{item:'养元丹',price:120},{item:'凝神丹',price:180},{item:'筑基丹',price:600}].filter(p=>Object.hasOwn(ITEMS,p.item));
  const free=FAIR_RULES.maxLots-fairLots(f.id).length;
  for(let i=0;i<Math.min(3,free);i++) {
    const candidate=pool[npcHash(f.id,'item',i)%pool.length]; if(!candidate)continue;
    const seq=fairLots(f.id).length+1;
    const source=i===1?'npc':'system';
    getDb().prepare("INSERT INTO auction_fair_lots(fair_id,seq,source,item_key,count,currency,start_price,status) VALUES(?,?,?,?,1,'low',?,'queued')")
      .run(f.id,seq,source,candidate.item,candidate.price);
    ledger(f.id,seq,'created',now,null,0,candidate.item,1);
  }
  // Queue freezes here. Deterministic interleaving does not change consignment/proxy keys.
}
function queue(f:FairRow):FairLot[] {return fairLots(f.id).filter(l=>l.status!=='withdrawn').sort((a,b)=>npcHash(f.id,'queue',a.seq)-npcHash(f.id,'queue',b.seq)||a.seq-b.seq);}
function openNext(f:FairRow,now:number):boolean {
  const lot=queue(f).find(l=>l.status==='queued'); if(!lot)return false;
  const listingId='fl:'+f.id+':'+lot.seq;
  getDb().prepare(`INSERT INTO auction_bid_listings(id,seller_id,item_key,total_count,currency,start_price,status,revision,created_at_utc,ends_at_utc,extensions)
    VALUES(?,?,?,?,?,?,'active',1,?,?,0)`).run(listingId,lot.owner_id??'fair-system:'+f.id,lot.item_key,lot.count,lot.currency,lot.start_price,now,now+FAIR_RULES.lotMs);
  getDb().prepare("UPDATE auction_fair_lots SET listing_id=?,status='active' WHERE fair_id=? AND seq=?").run(listingId,f.id,lot.seq);
  getDb().prepare("UPDATE auction_fairs SET phase='lot_active',current_seq=? WHERE id=?").run(lot.seq,f.id);
  getDb().prepare("UPDATE auction_fair_consignments SET status='queued' WHERE fair_id=? AND lot_seq=?").run(f.id,lot.seq);
  return true;
}
function refundProxy(p:ProxyRow,lot:FairLot,status:string):void {
  if(p.deposit+p.fee_held)money(p.player_id,lot.currency,p.deposit+p.fee_held);
  getDb().prepare('UPDATE auction_fair_proxies SET deposit=0,fee_held=0,status=? WHERE fair_id=? AND lot_seq=? AND player_id=?')
    .run(status,p.fair_id,p.lot_seq,p.player_id);
}
function settleLot(w:WorldState,f:FairRow,lot:FairLot,now:number):void {
  const result=settleAuctionBid(w,lot.listing_id!,now);
  if(!result.ok)reject(result.code);
  const bid=loadAuctionBid(lot.listing_id!)!;
  const proxies=proxyRows(f.id,lot.seq);
  const winnerProxy=proxies.find(p=>p.player_id===bid.highestBidderId&&p.status==='active');
  for(const proxy of proxies.filter(p=>p.status==='active')) {
    if(proxy===winnerProxy&&bid.status==='sold') {
      const fee=fairFee(bid.highestBid!);
      if(proxy.fee_held<fee)reject('fair_fee_escrow_missing');
      money(proxy.player_id,lot.currency,proxy.deposit+proxy.fee_held-fee);
      ledger(f.id,lot.seq,'proxy_fee',now,lot.currency,fee);
      getDb().prepare("UPDATE auction_fair_proxies SET deposit=0,fee_held=0,status='won' WHERE fair_id=? AND lot_seq=? AND player_id=?").run(f.id,lot.seq,proxy.player_id);
    }else refundProxy(proxy,lot,'lost');
  }
  const npcWinner=bid.highestBidderId?npcDisplayNameOf(lot.listing_id!,bid.highestBidderId):null;
  if((bid.status==='no_bids'&&lot.source!=='player')||npcWinner) {
    getDb().prepare('INSERT INTO auction_fair_sunk(fair_id,lot_seq,source,item_key,count,at_utc) VALUES(?,?,?,?,?,?)').run(f.id,lot.seq,lot.source,lot.item_key,lot.count,now);
  }
  getDb().prepare('UPDATE auction_fair_lots SET status=?,winner_id=?,winner_kind=?,amount=?,settled_at_utc=? WHERE fair_id=? AND seq=?')
    .run(bid.status,bid.highestBidderId,bid.status==='sold'?(npcWinner?'npc':winnerProxy?'proxy':'player'):null,bid.highestBid,now,f.id,lot.seq);
  getDb().prepare('UPDATE auction_fair_consignments SET status=? WHERE fair_id=? AND lot_seq=?').run(bid.status==='sold'?'sold':'returned',f.id,lot.seq);
  phase(f,'lot_settled');
}
/** One durable phase per call. Only server clock/bootstrap calls this; never an action or snapshot. */
export function advanceFair(w:WorldState,now:number,tickMs:number,recover=false):FairRow {
  return auctionAtomic(()=>{
    let f=currentFair();
    if(!f||f.phase==='closed')return schedule(w,now,tickMs,f);
    if(f.phase==='scheduled'&&fairSlot(w)>=f.start_slot-FAIR_RULES.noticeSlots) {phase(f,'announced');event(w,'云集大街拍卖会已放榜：第'+Math.floor(f.start_slot/12)+'日开场，可送拍或委托。');}
    else if(f.phase==='announced'&&fairSlot(w)>=f.start_slot) {
      if(!fairDaytime(w.hour)) {
        const slot=(w.day+1)*12+4;
        getDb().prepare('UPDATE auction_fairs SET start_slot=?,scheduled_start_utc=? WHERE id=?').run(slot,now+(slot-fairSlot(w))*tickMs,f.id);
      }else {phase(f,'opening');getDb().prepare('UPDATE auction_fairs SET opened_at_utc=? WHERE id=?').run(now,f.id);addSystemLots(f,now);event(w,'云集大街拍卖会开场，拍品已封榜。');}
    }else if(f.phase==='opening'||f.phase==='lot_settled') {if(!openNext(f,now))phase(f,'closing');}
    else if(f.phase==='lot_active') {
      const lot=lotOf(f.id,f.current_seq);const bid=loadAuctionBid(lot.listing_id!);
      if(bid&&now>=bid.endsAtUtc)settleLot(w,f,lot,now);
    }else if(f.phase==='closing') {
      // All proxies have settled per lot. Final sweep also handles never-activated withdrawn lots.
      for(const lot of fairLots(f.id))for(const p of proxyRows(f.id,lot.seq).filter(p=>p.status==='active'))refundProxy(p,lot,'refunded');
      phase(f,'closed');getDb().prepare('UPDATE auction_fairs SET closed_at_utc=? WHERE id=?').run(now,f.id);event(w,'本场拍卖会收场，钱物已清结。');
    }
    // UTC is a display projection of game time, not permission to advance phases.
    f=fairById(f.id)!;
    if(['scheduled','announced'].includes(f.phase)&&fairSlot(w)<f.start_slot&&(recover||f.projected_slot!==fairSlot(w)))
      getDb().prepare('UPDATE auction_fairs SET scheduled_start_utc=?,projected_slot=?,projected_at_utc=? WHERE id=?')
        .run(now+(f.start_slot-fairSlot(w))*tickMs,fairSlot(w),now,f.id);
    return fairById(f.id)!;
  });
}
function entered(fairId:string,id:string):boolean {return !!getDb().prepare('SELECT 1 FROM auction_fair_attendance WHERE fair_id=? AND player_id=? AND entered=1').get(fairId,id);}
export function leaveFairOnTravel(id:string):void {getDb().prepare('UPDATE auction_fair_attendance SET entered=0 WHERE player_id=? AND entered=1').run(id);}
function directBid(w:WorldState,f:FairRow,lot:FairLot,p:Player,plan:FairPlan,now:number):void {
  if(f.phase!=='lot_active'||f.current_seq!==lot.seq||p.loc!==FAIR_RULES.venue||!entered(f.id,p.id))reject('fair_not_entered');
  const existing=proxyRows(f.id,lot.seq).find(x=>x.player_id===p.id&&x.status==='active');
  if(existing)reject('fair_proxy_active'); // one bidding identity per player per lot
  const result=placeAuctionBid(w,{actorId:p.id,requestId:'fb:'+createHash('sha256').update(p.id+':'+plan.requestId).digest('hex').slice(0,48),listingId:lot.listing_id!,amount:plan.price!,expectedRevision:plan.revision!},now);
  if(!result.ok)reject(result.code.toLowerCase());
}
/** Session actor is authoritative; plans are produced by performAction, then revalidated under lock. */
export function actFair(w:WorldState,actorId:string,plan:FairPlan,now:number):FairOutcome {
  const {type,...proof}=plan;
  const checked=parseFairPlan(actorId,type,JSON.stringify(proof));
  if(!checked.ok)return checked;
  plan=checked.plan;
  try{return auctionAtomic(()=>{
    if(plan.owner!==actorId)reject('fair_not_owner');
    const fingerprint=JSON.stringify(plan);
    const prior=getDb().prepare('SELECT * FROM auction_fair_receipts WHERE request_id=?').get(plan.requestId) as {actor_id:string;fingerprint:string;text:string}|undefined;
    if(prior) {if(prior.actor_id!==actorId||prior.fingerprint!==fingerprint)reject('fair_request_conflict');return {ok:true,text:prior.text,replay:true} as const;}
    const p=player(actorId);const f=fairById(plan.fairId);if(!f||f.phase==='closed')reject('fair_closed');
    let text='';
    if(plan.type==='fair_enter') {
      if(p.loc!==FAIR_RULES.venue||!['opening','lot_active','lot_settled','closing'].includes(f.phase))reject('fair_not_open');
      getDb().prepare('INSERT INTO auction_fair_attendance(fair_id,player_id,entered) VALUES(?,?,1) ON CONFLICT(fair_id,player_id) DO UPDATE SET entered=1').run(f.id,p.id);text='你走入拍卖广场，随时可以离场。';
    }else if(plan.type==='fair_leave') {getDb().prepare('UPDATE auction_fair_attendance SET entered=0 WHERE fair_id=? AND player_id=?').run(f.id,p.id);text='你离开拍卖会，已提交的委托继续有效。';}
    else if(plan.type==='fair_consign') {
      if(f.phase!=='announced'||p.loc!==FAIR_RULES.venue)reject('fair_consign_closed');
      const lots=fairLots(f.id);if(lots.length>=FAIR_RULES.maxLots)reject('fair_full');
      const option=auctionItemOptions(p).find(x=>x.name===plan.itemKey&&x.tradeable);
      if(!option||option.count<plan.count!)reject('fair_item_untradeable');
      if(!removeItem(p,plan.itemKey!,plan.count!))reject('fair_item_missing');savePlayer(p);
      const fee=listingFee(plan.price!*plan.count!);money(p.id,plan.currency!,-fee);
      const seq=lots.length+1;
      getDb().prepare("INSERT INTO auction_fair_lots(fair_id,seq,source,owner_id,item_key,count,currency,start_price,status) VALUES(?,?,'player',?,?,?,?,?,'queued')").run(f.id,seq,p.id,plan.itemKey!,plan.count!,plan.currency!,plan.price!);
      getDb().prepare("INSERT INTO auction_fair_consignments(fair_id,lot_seq,player_id,item_key,count,min_price,status) VALUES(?,?,?,?,?,?,'held')").run(f.id,seq,p.id,plan.itemKey!,plan.count!,plan.price!);
      ledger(f.id,seq,'listing_fee',now,plan.currency!,fee);text='送拍物品已托管，流拍退回，送拍费不退。';
    }else if(plan.type==='fair_withdraw') {
      const lot=lotOf(f.id,plan.seq);if(f.phase!=='announced'||lot.source!=='player'||lot.owner_id!==p.id||lot.status!=='queued')reject('fair_cannot_withdraw');
      addItem(p,lot.item_key,lot.count);savePlayer(p);
      for(const proxy of proxyRows(f.id,lot.seq).filter(x=>x.status==='active'))refundProxy(proxy,lot,'refunded');
      getDb().prepare("UPDATE auction_fair_lots SET status='withdrawn' WHERE fair_id=? AND seq=?").run(f.id,lot.seq);
      getDb().prepare("UPDATE auction_fair_consignments SET status='returned' WHERE fair_id=? AND lot_seq=?").run(f.id,lot.seq);text='送拍已撤回，物品退还背包。';
    }else if(plan.type==='fair_proxy') {
      const lot=lotOf(f.id,plan.seq);
      if(!['announced','opening','lot_active','lot_settled'].includes(f.phase)||!['queued','active'].includes(lot.status)||lot.owner_id===p.id)reject('fair_proxy_closed');
      const bid=lot.listing_id?loadAuctionBid(lot.listing_id):null;
      if(bid&&(now>=bid.endsAtUtc||bid.highestBidderId===p.id))reject('fair_proxy_closed');
      if(plan.price!<nextBidFloor(lot.start_price,bid?.highestBid??null))reject('fair_ceiling_too_low');
      if(proxyRows(f.id,lot.seq).some(x=>x.player_id===p.id))reject('fair_proxy_exists');
      const deposit=fairDeposit(plan.price!);money(p.id,lot.currency,-deposit);
      getDb().prepare("INSERT INTO auction_fair_proxies(fair_id,lot_seq,player_id,ceiling_price,deposit,fee_bp,status,created_at_utc) VALUES(?,?,?,?,?,?,'active',?)")
        .run(f.id,lot.seq,p.id,plan.price!,deposit,FAIR_RULES.feeBp,now);text='委托已受理，押金已托管；代拍费仅成交时收取。';
    }else {directBid(w,f,lotOf(f.id,plan.seq),p,plan,now);text='你举牌出价。';}
    getDb().prepare('INSERT INTO auction_fair_receipts(request_id,actor_id,fingerprint,fair_id,text,at_utc) VALUES(?,?,?,?,?,?)').run(plan.requestId,p.id,fingerprint,f.id,text,now);
    event(w,text,p.id);return {ok:true,text,replay:false} as const;
  });}catch(e){if(e instanceof Refusal)return {ok:false,error:e.message};throw e;}
}
/** One minimum legal proxy raise per heartbeat; no hidden jump to its ceiling. */
export function runFairProxy(w:WorldState,fairId:string,now:number):boolean {
  const f=fairById(fairId);if(!f||f.phase!=='lot_active')return false;
  const lot=lotOf(f.id,f.current_seq);
  for(const proxy of proxyRows(f.id,lot.seq).filter(p=>p.status==='active')) {
    try {const raised=auctionAtomic(()=>{
      const latest=proxyRows(f.id,lot.seq).find(p=>p.player_id===proxy.player_id)!;
      const bid=loadAuctionBid(lot.listing_id!)!;
      if(latest.status!=='active'||bid.status!=='active'||now>=bid.endsAtUtc||bid.highestBidderId===latest.player_id)return false;
      const amount=nextBidFloor(lot.start_price,bid.highestBid);if(amount>latest.ceiling_price)return false;
      // Release this player's deposit into this same atomic bid, then reserve its fee.
      money(latest.player_id,lot.currency,latest.deposit+latest.fee_held);
      const fee=fairFee(amount);money(latest.player_id,lot.currency,-fee);
      const result=placeAuctionBid(w,{actorId:latest.player_id,requestId:'fp:'+f.id+':'+lot.seq+':'+bid.revision,listingId:lot.listing_id!,amount,expectedRevision:bid.revision},now);
      if(!result.ok)reject(result.code);
      getDb().prepare('UPDATE auction_fair_proxies SET deposit=0,fee_held=? WHERE fair_id=? AND lot_seq=? AND player_id=?').run(fee,f.id,lot.seq,latest.player_id);
      return true;
    });if(raised)return true;}catch(e){if(!(e instanceof Refusal))throw e;}
  }
  return false;
}
/** Counts attempts durably before any model call, including failures and calls surviving a restart. */
export function reserveFairCall(id:string,seq:number,kind:string,now:number):boolean {return auctionAtomic(()=>{
  const f=fairById(id);if(!f||f.phase!=='lot_active'||f.current_seq!==seq)return false;
  const row=getDb().prepare('SELECT COUNT(*) AS n FROM auction_fair_calls WHERE fair_id=?').get(id) as {n:number};
  if(row.n>=FAIR_RULES.llmLimit)return false;
  getDb().prepare('INSERT INTO auction_fair_calls(fair_id,lot_seq,kind,at_utc) VALUES(?,?,?,?)').run(id,seq,kind,now);return true;
});}
export function fairView(p:Player,now:number):AuctionFairView|null {
  const f=currentFair();if(!f)return null;
  const lots=fairLots(f.id);const currentLot=lots.find(l=>l.seq===f.current_seq&&l.status==='active');
  const bid=currentLot?.listing_id?loadAuctionBid(currentLot.listing_id):null;
  const held=bid?auctionBidEscrowOf(bid.id):null;
  const atVenue=p.loc===FAIR_RULES.venue;
  const present=atVenue&&entered(f.id,p.id);
  const activeProxy=bid?proxyRows(f.id,currentLot!.seq).some(x=>x.player_id===bid.highestBidderId&&x.status==='active'):false;
  return {id:f.id,phase:f.phase,startDay:Math.floor(f.start_slot/12),startHour:f.start_slot%12,startsAtUtc:f.scheduled_start_utc,serverNowUtc:now,
    entered:present,canEnter:atVenue&&['opening','lot_active','lot_settled','closing'].includes(f.phase),canBid:present&&f.phase==='lot_active'&&!!bid&&now<bid.endsAtUtc,
    canConsign:atVenue&&f.phase==='announced'&&lots.length<10,notice:'到云集大街入场举牌；远程可委托。成交代拍费2%，押金抵款，未成交退还。',currentSeq:f.current_seq,
    lots:queue(f).map(l=>{const mine=proxyRows(f.id,l.seq).find(x=>x.player_id===p.id);return {seq:l.seq,itemKey:l.item_key,count:l.count,currency:l.currency,startPrice:l.start_price,status:l.status,source:l.source,isMine:l.owner_id===p.id,
      amount:l.amount,winnerLabel:l.winner_kind==='npc'?'修士':l.winner_kind==='proxy'?'委托席':l.winner_kind==='player'?'道友':null,
      myProxy:mine?{ceiling:mine.ceiling_price,deposit:mine.deposit,status:mine.status}:null};}),
    current:bid&&bid.status==='active'?{id:bid.id,itemKey:bid.itemKey,count:bid.count,currency:bid.currency,startPrice:bid.startPrice,highestBid:bid.highestBid,
      minNextBid:nextBidFloor(bid.startPrice,bid.highestBid),iAmHighest:bid.highestBidderId===p.id,myHeld:held?.bidderId===p.id?held.amount:0,isMine:bid.sellerId===p.id,
      endsAtUtc:bid.endsAtUtc,revision:bid.revision,extensions:bid.extensions,status:'active',bidders:[],highestBidderLabel:activeProxy?'委托席':bid.highestBidderId?npcDisplayNameOf(bid.id,bid.highestBidderId)??'道友':null}:null,
    crowd:fairRoster(f.id).map(n=>({name:n.displayName,named:n.isNamed})),consignable:auctionItemOptions(p).filter(x=>x.tradeable).map(x=>({name:x.name,count:x.count}))};
}
/** Read-only accounting supplement to auctionBidAudit: never counts the same NPC sink twice. */
export function fairAudit():{escrow:Record<Grade,number>;sink:Record<Grade,number>;created:Record<string,number>;sunk:Record<string,number>;heldItems:Record<string,number>} {
  const escrow={low:0,mid:0,high:0},sink={low:0,mid:0,high:0},created:Record<string,number>={},sunk:Record<string,number>={},heldItems:Record<string,number>={};
  for(const r of getDb().prepare('SELECT p.deposit,p.fee_held,l.currency FROM auction_fair_proxies p JOIN auction_fair_lots l ON l.fair_id=p.fair_id AND l.seq=p.lot_seq').all() as unknown as Array<{deposit:number;fee_held:number;currency:Grade}>)escrow[r.currency]+=r.deposit+r.fee_held;
  for(const r of getDb().prepare('SELECT * FROM auction_fair_ledger').all() as unknown as Array<{kind:string;currency:Grade;amount:number;item_key:string;count:number}>) {
    if(r.kind==='created')created[r.item_key]=(created[r.item_key]??0)+r.count;
    else if(r.currency)sink[r.currency]+=r.amount;
  }
  for(const r of getDb().prepare('SELECT item_key,count FROM auction_fair_sunk').all() as unknown as Array<{item_key:string;count:number}>)sunk[r.item_key]=(sunk[r.item_key]??0)+r.count;
  for(const r of getDb().prepare("SELECT item_key,count FROM auction_fair_lots WHERE status='queued'").all() as unknown as Array<{item_key:string;count:number}>)heldItems[r.item_key]=(heldItems[r.item_key]??0)+r.count;
  return {escrow,sink,created,sunk,heldItems};
}
