import type { NpcPersonality } from '../types.ts';
import type { CapabilityId, PlaceRole, ProductIntelligence, RuleActionId, RulePermission,
  SourcePolicyId, StationRole } from './contracts.ts';

export type ExecutorAdapterId =
  | 'original_schedule_read' | 'original_intent_rule_move'
  | 'rule_station_maintenance' | 'original_rule_social' | 'original_observation_read' | 'rule_life_routine';

export interface CapabilityDefinition {
  readonly id: CapabilityId;
  readonly version: 1;
  readonly configSchema: 'npc_simulation_capability_v1';
  readonly requires: readonly CapabilityId[];
  readonly reads: readonly ('identity' | 'schedule' | 'known_sources' | 'recall' | 'relations' | 'activity' | 'places')[];
  readonly proposes: readonly RuleActionId[];
  readonly executor: ExecutorAdapterId | null;
  readonly sourcePolicy: SourcePolicyId;
  readonly locks: readonly ('actor' | 'station' | 'conversation')[];
  readonly implementation: 'read_adapter_required' | 'executor_adapter_required' | 'new_executor_required';
  readonly offline: 'not_enabled';
  readonly fallback: 'original_schedule' | 'stay' | 'empty_read' | 'no_exchange';
}

export interface ScheduleSlot {
  /** World-hour indices, 0..11. Runtime validation is a P2 responsibility. */
  readonly hours: readonly number[];
  readonly activity: 'rest' | 'service' | 'closing' | 'patrol' | 'practice' | 'social';
  readonly place: PlaceRole;
}

export interface GoalTemplate {
  readonly id: string;
  readonly horizon: 'long' | 'medium';
  readonly purpose: 'maintain_service' | 'complete_shift' | 'known_fact_followup' | 'complete_patrol' | 'practice_review';
  readonly completion: 'committed_activity_receipt';
  readonly maxSteps: 4;
}

/** Profession never owns identity/personality, product grade, AI policy or a budget. */
export interface ProfessionTemplate {
  readonly routines?: readonly import('./routines.ts').LifeRoutine[];
  readonly id: string;
  readonly version: 1;
  readonly label: string;
  readonly capabilities: readonly CapabilityId[];
  readonly goals: readonly GoalTemplate[];
  readonly schedule: readonly ScheduleSlot[];
  readonly placeRoles: readonly PlaceRole[];
  readonly stationRole: StationRole;
  readonly permissionsRequested: readonly RulePermission[];
  readonly memoryFocus: readonly string[];
  readonly workOutcome: 'maintenance_only_no_items';
  readonly fallbackActivity: 'original_schedule';
  readonly deferred: readonly ('production' | 'npc_purchase' | 'npc_trade' | 'cultivation_settlement' | 'autonomous_combat')[];
}

export interface StationBinding {
  readonly id: string;
  readonly locationId: string;
  readonly role: StationRole;
  readonly capacity: 1;
}

export type IdentityBinding =
  | Readonly<{ kind: 'existing'; npcId: string; personality: 'original_personalityOf' }>
  | Readonly<{ kind: 'authored_draft'; npcId: string; definitionRef: string; personality: Readonly<{
      [K in keyof NpcPersonality]: NpcPersonality[K] extends string[] ? readonly string[] : NpcPersonality[K]
    }> }>;

/** Future reviewed AI is a separate server grant reference; no key, model, budget or permission is copied. */
export type IntelligenceBinding =
  | Readonly<{ product: 'T0' | 'T1'; aiGrantRequest: null }>
  | Readonly<{ product: 'T2' | 'T3'; aiGrantRequest: Readonly<{ serverGrantRef: string }> | null }>;

export interface NpcLifeBinding {
  readonly id: string;
  readonly version: 1;
  readonly identity: IdentityBinding;
  readonly professionId: string;
  readonly intelligence: IntelligenceBinding;
  readonly scope: Readonly<{ kind: 'town' }> | Readonly<{ kind: 'sect'; sectId: string }>;
  readonly places: Readonly<Partial<Record<PlaceRole, string>>>;
  readonly allowedLocations: readonly string[];
  readonly stations: readonly StationBinding[];
  readonly ruleGrantRef: string;
  readonly sourcePolicy: 'new_rule_activity_completion';
  readonly activation: 'contract_only_unregistered';
}

export interface RuleGrantDraft {
  readonly id: string;
  readonly npcId: string;
  readonly permissions: readonly RulePermission[];
  readonly locations: readonly string[];
  readonly scope: NpcLifeBinding['scope'];
  readonly status: 'pending_runtime_review';
}

export type ProductProfile =
  | Readonly<{ id: Extract<ProductIntelligence, 'T0' | 'T1'>;
      ruleMode: 'schedule_only' | 'finite_goals'; ai: 'deny' }>
  | Readonly<{ id: Extract<ProductIntelligence, 'T2' | 'T3'>;
      ruleMode: 'finite_goals'; ai: 'requires_independent_named_grant' }>;
