/**
 * World Repository —— 世界共享状态的落库与载入（RB-03）。
 *
 * 背景：`world_meta` / `world_npcs` 两张表从 M0 就建好了，却一直零引用 ——
 * 世界全活在 `runtime.ts` 的内存单例里，重启即回档（时辰归零、NPC 回原位、
 * 李慕白耐心回到 100），而玩家数据却留着 → **状态错位**（审计 P0-6 指出的连带后果）。
 *
 * 落点：
 *  - `world_meta`  存 day / hour / tick / seeded / rumors(JSON) 这类标量与时序，
 *                  **以及 M4 的 5 个世界变量（键 `var:<name>`）**，
 *                  **M5-B（T-049）的人物定义快照（`npcdef:<id>`）**，
 *                  **M5-C（T-050）少数必须跨重启的世界真值（`fact:<id>`）**。
 *  - `world_npcs`  存每个 NPC 的 loc / mood / last / moved，tier3 的 patience / departed，
 *                  M4 的关系 relation / 记忆 memory（**M5-C / T-053 起含 episodic / core 两层**，
 *                  **T-054 起 relation 是多维 `RelationVec`，旧数字载入即归一**），
 *                  **M5-B（T-072）的 Runtime State：tier / persistence / realm / activity**，
 *                  **M5-C（T-050）的知识 knowledge**，
 *                  **T-187 的 NPC 之间交情 ties**（`{对方npcId:{fam,trust,lastTick}}`，上限 8）。
 *
 * ⚠️ 三条 KV（`var:` / `npcdef:` / `fact:`）**都不是表**，加键零迁移 ——
 * 但它们的**JSON 形状只允许在 domain 里定义一次**（`normalizeVars` /
 * `parsePersistentDef` / `parseStoredFact`），本文件只负责搬运。
 *
 * 调用时机：`bootstrap()` 载入；每次 action 之后由 runtime 保存；
 * **M4 起世界时钟每次演化之后也由 runtime 保存**（见 game/runtime.ts 的 evolveWorldOnce）。
 */
