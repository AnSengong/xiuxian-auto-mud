import type {GameEvent,WorldState} from '../types.ts';
import {knowledgeVisibleTo,isKnowledgeExpired,learnKnowledge} from '../facts.ts';
import type {CompiledConfiguration} from './validation.ts';
import type {RuleAuthority,RulePermit} from './authorization.ts';
import type {RuleCandidate,SimulationResult} from './contracts.ts';
import type {SimulationReadPort} from './ports.ts';

/** Must run within Runtime's world-snapshot transaction; caller persists returned events there. */
export function exchangeRuleFact(w:WorldState,from:CompiledConfiguration,to:CompiledConfiguration,c:RuleCandidate,token:RulePermit,
  authority:RuleAuthority,fromRead:SimulationReadPort,toRead:SimulationReadPort):SimulationResult<readonly GameEvent[]> {
  if(c.command.action!=='exchange_known_fact'||c.command.targetNpcId!==to.binding.id||c.command.source.kind!=='event')return {ok:false,reason:'unsupported_executor'};
  if(!authority.permissions(to).includes('rule_life')||!authority.permissions(to).includes('known_fact_exchange'))return {ok:false,reason:'unreviewed'};
  const checked=authority.consume(token,from,c,fromRead);if(!checked.ok)return checked;
  const s=toRead.snapshot(to.binding);if(!s.ok)return s;
  const other=s.value;
  if(other.npcId!==to.binding.id||other.configRevision!==to.revision||other.worldTick!==w.tick||other.departed||other.asleep||other.headingHome
    ||other.strongOwners.length||other.actorAt!==c.actorAt||!to.binding.allowedLocations.includes(other.actorAt)
    ||w.npc[from.binding.id]?.loc!==c.actorAt||w.npc[to.binding.id]?.loc!==c.actorAt||w.npc[to.binding.id]?.departed)return {ok:false,reason:'owner_conflict'};
  const eventId=c.command.source.eventId;
  if(!fromRead.verifySource(from.binding.id,c.command.source).ok)return {ok:false,reason:'source_invalid'};
  const k=knowledgeVisibleTo(w,from.binding.id,null).find(k=>k.ref.kind==='event'&&k.ref.id===eventId&&k.state!=='doubted'
    &&k.learnedAt<=w.tick&&!isKnowledgeExpired(k,w.tick)&&!!k.origin&&!k.origin.aboutPlayer
    &&['world_seed','world_daily','npc_routine','world_evolution','world_vars','npc_intent','world_incident'].includes(k.origin.source));
  if(!k)return {ok:false,reason:'source_invalid'};
  if(knowledgeVisibleTo(w,to.binding.id,null).some(x=>x.ref.kind==='event'&&x.ref.id===eventId&&!isKnowledgeExpired(x,w.tick)&&x.state!=='doubted'))return {ok:false,reason:'already_completed'};
  if(!learnKnowledge(w,to.binding.id,{ref:k.ref,perceived:k.perceived,importance:k.importance,origin:k.origin,
    ...(k.topic?{topic:k.topic}:{}),sourceType:'heard',sourceRef:{kind:'npc',id:from.binding.id},sourceEventId:eventId,
    confidence:Math.min(k.confidence,.85),learnedAt:w.tick,learnedLoc:c.actorAt,...(k.ttl===undefined?{}:{ttl:k.learnedAt+k.ttl-w.tick})}))return {ok:false,reason:'source_invalid'};
  return {ok:true,value:[{t:'sys',text:'两人交流了一则有出处的见闻。',audience:'scene',loc:c.actorAt,causeEventId:eventId}]};
}
