import { STORY_TRUE_FLAGS, FAREWELL_SENDERS, FAREWELL_PEOPLE, farewellText, heartEcho } from './chapter-story.ts';
/** T-134：单版第一章的小型规则。任务进度仍只由 advanceQuests 写入。 */
import type { GameEvent, GameState, Player, WorldState } from './types.ts';
import { STAMINA_COST } from './stamina.ts';
import type { QuestLine, QuestLineDef } from './questline.ts';
import {
  MORTAL_ART, CHAPTER_TALKS, CASE_REPORT_LINES, MARTIAL_FORMS, MARTIAL_XP_MAX, MARTIAL_XP_MIN, MARTIAL_XP_SPAN,
  MARTIAL_DRILL_LINES, MARTIAL_DONE_LINE, type ChapterBeat,
  WENXIN_WISHES, WENXIN_ASK2_LOOK, WENXIN_ASK2_SEAL, type ArtFrom, type OralSource,
  CODA_OPEN, CODA_ART_FROM, CODA_MARTIAL, CODA_HEWAN, CODA_CASE, CODA_MAX_MEMORIES, CODA_CLOSE, CODA_AFTER
} from './data/chapter1.ts';
import { addItem, itemCount, removeItem } from './store.ts';
import { npcDefOf } from './npc-registry.ts';
import { LOCATIONS } from './world-data.ts';
import { gongfaDef } from './data/gongfa.ts';
import { talkNpc } from './quest-judges.ts';
/* ★ T-193：NPC 作息（半夜办章内的事 ⇒ 先叫醒） */
import { wakeIfAsleep } from './npc-schedule.ts';
import { trainingRefusal } from './training-place.ts';

export function hasMortalArt(p: Player): boolean {
  return p.flags.chapter1?.martial === MORTAL_ART.key;
}

/** 持久化仅接收闭集字段；不重放奖励，不从 arts 或旧任务推断学过武艺。 */
export function parseChapter1(raw: unknown): Player['flags']['chapter1'] {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const v = raw as Record<string, unknown>;
  const result: NonNullable<Player['flags']['chapter1']> = {};
  if (v.martial === MORTAL_ART.key) result.martial = MORTAL_ART.key;
  if (v.caseReported === true) result.caseReported = true;
  for (const key of STORY_TRUE_FLAGS) if (v[key] === true) result[key] = true;
  if (typeof v.shadowSeen === 'number' && Number.isInteger(v.shadowSeen) && v.shadowSeen >= 0 && v.shadowSeen <= 2) result.shadowSeen = v.shadowSeen;
  if (typeof v.farewellSender === 'string' && FAREWELL_SENDERS.includes(v.farewellSender as typeof FAREWELL_SENDERS[number])) result.farewellSender = v.farewellSender as typeof FAREWELL_SENDERS[number];
  if (Array.isArray(v.farewellHeard)) result.farewellHeard = FAREWELL_PEOPLE.filter(id => v.farewellHeard instanceof Array && v.farewellHeard.includes(id));
  if (!result.caseReported) delete result.caseDeep;
  /* ★ T-176：熟练只认有限非负整数，夹到上限；没学过武艺的熟练没有意义，不收 */
  if (result.martial && typeof v.martialXp === 'number' && Number.isFinite(v.martialXp) && v.martialXp > 0) {
    result.martialXp = Math.min(MARTIAL_XP_MAX, Math.floor(v.martialXp));
  }
  /* ★ T-180：两个闭集字段，表外的值一律不收 */
  if (typeof v.wish === 'string' && Object.hasOwn(WENXIN_WISHES, v.wish)) result.wish = v.wish as keyof typeof WENXIN_WISHES;
  if (v.artFrom === 'limubai' || v.artFrom === 'elder' || v.artFrom === 'book') result.artFrom = v.artFrom;
  if (v.oralSource === 'limubai' || v.oralSource === 'elder' || v.oralSource === 'xuanqingzi') result.oralSource = v.oralSource;
  const first = v.firstArt as Record<string, unknown> | undefined;
  if (first && typeof first === 'object' && !Array.isArray(first) && typeof first.key === 'string' && typeof first.source === 'string') {
    const art = gongfaDef(first.key);
    if (art && (art.source === 'manual' ? first.source === 'book' : ['limubai', 'elder', 'xuanqingzi', 'unknown'].includes(first.source))) {
      result.firstArt = { key: first.key, source: first.source as ArtFrom };
    }
  }
  return Object.keys(result).length ? result : undefined;
}