import { BACKGROUND_META_KEY, parseBackgroundAccount } from '../../domain/background-events.ts';
import { SOCIAL_EXCHANGE_KEY,parseSocialLedger,serializeSocialLedger } from '../../domain/living-world/social-exchange.ts';
import { DAILY_LIFE_KEY,parseDailyLedger,serializeDailyLedger } from '../../domain/npc-daily-ledger.ts';
import {NPC_INTENT_QUOTA_KEY,decodeIntentQuota,serializeIntentQuota} from '../../domain/npc-intent-quota.ts';
import { backgroundAccountFromEvents } from './event-repo.ts';
import { currentTransactionContext, getDb } from '../driver.ts';
import type {
  FactStoredValue, IncidentKind, IncidentRecord, NpcPersistentDef, NpcPersistence, NpcTier, Rumor,
  WorldState, WorldVarKey, NpcState
} from '../../domain/types.ts';
import { WORLD_VAR_KEYS } from '../../domain/types.ts';
/* ★ T-049：人物定义快照的**唯一序列化口径**（同一个 KV 不许两套 JSON 形状） */
import { parsePersistentDef, serializePersistentDef } from '../../domain/npc-identity.ts';
import { NPCS } from '../../domain/world-data.ts';
import { parsePeerGrowth, PEER_GROWTH_META_KEY } from '../../domain/sect-peer-growth.ts';
import { adoptNpcRealmBaselines, parseNpcRealmAdoptions, NPC_REALM_BASELINES_KEY } from '../../domain/npc-realm-baseline.ts';
import {isWorldNpcFacade} from '../../domain/npc-world-facades.ts';
import { syncMissingStaticNpcs } from '../../domain/store.ts';
import { deferredChapter2CastId } from '../../domain/data/sects.ts';
import { staticNpcDef, assertPersistedNpcAuthor, authoredNpcDef } from '../../domain/npc-registry.ts';
import { DEFAULT_WORLD_SEED, worldSeedOf } from '../../domain/store.ts';
// Profile owners restore their own world-specific baselines after loading. A cached facade
// from another in-process world must never migrate this world's saved identity or realm.
const staticRealmAuthors = () => Object.fromEntries(Object.entries(NPCS).filter(([id])=>!isWorldNpcFacade(id)));
import { clampVar, normalizeVars } from '../../domain/data/world-vars.ts';
import { parseChapter2Clock } from '../../domain/chapter2-tick.ts';
import { CHAPTER2_CLOCK_KEY, CHAPTER2_VAR_KEYS, type Chapter2VarKey } from '../../domain/data/chapter2-world.ts';
import { SCOPED_WORLD_META_KEY, updateWorldScope, worldScopeValues } from '../../domain/scoped-world.ts';
import { SECT_RUMOR_META_KEY,parseSectRumorAccounts } from '../../domain/sect-rumor.ts';
/* ★ C2-46：宗门近况账（坏数据 fail closed，不静默修复） */
import { SECT_BULLETIN_META_KEY, parseSectBulletinAccounts } from '../../domain/sect-bulletin.ts';
function storedSectBulletins(raw: string | undefined) {
  if (raw === undefined) return {};
  const sectBulletins = parseSectBulletinAccounts(raw);
  if (!sectBulletins) throw Error('sect_bulletin_storage_invalid');
  return { sectBulletins };
}
/* ★ SITUATION-v2：局势账（坏数据 fail closed） */
import { SITUATION_META_KEY, parseSituationState } from '../../domain/situation.ts';
function storedSituation(raw: string | undefined) {
  if (raw === undefined) return {};
  const situation = parseSituationState(raw);
  if (!situation) throw Error('situation_storage_invalid');
  return { situation };
}
function storedSectRumors(raw:string|undefined){
  if(raw===undefined)return {};
  const sectRumors=parseSectRumorAccounts(raw);if(!sectRumors)throw Error('sect_rumor_storage_invalid');return {sectRumors};
}
import { parseStoredScopedWorldAccounts } from '../../domain/sect-world-state.ts';
import { worldScopeDefinitions } from '../../domain/data/sect-world-scopes.ts';
function storedScopedWorld(raw: string | undefined) {
  if (raw === undefined) return {};
  const scopedWorld = parseStoredScopedWorldAccounts(raw, worldScopeDefinitions());
  if (!scopedWorld) throw Error('scope_storage_invalid');
  return { scopedWorld };
}
/** Commit independently scoped sect deltas, leaving the live world untouched until the owning transaction commits. */
export function persistSectScopeDeltas(world: WorldState, sectIds: readonly string[], key: Chapter2VarKey, delta: number) {
  currentTransactionContext();
  const db = getDb();
  const raw = (db.prepare('SELECT value FROM world_meta WHERE key=?').get(SCOPED_WORLD_META_KEY) as { value: string } | undefined)?.value;
  const draft: WorldState = { ...world, vars: { ...world.vars }, scopedWorld: storedScopedWorld(raw).scopedWorld };
  const defs = worldScopeDefinitions();
  const changes: Record<string, { before: number; after: number }> = {};
  for (const id of sectIds) {
    const scope = `sect:${id}` as const;
    const before = worldScopeValues(draft, scope, defs)[key];
    if (before === undefined || !defs[scope]?.variableKeys.includes(key)) throw Error('world_incident_scope_invalid');
    const after = clampVar(before + delta);
    updateWorldScope(draft, scope, { [key]: after }, undefined, defs);
    changes[id] = { before, after };
  }
  const put = db.prepare('INSERT INTO world_meta (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
  put.run(SCOPED_WORLD_META_KEY, JSON.stringify(draft.scopedWorld));
  if (draft.chapter2Clock) put.run(CHAPTER2_CLOCK_KEY, JSON.stringify(draft.chapter2Clock));
  const vars: Partial<Record<Chapter2VarKey, number>> = {};
  for (const k of CHAPTER2_VAR_KEYS) if (world.vars[k] !== draft.vars[k]) {
    vars[k] = draft.vars[k];
    put.run('var:' + k, String(draft.vars[k]));
  }
  return { changes, vars, scopedWorld: draft.scopedWorld!, chapter2Clock: draft.chapter2Clock };
}
/* ★ C2-62：封印账（坏数据 fail closed，不静默修复） */
import { SEAL_META_KEY, parseSealLedger } from '../../domain/seal/state.ts';
import { STORY_CLOSEOUT_KEY, parseStoryCloseout, serializeStoryCloseout } from '../../domain/story-closeout.ts';
function storedSeal(raw: string | undefined) {
  if (raw === undefined) return {};
  const seal = parseSealLedger(raw);
  if (!seal) throw Error('seal_storage_invalid');
  return { seal };
}
import { parseFacilityAccounts, serializeFacilityAccounts } from '../../domain/sect-construction.ts';
import { parseDeedColumn, serializeDeeds } from '../../domain/deeds.ts';
import { DEFAULT_SECT_ID, configuredSectPeer } from '../../domain/data/sects.ts';
import { parseSectPeerNeed } from '../../domain/sect-peer-life.ts';
import { parseCurrentGoals, validRuntimeIdentityText } from '../../domain/npc-runtime-identity.ts';
import { parseRandomNpcBinding } from '../../domain/random-npc-scope.ts';
function storedFacilities(raw: string | undefined) {
  if (!raw) return {};
  let accounts;
  try { accounts = parseFacilityAccounts(JSON.parse(raw)); } catch { accounts = parseFacilityAccounts(undefined); }
  return { sectFacilityAccounts: accounts, ...(accounts[DEFAULT_SECT_ID] ? { sectFacilities: accounts[DEFAULT_SECT_ID] } : {}) };
}
/* ★ T-048：写库时要问"这个 NPC 现在是哪一档"（transient 不落库）。
   问注册表而不是自己判 —— "当前值只有一个真相"（D-051 决策二）。 */
import { npcDefOf } from '../../domain/npc-registry.ts';
/* ★ T-050：世界真值（stored）与 NPC 知识的**唯一序列化口径**都在 domain/facts.ts —— 
   同一个 KV / 同一列不许有两套 JSON 形状（D-054 决策一收掉 identity 那套快照的同一条理由）。 */
import {
  KNOWLEDGE_ORIGIN_MIGRATION_KEY,
  parseKnowledgeColumn, parseStoredFact, serializeKnowledge, serializeStoredFact
} from '../../domain/facts.ts';
/* ★ T-053：记忆的**唯一序列化口径**（分层 · 上界 · 确定性排序）在 domain/npc-memory.ts ——
   同一列不许有两套 JSON 形状（同 identity / knowledge 那两条"唯一口径"纪律）。 */
import { parseMemoryColumn, serializeMemory } from '../../domain/npc-memory.ts';
/* ★ T-054：关系的**唯一序列化口径**（旧数字 → RelationVec 的兼容归一 · 逐轴夹取）在 domain/relations.ts ——
   同一列不许有两套 JSON 形状（同 memory / knowledge / identity 那几条"唯一口径"纪律）。 */
import { parseRelationColumn, serializeRelation } from '../../domain/relations.ts';
import { factDef } from '../../domain/data/facts.ts';
/* ★ T-057：模拟时钟锚点。`RULES_VERSION` 是"这段演化按哪一版规则跑"的唯一真相，
   `evolutionSeqOf` 是惰性字段的唯一读取口（缺省 0）。 */
import { RULES_VERSION, LEGACY_RULES_VERSION, evolutionSeqOf } from '../../domain/lod.ts';
/* ★ T-056：世界演化状态的**唯一序列化口径**在 domain/world-evolution.ts ——
   同一份 JSON 形状不许有两处实现（同 identity / knowledge / memory / relation 的纪律）。 */
import { anchorEvolutionState, parseEvolutionState, serializeEvolutionState } from '../../domain/world-evolution.ts';
/* ★ T-095：事件记录的唯一序列化口径 */
import { INCIDENT_META_PREFIX, parseIncident, serializeIncident } from '../../domain/incident.ts';
/* ★ T-058：QuestOpportunity 队列与去重账本的**唯一序列化口径**在 domain/quest-opportunity.ts ——
   同一份 JSON 形状不许有两处实现（同 identity / knowledge / memory / relation / evolution 的纪律）。
   读取侧还多一条**按当前刻过滤**：`now >= expiresAt` 的条目不载回来（重启 ≡ 再跑一次到期清理）。 */
import {
  parseOpportunityColumn, parseOpportunityLedgerColumn,
  serializeOpportunities, serializeOpportunityLedger
} from '../../domain/quest-opportunity.ts';
/* ★ SOC / T-155：社会场景的**唯一序列化口径**在 domain/social-scene.ts ——
   同一个 KV 不许两套 JSON 形状（同 identity / knowledge / memory / relation / evolution 的纪律）。
   读取侧同样**按当前刻过滤**：`now >= expiresAt` 的不载回来（重启 ≡ 再跑一次到期清理）。 */
import { parseSceneColumn, serializeScenes } from '../../domain/social-scene.ts';
/* ★ T-181：NPC 近况线的解析 / 序列化（库里的值不可信，过 domain 的闭集解析器） */
import { parseNpcLife, serializeNpcLife } from '../../domain/npc-life.ts';
/* ★ T-187：交情的**唯一序列化口径**在 domain/npc-ties.ts（同 relation / memory / knowledge 的纪律） */
import { parseTiesColumn, serializeTies } from '../../domain/npc-ties.ts';
import { parseWeights } from '../../domain/personality.ts';
/* ★ T-188：告示的唯一序列化口径在 domain/notice.ts（同 socialScenes / questOpportunities 的纪律） */
import { parseNoticeColumn, serializeNotices } from '../../domain/notice.ts';
/* ★ T-191：机缘自述账（world_meta 的 fortune_tales 键） */
import { parseFortuneTales, serializeFortuneTales } from '../../domain/fortune-tale.ts';
/* ★ 模块化活世界 NPC 轻量实体账本（world_meta 的 living_npc_entities 键） */
import {
  LIVING_NPC_ENTITIES_META_KEY,
  parseLivingNpcEntities,
  serializeLivingNpcEntities
} from '../../domain/living-npc/plugins/entity-ledger.ts';
import {
  LIVING_NPC_STAGE2_META_KEY,
  parseLivingNpcStage2,
  serializeLivingNpcStage2
} from '../../domain/living-npc/stage2-store.ts';
import {
  LIVING_NPC_STAGE3_META_KEY,
  parseLivingNpcStage3,
  serializeLivingNpcStage3
} from '../../domain/living-npc/stage3-store.ts';
/* ★ PERF-P1：**增量落库**所需的脏集合。它是 domain 层的纯内存账本（WeakMap），
   本文件是它的唯一消费者 —— "写库要写哪些行"由它决定，不再由"全枚举"决定。 */
import { changeSetOf, clearPersistenceTracking } from '../../domain/persistence-change.ts';
/* ★ PERF-P1：只诊断的计数（用户 §二十四）。它**不参与任何业务判断**，也不进 WorldState。 */
import { bump, persistenceStatsEnabled } from '../persistence-stats.ts';

const META_KEYS = ['seed', 'day', 'hour', 'tick', 'seeded', 'rumors'] as const;

/**
 * 世界变量在 `world_meta` 里的键前缀。
 *
 * 为什么加世界变量**不需要迁移**：`world_meta` 本来就是通用 key-value 表，
 * 加一个变量 = 加一个键，不涉及任何 DDL。这是 T-024 拆解时**现读 schema 确认的**
 * 事实，不是假设 —— 所以「零迁移」这句话有依据，也有守卫
 * （tests/db.test.ts 的「旧档没有 var:* 键也能载入」那条）。
 */
const VAR_PREFIX = 'var:';

/**
 * 持久 NPC 的**人物定义快照**在 `world_meta` 里的键前缀（架构 §5.6）。
 *
 * `npcdef:<npcId>` → `serializePersistentDef()` 的 JSON（identity + personality + promotedAt + reason）。
 *
 * 为什么仍然是 KV 而不是一张新表：`world_meta` 本来就是通用 KV（同 `seed` / `var:<key>`），
 * 加键零迁移、不加列、不动 schema —— 而"每个持久路人一条 definition"这种量级（≤32）
 * 完全不需要一张表（T-046 定契约时就按这个方向记的，T-049 只是接上写入侧）。
 */
const NPCDEF_PREFIX = 'npcdef:';

/**
 * 恢复持久 NPC 时，**没有运行时行**（`world_npcs` 那一行缺失）时的兜底落点。
 *
 * 什么时候会发生：`saveWorld` 依次写 `world_meta` 与 `world_npcs`，**没有显式事务** ——
 * 进程在两次写之间挂掉，就会留下"有 npcdef、没有行"的残余。
 *
 * 为什么兜底在**镇中心**而不是"干脆丢掉这个人"：
 *   · 丢掉 = 世界把他忘了，而"他被记住"正是 promote 的全部意义；
 *   · 兜底在酒肆（新玩家出生地）至少让他**可见、可交谈、可继续积累因果**，
 *     而运行时会随着下一次 save 把真实位置补回来（玩家再遇到他时他还在这条线上）。
 * 这是**明确的降级**，不是静默修补 —— 有一条定向测试钉着它。
 */
const RECOVERED_NPC_LOC = 'jiushi';

/**
 * **`stored` 世界真值**在 `world_meta` 里的键前缀（M5-C / T-050，架构 §9.3）。
 *
 * `fact:<factId>` → `serializeStoredFact()` 的 JSON（`{truth, since?}`）。
 *
 * 为什么又是 KV 而不是一张 `world_facts` 表：D-040 已经定了"先走不加表那条路" ——
 * 只有 `canon`（在代码里）/ `derived`（现算）/ `stored`（少数要跨重启的）三种，
 * 而最后一种在 Alpha 的量级是个位数量级。加表要迁移，加键不用。
 *
 * ⚠️ 只写、不删（同 `var:*` / `npcdef:*` 的既有口径）；
 * ⚠️ 读的时候**只认登记为 `stored` 的 factId** —— 给 `canon` / `derived` 写 KV
 * 等于造出第二个真值来源（见 `domain/facts.setStoredFact` 的同一条理由）。
 */
const FACT_PREFIX = 'fact:';

/**
 * ★ **M5-D / T-057：模拟时钟锚点**（`world_meta` 的 `sim_clock` 键）。
 *
 * ```jsonc
 * { "rulesVersion": 2, "evolution": 137 }
 * ```
 *
 * ## 为什么必须落库（不能每次重启从 0 起）
 *
 * `evolutionSeq` 是 NPC movement / action 的**随机逻辑槽位**（见 `domain/lod.ts`）。
 * 它若不落库，进程每次重启都会从 0 重排计划 —— 同一个 NPC 的走动机会会被**重放**，
 * 于是"重启"这个动作本身改变了世界轨迹。而 `rulesVersion` 必须一起存，
 * 否则"换了规则要给游标换锚点"这件事就没有判据。
 *
 * ## 三条口径（逐条对应施工裁决 5）
 *
 * 1. **升级归零只发生一次**：库里版本 `< RULES_VERSION` ⇒ `evolution` 归零**并立刻
 *    把新版本写回**（下一次 save 就会写）。所以第二次重启读到的是**当前版本**，
 *    不会再归零 —— "服务器每次 restart 都归零"在结构上被排除了。
 * 2. **旧档没有这个键** ⇒ 用安全默认值：`{ rulesVersion: LEGACY, evolution: 0 }`
 *    ⇒ 触发一次归零（不拿 `world.tick` 冒充历史演化次数）。
 * 3. **坏值当成没写过**（同 `num()` / 各 `parseXColumn` 的口径）：坏数据不能让世界载不进来。
 *
 * ⚠️ 它**只**存"不可可靠重建的锚点"。`active/sleeping`、`nextWakeTick`、
 * 每 NPC 的到期槽位**一概不存**（能派生就重建；丢了只多算一次，不改结果）——
 * 这是用户 §七 / §十八 点名的纪律，也是本 TASK 唯一新增的持久键。
 */
const SIM_CLOCK_KEY = 'sim_clock';

/**
 * ★ **M5-D / T-056：世界演化状态**（`world_meta` 的 `world_evolution` 键）。
 *
 * ```jsonc
 * { "rulesVersion": 2, "through": 48, "bands": { "bandit_supply": "steady" }, "lastValues": { … } }
 * ```
 *
 * ## 为什么必须落库（不能每次重启从"现在"重锚）
 *
 * `through` 是**已消费到的周期边界**。它若不落库，每次重启都会重锚到当前边界 ⇒
 * 落盘时**还没消费**的那个周期会被**跳过**（世界少演化一天），
 * 而更早的周期则可能在别的时间线上被重复消费。用户 §十二 要求
 * 「同一个周期不会重复触发，也不会被跳过」—— 这一条就落在这个键上。
 *
 * ## 为什么 `bands` / `lastValues` 也一起存
 *
 * 迟滞状态机**不可由数值重建**：同一个数值（例如物资 35）在迟滞区间里
 * 有两个合法档位（`shortage` 或 `steady`），取决于它是从上面掉下来的还是从下面升上来的。
 * 不存它，重启后第一次判档就会"重新学会看世界"，多冒出一条（或漏掉一条）跨档转换。
 *
 * ⚠️ 只写"不可重建的状态"（用户 §十二）：**不存** `active` / 睡眠标志 /
 * 候选队列 / 展示状态。开与不开由装配层注入（`WorldState.worldEvolution`，不落库）。
 */
const EVOLUTION_KEY = 'world_evolution';

/**
 * ★ **M5-D / T-058：QuestOpportunity 队列**（`world_meta` 的 `quest_opportunities` 键）。
 *
 * ```jsonc
 * [ { "key": "world_threshold|var:bandit_supply|WORLD", "kind": "world_threshold",
 *     "relatedEventId": 42, "importance": 0.9, "createdAt": 48, "expiresAt": 72 } ]
 * ```
 *
 * ## 两条口径
 *
 * 1. **它是"信号"，不是世界真值** —— 落库只为"重启后仍在的有效信号不凭空消失"
 *    （架构 §19.0：「队列与冷却账本跨重启保存」）。它**不参与** parity / 世界快照。
 * 2. **惰性**：队列空时**不写这个键**（与 `npcDefs` / `storedFacts` / `evolutionState`
 *    同一条纪律：不预置 ⇒ 没有机会的世界一个键都不会多出来）。
 */
const OPPORTUNITY_KEY = 'quest_opportunities';

/**
 * ★ **T-058：去重 / 冷却账本**（`world_meta` 的 `quest_opportunities_ledger` 键）。
 *
 * `key -> 上次被接纳的世界刻`。它与队列**成对写**（`markMetaChanged('questOpportunities')`
 * 一处标脏就写这两个键）—— 因为"队列里有谁"与"谁刚被接纳过"必须是同一份快照，
 * 否则重启后会出现"队列空、账本说刚接纳过"（或反过来）那种自相矛盾的状态。
 */
const OPPORTUNITY_LEDGER_KEY = 'quest_opportunities_ledger';

/**
 * ★ **SOC / T-155：正在进行的社会场景**（`world_meta` 的 `social_scenes` 键）。
 *
 * ```jsonc
 * [ { "id": "SHORTAGE#42#jiushi#48", "trigger": "SHORTAGE", "topic": "supply",
 *     "loc": "jiushi", "sourceEventId": 42, "factText": "粮铺的价牌换了新的，比上回高。",
 *     "actors": ["wangzhanggui","zhaotieshan"], "createdAt": 48, "expiresAt": 72,
 *     "status": "active", "materializedAt": 50 } ]
 * ```
 *
 * 两条口径与 `quest_opportunities` 完全一致：
 *   ① **它是世界状态**（不是信号）：落库只为"重启后正在进行的戏还在"；
 *   ② **惰性**：场景为空时**不写这个键**（`runSocialScenes` 脏了才写，空写 `[]`）。
 */
const SOCIAL_SCENES_KEY = 'social_scenes';
/** ★ T-188：告示栏（`world_meta` 的 `notices` 键；空 ⇒ 不写这个键） */
const NOTICES_KEY = 'notices';
/** C2-48a: v1 scope ledger, including expired dedup tombstones; zero DDL. */
const SECT_DEEDS_KEY = 'sect_deeds';

/**
 * ★ **T-181：NPC 近况线**（`world_meta` 的 `npc_life` 键）—— 结算到哪个现实日 + 每人走到第几拍。
 * 零 DDL（同 `social_scenes`）；读不出 / 坏值 ⇒ 不加这个键（惰性，下一次结算重新建账）。
 */
const NPC_LIFE_KEY = 'npc_life';
// Reviewed rule exchange uses an existing KV row, without a schema migration.

/**
 * ★ **T-191：机缘自述账**（`world_meta` 的 `fortune_tales` 键）—— 每桩机缘的规则事实 + 哪些玩家听过。
 * 零 DDL（同 `npc_life`）；读不出 / 坏值 ⇒ 不加这个键。**不含 AI 文本**（那是展示，见 D-210）。
 */
const FORTUNE_TALES_KEY = 'fortune_tales';

function readMeta(): Record<string, string> {
  const rows = getDb().prepare('SELECT key, value FROM world_meta').all() as Array<{
    key?: string;
    value?: string;
  }>;
  const out: Record<string, string> = {};
  for (const r of rows) if (r.key) out[r.key] = String(r.value ?? '');
  return out;
}

/**
 * 读一个世界标量，**空值一律退回默认**（T-033 修）。
 *
 * ⚠️ 为什么必须显式挡空串：`Number('') === 0` 而且 `Number.isFinite(0)` 为真 ——
 * 于是"库里那行的值是空串"会被静默读成 **0**。对 `hour` / `tick` 这类
 * "0 是合法值但语义完全不同"的字段，这是最难查的一种错：
 * 世界的时辰变成 0（子时）而不是默认的 5（巳时），而且没有任何报错。
 * （`readMeta` 把 NULL 归一成 `''`，所以空串这条路是真实存在的。）
 */
function num(v: string | null | undefined, dft: number): number {
  if (v === undefined || v === null || v.trim() === '') return dft;
  const n = Number(v);
  return Number.isFinite(n) ? n : dft;
}

/*
 * ⚠️ 这里曾经有一个通用的 `parseJson()`。T-054 把它**删掉**了 —— 它已经没有调用方：
 * `relation` / `memory` / `knowledge` 三条 JSON 列现在各有**一个带校验的归一入口**
 * （`parseRelationColumn` / `parseMemoryColumn` / `parseKnowledgeColumn`），
 * 而 `rumors` 有自己那段带过滤的 try/catch。
 * 留着一个"谁都能拿来用"的裸解析器，只会让下一列悄悄绕开校验。
 * 它当年守的那条纪律**没有变**，只是现在由三个归一入口各自执行：
 * **坏数据不能让世界载不进来。**
 */

/**
 * M5-B（T-072）：Runtime State 四列的取值校验。
 *
 * 为什么读取侧要校验而不是直接信库：这几列是**可空且会被未来的升级逻辑写**的，
 * 一旦某个版本写进了 5 分层 / 拼错的档位名，读进来就会顺着世界扩散，
 * 而调用方（`npcDefOf`）只按"有没有值"判断 —— 于是错值会被当成"当前值"永久生效。
 * 所以口径是：**不认识的取值一律当成"没写过"**，回落出身初值。
 * （与 `num()` 不把空串读成 0、三个 `parseXColumn` 坏项丢弃，是同一类防御。）
 */
function isTier(v: unknown): boolean {
  return v === 0 || v === 1 || v === 2 || v === 3;
}

function isPersistence(v: unknown): boolean {
  return v === 'static' || v === 'transient' || v === 'persistent';
}

/**
 * ★ **T-093（D-123）：知识存储校验的阶段报告**（最近一次 `loadWorld` 的结果）。
 *
 * - `strict`：库里有迁移标记 ⇒ 严格期（缺 origin 的知识载入即拒）；
 * - `rejectedNoOrigin`：本次载入**因缺 origin 被拒**的条数。严格期的正常库上恒为 0 ——
 *   不为 0 说明有人把旧知识塞进了已进入严格期的库（手改 / 回灌备份），启动日志会点名。
 *
 * 还没 `loadWorld` 过（或库是空的）⇒ `null`。
 */
export interface KnowledgeLoadReport { strict: boolean; rejectedNoOrigin: number }
let lastKnowledgeLoad: KnowledgeLoadReport | null = null;
export function lastKnowledgeLoadReport(): KnowledgeLoadReport | null {
  return lastKnowledgeLoad ? { ...lastKnowledgeLoad } : null;
}

/** 库里是否已有迁移标记（严格期） */
export function isKnowledgeOriginStrict(): boolean {
  return readMeta()[KNOWLEDGE_ORIGIN_MIGRATION_KEY] !== undefined;
}

/**
 * ★ **T-093（D-123）：写迁移标记 ⇒ 进入严格期**。只有两处可以调：新建世界 / 重置世界（`runtime`）。
 *
 * 为什么新世界可以直接进严格期：新代码写不出无 origin 的 NPC 知识（`learnKnowledge` 缺省拒绝），
 * 而新世界里没有任何旧知识 ⇒ 严格与过渡在它身上**行为相同**，写标记只是把"以后再混进旧知识"堵死。
 * 已有旧知识的库**不走这里**（那需要预演 + 审阅 + 迁移，D-115 §3），标记已在则不覆盖原值。
 */
export function markKnowledgeOriginStrict(via: 'fresh_world' | 'reset_world'): void {
  getDb().prepare('INSERT OR IGNORE INTO world_meta (key, value) VALUES (?, ?)').run(KNOWLEDGE_ORIGIN_MIGRATION_KEY, via);
}

/**
 * 载入世界。**没有任何记录时返回 null**（表示这是一个全新的库），
 * 由调用方决定是否 `newWorld()` + 播种 —— 这样"首次启动"和"重启"能被区分开。
 */
export function loadWorld(): WorldState | null {
  const meta = readMeta();
  if (!('tick' in meta)) return null;

  const rows = getDb()
    .prepare(
      'SELECT id, loc, mood, last, moved, patience, departed, relation, memory,'
      + ' tier, persistence, realm, activity, knowledge, ties, current_occupation, current_goals, sect_peer_need, current_faction, random_npc_binding,'
      + ' life_status, weights_json FROM world_npcs'
    )
    .all() as Array<Record<string, unknown>>;
  const savedNpcIds = new Set(rows.map(r => String(r['id'] ?? '')));
  // Check the entire saved identity namespace before static authors can claim its keys.
  const npcDefs: Record<string, NpcPersistentDef> = {};
  const savedRealmBaselines=parseNpcRealmAdoptions(meta[NPC_REALM_BASELINES_KEY]);
  for(const [key,value] of Object.entries(meta)) {
    if(!key.startsWith(NPCDEF_PREFIX))continue;
    const id=key.slice(NPCDEF_PREFIX.length),snapshot=parsePersistentDef(value);
    if(!id||!snapshot)continue; // Existing malformed-snapshot recovery remains unchanged.
    if(snapshot.identity.npcId!==id)throw Error('persistent_npc_identity_conflict:'+id);
    // A facade may belong to a different in-process test world. Its profile is checked when reattached.
    const author=authoredNpcDef(id);
    if(author&&!isWorldNpcFacade(id))assertPersistedNpcAuthor(
      num(meta['seed'],DEFAULT_WORLD_SEED),snapshot,author,savedRealmBaselines?.[id]?.identityRealm0);
    npcDefs[id]=snapshot;
  }

  /* NPC：以静态定义为基准，用库里存的状态覆盖。
     这样即使之后加了新 NPC，也不会因为库里没它而消失。 */
  const npc: Record<string, NpcState> = {};
  /* 与 `store.newWorld` 同一口径：这里浇的是**静态固定卡司**的骨架
     （"按 id 解析"归 `npc-registry`）。 */
  for (const [id, def] of Object.entries(NPCS)) {
    // Every saved author is restored regardless of capacity; every new author waits for old dynamic rows.
    if (!savedNpcIds.has(id)) continue;
    const st: NpcState = { loc: def.loc, mood: 50, last: -1, moved: 0 };
    if (def.causal) st.patience = def.causal.patience;
    npc[id] = st;
  }

  /*
   * ★★ T-049（架构 §7.3 点名的那一处）：**持久化的动态 NPC 不在 `NPCS` 里**，
   * 骨架必须**先由 `npcdef:<id>` 重建**，否则下面那行 `if (!st) continue` 会把它们
   * 当成"已删除的 NPC"丢掉 —— 于是"重启后还是同一个人"永远不成立。
   *
   * 顺序刻意是「先建骨架 → 再由 `world_npcs` 行覆盖」：
   *   ① 骨架里给 `persistence = 'persistent'`（**这是当前档位的真相**，
   *      否则注册表会把他当成 `'transient'` ⇒ 会被 TTL 回收、也不计入上限）；
   *   ② 落点先给一个可见的兜底（`RECOVERED_NPC_LOC`），随后由运行时行覆盖（覆盖是常态）。
   *
   * 坏快照（手改坏 / 形状不认识）一律**当成没有** —— 与 `parsePersistentDef`
   * 的取值口径一致：**坏数据不能让世界载不进来**。
   */
  for (const id of Object.keys(npcDefs)) {
    if (npc[id]) continue; // Identity was verified above; retain the full original snapshot.
    npc[id] = { loc: RECOVERED_NPC_LOC, mood: 50, last: -1, moved: 0, persistence: 'persistent' };
  }

  /*
   * ★ T-050：**`stored` 世界真值**（`fact:<id>`）。
   *
   * 三条口径写死在这里：
   *   ① **只认登记为 `stored` 的 factId** —— 给 `canon` / `derived` 写 KV 是无效数据
   *      （真值只有一个来源），当成没记过；
   *   ② 坏 JSON / 坏形状 ⇒ 当成"没记过"（`parseStoredFact` 返回 null），
   *      绝不让一条手改坏的键把 bootstrap 打断；
   *   ③ 一件都没读到时**不加这个键** —— 与 `WorldState.storedFacts` 的可选语义一致
   *      （旧档 / 纯 canon 世界读出来仍是 `undefined`，世界快照的字节不无谓变化）。
   */
  const storedFacts: Record<string, FactStoredValue> = {};
  for (const [key, value] of Object.entries(meta)) {
    if (!key.startsWith(FACT_PREFIX)) continue;
    const factId = key.slice(FACT_PREFIX.length);
    if (!factId || factDef(factId)?.kind !== 'stored') continue;
    const v = parseStoredFact(value);
    if (!v) continue;
    storedFacts[factId] = v;
  }

  /* ★ T-095：有唯一结局的世界事件记录（`incident:<kind>`）。坏值丢弃；键与记录的 kind 必须一致 */
  const incidents: Partial<Record<IncidentKind, IncidentRecord>> = {};
  for (const [key, value] of Object.entries(meta)) {
    if (!key.startsWith(INCIDENT_META_PREFIX)) continue;
    const rec = parseIncident(value);
    if (!rec || INCIDENT_META_PREFIX + rec.kind !== key) continue;
    incidents[rec.kind] = rec;
  }

  /* ★ T-092：知识的存储校验分两期（D-115 §3），判据是存档里的迁移标记（不走 env） */
  const knowledgeStrict = meta[KNOWLEDGE_ORIGIN_MIGRATION_KEY] !== undefined;
  /* ★ T-093：严格期被拒条数（验收"迁移后真实库上为 0"的计数口；过渡期恒为 0） */
  const rejected = { noOrigin: 0 };

  for (const r of rows) {
    const id = String(r['id'] ?? '');
    // Saved cast rows retain runtime values even when current capacity is full.
    const deferredDef = !npc[id] && (deferredChapter2CastId(id) || configuredSectPeer(id)) ? staticNpcDef(id) : null;
    if (deferredDef) {
      npc[id] = { loc: deferredDef.loc, mood: 50, last: -1, moved: 0 };
    }
    const st = npc[id];
    /*
     * 库里有个已经删掉的 NPC：忽略。
     *
     * ⚠️ 这一行曾经是 **transient → persistent 的权威切换点**（T-046/T-071 那两轮登记过）：
     * 骨架只按静态表 `NPCS` 建，于是持久化的动态 NPC 会被当成"已删除"丢掉。
     * **T-049 已经修好了**：上面那段先由 `npcdef:<id>` 重建了骨架，
     * 所以走到这里时 `st` 一定在（静态卡司 或 已恢复的持久路人）。
     * 这一行现在只兜底"**手改库留下的、连快照都没有的孤儿行**"——
     * 那种行没有任何人物定义可依，丢掉是对的（它连"他是谁"都答不出来）。
     */
    if (!st) continue;
    const loc = String(r['loc'] ?? '');
    if (loc) st.loc = loc;
    st.mood = Number(r['mood'] ?? st.mood) || 0;
    st.last = Number(r['last'] ?? st.last);
    st.moved = Number(r['moved'] ?? st.moved) || 0;
    if (r['patience'] !== null && r['patience'] !== undefined) st.patience = Number(r['patience']);
    if (Number(r['departed'] ?? 0) === 1) st.departed = true;
    if (r['life_status'] === 'active' || r['life_status'] === 'departed' || r['life_status'] === 'dead' || r['life_status'] === 'missing') {
      st.lifeStatus = r['life_status'] as NonNullable<typeof st.lifeStatus>;
    }
    if (typeof r['weights_json'] === 'string' && r['weights_json'] !== '') {
      try {
        const parsedWeights = parseWeights(JSON.parse(r['weights_json']));
        if (parsedWeights) st.weights = parsedWeights;
      } catch { /* bad weights fall back to deterministic default; never block load */ }
    }

    /*
     * M4（T-024）：关系与记忆。
     * 只在**读得出东西**时才落到对象上 —— 仍然是 undefined 表示「还没记住任何人」。
     * 不写成 `st.relation = st.relation ?? {}`：那会把"没学过"变成"学过但为空"，
     * 两者在语义上不同，而且会让世界快照的字节无谓变化。
     */
    /*
     * ★ T-054：**关系**（`Record<playerId, RelationVec>`）。
     *
     * 「旧档零迁移」就落在这一行：T-028 起存下的是**一个数字**，`parseRelationColumn`
     * 遇到数字一律归一为 `{ familiarity:n, trust:n, affinity:n, score:n }`（架构 §10.1）
     * ⇒ 旧玩家的关系**既不丢分数、也不被重置**，而分档 / 升格判据（只读 `score`）行为不变。
     *
     * 与 knowledge / memory 同一条理由**不能用 `parseJson`**：
     *   ① 逐项校验（旧数字升级 / 越界夹取 / 坏项丢弃）
     *   ② 一条都读不出来时**不加这个键**（`undefined` = "他还没记住任何人"）
     */
    const relation = parseRelationColumn(r['relation']);
    if (relation) st.relation = relation;

    /*
     * ★ T-053：**记忆**（含 episodic / core 两层）。
     *
     * 与 knowledge 同一条理由**不能用 `parseJson`**：这条列有两道关必须过 ——
     *   ① 逐项校验（`asMemory`：坏项丢弃，`layer` 归一 —— **旧行没有 `layer` 一律按 episodic**）
     *   ② 上界收敛（episodic ≤ 12 各一层；core 超限时把最旧的溢出者**降级**而不是删掉）
     * 所以走 `parseMemoryColumn`（**唯一口径**在 domain/npc-memory.ts）。
     *
     * 「旧档零迁移」就是这一行：T-028 存下的记忆**一行都不用改写**，
     * 载入即按 `episodic` 解释（架构 §8.2）。只在**读得出东西**时才落到对象上 ——
     * `undefined` 表示"他还没记住任何人"，不是"记住了但为空"。
     */
    const memory = parseMemoryColumn(r['memory']);
    if (memory.length) st.memory = memory;

    /*
     * M5-C（T-050）：知识（他认为世界是什么样）。
     *
     * ★ 这里**不能**用 `parseJson` —— 知识有两道这道关必须过的校验：
     *   ① `canon` 引用必须登记过、event id 必须是正整数、confidence/importance 必须在 [0,1]……
     *      （`asKnowledge` 逐项校验，**坏项丢弃**）
     *   ② 条数超上界（手改库 / 旧版本写坏）当场收敛（`capKnowledge`）
     * 所以走 `parseKnowledgeColumn`（**唯一口径**在 domain/facts.ts）。
     *
     * 与 relation / memory 同一条往返纪律：**只在读得出东西时才落到对象上** ——
     * `undefined` 表示"他什么都没学到"；读侧（`knowledgeOf`）一律给 `[]`。
     * 不写成 `st.knowledge = st.knowledge ?? []`：那会把"没学过"变成"学过但为空"。
     */
    /* ★ T-092：过渡期（无迁移标记）旧知识原样收下；严格期（T-093 写入标记后）缺 origin 即拒 */
    const knowledge = parseKnowledgeColumn(r['knowledge'], { requireOrigin: knowledgeStrict, rejected });
    if (knowledge.length) st.knowledge = knowledge;

    /*
     * ★ T-187：**交情**（`Record<对方npcId, {fam,trust,lastTick}>`）。
     *
     * 与 relation / memory / knowledge 同一条往返纪律：
     *   ① 逐项校验（走 `parseTiesColumn`，**唯一口径**在 domain/npc-ties.ts）；
     *   ② **只在读得出东西时才落到对象上** —— `undefined` = 「他还没跟谁有过交情」。
     * 不写成 `st.ties = st.ties ?? {}`：那会把"没有交情"变成"有交情但为空"，
     * 而且会让世界快照的字节无谓变化（parity 会漂）。
     */
    const ties = parseTiesColumn(r['ties']);
    if (ties) st.ties = ties;

    /*
     * M5-B（T-072）：Runtime State 四列。
     *
     * 与 relation / memory 同一条往返纪律：**只在读得出东西时才落到对象上** ——
     * `undefined` 的语义是「还没被运行时改写过」，调用方据此回落到出身初值
     * （`npc-registry.npcDefOf` 的取值顺序）。
     *
     * 另外多一道**取值校验**：库里存了坏值（手改 / 旧版本写坏 / 类型不符）时
     * 一律当成"没写过"，而不是把坏值扩散进世界。口径与 `num()`（空串不当 0）
     * 和 `num()`（空串不当 0）/ 各 `parseXColumn`（坏项丢弃）一致 —— 坏数据不能让世界载不进来。
     */
    if (isTier(r['tier'])) st.tier = Number(r['tier']) as NpcTier;
    if (isPersistence(r['persistence'])) st.persistence = String(r['persistence']) as NpcPersistence;
    if (r['realm'] !== null && r['realm'] !== undefined && Number.isFinite(Number(r['realm']))) {
      st.realm = Number(r['realm']);
    }
    if (typeof r['activity'] === 'string' && r['activity'] !== '') st.activity = r['activity'];
    if(r['random_npc_binding'] !== null && r['random_npc_binding'] !== undefined) {
      const binding = parseRandomNpcBinding(r['random_npc_binding']);
      if (!binding) throw Error('random_npc_binding_invalid');
      st.randomNpcBinding = binding;
    }
    if(validRuntimeIdentityText(r['current_faction'])) st.currentFaction=r['current_faction'];
    if(typeof r['current_occupation']==='string' && r['current_occupation'].trim() && r['current_occupation'].length<=120) st.currentOccupation=r['current_occupation'];
    const goals=parseCurrentGoals(r['current_goals']); if(goals) st.currentGoals=goals;
    const need=parseSectPeerNeed(r['sect_peer_need']); if(need) st.sectPeerNeed=need;
  }

  /*
   * 传闻（T-026）：**没有来源的传闻一律丢弃**。
   *
   * 这不是"兼容性疏忽"，而是把 PRD §24 的规则贯彻到数据层：
   * T-026 之前的传闻是 `text('rumor')` 凭空编的，存量档里那些条目
   * **结构上就不满足**「每条传闻都能指回它的 causeEventId」。
   * 留着它们，就等于让"每条传闻都可回查"这句话在旧档上悄悄失效。
   *
   * 代价是：升级后老存档的传闻列表会清空，再由世界事件重新长出来
   * （期望约每个世界日 1.5 条）。这是**刻意**的 —— 编出来的那几句本来就不该在。
   * 证据见 `tools/probe-m4-migration.mts`（真实 dev 库副本就地升级 + 逐表核对）。
   */
  lastKnowledgeLoad = { strict: knowledgeStrict, rejectedNoOrigin: rejected.noOrigin };

  let rumors: WorldState['rumors'] = [];
  try {
    const parsed = JSON.parse(meta['rumors'] ?? '[]') as unknown;
    if (Array.isArray(parsed)) {
      rumors = parsed.filter(
        (x): x is Rumor =>
          !!x && typeof x === 'object'
          && typeof (x as { text?: unknown }).text === 'string'
          && Number.isInteger((x as { causeEventId?: unknown }).causeEventId)
          && Number((x as { causeEventId?: unknown }).causeEventId) > 0
      );
    }
  } catch { rumors = []; }

  /*
   * 世界变量（M4）：从 `var:<key>` 读，缺键的补初值、越界的夹回来。
   *
   * 这一行就是「旧档也能载入」的全部实现 —— M0~M3 存下的世界里根本没有这些键，
   * `normalizeVars` 会为每个变量补上 `data/world-vars.ts` 的初值，
   * 所以**不需要任何数据迁移**，也不会出现 undefined 顺着世界扩散。
   */
  const rawVars: Partial<Record<string, unknown>> = {};
  for (const k of WORLD_VAR_KEYS) rawVars[k] = meta[VAR_PREFIX + k];

  /*
   * ★ T-057：**模拟时钟锚点**（`sim_clock`）。
   *
   * 三条分支写死在这里（口径见 `SIM_CLOCK_KEY`）：
   *   ① 没这个键（旧档）⇒ 按 LEGACY 解释 ⇒ 游标从升级锚点 0 起；
   *   ② 版本 != 当前 ⇒ **归零一次**（升级锚点）。注意"归零"只发生在**读**这一刻，
   *      而新版本会被随后的 `saveWorld` 写回 ⇒ 第二次重启读到的是当前版本，不再归零；
   *   ③ 版本 == 当前 ⇒ 原样续接游标。
   *
   * ⚠️ 只在 `evolution > 0` 时落这个字段 —— 与 `relation` / `memory` / `npcSpawn`
   * 同一条**惰性纪律**：不预置 ⇒ 世界快照的字节不无谓变化。
   */
  const simClock = parseSimClock(meta[SIM_CLOCK_KEY]);
  const resumeEvolution = simClock.rulesVersion === RULES_VERSION;

  /*
   * ★ T-056：**世界演化状态**（周期游标 + 迟滞档位）。
   *
   * 三条分支写死在这里：
   *   ① **没有这个键**（旧档 / 还没跑过演化）⇒ 不加字段 —— `ensureEvolutionState`
   *      会在第一次演化时重锚到当前边界（**不回溯补算历史周期**）；
   *   ② **版本不符**（升级锚点）⇒ 同样重锚到当前边界。与 `sim_clock` 的口径一致：
   *      换了一版规则，旧轨迹的周期语义不再可比，宁可"从现在开始"也不伪造历史；
   *   ③ **版本相符** ⇒ **原样续接** —— 这就是"重启不重复消费、也不跳过周期"的落点。
   *
   * ⚠️ 数值一律过 `parseEvolutionState`（坏项丢弃）：坏数据不能让世界载不进来。
   */
  const loadedTick = num(meta['tick'], 0);
  const rawEvolution = parseEvolutionState(meta[EVOLUTION_KEY]);
  const evolutionState = rawEvolution === null
    ? undefined
    : (rawEvolution.rulesVersion === RULES_VERSION ? rawEvolution : anchorEvolutionState(loadedTick));

  /*
   * ★ T-058：**QuestOpportunity 队列 + 去重 / 冷却账本**。
   *
   * 三条口径：
   *   ① **按当前刻过滤**（`now >= expiresAt` 不载回来）⇒ 重启天然等价于"再跑一次到期清理"，
   *      不会把已失效的信号复活，也不会让一个早就该过期的冷却卡住新机会；
   *   ② 坏 JSON / 坏项一律丢弃（`parseOpportunityColumn` / `parseOpportunityLedgerColumn`）——
   *      坏数据不能让世界载不进来；
   *   ③ 读不出东西时**不加这两个键** —— 与 `npcDefs` / `storedFacts` / `evolutionState`
   *      同一条惰性纪律（旧档 / 没有机会的世界读出来仍是 `undefined`）。
   */
  const questOpportunities = parseOpportunityColumn(meta[OPPORTUNITY_KEY], loadedTick);
  const opportunityLedger = parseOpportunityLedgerColumn(meta[OPPORTUNITY_LEDGER_KEY], loadedTick);

  /*
   * ★ SOC / T-155：**正在进行的社会场景**。
   *
   * 与机会队列同一条口径：**按当前刻过滤**（已过期的戏不复活）、坏项丢弃、
   * 读不出东西时**不加这个键**（惰性 —— 旧档 / 没有场景的世界读出来仍是 `undefined`）。
   */
  const socialScenes = parseSceneColumn(meta[SOCIAL_SCENES_KEY], loadedTick);
  /* ★ T-188：告示栏（惰性 —— 没有 / 读不出东西时不加这个键；已过期的不复活） */
  const notices = parseNoticeColumn(meta[NOTICES_KEY], loadedTick);
  const sectDeeds = parseDeedColumn(meta[SECT_DEEDS_KEY]);
  const storyCloseout = parseStoryCloseout(meta[STORY_CLOSEOUT_KEY]);
  /* ★ T-181：近况线（惰性 —— 没有就不加这个键） */
  const npcLife = parseNpcLife(meta[NPC_LIFE_KEY]);
  const npcSocialExchange = parseSocialLedger(meta[SOCIAL_EXCHANGE_KEY]);
  const npcDailyLife = parseDailyLedger(meta[DAILY_LIFE_KEY]);
  const npcIntentQuota = decodeIntentQuota(meta[NPC_INTENT_QUOTA_KEY]);
  /* ★ T-191：机缘自述账（惰性 —— 没有就不加这个键） */
  const fortuneTales = parseFortuneTales(meta[FORTUNE_TALES_KEY]);
  const livingNpcEntities = parseLivingNpcEntities(meta[LIVING_NPC_ENTITIES_META_KEY]);
  const livingNpcStage2 = parseLivingNpcStage2(meta[LIVING_NPC_STAGE2_META_KEY]);
  const livingNpcStage3 = parseLivingNpcStage3(meta[LIVING_NPC_STAGE3_META_KEY]);
  const sectPeerGrowth = parsePeerGrowth(meta[PEER_GROWTH_META_KEY]);
  const npcRealmBaselines = parseNpcRealmAdoptions(meta[NPC_REALM_BASELINES_KEY]);

  const world: WorldState = {
    /*
     * 世界种子（M5-B / T-044）。
     * `num(meta['seed'], DEFAULT_WORLD_SEED)` 就是「旧档兼容」的全部实现 ——
     * M0~M5-A 存下的世界里没有 `seed` 键，这里会补上默认种子，
     * **不重写任何存量行**（与 `var:<key>` 同一条零迁移路线）。
     */
    seed: num(meta['seed'], DEFAULT_WORLD_SEED),
    day: num(meta['day'], 1),
    hour: num(meta['hour'], 5),
    tick: num(meta['tick'], 0),
    npc,
    rumors,
    seeded: meta['seeded'] === '1' || meta['seeded'] === 'true',
    vars: normalizeVars(rawVars),
    /*
     * ★ T-049：持久动态 NPC 的**人物定义快照**（`npcdef:<id>`）。
     * 没有持久路人时**不加这个键** —— 与 `WorldState.npcDefs` 的可选语义一致
     * （老档 / 纯静态世界读出来仍是 `undefined`，世界快照的字节不无谓变化）。
     */
    ...(Object.keys(npcDefs).length ? { npcDefs } : {}),
    /* ★ T-050：`stored` 世界真值（`fact:<id>`）。没有则不加键 —— 同 npcDefs 的可选口径 */
    ...(Object.keys(storedFacts).length ? { storedFacts } : {}),
    /* ★ T-095：事件记录（惰性：没有则不加键） */
    ...(Object.keys(incidents).length ? { incidents } : {}),
    /*
     * ★ T-057：演化游标（惰性）。
     * 版本不匹配（旧档 / 升级）⇒ `0`（升级锚点）；匹配 ⇒ 续接。
     * `0` 时不落这个字段（"没写过"与"写过 0"在语义上不同，与 relation/memory 同一条纪律）。
     */
    ...(resumeEvolution && simClock.evolution > 0 ? { evolutionSeq: simClock.evolution } : {}),
    /*
     * ★ T-056：世界演化状态（惰性 —— 没有就不加这个键）。
     * `through` 为 0 时**照样带上**：0 是"一个周期都还没消费"这个**有效状态**，
     * 与 `evolutionSeq`（0 = 没跑过，语义等同缺省）不同 —— 见 `WorldEvolutionState`。
     */
    ...(evolutionState ? { evolutionState } : {}),
    ...(parseChapter2Clock(meta[CHAPTER2_CLOCK_KEY]) ? { chapter2Clock: parseChapter2Clock(meta[CHAPTER2_CLOCK_KEY])! } : {}),
    ...storedSeal(meta[SEAL_META_KEY]),
    ...storedScopedWorld(meta[SCOPED_WORLD_META_KEY]),
    backgroundEvents: meta[BACKGROUND_META_KEY] === undefined ? backgroundAccountFromEvents(loadedTick) : parseBackgroundAccount(meta[BACKGROUND_META_KEY]!, loadedTick),
    ...storedSectRumors(meta[SECT_RUMOR_META_KEY]),
    ...storedSectBulletins(meta[SECT_BULLETIN_META_KEY]),
    ...storedSituation(meta[SITUATION_META_KEY]),
    ...storedFacilities(meta['sect_facilities']),
    /* ★ T-058：有效机会队列（没有 ⇒ 不加键）；账本与它**同读同写** */
    ...(questOpportunities.length ? { questOpportunities } : {}),
    ...(Object.keys(opportunityLedger).length ? { opportunityLedger } : {}),
    /* ★ SOC / T-155：正在进行的社会场景（惰性 —— 没有就不加这个键） */
    ...(socialScenes.length ? { socialScenes } : {}),
    ...(notices.length ? { notices } : {}),
    ...(sectDeeds.length ? { sectDeeds } : {}),
    ...(storyCloseout ? { storyCloseout } : {}),
    ...(npcLife ? { npcLife } : {}),
    ...(npcSocialExchange ? { npcSocialExchange } : {}),
    ...(npcDailyLife ? { npcDailyLife } : {}),
    ...(npcIntentQuota ? { npcIntentQuota } : {}),
    ...(fortuneTales ? { fortuneTales } : {}),
    ...(livingNpcEntities ? { livingNpcEntities } : {}),
    ...(livingNpcStage2 ? { livingNpcStage2 } : {}),
    ...(livingNpcStage3 ? { livingNpcStage3 } : {}),
    ...(sectPeerGrowth ? { sectPeerGrowth } : {}),
    ...(npcRealmBaselines ? { npcRealmBaselines } : {})
  };
  syncMissingStaticNpcs(world);
  adoptNpcRealmBaselines(world, staticRealmAuthors(), savedNpcIds);
  return world;
}

/**
 * 解析 `sim_clock` 的原文。**坏值一律当"没写过"**（旧档语义 = LEGACY + 0）。
 *
 * 与 `num()`（空串不当 0）、`parseRelationColumn` / `parseMemoryColumn` /
 * `parseKnowledgeColumn`（坏项丢弃）是同一类防御：**坏数据不能让世界载不进来**。
 */
function parseSimClock(raw: string | undefined): { rulesVersion: number; evolution: number } {
  const fallback = { rulesVersion: LEGACY_RULES_VERSION, evolution: 0 };
  if (typeof raw !== 'string' || raw.trim() === '') return fallback;
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return fallback; }
  if (!parsed || typeof parsed !== 'object') return fallback;
  const v = (parsed as { rulesVersion?: unknown }).rulesVersion;
  const e = (parsed as { evolution?: unknown }).evolution;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) return fallback;
  if (typeof e !== 'number' || !Number.isInteger(e) || e < 0) return fallback;
  return { rulesVersion: v, evolution: e };
}

