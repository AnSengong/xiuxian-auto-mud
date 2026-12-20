/** C2-65b. Rules issue receipts; text/choices never settle responsibility.
 * Original event objects carry transient provenance until appendEventsWithIds.
 * All receipt writes then share the runtime action transaction and rollback.
 */
import type { WorldState, Player, GameState, GameEvent, Action } from './types.ts';
import { sectConfig, SECTS, sectAtLocation, type SectConfig } from './data/sects.ts';
import { selectedSectId, accountOf } from './sect-account.ts';
import { isSectMember } from './sect-membership.ts';
import { parseStoryRecord } from './story-record.ts';
import { CHAPTER2_STORY_PACK } from './data/chapter2-story-pack.ts';
import type { StoryPack } from './story-pack.ts';
import { storyFacts } from './story-sources.ts';
import { isAsleep } from './npc-schedule.ts';
import { npcDefOf } from './npc-registry.ts';
import { markMetaChanged } from './persistence-change.ts';
import { wishlineConsequenceNpcs } from './wishline-consequence.ts';
const pack:StoryPack=CHAPTER2_STORY_PACK;

type Stamp = { eventId:number; day:number; tick:number };
export interface StoryCloseoutAccount {
 stable?: Stamp & { basis:'resolution'|'maintenance' };
 inquiry?: Stamp & { subjectId:string; reviewerId:string; sources:number[] };
 disposition?: Stamp & { subjectId:string; inquiryId:number; stableId:number; dutySuspended:true; questioned:true; remains:true; reinforcement:true };
 notice?: Stamp & { issuerId:string; dispositionId:number; restricted:true };
}
export interface StoryCloseoutLedger { version:1; sects:Record<string,StoryCloseoutAccount> }
export const STORY_CLOSEOUT_KEY='story_closeout';
const obj=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v)&&[Object.prototype,null].includes(Object.getPrototypeOf(v));
const int=(v:unknown,min=0):v is number=>Number.isSafeInteger(v)&&Number(v)>=min;
const id=(v:unknown):v is string=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,120}$/.test(v)&&!['__proto__','constructor','prototype'].includes(v);
const stamp=(v:unknown):v is Stamp & Record<string,unknown>=>obj(v)&&int(v.eventId,1)&&int(v.day,1)&&int(v.tick);
/** A malformed present ledger stops loading; absence in old saves grants no authority. */
export function parseStoryCloseout(raw:unknown):StoryCloseoutLedger|undefined {
 if(raw===undefined||raw==='')return;
 if(typeof raw==='string'){try{raw=JSON.parse(raw);}catch{throw Error('story_closeout_storage_invalid');}}
 if(!obj(raw)||raw.version!==1||!obj(raw.sects)||Object.keys(raw.sects).length>32)throw Error('story_closeout_storage_invalid');
 const out:StoryCloseoutLedger={version:1,sects:{}};
 for(const [sid,a]of Object.entries(raw.sects)){
  if(!id(sid)||!obj(a)||Object.keys(a).some(k=>!['stable','inquiry','disposition','notice'].includes(k)))throw Error('story_closeout_storage_invalid');
  const st=a.stable,q=a.inquiry,d=a.disposition,n=a.notice;
  if(st!==undefined&&(!stamp(st)||!['resolution','maintenance'].includes(String((st as Record<string,unknown>).basis))))throw Error('story_closeout_storage_invalid');
  if(q!==undefined&&(!stamp(q)||!id(q.subjectId)||!id(q.reviewerId)||!Array.isArray(q.sources)||q.sources.length<2||q.sources.length>3||q.sources.some(v=>!int(v,1)||v>=q.eventId)||new Set(q.sources).size!==q.sources.length))throw Error('story_closeout_storage_invalid');
  if(d!==undefined&&(!stamp(d)||!stamp(q)||!stamp(st)||d.subjectId!==q.subjectId||d.inquiryId!==q.eventId||d.stableId!==st.eventId||d.eventId<=q.eventId||d.eventId<=st.eventId||d.dutySuspended!==true||d.questioned!==true||d.remains!==true||d.reinforcement!==true))throw Error('story_closeout_storage_invalid');
  if(n!==undefined&&(!stamp(n)||!stamp(d)||!id(n.issuerId)||n.dispositionId!==d.eventId||n.eventId<=d.eventId||n.restricted!==true))throw Error('story_closeout_storage_invalid');
  out.sects[sid]=structuredClone(a) as unknown as StoryCloseoutAccount;
 }return out;
}
export function serializeStoryCloseout(v:StoryCloseoutLedger|undefined):string {return v===undefined?'':JSON.stringify(parseStoryCloseout(v));}

