import type { NpcIntent } from '../npc-intent.ts';
import type { NpcLifeBinding } from './configuration.ts';
import type { PerceptionSnapshot, RuleCandidate, SimulationResult, SourceRef } from './contracts.ts';
import type { ActivityInstance, ActivityReceipt } from './lifecycle.ts';

/** No port implementation ships in P1. No World/Player/DB handle is given to configuration or planners. */
export interface SimulationReadPort {
  snapshot(binding: NpcLifeBinding): SimulationResult<PerceptionSnapshot>;
  revalidate(candidate: RuleCandidate): SimulationResult<PerceptionSnapshot>;
  verifySource(npcId: string, source: SourceRef): SimulationResult<SourceRef>;
}

export type PreparedRuleCommand =
  | Readonly<{ kind: 'npc_intent'; intent: Readonly<NpcIntent>; serverPermitRef: string }>
  | Readonly<{ kind: 'activity_phase'; activityId: string; expectedPhaseSeq: number; completionKey: string }>;

export interface RuleExecutorPort {
  /** Resolves an authenticated rule-only permit. A candidate's strings cannot mint it. */
  prepare(candidate: RuleCandidate): SimulationResult<PreparedRuleCommand>;
}

/** Synchronous port, implemented inside the original short Runtime transaction in P2+. */
export interface ActivityCommitPort {
  commitPhase(command: PreparedRuleCommand, expected: ActivityInstance): SimulationResult<ActivityReceipt>;
}

export interface SimulationTrace {
  readonly npcId: string;
  readonly trigger: SourceRef;
  readonly worldTick: number;
  readonly candidates: readonly string[];
  readonly selectedId: string | null;
  readonly deniedBy: string | null;
  readonly nextWakeTick: number | null;
}