/*
 * ★ T-180：问心两件信物的名字。与 `sect-trial.ts` 的 `ASK_TOKEN` / `SEAL_TOKEN` **同值**，
 * 这里不 import：`sect-trial → questline → chapter1` 已经成环的方向上再加一条会成死环。
 * 二者相等由 `tests/t180-this-life.test.ts` 断言。
 */
const WENXIN_ASK_TOKEN = '问心帖';
const WENXIN_SEAL_TOKEN = '问心牌';
/** 《渡口的河灯》的最后一级（同上，不 import 支线表；与线表的终级号由定向测试核对） */
export const HEWAN_FINAL_STAGE = 4;

/** ★ T-180：问心第二问「你要什么？」此刻是否摆在案上 —— 主线第 10 级、有帖、无牌 */
export function inWishPhase(p: Player): boolean {
  return (p.quests.qiuxian ?? 0) === 10 && itemCount(p, WENXIN_ASK_TOKEN) > 0 && itemCount(p, WENXIN_SEAL_TOKEN) === 0;
}

/** ★ T-180：记下「谁先把法给了你」—— 只记第一次，之后谁再教都不覆盖 */
export function noteOralSource(p: Player, from: OralSource): void {
  if (p.flags.chapter1?.oralSource) return;
  p.flags.chapter1 = { ...p.flags.chapter1, oralSource: from };
}

/** 在首次成功learn之前调用；已有功法但无记录的存档不补历史。 */
export function noteFirstArt(p: Player, key: string): void {
  if (p.flags.chapter1?.firstArt || p.arts.length > 0) return;
  const def = gongfaDef(key);
  if (!def) return;
  const source: ArtFrom = def.source === 'manual' ? 'book' : p.flags.chapter1?.oralSource ?? 'unknown';
  p.flags.chapter1 = { ...p.flags.chapter1, firstArt: { key, source } };
}

/**
 * ★ T-180：入宗之后的回望（设计稿 N11）—— 不是「任务完成」，是「这一世才开头」。
 *
 * 只挑**确实做过**的事，最多 `CODA_MAX_MEMORIES` 件，顺序即优先级：
 * 得法来源（只认记下的来源；没记 ⇒ 不瞎认师）→ 守身三式 → 河灯回访走完 → 旧案交代。
 * 再复述问心时自己说过的那句话（没答过 ⇒ 不编）。纯函数：只读玩家，不写任何状态。
 */
export function chapterOneCoda(p: Player): QuestLine[] {
  const c = p.flags.chapter1 ?? {};
  const memories: string[] = [];
  if (c.caseDeep) memories.push('你终于知道，那是送上山的封材；箱子未开，里面的灵性却空了。');
  if (c.tookBow) memories.push('那位猎户的弓已经脱了手，那道目光却跟着你。');
  if (c.savedHunter) memories.push('那位面生的猎户，是你背下山的。');
  if (c.drankWater) memories.push('望云坡药农递来的那碗水，你还记得。');
  if (c.firstArt) memories.push(CODA_ART_FROM[c.firstArt.source]);
  if (hasMortalArt(p)) memories.push(CODA_MARTIAL);
  if ((p.quests.sq_hewan ?? 0) >= HEWAN_FINAL_STAGE) memories.push(CODA_HEWAN);
  if (c.caseReported) memories.push(CODA_CASE);
  const senders = { menghe: '孟禾（托沈泊）', chenyaoshi: '陈药师', hunter: '那位猎户', herbalist: '望云坡的药农', zhaotieshan: '赵铁山', wangzhanggui: '王掌柜' };
  const wishNames = { guard: '做主', see: '看一眼', path: '往前走' };
  const summary = '第一章·求仙　完\n你从悦来酒肆走到了问心殿。\n你查到：' + (c.caseDeep ? '那是送上山的封材。' : c.caseReported ? '箱封未动，药性却尽失；并非劫匪取走了它们。' : '山下的事，还留着疑问。') + '\n送你上山的人：' + (c.farewellSender ? c.farewellSender !== 'wangzhanggui' ? '王掌柜与' + senders[c.farewellSender] : '王掌柜' : '未记录告别') + '。' + (c.wish ? '\n你求的是：' + wishNames[c.wish] + '。' : '');
  const out: QuestLine[] = [{ t: 'epic', text: summary }, { t: 'sys', text: CODA_OPEN }];
  for (const text of memories.slice(0, CODA_MAX_MEMORIES)) out.push({ t: 'sys', text });
  if (c.wish) out.push({ t: 'sys', text: WENXIN_WISHES[c.wish].echo });
  out.push({ t: 'epic', text: CODA_CLOSE }, { t: 'sys', text: CODA_AFTER });
  return out;
}

