/** 第一章行动问答的只读事实。不给全图，不改变移动、学习或任务状态。 */
import type { ExitDir, Player, WorldState } from './types.ts';
import { ITEMS, LOCATIONS } from './world-data.ts';
import { npcDefOf } from './npc-registry.ts';
import { knowledgeVisibleTo } from './facts.ts';
import { isPlaceKnown } from './map-cognition.ts';
import { mortalArtView } from './chapter1.ts';
import { ordinaryConversation } from './talk-turn.ts';
import { innPriceQuestion } from './talk-input.ts';
import { shopOf } from './data/shops.ts';

export interface Ch1ActionFacts {
  topic: 'directions' | 'martial_now' | 'town_now';
  /** Closed authored consultation; do not spend a model call rephrasing its answer. */
  ruleOnly?: true;
  line: string;
  route?: { from: string; target: string; dir: ExitDir; next: string };
  learning?: { canLearn: boolean; learned: boolean; action: { type: 'learn'; name: string }; label: string };
}
const CH1_LOCAL: ReadonlySet<string> = new Set(['zhenzhong', 'jiushi', 'yaopu', 'tiepu', 'beimen', 'guandao', 'shanlin', 'pomeao', 'shanxia']);
const DIR: Record<ExitDir, string> = { n: '北', s: '南', e: '东', w: '西' };

/**
 * ★ GUIDE-CLUE-01：谁能指哪一段路（配置，不靠猜）。
 *
 * 原先只有周大眼一个人会指路 —— 于是玩家听见"北边破庙那位"之后，名字有了、路却没有，
 * 只能等下一行提示。这张表把"谁熟哪片"写清楚：掌柜知道镇内与破庙，铁匠知道北门与官道，
 * 货郎与樵夫知道官道与山林。问到只给**第一段**（与 T-242 同口径），不揭示整条路线。
 */
const ROUTE_KNOWER: Readonly<Record<string, readonly string[]>> = {
  wangzhanggui: ['jiushi', 'zhenzhong', 'yaopu', 'beimen', 'pomeao'],
  zhaotieshan: ['tiepu', 'zhenzhong', 'beimen', 'guandao'],
  huolang: ['guandao', 'zhenzhong', 'beimen', 'shanlin'],
  qiaofu: ['beimen', 'shanlin', 'guandao', 'zhenzhong'],
  xuanqingzi: ['jiushi', 'zhenzhong', 'beimen', 'shanxia', 'pomeao']
};
/** 口语别名（玩家不会打完整地名） */
const PLACE_ALIAS: ReadonlyArray<readonly [RegExp, string]> = [
  [/破庙|庙里|庙中/, 'pomeao'],
  [/酒肆|客栈|店里/, 'jiushi'],
  [/铁铺|铁匠铺|铁匠/, 'tiepu'],
  [/药铺|药堂|回春堂/, 'yaopu'],
  [/官道|大道/, 'guandao'],
  [/山林|林子|后山|山里/, 'shanlin'],
  [/镇中心|镇上|镇里/, 'zhenzhong'],
  [/北门|镇北/, 'beimen'],
  [/山脚/, 'shanxia']
];
const DIRECTIONS = /怎么走|怎么去|怎么到|哪.*路|从哪|哪个出口|问路|在哪|在哪里|往哪|怎么过去|带我去/;
const TOWN_PEOPLE = /镇上.*(人|谁)|都有谁|有哪些人|认识谁|这儿的人/;
const TOWN_TROUBLE = /怪事|不太平|最近.*(事|动静)|出了什么事|有什么动静/;

/** 本人当前地点、落脚点及其眼前出口，另复用合法知识的得知地点。零探索写入。 */
function knownPlaces(w: WorldState, p: Player, id: string): Set<string> {
  const def = npcDefOf(w, id);
  const roots = [w.npc[id]?.loc, def?.home ?? def?.loc, ...(def?.trail ?? []),
    ...knowledgeVisibleTo(w, id, p.id).map(k => k.learnedLoc)];
  const known = new Set<string>();
  for (const loc of roots) {
    if (!loc || !CH1_LOCAL.has(loc) || !LOCATIONS[loc]) continue;
    known.add(loc);
    for (const dest of Object.values(LOCATIONS[loc]!.exits)) if (dest && CH1_LOCAL.has(dest) && LOCATIONS[dest]) known.add(dest);
  }
  return known;
}
/**
 * ★ GUIDE-CLUE-01：他熟的那片 = **原有熟悉范围**（位置 + 邻接 + home/trail + 合法知识）。
 *
 * 原有口径一个字不改：**他站在哪、走过哪，决定他能不能指那段路**
 * （UX-B1 守卫：从山脚出发不许靠邻接把中间节点补齐）。
 * 配置表（ROUTE_KNOWER）只补"他确实听过这处地名"，供"不知道"那句判断用，**不参与寻路** ——
 * 知道有这处 ≠ 知道怎么走。
 */
