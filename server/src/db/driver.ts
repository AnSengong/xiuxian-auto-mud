/**
 * SQLite 驱动封装 —— 全项目**唯一**允许直接使用 node:sqlite 的文件。
 *
 * 为什么单独收口：
 *   node:sqlite 目前是实验特性，Node 小版本升级可能改变行为。
 *   收口于此文件后，真要换驱动（备选：node-sqlite3-wasm）只需改这里，业务代码零改动。
 *
 * 业务代码禁止 import 'node:sqlite'，只能经 Repository 访问数据。
 */
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DB_PATH } from '../shared/config.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SERVER_ROOT = path.resolve(HERE, '..', '..');
/** 独立项目根目录（server/ 的上一级），DB_PATH 相对项目根解析，默认 data/xiuxian.db。 */
const PROJECT_ROOT = path.resolve(SERVER_ROOT, '..');

/** 数据库文件绝对路径 */
export const DB_FILE = path.isAbsolute(DB_PATH) ? DB_PATH : path.join(PROJECT_ROOT, DB_PATH);

let _db: DatabaseSync | null = null;
const TRANSACTION_CONTEXT = Symbol('DatabaseTransactionContext');
export interface TransactionContext { readonly [TRANSACTION_CONTEXT]: true }
let activeTransaction: { token: TransactionContext; db: DatabaseSync } | null = null;
let readProjection: { token: TransactionContext; db: DatabaseSync; prepared:Map<string,ReturnType<DatabaseSync['prepare']>>; independent:boolean; recordCaches?:Map<ProjectionTable,TableReadCache>; versions?:{dataVersion:number;schemaVersion:number} } | null = null;
/** True only inside the lexical SQLite query_only barrier and its existing snapshot transaction. */
export function isReadProjection(): boolean {return readProjection!==null&&activeTransaction?.db===readProjection.db&&activeTransaction.token===readProjection.token;}
/** Synchronous snapshot construction cannot write; an outer action retains its original transaction. */
export function withReadProjection<T>(read:()=>T):T{
  const db=getDb(),outer=activeTransaction?.db===db;
  const project=()=>{
    const prior=readProjection,wasReadOnly=Number((db.prepare('PRAGMA query_only').get() as {query_only:number}).query_only)===1;
    db.exec('PRAGMA query_only=ON');readProjection={db,token:currentTransactionContext(),prepared:new Map(),independent:prior?.independent??!outer};
    try{const value=read();if(value instanceof Promise)throw Error('read_projection_must_be_synchronous');return value;}
    finally{readProjection=prior;db.exec(wasReadOnly?'PRAGMA query_only=ON':'PRAGMA query_only=OFF');}
  };
  return activeTransaction?.db===db?project():transaction(()=>project());
}
const projectionTables=['world_meta','pgx_identity','pgx_institution_accounts','pgx_grants','pgx_receipts','pgx_story_runs','pgx_story_facts'] as const;
export type ProjectionTable=typeof projectionTables[number];
type TableReadCache={db:DatabaseSync;session:ReturnType<DatabaseSync['createSession']>;dataVersion:number;schemaVersion:number;values:Map<string,{value:unknown;bytes:number}>;bytes:number};
const tableReadCaches=new Map<ProjectionTable,TableReadCache>();
function discardTableReadCaches():void{for(const c of tableReadCaches.values())c.session.close();tableReadCaches.clear();}
/** Local native changesets plus external data/schema versions, inside a pinned
 * independent read-only snapshot. Action/nested transaction reads never publish
 * uncommitted values. This caches validated records, never an access decision.
 */
