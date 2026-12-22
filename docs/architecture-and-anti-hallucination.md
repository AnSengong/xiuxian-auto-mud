# 架构造型与防幻觉闸门（独立项目）

> **2026-12-22 · 阶段 1–2 已落盘**　[玩家的一生](player-life-design.md)记录志向、故人来信/重逢和修仙纪的玩法。当前已实现 V2 多效果提案、8 类临时原型 NPC、最多 3 步事件链、5 类机会筛选及打听线索；详见[随机世界引擎任务书](codex-task-llm-random-world-engine.md)。

> 目标：规则层（程序 + SQLite）掌握唯一真相与数值结算；大模型只负责受限提案、文笔演绎与叙事；任何 AI 失败都能回退到确定性的规则事实或原有 21 条固定奇遇池。

## 1. 总体分层

```
Browser (web/dist, Vite single page, 3100 单端口)
        │  REST JSON (/api/host/*, /api/action, /api/free-encounter/*, /api/pending-rewards/*, /api/ai/status)
        ▼
Fastify routes (app.ts / routes/auth.ts / routes/game.ts / routes/extensions.ts / routes/host.ts)
        ▼
game/host-runner.ts ──► runtime.runAction (唯一玩家动作入口) ──► domain/action-kernel 纯函数
        │                                                        │
        │                                                        ├─ store/combat/battle（数值与战斗）
        │                                                        ├─ domain/status.ts + derive.ts（状态与派生）
        │                                                        └─ SQLite transaction / commitAtomically
        ▼
game/free-encounter.ts ──► requestAi(free_encounter_proposal) ─► ai-gateway -> ai-provider -> LLM
        │   Validator 过白名单后挂起，等玩家拍板
        │   玩家拍板 -> 规则 check(attr,dc) + 结算落库 -> requestAi(free_encounter_result) -> guardPolishedText -> 通过才展示，否则规则原文
        ▼
game/reward-service.ts（幂等奖励、背包容量转待领、唯一道具 instanceId/chronicle）
```

- `D:\weixin-mud` 原有 `runtime.runAction`、战斗引擎、动作内核、NPC 移动/日程/LOD、关系/记忆/认知传播、配置表全部沿用；未重写核心公式。
- 新增模块只在 `server/src/game/`、`server/src/domain/`（新增文件）、`routes/` 与 `web/` 中落地，原规则文件改动仅限边界：配置默认值、DB 路径、状态/属性接入、NPC 生命周期过滤、快照展示。

## 2. 阶段 2：多模型路由与观测

文件：`server/src/game/ai-slots.ts`、`ai-provider.ts`、`ai-gateway.ts`、`ai-budget.ts`、`shared/config.ts`、`server/src/db/schema.sql`、`db/driver.ts`、`db/repositories/ai-usage-repo.ts`、`game/runtime.ts`。

| 能力 | 实现 |
|---|---|
| 三槽位 | `slotOfKind(kind)`：`fast`（高速日志/摘要/批量）、`narrative`（奇遇结果/斗法/NPC 交涉等叙事）、`judge`（`free_encounter_proposal`、`cognition`、`quest_proposal`、`npc_chat_adjudication` 等裁判/提案）。`AI_SLOT_FAST_MODEL / AI_SLOT_NARRATIVE_MODEL / AI_SLOT_JUDGE_MODEL`，未配置回落原 `AI_MODEL` / 既有 Router。 |
| 显式代理 | `AI_PROXY` 非空时，`ai-provider.ts#withProxy` 用 `undici.ProxyAgent` 绑定 `fetch` 的 `dispatcher`（主调用与旧 endpoint 路径都生效）。 |
| 单次故障切换 | 主模型超时 / 5xx / 网络错误 / 结构化 kind 返回非 JSON 时，`callProvider` 仅用 `AI_FALLBACK_MODEL` 重试一次（保留“同模型超时不重试”原纪律）；结果 `fallbackUsed` 与 `ai_usage.fallback=1`。 |
| 可观测 | `ai_usage` 增加 `rid / trace_id / slot / snapshot_hash / fallback`（驱动 `REQUIRED_COLUMNS` 兼容迁移）；`usageFrom` 自动写入 `currentRid()`、输入视图哈希、槽位与 fallback 标记；`GET /api/ai/status` 返回三槽位状态、今日调用/Token/fallback 次数、预算与代理开关（不回显 Key）。 |
| 预算 | `AI_PERSONAL_DAY_LIMIT` / `AI_SHARED_DAY_LIMIT` 可由 env 覆盖（默认 144 / 3336）；新增用途在 `AI_CALL_LIMITS` 登记（`free_encounter_proposal/result: 60`）。 |
| 结构化解析 | 普通 structured kind 由 Gateway 在清洗后统一 `JSON.parse`，解析失败标 `invalid_json` 交外层 fallback；`takeStructured` 只接受 Validator 返回的非空候选。 |

