import {sectGreetingVoiceOf} from './sect-voice-context.ts';
import type { GameEvent, GameState, Player, WorldState } from './types.ts';
import type { SectProactiveBinding } from './data/sect-proactive.ts';
import { SECTS, configuredSectPeer } from './data/sects.ts';
import { selectedSectId } from './sect-account.ts';
import { isSectMember } from './sect-membership.ts';
import { npcDutyOf } from './sect-duty-schedule.ts';
import { npcDefOf } from './npc-registry.ts';
import { isAsleep } from './npc-schedule.ts';
import { dutyOf, familiarityOf, socialSessionOf } from './social.ts';
import { relationOf } from './relations.ts';
import { lifeDayOf } from './npc-life.ts';
import { hashSeed, worldSeedOf } from './store.ts';
import { CH2_DUAL_WINDOWS, admitDualWindow } from './chapter2-quota.ts';
import { onPeerArrival, parsePeerInteraction } from './sect-peer-interaction.ts';
import { peerRuleWording } from './data/sect-peer-voice.ts';
import { offerViewOf } from './offer.ts';

function bindingOf(w:WorldState,p:Player,id:string):SectProactiveBinding|undefined {
  if(!isSectMember(p)||configuredSectPeer(id))return;
  const sid=selectedSectId(p),cfg=SECTS[sid],shift=npcDutyOf(w,id);
  if(!cfg||!cfg.npcs[id]||!shift||shift.scope!=='sect'||shift.owner!==sid)return;
  const entries=cfg.proactive?.filter(b=>{
    if(b.role!==undefined)return b.castKey===undefined&&cfg.roles[b.role]===id;
    const matches=cfg.publicCast?.filter(c=>c.castKey===b.castKey)??[];
    return matches.length===1&&matches[0]!.npcId===id;
  });
  const b=entries?.length===1?entries[0]:undefined;
  return b&&['warm','cheerful','quiet'].includes(b.temperament)&&typeof b.line==='string'&&b.line.length>0&&b.line.length<=300?b:undefined;
}

/** Configuration-only rule core, reusable by the expression source recheck. */
export function sectProactiveRuleLineOf(w:WorldState,p:Player,id:string):string|undefined {return bindingOf(w,p,id)?.line;}

/** The old in-memory reaction must not bypass this participant's durable quota. */
export function ownsSectProactive(w:WorldState,p:Player,id:string):boolean {
  return !!bindingOf(w,p,id);
}

/** Same familiarity/temperament odds as the accepted three-peer mechanism. */
export function sectProactiveChance(w:WorldState,p:Player,id:string):number {
  const b=bindingOf(w,p,id),n=w.npc[id];if(!b||!n)return 0;
  const fam=familiarityOf(relationOf(n,p.id));if(fam==='wary')return 0;
  return (fam==='friend'?0.75:fam==='acquaintance'?0.5:0.25)+(b.temperament==='quiet'?-0.1:0.1);
}

/** Called only at an actual move/final journey arrival. Shares the existing player ledger. */
export function onSectArrival(s:GameState,events:GameEvent[]):boolean {
  const {world:w,player:p}=s;
  const previous=JSON.stringify(p.flags.peerInteraction?.evaluated);
  if(onPeerArrival(s,events))return true;
  // An eligible peer's failed roll is still the chosen encounter; don't roll another speaker.
  if(JSON.stringify(p.flags.peerInteraction?.evaluated)!==previous)return false;
  if(!Number.isSafeInteger(w.tick)||w.tick<0||!Number.isSafeInteger(w.day)||w.day<0
    ||s.now===undefined||!Number.isFinite(s.now)||p.hp<=0||p.flags.journey||p.flags.battle||p.flags.encounter
    ||!isSectMember(p)||offerViewOf(w,p)||p.flags.offer)return false;
  if(Object.keys(w.npc).some(id=>{const session=socialSessionOf(w,p.id,id);return !!session&&!session.ended&&session.loc===p.loc;}))return false;
  const sid=selectedSectId(p),realDay=lifeDayOf(s.now),old=parsePeerInteraction(p.flags.peerInteraction,p.id);
  if(old?.blocked||(old&&old.sectId!==sid)||(old&&w.tick-old.lastTick<1))return false;
  const ledger=old??{version:1 as const,ownerId:p.id,sectId:sid,quota:{worldDay:w.day,worldCount:0,realDay,realCount:0},lastTick:-1,seq:0,evaluated:{},declined:{}};
  const choices=Object.keys(w.npc).filter(id=>{
    const shift=npcDutyOf(w,id),n=w.npc[id],chance=sectProactiveChance(w,p,id),last=ledger.evaluated[id+':greeting'];
    return chance>0&&!!shift&&shift.onDuty&&n?.loc===p.loc&&n.loc===shift.target&&!n.departed&&!isAsleep(w,id)
      &&dutyOf(w,id).busy<2&&!socialSessionOf(w,p.id,id)?.ended&&!(last&&w.tick-last.tick<6);
  }).sort((a,b)=>sectProactiveChance(w,p,b)-sectProactiveChance(w,p,a)||a.localeCompare(b));
  const id=choices[0];if(!id)return false;
  const gate=admitDualWindow(ledger.quota,{worldDay:w.day,realDay},CH2_DUAL_WINDOWS.proactiveOpener);if(!gate.ok)return false;
  // Keep the parser's existing bounded ledger contract. Never erase another NPC's cooldown.
  const key=id+':greeting';if(!ledger.evaluated[key]&&Object.keys(ledger.evaluated).length>=48)return false;
  const window=Math.floor(w.tick/6),seed=hashSeed(worldSeedOf(w),'sect-peer-opening',p.id,sid,id,'greeting',w.day,window);
  const passed=(seed>>>0)/0x100000000<sectProactiveChance(w,p,id);
  ledger.evaluated[key]={tick:w.tick,worldDay:w.day,realDay,passed};p.flags.peerInteraction=ledger;
  if(!passed)return false;
  const def=npcDefOf(w,id);if(!def)return false;
  ledger.quota=gate.next;ledger.lastTick=w.tick;ledger.seq++;
  delete ledger.active;
  const voice=sectGreetingVoiceOf(w,p,id,seed);
  events.push({t:'say',text:voice?.fallback??peerRuleWording(bindingOf(w,p,id)!.line,seed),speaker:def.name,npcId:id,
    actor:p.id,audience:'self',loc:p.loc,presentation:true,arrivalGreetingFor:p.id,sectPeerRuleReply:'duty',...(voice?{sectVoice:voice}:{})});
  return true;
}
