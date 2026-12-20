import { SECTS } from './data/sects.ts';
import { SECT_VOICE } from './data/sect-voice.ts';
import { peerWordingCandidates } from './data/sect-peer-voice.ts';

/** D-263 scenes ①②③ only. Task four-state wording retains its existing contract. */
export const SECT_VOICE_SCENES = ['facility', 'deed_retell', 'proactive_opening'] as const;
export type SectVoiceScene = typeof SECT_VOICE_SCENES[number];
export interface SectVoiceRuleInput {
  scene: SectVoiceScene;
  sectId: string;
  npcId: string;
  /** Produced by the authoritative scene consumer, never by a model or client. */
  core: string;
  facts: readonly string[];
  /** Consumer-owned version/instance. Consumers must recheck it before applying text. */
  sourceVersion: string;
}
export interface SectVoiceContract extends SectVoiceRuleInput {
  readonly version: 1;
  readonly candidates: readonly string[];
  readonly fallback: string;
}

/** Configuration ownership is separate from the explicit NPC × scene AI review. */
export function sectVoiceBound(input: Pick<SectVoiceRuleInput, 'scene'|'sectId'|'npcId'>): boolean {
  if (!SECT_VOICE_SCENES.includes(input.scene) || !Object.hasOwn(SECTS,input.sectId)) return false;
  const cfg=SECTS[input.sectId]!;
  if (!Object.hasOwn(cfg.npcs,input.npcId)) return false;
  if (input.scene==='facility') return [cfg.roles.gardener,cfg.roles.miner].includes(input.npcId);
  if (input.scene==='deed_retell') return !!cfg.peers?.some(p=>p.npcId===input.npcId)
    || !!cfg.publicCast?.some(p=>p.npcId===input.npcId);
  if (cfg.peers?.some(p=>p.npcId===input.npcId)) return true;
  return !!cfg.proactive?.some(p=>p.role ? cfg.roles[p.role]===input.npcId
    : cfg.publicCast?.some(c=>c.castKey===p.castKey&&c.npcId===input.npcId));
}

/** Does not grant a capability, reserve budget or call AI. Missing reviews fail closed. */
export function sectVoiceReviewed(input: Pick<SectVoiceRuleInput,'scene'|'sectId'|'npcId'>): boolean {
  return sectVoiceBound(input) && Object.hasOwn(SECT_VOICE,input.npcId)
    && SECT_VOICE[input.npcId]!.some(scene=>scene===input.scene);
}

/** Thirty append-only neutral envelopes reuse the accepted opening pool verbatim.
 * Invalid rule input has no contract; the consumer must keep its original rule text.
 * The scene consumer must establish fact visibility and recheck the source before applying text. */
export function sectVoiceContract(input: SectVoiceRuleInput, seed: number): SectVoiceContract|null {
  if (!sectVoiceBound(input) || !Number.isSafeInteger(seed) || !input.sourceVersion?.trim()
    || typeof input.core!=='string' || !input.core.trim() || /[\r\n<>{}]/.test(input.core)
    || !Array.isArray(input.facts) || !input.facts.length
    || input.facts.some(f=>typeof f!=='string'||!f.trim()||!input.core.includes(f))) return null;
  const candidates=peerWordingCandidates(input.core);
  if (candidates.length<30 || candidates.some(c=>[...c].length>240)) return null;
  return Object.freeze({...input,version:1 as const,facts:Object.freeze([...input.facts]),
    candidates,fallback:candidates[(seed>>>0)%candidates.length]!});
}

/** Closed wording: no new amounts, items, people or promises can enter the output.
 * Free paraphrases outside the approved envelopes keep the deterministic fallback. */
export function guardSectVoice(contract: SectVoiceContract, output: unknown): string|null {
  if (typeof output!=='string') return null;
  const text=output.trim();
  return contract.candidates.includes(text)&&contract.facts.every(f=>text.includes(f)) ? text : null;
}
