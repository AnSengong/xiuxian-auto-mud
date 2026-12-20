/** Reviewed rule-only two-NPC exchange. Pure rule ports; no model/DB writes. */
import type { GameEvent, NpcKnowledgeView, WorldState } from '../types.ts';
import { knowledgeVisibleTo, isKnowledgeExpired, learnKnowledge } from '../facts.ts';
import { livingWorldActorAvailable } from './intent-capability.ts';
import { npcDefOf } from '../npc-registry.ts';
import { npcHasActiveSocialSession, dutyOf } from '../social.ts';
import { NPC_LIFE_ARCS } from '../data/npc-life.ts';
import { markMetaChanged } from '../persistence-change.ts';
import { isAsleep, headingHome } from '../npc-schedule.ts';
import { isEscorted } from '../escort.ts';
import { npcDutyOf } from '../sect-duty-schedule.ts';

export const SOCIAL_ZHAO = 'zhaotieshan';
export const SOCIAL_WANG = 'wangzhanggui';
export const SOCIAL_EXCHANGE_KEY = 'npc_social_exchange_v1';
export const SOCIAL_GOAL_TTL = 24;
export type SocialTopic = 'ordered' | 'in_transit' | 'arrived';
export type SocialResponse = 'arrived' | 'in_transit' | 'unknown' | 'refused';
export const SOCIAL_TOPIC_TEXT: Readonly<Record<SocialTopic, string>> = Object.freeze({
  ordered: NPC_LIFE_ARCS[SOCIAL_WANG]![1]!.rumor,
  in_transit: NPC_LIFE_ARCS[SOCIAL_WANG]![2]!.rumor,
  arrived: NPC_LIFE_ARCS[SOCIAL_WANG]![3]!.rumor,
});
export interface SocialSource {
  id: number; tick: number; topic: SocialTopic; text: string;
  audience: string; actor: string | null; kind: string;
}
export type SocialSources = ReadonlyMap<number, Readonly<SocialSource>>;
export interface SocialMovementProposal {rootId:number;actorAt:string;targetLocation:string;basedOnTick:number}
export interface SocialMovementOutcome {ok:boolean;reason:string;movedId?:string}
export interface SocialGoal {
  rootId: number; startedAt: number; deadline: number;
  stage: 'travel' | 'ask' | 'answer' | 'decide' | 'return' | 'done' | 'cancelled';
  response?: SocialResponse; answerId?: number; reason?: string; yieldUntil?: number;
}
export interface SocialLedger {
  version: 1; lastTick: number; lastRootId: number; goal: SocialGoal | null; invalid?: true;
  /** Actual scene event IDs witnessed by server-online players; bounded private replay projection. */
  witnesses?: Record<string,number[]>;
}
const EMPTY: ReadonlySet<string> = new Set<string>();
const terminal = (g: SocialGoal) => g.stage === 'done' || g.stage === 'cancelled';
const uint = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const invalid = (): SocialLedger => ({ version: 1, lastTick: 0, lastRootId: 0, goal: null, invalid: true });

