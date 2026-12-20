import type {Player,WorldState,GameState,GameEvent} from './types.ts';
import type {Chapter4View,Chapter4RouteView,Chapter4Control} from '../shared/chapter4-view.ts';
import {parseChapter4Record,chapter4Enabled,chapter4StageRefusal,chapter4TalkView,chapter4RevisitLine,chapter4SearchRefusal} from './chapter4-investigation.ts';
import {chapter4CombatTalkView,chapter4ChallengeQuick,chapter4CombatRevisit} from './chapter4-challenge.ts';
import {chapter4DiplomacyTalkView,chapter4DiplomacyRevisit,diplomacyQuote} from './chapter4-diplomacy.ts';
import {CHAPTER4_INVESTIGATION as I,CHAPTER4_STEPS,CHAPTER4_REMEDY} from './data/chapter4-investigation.ts';
import {CHAPTER4_CHALLENGE as C} from './data/chapter4-challenge.ts';
import {CHAPTER4_DIPLOMACY as D} from './data/chapter4-diplomacy.ts';
import {realmExpansionOpen} from './data/realm-expansion.ts';
import {isSectMember} from './sect-membership.ts';
import {selectedSectId} from './sect-account.ts';
import {sectConfig} from './data/sects.ts';
import {LOCATIONS} from './world-data.ts';
import {visitedRoute} from './travel.ts';
import {itemCount} from './store.ts';
import {npcDefOf} from './npc-registry.ts';

