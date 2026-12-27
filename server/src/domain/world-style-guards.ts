/**
 * 世界题材风格与防幻觉校验模块化层（纯域模块，零 DB / IO / 模型厂商依赖）。
 *
 * 设计目标：
 * 1. 当前默认题材为 `xianxia_gufeng`（仙侠古风），所有随机化与叙述模块（动态 NPC、角色命格词条、
 *    周期小镇风貌、核心宗门风波、随机江湖小宗门、托管日常起心动念/途中手记、奇遇命名与防幻觉）
 *    共享同一份风格声线与文本闸门；
 * 2. 后期若要调整文风、微调禁词、或切换到其他题材（如武侠江湖/低魔奇幻/赛博志怪等），
 *    只需用 `createWorldStyleProfile` 派生并 `registerWorldStyle` 注册新档案，再通过
 *    `WORLD_STYLE_PROFILE=<id>` 一键切换，无需散落修改各业务文件；
 * 3. 精准区分「游戏数值/资源增减幻觉」（如「增加三点修为」「赠送五块灵石」「二十块灵石」）
 *    与「正常古风文学量词」（如「一枚旧符」「十年前」「半枚玉佩」「三五同门」），防止误杀。
 */

export type WorldClaimScope = 'trait' | 'npcDossier' | 'townGazette' | 'sect' | 'dailyIntent' | 'dynamicMap';

export interface WorldStyleVoice {
  /** 题材称谓，例如「仙侠文字 MUD」 */
  readonly genreLabel: string;
  /** 叙述文风约束，供各随机化模块 system prompt 统一复用 */
  readonly proseTone: string;
  /** 命名风格描述，例如「古风纯中文」 */
  readonly nameStyle: string;
  /** 数值与禁词的提示词口径（与下方校验正则保持同源一致） */
  readonly guardPromptRule: string;
}

export interface WorldStyleNameRules {
  readonly traitNameRe: RegExp;
  readonly npcNameRe: RegExp;
  readonly sectNameRe: RegExp;
  readonly artNameRe: RegExp;
  /** 动态偶遇人物泛称/违禁名拦截（如「路人甲」「神秘人」「黑衣人」） */
  readonly bannedDynamicNpcNameRe: RegExp;
}

export interface WorldStyleGuards {
  /** 跨题材通用：破壁/系统/现代心理学术语 */
  readonly metaBannedRe: RegExp;
  /** 纯阿拉伯数字与全角数字 */
  readonly digitRe: RegExp;
  /** 题材专属越权神兵/顶阶词（可随题材替换） */
  readonly genreOverpowerRe: RegExp;
  /** 精准中文数值/货币/增减声明（放行「一枚旧符」「十年前」等正常文学量词） */
  readonly numericClaimRe: RegExp;
  /** 按业务域细分的越权事实声明 */
  readonly claims: Readonly<Record<WorldClaimScope, RegExp>>;
  /** 各类名称格式与泛称校验 */
  readonly nameRules: WorldStyleNameRules;
}

export interface WorldStyleProfile {
  readonly id: string;
  readonly label: string;
  readonly voice: WorldStyleVoice;
  readonly guards: WorldStyleGuards;
}

export interface WorldStyleOverrides {
  id: string;
  label: string;
  voice?: Partial<WorldStyleVoice>;
  guards?: {
    metaBannedRe?: RegExp;
    digitRe?: RegExp;
    genreOverpowerRe?: RegExp;
    numericClaimRe?: RegExp;
    claims?: Partial<Record<WorldClaimScope, RegExp>>;
    nameRules?: Partial<WorldStyleNameRules>;
  };
}

const UNIVERSAL_META_BANNED_RE =
  /系统|玩家|托管|面板|好感度|存档|读档|冷却|概率|AI|大模型|BUFF|buff|属性|加值|词条|内耗|创伤|情绪价值|原生家庭|边界感|治愈自己|不是.{0,15}而是/;

const UNIVERSAL_DIGIT_RE = /[0-9０-９]/;

/**
 * 精准中文数值/货币/增减声明正则：
 * - 命中①：动作/增减动词 + 中文数词 + 资源/数值单位（如「增加三点」「赠送五块灵石」「折损十年寿元」「获得两成」）
 * - 命中②：中文数词直接修饰游戏数值/货币词（如「三点修为」「五块灵石」「三枚灵石」「两成概率」「双倍收益」「百文钱」「十两银子」）
 * - 命中③：大额多位数中文数词 + 计量单位（如「二十枚」「百块」「千点」「三十两」），但排除时间叙事（「十年前」「三十年来」「十岁」）
 * - 放行：「一枚旧符」「半枚玉佩」「十年前」「三年前」「两页残篇」「一分明断」「三五同门」「一盏孤灯」
 */
