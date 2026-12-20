/** Server activity assembly. Called only by the original Action Gateway / read projection. */
import type { Player,GameState,GameEvent } from './types.ts';
import { VISITOR_ACTIVITY_CONFIGS,VISITOR_BATTLE_KIND,type VisitorActivityConfig } from './data/ch3-visitor.ts';
import { emptyVisitorLedger,parseVisitorLedger,planVisitorFinish,visitorWithdrawRefusal,type VisitorLedger } from './visitor-spar.ts';
import { registerBattleKind,registerBattleYield } from './battle/session.ts';
import { isAsleep } from './npc-schedule.ts';
import { isEscorted } from './escort.ts';
import { dutyOf } from './social.ts';
import { hashSeed,worldSeedOf } from './store.ts';
export const VISITOR_ACTIVITIES=VISITOR_ACTIVITY_CONFIGS;
const object=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
export function visitorConfig(id:string):VisitorActivityConfig|undefined{return VISITOR_ACTIVITIES.find(c=>c.id===id);}
export function visitorAt(loc:string):VisitorActivityConfig|undefined{return VISITOR_ACTIVITIES.find(c=>c.outer.id===loc||c.ring.id===loc);}
export function visitorLedgerOf(p:Player,c:VisitorActivityConfig):VisitorLedger|null {
 const all=p.flags.visitorActivities;
 if(all===undefined)return emptyVisitorLedger(c);
 if(!object(all))return null;
 return Object.hasOwn(all,c.id)?parseVisitorLedger(all[c.id],c,p.id):emptyVisitorLedger(c);
}
export function storeVisitorLedger(p:Player,c:VisitorActivityConfig,ledger:VisitorLedger):void {
 const old=p.flags.visitorActivities;
 if(old!==undefined&&!object(old))throw Error('invalid_visitor_accounts');
 p.flags.visitorActivities={...(old??{}),[c.id]:ledger};
}
export function visitorContext(s:GameState,c:VisitorActivityConfig,ledger:VisitorLedger){
 const n=s.world.npc[c.attendant.id];
 return {npcId:c.attendant.id,npcLoc:n?.loc??'',npcAvailable:!!n&&!n.departed&&!isAsleep(s.world,c.attendant.id)&&!isEscorted(s.world,c.attendant.id)&&dutyOf(s.world,c.attendant.id).busy<2,
  playerAvailable:!s.player.flags.journey&&!s.player.flags.secretRealm?.run,
  seed:hashSeed(worldSeedOf(s.world),c.id,s.player.id,ledger.sequence+1,s.world.tick)};
}
registerBattleYield(VISITOR_BATTLE_KIND,(s,r)=>{
 const c=visitorConfig(String(r.meta.activityId??''));if(!c)return false;
 const ledger=visitorLedgerOf(s.player,c);return !!ledger&&visitorWithdrawRefusal(r,s.player,c,ledger,r.id,r.state.round)===undefined;
});
registerBattleKind(VISITOR_BATTLE_KIND,(s,events,r,end)=>{
 const c=visitorConfig(String(r.meta.activityId??''));if(!c)throw Error('unknown_visitor_activity');
 const ledger=visitorLedgerOf(s.player,c);
 const result=planVisitorFinish(r,s.player,c,ledger,end==='player_fled'&&!r.state.ended?'withdrawn':end,s.now??r.lastAt);
 if(!result.ok)throw Error('visitor_settlement_'+result.reason);
 storeVisitorLedger(s.player,c,result.nextLedger);
 s.player.loc=result.location;s.player.visited[result.location]=1;
 events.push(result.event);
});
export function visitorInfo(c:VisitorActivityConfig):string {
 return c.title+'：非致死，最多10回合；丹药和符箓不能使用。入场不收灵石，不发修为、掉落或贡献。结束恢复到开场前气血与灵力，认输立即返回外院。推荐炼气后期或筑基初期再来挑战。试剑不授宗籍、内门或师承。';
}
