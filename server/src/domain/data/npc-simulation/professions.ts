/** Data-only P1 profession contracts. None is installed in the original NPC registry. */
import type { CapabilityId } from '../../npc-simulation/contracts.ts';
import type { GoalTemplate, ProfessionTemplate, ScheduleSlot } from '../../npc-simulation/configuration.ts';

const CORE_CAPABILITIES = ['identity_read', 'schedule', 'perception_read', 'memory_read', 'relations_read',
  'activity', 'move', 'rest', 'rule_goal'] as const satisfies readonly CapabilityId[];
const SERVICE_CAPABILITIES = [...CORE_CAPABILITIES, 'work_service', 'social_rule'] as const satisfies readonly CapabilityId[];
const PATROL_CAPABILITIES = [...CORE_CAPABILITIES, 'social_rule'] as const satisfies readonly CapabilityId[];
const SERVICE_SCHEDULE = [
  { hours: [0, 1, 2, 10, 11], activity: 'rest', place: 'home' },
  { hours: [3, 4, 5, 6, 7, 8], activity: 'service', place: 'work' },
  { hours: [9], activity: 'closing', place: 'work' },
] as const satisfies readonly ScheduleSlot[];
const PATROL_SCHEDULE = [
  { hours: [0, 1, 2, 10, 11], activity: 'rest', place: 'home' },
  { hours: [3, 4, 5, 6, 7, 8], activity: 'patrol', place: 'work' },
  { hours: [9], activity: 'closing', place: 'work' },
] as const satisfies readonly ScheduleSlot[];
const SERVICE_GOALS = [
  { id: 'maintain_service', horizon: 'long', purpose: 'maintain_service', completion: 'committed_activity_receipt', maxSteps: 4 },
  { id: 'complete_shift', horizon: 'medium', purpose: 'complete_shift', completion: 'committed_activity_receipt', maxSteps: 4 },
] as const satisfies readonly GoalTemplate[];
const BASE = {
  version: 1, capabilities: SERVICE_CAPABILITIES, goals: SERVICE_GOALS, schedule: SERVICE_SCHEDULE,
  placeRoles: ['home', 'work', 'social'], permissionsRequested: ['rule_life', 'station_maintenance', 'known_fact_exchange'],
  workOutcome: 'maintenance_only_no_items', fallbackActivity: 'original_schedule',
} as const;

export const NPC_PROFESSIONS = {
  villager: { ...BASE, id: 'villager', label: '普通村民', stationRole: 'household',
    permissionsRequested: ['rule_life', 'rule_move', 'station_maintenance', 'known_fact_exchange'],
    memoryFocus: ['own_work', 'committed_neighbor_meeting'], deferred: [] },
  grocer: { ...BASE, id: 'grocer', label: '杂货商', stationRole: 'counter',
    memoryFocus: ['own_service', 'original_trade_receipt'], deferred: ['npc_purchase', 'npc_trade'] },
  innkeeper: { ...BASE, id: 'innkeeper', label: '酒馆老板', stationRole: 'counter',
    memoryFocus: ['own_service', 'known_supply_fact'], deferred: ['npc_purchase', 'npc_trade'] },
  smith: { ...BASE, id: 'smith', label: '铁匠', stationRole: 'workbench',
    memoryFocus: ['own_maintenance', 'original_repair_receipt'], deferred: ['production', 'npc_purchase'] },
  alchemist: { ...BASE, id: 'alchemist', label: '炼丹师', stationRole: 'workbench',
    memoryFocus: ['own_sect_work', 'original_alchemy_source'], deferred: ['production', 'npc_purchase'] },
  artificer: { ...BASE, id: 'artificer', label: '炼器师', stationRole: 'workbench',
    memoryFocus: ['own_sect_work', 'original_craft_source'], deferred: ['production', 'npc_purchase'] },
  disciple: { ...BASE, id: 'disciple', label: '宗门弟子', stationRole: 'patrol_post', schedule: PATROL_SCHEDULE, capabilities: PATROL_CAPABILITIES,
    permissionsRequested: ['rule_life', 'rule_move', 'patrol_observation', 'known_fact_exchange'],
    memoryFocus: ['own_duty', 'own_sect_task'], deferred: ['cultivation_settlement', 'autonomous_combat'] },
  patrol: { ...BASE, id: 'patrol', label: '巡逻守卫', stationRole: 'patrol_post', schedule: PATROL_SCHEDULE, capabilities: PATROL_CAPABILITIES,
    goals: [{ id: 'complete_patrol', horizon: 'medium', purpose: 'complete_patrol', completion: 'committed_activity_receipt', maxSteps: 4 }],
    permissionsRequested: ['rule_life', 'rule_move', 'patrol_observation', 'known_fact_exchange'],
    memoryFocus: ['own_arrival', 'witnessed_road_fact'], deferred: ['autonomous_combat'] },
  wanderer: { ...BASE, id: 'wanderer', label: '修仙散修', stationRole: 'practice', capabilities: PATROL_CAPABILITIES,
    schedule: [
      { hours: [0, 1, 2, 10, 11], activity: 'rest', place: 'home' },
      { hours: [3, 4, 5, 6, 7, 8], activity: 'practice', place: 'work' },
      { hours: [9], activity: 'social', place: 'social' },
    ],
    permissionsRequested: ['rule_life', 'rule_move', 'known_fact_exchange'],
    memoryFocus: ['own_travel', 'known_risk'], deferred: ['cultivation_settlement', 'autonomous_combat'] },
  elder: { ...BASE, id: 'elder', label: '宗门长老', stationRole: 'teaching',
    memoryFocus: ['original_mentor_source', 'own_sect_review'], deferred: ['cultivation_settlement'] },
} as const satisfies Readonly<Record<string, ProfessionTemplate>>;

/** A new profession uses existing capabilities. It adds no executor, tier or model permission. */
export const TAILOR_PROFESSION_EXAMPLE = {
  ...BASE, id: 'tailor', label: '裁缝', stationRole: 'workbench',
  memoryFocus: ['own_maintenance', 'committed_neighbor_meeting'], deferred: ['production'],
} as const satisfies ProfessionTemplate;
