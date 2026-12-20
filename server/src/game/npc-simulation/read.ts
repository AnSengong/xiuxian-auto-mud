import type { RuleEventRow } from '../../db/repositories/event-repo.ts';
import { knowledgeVisibleTo, isKnowledgeExpired } from '../../domain/facts.ts';
import { memoryOf } from '../../domain/npc-memory.ts';
import { personalityOf } from '../../domain/npc-identity.ts';
import { npcDefOf } from '../../domain/npc-registry.ts';
import { famOf, trustOf } from '../../domain/npc-ties.ts';
import { stepToward } from '../../domain/npc-move.ts';
import { headingHome, isAsleep } from '../../domain/npc-schedule.ts';
import { npcDutyOf } from '../../domain/sect-duty-schedule.ts';
import { dutyOf, npcHasActiveSocialSession } from '../../domain/social.ts';
import { isEscorted } from '../../domain/escort.ts';
import { partyNpcReserved } from '../../domain/party/reservation.ts';
import { dailyReservations } from '../../domain/npc-daily-rules.ts';
import { socialActorReserved, socialGoalOwnsNpc } from '../../domain/living-world/social-reservation.ts';
import type { WorldState } from '../../domain/types.ts';
import type { KnownSource, PerceptionSnapshot, RecallView, SourceRef, StrongOwner } from '../../domain/npc-simulation/contracts.ts';
import type { SimulationReadPort } from '../../domain/npc-simulation/ports.ts';
import { canonical, frozen } from '../../domain/npc-simulation/shape.ts';
import { isCompiled, validSource, type CompiledConfiguration } from '../../domain/npc-simulation/validation.ts';

