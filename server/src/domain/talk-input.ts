/** Shared, read-only interpretation of direct speech. Never grants an action or stores text. */
import type { WorldState } from './types.ts';
import { npcDefOf } from './npc-registry.ts';
import { strangerLabelOf } from './acquaintance.ts';
import { chineseClauses, negativeClause } from './npc-cn-intent/clauses.ts';

const close: Readonly<Record<string,string>> = {'「':'」','『':'』','“':'”','"':'"'};
/** Only peel a quote enclosing the WHOLE utterance; embedded/reported speech stays quoted. */
export function directSpeech(raw: string): string {
  let text=raw.trim();
  for(let n=0;n<3;n++) {
    const end=close[text[0]!];if(!end||text.at(-1)!==end)break;
    const stack:string[]=[];let whole=true;
    for(let i=0;i<text.length;i++) {
      const c=text[i]!;
      if(stack.at(-1)===c)stack.pop();else if(close[c])stack.push(close[c]!);
      if(!stack.length&&i<text.length-1){whole=false;break;}
    }
    if(!whole||stack.length)break;
    text=text.slice(1,-1).trim();
  }
  return text;
}
/** Mask embedded quotations for action polarity; do not execute someone else's words. */
export function activeSpeech(text: string): string {
  return text.replace(/[“「『"][^”」』"]*[”」』"]/g,'');
}
export function npcTalkText(w:WorldState,id:string,raw:string):string {
  let text=directSpeech(raw);
  const def=npcDefOf(w,id);
  // The public Action boundary also receives prototype-like invalid IDs in red-team tests.
  // Do not dereference inherited/non-NPC registry values before the original presence guard.
  if(!def||typeof def.name!=='string')return text;
  const candidateLabel=strangerLabelOf(w,id),label=typeof candidateLabel==='string'?candidateLabel:null;
  const aliases=[def?.name,...(def?.name.split('·')??[]),label,'前辈','师傅','师父','老先生','掌柜的']
    .filter((s):s is string=>!!s).sort((a,b)=>b.length-a.length);
  for(const alias of aliases)if(text.startsWith(alias)&&/^[，,、：:\s]/.test(text.slice(alias.length))){
    text=text.slice(alias.length).replace(/^[，,、：:\s]+/,'');break;
  }
  // A trailing vocative is also an address, not another topic or named entity.
  const punctuation=text.match(/[。！!？?]+$/)?.[0]??'';
  const body=punctuation?text.slice(0,-punctuation.length):text;
  for(const alias of aliases)if(body.endsWith(alias)&&/[，,、：:\s]$/.test(body.slice(0,-alias.length))){
    text=body.slice(0,-alias.length).replace(/[，,、：:\s]+$/,'')+punctuation;break;
  }
  return text;
}
/** Bounded conversational subjects, rather than every unresolved question. */
export function ordinarySpeech(raw:string):boolean {
  const text=directSpeech(raw),active=activeSpeech(text);
  if(active!==text||requestsAction(text)||/这番|那番|这件事|那件事|这桩|那桩|这回事|这事/.test(text))return false;
  const parts=chineseClauses(active).map(s=>s.trim()).filter(Boolean);
  if(isAcknowledgement(text)||declinesInnPrice(text))return true;
  return parts.length>0&&parts.every(part=>
    /^(?:你好|您好|嗨|早啊|早上好|早安|晚上好|午安|又见面了|又碰面了|过得可好|多谢|谢谢|告辞|再见|这会儿可得闲|今日天气不错|今天天气不错)[啊呀呢吧！!。]*$/.test(part)
    || /^(?:你|您)(?:看|说|觉得|认为|更愿意|更喜欢|喜欢|偏爱|平日|平时|平常|通常|闲时|得空|最看重|最在意).*(?:如何|怎样|顺心|喜欢|愿意|哪边|哪种|哪个|什么|怎么|还是|消遣|爱好|看重|在意|图个)/.test(part)
    || /^(?:山下和镇上|热闹和清静|热闹还是清静|做人|人这一辈子)/.test(part)
    || /^(?:你|您).{0,8}(?:做人|这一辈子).{0,8}(?:看重|在意|图|觉得)/.test(part));
}
/** Direct requests only. Negation/history/word questions are scoped per clause, not globally. */
export function requestsAction(raw:string):boolean {
  const text=activeSpeech(directSpeech(raw));
  return chineseClauses(text).some(part=>{
    const p=part.trim();
    if(negativeClause(p)||/^(?:讲讲|说说|还记得)?(?:我|你|您|他|她)?(?:以前|从前|上回|上次|刚才|昨日|昨天|当年|那时|曾经)|(?:给|送|借|托)过(?!去|来)/.test(p))return false;
    if(/字义|读音|什么意思|这个词|一词|怎么写|怎么读/.test(p))return false;
    if(/^(?:你|您|他|她).{0,5}(?:以前|曾经|刚才|昨天|上回)/.test(p))return false;
    return /(?:我|在下)?(?:给|送|赏|付|借给)(?:你|您).{0,16}(?:灵石|银钱|银两|银子|铜钱|钱|报酬)|(?:借|给|送|赏)我.{0,12}(?:灵石|银钱|银两|银子|铜钱)/.test(p)
      || /(?:帮|替|为)(?:我|在下|我们)(?!解释|介绍|讲解|说说|讲讲|回忆|分析|想想|算算|看看|确认|核对|指点|指路|想一想|说清|讲清|回答|讲述|说一说|讲一讲)/.test(p)
      || /(?:帮我|替我|为我).{0,16}(?:送|捎|递|传|办|买|拿|取|领|偷|杀|找人)|(?:顺便|另外).{0,8}(?:把|将).{0,16}(?:送|捎|递|传|拿)/.test(p)
      || /(?:给|送|传给|教)我(?!介绍|解释|讲解|说说|讲讲|讲个|说个|举个|指路|说清|讲清)|把.{0,16}(?:给|送|传)(?:给)?我/.test(p)
        && !/^(?:是不是|是否|有没有|谁|为什么|为何|何时|什么时候|以前|从前|上回|刚才|已经|介绍|解释|讲解|说说|讲讲)/.test(p);
  });
}

export const TALK_ACTION_REFUSAL='“这件事不能只凭一句话办成。要办理，还得按原来的规矩来。”';
/** No world fact or resource promise: a greeting fallback should still answer the greeting. */
export function ordinaryGreetingReply(text:string):string|null {
  return /^(?:你好|您好|嗨|早啊|早上好|早安|午安|晚上好|又见面了|又碰面了)[啊呀。！!]*$/.test(text.trim())
    ?'“见过了。有什么话，你慢慢说。”':null;
}

/** Closed consultation about the inn's authored quotation, never payment or a life event. */
export function innPriceQuestion(raw:string):'quote'|'complaint'|null {
  const text=directSpeech(raw).replace(/\s/g,'');
  if(!text||text.length>160||requestsAction(text)||/[“”「」『』"]/.test(text)
    ||/那坛|这坛|酒坛|酒坊|南边|三倍|商队|旧案|任务|差事|功法|秘密|谁|哪里|哪儿|在哪|怎么走|什么意思|这个词|字义|读音|假如|假设|有人|行商|客商|他|她/.test(text))return null;
  const clauses=chineseClauses(text).map(s=>s.trim()).filter(Boolean);
  if(clauses.some(c=>negativeClause(c)||/^(?:请)?别(?:再)?(?:问|提|说)/.test(c)))return null;
  const complaint=/^(?:这也|也|怎么|怎么会|这么|那么|也太|太|真够|真|可真|有点)?(?:这么|那么)?贵(?:的|了|啊|呀|吧|吗|呢|么)?$/;
  if(clauses.length===1&&complaint.test(clauses[0]!))return 'complaint';
  const price=/住一晚|住一宿|留宿|住店|住宿|客房|房钱|房价|房费|酒价|酒钱|五十文|50文/;
  if(!clauses.some(s=>price.test(s)))return null;
  const clarifier=/^(?:啥|什么|你|您|这|那|不是|刚才|方才|怎么|到底|说|讲|报|再|一遍|不清楚|说不清楚|清楚|吗|呢|么|了|啊|呀|吧|还|却|又)+$/;
  const charging=/^(?:到底|究竟)?(?:是)?(?:怎么|如何)(?:收|算|收费|计价)(?:的)?(?:吗|呢|么|啊|呀)?$/;
  return clauses.every(s=>price.test(s)||clarifier.test(s)||charging.test(s)||complaint.test(s))?'quote':null;
}

/** A whole acknowledgement cannot make an unrelated scripted line relevant. */
export function isAcknowledgement(raw:string):boolean {
  const parts=chineseClauses(directSpeech(raw)).map(s=>s.trim()).filter(Boolean);
  return parts.length>0&&parts.every(s=>/^(?:是的|对的|没错|是啊|对啊|嗯|好|好的|明白了|我明白了|知道了|我知道了|我还好|还好|挺好|多谢关心|谢谢关心)[啊呀呢吧！!。]*$/.test(s));
}

/** Explicitly declining this one closed topic; no additional subject or action. */
export function declinesInnPrice(raw:string):boolean {
 const text=directSpeech(raw).replace(/\s/g,'');
 if(!text||requestsAction(text)||/[“”「」『』"]/u.test(text))return false;
 const clauses=chineseClauses(text).filter(Boolean),price=/住店|住宿|房钱|房价|房费|酒钱|酒价/;
 const negative=(c:string)=>negativeClause(c)||/^(?:请)?别(?:再)?(?:问|提|说)/.test(c);
 return clauses.some(c=>price.test(c))&&clauses.some(negative)&&clauses.every(c=>
  /^(?:我)?(?:不是来问|不想问|不想谈|不想聊|不问|不谈|不聊)(?:住店多少钱|住宿多少钱|房钱|房价|房费|酒钱|酒价)(?:的|了)?$/.test(c)
  || /^(?:请)?别(?:再)?(?:问|提|说)(?:住店多少钱|房钱|房价|房费|酒钱|酒价)(?:了)?$/.test(c)
  || /^(?:住店多少钱|住宿多少钱|房钱|房价|房费|酒钱|酒价)$/.test(c)
  || /^(?:先|暂时|这次)?(?:不问|不谈|不聊)(?:了)?$/.test(c));
}