/** 只认规则本批完成凭据；自由文字与累计交谈次数不能充作交付。 */
export function chapterBeat(events: readonly GameEvent[], p: Player, key: ChapterBeat): boolean {
  const def = CHAPTER_TALKS.find(d => d.key === key)!;
  return events.some(e => e.chapterBeat === key && e.actor === p.id && e.npcId === def.npc
    && e.audience === 'self' && !e.presentation);
}

function talkReason(p: Player, w: WorldState, def: (typeof CHAPTER_TALKS)[number]): string {
  if (p.hp <= 0) return '你伤重未愈，先歇息恢复。';
  const npc = w.npc[def.npc];
  if (!npc || npc.departed || npc.loc !== p.loc || !npcDefOf(w, def.npc)) return '要与本人当面交谈；他眼下不在这里。';
  if (def.key === 'case_report') {
    if (p.flags.chapter1?.caseReported) return '这宗旧案已交代过，不必重复领答谢。';
    if ((p.quests.qiuxian ?? 0) < 4) return '先顺着线索查到商队旧案，再来核对。';
  } else if (def.key === 'fallback_teach') {
    if (w.npc.limubai?.departed !== true) return '青衣客只是暂时不在，先按他的去向找一找。';
    if (!p.flags.chapter1?.caseReported) return '先向王掌柜交代商队旧案，再来请教。';
    if (p.flags.taught || (p.arts.length > 0)) return '你已经得授或习成功法，先把自己的那条路走稳。';
  } else if (def.key === 'sect_register') {
    if ((p.quests.qiuxian ?? 0) !== 6 || p.realm < 1) return '先习成仙法、入炼气，再来当面报名。';
  } else if ('wish' in def) {
    if (!inWishPhase(p)) return '这一问眼下不在案上 —— 先答过第一问，或你已经答过了。';
  } else if ((p.quests[def.line] ?? 0) !== def.stage) return '这件事还没到回报的时候，或已交代完毕。';
  if ('item' in def && itemCount(p, def.item) < 1) return '身上还缺' + def.item + ' ×1；击败野物不一定掉落，可再猎取后交付。';
  return '';
}

/** 快捷提交只涵盖交物与回报；问心、报名、请教仍由人物卡承接。 */
const SUBMISSION_BEATS: readonly ChapterBeat[] = ['case_report', 'herb_snake', 'herb_hawk', 'iron_return', 'ledger_return', 'lamp_return', 'wine_return'];

/** 仅显示本人当前阶段与实际在场 NPC 的操作，提交时仍重验。 */
export function chapterTalkView(p: Player, w: WorldState) {
  return CHAPTER_TALKS.filter(d => {
    const npc = w.npc[d.npc];
    return npc && !npc.departed && npc.loc === p.loc && (d.key === 'case_report'
      ? (p.quests.qiuxian ?? 0) >= 4 && !p.flags.chapter1?.caseReported
      : d.key === 'fallback_teach' ? w.npc.limubai?.departed === true && p.flags.chapter1?.caseReported && !p.flags.taught && !(p.arts.length > 0)
      : 'wish' in d ? inWishPhase(p)
      : (p.quests[d.line] ?? 0) === d.stage);
  }).map(d => {
    const reason = talkReason(p, w, d);
    return { npcId: d.npc, name: 'chapter:' + d.key, label: d.label,
      line: d.line, submission: SUBMISSION_BEATS.includes(d.key),
      canTalk: !reason, reason, costLabel: '不耗精力',   /* ★ T-174b：说话不耗时、不耗精力 */ detail: 'item' in d ? '交出' + d.item + ' ×1' : '' };
  });
}

