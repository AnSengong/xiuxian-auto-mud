# 架构说明（ARCHITECTURE）

> 给要改代码的同事：先看这一页，知道「东西放在哪、数据怎么流、改某处会影响谁」。
> 防幻觉细节见 [architecture-and-anti-hallucination.md](architecture-and-anti-hallucination.md)，玩法设计见 [player-life-design.md](player-life-design.md)。

## 1. 总原则

1. **规则为骨**：权威状态（玩家、世界、NPC、事件、背包）只存在 SQLite；所有玩家动作统一经 `game/runtime.ts` 的 `runAction` → `domain/actions.ts` 的 `performAction` → 规则模块结算并落库。
2. **AI 为笔**：大模型只做「提案 / 叙事 / 裁判」，必须走 `game/ai-gateway.ts` 并经过白名单、JSON 校验、`guardPolishedText`、超时与单次故障切换；失败或非法时回退到规则文本 / 固定奇遇池。
3. **托管与活世界**：玩家可以只定方向；`host-runner.ts` 按性情与策略自动推进（遇奇遇、战斗、待领、委托立即暂停）；`world-clock.ts` 在世界无人在线时仍按 tick 演化。
4. **单端口同源**：Fastify 同时托管 `/` 下的 `web/dist` 与 `/api`（以及兼容的根路径）接口，默认 3100 端口。

## 2. 技术栈

| 层 | 技术 | 备注 |
| --- | --- | --- |
| 运行时 | Node.js ≥ 22.6 | 直接运行 `.ts`（`--experimental-strip-types`）；SQLite 用内置 `node:sqlite`（`--experimental-sqlite`） |
| 服务端 | Fastify 5 + TypeScript（ESM，strict） | `server/tsconfig.json` 设 `noEmit`，只做类型检查 |
| 数据 | SQLite 文件 `data/xiuxian.db` | `server/src/db/schema.sql` 幂等迁移；仓储在 `db/repositories/` |
| 前端 | Vite 5 + 原生 TypeScript 单页 | `web/src/main.ts` + `state.ts` + `panels/*`（12 面板）+ `modals/*`（7 弹窗）+ `style.css`；开发 5174 代理 `/api` 到 3100 |
| 验收 | 自定义 TS 脚本（无测试框架） | 独立临时 SQLite，不污染正式库；见 [../scripts/README.md](../scripts/README.md) |

## 3. 分层与目录

```
调用方向（由外到内）：

  web/src/main.ts  ──/api──▶  server/src/routes/*  （HTTP 鉴权、参数校验、投影）
                                     │
                                     ▼
                            server/src/game/*     （编排：runtime、托管、世界引擎、AI 网关、奖励、稀缺资源）
                                     │
                                     ▼
                           server/src/domain/*    （纯规则：动作、战斗、修炼、NPC、事件…）
                                     │
                                     ▼
                            server/src/db/*       （driver.ts 唯一驱动 + repositories 仓储 + schema.sql）

  横切：server/src/shared/* 放运行配置与前后端共享的 view/contract 类型
  内容：server/src/domain/data/* 为纯数据表/文案（217 个 TS 文件，见该目录 README）
```

