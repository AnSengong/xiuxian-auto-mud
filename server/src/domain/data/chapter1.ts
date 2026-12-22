/** T-134：第一章凡人起步的作者内容；不包含修仙功法或 AI 提案。 */
export const MORTAL_ART = {
  key: 'shoushen_sanshi',
  actionName: 'martial:shoushen_sanshi',
  name: '守身三式',
  teacher: 'zhaotieshan',
  hp: 4,
  desc: '沉肩、护面、退步。凡人用来稳住身形的护身法：请教即成第一式（气血上限 +4）；之后在行事栏「练武」，后两式提高气血上限，退步让伤重时更容易抽身；三式不增加攻击力。不提供修为，也不能开启修炼。',
  lesson: '赵铁山搁下手里的活计，先替你正了站桩，再一式一式教你沉肩、护面和退步。“我早年随运铁队走过险路。这三式不教你杀人，教你活着回来。遇上强手，能退就退。”'
} as const;

/**
 * ★ T-176（AnSen 2026-10-01：「先修炼功夫，之后再因为机缘练气，这样基础属性能提高」）：
 * 守身三式**一式一层**。请教 = 第一式（沿用 `MORTAL_ART.hp`）；之后靠「练武」攒熟练，
 * 熟练到线就练成下一式：气血上限**一次性**永久加（同 `applyRealmUp` 的写法：直接改 `p.hpMax`）；
 * 抽身成功率（`flee`，0 = 不改）**由已练成的式推出**，不存成数字。
 * ★ 口径：**武艺管「守」，修为与兵器管「攻」**（`atk` 恒 0）—— 试炼是「六个照面打出多少」的输出考核，
 *   攻伐 +1 就能把它从七成推到必过；减伤 1 点则让凡人练到第二式就九成稳胜野猪（扫参实测，见 D-195）。
 *   守身三式因此只给**气血**与**抽身**（`atk` 恒 0，字段留着是为了 `raiseMartialXp` 的写法与破境一致）。
 * 三式练满即止 —— 凡人武艺有顶，再往上只有修仙一条路。数值依据见 D-195（`tools/combat-balance-sim.mts`）。
 */
export const MARTIAL_FORMS = [
  { lv: 1, name: '沉肩', need: 0, atk: 0, hp: 0, flee: 0 },
  { lv: 2, name: '护面', need: 12, atk: 0, hp: 8, flee: 0 },
  { lv: 3, name: '退步', need: 30, atk: 0, hp: 8, flee: 0.7 }
] as const;
/** 熟练上限 = 最后一式的门槛（练满后不再累积） */
export const MARTIAL_XP_MAX = MARTIAL_FORMS[MARTIAL_FORMS.length - 1]!.need;
/** 一次练武的熟练收益 `[min, min + span)` */
export const MARTIAL_XP_MIN = 3;
export const MARTIAL_XP_SPAN = 3;

/** 练武的白描（按当前在练的那一式取；纯文本） */
export const MARTIAL_DRILL_LINES: Readonly<Record<number, readonly string[]>> = {
  1: [
    '你沉下肩，一遍遍把力从脚底送到掌上。站得久了，双腿打颤，肩头却再不往上耸。',
    '你照赵铁山所教，沉肩坠肘，对着虚空推了几十掌，推到两臂酸软，几乎抬不起来。'
  ],
  2: [
    '你抬手护住面门，侧身、低头，只当有什么正扑面而来。一下快过一下。',
    '你把护面那一式拆开来练：先缩颈，再抬臂，最后才抬眼看人。练到第三十遍，三个动作已浑然一体。'
  ],
  3: [
    '你练退步：脚跟先落，重心后移，身退而手不撤。三步退罢，身形依旧稳当。',
    '你一退再退，退到第七步，终于不再踉跄。能退就退 —— 赵铁山那句话，原来是要一步步练出来的。'
  ]
};
export const MARTIAL_DONE_LINE = '三式你已烂熟于心。凡人的拳脚，到此便是尽头 —— 再往上走，须得有人引你入道。';

