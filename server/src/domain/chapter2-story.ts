import type { GameState, WorldState, Player } from './types.ts';
import type { StoryView } from '../shared/story-view.ts';
import { CHAPTER2_STORY_PACK } from './data/chapter2-story-pack.ts';
import type { StoryPack, StoryBindings, StoryContext, StoryEvent } from './story-pack.ts';
import { bridgeLedgerOf } from './story-bridge.ts';
import { storyConditionMet, storyEventPreview, planStoryChoice } from './story-pack.ts';
import { parseStoryRecord, type StoryRecord } from './story-record.ts';
import { sectConfig, SECTS, sectAtLocation, type SectRole, type SectDepartment, type SectConfig } from './data/sects.ts';
import { selectedSectId } from './sect-account.ts';
import { isSectMember } from './sect-membership.ts';
import { accountOf } from './sect-account.ts';
import { DEFAULT_SECT_ID } from './data/sects.ts';
import { npcDefOf, staticNpcDef } from './npc-registry.ts';
import { isAsleep } from './npc-schedule.ts';
import { LOCATIONS } from './world-data.ts';
import { STORY_SOURCES, storyFacts, storyRealmSources, storyRealmQualification, storyStage, storyParticipation } from './story-sources.ts';
import { storyCloseoutAuthority, storyCloseoutPublic, storyCloseoutActions } from './story-closeout.ts';
import { chapterCouplingEnabled } from './chapter3-personal-facts.ts';
import { MATERIAL_RECEIPT, RECEIPT_CHOICE } from './data/chapter-coupling.ts';
import { couplingRecordFor, couplingWritable, receiptEvidenceFor, receiptPending, prepareReceiptSource } from './chapter-coupling-record.ts';
import { itemCount, removeItem } from './store.ts';
const pack:StoryPack=CHAPTER2_STORY_PACK;