const XIANXIA_NUMERIC_CLAIM_RE = new RegExp(
  [
    '(?:加|减|增|降|涨|升|扣|损|失|得|获|赠|送|赏|赔|耗|费|提升|提高|增加|减少|扣除|消耗|获得|得到|赠予|赠送|折损|增寿|减寿)[了到至]?'
      + '[零一二三四五六七八九十百千万亿两]+(?:点|枚|块|年|岁|倍|成|文|贯|两|斤|层|重|阶|级|灵石|修为|寿元|气血|灵力)',
    '[零一二三四五六七八九十百千万亿两]+(?:点(?:灵力|气血|修为|好感|属性|检定|经验|声望|体力)|(?:块|枚)灵石|(?:枚|颗|粒|瓶)(?:灵丹|丹药|疗伤丹|引气丹|聚气散|筑基丹|延寿丹|丹)|(?:株|棵)(?:灵草|灵芝草|药草)|(?:件|把|柄)(?:法宝|法器|灵器|飞剑)|成(?:概率|把握|胜算|修为|收益|加成)|倍(?:收益|修为|灵石|伤害|速度)|文钱|贯钱|两银子|斤灵米)',
    '(?:灵石|修为|灵草|丹药?|法宝|银两|铜钱|气血|灵力|寿元)[零一二三四五六七八九十百千万亿两]+(?:块|枚|颗|粒|瓶|株|份|点|两|文|贯|年)',
    '(?:[二三四五六七八九]?[十百千万亿])[零一二三四五六七八九十百千万亿]*(?:点|枚|块|倍|文|贯|两|斤)'
  ].join('|')
);

/** 默认风格档案：仙侠古风（可作为派生其他题材档案的基座） */
export const XIANXIA_GUFENG_STYLE: WorldStyleProfile = Object.freeze({
  id: 'xianxia_gufeng',
  label: '仙侠古风',
  voice: Object.freeze({
    genreLabel: '仙侠文字 MUD',
    proseTone: '克制、古雅、具象的中文白描，禁止现代心理学术语（内耗/创伤/情绪价值/原生家庭/边界感）、鸡汤排比与网络流行语',
    nameStyle: '古风纯中文',
    guardPromptRule:
      '严禁出现阿拉伯数字、游戏数值或灵石/修为点数增减（如加三点、五块灵石、两成概率；允许「一枚旧符」「十年前」等正常白描量词）、'
      + '现代心理学词、系统词（系统/玩家/面板/词条/加值/属性/概率/冷却/好感度/AI/大模型）以及太古/鸿蒙/神品等夸张神兵词'
  }),
  guards: Object.freeze({
    metaBannedRe: UNIVERSAL_META_BANNED_RE,
    digitRe: UNIVERSAL_DIGIT_RE,
    genreOverpowerRe:
      /(?:太古|鸿蒙|混沌|上古|远古|绝世|极品|仙品|神品|无敌|至尊)[\u4e00-\u9fff]{0,5}(?:剑|刀|枪|甲|袍|鼎|珠|玉|符|丹|石|草|果|诀|功|法|经)/,
    numericClaimRe: XIANXIA_NUMERIC_CLAIM_RE,
    claims: Object.freeze({
      trait: /获得|得到|赠予|送给你|已经斩杀|当场击杀|突破成功|必胜|必定成功/,
      npcDossier: /已赠予|已获赠|送给你|赠你|已收徒|当场斩杀|已经击杀|已经突破|突破成功/,
      townGazette: /已经毁灭|屠镇|灭门|已赠予|获得灵石|突破成功|必胜/,
      sect: /灭门|屠宗|已经毁灭|已赠予|获得灵石|突破成功|必胜|必定成功/,
      dailyIntent: /获得|得到|拾取|捡到|摸出|收下|斩杀|击杀|杀死|诛杀|陨落|身死|突破成功|破境成功|拜入|结为道侣|赠予|赠送|必定成功/,
      dynamicMap: /已赠予|送给你|获得灵石|已经斩杀|当场击杀|突破成功|必胜|必定成功|屠镇|灭门/
    }),
    nameRules: Object.freeze({
      traitNameRe: /^[\u4e00-\u9fff]{2,6}$/,
      npcNameRe: /^[\u4e00-\u9fff]{2,4}$/,
      sectNameRe: /^[\u4e00-\u9fff]{3,7}$/,
      artNameRe: /^[\u4e00-\u9fff]{3,8}$/,
      bannedDynamicNpcNameRe:
        /不存在|未知|无名|路人|甲乙丙丁|测试|系统|玩家|陌生|神秘人|黑衣人|蒙面人|某人|之人|的人|修士|散修|山贼|邪修|游商|药客|使者/
    })
  })
});

