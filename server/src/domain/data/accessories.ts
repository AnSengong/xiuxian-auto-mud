import type { ItemDef } from '../types.ts';

/** C2-16: independent accessory slot; defense only, no treasure activation or enhancement. */
export const ACCESSORIES: Record<string, ItemDef> = {
  '青玉佩': { key: '青玉佩', type: 'mat', slot: 'accessory', def: 1, price: 40,
    desc: '凡品青玉佩。佩在饰品槽时防御+1；本宗器房可用80贡献兑换。与兵器、护具分别装备。' },
  '青玉佩·下品': { key: '青玉佩·下品', grade: 'low', type: 'mat', slot: 'accessory', def: 2, price: 60,
    desc: '下品青玉佩。佩在饰品槽时防御+2；炼气四层且外门后，在本宗器房用120贡献兑换。与兵器、护具分别装备。' }
};
export const ACCESSORY_EXCHANGE = Object.fromEntries(Object.entries(ACCESSORIES).map(([name, item]) =>
  [name, { cost: item.price! * 2, minRealm: item.grade === 'low' ? 4 : 1, outer: item.grade === 'low' }]));

/** Read only the equipped accessory, never the backpack or enhancement flags. */
export function accessoryDefOf(name: string | null | undefined): number {
  return name && Object.hasOwn(ACCESSORIES, name) ? ACCESSORIES[name]!.def ?? 0 : 0;
}
