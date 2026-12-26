/**
 * 隐世修仙世家（纯规则模块，零 IO、确定性、接入共享风格与防幻觉闸门）。
 *
 * 纪律：
 * 1. 每世界按 worldSeed 确定性生成 2~3 座隐世家族（上限 3 座），挂接在边地隐秘锚点，不改主线拓扑；
 * 2. 默认半隐匿：未识破且未「破隐出世」时绝不向不知情玩家泄露族名、家主与底蕴；
 * 3. 规则层锁定姓氏、传承底蕴、对世态度、门禁阈值、关联/对立宗门与数值奖惩，大模型仅执笔族名润色、祖训、隐居白描、家主/大长老名与镇族秘术。
 */
import type { CheckAttr } from './check.ts';
import { hashSeed, pickSeeded } from './store.ts';
import { ITEMS, LOCATIONS, NPCS } from './world-data.ts';
import { SECTS } from './data/sects.ts';
import { activeWorldStyle, isCleanWorldFlavorText, stripTextWrappers } from './world-style-guards.ts';

export const MAX_HIDDEN_CLANS = 3;
export const DEFAULT_HIDDEN_CLAN_COUNT = 3;
export const HIDDEN_CLAN_STANDING_MIN = -30;
export const HIDDEN_CLAN_STANDING_MAX = 30;
export const HIDDEN_CLAN_GUEST_STANDING = 8;
export const HIDDEN_CLAN_ELDER_STANDING = 18;

export type HiddenClanLineage =
  | 'pill_lineage'
  | 'array_lineage'
  | 'sword_lineage'
  | 'talisman_lineage'
  | 'spirit_beast_lineage';

export type HiddenClanStance = 'reclusive' | 'observant' | 'ambitious';
export type HiddenClanRank = 'stranger' | 'known' | 'guest' | 'elder_guest' | 'banished';

export const CLAN_LINEAGE_LABELS: Readonly<Record<HiddenClanLineage, string>> = Object.freeze({
  pill_lineage: '古丹世家',
  array_lineage: '星阵世家',
  sword_lineage: '古剑世家',
  talisman_lineage: '灵篆世家',
  spirit_beast_lineage: '御灵世家'
});

export const CLAN_STANCE_LABELS: Readonly<Record<HiddenClanStance, string>> = Object.freeze({
  reclusive: '闭门守拙',
  observant: '暗察世局',
  ambitious: '待时而出'
});

export const CLAN_RANK_LABELS: Readonly<Record<HiddenClanRank, string>> = Object.freeze({
  stranger: '未识门庭',
  known: '识门外客',
  guest: '世家客卿',
  elder_guest: '供奉长老',
  banished: '逐客绝交'
});

export const CLAN_LINEAGE_ATTR: Readonly<Record<HiddenClanLineage, Exclude<CheckAttr, 'soul_strength'>>> = Object.freeze({
  pill_lineage: 'insight',
  array_lineage: 'insight',
  sword_lineage: 'resolve',
  talisman_lineage: 'sense',
  spirit_beast_lineage: 'constitution'
});

export const CLAN_LINEAGE_ERRAND_ITEM: Readonly<Record<HiddenClanLineage, string>> = Object.freeze({
  pill_lineage: '灵芝草',
  array_lineage: '护身符',
  sword_lineage: '粗铁剑',
  talisman_lineage: '聚气散',
  spirit_beast_lineage: '兽皮'
});

export const HIDDEN_CLAN_ANCHORS: readonly {
  loc: string;
  terrain: string;
  minRealm: number;
  senseThreshold: number;
  alliedSectId: string;
  rivalSectId: string;
}[] = Object.freeze([
  { loc: 'shanlin', terrain: '镇后密林深处的断崖雾壑', minRealm: 0, senseThreshold: 14, alliedSectId: 'qingyun', rivalSectId: 'cangling_sword' },
  { loc: 'wangyunpo', terrain: '望云坡云雾掩映的绝壁古宅', minRealm: 1, senseThreshold: 14, alliedSectId: 'danxia', rivalSectId: 'qingyun' },
  { loc: 'hs_waiyan', terrain: '黑水泽雾气深锁的水中孤洲', minRealm: 1, senseThreshold: 15, alliedSectId: 'cangling_sword', rivalSectId: 'danxia' }
]);

