/**
 * ★ C2-98：灵根向功法 / 法术（第一批）。
 *
 * 与 `sect-lessons.ts` 的基础课程分开：
 *   · 基础课程仍走「传功堂缴费 → 讲义 → 静修」的老路，不改一动；
 *   · 本表是**高阶典籍**：书从宗门器房（贡献）或秘境守境台（材料）换，
 *     拿到书后仍走原 `learn` 动作参悟 —— 不新增第二条学习入口。
 *
 * 灵根限制写在 `element` 上（混元留空 = 不限），判据在 `data/gongfa.artAccessRefusal`：
 *   · 本系 + 五行相生的两邻系可学（火灵根：火、木、土；水灵根：水、金、木）；
 *   · 双 / 三灵根按所含元素展开；杂 / 伪灵根全系可学；
 *   · 其余灵根不可学（失败不消耗书）。
 * 法术的五行同时参与 `battle/elements` 的同灵根亲和，**不做相生相克**。
 *
 * 数值为候选（与 C2-96 / C2-98 同批），定稿只改这张表。
 */
import type { GongfaDef } from './gongfa.ts';
import type { ItemDef } from '../types.ts';

/** 灵根集合：对应单灵根、含该属性的双/三灵根、以及杂 / 伪灵根。 */
const FIRE_ROOTS = ['fire', 'wood_fire', 'trio_wfe', 'mixed', 'crippled'] as const;
const WOOD_ROOTS = ['wood', 'wood_fire', 'water_wood', 'trio_wfe', 'mixed', 'crippled'] as const;
const WATER_ROOTS = ['water', 'ice', 'water_metal', 'water_wood', 'trio_mwe', 'mixed', 'crippled'] as const;
const METAL_ROOTS = ['metal', 'water_metal', 'earth_metal', 'trio_mwe', 'mixed', 'crippled'] as const;
const EARTH_ROOTS = ['earth', 'earth_metal', 'trio_mwe', 'trio_wfe', 'mixed', 'crippled'] as const;
const ICE_ROOTS = ['ice', 'water', 'water_metal', 'water_wood', 'mixed', 'crippled'] as const;

