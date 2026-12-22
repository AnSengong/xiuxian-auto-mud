/**
 * ★ AIQ-13 / D-AIQ-SECT-FAVOR：宗门差事（同门与职事低概率托事）的**配置**。
 *
 * 只有数据，没有规则：谁能托事、能托哪几类、频率与时限都在这里；规则在 `domain/sect-errand.ts`。
 * 加人 / 换人 / 第二宗只改配置行（AGENTS 铁律 9 / D-275），不写人名分支。
 *
 * 目标一律按「职责」（`SectRole`）与「部门」（`SectDepartment`）写，不写 NPC / 地点 ID ——
 * 第二宗把 `roles` / `departments` 换成自己的人与地点，差事自然跟着走。
 * 目标是否真的能去（公开地点、在场、可达）由规则在发布时逐条校验，配置里列了而当下去不了的会被跳过。
 */
import type { SectDepartment, SectRole } from './sects.ts';

/** 一位宗门委托人：能托哪两类差事、各自可选的目标 */
export interface SectErrandIssuer {
  npcId: string;
  /** 寻人回话：去找这些职责的人说一声，再回来回报（目标是人） */
  talk: readonly SectRole[];
  /** 会合：去这些职责地点会合，再回来回报（目标是地点） */
  meet: readonly SectDepartment[];
  /**
   * 额外的带话对象（NPC id）：同门 / 卡司这类不在 `roles` 里的人。必须是本宗的人，且发布时当下在公开地点、可达，
   * 否则被跳过；第二宗复制配置时与 `npcId` 同法换 ID。
   */
  talkNpcs?: readonly string[];
  /**
   * 这位委托人自己的口吻：**追加**在通用措辞池之后（只增不删，D-208），与通用句合起来抽。
   * 开场句须以「请你 / 劳你 / 麻烦你 / 帮我」一类收尾，后面直接接「去……」；收束句是整句。
   */
  voice?: {
    talkOpeners?: readonly string[]; meetOpeners?: readonly string[];
    /** 送物 / 取物共用的个人开场句 */
    itemOpeners?: readonly string[];
    closers?: readonly string[];
  };
  /** 送物 / 取物能托付的物品（码见 `SECT_ERRAND_ITEMS`）；没配 = 这位不托送物 / 取物 */
  items?: readonly SectErrandItemCode[];
}

/** 差事配方 ID（任务簿里 `combination.recipeId`；识别「这是宗门差事」的唯一依据） */
export const SECT_ERRAND_RECIPES = Object.freeze({ talk: 'sect_errand_talk', meet: 'sect_errand_meet' } as const);
/** 四类差事：带话 / 会合 / 送物 / 取物（送物 / 取物沿用宗门外已有的受托保管任务物机制） */
export type SectErrandKind = 'talk' | 'meet' | 'deliver' | 'fetch';

/**
 * 托付物：码（ASCII，进配方 ID）→ 物品名（必须是 `ITEMS` 里已有的物品，由定向套件逐个断言）。
 * 受托保管的是独立的「任务物」实例，不进玩家可用 / 出售的背包，不影响经济；结束或到期按任务 ID 回收。
 */
export const SECT_ERRAND_ITEMS = Object.freeze({
  ore: '灵矿砂', herb: '基础灵草', ration: '干粮', coins: '铜钱串', bell: '铜铃'
} as const);
export type SectErrandItemCode = keyof typeof SECT_ERRAND_ITEMS;
const ITEM_CODES = Object.keys(SECT_ERRAND_ITEMS).join('|');
const ITEM_RECIPE = new RegExp('^sect_errand_(deliver|fetch)_(' + ITEM_CODES + ')$');

/**
 * 宗门差事的互动模板**按家族**决定，不依赖委托人在 `NPC_TASK_PROFILES` 里有没有一行——
 * 第二宗换了人 ID 也自然带上同一套模板（AGENTS 铁律 9 / D-275）。委托人的道谢 / 失约台词仍可在 profile 里个性化。
 */
export const SECT_ERRAND_TEMPLATE_BY_FAMILY = Object.freeze({
  npc_commission: 'message_return', escort_meet: 'escort_meet', item_delivery: 'item_errand', item_fetch: 'item_fetch_errand'
} as const);

/** 某类差事（及托付物码）对应的配方 ID */
export function sectErrandRecipeId(kind: SectErrandKind, item?: SectErrandItemCode): string {
  return kind === 'talk' || kind === 'meet' ? SECT_ERRAND_RECIPES[kind] : `sect_errand_${kind}_${item}`;
}

/** 这个配方 ID 是不是宗门差事（纯字符串判据，不依赖任何配置，供存档解析与同门核对当值的区分使用） */
export function isSectErrandRecipe(recipeId: unknown): boolean {
  return recipeId === SECT_ERRAND_RECIPES.talk || recipeId === SECT_ERRAND_RECIPES.meet
    || (typeof recipeId === 'string' && ITEM_RECIPE.test(recipeId));
}

