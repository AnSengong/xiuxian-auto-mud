/**
 * 「活世界」引擎核心状态机：事件源筛选、机缘槽位与冷却、断点判断、事件链视图与旧模式回退。
 * 纯规则 + 只读世界状态；LLM 提案与结算分别在 free-encounter.ts / world-event-settlement.ts。
 */
import { inquiryFor } from './world-inquiry.ts';
import { PROMOTE_RELATION_SCORE } from '../domain/npc-promotion.ts';
import { activeIncident } from '../domain/incident.ts';
import { INCIDENTS } from '../domain/data/incidents.ts';
import { INCIDENT_KINDS } from '../domain/types.ts';
import { FACTION_VARS } from '../domain/quest-opportunity.ts';
import { displayNameOf, knowsNpc } from '../domain/acquaintance.ts';
import { isKnowledgeExpired, knowledgeVisibleTo, sameFactRef } from '../domain/facts.ts';
import { relationBand, relationOf } from '../domain/relations.ts';
import { ruleEventRow } from '../db/repositories/event-repo.ts';
import type { ActiveChain } from '../db/repositories/llm-world-state-repo.ts';
import { transaction } from '../db/driver.ts';
import { appendEventsWithIds, evolutionReceiptByEventId, visibleEventIdsAmong } from '../db/repositories/event-repo.ts';
import { loadPlayerById, savePlayer } from '../db/repositories/player-repo.ts';
import { ASPIRATIONS, chronicleOf, isAspiration, progressOf, recentDecisions,
  saveProgress, type WorldProgress } from '../db/repositories/llm-world-state-repo.ts';
import { hasLegacyFallback, tryLegacyFallback } from '../domain/encounter.ts';
import { opportunitiesOf } from '../domain/quest-opportunity.ts';
import { bandOf } from '../domain/world-evolution.ts';
import { isNpcAliveAt } from '../domain/personality.ts';
import { hiddenAsleep } from '../domain/npc-schedule.ts';
import { LOCATIONS } from '../domain/world-data.ts';
import type { GameEvent, Player, QuestOpportunity } from '../domain/types.ts';
import { LLM_WORLD_ENGINE_ENABLED as enabled, LLM_WORLD_EVENT_COOLDOWN_STEPS as cooldown,
  LLM_WORLD_EVENT_GAUGE_THRESHOLD as threshold } from '../shared/config.ts';
import { listPendingRewards } from './reward-service.ts';
import { world } from './runtime.ts';

export type EventSource = { mode: 'ambient' } |
  { mode: 'opportunity'; kind: QuestOpportunity['kind']; key: string; id: number; expiresAt: number; summary: string } |
  { mode:'chain'; id:number; chainId:string; expiresAt:number; summary:string };

export function publicSource(s: EventSource) {
  if (s.mode==='chain') return {mode:s.mode,summary:s.summary};
  return s.mode === 'ambient' ? { mode: s.mode } : { mode: s.mode, kind: s.kind, summary: s.summary };
}

export function otherBreakpoint(p: Player): string | null {
  if (p.flags.encounter) return 'encounter';
  if (p.flags.battle) return 'battle';
  if (p.flags.secretRealm?.run) return 'secret_realm';
  if (p.flags.offer || p.flags.pendingCompanionOffer) return 'npc_offer';
  if (p.flags.questLog?.some(q => q.acceptedTick === undefined && q.settledTick === undefined &&
    q.expiredTick === undefined && q.closedTick === undefined)) return 'quest_offer';
  return listPendingRewards(p.id).length ? 'pending_reward' : null;
}

// 只用公开规则档位写摘要。不能从日志文本或地点反推出哪项变量发生了变化。
const summaries: Record<string, Record<string, string>> = {
  route_safety: { unsafe: '近日南去官道通行风险上升。', safe: '南去官道渐渐太平。', steady: '南去官道来往恢复如常。' },
  zhen_prosperity: { poor: '镇中生意转淡。', thriving: '镇中商贸渐旺。' },
  zhen_food_pressure: { high: '镇中粮食供应吃紧。', low: '镇中粮食供应趋缓。' }
};
function incidentAt(loc:string,id:number) {
  return INCIDENT_KINDS.find(k=>INCIDENTS[k].loc===loc && activeIncident(world(),k)?.startEventId===id);
}

