# Codex 开发任务书：把固定剧情修仙改成「大框架 + 大模型随机世界事件」

> 直接复制本文件给 Codex 执行。工作目录：`D:\xiuxian-auto-mud`。
> 相关背景文档：`docs/architecture-and-anti-hallucination.md`、`docs/extraction-manifest.md`、`README.md`。
> 项目当前基线：`69/69` 自动验收通过（`scripts/verify-all.ts`），真模型冒烟脚本 `scripts/live-smoke.ts` 可用（默认不传 `--run` 不发请求）。
> 参考源目录 `D:\weixin-mud` **严格只读，禁止任何修改/删除/新建/Git 操作**；所有改动只在本项目。

---

## 0. 一句话目标

玩家只定义**世界硬框架**（地点、境界、资源、战斗与时间规则、势力/NPC 生态、可发生的事件类型与后果边界、防幻觉闸门）；具体“下一秒遇到谁、发生什么、选项是什么、结果如何演绎”由大模型在**受限 JSON 提案协议**内主力生成。旧 `21 条固定奇遇 / 固定主线文本` 降级为**兜底池**，不再主导日常游玩。

最终体验应明显从“按原 MUD 剧本走”变成“**随机修仙人生**”：

- 同一地点不同时间去，事件不同；
- 相同事件类型可以反复触发但标题、场景、人物、选项、结果不同；
- 事件能形成多步链（奇遇种子 → 后续发展 → 了结/结仇/得线索）；
- 日常赶路、打坐、普通战斗依然是**零 Token 规则结算**，只有事件槽位才调用模型；
- 所有数值变动仍由规则层先结算并落库，LLM 只提案和演绎。

---

## 1. 硬约束（必须遵守）

1. `D:\weixin-mud` 全程只读，不得触碰。
2. 所有修改只在 `D:\xiuxian-auto-mud`，完成后独立 `git commit`（建议提交信息 `feat: add llm-driven random world event engine`）。
3. 不要打印、写入、提交真实 `AI_API_KEY` / `Authorization`；不要读取或修改项目根 `.env` 中的真实 Key（当前 `.env` 已有用户配置，`.env` 已 `.gitignore`）。新增环境变量只写进 `.env.example` 和 `shared/config.ts`。
4. 不删除保留的 941 个闭包文件；不激活 Phase 2 休眠属性（寿元、丹毒、心魔侵蚀、神魂、道韵、业力、气息外泄、剩余六艺、speed/crit/armor_pen/stealth 等）。
5. 保留现有分层：规则层（程序 + SQLite）是唯一真相；LLM 只允许受限提案与文案演绎；不得让 LLM 直接改 `Player`/`WorldState`。
6. 不推倒不重写核心战斗、动作、NPC 记忆、存档事务；只做新增模块与必要的边界开关。
7. 保持 `scripts/verify-all.ts` 全绿（可更新测试覆盖新功能，但不能删掉原有 69 项防线断言）；`tsc --noEmit` 前后端通过，前端 Vite build 通过。

---

## 2. 现状诊断（为什么现在仍像原剧情）

以下是当前代码的真实行为，改造前先读这些文件确认：

| 位置 | 现状 |
|---|---|
| `server/src/game/host-runner.ts#hostStepCore` | 托管主循环先执行 `actionOf()` 的 `travel/explore/cultivate` 旧动作；只在 `isAiEnabled() && (strategy==='travel'||'explore') && Math.random() < aiEncounterChance`（默认 `0.2`）时调用 `requestFreeProposal()`。 |
| `server/src/domain/encounter.ts#maybeTriggerEncounter` | 旧 `explore/search` 仍按原规则 20% 概率触发旧 `ENCOUNTERS` / `LATE_ENCOUNTERS` / `generatedEncounterCandidates`，直接写入 `p.flags.encounter`。 |
| `server/src/data/encounters*.ts`、`domain/encounter.ts#noteEncounterStory`、`domain/chapter-story.ts` 等 | 旧 21 条固定奇遇、后期奇遇、固定主线/章节文本仍在自动注入。 |
| `server/src/game/free-encounter.ts` | 自由奇遇只是单次事件：7 种结果类型（`cult_gain/stones_gain/mp_cost/hp_damage/item_roll/rumor_add/retreat`）、无事件链、无世界状态变化、只能引用当前位置在场存活 NPC id；结果演绎只有一两句。 |
| `server/src/domain/ai-view.ts` | 只有 `FreeEncounterView{kind,ruleText,loc}` 和 `FreeEncounterResultView`；Prompt 快照缺少区域危险度、时间/天气、世界变量、可选事件类型倾向、模板/原型池等。 |
| `server/src/game/ai-provider.ts` | `SYSTEM_FREE_ENCOUNTER` / `SYSTEM_FREE_ENCOUNTER_RESULT` 是 V1 契约；`STRUCTURED_KINDS` 已含 `free_encounter_proposal`；`systemFor()` 已映射。 |
| `server/src/game/ai-slots.ts`、`ai-gateway.ts`、`ai-budget.ts` | `AI_KINDS`、`AI_FALLBACKS`、`AI_CALL_LIMITS`、`JUDGE_KINDS/NARRATIVE_KINDS/STRUCTURED_RESULT_KINDS` 已登记 `free_encounter_proposal/result`；三槽位已接。 |
| `server/src/routes/extensions.ts` | 已有 `GET /free-encounter`、`POST /free-encounter/roll`、`POST /free-encounter/resolve`、`POST /host/free-encounter/discard`，`/host/status` 返回 `pendingFree`。 |
| `web/src/main.ts#renderDock` | 已能显示 `pendingFree.title/narrative/choices`，但只能展示 V1 字段；缺事件类型、多效果、事件链、世界事件引擎状态。 |