/**
 * `world_npcs` 三列 JSON 的**唯一序列化口径** —— 全量（`saveWorld`）与增量
 * （`saveWorldDelta`）共用这一处。
 *
 * 为什么要收成一处（PERF-P1 引入增量路径时做的）：这两条路径各写一遍同样的三行，
 * 迟早会有一条忘了"最后一道闸"。收成一处之后，"库里永远不会出现非法项 / 越界 / 超限 /
 * 顺序随机的关系·记忆·知识"这句话只有**一个**成立点。
 *
 * ⚠️ 每一列的**额外保证**仍在各自的 domain 模块里（`serializeRelation` 逐轴夹取、
 * `serializeMemory` 分层收敛、`serializeKnowledge` 逐项校验 + 上界），本函数只负责搬运。
 */
/** ★ T-187：交情与 relation / memory / knowledge 同一条"唯一序列化口径"纪律 */
function serializeNpcColumns(st: NpcState): {
  relation: string | null; memory: string | null; knowledge: string | null; ties: string | null
} {
  return {
    relation: serializeRelation(st.relation),
    memory: serializeMemory(st.memory ?? []),
    knowledge: serializeKnowledge(st.knowledge ?? []),
    ties: serializeTies(st.ties)
  };
}

/**
 * **全量保存世界（幂等 upsert）** —— PERF-P1 之后它只服务**非热路径**：
 *
 * | 用途 | 为什么必须保留全量能力（用户 §十一） |
 * |---|---|
 * | `bootstrap()` / `resetWorld()` | 造新世界 / 换世界：没有"脏集合"可言，只有"全部写下去" |
 * | 测试夹具 / `clearWorld()` 前后 | 直接对一份任意世界落盘（不经 domain 的每一条写路径） |
 * | 恢复 / 迁移 / 管理 | 把内存世界无条件对齐到库（脏集合一旦可疑，这是唯一安全出口 |
 * | benchmark 基线 | `tools/perf-p1/save-bench.mts` 用它量"旧全量"的 p95 |
 *
 * ⚠️ **正常 Action 热路径不再走它** —— 走 `saveWorldDelta()`（见下）。
 * 若哪一天热路径又调回这里，`PERF-P1 guard` 会当场变红。
 *
 * ⚠️ 它写完之后**清账**：全量写过的世界，"待落盘"这个概念没有意义了
 * （也是 `bootstrap` 之后不会带着上一世的脏集合跑下去的原因）。
 */
