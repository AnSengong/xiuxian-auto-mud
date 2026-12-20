import { transaction } from '../driver.ts';
// Shared only by auction repositories. Synchronous bodies cannot outlive this transaction.
let depth=0;
export function auctionAtomic<T>(fn:()=>T):T {
  if(depth) return fn();
  return transaction(()=>{depth++;try{return fn();}finally{depth--;}},true);
}
