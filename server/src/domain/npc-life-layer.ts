/** NPC-LIFE-DEV-01-A: authoritative life facts and filtered read projections. Zero IO/AI. */
import type { GameEvent, Player, WorldState, Rumor } from './types.ts';
import type { LifeContentArc, LifeContentBeat, LifeLayerLedger, LifeOccurrence, LifeRef, LifeTrace } from './npc-life-schema.ts';
import { LIFE_CONTENT } from './data/npc-life-content.ts';
import { NPC_LIFE_ARCS } from './data/npc-life.ts';
import { SECTS, type SectConfig, type SectDepartment } from './data/sects.ts';
import { TOWN_LIFE_CAST, TOWN_LIFE_LOCATIONS, SECT_LIFE_DEPARTMENTS, TOWN_LIFE_REVIEWED_ARCS, LEGACY_LIFE_PARTICIPANTS } from './data/npc-life-bindings.ts';
import { staticNpcDef } from './npc-registry.ts';
import { relationOf } from './relations.ts';
import { isSectMember } from './sect-membership.ts';
import { selectedSectId } from './sect-account.ts';
import { draw } from './lod.ts';
import { markMetaChanged } from './persistence-change.ts';
import { lifeAiArcsFor, lifeAiStoredToArc, lifeAiActiveFor, isLifeAiArcNo, takeLifeAiPending, LIFE_AI_ARC_BASE, LIFE_AI_KEEP_PER_NPC,
  LIFE_AI_RETAIN_DAYS, LIFE_AI_LOG_MAX, emptyLifeAiLedger, parseLifeAiSettings, containsForbidden, type StoredAiArc, type NpcLifeAiLedger, type LifeAiSettings } from './npc-life-ai-store.ts';
import { authorArcTexts, lifeAiDraftInputFor, type LifeAiRecap } from './npc-life-ai.ts';

