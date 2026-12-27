-- 《天道无常 H5 Alpha》表结构
-- 变更规则：修改本文件必须同时更新 docs/construction/DECISIONS.md
-- 全部使用 IF NOT EXISTS，保证启动时幂等执行。

-- CONTENT-EDITOR-ITEMS-01 / D-CONTENT-EDITOR-02: authoring, never player/world state.
-- CONTENT-EDITOR-NPCS-01 / D-CONTENT-EDITOR-05
CREATE TABLE IF NOT EXISTS content_npc_drafts (
  id TEXT PRIMARY KEY,
  version INTEGER NOT NULL CHECK(version > 0),
  base_revision INTEGER NOT NULL CHECK(base_revision >= 0),
  original_key TEXT,
  body TEXT NOT NULL CHECK(json_valid(body)),
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS content_npc_releases (
  revision INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('publish','rollback')),
  target_revision INTEGER,
  body TEXT NOT NULL CHECK(json_valid(body))
);

CREATE TABLE IF NOT EXISTS content_monster_drafts (
  id TEXT PRIMARY KEY,
  version INTEGER NOT NULL CHECK(version > 0),
  base_revision INTEGER NOT NULL CHECK(base_revision >= 0),
  original_key TEXT,
  body TEXT NOT NULL CHECK(json_valid(body)),
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS content_monster_releases (
  revision INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('publish','rollback')),
  target_revision INTEGER,
  body TEXT NOT NULL CHECK(json_valid(body))
);

CREATE TABLE IF NOT EXISTS content_spell_drafts (
  id TEXT PRIMARY KEY,
  version INTEGER NOT NULL CHECK(version > 0),
  base_revision INTEGER NOT NULL CHECK(base_revision >= 0),
  original_key TEXT,
  body TEXT NOT NULL CHECK(json_valid(body)),
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS content_spell_releases (
  revision INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('publish','rollback')),
  target_revision INTEGER,
  body TEXT NOT NULL CHECK(json_valid(body))
);

CREATE TABLE IF NOT EXISTS content_item_drafts (
  id TEXT PRIMARY KEY,
  version INTEGER NOT NULL CHECK(version > 0),
  base_revision INTEGER NOT NULL CHECK(base_revision >= 0),
  original_key TEXT,
  body TEXT NOT NULL CHECK(json_valid(body)),
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS content_item_releases (
  revision INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('publish','rollback')),
  target_revision INTEGER,
  body TEXT NOT NULL CHECK(json_valid(body))
);

