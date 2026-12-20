/** P1 contracts only. No registration, world writes, AI grants or runtime activation. */
export const NPC_SIMULATION_CONTRACT_VERSION = 1 as const;

export type CapabilityId =
  | 'identity_read' | 'schedule' | 'perception_read' | 'memory_read' | 'relations_read'
  | 'activity' | 'move' | 'rest' | 'rule_goal' | 'work_service' | 'social_rule';

/** Product targets; deliberately unrelated to NpcTier. */
export type ProductIntelligence = 'T0' | 'T1' | 'T2' | 'T3';
export type RuleActionId =
  | 'stay' | 'move_to' | 'rest' | 'maintain_station' | 'exchange_known_fact' | 'observe_here' | 'perform_routine' | 'perform_plan_step';
export type StationRole = 'household' | 'counter' | 'workbench' | 'patrol_post' | 'practice' | 'teaching';
export type PlaceRole = 'home' | 'work' | 'social' | 'office';

/** Requested capabilities are not permits. Only the original Runtime may authenticate a grant. */
export type RulePermission =
  | 'rule_life' | 'rule_move' | 'station_maintenance' | 'known_fact_exchange' | 'patrol_observation';
export type SourcePolicyId =
  | 'read_only' | 'original_npc_move' | 'original_schedule'
  | 'original_social_exchange' | 'new_rule_activity_completion';

export type SourceRef =
  | Readonly<{ kind: 'schedule'; profileId: string; configRevision: number; worldDay: number; hour: number }>
  | Readonly<{ kind: 'event'; eventId: number }>
  | Readonly<{ kind: 'receipt'; owner: 'daily' | 'social' | 'mentor' | 'rule_life'; receiptId: string;
      eventIds: readonly number[] }>;

/** An identifier is only a claim until the source port verifies the real committed row and audience. */
export interface KnownSource {
  readonly ref: SourceRef;
  readonly topic: string;
  readonly learnedAtTick: number;
  readonly expiresAtTick: number | null;
  readonly origin: 'witnessed' | 'heard' | 'public' | 'authored_schedule';
  readonly canSay: boolean;
  readonly canUseForDecision: boolean;
}

export interface RecallView {
  readonly source: SourceRef;
  readonly meaning: string;
  readonly layer: 'episodic' | 'core' | 'rule_receipt';
  readonly tick: number;
}

export interface RelationshipView {
  readonly npcId: string;
  readonly familiarityBand: 'unknown' | 'known' | 'familiar';
  readonly trustBand: 'wary' | 'neutral' | 'trusted';
  readonly avoidUntilTick: number | null;
}

export type StrongOwner = 'story' | 'duty' | 'escort' | 'party' | 'player_session'
  | 'daily' | 'social' | 'mentor' | 'rule_life';

/** Internal rule snapshot; never forwarded wholesale to an AI view or the client. */
export interface PerceptionSnapshot {
  readonly npcId: string;
  readonly worldTick: number;
  readonly evolutionSeq: number;
  readonly configRevision: number;
  readonly actorAt: string;
  readonly worldDay: number;
  readonly hour: number;
  readonly departed: boolean;
  readonly asleep: boolean;
  readonly headingHome: boolean;
  readonly strongOwners: readonly StrongOwner[];
  readonly knownSources: readonly KnownSource[];
  readonly recall: readonly RecallView[];
  readonly relationships: readonly RelationshipView[];
  readonly visibleNpcIds: readonly string[];
  readonly legalMoveTargets: readonly string[];
  readonly usableStationIds: readonly string[];
}

export type CandidateCommand =
  | Readonly<{ action: 'perform_plan_step'; planId:string; stepIndex:number }>
  | Readonly<{ action: 'perform_routine'; routineId: import('./routines.ts').RoutineId }>
  | Readonly<{ action: 'stay' | 'rest' | 'observe_here' }>
  | Readonly<{ action: 'move_to'; targetLocationId: string }>
  | Readonly<{ action: 'maintain_station'; stationId: string }>
  | Readonly<{ action: 'exchange_known_fact'; targetNpcId: string; source: SourceRef }>;

/** An intent proposal, never a state delta, settled result, item grant or formal Event. */
export interface RuleCandidate {
  readonly id: string;
  readonly npcId: string;
  readonly capabilityId: CapabilityId;
  readonly goalId: string | null;
  readonly command: CandidateCommand;
  readonly sources: readonly SourceRef[];
  readonly basedOnTick: number;
  readonly actorAt: string;
  readonly configRevision: number;
  readonly expiresAtTick: number;
  readonly reasons: readonly string[];
}

export type SimulationRejection =
  | 'disabled' | 'unregistered' | 'unreviewed' | 'invalid_config' | 'unsupported_executor'
  | 'actor_unavailable' | 'owner_conflict' | 'source_invalid' | 'scope_denied'
  | 'stale' | 'expired' | 'version_changed' | 'route_unreachable' | 'already_completed'
  | 'persistence_failed' | 'ai_not_allowed';
export type SimulationResult<T> = Readonly<{ ok: true; value: T }>
  | Readonly<{ ok: false; reason: SimulationRejection }>;
