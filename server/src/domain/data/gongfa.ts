/**
 * 功法 —— PRD §29：「玩家必须先获得功法才能修炼」。
 *
 * 本文件只做两件事：**功法表**（纯数据）与**资格判据**（纯函数）。不含 IO、不含动作。
 *
 * 为什么「资格」要单独抽出来当一个概念 ——
 * 因为 PRD 要求功法**只能经由事件或 NPC 获得**，客户端不得凭空学。
 * Action 是从客户端提交的，`learn` 的入参天然可伪造：
 *   客户端可以随便传一个功法 key 进来。
 * 所以判据不能是「你传了什么」，只能是「**服务端此前是否已经写下事实**」：
 *   口授（oral） → 需要 `p.flags.taught === true`（"他已获口授"）。
 *                  写入方有**两处，都在规则层**：李慕白第 4 次交谈（`actions/talk.ts`）
 *                  与奇遇里的庙中老人（`encounter.ts` 的 `teach` 效果，T-123 / D-151）。
 *   载本（manual）→ 需要持有对应的功法书（`book`）。
 * 客户端没有任何 Action 能直接设置 flags.taught —— 于是「伪造功法」这条路被堵死。
 *
 * 依赖方向：data/ 是叶子层（只依赖 types），任何 domain 模块都可以 import 它。
 */
import type { Player, StageReq } from '../types.ts';
import type { Element } from '../battle/types.ts';
import { affinityOfRoot } from '../battle/elements.ts';
import { foundationOf } from './foundation.ts';
import { advancedEffectsOf } from '../cultivation/stage-effects.ts';
import { goldenWeakMulOf } from '../cultivation/golden-weak.ts';
import { meetsStageRequirement, stageRequirementText } from '../cultivation/stage-access.ts';
import { SECT_GONGFA, SECT_SPELL_GONGFA } from './sect-lessons.ts';
import { ADVANCED_GONGFA } from './advanced-gongfa.ts';
import { DISABLED_CONTENT_SPELLS } from './content-spell-access.ts';

export interface GongfaDef {
  key: string;
  /** 中文名（界面展示） */
  name: string;
  /** 品阶（Alpha 只分下品） */
  grade: string;
  desc: string;
  /**
   * 修炼速度倍率。**乘在灵根倍率之上**（不是替换）。
   * 1 = 无加成；>1 = 更快；<1 = 更慢（留给走火入魔类功法）。
   */
  cult: number;
  /** 习成时**一次性**提升的气血上限 */
  hp?: number;
  /** 习成时**一次性**提升的内力上限 */
  mp?: number;
  /** Learned passive benefits; never reapplied when switching the main art. */
  atk?: number;
  flee?: number;
  /** ★ C2-93 / D-286：习成后可带进战斗的能力（battle/content.ts 的 id） */
  unlocks?: readonly string[];
  /** ★ C2-93：法术 —— 不能设主修、不进修炼倍率 */
  spell?: boolean;
  /**
   * 得授渠道 —— 决定 `granted()` 的判据：
   *   'oral'   口授：需 `flags.taught`（NPC 传功事件写入）
   *   'manual' 载本：需**持有对应的功法书**
   */
  source: 'oral' | 'manual';
  /**
   * ★ C2-98：功法主属性。判据按「本系 + 五行相生的两邻系」展开，
   *  不再要求灵根逐字匹配某个白名单 —— 见 `elementAllowedForRoot`。
   *  缺省 = 不限（混元类）。
   */
  element?: Element;
  /**
   * ★ C2-98：核心灵根（`ROOTS` 的 key），只用于展示与回退。
   *  有 `element` 时判据走相生，不再依赖这张白名单。
   */
  roots?: readonly string[];
  /** ★ C2-98：学习所需境界。缺省 = 不限。 */
  realmReq?: StageReq;
  /**
   * ★ **M7-04：载本功法的书**（`ITEMS` 的键）。只有 `source: 'manual'` 需要它。
   *
   * 判据是"背包里有没有这本书"（服务端事实），**不是**"客户端传了什么 key" ——
   * 所以伪造一个 `learn` 入参照样学不到（T-015 起就定下的口径）。
   */
  book?: string;
}

/**
 * 功法表。
 *
 * Alpha 只放**一部**：它就是 PRD §30 主线「最终获得第一部功法，完成凡人 → 炼气」
 * 的那一部。刻意先把「一部功法跑通全链路」做对，而不是先铺一堆数值 ——
 * 因为这一部分真正难的是**资格与门槛**，不是数量。
 */
