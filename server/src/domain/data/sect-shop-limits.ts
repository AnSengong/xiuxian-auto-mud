/** C2-36a/b: AnSen 2026-10-07 approved these ten contribution pills, 3/SKU/3 Beijing real days.
 * Explicit allowlist: new pills, gear and spirit-stone retail never join by accident.
 * This data is inert until the existing Action Gateway is wired by the integration owner.
 */
export const SECT_SHOP_LIMIT_GOODS = Object.freeze({
  '破境丹': 'realm_breakthrough_mortal', '护脉丹': 'realm_protect_mortal',
  '明悟丹': 'realm_insight_mortal', '清心丹': 'realm_clear_mortal', '聚灵丹': 'realm_cultivation_mortal',
  '下品破境丹': 'realm_breakthrough_low', '下品护脉丹': 'realm_protect_low',
  '下品明悟丹': 'realm_insight_low', '下品清心丹': 'realm_clear_low', '下品聚灵丹': 'realm_cultivation_low'
} as const);
export interface SectShopLimitPolicy {
  readonly id: string;
  readonly revision: string;
  readonly realDays: 3;
  readonly maximumBySku: Readonly<Record<string, number>>;
}
/** Public activation uses the NEXT existing Beijing three-day calendar window.
 * Engineering release boundary fixed 2026-10-07; never derived from first purchase.
 */
export const SECT_SHOP_LIMIT_EFFECTIVE_WINDOW = 6912;
export const SECT_SHOP_LIMIT_EFFECTIVE_AT_MS = Date.parse('2026-10-09T16:00:00.000Z');
export const SECT_SHOP_LIMIT_EFFECTIVE_TEXT = '2026-10-10 00:00:00（北京时间）';
export const SECT_SHOP_LIMIT_POLICY: SectShopLimitPolicy = Object.freeze({
  id: 'contribution-realm-pills', revision: 'c2-36-approved-three-v1', realDays: 3,
  maximumBySku: Object.freeze(Object.fromEntries(Object.values(SECT_SHOP_LIMIT_GOODS).map(sku => [sku, 3])))
});
export function limitedPillSku(name: string): string | undefined {
  return Object.hasOwn(SECT_SHOP_LIMIT_GOODS, name)
    ? SECT_SHOP_LIMIT_GOODS[name as keyof typeof SECT_SHOP_LIMIT_GOODS] : undefined;
}
