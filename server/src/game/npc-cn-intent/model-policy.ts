/** C2 development-only calibration, frozen before holdout. Quality FAIL is unchanged.
 * AnSen authorized a test-server trial on 2026-11-07 (D-NPC-SEMANTIC-BGE-05).
 * Model revisions are bound explicitly; an unknown encoder gets no acceptance policy. */
import { semanticPolicyFor, type Profile } from '../../domain/npc-cn-intent/catalog.ts';
import { LIFE_DIALOGUE_POLICY } from '../../domain/npc-life-dialogue.ts';
import type { NpcIntentConfig } from '../../shared/npc-intent-model-config.ts';
const LARGE = 'Xenova/bge-large-zh-v1.5@a48549b3259a6165364f226599cd91f39923d5d5:q8';
const SMALL = 'Xenova/bge-small-zh-v1.5@75c43b0:q8';
const LARGE_POLICY = Object.freeze({
  admission: Object.freeze({ threshold: 0.66, margin: 0 }),
  merchant: Object.freeze({ threshold: 0.62, margin: 0 }),
  doctor: Object.freeze({ threshold: 0.475, margin: 0.095 }),
  officer: Object.freeze({ threshold: 0, margin: 0.135 }),
  gardener: Object.freeze({ threshold: 0.55, margin: 0.045 }),
  miner: Object.freeze({ threshold: 0.575, margin: 0.075 }),
  lecturer: Object.freeze({ threshold: 0.585, margin: 0.06 }),
  canteen: Object.freeze({ threshold: 0.685, margin: 0 }),
  life: Object.freeze({ threshold: 0.515, margin: 0.18 }),
});
export function modelPolicy(config: NpcIntentConfig, profile: Profile | 'life') {
  if (config.mode === 'invalid') return;
  if (config.mode === 'process') {
    if (config.model.usageModel === LARGE) return LARGE_POLICY[profile];
    if (config.model.usageModel !== SMALL) return;
  }
  return profile === 'life' ? LIFE_DIALOGUE_POLICY : semanticPolicyFor(profile);
}