type Pending = {kind:'choice';sid:string;playerId:string;storyId:string;choice:string;npcId:string;subjectId:string;loc:string}|
 {kind:'stable';sid:string;basis:'resolution'|'maintenance'}|
 {kind:'inquiry';sid:string;subjectId:string;reviewerId:string;sources:number[]}|
 {kind:'disposition';sid:string;subjectId:string;inquiryId:number;stableId:number}|
 {kind:'notice';sid:string;issuerId:string;dispositionId:number};
const signature=(e:GameEvent)=>JSON.stringify([e.t,e.text,e.actor,e.loc,e.audience,e.memo]);
const provenance=new WeakMap<GameEvent,{world:WorldState;tag:Pending;signature:string}>();
function remember(w:WorldState,e:GameEvent,tag:Pending):void {provenance.set(e,{world:w,tag,signature:signature(e)});}
export function rememberStoryChoice(w:WorldState,event:GameEvent,p:Player,c:SectConfig,storyId:string,choice:string):void {
 const e=pack.events.find(e=>e.id===storyId),npcId=e&&actor(c,e.actor),subjectId=c.story?.closeout&&actor(c,c.story.closeout.subject);
 if(!npcId||!subjectId||!event.loc)return;
 remember(w,event,{kind:'choice',sid:c.id,playerId:p.id,storyId,choice,npcId,subjectId,loc:event.loc});
}
/** Called only at the real seal winning settlement, including old-save cleanup verification. */
export function rememberStableSealSource(w:WorldState,event:GameEvent,c:SectConfig,basis:'resolution'|'maintenance'):void {
 if(c.story?.closeout)remember(w,event,{kind:'stable',sid:c.id,basis});
}
function actor(c:SectConfig,key:string):string|undefined {
 const a=c.story?.actors[key];if(!a)return;
 if(a.kind==='role')return c.roles[a.key as keyof typeof c.roles];
 if(a.kind==='host'){
  const h=c.story?.hosts?.[a.key];if(!h||h.scope==='sect'&&h.sectId!==c.id||Object.values(SECTS).some(other=>other.id!==c.id&&Object.hasOwn(other.npcs,h.npcId)))return;
  return h.npcId;
 }
 const matches=a.kind==='peer'?(c.peers??[]).filter(p=>p.dutyGoal===a.key).map(p=>p.npcId):a.kind==='cast'?(c.publicCast??[]).filter(p=>p.castKey===a.key).map(p=>p.npcId):[a.key];
 return matches.length===1?matches[0]:undefined;
}
function place(c:SectConfig,key:string):string|undefined {
 const binding=c.story?.locations[key],loc=typeof binding==='string'?c.departments[binding as keyof typeof c.departments]:binding?c.story?.hosts?.[binding.host]?.locationId:undefined;
 return loc&&(!sectAtLocation(loc)||sectAtLocation(loc)!.id===c.id)?loc:undefined;
}
function ready(w:WorldState,p:Player,c:SectConfig,who:string,where:string):boolean {
 const npc=actor(c,who),loc=place(c,where);
 return !!npc&&!!loc&&p.loc===loc&&w.npc[npc]?.loc===loc&&!!npcDefOf(w,npc)&&!isAsleep(w,npc);
}
function context(w:WorldState,p:Player){
 const c=sectConfig(selectedSectId(p)),r=parseStoryRecord(p.flags.chapter2?.story);
 if(!c?.story?.closeout||c.story.packId!==pack.id||c.story.packVersion!==pack.version||!isSectMember(p)||accountOf(p,c.id).economy?.settlement?.stage!==3||!r||r.blocked||r.ownerId!==p.id||p.realm<6||p.hp<=0||p.flags.battle||p.flags.journey||p.flags.encounter||p.flags.secretRealm?.run)return;
 const personal=r.accounts[c.id];if(!personal)return;
 const a=parseStoryCloseout(w.storyCloseout)?.sects[c.id]??{},profile=c.story.closeout;
 const subject=actor(c,profile.subject),reviewer=actor(c,profile.reviewer),issuer=actor(c,profile.issuer);
 if(!subject||!reviewer||!issuer)return;
 const facts=storyFacts(pack,c.story.events,personal.history);
 const proofs=['han_confession',...(personal.history.failed_material?['failed_material']:['repair_bundle','late_light'])];
 const proven=['han_admission','repair_trace','repair_failure'].every(f=>facts.includes(f))&&proofs.every(k=>int(personal.sources?.[k],1)&&personal.witnesses?.[k]?.subjectId===subject)&&personal.witnesses?.han_confession?.npcId===subject;
 return {c,a,profile,personal,subject,reviewer,issuer,proofs,proven};
}
export function storyCloseoutActions(w:WorldState,p:Player):{label:string;action:{type:'story_closeout';id:string}}[]{
 const s=context(w,p);if(!s)return [];
 const {c,a,profile,subject,reviewer,issuer,proven}=s,actions=[];
 if(ready(w,p,c,profile.reviewer,profile.reviewPlace)){
  if(!a.inquiry&&proven)actions.push({label:'提交旁证，办理正式查问',action:{type:'story_closeout' as const,id:'inquiry'}});
  else if(a.inquiry?.subjectId===subject&&a.inquiry.reviewerId===reviewer&&a.stable&&!a.disposition)actions.push({label:'核对查问与平息凭据，登记责任处置',action:{type:'story_closeout' as const,id:'disposition'}});
 }
 if(a.disposition?.subjectId===subject&&!a.notice&&ready(w,p,c,profile.issuer,profile.noticePlace))actions.push({label:'请公开维护与安全安排',action:{type:'story_closeout' as const,id:'notice'}});
 // Older personal saves retain choices. Reverification creates a fresh rule source, no rewards/replay.
 for(const storyId of s.proofs){const e=pack.events.find(e=>e.id===storyId);
  if(e&&s.personal.history[storyId]&&!s.personal.witnesses?.[storyId]&&[e.place,...(e.alternatePlaces??[])].some(loc=>ready(w,p,c,e.actor,loc)))actions.push({label:'核验既有见闻：'+e.title,action:{type:'story_closeout' as const,id:'verify:'+storyId}});
 }return actions;
}
/** C2-63 愿望线后果：做主线选了「随他熬完」的那位同门，章末公开轮值不会来帮你（只读派生，不新增状态）。 */
function finaleHelperLine(w:WorldState,p:Player,c:SectConfig):string{
 const absent=wishlineConsequenceNpcs(p,c,'finale_absent')[0];
 if(absent)return '\n'+(npcDefOf(w,absent)?.name??'那位同门')+'本该来搭手轮值，这回没有露面。';
 const npc=c.wishline?.guard,picks=p.flags.chapter2?.wishline?.guard;
 return npc&&picks?.length===3?'\n'+(npcDefOf(w,npc)?.name??'那位同门')+'也来了，替你顶了一段轮值。':'';
}
/** Explicit administrative intent; this validates evidence, never accepts text or a verdict. */
export function requestStoryCloseout(s:GameState,key:string,out:GameEvent[]):boolean {
 const candidate=storyCloseoutActions(s.world,s.player).find(x=>x.action.id===key),v=context(s.world,s.player);if(!candidate||!v)return false;
 const {c,a,subject,reviewer,issuer,proofs,personal}=v;
 const event:GameEvent={t:'sys',text:'',audience:'self',actor:s.player.id,loc:s.player.loc,memo:true};
 let tag:Pending;
 if(key.startsWith('verify:')){const storyId=key.slice(7),e=pack.events.find(e=>e.id===storyId)!;event.text='已当面核验既有记录；不重发奖励，不补记当年的参与。';tag={kind:'choice',sid:c.id,playerId:s.player.id,storyId,choice:personal.history[storyId]!,npcId:actor(c,e.actor)!,subjectId:subject,loc:s.player.loc};}
 else if(key==='inquiry'){event.text='旁证与亲口说明已交叉核验，正式查问登记完成；平息和处罚另行核对。';tag={kind:'inquiry',sid:c.id,subjectId:subject,reviewerId:reviewer,sources:proofs.map(k=>personal.sources![k]!)};}
 else if(key==='disposition'){event.text=(npcDefOf(s.world,subject)?.name??'当事人')+'的责任处置已登记：撤去'+v.profile.suspendedDuty+'差事，接受查问，留宗参与'+v.profile.reinforcementDuty+'；救急不抵销责任。';tag={kind:'disposition',sid:c.id,subjectId:subject,inquiryId:a.inquiry!.eventId,stableId:a.stable!.eventId};}
 else {event.text=(npcDefOf(s.world,issuer)?.name??'维护负责人')+'已发布维护告示：封印已稳，封材缺口按公开登记补齐，弟子参加公开轮值；禁地门禁保留。'+finaleHelperLine(s.world,s.player,c);tag={kind:'notice',sid:c.id,issuerId:issuer,dispositionId:a.disposition!.eventId};}
 remember(s.world,event,tag);out.push(event);return true;
}
/** Called immediately after event append, before saveWorldDelta/COMMIT. */
export function materializeStoryCloseout(w:WorldState,p:Player,action:Action,events:readonly GameEvent[],ids:readonly number[]):boolean {
 if(events.length!==ids.length)throw Error('story_closeout_event_ids_mismatch');let playerChanged=false;
 events.forEach((event,i)=>{
  const source=provenance.get(event),eventId=ids[i];if(!source||!int(eventId,1))return;
  if(source.world!==w||source.signature!==signature(event)||event.presentation)throw Error('story_closeout_invalid_source');
  const tag=source.tag;
  const c=sectConfig(tag.sid);if(!c?.story?.closeout)return;
  if(tag.kind==='choice'){
   if(!['story_choose','story_closeout'].includes(action.type)||event.actor!==p.id||event.audience!=='self'||tag.playerId!==p.id||selectedSectId(p)!==c.id)return;
   const r=parseStoryRecord(p.flags.chapter2?.story),a=r&&!r.blocked&&r.ownerId===p.id?r.accounts[c.id]:undefined;
   if(!a||a.history[tag.storyId]!==tag.choice||a.witnesses?.[tag.storyId])return;
   a.sources={...a.sources,[tag.storyId]:eventId};a.witnesses={...a.witnesses,[tag.storyId]:{eventId,npcId:tag.npcId,subjectId:tag.subjectId,loc:tag.loc}};
   p.flags.chapter2!.story=r!;playerChanged=true;return;
  }
  if(tag.kind==='stable'&&(!['seal_suppress','battle_cmd'].includes(action.type)||!int(w.seal?.sects[c.id]?.resolvedDay,1)))return;
  if(tag.kind!=='stable'&&(action.type!=='story_closeout'||event.actor!==p.id||event.audience!=='self'||selectedSectId(p)!==c.id))return;
  const ledger=parseStoryCloseout(w.storyCloseout)??{version:1 as const,sects:{}},a=ledger.sects[c.id]??{},stamp={eventId,day:w.day,tick:w.tick};
  if(tag.kind==='stable'){if(a.stable)return;a.stable={...stamp,basis:tag.basis};}
  else if(tag.kind==='inquiry'){if(a.inquiry)return;a.inquiry={...stamp,subjectId:tag.subjectId,reviewerId:tag.reviewerId,sources:[...tag.sources]};}
  else if(tag.kind==='disposition'){if(a.disposition||a.inquiry?.eventId!==tag.inquiryId||a.stable?.eventId!==tag.stableId)return;a.disposition={...stamp,subjectId:tag.subjectId,inquiryId:tag.inquiryId,stableId:tag.stableId,dutySuspended:true,questioned:true,remains:true,reinforcement:true};}
  else {if(a.notice||a.disposition?.eventId!==tag.dispositionId)return;a.notice={...stamp,issuerId:tag.issuerId,dispositionId:tag.dispositionId,restricted:true};}
  ledger.sects[c.id]=a;w.storyCloseout=parseStoryCloseout(ledger)!;markMetaChanged(w,'storyCloseout');
 });return playerChanged;
}
/** Whitelisted public prose; private source IDs and reporting player never leave this module. */
export function storyCloseoutPublic(w:WorldState,p:Player):string[]{
 const c=sectConfig(selectedSectId(p));if(!c?.story?.closeout||!isSectMember(p))return [];
 const a=parseStoryCloseout(w.storyCloseout)?.sects[c.id],profile=c.story.closeout;if(!a)return [];
 const subject=actor(c,profile.subject),issuer=actor(c,profile.issuer),rows=[];
 if(a.disposition?.subjectId===subject)rows.push((npcDefOf(w,subject!)?.name??'当事人')+'：撤去'+profile.suspendedDuty+'差事，接受查问，留宗参与'+profile.reinforcementDuty+'。');
 if(a.notice?.issuerId===issuer)rows.push((npcDefOf(w,issuer!)?.name??'维护负责人')+'的公开维护告示：封印已稳；封材缺口公开补齐，弟子参加公开轮值；禁地门禁保留。');
 return rows;
}
export function storyCloseoutAuthority(w:WorldState,c:SectConfig):{disposition:boolean;notice:boolean;inquiry:boolean}{
 const a=parseStoryCloseout(w.storyCloseout)?.sects[c.id],v=c.story?.closeout;
 const disposition=!!v&&!!a?.disposition&&a.disposition.subjectId===actor(c,v.subject);
 return {inquiry:!!v&&!!a?.inquiry&&a.inquiry.subjectId===actor(c,v.subject),disposition,notice:disposition&&!!a?.notice&&a.notice.issuerId===actor(c,v!.issuer)};
}
