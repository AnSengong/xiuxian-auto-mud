/**
 * ★ **SOC · Social Event Orchestrator 的数据表**（**纯数据**，不含任何判据）。
 *
 * 判据全部在 `domain/social-scene.ts`；本文件只回答三件事：
 *   ① **谁会被卷进来**（`SCENE_ROLES` / `DESCENDANTS`：按行当筛人）；
 *   ② **他们大概会说什么**（`SCENE_SCRIPTS`：规则兜底台词，AI 关着时玩家看到的就是它）；
 *   ③ **玩家问到点子上没有**（`SCENE_KEYWORDS`：关键词命中 ⇒ 他用他自己的那句话回答）。
 *
 * ## 三条纪律（每一条都是为了"规则文本永不编造事实"）
 *
 * 1. **台词里唯一的事实来源是 `{fact}`** —— 它是**来源事件的规则原文**（截断），
 *    不是这里写死的内容。文案只加"反应"（议价 / 担心 / 追问），不加新事实。
 * 2. **不碰 `Math.random`**：选句由调用方给确定性 `salt`（`hashSeed`）——
 *    与 `data/social.ts` / `data/npc-react.ts` 同一条口径。
 * 3. **每格 1~3 句、总量有界**：台词表是闭集，改它不会影响任何数值判定。
 */
import type { SocialSceneTopic, SocialSceneTrigger } from '../types.ts';

/* ============================================================================
 * 一、谁会被卷进来（结构化的「受影响」判据）
 * ========================================================================== */

/**
 * 每一个触发类别里，**会被卷进来的行当**（`SocialRole`，闭集在 `data/social.ts`）。
 *
 * 为什么按行当而不是按 id：场景是**世界状态驱动**的通用规则，写死人名等于把
 * "官道断了要找王掌柜"硬编码进代码 —— 而换个世界 / 来个路人，规则就失效了。
 * 行当来自 `socialProfileOf()`（固定卡司查表、路人有兜底），**不新增第二套职业数据**。
 */
export const SCENE_ROLES: Readonly<Record<SocialSceneTrigger, readonly string[]>> = {
  /* 短缺：做买卖的、赶路的、干力气活的 —— 货与价就是他们的营生 */
  SHORTAGE: ['shopkeeper', 'craftsman', 'traveler', 'laborer'],
  /* 危险：谁都在乎，但先卷进来的是要走动的人与当差的 */
  DANGER: ['hunter', 'traveler', 'laborer', 'official', 'shopkeeper'],
  /* 传闻：传话的是凑在一起的人，行当不限（这里列出全部，实际取同地点的头两位） */
  RUMOR: ['shopkeeper', 'craftsman', 'traveler', 'laborer', 'wanderer', 'hunter', 'recluse', 'local', 'official'],
  /* 冲突：**买卖双方**（坐商 × 手艺人）——"利益冲突"在结构上就是这两个行当的对话 */
  CONFLICT: ['shopkeeper', 'craftsman']
};

/**
 * ★ **冲突（CONFLICT）的判据行当对**：同处一地的这两个行当 ⇒ 短缺/危险档下议价争执。
 *
 * 它是「利益冲突/共同需求」这条要求的**结构化落点** —— 不建第二套 NPC↔NPC 关系
 * （`NpcRelation` 只按玩家 id 索引，NPC 之间没有关系分数，也不该为这个功能造一套）。
 */
export const CONFLICT_ROLE_PAIR: readonly [string, string] = ['shopkeeper', 'craftsman'];

/** 话题由触发类别决定（同一类事的台词格只有一套） */
export const TOPIC_OF_TRIGGER: Readonly<Record<SocialSceneTrigger, SocialSceneTopic>> = {
  SHORTAGE: 'supply',
  DANGER: 'danger',
  RUMOR: 'rumor',
  CONFLICT: 'price'
};

/* ============================================================================
 * 二、场景脚本（规则兜底台词）
 * ========================================================================== */

/**
 * 一句台词。`by` = 这局台词由**第几位在场者**说（0 / 1，对应 `actors` 的按下标取人）。
 *
 * ⚠️ `{fact}` 是唯一的占位符（由来源事件原文替换）；`{a}` / `{b}` 只允许出现在白描里。
 */
export interface SceneLineDef {
  by: 0 | 1;
  text: string;
}

export interface SceneScriptDef {
  /** 进门那句白描（`{a}` / `{b}` = 两位在场者的名字） */
  frame: string;
  /**
   * ★ T-168：玩家**本来就在屋里**（这一轮不是走进来的）时的白描。
   * 2026-10-01 真人试玩：人一直坐在酒肆，交谈推了一个时辰、戏正好开场，屏上却是「你进门时…」。
   * 判据在 `materializeSocialScene`（本批有没有玩家走进这里的 `move` 事件），这里只给两种说法。
   */
  frameStay: string;
  /** 正在说的 2~4 句（玩家进门时看到的就是它 / AI 失败时的兜底） */
  lines: readonly SceneLineDef[];
  /**
   * ★ **他单独被问到时**（玩家问到点子上，且问的是 `by` 那一位）的回答模板。
   * 缺省 ⇒ 用他在这场戏里说的那一句。
   */
  asked?: string;
}

