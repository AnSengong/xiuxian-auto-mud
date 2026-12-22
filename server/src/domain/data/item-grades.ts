/**
 * C2-15：物品品阶是静态条目的属性，不是背包中某一件物品的随机属性。
 * 旧条目没有 grade 时按凡品解释；不根据名称、价格或功法品阶猜测。
 * 本文件只提供品阶与展示口径，不提供倍率，也不新增装备/丹药数值。
 */
import type { ItemDef } from '../types.ts';
import { ITEMS } from '../world-data.ts';

export const ITEM_GRADES = ['mortal', 'low', 'mid'] as const;
export type ItemGrade = (typeof ITEM_GRADES)[number];

/** 中文名由服务端统一输出，客户端不再建立另一份映射。 */
export const ITEM_GRADE_NAMES: Readonly<Record<ItemGrade, string>> = {
  mortal: '凡品',
  low: '下品',
  mid: '中品'
};

/** 静态定义缺省/异常品阶回退凡品，不改写源条目或存档。 */
export function gradeOfDef(def: ItemDef): ItemGrade {
  return (ITEM_GRADES as readonly unknown[]).includes(def.grade) ? def.grade! : 'mortal';
}

/** 未登记物品不伪装成真实凡品；旧的已登记物品仍能正常显示。 */
export function gradeOfItem(name: string): ItemGrade | null {
  if (!Object.hasOwn(ITEMS, name)) return null;
  return gradeOfDef(ITEMS[name]!);
}

export function itemGradeView(name: string): { grade: ItemGrade; gradeName: string } | null {
  const grade = gradeOfItem(name);
  return grade === null ? null : { grade, gradeName: ITEM_GRADE_NAMES[grade] };
}