当前真实模型已通：DMX + `deepseek-v4.1-flash-1017` 生成 V1 提案 2/2 成功，约 2.9 秒/次，JSON 2/2 成功；所以底座没问题，缺的是**事件发动机主循环 + 协议 V2 + 去旧剧情化**。

---

## 3. 目标架构

```
玩家只定框架（程序/SQLite）：
  地点/连通/区域危险标签 · 境界/修为/气血/灵力/精力/背包 · 时间/天气/世界变量
  势力/宗门/存活 NPC/关系/记忆/认知传播 · 战斗/检定/掉落/待领/状态
  事件类型枚举 · 效果类型枚举与上下限 · 已注册物品/妖兽/状态/原型 NPC 白名单
            │
            ▼
game/llm-world-engine.ts（新增，独立模块，不塞进 world-clock.ts）
  事件槽位 gauge/冷却 → 组装只读快照 → requestAi('free_encounter_proposal' V2)
  → Validator 白名单 → 挂起待拍板
            │
            ▼
玩家在决策坞点击选项
            │
            ▼
规则层先结算（check(attr,dc) + RewardService + 状态/关系/传闻/战斗触发）
→ 写 world_events 事实 + 更新事件链/世界状态
→ requestAi('free_encounter_result') 仅写结果演绎，过 guardPolishedText，失败回退规则原文
            │
            ▼
继续托管 / 命中下一个事件槽
```

### 分工原则

- **程序决定**：能不能发生、发生在哪个合法地点、涉及哪些合法 NPC/原型、效果类型与幅度、最终数值、物品入包/待领、战斗胜负、关系变化上限、状态到期、存档事务、幂等键、Token 预算。
- **LLM 决定**：这次事件的具体题材、标题、白描场景、冲突/线索、选项措辞、选项间的代价维度差异、失败/成功的文学演绎、多步事件链的“下一步线索方向”。

---

## 4. 实施阶段（一次只做一个阶段，每个阶段独立验收 + commit）

### Phase 1：世界事件发动机主循环 + 旧固定剧情降级为兜底

**目标**：打开 LLM 世界模式后，托管日常不再由旧 `explore` 固定奇遇和固定主线文本主导；随机事件由 LLM 事件槽优先生成，失败才回退旧池。

#### 1.1 新增配置（`.env.example` + `server/src/shared/config.ts`）

```dotenv
# 是否启用 LLM 主导的随机世界事件（AI_ENABLED=1 时默认 1；设 0 回到旧固定奇遇模式）
LLM_WORLD_ENGINE_ENABLED=1
# 事件槽位阈值：自动推进累计多少权重触发一次提案（默认 4，建议 3~6）
LLM_WORLD_EVENT_GAUGE_THRESHOLD=4
# 触发后至少间隔多少托管步才再次触发（默认 2）
LLM_WORLD_EVENT_COOLDOWN_STEPS=2
# 旧固定剧本文本（21 条固定奇遇/章节固定引导/旧任务硬文本）是否仍主动注入（LLM 模式默认 0）
LEGACY_STORY_TEXT_ENABLED=0
```

新增常量：

```ts
export const LLM_WORLD_ENGINE_ENABLED: boolean =
  process.env.LLM_WORLD_ENGINE_ENABLED === undefined
    ? process.env.AI_ENABLED === '1'
    : process.env.LLM_WORLD_ENGINE_ENABLED === '1';
export const LLM_WORLD_EVENT_GAUGE_THRESHOLD = Math.max(2, Number(process.env.LLM_WORLD_EVENT_GAUGE_THRESHOLD) || 4);
export const LLM_WORLD_EVENT_COOLDOWN_STEPS = Math.max(0, Number(process.env.LLM_WORLD_EVENT_COOLDOWN_STEPS) || 2);
export const LEGACY_STORY_TEXT_ENABLED: boolean = process.env.LEGACY_STORY_TEXT_ENABLED === '1';
```

#### 1.2 旧固定奇遇降级

改 `server/src/domain/encounter.ts#maybeTriggerEncounter` 的自动触发逻辑：

- 当 `LLM_WORLD_ENGINE_ENABLED === true` 时，`explore/search` 不再自动触发旧 `ENCOUNTERS` / 晚期 / 生成池奇遇（直接返回 `null`），保证旧 `p.flags.encounter` 不会与 LLM 事件竞争。
- **保留**旧 21 条固定奇遇池与 `chooseEncounter/settlePendingEncounter`，作为**兜底池**：只在 LLM 事件提案失败/禁用/超预算时，由托管引擎显式允许触发一次。
  - 推荐实现：给 `PlayerFlags` 加临时标记 `llmLegacyFallback?: boolean`；`host-runner` 在 `requestFreeProposal` 失败时设标记后执行一次旧的 `explore`（或直接调用一个新增纯函数从作者池选一个合法 `EncounterDef` 写入 `p.flags.encounter` 并写事件），`maybeTriggerEncounter` 仅在该标记为 true 时允许旧池，触发后清除标记。
  - 兜底失败时至少写一条普通规则描述（不阻塞流程），绝不能让托管停死。
