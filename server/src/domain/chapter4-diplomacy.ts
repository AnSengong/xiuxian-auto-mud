import type {GameState,GameEvent,Player,WorldState} from './types.ts';
import {CHAPTER4_DIPLOMACY as D,type DiplomacyQuote} from './data/chapter4-diplomacy.ts';
import {CHAPTER4_INVESTIGATION as I} from './data/chapter4-investigation.ts';
import {parseChapter4Record,chapter4BookForStart,chapter4Facts,chapter4Enabled,chapter4StageRefusal,planChapter4RewardOnce,type Chapter4Record,type Chapter4TalkRow} from './chapter4-investigation.ts';
import {realmExpansionOpen} from './data/realm-expansion.ts';
import {isSectMember} from './sect-membership.ts';
import {selectedSectId} from './sect-account.ts';
import {sectConfig} from './data/sects.ts';
import {beginContributionAction,contributionBalances,spend} from './sect-contribution.ts';
import {canChangeStones,changeStones} from './stone-wallet.ts';
import {itemCount,removeItem} from './store.ts';
import {aftermathOf} from './world-incident/consequences.ts';
import {isAsleep} from './npc-schedule.ts';
import {npcDefOf} from './npc-registry.ts';
import {chapter3PersonalStoryFact} from './chapter3-personal-facts.ts';
import {reputationLetterQuote} from './sect-reputation.ts';
const letterQuote=(p:Player)=>chapter4Enabled()?reputationLetterQuote(p):undefined;
function caravanEcho(w:WorldState,p:Player):string{return chapter4Enabled()&&chapter3PersonalStoryFact(w,p,'caravan_aid')?'你提起早年在云集商道替车队搭手或引路的旧事。陆衡点头：“肯把活做完的人，我愿意多听一句。信函和货账仍得逐项核。”':'';}