export const GONGFA: Record<string, GongfaDef> = {
  ...SECT_GONGFA,
  ...SECT_SPELL_GONGFA,
  ...ADVANCED_GONGFA,
  yin_qi_jue: {
    key: 'yin_qi_jue',
    name: '引气诀',
    grade: '下品',
    desc: '最粗浅的入门吐纳法。不载于纸，只在人口中传 —— 所以只有亲口教，才算得授。',
    cult: 1.2,
    mp: 10,
    source: 'oral'
  },
  /*
   * ★ **M7-04：第二部功法（载本）**（规格 §3.5）。
   *
   * 与引气诀是**两条不同的门**：口授靠 `flags.taught`，载本靠**背包里的那本书**。
   * 数值上它比引气诀好一点（`cult 1.35` · 气血上限 +8），但**不是**越级战力：
   * 它是"同一条路的第二步"，不是新玩法。书只有一本（试炼台细搜 / 支线 SQ3）。
   */
  bao_yuan_jue: {
    key: 'bao_yuan_jue',
    name: '抱元诀',
    grade: '下品',
    desc: '半册手抄，前几页被人撕去了。剩下的话不多：把散的那口气抱回来。',
    cult: 1.35,
    hp: 8,
    source: 'manual',
    book: '《抱元诀》'
  }
};

/** 入门功法 key —— 主线「得功法」指的就是它 */
export const ENTRY_GONGFA = 'yin_qi_jue';

/** Explicit host preparation only. Importing content never registers it. */
export function registerGongfa(defs:readonly GongfaDef[]):void {
  for (const def of defs) if (Object.hasOwn(GONGFA,def.key) && JSON.stringify(GONGFA[def.key])!==JSON.stringify(def)) throw new Error('gongfa collision: '+def.key);
  for (const def of defs) GONGFA[def.key]=def;
}

export function learnedArtBenefits(p: Player): { atk: number; flee: number } {
  let atk = 0, flee = 0;
  for (const key of new Set(p.arts ?? [])) {
    const def = Object.hasOwn(GONGFA, key) ? GONGFA[key] : undefined;
    atk += def?.atk ?? 0; flee += def?.flee ?? 0;
  }
  return { atk, flee };
}

export function gongfaDef(key: string): GongfaDef | undefined {
  return Object.hasOwn(GONGFA, key) ? GONGFA[key] : undefined;
}

/** 五行相生：木生火、火生土、土生金、金生水、水生木。 */
const GENERATES: Readonly<Record<Element, Element>> = {
  wood: 'fire', fire: 'earth', earth: 'metal', metal: 'water', water: 'wood'
};
const GENERATED_BY: Readonly<Record<Element, Element>> = {
  fire: 'wood', earth: 'fire', metal: 'earth', water: 'metal', wood: 'water'
};

/**
 * ★ C2-98：灵根能不能修某个元素的功法。
 *
 * 口径：**本系 + 相生的两邻系**。
 *   · 火灵根：火、木（木生火）、土（火生土）；不能学水、金；
 *   · 水灵根：水、金（金生水）、木（水生木）；不能学火、土；
 *   · 冰灵根按水算（亲和 0.15），可学水、金、木；
 *   · 双 / 三灵根按所含元素各自展开；
 *   · 杂 / 伪灵根对所有元素有亲和 ⇒ 全系可学（广而不精，修炼倍率仍低）。
 *
 * 这不是相生相克：只决定「能不能学」，不改变战斗伤害。
 */
export function elementAllowedForRoot(root: string, element: Element): boolean {
  const aff = affinityOfRoot(root);
  return (aff[element] ?? 0) > 0
    || (aff[GENERATES[element]] ?? 0) > 0
    || (aff[GENERATED_BY[element]] ?? 0) > 0;
}

/** 这个灵根实际能修的元素（拒绝文案用；顺序固定，便于测试与展示）。 */
export function allowedElementsForRoot(root: string): Element[] {
  return (['wood', 'fire', 'earth', 'metal', 'water'] as const).filter((e) => elementAllowedForRoot(root, e));
}
const ELEMENT_NAMES: Readonly<Record<Element, string>> = {
  wood: '木', fire: '火', earth: '土', metal: '金', water: '水'
};

/**
 * ★ C2-98：灵根 / 境界资格 —— 只拦「学习」与「施展」，不改 `granted()` 的得授事实。
 * 已学会的旧档不因新表回滚而失效（`hasArt` 仍为真）；这里只决定新的一次参悟能不能落成。
 */
export function artAccessRefusal(p: Player, def: GongfaDef): string {
  const allowed = def.element
    ? elementAllowedForRoot(p.root, def.element)
    : !def.roots || def.roots.includes(p.root);
  if (!allowed) {
    const mine = allowedElementsForRoot(p.root).map((e) => ELEMENT_NAMES[e]).join('、');
    return '「' + def.name + '」与你灵根不合。你的灵根合修：' + (mine || '无') + '。';
  }
  if (def.realmReq && !meetsStageRequirement(p, def.realmReq)) {
    return '「' + def.name + '」须' + stageRequirementText(def.realmReq) + '以上才能参悟。';
  }
  return '';
}