function resolve(c:SectConfig):StoryBindings|null {
 const profile=c.story;if(!profile||profile.packId!==pack.id||profile.packVersion!==pack.version)return null;
 const actorIds:Record<string,string>={},locationIds:Record<string,string>={};
 const host=(key:string)=>{
  const h=profile.hosts?.[key];
  if(!h||Object.values(SECTS).some(s=>s.id!==c.id&&Object.hasOwn(s.npcs,h.npcId))||
   (sectAtLocation(h.locationId)&&sectAtLocation(h.locationId)!.id!==c.id))return null;
  return h&&['sect','region'].includes(h.scope)&&(h.scope!=='sect'||h.sectId===c.id)&&staticNpcDef(h.npcId)&&Object.hasOwn(LOCATIONS,h.locationId)?h:null;
 };
 for(const [key,a]of Object.entries(profile.actors)){
  let ids:string[];
  if(a.kind==='role')ids=[c.roles[a.key as SectRole]];
  else if(a.kind==='peer')ids=(c.peers??[]).filter(p=>p.dutyGoal===a.key).map(p=>p.npcId);
  else if(a.kind==='cast')ids=(c.publicCast??[]).filter(p=>p.castKey===a.key).map(p=>p.npcId);
  else if(a.kind==='host'){const h=host(a.key);if(!h)return null;ids=[h.npcId];}
  else ids=[a.key];
  if(ids.length!==1||!ids[0]||(a.kind!=='host'&&!Object.hasOwn(c.npcs,ids[0]))||!Object.hasOwn(pack.actors,key))return null;
  actorIds[key]=ids[0];
 }
 for(const [key,department]of Object.entries(profile.locations)){
  const id=typeof department==='string'?c.departments[department as SectDepartment]:host(department.host)?.locationId;
  if(!id||(typeof department==='string'&&!Object.hasOwn(c.locations,id))||!Object.hasOwn(pack.places,key))return null;locationIds[key]=id;
 }
 // Capability is explicitly limited to reviewed public nodes, even if a copied profile adds later IDs.
 if(new Set(profile.events).size!==profile.events.length||profile.events.some(id=>{
  const e=pack.events.find(e=>e.id===id);return !e||!Object.hasOwn(STORY_SOURCES,id)||!actorIds[e.actor]||![e.place,...(e.alternatePlaces??[])].every(p=>locationIds[p])||e.choices.some(c=>(c.witnesses??[]).some(key=>!actorIds[key]));
 }))return null;
 return {sectId:c.id,actorIds,locationIds};
}
function setup(w:WorldState,p:Player){
 const cfg=sectConfig(selectedSectId(p));if(!cfg||!isSectMember(p))return null;
 const opening=accountOf(p,cfg.id).economy?.settlement?.stage===3 || (cfg.id===DEFAULT_SECT_ID&&(p.quests.ch2??0)>=3);
 if(!opening)return null;
 const b=resolve(cfg);if(!b)return null;
 const record=parseStoryRecord(p.flags.chapter2?.story);
 if(record&&(record.blocked||record.ownerId!==p.id))return null;
 const history=record?.accounts[cfg.id]?.history??{},authority=storyCloseoutAuthority(w,cfg);
 const known=storyFacts(pack,cfg.story!.events,history).filter(f=>!['han_accountability','maintenance_public','shared_resolution','south_hint'].includes(f)||
  (f==='han_accountability'?authority.disposition:authority.notice));
 const resolvedDay=w.seal?.sects[cfg.id]?.resolvedDay;
 const resolved=Number.isSafeInteger(resolvedDay)&&Number(resolvedDay)>0;
 const ctx:StoryContext={memberSectId:cfg.id,stage:2,realm:p.realm,loc:p.loc,phase:resolved?'resolved':authority.inquiry?'inquiry':'before',
  openingComplete:true,realmEvents:storyRealmQualification(p,cfg),sealResolved:resolved,participation:storyParticipation(w,p,cfg),
  blocked:p.hp<=0||!!(p.flags.battle||p.flags.journey||p.flags.encounter||p.flags.secretRealm?.run),
  knownFacts:known,knownBridges:Object.keys(bridgeLedgerOf(p).facts),history,presentActors:Object.values(b.actorIds).filter(id=>w.npc[id]?.loc===p.loc&&!!npcDefOf(w,id)),
  awakeActors:Object.values(b.actorIds).filter(id=>w.npc[id]?.loc===p.loc&&!isAsleep(w,id))};
 const maxStage=Math.max(1,...cfg.story!.events.map(id=>pack.events.find(e=>e.id===id)!.stage));
 ctx.stage=storyStage(pack,ctx,maxStage);
 return {cfg,b,ctx,record,authority,tick:w.tick};
}
function closingAllowed(id:string,s:NonNullable<ReturnType<typeof setup>>):boolean {
 if(id==='han_aftercare')return s.authority.disposition;
 if(id==='maintenance_notice'||id==='reader_return'||id==='rival_return')return s.authority.notice;
 if(id==='south_silhouette')return s.authority.notice&&Object.hasOwn(s.ctx.history,'maintenance_notice')&&Object.hasOwn(s.ctx.history,'han_aftercare');
 return true;
}
/** Resolve authored names/tokens using only owning-sect bindings. No raw template reaches H5. */
function prose(w:WorldState,c:SectConfig,b:StoryBindings,text:string):string|null {
 const actors:Record<string,string>={},places:Record<string,string>={};
 for(const [key,id]of Object.entries(b.actorIds)){const name=npcDefOf(w,id)?.name;if(name)actors[key]=name;}
 for(const [key,id]of Object.entries(b.locationIds))places[key]=LOCATIONS[id]?.name??c.locations[id]?.name??'';
 // The original script's proper names are author data, never business-level NPC IDs.
 for(const [key,a]of Object.entries(pack.actors))if(actors[key])text=text.replaceAll(a.name,actors[key]!);
 let missing=false;const result=text.replace(/\{([^}]+)\}/g,(_,token:string)=>{
  if(token==='sect')return c.name;const [kind,key,...extra]=token.split(':');
  const value=extra.length?undefined:kind==='actor'?actors[key!]:kind==='place'?places[key!]:undefined;
  if(!value){missing=true;return '';}return value;
 });return missing?null:result;
}
// EXP-02-B: scoped personal read reuses all original owner/sect/closeout authority gates.
export function chapter2PersonalStoryFact(w: WorldState,p: Player,factId: string): boolean {
 if(factId==='receipt_checked'){
  if(!chapterCouplingEnabled())return false;
  const s=setup(w,p);return !!s&&receiptChecked(p,s);
 }
 return ['south_hint','blue_shoes','supply_link'].includes(factId) && !!setup(w,p)?.ctx.knownFacts.includes(factId);
}
type Setup = NonNullable<ReturnType<typeof setup>>;
function receiptChecked(p:Player,s:Setup):boolean {
 const e=receiptEvidenceFor(p,s.cfg.id),a=s.record?.accounts[s.cfg.id]?.receiptEvidence;
 return !!e&&!!a&&Number.isSafeInteger(s.tick)&&e.committedTick<=s.tick&&e.actorId===s.b.actorIds.market
  &&s.cfg.story!.events.includes('mixed_cargo')&&(Object.keys(e) as (keyof typeof e)[]).every(k=>e[k]===a[k]);
}
function receiptPack():StoryPack {
 return {...pack,events:pack.events.map(e=>e.id==='mixed_cargo'?{...e,choices:[...e.choices,RECEIPT_CHOICE]}:e)};
}
function receiptChoices(w:WorldState,p:Player,s:Setup){
 if(!chapterCouplingEnabled()||!Number.isSafeInteger(w.tick)||w.tick<0||!couplingWritable(p)||receiptPending(p))return [];
 const done=Object.hasOwn(s.ctx.history,'mixed_cargo'),history={...s.ctx.history};delete history.mixed_cargo;
 const ctx={...s.ctx,history};
 if(!s.cfg.story!.events.includes('mixed_cargo')||!planStoryChoice(receiptPack(),s.b,ctx,'mixed_cargo',RECEIPT_CHOICE.id))return [];
 const checked=receiptChecked(p,s),existing=s.record?.accounts[s.cfg.id]?.receiptEvidence;
 // Divergent or incomplete ledgers are quarantined for this new feature, never repaired by consuming another item.
 if((!!receiptEvidenceFor(p,s.cfg.id)!==!!existing)||existing&&!checked)return [];
 const count=itemCount(p,MATERIAL_RECEIPT),revision=couplingRecordFor(p)?.revision??0;
 if(!Number.isSafeInteger(count)||count<0)return [];
 const archive=done&&checked;
 if(archive&&count===0)return [];
 const choice=archive?'archive_receipts':done?'file_receipt':RECEIPT_CHOICE.id;
 return [{id:choice,label:archive?`归并重复收据（销毁${count}张，无奖励，确认后提交）`:done?'补交灵性材料收据核档（消耗1张，不重发奖励）':RECEIPT_CHOICE.label,
  enabled:count>0,...(count===0?{reason:'需要灵性材料收据×1。'}:{}),
  action:{type:'story_choose' as const,id:'mixed_cargo',name:choice,text:`${pack.version}:${revision}:${archive?count:1}`}}];
}
/** Aggregate-only progress; the same completion guards used by the story UI. */
export function chapter2ProgressFacts(w:WorldState,p:Player):number[] {
 const s=setup(w,p);if(!s)return [];
 return pack.stages.filter(stage=>stage.id<=s.ctx.stage&&storyConditionMet(stage.complete,s.ctx)).map(stage=>stage.id);
}
export function chapter2StoryView(w:WorldState,p:Player):StoryView|null {
 const s=setup(w,p);if(!s)return null;const {cfg,b,ctx}=s;
 const progress=ctx.stage===9?(storyConditionMet(pack.stages[8].complete,ctx)?'九层亲历、本宗平息与本人出力已核实；责任处置与章末另行办理。':'九层核验须亲自走完；本宗平息与本人压封印或后续清剿回执分别核对。'):
  ctx.stage===8?(storyConditionMet(pack.stages[7].complete,ctx)?'两派分歧与食灵现象已核实；九层后继续核验自己的经历与出力。':'听清两派与食灵现象，未知本体和雇主不作结论。'):
  ctx.stage===7?'向韩照当面核对补救与坦白；个人选择不裁定宗门处罚。':
  ctx.stage===6?'核对材料领取、留样与灯光记录，分清补救痕迹和失败。':
  ctx.stage===5?(storyConditionMet(pack.stages[4].complete,ctx)?(storyRealmSources(p,cfg).includes(6)?'六层夜巡与维护旁证已核实，继续调查私下修补。':'维护旁证已核实，沿用六层旧档资格；不记作本次夜巡亲历。继续调查私下修补。'):'核实维护旁证，并完成本宗六层药园夜巡；旧档资格不记作亲历。'):
  ctx.stage===4?(storyConditionMet(pack.stages[3].complete,ctx)?'买卖联系与来人见闻已分别记下，买家身份仍未查明；后续维护调查尚待开放。':'去坊市核对买卖线索，记录能互相印证的联系。')+(!storyRealmSources(p,cfg).includes(3)?' 心关沿用旧档资格，不记作这次亲历。':''):
  ctx.stage===3?(storyConditionMet(pack.stages[2].complete,ctx)?(storyRealmSources(p,cfg).includes(3)?'封材用途与心关亲历均已核实；达到第四层后可继续坊市调查。':'封材用途已核实，沿用旧角色已越心关的资格；不记作这次亲历。达到第四层后可继续坊市调查。'):ctx.knownFacts.includes('supply_link')?'旧卷已核对封材用途；还需完成自己的三层心关经历。':'已核实两处异常，可以到藏经阁外间与沈青禾核对旧卷，并完成三层心关经历。'):
  storyConditionMet(pack.stages[1].complete,ctx)?'已核实两处不同的异常，记下这些线索，后续可继续核对旧账。':'入门后的日常：帮助同门，核实药园、灵矿与练功中的异常。';
 const view:StoryView={title:pack.title,progress:(prose(w,cfg,b,progress)??'')+(Object.keys(s.record?.accounts[cfg.id]?.investigations??{}).length?' 已留存个人秘境样本来处，仍须在固定入口核对；不据此推定秘密。':''),cards:[],visits:[],memories:[]};
 if(ctx.stage===10)view.progress=storyConditionMet(pack.stages[9].complete,ctx)?'第二章见闻已收束。责任仍在，维护告示继续执行；青布鞋与回信没有揭开身份。':
  '九层亲历、本宗平息与本人出力已核实。'+(!s.authority.disposition?'到执法堂提交旁证，核对查问与责任处置。':!s.authority.notice?'到宁守拙当值处请公开维护安排。':'核对维护告示，与韩照交谈，再到坊市查看回信。');
 view.closeout={public:storyCloseoutPublic(w,p),actions:storyCloseoutActions(w,p)};
 view.progress=prose(w,cfg,b,view.progress)??'';
 for(const id of cfg.story!.events){
  if(!closingAllowed(id,s))continue;
  const e:StoryEvent=pack.events.find(e=>e.id===id)!,npcId=b.actorIds[e.actor]!;
  const title=prose(w,cfg,b,e.title);if(title===null)continue;
  if(e.stage>ctx.stage||ctx.realm<pack.stages[e.stage-1]!.minRealm)continue;
  if(Object.hasOwn(ctx.history,id)){
   if(!ctx.blocked&&ctx.presentActors.includes(npcId)&&ctx.awakeActors.includes(npcId)){
    const chosen=e.choices.find(c=>c.id===ctx.history[id])!,text=prose(w,cfg,b,chosen.outcome[ctx.phase]);
    const echoes=e.echoes.filter(x=>ctx.history[x.event]===x.choice).slice(0,2).map(x=>prose(w,cfg,b,x.text)).filter((x):x is string=>x!==null);
    if(text!==null)view.memories.push({id,title,npcId,text:text+(id==='mixed_cargo'&&chapterCouplingEnabled()&&receiptChecked(p,s)?'\n你交来的灵性材料收据已留在账里；这份实物只核对货目，不证明买家身份。':''),echoes});
    if(id==='mixed_cargo'){
     const choices=receiptChoices(w,p,s);
     if(choices.length)view.cards.push({id:'mixed_cargo_receipt',title:'收据核档',npcId,text:'已经核对过的经历保留在原账里；补交实物或归并重复收据均不重发奖励。',echoes:[],choices});
    }
   }continue;
  }
  const v=storyEventPreview(pack,b,ctx,id);
  if(v){
   const text=prose(w,cfg,b,v.text);if(text===null)continue;
   view.cards.push({id,title,npcId,text,echoes:v.echoes.map(t=>prose(w,cfg,b,t)).filter((x):x is string=>x!==null),
    choices:v.choices.map(c=>({id:c.id,label:prose(w,cfg,b,c.label)??c.label,enabled:c.enabled,
     ...(c.reason?{reason:prose(w,cfg,b,c.reason)??c.reason}:{}),action:{type:'story_choose',id,name:c.id,text:String(pack.version)}}))});
   if(id==='mixed_cargo')view.cards[view.cards.length-1]!.choices.push(...receiptChoices(w,p,s));
  }else if(!ctx.blocked){
   const current=w.npc[npcId]?.loc,places=[e.place,...(e.alternatePlaces??[])].map(k=>b.locationIds[k]);
   if(current&&places.includes(current)&&!isAsleep(w,npcId)&&Object.hasOwn(p.visited,current)&&e.requires.every(c=>storyConditionMet(c,ctx))){
    const name=npcDefOf(w,npcId)?.name,locationName=LOCATIONS[current]?.name;if(name&&locationName)view.visits.push({id,title,npcId,npcName:name,locationId:current,locationName});
   }
  }
 }
 return view;
}
export function chooseChapter2Story(s:GameState,eventId:string,choiceId:string,version:string):string|null {
 if(eventId==='mixed_cargo'&&['submit_receipt','file_receipt','archive_receipts'].includes(choiceId))return chooseReceipt(s,choiceId,version);
 const ready=setup(s.world,s.player);if(!ready||version!==String(pack.version)||!ready.cfg.story!.events.includes(eventId))return null;
 if(!closingAllowed(eventId,ready))return null;
 const plan=planStoryChoice(pack,ready.b,ready.ctx,eventId,choiceId);if(!plan)return null;
 const text=prose(s.world,ready.cfg,ready.b,plan.text);if(text===null)return null;
 const record:StoryRecord=ready.record??{version:1,ownerId:s.player.id,accounts:{}};
 const history=record.accounts[ready.cfg.id]?.history??{};
 record.accounts[ready.cfg.id]={...record.accounts[ready.cfg.id],packId:pack.id,packVersion:pack.version,history:{...history,[eventId]:choiceId}};
 s.player.flags.chapter2??={};s.player.flags.chapter2.story=record;
 // History is the sole write here. No numerical relationship or world/Knowledge authority is granted.
 const echoes=pack.events.find(e=>e.id===eventId)!.echoes.filter(x=>ready.ctx.history[x.event]===x.choice).slice(0,2)
  .map(x=>prose(s.world,ready.cfg,ready.b,x.text)).filter((x):x is string=>x!==null);
 return [text,...echoes].join('\n');
}
function chooseReceipt(s:GameState,choice:string,quote:string):string|null {
 const ready=setup(s.world,s.player);if(!ready)return null;
 const option=receiptChoices(s.world,s.player,ready).find(c=>c.id===choice&&c.enabled&&c.action.text===quote);if(!option)return null;
 const archive=choice==='archive_receipts',revision=couplingRecordFor(s.player)?.revision??0,count=archive?itemCount(s.player,MATERIAL_RECEIPT):1;
 const text=archive?`${npcDefOf(s.world,ready.b.actorIds.market!)!.name}将重复收据归入旧账，本次销毁${count}张；没有新增线索或奖励。`:
  prose(s.world,ready.cfg,ready.b,RECEIPT_CHOICE.outcome[ready.ctx.phase]);
 if(text===null||!removeItem(s.player,MATERIAL_RECEIPT,count))return null;
 if(choice==='submit_receipt'){
  // Reuse the original receipt route's meaning and pack version. Physical delivery has its own real-event evidence.
  const record:StoryRecord=ready.record??{version:1,ownerId:s.player.id,accounts:{}};
  record.accounts[ready.cfg.id]={...record.accounts[ready.cfg.id],packId:pack.id,packVersion:pack.version,history:{...ready.ctx.history,mixed_cargo:'receipt'}};
  s.player.flags.chapter2??={};s.player.flags.chapter2.story=record;
 }
 prepareReceiptSource(s.world,s.player,{sectId:ready.cfg.id,actorId:ready.b.actorIds.market!,revision,count,archive,choice,quote});
 return text;
}