export const ADVANCED_GONGFA: Record<string, GongfaDef> = {
  /* ---------------- 功法 ---------------- */
  art_flame_heart: {
    key: 'art_flame_heart', name: '赤炎心诀', grade: '中品',
    desc: '以心火引气，行周天时如炉火鼓风。修炼极快，气血底子却薄；习成后气血上限只增六、攻伐增二，得「焚脉」一式。',
    cult: 1.45, hp: 6, atk: 2, element: 'fire', roots: FIRE_ROOTS, realmReq: { realm: 'qi', layer: 4 },
    unlocks: ['art_flame_burst'], source: 'manual', book: '《赤炎心诀》'
  },
  art_wood_longevity: {
    key: 'art_wood_longevity', name: '青木长生功', grade: '中品',
    desc: '气随木性，向四肢百骸慢慢铺开。进境不算快，生机却厚。习成后气血上限增二十，得「回春」一式。',
    cult: 1.30, hp: 20, element: 'wood', roots: WOOD_ROOTS, realmReq: { realm: 'qi', layer: 4 },
    unlocks: ['art_wood_mend'], source: 'manual', book: '《青木长生功》'
  },
  art_water_vein: {
    key: 'art_water_vein', name: '玄水养灵经', grade: '中品',
    desc: '引水气入经，灵力比同辈绵长。习成后灵力上限增二十，更容易从缠斗中抽身，得「引流」一式。',
    cult: 1.28, mp: 20, flee: 0.03, element: 'water', roots: WATER_ROOTS, realmReq: { realm: 'qi', layer: 4 },
    unlocks: ['art_water_flow'], source: 'manual', book: '《玄水养灵经》'
  },
  art_metal_edge: {
    key: 'art_metal_edge', name: '庚金淬锋诀', grade: '中品',
    desc: '把气炼成一线，凝在锋刃上。习成后攻伐增四，得「破锋」一式。',
    cult: 1.28, atk: 4, element: 'metal', roots: METAL_ROOTS, realmReq: { realm: 'qi', layer: 4 },
    unlocks: ['art_metal_break'], source: 'manual', book: '《庚金淬锋诀》'
  },
  art_earth_root: {
    key: 'art_earth_root', name: '厚土载物功', grade: '中品',
    desc: '气沉丹田，像土一样压实。习成后气血上限增三十，得「土障」一式。',
    cult: 1.22, hp: 30, element: 'earth', roots: EARTH_ROOTS, realmReq: { realm: 'qi', layer: 4 },
    unlocks: ['art_earth_guard'], source: 'manual', book: '《厚土载物功》'
  },
  art_ice_vein: {
    key: 'art_ice_vein', name: '寒渊凝息法', grade: '中品',
    desc: '水中生寒，气息一出口便结霜。筑基之后才压得住这股寒气。习成后灵力上限增十五，得「凝霜」一式。',
    cult: 1.50, mp: 15, element: 'water', roots: ICE_ROOTS, realmReq: { realm: 'foundation', layer: 1 },
    unlocks: ['art_ice_lock'], source: 'manual', book: '《寒渊凝息法》'
  },
  art_mixed_origin: {
    key: 'art_mixed_origin', name: '混元一气诀', grade: '中品',
    desc: '不挑属性，把杂在经脉里的几股气勉强拧成一股。杂灵根与伪灵根练它，反而不容易走岔。习成后气血、灵力各增十，得「调和」一式。',
    cult: 1.30, hp: 10, mp: 10, realmReq: { realm: 'qi', layer: 4 },
    unlocks: ['art_mixed_balance'], source: 'manual', book: '《混元一气诀》'
  },

  /* ---------------- 法术（spell: true，不能设主修） ---------------- */
  spell_flame_lance: {
    key: 'spell_flame_lance', name: '烈焰枪', grade: '中品',
    desc: '把火气束成一支枪，脱手便贯出去。伤害随法力，只被法抗化去；中者灼烧两回合。不能设为主修。',
    cult: 1, spell: true, element: 'fire', roots: FIRE_ROOTS, realmReq: { realm: 'qi', layer: 3 },
    unlocks: ['spell_flame_lance'], source: 'manual', book: '《烈焰枪诀》'
  },
  spell_vine_bind: {
    key: 'spell_vine_bind', name: '缠藤术', grade: '中品',
    desc: '木气从地缝里抽条，缠住对手的脚。伤害不高，却有机会定住一回合。不能设为主修。',
    cult: 1, spell: true, element: 'wood', roots: WOOD_ROOTS, realmReq: { realm: 'qi', layer: 3 },
    unlocks: ['spell_vine_bind'], source: 'manual', book: '《缠藤术诀》'
  },
  spell_water_shield: {
    key: 'spell_water_shield', name: '水幕术', grade: '中品',
    desc: '引水成幕，绕身一周。护盾随法力与气血上限增长，并洗去身上的削弱。不能设为主修。',
    cult: 1, spell: true, element: 'water', roots: WATER_ROOTS, realmReq: { realm: 'qi', layer: 3 },
    unlocks: ['spell_water_shield'], source: 'manual', book: '《水幕术诀》'
  },
  spell_metal_pierce: {
    key: 'spell_metal_pierce', name: '金锋术', grade: '中品',
    desc: '金气凝成细锋，专破护体法术。伤害随法力，只被法抗化去，护具挡不住。不能设为主修。',
    cult: 1, spell: true, element: 'metal', roots: METAL_ROOTS, realmReq: { realm: 'qi', layer: 3 },
    unlocks: ['spell_metal_pierce'], source: 'manual', book: '《金锋术诀》'
  },
  spell_earth_wall: {
    key: 'spell_earth_wall', name: '土墙术', grade: '中品',
    desc: '地气升起，在身前垒成一道矮墙。护盾较厚，能替人挡下几记重击。不能设为主修。',
    cult: 1, spell: true, element: 'earth', roots: EARTH_ROOTS, realmReq: { realm: 'qi', layer: 3 },
    unlocks: ['spell_earth_wall'], source: 'manual', book: '《土墙术诀》'
  },
  spell_ice_needle: {
    key: 'spell_ice_needle', name: '冰针术', grade: '中品',
    desc: '寒气凝成一根细针，无声无息。伤害随法力，中者有几率被冻住一回合。筑基之后才炼得稳。不能设为主修。',
    cult: 1, spell: true, element: 'water', roots: ICE_ROOTS, realmReq: { realm: 'foundation', layer: 1 },
    unlocks: ['spell_ice_needle'], source: 'manual', book: '《冰针术诀》'
  },
  spell_chaos_bolt: {
    key: 'spell_chaos_bolt', name: '混元弹', grade: '中品',
    desc: '把几股杂气揉成一团打出去。不挑灵根，威力也最平。不能设为主修。',
    cult: 1, spell: true, realmReq: { realm: 'qi', layer: 3 },
    unlocks: ['spell_chaos_bolt'], source: 'manual', book: '《混元弹诀》'
  }
};

/** 高阶典籍（作为背包物品，`learn` 时按 `book` 判定资格；不可出售）。 */
export const ADVANCED_BOOK_ITEMS: Record<string, ItemDef> = Object.fromEntries(
  Object.values(ADVANCED_GONGFA).map((def) => [def.book!, {
    key: def.book!, type: 'mat' as const, price: 0,
    desc: '本宗器房或秘境守境台才能换到的' + def.grade + '典籍；带到静修处参悟，不可出售。'
  }])
);
