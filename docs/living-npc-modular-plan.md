# 活世界 NPC 模块化架构与开发方案（Living NPC Ecosystem）

> 本文档将「**这个世界活着的 NPC**」拆解为一套**插件化、零侵入、可独立开关、确定性优先**的模块化体系，严格遵循本工程「**规则为骨、AI 为笔、零上帝视角、单事务原子提交、Parity 零漂移**」五条核心纪律。

---

## 一、设计目标与模块边界

### 1.1 为什么必须插件化
如果不做插件化收口，后续每加一项“NPC 活着”的新特性（作息、执念、宿敌截杀、生老病死、商铺库存、宗门恩怨、师徒传承……），都会继续往 `world-tick.ts`、`npc-move.ts`、`runtime.ts` 里硬塞逻辑，导致大文件失控、耦合难拆、回归困难。

本方案将所有活世界 NPC 能力抽象为**两层插件总线**：

```
┌────────────────────────────────────────────────────────────────────────────┐
│  配置与诊断中枢  server/src/shared/world-modules.ts + shared/config.ts      │
│  - 总开关：LIVING_NPC_ECOSYSTEM (默认 1，设为 0 一键回退)                    │
│  - 单插件开关：LIVING_NPC_MOD_<ID> (默认 1，可按需热关闭单个插件)             │
│  - 只读诊断：GET /api/host/modules -> livingNpcPlugins[]                    │
├────────────────────────────────────────────────────────────────────────────┤
│  第一层：纯域插件总线  server/src/domain/living-npc/                         │
│  - contracts.ts : LivingNpcPlugin 统一契约（零 IO / 零 Math.random）         │
│  - registry.ts  : 按 order 顺序调度，单一入口接入 world-tick / npc-move      │
│  - plugins/     : 6 个内置纯规则插件（后期新增能力 = 新增 1 文件 + 1 行注册） │
├────────────────────────────────────────────────────────────────────────────┤
│  第二层：业务因果插件总线  server/src/game/living-npc/                       │
│  - plugin-host.ts : LivingNpcPlayerPlugin 统一契约（可访问 SQLite/事务/传记） │
│  - plugins/       : 3 个内置主动因果插件（挚交/宿敌、动态续信、实体联动）      │
└────────────────────────────────────────────────────────────────────────────┘
```

### 1.2 四条架构红线
1. **Parity 零漂移**：所有新状态全部采用可选字段 + 惰性写入；`newWorld()` 不预置 `livingNpcEcosystem` 标志，由装配层 `runtime.ts` 注入；纯领域旧测试不受任何影响。
2. **确定性优先**：域层插件一律使用 `lod.draw` / `hashSeed` 派生随机，绝不调用 `Math.random()`，不依赖在线人数。
3. **单一真相与防幻觉**：继续沿用 `world_npcs.relation / memory / knowledge / ties / mood / current_goals / realm / life_status` 与 `world_events.id`；绝不另造第二套好感表或编造无因事实。
4. **热插拔扩展**：任何未来新能力（如 NPC 师徒传承、NPC 结仇寻仇、NPC 炼丹锻器委托、NPC 结伴游历）只需实现 `LivingNpcPlugin` 或 `LivingNpcPlayerPlugin` 接口并在注册表追加一行，**无需改动核心主循环**。

---

## 二、标准插件契约（方便后期无限扩展）

### 2.1 纯域插件 `LivingNpcPlugin`（`server/src/domain/living-npc/contracts.ts`）
| 钩子 | 调用时机 | 用途示例 |
| :--- | :--- | :--- |
| `proposeDestination(ctx)` | `npc-move.ts` 每次移动判定前 | 执念寻访、大势避险/聚集、回避仇人、目标驱动赶路 |
| `onWorldTick(ctx)` | `world-tick.ts` 每次世界演化末尾 | 情绪随事件波动、目标同步与推进、轻量状态更新 |
| `onWorldDay(ctx)` | 每个世界日子时（`hour === 0`） | 动态活人机缘破境、寿终/远游新陈代谢、情绪回落、商铺补货 |
| `onDescribeNpc(ctx)` | 场景卡 / 羁绊 / 对话 / 奇遇上下文构建 | 产出结构化只读片段（心绪、当前目标、伤势、财力、库存状态） |