/** No world truth/text is inferred here. Only the NPC's own original records are projected. */
export function createWorldReadPort(world: () => WorldState, config: CompiledConfiguration,
  eventRow: (id: number) => RuleEventRow | null): SimulationReadPort & {
    personality(): ReturnType<typeof personalityOf>;
    destinations(): readonly { source: SourceRef; locationId: string }[];
  } {
  const b = config.binding;
  function publicRow(eventId: number): RuleEventRow | null {
    const r = eventRow(eventId), w = world();
    return r && r.id === eventId && Number.isSafeInteger(r.tick) && r.tick >= 0 && r.tick <= w.tick
      && r.actor === null && ['scene','world'].includes(r.audience) ? r : null;
  }
  function known(): KnownSource[] {
    const w = world();
    return knowledgeVisibleTo(w,b.id,null).filter(k => k.ref.kind === 'event'
      && !!k.origin && ['world_seed','world_daily','npc_routine','world_evolution','world_vars','npc_intent','world_incident'].includes(k.origin.source)
      && !k.origin.aboutPlayer && k.state !== 'doubted' && k.learnedAt <= w.tick && !isKnowledgeExpired(k,w.tick)
      && !!k.topic && ['beast_threat','beast_threat_cleared','sect_admission'].includes(k.topic)
      && !!publicRow(k.ref.id))
      .sort((a,c)=>canonical(a.ref).localeCompare(canonical(c.ref))).slice(0,32).map(k=>({
        ref:{kind:'event',eventId:k.ref.kind==='event'?k.ref.id:0}, topic:k.topic!, learnedAtTick:k.learnedAt, expiresAtTick:k.ttl===undefined?null:k.learnedAt+k.ttl,
        origin:k.sourceType==='heard'?'heard':'witnessed', canSay:true, canUseForDecision:true,
      }));
  }
  function recall(): RecallView[] {
    const w=world();
    return memoryOf(w,b.id).filter(m=>{
      if(m.about||m.tick>w.tick||m.eventId===undefined)return false;
      const row=publicRow(m.eventId);return row?.kind==='bad'&&row.tick===m.tick;
    })
      .sort((a,c)=>c.tick-a.tick || (c.eventId??0)-(a.eventId??0)).slice(0,8)
      .map(m=>({source:{kind:'event',eventId:m.eventId!}, meaning:'previous_failure',layer:m.layer==='core'?'core':'episodic',tick:m.tick}));
  }
  function owners(): StrongOwner[] {
    const w=world(), def=npcDefOf(w,b.id), out: StrongOwner[]=[];
    if (!def || def.tier===3 || def.anchored===true) out.push('story');
    if (npcDutyOf(w,b.id) || dutyOf(w,b.id).busy>=2) out.push('duty');
    if (isEscorted(w,b.id)) out.push('escort');
    if (partyNpcReserved(w,b.id)) out.push('party');
    if (npcHasActiveSocialSession(w,b.id)) out.push('player_session');
    if (dailyReservations(w).has(b.id)) out.push('daily');
    if (socialActorReserved(w,b.id) || socialGoalOwnsNpc(w,b.id)) out.push('social');
    if (w.mentorLife?.enabled && w.mentorLife.profiles[b.id]) out.push('mentor');
    return out;
  }
  const snapshot: SimulationReadPort['snapshot'] = binding => {
    try {
      const w=world(), n=w.npc[b.id];
      if (!isCompiled(config) || canonical(binding)!==canonical(b)) return {ok:false,reason:'invalid_config'};
      if (!n || !npcDefOf(w,b.id)) return {ok:false,reason:'unregistered'};
      const visible=Object.keys(w.npc).filter(id=>id!==b.id && !w.npc[id]!.departed && w.npc[id]!.loc===n.loc).sort().slice(0,64);
      const s: PerceptionSnapshot={npcId:b.id,worldTick:w.tick,evolutionSeq:w.evolutionSeq??0,configRevision:config.revision,
        actorAt:n.loc,worldDay:w.day,hour:w.hour,departed:!!n.departed,asleep:isAsleep(w,b.id),headingHome:headingHome(w,b.id),strongOwners:owners(),
        knownSources:known(),recall:recall(),visibleNpcIds:visible,relationships:visible.slice(0,8).map(other=>({npcId:other,
          familiarityBand:famOf(w,b.id,other)>=4?'familiar':famOf(w,b.id,other)>0?'known':'unknown',
          trustBand:trustOf(w,b.id,other)>=2?'trusted':trustOf(w,b.id,other)<0?'wary':'neutral',avoidUntilTick:null})),
        legalMoveTargets:b.allowedLocations.filter(to=>to!==n.loc && !!stepToward(n.loc,to)),
        usableStationIds:b.stations.filter(s=>s.locationId===n.loc).map(s=>s.id)};
      return {ok:true,value:frozen(s)};
    } catch { return {ok:false,reason:'source_invalid'}; }
  };
  return {snapshot,revalidate:()=>snapshot(b), verifySource(npcId,ref) {
    try {
      if (npcId!==b.id || !validSource(ref)) return {ok:false,reason:'source_invalid'};
      const w=world();
      if (ref.kind==='schedule') return ref.profileId===b.id && ref.configRevision===config.revision && ref.worldDay===w.day && ref.hour===w.hour
        ? {ok:true,value:frozen(ref)} : {ok:false,reason:'source_invalid'};
      // Ordinary daily/social/mentor receipts are not new generic-life evidence.
      if (ref.kind!=='event' || !publicRow(ref.eventId)) return {ok:false,reason:'source_invalid'};
      return [...known().map(k=>k.ref),...recall().map(m=>m.source)].some(s=>canonical(s)===canonical(ref))
        ? {ok:true,value:frozen(ref)} : {ok:false,reason:'source_invalid'};
    } catch {return {ok:false,reason:'source_invalid'};}
  },personality:()=>personalityOf(world(),b.id),destinations:()=>known().flatMap(k=>{
    const row=k.ref.kind==='event'?publicRow(k.ref.eventId):null;
    return row?.loc && b.allowedLocations.includes(row.loc)?[{source:k.ref,locationId:row.loc}]:[];
  })};
}
