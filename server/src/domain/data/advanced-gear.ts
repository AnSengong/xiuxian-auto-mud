/**
 * ★ C2-98：各境界装备与高阶典籍（第一批）。
 *
 * 三条线，共用同一套物品定义：
 *   · 宗门器房：贡献 + 常用材料（`ADVANCED_EXCHANGE`）；
 *   · 秘境守境台：灵石 + 该秘境材料（`REALM_EXCHANGES`）；
 *   · 装备本身带 `realmReq`，低境界拿到也穿不上（`actions/equip` 校验）。
 *
 * 品阶仍只用三档（凡 / 下 / 中）：金丹装备也用「中品」，境界由 `realmReq` 表达，
 * 不扩展 `ITEM_GRADES`（C2-15 的闭集有定向断言，不为内容扩表破坏契约）。
 * 所有价格为候选；兑换品 `price: 0`，不能零售、卖价也为 0。
 */
import type { ItemDef, StageReq } from '../types.ts';
import { armorOf } from './armor.ts';

export interface AdvancedExchangeRow {
  readonly cost: number;
  readonly materials: readonly (readonly [string, number])[];
  readonly realmReq: StageReq;
}

export const ADVANCED_GEAR: Record<string, ItemDef> = {
  /* ---------------- 炼气 · 下品 / 凡品 ---------------- */
  聚灵珠: {
    key: '聚灵珠', grade: 'low', type: 'mat', slot: 'treasure', mpBonus: 15, price: 0,
    battle: 'treasure_spirit_orb', realmReq: { realm: 'qi', layer: 4 },
    desc: '炼气修士随身的小珠，里头蓄着一缕灵气。佩为法宝：灵力上限 +15；交手时可催动护盾并回灵。'
  },
  /* ---------------- 筑基 · 中品 ---------------- */
  玄铁法剑: {
    key: '玄铁法剑', grade: 'mid', type: 'weapon', slot: 'weapon', atk: 14, price: 0,
    realmReq: { realm: 'foundation', layer: 1 },
    desc: '玄铁掺了灵砂重炼，剑身乌沉。装备后攻伐 +14；筑基之后才压得住它的重量。'
  },
  云纹法袍: {
    key: '云纹法袍', grade: 'mid', type: 'mat', slot: 'armor',
    def: armorOf('云纹法袍')!.def, res: armorOf('云纹法袍')!.res ?? 0, price: armorOf('云纹法袍')!.price,
    realmReq: { realm: 'foundation', layer: 1 },
    desc: '袍面织着云纹，针脚里藏了避法符线。装备后防御 +4、法抗 +2；与护具同槽。'
  },
  碧玉环: {
    key: '碧玉环', grade: 'mid', type: 'mat', slot: 'accessory', def: 5, price: 0,
    realmReq: { realm: 'foundation', layer: 1 },
    desc: '一环碧玉，扣在腕上微凉。佩在饰品槽：防御 +5；饰品不参与强化。'
  },
  玄水珠: {
    key: '玄水珠', grade: 'mid', type: 'mat', slot: 'treasure', mpBonus: 30, price: 0,
    battle: 'treasure_water_orb', realmReq: { realm: 'foundation', layer: 1 },
    desc: '珠内像有一小片深水。佩为法宝：灵力上限 +30；交手时可凝水幕并洗去一个削弱。'
  },
  /* ---------------- 金丹 · 中品（境界由 realmReq 表达） ---------------- */
  赤霄法剑: {
    key: '赤霄法剑', grade: 'mid', type: 'weapon', slot: 'weapon', atk: 30, price: 0,
    realmReq: { realm: 'golden', layer: 1 },
    desc: '剑脊一线赤光，出鞘时有极轻的雷音。装备后攻伐 +30；金丹之后才驭得动。'
  },
  紫金法袍: {
    key: '紫金法袍', grade: 'mid', type: 'mat', slot: 'armor',
    def: armorOf('紫金法袍')!.def, res: armorOf('紫金法袍')!.res ?? 0, price: armorOf('紫金法袍')!.price,
    realmReq: { realm: 'golden', layer: 1 },
    desc: '紫金线织就的法袍，水火不侵。装备后防御 +7、法抗 +4；与护具同槽。'
  },
  赤玉环: {
    key: '赤玉环', grade: 'mid', type: 'mat', slot: 'accessory', def: 10, price: 0,
    realmReq: { realm: 'golden', layer: 1 },
    desc: '赤玉温润，贴身戴着会慢慢发热。佩在饰品槽：防御 +10；饰品不参与强化。'
  },
  乾元珠: {
    key: '乾元珠', grade: 'mid', type: 'mat', slot: 'treasure', mpBonus: 60, price: 0,
    battle: 'treasure_primordial', realmReq: { realm: 'golden', layer: 1 },
    desc: '珠色浑黄，像一颗缩小的天地。佩为法宝：灵力上限 +60；交手时可撑起厚盾并提振攻伐。'
  }
};

