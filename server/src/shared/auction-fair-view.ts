import type { AuctionBidCardView } from './auction-view.ts';
import type { FairPhase } from './auction-fair-contract.ts';
export interface AuctionFairView {
  id:string; phase:FairPhase; startDay:number; startHour:number; startsAtUtc:number;
  serverNowUtc:number; entered:boolean; canEnter:boolean; canBid:boolean; canConsign:boolean;
  notice:string; currentSeq:number;
  lots:Array<{seq:number;itemKey:string;count:number;currency:'low'|'mid'|'high';startPrice:number;status:string;source:string;isMine:boolean;amount:number|null;winnerLabel:string|null;myProxy:{ceiling:number;deposit:number;status:string}|null}>;
  current:AuctionBidCardView|null;
  crowd:Array<{name:string;named:boolean}>;
  consignable:Array<{name:string;count:number}>;
}