export function memoUnchangedProjectionTable<T>(table:ProjectionTable,key:string,read:()=>T):T{
  if(!projectionTables.includes(table))throw Error('unsupported_projection_table');
  const frame=readProjection;if(!frame?.independent||!isReadProjection())return read();
  const db=frame.db;
  if(!frame.versions){
    db.prepare('SELECT key FROM world_meta LIMIT 1').get();
    frame.versions={dataVersion:Number(db.prepare('PRAGMA data_version').get()!.data_version),schemaVersion:Number(db.prepare('PRAGMA schema_version').get()!.schema_version)};
  }
  const {dataVersion,schemaVersion}=frame.versions,checked=frame.recordCaches??(frame.recordCaches=new Map());let cache=checked.get(table);
  if(!cache){
    cache=tableReadCaches.get(table);
    if(!cache||cache.db!==db||cache.dataVersion!==dataVersion||cache.schemaVersion!==schemaVersion||cache.session.changeset().byteLength!==0){
      cache?.session.close();cache={db,session:db.createSession({table}),dataVersion,schemaVersion,values:new Map(),bytes:0};tableReadCaches.set(table,cache);
    }
    checked.set(table,cache);
  }
  const prior=cache.values.get(key);if(prior)return prior.value as T;
  const value=read();
  if(value===undefined||value===null||typeof value!=='object'||Object.isFrozen(value)){
    let bytes:number;try{bytes=(JSON.stringify(value)?.length??0)*4+key.length*4+64;}catch{return value;}
    if(bytes<=(table==='world_meta'?4*1024*1024:262144)){const count=table==='world_meta'?64:1024,budget=4*1024*1024;
      while(cache.values.size>=count||cache.bytes+bytes>budget){const first=cache.values.keys().next().value;if(first===undefined)break;cache.bytes-=cache.values.get(first)!.bytes;cache.values.delete(first);}
      cache.values.set(key,{value,bytes});cache.bytes+=bytes;
    }
  }
  return value;
}
export function memoUnchangedWorldMeta<T>(key:string,read:()=>T):T{return memoUnchangedProjectionTable('world_meta',key,read);}