| 目录 | 职责 | 改动提示 |
| --- | --- | --- |
| `server/src/index.ts` | 启动顺序：建库/引导世界 → HTTP listen → 起世界时钟与闲置冻结 → 优雅退出 | 不要把起钟提前到 `bootstrap()`（测试会反复调） |
| `server/src/app.ts` | Fastify 装配、CORS、审计钩子、`/` 与 `/api` 双前缀挂载核心路由、静态单页 | 当前只挂 health / auth / game / extensions / host + 单页；`admin.ts` 等精简版未挂载 |
| `server/src/routes/game.ts` | 核心玩法接口：`/action`、`/world`、`/events`、`/chat`、`/rumors`、`/presence` 等 | 新动作优先在 `domain/actions.ts` 注册，路由只做转发与视图 |
| `server/src/routes/host.ts` | 托管、信件、传记/事实追溯、回归摘要、只读羁绊、镇志/宗门/命格/隐世家族/战役、NPC 快捷交互与模块诊断接口 `/host/*` | 所有回合仍经 `runAction`；绝不开放前端直接改好感写接口 |
| `server/src/routes/extensions.ts` | 待领奖励、自由奇遇、稀缺资源、跨地点传音玉简、AI 状态/配置接口 | 绝不下发任何 API Key 明文 |
| `server/src/routes/auth.ts` / `health.ts` | 游客/注册/登录/角色命名；健康检查 | — |
| `server/src/game/runtime.ts` | 世界状态入口 `world()`、`bootstrap()`、`evolveWorldOnce()`、`runAction()`、时钟/闲置接线 | **超大文件（抽取遗留）**：新功能不要继续往里堆，优先拆到独立模块后从 runtime 调用 |
| `server/src/game/host-runner.ts` + `game/host-daily-ai.ts` + `domain/host-policy.ts` | 前台托管调度器、日常「规则+大模型」自主念头与途中手记、以及低风险授权边界（默认全关，红线永不放行） | 修改前先看 `verify-all.ts` 托管段、`npm run verify:policy` 与 `npm run verify:daily` |
| `server/src/game/return-summary.ts` | 离线 / 久别回归摘要（纯规则、零 LLM、停走不补造年月、严守投递可见范围） | 专测 `npm run verify:summary` |
| `server/src/game/npc-bonds.ts` | 故人深化与宿敌成长：沿用 `world_npcs.relation`，台账 `npc_bond_ledger` 绑定真实 `fact_event_id`，跨档写入修仙纪 | 专测 `npm run verify:bonds` |
| `server/src/domain/aspiration-lens.ts` | 志向差异化解法：7 种志向门径与 V2 奇遇 `ASP` 专属解法、透明检定加值 | 专测 `npm run verify:aspiration` |
| `server/src/domain/age-lifespan.ts` | 骨龄与寿元体系：混合流逝（世界日 + 闭关/破境）、境界寿元与先天微调、延寿丹上限、NPC 确定性年岁与称呼指引 | 专测 `npm run verify:age` |
| `server/src/game/ai-gateway.ts` + `ai-provider.ts` + `ai-router.ts` / `ai-budget.ts` / `ai-slots.ts` / `ai-proxy-policy.ts` | AI 唯一入口：用途校验、三槽位路由、代理策略、预算、单次故障切换、URL/日志脱敏 | Key 只允许在服务端；不要绕过网关直接发请求 |
| `server/src/game/free-encounter.ts` + `world-event-options.ts` + `world-event-settlement.ts` + `world-inquiry.ts` + `personal-letter.ts` + `llm-world-engine.ts` | 随机奇遇与「活世界」扩展：V2 多效果提案、8 类临时原型 NPC、最多 3 步事件链、5 类公开/在场机会、药铺打听、故人来信与重逢 | 失败必须能回退到固定 21 条奇遇池；改动后跑 `npm run verify:world` |
| `server/src/game/reward-service.ts` | 幂等发奖、背包满转待领、唯一道具实例与来源履历 | 禁止绕过它直接改玩家数值/物品 |
| `server/src/game/scarce-resources.ts` | 多人稀缺资源竞争：`instant` 先到先得 / `contested` 报名后确定性全序裁定、周期补给、历史去重、原子事务与公开视图裁剪 | 排序规则 `score DESC → bid_tick ASC → rowid ASC`；专测 `npm run verify:scarce` |
| `server/src/game/world-pulse.ts` + `domain/player-traits.ts` + `domain/town-gazette.ts` + `domain/dynamic-sects.ts` + 对应 `game/*-service.ts` | 全局世界脉搏汇总，以及四阶段渐进随机世界（动态 NPC 落户冻结人设、人物先天/后天命格词条、3 日周期小镇风貌、4 日周期宗门风波与江湖随机小宗门） | 统一接入 `world-style-guards.ts` 与 `shared/world-modules.ts`；详见 [WORLD_MODULAR_GUIDE.md](WORLD_MODULAR_GUIDE.md) |
| `server/src/game/world-chat-service.ts` + `domain/hidden-clans.ts` + `game/hidden-clans-service.ts` + `game/clan-campaigns-service.ts` | 多人联机跨地点传音玉简（全服/同门/客卿）、隐世家族半隐匿门禁与多人引荐拜帖、破隐出世四阶段跨势力协同战役 | 严守零剧透与阶段上限；专测 `verify:multiplayer` / `verify:clans` / `verify:campaigns` |
| `server/src/game/party-runtime.ts` + `party-view.ts` + `world-incident-runtime.ts` + `game/npc-interaction-service.ts` | 同行小队与秘境探索（10 静态 + 动态故人友好度门禁）、全服/宗门大型世界事件（支持 `WORLD_INCIDENT_WINDOW_SCALE` 缩放）、NPC 快捷交互（赠礼/切磋/买卖/邀队/大模型专属互动） | 组队、世界事件与坊市拍卖均已默认开启（可经 `.env` 设为 `0` 关闭）；专测 `verify:party` / `verify:incidents` / `verify:npc-interact` |
| `server/src/game/npc-simulation/`、`npc-cn-intent/`、`post-golden-extensions/` | 抽取自旧内核的 NPC 模拟、中文意图与后金扩展（默认门控，不建议新手动） | 受环境开关控制，详见各子目录与 `docs/extraction-manifest.md` |
| `server/src/domain/` | 纯规则内核（actions / battle / cultivation / living-world / seal / secret-realm / sect-competition / world-incident / party / auction 等）与规则数据 `data/` | 尽量只做纯函数；改规则要同步补验收脚本 |
| `server/src/db/driver.ts` | 全项目**唯一**允许直接使用 `node:sqlite` 的文件；事务、只读投影、迁移入口 | 其他文件一律经它或 repositories |
| `server/src/db/repositories/` | 48 个仓储：players、world、events、llm-world-state、稀缺资源等读写 | 跨玩家/发奖等写入必须走事务 |
| `server/src/shared/` | 运行配置 `config.ts`（PORT/DB/AI/开关）与 view / contract / request 类型 | 新增环境变量记得写进 `.env.example` |
| `web/src/` | 单页三栏 UI：`main.ts` / `state.ts` / `i18n.ts` / `style.css` + `api/` + `panels/`（顶栏、左栏、场景头卡、NPC 交互卡、纪实流、底部操作坞、右栏 5 页签：江湖/大势/同行/坊市/传音、秘境）+ `modals/`（账号、传记、故人、SVG 拓扑简图、久别摘要、设置、快捷键） | `web/legacy-vue/` 里的旧 Vue 组件仅历史参考，不参与构建 |

