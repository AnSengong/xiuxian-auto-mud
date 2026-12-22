/** C2-05 / local planning assumptions in CNY per million tokens, version 2026-10-05.
 * These explicit aliases are not real Provider model names or vendor quotations.
 * Unknown real models stay unpriced; deployers configure actual models and currency.
 */
export const AI_PLANNING_PRICES = Object.freeze({
  'planning-light-cny-v1': { inputPerM: 1, outputPerM: 4 },
  'planning-heavy-cny-v1': { inputPerM: 2, outputPerM: 8 }
});
