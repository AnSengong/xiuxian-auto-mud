/** LW-2: a bounded read-only projection of this NPC's visible beliefs. */
import type {NpcKnowledgeView,Player,WorldState} from '../types.ts';
import {knowledgeVisibleTo} from '../facts.ts';
import {LOCATIONS} from '../world-data.ts';
import {npcDefOf} from '../npc-registry.ts';
import {WORLD_EVENT_TEMPLATES} from '../npc-action.ts';

export interface NewsSourceContext {readonly id:number;readonly tick:number;readonly loc:string;}
export type NewsSources=Readonly<Record<number,NewsSourceContext>>;
export interface NewsQuery {kind:'news'|'resource';locationId?:string;}
const GENERAL=new Set(['最近有什么消息','最近有什么见闻','最近有什么动静','最近发生了什么','听说有什么消息']);
const RESOURCE=new Set(['最近有什么资源消息','资源有什么消息','最近有什么药材消息','药材有什么消息']);
const SUPPLY_TEXTS=new Set(['chenyaoshi','zhaotieshan','huolang'].flatMap(id=>WORLD_EVENT_TEMPLATES[id]?.map(x=>x.text)??[]));
export function newsQueryOf(text:string):NewsQuery|null {
 if(typeof text!=='string'||text.length>64)return null;
 const clean=text.replace(/[\s？?。！!]/g,'');
 if(GENERAL.has(clean))return {kind:'news'};
 if(RESOURCE.has(clean))return {kind:'resource'};
 for(const [id,loc] of Object.entries(LOCATIONS))if(clean===loc.name+'有什么消息')return {kind:'news',locationId:id};
 return null;
}
export function newsCandidatesFor(world:WorldState,npcId:string,viewerId:string,text:string):NpcKnowledgeView[] {
 const query=newsQueryOf(text);if(!query)return [];
 const candidates=knowledgeVisibleTo(world,npcId,viewerId).filter(k=>
  k.ref.kind==='event'&&k.ref.id===k.sourceEventId&&Number.isSafeInteger(k.sourceEventId)&&k.sourceEventId!>0
  &&k.origin?.aboutPlayer===undefined&&['npc_intent','world_daily','world_evolution','world_vars','world_incident'].includes(k.origin?.source??'')
  // Legacy daily world broadcasts are not evidence that this NPC witnessed a local fact.
  &&!(k.sourceType==='public'&&k.origin?.source==='world_daily')
  &&(query.kind!=='resource'||(k.origin?.source==='world_daily'&&SUPPLY_TEXTS.has(k.perceived))));
 candidates.sort((a,b)=>b.sourceEventId!-a.sourceEventId!||b.confidence-a.confidence);
 const seen=new Set<number>();return candidates.filter(k=>{if(seen.has(k.sourceEventId!))return false;seen.add(k.sourceEventId!);return true;}).slice(0,3);
}
export function newsReplyFor(world:WorldState,npcId:string,player:Player,text:string,sources:NewsSources):string|null {
 const query=newsQueryOf(text);if(!query)return null;
 const candidates=newsCandidatesFor(world,npcId,player.id,text),lines:string[]=[];
 for(const k of candidates){
  const source=sources[k.sourceEventId!];
  if(!source||source.id!==k.sourceEventId||!Number.isSafeInteger(source.tick)||source.tick<0||source.tick>world.tick
   ||!LOCATIONS[source.loc]||(query.locationId&&source.loc!==query.locationId))continue;
  const ago=world.tick-source.tick;const when=ago===0?'方才':ago+'时辰前';
  const from=k.sourceRef.kind==='npc'?npcDefOf(world,k.sourceRef.id??'')?.name:undefined;
  const lead=from?'听'+from+'说':k.sourceType==='public'?'外头传开的消息是':'我见过一件事';
  const belief=Array.from(k.perceived).slice(0,100).join('');
  lines.push(lead+'：'+when+'在'+LOCATIONS[source.loc]!.name+'，'+belief);
 }
 return lines.length?'“'+lines.join(' ')+'”':candidates.length?'“这件事的来处记不清，我不敢乱说。”':'“我还没听说能确实转述的消息。”';
}
