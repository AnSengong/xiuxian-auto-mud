# 随机修仙世界事件引擎开发任务书

> **2026-12-22 · 阶段 1–2 主体已实现，待真模型试玩与 Phase 3 完整验收。** 基线 `f3a5514`。已接入托管机缘、5 类公开/在场世界机会、独立奇遇、完整 V2 多效果协议（`world-event-options.ts` / `world-event-settlement.ts`）、8 类临时原型 NPC（`event-archetypes.ts`）、3 步事件链与药铺打听（`world-inquiry.ts`）、旧池回退、故人首信与重逢记录、私人修仙纪。
>
> 当前实现见[架构与防幻觉说明](architecture-and-anti-hallucination.md)、[抽取清单](extraction-manifest.md)和 [README](../README.md)。§2 记录改造前基线，§3 至 §8 描述目标与验收，§9 留作本阶段执行记录。

---

## 0. 玩家体验目标

配套设计见[玩家的一生](player-life-design.md)。七项体验围绕成长、奇遇、人情、世局四条循环展开。首个试玩场景是选定志向、结识王掌柜、异地歇息、收到故人来信。重要选择和书信都能留在角色自己的修仙纪里。

程序维护修仙世界的事实和规则。托管到达事件槽时，服务端优先挑选玩家有机会接触的真实变化或未了线索。LLM 在给定地点、人物和后果范围内创作场景与选项。玩家拍板后，规则层结算并记录后果，下一次相遇可以接着这段经历发展。

没有合适的前因时，模型仍可根据当地环境生成独立奇遇。模型不可用或提案失败时才尝试旧池。关闭世界引擎后恢复旧模式。

最终体验应明显从“按原 MUD 剧本走”变成“**随机修仙人生**”：

- 同一地点不同时间去，事件不同；
- 相同事件类型可以反复触发但标题、场景、人物、选项、结果不同；
- 事件能形成多步链（奇遇种子 → 后续发展 → 了结/结仇/得线索）；
- 日常赶路、打坐、普通战斗依然是**零 Token 规则结算**，本引擎仅为事件提案和拍板后的结果演绎调用模型；
- 所有数值变动仍由规则层先结算并落库，LLM 只提案和演绎。

---

## 1. 硬约束（必须遵守）

1. `D:\weixin-mud` 严格只读，禁止修改、删除、新建或执行 Git 操作。§7 列出现有脚本的冲突及处理方式。
2. 所有修改只在 `D:\xiuxian-auto-mud`。按 §9 授权实施时，每个阶段独立验收和提交，完成后停下报告，等待检查。
3. 不要打印、写入、提交真实 `AI_API_KEY` / `Authorization`；不要读取或修改项目根 `.env` 中的真实 Key（当前 `.env` 已有用户配置，`.env` 已 `.gitignore`）。新增环境变量只写进 `.env.example` 和 `shared/config.ts`。
4. 不删除保留的 941 个闭包文件；不激活 Phase 2 休眠属性（寿元、丹毒、心魔侵蚀、神魂、道韵、业力、气息外泄、剩余六艺、speed/crit/armor_pen/stealth 等）。
5. 保留现有分层：规则层（程序 + SQLite）是唯一真相；LLM 只允许受限提案与文案演绎；不得让 LLM 直接改 `Player`/`WorldState`。
6. 不推倒不重写核心战斗、动作、NPC 记忆、存档事务；只做新增模块与必要的边界开关。
7. 保持 `scripts/verify-all.ts` 全绿（可更新测试覆盖新功能，但不能删掉原有 69 项防线断言）；`tsc --noEmit` 前后端通过，前端 Vite build 通过。

---

## 2. 改造前诊断（基线 f3a5514）

以下是当前代码的真实行为，改造前先读这些文件确认：

| 位置 | 现状 |
|---|---|
| `server/src/game/host-runner.ts#hostStepCore` | 先检查断点，再对 travel/explore 策略按默认 20% 尝试 AI 提案。失败后继续 `actionOf()`，若本步是移动就不会尝试固定池。 |
| `server/src/domain/encounter.ts#maybeTriggerEncounter` | 旧 `explore/search` 仍按原规则 20% 概率触发旧 `ENCOUNTERS` / `LATE_ENCOUNTERS` / `generatedEncounterCandidates`，直接写入 `p.flags.encounter`。 |
| `server/src/domain/data/encounters*.ts`、`domain/encounter.ts#noteEncounterStory`、`domain/chapter-story.ts` 等 | 旧 21 条固定奇遇、后期奇遇、固定主线/章节文本仍在自动注入。 |
| `server/src/game/free-encounter.ts` | 自由奇遇只是单次事件：7 种结果类型（`cult_gain/stones_gain/mp_cost/hp_damage/item_roll/rumor_add/retreat`）、无事件链、无世界状态变化、只能引用当前位置在场存活 NPC id；结果演绎只有一两句。 |
| `server/src/domain/ai-view.ts` | 只有 `FreeEncounterView{kind,ruleText,loc}` 和 `FreeEncounterResultView`；Prompt 快照缺少区域危险度、时间/天气、世界变量、可选事件类型倾向、模板/原型池等。 |
| `server/src/game/ai-provider.ts` | `SYSTEM_FREE_ENCOUNTER` / `SYSTEM_FREE_ENCOUNTER_RESULT` 是 V1 契约；`STRUCTURED_KINDS` 已含 `free_encounter_proposal`；`systemFor()` 已映射。 |
| `server/src/game/ai-slots.ts`、`ai-gateway.ts`、`ai-budget.ts` | `AI_KINDS`、`AI_FALLBACKS`、`AI_CALL_LIMITS`、`JUDGE_KINDS/NARRATIVE_KINDS/STRUCTURED_RESULT_KINDS` 已登记 `free_encounter_proposal/result`；三槽位已接。 |
| `server/src/routes/extensions.ts`、`server/src/routes/host.ts` | 已有 `GET /free-encounter`、`POST /free-encounter/roll`、`POST /free-encounter/resolve`、`POST /host/free-encounter/discard`，`/host/status` 返回 `pendingFree`。 |
| `web/src/main.ts#renderDock` | 已能显示 `pendingFree.title/narrative/choices`，但只能展示 V1 字段；缺事件类型、多效果、事件链、世界事件引擎状态。 |

当前真实模型已通：DMX + `deepseek-v4.1-flash-1017` 生成 V1 提案 2/2 成功，约 2.9 秒/次，JSON 2/2 成功；所以底座没问题，缺的是**事件发动机主循环 + 协议 V2 + 去旧剧情化**。

---

## 3. 目标架构