type SqlGetResult=ReturnType<ReturnType<DatabaseSync['prepare']>['get']>;
type SqlAllResult=ReturnType<ReturnType<DatabaseSync['prepare']>['all']>;
const reusableReadStatements=new WeakMap<DatabaseSync,Map<string,ReturnType<DatabaseSync['prepare']>>>();
/** Statement bytecode only: results always execute against SQLite. No values or eligibility are cached. */
function projectionStatement(sql:string,mode:'get'|'all',params:readonly unknown[]):ReturnType<DatabaseSync['prepare']>{
  const db=getDb(),frame=readProjection;
  if(frame&&isReadProjection()&&frame.db===db&&typeof sql==='string'&&params.every(x=>x===null||['string','number','bigint'].includes(typeof x))){
    const key=mode+'\0'+params.length+'\0'+sql,prior=frame.prepared.get(key);if(prior)return prior;
    // Keep function calls/iterators/configurable statements on the ordinary path.
    if(/^\s*SELECT\b/i.test(sql)&&!/[A-Za-z_]\w*\s*\(/.test(sql)){
      let shared=reusableReadStatements.get(db);if(!shared){shared=new Map();reusableReadStatements.set(db,shared);}
      let statement=shared.get(key);if(!statement){statement=db.prepare(sql);if(shared.size>=128)shared.delete(shared.keys().next().value!);shared.set(key,statement);}
      frame.prepared.set(key,statement);return statement;
    }
  }
  return db.prepare(sql);
}
export function readProjectionGet(sql:string,...params:SQLInputValue[]):SqlGetResult;
export function readProjectionGet(sql:string,named:Record<string,SQLInputValue>,...params:SQLInputValue[]):SqlGetResult;
export function readProjectionGet(sql:string,...params:unknown[]):SqlGetResult{const statement=projectionStatement(sql,'get',params);return Reflect.apply(statement.get,statement,params) as SqlGetResult;}
export function readProjectionAll(sql:string,...params:SQLInputValue[]):SqlAllResult;
export function readProjectionAll(sql:string,named:Record<string,SQLInputValue>,...params:SQLInputValue[]):SqlAllResult;
export function readProjectionAll(sql:string,...params:unknown[]):SqlAllResult{const statement=projectionStatement(sql,'all',params);return Reflect.apply(statement.all,statement,params) as SqlAllResult;}
/** Read-only state for Repository projection optimization; grants no mutation capability. */
export function hasActiveTransaction(): boolean {
  return activeTransaction !== null && activeTransaction.db === _db;
}
/** Only the original synchronous world transaction can supply a valid mutation capability. */
export function currentTransactionContext(): TransactionContext {
  if (!activeTransaction || activeTransaction.db !== _db) throw new Error('transaction_required');
  return activeTransaction.token;
}
export function assertTransactionContext(token: TransactionContext): void {
  if (!activeTransaction || activeTransaction.db !== _db || token !== activeTransaction.token) throw new Error('transaction_required');
}

/** 获取连接（懒加载） */
export function getDb(): DatabaseSync {
  if (_db) return _db;
  fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
  _db = new DatabaseSync(DB_FILE);
  // Serialize short cross-process write transactions without retrying model calls.
  _db.exec('PRAGMA busy_timeout = 1000;');
  _db.exec('PRAGMA journal_mode = WAL;');
  _db.exec('PRAGMA foreign_keys = ON;');
  return _db;
}

/**
 * 执行建表脚本。**分三阶段，顺序不能换**：
 *
 *   1. `schema.sql`        —— 建表 + 建「只涉及初始列」的索引
 *   2. `ensureColumns()`   —— 给存量库补后加的列
 *   3. `POST_MIGRATE_SQL`  —— 建「涉及后加列」的索引
 *   4. `assertRequiredTables()` —— ★ T-234：核对登记过的后加表都已建出（不建表，只点名报缺）
 *
 * 为什么必须分阶段：存量库上，schema.sql 会先执行，此时后加的列还不存在，
 * 若在那里建索引就会直接 `no such column` 启动失败。
 * 而全新库因为建表时就带了新列，同样的 SQL 又完全正常 ——
 * **所以只有存量库会炸，测试库（每次删除重建）测不出来**。真实踩过一次。
 */
export function migrate(): void {
  const schemaPath = path.join(HERE, 'schema.sql');
  const sql = fs.readFileSync(schemaPath, 'utf8');
  getDb().exec(sql);
  ensureColumns();
  getDb().exec(POST_MIGRATE_SQL);
  assertRequiredTables();
  assertPgxColumns();
}

/**
 * ★ T-234：后加的**整张表**登记在此（D-253 起 M5-H 的新表都往这里追加一行）。
 *
 * 新表靠 `schema.sql` 的 `CREATE TABLE IF NOT EXISTS` 在存量库上整表补出来 —— 不需要 `ALTER`，
 * 所以不进 `REQUIRED_COLUMNS`。这里只做**收尾核对**：migrate 跑完某张登记的表仍不存在
 * （例如 schema.sql 里漏写、或写错表名），就在启动时**点名抛错**，
 * 而不是等到第一次读写才冒出一句 `no such table`。
 *
 * ⚠️ 日后给这些表**加列**：照 D-012 纪律走 `REQUIRED_COLUMNS`（两处同时登记）。
 */
export const REQUIRED_TABLES: readonly string[] = [
  'content_item_drafts', 'content_item_releases',
  'content_spell_drafts', 'content_spell_releases',
  'content_monster_drafts', 'content_monster_releases',
  'content_npc_drafts', 'content_npc_releases',
  'npc_chat_adjudication_budget',
  'pgx_fortune_owners','pgx_fortune_sources','pgx_fortune_draws','pgx_fortune_chains','pgx_fortune_trials',
  'pgx_identity','pgx_grants','pgx_institution_accounts','pgx_account_entries','pgx_requests','pgx_receipts','pgx_story_runs','pgx_story_facts',
  'party_books', 'party_members', 'party_occupancies', 'party_requests', 'party_instances', 'party_instance_members', 'party_readiness', 'party_rewards',
  'ch3_causal_ledgers','ch3_causal_sources','ch3_causal_grants','ch3_causal_receipts','ch3_causal_knowledge','ch3_causal_results','ch3_causal_requests','ch3_causal_pools','ch3_causal_reservations',
  'ch3_tournament_seasons','ch3_tournament_matches','ch3_tournament_receipts','ch3_tournament_sources',
  'ch3_clinic_sources_draft', 'ch3_clinic_batches_draft', 'ch3_clinic_operations_draft',
  'ch3_mentor_life_profiles_draft','ch3_mentor_life_activity_draft','ch3_mentor_life_encounters_draft','ch3_mentor_life_sources','ch3_mentor_life_tasks','ch3_mentor_life_reactions',
  'ch3_mentor_life_returns',
  // G4 official durable school and mentor support.
  'ch3_school_sources', 'ch3_inner_records', 'ch3_inner_promotions', 'ch3_mentor_records', 'ch3_mentor_contracts', 'ch3_mentor_lessons', 'ch3_lesson_sources', 'ch3_mentor_profiles_draft', 'ch3_mentor_aid_receipts', 'ch3_school_course_selection', 'ch3_school_task_bindings', 'ch3_school_source_events',
  'private_world_instances', 'private_world_operations', 'private_world_control_intents',
  'shared_creation_publications',
  'shared_creation_operations',
  'player_creations', 'player_creation_versions',
  /* T-234 / D-253：NPC × 玩家 对话摘要（repo：pair-memory-repo.ts） */
  'npc_player_memory',
  /* T-237 / D-260：NPC 自述事实锁定（repo：self-fact-repo.ts） */
  'npc_self_facts',
  /* C2-11d / D-310：破境资料 / 经历的 AI 展示缓存（repo：realm-ai-text-repo.ts） */
  'realm_ai_text',
  /* AUC-TX-02：双玩家一口价寄售（repo：auction-repo.ts） */
  'auction_listings', 'auction_escrow', 'auction_receipts',
  /* NPC 坊市抢购的规则预算（repo：auction-repo.ts） */
  'auction_npc_budgets',
  /* AUC-02-B：真竞价（repo：auction-repo.ts） */
  'auction_bid_listings', 'auction_bid_escrow', 'auction_bid_receipts',
  /* D-323：坊市 NPC 竞价（repo：auction-repo.ts） */
  'auction_npc_bidders', 'auction_npc_allowances', 'auction_npc_bid_commitments',
  'auction_npc_bid_decisions', 'auction_npc_mint', 'auction_npc_sunk',
  'auction_fairs','auction_fair_lots','auction_fair_consignments','auction_fair_proxies','auction_fair_sunk',
  'auction_fair_receipts','auction_fair_attendance','auction_fair_ledger','auction_fair_calls',
  'event_delivery',
  /* 独立项目新增：奖励与待领、自由奇遇、世界引擎、稀缺资源竞争、羁绊台账、人物命格词条、小镇风貌志、宗门风波与江湖小宗门、跨地聊天、隐世家族与跨势力战役 */
  'reward_receipts', 'pending_rewards', 'free_encounters', 'llm_world_state', 'player_chronicle',
  'scarce_resources', 'scarce_claims', 'npc_bond_ledger', 'player_traits', 'town_gazettes',
  'sect_affairs', 'dynamic_sects', 'dynamic_sect_relations',
  'world_chat_messages', 'hidden_clans', 'hidden_clan_relations', 'clan_campaigns', 'clan_campaign_contribs',
  'dynamic_map_branches', 'dynamic_locations', 'dynamic_location_claims'
];

function assertRequiredTables(): void {
  const rows = getDb().prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name?: string }>;
  const have = new Set(rows.map((r) => String(r.name ?? '')));
  const missing = REQUIRED_TABLES.filter((t) => !have.has(t));
  if (missing.length > 0) throw new Error('migrate(): schema.sql 没建出登记的表：' + missing.join(', '));
}

