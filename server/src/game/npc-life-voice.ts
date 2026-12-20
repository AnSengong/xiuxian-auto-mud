/** A's rule projections adapted to B's expression API. No IO or new AI capability. */
import type { GameState, Player, WorldState } from '../domain/types.ts';
import { isLifeDialogueNpc, lifeQuestionKind, lifeActiveQuestion, lifeSelectionFor, lifeFollowupSelection, rememberLifeDialogue, markChatOfferDelivered } from '../domain/npc-life-dialogue.ts';
import { chatOfferFor } from '../domain/npc-chat-offer.ts';
import { npcDefOf } from '../domain/npc-registry.ts';
import { lifeFactsFor, lifeRelationsFor, lifeViewFor } from '../domain/npc-life.ts';
import { markLifeViewHeard, type LifeView } from '../domain/npc-life-layer.ts';
import { LIFE_UNKNOWN_REPLY, lifeFollowUpReply, pickLifeFacts, type LifeVoiceInput } from './life-voice.ts';
import type { LifeFactView } from '../domain/npc-life-layer.ts';

/** Detached rule-only proof for a proactive recap before disclosure changes its wording. */
export interface LifeDeliveryProof { line:string; fact:LifeFactView }
export function npcLifeDeliveryProof(w:WorldState,p:Player,id:string):LifeDeliveryProof|undefined {
  if((p.flags.talked[id]??0)<=1)return;
  const view=lifeViewFor(w,id,p);
  const fact=view&&lifeFactsFor(w,id,p).find(f=>f.source.actor===id&&f.source.arc===view.arc&&f.source.beat===view.beat);
  return view&&fact?{line:view.line,fact:structuredClone(fact)}:undefined;
}

export function npcLifeSource(w:WorldState,p:Player,id:string,_question:string):LifeVoiceInput|null {
  // Explicit consultation uses the fact projection's permissions, never meeting count.
  const facts=lifeFactsFor(w,id,p).filter(f=>f.state==='current'||!!f.line).map(f=>({
    text:f.state==='past'?f.line!:f.text, via:'observed' as const,
    arc:f.source.arc,beat:f.source.beat,source:{...f.source},ref:f.ref,
    eventId:f.eventId,at:f.at,state:f.state,...(f.line?{line:f.line}:{})
  }));
  const ties=lifeRelationsFor(w,id,p).flatMap(r=>{
    const name=npcDefOf(w,r.targetNpcId)?.name.split('·').at(-1);
    return name?[{with:name,text:r.line}]:[];
  });
  const selected=lifeSelectionFor(w,p,id);
  return facts.length||ties.length?{facts,ties,loc:p.loc,...(selected?{selectedRefs:selected.refs}: {})}:null;
}

const proposed = new WeakMap<Player,{world:WorldState;npc:string;line:string;refs:string[]}>();
export const LIFE_CLARIFY_REPLY='“你指的是哪件事？说清楚些，我再接着讲。”';
function rememberProposal(w:WorldState,p:Player,id:string,line:string,refs:string[]):void {
  proposed.set(p,{world:w,npc:id,line,refs});
}

/** Rules use authored first-person lines; an old present-tense rumor is never a reply. */
export function npcLifeFollowUp(w:WorldState,p:Player,id:string,question:string,now?:number):{line:string;view?:LifeView;resolved?:true}|null {
  const active=lifeActiveQuestion(question);if(!active)return null;
  if(lifeQuestionKind(question)==='mixed')return {line:LIFE_CLARIFY_REPLY};
  const input=npcLifeSource(w,p,id,question);
  let selection=lifeSelectionFor(w,p,id);
  if(!selection&&isLifeDialogueNpc(id)&&lifeQuestionKind(question)==='followup')selection=lifeFollowupSelection({world:w,player:p,now},id,lifeFactsFor(w,id,p),question);
  if(selection?.kind==='clarify')return {line:LIFE_CLARIFY_REPLY};
  if(selection?.kind==='unknown')return {line:LIFE_UNKNOWN_REPLY};
  if(selection?.kind==='selected'&&selection.refs.length>1){
    const facts=selection.refs.map(ref=>input?.facts.find(f=>f.ref===ref));
    if(facts.some(f=>!f?.line))return {line:LIFE_UNKNOWN_REPLY};
    const current=lifeViewFor(w,id,p);
    const view=current&&facts.some(f=>f!.source?.actor===id&&f!.state==='current'&&f!.arc===current.arc&&f!.beat===current.beat)?current:undefined;
    const line=facts.map(f=>view&&f!.state==='current'?view.line:f!.line!).join(' ');
    rememberProposal(w,p,id,line,[...selection.refs]);return {line,resolved:true,...(view?{view}:{})};
  }
  const fact=selection?.refs.flatMap(ref=>(input?.facts??[]).filter(f=>f.ref===ref))[0];
  if(selection?.kind==='selected'&&!fact)return {line:LIFE_UNKNOWN_REPLY};
  const reply=fact?{kind:'beat' as const,fact}:lifeFollowUpReply(id,active,input?.facts??[]);
  if(!reply)return lifeQuestionKind(question)==='life'?{line:LIFE_UNKNOWN_REPLY}:null;
  if(reply.kind==='unknown')return lifeViewFor(w,id,p)||lifeQuestionKind(question)!=='none'?{line:reply.text}:null;
  const f=reply.fact;
  if(!f.line)return {line:LIFE_UNKNOWN_REPLY};
  const view=lifeViewFor(w,id,p);
  if(f.source?.actor===id&&f.state==='current'&&view&&view.arc===f.arc&&view.beat===f.beat){rememberProposal(w,p,id,view.line,f.ref?[f.ref]:[]);return {line:view.line,view,resolved:true};}
  rememberProposal(w,p,id,f.line,f.ref?[f.ref]:[]);return {line:f.line,resolved:true};
}