## 3. 防幻觉六道闸门

| 闸门 | 位置 | 规则 |
|---|---|---|
| A 事实只读注入 + 信息迷雾 | `domain/ai-view.ts`（`FreeEncounterView/FreeEncounterResultView` 仅含裁剪 ruleText 与 loc）；`game/info-fog.ts` | Prompt 只能看到裁剪后的只读视图；`perceivedEnemyIntel` 按 `Fate.sense`（转正的神识）与境界差裁剪敌方真实境界 / HP / 底牌，低神识只见“气息晦暗难明/深不可测”。 |
| B ID/注册表白名单 | `domain/data/world-data.ts`（`ITEMS/LOCATIONS`）；`free-encounter.ts#validateFreeEncounterProposal`；`npc-registry` | 提案只能引 `LOCATIONS` 当前地点、当前在场的存活 NPC id、注册属性与规则枚举；严格键集合，拒绝未知键、未注册物品名/伪属性（正则拦截 + 数值禁止）。 |
| C 能力白名单 + 软属性限幅 | `ai-gateway.ts#AI_KINDS`、`free-encounter.ts`、`reward-service.ts`、`domain/status.ts` | LLM 只能提交“奇遇提案”，不能改 HP/MP/修为/境界/物品/存活；效果只是枚举类型 + `small/medium/large`，由规则层决定值；持久状态修正由 `statusModsOf` 合并并在 `atkOf/defenseOf/magicOf/resOf` 限幅。 |
| D 正文一致性审核 | `presenter.ts#guardPolishedText(ruleText, polished, facts?)` | 保留原有“不得新增数字/长度突变”校验；新增中文数字+量词/资源语境校验、百分比校验、无依据强状态动词（获得/拾取/斩杀/陨落/突破/白给等）拦截；失败返回 null 并回退 `world_events.text`/规则事实。 |
| E NPC 认知隔离与生死门禁 | `domain/ai-view.ts`、`facts.ts`、`perception.ts`、`propagation.ts`、`npc-memory.ts`；`domain/personality.ts#setNpcLifeStatus/isNpcAliveAt`；`world-repo` | 沿用记忆配额与传播隔离；新增 `world_npcs.life_status`（active/departed/dead/missing）与 `weights_json`，快照/自由提案/NPC 移动/行动/事件均过滤死亡/离场 NPC；`canNpcGiveGift` 对低好感 + 高贪婪/高警惕 NPC 拒绝无条件白给资源。 |
| F JSON 失败重试与确定性兜底 | `ai-gateway.ts`（fallback 一次、`AI_FALLBACKS`、预算）、`free-encounter.ts`（`fallback: fixed_pool`）；原 21 条奇遇池 | JSON 损坏/超时/Validator 拒收全部返回失败标记，调用方回退 `explore` 的固定奇遇池；绝不卡死；结果演绎失败保留规则原文。 |

## 4. 自由随机奇遇协议（`free_encounter_proposal`）

