/**
 * C2-93 第二章首批战斗物品（D-282 / D-286）：符箓、法宝、法衣。
 *
 * 数值全是**候选**（以下品灵石整数计，D-270），最终随 C2-96 战斗平衡 + C2-10 境界表一起定稿（D-282 第 8 条）。
 * 每件物品在战斗里"能做什么"由 `battle` 指向 `battle/content.ts` 的一条能力；被动属性走 ItemDef 的 atk / res / mp 字段。
 *
 * 获取（配置即可，不写规则代码）：全部在本宗器房按贡献兑换（与 C2-16 饰品同一条按职责查人的路，铁律 9）。
 * 不放镇上零售：第一章只开放普攻 / 防御 / 逃跑 / 疗伤丹 / 自动（D-282），入宗后才拿得到。
 */
import type { ItemDef } from '../types.ts';
import { armorOf } from './armor.ts';
import { REALM_TOKEN } from './secret-realms.ts';

export const TALISMANS: Record<string, ItemDef> = {
  '护身符': { key: '护身符', type: 'mat', price: 25, battle: 'charm_guard',
    desc: '黄纸朱砂，折成三角。交手时捏碎，身周凝出一层护盾（土）。只在交手中能用。' },
  '火符': { key: '火符', type: 'mat', price: 20, battle: 'charm_fire',
    desc: '符脚画着火纹。交手时打出，一团火直扑对手，不看攻防（火）。只在交手中能用。' },
  '定身符': { key: '定身符', type: 'mat', price: 40, battle: 'charm_bind',
    desc: '画得极细的一张符。贴中了，对手下一回合动弹不得；刚挣脱的不会马上再被定住（木）。只在交手中能用。' }
};

export const TREASURES: Record<string, ItemDef> = {
  '青玉珠': { key: '青玉珠', type: 'mat', slot: 'treasure', mpBonus: 10, price: 60, battle: 'treasure_jade_bead',
    desc: '一颗温润的青玉珠，蓄着一缕灵力。佩为法宝：交手时多 10 点灵力可用；催动可凝出护盾（水）。' },
  '铜铃': { key: '铜铃', type: 'mat', slot: 'treasure', atk: 1, price: 75, battle: 'treasure_bronze_bell',
    desc: '铃舌是一截兽骨。佩为法宝：攻伐 +1；催动摇响可震散身上一个削弱，并提振两回合攻伐（金）。' }
};

export const ROBES: Record<string, ItemDef> = {
  /* 防御 / 法抗 / 估值只有一个来源：护具表 data/armor.ts（T-029 守卫） */
  '素纹法衣': { key: '素纹法衣', type: 'mat', slot: 'armor', def: armorOf('素纹法衣')!.def, res: armorOf('素纹法衣')!.res ?? 0, price: armorOf('素纹法衣')!.price,
    desc: '织进了避法的暗纹，挡不住刀，却能化去几分法术。穿在护具槽：法抗 +3，防御 0（与护具二选一）。' }
};

export const BATTLE_GEAR_ITEMS: Record<string, ItemDef> = { ...TALISMANS, ...TREASURES, ...ROBES };

/** 本宗器房按贡献兑换（候选：贡献 = 估值 × 2，与 C2-16 饰品同口径） */
export const GEAR_EXCHANGE: Readonly<Record<string, { cost: number; minRealm: number }>> = {
  '护身符': { cost: 50, minRealm: 1 },
  '火符': { cost: 40, minRealm: 1 },
  '定身符': { cost: 80, minRealm: 3 },
  '青玉珠': { cost: 120, minRealm: 2 },
  '铜铃': { cost: 150, minRealm: 4 },
  '素纹法衣': { cost: 100, minRealm: 2 },
  /* ★ C2-81 / D-M3P-01：入秘境的凭证，同一条器房按贡献兑换的路（配置即可，不写规则代码；候选价） */
  [REALM_TOKEN]: { cost: 30, minRealm: 1 }
};