### 2.2 业务层插件 `LivingNpcPlayerPlugin`（`server/src/game/living-npc/plugin-host.ts`）
| 钩子 | 调用时机 | 用途示例 |
| :--- | :--- | :--- |
| `onPlayerActionAfter(ctx)` | 玩家执行有效动作（赶路/静修/歇息/探查/买卖）后 | 挚交闭关来访、宿敌官道截阻/背后造谣、动态事件驱动续信 |
| `onNpcGiftAfter(ctx)` | 玩家向 NPC 赠礼后 | 写入 NPC 实体账本持有物、疗伤丹治伤加额外羁绊、提振情绪 |
| `onNpcAuctionWin(ctx)` | NPC 在坊市竞拍获胜后 | 战利品记入 NPC 实体持有物并提升情绪/修为伏笔 |
| `augmentNpcView(ctx)` | 构建场景/羁绊/对话上下文时 | 透出活跃目标、情绪标签、实体财力/伤势/持有物 |

---

## 三、首批落地模块清单（P0 + P1 全覆盖）

### 阶段 A · 纯域 6 大内置插件（`server/src/domain/living-npc/plugins/`）

| 序号 | 插件 ID | 文件 | 解决的痛点与核心规则 |
| :---: | :--- | :--- | :--- |
| **1** | `dynamic_parity` | `dynamic-parity.ts` | **动态活人平权**：① 动态落户 NPC 纳入夜间作息（`npc-schedule.ts`）；② 将冻结档案 `dossier.obsession` 与职业自动映射为结构化 `currentGoals`，并在白昼驱动其向契合地点移动；③ 放开动态落户活人的确定性机缘破境成长（每活人至多 +2 层，全服动态名额有界，产出真实 `world` 级事件）。 |
| **2** | `intent_executors` | `intent-executors.ts` | **解锁自主意图执行器**：在 `npc-intent.ts` 建立可插拔执行器表，除 `move_to` 外新增 **`persist_goal`**（写有界短期目标至 `currentGoals`）、**`avoid`**（算 BFS 远离目标的一跳安全步）、**`seek_help` / `give_hint`**（同地向熟人求助/递话，写 `scene` 事实并推进 `ties`），由 1/11 扩展至 5/11，并支持后续注册新执行器。 |
| **3** | `mood_and_goals` | `mood-and-goals.ts` | **情绪波动与心境影响**：盘活 `NpcState.mood`（钳制 `-10..+10`），根据本批权威事件（周边异变、战火、交易/赠礼、机缘、冲突）确定性拨动情绪，每日向平和态自然缓回；提供情绪中文态（心绪低落/略显焦灼/心境平和/意气风发）与温和商铺价差修正。 |
| **4** | `world_migration` | `world-migration.ts` | **天下大势空间迁徙**：联动 `world.vars`（`route_safety`、`bandit_power`、`zhen_prosperity`、`market_material_price`）：商路险恶或黑风寨势大时，谨慎行商/路人主动向安全城镇回撤；繁荣度高或灵材涨价时，行商/散修向坊市与镇中汇聚。 |
| **5** | `lifecycle_metabolism` | `lifecycle-metabolism.ts` | **生老病死与人口新陈代谢**：正式启用 `setNpcLifeStatus('dead' | 'departed')`：① 动态持久 NPC 寿元耗尽（`remainingYears <= 0`）时寿终正寝/坐化，发 `world` 级讣告事件供亲友传播记忆；② 动态持久人口接近 `MAX_PERSISTENT_DYNAMIC` 上限时，引导最久未互动、无深交羁绊的闲置动态活人“远游离境（`departed`）”，自然腾出新奇遇落户名额（同步修正 `persistentDynamicCount` 只计存活在场者）。 |
| **6** | `entity_ledger` | `entity-ledger.ts` | **轻量实体账本（财/物/伤/库存）**：惰性存储于 `world_meta`（`living_npc_entities` 键，零 DDL 迁移、原子脏标记落盘），追踪 NPC 灵石档位、伤势（0~3 级，自然缓愈或受赠丹药即愈）、关键持有物（最多 4 件，承接赠礼/拍品）与商铺周期供货状态（受商路安全与粮压影响）。 |