```text
世界规则、NPC 行动与玩家行为 → 已提交的 world_events 事实
           ↓
现有机会队列、社会场景、玩家已知线索
           ↓
托管检查断点 → 检查事件槽和冷却 → 筛选本玩家可见且仍有效的前因
           ↓
可继续的事件链 → 当地世界机会 → 自由奇遇（按顺序选一个来源）
           ↓
裁剪快照 → LLM 提案 → 协议校验与事实复核 → 挂起等待拍板
           ↓
玩家选择 → 规则检定 → 同一事务写入效果、事实、事件链与结算回执
           ↓
提交成功 → 可选结果演绎 → 后续事件槽读取新的可见事实
```

事件槽控制**何时打扰玩家**，世界机会决定**为什么此刻会遇到这件事**。机会的产生、排序、去重与过期清理都不调用模型。禁止每次世界时钟推进就为所有 NPC 请求提案。

### 分工原则

- **程序决定**：能不能发生、发生在哪个合法地点、涉及哪些合法 NPC/原型、效果类型与幅度、最终数值、物品入包/待领、战斗胜负、关系变化上限、状态到期、存档事务、幂等键、Token 预算。
- **LLM 决定**：这次事件的具体题材、标题、白描场景、冲突/线索、选项措辞、选项间的代价维度差异、失败/成功的文学演绎、多步事件链的“下一步线索方向”。

---

### 3.1 现有代码怎样接入

| 现有入口 | 用途与边界 |
| --- | --- |
| [runtime.ts](../server/src/game/runtime.ts) 的 `persistBatch / runQuestOpportunity` | 已有事实生成机会的路径。沿用原有开关和生命周期，事件槽只读已有结果，不再跑一轮世界模拟。 |
| [quest-opportunity.ts](../server/src/domain/quest-opportunity.ts) 的 `opportunitiesOf(world)` | 读取世界共享队列。机会只有来源、地点、重要性、时效等信息，不能直接当作玩家任务或奖励。 |
| [event-repo.ts](../server/src/db/repositories/event-repo.ts) 的 `visibleEventIdsAmong` | 按玩家和地点批量核对来源事件可见性。还需核对本人归属、在场条件与可披露内容。 |
| [quest-runner.ts](../server/src/game/quest-runner.ts)、[social-scene.ts](../server/src/domain/social-scene.ts) | 参考在场发布、已有委托和社会场景。静默固定引导时保留真实变化和已接受任务，避免同一件事同时弹两张卡。 |
| [propagation.ts](../server/src/domain/propagation.ts)、[situation.ts](../server/src/domain/situation.ts) | 沿用认知传播和区域局势规则。玩家听到的传闻、NPC 私下知道的事、已确认的事实分开处理。 |
| [world-incident/contracts.ts](../server/src/domain/world-incident/contracts.ts) | 借鉴阶段、到期与因果上限。共享世界事件沿用既有权威状态，个人线索链只记录玩家经历。 |

**实现差距。** 当前 `resolveFreeEncounter` 直接调用 `appendEventsWithIds`。写入一条日志不保证触发 `persistBatch` 中的观察、传播和机会检测。Phase 2 需要验证哪些效果能走现有规则入口。未接通的效果只承诺个人记录，不能宣称 NPC 已知情或世界已改变。

### 3.2 贯穿验收的玩法案例

假设官道安全下降，有一条玩家可见、未过期的地域变化记录。下表描述可测试的输入与后果，场景文案不进入固定池。

| 时点 | 玩家看见的内容 | 程序负责的事实 |
| --- | --- | --- |
| 首次经过官道 | 模型可以写路旁散落的药篓和求助的采药客，提供援手、查探、绕行等不同代价的选项。 | 快照只提供官道风险档和允许的采药客原型。没有证据时不得指认袭击者或声称药铺已断供。 |
| 选择援手 | 检定通过后留下回访线索，失败则只展示实际代价和规则允许的后果。 | 保存选择、结算事实 ID、线索有效期。临时人物只在这条链中保持身份。 |
| 回到镇里 | 若相关药师在场且有规则认可的知情记录，可生成回应。否则从玩家手里的线索继续查问，药师不能凭空认出恩人。 | 核对存活、位置、知情证据和链状态。没有证据时不增加好感。 |
| 绕行或过期 | 后续仍可听到已公开的局势变化，不能收到救人的谢礼。 | 不伪造帮助记录，不冻结世界，不自动替玩家结算。其他人是否介入由已提交的事实决定。 |

## 4. 实施阶段

| 阶段 | 本阶段完成的闭环 | 留给后续 |
| --- | --- | --- |
| Phase 1 | 事件槽、最小 V2、旧内容降级，接通一种公开世界机会和独立奇遇，加入志向、故人来信和修仙纪 | 多效果、原型与事件链 |
| Phase 2 | 五类机会、完整 V2、因果复核、选择后果和多步链 | 完整展示与跨模块回归 |
| Phase 3 | 决策坞、状态、来源与后续回顾、完整验收和文档 | 大规模 NPC 自主调度、宗门 AI、世界日报均不在本轮范围 |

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
  AI_ENABLED && (process.env.LLM_WORLD_ENGINE_ENABLED ?? '1') === '1';
export const LLM_WORLD_EVENT_GAUGE_THRESHOLD = Math.max(2, nonNegativeIntEnv('LLM_WORLD_EVENT_GAUGE_THRESHOLD', 4));
export const LLM_WORLD_EVENT_COOLDOWN_STEPS = nonNegativeIntEnv('LLM_WORLD_EVENT_COOLDOWN_STEPS', 2);
export const LEGACY_STORY_TEXT_ENABLED: boolean = process.env.LEGACY_STORY_TEXT_ENABLED === '1';
```

#### 1.2 旧固定奇遇降级

改 `server/src/domain/encounter.ts#maybeTriggerEncounter` 的自动触发逻辑：

- 当 `LLM_WORLD_ENGINE_ENABLED === true` 时，`explore/search` 不再自动触发旧 `ENCOUNTERS` / 晚期 / 生成池奇遇（直接返回 `null`），保证旧 `p.flags.encounter` 不会与 LLM 事件竞争。
- 保留固定池和 `chooseEncounter / settlePendingEncounter`。AI 总开关关闭时恢复旧规则。引擎开启但 Provider 不可用、预算耗尽、超时、非法 JSON 或提案被拒时，每个到期槽仅尝试一次显式兜底。
- 复用旧候选筛选和挂起逻辑，检查地点、境界、时辰、冷却与已见记录。无需再次抽 20% 概率，不重复执行 `explore`、扣体力、推进时间或发采集奖励。没有合法候选时记录普通规则反馈并继续托管。
- 领域层不做 IO。没有合适的世界机会属于正常情况，仍能请求当地自由奇遇。

#### 1.3 旧固定主线/剧本文本静默

当 `LEGACY_STORY_TEXT_ENABLED === false` 且 `LLM_WORLD_ENGINE_ENABLED === true` 时：

