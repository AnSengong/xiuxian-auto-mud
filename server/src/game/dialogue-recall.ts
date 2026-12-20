import {innPriceQuestion} from '../domain/talk-input.ts';
/** Shared, read-only recall fallback. No database access or new memory writes.
 * This recognizes explicit questions about this pair's conversation, not arbitrary
 * retrospective language. Existing chapter/action/life guards retain final authority.
 */
export const UNKNOWN_CONVERSATION = '你说的那次交谈，我没有印象。';
export interface ConversationRecall {
  readonly mode: 'history' | 'bounded'; readonly empty: boolean; readonly fallback: string;
  /** Only compound questions need the verbatim prefix; ordinary replies keep their voice. */
  readonly requiredPrefix?: string;
  /** Explicit "what did I ask" requests are answered from the actual pair turn. */
  readonly verbatim?: boolean;
}

function asksConversationRecall(text: string): boolean {
  const t = text.replace(/\s/g, '');
  // A closed price consultation asks about the charge, not what was said.
  // Keep it as a source utterance for a later explicit recall question.
  if(innPriceQuestion(t))return false;
  // A quotation or a reminder/instruction alone is not a recall question.
  if (!/[？?]|什么|哪些|哪件|还记得|记不记得|记得吗|记得我|记得咱|记得我们|记得你|记得上/.test(t)) return false;
  // A correction with a trailing "你怎么看" is still a source utterance.
  if (/说错了|我其实(?:担心|害怕|怕|在意|喜欢)/.test(t)) return false;
  if (/^(?:有人说|他问|她问|书上说|假如|如果)/.test(t)) return false;
  return /(?:上回|上次|先前|之前|前几天|刚才|方才).{0,18}(?:聊|说|谈|讲|告诉|提到|提过|问过)/.test(t)
    || /^(?:我|你)(?:改口|更正|纠正)(?:以后|后).{0,12}(?:什么|哪件事)/.test(t)
    || /^(?:最早|最初|一开始)(?:我|你)(?:说|讲|提)/.test(t)
    || /^(?:我|你)(?:刚才|方才)(?:把|将).{0,16}(?:什么|哪里|哪儿)/.test(t)
    || /^(?:(?:我|你)(?:刚才|方才)|(?:刚才|方才)(?:我|你))(?:最)?(?:担心|害怕|怕|在意|看重|喜欢)(?:的)?(?:什么|哪件事|哪些事)/.test(t)
    || /(?:还记得|记不记得).{0,12}(?:我们|咱们|我跟你|我和你|我之前|我上次|我刚才|上回|上次)/.test(t)
    || /(?:我|你)(?:刚才|方才|之前|上回|上次).{0,8}(?:说|问|提|告诉)/.test(t)
    || /(?:我们|咱们).{0,8}(?:之前|以前|从前).{0,8}(?:往来|交情|买卖)/.test(t);
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((s): s is string => typeof s === 'string' && !!s.trim()) : [];
}
function excerpt(s: string, limit = 42): string {
  const chars = Array.from(s.replace(/[\r\n]/g, ' '));
  return chars.length > limit ? chars.slice(0, limit - 1).join('') + '…' : chars.join('');
}

function rememberedLine(s: string): string {
  // Fixed rendering of existing projections, not a summary of player/model prose.
  // Remove the rule summary's internal turn count; preserve age/uncertainty labels.
  return s.replace(/这一场对方开口\d+回。?$/, '')
    .replace(/对方跟你/g, '你跟我').replace(/^他和我/, '你和我').replace(/^他与我/, '你与我');
}

/** Derive only from the final, scoped payload; never consult fallback_reply,
 * avoid, persona, familiarity, current player claims, or another player's data.
 * Missing/invalid payload returns null so it cannot replace an authored fallback.
 */
