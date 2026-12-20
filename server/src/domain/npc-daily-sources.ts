/** Closed authored prerequisites, read from committed life progress; no new Knowledge. */
import type {WorldState} from './types.ts';
import {LIFE_CONTENT} from './data/npc-life-content.ts';
import {TOWN_LIFE_REVIEWED_ARCS} from './data/npc-life-bindings.ts';
import {SECTS} from './data/sects.ts';
import {staticNpcDef} from './npc-registry.ts';

export function herbLessonSource(w:WorldState):{id:number;text:string}|undefined {
  const arc=LIFE_CONTENT.arcs.find(a=>a.actor==='chenyaoshi'&&a.arc===3&&a.scope==='town');
  const occurrence=w.npcLife?.layer?.progress.chenyaoshi?.arcs['3']?.[1];
  const id=occurrence?.eventId, beat=arc?.beats[1];
  if(!arc||!beat?.participants.includes('qier')||arc.reviewHold&&!TOWN_LIFE_REVIEWED_ARCS.includes('chenyaoshi/3')
    ||!Number.isSafeInteger(id)||!id||id<1||!Number.isFinite(occurrence?.at)
    ||['qier','chenyaoshi'].some(n=>!w.npc[n]||w.npc[n]!.departed))return;
  return{id,text:beat.rumor};
}

/** Author aliases come from the reviewed profile configuration, never a hard-coded sect identity. */
export function sectPickleSource(w:WorldState,sectId:string):{id:number;text:string;actor:string}|undefined {
  const sect=SECTS[sectId],cfg=sect?.dailyLife;
  const cook=cfg?.profiles.find(p=>p.template==='cook'),helper=cfg?.profiles.find(p=>p.template==='helper');
  if(!sect?.life||!cook||!helper)return;
  const id=sect.life.cast[cook.castKey],other=sect.life.cast[helper.castKey];
  if(!id||!other||!w.npc[id]||!w.npc[other]||w.npc[id]!.departed||w.npc[other]!.departed)return;
  const arc=LIFE_CONTENT.arcs.find(a=>a.scope==='sect'&&a.actor===cook.castKey&&a.arc===2),beat=arc?.beats[1];
  const occurrence=w.npcLife?.layer?.progress[id]?.arcs['2']?.[1],eventId=occurrence?.eventId;
  if(!beat?.participants.includes(helper.castKey)||!Number.isSafeInteger(eventId)||!eventId||eventId<1
    ||!Number.isFinite(occurrence?.at)||arc?.reviewHold&&!sect.life.reviewedArcs?.includes(cook.castKey+'/2'))return;
  let text=beat.rumor;
  for(const [alias,actualId] of Object.entries(sect.life.cast)){
    const before=staticNpcDef(alias)?.name,after=sect.npcs[actualId]?.name;
    if(before&&after)text=text.split(before).join(after);
  }
  return{id:eventId,text,actor:'npc-life-sect:'+sect.id};
}