/**
 * undefined=普通交谈；false=拒绝（条件不满足）；true=已完成，由调用方耗时。
 *
 * ★ **T-151**：**认不出的那一项 ⇒ 回落普通交谈**，不吞掉整次交谈。判据收窄成三种情形：
 *   · `name` 不是 `chapter:` 前缀 ⇒ 普通交谈（本来如此）；
 *   · 名字不在闭集里 / `def.npc !== id`（客户端快照过期、伪造）⇒ **回落普通交谈**
 *     —— 旧实现在这两种情形下会回一句"这位没有这项可交代的事情"并**吃掉这次交谈**，
 *     玩家体感是"点了没反应"（而且那是我们自己的缓存问题，不该由玩家承担）；
 *   · 是他本人的事、只是条件不满足（不在场 / 阶段不对 / 缺物）⇒ **拦下**并说明原因。
 */
export function handleChapterTalk(state: GameState, events: GameEvent[], id: string, name?: string): boolean | undefined {
  if (typeof name !== 'string' || !name.startsWith('chapter:')) return undefined;
  const def = CHAPTER_TALKS.find(d => name === 'chapter:' + d.key);
  if (!def || def.npc !== id) return undefined;
  const p = state.player;
  const at = { loc: p.loc, actor: p.id, npcId: id, audience: 'self' as const, chapterScene: true as const };
  const reason = talkReason(p, state.world, def);
  if (reason) { events.push({ t: 'sys', text: reason, ...at }); return false; }
  /* ★ T-193：章内的事半夜也办（主线不卡），只是要先把他叫醒 */
  wakeIfAsleep(state, events, id);
  if ('item' in def && !removeItem(p, def.item, 1)) return false;
  p.flags.talked[id] = (p.flags.talked[id] ?? 0) + 1;
  if (def.key === 'fallback_teach') {
    p.flags.taught = true;
    noteOralSource(p, 'xuanqingzi');
    events.push({ t: 'say', text: '“那位已经走了。你把官道那桩旧案查到底，也算肯下功夫。”玄清子放下酒壶，逐句讲起粗浅的引气法。', ...at });
    events.push({ t: 'good', text: '你记下《引气诀》的口诀。到静修场所后，点「参悟《引气诀》」习得功法，境界还须自己练出来。', ...at, memo: true });
    return true;
  }
  if (def.key === 'sect_register') {
    events.push({ t: 'say', text: farewellText(p), ...at, speaker: npcDefOf(state.world, id)?.name, chapterBeat: def.key, memo: true });
    return true;
  }
  if ('wish' in def) {
    /* ★ T-180：玩家自己答的那一句 → 长老的回应 → 半枚木牌（与旧第二问同一件信物，三项数值相同） */
    const wish = WENXIN_WISHES[def.wish];
    const speaker = npcDefOf(state.world, id)?.name;
    p.flags.chapter1 = { ...p.flags.chapter1, wish: def.wish };
    events.push({ t: 'say', text: '你道："' + wish.answer + '"', ...at, journalOnly: true });
    events.push({ t: 'sys', text: WENXIN_ASK2_LOOK, ...at, journalOnly: true });
    const pressure = { guard: '“做主？山上的人，大多也做不了主。”', see: '“有些东西，看了，便收不回眼。”', path: '“没想全就敢来？”' };
    events.push({ t: 'say', text: '你道：“' + wish.answer + '”\n' + pressure[def.wish] + '\n' + WENXIN_ASK2_LOOK + '\n' + wish.reply + '\n“……善。道无定法，心真即是道。”\n' + heartEcho(p) + '\n' + WENXIN_ASK2_SEAL, ...(speaker ? { speaker } : {}), ...at });
    // 收牌文案已并入同一条回应；数值交付仍只有下面这一处。
    addItem(p, WENXIN_SEAL_TOKEN, 1);
    events.push({ t: 'good', text: '得物：' + WENXIN_SEAL_TOKEN, memo: true, chapterBeat: def.key, ...at });
    return true;
  }
  if (def.key === 'herb_hawk' || def.key === 'wine_return') p.flags.chapter1 = { ...p.flags.chapter1, [def.key === 'herb_hawk' ? 'withered' : 'seal']: true };
  if (def.key === 'case_report') {
    p.flags.chapter1 = { ...p.flags.chapter1, caseReported: true };
    events.push({ t: 'say', text: CASE_REPORT_LINES.join('\n'), ...at, speaker: npcDefOf(state.world, id)?.name, chapterBeat: def.key, memo: true });
    addItem(p, '引气丹', 1);
    events.push({ t: 'good', text: '旧案答谢：引气丹 ×1。', memo: true, journalOnly: true, ...at });
    return true;
  }
  events.push({ t: 'epic', text: '【' + def.label + '】' + ('item' in def ? '你将' + def.item + '交到陈药师手里。' : '你当面说起这件事。'),
    ...at, chapterBeat: def.key, memo: true });
  return true;
}