export const MORTAL_OPENINGS: Readonly<Record<string, string>> = {
  orphan: '养你长大的老车夫，在那趟车上。他被人救了回来，却连夜收拾东西，跟着儿子搬走了，一句话也没留给你。只有那只旧车铃还挂在你床头，铃舌早就锈住了。',
  apprentice: '师父订的那车药材，在官道上散了。人救回来了，药一味没到。师父把账记着，没有划掉；你替他抓药时，总看见他往南边的路上望。',
  escort: '那趟镖，你因为伤了腿没跟去。兄弟们被救回来了，可回来以后，谁都不肯说那夜看见了什么。你问一次，他们就岔开一次。',
  castout: '他们说你根骨不行，把你赶下了观。那夜你沿官道走，远处有火光，你停了一停，没敢过去。第二天，镇上就传开了商队出事的消息。',
  /* ★ ROLL-EXPANSION-01：新出身的开场，各自和那趟商队有一条牵连 */
  hunter: '那趟商队出事前两天，你爹在官道边的林子里收套子，回来说林子静得不对，连鸟都不叫。后来商队的人被救回来了，林子里却多了几只干瘪的野物。你爹从此不许你往南边去。',
  scholar: '家里败落以后，你替回春堂抄过几年药账，一笔一画都记得。那车药的单子也是你誊的。药没到，账却还在你手边，墨迹早干了，你一直没敢扔。',
  fisher: '那趟商队是在你家的渡口上的岸。卸货的时候，有个押车的人塞给你两个铜板，叫你别跟人说见过他们。第二天，就传来了出事的消息。你至今没花那两个铜板。',
  peddler: '你爹那趟货，和那车药同一天上的官道。他走在后面，绕了条小路，躲过一劫。回来以后他常说，晚走一步的那段路上，有人在等商队。'
};

export const MORTAL_OPENING_FALLBACK = '你在青石镇暂且落脚。手上本事尚浅，往后的路，要从眼前的人与事慢慢问起。';

/** T-143：复用 talk.name 的章内操作闭集，不新增 Action 或通用任务 DSL。 */
export const CHAPTER_TALKS = [
  { key: 'fallback_teach', npc: 'xuanqingzi', label: '请教入门引气法', line: 'qiuxian', stage: 4 },
  { key: 'sect_register', npc: 'yinjie_dizi', label: '报名参加入门考核', line: 'qiuxian', stage: 6 },
  { key: 'case_report', npc: 'wangzhanggui', label: '交代商队旧案', line: 'qiuxian', stage: 4 },
  { key: 'herb_snake', npc: 'chenyaoshi', label: '交付蛇胆', line: 'sq_huichun', stage: 2, item: '蛇胆' },
  { key: 'herb_hawk', npc: 'chenyaoshi', label: '交付鹰羽', line: 'sq_huichun', stage: 4, item: '鹰羽' },
  { key: 'iron_return', npc: 'zhaotieshan', label: '回报山路旧账', line: 'sq_tiepu', stage: 3 },
  { key: 'ledger_return', npc: 'zhoudatyan', label: '讲述山门见闻', line: 'sq_zhangben', stage: 3 },
  { key: 'lamp_ask', npc: 'menghe', label: '询问河灯缘由', line: 'sq_hewan', stage: 2 },
  { key: 'lamp_return', npc: 'shenbo', label: '转告河灯心意', line: 'sq_hewan', stage: 3 },
  { key: 'wine_return', npc: 'xuanqingzi', label: '回来说山狼的事', line: 'sq_daoshi', stage: 2 },
  /* ★ T-180：问心第二问由玩家自己答（设计稿 N10）。三项数值相同，只在问心相位「有帖、无牌」时出现。 */
  { key: 'wish_guard', npc: 'kaohe_zhanglao', label: '答：想自己做得了主', line: 'qiuxian', stage: 10, wish: 'guard' },
  { key: 'wish_see', npc: 'kaohe_zhanglao', label: '答：想亲眼看看山上', line: 'qiuxian', stage: 10, wish: 'see' },
  { key: 'wish_path', npc: 'kaohe_zhanglao', label: '答：还没想全，愿意往前走', line: 'qiuxian', stage: 10, wish: 'path' }
] as const;
export type ChapterBeat = (typeof CHAPTER_TALKS)[number]['key'];

export const CASE_REPORT_LINES = [
  '掌柜同你核对幸存者的证词与货账，把酒碗推到一边，压低了声音：“人是青衣客救下的，这你知道。绳是他斩的，人一个也没落下。可那箱子封条没动，里头却空了——”他停了很久。',
  '“黑风寨拿走的是寻常货。槐树上那两枚新钱，是接货的暗号——有人雇他们拦的车。那几箱，本来就不是给劫匪的。”其余旧钱多是求平安的，不能混为一谈。',
  '他从柜台下摸出一只小布包，里面是一颗引气丹：“这是那趟货里，本该送上山的一份。我替他们送不成了——你替他们送。仙法未成之前，先别急着服。”',
  '“人养好伤，都跟家人走了。青衣客等一个从南边来的人，那还是听来的，他的私事，咱们不知道。”掌柜收起账本，“你查官道的事，破庙那位也该听说了。”'
] as const;

/* ================= ★ T-180：这一世刚开始（设计稿 N10 / N11 · C3 的问心与回望） ================= */

/**
 * 问心第一问「你从山下走来，为的是什么？」—— 按出身给一句克制的回答。
 * 只说开场里写过的事（孤子 / 药铺 / 牵马 / 破观），不编家人、牺牲或救人的经历。
 */
