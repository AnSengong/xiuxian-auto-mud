/** D1/D2: only original chapter transitions and an explicit old talk Action. No IO/AI. */
import type {Action,Player,WorldState,GameState,GameEvent} from './types.ts';
import {chapterCouplingEnabled} from './chapter3-personal-facts.ts';
import {couplingRecordFor,couplingWritable,parseChapterCoupling,type ChapterCouplingRecord} from './chapter-coupling-record.ts';
import type {ChapterReturn,ReturnChapter,ReturnPath} from './chapter-return-record.ts';
import {parseChapter4Record,chapter4Enabled} from './chapter4-investigation.ts';
import {chapter5Book,chapter5Enabled} from './chapter5-state.ts';
import {selectedSectId} from './sect-account.ts';
import {isSectMember,sectClosedRefusal} from './sect-membership.ts';
import {sectConfig} from './data/sects.ts';
import {CHAPTER_RETURN_REWARDS as R} from './data/chapter-coupling.ts';
import {beginContributionAction,grant} from './sect-contribution.ts';
import {addConstruction,facilitiesOf,facilityThresholds} from './sect-construction.ts';
import {FACILITIES} from './data/sect-economy.ts';
import {isAsleep} from './npc-schedule.ts';
import {npcDefOf} from './npc-registry.ts';
const prepared=new WeakMap<GameEvent,{p:Player;w:WorldState;chapter:ReturnChapter;source:number;signature:string}>();
const signature=(e:GameEvent)=>JSON.stringify([e.t,e.text,e.actor,e.loc,e.audience,e.chapterScene]);
const busy=(p:Player)=>p.hp<=0||p.flags.battle||p.flags.journey||p.flags.encounter||p.flags.secretRealm?.run;
function actual(p:Player,ch:ReturnChapter){
 if(ch==='chapter4'){const b=parseChapter4Record(p.flags.chapter4);return b&&!b.sealed&&b.ownerId===p.id&&b.reward?{key:b.reward.key,path:b.reward.path}:undefined;}
 const b=chapter5Book(p);return b&&!b.sealed&&b.stage==='resolved'&&b.reward&&b.choice?{key:b.reward.key,path:b.choice}:undefined;
}
function pending(p:Player,ch:ReturnChapter):ChapterReturn|undefined {
 const r=couplingRecordFor(p)?.claims.chapter_returns?.[ch],a=actual(p,ch);
 return r?.reward?.state==='pending'&&a?.key===r.reward.key&&a.path===r.reward.path?r:undefined;
}
function writable(p:Player):ChapterCouplingRecord|undefined {
 return couplingWritable(p)?couplingRecordFor(p)??{version:1,ownerId:p.id,worldId:'shared',revision:0,facts:{},claims:{}}:undefined;
}
function save(p:Player,r:ChapterCouplingRecord){const v=parseChapterCoupling(r);if(!v)throw Error('chapter_return_invalid_receipt');p.flags.chapterCoupling=v;}
function reward(ch:ReturnChapter,path:ReturnPath){return ch==='chapter4'?R.chapter4:R[path as 'route'|'supply'|'pact'];}
function description(ch:ReturnChapter,path:ReturnPath){const r=reward(ch,path);return r.kind==='contribution'?'本宗贡献+'+r.amount:'本宗'+FACILITIES[r.facility].name+'建设点+'+r.amount;}
function eligible(p:Player,sid:string|null){return !!sid&&isSectMember(p)&&selectedSectId(p)===sid&&!!sectConfig(sid)&&!sectClosedRefusal(sectConfig(sid));}
function officeReason(p:Player,w:WorldState,ch:ReturnChapter,id:string){
 const r=pending(p,ch),c=sectConfig(r?.sectId??'');
 return !r||!c?'没有可领取的本人本宗结案回执。':!eligible(p,c.id)?'请恢复接案时的本宗资格后，再到原宗事务堂领取。':
 id!==c.roles.officer||p.loc!==c.departments.office||w.npc[id]?.loc!==p.loc||w.npc[id]?.departed||!npcDefOf(w,id)?'请到原本宗事务执事面前领取。':
 isAsleep(w,id)?'事务执事已经歇下，请白日再来。':busy(p)?'请先结束眼前的战斗或行程。':'';
}
/** Existing SectPanel renders existing talk controls; OFF still honours saved promises. */
export function chapterReturnOffers(p:Player,w:WorldState){
 const offers=[];
 for(const chapter of ['chapter4','chapter5'] as const){const r=pending(p,chapter);if(!r||!eligible(p,r.sectId))continue;const c=sectConfig(r.sectId!)!;
  offers.push({key:'return:'+chapter,label:(chapter==='chapter4'?'第四章':'第五章')+'结案待领 · '+description(chapter,r.reward!.path),
   action:{type:'talk' as const,id:c.roles.officer,name:chapter+':sect-return:'+r.reward!.sourceEventId},reason:officeReason(p,w,chapter,c.roles.officer)});
 }return offers;
}
export function handleChapterReturnTalk(s:GameState,es:GameEvent[],id:string,name?:string):boolean|undefined {
 if(!/^chapter[45]:sect-return:/.test(name??''))return;
 const m=/^(chapter[45]):sect-return:([1-9]\d{0,15})$/.exec(name!),ch=m?.[1] as ReturnChapter,p=s.player,w=s.world;
 const why=!m?'结案领取请求格式无法核实。':officeReason(p,w,ch,id),r=m?pending(p,ch):undefined;
 if(why||!r||r.reward!.sourceEventId!==Number(m![2])){es.push({t:'sys',actor:p.id,loc:p.loc,audience:'self',chapterScene:true,text:why||'领取报价已过期，请刷新；未重复入账。'});return false;}
 const e:GameEvent={t:'sys',actor:p.id,loc:p.loc,audience:'self',chapterScene:true,text:'事务执事正在核对你的'+(ch==='chapter4'?'第四章':'第五章')+'结案回执。'};
 es.push(e);prepared.set(e,{p,w,chapter:ch,source:r.reward!.sourceEventId,signature:signature(e)});return true;
}
/** Original Runtime append already succeeded; append grants/notices in that same transaction. */
export function settleChapterReturns(s:GameState,before:Player,a:Action,events:readonly GameEvent[],ids:readonly number[],append:(e:GameEvent)=>number):boolean {
 const p=s.player,w=s.world;if(!Number.isSafeInteger(w.tick)||w.tick<0)return false;
 const r=writable(p);if(!r)return false;
 const index=events.findIndex(e=>e.actor===p.id&&e.audience==='self'&&!e.presentation),sourceId=ids[index];let changed=false;
 const old4=parseChapter4Record(before.flags.chapter4),now4=parseChapter4Record(p.flags.chapter4),old5=chapter5Book(before),now5=chapter5Book(p);
 if(chapterCouplingEnabled()&&Number.isSafeInteger(sourceId)&&sourceId!>0)for(const [ch,was,now,enabled]of [
  ['chapter4',old4,now4,chapter4Enabled()],['chapter5',old5,now5,chapter5Enabled()]
 ] as const)if(enabled&&was===undefined&&now&&!now.sealed&&now.ownerId===p.id&&!r.claims.chapter_returns?.[ch]){
  const meta=r.claims.chapter_returns??={version:1};meta[ch]={sectId:isSectMember(p)?selectedSectId(p):null,startedEventId:sourceId!,startedTick:w.tick};changed=true;
  append({t:'sys',actor:p.id,loc:p.loc,audience:'self',chapterScene:true,text:meta[ch]!.sectId?(ch==='chapter4'?'本次首次结案可得本宗贡献15；已登记接案宗籍。':'本次结案按最终锁定选择结算本宗贡献15或药田/修炼室建设10；已登记接案宗籍。'):'本次接案未有宗籍，保留原章节收益，不追补本宗结案奖励。'});
 }
 const pay=(ch:ReturnChapter,entry:ChapterReturn,eventId:number)=>{
  const q=entry.reward!;if(q.state!=='pending'||!eligible(p,entry.sectId))return false;
  const policy=reward(ch,q.path),es:GameEvent[]=[];let text=description(ch,q.path);
  if(policy.kind==='contribution'){
   const paid=grant(beginContributionAction(p,es),'event_reward',policy.amount,'chapter_return:'+ch);
   if(!paid.ok)throw Error('chapter_return_contribution_'+paid.reason);
  }else{
   const f=facilitiesOf(w,entry.sectId!)[policy.facility],thresholds=facilityThresholds(entry.sectId!);
   if(!f||!Number.isSafeInteger(f.level)||f.level<1||f.level>5||!Number.isSafeInteger(f.points)||f.points<0||(f.level===5?f.points!==0:f.points>=thresholds[f.level-1]!))throw Error('chapter_return_facility_invalid');
   if(f.level===5)text='本宗'+FACILITIES[policy.facility].name+'已满级，本次建设回执已核销，不另换奖励。';
   addConstruction(w,policy.facility,policy.amount,entry.sectId!);
  }
  q.state='claimed';q.claimedEventId=eventId;q.claimedTick=w.tick;
  for(const e of es)append({...e,loc:p.loc,chapterScene:true});
  append({t:'good',actor:p.id,loc:p.loc,audience:'self',chapterScene:true,memo:true,text});return true;
 };
 for(const ch of ['chapter4','chapter5'] as const){
  const entry=r.claims.chapter_returns?.[ch],now=actual(p,ch),was=actual(before,ch);
  if(!entry||entry.reward||!now||was||!Number.isSafeInteger(sourceId)||sourceId!<=entry.startedEventId||w.tick<entry.startedTick)continue;
  entry.reward={...now,sourceEventId:sourceId!,tick:w.tick,state:entry.sectId?'pending':'ineligible'};changed=true;
  if(!pay(ch,entry,sourceId!)&&entry.sectId)append({t:'sys',actor:p.id,loc:p.loc,audience:'self',chapterScene:true,memo:true,text:'本宗新增结案奖励已记为待领；原章节收益照常结清。恢复接案时宗籍后，到原本宗事务堂明确领取。'});
 }
 for(let i=0;i<events.length;i++){
  const e=events[i]!,q=prepared.get(e);if(!q)continue;prepared.delete(e);
  if(q.p!==p||q.w!==w||q.signature!==signature(e)||!Number.isSafeInteger(ids[i])||ids[i]!<=0||a.type!=='talk'||a.name!==q.chapter+':sect-return:'+q.source)throw Error('chapter_return_claim_source_invalid');
  const entry=r.claims.chapter_returns?.[q.chapter],actualReward=actual(p,q.chapter);
  if(!entry||entry.reward?.state!=='pending'||entry.reward.sourceEventId!==q.source||actualReward?.key!==entry.reward.key||actualReward.path!==entry.reward.path||officeReason(p,w,q.chapter,a.id??''))throw Error('chapter_return_claim_changed');
  changed=pay(q.chapter,entry,ids[i]!)||changed;
 }
 if(changed)save(p,r);return changed;
}
