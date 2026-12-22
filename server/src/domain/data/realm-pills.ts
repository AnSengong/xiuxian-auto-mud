import type { ItemDef } from '../types.ts';
import type { ItemGrade } from './item-grades.ts';
export type RealmPillKind = 'breakthrough' | 'protect' | 'insight' | 'clear' | 'cultivation';
export interface RealmPillEffect { kind: RealmPillKind; value: number; uses: number; minRealm: number }
const grades: ItemGrade[] = ['mortal', 'low', 'mid'];
const prefixes = ['', '下品', '中品'];
const specs = [
  ['breakthrough', '破境丹', [.10, .15, .20], [12, 30, 60], [1, 1, 1], '正式冲关时服用，提高本次把握。'],
  ['protect', '护脉丹', [.15, .25, .38], [8, 20, 40], [1, 1, 1], '正式冲关时服用，失手时少散一些修为。'],
  ['insight', '明悟丹', [5, 10, 15], [10, 25, 50], [1, 1, 1], '服用后补足感悟，感悟已满时不消耗。'],
  ['clear', '清心丹', [0, 0, 0], [8, 20, 40], [1, 2, 3], '清除心魔，并保护后续冲关不生新心魔。'],
  ['cultivation', '聚灵丹', [.10, .15, .20], [8, 20, 40], [3, 6, 9], '接下来几遍有效周天更易积累修为。']
] as const;
export const REALM_PILLS: Record<string, ItemDef> = Object.fromEntries(specs.flatMap(([kind, name, values, prices, uses, desc]) =>
  grades.map((grade, i) => [prefixes[i] + name, { key: `realm_${kind}_${grade}`, grade, type: 'use',
    price: prices[i]!, desc, realmPill: { kind, value: values[i]!, uses: uses[i]!, minRealm: i === 0 ? 1 : i === 1 ? 4 : 9 } }])));
export const realmPill = (name: string): ItemDef | undefined => Object.hasOwn(REALM_PILLS, name) ? REALM_PILLS[name] : undefined;
/** Mid-grade prices are valuation only: these items have no Chapter 2 retail source. */
export const CH2_PILL_GOODS = Object.freeze(Object.keys(REALM_PILLS).filter(name => REALM_PILLS[name]!.grade !== 'mid'));
