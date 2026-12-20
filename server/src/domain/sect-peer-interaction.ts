import type {GameEvent,GameState,Player,PlayerQuest,WorldState} from './types.ts';
import {CH2_DUAL_WINDOWS,admitDualWindow,parseDualWindowCounter} from './chapter2-quota.ts';
import type {PeerOpeningKind,SectPeerOpening,PeerInteraction,PeerEvaluation,PeerQuestControls} from '../shared/sect-peer-view.ts';
export type {PeerOpeningKind,SectPeerOpening,PeerInteraction,PeerQuestControls} from '../shared/sect-peer-view.ts';
import {lifeDayOf} from './npc-life.ts';
import {hashSeed,worldSeedOf} from './store.ts';
import {peerRuleWording} from './data/sect-peer-voice.ts';
import {peerOf,peerActivityOf,parseSectPeerNeed} from './sect-peer-life.ts';
import {selectedSectId} from './sect-account.ts';
import {isSectMember} from './sect-membership.ts';
import {relationOf} from './relations.ts';
import {familiarityOf,dutyOf,socialSessionOf} from './social.ts';
import {isAsleep} from './npc-schedule.ts';
import {npcDefOf} from './npc-registry.ts';
import {peerCommissionProposal,peerProposalInvalidReason,offerPeerCommission} from './sect-peer-commission.ts';
import {offerViewOf} from './offer.ts';
import {isPeerQuest} from './sect-peer-lock.ts';
import {peerQuestInvalidReason} from './sect-peer-lock.ts';
import {isQuestExpired,peerAcceptanceInvalidReason,rewardTextOf} from './quest-proposal.ts';
import {peerResultLine,markPeerResultSaid,type PeerResultLine} from './sect-peer-display.ts';