- 逐个检查 `domain/actions/explore.ts` 中的旧案文字、`chapter-story.ts`、`noteEncounterStory`、`encounterBrief`、旧委托和世界事件的固定台词。只关闭自动剧情注入，保留已挂起事件和兜底选择所需的说明。`LEGACY_STORY_TEXT_ENABLED=1` 只恢复文本，不重新打开与新引擎竞争的旧随机抽签。
- 保留必要的**规则状态/flag** 以免破坏旧 NPC/世界模拟与地图；只“沉默文本/自动 offer”，不删除旧文件、不改核心公式。
- 不要静默掉纯规则事实（移动、体力、伤害、商店、采集等普通反馈），玩家的日常日志仍然要有。

#### 1.4 新增 `server/src/game/llm-world-engine.ts`

职责：

- 管理每玩家的世界事件状态（持久化到新表，见 §5.3）。
- `tickEventGauge(playerId, actionType, movedToNewLoc?)`：托管每一步完成后按动作给 `event_gauge` 计分（建议：移动/探索/搜索 +2，到达新地点 +1，闭关/歇息 +1，普通战斗不额外）。
- `shouldTriggerWorldEvent(playerId)`：引擎已启用、达到阈值、冷却结束、无断点且无并发提案。命中后单独判断 `isAiEnabled()` 和预算，无法请求时走 §1.2。
- `requestWorldEvent(playerId)`：组装 V2 快照 → `requestAi({kind:'free_encounter_proposal', ...})` → Validator → 写入 `free_encounters(status='pending')`；返回 `{ok, proposal|error}`。
- `resolveWorldEvent(playerId, eventId, choiceId)`：可复用/扩展 `free-encounter.ts#resolveFreeEncounter`，规则先结算 + 事件链状态 + 结果演绎。
- `legacyFallback(playerId)`：LLM 失败/超限时回退旧固定奇遇池；不重复、不卡死。
- 提供只读状态 `worldEventStatus(playerId)` 给 `/api/host/status` 与 UI。

修改 `server/src/game/host-runner.ts`：

- 在 `hostStepCore` 中：先 `detectBreakpoint(p)` → 再 `shouldTriggerWorldEvent` → 命中则 `requestWorldEvent`（期间 `st.activity='ai_proposal'`，已有互斥锁与等待文本）→ 成功则挂起 `pause(st,'free_encounter')`；失败则 `legacyFallback` 后继续或暂停旧奇遇。
- 成功执行普通规则动作后 `tickEventGauge` 并持久化；不再用 `Math.random() < aiEncounterChance` 的 20% 老逻辑作为主触发（`aiEncounterChance` 可保留用于兼容旧配置/测试，但 `LLM_WORLD_ENGINE_ENABLED=true` 时以 gauge 为准）。
- 断点仍包括 `free_encounter / encounter / battle / npc_offer / quest_offer / pending_reward / circuit_breaker`。
- 每步执行完仍重新 `loadPlayerById`，不缓存旧 Player。

#### 1.5 第一阶段的最小实现

1. **频率**。复用 `nonNegativeIntEnv` 以支持显式零冷却。成功且实际执行的普通动作才计分。移动前先保存原地点。命中槽后清零并设置冷却，接下来的 N 个成功动作仅递减冷却，不叠加分数。等待、拍板、放弃、失败动作和断点不计分。失败兜底同样消耗该槽，不在下一步立即重试。
2. **来源**。先只接 §2.6 中对本人可见、与当前地点匹配的公开 `world_threshold`。没有可安全披露的信号就用 `ambient`，无需开启额外的世界功能。正式存档没有合适信号时也必须可玩。
3. **协议**。使用 §2.1 的 V2 外形、十类事件和严格字段校验。每项仅接受一个现有 `FREE_OUTCOMES` 效果，只允许在场存活的真实 NPC，不接受 `chain_next`。按实际能力裁剪提示词。V1 兼容旧存档、旧接口样本和回归测试。
4. **并发**。手动 roll 与托管共用每玩家互斥。请求前生成服务端 `event_id`，返回后重读玩家、来源和断点，已失效则丢弃响应。已有待决卡不得被覆盖。V2 选择和放弃从本阶段起携带 `event_id`，同步修改客户端最小字段和按钮绑定，完整视觉改造留给 Phase 3。
5. **模型预算**。当前 V1 提案上限为 500 输出 Token。用完整样本核对 V2 截断风险。若需放宽，仅调整提案专用预算，并同步检查 `ai-gateway.ts` 与 `ai-provider.ts` 的限制。现有 1200 档专用于 `npc_life_ai_arc`，不能直接套用。

6. **角色经历**。`PATCH /api/host/config` 保存志向，`worldEngine` 返回进度与私人修仙纪。手动和托管共用真实交情与异地校验。首封信由规则生成，未拆不传正文，玩家拆信后可回看。详见[首封信验收](player-life-design.md)。

**本阶段验收**。执行 §7 的原有回归与 Phase 1 用例。至少覆盖公开机会和无机会两种来源、20 步频率、拍板续跑、超时兜底、慢请求和存档重载。暂不要求完整事件链或原型 NPC。

---

### Phase 2：自由事件协议 V2（多类型、多效果、多步事件链）

**目标**：把当前 `free_encounter_proposal` 从 7 种小结果升级为可支撑“随机修仙人生”的受限协议；**保留 V1 兼容**让现有 verify 测试继续过。

#### 2.1 V2 提案示例与字段约束（在 `game/free-encounter.ts` 中严格校验）

> 继续复用现有 AI kind：`free_encounter_proposal`（judge 槽，结构化）与 `free_encounter_result`（narrative 槽，文本），不新增 AI_KINDS 也可；若要新增 kind 必须同步更新 §5.4 全部注册点。推荐复用，减少改动面。
> `schema_version: 2` 进入 V2，缺省版本进入 V1，显式未知版本拒收。正式引擎只接收 V2 新提案。以下是完整 V2 模型响应示例，展示 §3.2 的第一次相遇。服务端将来源信息与 `event_id` 另行绑定，模型不得填写。

