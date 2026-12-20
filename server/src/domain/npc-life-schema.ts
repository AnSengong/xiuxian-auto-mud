/** Persistent rule facts; no player/AI text, no autonomous NPC intents. */
export interface LifeRef { actor: string; arc: number; beat: number }
export interface LifeContentBeat {
  rumor: string; line: string; closeLine?: string; followupLine?: string; trace: string; participants: string[];
}
export interface LifeContentArc {
  actor: string; arc: number; title: string; scope: 'town' | 'sect'; condition: string;
  beats: LifeContentBeat[]; stage: string; end: string; history?: string; reviewHold?: string;
  requires?: LifeRef[]; aliveActors?: string[];
}
export interface LifeRelationLine { line: string; requires?: LifeRef }
export interface LifeRelation {
  from: string; to: string; scope: 'town' | 'sect'; familiar?: LifeRelationLine; close?: LifeRelationLine;
}
export interface LifeContent { arcs: LifeContentArc[]; relations: LifeRelation[] }
export interface SectLifeConfig {
  /** Explicit author actor → actual NPC. Copying a sect changes only this config. */
  cast: Record<string, string>;
  reviewedArcs?: string[];
}
export interface LifeOccurrence { day: number; at: number; worldDay?:number; eventId?: number }
export interface LifeProgress { arcs: Record<string, LifeOccurrence[]> }
export interface LifeTrace {
  npcId: string; arc: number; beat: number; slot: string; text: string; loc: string; sectId?: string;
  day: number; order: number; untilDay?: number; untilArc?: number; untilBeat?: number; permanent: boolean;
}
export interface LifeLayerLedger {
  version: 2; progress: Record<string, LifeProgress>; traces: LifeTrace[]; sequence: number;
}
export interface NpcLifeLedger { day: number; beat: Record<string, number>; layer?: LifeLayerLedger;
  /** D-NPC-LIFE-AI-01: AI-written life arcs; absent = feature never used. */
  ai?: import('./npc-life-ai-store.ts').NpcLifeAiLedger }
export interface LifeHeard { /** Actual disclosed item IDs, including private alternatives, are independent. */ items: string[] }