/** 送物 / 取物差事的托付物名（`handoverItemOfRecipe` 的差事分支用）；不是送物 / 取物配方 ⇒ undefined */
export function sectErrandItemOfRecipe(recipeId: unknown): string | undefined {
  const m = typeof recipeId === 'string' ? ITEM_RECIPE.exec(recipeId) : null;
  return m ? SECT_ERRAND_ITEMS[m[2] as SectErrandItemCode] : undefined;
}

/** 每个世界日、每位委托人掷一次（AnSen 2026-10-09：比宗门外的 25% / 50% 再降一档） */
export const SECT_ERRAND_CHANCE = Object.freeze({ acquaintance: 0.15, friend: 0.3 });
/** 同一名玩家在整个宗门里，每个世界日至多被托几件 */
export const SECT_ERRAND_DAILY_CAP = 1;
/** 应下后的办事时限（世界刻；与同门核对当值同为 72） */
export const SECT_ERRAND_EXPIRY_TICKS = 72;

/**
 * 青云宗的差事表（四类：带话 / 会合 / 送物 / 取物；送物 / 取物沿用宗门外已有的受托保管任务物机制，托付物见 `SECT_ERRAND_ITEMS`）。
 * 每位只挑与自己职司相邻的人与地方，避免「膳堂厨娘让你去后山会合」这类不合情理的差事。
 */
export const DEFAULT_SECT_ERRANDS: readonly SectErrandIssuer[] = Object.freeze([
  { npcId: 'hesi', talk: ['officer', 'miner', 'gardener'], talkNpcs: ['guxiaoman', 'guisao'], meet: ['office', 'canteen', 'garden', 'arena'],
    items: ['coins', 'ration'],
    voice: { itemOpeners: ['交接的东西得有人跑一趟，请你', '这件事别误了时辰，劳你', '名单上点明要这个，麻烦你'], talkOpeners: ['当值名单上差一句话，劳你', '怕有人记岔了时辰，请你', '我这儿走不开，麻烦你'],
      meetOpeners: ['当值交接要有人在场，请你', '怕误了交接的时辰，劳你', '名单上差个人，麻烦你'],
      closers: ['当值的事，宁可多问一句。', '别赶，赶了容易出错。', '回来我把名单给你对一对。'] } },
  { npcId: 'guxiaoman', talk: ['forger', 'miner', 'librarian'], talkNpcs: ['hesi', 'guisao'], meet: ['forge', 'garden', 'mine', 'chores'],
    items: ['bell', 'ore'],
    voice: { itemOpeners: ['东西的事我腾不开手，你替我', '顺手经个手，别弄丢了，请你', '哎，这趟得跑一下，帮我'], talkOpeners: ['我这儿正收着东西，腾不开手，你替我', '有句话捎一下，就是顺路的事，请你', '哎，你闲着没？帮我'],
      meetOpeners: ['共用的家什得有人去点一点，请你', '我这边收到一半，你替我', '快些，晚了人就散了，劳你'],
      closers: ['利索点，咱们都省事。', '回来说一声就成，不用多礼。', '别磨蹭，也别摔了东西。'] } },
  { npcId: 'shenqinghe', talk: ['librarian', 'lecturer', 'officer'], talkNpcs: ['guxiaoman', 'hanzhao'], meet: ['library', 'teaching', 'office', 'training'],
    items: ['coins', 'bell'],
    voice: { itemOpeners: ['这件东西要经手稳妥的人，请你', '不能磕着碰着，劳你', '我走不开，麻烦你'], talkOpeners: ['有句话想让人转达，请你', '卷册的事要问一声，劳你', '我走不开，麻烦你'],
      meetOpeners: ['有处地方要人过去看看，请你', '约好的时辰快到了，劳你', '我这头离不开卷架，麻烦你'],
      closers: ['轻着点走，别惊着人。', '话不必多，说清楚就好。', '卷册的事，回来再说。'] } },
  { npcId: 'sunboyong', talk: ['gardener', 'miner', 'forger', 'pillVendor'], talkNpcs: ['hanzhao', 'qinsu'], meet: ['garden', 'mine', 'forge', 'pills'],
    items: ['coins', 'bell'],
    voice: { itemOpeners: ['这件东西要当面点交，请你', '账上记着它的去处，劳你', '规矩是当面交接，麻烦你'], talkOpeners: ['账上差一句交代，劳你', '规矩要走到，请你', '差事不能只靠嘴传，麻烦你'],
      meetOpeners: ['有桩小事压在案头，请你', '勤务簿上少一笔，劳你', '这趟要有人在场作证，麻烦你'],
      closers: ['差事应下就是账，别含糊。', '回来我对一对账。', '按规矩办，不吃亏。'] } },
  { npcId: 'liushen', talk: ['officer', 'miner', 'pillVendor'], talkNpcs: ['guisao', 'hesi'], meet: ['office', 'mine', 'pills', 'chores'],
    items: ['herb', 'ration'],
    voice: { itemOpeners: ['好孩子，这东西的事你替我', '轻拿轻放，别压着，请你', '药园走不开，劳你'], talkOpeners: ['我这苗离不得人，好孩子，你替我', '手上沾着土，腾不开，劳你', '有句话得带到，请你'],
      meetOpeners: ['药苗刚浇过水，我走不开，你替我', '好孩子，跑一趟腿，请你', '这趟顺路，麻烦你'],
      closers: ['慢些走，别踩着苗。', '回来喝口水，歇一歇。', '路上留神，别摔着。'] } },
  { npcId: 'shida', talk: ['gardener', 'forger', 'lecturer'], talkNpcs: ['yezhiqiu', 'luyuanzhou'], meet: ['garden', 'training', 'forge', 'arena'],
    items: ['ore', 'bell'],
    voice: { itemOpeners: ['矿上离不开人，东西得有人跑一趟，劳你', '别给我磕坏了，请你', '我脱不开身，你替我'], talkOpeners: ['矿料还没拣完，脱不开身，你替我', '嗓门大传不远，你去帮我', '有句话你得替我带到，劳你'],
      meetOpeners: ['石头堆着没人看，我走不了，你替我', '干活的人等着，请你', '这趟别耽搁，劳你'],
      closers: ['痛快点，别绕路。', '回来跟我说一声。', '力气不够就慢着来。'] } },
  { npcId: 'guisao', talk: ['gardener', 'officer'], talkNpcs: ['hesi', 'guxiaoman', 'shenqinghe'], meet: ['chores', 'garden', 'office', 'arena'],
    items: ['ration', 'herb'],
    voice: { itemOpeners: ['锅上走不开，好孩子，这趟你替我', '这点东西顺路经个手，请你', '灶上走不开，劳你'], talkOpeners: ['锅上还炖着，我走不开，好孩子，你替我', '有句话顺路带一带，吃饭前能回来，请你', '哎呀我这手上都是面，劳你'],
      meetOpeners: ['灶上离不开人，你替我', '饭点前能赶回来的，麻烦你', '好孩子，跑一趟，请你'],
      closers: ['赶在饭点前回来，别误了饭。', '路上别饿着。', '慢些，别摔着，桂嫂等你。'] } }
]);