```json
{
  "schema_version": 2,
  "title": "官道旁的药篓",
  "event_type": "social",
  "narrative": "雨刚住，官道边的车辙里还积着黄水。路旁倒扣着药篓，几根断藤缠在篓底。采药客靠着树根坐着，右手按住小腿，指缝里渗出血来。见你走近，他先往林子里望了望，才伸手去够滚进泥里的拐杖。林间传来枝叶擦动的响声。他把嗓子压得很低，央你扶他到路边的石头上。远处传来马铃声，又很快停了。",
  "tone": "tense",
  "involved_npcs": [
    { "kind": "archetype", "archetype_id": "herb_gatherer", "role": "source" }
  ],
  "involved_location_id": "guandao",
  "choices": [
    {
      "id": "A", "label": "渡气替他止血", "intent_tag": "help",
      "risk_level": "medium", "cost_hint": "消耗灵力，未必救得下他",
      "check_req": { "attr": "resolve", "dc": 12 },
      "effects": [
        { "type": "mp_cost", "magnitude": "small" },
        { "type": "start_chain", "magnitude": "small" }
      ],
      "chain_next": { "chain_title": "药篓的来处", "hint": "回镇打听采药客的来历", "ttl_ticks": 60 }
    },
    {
      "id": "B", "label": "沿路绕开", "intent_tag": "avoid",
      "risk_level": "low", "cost_hint": "错过查问的机会", "check_req": null,
      "effects": [{ "type": "retreat", "magnitude": "small" }]
    }
  ]
}
```

**字段约定**。以上对象各层只接受所示键，另允许真实人物 `{ "kind": "npc", "id": "在场合法 ID", "role": "witness" }`、原型可选 `name`、有目标效果的 `target`、可选旧 `category`。`chain_next` 仅随 `start_chain` 出现，`ttl_ticks` 为 30 至 200 的整数，缺省 60。链标题最多 30 字，提示最多 40 字，沿用正文审核。`check_req` 为空或由快照可选属性和整数难度 5 至 25 组成。

| 字段 | 合法值 |
| --- | --- |
| `event_type` | `ambush / discovery / social / trade / trial / hazard / mystery / bounty / omen / chance` |
| `tone` | `cold / eerie / warm / tense / strange / grand` |
| `role` | `witness / target / companion / rival / source` |
| `intent_tag` | `observe / gather / talk / avoid / risk / rest / trade / help / threaten / track / bargain` |
| `risk_level` 与 `magnitude` | 风险 `low / medium / high`，幅度 `small / medium / large` |

**严格约束**：
- `title`/`label`/`narrative`/`cost_hint` 不得含阿拉伯数字或中文资源数量词（同 `guardPolishedText` 口径；由 `inspectFreeEncounterProposal` 检查）；`title` 最多 40 字，`label` 最多 24 字，`cost_hint` 最多 40 字，`narrative` 长度 100..220。
- `involved_npcs` 中 `npc.id` 必须属于当前**在场存活** NPC（`aliveNpcIds`）；`archetype_id` 必须属于新增注册表 `EVENT_ARCHETYPES`；最多 4 个。
- `involved_location_id === current loc`，且 `loc in LOCATIONS`。
- `choices` 2~4 个，`id` 不重复（A-D）；每项 `effects` 1~3 个，类型必须来自新效果表；`target` 必须对应类型白名单；`status_add` 只能指向 `ALLOWED_EVENT_STATUS_IDS`（建议先限定 `暗伤/虚弱/调息/禁制/灵气追踪`），禁止任意新状态 id；`trigger_battle` target 只能取按地点/境界筛选后的 `BEASTS` key；`start_chain` 必须带 `chain_next`。
- 禁止模型生成新的属性名、物品名、NPC 名（除头像池/原型名池由服务端给的候选名）；schema 采用**严格 key 集合**，未知键拒收并返回明确拒绝原因。
- 结果由规则层决定；模型不得填最终成功/失败、伤害数、灵石数、物品实例 ID、是否入包。

#### 2.2 新效果结算（在 `resolveFreeEncounter` 扩展）

保留 `check(attr, dc, seed)` 五档检定与“先规则结算、后 AI 演绎”的顺序。效果映射：

| effect.type | 规则结算（全部走现有服务/helper，带上限） |
|---|---|
| `cult_gain` | `RewardService.grantReward` / `store.gainCult`，按 magnitude × 境界系数，使用 §5.3 的逐效果幂等键 |
| `stones_gain` | `RewardService` 发灵石，幂等键同上 |
| `mp_cost` | `p.mp = clamp(p.mp - cost, 0, max)` |
| `hp_damage` | 扣 3%/6%/10% hpMax，血量最低保留 1，不直接致死（或按风险级另行定义，但不能绕过死亡结算） |
| `item_roll` | 从区域/境界过滤后的注册物品池抽；走 `RewardService.addToBag`，满包进 `pending_rewards`，不静默吞物 |
| `status_add` | `domain/status.ts#addStatus`，使用 `ALLOWED_EVENT_STATUS_IDS` 与有界 `mods`，到期 `expireTick = world.tick + ttl` |
| `relation_delta` | 仅对 `involved_npcs` 中真实 NPC id 生效，经 `relations.ts` 单步限幅 `-10..+10`；临时原型 NPC 仅保留链内身份 |
| `rumor_add` | 仅对可公开的已结算事实生成规则传闻，按既有范围投递，禁止将私事直接广播给全世界 |
| `clue_add` | 写入有来源和期限的个人线索，经可见性过滤后进入后续快照 |
| `trigger_battle` | 从注册 `BEASTS` 按当前区域/境界筛选，转 `runAction`/现有战斗入口（保持战斗断点与逃跑逻辑，不自动替玩家打完） |
| `start_chain` | 写入 `active_chain`（带 `chain_title/hint/ttl`），下次事件槽把 active_chain 注入 Prompt 并优先延续；到期清理 |
| `retreat` | 无持久效果 |

效果组合先整体校验，`retreat` 必须独占选项。一次选项最多触发一场战斗或启动一条链。消耗与伤害由程序限定总量，不能叠加多次越过单步上限。检定失败仍按规则支付已声明的尝试成本，不发成功奖励、不开成功分支。若选项依赖战斗胜负，等实际战斗结束后再判断，禁止提案预结算胜利。

结算后统一产出**规则事实文本**并写 `world_events`（与现有 `resolveFreeEncounter` 一致）；`free_encounter_result` 只接收事实文本，过 `presenter.guardPolishedTextReason`，失败回退规则原文。

#### 2.3 多步事件链

- 每位玩家最多保留一条活动链。下例是服务端保存的结构，`last_fact_id` 引用已提交的 `world_events.id`，`last_event_id` 对应服务端生成的提案 ID。

```json
{
  "chain_id": "ch_example", "step": 1, "title": "药篓的来处",
  "hint": "回镇打听采药客的来历", "expire_tick": 4321,
  "last_event_id": "evt_example", "last_fact_id": 917,
  "last_choice_id": "A", "archetype_id": "herb_gatherer"
}
```

- `start_chain` 检定通过才建链或延续。每次续接需新的提案与玩家选择，沿用 `chain_id`，以本次真实结果更新线索。仅 `clue_add` 时记录个人线索，不自动创建或推进链。
- 当前地点不适合续接时保留链，可生成其他事件，禁止另一条链覆盖。达到第三步、玩家明确了结或 `world.tick >= expire_tick` 时收束，保留事实记录。过期不发奖。无有效链时不得靠模型文字复活旧链。
- 已落库的个人经历可以在原机会过期后保留。是否能再次遇见某人、是否仍有冲突，按当前世界复核。涉及已结束冲突的提案只能回顾已知后果。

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