export function conversationRecallOf(ruleText: string, normalizedQuestion?:string): ConversationRecall | null {
  let p: Record<string, any>;
  try { p = JSON.parse(ruleText); } catch { return null; }
  if (!p || typeof p.player_says !== 'string') return null;
  if(normalizedQuestion!==undefined)p={...p,player_says:normalizedQuestion};
  if(!asksConversationRecall(p.player_says))return null;
  const history: { role: string; text: string }[] = Array.isArray(p.history) ? p.history.filter((t: any) =>
    t && (t.role === 'player' || t.role === 'npc') && typeof t.text === 'string' && t.text.trim()
    && !t.text.includes('【当面场景】') && t.text !== UNKNOWN_CONVERSATION
    && !asksConversationRecall(t.text)) : [];
  // A truncated payload does not establish the first utterance of the meeting.
  if (/^(?:最早|最初|一开始)(?:我|你)(?:说|讲|提)/.test(p.player_says))
    return Object.freeze({mode:'history',empty:true,fallback:UNKNOWN_CONVERSATION});
  const short = /刚才|方才|改口|更正|纠正/.test(p.player_says)
    || (!/上回|上次|前几天/.test(p.player_says) && history.length > 0 && !/往来|交情|买卖/.test(p.player_says));
  const targetRole = /你(?:刚才|方才)|(?:刚才|方才)你/.test(p.player_says) ? 'npc' : 'player';
  let turn = history.filter(t => t.role === targetRole).at(-1);
  if (turn && /改口|更正|纠正/.test(p.player_says)) {
    const correction = turn.text.match(/(?:我(?:其实|真正)|更正为|改成)[^。！？!?]*/u)?.[0];
    if (correction) turn = {...turn,text:correction};
  }
  const pairEvents = [...strings(p.memory?.core), ...strings(p.about_you)];
  const topics = [...strings(p.memory?.recent), ...strings(p.earlier)];
  // Asking about dealings should cite an actual pair event before a generic
  // "chatted a few words" summary. Conversation-topic questions keep their order.
  const dealings = /(?:我们|咱们).{0,8}(?:之前|以前|从前).{0,8}(?:往来|交情|买卖)/.test(p.player_says);
  const memories = [...(dealings ? [...pairEvents, ...topics] : [...topics, ...pairEvents]), ...strings(p.memory?.older)];
  // Exact short-term words cannot be reconstructed from a long-term topic summary.
  if (short && turn && targetRole === 'player'
    && /你(?:自己)?的?取舍|你(?:自己)?(?:会|最|平日)|换作你|那你|至于你/.test(p.player_says)) {
    // Quote bounded, literal sentences from this pair only. The second clause is
    // an attributed old utterance, never a new personality or world fact.
    const first = (s: string, limit: number) => excerpt(s.match(/^[^。！？!?]*[。！？!?]?/u)?.[0] || s, limit);
    const requiredPrefix = '你方才说：「' + first(turn.text, 24) + '」';
    const own = history.filter(t => t.role === 'npc').at(-1);
    // Spend the remaining character budget on the whole previous NPC turn:
    // its first sentence may only be an acknowledgement of the player's concern.
    const fallback = requiredPrefix + (own ? '；我先前说：「'
      + excerpt(own.text, 60 - Array.from(requiredPrefix).length - 8) + '」' : '');
    return Object.freeze({ mode: 'history', empty: false, requiredPrefix, fallback });
  }
  const verbatim = /^(?:(?:我|你)(?:刚才|方才)|(?:刚才|方才)(?:我|你))(?:都)?(?:问|说|讲|提(?:到|过)?)(?:了|过)?(?:你|我|您)?(?:什么|哪些事|哪件事)[？?。\s]*$/.test(p.player_says);
  if (short) return Object.freeze({ mode: 'history', empty: !turn, ...(verbatim ? {verbatim:true} : {}), fallback: turn
    ? (targetRole === 'player' ? '你方才说：' : '我方才说：') + '「' + excerpt(turn.text) + '」'
    : UNKNOWN_CONVERSATION });
  if (memories.length) return Object.freeze({ mode: 'bounded', empty: false,
    fallback: '我只记得：' + '「' + excerpt(rememberedLine(memories[0]!)) + '」' });
  // Current-session turns do not prove a previous meeting occurred.
  return Object.freeze({ mode: 'bounded', empty: true, fallback: UNKNOWN_CONVERSATION });
}

/** A fact of speech from this pair's frozen, bounded history, not a new world claim.
 * Only the closed nonempty literal-recall branch can supply this exact text.
 */
export function isConversationQuote(recall: ConversationRecall | undefined, text: string): boolean {
  return recall?.mode === 'history' && recall.verbatim === true && !recall.empty && text === recall.fallback;
}