/* ================= ★ T-176：守身三式 · 练武 ================= */

export function martialXpOf(p: Player): number {
  return hasMortalArt(p) ? Math.max(0, Math.min(MARTIAL_XP_MAX, p.flags.chapter1?.martialXp ?? 0)) : 0;
}

/** 已练成第几式（没学过 = 0；请教即第一式） */
export function martialLevelOf(p: Player): number {
  if (!hasMortalArt(p)) return 0;
  const xp = martialXpOf(p);
  return MARTIAL_FORMS.filter((f) => xp >= f.need).length;
}

/**
 * 熟练 +gain（夹到上限），跨过的每一式**一次性**加属性。返回本次练成的式（可能为空）。
 * ⚠️ 属性只在这里加 —— 熟练只涨不跌，所以每一式的加成恰好发生一次（定向断言）。
 */
export function raiseMartialXp(p: Player, gain: number): Array<(typeof MARTIAL_FORMS)[number]> {
  if (!hasMortalArt(p)) return [];
  const before = martialLevelOf(p);
  const xp = Math.min(MARTIAL_XP_MAX, martialXpOf(p) + Math.max(0, Math.floor(gain)));
  p.flags.chapter1 = { ...p.flags.chapter1, martialXp: xp };
  const crossed = MARTIAL_FORMS.slice(before, martialLevelOf(p));
  for (const f of crossed) {
    p.atk += f.atk;
    p.hpMax += f.hp;
    p.hp = Math.min(p.hpMax, p.hp + f.hp);
  }
  return crossed;
}

/** 伤重抽身的成功率（练成「退步」才变；没有则 `undefined` = 引擎缺省）—— `fight.runEncounter` 唯一读口 */
export function martialFleeRateOf(p: Player): number | undefined {
  const best = Math.max(0, ...MARTIAL_FORMS.slice(0, martialLevelOf(p)).map((f) => f.flee));
  return best > 0 ? best : undefined;
}

/** 练武被拒的理由（空串 = 可以练）。UI 与 Action 共用同一份判据。 */
export function practiceRefusal(p: Player): string {
  if (!hasMortalArt(p)) return '你还不会什么拳脚。先去铁铺，向赵铁山请教护身法。';
  if (p.hp <= 0 || p.hp < p.hpMax * 0.25) return '你伤成这样，再练只会伤上加伤。先歇一歇。';
  if (martialXpOf(p) >= MARTIAL_XP_MAX) return MARTIAL_DONE_LINE;
  return trainingRefusal(p, 'martial');
}