const titles={investigation:'调查 · 查明经手人',combat:'战斗 · 夺回封材',negotiation:'交涉 · 按约赎回'};
const names={investigation:'调查',combat:'战斗',negotiation:'交涉'};
function busy(p:Player){return p.hp<=0||p.flags.battle||p.flags.journey||p.flags.encounter||p.flags.secretRealm?.run?'先结束眼前的战斗或行程，再办理南去案卷。':'';}
function revisit(p:Player,w:WorldState,route:Chapter4RouteView['id'],id:string):string|null{
 const b=parseChapter4Record(p.flags.chapter4);if(!b||b.sealed||b.ownerId!==p.id)return null;
 let line=route==='investigation'&&b.revision===5?chapter4RevisitLine(w,p,id,'南去回访'):route==='combat'&&b.combat?.stage==='won'?chapter4CombatRevisit(w,p,id,'南去回访'):route==='negotiation'&&b.negotiation?.stage==='settled'?chapter4DiplomacyRevisit(w,p,id,'南去回访'):null;
 if(line&&route!=='investigation'&&b.revision===5)line+=' 此外，你已通过调查查明了杜行简的转运经手人身份；这份旁证也留在你的案卷里。';
 return line;
}
/** Explicit route topics prevent a pending route from hiding another route's completed revisit. */
export function handleChapter4Revisit(s:GameState,events:GameEvent[],id:string,name?:string):boolean|undefined{
 if(!name?.startsWith('chapter4:revisit:'))return;
 const route=name.slice('chapter4:revisit:'.length),valid=route==='investigation'||route==='combat'||route==='negotiation';
 const line=valid&&!busy(s.player)?revisit(s.player,s.world,route,id):null;
 if(!line){events.push({t:'sys',text:'请在对应经办人面前，回访本人已经办妥的解法；案卷与奖励不会改变。',actor:s.player.id,loc:s.player.loc,audience:'self',chapterScene:true});return false;}
 events.push({t:'say',text:line,actor:s.player.id,loc:s.player.loc,npcId:id,speaker:npcDefOf(s.world,id)?.name,audience:'self',chapterScene:true,dialogueFinal:true});return true;
}
/** Pure owner-only projection, including recovery guidance when a different route is underway. */
export function chapter4View(p:Player,w:WorldState,partyBusy=false):Chapter4View|undefined{
 const b=parseChapter4Record(p.flags.chapter4),base:Chapter4View={title:'南去 · 封材追索',notice:'三种解法可各自完成，也可中途改走另一条；整章奖励只领一次。',reward:'整章奖励：80下品灵石，首次完成时结清。',unavailable:false,routes:[]};
 if(b?.sealed||b&&b.ownerId!==p.id)return{...base,notice:'案卷暂时无法核实，保留原记录供核查，不扣费、不补奖。',reward:'',unavailable:true};
 if(!b&&(chapter4StageRefusal(p)||!chapter4Enabled()||!realmExpansionOpen()))return;
 if(b?.reward)base.reward='整章奖励80下品已由'+names[b.reward.path]+'结清；其他路线保留各自结果，不再重复发奖。';
 if(!chapter4Enabled()||!realmExpansionOpen())base.notice+=' 新追索暂歇，已有案卷仍可继续或回访。';
 const locked=partyBusy?'请先结束或退出同行试炼。':busy(p)||chapter4StageRefusal(p);
 const rows=[...chapter4TalkView(p,w),...chapter4CombatTalkView(p,w),...chapter4DiplomacyTalkView(p,w)];
 const c=isSectMember(p)?sectConfig(selectedSectId(p)):undefined;
 for(const id of ['investigation','combat','negotiation'] as const){
  const done=id==='investigation'?b?.revision===5:id==='combat'?b?.combat?.stage==='won':b?.negotiation?.stage==='settled';
  const started=id==='investigation'?!!b?.revision:id==='combat'?!!b?.combat:!!b?.negotiation;
  let destination:string|undefined=I.intel.locationId,next='',cost='',result='',npc:string=I.intel.npcId;
  if(id==='investigation'){
   const step=CHAPTER4_STEPS[b?.revision??0];cost='情报费至多20下品，核账12下品、证人8下品；每日最多两次调查。';
   result=done?'已查明杜行简为南路封材转运经手人，残样已随卷封存。':'查账、细搜残样、核实证人，逐项查清身份。';
   destination=step==='ledger'?I.broker.locationId:step==='sample'?I.sampleLocation:step==='witness'?I.clinic.locationId:I.intel.locationId;
   next=done?'回访闻桥，核对已查明的身份与旁证。':CHAPTER4_REMEDY[step!];
  }else if(id==='combat'){
   cost='情报费至多20下品；每次出手消耗潮息散×1，战后伤势保留。';
   result=done?'已夺回封材；交手时经手人脱身，未取得身份旁证。':'独自挑战藏货处守卫，夺回原匣；败退后可疗伤再战。';
   destination=done?C.clinic.locationId:started?C.locationId:C.intel.locationId;npc=C.clinic.npcId;
   next=done?'回访苏荫，核对夺回封材后的伤势。':b?.combat?.stage==='active'?'在战斗面板继续当前战斗。':started?'到潮纹芦滩挑战守卫；缺潮息散可在渡口药庐购买，败退先疗伤再试。':'先与照夜渡口的闻桥接下夺回封材的线索。';
  }else{
   const n=b?.negotiation,q=diplomacyQuote(w);cost='情报费至多20下品；本宗信函12可用贡献；当前赎回需潮纹砂×'+q.need+'。';
   result=done?'封材已按约退还，陆衡对你的信任增加；交涉仅取得身份担保。':'以本宗信函和实际物资赎回封材，保留商路往来。';
   destination=done||n?.stage==='certified'?D.broker.locationId:n?.stage==='started'?c?.departments.office:D.intel.locationId;npc=D.broker.npcId;
   next=done?'回访陆衡，核对退货与信任变化。':n?.stage==='started'?(c?'到'+c.name+'事务堂开信函；可用贡献不足可做本宗任务或上交材料。':'先取得本宗身份，再开具信函；也可直接推进调查或战斗。'):n?.stage==='certified'?'携本人信函和潮纹砂到照夜货棚核价；缺砂可到潮纹芦滩细搜。':'先与照夜渡口的闻桥商议赎回封材。';
  }
  const r:Chapter4RouteView={id,title:titles[id],status:done?'已完成':started?'进行中':'未接',cost,result,next,destination:destination?LOCATIONS[destination]?.name:undefined,controls:[]};
  if(done){const line=revisit(p,w,id,npc);if(line)r.controls.push({key:id+':revisit',label:'回访'+names[id]+'结果',enabled:!locked,reason:locked||undefined,action:{type:'talk',id:npc,name:'chapter4:revisit:'+id}});}
  else{
   for(const row of rows.filter(row=>row.line==='南去·'+names[id]))r.controls.push({key:id+':'+row.name,label:row.label,enabled:row.canTalk&&!locked,reason:locked||row.reason||undefined,confirm:row.costLabel+'。'+row.detail,action:{type:'talk',id:row.npcId,name:row.name}});
   if(id==='investigation'&&b?.revision===2&&p.loc===I.sampleLocation){const reason=locked||chapter4SearchRefusal(p,w);r.controls.push({key:id+':sample',label:'细搜封材残样',enabled:!reason,reason:reason||undefined,action:{type:'search'}});}
   if(id==='combat'){const q=chapter4ChallengeQuick(p);if(q){const reason=locked||(itemCount(p,C.supply)<C.supplyCount?'先到渡口药庐准备潮息散×1。':'');r.controls.push({key:id+':challenge',label:q.label,enabled:!reason,reason:reason||undefined,confirm:q.hint+'；确认后进入真实战斗。',action:q.action});}}
  }
  if(destination&&destination!==p.loc&&visitedRoute(p,destination))r.controls.push({key:id+':travel',label:'赶往'+LOCATIONS[destination]!.name,enabled:!locked,reason:locked||undefined,action:{type:'travel',id:destination}});
  base.routes.push(r);
 }
 return base;
}
