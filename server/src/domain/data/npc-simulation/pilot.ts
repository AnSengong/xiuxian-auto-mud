/** Reviewed P1 direction, still UNREGISTERED. Importing this file never creates an NPC or a permit. */
import type { NpcLifeBinding, RuleGrantDraft } from '../../npc-simulation/configuration.ts';

const VILLAGER_PERSONA = {
  traits: ['generous', 'pragmatic'], values: ['friendship'], tendencies: ['helpful'],
  temperament: 'calm', speechStyle: 'rustic', coreDrives: ['live_quietly'], coreFears: ['losing_family'], generatorVersion: 2,
} as const;
const GROCER_PERSONA = {
  traits: ['taciturn', 'pragmatic'], values: ['craft'], tendencies: ['meticulous'],
  temperament: 'calm', speechStyle: 'concise', coreDrives: ['master_craft'], coreFears: ['poverty'], generatorVersion: 2,
} as const;

export const NPC_FIVE_PERSON_PILOT = [
  { id: 'zhaotieshan', version: 1, identity: { kind: 'existing', npcId: 'zhaotieshan', personality: 'original_personalityOf' },
    professionId: 'smith', intelligence: { product: 'T1', aiGrantRequest: null }, scope: { kind: 'town' },
    places: { home: 'tiepu', work: 'tiepu', social: 'jiushi' }, allowedLocations: ['tiepu', 'jiushi'],
    stations: [{ id: 'qingshi_forge_service', locationId: 'tiepu', role: 'workbench', capacity: 1 }],
    ruleGrantRef: 'p1_zhao_rule_life', sourcePolicy: 'new_rule_activity_completion', activation: 'contract_only_unregistered' },
  { id: 'wangzhanggui', version: 1, identity: { kind: 'existing', npcId: 'wangzhanggui', personality: 'original_personalityOf' },
    professionId: 'innkeeper', intelligence: { product: 'T1', aiGrantRequest: null }, scope: { kind: 'town' },
    places: { home: 'jiushi', work: 'jiushi' }, allowedLocations: ['jiushi'],
    stations: [{ id: 'qingshi_inn_counter', locationId: 'jiushi', role: 'counter', capacity: 1 }],
    ruleGrantRef: 'p1_wang_rule_life', sourcePolicy: 'new_rule_activity_completion', activation: 'contract_only_unregistered' },
  { id: 'custom_npc_qingshi_villager', version: 1,
    identity: { kind: 'authored_draft', npcId: 'custom_npc_qingshi_villager', definitionRef: 'qingshi_villager_v1', personality: VILLAGER_PERSONA },
    professionId: 'villager', intelligence: { product: 'T1', aiGrantRequest: null }, scope: { kind: 'town' },
    places: { home: 'zhenzhong', work: 'zhenzhong', social: 'jiushi' }, allowedLocations: ['zhenzhong', 'jiushi'],
    stations: [{ id: 'qingshi_household_work', locationId: 'zhenzhong', role: 'household', capacity: 1 }],
    ruleGrantRef: 'p1_villager_rule_life', sourcePolicy: 'new_rule_activity_completion', activation: 'contract_only_unregistered' },
  { id: 'custom_npc_qingshi_grocer', version: 1,
    identity: { kind: 'authored_draft', npcId: 'custom_npc_qingshi_grocer', definitionRef: 'qingshi_grocer_v1', personality: GROCER_PERSONA },
    professionId: 'grocer', intelligence: { product: 'T1', aiGrantRequest: null }, scope: { kind: 'town' },
    places: { home: 'zhenzhong', work: 'zhenzhong' }, allowedLocations: ['zhenzhong'],
    stations: [{ id: 'qingshi_grocer_counter', locationId: 'zhenzhong', role: 'counter', capacity: 1 }],
    ruleGrantRef: 'p1_grocer_rule_life', sourcePolicy: 'new_rule_activity_completion', activation: 'contract_only_unregistered' },
  { id: 'qingyun_qingshi_patrol', version: 1,
    identity: { kind: 'authored_draft', npcId: 'qingyun_qingshi_patrol', definitionRef: 'qingshi_patrol_v1', personality: VILLAGER_PERSONA },
    professionId: 'patrol', intelligence: { product: 'T1', aiGrantRequest: null }, scope: { kind: 'sect', sectId: 'qingyun' },
    places: { home: 'beimen', work: 'beimen', office: 'beimen' }, allowedLocations: ['beimen', 'guandao'],
    stations: [{ id: 'qingyun_qingshi_patrol_post', locationId: 'beimen', role: 'patrol_post', capacity: 1 }],
    ruleGrantRef: 'p1_patrol_rule_life', sourcePolicy: 'new_rule_activity_completion', activation: 'contract_only_unregistered' },
] as const satisfies readonly NpcLifeBinding[];

/** Separate permission proposals. P1 approval of architecture does NOT mint execution/AI grants. */
export const NPC_PILOT_RULE_GRANT_DRAFTS = [
  { id: 'p1_zhao_rule_life', npcId: 'zhaotieshan', permissions: ['rule_life', 'station_maintenance', 'known_fact_exchange'],
    locations: ['tiepu', 'jiushi'], scope: { kind: 'town' }, status: 'pending_runtime_review' },
  { id: 'p1_wang_rule_life', npcId: 'wangzhanggui', permissions: ['rule_life', 'station_maintenance', 'known_fact_exchange'],
    locations: ['jiushi'], scope: { kind: 'town' }, status: 'pending_runtime_review' },
  { id: 'p1_villager_rule_life', npcId: 'custom_npc_qingshi_villager', permissions: ['rule_life', 'rule_move', 'station_maintenance', 'known_fact_exchange'],
    locations: ['zhenzhong', 'jiushi'], scope: { kind: 'town' }, status: 'pending_runtime_review' },
  { id: 'p1_grocer_rule_life', npcId: 'custom_npc_qingshi_grocer', permissions: ['rule_life', 'station_maintenance', 'known_fact_exchange'],
    locations: ['zhenzhong'], scope: { kind: 'town' }, status: 'pending_runtime_review' },
  { id: 'p1_patrol_rule_life', npcId: 'qingyun_qingshi_patrol', permissions: ['rule_life', 'rule_move', 'patrol_observation', 'known_fact_exchange'],
    locations: ['beimen', 'guandao'], scope: { kind: 'sect', sectId: 'qingyun' }, status: 'pending_runtime_review' },
] as const satisfies readonly RuleGrantDraft[];

/** Authoring plan only; actual NpcDef creation and original registry installation belong to P3. */
export const NPC_PILOT_AUTHORING = [
  { definitionRef: 'qingshi_villager_v1', npcId: 'custom_npc_qingshi_villager', name: '林苗',
    origin: '青石镇', occupation0: '村民', home: 'zhenzhong', realm0: 0, legacyTier: 1 },
  { definitionRef: 'qingshi_grocer_v1', npcId: 'custom_npc_qingshi_grocer', name: '周穗',
    origin: '青石镇', occupation0: '杂货商', home: 'zhenzhong', realm0: 0, legacyTier: 1 },
  { definitionRef: 'qingshi_patrol_v1', npcId: 'qingyun_qingshi_patrol', name: '石行舟',
    origin: '青石镇', occupation0: '巡逻弟子', home: 'beimen', realm0: 0, legacyTier: 1 },
] as const;