export function guardConversationRecall(recall: ConversationRecall | undefined | null, text: string, failed: boolean): string {
  const tail = recall?.requiredPrefix ? text.slice(recall.requiredPrefix.length) : '';
  // A compliment or another old story is not an answer to "what would you do".
  // This is a bounded expression check, with source quotation as fallback, not
  // a claim that arbitrary semantic consistency can be proved by a regex.
  const choice = tail.split(/[。！？!?；;]/u).filter(s => !/我(?:当年|曾经|从前)|我(?:方才|刚才|先前)(?:说|讲|答)/.test(s)).join('。');
  const hypothetical = choice.match(/(?:换作|换成|若是|若换作|搁|要是)我(?:身上|的话)?[，,]?(.+)$/u)?.[1];
  const answersSelf = (!!hypothetical || /宁[可肯愿]|先(?!前)|照旧|看重|在意|为重|依(?:规矩|此)|按规矩|要紧|不(?:误|乱|动)|我(?:也|则|仍|最|只)?(?:重|怕|会|取|选|守)|亦取|最重|稳当|多(?:看|核|查|翻|花|问)|放轻|翻检|图个|闷头打|重来|守信|诚字/.test(choice))
    && !/^(?:我|也|还|只是|已经|不知道|不清楚|说不准|记不清|记得|说过|讲过|答过|就是|那些话|就那些|了|的|[\s，。；：！？、,.!?;:])+$/.test(hypothetical ?? choice);
  const incomplete = recall?.requiredPrefix && (!text.startsWith(recall.requiredPrefix)
    || !answersSelf);
  return recall && (recall.mode === 'bounded' || recall.verbatim || recall.empty || failed || incomplete) ? recall.fallback : text;
}

/** Narrow, source-based content checks, frozen with the same scoped request.
 * Prior dialogue is evidence of an expressed preference, never of a new world fact.
 * These checks do not claim to be a general semantic entailment judge. */
export interface ConversationContract { readonly facts: string; readonly previous: string; readonly selfAddresses?:readonly string[] }
export function conversationContractOf(ruleText: string): ConversationContract | null {
  try {
    const p = JSON.parse(ruleText);
    if (!p || typeof p.player_says !== 'string') return null;
    const name=typeof p.npc?.name==='string'?p.npc.name.split('·').at(-1):'';
    const player=typeof p.player==='string'?p.player:'';
    const selfAddresses=name&&!player.startsWith(name[0])?[name,name[0]+'小哥',name[0]+'师傅',name[0]+'掌柜',name[0]+'道长']:[];
    return Object.freeze({ facts: JSON.stringify([p.past, p.known, p.action_facts]),...(selfAddresses.length?{selfAddresses}:{}),
      previous: Array.isArray(p.history) ? p.history.filter((t: any) => t?.role === 'npc' && typeof t.text === 'string')
        .map((t: any) => t.text).join('。') : '' });
  } catch { return null; }
}
export function violatesConversationContract(c: ConversationContract | undefined | null, text: string): boolean {
  if (!c) return false;
  if(/(?:^|\n)\s*(?:action_facts|fallback_reply|player_says|self_facts|chapter_cue)\s*:/i.test(text))return true;
  if(c.selfAddresses?.some(name=>[name+'，',name+',',name+'：',name+':'].some(prefix=>text.trim().startsWith(prefix)))&&/你|您/.test(text))return true;
  // A question, denial or literal attributed recollection is not a new assertion.
  const asserted = text.replace(/[「“][^」”]*[」”]/gu, '').split(/[。！？!?；;]/u)
    .filter(s => s && !/不知|未必|不一定|尚未|没有|没说|不能|并非|难道|是否|是不是|吗/.test(s)).join('。');
  const death = /(?:爹|父亲|娘|母亲|双亲|师父|师傅).{0,10}(?:用命|丧命|身亡|过世|去世|死了|已死|亡故|战死|被杀)/u;
  const evidence = c.facts.split(/[。！？!?；;]/u).filter(s => !/不知|未必|失踪|未归|下落不明|是否|没有/.test(s)).join('。');
  if (death.test(asserted) && !death.test(evidence)) return true;
  // A player's intention does not establish an NPC's previous commitment.
  const promise = /(?:答应了?|应了|承诺了?)(?:你|您)(?:.{0,8})(?:送|给|陪|替|帮|带|去)|(?:既已|既然|早已|已经)(?:应下|应允|承诺)|(?:咱们|我们|你我).{0,4}按约行事/u;
  if (promise.test(asserted) && !promise.test(evidence)) return true;
  // Preserve a previously explicit priority across turns. Broad topic overlap
  // alone does not establish that preference, so the first half is deliberately strict.
  if (/(?:我.{0,8}(?:看重|在意|重视)|不能|不可|莫|不)(?:.{0,4})(?:守时|误时|误了时辰|耽误时辰)/u.test(c.previous)
    && /(?:误时|误了时辰|不守时|晚到).{0,4}(?:事小|无妨|不打紧|不要紧)/u.test(asserted)) return true;
  return false;
}