下面是 §3.2 首次相遇的裁剪快照示例。各白名单按本次可用范围缩小，空池对应的效果不可选。世界档位、地点、时辰与 NPC 名单必须在请求时从规则读取。

```json
{
  "schema_version": 2,
  "player": { "realm_name": "炼气一层", "loc": "guandao", "location_name": "南去官道", "location_tags": ["野"], "danger_band": "medium", "time": { "day": 3, "hour": 7, "phase": "午后" }, "recent_statuses": [], "recent_event_titles": [] },
  "world": { "route_safety_band": "不安", "recent_rumors": [] },
  "source": { "mode": "opportunity", "kind": "world_threshold", "summary": "近日官道通行风险上升。" },
  "present_npcs": [],
  "available_archetypes": ["herb_gatherer", "wandering_cultivator"],
  "name_candidates": [],
  "allowed_event_types": ["discovery", "social", "hazard"],
  "allowed_effects": ["mp_cost", "clue_add", "start_chain", "retreat"],
  "allowed_check_attrs": ["insight", "resolve", "sense", "luck", "constitution"],
  "allowed_status_ids": [],
  "items_by_tag": {},
  "beasts_by_region": [],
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

- `source.mode` 取 `chain / opportunity / ambient`。独立奇遇没有前因，省略 `kind / summary`。续链只给已知标题、步数、提示和上一步公开给本人的结果。区域数据可含 `qingyun_spirit_band` 等可见档位。`present_npcs` 仅含在场存活角色的 ID、姓名、可见身份和本人关系档。禁止将 `soul_strength` 占位值加入 V2。
- **不要**把全量 `Player`、背包全量实例、未公开敌人 HP/底牌、其他 NPC 记忆、隐藏 Fate 原始数值未裁剪地塞进去；遵循现有 `domain/ai-view.ts` 视图原则。
- 提示词（`game/ai-provider.ts#SYSTEM_FREE_ENCOUNTER`）改为 V2 说明：明确 `schema_version:2`、`event_type` 枚举、`involved_npcs` 规则、`effects`/`target` 白名单、`chain_next` 用法、不同事件类型与代价维度必须拉开、禁数字/现代术语/鸡汤排比、只输出 JSON 对象。
- `SYSTEM_FREE_ENCOUNTER_RESULT` 保持事实续写，禁止新增数字、人物、地点、物品、状态与强动作。

#### 2.6 世界机会的筛选与复核

引擎只读 `opportunitiesOf(world)`。它返回共享队列的快照，不保证每条仍有效或对当前玩家可见。不得为了生成奇遇而删除共享机会、刷新其期限、发布委托或开启原本关闭的模拟功能。

| 现有机会类型 | 允许使用的事实 | 应拒绝的推断 |
| --- | --- | --- |
| `world_threshold` | 本地公开变化和当前仍成立的风险、灵气等档位 | 从道路不安全推断具体凶手 |
| `faction_changed` | 已公开且与当地有关的势力变化 | 暴露未公开的外交计划或隐藏数值 |
| `knowledge_changed` | 持有知识的 NPC 在场、存活且已获准向玩家披露的内容 | 把 NPC 私有记忆当成玩家常识 |
| `relation_band` | 来源事件确属本人、对应 NPC 在场且关系档可见 | 引用另一名玩家的恩怨 |
| `incident` | 用 `startEventId` 与当前仍在进行的实例相互核对，只提供公开进展 | 重开已经解决的冲突，或提前宣布结局 |

**每次只选一个来源。**

1. 先检查本人是否有未过期且条件满足的链。无法续接时保留有效线索，再筛选世界机会。
2. 服务层按当前玩家 ID 和地点调用 `visibleEventIdsAmong`。必须能追溯真实的 `relatedEventId`，且 `world.tick < expiresAt`。有地点的机会须匹配当前位置，无地点的机会须有本人关系或当地关联的证据。隐私、归属或披露权限无法证实时跳过。禁止直接拼接历史日志、原始记忆、内部键和未裁剪的 `relatedFact`。
3. 排除同源待决卡、在办委托和本人近期已展示的相同来源。用 `key + relatedEventId` 识别一次机会，同一来源事件的多条信号只取一条。仅在成功挂起时记入玩家自己的去重记录，保留至该机会到期。玩家放弃也不立即重抽，不影响他人。
4. 合法候选按 `importance` 降序、`createdAt` 升序、`key` 升序选取。程序把选中的事实转成短摘要，未选中候选不进入 Prompt。空队列或全部被过滤时直接生成独立奇遇，不能虚构前史或多调用一次模型。
5. 模型返回时、玩家提交时复核事件 ID、位置、来源有效性、NPC 与冲突状态。已过期或不再成立的提案标记失效，给出简短规则说明，释放该断点，不发奖、不扣费、不自动替玩家选择。旧请求不得改变新卡的状态。事实在等待期间变化时无需再抽旧池。

#### 2.7 后果如何进入世界

- **先绑定再等待。** 服务端在待决记录中分开保存 V2 提案和内部来源。`event_id` 是玩家操作的标识，`relatedEventId` 是前因，`factEventId` 是本次结算事实。三者分开使用。来源由程序指定，拒绝模型或前端改写。
- **同一事务结算。** 以玩家、事件 ID 和 `pending` 状态为条件更新。效果、待领、个人线索、事实和回执任一写入失败，数据库与内存状态均须回滚。事务内禁止等待模型或嵌套启动另一个独立结算事务。
- **按证据传播。** 个人线索只归本人。涉及真实 NPC 的可观察行为走现有观察、认知和传播入口，只有确实观察到或经传播获知的 NPC 才能引用。涉及区域变化必须通过现有规则，模型不能写世界变量。若某类传播还没有合法入口，保留个人事实并跳过传播。
- **下一次再呈现。** 新变化至早在下一次符合条件的事件槽中成为候选。禁止结算时立即再请求提案、用演绎文本触发新事件或反复消费同一事实。结果演绎回写需同时匹配玩家、原 `event_id` 和已结算状态，迟到响应不得覆盖新提案。

**Phase 2 验收**：
- V1 旧测试样本仍通过 Validator（兼容）；V2 样本全字段校验通过。
- 构造 10 种 `event_type` 的 mock 样本各跑通一次；非法 target / 未注册状态 / 未注册 archetype / 非法 effect / 超字数 / 含数字 全部被拒并给出具体 error。
- `start_chain` 结算后下一次事件快照包含 `active_chain`；链 TTL 到期自动清理。
- `trigger_battle` 触发真实战斗断点，不自动结算；`item_roll` 满包进待领；`relation_delta` 限幅生效。
- 重复提交同一 `event_id/choice_id` 幂等，不双倍发奖。