## 4. 关键数据流

### 4.1 玩家动作（唯一写路径）

```
web main.ts → POST /api/action → routes/game.ts
  → runtime.runAction(player, action)
    → domain/actions.ts performAction（动作注册表：move/talk/explore/cultivate/use/fight…）
      → domain 规则结算（战斗/检定/奇遇池/奖励…）→ db repositories / 事务落库
      → 可能触发世界演化、事件流、认知传播、任务推进
  → 返回 ActionOutcome（规则事实 + 视图），AI 叙事只在此之后追加/润色
```

- 托管：`host-runner.ts` 也是构造动作后调用 `runAction`，没有第二套结算逻辑。
- 自动验收会把整条链路（登录游客 → 动作 → 世界/事件 → AI mock）跑通。

### 4.2 AI 请求（唯一入口）

```
业务模块 → ai-gateway.ts requestAi(kind, ...)
  → 用途白名单（AI_KINDS）+ 预算检查（ai-budget）+ 槽位/端点/代理路由（ai-slots/router/proxy-policy）
  → ai-provider.ts 发请求（吞掉密钥，日志脱敏）
  → 主模型超时/5xx/非 JSON → AI_FALLBACK_MODEL 单次重试
  → 返回结构化结果；调用方再做白名单/Validator/guardPolishedText/回退
```