function knowerPlaces(w: WorldState, p: Player, id: string): Set<string> {
  const known = knownPlaces(w, p, id);
  /* 只给"确实知道这条线"的人补：周大眼不在表里，保持原行为（UX-B1 的守卫正是他） */
  for (const loc of ROUTE_KNOWER[id] ?? []) {
    if (!LOCATIONS[loc]) continue;
    known.add(loc);
    for (const dest of Object.values(LOCATIONS[loc]!.exits)) if (dest && LOCATIONS[dest]) known.add(dest);
  }
  return known;
}
/** 他听过名字的地方（与寻路同集；保留独立读口，便于以后收紧） */
function knowsNameOf(_w: WorldState, _p: Player, _id: string, known: ReadonlySet<string>): ReadonlySet<string> {
  return known;
}
function knownStep(from: string, to: string, known: ReadonlySet<string>): { dir: ExitDir; next: string } | null {
  if (!known.has(from) || !known.has(to)) return null;
  const queue = [{ loc: from, first: null as { dir: ExitDir; next: string } | null }];
  const seen = new Set([from]);
  for (let i = 0; i < queue.length; i++) {
    const node = queue[i]!;
    for (const dir of ['n', 's', 'e', 'w'] as const) {
      const next = LOCATIONS[node.loc]?.exits[dir];
      if (!next || !known.has(next) || seen.has(next)) continue;
      const first = node.first ?? { dir, next };
      if (next === to) return first;
      seen.add(next); queue.push({ loc: next, first });
    }
  }
  return null;
}
/** 问题里点到的地点（全名优先，其次口语别名）；没点到 ⇒ null */
function placeMentioned(question: string): string | null {
  for (const [loc, def] of Object.entries(LOCATIONS)) {
    if (CH1_LOCAL.has(loc) && question.includes(def.name)) return loc;
  }
  for (const [re, loc] of PLACE_ALIAS) if (re.test(question)) return loc;
  return null;
}