- 登记：`AI_KINDS` + `AI_FALLBACKS` + `AI_CALL_LIMITS` + `STRUCTURED_KINDS` + `AgentView` 配对（`free_encounter_proposal` / `free_encounter_result`）。
- 开启世界引擎时，提案使用完整 V2 协议（十类事件、每选项 1–3 个白名单效果、`retreat` 独占、仅在场存活真实 NPC 或注册临时原型 `EVENT_ARCHETYPES`、最多 3 步事件链 `start_chain/chain_next`）。效果结算在 `world-event-settlement.ts` 的 `BEGIN IMMEDIATE` 事务内原子完成（含 `reward_receipts` 逐效果幂等键、满包入 `pending_rewards`、交情单步限幅、状态定时到期、`trigger_battle` 挂起真实战斗）。提案专用预算为 1024 输出 Token。事件编号由服务端签发，选择、放弃和结果演绎均绑定当前卡。
- 按“活动事件链 → 5 类可见/有效世界机会（`world_threshold / faction_changed / knowledge_changed / relation_band / incident`）→ 当地独立奇遇”顺序筛选唯一来源。仅发送裁剪摘要，模型响应返回和玩家拍板时二次复核。落库后才能演绎，修仙纪只收录事实。
- 下列 Schema 为旧 V1，保留旧卡兼容和旧模式回归。
  - `title`（≤40 字，禁止数字与虚构物品模式）
  - `narrative`（10~400 字，禁止数字/虚构物品模式）
  - `category ∈ {env_hazard, ruin, npc_meet, opportunity, loot, ambush}`
  - `involved_npc_ids[]`（≤4，必须是在场存活 NPC id）
  - `involved_location_id`（必须等于当前地点）
  - `choices` 2~4 个：每个含 `id(A-D)`、`label`、`intent_tag`、`risk_level`、`cost_hint`、`check_req(null | {attr ∈ 检定属性, dc 5..25})`、`outcome{type ∈ 枚举, magnitude ∈ small/medium/large}`
- 执行顺序：模型提案 → Validator 过白名单并入库 `free_encounters(status=pending)` → 玩家点击 → 同步事务内先 `checkAttr(attr, dc, seed)` 与规则结算（`gainCult/stones/mp/hp/item_roll/addToBag(pending)/rumor/retreat`）并写 `world_events` → 再用 `free_encounter_result` 演绎已结算事实 → `guardPolishedText` 通过才展示，否则原文。
- 待领战利品：`reward-service.addToBag` 在背包容量（`BAG_CAPACITY`，默认 200，按非任务堆叠计）满时返回 `PendingDraft`，写入 `pending_rewards`（`pending/claimed/discarded`）；`GET/POST /api/pending-rewards*` 与决策坞/左侧栏确认。
- 幂等：`grantReward` 用 `reward_receipts.idempotency_key` 重放；`free_encounters` 二次提交返回 `already_resolved`；`pending_rewards` 二次领取返回 `already_resolved`；唯一道具 `instanceId` + `chronicle[]` 由 `quest-items` 读档白名单保留。

## 5. 属性激活表与 Phase 2 休眠占位

| 属性 | 现状 / 来源 | 阶段处理 |
|---|---|---|
| `Fate.insight / resolve / sense / luck` | 既有 `flags.fate`（T-166 影子模式） | **阶段 3 转正**：`domain/check.ts#attrValueOf` 直接读取；`info-fog.ts` 用 `sense` 裁剪；`deriveStats` 不修改它们。 |
| 灵力池 | 既有 `mp/mp_max` | **沿用为统一灵力池**，不造第二套 `spirit_pool`。 |
| `check(attr, dc, seed)` | 新增 `domain/check.ts` | `insight/resolve/sense/luck/constitution/soul_strength`，读取属性 + 境界修正 + 上限钳制 + 可复现 d20，返回五档 `crit_fail/fail/partial/success/crit_success`（`soul_strength/constitution` 先按 50/气血派生，明确占位）。 |
| 持久状态 `statuses[]` | 新增 `domain/types.ts#PlayerStatus`、`domain/status.ts`，`player-repo` 读档白名单 | `{id,name,source,mods{atkPct,magicPct,defFlat,resFlat,eva,flee,dmgTaken},expireTick,clearCondition,appliedTick}`；`runAction` 前 `pruneStatuses` 清到期；`store.atkOf / combat.defenseOf / battle/attributes.magicOf|resOf` 接入 `statusModsOf`。 |
| 派生读口 | 新增 `domain/derive.ts#deriveStats(p, tick?)` | 唯一读取 `atk/defense/magic/res/hpMax/mpMax/cultNeed/statuses` 并带休眠字段读投影；UI/新接口只读它；**旧存档列 `atk/hpMax/mpMax/cultNeed` 仍由旧规则维护**，新状态不改写存档列，避免与 Buff/装备脱节。 |
| 五维性情权重 | 新增 `PersonalityWeights`，`flags.personalityWeights`、`world_npcs.weights_json` | `caution/greed/aggression/loyalty/orderliness` 0~100；`personality.ts` 解析/默认哈希派生/`canNpcGiveGift` 硬底线；`host-runner` 用谨慎阈值决定早歇、贪婪在镇内倾向细搜。若旧 NPC 无权重，按 id 哈希派生温和值，不改原 `NpcPersonality` 闭集字符串。 |
| NPC 生命周期 | 新增 `life_status`（active/departed/dead/missing） | `personality.ts#setNpcLifeStatus` 写库；`isNpcAliveAt` 用于 `host-runner/free-encounter` 候选、`runtime.buildSnapshot` 现场列表与 `npc-move/npc-action` 调度。 |
| **Phase 2 休眠占位**（不喂 Prompt、不参与已有公式） | `PlayerFlags.dormant`、`deriveStats.dormant` | `lifespan_used/max`、`pill_toxicity`、`sanity_erosion`、`soul_strength`（强度占位）、`charisma`、`karma`、`aura_leak`、剩余百艺 `forging/formation/talisman/spirit_farming/beast_taming/appraisal`、`speed/crit_rate/armor_pen/stealth`。默认 undefined/0，明确不生成僵尸属性收益。 |

