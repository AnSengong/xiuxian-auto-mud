/** Reviewed fixed-duty rule capability. Not an AI, movement or tier-wide permission. */
import type {WorldState,GameEvent} from './types.ts';
import type {NpcIntent} from './npc-intent.ts';
import type {CausalSeedConfig} from './data/ch3-causal.ts';
import {isEscorted} from './escort.ts';
import {isAsleep,headingHome} from './npc-schedule.ts';
import {npcDutyOf} from './sect-duty-schedule.ts';
import {dutyOf} from './social.ts';
import {causalCanonical} from './ch3-causal-investigate.ts';
export interface CausalIntentPermit {readonly kind:'ch3_causal_rule';}
const permits=new WeakMap<CausalIntentPermit,{shape:string;world:WorldState;seed:CausalSeedConfig;valid:()=>boolean;run:()=>GameEvent[];used:boolean}>();
/** Registered notice duty may run AT its own scheduled post. Other duties still win. */
export function causalActorAvailable(w:WorldState,id:string,seed:CausalSeedConfig):boolean {
 const n=w.npc[id],duty=npcDutyOf(w,id),post=seed.stations.find(s=>s.actorId===id);
 return !!n&&!n.departed&&!isEscorted(w,id)&&!isAsleep(w,id)&&!headingHome(w,id)&&dutyOf(w,id).busy<2
  &&(!duty||!!post&&duty.onDuty&&duty.target===post.locationId&&n.loc===post.locationId);
}
function actorAllowed(w:WorldState,i:NpcIntent,seed:CausalSeedConfig){
 return ['report','seek_help','inquire'].includes(i.intentType)&&i.reason==='ch3_causal_rule'&&i.targetId===undefined
  &&i.targetLocation===w.npc[i.actorId]?.loc&&causalActorAvailable(w,i.actorId,seed)
  &&(i.actorId===seed.help.providerId||seed.stations.some(s=>s.actorId===i.actorId&&s.locationId===w.npc[i.actorId]?.loc));
}
export function permitCausalIntent(w:WorldState,i:NpcIntent,seed:CausalSeedConfig,valid:()=>boolean,run:()=>GameEvent[]):CausalIntentPermit|undefined {
 if(!actorAllowed(w,i,seed)||!valid())return;const p=Object.freeze({kind:'ch3_causal_rule' as const});
 permits.set(p,{shape:causalCanonical(i),world:w,seed:structuredClone(seed),valid,run,used:false});return p;
}
export function acceptsCausalIntent(w:WorldState,i:NpcIntent,p:CausalIntentPermit|undefined):boolean {
 const s=p&&permits.get(p);return !!s&&!s.used&&s.world===w&&s.shape===causalCanonical(i)&&actorAllowed(w,i,s.seed)&&s.valid();
}
export function executeCausalIntent(w:WorldState,i:NpcIntent,p:CausalIntentPermit):GameEvent[] {
 if(!acceptsCausalIntent(w,i,p))return [];const s=permits.get(p)!;s.used=true;return s.run();
}
