import type { ItemDef } from '../types.ts';
import { armorOf } from './armor.ts';
const robe = armorOf('青布道袍·下品')!;
export const SECT_EQUIPMENT: Record<string, ItemDef> = {
  '青纹法剑·下品': { key: '青纹法剑·下品', grade: 'low', type: 'weapon', slot: 'weapon', atk: 8, price: 135, desc: '下品法剑。装备后攻伐+8，可逐级强化；炼气四层且外门后，本宗器房以270贡献兑换。' },
  '青布道袍·下品': { key: '青布道袍·下品', grade: 'low', type: 'mat', slot: 'armor', def: robe.def, price: robe.price, desc: robe.desc + ' ' + robe.from + '。' }
};
export const EQUIPMENT_EXCHANGE = Object.fromEntries(Object.entries(SECT_EQUIPMENT).map(([name, def]) => [name, { cost: def.price! * 2, minRealm: 4, outer: true }]));