/** 只从 practice handler 调用；true 才消耗精力。 */
export function practiceMartial(state: GameState, events: GameEvent[], rng: () => number = Math.random): boolean {
  const p = state.player;
  const at = { loc: p.loc, actor: p.id, audience: 'self' as const };
  const reason = practiceRefusal(p);
  if (reason) {
    events.push({ t: 'sys', text: reason, ...at });
    return false;
  }
  const drilling = Math.min(MARTIAL_FORMS.length, martialLevelOf(p) + 1);
  const lines = MARTIAL_DRILL_LINES[drilling] ?? MARTIAL_DRILL_LINES[1]!;
  events.push({ t: 'sys', text: lines[Math.floor(rng() * lines.length)] ?? lines[0]!, ...at });
  const gain = MARTIAL_XP_MIN + Math.floor(rng() * MARTIAL_XP_SPAN);
  const crossed = raiseMartialXp(p, gain);
  const xp = martialXpOf(p);
  const next = MARTIAL_FORMS.find((f) => f.need > xp);
  events.push({
    t: 'good',
    text: '熟练 +' + gain + (next ? '（' + xp + ' / ' + next.need + '，下一式「' + next.name + '」）' : '（三式俱成）'),
    ...at
  });
  for (const f of crossed) {
    const gains: string[] = [];
    if (f.atk) gains.push('攻伐 +' + f.atk);
    if (f.hp) gains.push('气血上限 +' + f.hp);
    if (f.flee) gains.push('伤重抽身更容易走脱');
    events.push({
      t: 'epic',
      text: '（守身三式·第' + '一二三'[f.lv - 1] + '式「' + f.name + '」练成' + (gains.length ? '：' + gains.join('，') : '') + '）',
      ...at, memo: true
    });
  }
  return true;
}

/** UI 和 Action 共用资格判定；快照再新也不能代替提交时重新验在场。 */
export function mortalArtView(p: Player, w: WorldState) {
  const teacher = npcDefOf(w, MORTAL_ART.teacher);
  const st = w.npc[MORTAL_ART.teacher];
  const learned = hasMortalArt(p);
  let reason = '';
  if (learned) reason = '已经学会，无需重复学习。';
  else if (p.hp <= 0) reason = '你伤重未愈，先歇息恢复。';
  else if (!st || st.departed || !teacher) reason = '赵铁山眼下不在，日后再请教。';
  // 注册表 loc 是固定卡司的出生地；当前在场必须与 talk/buy 一样读运行时 loc。
  else if (st.loc !== p.loc) reason = '去' + (LOCATIONS[st.loc]?.name ?? '铁铺') + '，当面向赵铁山请教。';
  else if (!talkNpc(p, MORTAL_ART.teacher)) reason = '先在「此地人物」里与赵铁山搭话，再来请教护身法。';
  return {
    name: MORTAL_ART.name, desc: MORTAL_ART.desc, learned,
    canLearn: !reason, reason, actionName: MORTAL_ART.actionName,
    actionLabel: '请教护身法', costLabel: '精力 ' + (STAMINA_COST.learn ?? 0),   /* ★ T-174b */
    /* ★ T-176：练到哪一式（纯展示；判据在 practiceRefusal） */
    progress: martialProgressLabel(p)
  };
}

export function martialProgressLabel(p: Player): string {
  if (!hasMortalArt(p)) return '';
  const lv = martialLevelOf(p);
  const cur = MARTIAL_FORMS[lv - 1]!;
  const next = MARTIAL_FORMS[lv];
  return '已成第' + '一二三'[lv - 1] + '式「' + cur.name + '」' + (next
    ? ' · 熟练 ' + martialXpOf(p) + ' / ' + next.need + '（下一式「' + next.name + '」，在行事栏点「练武」）'
    : ' · 三式俱成');
}