-- ============ 玩家（私有数据） ============
CREATE TABLE IF NOT EXISTS players (
  id          TEXT PRIMARY KEY,          -- 玩家 id（uuid）
  token       TEXT NOT NULL UNIQUE,      -- 游客登录令牌
  -- ★ T-159：邮箱账号（两列**全部可空**）。
  --   NULL = 游客账号 —— 存量行全是这个语义，补列不重写任何一行（D-012 纪律）。
  --   ⚠️ 唯一索引涉及后加列 ⇒ 建在 driver.ts 的 POST_MIGRATE_SQL，
  --   写在这里会让存量库启动时 `no such column`（文件顶部已注明）。
  email       TEXT,                      -- 登录邮箱（规范化小写；唯一）
  pass_hash   TEXT,                      -- scrypt 哈希（scrypt$N$r$p$salt$hash）；**绝不进快照**
  name        TEXT NOT NULL,
  root        TEXT NOT NULL,             -- 灵根 key
  body        TEXT NOT NULL,             -- 体质 key
  origin      TEXT NOT NULL,             -- 出身 key
  realm       INTEGER NOT NULL DEFAULT 0,
  cultivation_version INTEGER NOT NULL DEFAULT 0,
  cultivation_json TEXT,
  cult        INTEGER NOT NULL DEFAULT 0,
  cult_need   INTEGER NOT NULL DEFAULT 30,
  hp          INTEGER NOT NULL,
  hp_max      INTEGER NOT NULL,
  mp          INTEGER NOT NULL,
  mp_max      INTEGER NOT NULL,
  atk         INTEGER NOT NULL DEFAULT 3,
  stones      INTEGER NOT NULL DEFAULT 0,
  items       TEXT NOT NULL DEFAULT '[]',-- JSON: [{name,n}]
  flags       TEXT NOT NULL DEFAULT '{}',-- JSON: 因果/记忆标记
  visited     TEXT NOT NULL DEFAULT '{}',-- JSON: {locId:n} 我已踏足的地点（组 A 修正：原为全局）
  -- M3（T-014 预置）：以下三列的类型、建表、落库一次做齐；
  -- 写入方分别归 T-015（功法）/ T-016（装备槽）/ T-019（主线）。
  arts        TEXT NOT NULL DEFAULT '[]',-- JSON: 已学功法 key 列表
  equip       TEXT NOT NULL DEFAULT '{}',-- JSON: {weapon:name|null, armor:name|null}
  quests      TEXT NOT NULL DEFAULT '{}',-- JSON: {questKey:stage} 主线阶段
  loc         TEXT NOT NULL,             -- 当前地点 id
  online      INTEGER NOT NULL DEFAULT 1,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  last_seen   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_players_loc ON players(loc);

-- ============ 世界元信息（共享，全局唯一一份） ============
CREATE TABLE IF NOT EXISTS world_meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- ============ 世界 NPC 状态（共享） ============
CREATE TABLE IF NOT EXISTS world_npcs (
  id       TEXT PRIMARY KEY,
  loc      TEXT NOT NULL,
  mood     INTEGER NOT NULL DEFAULT 50,
  last     INTEGER NOT NULL DEFAULT -1,   -- 上次说的台词下标，避免连续重复
  moved    INTEGER NOT NULL DEFAULT 0,
  -- tier3 核心 NPC 的因果状态（RB-03：此前只活在内存里，重启就回档）
  patience INTEGER,
  departed INTEGER NOT NULL DEFAULT 0,    -- 0/1：是否已经「走了」
  -- M4（T-024 预置）：NPC 对玩家的关系与记忆。读写方归 T-028。
  -- 可空而不是 NOT NULL DEFAULT：NULL = 「还没记住任何人」，与 TS 侧的可选字段一一对应，
  -- 而且补列时不必重写存量行（存量行语义上确实"还没学过"）。
  relation TEXT,                          -- JSON: {玩家id: 好感度}
  memory   TEXT,                          -- JSON: [{about,what,tick,eventId}]
  -- M5-B（T-072）：NPC 的 Runtime State —— 「当前值」只住在这里，
  -- 静态表（日后是 Identity）里的同名字段只是**出身初值**。
  -- 四列**全部可空无默认值**：NULL = 「还没被运行时改写过」⇒ 读成 undefined ⇒ 回落初值。
  -- 与 relation/memory 同一条纪律：可空 ⇒ 补列不重写存量行；不预置 ⇒ newWorld() 不漂 parity。
  -- ⚠️ 与 driver.ts 的 REQUIRED_COLUMNS 同时登记（D-012），否则只有存量库会崩。
  tier        INTEGER,                    -- 当前分层 0~3（缺省 = NpcDef.tier）
  persistence TEXT,                       -- 'static' | 'transient' | 'persistent'（缺省 = 静态卡司 static，其余 transient）
  realm       INTEGER,                    -- 当前修为档次（缺省 = 0；T-046 的 identity.realm0 落地后改由它回落）
  activity    TEXT,                       -- 当前活动档位（缺省 = 由本职行为表决定）
  random_npc_binding TEXT,                -- C2-97b immutable birthplace/activity snapshot; transient never saved
  current_faction TEXT,                   -- C2-09e current affiliation; NULL falls back to birth identity
  current_occupation TEXT,                -- CH2-M4-B1：规则当前行当
  current_goals TEXT,                     -- JSON bounded goals; fixed peer executor uses closed keys
  sect_peer_need TEXT,                    -- JSON closed duty phase/version/need instance
  -- M5-C（T-050）：NPC 的知识 —— 「他认为世界是什么样」（不是记忆）。
  -- 可空无默认值，与 relation / memory 同一条纪律：NULL = 「他还什么都没学到」
  -- ⇒ 读成 undefined ⇒ 读侧（domain/facts.knowledgeOf）给 []。补列不重写存量行。
  -- ⚠️ 与 driver.ts 的 REQUIRED_COLUMNS 同时登记（D-012），否则只有存量库会崩。
  knowledge   TEXT,                       -- JSON: [{ref,perceived,confidence,importance,sourceType,...}]
  -- ★ T-187：NPC 与 NPC 之间的交情（「镇上的人彼此什么关系」）。
  -- 与 relation / memory / knowledge 同一条纪律：可空无默认值 ⇒ NULL = 「还没跟谁有过交情」
  -- ⇒ 读成 undefined ⇒ 读侧（domain/npc-ties.famOf）只算静态底子。补列不重写存量行。
  -- ⚠️ 与 driver.ts 的 REQUIRED_COLUMNS 同时登记（D-012），否则只有存量库会崩。
  ties        TEXT,                       -- JSON: {对方npcId: {fam,trust,lastTick}}（上限 8，按最久未动淘汰）
  -- 独立项目：显式生命周期与五维性情权重（可空，旧档回落 departed/中性派生）
  life_status TEXT,
  weights_json TEXT
);

-- ============ 事件流（共享，世界的历史） ============
CREATE TABLE IF NOT EXISTS world_events (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  at       INTEGER NOT NULL,               -- 时间戳(ms)
  tick     INTEGER NOT NULL,               -- 世界刻
  kind     TEXT NOT NULL,                  -- sys/good/bad/say/epic/move/chat/join/leave/combat
  text     TEXT NOT NULL,
  -- 可见范围（组 A 修正）：self 仅 actor 可见 / scene 同 loc 可见 / world 全服可见
  audience TEXT NOT NULL DEFAULT 'self',
  actor    TEXT,                           -- 触发者玩家 id（self 事件必填）
  loc      TEXT,                           -- 发生地点（scene 事件必填）
  speaker  TEXT,                           -- 说话者显示名（say/chat 用）
  -- M4（T-024 预置）：因果链 —— 这条事件由哪一条已发生的事件引起（PRD §24-27）。
  -- 可空：绝大多数事件没有因果上游，"指不回去就留空，不许编一个"（写入方归 T-026）。
  cause_event_id INTEGER,
  -- 真人试玩第二轮（P3）：「我的行迹」标记。可空：NULL/0 = 普通事件，
  -- ★ T-177 / D-196：取值扩为 1 = 行迹 · 2 = 只记行迹、不上日志（同次动作里第二条起推进的线）。列不变。
  memo INTEGER,
  -- ★ T-173：旁观描写标记 —— 1 = 只给同地点的旁人看，当事人（actor）自己不看
  -- （「某某静坐了片刻…」「某某周身鼓荡起一股气」）。可空：NULL/0 = 普通事件。
  -- 与 join/leave 的 T-033 屏蔽同一条读侧规则（event-repo 的 VISIBILITY_WHERE / eventsOfPlayer）。
  others_only INTEGER,
  -- M5-A（T-040）：AI 润色后的**展示文本**。
  -- 口径（D-044 决策三 + D-046）：规则文本先落库（玩家立刻看到），AI 异步润色成功后
  -- **更新同一条 eventId 的这一列**，绝不新增第二条重复事件。
  -- `text` 列始终保留规则原文（它是权威事实，可回查）；读侧取 COALESCE(polish_text, text)。
  -- 可空：NULL = 尚未润色 / 润色失败 —— 此时读出来就是规则文本，行为与润色前完全一致。
  background_kind TEXT,                  -- FEEDBACK-BG-01 stable public background category
  polish_text TEXT,
  -- LW-4 internal rule receipt; nullable for ordinary events and all historical rows.
  evolution_trace TEXT,
  pgx_disclosure TEXT                   -- PGX-MAP-WIRE-01 original content visibility stamp
);
CREATE INDEX IF NOT EXISTS idx_events_loc_id ON world_events(loc, id);
CREATE INDEX IF NOT EXISTS idx_events_id ON world_events(id);
-- 注意：涉及「后加的列」的索引不要写在这里。
-- 存量库上 schema.sql 会先于 ensureColumns 执行，索引引用还不存在的列会直接报
-- `no such column`（真实踩过）。这类索引统一放到 driver.ts 的 POST_MIGRATE_SQL。

-- ============ 附近聊天（共享，按地点隔离） ============
CREATE TABLE IF NOT EXISTS chat_messages (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  at       INTEGER NOT NULL,
  speaker  TEXT NOT NULL,                -- 角色名
  actor    TEXT,                         -- 玩家 id
  loc      TEXT NOT NULL,                -- 可见范围 = 同地点
  text     TEXT NOT NULL,
  -- 真人试玩第二轮（P2）：「对谁说」。可空：NULL = 对附近所有人（既有语义）。
  -- target_name 由服务端解析显示名，前端不查表。与 driver.ts 同时登记（D-012 纪律）。
  target_id   TEXT,
  target_type TEXT,                      -- 'player' | 'npc'
  target_name TEXT
);
CREATE INDEX IF NOT EXISTS idx_chat_loc_id ON chat_messages(loc, id);

-- ============ AI 调用记录（Usage，铁律 7 / RB-12） ============
CREATE TABLE IF NOT EXISTS ai_usage (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  at        INTEGER NOT NULL,
  kind      TEXT NOT NULL,                -- 用途：npc_talk / event_narrative / parser ...
  source    TEXT NOT NULL DEFAULT 'remote',-- remote=真远端调用；rule=本地规则（默认不记）
  player_id TEXT,
  npc_id    TEXT,
  chars     INTEGER NOT NULL DEFAULT 0,   -- 产出字符数（Alpha 用字符数近似 token 口径）
  ok        INTEGER NOT NULL DEFAULT 1,
  latency   INTEGER NOT NULL DEFAULT 0,   -- 毫秒
  note      TEXT,
  -- M5-A（T-039）：Provider 归因 + 排队时长 + Token。
  -- 六列全部**可空**（D-046 决策六）：
  --   provider/model  归因用；External-only 阶段 provider 恒 'external'
  --   queue_ms       External-only 阶段恒 NULL（本地 Worker 才有排队概念）
  --   input/output_tokens  拿不到就留空（用户明确允许）
  --   retry          重试次数
  -- ⚠️ 与 driver.ts 的 REQUIRED_COLUMNS **同时登记**（D-012），否则只有存量库会崩。
  provider      TEXT,
  model         TEXT,
  queue_ms      INTEGER,
  input_tokens  INTEGER,
  output_tokens INTEGER,
  retry         INTEGER,
  -- 独立项目：调用追踪观测（可空，旧档为 NULL）
  rid           TEXT,
  trace_id      TEXT,
  slot          TEXT,
  snapshot_hash TEXT,
  fallback      INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_ai_usage_kind ON ai_usage(kind);

-- D-NPC-LIFE-09: AI consultation quota survives clearWorld and process restarts.
-- No world/player FK: clearing game data must never refund remote-call admission.
-- Repository validates and bounds current/previous real day plus at most 400 attempts.
CREATE TABLE IF NOT EXISTS npc_chat_adjudication_budget (
  id TEXT PRIMARY KEY CHECK(id = 'global'),
  value TEXT NOT NULL
);

-- ============ ★ T-234 / D-253：NPC × 玩家 对话摘要（M5-H 长期记忆） ============
-- 一行 = 某位 NPC 对某名玩家的一场对话的摘要（规则摘要或过闸后的 AI 摘要）。
-- 只经 `repositories/pair-memory-repo.ts` 读写；上限 / 截断 / 闭集校验全在 repo（参数也只在那里）。
--   source          'rule' | 'ai'（闭集；repo 写入前校验）
--   title / content  按 code point 截断到 20 / 120 字（repo 写入前截）
--   created_tick    世界刻；读取排序 = created_tick DESC, id DESC（确定性，不看 last_used_tick）
--   last_used_tick  只给诊断（最近一次进 prompt 的世界刻）；**不参与排序 / 淘汰**。可空 = 没用过
-- 每对（npc_id, player_id）≤12 条，超出删最旧（created_tick 最小，同刻删 id 小的）。删号由 repo 级联清。
-- 整张表是新表 ⇒ 全部列都是「初始列」，索引写在这里没问题（存量库上 CREATE TABLE IF NOT EXISTS 会整表补出来）。
-- ⚠️ 日后给本表**加列**：照 D-012 纪律，schema.sql 与 driver.ts 的 REQUIRED_COLUMNS 两处同时登记，
--    涉及新列的索引放 POST_MIGRATE_SQL。
CREATE TABLE IF NOT EXISTS npc_player_memory (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  npc_id         TEXT NOT NULL,
  player_id      TEXT NOT NULL,
  title          TEXT NOT NULL,
  content        TEXT NOT NULL,
  source         TEXT NOT NULL,
  importance     INTEGER NOT NULL DEFAULT 0,
  created_tick   INTEGER NOT NULL,
  last_used_tick INTEGER
);
CREATE INDEX IF NOT EXISTS idx_pair_memory_pair_tick ON npc_player_memory(npc_id, player_id, created_tick);
-- 删号级联按 player_id 一刀删；复合索引以 npc_id 打头用不上，单列补一条
CREATE INDEX IF NOT EXISTS idx_pair_memory_player ON npc_player_memory(player_id);

-- ============ ★ T-237 / D-260：NPC 自述事实锁定（M5-H 事实一致性） ============
-- 一行 = 某位 NPC 在自由应答里**第一次**亲口说出的一条关于自己的事（出身 / 师承 / 年纪 / 旧事）。
-- 只经 `repositories/self-fact-repo.ts` 读写。**不可覆盖**：主键 (npc_id, fact_key)，写入用 INSERT OR IGNORE。
--   fact_key    'origin' | 'master' | 'age_band' | 'past_event:1' | 'past_event:2' | 'past_event:3'（闭集；repo 写入前校验）
--   value       ≤40 字（code point；repo 写入前截）
--   first_tick  首次说出的世界刻
--   source      'preset' | 'ai'（闭集）—— 现行实现**只写 'ai'**；预置事实每次从 pastOf 现算、不入库
--   source_ref  对话来源（`playerId|tick`）—— 诊断用，不参与任何判定
-- ⚠️ 铁律 3：本表只约束「NPC 说什么」，不被任何判定 / 剧情 / 数值读取（domain 规则层不 import 本表的 repo，有源码守卫）。
-- ⚠️ 日后给本表**加列**：照 D-012 纪律，schema.sql 与 driver.ts 的 REQUIRED_COLUMNS 两处同时登记。
CREATE TABLE IF NOT EXISTS npc_self_facts (
  npc_id      TEXT NOT NULL,
  fact_key    TEXT NOT NULL,
  value       TEXT NOT NULL,
  first_tick  INTEGER NOT NULL,
  source      TEXT NOT NULL,
  source_ref  TEXT,
  PRIMARY KEY (npc_id, fact_key)
);

-- ============ ★ C2-11d / D-310：破境资料 / 经历的 AI 展示缓存（玩家私有） ============
-- 一行 = 某位玩家的**一个 rule-owned 实例**（资料 noteId 如 'note:3:risk' / 经历 'experience:3' | 'experience:6'）
-- 的那一次 AI 改写。只经 `repositories/realm-ai-text-repo.ts` 读写。
--   subtemplate   'realm_note' | 'realm_experience'（闭集；= AIGateway event_polish 的个人子模板）
--   anchor        同实例同规则版本判据（规则版本 | 种子 | 获得时刻 | 规则原文指纹）；迟到回调只能更新 anchor 相同、仍在 pending 的行
--   status        'pending' | 'ok' | 'rejected' | 'failed'（闭集）；pending 也算「机会已用掉」，此后不再调
--   text          审核通过的展示文本（≤240 字）；其余状态为 NULL
--   requested_at / updated_at  服务端毫秒时间（诊断用）
-- ⚠️ 铁律 3：本表只是展示缓存，规则层不读；AI 文本不写玩家存档、不进 Knowledge、不改 factId / 数值 / 来源 / 入口。
-- 删号由 player-repo.deletePlayer 级联清；世界重置不清（玩家资料簿随玩家存档保留）。
-- 整张表是新表 ⇒ 全部列都是「初始列」。日后加列：schema.sql 与 driver.ts 的 REQUIRED_COLUMNS 两处同时登记。
CREATE TABLE IF NOT EXISTS realm_ai_text (
  player_id     TEXT NOT NULL,
  instance_id   TEXT NOT NULL,
  subtemplate   TEXT NOT NULL,
  anchor        TEXT NOT NULL,
  status        TEXT NOT NULL,
  text          TEXT,
  requested_at  INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL,
  PRIMARY KEY (player_id, instance_id)
);

-- LW-5 owner-private immutable draft versions (D-LW5-02).
-- LW-5-B migration draft. INTEGRATE must add these tables to schema.sql
-- and REQUIRED_TABLES; this file is not loaded by the production driver yet.
CREATE TABLE IF NOT EXISTS player_creations (
  owner_id TEXT NOT NULL REFERENCES players(id),
  id TEXT NOT NULL,
  head_revision INTEGER NOT NULL CHECK (head_revision BETWEEN 1 AND 20),
  created_at INTEGER NOT NULL CHECK (created_at >= 0),
  updated_at INTEGER NOT NULL CHECK (updated_at >= 0),
  PRIMARY KEY (owner_id, id),
  UNIQUE (id)
);

CREATE TABLE IF NOT EXISTS player_creation_versions (
  owner_id TEXT NOT NULL,
  creation_id TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision BETWEEN 1 AND 20),
  kind TEXT NOT NULL CHECK (kind = 'scene_text'),
  location_id TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL CHECK (created_at >= 0),
  request_id TEXT NOT NULL,
  request_fingerprint TEXT NOT NULL,
  PRIMARY KEY (owner_id, creation_id, revision),
  UNIQUE (owner_id, request_id),
  FOREIGN KEY (owner_id, creation_id) REFERENCES player_creations(owner_id, id)
);

-- Defence in depth: saved versions are append-only, including for accidental SQL.
CREATE TRIGGER IF NOT EXISTS player_creation_versions_no_update
BEFORE UPDATE ON player_creation_versions BEGIN
  SELECT RAISE(ABORT, 'immutable_creation_version');
END;
CREATE TRIGGER IF NOT EXISTS player_creation_versions_no_delete
BEFORE DELETE ON player_creation_versions BEGIN
  SELECT RAISE(ABORT, 'immutable_creation_version');
END;

-- LW-6 / D-LW6-03: fixed-version publications and durable operation receipts.
-- LW-6-B migration draft. Root INTEGRATE copies into schema.sql and registers
-- both tables in REQUIRED_TABLES. This draft is not loaded by production.
CREATE TABLE IF NOT EXISTS shared_creation_publications (
  id TEXT NOT NULL PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES players(id),
  creation_id TEXT NOT NULL,
  creation_revision INTEGER NOT NULL CHECK (creation_revision BETWEEN 1 AND 20),
  location_id TEXT NOT NULL,
  author_name_at_publish TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('active','withdrawn')),
  publication_revision INTEGER NOT NULL,
  created_at INTEGER NOT NULL CHECK (created_at >= 0),
  withdrawn_at INTEGER,
  UNIQUE(owner_id,id),
  FOREIGN KEY(owner_id,creation_id,creation_revision)
    REFERENCES player_creation_versions(owner_id,creation_id,revision),
  CHECK ((state='active' AND publication_revision=1 AND withdrawn_at IS NULL)
      OR (state='withdrawn' AND publication_revision=2 AND withdrawn_at IS NOT NULL AND withdrawn_at>=created_at))
);
CREATE UNIQUE INDEX IF NOT EXISTS shared_creation_active_owner
  ON shared_creation_publications(owner_id) WHERE state='active';