- 注意：不要在 domain 内做 IO；`LLM_WORLD_ENGINE_ENABLED` 从 `shared/config.ts` 读即可。

#### 1.3 旧固定主线/剧本文本静默

当 `LEGACY_STORY_TEXT_ENABLED === false` 且 `LLM_WORLD_ENGINE_ENABLED === true` 时：

- 禁止把旧章节固定剧情/主线硬文本注入新事件日志：排查并 gate `domain/chapter-story.ts`、`noteEncounterStory`、旧奇遇 `encounterBrief`、旧任务/委托硬编码引导文本、`world-incidents` 的固定剧情台词。
- 保留必要的**规则状态/flag** 以免破坏旧 NPC/世界模拟与地图；只“沉默文本/自动 offer”，不删除旧文件、不改核心公式。
- 不要静默掉纯规则事实（移动、体力、伤害、商店、采集等普通反馈），玩家的日常日志仍然要有。

#### 1.4 新增 `server/src/game/llm-world-engine.ts`

职责：

- 管理每玩家的世界事件状态（持久化到新表，见 §5.3）。
- `tickEventGauge(playerId, actionType, movedToNewLoc?)`：托管每一步完成后按动作给 `event_gauge` 计分（建议：移动/探索/搜索 +2，到达新地点 +1，闭关/歇息 +1，普通战斗不额外）。
- `shouldTriggerWorldEvent(playerId)`：`LLM_WORLD_ENGINE_ENABLED && isAiEnabled() && gauge >= threshold && cooldown <= 0 && 无待决事件 && 无 pending rewards/战斗/委托`。
- `requestWorldEvent(playerId)`：组装 V2 快照 → `requestAi({kind:'free_encounter_proposal', ...})` → Validator → 写入 `free_encounters(status='pending')`；返回 `{ok, proposal|error}`。
- `resolveWorldEvent(playerId, choiceId)`：可复用/扩展 `free-encounter.ts#resolveFreeEncounter`，规则先结算 + 事件链状态 + 结果演绎。
- `legacyFallback(playerId)`：LLM 失败/超限时回退旧固定奇遇池；不重复、不卡死。
- 提供只读状态 `worldEventStatus(playerId)` 给 `/api/host/status` 与 UI。

修改 `server/src/game/host-runner.ts`：

- 在 `hostStepCore` 中：先 `detectBreakpoint(p)` → 再 `shouldTriggerWorldEvent` → 命中则 `requestWorldEvent`（期间 `st.activity='ai_proposal'`，已有互斥锁与等待文本）→ 成功则挂起 `pause(st,'free_encounter')`；失败则 `legacyFallback` 后继续或暂停旧奇遇。
- 成功执行普通规则动作后 `tickEventGauge` 并持久化；不再用 `Math.random() < aiEncounterChance` 的 20% 老逻辑作为主触发（`aiEncounterChance` 可保留用于兼容旧配置/测试，但 `LLM_WORLD_ENGINE_ENABLED=true` 时以 gauge 为准）。
- 断点仍包括 `free_encounter / encounter / battle / npc_offer / quest_offer / pending_reward / circuit_breaker`。
- 每步执行完仍重新 `loadPlayerById`，不缓存旧 Player。

**Phase 1 验收**：
- mock LLM：连续 20 步托管，旧固定奇遇事件数为 0（除非 mock 失败回退），LLM V2 提案能触发并暂停、拍板后规则落库、继续推进。
- mock 返回非法 JSON/超时：自动回退固定池或普通规则，托管不卡死。
- 同一玩家连续 20 步内不会每次 step 都调用模型（gauge + cooldown 生效）。

---

### Phase 2：自由事件协议 V2（多类型、多效果、多步事件链）

**目标**：把当前 `free_encounter_proposal` 从 7 种小结果升级为可支撑“随机修仙人生”的受限协议；**保留 V1 兼容**让现有 verify 测试继续过。

#### 2.1 协议 V2 JSON Schema（在 `game/free-encounter.ts` 中严格校验）

> 继续复用现有 AI kind：`free_encounter_proposal`（judge 槽，结构化）与 `free_encounter_result`（narrative 槽，文本），不新增 AI_KINDS 也可；若要新增 kind 必须同步更新 §5.4 全部注册点。推荐复用，减少改动面。
> V2 通过 `schema_version: 2` 识别；没有该字段的旧 JSON 按 V1 校验。**正式引擎只生成/接受 V2**（V1 仅兼容旧测试）。