/** PGX v1 tables are additive. Malformed pre-existing tables fail closed; no invented data. */
function assertPgxColumns(): void {
  const required: Readonly<Record<string,readonly string[]>> = {
    pgx_identity:['world_id','owner_id','institution_id','version','revision','sealed','body'],
    pgx_grants:['id','world_id','owner_id','institution_id','program_id','kind','version','status','revision','primary_study','source_receipt_id','body'],
    pgx_institution_accounts:['world_id','owner_id','institution_id','version','revision','available','total','body'],
    pgx_account_entries:['id','world_id','owner_id','institution_id','version','business_key','source_receipt_id','body'],
    pgx_requests:['world_id','owner_id','request_id','version','digest','receipt_id'],
    pgx_receipts:['id','world_id','owner_id','version','kind','target_id','request_id','business_key','body'],
    pgx_story_runs:['id','world_id','owner_id','institution_id','version','revision','state','integrity','body'],
    pgx_story_facts:['id','world_id','owner_id','institution_id','version','kind','subject_id','source_receipt_id','body'],
    pgx_fortune_owners:['world_id','owner_id','version','revision','active_chain_id','day_high_water','last_observed_utc','body'],
    pgx_fortune_sources:['world_id','owner_id','source_key','version','kind','source_receipt_id','body'],
    pgx_fortune_draws:['world_id','owner_id','day_bucket','ordinal','rule_version','source_key','result','chain_id','receipt_id','body'],
    pgx_fortune_chains:['world_id','owner_id','chain_id','version','revision','phase','content_version','source_key','active_trial_id','recognized_receipt_id','body'],
    pgx_fortune_trials:['world_id','owner_id','trial_id','version','revision','chain_id','attempt_no','instance_version','status','entry_receipt_id','snapshot_hash','body'],
  };
  for (const [table,columns] of Object.entries(required)) {
    const have=new Set((getDb().prepare(`PRAGMA table_info(${table})`).all() as Array<{name:string}>).map(r=>r.name));
    const missing=columns.filter(c=>!have.has(c));
    if(missing.length)throw new Error(`migrate(): PGX table ${table} missing columns: ${missing.join(',')}`);
  }
}

