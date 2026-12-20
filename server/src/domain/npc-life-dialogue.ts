/** Short-lived rule references only. No dialogue text, model output or persistent memory. */
import type { Action, GameState, Player, WorldState } from './types.ts';
import type { LifeFactView } from './npc-life-layer.ts';
import { TOWN_LIFE_CAST } from './data/npc-life-bindings.ts';
import { SECTS } from './data/sects.ts';
import { selectedSectId } from './sect-account.ts';
import { isSectMember } from './sect-membership.ts';
import { chineseClauses, negativeClause } from './npc-cn-intent/clauses.ts';
import { ordinaryConversation } from './talk-turn.ts';
import { innPriceQuestion } from './talk-input.ts';

export const LIFE_DIALOGUE_POLICY = Object.freeze({ maxPlayers: 1024, maxFacts: 2, contextMs: 300_000, contextTicks: 12,
  threshold: 0.65, margin: 0.08 });
type Ref = Pick<LifeFactView, 'ref'|'source'|'eventId'|'at'>;
interface Context { npc: string; loc: string; sect: string; tick: number; now?: number; refs: Ref[] }
export type LifeSelection = { kind: 'selected'; refs: readonly string[] } | { kind: 'clarify'|'unknown'; refs: readonly string[] };
const contexts = new WeakMap<WorldState, Map<string, Context>>();
const hints = new WeakMap<Player, { world: WorldState; npc: string; loc: string; sect: string; selection: LifeSelection }>();
const offerMentions = new WeakMap<WorldState,Map<string,{day:number;ids:readonly string[]}>>();
function deicticText(text:string):string {
  return text.replace(/[，,。！!？?\s]/g,'').replace(/^(?:请问|请|麻烦|能不能|能否|可否|能|可以)/,'').replace(/(?:吗|么|呀|啊|吧)$/,'');
}
function sectKey(p: Player): string { return isSectMember(p) ? selectedSectId(p) : ''; }
function ledger(w: WorldState) { let m=contexts.get(w); if(!m){m=new Map();contexts.set(w,m);}return m; }
export function isLifeDialogueNpc(id: string): boolean {
  return Object.values(TOWN_LIFE_CAST).includes(id) || Object.values(SECTS).some(c=>Object.values(c.life?.cast??{}).includes(id));
}
/** Duty questions and quoted/refused topics must not be mistaken for a life inquiry. */
export function lifeActiveQuestion(text:string):string {
  if(typeof text!=='string'||text.length>240)return '';
  const raw=text.trim();
  if(!raw||/(?:这句话|这句台词|这个词|二字|读音|字义|怎么读|怎么写|诗里|诗中|小说里|假如|假设)/.test(raw))return '';
  return chineseClauses(raw).filter(c=>!negativeClause(c)).join('，');
}
/** A narrated recent event plus a cause question is not a request to carry out
 * the duties mentioned in that event. Mixed/current service requests stay closed. */