### 阶段 B · 业务层 3 大主动因果插件（`server/src/game/living-npc/plugins/`）

| 序号 | 插件 ID | 文件 | 解决的痛点与核心规则 |
| :---: | :--- | :--- | :--- |
| **7** | `bond_proactive` | `bond-proactive.ts` | **挚交与宿敌主动因果**：① **挚交静修来访**：玩家打坐/闭关/歇息时，异地/同城挚交（`score >= 10`）有冷却地真实登门留讯，落 `world_events` + `player_chronicle(ally_visit)` + `npc.memory`；② **挚交急难援手**：玩家残血（≤35%）时生死之交（`score >= 18`）可触发一次有冷却的捎药解围（经 `grantInTransaction` 幂等发奖）；③ **宿敌主动使绊**：玩家步入野外/官道遇上结怨对手/宿敌（`score <= -8`）时，确定性触发当面截阻摩擦或向在场旁观者散播恶语（真实写入旁观者 `knowledge` 与 `player_chronicle(rival_act)`，绝不秒杀）。 |
| **8** | `dynamic_letters` | `dynamic-letters.ts` | **事件驱动动态续信**：不破坏原 `personal-letter.ts` 首信契约，新增基于真实事件的续信通道（单 NPC 每 3 世界日至多 1 封，仍严守每日总信数与未拆信保护）：覆盖「NPC 机缘突破报喜」「NPC 远游告别」「NPC 所在城镇时局危急提醒」「NPC 受伤求助」「恭喜玩家破境」等场景。 |
| **9** | `entity_sync` | `entity-sync.ts` | **实体账本与交互/商业联动**：玩家赠礼（`giftNpcItem`）时真实写入对方 `notableItems`、提振 `mood`，若对方带伤且赠送疗伤丹药则即时治伤并给额外羁绊留痕；同时默认开启安全兼容版熟客价差（`customer-price.ts`），兼顾老接口无 `quotedPrice` 的向后兼容。 |

### 阶段 C · 二期深度社会与实体经济插件（`domain/living-npc/plugins/` + `game/living-npc/stage2-services.ts`）

| 序号 | 插件 ID | 文件 | 解决的痛点与核心规则 |
| :---: | :--- | :--- | :--- |
| **10** | `npc_rivalry` | `npc-rivalry.ts` | **NPC 间恩怨冲突与调停站队**：依据 `npc-ties` 负信任与市集压力，同地清醒 NPC 产生可目击纠纷（全服上限 4 桩、存续 3 世界日）；玩家可经 `POST /api/host/living-npc/mediate` 居中劝和（悟性检定，双增交情与双方 `ties.trust`）或选边站队（偏方大增好感、对立方结怨）。 |
| **11** | `npc_succession` | `npc-succession.ts` | **寿终衣钵承接与旧物托付**：紧随 `lifecycle_metabolism`（order 55），每当持久 NPC 寿终或远游离境时，按 `npc-ties` 亲疏选出存活继承人，移交标志旧物（`notableItems`）与随身灵石，把逝者遗志写入继承人 `currentGoals` 并广播 `world` 级传承事件。 |
| **12** | `npc_craft_service` | `npc-craft-service.ts` | **实体缺料悬赏与带料定制**：依 `entity_ledger` 低库存/伤势自动发布缺料收料悬赏（`POST /api/host/living-npc/bounty/fulfill`，原子扣料付酬并回升库存）；支持向药师/铁匠/道士带料定制权威丹药/兵甲/符箓（`POST /api/host/living-npc/craft`，享熟客/心绪工费折扣，每日限 2 次）。 |
| **13** | `living_npc_voice` | `living-npc-voice.ts` | **AI 叙事润色插件（`WORLD_MOD_LIVING_NPC_VOICE_AI`）**：严格遵守「规则先落库，AI 事后异步润色」，走 `fast` 槽位关思考 + 双防幻觉闸门（风格禁词 + 数字/人名保真），润色动态续信、纠纷争执与调停、寿终衣钵、挚交宿敌及三期雅集/指点/风闻台词，超时/关闭/拒收零风险保留规则原文。 |