/**
 * 固定回退措辞：发布时的开场 6 句 × 收束 5 句 = 每类 30 种（D-208：随机池 ≥ 30 条）。
 * AI 润色失败 / 关闭时用它；它本身是规则文本，不含数字、不表达新事实。
 */
export const SECT_ERRAND_OPENERS: Readonly<Record<SectErrandKind, readonly string[]>> = Object.freeze({
  deliver: Object.freeze(['有样东西要送到，劳你', '手头走不开，请你', '这件东西得有人捎过去，麻烦你', '同门一场，想托你', '顺路的话，帮我', '这件小事，请你']),
  fetch: Object.freeze(['有样东西等着取，劳你', '手头走不开，请你', '那边备好了东西，麻烦你', '同门一场，想托你', '顺路的话，帮我', '这件小事，请你']),
  talk: Object.freeze(['手头走不开，劳你', '正缺个跑腿的，请你', '有句话要带到，麻烦你', '同门一场，想托你', '顺路的话，帮我', '这件小事，请你']),
  meet: Object.freeze(['有处地方要人过去，请你', '手头走不开，劳你', '正缺个人去应个约，请你', '同门一场，想托你', '顺路的话，帮我', '这件小事，请你'])
});
export const SECT_ERRAND_CLOSERS: Readonly<Record<SectErrandKind, readonly string[]>> = Object.freeze({
  deliver: Object.freeze(['东西当心，别磕着。', '交到本人手里才算数。', '不必着急。', '量力而行。', '路上留神。']),
  fetch: Object.freeze(['拿稳了再回来。', '取到本人手里的才算数。', '不必着急。', '量力而行。', '路上留神。']),
  talk: Object.freeze(['不必着急。', '办完回来告诉我一声。', '别误了你自己的功课。', '量力而行。', '路上留神。']),
  meet: Object.freeze(['不必着急。', '到了回来告诉我一声。', '别误了你自己的功课。', '量力而行。', '路上留神。'])
});
export const SECT_ERRAND_TITLES: Readonly<Record<SectErrandKind, string>> = Object.freeze({ talk: '同门带话', meet: '同门赴约', deliver: '同门捎物', fetch: '同门取件' });

/** 某位委托人某类差事的开场句池：通用句在前，个人口吻追加在后（只增不删） */
export function sectErrandOpeners(kind: SectErrandKind, issuer: SectErrandIssuer): readonly string[] {
  const own = kind === 'talk' ? issuer.voice?.talkOpeners : kind === 'meet' ? issuer.voice?.meetOpeners : issuer.voice?.itemOpeners;
  return [...SECT_ERRAND_OPENERS[kind], ...(own ?? [])];
}
/** 收束句池：通用句在前，个人口吻追加在后 */
export function sectErrandClosers(kind: SectErrandKind, issuer: SectErrandIssuer): readonly string[] {
  return [...SECT_ERRAND_CLOSERS[kind], ...(issuer.voice?.closers ?? [])];
}
