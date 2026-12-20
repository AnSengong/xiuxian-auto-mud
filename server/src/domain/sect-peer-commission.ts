import { questStateOf } from './quest-proposal.ts';
import type { GameEvent,GameState,Player,PlayerQuest,WorldState } from './types.ts';
import { applyQuestProposal,canonicalQuest,MAX_QUEST_LOG,entrustedRecently,recentLetDownFrom,isQuestExpired,locationReachable,type QuestProposal } from './quest-proposal.ts';
import { issuerWillEntrust,hasUnfinishedQuestFrom } from './quest-entrust.ts';
import { currentPeerPremise,isPeerQuest,peerQuestInvalidReason,peerLockIntegrity,peerPublicGraph,PEER_INQUIRY_RECIPE } from './sect-peer-lock.ts';
import { isSectMember } from './sect-membership.ts';
import { selectedSectId } from './sect-account.ts';
import { isAsleep } from './npc-schedule.ts';
import { npcDefOf } from './npc-registry.ts';
export { peerQuestInvalidReason } from './sect-peer-lock.ts';

export function peerCommissionProposal(s:GameState,id:string):QuestProposal|null {
  const premise=currentPeerPremise(s.world,id);if(!premise)return null;
  const c=premise.sect,target=c.roles.gardener,targetName=npcDefOf(s.world,target)?.name;
  if(!targetName)return null;
  return {questType:'persuade',issuerNpcId:id,premise:'请到'+c.locations[c.departments.garden]!.name+'向'+targetName+'确认公开当值安排，再回来向我回报。',
    motivation:'核对本宗公开当值安排',requiredKnownFacts:[premise.factId],objectives:[{kind:'talk',targetId:target,locId:c.departments.garden}],
    involvedNpcIds:[id,target],involvedLocations:[c.departments[premise.peer.day],c.departments.garden],possibleConsequences:[],allowedRewardTags:['stones_minor'],
    mainlineHooks:[],worldVarEffects:[],expiryCondition:{ticks:72},threatTier:'TRIVIAL',progressionBudget:{power:1,narrative:0}};
}
export function peerProposalInvalidReason(s:GameState,proposal:QuestProposal):string|null {
  const {world:w,player:p}=s,c=currentPeerPremise(w,proposal.issuerNpcId);
  if(!c)return 'peer_no_premise';
  if(proposal.requiredKnownFacts.length!==1||proposal.requiredKnownFacts[0]!==c.factId)return 'peer_bad_fact';
  // Do not let a caller widen this single capability through a generic proposal.
  const expected=peerCommissionProposal(s,proposal.issuerNpcId);
  if(JSON.stringify(proposal)!==JSON.stringify(expected))return 'peer_bad_proposal';
  if(!isSectMember(p)||selectedSectId(p)!==c.sect.id)return 'peer_scope';
  if(w.npc[proposal.issuerNpcId]!.loc!==p.loc||isAsleep(w,proposal.issuerNpcId))return 'peer_issuer_not_present';
  const target=w.npc[c.sect.roles.gardener];
  if(!target||target.departed||target.loc!==c.sect.departments.garden||!locationReachable(p.loc,target.loc,peerPublicGraph(p,c.sect)))return 'peer_target_unreachable';
  if(!issuerWillEntrust(w,p,proposal.issuerNpcId)||recentLetDownFrom(w,p,proposal.issuerNpcId))return 'peer_not_entrusted';
  if(p.flags.offer||p.flags.encounter||(p.flags.questLog??[]).filter(q=>['offered','active'].includes(questStateOf(w,p,q))).length>=MAX_QUEST_LOG||entrustedRecently(w,p,proposal.issuerNpcId)||hasUnfinishedQuestFrom(p,proposal.issuerNpcId,w))return 'peer_publish_limit';
  if((p.flags.questLog??[]).some(q=>isPeerQuest(q)&&q.issuerNpcId===proposal.issuerNpcId&&(q.combination?.peer?.sectId===c.sect.id||q.combination?.recipeId===PEER_INQUIRY_RECIPE)))return 'peer_lifetime_used';
  return null;
}
export function offerPeerCommission(s:GameState,id:string,out:GameEvent[]):boolean {
  const proposal=peerCommissionProposal(s,id);if(!proposal||peerProposalInvalidReason(s,proposal))return false;
  const premise=currentPeerPremise(s.world,id)!;const r=applyQuestProposal(s.world,s.player,proposal,{powerCap:1,allowedTags:['stones_minor']});
  if(!r.applied||!r.quest)return false;
  const issuerName=npcDefOf(s.world,id)!.name,targetName=npcDefOf(s.world,premise.sect.roles.gardener)!.name;
  const q=canonicalQuest({...r.quest,combination:{recipeId:PEER_INQUIRY_RECIPE,revision:1,family:'npc_commission',opportunityKey:premise.need.needId,
    targetId:premise.sect.roles.gardener,title:'替'+issuerName+'问当值安排',stepTexts:['向'+targetName+'确认公开当值安排','向'+issuerName+'当面回报'],stage:0,
    targetTalks:s.player.flags.talked[premise.sect.roles.gardener]??0,issuerTalks:s.player.flags.talked[id]??0,
    peer:{playerId:s.player.id,sectId:premise.sect.id,issuerId:id,targetId:premise.sect.roles.gardener,needId:premise.need.needId,needVersion:1,
      needDay:premise.need.day,factId:premise.factId,sourceEventId:premise.sourceEventId,issuerLocation:s.player.loc,targetLocation:premise.sect.departments.garden,rewardPolicyVersion:1,integrity:'peer_lock_00000000'}}});
  q.combination!.peer!.integrity=peerLockIntegrity(q,q.combination!.peer!);
  const log=s.player.flags.questLog!;log[log.findIndex(v=>v.id===q.id)]=q;
  out.push({t:'sys',text:npcDefOf(s.world,id)!.name+'向你说明了公开当值问询的两步托付；愿不愿意接，由你定夺。',loc:s.player.loc,actor:s.player.id,audience:'self',npcId:id,memo:true,sectPeerNotice:'offer'});
  return true;
}
/** No location or semantic lock gate: a poisoned accepted lock must always have a safe zero-reward exit. */
export function abandonPeerQuest(w:WorldState,p:Player,id:string,out:GameEvent[]=[]):boolean {
  const log=p.flags.questLog,idx=log?.findIndex(q=>q.id===id)??-1,q=log?.[idx];
  if(!log||!q||!isPeerQuest(q)||q.acceptedTick===undefined||q.settledTick!==undefined||q.expiredTick!==undefined||q.closedTick!==undefined||isQuestExpired(w,q))return false;
  log[idx]=canonicalQuest({...q,closedTick:w.tick,terminalReason:'abandoned'});
  out.push({t:'sys',text:'你告知这趟托付不再办了；不发酬谢，已用次数不返还。',loc:p.loc,actor:p.id,audience:'self',npcId:q.issuerNpcId,memo:true,sectPeerNotice:'abandoned'});
  return true;
}
