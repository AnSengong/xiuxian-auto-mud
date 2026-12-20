/** D-NPC-LIFE-08: the new encoder expansion remains an explicit, default-off experiment.
 * The existing seven-intent trial is unchanged. Rule consultations and short fact context are always available.
 * Real development rejection/recall did not meet the existing semantic quality gate; do not auto-enable on deploy.
 */
export const NPC_LIFE_SEMANTIC_ENABLED = process.env.NPC_LIFE_SEMANTIC === '1';