export function chainView(c:ActiveChain) {
  return { title:c.title, step:c.step, hint:c.hint, expire_tick:c.expire_tick,
    destinations:c.locations.map(loc=>LOCATIONS[loc]?.name), last_result:c.last_result,
    archetype_id:c.archetype_id, name:c.name };
}

export function chainHere(p:Player,c:ActiveChain|null):c is ActiveChain {
  if (!c || c.expire_tick<=world().tick || !c.locations.includes(p.loc) ||
      (c.incidentStart && !incidentAt(p.loc,c.incidentStart))) return false;
  const row=ruleEventRow(c.last_fact_id);
  return row?.actor===p.id && row.audience==='self' && row.tick<=world().tick;
}

export function knowsChain(p:Player,id:string,c:ActiveChain):boolean {
  if (c.witnesses.includes(id) || c.informed?.includes(id)) return true;
  const w=world();
  return knowledgeVisibleTo(w,id,p.id).some(k=>k.ref.kind==='event' && k.ref.id===c.last_fact_id &&
    k.sourceEventId===c.last_fact_id && k.state!=='doubted' && !isKnowledgeExpired(k,w.tick));
}

function evidence(p:Player,o:QuestOpportunity):string|undefined {
  const w=world(), row=ruleEventRow(o.relatedEventId);
  if(!row || row.tick>o.createdAt || (o.location && o.location!==p.loc)) return;
  const publicLocal=row.actor===null && row.loc===p.loc && ['scene','world'].includes(row.audience);
  if(o.kind==='world_threshold' || o.kind==='faction_changed') {
    if(!publicLocal || row.tick!==o.createdAt) return;
    const trace=evolutionReceiptByEventId(row.id)?.trace;
    if(!trace) return;
    if(o.kind==='faction_changed') {
      if(trace.ruleId!=='world.threshold' && FACTION_VARS.some(v=>!!trace.delta[v])) return '黑风寨一带的势力近来有所变动。';
      return;
    }
    const t=trace.transition;
    if(trace.ruleId==='world.threshold' && t && bandOf(t.key,w.vars[t.key],t.toBand)===t.toBand)
      return summaries[t.key]?.[t.toBand];
    return;
  }
  if(o.kind==='incident') {
    const kind=incidentAt(p.loc,row.id);
    if(kind && publicLocal && INCIDENTS[kind].discoverer===o.sourceNpcId) return '此地先前传出的变故尚未平息。';
    return;
  }
  const id=o.sourceNpcId;
  if(!id || !isNpcAliveAt(w,id,p.loc) || w.npc[id]?.departed) return;
  const name=displayNameOf(w,p,id);
  if(o.kind==='relation_band') {
    if(row.actor!==p.id || !knowsNpc(p,id) || row.loc!==p.loc || row.tick!==o.createdAt) return;
    const score=relationOf(w.npc[id]!,p.id).score;
    if(Math.abs(score)>=PROMOTE_RELATION_SCORE) return name+'如今对你的态度是「'+relationBand(score)+'」。';
  }
  if(o.kind==='knowledge_changed' && publicLocal && o.relatedFact?.kind==='event' && o.relatedFact.id===row.id &&
     knowledgeVisibleTo(w,id,p.id).some(k=>sameFactRef(k.ref,o.relatedFact!) && k.sourceEventId===row.id &&
       k.state!=='doubted' && !isKnowledgeExpired(k,w.tick) && k.origin?.aboutPlayer===undefined &&
       ['npc_intent','world_evolution','world_vars','world_incident'].includes(k.origin?.source??'')))
    return name+'听说过此地的一桩公开变故，可以向其打听。';
}

function creditedSource(p: Player, o: QuestOpportunity): EventSource | null {
  const w=world();
  if(o.createdAt>w.tick || w.tick>=o.expiresAt ||
    p.flags.questLog?.some(q=>q.combination?.opportunityKey===o.key && q.settledTick===undefined &&
      q.expiredTick===undefined && q.closedTick===undefined)) return null;
  const summary=evidence(p,o);
  return summary ? { mode:'opportunity',kind:o.kind,key:o.key,id:o.relatedEventId,expiresAt:o.expiresAt,summary } : null;
}