/** 需要补的列：表名 / 列名 / DDL。新增列一律登记在此。 */
const REQUIRED_COLUMNS: Array<[string, string, string]> = [
  ['llm_world_state','active_chain_json','ALTER TABLE llm_world_state ADD COLUMN active_chain_json TEXT'],
  ['llm_world_state','clues_json',"ALTER TABLE llm_world_state ADD COLUMN clues_json TEXT NOT NULL DEFAULT '[]'"],
  ['llm_world_state','aspiration',"ALTER TABLE llm_world_state ADD COLUMN aspiration TEXT NOT NULL DEFAULT 'wander'"],
  ['llm_world_state','seen_sources_json',"ALTER TABLE llm_world_state ADD COLUMN seen_sources_json TEXT NOT NULL DEFAULT '[]'"],
  ['player_chronicle','subject_id','ALTER TABLE player_chronicle ADD COLUMN subject_id TEXT'],
  ['player_chronicle','player_age','ALTER TABLE player_chronicle ADD COLUMN player_age INTEGER'],
  ['llm_world_state','last_seen_tick','ALTER TABLE llm_world_state ADD COLUMN last_seen_tick INTEGER NOT NULL DEFAULT 0'],
  ['llm_world_state','last_seen_day','ALTER TABLE llm_world_state ADD COLUMN last_seen_day INTEGER NOT NULL DEFAULT 1'],
  ['llm_world_state','auto_policy_json','ALTER TABLE llm_world_state ADD COLUMN auto_policy_json TEXT'],
  ['dynamic_map_branches','art_poem',"ALTER TABLE dynamic_map_branches ADD COLUMN art_poem TEXT NOT NULL DEFAULT ''"],
  ['dynamic_map_branches','art_palette',"ALTER TABLE dynamic_map_branches ADD COLUMN art_palette TEXT NOT NULL DEFAULT 'mist_jade'"],
  ['dynamic_map_branches','art_file','ALTER TABLE dynamic_map_branches ADD COLUMN art_file TEXT'],
  ['dynamic_map_branches','art_source',"ALTER TABLE dynamic_map_branches ADD COLUMN art_source TEXT NOT NULL DEFAULT 'svg'"],
  ['auction_fairs','projected_slot','ALTER TABLE auction_fairs ADD COLUMN projected_slot INTEGER NOT NULL DEFAULT 0'],
  ['auction_fairs','projected_at_utc','ALTER TABLE auction_fairs ADD COLUMN projected_at_utc INTEGER NOT NULL DEFAULT 0'],
  ['world_events', 'speaker', 'ALTER TABLE world_events ADD COLUMN speaker TEXT'],
  /* 组 A：事件可见范围。存量行默认 'self' —— 宁可少给，不要错给。 */
  ['world_events', 'audience', "ALTER TABLE world_events ADD COLUMN audience TEXT NOT NULL DEFAULT 'self'"],
  /* 组 A：把「我去过哪」从全局搬到玩家身上 */
  ['players', 'visited', "ALTER TABLE players ADD COLUMN visited TEXT NOT NULL DEFAULT '{}'"],
  /* RB-03：世界落库所需 —— 核心 NPC 的因果状态此前只活在内存里 */
  ['world_npcs', 'patience', 'ALTER TABLE world_npcs ADD COLUMN patience INTEGER'],
  ['world_npcs', 'departed', 'ALTER TABLE world_npcs ADD COLUMN departed INTEGER NOT NULL DEFAULT 0'],
  /* RB-12：AI usage 台账补两个维度 */
  ['ai_usage', 'source', "ALTER TABLE ai_usage ADD COLUMN source TEXT NOT NULL DEFAULT 'remote'"],
  ['ai_usage', 'npc_id', 'ALTER TABLE ai_usage ADD COLUMN npc_id TEXT'],
  /*
   * M3（T-014）：功法 / 装备槽 / 主线阶段。
   * 存量库靠这三条补列，新库由 schema.sql 直接建出 —— **两处必须同时登记**，
   * 否则存量库会 `no such column`（D-012 踩过的那个），而全新库永远测不出来。
   */
  ['players', 'arts', "ALTER TABLE players ADD COLUMN arts TEXT NOT NULL DEFAULT '[]'"],
  ['players', 'cultivation_version', 'ALTER TABLE players ADD COLUMN cultivation_version INTEGER NOT NULL DEFAULT 0'],
  ['players', 'cultivation_json', 'ALTER TABLE players ADD COLUMN cultivation_json TEXT'],
  ['players', 'equip', "ALTER TABLE players ADD COLUMN equip TEXT NOT NULL DEFAULT '{}'"],
  ['players', 'quests', "ALTER TABLE players ADD COLUMN quests TEXT NOT NULL DEFAULT '{}'"],
  /*
   * M4（T-024）：因果链 + NPC 关系与记忆。
   *
   * ⚠️ 与上面三列**同样的纪律**：schema.sql 与这里必须**同时登记**，
   * 否则只有存量库会崩（全新库建表时就带着新列，测试库每次删建，永远测不出来）。
   * 守卫在 `tests/db.test.ts`，并且有配套的「变异探针」证明它真会红
   * （tools/probe-migration-guard.cjs）；真实 dev 库副本的升级另由
   * tools/probe-m4-migration.mts 验证。
   *
   * 两处都用**可空**列，不带 DEFAULT：
   *   · 语义：NULL = 「这条事件没有因果上游」/「这个 NPC 还没记住任何人」；
   *   · 代价：补列不必重写存量行 —— 而"行数不变"正是本 TASK 的验收项之一。
   * 反例见 players 的三列：它们有 DEFAULT，因为那里"没有"确实该读成"空数组"。
   */
  ['world_events', 'cause_event_id', 'ALTER TABLE world_events ADD COLUMN cause_event_id INTEGER'],
  ['world_npcs', 'relation', 'ALTER TABLE world_npcs ADD COLUMN relation TEXT'],
  ['world_npcs', 'memory', 'ALTER TABLE world_npcs ADD COLUMN memory TEXT'],
  /*
   * 真人试玩第二轮（P2/P3）：附近聊天的交谈对象 + 事件的「我的行迹」标记。
   * 四列全部可空（NULL = 既有语义：对所有人说 / 普通事件），补列不必重写存量行。
   * schema.sql 与这里**同时登记**（D-012 的纪律，守卫在 tests/db.test.ts 的迁移清单）。
   */
  ['chat_messages', 'target_id', 'ALTER TABLE chat_messages ADD COLUMN target_id TEXT'],
  ['chat_messages', 'target_type', 'ALTER TABLE chat_messages ADD COLUMN target_type TEXT'],
  ['chat_messages', 'target_name', 'ALTER TABLE chat_messages ADD COLUMN target_name TEXT'],
  ['world_events', 'memo', 'ALTER TABLE world_events ADD COLUMN memo INTEGER'],
  /* ★ T-173：旁观描写只给旁人看（可空；NULL/0 = 普通事件 ⇒ 存量行一行不改）。与 schema.sql 同时登记（D-012）。 */
  ['world_events', 'others_only', 'ALTER TABLE world_events ADD COLUMN others_only INTEGER'],
  /*
   * M5-A（T-039）：AI 台账补 Provider 归因 + 排队时长 + Token。
   *
   * 六列全部**可空**（D-046 决策六）：
   *   · `provider` / `model`  —— 归因用；External-only 阶段 provider 恒 'external'
   *   · `queue_ms`            —— **External-only 阶段恒 NULL**（本地 Worker 才有排队概念）
   *   · `input_tokens` / `output_tokens` —— 拿不到就留空（用户明确允许）
   *   · `retry`               —— 重试次数
   * 与 M3/M4 那几列**同一条纪律**：schema.sql 与这里必须**同时登记**（D-012），
   * 否则只有存量库会 `no such column`，而测试库每次删建、永远测不出来。
   */
  ['ai_usage', 'provider', 'ALTER TABLE ai_usage ADD COLUMN provider TEXT'],
  ['ai_usage', 'model', 'ALTER TABLE ai_usage ADD COLUMN model TEXT'],
  ['ai_usage', 'queue_ms', 'ALTER TABLE ai_usage ADD COLUMN queue_ms INTEGER'],
  ['ai_usage', 'input_tokens', 'ALTER TABLE ai_usage ADD COLUMN input_tokens INTEGER'],
  ['ai_usage', 'output_tokens', 'ALTER TABLE ai_usage ADD COLUMN output_tokens INTEGER'],
  ['ai_usage', 'retry', 'ALTER TABLE ai_usage ADD COLUMN retry INTEGER'],
  ['ai_usage', 'rid', 'ALTER TABLE ai_usage ADD COLUMN rid TEXT'],
  ['ai_usage', 'trace_id', 'ALTER TABLE ai_usage ADD COLUMN trace_id TEXT'],
  ['ai_usage', 'slot', 'ALTER TABLE ai_usage ADD COLUMN slot TEXT'],
  ['ai_usage', 'snapshot_hash', 'ALTER TABLE ai_usage ADD COLUMN snapshot_hash TEXT'],
  ['ai_usage', 'fallback', 'ALTER TABLE ai_usage ADD COLUMN fallback INTEGER NOT NULL DEFAULT 0'],
  /*
   * M5-A（T-040）：事件润色的展示列。
   * 可空：NULL = 尚未润色（读侧取规则原文）。同样必须**两处同时登记**（D-012）。
   */
  ['world_events', 'background_kind', 'ALTER TABLE world_events ADD COLUMN background_kind TEXT'],
  ['world_events', 'polish_text', 'ALTER TABLE world_events ADD COLUMN polish_text TEXT'],
  ['world_events', 'evolution_trace', 'ALTER TABLE world_events ADD COLUMN evolution_trace TEXT'],
  ['world_events', 'pgx_disclosure', 'ALTER TABLE world_events ADD COLUMN pgx_disclosure TEXT'],
  /*
   * M5-B（T-072）：NPC 的 Runtime State —— 「当前分层 / 当前持久化档位 / 当前修为 / 当前活动」。
   *
   * 四列**全部可空、无 DEFAULT**：NULL = 「还没被运行时改写过」⇒ 读成 `undefined` ⇒
   * 回落到静态表（日后是 Identity）的**出身初值**。这条与 relation / memory 是同一套纪律：
   *   · 可空 ⇒ 补列不必重写存量行（"行数不变"是 T-072 的验收项）；
   *   · 不预置 ⇒ `newWorld()` 不会给每个 NPC 塞上默认值，parity 哈希不漂。
   * ⚠️ 与 `schema.sql` **同时登记**（D-012），否则只有存量库会 `no such column`。
   */
  ['world_npcs', 'tier', 'ALTER TABLE world_npcs ADD COLUMN tier INTEGER'],
  ['world_npcs', 'persistence', 'ALTER TABLE world_npcs ADD COLUMN persistence TEXT'],
  ['world_npcs', 'realm', 'ALTER TABLE world_npcs ADD COLUMN realm INTEGER'],
  ['world_npcs', 'activity', 'ALTER TABLE world_npcs ADD COLUMN activity TEXT'],
  ['world_npcs', 'random_npc_binding', 'ALTER TABLE world_npcs ADD COLUMN random_npc_binding TEXT'],
  ['world_npcs', 'current_faction', 'ALTER TABLE world_npcs ADD COLUMN current_faction TEXT'],
  ['world_npcs', 'current_occupation', 'ALTER TABLE world_npcs ADD COLUMN current_occupation TEXT'],
  ['world_npcs', 'current_goals', 'ALTER TABLE world_npcs ADD COLUMN current_goals TEXT'],
  ['world_npcs', 'sect_peer_need', 'ALTER TABLE world_npcs ADD COLUMN sect_peer_need TEXT'],
  /*
   * M5-C（T-050）：NPC 的知识 —— 「他认为世界是什么样」（架构 §9 / §12）。
   *
   * 可空、无 DEFAULT：NULL = 「他还什么都没学到」⇒ 读成 `undefined` ⇒ 读侧给 `[]`。
   * 与 relation / memory 同一条纪律（补列不必重写存量行；不预置 ⇒ `newWorld()` 不漂 parity），
   * 同样与 `schema.sql` **两处同时登记**（D-012）——否则只有存量库会 `no such column`，
   * 而测试库每次删建、全新库建表时就带着新列，永远测不出来。
   */
  ['world_npcs', 'knowledge', 'ALTER TABLE world_npcs ADD COLUMN knowledge TEXT'],
  /*
   * ★ T-187：NPC 与 NPC 之间的交情 —— 「镇上的人彼此什么关系」。
   *
   * 与 knowledge / relation / memory **同一条纪律**：可空、无 DEFAULT ⇒
   * NULL = 「他还没跟谁有过交情」⇒ 读成 `undefined` ⇒ 读侧只算静态底子
   * （`npc-ties.famOf`）。同样与 `schema.sql` **两处同时登记**（D-012）。
   */
  ['world_npcs', 'ties', 'ALTER TABLE world_npcs ADD COLUMN ties TEXT'],
  ['world_npcs', 'life_status', 'ALTER TABLE world_npcs ADD COLUMN life_status TEXT'],
  ['world_npcs', 'weights_json', 'ALTER TABLE world_npcs ADD COLUMN weights_json TEXT'],
  /*
   * ACCT（T-159）：邮箱账号两列。
   * 可空、无 DEFAULT：NULL = 游客账号（存量行全是这个语义，补列不重写）；
   * 与 schema.sql **两处同时登记**（D-012）——否则只有存量库会 `no such column`。
   */
  ['players', 'email', 'ALTER TABLE players ADD COLUMN email TEXT'],
  ['players', 'pass_hash', 'ALTER TABLE players ADD COLUMN pass_hash TEXT']
];