```json
{
  "schema_version": 2,
  "event_id": "evt_<由服务端生成，不接受模型填>",
  "title": "≤40字、无数字",
  "event_type": "ambush|discovery|social|trade|trial|hazard|mystery|bounty|omen|chance",
  "category": "保留原枚举或可选兼容字段",
  "narrative": "100~220字白描，无阿拉伯数字、无现代心理学术语/鸡汤排比、无系统术语",
  "tone": "cold|eerie|warm|tense|strange|grand",
  "involved_npcs": [
    { "kind": "npc", "id": "快照 present_npcs[].id", "role": "witness|target|companion|rival|source" }
    /* 或 { "kind":"archetype", "archetype_id":"快照 available_archetypes[].id", "role":"..." } */
  ],
  "involved_location_id": "必须等于当前 loc",
  "choices": [
    {
      "id": "A",
      "label": "≤24字按钮短句，无数字",
      "intent_tag": "observe|gather|talk|avoid|risk|rest|trade|help|threaten|track|bargain",
      "risk_level": "low|medium|high",
      "cost_hint": "代价/风险短句，不含数字",
      "check_req": null,
      "effects": [
        { "type": "cult_gain|stones_gain|mp_cost|hp_damage|item_roll|rumor_add|retreat|status_add|relation_delta|clue_add|trigger_battle|start_chain", "magnitude": "small|medium|large", "target": "可选：状态id/原型id/妖兽池key/物品池标签" }
      ],
      "chain_next": { "chain_title": "≤30字后续线索", "hint": "≤40字", "ttl_ticks": "可选 30~200" }
    }
  ],
  "max_choices": "2~4（由 choices 长度约束）"
}
```

**严格约束**：
- `title`/`label`/`narrative`/`cost_hint` 不得含阿拉伯数字或中文资源数量词（同 `guardPolishedText` 口径；由 `inspectFreeEncounterProposal` 检查）；`narrative` 长度 100..220（无数字）。
- `involved_npcs` 中 `npc.id` 必须属于当前**在场存活** NPC（`aliveNpcIds`）；`archetype_id` 必须属于新增注册表 `EVENT_ARCHETYPES`；最多 4 个。
- `involved_location_id === current loc`，且 `loc in LOCATIONS`。
- `choices` 2~4 个，`id` 不重复（A-D）；每项 `effects` 1~3 个，类型必须来自新效果表；`target` 必须对应类型白名单；`status_add` 只能指向 `ALLOWED_EVENT_STATUS_IDS`（建议先限定 `暗伤/虚弱/调息/禁制/灵气追踪`），禁止任意新状态 id；`trigger_battle` target 只能取按地点/境界筛选后的 `BEASTS` key；`start_chain` 必须带 `chain_next`。
- 禁止模型生成新的属性名、物品名、NPC 名（除头像池/原型名池由服务端给的候选名）；schema 采用**严格 key 集合**，未知键拒收并返回明确拒绝原因。
- 结果由规则层决定；模型不得填最终成功/失败、伤害数、灵石数、物品实例 ID、是否入包。

#### 2.2 新效果结算（在 `resolveFreeEncounter` 扩展）

保留 `check(attr, dc, seed)` 五档检定与“先规则结算、后 AI 演绎”的顺序。效果映射：

| effect.type | 规则结算（全部走现有服务/helper，带上限） |
|---|---|
| `cult_gain` | `RewardService.grantReward` / `store.gainCult`，按 magnitude × 境界系数，幂等键 `world_event:<event_id>:<choice_id>:cult` |
| `stones_gain` | `RewardService` 发灵石，幂等键同上 |
| `mp_cost` | `p.mp = clamp(p.mp - cost, 0, max)` |
| `hp_damage` | 扣 3%/6%/10% hpMax，血量最低保留 1，不直接致死（或按风险级另行定义，但不能绕过死亡结算） |
| `item_roll` | 从区域/境界过滤后的注册物品池抽；走 `RewardService.addToBag`，满包进 `pending_rewards`，不静默吞物 |
| `status_add` | `domain/status.ts#addStatus`，使用 `ALLOWED_EVENT_STATUS_IDS` 与有界 `mods`，到期 `expireTick = world.tick + ttl` |
| `relation_delta` | 仅对 `involved_npcs` 中真实 NPC id 生效，经 `relations.ts` 单步限幅 `-10..+10`；临时原型 NPC 可忽略持久化（或写临时关系，Phase 3） |
| `rumor_add` | 写一条 world audience 事件（不去编造未注册传言对象） |
| `clue_add` | 写 `llm_world_state.active_chain` / 线索 JSON，进入下一次事件快照 |
| `trigger_battle` | 从注册 `BEASTS` 按当前区域/境界筛选，转 `runAction`/现有战斗入口（保持战斗断点与逃跑逻辑，不自动替玩家打完） |
| `start_chain` | 写入 `active_chain`（带 `chain_title/hint/ttl`），下次事件槽把 active_chain 注入 Prompt 并优先延续；到期清理 |
| `retreat` | 无持久效果 |

结算后统一产出**规则事实文本**并写 `world_events`（与现有 `resolveFreeEncounter` 一致）；`free_encounter_result` 只接收事实文本，过 `presenter.guardPolishedTextReason`，失败回退规则原文。

#### 2.3 多步事件链

- `llm_world_state.active_chain` 结构建议：
  ```json
  { "chain_id": "ch_<uuid>", "step": 1, "title": "...", "hint": "...", "expire_tick": 4321, "last_event_id": "evt_..." }
  ```
