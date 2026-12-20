/**
 * SECT TRIAL / 试炼 · 问心 · 入宗 —— 第一章最后一程（M7-08）。
 *
 * 本文件只管**规则与脚本**，不产出事件、不写状态：
 *   · `trialRefusal()` —— 试炼的三条准入（凡 / 早 / 伤）；
 *   · `zhanglaoPlan()` —— 考核长老的**脚本台词表**（按 `stageOf` 分段、
 *     段内按**背包里的信物**决定下一段 ⇒ **零新玩家状态**）。
 * 渲染与落地在动作层（`actions/fight.ts` / `actions/talk.ts`）——
 * 与 `questline.ts` 只写 `p.quests`、`data/sidequests.ts` 只给数据是同一条分工。
 *
 * ============================================================================
 * 一、三条硬边界（都有定向断言）
 * ============================================================================
 *
 * ① **试炼按玩家各自生成**：不生成世界 NPC、不写 `w.npc`、不写世界唯一事实。
 *    石傀的 `locs` 是 `[]` ⇒ 它**进不了路遇池** ⇒ 第 9 级的击杀事实
 *    **只可能**由本文件的试炼入口产生（`questline.ts` 那一级的判据依赖这一点）。
 *
 * ② **零新玩家状态**：问心走到第几段，完全由 `stageOf(p)` + 背包里的信物推出来。
 *    没有 `flags.asked` 这类计数器 —— 与 M7「不为判据新增玩家状态」同一条纪律。
 *
 * ③ **AI 碰不到这一程**：长老的按钮交谈在 `talk.ts` 里是**写死分支**（与李慕白同档），
 *    它在 AI 分支**之前**返回 ⇒ 自由对话（AI）根本没有机会写 `p.items`。
 *    "AI 说『你已通过』"因此不是"被拒绝"，而是**达不到**（守卫测试钉住）。
 *
 * ============================================================================
 * 二、问心为什么是"三段"而不是规格 §6.2 表里的"两格"
 * ============================================================================
 *
 * 规格 §1.3 把第 10 级的判据定为 `has_item('问心帖')`（M7-05 照此落地）。
 * 于是「第一问给出问心帖」这一件事**当场**就让第 10 级成立 ——
 * §6.2 表里「9 · 有帖、无牌 ⇒ 第二问」那一格**永远走不到**（帖一到手，stage 就跳到 10）。
 *
 * 修法**不动任何判据**：把「问心 → 入宗」这一段读成**一个相位的持仓序列**
 * （`stageOf >= 9` 进门，段内看信物），于是三格都可达：
 *
 * ```
 * 第一问 → 帖            （问心帖到手 ⇒ 第 10 级当场成立）
 * 第二问 → 牌            （stage 已是 10，不再变；★ T-180：牌由玩家在人物卡里选一句回答后当面给）
 * 入宗五幕 → 腰牌         （第 11 级当场成立）
 * ```
 *
 * 与 M7-05 已发的三条 hint **完全自洽**：第 10 级写「要谈两次」（= 两问），
 * 第 11 级写「**再**与长老说一次话，行入门之礼」（= 第三段）。
 * 取舍与证据登记在 DECISIONS **D-114**。
 *
 * 另：帖若被卖掉 ⇒ 回到"无帖"格 ⇒ **第一问重来一遍**（规格 §6.2 末条），主线不卡死。
 */
import type { Player } from './types.ts';
import { admissionHandoffOf, openingHintOf, openingProgressOf } from './sect-opening.ts';
import { itemCount } from './store.ts';
import { stageOf } from './questline.ts';
/* ★ T-180：问心的回答搬进第一章数据（第一问按出身；第二问由玩家自己在人物卡里选） */
import { WENXIN_ASK1_BY_ORIGIN, WENXIN_ASK1_FALLBACK, WENXIN_ASK2_QUESTION, WENXIN_ASK2_WAIT } from './data/chapter1.ts';

/* ================= 键与阈值（唯一出处） ================= */

/** 试炼台（`world-data.LOCATIONS`） */
export const TRIAL_LOC = 'qingyun_shilian';
/** 试炼对手（`world-data.BEASTS`，`locs: []`） */
export const TRIAL_FOE_KEY = 'trial_golem';
export const TRIAL_FOE_NAME = '试炼石傀';
/** 考核长老（`world-data.NPCS`，tier2，坐镇问心殿） */
export const ZHANGLAO_ID = 'kaohe_zhanglao';

/** 第一问的信物（**第 10 级的判据**就是它） */
export const ASK_TOKEN = '问心帖';
/** 第二问的信物（入宗的**前置**，不是任何一级的判据） */
export const SEAL_TOKEN = '问心牌';
/** 入宗的信物（**第 11 级的判据**就是它） */
export const SECT_BADGE = '宗门腰牌';

/** 试炼要打到第 8 级才开放（第 8 级的判据是"到过演武台"） */
export const TRIAL_STAGE = 8;
/** 问心相位从第 9 级开始 */
export const HEART_STAGE = 9;