export const WENXIN_ASK1_BY_ORIGIN: Readonly<Record<string, string>> = {
  orphan: '那个人走的时候没说一句话。我想知道他怕的是什么。',
  apprentice: '师父等的那车药去了哪里，我想知道。',
  escort: '兄弟们不肯说的那一夜，我想自己看清楚。',
  castout: '那夜我在官道上停了一停，没敢过去。这一次，我想过去。',
  hunter: '林子静得连鸟都不叫，我爹不许我往南边去。我想知道南边有什么。',
  scholar: '那张药单是我誊的。药去了哪里，我想把这一笔账对清楚。',
  fisher: '那人给我两个铜板，叫我别说见过他们。我想知道，他怕的是谁。',
  peddler: '我爹晚走一步，躲过了一劫。我想知道，那段路上等着的是什么人。'
};
export const WENXIN_ASK1_FALLBACK = '旧路我走过了，想试试另一条。';

/** 问心第二问「你要什么？」的三种回答（玩家自己点；数值相同，没有更优答案） */
export const WENXIN_WISHES = {
  guard: {
    answer: '想在危险来时，自己做得了主。',
    reply: '"先记住这句话。能做主的时候，也别忘了代价。"',
    echo: '你在殿里说过，想在危险来时自己做得了主。'
  },
  see: {
    answer: '想亲眼看看，山上究竟还有什么。',
    reply: '"听来的不算见过。往后还是这条道理。"',
    echo: '你在殿里说过，想亲眼看看山上究竟还有什么。'
  },
  path: {
    answer: '还没想全，但我愿意继续往前走。',
    reply: '"不急着装明白，也算一句实话。"',
    echo: '你在殿里说过，还没想全，但愿意往前走。'
  }
} as const;
export type WenxinWish = keyof typeof WENXIN_WISHES;

/** 第二问只问不答时（普通交谈）：问题摆在那儿，等玩家自己开口 */
export const WENXIN_ASK2_QUESTION = '"再答我一句。"他指了指你手里那张素笺，"仙路九死一生。若只许你求一样，你求什么？"';
export const WENXIN_ASK2_WAIT = '他把笔搁回砚沿，不催你。想好了再答 —— 在他的人物卡里选一句。';
/** 答完之后，长老收下这句话、给出半枚木牌（与旧第二问同一件信物） */
export const WENXIN_ASK2_LOOK = '这一回，他看了你很久。案上灯花一爆，墙上的影子跟着晃了一晃。';
export const WENXIN_ASK2_SEAL = '"答过的话就算数。"他从袖中取出半枚木牌，搁在案沿，"这半枚先放你这儿。另一半在我这儿 —— 等你走不动了，拿它来换。"';

/** 得法来源（谁先把法给了你；只记第一次，之后不覆盖） */
export type ArtFrom = 'limubai' | 'elder' | 'xuanqingzi' | 'book' | 'unknown';
export type OralSource = Exclude<ArtFrom, 'book' | 'unknown'>;

/**
 * 入宗之后的回望（设计稿 N11）：由规则挑**最多三件确实做过的事**。
 * 顺序即优先级；每一条的判据在 `chapter1.ts` 的 `chapterOneCoda()`。
 */
export const CODA_OPEN = '道袍落在肩头，比你想的要轻。可山下经过的那些事，并没有跟着轻下来。';
export const CODA_ART_FROM: Readonly<Record<ArtFrom, string>> = {
  limubai: '那口气，是破庙里那位青衣人以剑鞘在你肩头一按，按出来的。',
  elder: '那四句口诀，是一位老人含含糊糊念与你听的。他是谁，你至今不知。',
  book: '引你入门的，是半册被雨水泡过的手抄。前几页早被人撕去，余下的，你翻来覆去读了许多遍。',
  xuanqingzi: '青衣人去后，是玄清子把那几句引气法一字一句讲给你听。往后的路，仍须你自己去走。',
  unknown: '你记下的那几句口诀，终究是靠自己一点一点参悟成了功法。'
};
export const CODA_MARTIAL = '臂上还留着初学沉肩时的那股酸胀。赵铁山那句话，你一直记得：能退就退。';
export const CODA_HEWAN = '渡口那盏河灯自有它的来由，并不是为你而点；只是那一日，话是你捎到的。';
export const CODA_CASE = '官道那辆旧车的来龙去脉，如今有人记下了 —— 是你一路追查到底的。';
export const CODA_MAX_MEMORIES = 3;
/** 收束两句：不是「任务完成」，是「这一世才开头」 */
export const CODA_CLOSE = '这一世，到今日，才算真正起了个头。';
export const CODA_AFTER = '第一章《求仙》完。山下的人和事都还在原处，想回去看看，随时可以。';