/** A corrupt saved ledger locks the capability, rather than resetting its dedup highwater. */
export function parseSocialLedger(raw: string | undefined): SocialLedger | undefined {
  if (raw === undefined || raw === '') return undefined;
  try {
    const v: unknown = JSON.parse(raw);
    if (!object(v) || Object.keys(v).some(k => !['version','lastTick','lastRootId','goal','invalid','witnesses'].includes(k))
      || v.version !== 1 || !uint(v.lastTick) || !uint(v.lastRootId)) return invalid();
    if (v.invalid === true) return invalid();
    if (v.invalid !== undefined) return invalid();
    if(v.witnesses!==undefined&&(!object(v.witnesses)||Object.keys(v.witnesses).length>128
      ||Object.entries(v.witnesses).some(([id,events])=>!id||id.length>128||!Array.isArray(events)||events.length>32
        ||events.some(e=>!uint(e)||e===0)||new Set(events).size!==events.length)))return invalid();
    const g = v.goal;
    if (g !== null) {
      if (!object(g) || Object.keys(g).some(k => !['rootId','startedAt','deadline','stage','response','answerId','reason','yieldUntil'].includes(k))
        || !uint(g.rootId) || g.rootId === 0 || g.rootId !== v.lastRootId || !uint(g.startedAt)
        || !uint(g.deadline) || g.deadline !== g.startedAt + SOCIAL_GOAL_TTL || v.lastTick < g.startedAt
        || !['travel','ask','answer','decide','return','done','cancelled'].includes(String(g.stage))
        || (g.response !== undefined && !['arrived','in_transit','unknown','refused'].includes(String(g.response)))
        || (g.answerId !== undefined && (!uint(g.answerId) || g.answerId === 0))
        || (g.reason !== undefined && (typeof g.reason !== 'string' || g.reason.length > 80))
        || (g.yieldUntil !== undefined && !uint(g.yieldUntil))) return invalid();
      if (['decide','return','done'].includes(String(g.stage)) && g.response === undefined) return invalid();
      if (['arrived','in_transit'].includes(String(g.response)) && g.answerId === undefined) return invalid();
    }
    return v as unknown as SocialLedger;
  } catch { return invalid(); }
}
export function serializeSocialLedger(v: SocialLedger | undefined): string {
  if (!v) return '';
  const raw = JSON.stringify(v), parsed = parseSocialLedger(raw);
  if (!parsed || (parsed.invalid && !v.invalid)) throw new Error('invalid NPC social ledger');
  return raw;
}
function dirty(w: WorldState) { markMetaChanged(w, 'npcSocialExchange'); }
function reviewed(w: WorldState): boolean {
  return [SOCIAL_ZHAO, SOCIAL_WANG].every(id => !!w.npc[id] && !w.npc[id]!.departed && npcDefOf(w,id)?.tier === 1);
}
function available(w: WorldState, id: string): boolean {
  return livingWorldActorAvailable(w,id) && !npcHasActiveSocialSession(w,id)
    && (w.npcSocialExchange?.goal?.yieldUntil ?? -1) < w.tick;
}
function known(w: WorldState, id: string, sources: SocialSources): { k: NpcKnowledgeView; f: Readonly<SocialSource> }[] {
  return knowledgeVisibleTo(w,id,null).flatMap(k => {
    if (k.ref.kind !== 'event' || k.origin?.source !== 'world_daily' || k.state === 'doubted'
      || isKnowledgeExpired(k,w.tick) || k.learnedAt > w.tick) return [];
    const f = sources.get(k.ref.id);
    return f && f.id === k.sourceEventId && f.tick >= 0 && f.tick <= w.tick && f.tick <= k.learnedAt
      && f.kind === 'sys' && f.actor === null && (f.audience === 'world' || f.audience === 'scene')
      && Object.hasOwn(SOCIAL_TOPIC_TEXT,f.topic) && f.text === SOCIAL_TOPIC_TEXT[f.topic] && f.text === k.perceived
      ? [{k,f}] : [];
  });
}
function emit(w: WorldState, events: GameEvent[], id: string, text: string, sourceId: number, kind: 'say'|'sys' = 'say') {
  events.push({ t: kind, text, loc: w.npc[id]!.loc, npcId: id,
    npcSocialExchange:true,
    ...(kind === 'say' ? { speaker: npcDefOf(w,id)!.name } : {}), audience: 'scene', causeEventId: sourceId,
    presentAtEmission: Object.keys(w.npc).filter(n => w.npc[n]!.loc === w.npc[id]!.loc).sort() });
}
function cancel(w: WorldState, events: GameEvent[], reason: string) {
  const g=w.npcSocialExchange!.goal!; g.stage='cancelled';g.reason=reason;dirty(w);
  if(w.npc[SOCIAL_ZHAO])emit(w,events,SOCIAL_ZHAO,'赵铁山暂时把打听的事搁下，先顾眼前的事。',g.rootId,'sys');
}
/** Reservation only prevents ordinary random movement/work, never duty, escort or sleep. */
export function socialExchangeActors(w: WorldState): ReadonlySet<string> {
  const l=w.npcSocialExchange,g=l?.goal;
  if(!w.npcSocialExchangeEnabled||l?.invalid||!g||terminal(g)||!reviewed(w)||w.tick>g.deadline)return EMPTY;
  return new Set([SOCIAL_ZHAO,SOCIAL_WANG].filter(id=>available(w,id)));
}
/** Prepare from the previous committed goal; only worldTick may execute the returned Intent. */
export function prepareSocialMovement(w: WorldState,sources: SocialSources,conflicts:readonly {actorId:string}[]):SocialMovementProposal|null {
  const l=w.npcSocialExchange,g=l?.goal;
  if(!w.npcSocialExchangeEnabled||l?.invalid||!g||!['travel','return'].includes(g.stage)||!reviewed(w)
    ||w.tick>g.deadline||!available(w,SOCIAL_ZHAO)||conflicts.some(i=>i.actorId===SOCIAL_ZHAO)
    ||!known(w,SOCIAL_ZHAO,sources).some(x=>x.f.id===g.rootId&&x.f.topic==='ordered'))return null;
  const destination=g.stage==='travel'?'jiushi':'tiepu';
  if(w.npc[SOCIAL_ZHAO]!.loc!==(g.stage==='travel'?'tiepu':'jiushi'))return null;
  return {rootId:g.rootId,actorAt:w.npc[SOCIAL_ZHAO]!.loc,targetLocation:destination,basedOnTick:w.tick};
}
/** One autonomous phase per timer boundary, in Runtime's world+event transaction. */
export function tickSocialExchange(w: WorldState,sources: SocialSources,events:GameEvent[],own:SocialMovementOutcome|null):void {
  if(!w.npcSocialExchangeEnabled||w.npcSocialExchange?.invalid)return;
  let l=w.npcSocialExchange,g=l?.goal;
  if(l&&w.tick<=l.lastTick)return;
  if(own&&l&&g){
    l.lastTick=w.tick;dirty(w);
    if(!own.ok||own.movedId!==SOCIAL_ZHAO){cancel(w,events,`movement_${own.reason}`);return;}
    if(g.stage==='travel')g.stage='ask';else if(g.stage==='return'){g.stage='done';g.reason='returned_to_work';}
    return;
  }
  if(!g||terminal(g)){
    if(!reviewed(w)||!available(w,SOCIAL_ZHAO)||w.npc[SOCIAL_ZHAO]!.loc!=='tiepu')return;
    const root=known(w,SOCIAL_ZHAO,sources).filter(x=>x.f.topic==='ordered'&&x.f.id>(l?.lastRootId??0))
      .sort((a,b)=>b.f.id-a.f.id)[0];
    if(!root)return;
    g={rootId:root.f.id,startedAt:w.tick,deadline:w.tick+SOCIAL_GOAL_TTL,stage:'travel'};
    l={version:1,lastTick:w.tick,lastRootId:root.f.id,goal:g,...(l?.witnesses?{witnesses:l.witnesses}:{})};w.npcSocialExchange=l;dirty(w);
    emit(w,events,SOCIAL_ZHAO,'赵铁山惦记起王掌柜那批南边酒货，打算抽空去问个近况。',g.rootId,'sys');return;
  }
  l!.lastTick=w.tick;dirty(w);
  if(w.tick>g.deadline){cancel(w,events,'goal_expired');return;}
  if(!reviewed(w)){cancel(w,events,'participant_unavailable');return;}
  if(!known(w,SOCIAL_ZHAO,sources).some(x=>x.f.id===g!.rootId&&x.f.topic==='ordered')){cancel(w,events,'root_unavailable');return;}
  if(g.stage==='return'&&w.npc[SOCIAL_ZHAO]!.loc==='tiepu'){
    g.stage='done';g.reason='returned_by_schedule';return;
  }
  if(g.stage==='travel'&&w.npc[SOCIAL_ZHAO]!.loc!=='tiepu'){cancel(w,events,'actor_left');return;}
  if(!available(w,SOCIAL_ZHAO))return;
  if(['travel','return'].includes(g.stage))return; // A priority conflict waits for the next timer boundary.
  if(w.npc[SOCIAL_ZHAO]!.loc!=='jiushi'){cancel(w,events,'actor_left');return;}
  if(w.npc[SOCIAL_WANG]!.loc!=='jiushi'||isAsleep(w,SOCIAL_WANG)||headingHome(w,SOCIAL_WANG)
    ||isEscorted(w,SOCIAL_WANG)||npcDutyOf(w,SOCIAL_WANG))return;
  // Player conversation always wins; time-limited reservation yields rather than talking over them.
  if(npcHasActiveSocialSession(w,SOCIAL_WANG))return;
  if(g.stage==='ask'){
    emit(w,events,SOCIAL_ZHAO,'王掌柜，上回听说你托人往南边订酒，那批货如今有消息了么？',g.rootId);
    // One synchronous rule exchange is one phase; it may contain both speakers' turns.
    g.stage='answer';
  }
  if(g.stage==='answer'){
    if(dutyOf(w,SOCIAL_WANG).busy>=2||(w.npc[SOCIAL_WANG]!.currentGoals?.length??0)>0){
      g.response='refused';emit(w,events,SOCIAL_WANG,'手头正忙，这会儿顾不上细说，改日再聊。',g.rootId);
    }
    else{
      const root=sources.get(g.rootId)!;
      const answer=known(w,SOCIAL_WANG,sources).filter(x=>x.f.tick>=root.tick&&x.f.topic!=='ordered')
        .sort((a,b)=>b.f.id-a.f.id)[0];
      if(!answer){g.response='unknown';emit(w,events,SOCIAL_WANG,'眼下没有我能说准的新消息，不能拿猜的答你。',g.rootId);}
      else{
        g.response=answer.f.topic==='arrived'?'arrived':'in_transit';g.answerId=answer.f.id;
        const k=answer.k;
        if(!learnKnowledge(w,SOCIAL_ZHAO,{ref:k.ref,perceived:k.perceived,confidence:Math.min(k.confidence,.85),
          importance:k.importance,sourceType:'heard',sourceRef:{kind:'npc',id:SOCIAL_WANG},sourceEventId:answer.f.id,
          learnedAt:w.tick,learnedLoc:'jiushi',origin:k.origin,
          ...(k.ttl===undefined?{}:{ttl:k.learnedAt+k.ttl-w.tick})}))throw new Error('social knowledge rejected');
        emit(w,events,SOCIAL_WANG,NPC_LIFE_ARCS[SOCIAL_WANG]![g.response==='arrived'?3:2]!.line,answer.f.id);
      }
    }
    g.stage='decide';return;
  }
  if(g.stage==='decide'){
    const answer=known(w,SOCIAL_ZHAO,sources).find(x=>x.f.id===g!.answerId);
    if(g.response==='arrived'&&answer?.f.topic==='arrived'){
      emit(w,events,SOCIAL_ZHAO,'既然货已到了，我便留一会儿，再与你商议。',g.answerId!);
      g.stage='done';g.reason='stayed_to_discuss';
    }else{
      emit(w,events,SOCIAL_ZHAO,g.response==='refused'?'你先忙，我回铁铺，改日再问。':'还没有能让我留下的确切消息，我先回铁铺。',g.rootId);
      g.stage='return';
    }
  }
}
export function noteSocialPlayerTalk(w:WorldState,id:string):void{
  const g=w.npcSocialExchange?.goal;
  if(w.npcSocialExchangeEnabled&&g&&!terminal(g)&&[SOCIAL_ZHAO,SOCIAL_WANG].includes(id)){
    g.yieldUntil=w.tick+2;dirty(w);
  }
}
/** Store observer links, never duplicate the scene event or infer a witness from a later visit. */
export function recordSocialWitness(w:WorldState,playerId:string,ids:readonly number[]):void{
  const l=w.npcSocialExchange;
  if(!l||l.invalid||!playerId||playerId.length>128||ids.some(id=>!uint(id)||id===0))return;
  const prior=l.witnesses??{};
  const previous=Object.hasOwn(prior,playerId)?prior[playerId]!:[];
  const witnessed=[...new Set([...previous,...ids])].sort((a,b)=>a-b).slice(-32);
  const entries=Object.entries(prior).filter(([id])=>id!==playerId);
  entries.push([playerId,witnessed]);
  entries.sort((a,b)=>(b[1].at(-1)??0)-(a[1].at(-1)??0)||a[0].localeCompare(b[0],'en'));
  l.witnesses=Object.fromEntries(entries.slice(0,128));dirty(w);
}
/** Historical report only; this never advances the autonomous goal or creates world facts. */
export function socialExchangeFollowup(w:WorldState,id:string,text:string):string|null{
  const g=w.npcSocialExchange?.goal;
  if(!w.npcSocialExchangeEnabled||w.npcSocialExchange?.invalid||!g||![SOCIAL_ZHAO,SOCIAL_WANG].includes(id)
    ||!/刚才.{0,10}(聊|说|问)|酒货.{0,8}(打听|聊)|(?:赵铁山|王掌柜).{0,8}(聊了什么|说了什么|问了什么)/.test(text))return null;
  if(id===SOCIAL_ZHAO){
    if(g.response==='arrived')return g.reason==='stayed_to_discuss'
      ?'我问过那批南边酒货。当时掌柜说已经到了，我便留下商议。'
      :'我问过那批南边酒货，当时掌柜说已经到了。后面的事还得再商量。';
    if(g.response==='in_transit')return '我问过那批南边酒货。当时掌柜说还在路上，我打算先回铁铺。';
    if(g.response==='refused')return '掌柜当时忙得顾不上细说，我便想着改日再问。';
    if(g.response==='unknown')return '掌柜也没有能说准的新消息，这事便先搁着。';
    return g.stage==='cancelled'?'打听的事暂时搁下了，先顾眼前的事。':'我惦记着那批南边酒货，正想找掌柜打听。';
  }
  if(g.response==='arrived')return '铁山来问那批酒货，我告诉他当时已经到店，封泥还留着。';
  if(g.response==='in_transit')return '铁山来问酒货，我告诉他当时南边回了信，路上还要些时日。';
  if(g.response==='refused')return '铁山来问时我正忙，便让他改日再聊。';
  if(g.response==='unknown')return '铁山来问过，我没有能说准的新消息，就如实告诉他了。';
  return ['answer','decide','return','done'].includes(g.stage)?'铁山刚来打听那批南边酒货。':'眼下还没与铁山说上这件事。';
}