const DAY = 86400000;
export const LIFE_LAYER_PER_DAY = 2;
export const LIFE_TRACE_PERMANENT_LIMIT = 3;
const realDay = (ms:number) => Math.floor((ms+8*3600000)/DAY);
interface Binding { actor:string; npcId:string; cast:Record<string,string>; sect?:SectConfig }
const legacy = (id:string):LifeContentArc|undefined => {
  const beats=Object.hasOwn(NPC_LIFE_ARCS,id)?NPC_LIFE_ARCS[id]:undefined; if(!beats)return;
  return {actor:id,arc:1,title:'原段一',scope:'town',condition:'',beats:beats.map((b,i)=>({...b,trace:'—',participants:LEGACY_LIFE_PARTICIPANTS[id]?.[i+1]??[]})),stage:'',end:''};
};
function bindings():Binding[]{
  const out=Object.entries(TOWN_LIFE_CAST).map(([actor,npcId])=>({actor,npcId,cast:TOWN_LIFE_CAST} as Binding));
  const used=new Set(out.map(b=>b.npcId));
  for(const sect of Object.values(SECTS)){
    const cast=sect.life?.cast; if(!cast)continue;
    const ids=Object.values(cast);
    // Reject stale/copied bindings rather than leaking the source sect's actors or locations.
    if(new Set(ids).size!==ids.length || ids.some(id=>used.has(id)||!Object.hasOwn(sect.npcs,id)))continue;
    ids.forEach(id=>used.add(id));
    for(const [actor,npcId] of Object.entries(cast)){
      if(LIFE_CONTENT.arcs.some(a=>a.scope==='sect'&&a.actor===actor))out.push({actor,npcId,cast,sect});
    }
  }
  return out;
}
function bindingOf(id:string):Binding|undefined{return bindings().find(b=>b.npcId===id);}
function arcsOf(b:Binding):LifeContentArc[]{
  const old=!b.sect?legacy(b.actor):undefined;
  return [...(old?[old]:[]),...LIFE_CONTENT.arcs.filter(a=>a.actor===b.actor&&a.scope===(b.sect?'sect':'town'))].sort((x,y)=>x.arc-y.arc);
}
function arcOf(b:Binding,arc:number){return arcsOf(b).find(a=>a.arc===arc);}
/** Author arcs plus the AI arcs this NPC is currently allowed to show (D-NPC-LIFE-AI-01); identical to arcsOf when the feature is off. */
function allArcsOf(w:WorldState,b:Binding):LifeContentArc[]{return [...arcsOf(b),...lifeAiArcsFor(w,b.npcId,b.actor,b.sect?'sect':'town')];}
function arcOfIn(w:WorldState,b:Binding,arc:number){return allArcsOf(w,b).find(a=>a.arc===arc);}
function maySee(b:Binding,p:Player):boolean{return !b.sect || isSectMember(p)&&selectedSectId(p)===b.sect.id;}
function close(w:WorldState,id:string,p:Player){const npc=w.npc[id];return (p.flags.talked[id]??0)>1&&!!npc&&relationOf(npc,p.id).score>=4;}
function live(w:WorldState,id:string){const npc=w.npc[id];return !!npc&&!npc.departed;}
function stamp(w:WorldState,b:Binding,arc:number,beat:number):LifeOccurrence|undefined{
  return w.npcLife?.layer?.progress[b.npcId]?.arcs[String(arc)]?.[beat-1];
}
function happened(w:WorldState,b:Binding,r:LifeRef):boolean{
  const id=b.cast[r.actor], other=id?bindingOf(id):undefined;
  return !!other&&!!stamp(w,other,r.arc,r.beat);
}
function current(w:WorldState,b:Binding):{arc:LifeContentArc;beat:number}|undefined{
  const progress=w.npcLife?.layer?.progress[b.npcId];if(!progress)return;
  let author:{arc:LifeContentArc;beat:number}|undefined;
  for(const arc of arcsOf(b).slice().reverse()){
    const beat=progress.arcs[String(arc.arc)]?.length??0;if(beat){author={arc,beat};break;}
  }
  let ai:{arc:LifeContentArc;beat:number}|undefined;
  for(const arc of lifeAiArcsFor(w,b.npcId,b.actor,b.sect?'sect':'town').reverse()){
    const beat=progress.arcs[String(arc.arc)]?.length??0;if(beat){ai={arc,beat};break;}
  }
  if(!ai)return author;if(!author)return ai;
  // Whichever arc moved last is the one in play; a tie keeps the authored arc.
  const last=(c:{arc:LifeContentArc;beat:number})=>progress.arcs[String(c.arc.arc)]![c.beat-1]!;
  const x=last(ai),y=last(author);
  return x.day>y.day||x.day===y.day&&x.at>y.at?ai:author;
}
function rewrite(text:string,b:Binding):string{
  if(!b.sect)return text;
  // Copying config must not leave source-sect names in the new sect's script.
  let out=text;
  for(const [actor,id] of Object.entries(b.cast)){
    const source=staticNpcDef(actor)?.name, actual=staticNpcDef(id)?.name??b.sect.npcs[id]?.name;
    if(source&&actual&&source!==actual)out=out.split(source).join(actual);
  }
  return out;
}
function itemKey(b:Binding,a:number,k:number,privateLine=false){return `${b.npcId}/${a}/${k}${privateLine?'/close':''}`;}
function heard(w:WorldState,b:Binding,p:Player,a:number,k:number,privateLine=false):boolean{
  if(p.flags.life?.disclosed?.includes(itemKey(b,a,k,privateLine)))return true;
  // Version-one cursor is retained as actual historic disclosure only for the original arc.
  return !privateLine&&a===1&&!b.sect&&!!NPC_LIFE_ARCS[b.actor]&&(p.flags.life?.heard?.[b.npcId]??0)>=k;
}
function lineOf(w:WorldState,b:Binding,p:Player,beat:LifeContentBeat):string{
  return rewrite(beat.closeLine&&close(w,b.npcId,p)?beat.closeLine:beat.line,b);
}
export interface LifeView {
  npcId:string;arc:number;beat:number;title:string;line:string;rumor:string;
  /** Exact material delivered by this response; never mark withheld content as heard. */
  disclosureKeys:string[];
}
export function lifeViewFor(w:WorldState,npcId:string,p:Player):LifeView|null{
  const b=bindingOf(npcId);if(!b||!live(w,npcId)||!maySee(b,p))return null;
  const c=current(w,b);if(!c)return null;
  const beat=c.arc.beats[c.beat-1]!;
  const privateLine=!!beat.closeLine&&close(w,npcId,p);
  const baseKey=itemKey(b,c.arc.arc,c.beat), key=itemKey(b,c.arc.arc,c.beat,privateLine);
  let text=lineOf(w,b,p,beat), keys=[baseKey,...(privateLine?[key]:[])];
  const n=[1,2,3,4].filter(k=>heard(w,b,p,c.arc.arc,k)).length;
  const recap=c.beat===3&&n<=1?c.arc.stage:c.beat===4&&n<=2?c.arc.end:'';
  // A recap is public unless explicitly authored otherwise; private final line stays separately unread.
  if(recap){text=rewrite(recap,b);keys=Array.from({length:c.beat},(_,i)=>itemKey(b,c.arc.arc,i+1));}
  const previous=arcOf(b,c.arc.arc-1);
  const historyKey=`${b.npcId}/${c.arc.arc-1}/history`;
  if(previous?.history&&stamp(w,b,previous.arc,4)&&!p.flags.life?.disclosed?.includes(historyKey)
    &&[1,2,3,4].some(k=>!heard(w,b,p,previous.arc,k))){text=rewrite(previous.history,b)+' '+text;keys.push(historyKey);}
  return {npcId,arc:c.arc.arc,beat:c.beat,title:c.arc.title,line:text,rumor:rewrite(beat.rumor,b),disclosureKeys:keys};
}
/** Proactive only; explicit player follow-ups may read lifeViewFor even after hearing it. */
export function lifeLayerLineFor(w:WorldState,id:string,p:Player):LifeView|null{
  if((p.flags.talked[id]??0)<=1)return null;
  const view=lifeViewFor(w,id,p);if(!view)return null;
  const b=bindingOf(id)!;
  const beat=arcOfIn(w,b,view.arc)!.beats[view.beat-1]!;
  const privateLine=!!beat.closeLine&&close(w,id,p);
  return heard(w,b,p,view.arc,view.beat,privateLine)?null:view;
}
export function markLifeViewHeard(p:Player,v:LifeView):void{
  const life=p.flags.life??{};
  p.flags.life={...life,disclosed:[...new Set([...(life.disclosed??[]),...v.disclosureKeys])].slice(-1024)};
}
export function lifeRelationsFor(w:WorldState,npcId:string,p:Player,targetNpcId?:string):Array<{targetNpcId:string;line:string;source?:LifeRef}>{
  const b=bindingOf(npcId);if(!b||!live(w,npcId)||!maySee(b,p)||(p.flags.talked[npcId]??0)<=1)return [];
  const out:Array<{targetNpcId:string;line:string;source?:LifeRef}>=[];
  for(const r of LIFE_CONTENT.relations){
    if(r.from!==b.actor||r.scope!==(b.sect?'sect':'town'))continue;
    const target=b.cast[r.to];if(!target||targetNpcId&&target!==targetNpcId)continue;
    const eligible=(v:typeof r.familiar)=>{
      if(!v)return false;if(!v.requires)return true;
      const source=b.cast[v.requires.actor], sb=source?bindingOf(source):undefined;
      const beat=sb?arcOf(sb,v.requires.arc)?.beats[v.requires.beat-1]:undefined;
      return !!sb&&!!beat&&happened(w,b,v.requires)&&(source===npcId||beat.participants.includes(b.actor));
    };
    const v=close(w,npcId,p)&&eligible(r.close)?r.close:eligible(r.familiar)?r.familiar:undefined;
    if(v)out.push({targetNpcId:target,line:rewrite(v.line,b),...(v.requires?{source:{...v.requires}}:{})});
  }
  return out;
}
export interface LifeFactView {
  ref:string;text:string;via:string;source:LifeRef;eventId:number;state:'current'|'past';at:number;
  /** Past lines are present only when explicitly authored as a historical follow-up. */
  line?:string;
}
/** Same active arc only; older beats remain dated facts, never current-state assertions. */
export function lifeFactsFor(w:WorldState,npcId:string,p:Player):LifeFactView[]{
  const b=bindingOf(npcId);if(!b||!live(w,npcId)||!maySee(b,p))return [];
  const out:LifeFactView[]=[];
  for(const source of bindings()){
    if(!maySee(source,p)||source.sect?.id!==b.sect?.id)continue;
    const c=current(w,source);if(!c)continue;
    for(let k=1;k<=c.beat;k++){
      const beat=c.arc.beats[k-1]!,occurred=stamp(w,source,c.arc.arc,k);
      if(!occurred?.eventId||source.npcId!==npcId&&!beat.participants.includes(b.actor))continue;
      const state=k===c.beat?'current' as const:'past' as const;
      const line=source.npcId===npcId?(state==='current'?lineOf(w,source,p,beat):beat.followupLine?rewrite(beat.followupLine,source):undefined):undefined;
      out.push({ref:`npc_life:${source.npcId}:${c.arc.arc}:${k}`,text:rewrite(beat.rumor,source),via:source.npcId===npcId?'本人经历':'当事人亲历',source:{actor:source.npcId,arc:c.arc.arc,beat:k},eventId:occurred.eventId,state,at:occurred.at,...(line?{line}:{})});
    }
  }
  return out;
}
function expired(w:WorldState,t:LifeTrace,day:number):boolean{
  const b=bindingOf(t.npcId);if(!b)return true;
  // A switched-off, withdrawn or forbidden AI arc leaves no trace behind.
  if(isLifeAiArcNo(t.arc)&&!lifeAiArcsFor(w,b.npcId,b.actor,b.sect?'sect':'town').some(a=>a.arc===t.arc))return true;
  return t.untilDay!==undefined&&day>=t.untilDay || t.untilArc!==undefined&&t.untilBeat!==undefined&&!!stamp(w,b,t.untilArc,t.untilBeat);
}
export function lifeTracesFor(w:WorldState,loc:string,p:Player):string[]{
  const st=w.npcLife;if(!st?.layer)return [];
  return st.layer.traces.filter(t=>t.loc===loc&&!expired(w,t,st.day)&&(!t.sectId||isSectMember(p)&&selectedSectId(p)===t.sectId)).map(t=>t.text);
}
function traceFor(b:Binding,a:LifeContentArc,k:number,day:number,order:number):LifeTrace|undefined{
  const raw=a.beats[k-1]!.trace;if(!raw||raw==='—')return;
  const [slot,text,timing]=raw.split('｜');if(!slot||!text||!timing)return;
  const place=slot.split('·')[0]!;
  const department=SECT_LIFE_DEPARTMENTS[place] as SectDepartment|undefined;
  const loc=b.sect&&department?b.sect.departments[department]:!b.sect?TOWN_LIFE_LOCATIONS[place]:undefined;
  if(!loc)throw new Error('npc_life:unbound_trace:'+slot);
  const end=timing.split('→')[1]?.trim()??'';
  const t:LifeTrace={npcId:b.npcId,arc:a.arc,beat:k,slot:(b.sect?.id??'town')+':'+slot,text:rewrite(text,b),loc,
    ...(b.sect?{sectId:b.sect.id}:{}),day,order,permanent:end==='常驻'};
  const days=/^(\d+)\s*日/.exec(end);
  const later=/段([一二三])拍([1-4])/.exec(end);
  const next=/^拍([1-4])/.exec(end);
  if(days)t.untilDay=day+Number(days[1]);
  else if(later){t.untilArc=({'一':1,'二':2,'三':3} as Record<string,number>)[later[1]!]!;t.untilBeat=Number(later[2]);}
  else if(next){t.untilArc=a.arc;t.untilBeat=Number(next[1]);}
  else if(end==='段末'){t.untilArc=a.arc;t.untilBeat=4;}
  else if(!t.permanent)throw new Error('npc_life:unknown_trace_expiry:'+end);
  return t;
}
export function activateLifeLayer(w:WorldState,nowMs:number):void{
  if(!Number.isFinite(nowMs))return;
  w.npcLife??={day:realDay(nowMs),beat:{}};
  if(w.npcLife.layer)return;
  const layer:LifeLayerLedger={version:2,progress:{},traces:[],sequence:0};
  for(const [id,n] of Object.entries(w.npcLife.beat)){
    if(!legacy(id)||n<=0)continue;
    layer.progress[id]={arcs:{'1':Array.from({length:Math.min(4,n)},()=>({day:w.npcLife!.day,at:0}))}};
  }
  w.npcLife.layer=layer;markMetaChanged(w,'npcLife');
}
const sectOrTown=(b:Binding):'town'|'sect'=>b.sect?'sect':'town';
const aiArcsOfB=(w:WorldState,b:Binding)=>lifeAiArcsFor(w,b.npcId,b.actor,sectOrTown(b));
const countOf=(w:WorldState,b:Binding,arc:number)=>w.npcLife?.layer?.progress[b.npcId]?.arcs[String(arc)]?.length??0;
/** First unfinished authored step that settle would run for `b` on `day` (undefined = blocked, held, resting or finished). */
function authorStep(w:WorldState,b:Binding,day:number):{a:LifeContentArc;k:number}|undefined{
  if(!live(w,b.npcId))return;
  for(const a of arcsOf(b)){
    const count=countOf(w,b,a.arc);
    if(count===4)continue;
    const reviewed=b.sect?.life?.reviewedArcs??TOWN_LIFE_REVIEWED_ARCS;
    if(a.reviewHold&&!reviewed.includes(`${b.actor}/${a.arc}`))return;
    if(a.arc>1){const prev=stamp(w,b,a.arc-1,4);if(!prev||count===0&&day-prev.day<3)return;}
    if(a.requires?.some(r=>!happened(w,b,r))||a.aliveActors?.some(actor=>!live(w,b.cast[actor]??'')))return;
    if(a.beats[count]!.participants.some(actor=>!live(w,b.cast[actor]??'')))return;
    return {a,k:count+1};
  }
}
function authorMidArc(w:WorldState,b:Binding):boolean{return arcsOf(b).some(a=>{const n=countOf(w,b,a.arc);return n>0&&n<4;});}
function aiInProgress(w:WorldState,b:Binding):boolean{return aiArcsOfB(w,b).some(a=>{const n=countOf(w,b,a.arc);return n>0&&n<4;});}
/**
 * The AI beat to run for `b` on `day`: one AI beat per NPC per day. Default: never while an authored arc is mid-way or ready (author content wins).
 * `parallel` (settings.parallel): the author script is not consulted at all — its beats and their cadence are decided only by `authorStep`, so an
 * AI beat can share a day with an authored beat but can never move or skip one; only AI beats count toward the one-per-day rule.
 */
