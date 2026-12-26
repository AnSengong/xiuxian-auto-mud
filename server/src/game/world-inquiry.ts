import { getDb } from '../db/driver.ts';
import { isNpcAliveAt } from '../domain/personality.ts';
import { hiddenAsleep } from '../domain/npc-schedule.ts';
import { progressOf, saveProgress, type ActiveChain } from '../db/repositories/llm-world-state-repo.ts';
import type { Player, WorldState, GameEvent } from '../domain/types.ts';

// 打听旧事只向在场药师转述本人亲历，不能把自述写成全世界的知识。
export function inquiryFor(p:Player,w:WorldState,c:ActiveChain|null) {
  const id='chenyaoshi';
  if(!c || c.archetype_id!=='herb_gatherer' || c.incidentStart || c.expire_tick<=w.tick ||
     !c.locations.includes(p.loc) || p.loc!=='yaopu' || !isNpcAliveAt(w,id,p.loc) || w.npc[id]?.departed || hiddenAsleep(w,p,id) ||
     c.informed?.includes(id) || c.witnesses.includes(id)) return null;
  return {id,name:'ask:'+c.last_event_id};
}

export function tellClue(p:Player,w:WorldState,id:string,actionName:string):GameEvent|undefined {
  const progress=progressOf(p.id,w.tick);
  const chain=progress.chain;
  const request=inquiryFor(p,w,chain);
  if(!chain || !request || request.id!==id || request.name!==actionName) return;
  const fact=getDb().prepare("SELECT id FROM world_events WHERE id=? AND actor=? AND audience='self'").get(chain.last_fact_id,p.id);
  if(!fact) return;
  chain.informed=[...(chain.informed??[]),id];
  saveProgress(p.id,w.tick,progress);
  return {t:'sys',actor:p.id,loc:p.loc,audience:'self',causeEventId:chain.last_fact_id,memo:true,
    text:'你把采药客的事说给陈药师听。他放下药秤，追问你见到那人时的情形。'};
}