/** 宗门器房：高阶装备与典籍（贡献 + 材料）。 */
export const ADVANCED_EXCHANGE: Readonly<Record<string, AdvancedExchangeRow>> = {
  /* 典籍 —— 功法 */
  '《赤炎心诀》': { cost: 150, materials: [['蛇胆', 3]], realmReq: { realm: 'qi', layer: 4 } },
  '《青木长生功》': { cost: 150, materials: [['灵芝草', 3]], realmReq: { realm: 'qi', layer: 4 } },
  '《玄水养灵经》': { cost: 150, materials: [['泽灵苔', 2]], realmReq: { realm: 'qi', layer: 4 } },
  '《庚金淬锋诀》': { cost: 150, materials: [['玄铁矿', 3]], realmReq: { realm: 'qi', layer: 4 } },
  '《厚土载物功》': { cost: 150, materials: [['兽骨', 3]], realmReq: { realm: 'qi', layer: 4 } },
  /* 典籍 —— 法术 */
  '《烈焰枪诀》': { cost: 100, materials: [['兽皮', 2]], realmReq: { realm: 'qi', layer: 3 } },
  '《水幕术诀》': { cost: 100, materials: [['蛇胆', 2]], realmReq: { realm: 'qi', layer: 3 } },
  '《金锋术诀》': { cost: 100, materials: [['玄铁矿', 2]], realmReq: { realm: 'qi', layer: 3 } },
  '《混元弹诀》': { cost: 100, materials: [['兽骨', 2]], realmReq: { realm: 'qi', layer: 3 } },
  /* 装备 */
  聚灵珠: { cost: 120, materials: [['青芝', 1]], realmReq: { realm: 'qi', layer: 4 } },
  玄铁法剑: { cost: 300, materials: [['遗墟灵铁', 2]], realmReq: { realm: 'foundation', layer: 1 } },
  云纹法袍: { cost: 280, materials: [['碑灵砂', 2]], realmReq: { realm: 'foundation', layer: 1 } },
  碧玉环: { cost: 240, materials: [['旧船铜', 2]], realmReq: { realm: 'foundation', layer: 1 } },
  玄水珠: { cost: 320, materials: [['灵脉蛟髓', 1]], realmReq: { realm: 'foundation', layer: 1 } },
  赤霄法剑: { cost: 600, materials: [['蛟脊骨', 2]], realmReq: { realm: 'golden', layer: 1 } },
  紫金法袍: { cost: 560, materials: [['地脉乳', 2]], realmReq: { realm: 'golden', layer: 1 } },
  赤玉环: { cost: 480, materials: [['雷音石', 2]], realmReq: { realm: 'golden', layer: 1 } },
  乾元珠: { cost: 650, materials: [['天门石屑', 1]], realmReq: { realm: 'golden', layer: 1 } }
};

export interface RealmExchangeRow {
  /** 物品名（必须已登记在 ITEMS） */
  readonly item: string;
  readonly stones: number;
  readonly materials: readonly (readonly [string, number])[];
  readonly realmReq: StageReq;
}

/** 秘境守境台：按秘境 key 分组；灵石 + 该秘境材料。 */
export const REALM_EXCHANGES: Readonly<Record<string, readonly RealmExchangeRow[]>> = {
  yaogu: [
    { item: '《缠藤术诀》', stones: 60, materials: [['雾隐草', 2], ['青芝', 1]], realmReq: { realm: 'qi', layer: 3 } },
    { item: '《水幕术诀》', stones: 60, materials: [['雾隐草', 3]], realmReq: { realm: 'qi', layer: 3 } },
    { item: '聚灵珠', stones: 80, materials: [['青芝', 2]], realmReq: { realm: 'qi', layer: 4 } }
  ],
  kuangkeng: [
    { item: '《金锋术诀》', stones: 60, materials: [['灵矿砂', 3]], realmReq: { realm: 'qi', layer: 3 } },
    { item: '《土墙术诀》', stones: 60, materials: [['灵矿砂', 2], ['兽骨', 2]], realmReq: { realm: 'qi', layer: 3 } },
    { item: '玄铁法剑', stones: 120, materials: [['灵矿砂', 4], ['石傀灵核', 1]], realmReq: { realm: 'foundation', layer: 1 } }
  ],
  shouxue: [
    { item: '《赤炎心诀》', stones: 120, materials: [['妖兽精血', 2], ['兽骨', 2]], realmReq: { realm: 'qi', layer: 4 } },
    { item: '《厚土载物功》', stones: 120, materials: [['妖兽精血', 2], ['兽皮', 3]], realmReq: { realm: 'qi', layer: 4 } },
    { item: '云纹法袍', stones: 160, materials: [['妖兽精血', 2], ['狻猊鬃', 1]], realmReq: { realm: 'foundation', layer: 1 } }
  ],
  fengyin: [
    { item: '《寒渊凝息法》', stones: 160, materials: [['镇灵砂', 3], ['妖魄残片', 1]], realmReq: { realm: 'foundation', layer: 1 } },
    { item: '《混元一气诀》', stones: 140, materials: [['镇灵砂', 2], ['封材碎屑', 3]], realmReq: { realm: 'qi', layer: 4 } },
    { item: '《冰针术诀》', stones: 120, materials: [['镇灵砂', 3]], realmReq: { realm: 'foundation', layer: 1 } },
    { item: '乾元珠', stones: 240, materials: [['妖魄残片', 2], ['天门石屑', 1]], realmReq: { realm: 'golden', layer: 1 } }
  ]
};