export function saveWorld(w: WorldState): void {
  adoptNpcRealmBaselines(w, staticRealmAuthors());
  const timed = persistenceStatsEnabled();
  const t0 = timed ? performance.now() : 0;
  bump('fullSaveCount');
  const db = getDb();

  const upsertMeta = db.prepare(
    'INSERT INTO world_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  );
  const meta: Record<string, string> = {
    /* M5-B（T-044）：世界种子。`worldSeedOf` 兜底，于是"没设过种子"的世界也能存下去 */
    seed: String(worldSeedOf(w)),
    day: String(w.day),
    hour: String(w.hour),
    tick: String(w.tick),
    seeded: w.seeded ? '1' : '0',
    rumors: JSON.stringify(w.rumors)
  };
  for (const k of META_KEYS) { upsertMeta.run(k, meta[k] ?? ''); bump('worldMetaWriteCount'); }

  /* M4：5 个世界变量各占一个 meta 键。加变量 = 加键，**不涉及 DDL**（零迁移）。
     刻意过一遍 `normalizeVars`：写库是最后一道闸，越界 / NaN 在这里被夹回来，
     不会顺着存档传给下一个进程。 */
  const vars = normalizeVars(w.vars);
  for (const k of WORLD_VAR_KEYS) { upsertMeta.run(VAR_PREFIX + k, String(vars[k])); bump('worldMetaWriteCount'); }

  /*
   * ★ T-049：持久 NPC 的**人物定义快照**（`npcdef:<id>`）。
   *
   * 与下面 `world_npcs` 的行**在同一次 save 里写** —— 这就是"二者形成一致状态"的全部实现
   * （`loadWorld` 也按"先读快照建骨架、再用行覆盖"的同一顺序读回来）。
   *
   * ⚠️ 只写、**不删**：`world_meta` 里的历史键一律不清理（同 `var:*` 与传闻的既有口径）。
   * 于是手改库留下的、或是将来 `retire` 留下的孤立键不会被"顺手清掉"——
   * 一个将来可能还能救回来的记录，不该被一次常规 save 抹掉。
   */
  /* 计数放在循环**之外**：循环体保持与 T-049 时期**逐字节一致**
     （那条守卫探针的锚点正锚在这三行上 —— D-071 的"不放宽守卫"也包括"不为了插桩打偏锚点"） */
  const npcDefCount = Object.keys(w.npcDefs ?? {}).length;
  for (const [id, def] of Object.entries(w.npcDefs ?? {})) {
    upsertMeta.run(NPCDEF_PREFIX + id, serializePersistentDef(def));
  }
  bump('worldMetaWriteCount', npcDefCount); bump('npcDefWriteCount', npcDefCount);

  /*
   * ★ T-050：`stored` 世界真值（`fact:<id>`）。
   *
   * 写之前再问一次"这条登记成 `stored` 吗"（与读取侧同一条判据）——
   * 内存里若混进了一个 `canon` / `derived` 的键（手写测试数据 / 将来的 bug），
   * 它**进不了库**：那两种真值不该有 KV 副本。
   *
   * 同样是"只写、不删"：历史键一律留着（一个将来可能还能用上的记录，
   * 不该被一次常规 save 抹掉 —— 同 npcdef 的口径）。
   */
  for (const [factId, v] of Object.entries(w.storedFacts ?? {})) {
    if (factDef(factId)?.kind !== 'stored') continue;
    upsertMeta.run(FACT_PREFIX + factId, serializeStoredFact(v));
    bump('worldMetaWriteCount'); bump('factWriteCount');
  }

  /* ★ T-095：事件记录（只写不删，同 fact / npcdef） */
  for (const rec of Object.values(w.incidents ?? {})) {
    if (!rec) continue;
    upsertMeta.run(INCIDENT_META_PREFIX + rec.kind, serializeIncident(rec));
    bump('worldMetaWriteCount');
  }

  /*
   * ★ T-057：**模拟时钟锚点**。每次 save 都写当前版本 ——
   * 于是"升级归零"这件事有确定的落点：读的那一刻归零、随后写回新版本，
   * 第二次重启读到的是当前版本（用户裁决 5："归零只能发生一次"）。
   *
   * ⚠️ 写的是 `w.evolutionSeq` 的**惰性读取值**（`?? 0`），不是"有没有这个字段"。
   */
  upsertMeta.run(
    SIM_CLOCK_KEY,
    JSON.stringify({ rulesVersion: RULES_VERSION, evolution: evolutionSeqOf(w) })
  );
  bump('worldMetaWriteCount');

  /*
   * ★ T-056：**世界演化状态**（周期游标 + 迟滞档位）。
   *
   * ⚠️ 只在**内存里真的有这个状态**时才写（惰性）—— 关着演化开关的世界
   * （parity 探针 / `newWorld()` 直连）一个键都不会多出来，于是"行为零变化"
   * 这件事仍然字节级可验证。
   *
   * ⚠️ 它是"只写、不删"的（同 `var:*` / `npcdef:*` / `fact:*`）：历史键一律留着，
   * 手改库留下的孤立记录不该被一次常规 save 抹掉。
   */
  if (w.evolutionState) {
    upsertMeta.run(EVOLUTION_KEY, serializeEvolutionState(w.evolutionState));
    bump('worldMetaWriteCount');
  }
  if (w.chapter2Clock) { upsertMeta.run(CHAPTER2_CLOCK_KEY, JSON.stringify(w.chapter2Clock)); bump('worldMetaWriteCount'); }
  if (w.scopedWorld) { upsertMeta.run(SCOPED_WORLD_META_KEY, JSON.stringify(w.scopedWorld)); bump('worldMetaWriteCount'); }
  else db.prepare('DELETE FROM world_meta WHERE key = ?').run(SCOPED_WORLD_META_KEY);
  if (w.seal) { upsertMeta.run(SEAL_META_KEY, JSON.stringify(w.seal)); bump('worldMetaWriteCount'); }
  else db.prepare('DELETE FROM world_meta WHERE key = ?').run(SEAL_META_KEY);
  upsertMeta.run(BACKGROUND_META_KEY,JSON.stringify(w.backgroundEvents ?? { version: 1, last: {} }));bump('worldMetaWriteCount');
  if(w.sectRumors){upsertMeta.run(SECT_RUMOR_META_KEY,JSON.stringify(w.sectRumors));bump('worldMetaWriteCount');}
  else db.prepare('DELETE FROM world_meta WHERE key = ?').run(SECT_RUMOR_META_KEY);
  if (w.sectBulletins) { upsertMeta.run(SECT_BULLETIN_META_KEY, JSON.stringify(w.sectBulletins)); bump('worldMetaWriteCount'); }
  else db.prepare('DELETE FROM world_meta WHERE key = ?').run(SECT_BULLETIN_META_KEY);
  if (w.situation) { upsertMeta.run(SITUATION_META_KEY, JSON.stringify(w.situation)); bump('worldMetaWriteCount'); }
  else db.prepare('DELETE FROM world_meta WHERE key = ?').run(SITUATION_META_KEY);
  if (w.sectFacilities || w.sectFacilityAccounts) { upsertMeta.run('sect_facilities', serializeFacilityAccounts(w)); bump('worldMetaWriteCount'); }

  /*
   * ★ T-058：**机会队列 + 去重 / 冷却账本**。
   *
   * 全量路径的口径是"**无条件对齐到库**"（同 `META_KEYS`）：内存空 ⇒ 写 `[]` / `{}`。
   * 这一点与惰性写入**不矛盾**：惰性说的是"没有机会的世界不该多出这个键"
   * （那由 `saveWorldDelta` 的"不脏就不写"承担），而全量 save 的语义是
   * "把内存世界原样落到库" —— 它不能留下一个与内存不一致的旧队列。
   */
  upsertMeta.run(OPPORTUNITY_KEY, serializeOpportunities(w.questOpportunities ?? []));
  bump('worldMetaWriteCount');
  upsertMeta.run(OPPORTUNITY_LEDGER_KEY, serializeOpportunityLedger(w.opportunityLedger ?? {}));
  bump('worldMetaWriteCount');

  /*
   * ★ SOC / T-155：**正在进行的社会场景**。
   *
   * 全量路径的口径与机会队列一致：**无条件对齐到库**（内存空 ⇒ 写 `[]`）——
   * 全量 save 的语义是"把内存世界原样落到库"，它不能留下一个与内存不一致的旧记录。
   * 惰性只由 `saveWorldDelta` 的"不脏就不写"承担。
   */
  upsertMeta.run(SOCIAL_SCENES_KEY, serializeScenes(w.socialScenes ?? []));
  bump('worldMetaWriteCount');
  /* ★ T-188：告示栏。全量路径同样**无条件对齐到库**（内存没有 ⇒ 写空串，读回来就是"没有"） */
  upsertMeta.run(NOTICES_KEY, serializeNotices(w.notices ?? []));
  bump('worldMetaWriteCount');
  upsertMeta.run(SECT_DEEDS_KEY, serializeDeeds(w.sectDeeds));
  bump('worldMetaWriteCount');
  upsertMeta.run(STORY_CLOSEOUT_KEY, serializeStoryCloseout(w.storyCloseout));
  bump('worldMetaWriteCount');
  /* ★ T-181：近况线。全量路径同样**无条件对齐到库**（内存没有 ⇒ 写空串，读回来就是"没有"） */
  upsertMeta.run(NPC_LIFE_KEY, serializeNpcLife(w.npcLife));
  if(w.npcSocialExchange){upsertMeta.run(SOCIAL_EXCHANGE_KEY,serializeSocialLedger(w.npcSocialExchange));bump('worldMetaWriteCount');}
  const dailyRaw = serializeDailyLedger(w.npcDailyLife);
  if(w.npcIntentQuota){upsertMeta.run(NPC_INTENT_QUOTA_KEY,serializeIntentQuota(w.npcIntentQuota));bump('worldMetaWriteCount');}
  else db.prepare('DELETE FROM world_meta WHERE key = ?').run(NPC_INTENT_QUOTA_KEY);
  if(dailyRaw !== undefined){upsertMeta.run(DAILY_LIFE_KEY,dailyRaw);bump('worldMetaWriteCount');}
  bump('worldMetaWriteCount');
  /* ★ T-191：机缘自述账。全量路径同样无条件对齐到库（没有 ⇒ 写空串） */
  upsertMeta.run(FORTUNE_TALES_KEY, serializeFortuneTales(w.fortuneTales));
  upsertMeta.run(LIVING_NPC_ENTITIES_META_KEY, serializeLivingNpcEntities(w.livingNpcEntities));
  upsertMeta.run(LIVING_NPC_STAGE2_META_KEY, serializeLivingNpcStage2(w.livingNpcStage2));
  upsertMeta.run(LIVING_NPC_STAGE3_META_KEY, serializeLivingNpcStage3(w.livingNpcStage3));
  if (w.sectPeerGrowth) { upsertMeta.run(PEER_GROWTH_META_KEY, JSON.stringify(w.sectPeerGrowth)); bump('worldMetaWriteCount'); }
  if (w.npcRealmBaselines) upsertMeta.run(NPC_REALM_BASELINES_KEY, JSON.stringify(w.npcRealmBaselines));
  bump('worldMetaWriteCount');

  const upsertNpc = db.prepare(
    `INSERT INTO world_npcs (id, loc, mood, last, moved, patience, departed, relation, memory,
                             tier, persistence, realm, activity, knowledge, ties, current_occupation, current_goals, sect_peer_need, current_faction, random_npc_binding, life_status, weights_json)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET
      loc = excluded.loc, mood = excluded.mood, last = excluded.last, moved = excluded.moved,
      patience = excluded.patience, departed = excluded.departed,
      relation = excluded.relation, memory = excluded.memory,
      tier = excluded.tier, persistence = excluded.persistence,
      realm = excluded.realm, activity = excluded.activity,
      knowledge = excluded.knowledge, ties = excluded.ties,
      current_occupation=excluded.current_occupation, current_goals=excluded.current_goals, sect_peer_need=excluded.sect_peer_need, current_faction=excluded.current_faction, random_npc_binding=excluded.random_npc_binding,
      life_status=excluded.life_status, weights_json=excluded.weights_json`
  );
  const npcLoopStart = timed ? performance.now() : 0;
  let serializeMs = 0;
  for (const id of Object.keys(w.npc)) {
    const st = w.npc[id]!;
    /*
     * ★ T-048：**transient（随机路人）不落库**。
     *
     * 为什么这是硬约束而不是优化：transient 的语义就是"没有跨重启的连续性"
     * （架构 §7.1 三档），而 `world_npcs` 是**持久**人口表。若把路人写进去，
     * 库里会长出一批"重启后仍然存在、却查不到身份"的行 —— 而 `loadWorld` 的骨架
     * 只按静态表建，那些行会被当成"已删除的 NPC"丢掉（见上面的 `if (!st) continue`），
     * 于是每次重启都在库里留一批孤儿行，越积越多。
     *
     * 判据问**注册表**（"当前档位只有一个真相"）：静态卡司 `'static'`、路人 `'transient'`、
     * 升格之后 `'persistent'` ⇒ 这一行**不用改**就能正确地把 T-049 后的持久路人写下去。
     */
    if (npcDefOf(w, id)?.persistence === 'transient') continue;
    const s0 = timed ? performance.now() : 0;
    const cols = serializeNpcColumns(st);
    if (timed) serializeMs += performance.now() - s0;
    upsertNpc.run(
      id, st.loc, st.mood, st.last, st.moved,
      st.patience ?? null,
      st.departed ? 1 : 0,
      cols.relation, cols.memory,
      /*
       * ── M5-B（T-072）：Runtime State 的**惰性写入** ──
       * 没有值就写 NULL，**绝不在这里补一个默认值**：`undefined` 的语义是
       * 「还没被运行时改写过」，由读取侧（`npcDefOf`）回落到出身初值。
       * 若这里顺手写个 0 / 'static'，就等于把"没写过"永久变成"写过"，而且
       * 存量档与新建档会表现出两种不同的状态 —— 这正是本 TASK 要避免的。
       */
      st.tier ?? null,
      st.persistence ?? null,
      st.realm ?? null,
      st.activity ?? null,
      cols.knowledge,
      /* ★ T-187：交情（NULL = 还没跟谁有过交情；与 knowledge 同一条惰性纪律） */
      cols.ties, st.currentOccupation??null, st.currentGoals===undefined?null:JSON.stringify(parseCurrentGoals(st.currentGoals)??[]),
      st.sectPeerNeed===undefined?null:JSON.stringify(parseSectPeerNeed(st.sectPeerNeed)??null),
      validRuntimeIdentityText(st.currentFaction)?st.currentFaction:null,
      st.randomNpcBinding===undefined?null:JSON.stringify(parseRandomNpcBinding(st.randomNpcBinding)??null),
      st.lifeStatus ?? null,
      st.weights === undefined ? null : JSON.stringify(parseWeights(st.weights))
    );
    bump('upsertNpcCount');
  }
  if (timed) {
    /*
     * ★ `sqliteWriteMs` 只记**语句本身**的耗时 —— 把序列化那一份从循环里扣掉。
     * 否则"遍历 / `JSON.stringify` / `statement.run`"三笔账会糊在一起，
     * 而用户 §四 要的正是把它们**分开**归因。
     */
    const loopMs = performance.now() - npcLoopStart;
    bump('sqliteWriteMs', Math.max(0, loopMs - serializeMs));
    bump('serializeNpcMs', serializeMs);
  }

  /* 全量写过 ⇒ 账本作废（对"已经全部落盘"的世界，"待落盘"没有意义） */
  clearPersistenceTracking(w);
  if (timed) bump('totalPersistenceMs', performance.now() - t0);
}

/* ============================================================================
 * ★★ PERF-P1：**增量保存**（`Full World Persistence → Changed State Persistence`）
 * ==========================================================================
 *
 * 与上面 `saveWorld` 的差别只有一句：**写哪些行由账本决定，而不是由"全枚举"决定**。
 *
 * | | `saveWorld`（全量） | `saveWorldDelta`（增量） |
 * |---|---|---|
 * | world_meta | 全部键（含 npcdef/fact/var） | 只在账本里出现过的那些 |
 * | world_npcs | `Object.keys(w.npc)` **全量 UPSERT** | 只有 `change.npcs` |
 * | JSON.stringify | **每个 NPC** 都 stringify relation/memory/knowledge | **只有脏 NPC**（用户 §十八） |
 * | 无变化时 | 仍然写满一遍 | **一次 DB 调用都不做**（`skippedSaveCount`） |
 *
 * 三条必须守住的性质：
 *
 * 1. **不削弱事务语义**（用户 §九 / §A）：本函数**不自己开事务、不 commit、不 rollback**，
 *    它只是"往当前事务里写几行"。边界仍由 `game/runtime.ts` 的 `commitAtomically` 决定 ——
 *    所以"HTTP 返回成功但一半没落盘"这种分裂状态在结构上写不出来。
 * 2. **清洗账本不是它的事**：它**不清账**（清账由调用方在 COMMIT 成功之后做）。
 *    在事务里清账会让"写失败 ⇒ 回滚 ⇒ 账已清"变成**静默丢存档**（用户 §十）。
 * 3. **兜底优先**：`changeSetOf` 拿不到、或 `full` 为真 ⇒ **落到全量**。
 *    宁可慢，绝不少写 —— 这是"漏保存"这类坏法的唯一防线。
 *
 * ⚠️ **transient 仍然不落库**：判据与全量路径**同一行**（问注册表，不用 id 前缀猜，
 * 用户 §十三）。delta 只让"脏的"NPC 走到这一行，语义一个字节都没变。
 *
 * ⚠️ **删除只删 `removedNpcs`**（用户 §十二 / §十六）：它只装"删之前是 persistent"的 id
 * （由 `markNpcRemoved` 的第三参数裁决），所以**不会为了发现 deletion 去全表 enumerate**。
 */
export function saveWorldDelta(w: WorldState): void {
  const untracked = changeSetOf(w) === undefined;
  adoptNpcRealmBaselines(w, staticRealmAuthors());
  const change = changeSetOf(w);
  /* 没有账本 ⇒ 无法知道"哪些变了" ⇒ 只能全量（绝不赌） */
  if (untracked || !change || change.full) { saveWorld(w); return; }

  const hasMeta = change.meta.size > 0 || change.vars.size > 0
    || change.npcDefs.size > 0 || change.facts.size > 0;
  const hasNpc = change.npcs.size > 0 || change.removedNpcs.size > 0;
  if (!hasMeta && !hasNpc) { bump('skippedSaveCount'); return; }

  const timed = persistenceStatsEnabled();
  const t0 = timed ? performance.now() : 0;
  bump('incrementalSaveCount');
  bump('dirtyNpcCount', change.npcs.size);

  const db = getDb();
  const upsertMeta = db.prepare(
    'INSERT INTO world_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  );

  if (hasMeta) {
    /* ---- world_meta 标量分区（只写账本里点过名的那些）---- */
    for (const part of change.meta) {
      switch (part) {
        case 'npcIntentQuota':
          if(w.npcIntentQuota)upsertMeta.run(NPC_INTENT_QUOTA_KEY,serializeIntentQuota(w.npcIntentQuota));
          else db.prepare('DELETE FROM world_meta WHERE key = ?').run(NPC_INTENT_QUOTA_KEY);
          break;
        case 'npcDailyLife': {
          const raw = serializeDailyLedger(w.npcDailyLife);
          if(raw !== undefined)upsertMeta.run(DAILY_LIFE_KEY,raw);
          break;
        }
        case 'npcSocialExchange':
          if(w.npcSocialExchange)upsertMeta.run(SOCIAL_EXCHANGE_KEY,serializeSocialLedger(w.npcSocialExchange));
          break;
        case 'seed': upsertMeta.run('seed', String(worldSeedOf(w))); break;
        case 'day': upsertMeta.run('day', String(w.day)); break;
        case 'hour': upsertMeta.run('hour', String(w.hour)); break;
        case 'tick': upsertMeta.run('tick', String(w.tick)); break;
        case 'seeded': upsertMeta.run('seeded', w.seeded ? '1' : '0'); break;
        case 'rumors': upsertMeta.run('rumors', JSON.stringify(w.rumors)); break;
        case 'simClock':
          upsertMeta.run(SIM_CLOCK_KEY,
            JSON.stringify({ rulesVersion: RULES_VERSION, evolution: evolutionSeqOf(w) }));
          break;
        case 'scopedWorld':
          if (w.scopedWorld) upsertMeta.run(SCOPED_WORLD_META_KEY, JSON.stringify(w.scopedWorld));
          break;
        case 'seal':
          if (w.seal) upsertMeta.run(SEAL_META_KEY, JSON.stringify(w.seal));
          break;
        case 'backgroundEvents':
          if(w.backgroundEvents)upsertMeta.run(BACKGROUND_META_KEY,JSON.stringify(w.backgroundEvents));
          break;
        case 'sectRumors':
          if(w.sectRumors)upsertMeta.run(SECT_RUMOR_META_KEY,JSON.stringify(w.sectRumors));
          break;
        case 'sectBulletins':
          if (w.sectBulletins) upsertMeta.run(SECT_BULLETIN_META_KEY, JSON.stringify(w.sectBulletins));
          break;
        case 'situation':
          if (w.situation) upsertMeta.run(SITUATION_META_KEY, JSON.stringify(w.situation));
          break;
        case 'chapter2Clock':
          if (w.chapter2Clock) upsertMeta.run(CHAPTER2_CLOCK_KEY, JSON.stringify(w.chapter2Clock));
          break;
        case 'sectFacilities':
          if (w.sectFacilities || w.sectFacilityAccounts) upsertMeta.run('sect_facilities', serializeFacilityAccounts(w));
          break;
        case 'evolutionState':
          /* 与全量同一条惰性口径：内存里没有这个状态 ⇒ 一个键都不写 */
          if (w.evolutionState) upsertMeta.run(EVOLUTION_KEY, serializeEvolutionState(w.evolutionState));
          break;
        case 'incidents':
          /* ★ T-095：把当前记录整份写回（只写不删） */
          for (const rec of Object.values(w.incidents ?? {})) {
            if (!rec) continue;
            upsertMeta.run(INCIDENT_META_PREFIX + rec.kind, serializeIncident(rec));
            bump('worldMetaWriteCount');
          }
          break;
        case 'questOpportunities':
          /*
           * ★ T-058：脏了就把**当前**队列与账本一起写（空则写 `[]` / `{}`）。
           *
           * ⚠️ 这里**不能**用 `if (w.questOpportunities) …` 那种惰性写法：
           * "机会全到期、队列清空"本身就是一次必须落盘的变化 ——
           * 不写的话，重启会把已经清掉的队列从库里读回来（假复活）。
           */
          upsertMeta.run(OPPORTUNITY_KEY, serializeOpportunities(w.questOpportunities ?? []));
          upsertMeta.run(OPPORTUNITY_LEDGER_KEY, serializeOpportunityLedger(w.opportunityLedger ?? {}));
          bump('worldMetaWriteCount');
          break;
        case 'socialScenes':
          /*
           * ★ SOC / T-155：脏了就把**当前**场景列表写回（空则写 `[]`）。
           * 与 `questOpportunities` 同一条：这里**不能**用"有才写"的惰性写法 ——
           * "场景全部过期、列表清空"本身就是一次必须落盘的变化。
           */
          upsertMeta.run(SOCIAL_SCENES_KEY, serializeScenes(w.socialScenes ?? []));
          bump('worldMetaWriteCount');
          break;
        case 'notices':
          /*
           * ★ T-188：脏了就把**当前**告示列表写回（空则写空串）。
           * 与 `socialScenes` 同一条：这里**不能**用"有才写"的惰性写法 ——
           * "栏上最后一张到期、列表清空"本身就是一次必须落盘的变化。
           */
          upsertMeta.run(NOTICES_KEY, serializeNotices(w.notices ?? []));
          bump('worldMetaWriteCount');
          break;
        case 'storyCloseout':
          upsertMeta.run(STORY_CLOSEOUT_KEY, serializeStoryCloseout(w.storyCloseout));
          bump('worldMetaWriteCount');
          break;
        case 'sectDeeds':
          upsertMeta.run(SECT_DEEDS_KEY, serializeDeeds(w.sectDeeds));
          bump('worldMetaWriteCount');
          break;
        case 'npcLife':
        // Existing life handling follows; the exchange uses its own dirty partition.
          /* ★ T-181：脏了就写当前账（与全量同一个序列化器） */
          upsertMeta.run(NPC_LIFE_KEY, serializeNpcLife(w.npcLife));
          bump('worldMetaWriteCount');
          break;
        case 'sectPeerGrowth':
          upsertMeta.run(PEER_GROWTH_META_KEY, JSON.stringify(w.sectPeerGrowth ?? {version:1,sects:{}}));
          bump('worldMetaWriteCount');
          break;
        case 'npcRealmBaselines':
          upsertMeta.run(NPC_REALM_BASELINES_KEY, JSON.stringify(w.npcRealmBaselines ?? {}));
          bump('worldMetaWriteCount');
          break;
        case 'fortuneTales':
          /* ★ T-191：脏了就写当前账（与全量同一个序列化器） */
          upsertMeta.run(FORTUNE_TALES_KEY, serializeFortuneTales(w.fortuneTales));
          bump('worldMetaWriteCount');
          break;
        case 'livingNpcEntities':
          upsertMeta.run(LIVING_NPC_ENTITIES_META_KEY, serializeLivingNpcEntities(w.livingNpcEntities));
          bump('worldMetaWriteCount');
          break;
        case 'livingNpcStage2':
          upsertMeta.run(LIVING_NPC_STAGE2_META_KEY, serializeLivingNpcStage2(w.livingNpcStage2));
          bump('worldMetaWriteCount');
          break;
        case 'livingNpcStage3':
          upsertMeta.run(LIVING_NPC_STAGE3_META_KEY, serializeLivingNpcStage3(w.livingNpcStage3));
          bump('worldMetaWriteCount');
          break;
      }
      bump('worldMetaWriteCount');
    }

    /* ---- 世界变量：只写变了的那几个键（`normalizeVars` 仍是最后一道闸）---- */
    if (change.vars.size) {
      const vars = normalizeVars(w.vars);
      for (const k of change.vars) {
        upsertMeta.run(VAR_PREFIX + k, String(vars[k]));
        bump('worldMetaWriteCount');
      }
    }

    /* ---- 人物定义快照：只写升格过的那些（与它的 `world_npcs` 行同一次写）---- */
    for (const id of change.npcDefs) {
      const def = w.npcDefs?.[id];
      if (!def) continue;
      upsertMeta.run(NPCDEF_PREFIX + id, serializePersistentDef(def));
      bump('worldMetaWriteCount'); bump('npcDefWriteCount');
    }

    /* ---- stored 世界真值：只写变过的那几条；仍复核"登记为 stored"（与全量同一判据）---- */
    for (const factId of change.facts) {
      const v = w.storedFacts?.[factId];
      if (!v || factDef(factId)?.kind !== 'stored') continue;
      upsertMeta.run(FACT_PREFIX + factId, serializeStoredFact(v));
      bump('worldMetaWriteCount'); bump('factWriteCount');
    }
  }

  /* ---- 删除：只删账本点名的（且它们在删之前确实是 persistent）---- */
  if (change.removedNpcs.size) {
    const delNpc = db.prepare('DELETE FROM world_npcs WHERE id = ?');
    for (const id of change.removedNpcs) {
      delNpc.run(id);
      bump('deletedNpcCount');
    }
  }

  /* ---- NPC 行：**只 serialize 脏的那些**（用户 §十八：不许先 stringify 500 个再筛）---- */
  if (change.npcs.size) {
    const upsertNpc = db.prepare(
      `INSERT INTO world_npcs (id, loc, mood, last, moved, patience, departed, relation, memory,
                               tier, persistence, realm, activity, knowledge, ties, current_occupation, current_goals, sect_peer_need, current_faction, random_npc_binding, life_status, weights_json)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET
          loc = excluded.loc, mood = excluded.mood, last = excluded.last, moved = excluded.moved,
          patience = excluded.patience, departed = excluded.departed,
          relation = excluded.relation, memory = excluded.memory,
          tier = excluded.tier, persistence = excluded.persistence,
          realm = excluded.realm, activity = excluded.activity,
          knowledge = excluded.knowledge, ties = excluded.ties,
          current_occupation=excluded.current_occupation, current_goals=excluded.current_goals, sect_peer_need=excluded.sect_peer_need, current_faction=excluded.current_faction, random_npc_binding=excluded.random_npc_binding,
          life_status=excluded.life_status, weights_json=excluded.weights_json`
      );
    let serializeMs = 0;
    for (const id of change.npcs) {
      const st = w.npc[id];
      /* 账本里的 id 可能已经不在世界里（同一轮里"生成 → 又被回收"）⇒ 跳过，不写幽灵行 */
      if (!st) continue;
      /* 与全量路径**同一行判据**：transient 不落库（`npcdef` 前缀判档位是禁止的） */
      if (npcDefOf(w, id)?.persistence === 'transient') continue;
      const s0 = timed ? performance.now() : 0;
      const cols = serializeNpcColumns(st);
      if (timed) serializeMs += performance.now() - s0;
      upsertNpc.run(
        id, st.loc, st.mood, st.last, st.moved,
        st.patience ?? null,
        st.departed ? 1 : 0,
        cols.relation, cols.memory,
        st.tier ?? null,
        st.persistence ?? null,
        st.realm ?? null,
        st.activity ?? null,
        cols.knowledge,
        cols.ties, st.currentOccupation??null, st.currentGoals===undefined?null:JSON.stringify(parseCurrentGoals(st.currentGoals)??[]),
        st.sectPeerNeed===undefined?null:JSON.stringify(parseSectPeerNeed(st.sectPeerNeed)??null),
      validRuntimeIdentityText(st.currentFaction)?st.currentFaction:null,
      st.randomNpcBinding===undefined?null:JSON.stringify(parseRandomNpcBinding(st.randomNpcBinding)??null),
      st.lifeStatus ?? null,
      st.weights === undefined ? null : JSON.stringify(parseWeights(st.weights))
      );
      bump('upsertNpcCount');
    }
    if (timed) bump('serializeNpcMs', serializeMs);
  }

  if (timed) {
    bump('sqliteWriteMs', performance.now() - t0);
    bump('totalPersistenceMs', performance.now() - t0);
  }
}

/** 清空世界存档（管理/测试用） */
export function clearWorld(): void {
  getDb().prepare('DELETE FROM world_meta').run();
  getDb().prepare('DELETE FROM world_npcs').run();
}
