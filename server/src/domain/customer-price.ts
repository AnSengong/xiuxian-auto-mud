/** E73: one server quote for display and purchase; selling/exchanges/auctions never use it. */
import { RED_EDGE_CUSTOMER_PRICE_ENABLED } from '../shared/config.ts';
import type { Player, WorldState } from './types.ts';
import { relationOf } from './relations.ts';
import { pillSectOf } from './data/shops.ts';

export interface CustomerQuote { readonly price: number; readonly quotedPrice?: number; readonly originalPrice?: number; readonly priceLabel?: string }
export function customerQuote(p: Player, npcId: string, basePrice: number, w?: WorldState): CustomerQuote {
  // Sect pill sales retain their rank/realm pricing. Other ordinary stone shops use their own keeper's relation.
  if (!RED_EDGE_CUSTOMER_PRICE_ENABLED) return { price: basePrice };
  if (pillSectOf(npcId) || !w?.npc[npcId]) return { price: basePrice, quotedPrice: basePrice };
  const score = relationOf(w.npc[npcId]!, p.id).score;
  const percent = score >= 8 ? 95 : score >= 4 ? 97 : 100;
  const price = Math.max(1, Math.ceil(basePrice * percent / 100));
  return percent === 100 ? { price, quotedPrice: price } : { price, quotedPrice: price, originalPrice: basePrice, priceLabel: `熟客价 ${price} 灵石（原价 ${basePrice}）` };
}