/**
 * 四类场景的脚本。**每一句都只引用 `{fact}`，不新增任何事实** ——
 * 这是"AI 只能改变怎么描述，不能改变发生了什么"在规则侧的同一口径。
 */
export const SCENE_SCRIPTS: Readonly<Record<SocialSceneTrigger, SceneScriptDef>> = {
  SHORTAGE: {
    frame: '（你进门时，{a} 正与 {b} 说着什么，语气不太对。）',
    frameStay: '（{a} 不知何时与 {b} 说上了话，语气不太对。）',
    lines: [
      { by: 0, text: '你听说没有？{fact}' },
      { by: 1, text: '听说了。货进不来，我这价也只能往上抬。' },
      { by: 0, text: '再抬，镇上还有谁买得起。' }
    ],
    asked: '这事我知道的就这些 —— {fact} 旁的我也说不准。'
  },
  CONFLICT: {
    frame: '（你进门时，{a} 与 {b} 正争着，声音都高了。）',
    frameStay: '（一旁，{a} 与 {b} 争了起来，声音都高了。）',
    lines: [
      { by: 0, text: '你听说没有？{fact}' },
      { by: 1, text: '听说了。越是这种时候，价越下不来，这不是我一个人的事。' },
      { by: 0, text: '我看你是趁火打劫。' },
      { by: 1, text: '话别说这么难听。有本事，你去把那条路走通。' }
    ],
    asked: '价的事一向如此 —— {fact} 你要真想知道，去问看铺子的那位。'
  },
  DANGER: {
    frame: '（你进门时，{a} 与 {b} 压着声音说话，脸色都不好。）',
    frameStay: '（{a} 凑到 {b} 跟前，压着声音说话，两人脸色都不好。）',
    lines: [
      { by: 0, text: '听说，{fact}这事不能再拖了。' },
      { by: 1, text: '拖不拖，我们两个也拦不住。' },
      { by: 0, text: '总得有人去看一眼。' }
    ],
    asked: '这事我只知道一件 —— {fact}别的，我也不敢乱说。'
  },
  RUMOR: {
    frame: '（你进门时，{a} 与 {b} 凑在一处，正在低声说着什么。）',
    frameStay: '（{a} 不知何时凑到 {b} 身边，两人低声说起话来。）',
    lines: [
      { by: 0, text: '你听说没有？{fact}' },
      { by: 1, text: '听说了。谁传出来的？' },
      { by: 0, text: '都在说。真假我可不敢担保。' }
    ],
    asked: '我也是听来的 —— {fact}再多的，我就不敢说了。'
  }
};

/* ============================================================================
 * 三、玩家问到点子上没有（关键词命中 ⇒ 他用他自己那句话回答）
 * ========================================================================== */

/**
 * 每个触发类别的**询问关键词**（闭集）。
 *
 * 用途（`socialSceneReplyFor`）：玩家对在场者说的话里出现这些词 ⇒ 这一问是在问**这场戏**的那件事
 * ⇒ 他按自己的台词回答（AI 开时这句就是兜底台词），而不是说日常台词。
 *
 * ⚠️ 它**只用于选择**，不产生任何事实：他不知道的事，问得再准也答不出
 * （事实来源仍是事件原文 / 他的知识）。
 */
export const SCENE_KEYWORDS: Readonly<Record<SocialSceneTrigger, readonly string[]>> = {
  SHORTAGE: ['货', '价', '钱', '买', '卖', '涨', '药', '粮', '路', '官道', '断', '紧', '缺'],
  /*
   * ⚠️ CONFLICT 是**短缺 / 危险档的升级**（买卖双方为同一件事争执）：玩家问的往往是"**起因**"
   * 那句（"官道怎么了？"），所以它的关键词是"议价词 ∪ 起因词" —— 只留议价词会让最常见的那一问落空。
   */
  CONFLICT: ['价', '钱', '买', '卖', '涨', '贵', '坑', '黑心', '生意', '货', '路', '官道', '断', '紧', '缺'],
  DANGER: ['出事', '危险', '不平', '兽', '山林', '路', '官道', '断', '匪', '贼'],
  RUMOR: ['听说', '传闻', '消息', '听说没有', '真的假的', '怎么回事', '发生', '出事']
};

/** 这一句话是不是在问这场戏的那件事（纯函数：命中任一关键词即算） */
export function sceneMatchedBy(trigger: SocialSceneTrigger, text: string): boolean {
  const t = typeof text === 'string' ? text : '';
  if (!t.trim()) return false;
  return SCENE_KEYWORDS[trigger].some((k) => t.includes(k));
}

/** 台词里的两个占位符的替换（唯一实现；`{fact}` 由调用方传入） */
export function fillSceneLine(
  tpl: string,
  who: { a: string; b: string },
  fact: string
): string {
  return tpl
    .replace(/\{a\}/g, who.a)
    .replace(/\{b\}/g, who.b)
    .replace(/\{fact\}/g, fact);
}