- 下一次 `requestWorldEvent` 快照包含 `active_chain`；模型可产出延续该链的事件；若 `step >= 3` 或 `expire_tick <= world.tick`，规则自动收束清理。
- 链的每个事件仍各自经过 Validator、拍板、规则结算，不允许一次拍板连续自动结算多步。

#### 2.4 注册事件原型 NPC（Phase 2 实现）

新增 `server/src/domain/data/event-archetypes.ts`，导出固定闭集（示例，可扩到 12~20 个）：

```ts
export const EVENT_ARCHETYPES = [
  { id: 'wandering_cultivator', label: '游方散修', roleTags: ['stranger','cultivator'], realmBand: [0, 3], disposition: 'neutral' },
  { id: 'traveling_merchant', label: '行脚游商', roleTags: ['trader'], realmBand: [0, 2], disposition: 'greedy' },
  { id: 'herb_gatherer', label: '采药客', roleTags: ['commoner','herb'], realmBand: [0, 1], disposition: 'wary' },
  { id: 'wounded_cultivator', label: '受伤修士', roleTags: ['cultivator','victim'], realmBand: [1, 5], disposition: 'guarded' },
  { id: 'rogue_cultivator', label: '邪修', roleTags: ['hostile','cultivator'], realmBand: [1, 6], disposition: 'hostile' },
  { id: 'mountain_bandit', label: '山贼', roleTags: ['hostile','mortal'], realmBand: [0, 2], disposition: 'hostile' },
  { id: 'sect_envoy', label: '宗门使者', roleTags: ['sect','official'], realmBand: [2, 6], disposition: 'orderly' },
  { id: 'beast_cub', label: '幼兽', roleTags: ['beast'], realmBand: [0, 3], disposition: 'wild' }
] as const;
```
- 快照给模型 `available_archetypes`（限当前区域/境界合理的）、`name_candidates`（服务端提供的随机中文名池）；模型只能引用 `archetype_id` + 候选名，不允许自由造专名（模型自造名可拒绝）。
- 规则结算时在事件文本/memo 中使用该原型名；不需要写入 `world_npcs` 持久表，除非 Phase 3 要长期化。禁止临时 NPC 被后续 NPC 认知/记忆模块当成 68 位固定 NPC 处理。

#### 2.5 Prompt 快照 V2（`buildWorldEventSnapshot`）

`ruleText` JSON 至少包含（**只读、裁剪、无量纲秘密**）：

```json
{
  "schema_version": 2,
  "player": { "realm_name": "炼气四层", "loc": "shanlin", "location_name": "镇后山林", "location_tags": ["野","山林"], "danger_band": "medium", "time": { "day": 3, "hour": 7, "phase": "晨" }, "recent_statuses": ["调息"], "recent_event_titles": ["..."] },
  "world": { "qingyun_spirit_band": "平稳", "route_safety_band": "谨慎", "recent_rumors": ["..."] },
  "present_npcs": [{ "id": "chenyaoshi", "name": "陈药师", "role": "药铺掌柜", "affinity_band": "中立" }],
  "available_archetypes": ["wandering_cultivator", "..."],
  "name_candidates": ["...", "..."],
  "allowed_event_types": ["ambush", "discovery", "social", "trade", "trial", "hazard", "mystery", "bounty", "omen", "chance"],
  "allowed_effects": ["cult_gain", "..."],
  "allowed_check_attrs": ["insight", "resolve", "sense", "luck", "constitution", "soul_strength"],
  "allowed_status_ids": ["暗伤", "虚弱", "调息", "禁制", "灵气追踪"],
  "items_by_tag": { "herb": ["灵芝草", "蛇胆"], "material": ["..."], "pill": ["..."] },
  "beasts_by_region": [{ "key": "wolf", "name": "野狼", "threat": "low" }],
  "active_chain": null,
  "rules": {
    "max_narrative_chars": 220,
    "min_choices": 2,
    "max_choices": 4,
    "no_digits": true,
    "banned_words": "现代心理学术语、鸡汤排比、系统/玩家/存档/读档/刷新/冷却/好感度/面板/概率/奖励"
  }
}
```

- **不要**把全量 `Player`、背包全量实例、未公开敌人 HP/底牌、其他 NPC 记忆、隐藏 Fate 原始数值未裁剪地塞进去；遵循现有 `domain/ai-view.ts` 视图原则。
- 提示词（`game/ai-provider.ts#SYSTEM_FREE_ENCOUNTER`）改为 V2 说明：明确 `schema_version:2`、`event_type` 枚举、`involved_npcs` 规则、`effects`/`target` 白名单、`chain_next` 用法、不同事件类型与代价维度必须拉开、禁数字/现代术语/鸡汤排比、只输出 JSON 对象。
- `SYSTEM_FREE_ENCOUNTER_RESULT` 保持事实续写，禁止新增数字、人物、地点、物品、状态与强动作。

**Phase 2 验收**：
- V1 旧测试样本仍通过 Validator（兼容）；V2 样本全字段校验通过。
- 构造 10 种 `event_type` 的 mock 样本各跑通一次；非法 target / 未注册状态 / 未注册 archetype / 非法 effect / 超字数 / 含数字 全部被拒并给出具体 error。
- `start_chain` 结算后下一次事件快照包含 `active_chain`；链 TVL 到期自动清理。
- `trigger_battle` 触发真实战斗断点，不自动结算；`item_roll` 满包进待领；`relation_delta` 限幅生效。
- 重复提交同一 `event_id/choice_id` 幂等，不双倍发奖。

