/** Shared data contracts. Templates contain rule data, never executable callbacks. */
import type { RelationVec, WorldVarKey } from '../types.ts';
export interface TaskChoice {
  id: string; label: string; explanation: string;
  /** Retain only rewards already approved by the proposal budget. */
  keepRewards: boolean;
  relation: Pick<RelationVec, 'familiarity' | 'trust' | 'affinity' | 'score'>;
  memory: string; completed: string;
  worldEffects: Array<{ key: string; variable: WorldVarKey; delta: number; narration: string }>;
}
export interface TaskInteractionTemplate {
  id: string; revision: number;
  objective: 'defeat' | 'talk' | 'go' | 'get' | 'observe' | 'discover';
  incidentBound?: boolean; defaultChoice: string; choices: readonly TaskChoice[];
  /** Require the existing seek/report capability before applying its wording. */
  combinationFamily?: 'npc_commission' | 'field_inquiry' | 'field_hunt' | 'item_delivery' | 'item_fetch' | 'escort_meet';
}
export interface NpcTaskProfile {
  /** Legacy single-template binding remains supported. */
  template?: string;
  /** Additional templates for other objectives; each objective has one binding. */
  templates?: readonly string[];
  thanks?: string; minorThanks?: string; lapsed?: string;
}
