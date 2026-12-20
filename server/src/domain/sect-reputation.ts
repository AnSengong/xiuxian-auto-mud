/** Rule-owned institution credit, independent of NPC RelationVec. No IO or AI. */
import type {Player,WorldState,GameEvent,GameState,Action} from './types.ts';
import {accountOf,writableAccount,selectedSectId} from './sect-account.ts';
import {isSectMember} from './sect-membership.ts';
import {couplingRecordFor,couplingWritable,parseChapterCoupling,type ChapterCouplingRecord} from './chapter-coupling-record.ts';
import {chapterCouplingEnabled} from './chapter3-personal-facts.ts';
import {REPUTATION_RULES as R,GUIYUAN_POLICY,type ReputationMilestone} from './data/chapter-coupling.ts';
import {shopLimitWindow,quoteSectShopLimit,proposeSectShopPurchase,encodeShopPurchaseProof,shopLimitReasonText} from './sect-shop-limit.ts';
import {chapter5Book} from './chapter5-state.ts';
import {contributionBalances,beginContributionAction,spend} from './sect-contribution.ts';
import {npcDefOf} from './npc-registry.ts';
import {sectConfig} from './data/sects.ts';
import {isAsleep} from './npc-schedule.ts';
import {itemCount,addItem} from './store.ts';
export function sectReputation(p:Player,sid=selectedSectId(p)):number|undefined {
 const a=accountOf(p,sid),d=Object.getOwnPropertyDescriptor(a,'reputation');
 if(!d)return 0;
 return 'value' in d&&Number.isSafeInteger(d.value)&&d.value>=0&&d.value<=R.maximum?d.value:undefined;
}
function record(p:Player):ChapterCouplingRecord|undefined {
 return couplingWritable(p)?couplingRecordFor(p)??{version:1,ownerId:p.id,worldId:'shared',revision:0,facts:{},claims:{}}:undefined;
}
function save(p:Player,r:ChapterCouplingRecord){const checked=parseChapterCoupling(r);if(!checked)throw Error('reputation_receipt_invalid');p.flags.chapterCoupling=checked;}
/** Freeze new chapter admission only. Missing old receipts never get fabricated on later settlement. */
export function recordReputationStart(p:Player,w:WorldState,chapter:'chapter4'|'chapter5',eventId:number):boolean {
 if(!chapterCouplingEnabled()||!Number.isSafeInteger(eventId)||eventId<1||!Number.isSafeInteger(w.tick)||w.tick<0)return false;
 const r=record(p);if(!r||r.claims.reputation?.starts?.[chapter])return false;
 const meta=r.claims.reputation??={version:1,accounts:{}};meta.starts??={};
 meta.starts[chapter]={sectId:isSectMember(p)?selectedSectId(p):null,sourceEventId:eventId,tick:w.tick};save(p,r);return true;
}
/** Called only after an original producer committed a new source in the enclosing world transaction. */
export function grantSectReputation(p:Player,w:WorldState,key:ReputationMilestone,eventId:number,source:readonly (string|number)[],sid=selectedSectId(p)):GameEvent|undefined {
 if(!chapterCouplingEnabled()||!isSectMember(p)||selectedSectId(p)!==sid||!Number.isSafeInteger(eventId)||eventId<1||!Number.isSafeInteger(w.tick)||w.tick<0)return;
 const before=sectReputation(p,sid),r=record(p);if(before===undefined||!r)return;
 const meta=r.claims.reputation??={version:1,accounts:{}},group=key.startsWith('chapter5_')?'chapter5':key==='chapter4'||key==='caravan'?key:undefined;
 if(meta.accounts[sid]?.[key]||group&&Object.values(meta.accounts).some(a=>Object.keys(a).some(k=>group==='chapter5'?k.startsWith('chapter5_'):k===group)))return;
 if(group==='chapter4'||group==='chapter5'){
  const start=meta.starts?.[group];if(!start||start.sectId!==sid||start.tick>w.tick)return;
 }
 if(!meta.accounts[sid]&&Object.keys(meta.accounts).length>=32)return;
 const after=Math.min(R.maximum,before+R.sources[key]);
 (meta.accounts[sid]??={})[key]={sourceEventId:eventId,sourceKey:JSON.stringify(['shared',p.id,key,...source]),tick:w.tick,before,after};
 const checked=parseChapterCoupling(r);if(!checked)throw Error('reputation_source_invalid');
 writableAccount(p,sid).reputation=after;p.flags.chapterCoupling=checked;
 return {t:'good',actor:p.id,loc:p.loc,audience:'self',memo:true,text:after>before?`${sectConfig(sid)!.name}声望+${after-before}，当前${after}。`:'本宗声望已达当前上限；这次里程碑已记，不会重复入账。'};
}
export function reputationPanel(p:Player):{current:string;next:string}|undefined {
 if(!chapterCouplingEnabled()||!isSectMember(p))return;
 const n=sectReputation(p);if(n===undefined||!couplingWritable(p))return {current:'本宗声望待核实',next:'声望记录暂不可用；原宗门服务照常办理。'};
 return {current:'本宗声望 '+n,next:n<R.letterThreshold?'下一档10：南路信函由12降为8可用贡献。':n<R.exchangeThreshold?
 '下一档20：完成第五章后，30贡献兑换归元露，每3个北京现实日1份。':'已解锁：南路信函8贡献；完成第五章后，30贡献兑换归元露，每3个北京现实日1份。'};
}
export function reputationLetterQuote(p:Player):{value:number;cost:number}|undefined {
 const value=sectReputation(p);return chapterCouplingEnabled()&&value!==undefined&&couplingWritable(p)&&isSectMember(p)?{value,cost:value>=R.letterThreshold?R.letterCost:12}:undefined;
}
/** Same existing calendar/purchase planner, a separate one-SKU policy and private receipt. Old ten pills untouched. */
export function guiyuanQuote(s:GameState){
 const p=s.player,c=sectConfig(selectedSectId(p)),b=chapter5Book(p),n=sectReputation(p),r=couplingRecordFor(p),raw=r?.claims.guiyuan_exchange?.[selectedSectId(p)];
 const why=!chapterCouplingEnabled()?'此项补给暂未开放。':!c||!isSectMember(p)?'须在本宗丹房办理。':!couplingWritable(p)||n===undefined?'声望记录暂不可用，未扣贡献。':n<R.exchangeThreshold?'本宗声望须达到20。':!b||b.sealed||b.stage!=='resolved'?'须先完成本人的第五章结案。':
 p.loc!==c.departments.pills?'先到本宗丹房当面兑换。':!npcDefOf(s.world,c.roles.pillVendor)||s.world.npc[c.roles.pillVendor]?.loc!==p.loc||s.world.npc[c.roles.pillVendor]?.departed||isAsleep(s.world,c.roles.pillVendor)?'丹房管事当前无法办理，请白日当面再来。':
 p.hp<=0||p.flags.journey||p.flags.battle||p.flags.encounter||p.flags.secretRealm?.run?'请先结束眼前的战斗或行程。':raw?.last&&Number(s.now)<raw.last.atMs?'时间记录尚未恢复，请稍后重试。':'';
 const ctx={playerId:p.id,sectId:c?.id??'',sku:'guiyuan_lu',nowMs:s.now??Number.NaN,effectiveFromWindow:0};
 const quote=quoteSectShopLimit(raw,ctx,GUIYUAN_POLICY);
 const reason=why||(!quote.ok?shopLimitReasonText(quote.reason):quote.remaining===0?'本周期已兑换归元露；每3个北京现实日1份。':(contributionBalances(p)?.available??-1)<R.exchangeCost?'可用贡献不足30。':'');
 return {reason,quote,ctx,raw,proof:quote.ok?encodeShopPurchaseProof(quote.proof):undefined,resetAtMs:shopLimitWindow(s.now??Number.NaN)?.resetAtMs};
}
export function exchangeReputationGuiyuan(s:GameState,events:GameEvent[],a:Action):void {
 const p=s.player,q=guiyuanQuote(s),reject=(text:string)=>events.push({t:'sys',text,actor:p.id,loc:p.loc,audience:'self'}),c=sectConfig(selectedSectId(p));
 if(a.id!==c?.roles.pillVendor){reject('请到本宗丹房，由本宗管事当面办理。');return;}
 if(q.reason){reject(q.reason);return;}
 const plan=proposeSectShopPurchase(q.raw,q.ctx,a.text,R.exchangeCost,GUIYUAN_POLICY);
 if(plan.kind!=='candidate'){reject(plan.kind==='replay'?'这笔归元露已兑换，未重复扣款或发药。':shopLimitReasonText(plan.reason));return;}
 const count=itemCount(p,'归元露');if(!Number.isSafeInteger(count)||count<0||!Number.isSafeInteger(count+1)){reject('行囊数量无法接收，未扣贡献。');return;}
 const r=record(p)!;r.claims.guiyuan_exchange={...r.claims.guiyuan_exchange,[c!.id]:plan.next};const checked=parseChapterCoupling(r);if(!checked){reject('兑换记录暂不可用，未扣贡献。');return;}
 const paid=spend(beginContributionAction(p,events),'sect_exchange',R.exchangeCost,'coupling_guiyuan');if(!paid.ok){reject('贡献账暂不能结算，未扣贡献。');return;}
 addItem(p,'归元露',1);p.flags.chapterCoupling=checked;
 events.push({t:'good',actor:p.id,loc:p.loc,audience:'self',memo:true,text:'已用30可用贡献兑换归元露×1；本周期额度已核销，累计贡献不减少。'});
}
