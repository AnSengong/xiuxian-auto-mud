import type { CapabilityId, RuleCandidate, SourceRef, StrongOwner, CandidateCommand } from './contracts.ts';

export interface RuleGoal {
  readonly id: string;
  readonly npcId: string;
  readonly templateId: string;
  readonly configRevision: number;
  readonly parentId: string | null;
  readonly horizon: 'long' | 'medium';
  readonly source: SourceRef;
  readonly status: 'active' | 'blocked' | 'completed' | 'cancelled';
  readonly stepId: string;
  readonly startedTick: number;
  readonly expiresAtTick: number | null;
  readonly retryAfterTick: number | null;
  readonly failures: number;
  readonly progressReceiptIds: readonly string[];
}

export type ActivityPhase = 'reserved' | 'running' | 'suspended' | 'completed' | 'cancelled';
export interface ActivityInstance {
  readonly id: string;
  readonly version: 1;
  readonly npcIds: readonly string[];
  readonly capabilityId: CapabilityId;
  readonly owner: StrongOwner;
  readonly goalId: string | null;
  readonly candidate: RuleCandidate;
  readonly phase: ActivityPhase;
  readonly cancelReason?: import('./contracts.ts').SimulationRejection;
  readonly phaseSeq: number;
  readonly configRevision: number;
  readonly startedTick: number;
  readonly dueTick: number;
  readonly expiresAtTick: number;
  readonly remainingTicks: number;
  readonly resumes: 0 | 1;
  readonly stationId: string | null;
  readonly completionKey: string;
}

/** Created by a Runtime source bridge only after it has checked the actual persisted Event rows. */
export interface ActivityReceipt {
  readonly activityId: string;
  readonly phaseSeq: number;
  readonly completionKey: string;
  readonly npcIds: readonly string[];
  readonly outcome: 'completed' | 'cancelled';
  readonly worldTick: number;
  readonly eventIds: readonly number[];
  readonly sourcePolicy: 'new_rule_activity_completion';
}

/** Proposed aggregate shape. P1 does not attach this to WorldState or save it. */
export interface SimulationLedger {
  readonly lifePlans?:readonly import('./life-plan.ts').LifePlanRecord[];
  readonly version: 1;
  readonly ruleRevision: number;
  readonly lastTick: number;
  readonly serial: number;
  readonly goals: readonly RuleGoal[];
  readonly activities: readonly ActivityInstance[];
  readonly completionHighWater: Readonly<Record<string, number>>;
  /** All canonical activity serials at or below this committed prefix are terminal. */
  readonly retiredThrough?: number;
  /** Last fully processed original world-clock tick; absent in pre-clock saves. */
  readonly lastPulseTick?: number;
  /** Bounded rule projection of removed terminal activities; never narrative memory or AI input. */
  readonly activityHistory?: readonly ActivityHistory[];
}

export interface ActivityHistory {
  readonly npcId: string;
  readonly lastStartedTick: number;
  readonly completed: readonly {readonly action: CandidateCommand['action']; readonly startedTick: number; readonly routineId?:import('./routines.ts').RoutineId}[];
}