/**
 * 带伤不许上台的下限（与 `fight` 的既有口径同一个数）。
 *
 * ⚠️ 规格 §6.1 的准入只写了「境界 ≥ 1 且第 8 级」。这里**多一条**是**保守方向的加严**：
 * 残血上台＝白送一次死亡，而试炼的失败既不推进主线也不给任何东西 ⇒ 只会制造挫败。
 * 加严不会让任何"本该过的"变难（第 8 级的人只要歇一回合就够），所以不越权。
 */
export const TRIAL_MIN_HP = 12;

/* ================= ① 试炼准入 ================= */

/** 被拒绝的**理由**（闭集）—— 文案与判据分开，与 `breakThroughWithPill` 同一手法 */
export type TrialRefusal = 'too_early' | 'not_qi' | 'too_hurt';

export const TRIAL_REFUSAL_TEXT: Record<TrialRefusal, string> = {
  too_early: '石傀没有动。台上还没有念到你的名字。',
  not_qi: '石傀认的是气，不是胆子 —— 你身上那口气还没有醒。',
  too_hurt: '你伤成这样，石傀一掌就能把你送下去。先把血养回来。'
};

/**
 * 能不能上台。`null` = 可以。
 *
 * 三条**都在规则层**（任何一个不成立都不写任何状态、也不推进世界时间）。
 * 顺序是刻意的：先看"轮到你了没有"（主线），再看"你有没有那口气"（境界），
 * 最后看眼前的状态（伤）。倒过来会给一个还没报名的人讲境界。
 */
export function trialRefusal(p: Player): TrialRefusal | null {
  if (stageOf(p) < TRIAL_STAGE) return 'too_early';
  if (p.realm < 1) return 'not_qi';
  if (p.hp < TRIAL_MIN_HP) return 'too_hurt';
  return null;
}

/**
 * 试炼**开不开**（给 `fight` 的列表用）。
 *
 * ⚠️ 与 `trialRefusal()` 的差别：这里**不看伤**。伤是暂时的，
 * 把"台上有什么"挂在血量上，会让同一地点同一阶段的人看到不同的世界。
 */
export function trialOpen(p: Player): boolean {
  return stageOf(p) >= TRIAL_STAGE && p.realm >= 1;
}

/* ================= ② 问心 / 入宗的脚本 ================= */

export type ZhanglaoAct = 'too_early' | 'register' | 'ask1' | 'ask2' | 'induct' | 'member';

/**
 * 脚本的一步。**顺序就是渲染顺序**。
 *
 * 为什么不直接在数据里写 `GameEvent`：`speaker` 要运行期解析（`npcDefOf`），
 * `audience` 是**渲染层的决定**（私人对话一律 self）；数据只该说"谁说了什么"。
 */
export type ZhanglaoStep =
  /** 长老开口（`say` + speaker，私人） */
  | { k: 'say'; text: string }
  /** 我答（`say` + `你道："…"`，私人）—— 答案是脚本给的，不是玩家输入的 */
  | { k: 'mine'; text: string }
  /** 旁白（`sys`，私人） */
  | { k: 'nar'; text: string }
  /** 大事（`epic`，私人，记行迹） */
  | { k: 'epic'; text: string }
  /** 当场交付（`addItem` + `good`，记行迹）—— 键必须在 `ITEMS` 里 */
  | { k: 'give'; item: string };

export interface ZhanglaoPlan {
  act: ZhanglaoAct;
  steps: ZhanglaoStep[];
  /**
   * 同地点**第三人称**广播（`scene`）。只有入宗有。
   *
   * ⚠️ 规格 §6.3 的原句是「他向你拱了拱手」—— 那句话里带"你"，
   * 广播给同地点的人读起来就成了别人身上的事。这里改成**带名字的第三人称**
   * （`长老向 <名字> 拱了拱手`），语义不变、视角正确。见 D-114。
   */
  broadcast?: string;
}

/**
 * ★ T-180（设计稿 N10）：两问不再由脚本替玩家答「舍了安稳日子 / 我想往上走」。
 *   · 第一问：按出身给一句（只说开场里写过的事）—— `ask1Answer`；
 *   · 第二问：普通交谈只把问题摆出来；回答是人物卡里的三个章内选项（`chapter1.handleChapterTalk`），
 *     问心牌在那里当面给出。自由输入不会暗中选中任何一项。
 */
export function ask1Answer(p: Player): string {
  return WENXIN_ASK1_BY_ORIGIN[p.origin] ?? WENXIN_ASK1_FALLBACK;
}

/**
 * 长老这一刻该说哪一段 —— **纯函数**，只读 `stageOf` 与背包。
 *
 * 分段规则（见文件头 §二）：
 *
 * ```
 * stage >= 11              → member    （已入宗，**永不重复**行入门之礼）
 * stage <   8              → too_early
 * stage === 8              → register
 * stage >=  9（问心相位）：
 *      无帖                → ask1      （帖被卖了也回到这里 ⇒ 第一问重来，不卡死）
 *      有帖、无牌          → ask2
 *      有帖有牌            → induct    （五幕）
 * ```
 */
