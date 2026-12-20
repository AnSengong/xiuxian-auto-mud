import type { Action, GameEvent, GameState, Player, PlayerQuest, WorldState } from './types.ts';
import { COMPANION_OFFER_TTL_MS, type CompanionRecipe } from './data/companion-pledges.ts';
import { recognizeCompanion, nextCompanionContext } from './npc-cn-intent/companion.ts';
import { decidePledge } from './pledge-decision.ts';
import { pledgeCopy, guardPledgeReply, withoutPunctualityWorry, type PledgeCopyFacts } from './pledge-copy.ts';
import { archivedPledgeCount, archivedPledgeStage, type CompanionOffer } from './pledge-state.ts';
import { applyQuestProposal, acceptQuest } from './quest-proposal.ts';
import { doEscortStart } from './actions/escort.ts';
import { npcDefOf } from './npc-registry.ts';
import { LOCATIONS } from './world-data.ts';
import { knowledgeVisibleTo } from './facts.ts';
import { reunionLineFor } from './npc-life.ts';

function identity(p:Player,r:CompanionRecipe) {
  return {playerId:p.id,sourceNpcId:r.sourceNpcId,recipientNpcId:r.recipientNpcId,destinationId:r.destinationId};
}
function names(w:WorldState,r:Pick<CompanionRecipe,'sourceNpcId'|'recipientNpcId'|'destinationId'>) {
  return {source:npcDefOf(w,r.sourceNpcId)?.name ?? '同行者',
    recipient:npcDefOf(w,r.recipientNpcId)?.name ?? '要见的人',destination:LOCATIONS[r.destinationId]?.name ?? '目的地'};
}
function say(s:GameState,out:GameEvent[],npcId:string,text:string):void {
  out.push({t:'say',text,speaker:npcDefOf(s.world,npcId)?.name,npcId,loc:s.player.loc,
    actor:s.player.id,audience:'self',dialogueFinal:true,pledgePrivate:true});
  s.pledgeHandled=true;
}
function recipeOf(s:GameState,offer:CompanionOffer):CompanionRecipe|undefined {
  return s.pledgeRecipes?.find(r=>r.id===offer.recipeId&&r.version===offer.recipeVersion
    &&r.sourceNpcId===offer.sourceNpcId&&r.recipientNpcId===offer.recipientNpcId&&r.destinationId===offer.destinationId);
}
export function companionOfferOf(s:GameState) {
  const o=s.player.flags.pendingCompanionOffer;
  if(!s.pledgeEnabled||!o||o.playerId!==s.player.id||s.now===undefined||s.now<o.createdAtMs
    ||s.now>=o.expiresAtMs||s.player.loc!==o.loc||!recipeOf(s,o)||s.player.flags.journey
    ||s.world.npc[o.sourceNpcId]?.loc!==o.loc||s.world.npc[o.sourceNpcId]?.departed) return;
  return {offerId:o.offerId,sourceNpcId:o.sourceNpcId,recipientNpcId:o.recipientNpcId,destinationId:o.destinationId,
    label:'确认同行 · 前往'+names(s.world,o).destination,expiresAtMs:o.expiresAtMs};
}
function decision(s:GameState,r:CompanionRecipe) {
  const count=(s.player.flags.questLog??[]).filter(q=>q.pledge?.sourceNpcId===r.sourceNpcId
    &&q.pledge.confirmedDay===s.world.day).length+archivedPledgeCount(s.player.flags.questArchive,r.sourceNpcId,s.world.day);
  return decidePledge({world:s.world,player:s.player,...identity(s.player,r),enabled:s.pledgeEnabled,
    authorized:true,nowMs:s.now!,dailyQuota:{day:s.world.day,confirmed:count,limit:r.dailyLimit}});
}
export function pledgeFacts(w:WorldState,p:Player,npcId:string,r:Pick<CompanionRecipe,'sourceNpcId'|'recipientNpcId'|'destinationId'>,questId?:string):PledgeCopyFacts {
  const base:PledgeCopyFacts={playerId:p.id,sourceNpcId:r.sourceNpcId,recipientNpcId:r.recipientNpcId,
    destinationId:r.destinationId,speakerNpcId:npcId,viewerPlayerId:p.id,names:names(w,r),stage:'none'};
  // A third party only knows their own observation; never consult another actor's private log here.
  if(npcId!==r.sourceNpcId){
    const k=knowledgeVisibleTo(w,npcId,p.id).filter(k=>k.origin?.source==='pledge_arrival'
      &&k.sourceType==='observed'&&k.sourceEventId&&k.ref.kind==='event'&&k.ref.id===k.sourceEventId
      &&k.origin.pledgeArrival?.sourceNpcId===r.sourceNpcId
      &&k.origin.pledgeArrival.recipientNpcId===r.recipientNpcId
      &&k.origin.pledgeArrival.destinationId===r.destinationId).at(-1);
    if(k) return {...base,stage:'arrived_witnessed',witness:{...base,eventId:k.sourceEventId!,
      sourceEventId:k.sourceEventId!,observerNpcId:npcId,witnessedOnSite:true,knowledgeVisible:true,visibleToPlayerId:p.id}};
    return base;
  }
  const q=p.flags.questLog?.filter(q=>(questId===undefined||q.id===questId)&&q.pledge?.sourceNpcId===npcId&&q.pledge.playerId===p.id&&q.pledge.recipientNpcId===r.recipientNpcId
    &&q.pledge.destinationId===r.destinationId&&q.acceptedTick!==undefined).at(-1);
  if(!q?.pledge)return base;
  const stage=q.pledge.stage==='en_route'&&q.expiresAt!==undefined&&q.expiresAt<=w.tick?'expired':q.pledge.stage;
  return {...base,stage,committed:{...base,questId:q.id,committed:true,journeyStarted:true,stage,
    ...(q.pledge.arrivalEventId?{arrivalEventId:q.pledge.arrivalEventId}:{}),
    destinationReached:stage==='arrived_witnessed'||stage==='not_witnessed'}};
}
/** Runs after original scene/cast checks, before waking, social sessions, raw echo and free AI. */
export function handlePledgeTalk(s:GameState,out:GameEvent[],npcId:string,text:string):boolean {
  const recipes=s.pledgeRecipes??[];
  const r=recipes.find(r=>r.sourceNpcId===npcId||r.recipientNpcId===npcId);
  if(!r)return false;
  const hasRecord=s.player.flags.questLog?.some(q=>q.pledge?.sourceNpcId===npcId);
  const topic=pledgeTopic(text);
  if((!text&&hasRecord)||topic&&npcId!==r.sourceNpcId){
    const facts=pledgeFacts(s.world,s.player,npcId,r);
    if(!s.pledgeEnabled&&facts.stage==='none')return false;
    const echo=!text&&npcId===r.sourceNpcId?reunionLineFor(s.world,npcId,s.player,s.now!):null;
    say(s,out,npcId,echo??pledgeCopy({...facts,mode:!text?'reunion':'current'}).text);return true;
  }
  if(!s.pledgeEnabled||npcId!==r.sourceNpcId||!s.pledgeOfferId||s.now===undefined)return false;
  const own=recipes.filter(r=>r.sourceNpcId===npcId);
  const scope={profile:'companion' as const,enabled:true,authorized:true,playerId:s.player.id,npcId,loc:s.player.loc,
    policyVersion:'p0_v1',revision:own.map(r=>r.id+'_'+r.version).join('_'),nowMs:s.now,worldTick:s.world.tick,
    candidates:own.map(r=>({actorNpcId:r.sourceNpcId,actorAliases:r.sourceAliases,recipientNpcId:r.recipientNpcId,
      recipientAliases:r.recipientAliases,destinationId:r.destinationId,destinationAliases:r.destinationAliases})),
    context:s.player.flags.companionContext};
  const result=recognizeCompanion(text,scope);
  const context=nextCompanionContext(result,scope);
  if(context)s.player.flags.companionContext=context;else delete s.player.flags.companionContext;
  if(result.kind==='none'){
    if(topic){say(s,out,npcId,pledgeCopy(pledgeFacts(s.world,s.player,npcId,r)).text);return true;}
    return false;
  }
  if(result.kind!=='proposal'){
    delete s.player.flags.pendingCompanionOffer;
    // An explicit ordinary consultation keeps its existing intent branch.
    if(result.kind==='decline'&&(!/陪|同行|一道|一起|一同|结伴|跟我|随我/.test(text)||ordinaryInquiry(text)))return false;
    say(s,out,npcId,result.kind==='clarify'?'要邀我一起去哪儿、见哪位？请把这一程说清楚。':'这一句没有定下同行。若要同行，请说明去哪儿见谁。');
    return true;
  }
  const selected=own.find(r=>r.recipientNpcId===result.recipientNpcId&&r.destinationId===result.destinationId)!;
  const d=decision(s,selected), old=s.player.flags.pendingCompanionOffer;
  if(d.stance==='willing'){
    if(!old||!companionOfferOf(s)||old.recipeId!==selected.id||old.recipeVersion!==selected.version){
      s.player.flags.pendingCompanionOffer={...identity(s.player,selected),offerId:s.pledgeOfferId(),
        recipeId:selected.id,recipeVersion:selected.version,loc:s.player.loc,createdAtMs:s.now,
        expiresAtMs:s.now+COMPANION_OFFER_TTL_MS};
    }
  }else delete s.player.flags.pendingCompanionOffer;
  say(s,out,npcId,pledgeCopy({...identity(s.player,selected),stage:d.stance==='willing'?'offered':'none',
    speakerNpcId:npcId,viewerPlayerId:s.player.id,names:names(s.world,selected),reasonCode:d.reasonCode}).text);
  return true;
}
/** Called only by Runtime's injected action callback, inside the original transaction. */
export function confirmPledge(s:GameState,action:Action,out:GameEvent[]):string|undefined {
  const p=s.player, id=action.offerId;
  if(!id||Object.keys(action).some(k=>!['type','offerId'].includes(k)))return 'bad_pledge_request';
  const prior=p.flags.questLog?.find(q=>q.pledge?.offerId===id);
  if(prior?.pledge){
    say(s,out,prior.issuerNpcId,pledgeCopy(pledgeFacts(s.world,p,prior.issuerNpcId,prior.pledge,prior.id)).text);return;
  }
  if(archivedPledgeStage(p.flags.questArchive,id)){
    out.push({t:'sys',text:'这次同行已有结算记录，不会再次出发。',loc:p.loc,actor:p.id,audience:'self'});return;
  }
  const o=p.flags.pendingCompanionOffer;
  if(!o||o.offerId!==id||o.playerId!==p.id)return 'pledge_offer_missing';
  if(action.type==='pledge_cancel'){
    delete p.flags.pendingCompanionOffer;delete p.flags.companionContext;
    out.push({t:'sys',text:'已取消这次同行提议，尚未建立约定。',loc:p.loc,actor:p.id,audience:'self'});return;
  }
  const r=recipeOf(s,o);
  if(!r||!companionOfferOf(s))return 'pledge_offer_expired';
  const d=decision(s,r);
  if(d.stance!=='willing')return 'pledge_'+d.reasonCode;
  const n=names(s.world,r);
  const applied=applyQuestProposal(s.world,p,{
    questType:'investigate',issuerNpcId:r.sourceNpcId,premise:'一道前往'+n.destination+'见'+n.recipient+'。',
    motivation:'玩家邀约同行，只约见面，不承诺商谈结果。',requiredKnownFacts:[],
    objectives:[{kind:'go',locId:r.destinationId}],involvedNpcIds:[r.sourceNpcId,r.recipientNpcId],
    involvedLocations:[p.loc,r.destinationId],possibleConsequences:[],allowedRewardTags:[],mainlineHooks:[],
    worldVarEffects:[],expiryCondition:{ticks:r.expiresTicks},threatTier:'TRIVIAL',progressionBudget:{power:0,narrative:0},
  },undefined,o);
  if(!applied.applied||!applied.quest)throw new Error('pledge_proposal_'+applied.rejected.join('_'));
  const q=applied.quest;
  q.pledge={...identity(p,r),offerId:id,recipeId:r.id,recipeVersion:r.version,confirmedDay:s.world.day,stage:'en_route'};
  q.combination={recipeId:r.id,revision:1,family:'escort_meet',opportunityKey:'p0:'+id,targetId:r.destinationId,
    title:'同行见面',stepTexts:['一道抵达'+n.destination,'在场见到'+n.recipient],stage:0,targetTalks:0,issuerTalks:0};
  delete q.interaction;
  const accepted=acceptQuest(s.world,p,q.id,out,undefined,id);
  if(!accepted.accepted||!accepted.quest)throw new Error('pledge_accept_failed');
  const active=accepted.quest;
  const before=out.length;
  doEscortStart(s,out,r.sourceNpcId,r.destinationId,active);
  if(p.flags.journey?.escort?.questId!==q.id&&active.combination?.escort?.status!=='arrived')
    throw new Error('pledge_start_failed');
  // Start text and accepted state are returned only after the encompassing transaction commits.
  for(const e of out.slice(before))if(e.audience==='self')e.dialogueFinal=true;
  delete p.flags.pendingCompanionOffer;delete p.flags.companionContext;
}
function pledgeTopic(text:string):boolean {
  if(ordinaryInquiry(text))return false;
  return /同行|陪(?:我|你|您|他)|(?:一起|一同|一道).*(?:去|走|见|找)|约定|答应.*(?:去|见|同行)|上(?:次|回)(?:那一程|同行|约定)|那(?:一程|个约定)|谈妥|谈成|碰头|算话/.test(withoutPunctualityWorry(text));
}
function ordinaryInquiry(text:string):boolean {
  return /只(?:是)?(?:想)?(?:问|咨询|打听)|仅(?:问|咨询)/.test(text);
}
export function guardPledgeConversation(w:WorldState,p:Player,npcId:string,reply:string,recipes:readonly CompanionRecipe[],playerText=''):string {
  const r=recipes.find(r=>r.sourceNpcId===npcId||r.recipientNpcId===npcId);
  if(!r)return reply;
  // A private candidate supplies context for a short follow-up, not every later question.
  const pendingFollowUp=p.flags.pendingCompanionOffer?.sourceNpcId===npcId
    &&/^(?:那就|那么)?(?:走|去|出发|动身|启程|可以|好|行)(?:吧|吗|呢|的)?[。？！!?…]*$/.test(playerText.trim());
  const topic=pendingFollowUp
    ||pledgeTopic(playerText)
    ||!!p.flags.questLog?.some(q=>q.pledge?.sourceNpcId===npcId&&q.pledge.stage==='en_route')
      &&/^(那|嗯|好|行|走|去|见|怎么|可以|何时|什么时候)/.test(playerText.trim());
  const facts=pledgeFacts(w,p,npcId,r);
  return guardPledgeReply({facts,reply,fallback:pledgeCopy(facts).text,topic:topic?'pledge':'ordinary'}).text;
}
