/**
 * ★ T-178 / D-197：**关键词接话** —— 玩家问到点子上，他就答那件事（取句规则；话题表在 `data/keyword-topics.ts`）。
 *
 * 纯函数：只读玩家、世界与静态表，**不写任何东西**、不取随机数（于是不影响随机流）。
 * 调用方是 `talk.ts` 的规则答话链；AI 开着时，它取出的这句就是交给 AI 的底稿（AI 只改措辞，铁律 3）。
 *
 * 在答话链里的位置（`talk.ts`）：
 * ```
 * ★ 关键词话题  >  他听说的新鲜事（T-095）  >  场景戏  >  台词库（含汉字重叠路由）
 * ```
 * 关键词压过「新鲜事」：玩家问的是破庙，他却讲铁匠铺今天没开火 —— 那正是审查 P1-3 说的「打的字没人听」。
 * 新鲜事不会丢：这一轮没说，就不记「已说过」，下次再说。
 */
import type { Player,WorldState } from './types.ts';
import { peerActivityOf } from './sect-peer-life.ts';
import { ITEMS } from './world-data.ts';
import { KEYWORD_SILENT, KEYWORD_TOPICS, type KeywordTopic } from './data/keyword-topics.ts';
import { hasMortalArt } from './chapter1.ts';
import { stageOf } from './questline.ts';
import { trialRefusal, TRIAL_REFUSAL_TEXT } from './sect-trial.ts';
import { configuredSectPeer } from './data/sects.ts';

/** 话题的「之后」状态（`before` / `after` 两句取哪句）。没写的话题恒为「之前」 */
const AFTER: Readonly<Record<string, (p: Player) => boolean>> = {
  jiuan: (p) => p.flags.chapter1?.caseReported === true,
  yaoxiang: (p) => p.flags.chapter1?.caseReported === true,
  wuyi: (p) => hasMortalArt(p)
};

/** 0~999 的汉字数（台词里的价钱用；超出范围原样给阿拉伯数字） */
function han(n: number): string {
  const D = '零一二三四五六七八九';
  if (!Number.isInteger(n) || n < 0 || n > 999) return String(n);
  if (n < 10) return D[n]!;
  const h = Math.floor(n / 100), t = Math.floor((n % 100) / 10), u = n % 10;
  let s = h ? D[h]! + '百' : '';
  if (t) s += (h || t !== 1 ? D[t]! : '') + '十';
  else if (h && u) s += '零';
  if (u) s += D[u]!;
  return s;
}

/** `{价:物品}` ⇒ `ITEMS[物品].price` 的汉字数（查不到 ⇒ 整句不用，宁缺毋滥） */
function fillLine(line: string): string | null {
  let ok = true;
  const out = line.replace(/\{价:(.+?)\}/g, (_, name: string) => {
    const price = ITEMS[name]?.price;
    if (typeof price !== 'number') { ok = false; return ''; }
    return han(price);
  });
  return ok ? out : null;
}

/** 玩家的话命中了哪个话题（命中词数最多的；平手按表序；一个都没中 ⇒ null） */
export function keywordTopicOf(text: string): KeywordTopic | null {
  const t = text.trim();
  if (!t) return null;
  let best: KeywordTopic | null = null;
  let bestHits = 0;
  for (const topic of KEYWORD_TOPICS) {
    if (topic.context && !topic.context.test(t)) continue;
    const hits = topic.words.filter((w) => t.includes(w)).length;
    if (hits > bestHits) { best = topic; bestHits = hits; }
  }
  return best;
}

/**
 * 这位 NPC 对这句话该怎么接（不该接 ⇒ null，调用方照常走后面的答话链）。
 */
export function keywordReplyFor(npcId: string, p: Player, text: string,world?:WorldState): { line: string; topic: string } | null {
  const peer=configuredSectPeer(npcId)?.peer;
  if(peer) { const topic=peer.keywords.find(t=>t.words.some(w=>text.includes(w))); if(topic) {
    const activity=world&&['duty','busy'].includes(topic.key)?peerActivityOf(world,npcId):undefined;
    return {line:activity?'“我眼下正在'+activity+'。”':topic.line,topic:'sect_peer_'+topic.key};
  } }
  // 职分内的流程问题优先；只指路，不触发报名、试炼或发奖。
  if (['yinjie_dizi', 'kaohe_zhishi'].includes(npcId)
      && /考核|试炼|石傀|报名|入门|配给|领剑|问心|拜师|收徒|宗门|青云|怎么走|怎么去|下一步/.test(text)) {
    const stage = stageOf(p);
    let line: string;
    if (stage >= 11) line = '“入门之礼已经行过，腰牌便是凭证。往后的差事，去问宗门里值守的人。”';
    else if (stage >= 9) line = '“石傀这一关你已经过了。试炼台西侧是问心殿，去找考核长老；问心和入门之礼都由他主持。”';
    else if (stage < 7) line = p.realm < 1 ? '“先习成仙法、入炼气，再到青云山脚找江砚报名。山门只认身上有气的人。”'
      : '“先到青云山脚找江砚，在人物卡里报名参加入门考核。名册记下，才轮得到你上台。”';
    else if (stage < 8) line = '“名册里已有你的名字。沿石阶北上，穿过青云山门，到演武台领取青纹法剑，再往里侧的试炼台去。”';
    else {
      const refusal = trialRefusal(p);
      line = refusal ? '“' + TRIAL_REFUSAL_TEXT[refusal] + '”'
        : '“配给记在你名下，青纹法剑已经领过。演武台里侧就是试炼台，过去后在游历页顶部跟踪「求仙」线索，点「出手 · 试炼石傀」并打赢它。六个照面内分出胜负，过关后再去西侧问心殿找长老。”';
    }
    return { topic: 'sect_process', line };
  }
  if (KEYWORD_SILENT.has(npcId)) return null;
  const topic = keywordTopicOf(text);
  if (!topic) return null;
  if (topic.key === 'jiuan' && npcId === 'wangzhanggui' && p.flags.chapter1?.caseDeep) return { topic: topic.key, line: '“那是山上订的封材。能把未开的箱子抽空，不会是凡人。为什么没人下来问，你上山去问。”' };
  const own = topic.lines[npcId];
  const raw = own === undefined
    ? topic.fallback
    : typeof own === 'string'
      ? own
      : (AFTER[topic.key]?.(p) ? own.after : own.before);
  const line = fillLine(raw);
  return line ? { line, topic: topic.key } : null;
}