export interface HiddenClanRecord {
  clanId: string;
  slotIndex: number;
  anchorLoc: string;
  anchorLocName: string;
  surname: string;
  name: string;
  lineage: HiddenClanLineage;
  lineageLabel: string;
  stance: HiddenClanStance;
  stanceLabel: string;
  minRealm: number;
  senseThreshold: number;
  patriarchName: string;
  elderName: string;
  creed: string;
  secretIntro: string;
  heirloomArt: string;
  alliedSectId: string;
  alliedSectName: string;
  rivalSectId: string;
  rivalSectName: string;
  errandItem: string;
  revealedGlobally: boolean;
  source: 'rule' | 'ai';
  createdTick: number;
}

export interface HiddenClanRelationView {
  discovered: boolean;
  discoveredVia: string;
  standing: number;
  rank: HiddenClanRank;
  rankLabel: string;
  tasksDone: number;
  lastInteractDay: number;
  canInteractToday: boolean;
  canReferToday: boolean;
  invitedBy: string | null;
}

export function hiddenClanRankOf(discovered: boolean, standing: number): HiddenClanRank {
  if (!discovered) return 'stranger';
  if (standing <= -10) return 'banished';
  if (standing >= HIDDEN_CLAN_ELDER_STANDING) return 'elder_guest';
  if (standing >= HIDDEN_CLAN_GUEST_STANDING) return 'guest';
  return 'known';
}

const LINEAGE_LIST: readonly HiddenClanLineage[] = [
  'pill_lineage', 'array_lineage', 'sword_lineage', 'talisman_lineage', 'spirit_beast_lineage'
];
const STANCE_LIST: readonly HiddenClanStance[] = ['reclusive', 'observant', 'ambitious'];
const CLAN_SURNAMES = ['苏', '裴', '谢', '温', '虞', '楚', '慕', '姜', '宁', '岑'] as const;
const CLAN_PREFIXES = ['南岭', '云溪', '青岚', '松崖', '寒潭', '归云', '听竹', '古槐'] as const;
const GIVEN_PATRIARCH = ['承明', '怀瑾', '元清', '守拙', '景澄', '知远', '闻道', '长渊'] as const;
const GIVEN_ELDER = ['砚白', '青梧', '明霜', '松年', '望舒', '子规', '扶光', '抱朴'] as const;
const HEIRLOOM_ARTS: Readonly<Record<HiddenClanLineage, readonly string[]>> = {
  pill_lineage: ['九转温炉诀', '青囊归元录', '采芝化露法'],
  array_lineage: ['周天隐雾阵', '七星锁灵图', '八卦藏幽诀'],
  sword_lineage: ['寒溪断流剑', '松风洗锋诀', '归鸿七叠剑'],
  talisman_lineage: ['朱砂定神篆', '踏云借风符', '镇岳青冥录'],
  spirit_beast_lineage: ['百兽同息诀', '灵犀御风法', '玄羽听灵录']
};

const STATIC_SECT_NAMES = new Set(Object.values(SECTS).map(s => s.name));
const STATIC_NPC_NAMES = new Set<string>(
  Object.values(NPCS).flatMap(n => {
    const raw = n.name.trim();
    const parts = raw.split(/[·・]/).map(s => s.trim()).filter(Boolean);
    return parts.length > 1 ? [raw, parts[parts.length - 1]!] : [raw];
  })
);