### 阶段 D · 三期江湖社会与红尘烟火插件（`domain/living-npc/plugins/` + `game/living-npc/stage3-services.ts`）

| 序号 | 插件 ID | 文件 | 解决的痛点与核心规则 |
| :---: | :--- | :--- | :--- |
| **14** | `npc_gathering` | `npc-gathering.ts` | **节令集市 / 论道雅集 / 回春义诊**：每 3 世界日确定性开启 1 场持续 2 日的集体聚会（青石/云集大集、悦来论道茶话、回春堂义诊药会）；白昼（hour 3..9）经 `proposeDestination` 牵引契合游方/带伤活人赴约共聚；玩家可经 `POST /api/host/living-npc/gathering/attend` 赴会获灵石、修为或助治在场伤者（每场幂等不重领）。 |
| **15** | `npc_mentorship` | `npc-mentorship.ts` | **名师指点与师徒传承脉络**：识别镇中匠师/前辈与高境持久活人所擅科目（丹道/锻器/符阵/吐纳/剑意）；NPC 间可自发结成有界师徒脉络（全服上限 6 对），并在 `npc_succession` 寿终托付时享有衣钵第一顺位；玩家可经 `POST /api/host/living-npc/guidance` 请益得修为（经 `grantInTransaction` 守界发奖、挚交免礼、每日限 1 次、累计 3 次授「记名受业」）。 |
| **16** | `npc_rumor_network` | `npc-rumor-network.ts` | **市井风闻与熟人打听网**：自动采撷全服公开活世界事实（聚会/纠纷/悬赏/衣钵/师承/破境）并在同地清醒活人间口耳相传（货郎、王掌柜、茶博士、乞儿传播更快）；玩家可经 `POST /api/host/living-npc/rumor` 向在场活人打听风闻与已相识故人去处（零剧透陌生人与玩家隐私、每 NPC 每日限 2 次）。 |

### 阶段 E · 四期全景闭环与「众生世相」总览（生态脉搏反哺 + 托管感知 + 全服总览弹窗）

- **全局脉搏反哺 6 大核心系统**：`server/src/game/world-pulse.ts` 汇总 `livingHighlights`（严格认人脱敏、零玩家隐私、至多 3 条），统一喂给随机奇遇（`free-encounter.ts`）、周期镇志（`town-gazette-service.ts`）、NPC 自由对话（`dialogue-context.ts`）、久别回归摘要（`return-summary.ts` 的 `kind: 'living'` 播报）与托管日常（`host-daily-ai.ts`）。
- **托管日常安全感知**：`host-daily-ai.ts` 在 `travel` + `dailyAi` 模式下，优先把相邻地界的公开雅集推荐为安全绕道目标（绝不越权消费资源），在雅集/纠纷现场温和提升搭话权重并把 `living_world_highlights` 写入 `host_daily_intent` 载荷。
- **「众生世相」全服活世界生态总览弹窗**：扩展 `GET /api/host/living-npc/world` 输出全服 `worldConflicts` / `recentRumors`（均按认人规则脱敏）/ `worldGatherings` / `openBounties` / `recentLineages` / `recentSuccessions` / `activeTroupes` / `worldFactionOps` / `pluginSummary`（18 插件实时运行态）；前端新增 `web/src/modals/living-world.ts` 与右栏快捷入口，支持同地一键赴会/护持/帮派介入/调停/交料、异地一键「赶路前往」。