- 观测与预算记账落在 SQLite（`ai_usage` 等）；页面「模型与预算」弹窗保存的配置在 `world_meta.ai:config`（`data/xiuxian.db`，已 git 忽略）。
- 页面提交的 Key 只写不读，前端永远拿不到明文。

#### 多模型接入、Thinking（思考模型）策略与超时表

本系统面向标准 OpenAI Chat Completions 兼容协议，业务层零厂商名耦合，可自由混用 DeepSeek / OpenAI / Gemini / Claude / Qwen / 本地 Ollama 等模型（按三槽位可分别配置不同端点与 API Key）：

| 链路 / 槽位 | 典型 `AI_KINDS` | 思考模式（Thinking） | 超时阈值（毫秒） | 超时 / 失败策略 |
| --- | --- | --- | --- | --- |
| **`fast`（轻量结构化与日常）** | `host_daily_intent`、`host_travel_note` | 关思考（发 `AI_REASONING_OFF`，默认 `reasoning_effort=none`） | `HOST_DAILY_AI_TIMEOUT_MS`（默认 **4000ms**） | 超时不重试，直接回落规则加权 / 跳过手记 |
| **`fast`（随机世界深化）** | `npc_persona_seed`、`player_trait_forge`、`town_gazette`、`sect_affair_gen`、`dynamic_sect_forge`、`hidden_clan_forge`、`dynamic_place_forge` | 关思考（`reasoning='off'`） | `clamp(AI_TIMEOUT_MS, 5000..8000)`（默认 **8000ms**） | 超时不重试，保留规则兜底档案/词条/镇志/风波/家族/地名 |
| **`judge`（随机奇遇提案）** | `free_encounter_proposal` | 关思考（`reasoning='off'`） | `clamp(AI_TIMEOUT_MS, 10000..12000)`（默认 **10000ms**） | 主模型超时/非 JSON 触发单次 `AI_FALLBACK_MODEL`，仍失败回退 21 条固定池 |
| **`narrative`（结果演绎 / 自由对话）** | `free_encounter_result`、`npc_reply`、`npc_ambient_chat` | 关思考（`reasoning='off'`） | 结果演绎 **8000~10000ms**；对话 `AI_DIALOGUE_TIMEOUT_MS`（默认 **6000ms**）；闲聊 **4000ms** | 保留已落库规则事实或规则台词原文 |
| **`judge`（核心 NPC 认知）** | `cognition` | **允许开启思考**（不附加关思考字段） | `AI_TIMEOUT_MS`（默认 **8000ms**，思考模型可适当调大） | 不产出 Intent，NPC 照常走规则 tick |

**多模型与 Thinking 实操建议**：
- **关闭思考字段可配**：`AI_REASONING_OFF` 默认 `reasoning_effort=none`；若新接入的模型网关使用不同关思考参数（例如 `enable_thinking=false`），直接在 `.env` 改此变量即可，无需改源码。
- **无法完全关思考的模型**：若某些思考模型拒绝 `none` 仅接受最低档思考，可把精确模型名填入 `AI_REASONING_LOW_MODELS`（逗号分隔），网关会自动改发 `reasoning_effort=low`（不适用于严格禁思考的 `npc_chat_adjudication`）。
- **槽位分离防超时**：若使用较慢的深度思考模型，建议仅配在 `AI_SLOT_JUDGE_MODEL` 或 `AI_SLOT_NARRATIVE_MODEL` 并把 `AI_TIMEOUT_MS` 适当放宽至 `12000~20000`；`AI_SLOT_FAST_MODEL` 保持使用响应 1~3 秒的非思考快模型，避免日常念头与四阶段深化触碰 4s/8s 超时红线。
- **并发与故障切换**：后台类请求共享单槽并发保护（防止后台润色挤占前台对话），超限时返回 `gateway_busy` 并安全回落规则；配置 `AI_FALLBACK_MODEL` 可在主模型超时/5xx/非法 JSON 时自动切备用模型重试一次。

