/** LW-1 common contract, frozen by the integration owner from LW-0 v1.0.
 * Candidates only. These ports do not grant a world/DB write capability. */
import type { FactRef, GameEvent, NpcKnowledgeView } from '../types.ts';

export const LW_PROFILE_VERSION = 'lw-profile-v1' as const;
export type LwActionId = 'move_to';
export type LwTriggerKind = 'world_daily_fact';
export type LwScope = Readonly<{ kind: 'shared' }>;
export type LwError =
  | 'disabled' | 'unregistered_npc' | 'unknown_npc' | 'profile_invalid'
  | 'capability_unreviewed' | 'trigger_not_allowed' | 'event_uncommitted'
  | 'duplicate_event' | 'unknown_fact' | 'fact_invalid' | 'knowledge_unavailable'
  | 'scope_denied' | 'stale_state' | 'expired' | 'actor_busy' | 'no_legal_action'
  | 'invalid_output' | 'action_not_allowed' | 'target_not_allowed' | 'planner_busy'
  | 'gateway_busy' | 'ai_disabled' | 'provider_failed' | 'provider_timeout'
  | 'budget_unavailable' | 'budget_exceeded' | 'npc_daily_limit' | 'global_daily_limit'
  | 'hourly_limit' | 'cooldown' | 'token_measurement_unavailable' | 'input_token_limit'
  | 'output_token_limit' | 'daily_token_limit' | 'clock_rollback'
  | 'persistence_failed' | 'abandoned' | 'model_stay' | 'action_rejected' | 'usage_unavailable';
export type LwResult<T> = { ok: true; value: T } | { ok: false; reason: LwError };

export interface ReviewedProfile {
  readonly npcId: string;
  readonly profileVersion: typeof LW_PROFILE_VERSION;
  readonly enabled: boolean;
  readonly plannerProfileId: string;
  readonly allowedTriggerKinds: readonly LwTriggerKind[];
  readonly watchedNpcIds: readonly string[];
  readonly allowedActionIds: readonly LwActionId[];
  readonly allowedLocationIds: readonly string[];
  readonly dailyPlanningLimit: 4;
  readonly autonomyCapability: 'tier2_existing' | 'tier1_reviewed' | 'tier2_mentor_reviewed';
}
export interface CommittedTrigger {
  readonly rootId: string;
  readonly worldIdentity: string;
  readonly eventId: number;
  readonly event: Readonly<GameEvent>;
  readonly worldTick: number;
  readonly hop: 0;
  readonly scope: LwScope;
  /** Runtime sets this only after the enclosing transaction has committed. */
  readonly committed: true;
}
export interface LwSnapshot {
  readonly npcId: string;
  readonly actorAt: string;
  readonly worldTick: number;
  readonly relevantStateHash: string;
  readonly available: boolean;
  /** The owner has applied visibility, provenance, truth and expiry checks. */
  readonly knownFacts: readonly NpcKnowledgeView[];
  readonly allowedMoves: readonly { readonly candidateId: string; readonly targetLocation: string }[];
  readonly validEventIds: readonly number[];
  readonly validCanonIds: readonly string[];
}
export interface PlanningRequest {
  readonly rootId: string;
  readonly worldIdentity: string;
  readonly requestId: string;
  readonly npcId: string;
  readonly triggerEventId: number;
  readonly profileVersion: typeof LW_PROFILE_VERSION;
  readonly basedOnWorldTick: number;
  readonly relevantStateHash: string;
  readonly actorAt: string;
  readonly knownFacts: readonly NpcKnowledgeView[];
  readonly allowedMoves: readonly { readonly candidateId: string; readonly targetLocation: string }[];
  readonly scope: LwScope;
  readonly validUntilTick: number;
}
/** Optional trusted owner guard. Metadata is for audit only, never model context or an AI permission. */
export interface LwPlanningAttribution {
  readonly grantId:string;readonly grantRevision:number;readonly generation:number;
  readonly configurationHash:string;readonly configurationRevision:number;
  readonly epoch:string;readonly lifecycleSequence:number;
}
export type LwPlanningGuard=(request:PlanningRequest)=>LwResult<LwPlanningAttribution>;
export type LwModelChoice =
  | { intentType: 'move_to'; targetLocation: string }
  | { decision: 'stay' };
export interface StructuredProposal {
  readonly requestId: string;
  readonly basedOnStateHash: string;
  readonly selected: Readonly<{ intentType: 'move_to'; targetLocation: string }>;
  readonly basedOnFactRefs: readonly FactRef[];
}
export type ValidatedChoice =
  | { kind: 'proposal'; proposal: StructuredProposal }
  | { kind: 'stay'; reason: 'model_stay' };
export type PlanOutcome =
  | { kind: 'rule'; proposal: StructuredProposal }
  | { kind: 'model'; proposal: StructuredProposal; reservationId: string }
  | { kind: 'stay'; reason: LwError };
export type RuleDecision =
  | { kind: 'move'; targetLocation: string }
  | { kind: 'stay'; reason: LwError }
  | { kind: 'ambiguous' };
export type RulePolicy = (request: PlanningRequest) => RuleDecision;
export interface LwReservation { readonly id: string; readonly reservedToken: 2500 }
export interface LwModelResult {
  readonly ok: boolean;
  readonly raw?: unknown;
  readonly reason?: LwError;
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
}
export interface PlannerPorts {
  reserve(request: PlanningRequest): LwResult<LwReservation> | Promise<LwResult<LwReservation>>;
  invoke(request: PlanningRequest, reservation: LwReservation): Promise<LwModelResult>;
  settle(reservation: LwReservation, result: LwModelResult): void | Promise<void>;
  /** No mutable WorldState may be captured by the planner; revalidation is injected. */
  revalidate(request: PlanningRequest): LwResult<true>;
}

export interface LwBudgetAdmission {
  id: string; npcId: string; atMs: number; day: number;
  reservedToken: 2500; settled: boolean; actualToken: number | null;
}
export interface LwBudgetDay {
  calls: number; tokens: number; npcs: Record<string, number>;
}
/** This state is a subledger of the existing shared AI ledger, never a new DB. */
export interface LwBudgetState {
  version: 1;
  latestDay: number;
  lastNowMs: number;
  days: Record<string, LwBudgetDay>;
  admissions: Record<string, LwBudgetAdmission>;
}
export interface LwBudgetInput {
  reservationId: string; npcId: string; day: number; nowMs: number;
  inputTokens: number | null; outputLimit: number;
}
export interface LwBudgetUpdate {
  state: LwBudgetState;
  reservation: LwReservation;
}
export type LwTraceStage = 'filtered' | 'rule_planned' | 'reserved' | 'dispatched'
  | 'model_returned' | 'proposal_rejected' | 'prepared' | 'committed' | 'rolled_back' | 'abandoned';
export interface LwTraceRecord {
  rootEventId: number; attemptId: string; npcId: string; scope: LwScope;
  profileVersion: typeof LW_PROFILE_VERSION; stateHash: string;
  stage: LwTraceStage; reason?: LwError;
  proposalId?: string; committedActionId?: string; resultingEventIds?: readonly number[];
  realDay?: number; provider?: string; model?: string;
  requestCount?: number; inputToken?: number | null; outputToken?: number | null;
  reservedToken?: number; latencyMs?: number | null; queueMs?: number | null;
}
