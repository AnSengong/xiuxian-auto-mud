/** D-C2-43B-BUDGET-20261008. Real-day admission limits, not gameplay limits.
 * Changing these numbers requires updating the decision/approval table. */
export const SECT_VOICE_LIMITS = Object.freeze({
  facility: Object.freeze({daily:10, perRole:Object.freeze({gardener:3,miner:3})}),
  proactive: Object.freeze({daily:6,perNpc:2}) // Existing per-NPC gate, unchanged.
});
