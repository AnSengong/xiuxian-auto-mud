/** E73: one server quote for display and purchase; selling/exchanges/auctions never use it. */
import { RED_EDGE_CUSTOMER_PRICE_ENABLED } from '../shared/config.ts';
import type { Player, WorldState } from './types.ts';
import { relationOf } from './relations.ts';
import { pillSectOf } from './data/shops.ts';
import { isLivingNpcPluginEnabled } from './living-npc/contracts.ts';
import { moodPriceOffsetPercent } from './living-npc/plugins/mood-and-goals.ts';

export interface CustomerQuote { readonly price: number; readonly quotedPrice?: number; readonly originalPrice?: number; readonly priceLabel?: string }
export function customerQuote(p: Player, npcId: string, basePrice: number, w?: WorldState): CustomerQuote {
  // Sect pill sales retain their rank/realm pricing. Other ordinary stone shops use their own keeper's relation + mood.
  const livingPriceOn = !!w && isLivingNpcPluginEnabled(w, 'mood_and_goals');
  if (!RED_EDGE_CUSTOMER_PRICE_ENABLED && !livingPriceOn) return { price: basePrice };
  if (pillSectOf(npcId) || !w?.npc[npcId]) return { price: basePrice, quotedPrice: basePrice };
  const npc = w.npc[npcId]!;
  const score = relationOf(npc, p.id).score;
  const relPercent = score >= 8 ? 95 : score >= 4 ? 97 : 100;
  const moodOffset = livingPriceOn ? moodPriceOffsetPercent(npc.mood) : 0;
  const percent = Math.max(90, Math.min(105, relPercent + moodOffset));
  const price = Math.max(1, Math.ceil(basePrice * percent / 100));
  if (percent === 100) return { price, quotedPrice: price };
  const tag = percent < 100 ? (relPercent < 100 ? '熟客价' : '喜悦让利') : '心绪烦躁略涨';
  return { price, quotedPrice: price, originalPrice: basePrice, priceLabel: `${tag} ${price} 灵石（原价 ${basePrice}）` };
}