/** 涉及「后加列」的索引必须放在这里（见 migrate 的说明） */
const POST_MIGRATE_SQL = `
CREATE INDEX IF NOT EXISTS idx_events_actor_id ON world_events(actor, id);
CREATE INDEX IF NOT EXISTS idx_events_audience_id ON world_events(audience, id);
-- ★ T-159：邮箱唯一（部分索引：NULL 不参与唯一性 —— 游客账号可以有任意多个）
CREATE UNIQUE INDEX IF NOT EXISTS idx_players_email ON players(email) WHERE email IS NOT NULL;
`;

function hasColumn(table: string, column: string): boolean {
  const rows = getDb().prepare('PRAGMA table_info(' + table + ')').all() as Array<{ name?: string }>;
  return rows.some((r) => r.name === column);
}

function ensureColumns(): void {
  for (const [table, column, ddl] of REQUIRED_COLUMNS) {
    if (!hasColumn(table, column)) {
      getDb().exec(ddl);
    }
  }
}

/**
 * 把一个**同步**的写序列包进单个 SQLite 事务（审计 P1-03 修复）。
 *
 * 为什么需要它：一次玩家行动要依次写「玩家 / 事件 / 世界」三处，此前没有事务 ——
 * 中途失败会留下自相矛盾的存档（实测：玩家位置已落盘为新地点，tick 与世界却停在旧值）。
 *
 * 为什么收口在 driver 而不是各 Repository：node:sqlite 只允许本文件直接使用，
 * 而 BEGIN/COMMIT/ROLLBACK 属于驱动细节。业务层只调本函数，不碰 SQL 事务语句。
 *
 * 只处理**同步**回调：`node:sqlite` 是同步驱动，而异步回调会让事务横跨 `await`，
 * 期间另一个请求可能在同一连接上再开一个事务 —— 那是"隐式提交/无 END"这类最难查的坑。
 * 单机 SQLite 场景不需要分布式事务，本地事务已经足够。
 */
export function transaction<T>(fn: (tx: TransactionContext) => T, immediate=false): T {
  const db = getDb();
  db.exec(immediate?'BEGIN IMMEDIATE':'BEGIN');
  const token: TransactionContext = Object.freeze({[TRANSACTION_CONTEXT]: true as const});
  activeTransaction = {token,db};
  try {
    const r = fn(token);
    db.exec('COMMIT');
    return r;
  } catch (e) {
    try {
      db.exec('ROLLBACK');
    } catch {
      /* 回滚本身失败（例如连接已断）：不掩盖原始错误，把第一个异常抛出去 */
    }
    throw e;
  } finally {
    activeTransaction = null;
  }
}

/** 连通性探测：供 /health 使用 */
export function pingDb(): boolean {
  try {
    const row = getDb().prepare('SELECT 1 AS v').get() as { v?: number } | undefined;
    return !!row && row.v === 1;
  } catch {
    return false;
  }
}

/** 关闭连接（测试与优雅退出用） */
export function closeDb(): void {
  if (_db) {
    discardTableReadCaches();
    try { _db.close(); } catch { /* 已关闭则忽略 */ }
    _db = null;
  }
}