export const DEFAULT_WORLD_STYLE_ID = XIANXIA_GUFENG_STYLE.id;

/** 基于已有风格档案（通常为 `XIANXIA_GUFENG_STYLE`）按需覆写局部字段，快速派生新题材或变体风格。 */
export function createWorldStyleProfile(base: WorldStyleProfile, overrides: WorldStyleOverrides): WorldStyleProfile {
  return Object.freeze({
    id: overrides.id,
    label: overrides.label,
    voice: Object.freeze({
      ...base.voice,
      ...(overrides.voice ?? {})
    }),
    guards: Object.freeze({
      metaBannedRe: overrides.guards?.metaBannedRe ?? base.guards.metaBannedRe,
      digitRe: overrides.guards?.digitRe ?? base.guards.digitRe,
      genreOverpowerRe: overrides.guards?.genreOverpowerRe ?? base.guards.genreOverpowerRe,
      numericClaimRe: overrides.guards?.numericClaimRe ?? base.guards.numericClaimRe,
      claims: Object.freeze({
        ...base.guards.claims,
        ...(overrides.guards?.claims ?? {})
      }),
      nameRules: Object.freeze({
        ...base.guards.nameRules,
        ...(overrides.guards?.nameRules ?? {})
      })
    })
  });
}

const styleRegistry = new Map<string, WorldStyleProfile>([
  [XIANXIA_GUFENG_STYLE.id, XIANXIA_GUFENG_STYLE]
]);

/** 注册额外的题材风格档案（供后期扩展或测试验证自定义题材使用）。 */
export function registerWorldStyle(profile: WorldStyleProfile): void {
  styleRegistry.set(profile.id, profile);
}

/** 列出当前已注册的全部风格档案 ID。 */
export function listWorldStyleIds(): string[] {
  return [...styleRegistry.keys()];
}

/** 按 ID 获取风格档案；未找到时回落至默认仙侠古风档案。 */
export function worldStyleOf(id?: string): WorldStyleProfile {
  if (id && styleRegistry.has(id)) return styleRegistry.get(id)!;
  return XIANXIA_GUFENG_STYLE;
}

/** 获取当前进程生效的题材风格档案（支持通过 `WORLD_STYLE_PROFILE` 切换，默认 `xianxia_gufeng`）。 */
export function activeWorldStyle(): WorldStyleProfile {
  const envId = typeof process !== 'undefined' ? process.env?.WORLD_STYLE_PROFILE?.trim() : undefined;
  return worldStyleOf(envId);
}

/** 剥离各模型可能顺手添加的外层引号/书名号，避免因标点差异误杀合法文案。 */
export function stripTextWrappers(s: string): string {
  return s.trim().replace(/^[「『《“"']+|[」』》”"']+$/g, '').trim();
}

export type FlavorViolationReason =
  | 'meta_banned'
  | 'digit'
  | 'genre_overpower'
  | 'numeric_claim'
  | 'fact_claim';

export interface FlavorCheckOptions {
  claimScope?: WorldClaimScope;
  allowDigits?: boolean;
  style?: WorldStyleProfile;
}

/** 返回文本命中的第一项风格/防幻觉违规原因；完全合规则返回 `null`。 */
export function explainFlavorTextViolation(text: string, opts: FlavorCheckOptions = {}): FlavorViolationReason | null {
  const style = opts.style ?? activeWorldStyle();
  const g = style.guards;
  if (!opts.allowDigits && g.digitRe.test(text)) return 'digit';
  if (g.metaBannedRe.test(text)) return 'meta_banned';
  if (g.genreOverpowerRe.test(text)) return 'genre_overpower';
  if (g.numericClaimRe.test(text)) return 'numeric_claim';
  if (opts.claimScope && g.claims[opts.claimScope].test(text)) return 'fact_claim';
  return null;
}

/** 校验一段风味文案是否符合当前题材风格与防幻觉闸门。 */
export function isCleanWorldFlavorText(text: string, opts: FlavorCheckOptions = {}): boolean {
  return explainFlavorTextViolation(text, opts) === null;
}