### 4.3 世界时钟与活世界

```
server/src/index.ts 启动后：
  world-clock.ts（每 TICK 间隔）→ runtime.evolveWorldOnce() → 世界/NPC/事件演化并落库
  world-idle.ts（无人在线 grace）→ 暂停世界演化（HTTP/登录/DB 照常）
  托管/主动性 Runner（host-runner、ambient、sidequest、npc-life…）按需触发
```

- 世界引擎（`llm-world-engine.ts`）由托管/动作机缘与冷却驱动；`free-encounter.ts` 生成提案 → 玩家拍板 → 规则结算（`world-event-settlement.ts`）→ 可选 AI 润色；失败回退固定池。

### 4.4 稀缺资源竞争

```
GET  /api/scarce-resources            列表/默认投放（ensureDefaultScarceResources）
POST /api/scarce-resources/bid        报名（instant 当次原子结算；contested 记待裁定）
POST /api/scarce-resources/resolve    显式裁定（到期也会由 resolveDueScarceResources 自动触发）
```

- 结算在单个 SQLite 事务内完成：唯一胜者 + 幂等发奖（满包入 `pending_rewards`）+ 败者留痕 + 事实/纪事；失败整体回滚。

## 5. 改某类功能该看哪些文件（速查）

| 想改什么 | 先看这里 |
| --- | --- |
| 新动作/改动作效果 | `domain/types.ts`（Action）、`domain/actions.ts`、`domain/actions/<动作>.ts`、`routes/game.ts`、`verify-all.ts` 对应断言 |
| 改数值/物品/功法/文案数据 | `server/src/domain/data/`（见该目录 README）、`domain/world-data.ts`；改完跑 `npm run check` + `npm run verify` |
| 改 AI 提示词/校验/防幻觉 | `domain/world-style-guards.ts`（题材风格与共用闸门）、`shared/world-modules.ts`（模块注册表与独立开关）、`docs/WORLD_MODULAR_GUIDE.md`（模块化接入与调整手册）、`game/free-encounter.ts`、`game/ai-gateway.ts`、`game/ai-provider.ts`、`shared/text-scrub.ts`、`docs/architecture-and-anti-hallucination.md` |
| 改托管策略/授权边界 | `game/host-runner.ts`、`domain/host-policy.ts`、`game/llm-world-engine.ts`、`scripts/verify-host-policy.ts` |
| 改世界引擎/志向解法 | `game/llm-world-engine.ts`、`domain/aspiration-lens.ts`、`world-event-*.ts`、`world-inquiry.ts`、`personal-letter.ts`、`domain/data/event-archetypes.ts`、`scripts/verify-world-*.ts` |
| 改传记/久别摘要/羁绊 | `db/repositories/llm-world-state-repo.ts`、`game/return-summary.ts`、`game/npc-bonds.ts`、`routes/host.ts` |
| 改奖励/待领/背包 | `game/reward-service.ts`、`db/schema.sql`（待领/纪事表）、`routes/extensions.ts` |
| 改稀缺资源 | `game/scarce-resources.ts`、`db/schema.sql`（`scarce_resources/scarce_claims`）、`routes/extensions.ts`、`scripts/verify-scarce-resources.ts` |
| 改数据库结构 | `db/schema.sql`（只追加幂等 DDL）、`db/driver.ts`、相关 `db/repositories/*`；补迁移/持久化验收 |
| 改多人传音/隐世家族/战役 | `game/world-chat-service.ts`、`domain/hidden-clans.ts`、`game/hidden-clans-service.ts`、`game/clan-campaigns-service.ts`、`web/src/panels/world-chat.ts`、`world-incidents.ts` |
| 改同行小队/秘境/NPC 互动/拍卖 | `domain/data/party-npcs.ts`、`game/party-runtime.ts`、`game/npc-interaction-service.ts`、`web/src/panels/party.ts`、`secret-realm.ts`、`npc-actions.ts`、`auction.ts` |
| 改前端界面 | `web/src/main.ts`、`state.ts`、`i18n.ts`、`style.css`、`web/src/panels/*.ts`、`web/src/modals/*.ts`、`web/src/api/client.ts` |
| 加/改环境变量 | `server/src/shared/config.ts`、`.env.example`；同步 README 对应段落 |