export function zhanglaoAct(p: Player): ZhanglaoAct {
  const st = stageOf(p);
  if (st >= 11) return 'member';
  if (st < TRIAL_STAGE) return 'too_early';
  if (st === TRIAL_STAGE) return 'register';
  /* ---- 问心相位 ---- */
  if (itemCount(p, ASK_TOKEN) === 0) return 'ask1';
  if (itemCount(p, SEAL_TOKEN) === 0) return 'ask2';
  return 'induct';
}

/**
 * 把段落翻成**按顺序的脚本步骤**。
 *
 * `p` 只在"报名字"那一幕被读到（用玩家的真名），所以它既是纯函数、
 * 又不会把脚本写成一堆占位符。
 */
export function zhanglaoPlan(p: Player): ZhanglaoPlan {
  const act = zhanglaoAct(p);

  switch (act) {
    case 'too_early':
      return {
        act,
        steps: [
          { k: 'say', text: '"还不到时候。"' },
          { k: 'nar', text: '他没有抬头。案上那本册子翻开着，名字一栏是空的。' }
        ]
      };

    case 'register':
      return {
        act,
        steps: [
          { k: 'say', text: '"名册上记你的名了。"' },
          { k: 'nar', text: '他把笔搁回砚沿。笔尖在纸上洇开一个小小的点，像谁在那里按了一下。' },
          { k: 'say', text: '"演武台里侧是试炼台。台里那具石傀不认人情，只认你手上有没有东西。"' }
        ]
      };

    case 'ask1':
      return {
        act,
        steps: [
          { k: 'nar', text: '问心殿里很冷。方才那位锦衣少年答完，被宁守拙抬眼一看，跪倒在地，让两个弟子架了出去。殿门在你身后合上。' },
          { k: 'say', text: '"先答我一句。"他抬手把梁上垂着的一道布幡拨正，"你从山下走来，为的是什么？"' },
          { k: 'mine', text: ask1Answer(p) },
          { k: 'say', text: '"……凡人的事。"他把一方素笺推过来，"把你刚才那句话写上去。写完就是你的。"' },
          { k: 'give', item: ASK_TOKEN }
        ]
      };

    case 'ask2':
      return {
        act,
        steps: [
          { k: 'say', text: WENXIN_ASK2_QUESTION },
          { k: 'nar', text: WENXIN_ASK2_WAIT }
        ]
      };

    /* ---- 入宗五幕（规格 §6.3，按 Daoyou 的"五幕"**结构**原创改写） ---- */
    case 'induct':
      return {
        act,
        steps: [
          /* 一、问名；旧布衣是报名包裹中的文字信物，不增道具。 */
          { k: 'say', text: '"报你的名字。"' },
          { k: 'mine', text: '我是' + p.name + '。' },
          { k: 'nar', text: '他在册子上找到一行，用指腹按了按，像是在确认纸够不够厚。' },
          /* 二、示牌 */
          { k: 'nar', text: '他取出一块木牌，就着灯看了一会儿，又用小刀在上面划了几笔。' },
          { k: 'say', text: '"这个姓，我记下了。"' },
          { k: 'give', item: SECT_BADGE },
          /* 三、授衣（装备本身是第 11 级的线表奖励，紧接着发） */
          { k: 'epic', text: '他取过一件洗得发白的道袍，抖开，递到你手上。' },
          { k: 'say', text: '"衣是旧的，人是新的。从今日起，你是青云弟子。山下的事——"' },
          /* 四、告戒（一句，不是一本） */
          { k: 'say', text: '"先记住这一条：不拿同门去换东西。"' },
          { k: 'say', text: admissionHandoffOf(p) },
          { k: 'nar', text: p.flags.chapter1?.farewellSender ? '你把那件缝补过的旧布衣叠好，压在青布道袍底下。' : '你接过道袍，把山下带来的包袱收好。' },
          { k: 'say', text: p.flags.chapter1?.caseDeep ? '“……你是为官道那件事来的。前些日子那批封材，签收的单子在我这里。入门之后，再说。”' : '“……山下的事，就留在山下。”他转身时，袖口露出一角符纸，上面的纹有些眼熟。' }
        ],
        /* 五、同门 —— 同地点第三人称广播 */
        broadcast: '长老向' + p.name + '拱了拱手 —— 山门之内，多了一个人。'
      };

    case 'member':
      return {
        act,
        steps: [
          { k: 'say', text: openingProgressOf(p) < 3 ? `“你已是我门中人。${openingHintOf(p)}”` : '"你已是我门中人。"' },
          { k: 'nar', text: '他把册子合上了。这一次他没有再看你。' }
        ]
      };
  }
}