## 6. 托管调度器与断点

`server/src/game/host-runner.ts`（独立于 `world-clock.ts`）：
- 只调用 `runAction(p, action)`，不直接改 `Player/WorldState`；每步重新 `loadPlayerById`。
- 策略：`travel`（沿 `config.path` BFS 找第一步 + 到达点探索/镇内细搜）、`explore`、`cultivate`；五维权重影响低血早歇与安全镇内细搜；精力不足自动歇息。
- 断点检测 `detectBreakpoint`：`free_encounter`（pending free）→ `encounter`（`flags.encounter`）→ `battle`（`flags.battle`）→ `npc_offer/quest_offer` → `pending_reward` → 连续异常 `circuit_breaker`；一旦命中立即停表并通知前端。
- API：`GET /api/host/status`、`POST /api/host/start|pause|step`、`PATCH /api/host/config`、`POST /api/host/free-encounter/discard`；同时根路径可访问（兼容旧部署路径差异用 `/api` 前缀即可）。
- 日常零 Token：只有 `free_encounter_proposal` / `free_encounter_result` / 既有 AI 用途才调用模型；常规 move/explore/rest/battle 全部规则结算；预算耗尽自动不再调用（`requestAi` 先扣 `ai_budget`）。

当 AI 总开关与世界引擎均开启时，成功行动在事务内积累事件槽，满槽后下一步才发起提案。冷却、本人已见的来源、志向和修仙纪可跨进程保留。失败最多尝试一次当地可用的旧池。关闭世界引擎恢复旧概率路径。手动和托管发起提案时按角色互斥。

## 7. 单页与启动

右栏增加志向、机缘进度、修仙纪和书信。点击交谈可建立真实关系。来信由规则生成，不依赖 AI。`POST /api/host/letter/open` 按玩家与条目编号更新已读状态，未拆正文不随状态返回。

- `web/` 是独立 Vite + TypeScript 单页（`web/src/main.ts`、`style.css`、`api/client.ts`、`index.html`）；三栏：左侧属性/命格/五维/状态/背包/待领/待办，中间叙事流（规则事实与 AI 演绎用不同标签样式），右侧托管状态/路线/三槽位/预算/今日用量，底部决策坞（奇遇提案选项含风险/代价/检定提示、固定奇遇、战斗选项、待领确认、快捷动作与去处）。
- 旧 14 个 Vue 组件已移至 `web/legacy-vue/` 作为接口与样式历史参考（见该目录 `README.md`），不参与当前构建（`web/tsconfig.json` 只检查 `main.ts/api/client.ts`），避免缺依赖阻塞。
- 后端 `app.ts` 同时挂根路径与 `/api` 前缀，并在单端口 3100 托管 `web/dist/index.html` 与 `/assets/*`；dev 模式 Vite 5174 代理 `/api` 到 3100。
- 启动脚本：`start.ps1`（自动补 `.env`、建 `data/`、安装依赖、构建前端、启动 3100）、`start.bat` 双击入口。

## 7.5 真模型接入前加固（2026-12-20）