CREATE INDEX IF NOT EXISTS shared_creation_active_location
  ON shared_creation_publications(location_id,state);
CREATE TABLE IF NOT EXISTS shared_creation_operations (
  owner_id TEXT NOT NULL REFERENCES players(id),
  request_id TEXT NOT NULL,
  fingerprint TEXT NOT NULL CHECK (length(fingerprint)=64),
  kind TEXT NOT NULL CHECK (kind IN ('publish','withdraw')),
  publication_id TEXT NOT NULL,
  receipt_json TEXT NOT NULL,
  created_at INTEGER NOT NULL CHECK (created_at >= 0),
  PRIMARY KEY(owner_id,request_id),
  FOREIGN KEY(owner_id,publication_id) REFERENCES shared_creation_publications(owner_id,id)
);
CREATE TRIGGER IF NOT EXISTS shared_creation_operations_no_update
BEFORE UPDATE ON shared_creation_operations BEGIN
  SELECT RAISE(ABORT,'immutable_creation_operation');
END;
CREATE TRIGGER IF NOT EXISTS shared_creation_operations_no_delete
BEFORE DELETE ON shared_creation_operations BEGIN
  SELECT RAISE(ABORT,'immutable_creation_operation');
END;
CREATE TRIGGER IF NOT EXISTS shared_creation_publications_no_delete
BEFORE DELETE ON shared_creation_publications BEGIN
  SELECT RAISE(ABORT,'immutable_creation_publication');
END;
CREATE TRIGGER IF NOT EXISTS shared_creation_publications_transition
BEFORE UPDATE ON shared_creation_publications
WHEN NOT (
  OLD.state='active' AND OLD.publication_revision=1
  AND NEW.state='withdrawn' AND NEW.publication_revision=2
  AND NEW.id=OLD.id AND NEW.owner_id=OLD.owner_id
  AND NEW.creation_id=OLD.creation_id AND NEW.creation_revision=OLD.creation_revision
  AND NEW.location_id=OLD.location_id AND NEW.author_name_at_publish=OLD.author_name_at_publish
  AND NEW.created_at=OLD.created_at AND NEW.withdrawn_at IS NOT NULL AND NEW.withdrawn_at>=OLD.created_at
) BEGIN
  SELECT RAISE(ABORT,'invalid_publication_transition');
END;

