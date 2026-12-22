import { RED_EDGE_FIX_ENABLED } from '../../shared/config.ts';
/**
 * C2-25c 第二章野外掉落的新材料（D-292）。价格为**候选**（下品灵石整数，D-270），按敌人等级大致递增；
 * 未开放对应玩法时沿用出售（卖价认买家 item-slots.sellPriceTo：灵性材料只有云集坊市收购商收，按标价 40% —— C2-22b / D-300；
 * 其余仍是全局 sellPriceOf）。E67在默认关闭的红边开关下，将本表四种forge材料接入强化，描述同步显示用途。
 */
import type { ItemDef } from '../types.ts';
import { CH3_FOUNDATION_MATERIAL_USE } from './ch3-foundation-region.ts';
import { CH3_GOLDEN_MATERIAL_USE } from './ch3-golden-region.ts';

const M = (key: string, price: number, desc: string): ItemDef => ({ key, type: 'mat', price, desc });

/**
 * ★ D-295：用途分类（暂定，方便后续接玩法时按类取用 —— 炼器读 forge、丹房读 alchemy、坊市收购读 spirit、剧情读 clue）。
 * 用途由各业务读口及开关决定；接入某个玩法不改掉落表。
 */
export type MaterialUse = 'forge' | 'alchemy' | 'spirit' | 'clue';
export const CH2_MATERIAL_USE: Readonly<Record<string, MaterialUse>> = {
  '封材碎屑': 'clue', '灵性材料收据': 'clue',
  '妖刺': 'forge', '残剑': 'forge', '老鳖甲': 'forge', '兕角': 'forge',
  '熊胆': 'alchemy', '下品妖丹': 'alchemy',
  '泽灵苔': 'spirit', '磷火珠': 'spirit',
  /* ★ CH3-G2-FOUNDATION-REGIONS-01：筑基档材料 */
  ...CH3_FOUNDATION_MATERIAL_USE,
  ...CH3_GOLDEN_MATERIAL_USE
};

export const CH2_MATERIALS: Record<string, ItemDef> = {
  '封材碎屑': M('封材碎屑', 0, '泛着微光的细砂，像是从加固封印用的「镇灵砂」里漏出来的。坊市的人见了会多看你两眼。'),
  '灵性材料收据': M('灵性材料收据', 0, '一张收货的单子，抬头没写名号，只盖着一个模糊的印。上面记的全是灵性材料。'),
  '妖刺': M('妖刺', 18, '刺猬妖身上拔下来的硬刺，尖端发乌。器房说能用来淬兵器的刃口。'),
  '残剑': M('残剑', 30, '断了半截的剑，剑身上刻着一个认不出的字。'),
  '泽灵苔': M('泽灵苔', 24, '黑水泽里长的青苔，吸了灵气，摸上去是温的。坊市收灵性材料的人会要。'),
  '磷火珠': M('磷火珠', 28, '鬼火散了以后留下的一粒小珠，夜里会自己发光。'),
  '老鳖甲': M('老鳖甲', 60, '泽底老鳖的背甲，厚得刀砍不进。'),
  '熊胆': M('熊胆', 40, '岩熊的胆，晒干了是上好的丹材。'),
  '下品妖丹': M('下品妖丹', 80, '妖物体内结成的丹，里面封着一股野性的灵力。'),
  '兕角': M('兕角', 120, '独角岭兕的角，一角能顶穿石壁。')
};

if (RED_EDGE_FIX_ENABLED) for (const [name, def] of Object.entries(CH2_MATERIALS)) {
  if (CH2_MATERIAL_USE[name] === 'forge') def.desc += ' 强化时每件抵1份炼器材料，先用普通材料，再按材料标价从低到高折算。';
}