function aiStep(w:WorldState,b:Binding,day:number,parallel=false):{a:LifeContentArc;k:number}|undefined{
  if(!live(w,b.npcId))return;
  const arcs=aiArcsOfB(w,b);if(!arcs.length)return;
  const prog=w.npcLife?.layer?.progress[b.npcId];
  if(prog&&Object.entries(prog.arcs).some(([key,list])=>(!parallel||isLifeAiArcNo(Number(key)))&&list.some(s=>s.day>=day)))return;
  if(!parallel&&(authorMidArc(w,b)||authorStep(w,b,day)))return;
  for(const a of arcs){
    const n=countOf(w,b,a.arc);if(n===4)continue;
    if(a.beats[n]!.participants.some(actor=>!live(w,b.cast[actor]??'')))return;
    return {a,k:n+1};
  }
}
/** True while the authored script has something to say (so the AI scheduler should leave this NPC alone). */
export function lifeAuthorBusy(w:WorldState,npcId:string,day:number):boolean{
  const b=bindingOf(npcId);if(!b||!w.npcLife?.layer)return true;
  return !!authorStep(w,b,day)||authorMidArc(w,b);
}
/** An AI arc already committed for this NPC that has not finished (or has not started). */
export function lifeAiOpenArc(w:WorldState,npcId:string):boolean{
  const b=bindingOf(npcId);if(!b)return false;
  return aiArcsOfB(w,b).some(a=>countOf(w,b,a.arc)<4);
}
/** Beats of an AI arc already played (0..4); admin page only. */
export function lifeAiProgressOf(w:WorldState,npcId:string,arcNo:number):number{
  const b=bindingOf(npcId);return b?countOf(w,b,arcNo):0;
}
/** Day the NPC's latest AI arc finished (for the cooldown), or undefined. */
export function lifeAiLastFinishedDay(w:WorldState,npcId:string):number|undefined{
  const b=bindingOf(npcId);if(!b)return;
  let day:number|undefined;
  for(const a of aiArcsOfB(w,b)){const l=w.npcLife?.layer?.progress[b.npcId]?.arcs[String(a.arc)];if(l?.length===4)day=Math.max(day??0,l[3]!.day);}
  return day;
}
/** What the model may build on: recaps and texts of arcs this NPC has really finished, plus the authored script (repeat check only). */
export function lifeAiContextFor(w:WorldState,npcId:string):{recaps:LifeAiRecap[];texts:string[]}|null{
  const b=bindingOf(npcId);if(!b||!w.npcLife?.layer)return null;
  const done=allArcsOf(w,b).flatMap(a=>{
    const l=w.npcLife!.layer!.progress[b.npcId]?.arcs[String(a.arc)];
    return l?.length===4&&a.stage&&a.end?[{a,at:l[3]!.at,day:l[3]!.day}]:[];
  }).sort((x,y)=>x.day-y.day||x.at-y.at);
  const text=(a:LifeContentArc)=>[a.title,a.stage,a.end,...a.beats.flatMap(x=>[x.rumor,x.line])].join('\n');
  return {recaps:done.slice(-2).map(x=>({title:x.a.title,stage:rewrite(x.a.stage,b),end:rewrite(x.a.end,b)})),
    texts:[...authorArcTexts(b.actor,sectOrTown(b)),...done.filter(x=>isLifeAiArcNo(x.a.arc)).map(x=>text(x.a))]};
}
export function ensureLifeAi(w:WorldState,nowMs:number):NpcLifeAiLedger{
  activateLifeLayer(w,nowMs);
  if(!w.npcLife!.ai){w.npcLife!.ai=emptyLifeAiLedger(realDay(nowMs));markMetaChanged(w,'npcLife');}
  return w.npcLife!.ai!;
}
export function updateLifeAiSettings(w:WorldState,nowMs:number,patch:Partial<LifeAiSettings>):LifeAiSettings{
  const ai=ensureLifeAi(w,nowMs);
  ai.settings=parseLifeAiSettings({...ai.settings,...patch});
  markMetaChanged(w,'npcLife');return ai.settings;
}
/** Stops the arc from being read or advanced at once; its traces vanish on the next read. Facts a player already heard cannot be recalled. */
export function withdrawLifeAiArc(w:WorldState,npcId:string,arcNo:number):boolean{
  const a=w.npcLife?.ai?.arcs[npcId]?.find(x=>x.arc===arcNo);
  if(!a||a.status==='withdrawn')return false;
  a.status='withdrawn';markMetaChanged(w,'npcLife');return true;
}
/** Commits drafts the runner queued (validated off-thread) inside the synchronous world path, re-checking everything that may have changed. */
function drainLifeAi(w:WorldState,nowMs:number):void{
  const ai=w.npcLife?.ai;if(!ai)return;
  const pending=takeLifeAiPending(w);if(!pending.length)return;
  const day=realDay(nowMs);
  for(const p of pending){
    const row={at:p.at,day:p.day,npcId:p.npcId,model:p.model,inputTokens:p.inputTokens,outputTokens:p.outputTokens,latencyMs:p.latencyMs};
    if(p.kind==='reject'){ai.log.push({...row,ok:false,reasons:p.reasons,detail:p.detail,raw:p.raw});continue;}
    const b=bindingOf(p.npcId);
    const drop=(why:string)=>{ai.log.push({...row,ok:false,reasons:[],detail:['dropped:'+why],raw:JSON.stringify(p.arc)});};
    if(!b||!lifeAiActiveFor(w,p.npcId)){drop('disabled');continue;}
    if(!live(w,p.npcId)){drop('npc_gone');continue;}
    if(aiArcsOfB(w,b).some(a=>countOf(w,b,a.arc)<4)){drop('open_arc');continue;}
    const input=lifeAiDraftInputFor(p.npcId,[]);if(!input){drop('no_binding');continue;}
    const stored:StoredAiArc={id:'ai-'+(ai.seq+1),arc:LIFE_AI_ARC_BASE+ai.seq,npcId:p.npcId,createdDay:day,createdAt:nowMs,model:p.model,
      inputTokens:p.inputTokens,outputTokens:p.outputTokens,title:p.arc.title,stage:p.arc.stage,end:p.arc.end,status:'active',
      beats:p.arc.beats.map(x=>{
        // Trace text lives in a ｜-delimited cell; keep it clean.
        const scene=x.scene.replace(/[｜→]/g,'').trim();
        return {rumor:x.rumor,line:x.line,place:x.place,scene,
          participants:[...new Set(x.with.map(n=>input.actorsByName[n]).filter((a):a is string=>!!a&&Object.hasOwn(b.cast,a)))],
          trace:scene?`${x.place}·ai-${b.actor}｜${scene}｜出现 → 段末`:'—'};
      })};
    // Last gate: the forbidden list may have grown since the draft was validated.
    if(containsForbidden(stored)){drop('forbidden_term');continue;}
    ai.seq++;(ai.arcs[p.npcId]??=[]).push(stored);
    ai.log.push({...row,ok:true,reasons:[],detail:[],raw:null});
  }
  ai.log=ai.log.slice(-LIFE_AI_LOG_MAX);
  markMetaChanged(w,'npcLife');
}
/** Retention: finished arcs go 30 days after their last beat; at most three per NPC; progress of vanished arcs is dropped. */
function pruneLifeAi(w:WorldState,today:number):void{
  const ai=w.npcLife?.ai,layer=w.npcLife?.layer;if(!ai||!layer)return;
  let changed=false;
  for(const [npcId,list] of Object.entries(ai.arcs)){
    const prog=layer.progress[npcId];
    const finished=(a:StoredAiArc)=>{const l=prog?.arcs[String(a.arc)];return l?.length===4?l[3]!.day:undefined;};
    const keep=list.filter(a=>{
      const f=finished(a);
      return !(f!==undefined&&f+LIFE_AI_RETAIN_DAYS<=today)&&!(a.status==='withdrawn'&&a.createdDay+LIFE_AI_RETAIN_DAYS<=today);
    });
    while(keep.length>LIFE_AI_KEEP_PER_NPC){const i=keep.findIndex(a=>finished(a)!==undefined||a.status==='withdrawn');if(i<0)break;keep.splice(i,1);}
    if(keep.length!==list.length){changed=true;if(keep.length)ai.arcs[npcId]=keep;else delete ai.arcs[npcId];}
  }
  for(const [npcId,p] of Object.entries(layer.progress))for(const key of Object.keys(p.arcs))
    if(isLifeAiArcNo(Number(key))&&!ai.arcs[npcId]?.some(a=>String(a.arc)===key)){delete p.arcs[key];changed=true;}
  if(changed)markMetaChanged(w,'npcLife');
}
export function settleLifeLayer(w:WorldState,nowMs:number,perDay=LIFE_LAYER_PER_DAY):GameEvent[]{
  if(!Number.isFinite(nowMs))return [];
  const first=!w.npcLife;activateLifeLayer(w,nowMs);
  const st=w.npcLife!,layer=st.layer!,today=realDay(nowMs);
  const parallel=st.ai?.settings.enabled===true&&st.ai.settings.parallel===true;
  drainLifeAi(w,nowMs);
  if(first||today<=st.day)return [];
  const events:GameEvent[]=[],limit=Number.isSafeInteger(perDay)&&perDay>=1&&perDay<=19?perDay:LIFE_LAYER_PER_DAY;
  const order=(x:{r:number;b:Binding},y:{r:number;b:Binding})=>x.r-y.r||(x.b.npcId<y.b.npcId?-1:x.b.npcId>y.b.npcId?1:0);
  const run=(b:Binding,a:LifeContentArc,k:number,day:number,ai:boolean)=>{
    const progress=layer.progress[b.npcId]??={arcs:{}};
    (progress.arcs[String(a.arc)]??=[]).push({day,at:nowMs,worldDay:w.day});
    if(!ai&&a.arc===1&&!b.sect&&NPC_LIFE_ARCS[b.actor])st.beat[b.npcId]=k;
    layer.traces=layer.traces.filter(t=>!expired(w,t,day));
    // An AI trace is only left where the NPC really is; the model's place word is never trusted on its own.
    let trace:LifeTrace|undefined;
    if(!ai)trace=traceFor(b,a,k,day,++layer.sequence);
    else{try{const t=traceFor(b,a,k,day,layer.sequence+1);if(t&&t.loc===w.npc[b.npcId]!.loc){layer.sequence++;trace=t;}}catch{/* unmapped place: no trace */}}
    if(trace){
      layer.traces=layer.traces.filter(t=>t.slot!==trace!.slot);layer.traces.push(trace);
      const permanent=layer.traces.filter(t=>t.loc===trace!.loc&&t.permanent).sort((x,y)=>x.order-y.order);
      const drop=new Set(permanent.slice(0,Math.max(0,permanent.length-LIFE_TRACE_PERMANENT_LIMIT)));
      layer.traces=layer.traces.filter(t=>!drop.has(t));
    }
    events.push({t:'sys',text:rewrite(a.beats[k-1]!.rumor,b),loc:w.npc[b.npcId]!.loc,
      // Internal scoped audit rows cannot enter public logs/rumors/Knowledge. Members read the committed ledger.
      // AI arcs (D-NPC-LIFE-AI-01 D3) are internal rows in town and sect alike.
      ...(ai?{audience:'self' as const,actor:'npc-life-ai'}:b.sect?{audience:'self' as const,actor:`npc-life-sect:${b.sect.id}`}:{audience:'world' as const,npcId:b.npcId,knowledgeSource:'world_daily' as const}),
      npcLife:{npcId:b.npcId,arc:a.arc,beat:k,...(b.sect?{sectId:b.sect.id}:{})}});
  };
  for(let day=Math.max(st.day+1,today-2);day<=today;day++){
    layer.traces=layer.traces.filter(t=>!expired(w,t,day));
    const candidates=bindings().flatMap(b=>{
      // An AI arc already under way is not interrupted (author content resumes after it) — unless it runs in parallel with the author script.
      if(!parallel&&aiInProgress(w,b))return [];
      const s=authorStep(w,b,day);
      return s?[{b,a:s.a,k:s.k,r:draw(w,'world-event',b.npcId,day,'life-pick')}]:[];
    }).sort(order).slice(0,limit);
    for(const {b,a,k} of candidates)run(b,a,k,day,false);
    if(st.ai?.settings.enabled){
      const picks=bindings().flatMap(b=>{
        const s=aiStep(w,b,day,parallel);
        return s?[{b,a:s.a,k:s.k,r:draw(w,'world-event',b.npcId,day,'life-ai-beat')}]:[];
      }).sort(order).slice(0,st.ai.settings.dailyBeats);
      for(const {b,a,k} of picks)run(b,a,k,day,true);
    }
  }
  st.day=today;layer.traces=layer.traces.filter(t=>!expired(w,t,today));pruneLifeAi(w,today);markMetaChanged(w,'npcLife');return events;
}
/** Called inside Runtime's original transaction, after Repository event IDs exist. */
export function linkLifeEvents(w:WorldState,events:readonly GameEvent[],ids:readonly number[],committedAt?:number):void{
  for(let i=0;i<events.length;i++){
    const r=events[i]!.npcLife,id=ids[i];if(!r||!Number.isSafeInteger(id)||id!<=0)continue;
    const occurred=w.npcLife?.layer?.progress[r.npcId]?.arcs[String(r.arc)]?.[r.beat-1];
    if(occurred){occurred.eventId=id;if(Number.isSafeInteger(committedAt)&&committedAt!>=0)occurred.at=committedAt!;markMetaChanged(w,'npcLife');}
  }
}
export function lifeRumorsFor(w:WorldState,p:Player):Rumor[]{
  const out:Rumor[]=[];
  for(const b of bindings()){
    if(!b.sect||!maySee(b,p)||!Object.hasOwn(b.sect.locations,p.loc))continue;
    const c=current(w,b);if(!c)continue;
    // D-NPC-LIFE-AI-01 D3: AI-written arcs never become sect rumors in v1.
    if(isLifeAiArcNo(c.arc.arc))continue;
    const s=stamp(w,b,c.arc.arc,c.beat);
    if(s?.eventId)out.push({day:s.worldDay??w.day,text:rewrite(c.arc.beats[c.beat-1]!.rumor,b),causeEventId:s.eventId});
  }
  return out.sort((a,b)=>b.causeEventId-a.causeEventId);
}
export function lifeAwayNews(w:WorldState,p:Player,lastSeen:number,returnAt=Infinity):Array<{npcId:string;text:string;eventId:number}>{
  const out:Array<{npcId:string;text:string;eventId:number}>=[];
  for(const b of bindings()){
    if(!maySee(b,p)||(b.sect?!Object.hasOwn(b.sect.locations,p.loc):w.npc[b.npcId]?.loc!==p.loc))continue;
    let latest:{arc:LifeContentArc;beat:number;eventId:number}|undefined;
    for(const arc of allArcsOf(w,b))for(let beat=1;beat<=4;beat++){
      const s=stamp(w,b,arc.arc,beat);
      if(s?.eventId&&s.at>lastSeen&&s.at<=returnAt&&(!latest||s.eventId>latest.eventId))latest={arc,beat,eventId:s.eventId};
    }
    if(latest)out.push({npcId:b.npcId,text:rewrite(latest.arc.beats[latest.beat-1]!.rumor,b),eventId:latest.eventId});
  }
  return out.sort((a,b)=>a.eventId-b.eventId);
}
export function mergeLifeAwayNews(w:WorldState,p:Player,lastSeen:number,news:readonly {id:number;text:string}[],returnAt=Infinity):string[]{
  const ids=new Set(Object.values(w.npcLife?.layer?.progress??{}).flatMap(p=>Object.values(p.arcs).flatMap(a=>a.flatMap(s=>s.eventId?[s.eventId]:[]))));
  return [...news.filter(r=>!ids.has(r.id)),...lifeAwayNews(w,p,lastSeen,returnAt).map(r=>({id:r.eventId,text:r.text}))]
    .sort((a,b)=>a.id-b.id).slice(-5).map(r=>r.text);
}
/** Authored arcs plus every stored AI arc (any status): progress is kept for withdrawn arcs until retention removes them. */
function parseArcsOf(b:Binding,ai?:NpcLifeAiLedger):LifeContentArc[]{
  return [...arcsOf(b),...(ai?.arcs[b.npcId]??[]).map(x=>lifeAiStoredToArc(x,b.actor,b.sect?'sect':'town'))];
}
/** Closed parser rechecks source refs, lengths, order, dates and copied-sect bindings. */
export function parseLifeLayer(raw:unknown,day:number,ai?:NpcLifeAiLedger):LifeLayerLedger|undefined{
  if(!raw||typeof raw!=='object'||Array.isArray(raw))return;
  const o=raw as Record<string,unknown>;
  if(o.version!==2||!o.progress||typeof o.progress!=='object'||Array.isArray(o.progress))return;
  const out:LifeLayerLedger={version:2,progress:{},traces:[],sequence:0};
  for(const id of Object.keys(o.progress)){
    const b=bindingOf(id);if(!b)continue;
    const p=(o.progress as Record<string,{arcs?:unknown}>)[b.npcId];
    if(!p?.arcs||typeof p.arcs!=='object'||Array.isArray(p.arcs))continue;
    const arcs:Record<string,LifeOccurrence[]>={};
    for(const a of parseArcsOf(b,ai)){
      const list=(p.arcs as Record<string,unknown>)[String(a.arc)];if(!Array.isArray(list)||list.length>4)continue;
      const clean:LifeOccurrence[]=[];
      for(const row of list){
        if(!row||typeof row!=='object'||!Number.isSafeInteger(row.day)||row.day<0||row.day>day||!Number.isSafeInteger(row.at)||row.at<0||clean.some(s=>s.day>row.day))break;
        clean.push({day:row.day,at:row.at,...(Number.isSafeInteger(row.worldDay)&&row.worldDay>=1?{worldDay:row.worldDay}:{}),...(Number.isSafeInteger(row.eventId)&&row.eventId>0?{eventId:row.eventId}:{})});
      }
      if(clean.length!==list.length)continue;
      if(a.arc>1&&!isLifeAiArcNo(a.arc)&&clean.length&&arcs[String(a.arc-1)]?.length!==4)continue;
      arcs[String(a.arc)]=clean;
    }
    if(Object.keys(arcs).length)out.progress[b.npcId]={arcs};
  }
  // Trace text/location are regenerated from the exact authored source, never trusted from JSON.
  if(Array.isArray(o.traces))for(const r of o.traces.slice(0,256)){
    if(!r||typeof r!=='object'||!Number.isSafeInteger(r.order)||r.order<1)continue;
    const b=bindingOf(r.npcId),a=b?parseArcsOf(b,ai).find(x=>x.arc===r.arc):undefined;
    if(!b||!a||!Number.isInteger(r.beat)||r.beat<1||r.beat>4||!Object.hasOwn(out.progress,b.npcId))continue;
    const occurrence=out.progress[b.npcId]!.arcs[String(r.arc)]?.[r.beat-1];
    if(!occurrence)continue;
    // A tampered AI trace cell must cost that one trace, never the whole load.
    let t:LifeTrace|undefined;
    try{t=traceFor(b,a,r.beat,occurrence.day,r.order);}catch(e){if(!isLifeAiArcNo(r.arc))throw e;continue;}
    if(!t||out.traces.some(x=>x.slot===t!.slot))continue;
    out.traces.push(t);out.sequence=Math.max(out.sequence,t.order);
  }
  if(Number.isSafeInteger(o.sequence)&&Number(o.sequence)>=out.sequence)out.sequence=Number(o.sequence);
  out.traces.sort((a,b)=>a.order-b.order||a.slot.localeCompare(b.slot));
  for(const loc of new Set(out.traces.map(t=>t.loc))){
    const keep=new Set(out.traces.filter(t=>t.loc===loc&&t.permanent).slice(-LIFE_TRACE_PERMANENT_LIMIT));
    out.traces=out.traces.filter(t=>t.loc!==loc||!t.permanent||keep.has(t));
  }
  return out;
}