/** 只从 learn handler 调用；true 才消耗学习时间。无网络或数据库。 */
export function learnMortalArt(state: GameState, events: GameEvent[]): boolean {
  const p = state.player;
  const view = mortalArtView(p, state.world);
  const at = { loc: p.loc, actor: p.id, audience: 'self' as const };
  if (!view.canLearn) {
    events.push({ t: 'sys', text: view.reason, ...at });
    return false;
  }
  p.flags.chapter1 = { ...p.flags.chapter1, martial: MORTAL_ART.key };
  /* 任一入口学成后，挂着的「护身三式」请教卡都已不适用（UX-01/02：否则卡与确认框仍承诺初学奖励） */
  if (p.flags.offer?.kind === 'newcomer') delete p.flags.offer;
  p.hpMax += MORTAL_ART.hp;
  p.hp = Math.min(p.hpMax, p.hp + MORTAL_ART.hp);
  events.push({ t: 'sys', text: MORTAL_ART.lesson, ...at });
  events.push({ t: 'good', text: '习得《' + MORTAL_ART.name + '》。' + MORTAL_ART.desc, ...at, memo: true });
  return true;
}

/** 章内专用判据不进入 AI 的六种目标闭集。不为查看、装备或探索另设历史账。 */
export const NEWCOMER_LINE: QuestLineDef = {
  line: 'churujianghu', title: '初入江湖', showFromStart: true,
  stages: [
    {
      stage: 1, title: '入镇问路',
      /* ★ D-325 修订：hint 里不再预告《求仙》—— 主线没收束前，新手线只讲自己的事。 */
      hint: '先认识酒肆掌柜。在「此地人物」点王掌柜搭话，把镇上的人和路认一认。',
      reached: c => talkNpc(c.player, 'wangzhanggui'),
      quiet: true,                 /* ★ T-196：认识掌柜只记手记，不在聊天里弹横幅 */
      enter: () => [{ t: 'epic', text: '【初入江湖·一】你已与掌柜打过照面。出镇之前，不妨去寻赵铁山，讨教几手护身的本事。' }]
    },
    {
      stage: 2, title: '铁铺请教',
      hint: '从酒肆往北到赵记铁匠铺。在「此地人物」点赵铁山搭话；他若出门，可按去向找他。',
      reached: c => talkNpc(c.player, MORTAL_ART.teacher),
      quiet: true,                 /* ★ T-196：认识赵铁山只记手记；要不要学护身法由选择卡问（domain/offer.ts） */
      enter: () => [{ t: 'epic', text: '【初入江湖·二】你已结识赵铁山。他早年随运铁队走过险路，身怀几手护身之法；想学，须当面请教。' }]
    },
    {
      stage: 3, title: '护身三式',
      hint: '与赵铁山同处一地，先搭话，再点「请教护身法」。跟踪本线索时可直接使用下方按钮；已有功法也可以补学。',
      reached: c => hasMortalArt(c.player),
      enter: () => [{ t: 'epic', text: '【初入江湖·三】你已习得《守身三式》，自保多了几分底气。身边若有兵刃，可在「修行」页佩上；没有也不妨先去官道探路，不必急着与野物交手。' }]
    },
    {
      stage: 4, title: '出镇寻路',
      /* ★ D-325：把这趟"商队问个明白"并进第 4 步 —— 在官道调查（看痕迹），
         或直接跟货郎 / 樵夫 / 周大眼问过商队的货，都算走过。
         这样新手线收束的那一刻，正好是主线《求仙》露脸的时刻，中间不留"暂无目标"的空档。 */
      hint: '从镇中心向南到官道。在游历页顶部跟踪「初入江湖」，点线索里的「四下打量」或「细搜」查一遭 —— 官道上那趟出事的商队，痕迹还没散。遇上货郎、樵夫或周大眼，直接问一句商队的货也算走过。',
      reached: c => c.events.some(e => e.t === 'explore' && e.actor === c.player.id && !e.presentation)
        || talkNpc(c.player, 'huolang') || talkNpc(c.player, 'qiaofu') || talkNpc(c.player, 'zhoudatyan'),
      enter: () => [{ t: 'epic', text: '【初入江湖·四】问路、学艺、出镇，你都亲身走过一遭。官道的车辙、蓝线的药箱、拖行的痕迹 —— 这些蛛丝马迹都指向北边破庙那位青衣客。官道那趟商队的事，去问个明白。往后手记里多出一条《求仙》，由你自己追下去。' }]
    }
  ]
};