/** 是否已学某部功法 */
export function hasArt(p: Player, key: string): boolean {
  return Array.isArray(p.arts) && p.arts.includes(key);
}

/** Only registered, already learned arts may be selected, including on save loading. */
export function parseMainArt(raw: unknown, arts: readonly string[]): string | undefined {
  return typeof raw === 'string' && gongfaDef(raw) && !gongfaDef(raw)!.spell && arts.includes(raw) ? raw : undefined;
}

/** Legacy fallback: highest learned cultivation multiplier; stable key order breaks ties. No mutation. */
export function mainArtOf(p: Player): GongfaDef | undefined {
  const arts = Array.isArray(p.arts) ? p.arts : [];
  const selected = parseMainArt(p.flags.mainArt, arts);
  if (selected) return gongfaDef(selected);
  return [...new Set(arts)].map(gongfaDef).filter((d): d is GongfaDef => !!d && !d.spell)
    .sort((a, b) => b.cult - a.cult || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))[0];
}

/** Freeze the legacy/default choice before learning another art; no rewards or attributes changed. */
export function ensureMainArt(p: Player): void {
  const art = mainArtOf(p);
  if (art) p.flags.mainArt = art.key;
  else delete p.flags.mainArt;
}

/** Cultivation takes only the main art's multiplier; no known art = 1. */
export function cultMult(p: Player): number {
  return mainArtOf(p)?.cult ?? 1;
}

/** Authoritative learned-art view. The browser neither chooses defaults nor calculates bonuses. */
export function artsViewOf(p: Player) {
  const main = mainArtOf(p)?.key;
  return [...new Set(p.arts ?? [])].map(key => {
    const d = gongfaDef(key);
    return { key, name: d?.name ?? key, grade: d?.grade ?? '?', cult: d?.cult ?? 1,
      desc: d?.desc ?? '（功法表里已无此条）', main: key === main,
      canSelectMain: !!d && !d.spell && key !== main,
      mainLabel: key === main ? '当前主修 · 修炼倍率 ×' + d!.cult : d?.spell ? '法术 · 交手时施展，不能设为主修' : d ? '可选主修 · 修炼倍率 ×' + d.cult : '功法已失传，不能设为主修' };
  });
}

/**
 * 是否**已得授**（具备学习资格）。
 * 注意这与「已学」是两回事：得授 = 可以学；已学 = 已经会了。
 */
export function granted(p: Player, def: GongfaDef): boolean {
  if (DISABLED_CONTENT_SPELLS.has(def.key) && !hasArt(p, def.key)) return false;
  if (def.source === 'oral') {
    return p.flags?.taught === true;
  }
  /*
   * ★ **M7-04：载本 —— 判据是「背包里有没有那本书」**（原先是恒 `false` 的占位分支）。
   *
   * 为什么读背包而不是读"客户端传了什么"：`Action` 的入参可伪造，
   * 而背包是**服务端事实** —— 于是"没书学不了"这件事在结构上成立（有定向断言）。
   *
   * ⚠️ 只读 `p.items`，**不 import `store.itemCount`**：`data/` 是叶子层，
   * 反向依赖 `store` 会成环（`store` → `world-data`）。一行 `some` 比一个环便宜得多。
   */
  if (!def.book) return false;
  return (p.items ?? []).some((it) => it.quest === undefined && it.name === def.book && it.n > 0);
}

/** 已得授但尚未习成的功法（learn 不带参数时取它） */
export function pendingArts(p: Player): GongfaDef[] {
  return Object.values(GONGFA).filter((d) => !hasArt(p, d.key) && granted(p, d));
}

/**
 * 一次打坐的修为收益 —— **纯函数**，把公式从动作里抽出来便于精确单测。
 *
 * 为什么值得抽：加成是否真的生效，用「跑一遍看看涨了多少」是很难断言的
 * （收益里混着随机 base 与灵根倍率）。抽成纯函数后，固定 base 即可精确比对
 * 「有功法的收益」与「无功法的收益」，加成不再是"看起来生效"。
 *
 * @param base      随机基础值（由调用方取）
 * @param rootCult  灵根修炼倍率（由调用方取，数据层不反向依赖 store）
 */
export function cultGainOf(p: Player, base: number, rootCult: number): number {
  const realmFactor = advancedEffectsOf(p)?.cultivationFactor ?? 1 + p.realm * 0.08;
  return Math.max(1, Math.round(base * rootCult * realmFactor * cultMult(p) * (1 + foundationOf(p).cultMul) * goldenWeakMulOf(p)));
}
