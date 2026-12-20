import { locationReachable } from './quest-proposal.ts';
import { dangerOf, locationRefusal, SECT_PLACE_GATES } from './location-danger.ts';
import type { SectConfig, SectDepartment } from './data/sects.ts';
import { configuredSectPeer } from './data/sects.ts';
import { hashSeed } from './store.ts';
import type { WorldState, Player, PlayerQuest } from './types.ts';
import { peerOf, peerDutyFactId } from './sect-peer-life.ts';
import { evaluateFact, knowledgeOf } from './facts.ts';
import { isSectMember } from './sect-membership.ts';
import { selectedSectId } from './sect-account.ts';
import { isAsleep } from './npc-schedule.ts';
import { npcDefOf } from './npc-registry.ts';
import { LOCATIONS } from './world-data.ts';
import { isSectErrandRecipe } from './data/sect-errands.ts';

export const PEER_INQUIRY_RECIPE='sect_duty_inquiry';
export interface PeerCommissionLock {
  playerId:string; sectId:string; issuerId:string; targetId:string;
  needId:string; needVersion:number; needDay:number; factId:string; sourceEventId:number;
  issuerLocation:string; targetLocation:string; rewardPolicyVersion:number; integrity:string;
}
export function isPeerQuest(q:PlayerQuest):boolean {
  /* ★ AIQ-13：宗门差事是普通委托（独立配方 ID、无核对当值锁），同一位同门发的差事不能被当成「核对当值」去校验 */
  if(isSectErrandRecipe(q.combination?.recipeId))return false;
  return q.combination?.recipeId===PEER_INQUIRY_RECIPE || q.combination?.peer!==undefined || !!configuredSectPeer(q.issuerNpcId);
}
/** Structural parser deliberately keeps semantically wrong but well-shaped locks: they can be abandoned. */
export function parsePeerCommissionLock(raw:unknown):PeerCommissionLock|null {
  if(!raw || typeof raw!=='object' || Array.isArray(raw))return null;
  const o=raw as Record<string,unknown>,strings=['playerId','sectId','issuerId','targetId','needId','factId','issuerLocation','targetLocation'] as const;
  if(strings.some(k=>typeof o[k]!=='string'||!o[k]||(o[k] as string).length>240)||typeof o.integrity!=='string'||!/^peer_lock_[0-9a-f]{8}$/.test(o.integrity))return null;
  const ints=['needVersion','needDay','sourceEventId','rewardPolicyVersion'] as const;
  if(ints.some(k=>!Number.isSafeInteger(o[k])||Number(o[k])<1))return null;
  return {playerId:o.playerId as string,sectId:o.sectId as string,issuerId:o.issuerId as string,targetId:o.targetId as string,
    needId:o.needId as string,needVersion:Number(o.needVersion),needDay:Number(o.needDay),factId:o.factId as string,sourceEventId:Number(o.sourceEventId),
    issuerLocation:o.issuerLocation as string,targetLocation:o.targetLocation as string,rewardPolicyVersion:Number(o.rewardPolicyVersion),integrity:o.integrity};
}
/** Rule-owned consistency fingerprint. Mutable stage/talk counters are excluded. */
export function peerLockIntegrity(q:PlayerQuest,l:PeerCommissionLock):string {
  const {integrity:_ignored,...scope}=l;
  const raw=[scope,q.id,q.fingerprint,q.issuerNpcId,q.questType,q.threatTier,q.createdAtTick,q.rewardTags,q.mainlineHooks??[],
    q.objectives.map(o=>({kind:o.kind,targetId:o.targetId,locId:o.locId})),q.involvedNpcIds,q.involvedLocations,
    q.premise,q.motivation,q.combination?.title,q.combination?.stepTexts,
    q.combination?.recipeId,q.combination?.revision,q.combination?.family,q.combination?.opportunityKey,q.combination?.targetId];
  return 'peer_lock_'+(hashSeed(0,'peer-lock',JSON.stringify(raw))>>>0).toString(16).padStart(8,'0');
}
/** Only safe, accessible, public departments of this sect may be endpoints or intermediate route nodes. */
export function peerPublicGraph(p:Player,sect:SectConfig) {
  return Object.fromEntries(Object.entries(sect.departments).filter(([department,loc])=>
    !SECT_PLACE_GATES[department as SectDepartment] && dangerOf(loc)===0 && !locationRefusal(p,loc) && !!sect.locations[loc])
    .map(([,loc])=>[loc,sect.locations[loc]!]));
}
/** Current premise and its real Knowledge source. World truth alone is insufficient. */
export function currentPeerPremise(w:WorldState,id:string) {
  const c=peerOf(w,id),st=w.npc[id],n=st?.sectPeerNeed;
  if(!c?.peer.canIssueInquiry||!n||evaluateFact(w,peerDutyFactId(c.sect.id,id)).truth!==true)return undefined;
  const factId=peerDutyFactId(c.sect.id,id);
  const source=knowledgeOf(w,id).find(k=>k.ref.kind==='canon'&&k.ref.id===factId&&k.sourceType==='observed'&&k.sourceRef?.kind==='self'
    &&k.origin?.source==='npc_routine'&&Number.isSafeInteger(k.sourceEventId)&&k.sourceEventId!>0&&k.learnedLoc===st.loc
    &&k.learnedAt>=Math.max(0,w.tick-(w.hour-3))&&k.learnedAt<=w.tick);
  return source?{...c,need:n,factId,sourceEventId:source.sourceEventId!}:undefined;
}
export function peerQuestInvalidReason(w:WorldState,p:Player,q:PlayerQuest,accepting:boolean):string|null {
  if(!isPeerQuest(q))return null;
  const c=q.combination,l=parsePeerCommissionLock(c?.peer);
  if(!c||c.recipeId!==PEER_INQUIRY_RECIPE||c.revision!==1||c.family!=='npc_commission'||!l)return 'peer_bad_lock';
  if(l.integrity!==peerLockIntegrity(q,l)||q.expiresAt!==(q.acceptedTick??q.createdAtTick)+72)return 'peer_bad_integrity';
  const cfg=peerOf(w,q.issuerNpcId);
  if(!cfg?.peer.canIssueInquiry)return 'peer_issuer_unavailable';
  const {sect,peer}=cfg;
  if(l.playerId!==p.id||l.sectId!==sect.id||selectedSectId(p)!==sect.id||!isSectMember(p))return 'peer_scope';
  if(l.issuerId!==q.issuerNpcId||l.targetId!==sect.roles.gardener||c.targetId!==l.targetId||l.needVersion!==1||l.rewardPolicyVersion!==1
    ||l.issuerLocation!==sect.departments[peer.day]||l.targetLocation!==sect.departments.garden||l.factId!==peerDutyFactId(sect.id,q.issuerNpcId)
    ||l.needId!==[sect.id,q.issuerNpcId,peer.dutyGoal,l.targetId,l.issuerLocation,l.needDay,'v1'].join(':')||c.opportunityKey!==l.needId)return 'peer_bad_binding';
  if(q.questType!=='persuade'||q.threatTier!=='TRIVIAL'||q.rewardTags.length!==1||q.rewardTags[0]!=='stones_minor'||(q.mainlineHooks?.length??0)!==0
    ||q.objectives.length!==1||q.objectives[0]!.kind!=='talk'||q.objectives[0]!.targetId!==l.targetId||q.objectives[0]!.locId!==l.targetLocation
    ||JSON.stringify([...q.involvedNpcIds].sort())!==JSON.stringify([q.issuerNpcId,l.targetId].sort())
    ||JSON.stringify([...q.involvedLocations].sort())!==JSON.stringify([...new Set([l.issuerLocation,l.targetLocation])].sort()))return 'peer_bad_contract';
  const publicGraph=peerPublicGraph(p,sect);
  for(const id of [q.issuerNpcId,l.targetId]) {
    const st=w.npc[id];if(!st||st.departed||!npcDefOf(w,id)||!publicGraph[st.loc]||!LOCATIONS[st.loc])return 'peer_unreachable';
  }
  if(accepting){
    const premise=currentPeerPremise(w,q.issuerNpcId);
    if(!premise||premise.need.needId!==l.needId||premise.need.day!==l.needDay||premise.sourceEventId!==l.sourceEventId)return 'peer_stale_need';
    if(w.npc[q.issuerNpcId]!.loc!==p.loc||isAsleep(w,q.issuerNpcId))return 'peer_issuer_not_present';
    if(w.npc[l.targetId]!.loc!==l.targetLocation || !locationReachable(p.loc,l.targetLocation,publicGraph))return 'peer_target_not_public';
  }
  return null;
}
