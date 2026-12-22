/** C2-14/18: fixed contribution prices, all valuations in lower-grade spirit stones. */
import { CH2_PILL_GOODS, REALM_PILLS } from './realm-pills.ts';
export const CONTRIB_SHOP: Readonly<Record<string, { cost: number; minRealm: number }>> = Object.freeze(
  Object.fromEntries(CH2_PILL_GOODS.map(name => [name, { cost: REALM_PILLS[name]!.price! * 2,
    minRealm: REALM_PILLS[name]!.realmPill!.minRealm }])));
/** M4 must register this real NPC; absence means no purchase/exchange. */
export const PILL_VENDOR = 'qianbanliang';
