import type { Player, EquipSlot } from './types.ts';
import { ITEMS } from './world-data.ts';
/** C2-17b: cumulative +1/+2/+3, shared by name, only the equipped weapon/armor. */
export function enhancementOf(p: Player, name: string): number {
  const levels = p.flags.chapter2?.enhance;
  const level = levels && Object.hasOwn(levels, name) ? levels[name] : 0;
  return Number.isInteger(level) && level! >= 1 && level! <= 3 ? level! : 0;
}
export function equippedEnhancementOf(p: Player, slot: EquipSlot): number {
  if (slot !== 'weapon' && slot !== 'armor') return 0;
  const name = p.equip?.[slot];
  return name && Object.hasOwn(ITEMS, name) && ITEMS[name]?.slot === slot ? enhancementOf(p, name) : 0;
}
