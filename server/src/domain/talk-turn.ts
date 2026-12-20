import { requestsAction } from './talk-input.ts';
/** Rule-only answer contract. It never changes permissions, social verdicts or world state. */
import { isQuestion } from './npc-cn-intent/recognize.ts';
import { chineseClauses } from './npc-cn-intent/clauses.ts';

/** Positive, closed routing for ordinary voice/recall questions. Mixed duties,
 * third-party events and imperatives retain the existing authoritative planner.
 * This grants no expression capability: the original Action still decides that.
 */
export function ordinaryConversation(text: string): boolean {
  if (!text || text.length > 240 || /[“”「」『』"]/.test(text)) return false;
  const clauses = chineseClauses(text).map(c => c.trim());
  const question = (c: string) => {
    const t = c.replace(/^(?:请问|那么|那)/, '').replace(/[吗呢呀啊]$/, '');
    return /^(?:你|您)(?:自己)?(?:平日|平时|通常|一向)?(?:最(?:看重|在意|重视)什么|怎么待人|如何待人|是什么性格|性子怎么样)$/.test(t)
      || /^(?:(?:还记得|记不记得))?(?:(?:我|你)(?:刚才|方才|之前|上回|上次)|(?:刚才|方才)(?:我|你))(?:都)?(?:说|讲|聊|谈|提)(?:了|过|的)?(?:什么|哪些事|哪件事|(?:最)?(?:担心|害怕|怕|喜欢|在意|看重)什么)$/.test(t)
      || /^(?:(?:我|你)(?:刚才|方才)|(?:刚才|方才)(?:我|你))(?:都)?问(?:了|过)?(?:你|我|您)?(?:什么|哪些事|哪件事)$/.test(t)
      || /^(?:(?:我|你)(?:刚才|方才)|(?:刚才|方才)(?:我|你))(?:最)?(?:担心|害怕|怕|在意|看重|喜欢)(?:的)?(?:什么|哪件事|哪些事)$/.test(t)
      || /^(?:换作你|你(?:自己)?)(?:你)?(?:会|又会)?(?:怎么|如何)(?:取舍|选择|打算|处理|办|做)$/.test(t)
      || /^你自己的取舍(?:又)?是什么$/.test(t)
      || /^(?:我|你)(?:刚才|方才)(?:把|将)什么(?:东西|物件)?(?:留在|放在)(?:哪里|哪儿)(?:了)?$/.test(t)
      || /^(?:上回|上次|先前|之前)(?:我们|咱们|我跟你|我和你)(?:都)?(?:聊|说|谈|讲)(?:过|了|的)?(?:什么|哪些事|哪件事)$/.test(t)
      || /^(?:我们|咱们)(?:之前|以前|从前)(?:有过|有)?(?:什么往来|什么交情|什么买卖)$/.test(t);
  };
  let hasQuestion = false;
  for (const [index, c] of clauses.entries()) {
    if (question(c)) { hasQuestion = true; continue; }
    if (c === '换作你' && /^你(?:自己)?(?:会|又会)?(?:怎么|如何)(?:取舍|选择|打算|处理|办|做)$/.test(clauses[index + 1] ?? '')) continue;
    if (/^(?:请)?只(?:说|讲)(?:你|您)(?:确实|还)?记得的$/.test(c)) continue;
    // A self-disclosure may precede the question; no assertions about an NPC's
    // life, additional question or request is admitted through this exception.
    if (!/[你您他她？?]|什么|怎么|哪|为何|为什么|能否|是否|吗|呢|请|帮我|替我|给我|领取|接取|兑换/.test(c)
      && /^(?:我(?:今天|平日|平时)?(?:最)?(?:担心|害怕|怕|喜欢|在意|看重)|(?:出发前|出门前|临行前)(?:我)?(?:总|都|会|要))/.test(c)) continue;
    return false;
  }
  return hasQuestion;
}

export interface TalkTurn {
  kind: 'button' | 'question' | 'answer' | 'statement';
  /** Spontaneous news belongs to a button greeting, not to an unrelated text turn. */
  unsolicited: boolean;
  relationship: boolean;
  actionRequest: boolean;
  news: boolean;
  newsScope?: 'woods';
}
export function asksPersonalLife(text: string): boolean {
  return /你|您|自己|本人|近况/.test(text) && /近况|最近|近来|这阵|这几天|动静|忙什么|怎么了/.test(text)
    && !/镇上|镇里|街上|官道|山里|全镇|村里|村中/.test(text)
    && !/(?:你|您).{0,8}(?:听说|听到|听见|知道|听闻|打听到)/.test(text);
}
/** Remove discourse words, retaining any concrete subject that still needs a matching fact. */
export function generalLifeInquiry(question: string): boolean {
  const remainder = question.replace(/[\s，,。！!？?、；;：:“”"'‘’]/g, '').replace(
    /听说|听闻|想问|请问|打听|说说|聊聊|讲讲|我想知道|我想了解|你这边|您这边|你那边|您那边|你这里|您这里|你|您|自己|本人|最近|近来|近日|这阵子|这阵|这几天|这些天|前些日|前些天|上回|上次|后来|然后|接着|后续|之后|结果|有点|有什么|有没有|发生|什么时候|何时|打算|什么|怎么回事|怎么样了|怎样了|怎么样|怎样|怎么了|怎么|回事|新鲜事|新鲜|事情|近况|动静|进展|情况|在忙些什么|在忙些啥|忙些什么|忙什么|忙些啥|在忙|过得|如何|还好|好些|开|吗|么|呢|啊|呀|吧|的|是|了|有/g, '');
  return remainder.replace(/事儿|事/g,'').length === 0;
}
export function talkTurnOf(raw: string, answeringNpcQuestion = false): TalkTurn {
  const text = raw.trim();
  if (!text) return { kind: 'button', unsolicited: true, relationship: false, actionRequest: false, news: false };
  const actionRequest = requestsAction(text);
  const question = actionRequest || isQuestion(text) || /是不是|是否|有没|告诉我|说说|讲讲|聊聊|打听|想了解|想知道|(?:呢|吗|么)[。！!]*$/.test(text);
  const relationship = /怎么看|如何看待|怎么评价|印象|看法|交情|熟不熟|认不认识|(?:你|您).{0,12}认识.{0,8}(?:吗|么|不)|(?:你|您).{0,12}(?:关系|相处)|(?:觉得|认为).{0,12}(?:怎么样|怎样|如何)|(?:这人|这个人|为人|人品|性情|性子)/.test(text);
  const newsScope = /^(?:请问|想问|打听一下)?(?:最近|近来|近日|这阵子|这几天)?(?:山里|山林|后山|林子里|林中)(?:怎么样|如何|太平吗|还太平吗)[？?。！!]*$/.test(text) ? 'woods' as const : undefined;
  const news = !!newsScope || !asksPersonalLife(text) && /消息|新鲜事|传闻|风声|怪事|动静/.test(text)
    && !text.replace(/[\s，,。！!？?、；;：:]/g,'').replace(/消息|新鲜事|传闻|风声|怪事|动静|请问|想问|想打听|打听一下|听说|听到|听见|听闻|知道|说说|聊聊|讲讲|你|您|这边|这里|最近|近来|近日|这几天|这些天|这阵子|镇上|镇里|这儿|什么|有没有|可有|有|可|些|的|吗|么|呢|啊|呀|吧/g,'');
  return { kind: question || news ? 'question' : answeringNpcQuestion ? 'answer' : 'statement', unsolicited: false, relationship, actionRequest, news, ...(newsScope ? { newsScope } : {}) };
}