## 6. 数据与内容

- 运行期数据：`data/xiuxian.db`（git 忽略）；测试用 `data/verify-*.db` 临时库，跑完自动清理。
- 规则内容：`server/src/domain/data/*.ts` 是带类型的常量/文案表，纳入版本管理，修改面大时先沟通。
- 历史抽取边界：哪些来自旧工程、哪些未搬运，见 [extraction-manifest.md](extraction-manifest.md)。

## 7. 测试与验收地图

| 命令 | 脚本 | 覆盖 |
| --- | --- | --- |
| `npm run check` | `tsc --noEmit`（server + web） | 类型约束 |
| `npm run build` | `web` 的 `vite build` | 单页产物 |
| `npm run verify` | `scripts/verify-all.ts` | 全量：鉴权/动作/世界/防幻觉/托管/奖励/世界引擎子集/源目录只读复核（无旧源目录时跳过） |
| `npm run verify:world` | `scripts/verify-world-engine.ts`（含 `verify-world-stories.ts`） | 世界引擎与多步故事链专项 |
| `npm run verify:scarce` | `scripts/verify-scarce-resources.ts` | 稀缺资源竞争与持久化专项 |
| `npm run verify:chronicle` | `scripts/verify-chronicle.ts` | 修仙纪 / 人生传记筛选、权限隔离与事实追溯专项 |
| `npm run verify:summary` | `scripts/verify-return-summary.ts` | 离线 / 久别回归摘要：隐私隔离、未拆信保护、确认幂等与重载一致 |
| `npm run verify:aspiration` | `scripts/verify-aspiration-lens.ts` | 志向差异化解法：7 志向 `ASP` 选项、检定加值与切换保留旧经历 |
| `npm run verify:policy` | `scripts/verify-host-policy.ts` | 托管低风险授权边界：默认全关与全部硬红线拦截 |
| `npm run verify:bonds` | `scripts/verify-npc-bonds.ts` | 故人深化与宿敌成长：限幅、幂等、行程同步与事务回滚 |
| `npm run verify:age` | `scripts/verify-age-lifespan.ts` | 骨龄与寿元体系：混合流速、境界增寿、延寿丹上限、奇遇损寿红线、NPC 年岁与传记纪年 |
| `npm run verify:daily` | `scripts/verify-host-daily-ai.ts` | 托管日常自主念头与途中手记：安全候选池、夜不扰眠、规则加权随机、fast 槽位路由与防幻觉拦截 |
| `npm run verify:living` | `scripts/verify-npc-living-world.ts` | 活世界 NPC 三合一：默认活世界开关、随机生活引擎、奇遇人物落户与夜半敲门 |
| `npm run verify:npc` | `scripts/verify-dynamic-npc.ts` | 阶段一 · 动态 NPC 扩展：开放古风命名、`persona_hint`、`npc_persona_seed` 冻结档案与对话/来信/再遇反哺 |
| `npm run verify:traits` | `scripts/verify-player-traits.ts` | 阶段二 · 人物命格与成长词条：1 先天 + 4 后天上限、数值硬钳制、`player_trait_forge` 与检定/托管/奇遇反哺 |
| `npm run verify:town` | `scripts/verify-town-gazette.ts` | 阶段三 · 小镇随机风貌与时局：3 日周期全服共享、世界变量加权、`town_gazette` 采风与对话/奇遇/结算反哺 |
| `npm run verify:sects` | `scripts/verify-dynamic-sects.ts` | 阶段四 · 宗门随机化：4 日周期核心宗门风波、江湖随机小宗门冻结档案与拜山论道立场闭环 |
| `npm run verify:world-shift` | `scripts/verify-manual-world-shift.ts` | 手动行动触发主奇遇机缘槽（异步不阻塞）与奇遇 `world_shift` 宏观世界级联演化 |
| `npm run verify:consistency` | `scripts/verify-cross-consistency.ts` | 跨模块一致性：动态 NPC 年岁、认人脱敏、夜间门禁、全系统人名防撞、对话记忆同步与全局脉搏 |
| `npm run verify:multiplayer` | `scripts/verify-multiplayer-social.ts` | 多人联机基础：游客绑定邮箱保档、登录改名、同地互见、全服/同门/客卿跨地点传音与频控 |
| `npm run verify:incidents` | `scripts/verify-world-incident-ui.ts` | 全服/宗门世界事件界面化、`WORLD_INCIDENT_WINDOW_SCALE` 节奏缩放与 `globalAlerts` 联动 |
| `npm run verify:clans` | `scripts/verify-hidden-clans.ts` | 隐世家族：防撞名生成、未识破零剧透、神识察微、客卿密托、多人引荐拜帖与 AI 深化冻结 |
| `npm run verify:campaigns` | `scripts/verify-cross-faction-campaign.ts` | 破隐出世跨势力战役：危机触发、四阶段多人 + NPC 协同、单人上限与结算联动领奖 |
| `npm run verify:party` | `scripts/verify-party-secret-realm.ts` | 同行小队与秘境探索：10 位静态 + 动态故人职能映射、友好度门禁、试炼回合协同战斗 |
| `npm run verify:npc-interact` | `scripts/verify-npc-interaction.ts` | NPC 快捷交互（赠礼/切磋/商铺买卖）与大模型 `interaction_focus` 专属随机互动事件 |
| `npm run verify:features` | 串行执行以上 21 个专项 | 一键回归全部新增玩法、多人联机、组队秘境、NPC 互动与一致性专项 |
| `npm run demo:world` / `demo:world:live` | `scripts/demo-random-world.ts` | 四阶段端到端六幕演练（默认零 Token 拟真模拟；`--live` 接入 `.env` 真实模型） |
| `npm run soak:hm` / `soak:12h` | `scripts/soak-hallucination-memory.ts` / `soak-all-12h.ts` | 长程防幻觉/记忆压测与 12 小时全系统综合压测（独立临时库） |
| `npm run smoke` | `scripts/live-smoke.ts` | 真模型冒烟（默认零网络，`-- --run` 才发真实请求） |

## 8. 开发纪律（改代码前必看）

- 一次提交只做一件事；提交前跑 `npm run check` 与 `npm run verify`，改前端加 `npm run build`。
- 每次修改在 [PROGRESS.md](PROGRESS.md) 文末追加记录（模板见 [../CONTRIBUTING.md](../CONTRIBUTING.md)）。
- 不提交 `.env`、`data/`、`*.db`、`*.log`、`node_modules/`、`web/dist/` 与任何真实密钥。
- 不绕过 `runAction`、不绕过 `ai-gateway` / `reward-service` 另写一套结算；AI 输出必须过防幻觉闸门。
- 大文件（`runtime.ts`、`domain/types.ts` 等）属于抽取遗留：新逻辑优先放独立模块，从既有入口调用，避免继续变胖。