export function personalLifeCause(text: string): boolean {
  return /^(?:你|您)(?:最近|近来|这阵子|这几天)/.test(text.trim())
    && /(?:这是|这|那|这件事|这回事)?(?:为什么|为何|是什么缘故|是什么原因)[呢吗呀啊？?。\s]*$/.test(text)
    && !/[“”「」『』"]|假如|假设|另外|顺便|同时|还有|我想|我要|给我|帮我|替我|(?:怎么|如何|哪里|哪儿).{0,8}(?:领|交|接|办|学|修习|研习|修炼|冲关)/.test(text);
}
export function lifeQuestionKind(text: string): 'none'|'life'|'followup'|'mixed' {
  // A past conversation is not a request for the NPC's current life-event chain.
  if (ordinaryConversation(text) || innPriceQuestion(text)) return 'none';
  if (personalLifeCause(text)) return 'life';
  const active=lifeActiveQuestion(text);
  if(!active)return 'none';
  const t=deicticText(active);
  // Referential follow-ups stay bound to actual delivery even when players add a few words.
  if(/^(?:那|那么|所以)?(?:你(?:刚|刚才|上回|先前)(?:说|提)(?:的|过的)?(?:那|这)?(?:件|桩)?事|(?:那|这)(?:件|桩)事)(?:后来|现在|接着|结果|有何|有什么|怎么样|怎么了|还|呢)/.test(t)
    ||/^(?:那|那么|所以)?(?:后来|然后|接着|之后)(?:呢|怎么样|怎么了|有何|有什么|还有|又)/.test(t)
    ||/^(?:那|那么|所以)?(?:你|您)?(?:刚才|刚刚|方才|上回|先前|上次).{0,6}(?:说|讲|提).{0,6}(?:后来|之后|后续|结果|接着|怎么样|怎么了|呢)/.test(t)
    ||/^(?:那|那么|所以)?(?:他|她|它)(?:现在|后来|最近)?(?:呢|怎么样|怎么了|还好)/.test(t))return 'followup';
  if(/^(?:那|那么|所以)?(?:后来呢|然后呢|接着呢|后续呢|之后呢|那件事呢|这件事呢|那个人呢|他呢|她呢|它呢|他怎么样了|她怎么样了|它怎么样了|你刚说的呢|再(?:说|讲)(?:一遍|一次)|重说一遍|重复一遍)$/.test(t))return 'followup';
  const service=/领(?:取|药|草|收成|任务|差事|讲义)|收成.{0,10}(?:多久|几天|什么时候|何时)|(?:怎么|如何|哪里|哪儿).{0,8}(?:领|交|接|办|学|修习|研习|修炼|冲关)|(?:想|要|能|请教).{0,8}(?:学|修炼|冲关)|(?:功法|讲义|修炼|冲关).{0,10}(?:条件|入口|资格|方法|步骤|费用)|任务|差事|贡献|俸禄|晋升|入宗|入门课|买|兑换|帮忙|搭把手|接活|找活/;
  const life=/近况|最近|近来|这阵|这几天|这些天|前些日|上回|上次|后来|后续|怎么样了|怎么了|还好(?:吗|么|不)|好些(?:了|没)|安顿.{0,6}(?:好|妥)|有.{0,4}进展|忙什么|忙些啥|过得如何|过得怎样|讲讲|说说|聊聊/;
  const consult=service.test(active);
  if(consult&&chineseClauses(active.replace(/还有|另外|顺便|同时/g,'，')).some(c=>life.test(c)&&!service.test(c)))return 'mixed';
  if(consult)return 'none';
  const personal=life.test(active);
  if(personal)return 'life';
  return 'none';
}
export function lifeDialogueContext(s: GameState,id: string): Context|undefined {
  const m=ledger(s.world),c=m.get(s.player.id);
  if(!c)return;
  if(c.npc!==id||c.loc!==s.player.loc||c.sect!==sectKey(s.player)||s.world.tick<c.tick||s.world.tick-c.tick>LIFE_DIALOGUE_POLICY.contextTicks||
    s.now!==undefined&&c.now!==undefined&&(s.now<c.now||s.now-c.now>LIFE_DIALOGUE_POLICY.contextMs)){
    m.delete(s.player.id);return;
  }
  return c;
}
export function clearLifeDialogue(s: GameState): void { ledger(s.world).delete(s.player.id); }
export function observeLifeDialogueAction(s: GameState,action: Action): void {
  if(action.type!=='look'&&(action.type!=='talk'||!!action.name))clearLifeDialogue(s);
  if(action.type==='talk'&&action.id){lifeDialogueContext(s,action.id);if(action.text&&lifeQuestionKind(action.text)==='none')clearLifeDialogue(s);}
}
/** Only the caller's verified actually delivered rule facts can create this context. */
export function rememberLifeDialogue(s: GameState,id: string,facts: readonly LifeFactView[]): void {
  if(!isLifeDialogueNpc(id)||s.world.npc[id]?.loc!==s.player.loc||s.world.npc[id]?.departed)return;
  const valid=facts.filter(f=>f.ref&&f.eventId>0&&Number.isSafeInteger(f.eventId)).slice(0,LIFE_DIALOGUE_POLICY.maxFacts);
  if(!valid.length)return;
  const m=ledger(s.world);m.delete(s.player.id);
  if(m.size>=LIFE_DIALOGUE_POLICY.maxPlayers)m.delete(m.keys().next().value!);
  m.set(s.player.id,{npc:id,loc:s.player.loc,sect:sectKey(s.player),tick:s.world.tick,now:s.now,
    refs:valid.map(f=>({ref:f.ref,source:{...f.source},eventId:f.eventId,at:f.at}))});
}
export function lifeFollowupSelection(s:GameState,id:string,available:readonly LifeFactView[],question?:string):LifeSelection {
  const c=lifeDialogueContext(s,id);
  if(!c)return {kind:'clarify',refs:[]};
  // A ref is an occurrence, not just an actor/beat label. Revocation or replacement invalidates it.
  if(c.refs.some(old=>!available.some(f=>f.ref===old.ref&&f.eventId===old.eventId&&f.at===old.at
    &&f.source.actor===old.source.actor&&f.source.arc===old.source.arc&&f.source.beat===old.source.beat))){
    clearLifeDialogue(s);return {kind:'unknown',refs:[]};
  }
  const t=deicticText(question??'');
  const repeat=/^(?:那|那么|所以)?(?:再(?:说|讲)(?:一遍|一次)|重说一遍|重复一遍|你刚说的呢)$/.test(t);
  const pronoun=/^(?:那|那么|所以)?(?:那个人|他|她|它)(?:现在|后来|最近)?(?:呢|怎么样|怎么了|还好)/.test(t);
  const sources=new Set(c.refs.map(f=>f.source.actor+':'+f.source.arc));
  if(pronoun){
    if(sources.size!==1)return {kind:'clarify',refs:[]};
    const others=c.refs.filter(f=>f.source.actor!==id),actors=new Set(others.map(f=>f.source.actor));
    // No entity is inferred from a pronoun or from names mentioned inside an authored sentence.
    return actors.size===1?{kind:'selected',refs:[...new Set(others.map(f=>f.ref))]}:{kind:'clarify',refs:[]};
  }
  if(repeat)return {kind:'selected',refs:[...new Set(c.refs.map(f=>f.ref))]};
  if(sources.size!==1)return {kind:'clarify',refs:[]};
  const old=c.refs.reduce((latest,f)=>f.source.beat>latest.source.beat?f:latest);
  const next=available.filter(f=>f.source.actor===old.source.actor&&f.source.arc===old.source.arc&&f.source.beat>old.source.beat)
    .sort((a,b)=>b.source.beat-a.source.beat);
  // An absent new fact is not permission to jump to somebody else's newest story.
  return next[0]?{kind:'selected',refs:[next[0].ref]}:{kind:'unknown',refs:[]};
}
export function withLifeSelection<T>(s:GameState,id:string,selection:LifeSelection,run:()=>T):T {
  hints.set(s.player,{world:s.world,npc:id,loc:s.player.loc,sect:sectKey(s.player),selection});
  try{return run();}finally{hints.delete(s.player);}
}
export function lifeSelectionFor(w:WorldState,p:Player,id:string):LifeSelection|undefined {
  const h=hints.get(p);return h&&h.world===w&&h.npc===id&&h.loc===p.loc&&h.sect===sectKey(p)?h.selection:undefined;
}
export function mayMentionChatOffer(w:WorldState,p:Player,id:string,questIds:readonly string[]):boolean {
  const mark=offerMentions.get(w)?.get(p.id+':'+id);
  return !mark||mark.day!==w.day||questIds.some(q=>!mark.ids.includes(q));
}
export function markChatOfferDelivered(w:WorldState,p:Player,id:string,questIds:readonly string[]):void {
  let m=offerMentions.get(w);if(!m){m=new Map();offerMentions.set(w,m);}
  const key=p.id+':'+id;m.delete(key);
  if(m.size>=LIFE_DIALOGUE_POLICY.maxPlayers)m.delete(m.keys().next().value!);
  m.set(key,{day:w.day,ids:[...questIds].slice(0,1)});
}