---

### Phase 3：事件 UI、世界事件状态展示与真实模型体验打磨

1. `/api/host/status` 增加 `worldEngine` 字段：
   ```json
   {
     "enabled": true,
     "gauge": 0,
     "gaugeThreshold": 4,
     "cooldownSteps": 2,
     "activeChain": { "title": "药篓的来处", "step": 1, "expireTick": 4321 },
     "recentEventTypes": ["discovery", "social"],
     "pendingSource": { "mode": "chain", "summary": "你曾在官道救助采药客。" },
     "legacyFallbackAvailable": true
   }
   ```
2. 前端 `web/src/main.ts`：
   - 决策坞渲染 V2 奇遇：显示 `event_type` 中文标签、场景、涉及 NPC/原型名、选项风险/代价/检定提示/可能效果类型（不显示具体数值），tag 用 `AI 世界事件` 徽标，与规则事实/AI 演绎区分。
   - 右侧栏增加“世界事件引擎”小区块：开关状态、gauge 进度条、当前事件链、最近事件类型；右侧路线输入保留。
   - 决策坞按来源显示「旧事后续」「当地变故」「偶然相遇」。有可见前因时用一句话交代缘由。无待决卡时 `pendingSource` 为 `null`。只返回裁剪后的展示字段，内部来源键、原始事实 ID 和秘密不得透出到任一查询或操作响应。
   - 日志分开展示规则事实和 AI 演绎，标出线索取得、延续、到期和了结。演绎失败时保留事实原文。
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

### 5.1 新增模块与任务书

| 文件 | 内容 |
|---|---|
| `server/src/game/llm-world-engine.ts` | 事件槽、冷却、来源筛选与复核、旧池兜底、状态查询。提案与结算由 `free-encounter.ts` 执行 |
| `server/src/game/personal-letter.ts` | 依据真实交情、所在地和志向投递首封信 |
| `scripts/verify-world-engine.ts` | 新引擎独立进程回归，由 `verify-all.ts` 汇总 |
| `server/src/domain/data/event-archetypes.ts` | 固定事件原型 NPC 闭集 + 名字池/角色标签（Phase 2） |
| `server/src/domain/world-event.ts`（可选） | 纯函数负责机会筛选、类型与效果校验、事件链状态机、效果应用计划。可见性查询放在服务层。 |
| `server/src/db/repositories/llm-world-state-repo.ts` | `llm_world_state` 和 `player_chronicle` 表读写、按本人拆信 |
| `docs/codex-task-llm-random-world-engine.md`（本文件） | 已存在，实施后更新完成状态/偏差 |

### 5.2 修改现有文件

| 文件 | 改动 |
|---|---|
| `server/src/shared/config.ts`、`.env.example` | 新 env（§1.1）默认值与注释；不写入真实 Key |
| `server/src/game/host-runner.ts` | 接事件槽、移除 20% 老触发为主、保留断点/互斥/等待文本；fallback 旧池 |
| `server/src/domain/encounter.ts` | `maybeTriggerEncounter` 按 `LLM_WORLD_ENGINE_ENABLED` 抑制旧自动触发；提供兜底允许标记/路径；不改旧池内容与公式 |
| `server/src/domain/actions/explore.ts`、`domain/chapter-story.ts`、`game/quest-runner.ts` | 按 `LEGACY_STORY_TEXT_ENABLED` 静默旧剧情文本注入（只改注入入口，不删数据） |
| `server/src/game/runtime.ts`、`db/repositories/event-repo.ts` | 优先复用可见性查询与现有事实提交流程。仅在需要接通规则后果时增补边界，保持事务和内存回滚语义。 |
| `server/src/game/free-encounter.ts` | V1 兼容 + V2 `inspectFreeEncounterProposal`、新效果结算、链状态、临时原型 NPC、幂等键用 event_id |
| `server/src/game/ai-provider.ts` | 更新 `SYSTEM_FREE_ENCOUNTER` / `SYSTEM_FREE_ENCOUNTER_RESULT` 提示词；`STRUCTURED_KINDS` 已有 kind 无需新增（若新增 kind 同步全部注册点） |
| `server/src/domain/ai-view.ts` | FreeEncounterView 只在必要时扩展（通常 ruleText 已承载 V2 JSON，无需新 view kind；若加字段同步类型） |
| `server/src/game/ai-slots.ts`、`ai-gateway.ts`、`ai-budget.ts` | 复用既有 `free_encounter_proposal/result`；若改名/新增 kind，必须同步 `AI_KINDS`、`AI_FALLBACKS`、`AI_CALL_LIMITS`、`JUDGE_KINDS/NARRATIVE_KINDS/STRUCTURED_RESULT_KINDS`、`STRUCTURED_KINDS`、`systemFor()`、`ai-view.ts#kindOfView` |
| `server/src/routes/extensions.ts`、`routes/host.ts` | `/host/status` 返回 `worldEngine`；free-encounter 接口适配 V2（保持旧接口路径不变） |
| `server/src/db/schema.sql`、`db/driver.ts` | 新表 `llm_world_state` + `REQUIRED_TABLES/REQUIRED_COLUMNS` 迁移登记（参考现有 `free_encounters`/`pending_rewards`） |
| `web/src/api/client.ts`、`web/src/main.ts`、`web/src/style.css` | V2 决策卡、世界引擎状态块、事件类型/链展示、等待态保持 |
| `scripts/verify-all.ts`、`scripts/live-smoke.ts` | 新增 V2 与事件引擎 mock 验收；可更新 live-smoke 输出 V2 分布 |
| `docs/architecture-and-anti-hallucination.md`、`docs/extraction-manifest.md`、`README.md` | 同步机制、新 env、验收数 |

### 5.3 后续阶段表结构草案

当前建表以 [schema.sql](../server/src/db/schema.sql) 为准。已建的 `llm_world_state` 还含 `aspiration`，选择与书信保存在 `player_chronicle`。下方是后续设计参考。升级旧库时保留志向、去重信息与书信，通过显式迁移补列。

```sql
CREATE TABLE IF NOT EXISTS llm_world_state (
  player_id       TEXT PRIMARY KEY,
  event_gauge     INTEGER NOT NULL DEFAULT 0,
  cooldown_steps  INTEGER NOT NULL DEFAULT 0,
  recent_titles_json TEXT,       -- JSON string[] 最近 10 条，防重复标题
  recent_types_json  TEXT,       -- JSON string[] 最近 10 次 event_type，供 Prompt 避重与权重
  active_chain_json  TEXT,       -- JSON | null，多步事件链
  seen_sources_json  TEXT,       -- 本人已展示的机会键、来源事件 ID 和到期刻
  clues_json         TEXT,       -- 本人可见的线索、结算事实 ID 和到期刻
  last_event_tick    INTEGER NOT NULL DEFAULT 0,
  updated_tick       INTEGER NOT NULL DEFAULT 0
);
```