export function selectSource(p: Player, progress: WorldProgress): EventSource {
  const c=progress.chain;
  if(chainHere(p,c)) return {mode:'chain',id:c.last_fact_id,chainId:c.chain_id,expiresAt:c.expire_tick,summary:c.title+' · '+c.hint};
  const candidates = opportunitiesOf(world()).filter(o => (!o.location || o.location === p.loc) &&
    !progress.seen.some(x => x.id === o.relatedEventId)).sort((a,b) =>
    b.importance - a.importance || a.createdAt - b.createdAt || a.key.localeCompare(b.key));
  const visible = visibleEventIdsAmong(candidates.map(o => o.relatedEventId), { actor:p.id, loc:p.loc });
  for (const o of candidates) {
    if (!visible.has(o.relatedEventId) || progress.seen.length >= 128) continue;
    const source = creditedSource(p, o);
    if (source) return source;
  }
  return { mode:'ambient' };
}

export function stillValid(p: Player, loc: string, ids: string[], s: EventSource): boolean {
  if (p.loc !== loc || !ids.every(id => isNpcAliveAt(world(), id, loc) && !world().npc[id]?.departed && !hiddenAsleep(world(), p, id))) return false;
  if (s.mode === 'ambient') return true;
  if(s.mode==='chain') {
    const c=progressOf(p.id,world().tick).chain;
    return chainHere(p,c) && c.chain_id===s.chainId && c.last_fact_id===s.id && c.expire_tick===s.expiresAt;
  }
  const o = opportunitiesOf(world()).find(x => x.key === s.key && x.relatedEventId === s.id);
  const live=o && creditedSource(p,o);
  return !!o && live?.mode==='opportunity' && live.kind===s.kind && live.summary===s.summary && o.expiresAt === s.expiresAt && visibleEventIdsAmong([s.id], {actor:p.id,loc:p.loc}).has(s.id);
}

export function worldEventStatus(id: string, player?:Player) {
  const state = progressOf(id, world().tick);
  return { enabled, gauge: state.gauge, gaugeThreshold: threshold, cooldownSteps: state.cooldown,
    activeChain:state.chain ? {...chainView(state.chain),inquiry:player?inquiryFor(player,world(),state.chain):null} : null,
    clues:state.clues.map(({title,hint,expiresAt})=>({title,hint,expiresAt})),
    aspiration: state.aspiration, aspirations: ASPIRATIONS, chronicle: chronicleOf(id),
    recentEventTypes: recentDecisions(id).map(x=>x.event_type),
    legacyFallbackAvailable: player ? hasLegacyFallback(world(), player) : false };
}

export function setAspiration(id: string, value: unknown): boolean {
  if (!isAspiration(value)) return false;
  const tick = world().tick;
  saveProgress(id, tick, { ...progressOf(id, tick), aspiration: value });
  return true;
}

/** 手动模式下满机缘后会自动异步触发奇遇的活跃行旅/探查动作（歇息与闭关仅累计机缘，不打断静修）。 */
export const MANUAL_TRIGGER_ACTIONS: ReadonlySet<string> = new Set(['move', 'explore', 'search', 'hunt']);

export function tickEventGauge(p: Player, action: string, moved: boolean): void {
  if (!enabled) return;
  const points = action==='move' ? (moved ? 3 : 0) : ['explore','search','hunt'].includes(action) ? 2 :
    ['cultivate','meditate','rest'].includes(action) ? 1 : 0;
  if (points <= 0) return;
  const tick = world().tick;
  const state = progressOf(p.id,tick);
  if (state.cooldown > 0) state.cooldown--;
  else state.gauge = Math.min(threshold, state.gauge + points);
  saveProgress(p.id,tick,state);
}

export function slotDue(id: string): boolean {
  if (!enabled) return false;
  const s = progressOf(id,world().tick);
  return s.cooldown <= 0 && s.gauge >= threshold;
}

export function spendSlot(id: string, source?: EventSource): void {
  const tick = world().tick;
  const s = progressOf(id,tick);
  if (source?.mode === 'opportunity') s.seen.push({id:source.id,expiresAt:source.expiresAt});
  saveProgress(id,tick,{ ...s,gauge:0,cooldown,lastTick:tick });
}

export function legacyFallback(id: string): string | null {
  return transaction(() => {
    const p = loadPlayerById(id);
    if (!p || otherBreakpoint(p)) return null;
    spendSlot(id);
    const events: GameEvent[] = [];
    const def = tryLegacyFallback({player:p,world:world(),now:Date.now()},events);
    if (def) savePlayer(p);
    else events.push({t:'sys',text:(LOCATIONS[p.loc]?.name ?? '此处')+'一切如常，且继续前行。',loc:p.loc,actor:id,audience:'self'});
    appendEventsWithIds(world(),events);
    return def?.title ?? null;
  });
}
