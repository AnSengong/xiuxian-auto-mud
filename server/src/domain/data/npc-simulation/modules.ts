/** P1 manifest of required adapters, NOT a registry of executable capabilities. */
import type { CapabilityDefinition, ProductProfile } from '../../npc-simulation/configuration.ts';

export const NPC_SIMULATION_MODULES = [
  { id: 'identity_read', version: 1, configSchema: 'npc_simulation_capability_v1', reads: ['identity'], fallback: 'empty_read', requires: [], proposes: [], executor: null,
    sourcePolicy: 'read_only', locks: [], implementation: 'read_adapter_required', offline: 'not_enabled' },
  { id: 'schedule', version: 1, configSchema: 'npc_simulation_capability_v1', reads: ['identity', 'schedule'], fallback: 'original_schedule', requires: ['identity_read'], proposes: ['stay', 'rest'], executor: 'original_schedule_read',
    sourcePolicy: 'original_schedule', locks: [], implementation: 'read_adapter_required', offline: 'not_enabled' },
  { id: 'perception_read', version: 1, configSchema: 'npc_simulation_capability_v1', reads: ['identity', 'known_sources', 'places'], fallback: 'empty_read', requires: ['identity_read'], proposes: [], executor: null,
    sourcePolicy: 'read_only', locks: [], implementation: 'read_adapter_required', offline: 'not_enabled' },
  { id: 'memory_read', version: 1, configSchema: 'npc_simulation_capability_v1', reads: ['recall'], fallback: 'empty_read', requires: ['identity_read'], proposes: [], executor: null,
    sourcePolicy: 'read_only', locks: [], implementation: 'read_adapter_required', offline: 'not_enabled' },
  { id: 'relations_read', version: 1, configSchema: 'npc_simulation_capability_v1', reads: ['relations'], fallback: 'empty_read', requires: ['identity_read'], proposes: [], executor: null,
    sourcePolicy: 'read_only', locks: [], implementation: 'read_adapter_required', offline: 'not_enabled' },
  { id: 'activity', version: 1, configSchema: 'npc_simulation_capability_v1', reads: ['schedule', 'activity'], fallback: 'original_schedule', requires: ['schedule'], proposes: ['perform_routine','perform_plan_step'], executor: 'rule_life_routine',
    sourcePolicy: 'new_rule_activity_completion', locks: ['actor'], implementation: 'new_executor_required', offline: 'not_enabled' },
  { id: 'move', version: 1, configSchema: 'npc_simulation_capability_v1', reads: ['activity', 'places'], fallback: 'stay', requires: ['activity'], proposes: ['move_to'], executor: 'original_intent_rule_move',
    sourcePolicy: 'original_npc_move', locks: ['actor'], implementation: 'executor_adapter_required', offline: 'not_enabled' },
  { id: 'rest', version: 1, configSchema: 'npc_simulation_capability_v1', reads: ['schedule', 'activity'], fallback: 'original_schedule', requires: ['activity'], proposes: ['rest'], executor: 'original_schedule_read',
    sourcePolicy: 'original_schedule', locks: ['actor'], implementation: 'executor_adapter_required', offline: 'not_enabled' },
  { id: 'rule_goal', version: 1, configSchema: 'npc_simulation_capability_v1', reads: ['activity', 'known_sources', 'recall', 'relations'], fallback: 'original_schedule', requires: ['activity', 'perception_read', 'memory_read', 'relations_read'], proposes: [], executor: null,
    sourcePolicy: 'read_only', locks: [], implementation: 'new_executor_required', offline: 'not_enabled' },
  { id: 'work_service', version: 1, configSchema: 'npc_simulation_capability_v1', reads: ['activity', 'places'], fallback: 'original_schedule', requires: ['activity'], proposes: ['maintain_station'], executor: 'rule_station_maintenance',
    sourcePolicy: 'new_rule_activity_completion', locks: ['actor', 'station'], implementation: 'new_executor_required', offline: 'not_enabled' },
  { id: 'social_rule', version: 1, configSchema: 'npc_simulation_capability_v1', reads: ['activity', 'known_sources', 'recall', 'relations', 'places'], fallback: 'no_exchange', requires: ['activity', 'perception_read', 'memory_read', 'relations_read'], proposes: ['exchange_known_fact', 'observe_here'], executor: 'original_rule_social',
    sourcePolicy: 'original_social_exchange', locks: ['actor', 'conversation'], implementation: 'executor_adapter_required', offline: 'not_enabled' },
] as const satisfies readonly CapabilityDefinition[];

export const NPC_PRODUCT_PROFILES = [
  { id: 'T0', ruleMode: 'schedule_only', ai: 'deny' },
  { id: 'T1', ruleMode: 'finite_goals', ai: 'deny' },
  { id: 'T2', ruleMode: 'finite_goals', ai: 'requires_independent_named_grant' },
  { id: 'T3', ruleMode: 'finite_goals', ai: 'requires_independent_named_grant' },
] as const satisfies readonly ProductProfile[];