const book=(p:Player)=>parseChapter4Record(p.flags.chapter4);
function say(events:GameEvent[],p:Player,w:WorldState,id:string,text:string){events.push({t:'say',text,actor:p.id,loc:p.loc,audience:'self',npcId:id,speaker:npcDefOf(w,id)?.name,chapterScene:true,dialogueFinal:true});}
function at(p:Player,w:WorldState,id:string,loc:string):string{return p.loc!==loc||w.npc[id]?.loc!==p.loc||w.npc[id]?.departed||!npcDefOf(w,id)?'请到对应经办人面前办理，不能远程代办。':isAsleep(w,id)?'经办人已经歇下，请白日再来。':'';}
function basic(p:Player,w:WorldState):string{
 const b=book(p);return b?.sealed||b&&b.ownerId!==p.id?'南去案卷无法核实，保留原记录，不扣费或补发奖励。':chapter4StageRefusal(p)||(!Number.isSafeInteger(w.day)||w.day<0||b?.negotiation&&w.day<b.negotiation.startedDay?'交涉日期无法核实。':'')||(p.hp<=0||p.flags.battle||p.flags.journey||p.flags.encounter||p.flags.secretRealm?.run?'请先结束眼前的战斗或行程。':'');
}
export function diplomacyQuote(w:WorldState):{code:DiplomacyQuote;need:number;text:string}{
 const a=aftermathOf(w),code:DiplomacyQuote=a?.outcome==='success'?'victory':a?.recovering?'repaired':'ordinary';
 return{code,need:code==='ordinary'?D.normalNeed:D.recoveredNeed,text:code==='victory'?'妖潮已退，按商路平稳价':code==='repaired'?'泽岸已开始恢复，按善后协商价':'按眼下常规赎回价'};
}
export function chapter4DiplomacyPending(p:Player):boolean{const b=book(p);return !!b&&!b.sealed&&b.ownerId===p.id&&!!b.negotiation&&b.negotiation.stage!=='settled';}
export function chapter4DiplomacySearchPending(p:Player):boolean{return chapter4DiplomacyPending(p)&&p.loc===D.sourceLoc&&itemCount(p,D.material)<D.normalNeed;}
function proofReason(p:Player,w:WorldState,id:string):string{
 const c=isSectMember(p)?sectConfig(selectedSectId(p)):undefined;
 if(!c)return '须先取得本宗弟子身份，再到本宗事务堂开具信函；也可选择其他追索解法。';
 const cost=letterQuote(p)?.cost??D.proofContribution;
 return id!==c.roles.officer?'这封信须由本宗事务执事具名，不能借用别宗身份。':at(p,w,id,c.departments.office)||((contributionBalances(p)?.available??-1)<cost?'可用贡献不足'+cost+'；可先做本宗任务或上交材料，累计贡献不会扣除。':'');
}
function deliveryReason(p:Player,w:WorldState,id:string):string{
 const n=book(p)?.negotiation,proof=n?.proof;
 return !proof?'须先回本宗事务堂开具交涉信函。':!isSectMember(p)||selectedSectId(p)!==proof.sectId?'当前宗门与具名信函不符，不能跨宗转用；请恢复原宗身份后继续。':id!==D.broker.npcId?'交付须由照夜货棚的经办人核验。':at(p,w,id,D.broker.locationId)||
 (itemCount(p,D.material)<diplomacyQuote(w).need?'物资不足，需'+D.material+'×'+diplomacyQuote(w).need+'；可到潮纹芦滩细搜或除害取得，再来核价。':'');
}
export function chapter4DiplomacyTalkView(p:Player,w:WorldState):Chapter4TalkRow[]{
 if(chapter4StageRefusal(p))return[];const b=book(p),n=b?.negotiation;if(b?.sealed||b&&b.ownerId!==p.id||n?.stage==='settled')return[];
 let npcId:string,name:string,label:string,costLabel:string,detail:string,reason:string;
 if(!n){
  npcId=D.intel.npcId;if(p.loc!==D.intel.locationId||w.npc[npcId]?.loc!==p.loc||w.npc[npcId]?.departed)return[];
  const origin=b??chapter4BookForStart(w,p),cost=b?0:origin.leadSource==='paid'?I.entryLow:0;
  name='chapter4:diplomacy:start:'+(b?.revision??0);label='南去：商议赎回封材';costLabel=cost?cost+'下品情报费':'已有本人线索，不再收费';detail=D.entry;
  reason=basic(p,w)||at(p,w,npcId,D.intel.locationId)||(!b&&(!chapter4Enabled()||!realmExpansionOpen())?'南去追索暂未开放。':'')||(!canChangeStones(p,{low:-cost})?'情报费不足。':'');
 }else if(n.stage==='started'){
  const c=isSectMember(p)?sectConfig(selectedSectId(p)):undefined;if(!c||p.loc!==c.departments.office)return[];npcId=c.roles.officer;
  const q=letterQuote(p);
  name='chapter4:diplomacy:proof:'+n.sequence+(q?':r1:'+q.value+':'+q.cost:'');label=q?.cost===8?'南去：动用本宗声望开具信函':'南去：兑换本宗交涉信函';costLabel=(q?.cost??D.proofContribution)+'可用贡献';detail='信函具名本宗，仅供本人此次赎回。扣可用贡献，累计贡献保留；别宗不能代开。'+(q?' 本宗声望'+q.value+'；达到10时，信函由12降为8贡献，声望不扣。':'');reason=basic(p,w)||proofReason(p,w,npcId);
 }else{
  npcId=D.broker.npcId;if(p.loc!==D.broker.locationId||w.npc[npcId]?.loc!==p.loc||w.npc[npcId]?.departed)return[];const q=diplomacyQuote(w),reward=planChapter4RewardOnce(p.id,b!.reward,'negotiation');
  name='chapter4:diplomacy:deliver:'+n.sequence+':'+q.code;label='南去：按约赎回封材';costLabel=D.material+'×'+q.need;detail=q.text+'。信函与物资核对后退还封材，仅部分了解经手人；整章奖励只发一次。';reason=basic(p,w)||deliveryReason(p,w,npcId)||(!reward||!canChangeStones(p,{low:reward.deltaLow})?'灵石余额无法接收奖励，未收物资。':'');
 }
 return[{npcId,name,label,line:'南去·交涉',submission:!!n,canTalk:!reason,reason,costLabel,detail:detail+(npcId===D.broker.npcId&&!reason?caravanEcho(w,p):'')}];
}
export function handleChapter4DiplomacyTalk(s:GameState,events:GameEvent[],id:string,name?:string):boolean|undefined{
 if(!name?.startsWith('chapter4:diplomacy:'))return;
 const p=s.player,w=s.world,b=book(p),n=b?.negotiation,fail=(text:string):false=>{events.push({t:'sys',text,actor:p.id,loc:p.loc,audience:'self',chapterScene:true});return false;};
 const quote=/^(chapter4:diplomacy:proof:(?:0|[1-9]\d?)):r1:(0|[1-9]\d?|100):(8|12)$/.exec(name);
 const m=/^chapter4:diplomacy:(start|proof|deliver):(0|[1-9]\d?)(?::(ordinary|repaired|victory))?$/.exec(quote?.[1]??name);
 if(!m||(m[1]==='deliver'?!m[3]:!!m[3]))return fail('交涉凭据无法核实，请刷新当前选项。');
 const why=basic(p,w);if(why)return fail(why);
 if(m[1]==='start'){
  if(id!==D.intel.npcId)return fail('请到当前线索对应的经办人面前接洽。');if(n||Number(m[2])!==(b?.revision??0))return fail('这条来由已经记下或请求已过期，请按现有案卷继续。');
  const why=at(p,w,id,D.intel.locationId)||(!b&&(!chapter4Enabled()||!realmExpansionOpen())?'南去追索暂未开放，已接线索仍可继续。':'');if(why)return fail(why);
  const original=b??chapter4BookForStart(w,p),cost=b?0:original.leadSource==='paid'?I.entryLow:0;
  const next:Chapter4Record={...original,version:3,negotiation:{sequence:1,stage:'started',leadFirst:!b,startedDay:w.day,entryLow:cost,proof:null,payment:null}};next.facts=chapter4Facts(next.revision,next.originSectId,next.combat,next.negotiation);
  const parsed=parseChapter4Record(next);if(!parsed||parsed.sealed||!canChangeStones(p,{low:-cost})||cost&&!changeStones(p,{low:-cost}))return fail('情报费或案卷暂不能结算，未接下交涉。');p.flags.chapter4=parsed;say(events,p,w,id,D.entry);return true;
 }
 if(!b||!n||Number(m[2])!==n.sequence||m[1]==='proof'&&n.stage!=='started'||m[1]==='deliver'&&n.stage!=='certified')return fail('这一步尚未轮到、已经办妥或请求已过期；不会重复扣费。');
 if(m[1]==='proof'){
  const why=proofReason(p,w,id);if(why)return fail(why);const q=letterQuote(p),cost=q?.cost??D.proofContribution;
  if(quote? !q||Number(quote[2])!==q.value||Number(quote[3])!==cost:cost!==D.proofContribution)return fail('本宗声望或信函报价已变化，请刷新后确认；本次未扣贡献。');
  const sid=selectedSectId(p),next:Chapter4Record={...b,version:q?4:b.version,negotiation:{...n,sequence:2,stage:'certified',proof:{sectId:sid,day:w.day,contribution:cost,...(q?{reputation:{policy:'sect_reputation_v1' as const,value:q.value}}:{})}}};
  const parsed=parseChapter4Record(next);if(!parsed||parsed.sealed)return fail('信函记录无法核实，未扣贡献。');
  const paid=spend(beginContributionAction(p,events),'sect_exchange',cost,'chapter4_diplomacy_proof:'+p.id);if(!paid.ok)return fail('贡献账无法结算，尚未开具信函。');
  p.flags.chapter4=parsed;say(events,p,w,id,sectConfig(sid)!.name+'为你开具了一封交涉信函。请带潮纹砂去照夜货棚找陆衡核价；信函仅供本人此次交涉使用。');return true;
 }
 const q=diplomacyQuote(w);if(m[3]!==q.code)return fail('泽岸局势与报价已经变化，请刷新后核对物资数目；本次未收物资。');
 const deliveryWhy=deliveryReason(p,w,id);if(deliveryWhy)return fail(deliveryWhy);const reward=planChapter4RewardOnce(p.id,b.reward,'negotiation');if(!reward||!canChangeStones(p,{low:reward.deltaLow}))return fail('余额无法接收结算，未收物资。');
 const next:Chapter4Record={...b,negotiation:{...n,sequence:3,stage:'settled',payment:{quote:q.code,item:D.material,count:q.need,day:w.day}},reward:reward.receipt};next.facts=chapter4Facts(next.revision,next.originSectId,next.combat,next.negotiation);
 const parsed=parseChapter4Record(next);if(!parsed||parsed.sealed)return fail('退货记录无法核实，未收物资。');
 if(!removeItem(p,D.material,q.need)||reward.deltaLow&&!changeStones(p,{low:reward.deltaLow}))throw Error('chapter4_diplomacy_resource_changed');p.flags.chapter4=parsed;
 say(events,p,w,id,D.returned+caravanEcho(w,p)+(reward.deltaLow?'整章奖励80下品灵石已结清。':'整章奖励先前已结清，本次不再发放。'));
 events[events.length-1]!.relationNote={score:1,dims:{trust:2},what:'他按约交付赎回物资，办妥了南路退货。',layer:'episodic'};
 const c=sectConfig(n.proof!.sectId)!;events.push({t:'sys',text:c.name+'收到南路封材经交涉退还的回执，往来货账已核清。',audience:'scene',loc:c.departments.office,chapterScene:true,causeIndex:events.length-1});return true;
}
export function chapter4DiplomacyRevisit(w:WorldState,p:Player,id:string,text=''):string|null{
 if(text&&!/南去|南路|封材|交涉|信函|回访|旧账|线索|结案/.test(text))return null;
 const b=book(p),n=b?.negotiation;if(!b||b.sealed||b.ownerId!==p.id||!n)return null;
 const c=isSectMember(p)?sectConfig(selectedSectId(p)):undefined,loc=id===D.intel.npcId?D.intel.locationId:id===D.broker.npcId?D.broker.locationId:c?.roles.officer===id?c.departments.office:undefined;
 if(!loc||at(p,w,id,loc))return null;
 if(n.stage==='settled')return id===D.broker.npcId?caravanEcho(w,p)+'陆衡翻出退货回执：“你的信函和物资都核过了，南路封材已按约退还。你守约办事，我也愿意多信你一分。至于经手人的姓名，交涉时没有查明，不能把担保当成证据。”':null;
 return n.stage==='started'?'先到本宗事务堂，用'+(letterQuote(p)?.cost??D.proofContribution)+'可用贡献开具本人信函；不足可先做本宗任务或上交材料。没有本宗身份，也可选择其他追索解法。':'带着具名信函去照夜货棚找陆衡，备'+D.material+'×'+diplomacyQuote(w).need+'；缺物资可到潮纹芦滩细搜取得。';
}