export function ch1ActionFactsOf(w: WorldState, p: Player, id: string, question: string): Ch1ActionFacts | null {
  if (w.npc[id]?.loc !== p.loc || w.npc[id]?.departed) return null;
  if (ordinaryConversation(question)) return null;
  // Public, authored consultations are independent of recent personal-life facts.
  // Whole-question patterns reject additional requests and quoted instructions.
  const publicQuestion = question.replace(/\s/g,'').replace(/^(?:掌柜的|樵夫大哥|师傅|请问)[，,]?/,'');
  if (id === 'xuanqingzi' && p.loc === npcDefOf(w,'wangzhanggui')?.loc
    && /^(?:你|您)(?:认识|认不认识)(?:这里|这儿)的掌柜(?:吗)?[？?。]*$/.test(publicQuestion))
    return {topic:'town_now',line:'这里的掌柜是王掌柜。店里的生意细情，你问他本人最清楚。'};
  if (id === 'zhaotieshan' && /^(?:(?:你|你这|这)(?:铁匠铺|铁铺)|你)?(?:都)?(?:能)?(?:打些?什么|打造什么|做什么|卖什么)(?:兵器|武器)[？?。]*$/.test(publicQuestion)) {
    const weapons = (shopOf(id,p)?.goods ?? []).filter(name => ITEMS[name]?.type === 'weapon');
    return {topic:'town_now',line:weapons.length
      ? '眼下货单有'+weapons.join('、')+'。要买点「买卖」；货单外的定制先不应承。'
      : '眼下货单上没有兵器，货单外的定制我先不应承。'};
  }
  const priceQuestion=id==='wangzhanggui'?innPriceQuestion(publicQuestion):null;
  if(priceQuestion==='complaint')return {topic:'town_now',ruleOnly:true,line:'你说的是住店钱，还是酒钱？两样分开算。'};
  if (priceQuestion === 'quote') {
    const quote = npcDefOf(w,id)?.lines[0]?.replace(/["“”]/g,'') ?? '';
    return {topic:'town_now',ruleOnly:true,line:quote+'这是住店的价，酒钱另算。若只歇脚恢复气力，可点「歇息」，不扣钱。'};
  }
  if (id === 'wangzhanggui' && /^(?:我刚到青石镇[，,])?(?:有什么|有啥)(?:要)?注意的(?:吗)?[？?。]*$/.test(publicQuestion))
    return {topic:'town_now',line:'夜里北边山里有动静，别一个人往深处走。客官初来，先认认镇里的药铺和铁匠铺。'};
  if (id === 'qiaofu' && /^(?:山上|山里|山林)(?:安全吗|太平吗)[？?。]*(?:有什么野兽[？?。]*)?$/.test(publicQuestion))
    return {topic:'town_now',line:'山里走动要小心，别一个人往深处去。你问有哪些野兽，我没见全，不敢给你列个准谱。'};
  if (id === 'qiaofu' && /^(?:你)?(?:每天|平日)?砍柴(?:能)?卖多少钱[？?。]*$/.test(publicQuestion))
    return {topic:'town_now',line:'你问柴钱，我这儿没有能给你报准的价，也不在这里收柴。别把一句闲话当成收购价。'};
  if (id === 'zhaotieshan' && /护身|拳脚|学武|武艺|功夫|守身|教.*招|学.*招/.test(question)) {
    const v = mortalArtView(p, w);
    const line = v.learned ? '护身法已经学过，接下来在行事栏点「练武」练熟三式。'
      : v.canLearn ? '护身法此刻教得了你，点「请教护身法」即可；也可在「修行」的「武艺」里找到。'
      : v.reason;
    return { topic: 'martial_now', line, learning: { canLearn: v.canLearn, learned: v.learned, action: { type: 'learn', name: v.actionName }, label: v.actionLabel } };
  }
  /* ★ GUIDE-CLUE-02：镇上的人与最近的怪事 —— 两句氛围话，不点破庙、不点商队（不剧透主线） */
  if (TOWN_PEOPLE.test(question) && /藏身|藏在|躲在|躲哪|藏哪|所有人.{0,12}(?:位置|去处|住处)/.test(question)) {
    return { topic: 'town_now', line: '镇上所有人的去处，我说不全，也不知道谁藏在哪里。要问路，请说清楚一处地名。' };
  }
  if (TOWN_PEOPLE.test(question)) {
    return { topic: 'town_now', line: '常在这儿走动的是王掌柜、赵铁山、陈药师；官道上有货郎，山里有周大眼。要问谁的事，走到谁跟前去。' };
  }
  if (TOWN_TROUBLE.test(question)) {
    return { topic: 'town_now', line: '夜里北边山里有动静，官道这个把月也不太安生。别一个人往深处走 —— 要打听，先问常走那条路的人。' };
  }
  if (!DIRECTIONS.test(question)) return null;

  /* ★ GUIDE-CLUE-01：问路 —— 只给第一段；没点名就说说自己熟哪几处 */
  const target = placeMentioned(question);
  const known = knowerPlaces(w, p, id);
  if (!target) {
    /* 只列"他知道、玩家也听过"的地方；不截成三处 —— 截断会把线索点（如破庙）漏掉 */
    const list = [...known].filter(loc => loc !== p.loc && LOCATIONS[loc] && isPlaceKnown(p, loc))
      .slice(0, 6).map(loc => LOCATIONS[loc]!.name);
    return { topic: 'directions', line: list.length
      ? '你要问哪一处？我熟的有：' + list.join('、') + '。没听过的地名，我就不知道了。'
      : '你要问哪一处？先说说地名 —— 没听过的，我不知道。' };
  }
  const name = LOCATIONS[target]?.name ?? '那处';
  if (!knowsNameOf(w, p, id, known).has(target)) return { topic: 'directions', line: '你说的' + name + '，我不知道。' };
  if (p.loc === target) return { topic: 'directions', line: '这里就是' + name + '。' };
  /* ★ 从"他不熟的地方"出发：不靠邻接把中间节点补齐 —— 只知道目标不等于知道怎么走（UX-B1 守卫）。 */
  /* ★ 问路本身就是一条"知道去处"的途径：他知道的地方，问一次就给你第一段 ——
     不要求玩家先在地图上听过这个名字（否则新手永远迈不出第一步）。 */
  const step = knownStep(p.loc, target, known);
  if (!step) return { topic: 'directions', line: name + '我知道，但从这儿过去的路我不熟悉。' };
  return {
    topic: 'directions',
    line: '去' + name + '，先从' + LOCATIONS[p.loc]!.name + '往' + DIR[step.dir] + '到' + LOCATIONS[step.next]!.name + '。',
    route: { from: p.loc, target, ...step }
  };
}

/** 行动事实的核心句保持完整；AI可加短语气，不能再编另一条路或另一个办理条件。 */
export function guardCh1ActionReply(facts: Ch1ActionFacts | null | undefined, raw: string): string {
  if (!facts) return raw;
  if (!raw.includes(facts.line)) return facts.line;
  const extra = raw.replace(facts.line, '').replace(/[“”"「」\s]/g, '');
  if (Array.from(extra).length > 16 || /[0-9东南西北门坡岔谷山林路走去到学教送给]|以后|回头|不能|不可/.test(extra)) return facts.line;
  return raw;
}
