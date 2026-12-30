/**
 * 「规则 + 大模型」随机世界模块注册表与统一开关中枢（零 DB / IO 依赖）。
 *
 * 设计目的：
 * 1. 所有随机世界子模块（动态 NPC 人设深化、角色命格词条、周期小镇风貌、核心宗门风波、
 *    江湖随机小宗门、托管日常 AI、奇遇提案演绎）均在此集中登记其环境变量开关、AI kind、
 *    槽位与可调参数；
 * 2. 关闭任一模块的 AI 开关（设为 `0`）时，对应模块自动静默退回规则兜底，游戏主循环、
 *    存储与数值结算 100% 正常运行，便于灰度、降本或分模块调试；
 * 3. 提供只读诊断快照 `worldModulesSnapshot()`，供运维/接口/验收脚本一键核查当前生效风格与模块状态。
 */
import { activeWorldStyle, listWorldStyleIds } from '../domain/world-style-guards.ts';

export type WorldModuleId =
  | 'dynamic_npc'
  | 'player_traits'
  | 'town_gazette'
  | 'sect_affairs'
  | 'dynamic_sects'
  | 'hidden_clans'
  | 'dynamic_map'
  | 'living_npc_voice'
  | 'host_daily_ai'
  | 'free_encounter';

export interface WorldModuleDescriptor {
  readonly id: WorldModuleId;
  readonly label: string;
  readonly phase: string;
  readonly envFlag: string;
  readonly aiKinds: readonly string[];
  readonly slot: 'fast' | 'narrative' | 'judge' | 'mixed';
  readonly fallbackDesc: string;
}

export const WORLD_MODULE_REGISTRY: readonly WorldModuleDescriptor[] = Object.freeze([
  Object.freeze({
    id: 'dynamic_npc',
    label: '动态偶遇活人与冻结人设',
    phase: '阶段一',
    envFlag: 'WORLD_MOD_DYNAMIC_NPC_AI',
    aiKinds: ['npc_persona_seed'],
    slot: 'fast',
    fallbackDesc: '关闭 AI 时保留规则外貌/口吻/执念池并继承 persona_hint'
  }),
  Object.freeze({
    id: 'player_traits',
    label: '角色先天命格与后天词条',
    phase: '阶段二',
    envFlag: 'WORLD_MOD_PLAYER_TRAITS_AI',
    aiKinds: ['player_trait_forge'],
    slot: 'fast',
    fallbackDesc: '关闭 AI 时保留规则词条名、批注、伏笔与全部检定/托管数值'
  }),
  Object.freeze({
    id: 'town_gazette',
    label: '周期小镇随机风貌与流言',
    phase: '阶段三',
    envFlag: 'WORLD_MOD_TOWN_GAZETTE_AI',
    aiKinds: ['town_gazette'],
    slot: 'fast',
    fallbackDesc: '关闭 AI 时保留按世界变量加权抽出的规则镇志与温和倍率修正'
  }),
  Object.freeze({
    id: 'sect_affairs',
    label: '核心宗门周期动态风波',
    phase: '阶段四·上',
    envFlag: 'WORLD_MOD_SECT_AFFAIRS_AI',
    aiKinds: ['sect_affair_gen'],
    slot: 'fast',
    fallbackDesc: '关闭 AI 时保留规则周期通告、同门议论与宗门环境修正'
  }),
  Object.freeze({
    id: 'dynamic_sects',
    label: '江湖随机中小宗门与洞府',
    phase: '阶段四·下',
    envFlag: 'WORLD_MOD_DYNAMIC_SECTS_AI',
    aiKinds: ['dynamic_sect_forge'],
    slot: 'fast',
    fallbackDesc: '关闭 AI 时保留按 worldSeed 确定的规则名号、祖训、门主与拜山论道'
  }),
  Object.freeze({
    id: 'hidden_clans',
    label: '隐世家族与半隐匿客卿',
    phase: '阶段五',
    envFlag: 'WORLD_MOD_HIDDEN_CLANS_AI',
    aiKinds: ['hidden_clan_forge'],
    slot: 'fast',
    fallbackDesc: '关闭 AI 时保留按 worldSeed 确定的隐世氏族、家主长老、家规秘闻与客卿密托'
  }),
  Object.freeze({
    id: 'dynamic_map',
    label: '固定主干外围动态地界生长',
    phase: '阶段六',
    envFlag: 'WORLD_MOD_DYNAMIC_MAP_AI',
    aiKinds: ['dynamic_place_forge'],
    slot: 'fast',
    fallbackDesc: '关闭 AI 时保留规则拓扑、锚点门禁/生态继承、深处奇物与确定性古风地名白描兜底'
  }),
  Object.freeze({
    id: 'living_npc_voice',
    label: '活世界 NPC 叙事润色（续信/纠纷/衣钵/挚交宿敌）',
    phase: '活世界扩展',
    envFlag: 'WORLD_MOD_LIVING_NPC_VOICE_AI',
    aiKinds: ['living_npc_voice'],
    slot: 'fast',
    fallbackDesc: '关闭 AI 或超时/校验拒收时静默保留已落库的规则模板原文，零数值影响'
  }),
  Object.freeze({
    id: 'host_daily_ai',
    label: '托管日常起心动念与途中手记',
    phase: '基础扩展',
    envFlag: 'HOST_DAILY_AI_ENABLED',
    aiKinds: ['host_daily_intent', 'host_travel_note'],
    slot: 'fast',
    fallbackDesc: '关闭 AI 时完全按规则加权随机执行托管日常并跳过途中手记'
  }),
  Object.freeze({
    id: 'free_encounter',
    label: '随机奇遇提案与结果演绎',
    phase: '核心主链',
    envFlag: 'WORLD_MOD_FREE_ENCOUNTER_AI',
    aiKinds: ['free_encounter_proposal', 'free_encounter_result'],
    slot: 'mixed',
    fallbackDesc: '关闭或超时/拒收时无缝回退固定奇遇池与已落库规则事实文本'
  })
]);