---

### Phase 3：事件 UI、世界事件状态展示与真实模型体验打磨

1. `/api/host/status` 增加 `worldEngine` 字段：
   ```json
   {
     "enabled": true,
     "gauge": 2,
     "gaugeThreshold": 4,
     "cooldownSteps": 1,
     "activeChain": { "title": "...", "step": 1, "expireTick": 4321 },
     "recentEventTypes": ["discovery", "social"],
     "legacyFallbackAvailable": true
   }
   ```
2. 前端 `web/src/main.ts`：
   - 决策坞渲染 V2 奇遇：显示 `event_type` 中文标签、场景、涉及 NPC/原型名、选项风险/代价/检定提示/可能效果类型（不显示具体数值），tag 用 `AI 世界事件` 徽标，与规则事实/AI 演绎区分。
   - 右侧栏增加“世界事件引擎”小区块：开关状态、gauge 进度条、当前事件链、最近事件类型；右侧路线输入保留。
   - 日志中展示事件链延续/结束提示（规则事实 + AI 演绎分离）。
   - 顶部栏“等待：AI 拟奇遇中…”保持不变，确保慢模型下不重入。
3. `scripts/verify-all.ts` 更新 + 新增：
   - 保留 69 项旧断言（必要时改用 V1 兼容样本或 V2 字段）；
   - 新增 mock LLM 模式下 20 步托管：旧固定奇遇 0 次、LLM 事件触发并暂停、拍板结算、事件链延续、失败回退固定池、gauge/cooldown 不每步调用、非法 V2 拒收、临时原型 NPC 只出现在事件不进入固定 NPC；
   - 测试后清理临时 DB，不改正式 `data/xiuxian.db`。
4. `scripts/live-smoke.ts` 可扩展：
   - 默认仍不传 `--run` 零网络；
   - `--run` 时把 5 次提案测试改成 V2 提案（仍走现有 `requestFreeProposal` 或新 engine），统计各 `event_type` 分布/JSON 成功率/拒收原因/耗时；不改硬上限 12、不改脱敏规则。
5. 文档更新：
   - `docs/architecture-and-anti-hallucination.md` 增加新事件引擎、V2 协议、效果白名单、旧固定池降级说明；
   - `docs/extraction-manifest.md` 增加新文件/变更文件/新 env；
   - `README.md` 更新玩法说明（不再是固定剧情，改为大框架+LLM 随机事件）、新增 env 说明与验证命令。

---

## 5. 关键文件改动清单（Codex 直接照表施工）

### 5.1 新增文件

| 文件 | 内容 |
|---|---|
| `server/src/game/llm-world-engine.ts` | 事件 gauge/冷却、状态持久化、组装 V2 快照、请求/校验/挂起、调用 `resolveFreeEncounter`、旧池兜底、状态查询 |
| `server/src/domain/data/event-archetypes.ts` | 固定事件原型 NPC 闭集 + 名字池/角色标签（Phase 2） |
| `server/src/domain/world-event.ts`（可选） | 纯函数：事件类型/效果枚举校验、事件链状态机、效果应用计划（domain 无 IO） |
| `server/src/db/repositories/llm-world-state-repo.ts` | `llm_world_state` 表读写（事务内使用） |
| `docs/codex-task-llm-random-world-engine.md`（本文件） | 已存在，实施后更新完成状态/偏差 |

### 5.2 修改现有文件

| 文件 | 改动 |
|---|---|
| `server/src/shared/config.ts`、`.env.example` | 新 env（§1.1）默认值与注释；不写入真实 Key |
| `server/src/game/host-runner.ts` | 接事件槽、移除 20% 老触发为主、保留断点/互斥/等待文本；fallback 旧池 |
| `server/src/domain/encounter.ts` | `maybeTriggerEncounter` 按 `LLM_WORLD_ENGINE_ENABLED` 抑制旧自动触发；提供兜底允许标记/路径；不改旧池内容与公式 |
| `server/src/domain/{chapter-story,encounter,...}.ts` | 按 `LEGACY_STORY_TEXT_ENABLED` 静默旧剧情文本注入（只改注入入口，不删数据） |
| `server/src/game/free-encounter.ts` | V1 兼容 + V2 `inspectFreeEncounterProposal`、新效果结算、链状态、临时原型 NPC、幂等键用 event_id |
| `server/src/game/ai-provider.ts` | 更新 `SYSTEM_FREE_ENCOUNTER` / `SYSTEM_FREE_ENCOUNTER_RESULT` 提示词；`STRUCTURED_KINDS` 已有 kind 无需新增（若新增 kind 同步全部注册点） |
| `server/src/domain/ai-view.ts` | FreeEncounterView 只在必要时扩展（通常 ruleText 已承载 V2 JSON，无需新 view kind；若加字段同步类型） |
| `server/src/game/ai-slots.ts`、`ai-gateway.ts`、`ai-budget.ts` | 复用既有 `free_encounter_proposal/result`；若改名/新增 kind，必须同步 `AI_KINDS`、`AI_FALLBACKS`、`AI_CALL_LIMITS`、`JUDGE_KINDS/NARRATIVE_KINDS/STRUCTURED_RESULT_KINDS`、`STRUCTURED_KINDS`、`systemFor()`、`ai-view.ts#kindOfView` |
| `server/src/routes/extensions.ts`、`routes/host.ts` | `/host/status` 返回 `worldEngine`；free-encounter 接口适配 V2（保持旧接口路径不变） |
| `server/src/db/schema.sql`、`db/driver.ts` | 新表 `llm_world_state` + `REQUIRED_TABLES/REQUIRED_COLUMNS` 迁移登记（参考现有 `free_encounters`/`pending_rewards`） |
| `web/src/main.ts`、`web/src/style.css` | V2 决策卡、世界引擎状态块、事件类型/链展示、等待态保持 |
| `scripts/verify-all.ts`、`scripts/live-smoke.ts` | 新增 V2 与事件引擎 mock 验收；可更新 live-smoke 输出 V2 分布 |
| `docs/architecture-and-anti-hallucination.md`、`docs/extraction-manifest.md`、`README.md` | 同步机制、新 env、验收数 |