-- LW-7 integrated instance registry and immutable control receipts.
CREATE TABLE IF NOT EXISTS private_world_instances (
 instance_id TEXT PRIMARY KEY,
 owner_id TEXT NOT NULL UNIQUE REFERENCES players(id) ON DELETE RESTRICT,
 schema_version INTEGER NOT NULL CHECK(schema_version=1),
 template_revision TEXT NOT NULL,
 created_at INTEGER NOT NULL CHECK(created_at>0),
 state TEXT NOT NULL CHECK(state IN ('provisioning','ready','stopped','failed')),
 generation INTEGER NOT NULL CHECK(generation>0)
);
CREATE TABLE IF NOT EXISTS private_world_operations (
 owner_id TEXT NOT NULL REFERENCES players(id) ON DELETE RESTRICT,
 request_id TEXT NOT NULL,
 fingerprint TEXT NOT NULL,
 instance_id TEXT NOT NULL REFERENCES private_world_instances(instance_id) ON DELETE RESTRICT,
 receipt TEXT NOT NULL,
 PRIMARY KEY(owner_id,request_id)
);
-- Accepted control saga intent survives a controller crash before host confirmation/receipt.
CREATE TABLE IF NOT EXISTS private_world_control_intents (
 owner_id TEXT NOT NULL REFERENCES players(id) ON DELETE RESTRICT,
 request_id TEXT NOT NULL,
 fingerprint TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('start','stop','enter')),
 instance_id TEXT NOT NULL REFERENCES private_world_instances(instance_id) ON DELETE RESTRICT,
 expected_generation INTEGER NOT NULL,
 target_generation INTEGER NOT NULL,
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','failed')),
 error TEXT,
 PRIMARY KEY(owner_id,request_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS private_world_one_pending_control ON private_world_control_intents(instance_id) WHERE status='pending';
CREATE TRIGGER IF NOT EXISTS private_world_intent_identity_immutable
BEFORE UPDATE ON private_world_control_intents
WHEN OLD.owner_id<>NEW.owner_id OR OLD.request_id<>NEW.request_id OR OLD.fingerprint<>NEW.fingerprint OR
 OLD.kind<>NEW.kind OR OLD.instance_id<>NEW.instance_id OR OLD.expected_generation<>NEW.expected_generation OR
 OLD.target_generation<>NEW.target_generation OR OLD.status<>'pending' OR NEW.status<>'failed' OR NEW.error IS NOT 'host_failed'
BEGIN SELECT RAISE(ABORT,'private_world_intent_immutable'); END;
CREATE TRIGGER IF NOT EXISTS private_world_intent_preserve_audit
BEFORE DELETE ON private_world_control_intents
WHEN NOT EXISTS(SELECT 1 FROM private_world_operations o WHERE o.owner_id=OLD.owner_id AND o.request_id=OLD.request_id AND o.fingerprint=OLD.fingerprint AND o.instance_id=OLD.instance_id)
BEGIN SELECT RAISE(ABORT,'private_world_intent_preserve_audit'); END;
CREATE TRIGGER IF NOT EXISTS private_world_identity_immutable
BEFORE UPDATE ON private_world_instances
WHEN OLD.instance_id<>NEW.instance_id OR OLD.owner_id<>NEW.owner_id OR
 OLD.schema_version<>NEW.schema_version OR OLD.template_revision<>NEW.template_revision OR OLD.created_at<>NEW.created_at
BEGIN SELECT RAISE(ABORT,'private_world_identity_immutable'); END;
CREATE TRIGGER IF NOT EXISTS private_world_operation_immutable
BEFORE UPDATE ON private_world_operations
BEGIN SELECT RAISE(ABORT,'private_world_operation_immutable'); END;
CREATE TRIGGER IF NOT EXISTS private_world_operation_no_delete
BEFORE DELETE ON private_world_operations
BEGIN SELECT RAISE(ABORT,'private_world_operation_immutable'); END;

-- CH3-G4 official on-disk tables; gameplay remains flag gated.
-- G4-I promotes the existing contract schema; legacy draft tooling remains idempotent.
CREATE TABLE IF NOT EXISTS ch3_school_sources(id TEXT PRIMARY KEY, player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE, sect_id TEXT NOT NULL, body TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ch3_inner_records(player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE, sect_id TEXT NOT NULL, revision INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY(player_id,sect_id));
CREATE TABLE IF NOT EXISTS ch3_inner_promotions(player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE, sect_id TEXT NOT NULL, source_id TEXT NOT NULL UNIQUE REFERENCES ch3_school_sources(id) ON DELETE CASCADE, body TEXT NOT NULL, PRIMARY KEY(player_id,sect_id));
CREATE TABLE IF NOT EXISTS ch3_mentor_records(player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE, sect_id TEXT NOT NULL, revision INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY(player_id,sect_id));
CREATE TABLE IF NOT EXISTS ch3_mentor_contracts(id TEXT PRIMARY KEY, player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE, sect_id TEXT NOT NULL, invitation_id TEXT NOT NULL UNIQUE, active INTEGER NOT NULL CHECK(active IN(0,1)), body TEXT NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS ch3_single_effective_master ON ch3_mentor_contracts(player_id) WHERE active=1;
CREATE TABLE IF NOT EXISTS ch3_mentor_lessons(id TEXT PRIMARY KEY, player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE, sect_id TEXT NOT NULL, contract_id TEXT NOT NULL REFERENCES ch3_mentor_contracts(id) ON DELETE CASCADE, revision INTEGER NOT NULL, body TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ch3_lesson_sources(source_id TEXT PRIMARY KEY REFERENCES ch3_school_sources(id) ON DELETE CASCADE, lesson_id TEXT NOT NULL REFERENCES ch3_mentor_lessons(id) ON DELETE CASCADE);

-- CH3-G4 official on-disk tables; gameplay remains flag gated.
-- Existing draft-named profile table is retained for compatible durable registration.
CREATE TABLE IF NOT EXISTS ch3_mentor_profiles_draft (
  world_id TEXT NOT NULL, npc_id TEXT NOT NULL, sect_id TEXT NOT NULL, slot TEXT NOT NULL,
  world_seed INTEGER NOT NULL, body TEXT NOT NULL,
  PRIMARY KEY(world_id,npc_id), UNIQUE(world_id,sect_id,slot)
);

-- CH3-G4 official on-disk tables; gameplay remains flag gated.
-- Official finite aid receipts installed by the original migration.
CREATE TABLE IF NOT EXISTS ch3_mentor_aid_receipts(
 id TEXT PRIMARY KEY, player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
 sect_id TEXT NOT NULL, entitlement_group TEXT NOT NULL,
 source_id TEXT NOT NULL UNIQUE REFERENCES ch3_school_sources(id) ON DELETE CASCADE,
 body TEXT NOT NULL, UNIQUE(player_id,sect_id,entitlement_group)
);

CREATE TABLE IF NOT EXISTS ch3_school_course_selection(player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,sect_id TEXT NOT NULL,lesson_id TEXT NOT NULL REFERENCES ch3_mentor_lessons(id) ON DELETE CASCADE,PRIMARY KEY(player_id,sect_id));
CREATE TABLE IF NOT EXISTS ch3_school_task_bindings(binding_id TEXT PRIMARY KEY,player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,sect_id TEXT NOT NULL,body TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS ch3_school_source_events(source_id TEXT PRIMARY KEY REFERENCES ch3_school_sources(id) ON DELETE CASCADE,event_id INTEGER NOT NULL REFERENCES world_events(id) ON DELETE CASCADE);

-- CH3-G4-LIFE-I official extension tables; existing draft table identities preserved.
CREATE TABLE IF NOT EXISTS ch3_mentor_life_profiles_draft (
 world_id TEXT NOT NULL, npc_id TEXT NOT NULL, sect_id TEXT NOT NULL,
 body TEXT NOT NULL, digest TEXT NOT NULL, PRIMARY KEY(world_id,npc_id)
);
CREATE TABLE IF NOT EXISTS ch3_mentor_life_activity_draft (
 world_id TEXT NOT NULL, npc_id TEXT NOT NULL, tick INTEGER NOT NULL CHECK(tick>=0),
 body TEXT NOT NULL, digest TEXT NOT NULL, PRIMARY KEY(world_id,npc_id),
 FOREIGN KEY(world_id,npc_id) REFERENCES ch3_mentor_life_profiles_draft(world_id,npc_id)
);
CREATE TABLE IF NOT EXISTS ch3_mentor_life_encounters_draft (
 world_id TEXT NOT NULL, receipt_id TEXT NOT NULL, sect_id TEXT NOT NULL,
 a TEXT NOT NULL, b TEXT NOT NULL, source_event_id INTEGER NOT NULL CHECK(source_event_id>0),
 body TEXT NOT NULL, digest TEXT NOT NULL, PRIMARY KEY(world_id,receipt_id),
 FOREIGN KEY(world_id,a) REFERENCES ch3_mentor_life_profiles_draft(world_id,npc_id),
 FOREIGN KEY(world_id,b) REFERENCES ch3_mentor_life_profiles_draft(world_id,npc_id)
);

CREATE TABLE IF NOT EXISTS ch3_mentor_life_sources(world_id TEXT NOT NULL,source_key TEXT NOT NULL,event_id INTEGER NOT NULL REFERENCES world_events(id),body TEXT NOT NULL,event_digest TEXT NOT NULL,PRIMARY KEY(world_id,source_key),UNIQUE(world_id,event_id));
CREATE TABLE IF NOT EXISTS ch3_mentor_life_tasks(world_id TEXT NOT NULL,actor TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,sect_id TEXT NOT NULL,seq INTEGER NOT NULL,body TEXT NOT NULL,event_id INTEGER NOT NULL REFERENCES world_events(id),event_digest TEXT NOT NULL,delivery TEXT,PRIMARY KEY(world_id,actor,sect_id,seq));
CREATE TABLE IF NOT EXISTS ch3_mentor_life_reactions(world_id TEXT NOT NULL,npc_id TEXT NOT NULL,event_id INTEGER NOT NULL REFERENCES world_events(id),PRIMARY KEY(world_id,npc_id,event_id),FOREIGN KEY(world_id,npc_id) REFERENCES ch3_mentor_life_profiles_draft(world_id,npc_id));
CREATE TABLE IF NOT EXISTS ch3_mentor_life_returns(world_id TEXT NOT NULL,npc_id TEXT NOT NULL,body TEXT NOT NULL,event_id INTEGER NOT NULL REFERENCES world_events(id),digest TEXT NOT NULL,PRIMARY KEY(world_id,npc_id),FOREIGN KEY(world_id,npc_id) REFERENCES ch3_mentor_life_profiles_draft(world_id,npc_id));

-- G5 public clinic: durable production migration (internal draft table names retained).
-- G5 independent schema proposal. Explicit fixture installation only; no production migration.
CREATE TABLE IF NOT EXISTS ch3_clinic_sources_draft (
 world_id TEXT NOT NULL, clinic_id TEXT NOT NULL, world_day INTEGER NOT NULL CHECK(world_day>=1),
 event_id INTEGER NOT NULL UNIQUE CHECK(event_id>0), config_ref TEXT NOT NULL,
 body TEXT NOT NULL, digest TEXT NOT NULL,
 PRIMARY KEY(world_id,clinic_id,world_day),
 FOREIGN KEY(event_id) REFERENCES world_events(id)
);
CREATE TABLE IF NOT EXISTS ch3_clinic_batches_draft (
 world_id TEXT NOT NULL, clinic_id TEXT NOT NULL, world_day INTEGER NOT NULL,
 revision INTEGER NOT NULL CHECK(revision>=0), source_event_id INTEGER NOT NULL UNIQUE, expiry_event_id INTEGER UNIQUE,
 body TEXT NOT NULL, digest TEXT NOT NULL,
 PRIMARY KEY(world_id,clinic_id,world_day),
 FOREIGN KEY(world_id,clinic_id,world_day) REFERENCES ch3_clinic_sources_draft(world_id,clinic_id,world_day),
 FOREIGN KEY(source_event_id) REFERENCES world_events(id),
 FOREIGN KEY(expiry_event_id) REFERENCES world_events(id)
);
CREATE TABLE IF NOT EXISTS ch3_clinic_operations_draft (
 world_id TEXT NOT NULL, clinic_id TEXT NOT NULL, world_day INTEGER NOT NULL,
 actor_id TEXT NOT NULL, request_id TEXT NOT NULL,
 event_id INTEGER NOT NULL UNIQUE CHECK(event_id>0),
 body TEXT NOT NULL, digest TEXT NOT NULL,
 PRIMARY KEY(world_id,clinic_id,world_day,actor_id,request_id),
 FOREIGN KEY(world_id,clinic_id,world_day) REFERENCES ch3_clinic_batches_draft(world_id,clinic_id,world_day),
 FOREIGN KEY(event_id) REFERENCES world_events(id)
);

-- G6-I: scoped seasons, resumable engine state, unique reward receipts, canonical private match facts.
CREATE TABLE IF NOT EXISTS ch3_tournament_seasons (
 world_id TEXT NOT NULL,tournament_id TEXT NOT NULL,season_no INTEGER NOT NULL,revision INTEGER NOT NULL,
 body TEXT NOT NULL,digest TEXT NOT NULL,PRIMARY KEY(world_id,tournament_id,season_no));
CREATE TABLE IF NOT EXISTS ch3_tournament_matches (
 world_id TEXT NOT NULL,tournament_id TEXT NOT NULL,season_no INTEGER NOT NULL,player_id TEXT NOT NULL,revision INTEGER NOT NULL,
 body TEXT NOT NULL,digest TEXT NOT NULL,PRIMARY KEY(world_id,tournament_id,season_no,player_id));
CREATE TABLE IF NOT EXISTS ch3_tournament_receipts (
 receipt_key TEXT PRIMARY KEY,world_id TEXT NOT NULL,tournament_id TEXT NOT NULL,season_no INTEGER NOT NULL,body TEXT NOT NULL,digest TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ch3_tournament_sources (
 world_id TEXT NOT NULL,tournament_id TEXT NOT NULL,season_no INTEGER NOT NULL,match_id TEXT NOT NULL,player_id TEXT NOT NULL,npc_id TEXT NOT NULL,
 event_id INTEGER NOT NULL UNIQUE,body TEXT NOT NULL,digest TEXT NOT NULL,
 PRIMARY KEY(world_id,tournament_id,season_no,match_id),FOREIGN KEY(event_id) REFERENCES world_events(id));
CREATE INDEX IF NOT EXISTS ch3_tournament_history ON ch3_tournament_sources(world_id,tournament_id,player_id,npc_id,season_no);

-- G7-I additive durable state. Event ids are global; every authority join is scoped to world_id.
CREATE TABLE IF NOT EXISTS ch3_causal_ledgers (
 world_id TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('relay','help','investigation')),
 revision INTEGER NOT NULL CHECK(revision>=0), body TEXT NOT NULL, digest TEXT NOT NULL,
 PRIMARY KEY(world_id,kind)
);
CREATE TABLE IF NOT EXISTS ch3_causal_sources (
 world_id TEXT NOT NULL,event_id INTEGER NOT NULL,clinic_id TEXT NOT NULL,
 generation INTEGER NOT NULL CHECK(generation>=0),state TEXT NOT NULL CHECK(state IN ('live','pruned','deleted')),
 body TEXT NOT NULL,digest TEXT NOT NULL,PRIMARY KEY(world_id,event_id)
);
CREATE TABLE IF NOT EXISTS ch3_causal_grants (
 world_id TEXT NOT NULL,grant_id TEXT NOT NULL,source_event_id INTEGER NOT NULL,
 body TEXT NOT NULL,digest TEXT NOT NULL,PRIMARY KEY(world_id,grant_id)
);
CREATE TABLE IF NOT EXISTS ch3_causal_receipts (
 world_id TEXT NOT NULL,event_id INTEGER NOT NULL,kind TEXT NOT NULL,
 body TEXT NOT NULL,native TEXT NOT NULL,digest TEXT NOT NULL,state TEXT NOT NULL DEFAULT 'live' CHECK(state IN ('live','pruned','deleted')),
 PRIMARY KEY(world_id,event_id)
);
CREATE TABLE IF NOT EXISTS ch3_causal_knowledge (
 world_id TEXT NOT NULL,actor_id TEXT NOT NULL,source_event_id INTEGER NOT NULL,
 receipt_event_id INTEGER NOT NULL,learned_tick INTEGER NOT NULL,expires_tick INTEGER NOT NULL,source_version TEXT NOT NULL,
 PRIMARY KEY(world_id,actor_id,source_event_id)
);
CREATE TABLE IF NOT EXISTS ch3_causal_results (
 world_id TEXT NOT NULL,actor_id TEXT NOT NULL,event_id INTEGER NOT NULL,body TEXT NOT NULL,
 PRIMARY KEY(world_id,actor_id,event_id)
);
CREATE TABLE IF NOT EXISTS ch3_causal_requests (
 world_id TEXT NOT NULL,actor_id TEXT NOT NULL,request_id TEXT NOT NULL,
 source_event_id INTEGER NOT NULL,clinic_id TEXT NOT NULL,op TEXT NOT NULL,policy_version TEXT NOT NULL,
 payload TEXT NOT NULL,event_id INTEGER NOT NULL,status TEXT NOT NULL,
 PRIMARY KEY(world_id,actor_id,request_id)
);
CREATE TABLE IF NOT EXISTS ch3_causal_pools (
 world_id TEXT PRIMARY KEY,revision INTEGER NOT NULL CHECK(revision>=0),free_slots INTEGER NOT NULL CHECK(free_slots>=0 AND free_slots<=32)
);
CREATE TABLE IF NOT EXISTS ch3_causal_reservations (
 world_id TEXT NOT NULL,contract_id TEXT NOT NULL,helper_id TEXT NOT NULL,
 PRIMARY KEY(world_id,contract_id),UNIQUE(world_id,helper_id)
);

-- ============ ★ AUC-TX-02 / LGE 拍卖：双玩家持久交易（一口价寄售） ============
-- 三张新表 ⇒ 全部列都是「初始列」，索引可以直接写在这里（存量库靠 CREATE TABLE IF NOT EXISTS 整表补出）。
-- 规则口径见 `domain/auction/contracts.ts`；读写只经 `repositories/auction-repo.ts`。
--   金额/数量一律安全整数（列上用 CHECK 兜底；业务校验仍在规则层）；
--   托管与挂单必须同步：active 时 `auction_escrow.count == auction_listings.remaining`，终态为 0；
--   到期按**持久 UTC 毫秒**判定（`expires_at_utc`），与世界 tick、离线冻结无关；
--   回执按 request_id 唯一：重复发包只回放，不再结算。
-- ⚠️ 日后给本组表**加列**：照 D-012 纪律，schema.sql 与 driver.ts 的 REQUIRED_COLUMNS 两处同时登记。
CREATE TABLE IF NOT EXISTS auction_listings (
  id             TEXT PRIMARY KEY,
  seller_id      TEXT NOT NULL,
  item_key       TEXT NOT NULL,
  total_count    INTEGER NOT NULL CHECK(total_count > 0),
  remaining      INTEGER NOT NULL CHECK(remaining >= 0 AND remaining <= total_count),
  unit_price     INTEGER NOT NULL CHECK(unit_price > 0),
  currency       TEXT NOT NULL CHECK(currency IN ('low','mid','high')),
  status         TEXT NOT NULL CHECK(status IN ('active','sold','cancelled','expired')),
  revision       INTEGER NOT NULL CHECK(revision >= 1),
  created_at_utc INTEGER NOT NULL,
  expires_at_utc INTEGER NOT NULL,
  buyer_id       TEXT
);
-- 到期 worker 的取数口径：active + 到期时间有序
CREATE INDEX IF NOT EXISTS idx_auction_listings_due ON auction_listings(status, expires_at_utc);
CREATE INDEX IF NOT EXISTS idx_auction_listings_seller ON auction_listings(seller_id);

CREATE TABLE IF NOT EXISTS auction_escrow (
  listing_id      TEXT PRIMARY KEY,
  item_key        TEXT NOT NULL,
  count           INTEGER NOT NULL CHECK(count >= 0),
  reserved_at_utc INTEGER NOT NULL
);

-- 回执是审计与幂等的唯一真相：request_id 主键，指纹不同即拒不结算。
-- 不设淘汰（内存模型里的 64 条上限只约束纯规则演示，不约束持久层）。
CREATE TABLE IF NOT EXISTS auction_receipts (
  request_id       TEXT PRIMARY KEY,
  fingerprint      TEXT NOT NULL,
  command          TEXT NOT NULL CHECK(command IN ('list','buy','cancel','expire')),
  listing_id       TEXT NOT NULL,
  actor_id         TEXT NOT NULL,
  at_utc           INTEGER NOT NULL,
  listing_revision INTEGER NOT NULL CHECK(listing_revision >= 1),
  listing_status   TEXT NOT NULL CHECK(listing_status IN ('active','sold','cancelled','expired')),
  text             TEXT NOT NULL,
  wallets_json     TEXT NOT NULL,
  items_json       TEXT NOT NULL,
  sink_json        TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_auction_receipts_listing ON auction_receipts(listing_id, at_utc);

-- ★ 坊市 NPC 抢购的**规则预算**（不新增玩家经济账）：
--   一位 NPC 一个「现实 UTC 日」一行；日累计花费 / 成交笔数都有上限。
--   卖家仍按同一事务真实到账；NPC 侧只是规则预算，不写玩家背包、不扣玩家钱包。
CREATE TABLE IF NOT EXISTS auction_npc_budgets (
  npc_id     TEXT NOT NULL,
  day        TEXT NOT NULL,
  spent_low  INTEGER NOT NULL DEFAULT 0 CHECK(spent_low >= 0),
  purchases  INTEGER NOT NULL DEFAULT 0 CHECK(purchases >= 0),
  PRIMARY KEY(npc_id, day)
);

-- ============ ★ AUC-02-B / LGE 拍卖：真竞价（持久出价、被超价退款、封盘结算） ============
-- 与一口价**分表**：两种玩法的事务、状态机与失败码不同，混表会让 CHECK 与迁移都变脆。
-- 口径：
--   * 只冻结「当前最高价」一笔；同人加价只补差额；被超价者同事务全额退回；
--   * 出价与退款必须同一事务提交（`BEGIN IMMEDIATE`），并发出价只有一个赢家；
--   * 回执按 request_id 唯一：重放只回执，不再动钱；
--   * 封盘按持久 UTC（`ends_at_utc`）；无最高价 ⇒ `no_bids`（物品退回卖家）。
-- ⚠️ 日后给本组表加列：照 D-012 纪律，schema.sql 与 driver.ts 的 REQUIRED_COLUMNS 两处同时登记。
CREATE TABLE IF NOT EXISTS auction_bid_listings (
  id                TEXT PRIMARY KEY,
  seller_id         TEXT NOT NULL,
  item_key          TEXT NOT NULL,
  total_count       INTEGER NOT NULL CHECK(total_count > 0),
  currency          TEXT NOT NULL CHECK(currency IN ('low','mid','high')),
  start_price       INTEGER NOT NULL CHECK(start_price > 0),
  highest_bid       INTEGER CHECK(highest_bid IS NULL OR highest_bid >= start_price),
  highest_bidder_id TEXT,
  status            TEXT NOT NULL CHECK(status IN ('active','sold','no_bids')),
  revision          INTEGER NOT NULL CHECK(revision >= 1),
  created_at_utc    INTEGER NOT NULL,
  ends_at_utc       INTEGER NOT NULL,
  extensions        INTEGER NOT NULL DEFAULT 0 CHECK(extensions >= 0),
  CHECK ((highest_bid IS NULL) = (highest_bidder_id IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_auction_bid_listings_due ON auction_bid_listings(status, ends_at_utc);
CREATE INDEX IF NOT EXISTS idx_auction_bid_listings_seller ON auction_bid_listings(seller_id);

CREATE TABLE IF NOT EXISTS auction_bid_escrow (
  listing_id      TEXT PRIMARY KEY,
  bidder_id       TEXT NOT NULL,
  amount          INTEGER NOT NULL CHECK(amount > 0),
  reserved_at_utc INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS auction_bid_receipts (
  request_id         TEXT PRIMARY KEY,
  fingerprint        TEXT NOT NULL,
  kind               TEXT NOT NULL CHECK(kind IN ('open','bid','sold','no_bids')),
  listing_id         TEXT NOT NULL,
  bidder_id          TEXT,
  amount             INTEGER NOT NULL DEFAULT 0 CHECK(amount >= 0),
  previous_bidder_id TEXT,
  refunded           INTEGER NOT NULL DEFAULT 0 CHECK(refunded >= 0),
  at_utc             INTEGER NOT NULL,
  listing_revision   INTEGER NOT NULL CHECK(listing_revision >= 1),
  listing_status     TEXT NOT NULL CHECK(listing_status IN ('active','sold','no_bids')),
  text               TEXT NOT NULL,
  wallets_json       TEXT NOT NULL,
  items_json         TEXT NOT NULL,
  sink_json          TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_auction_bid_receipts_listing ON auction_bid_receipts(listing_id, at_utc);

-- ============ ★ D-323 / 坊市 NPC 竞价（P1：AI_OFF 确定性出价） ============
-- 全部为**新表**（不改既有表），因此存量库只需 CREATE TABLE IF NOT EXISTS 补出。
-- 设计稿：artifacts/long-game-expansion/PLAN/AUCTION-NPC-BID-DESIGN.md
-- 一次性 NPC（含随机修士）：只归属某一场挂单，结束后失效，不进世界人物表。
CREATE TABLE IF NOT EXISTS auction_npc_bidders (
  listing_id   TEXT NOT NULL,
  npc_key      TEXT NOT NULL,
  display_name TEXT NOT NULL,
  persona_json TEXT NOT NULL,
  multiplier   INTEGER NOT NULL CHECK(multiplier > 0),
  is_named     INTEGER NOT NULL DEFAULT 0,
  created_at_utc INTEGER NOT NULL,
  PRIMARY KEY(listing_id, npc_key)
);
CREATE INDEX IF NOT EXISTS idx_auction_npc_bidders_listing ON auction_npc_bidders(listing_id);

-- 按品阶记账的“凭空额度”（不是账户余额，只是规则上限）
CREATE TABLE IF NOT EXISTS auction_npc_allowances (
  npc_id     TEXT NOT NULL,
  day        TEXT NOT NULL,
  currency   TEXT NOT NULL CHECK(currency IN ('low','mid','high')),
  spent      INTEGER NOT NULL DEFAULT 0 CHECK(spent >= 0),
  purchases  INTEGER NOT NULL DEFAULT 0 CHECK(purchases >= 0),
  committed  INTEGER NOT NULL DEFAULT 0 CHECK(committed >= 0),
  PRIMARY KEY(npc_id, day, currency)
);

-- 当前最高 NPC 的额度承诺（每场最多一行）；被超价即删除，不产生灵石流水
CREATE TABLE IF NOT EXISTS auction_npc_bid_commitments (
  listing_id TEXT PRIMARY KEY,
  npc_key    TEXT NOT NULL,
  amount     INTEGER NOT NULL CHECK(amount > 0),
  currency   TEXT NOT NULL CHECK(currency IN ('low','mid','high')),
  at_utc     INTEGER NOT NULL
);

-- 决策审计：options 是规则生成的合法集合，chosen_index 为 -1 表示 pass
CREATE TABLE IF NOT EXISTS auction_npc_bid_decisions (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  listing_id   TEXT NOT NULL,
  npc_key      TEXT NOT NULL,
  round        INTEGER NOT NULL,
  options_json TEXT NOT NULL,
  chosen_index INTEGER NOT NULL,
  amount       INTEGER NOT NULL DEFAULT 0,
  source       TEXT NOT NULL CHECK(source IN ('ai','fallback','rule')),
  at_utc       INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_auction_npc_bid_decisions_listing ON auction_npc_bid_decisions(listing_id, npc_key);

-- 铸币台账：NPC 成交时才凭空产生，用于审计与全服日上限
CREATE TABLE IF NOT EXISTS auction_npc_mint (
  listing_id TEXT NOT NULL,
  npc_key    TEXT NOT NULL,
  currency   TEXT NOT NULL CHECK(currency IN ('low','mid','high')),
  amount     INTEGER NOT NULL CHECK(amount > 0),
  credit     INTEGER NOT NULL,
  tax        INTEGER NOT NULL,
  day        TEXT NOT NULL,
  at_utc     INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_auction_npc_mint_day ON auction_npc_mint(day, currency);

-- NPC 赢走的物品（消失），用于“物品总额 - sunk”审计
CREATE TABLE IF NOT EXISTS auction_npc_sunk (
  listing_id TEXT NOT NULL,
  item_key   TEXT NOT NULL,
  count      INTEGER NOT NULL CHECK(count > 0),
  at_utc     INTEGER NOT NULL
);

-- TEAM-01-C: independent party records; additive migration, no changes to old saves.
CREATE TABLE IF NOT EXISTS party_books (
  id TEXT PRIMARY KEY,
  revision INTEGER NOT NULL CHECK(revision >= 0),
  status TEXT NOT NULL CHECK(status IN ('forming','ready','in_instance','paused','disbanded')),
  book_json TEXT NOT NULL CHECK(json_valid(book_json))
);
CREATE TABLE IF NOT EXISTS party_members (
  member_key TEXT PRIMARY KEY,
  party_id TEXT NOT NULL REFERENCES party_books(id)
);
CREATE INDEX IF NOT EXISTS idx_party_members_party ON party_members(party_id);
CREATE TABLE IF NOT EXISTS party_occupancies (
  npc_id TEXT PRIMARY KEY,
  party_id TEXT NOT NULL REFERENCES party_books(id),
  acquired_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL CHECK(expires_at > acquired_at)
);
CREATE INDEX IF NOT EXISTS idx_party_occupancies_party ON party_occupancies(party_id);
CREATE TABLE IF NOT EXISTS party_requests (
  actor_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  receipt_json TEXT NOT NULL CHECK(json_valid(receipt_json)),
  PRIMARY KEY(actor_id,request_id)
);

-- TEAM-01-E: instance-owned multiplayer sessions, never stored in player flags.
CREATE TABLE IF NOT EXISTS party_instances (
  id TEXT PRIMARY KEY,
  party_id TEXT NOT NULL REFERENCES party_books(id),
  revision INTEGER NOT NULL CHECK(revision >= 0),
  phase TEXT NOT NULL CHECK(phase IN ('fighting','stage_clear','settled','lost','aborted','expired')),
  session_json TEXT NOT NULL CHECK(json_valid(session_json))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_party_instance_active ON party_instances(party_id) WHERE phase IN ('fighting','stage_clear');
CREATE TABLE IF NOT EXISTS party_instance_members (
  instance_id TEXT NOT NULL REFERENCES party_instances(id),
  member_key TEXT NOT NULL,
  PRIMARY KEY(instance_id,member_key)
);
CREATE INDEX IF NOT EXISTS idx_party_instance_member ON party_instance_members(member_key);

-- TEAM-01-F: readiness is bound to the roster revision; each personal reward has one durable receipt.
CREATE TABLE IF NOT EXISTS party_readiness (
  party_id TEXT NOT NULL REFERENCES party_books(id),
  player_id TEXT NOT NULL,
  template_id TEXT NOT NULL,
  roster_revision INTEGER NOT NULL,
  ready INTEGER NOT NULL CHECK(ready IN (0,1)),
  PRIMARY KEY(party_id,player_id)
);
CREATE TABLE IF NOT EXISTS party_rewards (
  instance_id TEXT NOT NULL REFERENCES party_instances(id),
  player_id TEXT NOT NULL,
  receipt_json TEXT NOT NULL CHECK(json_valid(receipt_json)),
  PRIMARY KEY(instance_id,player_id)
);
-- FAIR v0.1: authoritative game-slot schedule plus durable UTC lot deadlines.
CREATE TABLE IF NOT EXISTS auction_fairs (
 id TEXT PRIMARY KEY, cycle_index INTEGER NOT NULL UNIQUE, venue_loc TEXT NOT NULL,
 start_slot INTEGER NOT NULL, scheduled_start_utc INTEGER NOT NULL,
 projected_slot INTEGER NOT NULL DEFAULT 0, projected_at_utc INTEGER NOT NULL DEFAULT 0,
 phase TEXT NOT NULL CHECK(phase IN ('scheduled','announced','opening','lot_active','lot_settled','closing','closed')),
 current_seq INTEGER NOT NULL DEFAULT 0, opened_at_utc INTEGER, closed_at_utc INTEGER,
 created_at_utc INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS auction_fair_lots (
 fair_id TEXT NOT NULL REFERENCES auction_fairs(id), seq INTEGER NOT NULL,
 listing_id TEXT UNIQUE, source TEXT NOT NULL CHECK(source IN ('player','system','npc')),
 owner_id TEXT, item_key TEXT NOT NULL, count INTEGER NOT NULL CHECK(count>0),
 currency TEXT NOT NULL CHECK(currency IN ('low','mid','high')), start_price INTEGER NOT NULL CHECK(start_price>0),
 status TEXT NOT NULL CHECK(status IN ('queued','active','sold','no_bids','withdrawn')),
 winner_id TEXT, winner_kind TEXT, amount INTEGER, settled_at_utc INTEGER,
 PRIMARY KEY(fair_id,seq)
);
CREATE TABLE IF NOT EXISTS auction_fair_consignments (
 fair_id TEXT NOT NULL, lot_seq INTEGER NOT NULL, player_id TEXT NOT NULL,
 item_key TEXT NOT NULL, count INTEGER NOT NULL, min_price INTEGER NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('held','queued','returned','sold')),
 PRIMARY KEY(fair_id,lot_seq), FOREIGN KEY(fair_id,lot_seq) REFERENCES auction_fair_lots(fair_id,seq)
);
CREATE TABLE IF NOT EXISTS auction_fair_proxies (
 fair_id TEXT NOT NULL, lot_seq INTEGER NOT NULL, player_id TEXT NOT NULL,
 ceiling_price INTEGER NOT NULL, deposit INTEGER NOT NULL CHECK(deposit>=0), fee_held INTEGER NOT NULL DEFAULT 0 CHECK(fee_held>=0),
 fee_bp INTEGER NOT NULL, status TEXT NOT NULL CHECK(status IN ('active','won','lost','refunded')),
 created_at_utc INTEGER NOT NULL, PRIMARY KEY(fair_id,lot_seq,player_id),
 FOREIGN KEY(fair_id,lot_seq) REFERENCES auction_fair_lots(fair_id,seq)
);
CREATE TABLE IF NOT EXISTS auction_fair_sunk (
 fair_id TEXT NOT NULL, lot_seq INTEGER NOT NULL, source TEXT NOT NULL,
 item_key TEXT NOT NULL, count INTEGER NOT NULL, at_utc INTEGER NOT NULL,
 PRIMARY KEY(fair_id,lot_seq)
);
CREATE TABLE IF NOT EXISTS auction_fair_receipts (
 request_id TEXT PRIMARY KEY, actor_id TEXT NOT NULL, fingerprint TEXT NOT NULL,
 fair_id TEXT NOT NULL REFERENCES auction_fairs(id), text TEXT NOT NULL, at_utc INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS auction_fair_attendance (
 fair_id TEXT NOT NULL REFERENCES auction_fairs(id), player_id TEXT NOT NULL, entered INTEGER NOT NULL,
 PRIMARY KEY(fair_id,player_id)
);
CREATE TABLE IF NOT EXISTS auction_fair_ledger (
 id INTEGER PRIMARY KEY, fair_id TEXT NOT NULL REFERENCES auction_fairs(id), lot_seq INTEGER NOT NULL,
 kind TEXT NOT NULL, currency TEXT, amount INTEGER NOT NULL DEFAULT 0,
 item_key TEXT, count INTEGER NOT NULL DEFAULT 0, at_utc INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS auction_fair_calls (
 id INTEGER PRIMARY KEY, fair_id TEXT NOT NULL REFERENCES auction_fairs(id), lot_seq INTEGER NOT NULL,
 kind TEXT NOT NULL, at_utc INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_auction_fair_open ON auction_fairs((1)) WHERE phase!='closed';
CREATE INDEX IF NOT EXISTS idx_auction_fair_calls ON auction_fair_calls(fair_id);

-- PGX-ID-STORE-01: empty additive storage. No legacy rewards/accounts are migrated.
CREATE TABLE IF NOT EXISTS pgx_identity (
 world_id TEXT NOT NULL, owner_id TEXT NOT NULL, institution_id TEXT NOT NULL,
 version INTEGER NOT NULL CHECK(version=1), revision INTEGER NOT NULL CHECK(revision>=0),
 sealed INTEGER NOT NULL CHECK(sealed IN(0,1)), body TEXT NOT NULL CHECK(json_valid(body)),
 PRIMARY KEY(world_id,owner_id,institution_id)
);
CREATE TABLE IF NOT EXISTS pgx_receipts (
 id TEXT PRIMARY KEY, world_id TEXT NOT NULL, owner_id TEXT NOT NULL,
 version INTEGER NOT NULL CHECK(version=1), kind TEXT NOT NULL CHECK(kind IN('identity','fortune','competition','incident')),
 target_id TEXT NOT NULL, request_id TEXT NOT NULL, business_key TEXT NOT NULL,
 body TEXT NOT NULL CHECK(json_valid(body)),
 UNIQUE(world_id,owner_id,business_key), UNIQUE(id,world_id,owner_id)
);
CREATE TABLE IF NOT EXISTS pgx_requests (
 world_id TEXT NOT NULL, owner_id TEXT NOT NULL, request_id TEXT NOT NULL,
 version INTEGER NOT NULL CHECK(version=1), digest TEXT NOT NULL, receipt_id TEXT NOT NULL,
 PRIMARY KEY(world_id,owner_id,request_id),
 FOREIGN KEY(receipt_id,world_id,owner_id) REFERENCES pgx_receipts(id,world_id,owner_id)
);
CREATE TABLE IF NOT EXISTS pgx_grants (
 id TEXT PRIMARY KEY, world_id TEXT NOT NULL, owner_id TEXT NOT NULL, institution_id TEXT NOT NULL,
 program_id TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN('visitor','study','commission','guest','inheritance')),
 version INTEGER NOT NULL CHECK(version=1), status TEXT NOT NULL CHECK(status IN('active','ended')),
 revision INTEGER NOT NULL CHECK(revision>=0), primary_study INTEGER NOT NULL CHECK(primary_study IN(0,1)),
 source_receipt_id TEXT NOT NULL, body TEXT NOT NULL CHECK(json_valid(body)),
 UNIQUE(world_id,owner_id,institution_id,program_id,kind),
 FOREIGN KEY(world_id,owner_id,institution_id) REFERENCES pgx_identity(world_id,owner_id,institution_id),
 FOREIGN KEY(source_receipt_id,world_id,owner_id) REFERENCES pgx_receipts(id,world_id,owner_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_pgx_primary_study ON pgx_grants(world_id,owner_id) WHERE primary_study=1 AND status='active';
CREATE INDEX IF NOT EXISTS idx_pgx_grants_owner ON pgx_grants(world_id,owner_id,institution_id,status,id);
CREATE TABLE IF NOT EXISTS pgx_institution_accounts (
 world_id TEXT NOT NULL, owner_id TEXT NOT NULL, institution_id TEXT NOT NULL,
 version INTEGER NOT NULL CHECK(version=1), revision INTEGER NOT NULL CHECK(revision>=0),
 available INTEGER NOT NULL CHECK(available>=0), total INTEGER NOT NULL CHECK(total>=available),
 body TEXT NOT NULL CHECK(json_valid(body)), PRIMARY KEY(world_id,owner_id,institution_id),
 FOREIGN KEY(world_id,owner_id,institution_id) REFERENCES pgx_identity(world_id,owner_id,institution_id)
);
CREATE TABLE IF NOT EXISTS pgx_account_entries (
 id TEXT PRIMARY KEY, world_id TEXT NOT NULL, owner_id TEXT NOT NULL, institution_id TEXT NOT NULL,
 version INTEGER NOT NULL CHECK(version=1), business_key TEXT NOT NULL, source_receipt_id TEXT NOT NULL,
 body TEXT NOT NULL CHECK(json_valid(body)), UNIQUE(world_id,owner_id,business_key),
 FOREIGN KEY(world_id,owner_id,institution_id) REFERENCES pgx_institution_accounts(world_id,owner_id,institution_id),
 FOREIGN KEY(source_receipt_id,world_id,owner_id) REFERENCES pgx_receipts(id,world_id,owner_id)
);
CREATE TABLE IF NOT EXISTS pgx_story_runs (
 id TEXT PRIMARY KEY, world_id TEXT NOT NULL, owner_id TEXT NOT NULL, institution_id TEXT NOT NULL,
 version INTEGER NOT NULL CHECK(version=1), revision INTEGER NOT NULL CHECK(revision>=0),
 state TEXT NOT NULL, integrity TEXT NOT NULL CHECK(integrity IN('valid','sealed')),
 body TEXT NOT NULL CHECK(json_valid(body)), UNIQUE(world_id,owner_id,institution_id),
 FOREIGN KEY(world_id,owner_id,institution_id) REFERENCES pgx_identity(world_id,owner_id,institution_id)
);
CREATE TABLE IF NOT EXISTS pgx_story_facts (
 id TEXT PRIMARY KEY, world_id TEXT NOT NULL, owner_id TEXT NOT NULL, institution_id TEXT NOT NULL,
 version INTEGER NOT NULL CHECK(version=1), kind TEXT NOT NULL, subject_id TEXT NOT NULL,
 source_receipt_id TEXT NOT NULL, body TEXT NOT NULL CHECK(json_valid(body)),
 UNIQUE(world_id,owner_id,kind,subject_id,source_receipt_id),
 FOREIGN KEY(world_id,owner_id,institution_id) REFERENCES pgx_identity(world_id,owner_id,institution_id),
 FOREIGN KEY(source_receipt_id,world_id,owner_id) REFERENCES pgx_receipts(id,world_id,owner_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_pgx_first_story_fact ON pgx_story_facts(world_id,owner_id,kind,subject_id)
 WHERE kind IN('lineage_revealed','referral_earned','head_arrived','study_admitted','branch_returned');
CREATE INDEX IF NOT EXISTS idx_pgx_story_facts_owner ON pgx_story_facts(world_id,owner_id,institution_id,id);

-- PGX-FORTUNE-STORE-01. Additive; apply through the root-owned schema migration.
CREATE TABLE IF NOT EXISTS pgx_fortune_owners (
 world_id TEXT NOT NULL, owner_id TEXT NOT NULL, version INTEGER NOT NULL CHECK(version>=1),
 revision INTEGER NOT NULL CHECK(revision>=0), active_chain_id TEXT,
 day_high_water INTEGER NOT NULL CHECK(day_high_water>=0), last_observed_utc INTEGER NOT NULL CHECK(last_observed_utc>=0),
 body TEXT NOT NULL CHECK(json_valid(body)), PRIMARY KEY(world_id,owner_id)
);
CREATE TABLE IF NOT EXISTS pgx_fortune_sources (
 world_id TEXT NOT NULL, owner_id TEXT NOT NULL, source_key TEXT NOT NULL,
 version INTEGER NOT NULL CHECK(version>=1), kind TEXT NOT NULL CHECK(kind IN('exploration','incident')),
 source_receipt_id TEXT NOT NULL, body TEXT NOT NULL CHECK(json_valid(body)),
 PRIMARY KEY(world_id,owner_id,source_key),
 FOREIGN KEY(world_id,owner_id) REFERENCES pgx_fortune_owners(world_id,owner_id),
 FOREIGN KEY(source_receipt_id,world_id,owner_id) REFERENCES pgx_receipts(id,world_id,owner_id)
);
CREATE TABLE IF NOT EXISTS pgx_fortune_draws (
 world_id TEXT NOT NULL, owner_id TEXT NOT NULL, day_bucket INTEGER NOT NULL CHECK(day_bucket>=0),
 ordinal INTEGER NOT NULL CHECK(ordinal BETWEEN 0 AND 2), rule_version TEXT NOT NULL,
 source_key TEXT NOT NULL, result TEXT NOT NULL CHECK(result IN('hit','miss')), chain_id TEXT,
 receipt_id TEXT NOT NULL, body TEXT NOT NULL CHECK(json_valid(body)),
 PRIMARY KEY(world_id,owner_id,day_bucket,ordinal), UNIQUE(world_id,owner_id,source_key),
 FOREIGN KEY(world_id,owner_id,source_key) REFERENCES pgx_fortune_sources(world_id,owner_id,source_key),
 FOREIGN KEY(receipt_id,world_id,owner_id) REFERENCES pgx_receipts(id,world_id,owner_id)
);
CREATE TABLE IF NOT EXISTS pgx_fortune_chains (
 world_id TEXT NOT NULL, owner_id TEXT NOT NULL, chain_id TEXT NOT NULL,
 version INTEGER NOT NULL CHECK(version>=1), revision INTEGER NOT NULL CHECK(revision>=1),
 phase TEXT NOT NULL, content_version TEXT NOT NULL, source_key TEXT NOT NULL,
 active_trial_id TEXT, recognized_receipt_id TEXT, body TEXT NOT NULL CHECK(json_valid(body)),
 PRIMARY KEY(world_id,owner_id,chain_id),
 FOREIGN KEY(world_id,owner_id,source_key) REFERENCES pgx_fortune_sources(world_id,owner_id,source_key),
 FOREIGN KEY(recognized_receipt_id,world_id,owner_id) REFERENCES pgx_receipts(id,world_id,owner_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_pgx_fortune_one_active ON pgx_fortune_chains(world_id,owner_id)
 WHERE phase NOT IN('recognized','completed');
CREATE TABLE IF NOT EXISTS pgx_fortune_trials (
 world_id TEXT NOT NULL, owner_id TEXT NOT NULL, trial_id TEXT NOT NULL,
 version INTEGER NOT NULL CHECK(version>=1), revision INTEGER NOT NULL CHECK(revision>=1),
 chain_id TEXT NOT NULL, attempt_no INTEGER NOT NULL CHECK(attempt_no>=1),
 instance_version INTEGER NOT NULL CHECK(instance_version>=1), status TEXT NOT NULL,
 entry_receipt_id TEXT NOT NULL, snapshot_hash TEXT NOT NULL, body TEXT NOT NULL CHECK(json_valid(body)),
 PRIMARY KEY(world_id,owner_id,trial_id), UNIQUE(world_id,owner_id,chain_id,attempt_no),
 FOREIGN KEY(world_id,owner_id,chain_id) REFERENCES pgx_fortune_chains(world_id,owner_id,chain_id),
 FOREIGN KEY(entry_receipt_id,world_id,owner_id) REFERENCES pgx_receipts(id,world_id,owner_id)
);
CREATE INDEX IF NOT EXISTS idx_pgx_fortune_trial_owner ON pgx_fortune_trials(world_id,owner_id,chain_id,trial_id);

-- D-EVENT-SCOPE-02: sidecar preserves signed original world_events rows.
CREATE TABLE IF NOT EXISTS event_delivery (
 event_id INTEGER PRIMARY KEY REFERENCES world_events(id) ON DELETE CASCADE,
 kind TEXT NOT NULL CHECK(kind IN ('world','scene','region','sect','nearby','internal')),
 locations TEXT NOT NULL CHECK(json_valid(locations)), member_sect TEXT
);

-- ============ 独立项目：奖励幂等收据 / 待领战利品 ============
CREATE TABLE IF NOT EXISTS reward_receipts (
  idempotency_key TEXT PRIMARY KEY,
  player_id       TEXT NOT NULL,
  created_at      INTEGER NOT NULL,
  result_json     TEXT NOT NULL CHECK(json_valid(result_json))
);
CREATE TABLE IF NOT EXISTS pending_rewards (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  player_id       TEXT NOT NULL,
  kind            TEXT NOT NULL CHECK(kind IN ('item')),
  item_name       TEXT NOT NULL,
  quantity        INTEGER NOT NULL CHECK(quantity > 0),
  reason          TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  instance_id     TEXT,
  chronicle_json  TEXT,
  status          TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','claimed','discarded')),
  created_tick    INTEGER NOT NULL,
  resolved_tick   INTEGER
);
CREATE INDEX IF NOT EXISTS idx_pending_rewards_player ON pending_rewards(player_id, status, id);
CREATE INDEX IF NOT EXISTS idx_pending_rewards_player ON pending_rewards(player_id, status, id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_pending_rewards_idem ON pending_rewards(idempotency_key, item_name);

-- ============ 独立项目：大模型主力随机奇遇（受限提案，待玩家拍板） ============
-- 托管节奏和个人志向。经历和来信独立于当前待决卡，换卡不会抹去旧记录。
CREATE TABLE IF NOT EXISTS llm_world_state (
  player_id TEXT PRIMARY KEY,
  event_gauge INTEGER NOT NULL DEFAULT 0,
  cooldown_steps INTEGER NOT NULL DEFAULT 0,
  aspiration TEXT NOT NULL DEFAULT 'wander',
  active_chain_json TEXT CHECK(active_chain_json IS NULL OR json_valid(active_chain_json)),
  clues_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(clues_json)),
  seen_sources_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(seen_sources_json)),
  auto_policy_json TEXT CHECK(auto_policy_json IS NULL OR json_valid(auto_policy_json)),
  last_event_tick INTEGER NOT NULL DEFAULT 0,
  last_seen_tick INTEGER NOT NULL DEFAULT 0,
  last_seen_day INTEGER NOT NULL DEFAULT 1,
  updated_tick INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS player_chronicle (
  player_id TEXT NOT NULL,
  entry_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('letter','decision')),
  day INTEGER NOT NULL,
  tick INTEGER NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  event_type TEXT,
  fact_id INTEGER NOT NULL,
  sender_id TEXT,
  subject_id TEXT,
  player_age INTEGER,
  opened INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(player_id,entry_id),
  UNIQUE(player_id, sender_id, day)
);
CREATE INDEX IF NOT EXISTS ix_chronicle_player ON player_chronicle(player_id,tick DESC);
CREATE INDEX IF NOT EXISTS ix_chronicle_person ON player_chronicle(player_id,subject_id,tick DESC);

CREATE TABLE IF NOT EXISTS free_encounters (
  player_id     TEXT PRIMARY KEY,
  body          TEXT NOT NULL CHECK(json_valid(body)),
  created_tick  INTEGER NOT NULL,
  status        TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','resolved','discarded')),
  result_json   TEXT,
  resolved_tick INTEGER
);

-- ============ 独立项目：多人稀缺资源竞争裁定（纯规则原子结算） ============
CREATE TABLE IF NOT EXISTS scarce_resources (
  resource_id       TEXT PRIMARY KEY,
  title             TEXT NOT NULL,
  kind              TEXT NOT NULL CHECK(kind IN ('herb','relic','cache')),
  mode              TEXT NOT NULL CHECK(mode IN ('instant','contested')),
  loc               TEXT NOT NULL,
  reward_json       TEXT NOT NULL CHECK(json_valid(reward_json)),
  fallback_loc      TEXT NOT NULL,
  fallback_hint     TEXT NOT NULL,
  status            TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','claimed','expired')),
  winner_id         TEXT,
  winner_name       TEXT,
  winner_score      INTEGER,
  resolution_reason TEXT,
  created_tick      INTEGER NOT NULL,
  expires_tick      INTEGER NOT NULL,
  resolved_tick     INTEGER,
  fact_event_id     INTEGER
);
CREATE INDEX IF NOT EXISTS idx_scarce_resources_status ON scarce_resources(status, expires_tick);

CREATE TABLE IF NOT EXISTS scarce_claims (
  resource_id  TEXT NOT NULL,
  player_id    TEXT NOT NULL,
  player_name  TEXT NOT NULL,
  loc_at_bid   TEXT NOT NULL,
  bid_tick     INTEGER NOT NULL,
  score        INTEGER NOT NULL,
  status       TEXT NOT NULL CHECK(status IN ('pending','won','lost','missed')),
  reason       TEXT NOT NULL,
  receipt_key  TEXT,
  PRIMARY KEY (resource_id, player_id)
);
CREATE INDEX IF NOT EXISTS idx_scarce_claims_resource ON scarce_claims(resource_id, status, score DESC, bid_tick ASC);

-- ============ 独立项目：故人深化与宿敌成长（可追溯关系事件台账） ============
CREATE TABLE IF NOT EXISTS npc_bond_ledger (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  player_id       TEXT NOT NULL,
  npc_id          TEXT NOT NULL,
  event_kind      TEXT NOT NULL CHECK(event_kind IN ('coop','promise_kept','betray','rival_clash','gift','threat','reunion')),
  delta           INTEGER NOT NULL,
  score_after     INTEGER NOT NULL,
  reason          TEXT NOT NULL,
  fact_event_id   INTEGER NOT NULL,
  tick            INTEGER NOT NULL,
  day             INTEGER NOT NULL,
  idempotency_key TEXT UNIQUE
);
CREATE INDEX IF NOT EXISTS idx_npc_bond_player_npc ON npc_bond_ledger(player_id, npc_id, tick DESC);

-- ============ 独立项目：人物命格与成长词条（先天伏笔 + 后天历练烙印） ============
CREATE TABLE IF NOT EXISTS player_traits (
  player_id       TEXT NOT NULL,
  trait_id        TEXT NOT NULL,
  kind            TEXT NOT NULL CHECK(kind IN ('innate','breakthrough','bond','ordeal')),
  name            TEXT NOT NULL,
  summary         TEXT NOT NULL,
  foreshadow      TEXT NOT NULL DEFAULT '',
  mods_json       TEXT NOT NULL CHECK(json_valid(mods_json)),
  source          TEXT NOT NULL CHECK(source IN ('rule','ai')),
  fact_event_id   INTEGER NOT NULL DEFAULT 0,
  idempotency_key TEXT UNIQUE,
  created_tick    INTEGER NOT NULL,
  created_day     INTEGER NOT NULL,
  active          INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (player_id, trait_id)
);
CREATE INDEX IF NOT EXISTS idx_player_traits_active ON player_traits(player_id, active, created_tick DESC);

-- ============ 独立项目：小镇随机风貌与时局（每 3 世界日一周期，全服共享防重复刷 Token） ============
CREATE TABLE IF NOT EXISTS town_gazettes (
  town_id      TEXT NOT NULL,
  cycle        INTEGER NOT NULL,
  seed_kind    TEXT NOT NULL,
  title        TEXT NOT NULL,
  sketch       TEXT NOT NULL,
  rumors_json  TEXT NOT NULL CHECK(json_valid(rumors_json)),
  mods_json    TEXT NOT NULL CHECK(json_valid(mods_json)),
  source       TEXT NOT NULL CHECK(source IN ('rule','ai')),
  created_day  INTEGER NOT NULL,
  created_tick INTEGER NOT NULL,
  PRIMARY KEY (town_id, cycle)
);
CREATE INDEX IF NOT EXISTS idx_town_gazettes_latest ON town_gazettes(town_id, cycle DESC);

-- ============ 独立项目：核心宗门动态风波（每 4 世界日一周期，全服共享） ============
CREATE TABLE IF NOT EXISTS sect_affairs (
  sect_id      TEXT NOT NULL,
  cycle        INTEGER NOT NULL,
  affair_kind  TEXT NOT NULL,
  title        TEXT NOT NULL,
  notice       TEXT NOT NULL,
  rumors_json  TEXT NOT NULL CHECK(json_valid(rumors_json)),
  mods_json    TEXT NOT NULL CHECK(json_valid(mods_json)),
  source       TEXT NOT NULL CHECK(source IN ('rule','ai')),
  created_day  INTEGER NOT NULL,
  created_tick INTEGER NOT NULL,
  PRIMARY KEY (sect_id, cycle)
);
CREATE INDEX IF NOT EXISTS idx_sect_affairs_latest ON sect_affairs(sect_id, cycle DESC);

-- ============ 独立项目：江湖随机中小宗门与洞府势力（每世界最多 4 座，持久化冻结） ============
CREATE TABLE IF NOT EXISTS dynamic_sects (
  sect_id        TEXT PRIMARY KEY,
  slot_index     INTEGER NOT NULL UNIQUE,
  anchor_loc     TEXT NOT NULL UNIQUE,
  school_style   TEXT NOT NULL CHECK(school_style IN ('sword','alchemy','talisman','array','body')),
  alignment      TEXT NOT NULL CHECK(alignment IN ('righteous','secluded','unorthodox')),
  min_realm      INTEGER NOT NULL DEFAULT 0,
  name           TEXT NOT NULL,
  creed          TEXT NOT NULL,
  intro          TEXT NOT NULL,
  leader_name    TEXT NOT NULL,
  leader_title   TEXT NOT NULL,
  signature_art  TEXT NOT NULL,
  specialty_json TEXT NOT NULL CHECK(json_valid(specialty_json)),
  source         TEXT NOT NULL CHECK(source IN ('rule','ai')),
  created_tick   INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS dynamic_sect_relations (
  player_id      TEXT NOT NULL,
  sect_id        TEXT NOT NULL,
  standing       INTEGER NOT NULL DEFAULT 0,
  visits         INTEGER NOT NULL DEFAULT 0,
  last_visit_day INTEGER NOT NULL DEFAULT 0,
  last_fact_id   INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (player_id, sect_id)
);
CREATE INDEX IF NOT EXISTS idx_dyn_sect_rel_player ON dynamic_sect_relations(player_id);

-- ============ 独立项目：跨地点全服 / 同宗 / 世家传音频道（独立于同地 chat_messages） ============
CREATE TABLE IF NOT EXISTS world_chat_messages (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  at         INTEGER NOT NULL,
  channel    TEXT NOT NULL,
  actor_id   TEXT NOT NULL,
  speaker    TEXT NOT NULL,
  realm_name TEXT NOT NULL,
  loc_name   TEXT NOT NULL,
  text       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_world_chat_ch_id ON world_chat_messages(channel, id);

-- ============ 独立项目：隐世修仙世家（半隐匿门禁、客卿关系、破隐出世联动） ============
CREATE TABLE IF NOT EXISTS hidden_clans (
  clan_id           TEXT PRIMARY KEY,
  slot_index        INTEGER NOT NULL UNIQUE,
  anchor_loc        TEXT NOT NULL UNIQUE,
  surname           TEXT NOT NULL,
  name              TEXT NOT NULL,
  lineage           TEXT NOT NULL CHECK(lineage IN ('pill_lineage','array_lineage','sword_lineage','talisman_lineage','spirit_beast_lineage')),
  stance            TEXT NOT NULL CHECK(stance IN ('reclusive','observant','ambitious')),
  min_realm         INTEGER NOT NULL DEFAULT 1,
  sense_threshold   INTEGER NOT NULL DEFAULT 14,
  patriarch_name    TEXT NOT NULL,
  elder_name        TEXT NOT NULL,
  creed             TEXT NOT NULL,
  secret_intro      TEXT NOT NULL,
  heirloom_art      TEXT NOT NULL,
  allied_sect_id    TEXT NOT NULL,
  rival_sect_id     TEXT NOT NULL,
  revealed_globally INTEGER NOT NULL DEFAULT 0,
  source            TEXT NOT NULL CHECK(source IN ('rule','ai')),
  created_tick      INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS hidden_clan_relations (
  player_id         TEXT NOT NULL,
  clan_id           TEXT NOT NULL,
  discovered        INTEGER NOT NULL DEFAULT 0,
  discovered_via    TEXT NOT NULL DEFAULT '',
  standing          INTEGER NOT NULL DEFAULT 0,
  tasks_done        INTEGER NOT NULL DEFAULT 0,
  last_interact_day INTEGER NOT NULL DEFAULT 0,
  last_referral_day INTEGER NOT NULL DEFAULT 0,
  invited_by        TEXT,
  last_fact_id      INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (player_id, clan_id)
);
CREATE INDEX IF NOT EXISTS idx_hidden_clan_rel_player ON hidden_clan_relations(player_id, discovered);

-- ============ 独立项目：破隐出世 · 跨势力（隐世家族 × 宗门 × 全服）四阶段大型战役 ============
CREATE TABLE IF NOT EXISTS clan_campaigns (
  campaign_id        TEXT PRIMARY KEY,
  template_id        TEXT NOT NULL,
  clan_id            TEXT NOT NULL,
  sect_id            TEXT NOT NULL,
  title              TEXT NOT NULL,
  summary            TEXT NOT NULL,
  phase              TEXT NOT NULL CHECK(phase IN ('rumor','investigation','preparation','confrontation','settled')),
  status             TEXT NOT NULL CHECK(status IN ('active','settled')),
  outcome            TEXT CHECK(outcome IS NULL OR outcome IN ('success','partial','failure')),
  started_tick       INTEGER NOT NULL,
  started_at_utc     INTEGER NOT NULL,
  phase_opened_utc   INTEGER NOT NULL,
  phase_deadline_utc INTEGER NOT NULL,
  phase_targets_json TEXT NOT NULL CHECK(json_valid(phase_targets_json)),
  phase_results_json TEXT NOT NULL CHECK(json_valid(phase_results_json)),
  npc_assisted_json  TEXT NOT NULL CHECK(json_valid(npc_assisted_json)),
  rewards_claimed_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(rewards_claimed_json)),
  revision           INTEGER NOT NULL DEFAULT 1,
  settled_tick       INTEGER,
  root_fact_event_id INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_clan_campaigns_status ON clan_campaigns(status, started_tick DESC);

CREATE TABLE IF NOT EXISTS clan_campaign_contribs (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  campaign_id     TEXT NOT NULL,
  phase           TEXT NOT NULL,
  actor_kind      TEXT NOT NULL CHECK(actor_kind IN ('player','npc')),
  actor_id        TEXT NOT NULL,
  actor_name      TEXT NOT NULL,
  side            TEXT NOT NULL CHECK(side IN ('sect','clan','neutral')),
  contrib_kind    TEXT NOT NULL,
  points          INTEGER NOT NULL,
  note            TEXT NOT NULL,
  fact_event_id   INTEGER NOT NULL,
  created_at_utc  INTEGER NOT NULL,
  idempotency_key TEXT UNIQUE
);
CREATE INDEX IF NOT EXISTS idx_clan_contrib_camp_phase ON clan_campaign_contribs(campaign_id, phase, actor_id);

-- ============ 独立项目：阶段六 · 固定主干 + 随机任务动态长图（永久落库） ============
CREATE TABLE IF NOT EXISTS dynamic_map_branches (
  branch_id            TEXT PRIMARY KEY,
  zone                 TEXT NOT NULL,
  anchor_loc           TEXT NOT NULL UNIQUE,
  anchor_dir           TEXT NOT NULL CHECK(anchor_dir IN ('n','s','e','w')),
  tier                 TEXT NOT NULL CHECK(tier IN ('spot','branch','deep_branch')),
  theme                TEXT NOT NULL CHECK(theme IN ('ruins','herb_hollow','cave','water_cove','shrine','mine_vein')),
  title                TEXT NOT NULL,
  lore                 TEXT NOT NULL,
  discovery_receipt    TEXT NOT NULL,
  discoverer_player_id TEXT NOT NULL,
  discoverer_name      TEXT NOT NULL,
  origin_event_id      TEXT NOT NULL UNIQUE,
  origin_title         TEXT NOT NULL,
  source               TEXT NOT NULL DEFAULT 'rule' CHECK(source IN ('rule','ai')),
  art_poem             TEXT NOT NULL DEFAULT '',
  art_palette          TEXT NOT NULL DEFAULT 'mist_jade',
  art_file             TEXT,
  art_source           TEXT NOT NULL DEFAULT 'svg' CHECK(art_source IN ('svg','ai_image')),
  created_day          INTEGER NOT NULL,
  created_tick         INTEGER NOT NULL,
  UNIQUE(anchor_loc, anchor_dir)
);
CREATE INDEX IF NOT EXISTS idx_dynamic_map_branches_zone ON dynamic_map_branches(zone, created_tick DESC);

CREATE TABLE IF NOT EXISTS dynamic_locations (
  location_id      TEXT PRIMARY KEY,
  branch_id        TEXT NOT NULL REFERENCES dynamic_map_branches(branch_id),
  depth            INTEGER NOT NULL CHECK(depth >= 0 AND depth <= 2),
  name             TEXT NOT NULL UNIQUE,
  tag              TEXT NOT NULL CHECK(tag IN ('野','山','界')),
  desc             TEXT NOT NULL,
  exits_json       TEXT NOT NULL CHECK(json_valid(exits_json)),
  zone             TEXT NOT NULL,
  danger           INTEGER NOT NULL CHECK(danger >= 0 AND danger <= 5),
  inherit_gate_loc TEXT NOT NULL,
  ecology_anchor   TEXT NOT NULL,
  feature_kind     TEXT CHECK(feature_kind IS NULL OR feature_kind IN ('spirit_spring','sealed_cache','ancient_stele')),
  feature_name     TEXT,
  feature_desc     TEXT,
  created_tick     INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_dynamic_locations_branch ON dynamic_locations(branch_id, depth);
CREATE INDEX IF NOT EXISTS idx_dynamic_locations_zone ON dynamic_locations(zone);

CREATE TABLE IF NOT EXISTS dynamic_location_claims (
  location_id    TEXT NOT NULL REFERENCES dynamic_locations(location_id),
  player_id      TEXT NOT NULL,
  claimed_tick   INTEGER NOT NULL,
  is_world_first INTEGER NOT NULL DEFAULT 0,
  reward_summary TEXT NOT NULL,
  PRIMARY KEY (location_id, player_id)
);
CREATE INDEX IF NOT EXISTS idx_dynamic_claims_player ON dynamic_location_claims(player_id, claimed_tick DESC);