const MODULE_BY_ID: ReadonlyMap<WorldModuleId, WorldModuleDescriptor> = new Map(
  WORLD_MODULE_REGISTRY.map(m => [m.id, m])
);

/** 检查某随机世界模块的 AI 深化开关是否开启（默认全部开启，环境变量设为 `'0'` 即可单独关闭）。 */
export function isWorldModuleAiEnabled(id: WorldModuleId): boolean {
  const desc = MODULE_BY_ID.get(id);
  if (!desc) return true;
  if (typeof process === 'undefined') return true;
  return process.env[desc.envFlag] !== '0';
}

function boundedIntEnv(name: string, fallback: number, min: number, max: number): number {
  if (typeof process === 'undefined') return fallback;
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

/** 检查动态长图总功能开关是否开启（默认开启；设为 `'0'` 时关闭并回退滞留玩家至锚点）。 */
export function isDynamicMapEnabled(): boolean {
  if (typeof process === 'undefined') return true;
  return process.env.WORLD_MOD_DYNAMIC_MAP !== '0';
}

/** 检查动态地界 AI 水墨生图开关是否开启（默认关闭；配好生图模型后设为 `'1'` 启用，未开时自动使用内置水墨 SVG 卷轴）。 */
export function isDynamicMapImageAiEnabled(): boolean {
  if (typeof process === 'undefined') return false;
  return process.env.WORLD_MOD_DYNAMIC_MAP_IMAGE_AI === '1';
}

/** 获取各随机世界模块的可调周期/数量参数（安全上下限钳制，默认值与核心规则常量一致）。 */
export function worldModuleTunables(): {
  townGazetteCycleDays: number;
  sectAffairCycleDays: number;
  dynamicSectCount: number;
  dynamicMapMaxBranches: number;
  dynamicMapMaxNodes: number;
  dynamicMapMaxPerZoneNodes: number;
  dynamicMapDailyCapPerPlayer: number;
} {
  return {
    townGazetteCycleDays: boundedIntEnv('WORLD_TOWN_GAZETTE_CYCLE_DAYS', 3, 1, 14),
    sectAffairCycleDays: boundedIntEnv('WORLD_SECT_AFFAIR_CYCLE_DAYS', 4, 1, 14),
    dynamicSectCount: boundedIntEnv('WORLD_DYNAMIC_SECT_COUNT', 3, 1, 4),
    dynamicMapMaxBranches: boundedIntEnv('WORLD_DYNAMIC_MAP_MAX_BRANCHES', 12, 1, 16),
    dynamicMapMaxNodes: boundedIntEnv('WORLD_DYNAMIC_MAP_MAX_NODES', 24, 2, 32),
    dynamicMapMaxPerZoneNodes: boundedIntEnv('WORLD_DYNAMIC_MAP_MAX_PER_ZONE', 4, 1, 6),
    dynamicMapDailyCapPerPlayer: boundedIntEnv('WORLD_DYNAMIC_MAP_DAILY_CAP_PER_PLAYER', 1, 1, 3)
  };
}

export interface WorldModuleStatusView {
  id: WorldModuleId;
  label: string;
  phase: string;
  envFlag: string;
  aiEnabled: boolean;
  aiKinds: readonly string[];
  slot: WorldModuleDescriptor['slot'];
  fallbackDesc: string;
}

export interface LivingNpcPluginDescriptor {
  readonly id: string;
  readonly layer: 'domain' | 'game';
  readonly label: string;
  readonly envFlag: string;
  readonly description: string;
}

export const LIVING_NPC_PLUGIN_REGISTRY: readonly LivingNpcPluginDescriptor[] = Object.freeze([
  Object.freeze({
    id: 'dynamic_parity',
    layer: 'domain',
    label: '动态活人平权（作息/执念目标/机缘成长）',
    envFlag: 'LIVING_NPC_MOD_DYNAMIC_PARITY',
    description: '动态落户活人纳入夜间作息、执念映射行动目标并开放确定性机缘破境'
  }),
  Object.freeze({
    id: 'intent_executors',
    layer: 'domain',
    label: '自主意图执行器（目标/回避/求助/递话）',
    envFlag: 'LIVING_NPC_MOD_INTENT_EXECUTORS',
    description: '为 NpcIntent 扩展 persist_goal / avoid / seek_help / give_hint 规则执行器'
  }),
  Object.freeze({
    id: 'mood_and_goals',
    layer: 'domain',
    label: '心绪波动与商价联动',
    envFlag: 'LIVING_NPC_MOD_MOOD_AND_GOALS',
    description: '按权威事件波动并缓回 NPC 心绪，联动对话态与温和熟客/心绪报价'
  }),
  Object.freeze({
    id: 'world_migration',
    layer: 'domain',
    label: '天下大势空间迁徙',
    envFlag: 'LIVING_NPC_MOD_WORLD_MIGRATION',
    description: '商路险恶时谨慎行人回撤安全城镇，坊市繁荣时行商散修向市集汇聚'
  }),
  Object.freeze({
    id: 'lifecycle_metabolism',
    layer: 'domain',
    label: '生老病死与人口新陈代谢',
    envFlag: 'LIVING_NPC_MOD_LIFECYCLE_METABOLISM',
    description: '启用寿终坐化与闲置动态活人远游离境，自然腾出动态人口名额并留传闻'
  }),
  Object.freeze({
    id: 'entity_ledger',
    layer: 'domain',
    label: '轻量实体账本（财力/伤势/持有物/库存）',
    envFlag: 'LIVING_NPC_MOD_ENTITY_LEDGER',
    description: '维护 NPC 灵石档位、伤势与缓愈、关键持有物及商铺周期供货状态'
  }),
  Object.freeze({
    id: 'bond_proactive',
    layer: 'game',
    label: '挚交与宿敌主动因果',
    envFlag: 'LIVING_NPC_MOD_BOND_PROACTIVE',
    description: '挚交静修来访与急难捎药，宿敌野外截阻与暗中散播恶语'
  }),
  Object.freeze({
    id: 'dynamic_letters',
    layer: 'game',
    label: '事件驱动动态续信',
    envFlag: 'LIVING_NPC_MOD_DYNAMIC_LETTERS',
    description: '随突破、远游、城镇危局、受伤与里程碑寄出带冷却的动态续信'
  }),
  Object.freeze({
    id: 'entity_sync',
    layer: 'game',
    label: '实体账本交互联动',
    envFlag: 'LIVING_NPC_MOD_ENTITY_SYNC',
    description: '赠礼入账、疗伤丹治伤加羁绊、竞拍入账与熟客报价联动'
  }),
  Object.freeze({
    id: 'npc_rivalry',
    layer: 'domain',
    label: 'NPC 间恩怨冲突与调停站队',
    envFlag: 'LIVING_NPC_MOD_NPC_RIVALRY',
    description: 'NPC 间基于信任分歧产生真实纠纷事件，玩家可当场劝和调停或选边站队'
  }),
  Object.freeze({
    id: 'npc_succession',
    layer: 'domain',
    label: '寿终衣钵承接与旧物托付',
    envFlag: 'LIVING_NPC_MOD_NPC_SUCCESSION',
    description: 'NPC 寿终或远游后将标志旧物与未竟执念托付给亲近继承人并留世间传承'
  }),
  Object.freeze({
    id: 'npc_craft_service',
    layer: 'domain',
    label: '实体缺料悬赏与带料定制',
    envFlag: 'LIVING_NPC_MOD_NPC_CRAFT_SERVICE',
    description: '依据实体账本缺料/伤势自动发悬赏，并支持向药师/铁匠/道士带料定制丹器符箓'
  }),
  Object.freeze({
    id: 'npc_gathering',
    layer: 'domain',
    label: '节令集市与论道雅集',
    envFlag: 'LIVING_NPC_MOD_NPC_GATHERING',
    description: '按世界节律开启坊市大集、茶话雅集与回春义诊，吸引游方活人白昼共聚并支持玩家赴会互动'
  }),
  Object.freeze({
    id: 'npc_mentorship',
    layer: 'domain',
    label: '名师指点与师徒传承脉络',
    envFlag: 'LIVING_NPC_MOD_NPC_MENTORSHIP',
    description: '在资深匠师与后辈活人间结成师徒脉络（衣钵优先承接），并支持玩家当面请益获修为与师承印记'
  }),
  Object.freeze({
    id: 'npc_rumor_network',
    layer: 'domain',
    label: '市井风闻与熟人打听网',
    envFlag: 'LIVING_NPC_MOD_NPC_RUMOR_NETWORK',
    description: '采撷公开活世界事实并在同地活人间口耳相传，玩家可向在场镇民打听江湖风闻与故人动向'
  }),
  Object.freeze({
    id: 'npc_companion_travel',
    layer: 'domain',
    label: 'NPC 结伴出行与同行漫游',
    envFlag: 'LIVING_NPC_MOD_NPC_COMPANION_TRAVEL',
    description: '游方活人结成商旅/采药/巡防/访道结伴小队沿路网协同前行，玩家可沿途护持同行'
  }),
  Object.freeze({
    id: 'npc_faction_dynamics',
    layer: 'domain',
    label: '帮派势力互动与江湖立契',
    envFlag: 'LIVING_NPC_MOD_NPC_FACTION_DYNAMICS',
    description: '联动郡府、坊市、黑风寨、宗门与散修演化实时帮派交互，玩家可助阵/说合/反制并撬动世局'
  }),
  Object.freeze({
    id: 'living_npc_voice',
    layer: 'game',
    label: '活世界 NPC 事件 AI 润色层',
    envFlag: 'WORLD_MOD_LIVING_NPC_VOICE_AI',
    description: '按需对动态续信、纠纷调停、寿终衣钵、挚交宿敌及雅集/指点/风闻台词做防幻觉快模型润色（失败回退规则原文）'
  })
]);

const LIVING_NPC_PLUGIN_BY_ID = new Map(LIVING_NPC_PLUGIN_REGISTRY.map(p => [p.id, p]));

/** 检查活世界 NPC 插件生态总开关与单个子插件是否启用（默认全开，`=0` 关闭）。 */
export function isLivingNpcPluginFlagEnabled(id: string): boolean {
  if (typeof process === 'undefined') return true;
  if (process.env.LIVING_NPC_ECOSYSTEM === '0') return false;
  const desc = LIVING_NPC_PLUGIN_BY_ID.get(id);
  if (!desc) return true;
  return process.env[desc.envFlag] !== '0';
}

/** 列出所有被环境变量关闭的活世界 NPC 子插件 ID（供 runtime 装配注入）。 */
export function disabledLivingNpcPluginsFromEnv(): string[] {
  if (typeof process === 'undefined') return [];
  return LIVING_NPC_PLUGIN_REGISTRY
    .filter(p => process.env[p.envFlag] === '0')
    .map(p => p.id);
}

export interface LivingNpcPluginStatusView {
  id: string;
  layer: 'domain' | 'game';
  label: string;
  envFlag: string;
  enabled: boolean;
  description: string;
}

export interface WorldModulesSnapshot {
  style: {
    activeId: string;
    activeLabel: string;
    genreLabel: string;
    availableIds: string[];
  };
  tunables: ReturnType<typeof worldModuleTunables>;
  modules: WorldModuleStatusView[];
  livingNpcPlugins: LivingNpcPluginStatusView[];
}

/** 输出当前生效的题材风格、模块开关与可调参数只读快照（零密钥，可安全下发或用于诊断）。 */
export function worldModulesSnapshot(): WorldModulesSnapshot {
  const style = activeWorldStyle();
  return {
    style: {
      activeId: style.id,
      activeLabel: style.label,
      genreLabel: style.voice.genreLabel,
      availableIds: listWorldStyleIds()
    },
    tunables: worldModuleTunables(),
    modules: WORLD_MODULE_REGISTRY.map(m => ({
      id: m.id,
      label: m.label,
      phase: m.phase,
      envFlag: m.envFlag,
      aiEnabled: isWorldModuleAiEnabled(m.id),
      aiKinds: m.aiKinds,
      slot: m.slot,
      fallbackDesc: m.fallbackDesc
    })),
    livingNpcPlugins: LIVING_NPC_PLUGIN_REGISTRY.map(p => ({
      id: p.id,
      layer: p.layer,
      label: p.label,
      envFlag: p.envFlag,
      enabled: isLivingNpcPluginFlagEnabled(p.id),
      description: p.description
    }))
  };
}