const id=(x:unknown):x is string=>typeof x==='string'&&x.length>0&&x.length<=120&&/^[a-zA-Z0-9_-]+$/.test(x);
const nat=(x:unknown):x is number=>Number.isSafeInteger(x)&&Number(x)>=0;
const object=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
const sealed=(ownerId:string):PeerInteraction=>({version:1,ownerId,sectId:'',quota:{worldDay:0,worldCount:3,realDay:0,realCount:12},lastTick:Number.MAX_SAFE_INTEGER,seq:0,evaluated:{},declined:{},blocked:true});
/** Missing old saves start empty; present malformed/foreign ledgers fail closed, never erase consumed limits. */
export function parsePeerInteraction(raw:unknown,ownerId:string):PeerInteraction|undefined {
 if(raw===undefined)return undefined;
 if(!object(raw)||raw.version!==1||raw.ownerId!==ownerId||raw.blocked===true||!id(raw.sectId)||!nat(raw.seq)
  ||!Number.isSafeInteger(raw.lastTick)||Number(raw.lastTick)<-1||!object(raw.evaluated)||!object(raw.declined))return sealed(ownerId);
 const quota=parseDualWindowCounter(raw.quota);if(!quota||Object.keys(raw.evaluated).length>48||Object.keys(raw.declined).length>24)return sealed(ownerId);
 const evaluated:Record<string,PeerEvaluation>={},declined:Record<string,number>={};
 for(const [key,v] of Object.entries(raw.evaluated)){
  if(!/^[a-z][a-z0-9_]{0,100}:(result|commission|greeting)$/.test(key)||!object(v)||!nat(v.tick)||!nat(v.worldDay)||!nat(v.realDay)||typeof v.passed!=='boolean')return sealed(ownerId);
  evaluated[key]={tick:v.tick,worldDay:v.worldDay,realDay:v.realDay,passed:v.passed};
 }
 for(const [key,v] of Object.entries(raw.declined)){if(!id(key)||!nat(v))return sealed(ownerId);declined[key]=v;}
 const out:PeerInteraction={version:1,ownerId,sectId:raw.sectId,quota,lastTick:Number(raw.lastTick),seq:raw.seq,evaluated,declined};
 if(raw.active!==undefined){
  const a=raw.active;
  if(!object(a)||a.playerId!==ownerId||a.sectId!==out.sectId||!id(a.npcId)||typeof a.instanceId!=='string'||!/^peer_open_[0-9a-f]{8}$/.test(a.instanceId)
   ||!nat(a.version)||a.version!==out.seq||!['result','commission','greeting'].includes(String(a.kind))||typeof a.needId!=='string'||a.needId.length>240
   ||a.needVersion!==1||!nat(a.needDay)||!['duty','closing'].includes(String(a.phase))||!id(a.loc)||!nat(a.tick)||typeof a.ruleText!=='string'||a.ruleText.length>1000
   ||!Array.isArray(a.protectedFacts)||a.protectedFacts.length>16||!a.protectedFacts.every(v=>typeof v==='string'&&v.length<=300)
   ||(a.questId!==undefined&&(typeof a.questId!=='string'||!/^qp_[0-9a-f]{8}$/.test(a.questId)))
   ||((a.eventId!==undefined||a.eventTick!==undefined)&&(!Number.isSafeInteger(a.eventId)||Number(a.eventId)<=0||!nat(a.eventTick)))
   ||(a.resultKey!==undefined&&(typeof a.resultKey!=='string'||a.resultKey.length>100)))return sealed(ownerId);
  out.active={playerId:ownerId,sectId:out.sectId,npcId:a.npcId,instanceId:a.instanceId,version:a.version,kind:a.kind as PeerOpeningKind,
   needId:a.needId,needVersion:1,needDay:a.needDay,phase:a.phase as 'duty'|'closing',loc:a.loc,tick:a.tick,ruleText:a.ruleText,
   protectedFacts:[...a.protectedFacts] as string[],...(a.questId?{questId:String(a.questId)}:{}),...(a.resultKey?{resultKey:String(a.resultKey)}:{}),
   ...(a.eventId!==undefined?{eventId:Number(a.eventId),eventTick:Number(a.eventTick)}:{})};
 }
 return out;
}
export function peerOpeningChance(w:WorldState,p:Player,npcId:string):number {
 const c=peerOf(w,npcId);if(!c)return 0;
 const fam=familiarityOf(relationOf(w.npc[npcId]!,p.id));if(fam==='wary')return 0;
 return (fam==='friend'?0.75:fam==='acquaintance'?0.5:0.25)+(c.peer.temperament==='quiet'?-0.1:0.1);
}
function ready(s:GameState,id:string):boolean {
 const {world:w,player:p}=s,c=peerOf(w,id),n=parseSectPeerNeed(w.npc[id]?.sectPeerNeed);
 return !!c&&!!n&&n.sectId===c.sect.id&&n.goal===c.peer.dutyGoal&&n.day===w.day&&w.hour>=3&&w.hour<=11
  &&n.phase===(w.hour<9?'duty':'closing')&&!!peerActivityOf(w,id)&&isSectMember(p)&&selectedSectId(p)===c.sect.id
  &&w.npc[id]!.loc===p.loc&&!isAsleep(w,id)&&dutyOf(w,id).busy<2&&!p.flags.journey&&!p.flags.battle&&!p.flags.encounter&&p.hp>0;
}
function offered(s:GameState,id:string):PlayerQuest|undefined {
 return s.player.flags.questLog?.find(q=>q.issuerNpcId===id&&isPeerQuest(q)&&q.acceptedTick===undefined&&q.closedTick===undefined&&q.expiredTick===undefined
  &&q.settledTick===undefined&&peerAcceptanceInvalidReason(s.world,s.player,q)===null);
}
/** Only actual successful move/final travel arrival calls this. Look/poll/login do not evaluate. */
export function onPeerArrival(s:GameState,out:GameEvent[]):boolean {
 const {world:w,player:p}=s;
 if(!nat(w.tick)||!nat(w.day)||s.now===undefined||!Number.isFinite(s.now))return false;
 if(offerViewOf(w,p)||p.flags.offer||Object.keys(w.npc).some(id=>{const session=socialSessionOf(w,p.id,id);return !!session&&!session.ended&&session.loc===p.loc;}))return false;
 const sectId=selectedSectId(p),realDay=lifeDayOf(s.now),old=parsePeerInteraction(p.flags.peerInteraction,p.id);
 if(old?.blocked||old&&old.sectId!==sectId)return false;
 if(old&&w.tick-old.lastTick<1)return false;
 const choices:Array<{id:string;kind:PeerOpeningKind;result?:PeerResultLine;quest?:PlayerQuest}>=[];
 for(const [id] of Object.entries(w.npc)){
  if(!ready(s,id)||peerOpeningChance(w,p,id)===0||socialSessionOf(w,p.id,id)?.ended)continue;
  const declined=old?.declined[id]!==undefined&&w.day<=old.declined[id]!;
  const result=!declined?peerResultLine(w,p,id):null;if(result)choices.push({id,kind:'result',result});
  else if(!(old?.declined[id]!==undefined&&w.day<=old.declined[id]!)){
   const q=offered(s,id),proposal=peerCommissionProposal(s,id);
   if(q||proposal&&peerProposalInvalidReason(s,proposal)===null)choices.push({id,kind:'commission',...(q?{quest:q}:{})});
   else choices.push({id,kind:'greeting'});
  }else choices.push({id,kind:'greeting'});
 }
 const rank={result:0,commission:1,greeting:2},window=Math.floor(w.tick/6);
 const priority=(id:string)=>peerOf(w,id)!.peer.openingPriority??100;
 choices.sort((a,b)=>rank[a.kind]-rank[b.kind]||priority(a.id)-priority(b.id)||a.id.localeCompare(b.id));
 const ledger=old??{version:1 as const,ownerId:p.id,sectId,quota:{worldDay:w.day,worldCount:0,realDay,realCount:0},lastTick:-1,seq:0,evaluated:{},declined:{}};
 const c=choices[0];
 if(!c)return false;
 if(ledger.evaluated[c.id+':'+c.kind]&&w.tick-ledger.evaluated[c.id+':'+c.kind]!.tick<6)return false;
 const gate=admitDualWindow(ledger.quota,{worldDay:w.day,realDay},CH2_DUAL_WINDOWS.proactiveOpener);if(!gate.ok)return false;
 const key=c.id+':'+c.kind,roll=(hashSeed(worldSeedOf(w),'sect-peer-opening',p.id,sectId,c.id,c.kind,w.day,window)>>>0)/0x100000000;
 const passed=roll<peerOpeningChance(w,p,c.id);
 ledger.evaluated[key]={tick:w.tick,worldDay:w.day,realDay,passed};p.flags.peerInteraction=ledger;
 if(!passed)return false;
 if(c.kind==='commission'&&!c.quest){if(!offerPeerCommission(s,c.id,out))return false;c.quest=offered(s,c.id);if(!c.quest)return false;}
 const activity=peerActivityOf(w,c.id)!,need=w.npc[c.id]!.sectPeerNeed!,name=npcDefOf(w,c.id)!.name;
 const targetName=c.quest?npcDefOf(w,c.quest.combination!.targetId)!.name:undefined;
 const reward=c.quest?rewardTextOf(c.quest.rewardTags):undefined;
 const coreText=c.quest?'“'+c.quest.premise+'办妥酬谢：'+reward+'；接下后 72 世界刻内办妥。愿不愿意接，由你定夺。”':'“同门来了。我眼下正在'+activity+'。”';
 const ruleText=c.result?.line??peerRuleWording(coreText,hashSeed(worldSeedOf(w),p.id,c.id,c.kind,w.day,window));
 ledger.seq++;ledger.quota=gate.next;ledger.lastTick=w.tick;
 const marker:SectPeerOpening={playerId:p.id,sectId,npcId:c.id,instanceId:'peer_open_'+(hashSeed(worldSeedOf(w),p.id,sectId,c.id,c.kind,w.day,window,ledger.seq)>>>0).toString(16).padStart(8,'0'),version:ledger.seq,
  kind:c.kind,needId:need.needId,needVersion:1,needDay:need.day,phase:need.phase as 'duty'|'closing',loc:p.loc,tick:w.tick,ruleText,
  protectedFacts:c.result?[c.result.line]:c.quest?[c.quest.premise,reward!,'72',targetName!]:[activity],
  ...(c.quest?{questId:c.quest.id}:{}),...(c.result?{questId:c.result.questId,resultKey:c.result.resultKey}:{})};
 ledger.active=marker;
 out.push({t:'say',text:ruleText,speaker:name,npcId:c.id,actor:p.id,audience:'self',loc:p.loc,memo:true,sectPeerOpening:marker,
   ...(c.kind==='greeting'?{arrivalGreetingFor:p.id}:{})});
 if(c.result)markPeerResultSaid(w,p,c.result);
 return true;
}
/** Invalidates late voice context; leaving an accepted quest never abandons it. */
export function closePeerInvitation(p:Player,w:WorldState,reason:'leave'|'farewell'|'decline'|'accept'|'abandon',npcId?:string):void {
 let l=parsePeerInteraction(p.flags.peerInteraction,p.id);
 if(!l&&reason==='decline'&&npcId&&peerOf(w,npcId)?.sect.id===selectedSectId(p)&&isSectMember(p)){
  l={version:1,ownerId:p.id,sectId:selectedSectId(p),quota:{worldDay:w.day,worldCount:0,realDay:0,realCount:0},lastTick:-1,seq:0,evaluated:{},declined:{}};
 }
 if(!l||l.blocked)return;
 if(reason==='decline'&&npcId&&peerOf(w,npcId)?.sect.id===selectedSectId(p)&&isSectMember(p))l.declined[npcId]=Math.max(l.declined[npcId]??0,w.day);
 const active=l.active;if(npcId&&active&&active.npcId!==npcId){p.flags.peerInteraction=l;return;}
 if(active){delete l.active;l.seq++;}p.flags.peerInteraction=l;
}
/** Task4 must call again after COMMIT/async completion against current Repository player+world. */
export function peerOpeningStillCurrent(w:WorldState,p:Player,m:SectPeerOpening):boolean {
 const l=parsePeerInteraction(p.flags.peerInteraction,p.id),a=l?.active,n=parseSectPeerNeed(w.npc[m.npcId]?.sectPeerNeed),c=peerOf(w,m.npcId);
 if(m.kind!=='greeting'){
  const q=p.flags.questLog?.find(q=>q.id===m.questId&&isPeerQuest(q));if(!q)return false;
  if(m.kind==='commission'&&(q.acceptedTick!==undefined||q.closedTick!==undefined||q.expiredTick!==undefined||q.settledTick!==undefined||peerAcceptanceInvalidReason(w,p,q)))return false;
  if(m.kind==='result'&&(peerQuestInvalidReason(w,p,q,false)||peerResultLine(w,p,m.npcId,true)?.resultKey!==m.resultKey))return false;
 }
 return !!a&&!l!.blocked&&m.playerId===p.id&&isSectMember(p)&&selectedSectId(p)===m.sectId&&!!c&&c.sect.id===m.sectId
  &&a.instanceId===m.instanceId&&a.version===m.version&&JSON.stringify(a)===JSON.stringify(m)
  &&p.loc===m.loc&&w.npc[m.npcId]!.loc===m.loc&&!isAsleep(w,m.npcId)&&peerOpeningChance(w,p,m.npcId)>0&&dutyOf(w,m.npcId).busy<2
  &&p.hp>0&&!p.flags.journey&&!p.flags.battle&&!p.flags.encounter
  &&w.tick>=m.tick&&w.hour>=3&&w.hour<=11&&!!n&&n.goal===c.peer.dutyGoal&&n.needId===m.needId&&n.day===m.needDay&&n.phase===m.phase;
}
/** Normal chat may reveal a genuine offer only after existing SOC permits this response. */
export function peerChatOffer(s:GameState,id:string,text:string,out:GameEvent[]):void {
 if(!/当值|忙什么|帮忙|什么事|替你/.test(text)||!ready(s,id))return;
 if(!offered(s,id))offerPeerCommission(s,id,out);
}
export function peerQuestControls(w:WorldState,p:Player,q:PlayerQuest):PeerQuestControls|undefined {
 if(!isPeerQuest(q))return undefined;
 const live=q.settledTick===undefined&&q.closedTick===undefined&&q.expiredTick===undefined&&!isQuestExpired(w,q);
 const accepting=q.acceptedTick===undefined&&live,reason=accepting?peerAcceptanceInvalidReason(w,p,q):'peer_not_offered';
 const available=p.hp>0&&!p.flags.journey&&!p.flags.battle;
 const canAccept=accepting&&reason===null&&available&&!p.flags.encounter,canDecline=accepting&&available,canAbandon=live&&q.acceptedTick!==undefined&&available;
 return {canAccept,canDecline,canAbandon,
  ...(!canAccept?{acceptReason:accepting?'须与发布者当面交谈，且当值安排、同门关系与公开去处仍然有效。':'此事已应下或已经结束。'}:{}),
  ...(!canDecline?{declineReason:accepting?'先结束赶路或战斗，再拿主意。':'此事已应下或已经结束。'}:{}),...(!canAbandon?{abandonReason:live&&q.acceptedTick!==undefined?'先结束赶路或战斗，再拿主意。':'只有已接下且尚未结束的本次委托可以放弃。'}:{}),
  abandonText:'确认主动放弃这桩委托？不发酬谢，已用次数不返还，不额外扣信任。'};
}