### 阶段 F · 五期 NPC 结伴出行、帮派势力互动与多轮长程压测 Soak 校验（17–18 插件）

| 序号 | 插件 ID | 文件 | 解决的痛点与核心规则 |
| :---: | :--- | :--- | :--- |
| **17** | `npc_companion_travel` | `npc-companion-travel.ts` | **NPC 结伴出行与同行漫游**：游方非坐镇活人结成商旅/采药/巡防/访道结伴小队（全服上限 2 支，每队 2–3 人），白昼领队按合法路径推进、同伴自动向领队靠拢形成真实结伴出行，抵埠完结互增 `ties` 并播报；玩家可经 `POST /api/host/living-npc/troupe/assist` 沿途护持获酬、结交全队并提升商路安全。 |
| **18** | `npc_faction_dynamics` | `npc-faction-dynamics.ts` | **帮派势力互动与江湖立契**：正式联动 `domain/data/factions.ts`（郡府/坊市/黑风寨/青云宗/散修）与 `world.vars` / `world.situation` 演化剿匪护商令、联防保商契、灵材共市议与山门协查；无人协防的匪患到期恶化商路安全；玩家可经 `POST /api/host/living-npc/faction/intervene` 助阵/说合/反制，真实撬动世界变量、局势关系与使者交情。 |
| **Soak** | `soak:living` + `soak:12h` | `scripts/soak-living-npc.ts` | **18 插件多轮长程压测校验**：3 名并发角色跨越 48+ 世界日 / 576+ 刻与多次真实 SQLite 冷重启，连续校验有界存储上限（杜绝长程膨胀）、`world.vars` 与实体账本守界、对抗式幻觉注入 0 漏网、陌生人脱敏 0 泄漏及冷重启零漂移；并作为模块 15 接入 `soak-all-12h.ts`。 |

---

## 四、持久化、API 与前端透出

1. **持久化**：复用 `world_npcs` 既有列（`mood / current_goals / realm / life_status / activity / ties / memory / knowledge`）+ 新增 `world_meta` 脏分区 `livingNpcEntities`（键 `living_npc_entities`），严格遵守 `markNpcChanged` / `markMetaChanged` 单事务原子提交。
2. **上下文与接口透出**：
   - `GET /api/host/modules` 返回新增的 `livingNpcPlugins` 清单（含启停状态与说明）；
   - `GET /api/host/bonds` 与场景快照 `snapshot.npcs` 透出每个 NPC 的只读 `moodLabel`、`activeGoalLabel`、`injuryLabel`、`stonesTierLabel`；
   - `dialogue-context.ts` 将上述真实状态以紧凑短句喂入 NPC 自由对话上下文（严守 8192B 硬上限），使玩家聊起对方近况、伤势、执念时 NPC 言行一致。
3. **前端轻量化展示**：
   - 场景卡片与故人/宿敌弹窗自然展示 NPC 的心绪标签、当前奔赴的目标与伤势/离世状态（无多余噪音，复用既有视觉体系）。

---

## 五、后期扩展指南（新增第 N 个活世界插件只需 3 步）

1. 在 `server/src/domain/living-npc/plugins/<your-plugin>.ts`（纯规则）或 `server/src/game/living-npc/plugins/<your-plugin>.ts`（带 DB/玩家因果）实现对应接口；
2. 在同目录 `index.ts` 调用 `registerLivingNpcPlugin(...)` / `registerLivingNpcPlayerPlugin(...)` 并给一个 `order` 权重；
3. 在 `server/src/shared/world-modules.ts` 的 `LIVING_NPC_PLUGIN_REGISTRY` 登记开关名（`LIVING_NPC_MOD_<ID>`），即可自动接入诊断接口与全局启停控制，**零改动 `world-tick.ts` / `npc-move.ts` / `runtime.ts`**。