- 在 `db/driver.ts` 的 `REQUIRED_TABLES` / `REQUIRED_COLUMNS` 中登记，保证旧库升级兼容（只加表，不改旧列）。
- `free_encounters` 继续作为当前待决/已决事件载体，V2 body 存入其 `body`/`result_json`；`status` 沿用 pending/resolved/discarded。
- `free_encounters` 当前按 `player_id` 保存一条记录。V2 的 `body` 可用 `{ event_id, proposal, source }` 封装，旧 V1 记录按原形读取。读取接口显式构造返回值，不透传内部 `source`。新卡产生后，旧卡点击返回失效，禁止按同名选项匹配新卡。
- 个人线索和去重记录按世界刻清理。读取状态时过滤过期项，写入时清除，查询接口不触发模型或推进世界。按实际可用来源给集合设上限，达到上限时跳过新来源，不能驱逐有效记录绕过去重。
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

### 第二/三阶段进展与摸底记录 · 2026-12-22

- 已在工作区落盘：`server/src/domain/data/event-archetypes.ts`、`server/src/game/world-event-options.ts`、`server/src/game/world-event-settlement.ts`、`server/src/game/world-inquiry.ts`、`scripts/verify-world-stories.ts`，并在 `personal-letter.ts`、`llm-world-engine.ts`、`free-encounter.ts`、`runtime.ts`、`web/src/main.ts` 接入重逢、5 类机会、多效果 V2 与打听入口。
- 摸底发现并已修复两处小问题：`world-event-settlement.ts` 续链推进时保留 `prior.informed`（避免已打听药师在下一步失忆）；`llm-world-state-repo.ts` 的 `recentDecisions` 用 `(event_type IS NULL OR event_type<>'reunion')` 规避 SQLite `NULL <>` 漏行。
- 已补齐 Phase 3 状态与展示项：`worldEngine.legacyFallbackAvailable`（纯读 `hasLegacyFallback`）、`pendingFree.involvedPeople`（裁剪展示名，不透传内部来源键）、决策坞 `AI 世界事件` 徽标 / 事件类型 / 氛围 / 涉事人物、右栏引擎状态与最近事件类型徽标、叙事流线索取得/延续/了结/失效提示、`live-smoke.ts` 的 `schemaVersion` 与 `eventTypeDistribution` 统计。
- 自动化复核：前后端 `tsc --noEmit` 与 Vite 构建通过；`verify-world-engine.ts`（含 `verify-world-stories.ts`）48/48 通过；`live-smoke.ts` 默认零网络通过；此前 `verify-all.ts` 全部 112 项功能断言通过，唯一失败为外部进程写入 `D:\weixin-mud\.code-graph\index.db-wal`（`index.lock` 自 `2026-12-18` 存在，非本工程写入）。

### 第一阶段验收记录 · 2026-12-22

- [自动验收报告](verify-report.json)为 92/92，含基线 69 项与 23 项专项。前后端 TypeScript 无输出检查、Vite 生产构建、文档示例和相对链接检查通过。最终只读复核无清单或索引变化，941 个源文件内容摘要一致。
- 用临时库走通新角色交谈、离开、歇息、收信。用无头 Chrome、构建产物和临时角色的状态快照回放志向切换、交谈、西行、歇息、拆信及收起。此项为本地单独检查，不计入上述自动断言。
- 模型验证使用本机模拟响应，未读取真实密钥或运行付费冒烟。真实模型的提案合格率、等待时间和玩家对重逢的期待仍需实测。

### 必须运行的命令

```powershell
cd D:\xiuxian-auto-mud\server; npx tsc --noEmit
cd D:\xiuxian-auto-mud\web;   npx tsc --noEmit; npm run build
cd D:\xiuxian-auto-mud; node --experimental-strip-types --experimental-sqlite --disable-warning=ExperimentalWarning scripts/verify-all.ts
```

- 不传真实 Key 给测试；`verify-all.ts` 使用独立临时 SQLite + mock LLM，不污染正式库；不得打印/写入 Key。
- 不自动运行 `live-smoke.ts --run` 烧真实 Token；如需要验证脚本，只能用本机 mock（参考之前的临时 mock 做法，测试后删除临时文件）。
- **验收脚本与只读约束**。基线脚本曾在 `D:\weixin-mud` 执行两次 `git status`，与 §1 冲突。Phase 1 已改用只读文件清单和内容摘要核对源工作树及索引前后不变，保留原 `server/src` 哈希检查。保留两项防线和原断言总数，不允许用固定返回值、空目录或跳过代替验证。脚本改动仅限本项目。

### 各阶段新增验收

所有阶段保留 69 项基线并累积运行已完成阶段的用例。旧概率路径和新引擎路径分别设置开关后启动测试，避免模块初始化时读取的配置串用。用可控世界刻、固定候选与 mock 响应验证结果，不比较模糊的文学质量。

| 阶段 | 场景 | 必须观察到的结果 |
| --- | --- | --- |
| 1 | 公开地域变化，玩家身在南去官道 | 模型收到一条可见地域摘要。来源记录可以追溯，玩家拍板后写入规则事实，托管可继续。 |
| 1 | 没有机会、过期、异地、他人私有记录、找不到原事件 | 使用 `ambient`。检查捕获的请求体和客户端响应，均不含秘密测试串或内部来源键。不得因此触发固定池。 |
| 1 | 阈值 4、冷却 2，连续 20 次托管单步，每次普通动作均成功探索，提案立即拍板 | 提案占一次单步，拍板不占步。第 3、8、13、18 步各发起一次提案，旧奇遇为零。分开统计逻辑提案、HTTP 尝试和结果演绎。另测冷却 0 和重启后状态延续。 |
| 1 | 旧剧情开关、AI 总开关和引擎开关组合 | 正常新模式无旧奇遇标题和章节引导，保留移动、耗费、采集等事实。恢复文本只影响文案，关闭引擎恢复旧路径。 |
| 1 | 非法 JSON、超时、预算耗尽、无 Provider、无合法旧候选 | 按原因记录是否实际挂起旧卡，最多一次兜底，未重复扣费或推进时间，无卡时托管可继续。 |
| 1 | 慢请求中重复 step、手动 roll、移动或出现新断点 | 同一玩家最多一个提案在途，状态提示可见。迟到响应不能覆盖新断点。旧卡点击或放弃不影响新卡。 |
| 2 | 五类机会、同源重复、已接委托、两名玩家共享公开事件 | 符合 §2.6 排序和过滤。甲的展示或放弃不删除乙的机会，不泄露私有关系，排序和去重零模型调用。 |
| 2 | §3.2 分别选择援手成功、检定失败、绕行、过期 | 只有真实成功分支留下救人事实。药师有无知情证据产生不同可用上下文。临时人物不进入固定 NPC 表或认知传播。 |
| 2 | 挂起后 NPC 离场、死亡、冲突结束或期限恰好到达 | 失效卡不结算，不阻塞托管。已解决冲突不能继续推进。另测有效续链、异地暂缓、第三步收束和过期清理。 |
| 2 | V1 兼容、十种 V2 样本、非法键或目标、休眠属性、超字数、数量词、伪造结局 | 合法样本通过，非法样本给出具体原因。保留原修辞放行与伪造资源、物品、击杀拦截测试。 |
| 2 | 满包、战斗、关系、多效果中途失败、重复提交、结果演绎迟到 | 入待领、真实战斗断点、关系限幅、内存与库一起回滚、只发一次奖、演绎不串卡。新增事实只能在后续槽被选中。 |
| 3 | 状态 API 和决策坞实测三种来源 | `worldEngine` 与 §4 Phase 3 示例一致。前端显示可见缘由、风险、代价、等待态及链的结束，事实与演绎分开。 |
| 3 | 全量回归、前后端类型检查、构建与冒烟脚本默认模式 | 旧断言与新增用例均通过。默认冒烟零网络，临时库清理，正式库不变，无密钥输出。 |