/** 确定性构造一座隐世家族（规则骨架 + 兜底文案；同世界多槽位严格错开姓氏、地名前缀与传承流派）。 */
export function buildRuleHiddenClan(worldSeed: number, slotIndex: number, tick: number): HiddenClanRecord {
  const anchor = HIDDEN_CLAN_ANCHORS[slotIndex % HIDDEN_CLAN_ANCHORS.length]!;
  const rosterSeed = hashSeed(worldSeed, 'hidden-clan-roster');
  const seed = hashSeed(worldSeed, 'hidden-clan', slotIndex, anchor.loc);
  const lineage = LINEAGE_LIST[((rosterSeed >>> 8) + slotIndex) % LINEAGE_LIST.length]!;
  const stance = pickSeeded(STANCE_LIST, seed, 'stance');
  const surname = CLAN_SURNAMES[((rosterSeed >>> 0) + slotIndex * 3) % CLAN_SURNAMES.length]!;
  const prefix = CLAN_PREFIXES[((rosterSeed >>> 4) + slotIndex * 3) % CLAN_PREFIXES.length]!;
  const name = `${prefix}${surname}氏`;

  let patriarchName = surname + pickSeeded(GIVEN_PATRIARCH, seed, 'pat');
  if (STATIC_NPC_NAMES.has(patriarchName)) patriarchName = surname + '明渊';
  let elderName = surname + pickSeeded(GIVEN_ELDER, seed, 'eld');
  if (elderName === patriarchName || STATIC_NPC_NAMES.has(elderName)) elderName = surname + '松鹤';

  const heirloomArt = pickSeeded(HEIRLOOM_ARTS[lineage], seed, 'art');
  const clanId = `clan_${slotIndex}_${(seed >>> 0).toString(16).slice(0, 8)}`;
  const creed = stance === 'reclusive'
    ? '藏锋避世，守脉传灯，非大劫不显门庭。'
    : stance === 'observant'
      ? '静观山河变迁，择贤授契，不轻涉凡尘纷争。'
      : '蓄势待时，广结良才，以族脉重定一方风气。';
  const secretIntro = `隐居于${anchor.terrain}的${CLAN_LINEAGE_LABELS[lineage]}「${name}」，当代家主${patriarchName}、大长老${elderName}坐镇族地，以祖传「${heirloomArt}」闻名古籍却鲜为世人所知。`;
  const errandItem = CLAN_LINEAGE_ERRAND_ITEM[lineage] in ITEMS ? CLAN_LINEAGE_ERRAND_ITEM[lineage] : '灵芝草';

  return {
    clanId,
    slotIndex,
    anchorLoc: anchor.loc,
    anchorLocName: LOCATIONS[anchor.loc]?.name ?? anchor.loc,
    surname,
    name,
    lineage,
    lineageLabel: CLAN_LINEAGE_LABELS[lineage],
    stance,
    stanceLabel: CLAN_STANCE_LABELS[stance],
    minRealm: anchor.minRealm,
    senseThreshold: anchor.senseThreshold,
    patriarchName,
    elderName,
    creed,
    secretIntro,
    heirloomArt,
    alliedSectId: anchor.alliedSectId,
    alliedSectName: SECTS[anchor.alliedSectId]?.name ?? anchor.alliedSectId,
    rivalSectId: anchor.rivalSectId,
    rivalSectName: SECTS[anchor.rivalSectId]?.name ?? anchor.rivalSectId,
    errandItem,
    revealedGlobally: false,
    source: 'rule',
    createdTick: Math.max(0, Math.trunc(tick))
  };
}

export interface ValidatedHiddenClanCopy {
  name: string;
  creed: string;
  secretIntro: string;
  patriarchName: string;
  elderName: string;
  heirloomArt: string;
}

/** 严格校验大模型产出的隐世家族深化文案（接入共享题材风格闸门 + 全局防重名）。 */
export function validateHiddenClanCopy(
  raw: unknown,
  surname: string,
  takenClanNames?: ReadonlySet<string>,
  takenNpcNames?: ReadonlySet<string>
): ValidatedHiddenClanCopy | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  if (Object.keys(o).sort().join(',') !== 'creed,elderName,heirloomArt,name,patriarchName,secretIntro') return null;
  const name = typeof o.name === 'string' ? stripTextWrappers(o.name) : '';
  const creed = typeof o.creed === 'string' ? stripTextWrappers(o.creed) : '';
  const secretIntro = typeof o.secretIntro === 'string' ? stripTextWrappers(o.secretIntro) : '';
  const patriarchName = typeof o.patriarchName === 'string' ? stripTextWrappers(o.patriarchName) : '';
  const elderName = typeof o.elderName === 'string' ? stripTextWrappers(o.elderName) : '';
  const heirloomArt = typeof o.heirloomArt === 'string' ? stripTextWrappers(o.heirloomArt) : '';
  const { nameRules } = activeWorldStyle().guards;

  if (!nameRules.sectNameRe.test(name) || !name.includes(surname)) return null;
  if (STATIC_SECT_NAMES.has(name) || takenClanNames?.has(name)) return null;
  if (!nameRules.npcNameRe.test(patriarchName) || !patriarchName.startsWith(surname)) return null;
  if (!nameRules.npcNameRe.test(elderName) || !elderName.startsWith(surname) || elderName === patriarchName) return null;
  if (STATIC_NPC_NAMES.has(patriarchName) || STATIC_NPC_NAMES.has(elderName)) return null;
  if (takenNpcNames?.has(patriarchName) || takenNpcNames?.has(elderName)) return null;
  if (!nameRules.artNameRe.test(heirloomArt)) return null;
  if (creed.length < 6 || creed.length > 44) return null;
  if (secretIntro.length < 20 || secretIntro.length > 120) return null;

  for (const s of [name, creed, secretIntro, patriarchName, elderName, heirloomArt]) {
    if (!isCleanWorldFlavorText(s, { claimScope: 'sect' })) return null;
  }
  return { name, creed, secretIntro, patriarchName, elderName, heirloomArt };
}
