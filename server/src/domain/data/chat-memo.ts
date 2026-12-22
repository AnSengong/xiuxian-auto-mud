/**
 * ★ **T-228 / D-250：对话摘要的配置**（玩家 × NPC 一份；参数**只写在这里**）。
 *
 * AnSen 2026-10-04：「要给每对玩家和 NPC 存一段很短的对话摘要……也要配置个淡化的情况。不然会占满了。」
 *
 * 时间单位是**世界日**（`TICKS_PER_DAY` 刻 = 1 日）。三档措辞对应三档模糊度，过了最后一档就删。
 */

export const CHAT_MEMO = {
  /** 每名玩家最多记几位 NPC（超出按「最近一次交谈」淘汰最旧的那位） */
  maxNpcs: 24,
  /** 每位 NPC 最多记几件（超出淘汰最旧的那件） */
  maxTopicsPerNpc: 4,
  /** 载荷里最多带几句（按新近排） */
  maxLinesInPayload: 3,
  /** ★ T-230：闲聊链路（名单内 tier0/1）最多带几句 —— 比自由应答更轻 */
  maxLinesInAmbient: 2,
  /** 每句的字符上限 */
  lineMaxChars: 40,
  /** 淡化三档（世界日）：≤fresh「前不久」· ≤recent「前几天」· ≤faint「早些时候，记不太清」· 之后删掉 */
  fadeDays: { fresh: 1, recent: 3, faint: 7 },
  /** 同一件聊过 ≥count 回 ⇒ 三档的天数都 ×factor（聊得多的记得久） */
  sticky: { count: 3, factor: 2 },
  /** 次数上限（只用来判「好几回」，不必无限累加） */
  maxCount: 9
} as const;

/**
 * 能记的话题（**闭集**）。不在表里的键读档时丢掉。
 * 措辞是**他的视角**（进 AI 载荷时他读到的就是这句）；`{ago}` 是淡化档的时间词。
 */
export const CHAT_MEMO_TOPICS: Readonly<Record<string, string>> = {
  /* 玩家原话的大类（`social.topicOf` 的 kind） */
  rumor: '对方向你打听过近来的消息',
  way: '对方向你问过路',
  trade: '对方跟你问过价钱',
  dao: '对方跟你聊过修行的事',
  self: '对方问过你是什么人',
  other: '你们闲聊过几句',
  /* 关键词话题（`data/keyword-topics.ts` 的 key + 职分流程） */
  qingyike: '对方向你打听过破庙那位青衣客',
  jiuan: '对方向你打听过官道那桩旧案',
  yaoxiang: '对方向你问过药箱和封条',
  fengfu: '对方向你问过封符的事',
  heifeng: '对方向你打听过黑风寨',
  qingyun: '对方向你打听过青云宗',
  xiulian: '对方向你请教过修炼',
  wuyi: '对方向你请教过武艺',
  yao: '对方向你问过丹药',
  sect_process: '对方向你问过入门考核怎么走'
  /* `past`（问起从前）单独渲染：要带上他讲没讲、讲的是哪一段 */
};

/** 「问起从前」的键 */
export const CHAT_MEMO_PAST = 'past';

/** 淡化档的时间词 */
export const CHAT_MEMO_AGO = { fresh: '前不久', recent: '前几天', faint: '早些时候（记不太清了）' } as const;
