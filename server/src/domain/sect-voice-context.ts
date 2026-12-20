import type {GameState,Player,WorldState} from './types.ts';
import {SECTS,configuredSectPeer} from './data/sects.ts';
import {selectedSectId} from './sect-account.ts';
import {isSectMember,sectRankOf} from './sect-membership.ts';
import {openingProgressOf} from './sect-opening.ts';
import {sectDutyReplyFor} from './sect-duty-talk.ts';
import {npcDutyOf} from './sect-duty-schedule.ts';
import {isAsleep} from './npc-schedule.ts';
import {socialSessionOf} from './social.ts';
import {sectProactiveRuleLineOf} from './sect-proactive.ts';
import {parsePeerInteraction} from './sect-peer-interaction.ts';
import {sectVoiceContract,sectVoiceReviewed,type SectVoiceContract} from './sect-voice-policy.ts';
import {configuredChapter2Cast} from './chapter2-cast.ts';
import {deedRetellFor,isRetellVoice} from './deed-retell.ts';

export interface SectVoicePending extends SectVoiceContract { readonly playerId:string; readonly loc:string }
function atSpeaker(w:WorldState,p:Player,id:string):boolean {
 const duty=npcDutyOf(w,id),npc=w.npc[id];
 return isSectMember(p)&&p.hp>0&&!p.flags.battle&&!p.flags.journey&&!p.flags.encounter
  &&!!npc&&!npc.departed&&npc.loc===p.loc&&!isAsleep(w,id)&&!socialSessionOf(w,p.id,id)?.ended
  &&!!duty&&duty.owner===selectedSectId(p)&&duty.onDuty&&duty.target===p.loc;
}
/** Called after a genuine facility duty reply. No mission, reward or AI-selected fact. */
export function sectFacilityVoiceOf(s:GameState,id:string,reply?:string):SectVoicePending|null {
 const sid=selectedSectId(s.player),cfg=SECTS[sid];
 if(!cfg||!atSpeaker(s.world,s.player,id)||![cfg.roles.gardener,cfg.roles.miner].includes(id)
  ||(id===cfg.roles.gardener&&openingProgressOf(s.player)===2))return null;
 const core=sectDutyReplyFor(s,id);if(!core||(reply!==undefined&&reply!==core))return null;
 const sourceVersion=JSON.stringify([sid,id,s.player.loc,sectRankOf(s.player),openingProgressOf(s.player),core]);
 const c=sectVoiceContract({scene:'facility',sectId:sid,npcId:id,core,facts:[core],sourceVersion},s.world.tick);
 return c&&sectVoiceReviewed(c)?Object.freeze({...c,playerId:s.player.id,loc:s.player.loc}):null;
}
/** Voice key of a deed-retell speaker (fixed cast castKey / SectPeerConfig.retellVoice); undefined = not a speaker. */
export function retellVoiceKeyOf(id:string):string|undefined {
 const key=configuredChapter2Cast(id)?.castKey;
 if(isRetellVoice(key))return key;
 const peer=configuredSectPeer(id)?.peer.retellVoice;
 return isRetellVoice(peer)?peer:undefined;
}
function atRetellSpeaker(w:WorldState,p:Player,id:string):boolean {
 const npc=w.npc[id];
 return isSectMember(p)&&p.hp>0&&!p.flags.battle&&!p.flags.journey&&!p.flags.encounter
  &&!!npc&&!npc.departed&&npc.loc===p.loc&&!isAsleep(w,id)&&!socialSessionOf(w,p.id,id)?.ended;
}
/** C2-48c / D-263②: rules own the retold deed (public whitelist only); AI may only pick one of 30 closed envelopes. */
export function sectDeedRetellVoiceOf(w:WorldState,p:Player,id:string,reply:string):SectVoicePending|null {
 const sid=selectedSectId(p),vk=retellVoiceKeyOf(id);
 if(!SECTS[sid]||!vk||!atRetellSpeaker(w,p,id))return null;
 const r=deedRetellFor(w,p,vk),core=r?'“'+r.line+'”':'';
 if(!r||core!==reply)return null;
 const sourceVersion=JSON.stringify([sid,id,p.loc,w.day,core]);
 const c=sectVoiceContract({scene:'deed_retell',sectId:sid,npcId:id,core,facts:[core],sourceVersion},w.tick);
 return c&&sectVoiceReviewed(c)?Object.freeze({...c,playerId:p.id,loc:p.loc}):null;
}
/** Only a greeting already admitted by the shared rule quota can have this marker. */
export function sectGreetingVoiceOf(w:WorldState,p:Player,id:string,seed:number):SectVoicePending|null {
 const ledger=parsePeerInteraction(p.flags.peerInteraction,p.id),core=sectProactiveRuleLineOf(w,p,id),sid=selectedSectId(p);
 if(!ledger||ledger.blocked||ledger.sectId!==sid||!core||!atSpeaker(w,p,id))return null;
 const c=sectVoiceContract({scene:'proactive_opening',sectId:sid,npcId:id,core,facts:[core],
  sourceVersion:JSON.stringify([sid,id,p.loc,ledger.seq,ledger.lastTick])},seed);
 return c&&sectVoiceReviewed(c)?Object.freeze({...c,playerId:p.id,loc:p.loc}):null;
}
/** Rebuild current rule facts rather than trusting a request's pending snapshot. */
export function sectVoiceStillCurrent(w:WorldState,p:Player,m:SectVoicePending):boolean {
 if(m.playerId!==p.id||m.sectId!==selectedSectId(p)||m.loc!==p.loc||!sectVoiceReviewed(m))return false;
 const current=m.scene==='facility'?sectFacilityVoiceOf({world:w,player:p},m.npcId)
  :m.scene==='proactive_opening'?sectGreetingVoiceOf(w,p,m.npcId,0)
  :m.scene==='deed_retell'?sectDeedRetellVoiceOf(w,p,m.npcId,m.core):null;
 return !!current&&m.version===1&&current.core===m.core&&current.sourceVersion===m.sourceVersion
  &&JSON.stringify(current.candidates)===JSON.stringify(m.candidates)
  &&JSON.stringify(current.facts)===JSON.stringify(m.facts)&&current.candidates.includes(m.fallback);
}