### 完成后输出（给用户/下一轮）

- 修改/新增文件清单与关键设计差异；
- 新 env 示例与默认值；
- 验收结果（旧 69 项、新增项数量、tsc/build 结果），分列三种来源命中数、拒绝原因、实际兜底数和模型请求数；
- 尚未做/需人工确认的点（例如是否要临时原型 NPC 持久化、是否需要云端世界事件池、旧剧情是否还要保留入口）；
- 独立 git commit hash。

---

## 8. 默认决策与设计参考

1. **事件 kind**：复用 `free_encounter_proposal` / `free_encounter_result`，payload 升 V2；保留 V1 Validator 兼容。
2. **默认模式**：`AI_ENABLED=1` 且 `LLM_WORLD_ENGINE_ENABLED` 未设时自动启用 LLM 世界事件；`AI_ENABLED=0` 自动走旧固定池，保证无 Key 仍可玩。
3. **事件频率**：默认阈值 4、冷却 2 步；每次进入新地点给额外 gauge；不要在普通赶路的每一步调用模型。
4. **旧内容**：不删文件、不改核心公式；LLM 模式下旧 21 条只做兜底，旧章节主线文本静默；保留 `LEGACY_STORY_TEXT_ENABLED=1` 可切回。
5. **临时 NPC**：Phase 2 用注册原型 id + 服务端候选名；不写入持久 `world_npcs`，不参与旧 NPC 记忆/传播模块。
6. **数值边界**：效果幅度继续使用 `small/medium/large`，由规则层按境界/区域换算；禁止模型输出具体数值。
7. **安全**：任何新日志/报告/测试输出不打印 Key/Bearer；不改 `.env` 现有真实 Key；临时数据库测试后清理。
8. **来源顺序**。优先继续条件满足的个人事件链，其次选择真实可见的世界机会，最后生成当地独立奇遇。模型不可用或提案失败按 §1.2 兜底。不得通过开启休眠系统来制造测试信号。

### 设计参考与采用范围

以下只引用设计思路，不引入外部服务、源码依赖或新模型调用。WorldX 使用此前审计的固定提交，其他链接指向本次对比的公开项目。

| 项目与出处 | 本轮采用的思路 |
| --- | --- |
| [WorldX 记忆检索](https://github.com/YGYOOO/WorldX/blob/edb4976de5963457dfbf5d2171355270a4ca1e79/server/src/core/memory-manager.ts) | 结合当前场景、时间和重要性筛选少量经历，先做权限过滤。 |
| [修仙世界模拟器的宗门决策](https://github.com/4thfever/cultivation-world-simulator/blob/main/src/classes/sect_decider.py#L197)与[小故事系统](https://github.com/4thfever/cultivation-world-simulator/blob/main/docs/specs/story-event-system.md) | 服务端限制可选目标，规则先结算，叙事按事件类型生成。 |
| [llmud 冲突推进](https://github.com/hfexzd/llmud/blob/feat/living-world/engine/world.py#L419)与[因果校验](https://github.com/hfexzd/llmud/blob/feat/living-world/engine/validator.py#L308) | 检查冲突是否仍有效，尊重不同解决路径和已结束状态。 |
| [仙途特殊人物筛选](https://github.com/qianye60/XianTu/blob/master/src/utils/generators/eventGenerators.ts#L50) | 按地点、已见人物和候选上限裁剪原型池。 |
| [太虚幻境的行为后果](https://github.com/ruiyayouqing/illusory-world-simulator/blob/main/modules/butterfly_effect.py#L243) | 重要选择可在后续事件中产生回响，后果是否成立由本地事实判定。 |
| [AI Town 行为调度](https://github.com/a16z-infra/ai-town/blob/main/convex/aiTown/agent.ts) | 异步操作标识、等待、超时与防重入。 |
| [Simu-Xiuxian 结构化事件](https://github.com/tianxingyang/simu-xiuxian) | 先筛选规则事件，再按需生成摘要。本轮只做单次事件的可见缘由。 |

---

## 9. 第一阶段执行指令存档（已实施）

```text
请阅读并严格按照 D:\xiuxian-auto-mud\docs\codex-task-llm-random-world-engine.md 执行开发。

硬规则：
- D:\weixin-mud 全程只读，不得修改。
- 只在 D:\xiuxian-auto-mud 改动；不要改项目根 .env 里的真实 Key，不要删除/打印密钥。
- 不要删除保留的 941 个闭包文件；不要激活 Phase 2 休眠属性；不要重写战斗/动作/记忆核心公式。
- 本次仅实施 Phase 1。按 §7 解决验收脚本的只读约束冲突，保留原 69 项防线并增加 Phase 1 用例。只使用本地 mock 与临时数据库。
- 实现持久化事件槽、冷却、断点与兜底，静默旧固定剧情，保留规则事实。按 §1.5 接入最小 V2 和客户端事件 ID。
- 读取已存在的公开地域变化，校验来源和本人可见性。无适用机会时生成独立奇遇。不得清空共享队列，不开启额外的模拟开关。
- 按 §8 默认决策执行。验收后报告，提交 Git 需用户明确授权。交付后停下等待检查，不进入 Phase 2。

完成后给我：改动文件清单、验收结果（tsc/build + verify-all 通过数）、已授权提交时的 commit hash、未完成项/需要我确认的配置点。
```