- **安全**：`.gitignore` 覆盖 `.env`、`data/`（含 `*.db*`）与 `docs/live-*.json`；页面提交的 Key 写入本机 `data/xiuxian.db` 的 `world_meta.ai:config`（只写不读，重启保留，不入 Git；Key 明文存 SQLite 属既有设计，报告/日志永不打印 Key 或 Authorization）。
- **端点规范化**：`game/ai-proxy-policy.ts#normalizeChatEndpoint`：完整 `/chat/completions` 不重复拼；只填 `/v1` 或 `/v1beta/openai` 自动补一次 `/chat/completions`，避免 404/错 wire 形状。
- **代理作用域**：`AI_PROXY` 不再全局无差别；`AI_NO_PROXY`（默认 `localhost,127.0.0.1`，主机名/子域后缀/通配 `*`）按目标主机跳过代理；`AI_PROXY_SLOTS` 可按槽位限制代理（`fast,narrative,judge`）；可选 `AI_SLOT_*_ENDPOINT` / `AI_SLOT_*_API_KEY` 支持国产直连 + 海外代理在不同槽位共存（未配回落 `AI_ENDPOINT/AI_API_KEY`）。
- **闸门 D 防误杀**：`presenter.ts#guardPolishedTextReason` 语境敏感：资源/点数/境界层数/道具数量/强动词硬拦截；常见修辞量词（三息、一缕、十丈、万籁、两道、一炷香、三日、一层薄雾、三成无资源语境）放行；命中原因进入日志/冒烟报告。
- **JSON 容错**：Provider 与 Gateway 在解析结构化输出前安全剥离“整段 ```json … ``` 围栏”，解析后仍走严格 Validator；`takeStructured` 也支持从围栏文本恢复解析，失败照常回退。
- **提示词**：`free_encounter_proposal` 明确 ID/枚举白名单、100–200 字约束、禁止现代心理学术语/鸡汤排比/系统术语、选项代价维度拉开；`free_encounter_result`/`event_polish` 明确禁新增数字与强动作。
- **托管并发**：`host-runner.ts` 增加 per-player `inflight` 互斥；慢 AI 期间定时器/手动 `step` 不重入、不重复发请求；`/api/host/status` 透传 `inflight/activity/waitingText`（AI 拟奇遇中… / AI 推演中… / 托管推进中…），前端顶栏与按钮状态同步提示。
- **真模型冒烟**：`scripts/live-smoke.ts` 默认零网络；`--run` 且 AI 开关/Key 就绪才发请求；物理调用硬上限默认 12（可调小）；临时库隔离；5 提案 + 5 润色 + 1 短超时故障回退；报告脱敏写入 `docs/live-smoke-report.json`（Git 忽略）。

## 8. 自动验收覆盖

`scripts/verify-all.ts`（独立临时 SQLite `data/verify-<pid>.db`，运行后清理；mock OpenAI 兼容 LLM）保留 69 项基线并合并 `verify-world-engine.ts` 的专项结果，详见 `docs/verify-report.json`。覆盖：

1. 托管闭环 20 回合（move/explore 交替、无异常熔断、强制待决奇遇立即暂停与拍板继续）；
2. 重复提交幂等（奇遇二次 `already_resolved`、发奖幂等重放、待领二次领取被拒）；
3. 幻觉测试 1：未注册物品/属性 Validator 拒收 + `ai_usage` 记账 + `slot/trace/snapshot_hash`；
4. 幻觉测试 2：中文数字/强动词拦截与规则原文回退；合法润色放行；
5. 幻觉测试 3：满包转待领/满包领取被拒/腾格领取一次；无灵石购丹被规则拒绝；宗门内御剑返回 null（禁飞）；
6. 幻觉测试 4：低神识信息迷雾不含敌方 HP/底牌/真境界；高神识可读低阶 HP；
7. 幻觉测试 5：已故 NPC 不出现在现场/门口列表；Validator 拒绝不在场 NPC；高贪婪/高警惕低好感 NPC 拒绝无条件白给；
8. 幻觉测试 6：JSON 损坏与超时均回退固定池不卡死且记账 fallback=1；30 回合移动后 DB 与快照逐项一致；
9. 正向受限提案闭环 + judge/narrative 槽位 + 持久状态修正/到期裁剪；
10. 最近加固：修辞量词放行、8 类伪造资源/道具/境界/强动词拦截、端点规范化、`AI_NO_PROXY` 与槽位代理、JSON 围栏解析、托管慢 AI 期间 waiting 透传与单请求互斥；
11. 只读比较源目录文件清单、索引摘要和 `server/src` 内容哈希，全程不在源仓库调用 Git。
12. 新引擎专项覆盖事件频率、冷却、来源可见性、慢提案互斥、失败兜底、幂等、志向、实际交谈与拆信权限及重新开库。