### 5.3 新表建议

```sql
CREATE TABLE IF NOT EXISTS llm_world_state (
  player_id       TEXT PRIMARY KEY,
  event_gauge     INTEGER NOT NULL DEFAULT 0,
  cooldown_steps  INTEGER NOT NULL DEFAULT 0,
  recent_titles_json TEXT,       -- JSON string[] 最近 10 条，防重复标题
  recent_types_json  TEXT,       -- JSON string[] 最近 10 次 event_type，供 Prompt 避重与权重
  active_chain_json  TEXT,       -- JSON | null，多步事件链
  last_event_tick    INTEGER NOT NULL DEFAULT 0,
  updated_tick       INTEGER NOT NULL DEFAULT 0
);
```

- 在 `db/driver.ts` 的 `REQUIRED_TABLES` / `REQUIRED_COLUMNS` 中登记，保证旧库升级兼容（只加表，不改旧列）。
- `free_encounters` 继续作为当前待决/已决事件载体，V2 body 存入其 `body`/`result_json`；`status` 沿用 pending/resolved/discarded。
- 奖励幂等键统一含服务端生成的 `event_id`：`world_event:<event_id>:<choice_id>:<effect_index>:<type>`。

### 5.4 若决定新增 AI kind 的完整登记点（不推荐，除非必要）

如果一定要把 V2 拆成新 kind（如 `free_world_event_proposal`），必须同时改以下全部位置，否则会出现 `kind_not_allowed` / `view_kind_mismatch` / 无预算 / 拒绝切换错误：

1. `server/src/game/ai-gateway.ts`：`AI_KINDS`、`AI_KIND_LABELS`（如有）、`AI_FALLBACKS`、`background` 判断。
2. `server/src/game/ai-slots.ts`：`JUDGE_KINDS`/`NARRATIVE_KINDS`/`STRUCTURED_RESULT_KINDS`。
3. `server/src/game/ai-budget.ts`：`AI_CALL_LIMITS`（或复用现有 kind 限额）。
4. `server/src/domain/ai-view.ts`：新增 `AgentView` 成员 + `kindOfView` 返回分支。
5. `server/src/game/ai-provider.ts`：`STRUCTURED_KINDS`、`systemFor()` 分支、`SYSTEM_*` 常量。
6. `server/src/routes/extensions.ts`（仅状态展示）与 `scripts/verify-all.ts`/`live-smoke.ts` 的 kind 白名单/断言。
7. **更推荐**：继续用 `free_encounter_proposal/result`，仅升级 payload 到 V2，避免上述 6 处漂移。

---

## 6. 旧内容处理基调（防止误删/误激活）

- **保留**：`domain/world-data.ts` 地点/物品/灵根/出身、战斗/动作/商店/炼制/强化/任务/关系/记忆/认知传播/世界时钟全部规则；`domain/data/encounters*.ts` 旧奇遇表保留作为兜底；旧文件不物理删除。
- **默认停用/降频（受环境变量开关控制）**：旧 `explore/search` 自动奇遇、旧章节固定主线文本、旧硬编码任务引导/剧情 offer 在 LLM 世界模式下不再主动抢占日志与决策坞。
- **不激活**：Phase 2 休眠属性字段（`PlayerFlags.dormant`）、旧 3 章以后隐藏系统、旧 68 NPC 固定剧本剧情不要趁机启用。
- **不要动**：`weak`/`goldenWeak` 等旧战斗规则、`store.gainCult/addItem/removeItem` 事务语义、`Player` 读档白名单约束；新状态/新物品必须用注册表与白名单。

---

## 7. 验收与测试

### 必须运行的命令

```powershell
cd D:\xiuxian-auto-mud\server; npx tsc --noEmit
cd D:\xiuxian-auto-mud\web;   npx tsc --noEmit; npm run build
cd D:\xiuxian-auto-mud; node --experimental-strip-types --experimental-sqlite --disable-warning=ExperimentalWarning scripts/verify-all.ts
```