function selected(input:LifeVoiceInput|null,question:string,id:string):unknown {
  if(!input)return null;
  return {
    facts:pickLifeFacts(question,input.facts,2,id),
    ties:(input.ties??[]).filter(t=>t.with&&question.includes(t.with)).slice(0,1)
  };
}

/** Re-read current rule permissions immediately before final history/event delivery. */
export function guardNpcLifeReply(w:WorldState,p:Player|undefined,id:string,question:string,text:string,source:LifeVoiceInput|null):string {
  if(!source)return text;
  if(!p||w.npc[id]?.departed||w.npc[id]?.loc!==p.loc||source.loc!==undefined&&source.loc!==p.loc)return LIFE_UNKNOWN_REPLY;
  const current=npcLifeSource(w,p,id,question);
  if(source.selectedRefs){
    const allowed=current?.facts??[];
    const valid=source.selectedRefs.length>0&&source.selectedRefs.length<=2&&new Set(source.selectedRefs).size===source.selectedRefs.length&&source.selectedRefs.every(ref=>{
      const before=source.facts.find(f=>f.ref===ref),after=allowed.find(f=>f.ref===ref);
      return !!before&&!!after&&JSON.stringify(before)===JSON.stringify(after);
    });
    const ties=(value:LifeVoiceInput|null)=>(value?.ties??[]).filter(t=>t.with&&question.includes(t.with)).slice(0,1);
    return valid&&JSON.stringify(ties(source))===JSON.stringify(ties(current))?text:LIFE_UNKNOWN_REPLY;
  }
  return JSON.stringify(selected(source,question,id))===JSON.stringify(selected(current,question,id))?text:LIFE_UNKNOWN_REPLY;
}

/** Run after COMMIT (or the actual asynchronous emit), never on candidates/placeholders. */
export function rememberNpcLifeDelivery(w:WorldState,p:Player,id:string,text:string,now?:number,proof?:LifeDeliveryProof):void {
  const facts=lifeFactsFor(w,id,p),pending=proposed.get(p);
  const refs=pending&&pending.world===w&&pending.npc===id&&text.includes(pending.line)?pending.refs:[];
  const spoken=facts.filter(f=>refs.includes(f.ref)||!!f.line&&text.includes(f.line));
  if(proof&&text.includes(proof.line)){
    const actual=facts.find(f=>f.ref===proof.fact.ref&&JSON.stringify(f)===JSON.stringify(proof.fact));
    if(actual&&!spoken.some(f=>f.ref===actual.ref))spoken.push(actual);
  }
  if(spoken.length)rememberLifeDialogue({world:w,player:p,now},id,spoken);
  const offer=chatOfferFor(w,p,id);
  if(offer&&text.includes(offer.line))markChatOfferDelivered(w,p,id,offer.questIds);
  if(pending?.npc===id)proposed.delete(p);
}

/** Candidate context and paraphrases do not consume a disclosure. Exact actual text only. */
export function recordNpcLifeDelivery(w:WorldState,p:Player,id:string,text:string):boolean {
  if(w.npc[id]?.loc!==p.loc)return false;
  const view=lifeViewFor(w,id,p);
  if(!view||!text.includes(view.line))return false;
  const before=JSON.stringify(p.flags.life?.disclosed??[]);
  markLifeViewHeard(p,view);
  return before!==JSON.stringify(p.flags.life?.disclosed??[]);
}