- 不传真实 Key 给测试；`verify-all.ts` 使用独立临时 SQLite + mock LLM，不污染正式库；不得打印/写入 Key。
- 不自动运行 `live-smoke.ts --run` 烧真实 Token；如需要验证脚本，只能用本机 mock（参考之前的临时 mock 做法，测试后删除临时文件）。
- 确认 `D:\weixin-mud` 的 `git status --porcelain` 与 `server/src` 内容哈希前后不变（verify-all 已内置该检查）。

### 新验收断言（建议至少覆盖）

1. **事件槽驱动**：AI 开启 + `LLM_WORLD_ENGINE_ENABLED=1`，mock 正常 V2 提案时，连续 20 步内旧固定奇遇为 0；至少触发一次 V2 事件并暂停；拍板结算落库；继续推进。
2. **不每步调模型**：检查 mock 请求次数远小于 step 数（gauge/cooldown 生效），例如 20 步内调用 1~4 次（按阈值/冷却）。
3. **旧池兜底**：mock 返回非法 JSON 或超时，事件回退到旧固定池/普通规则，不阻断托管；记录 `fallbackToFixedPool`/错误原因。
4. **V2 严格校验**：未注册 `event_type`/`effect.type`/`target`/`archetype_id`/非法 `status_add`/超字数/含阿拉伯数字/未在场 NPC/错误位置 → Validator 拒收且有具体 reason。
5. **多步链**：选择 `start_chain` 后写 `active_chain`，下一次快照包含链信息；链到期或 step 上限自动清理。
6. **效果边界**：`item_roll` 满包进待领不静默吞物；`trigger_battle` 进入战斗断点不自动打完；`relation_delta` 限幅；重复提交同一 `event_id/choice_id` 幂等不双倍奖励。
7. **防幻觉不回退**：`guardPolishedTextReason` 对修辞仍放行、对伪造资源/道具/击杀仍拦截；现有 69 项断言全部保留并通过。
8. **旧内容静默**：`LEGACY_STORY_TEXT_ENABLED=0` 时事件流/日志不含旧 21 条固定奇遇标题、不含旧章节固定剧情引导文本；`LEGACY_STORY_TEXT_ENABLED=1` 时旧行为可恢复（对比测试）。
9. **UI/API**：`/api/host/status` 返回 `worldEngine`，包含 `gauge/threshold/cooldown/activeChain/recentEventTypes`；前端构建通过且决策坞可展示 V2 字段。

### 完成后输出（给用户/下一轮）

- 修改/新增文件清单与关键设计差异；
- 新 env 示例与默认值；
- 验收结果（旧 69 项 + 新增项数量、tsc/build 结果）；
- 尚未做/需人工确认的点（例如是否要临时原型 NPC 持久化、是否需要云端世界事件池、旧剧情是否还要保留入口）；
- 独立 git commit hash。

---

## 8. 推荐默认决策（Codex 若遇到歧义按此执行，不要停下来问）

1. **事件 kind**：复用 `free_encounter_proposal` / `free_encounter_result`，payload 升 V2；保留 V1 Validator 兼容。
2. **默认模式**：`AI_ENABLED=1` 且 `LLM_WORLD_ENGINE_ENABLED` 未设时自动启用 LLM 世界事件；`AI_ENABLED=0` 自动走旧固定池，保证无 Key 仍可玩。
3. **事件频率**：默认阈值 4、冷却 2 步；每次进入新地点给额外 gauge；不要在普通赶路的每一步调用模型。
4. **旧内容**：不删文件、不改核心公式；LLM 模式下旧 21 条只做兜底，旧章节主线文本静默；保留 `LEGACY_STORY_TEXT_ENABLED=1` 可切回。
5. **临时 NPC**：Phase 2 用注册原型 id + 服务端候选名；不写入持久 `world_npcs`，不参与旧 NPC 记忆/传播模块。
6. **数值边界**：效果幅度继续使用 `small/medium/large`，由规则层按境界/区域换算；禁止模型输出具体数值。
7. **安全**：任何新日志/报告/测试输出不打印 Key/Bearer；不改 `.env` 现有真实 Key；临时数据库测试后清理。

---

## 9. 给 Codex 的直接执行指令（可原样粘贴）

```text
请阅读并严格按照 D:\xiuxian-auto-mud\docs\codex-task-llm-random-world-engine.md 执行开发。

硬规则：
- D:\weixin-mud 全程只读，不得修改。
- 只在 D:\xiuxian-auto-mud 改动；不要改项目根 .env 里的真实 Key，不要删除/打印密钥。
- 不要删除保留的 941 个闭包文件；不要激活 Phase 2 休眠属性；不要重写战斗/动作/记忆核心公式。
- 按文档 Phase 1 → Phase 2 → Phase 3 顺序做，每个阶段完成后跑通验收并独立 git commit（不要攒到最后）。
- 以文档 §8 的默认决策为准，不要停下来问可自行决定的小问题。

第一阶段先交付：LLM 世界事件发动机主循环（gauge/cooldown 事件槽）、旧固定奇遇/剧本文本降级为兜底、V2 提案基础接入、mock 验收全绿。
完成后给我：改动文件清单、验收结果（tsc/build + verify-all 通过数）、commit hash、未完成项/需要我确认的配置点。
```
