# 模块化接入与整体调整使用手册（规则 + 大模型随机世界）

> 本文面向开发者与策划，说明本项目「**规则为骨，AI 为笔**」全部随机世界与叙述模块的**模块化结构**、**开关与参数调优方法**、**题材风格切换方式（当前默认：仙侠古风 `xianxia_gufeng`）**、**新增子模块的标准流程**以及**回归/压测命令**。

---

## 一、整体模块化分层架构

所有随机世界与叙事模块均按以下 5 层解耦，**任何单点调整都不会扩散到其他模块**：

```
┌─────────────────────────────────────────────────────────────────────────┐
│ 1. 题材风格与防幻觉中枢   server/src/domain/world-style-guards.ts         │
│    - WorldStyleProfile（默认 xianxia_gufeng 仙侠古风）                    │
│    - 统一维护：提示词声线(voice) + 破壁禁词 + 神兵禁词 + 数值闸门 + 命名规则 │
├─────────────────────────────────────────────────────────────────────────┤
│ 2. 模块注册表与开关中枢   server/src/shared/world-modules.ts              │
│    - 9 个模块独立开关（WORLD_MOD_* / HOST_DAILY_AI_ENABLED）              │
│    - 周期/数量可调参数（镇志周期、宗门风波周期、小宗门数、动态长图配额）   │
│    - 运行期只读诊断视图：GET /api/host/modules                           │
├─────────────────────────────────────────────────────────────────────────┤
│ 3. 规则底座与持久化层     server/src/domain/* + server/src/db/*           │
│    - 100% 确定性规则生成、数值钳制、SQLite 事务落库（零模型依赖）          │
├─────────────────────────────────────────────────────────────────────────┤
│ 4. AI 网关与多模型路由    server/src/game/ai-gateway.ts / ai-provider.ts  │
│    - 零厂商耦合（Chat Completions 协议），三槽位分流 + 备选模型容灾        │
│    - 提示词动态读取 activeWorldStyle().voice，与防幻觉闸门同源一致        │
├─────────────────────────────────────────────────────────────────────────┤
│ 5. 业务服务与记忆回流层   server/src/game/*-service.ts / routes/host.ts   │
│    - 幂等深化、失败静默回退规则；上下文自动喂给对话/奇遇/书信/修仙纪       │
└─────────────────────────────────────────────────────────────────────────┘
```

---

## 二、全量模块清单（总览）

| 模块 ID | 业务说明 | 环境变量开关（默认均 `1`） | 关联 `AI_KINDS` | 默认槽位 | 关闭 AI 或失败时兜底 | 核心文件 |
| --- | --- | --- | --- | --- | --- | --- |
| `dynamic_npc` | 阶段一：奇遇偶遇活人落户与冻结人设 | `WORLD_MOD_DYNAMIC_NPC_AI` | `npc_persona_seed` | `fast` | 保留规则外貌/口吻/执念池并继承 `persona_hint` | `game/encounter-npc-materializer.ts` |
| `player_traits` | 阶段二：先天命格 + 后天历练词条 | `WORLD_MOD_PLAYER_TRAITS_AI` | `player_trait_forge` | `fast` | 保留规则词条名/批注/伏笔与全部数值修正 | `domain/player-traits.ts`<br>`game/player-traits-service.ts` |
| `town_gazette` | 阶段三：周期小镇风貌与茶馆流言 | `WORLD_MOD_TOWN_GAZETTE_AI` | `town_gazette` | `fast` | 保留按世界变量加权的规则镇志与温和倍率 | `domain/town-gazette.ts`<br>`game/town-gazette-service.ts` |
| `sect_affairs` | 阶段四·上：核心宗门周期风波 | `WORLD_MOD_SECT_AFFAIRS_AI` | `sect_affair_gen` | `fast` | 保留规则宗门通告、同门议论与环境修正 | `domain/dynamic-sects.ts`<br>`game/dynamic-sects-service.ts` |
| `dynamic_sects` | 阶段四·下：江湖随机小宗门与洞府 | `WORLD_MOD_DYNAMIC_SECTS_AI` | `dynamic_sect_forge` | `fast` | 保留 `worldSeed` 规则名号、祖训、门主与拜山论道 | `domain/dynamic-sects.ts`<br>`game/dynamic-sects-service.ts` |
| `hidden_clans` | 阶段五：隐世家族与半隐匿客卿 | `WORLD_MOD_HIDDEN_CLANS_AI` | `hidden_clan_forge` | `fast` | 保留 `worldSeed` 隐世氏族、家主长老、家规秘闻与客卿密托 | `domain/hidden-clans.ts`<br>`game/hidden-clans-service.ts` |
| `dynamic_map` | 阶段六：固定主干外围动态地界生长 | `WORLD_MOD_DYNAMIC_MAP_AI`（总开关 `WORLD_MOD_DYNAMIC_MAP`） | `dynamic_place_forge` | `fast` | 保留规则拓扑、锚点门禁/生态继承、深处奇物与确定性古风地名白描兜底 | `domain/dynamic-map.ts`<br>`game/dynamic-map-service.ts` |
| `host_daily_ai` | 托管日常起心动念与途中手记 | `HOST_DAILY_AI_ENABLED` | `host_daily_intent`<br>`host_travel_note` | `fast` | 退回规则加权随机行动并跳过途中手记 | `game/host-daily-ai.ts` |
| `free_encounter` | 核心主链：大模型随机奇遇与演绎 | `WORLD_MOD_FREE_ENCOUNTER_AI` | `free_encounter_proposal`<br>`free_encounter_result` | `judge` / `narrative` | 无缝回退 21 条固定奇遇池与已落库规则事实 | `game/free-encounter.ts`<br>`game/world-event-settlement.ts` |

> **运行时查看生效配置**：登录后请求 `GET /api/host/modules`（不泄露任何 API Key），即可获得当前生效题材 ID、已注册题材列表、全部模块开关、可调参数与 13 个活世界 NPC 插件（`livingNpcPlugins`，含 `living_npc_voice` AI 润色插件）的实时启停状态。活世界 NPC 插件化架构与 3 步新增插件指南详见 [living-npc-modular-plan.md](living-npc-modular-plan.md)。

---

## 三、如何调整风格或切换全新题材

当前默认档案是 `xianxia_gufeng`（**仙侠古风**），定义在 `server/src/domain/world-style-guards.ts`。

### 场景 A：仍在仙侠古风内微调语气 / 禁词 / 命名长度
直接编辑 `server/src/domain/world-style-guards.ts` 中的 `XIANXIA_GUFENG_STYLE`：
- 改整体白描口径 → 改 `voice.proseTone` / `voice.guardPromptRule`（全部随机化提示词自动同步）；
- 调整神兵/顶阶禁词 → 改 `guards.genreOverpowerRe`；
- 调整中文数值拦截口径 → 改 `guards.numericClaimRe`（当前已精准区分「增加三点修为 / 五块灵石」与「一枚旧符 / 十年前」等文学量词）；
- 调整动态偶遇泛称拦截 → 改 `guards.nameRules.bannedDynamicNpcNameRe`。

### 场景 B：新增一套风格档案并一键切换（例如「武侠江湖」「暗黑仙侠」「低魔奇幻」）
无需修改任何业务文件，使用 `createWorldStyleProfile` 基于默认档案局部覆写并注册即可：

```ts
// 在 server/src/domain/world-style-guards.ts（或独立题材配置文件）中注册：
import {
  XIANXIA_GUFENG_STYLE,
  createWorldStyleProfile,
  registerWorldStyle
} from './world-style-guards.ts';

export const WUXIA_JIANGHU_STYLE = createWorldStyleProfile(XIANXIA_GUFENG_STYLE, {
  id: 'wuxia_jianghu',
  label: '传统武侠',
  voice: {
    genreLabel: '武侠文字 MUD',
    proseTone: '沉凝克制的传统江湖白描，重招式气象与市井侠气，禁止修仙飞升与现代心理热词',
    nameStyle: '江湖古风中文'
  },
  guards: {
    genreOverpowerRe: /(?:绝世|无敌|天外|太古|神品)[\u4e00-\u9fff]{0,5}(?:神功|神剑|宝刀|秘籍|丹药)/
  }
});

registerWorldStyle(WUXIA_JIANGHU_STYLE);
```

随后在 `.env` 中一行切换（重启生效）：
```env
WORLD_STYLE_PROFILE=wuxia_jianghu
```

> **提示**：切换风格档案会自动同步 **提示词声线 + 5 大防幻觉校验器 + 动态 NPC/宗门命名校验**。若同时更换世界观静态词表（地点名、境界名、初始身世预设），同步替换 `server/src/domain/data/` 下对应纯数据表即可。

---

## 四、如何按需开关或微调单个模块

所有开关与可调参数均支持在 `.env` 配置（完整说明见 `.env.example`）：

```env
# 1) 独立开关任一模块的 AI 深化（设为 0 时自动退回规则兜底，不影响存档与数值结算）
WORLD_MOD_DYNAMIC_NPC_AI=1
WORLD_MOD_PLAYER_TRAITS_AI=1
WORLD_MOD_TOWN_GAZETTE_AI=1
WORLD_MOD_SECT_AFFAIRS_AI=1
WORLD_MOD_DYNAMIC_SECTS_AI=1
WORLD_MOD_HIDDEN_CLANS_AI=1
WORLD_MOD_DYNAMIC_MAP=1
WORLD_MOD_DYNAMIC_MAP_AI=1
WORLD_MOD_DYNAMIC_MAP_IMAGE_AI=0        # 可选：开启后按 AI_IMAGE_* 为动态地界生成真实 AI 水墨底图并缓存
WORLD_MOD_FREE_ENCOUNTER_AI=1
HOST_DAILY_AI_ENABLED=1

# 2) 调整刷新节奏与生成规模（内置安全钳制，配错也不会越界）
WORLD_TOWN_GAZETTE_CYCLE_DAYS=3         # 小镇风貌刷新周期（1..14 世界日）
WORLD_SECT_AFFAIR_CYCLE_DAYS=4          # 核心宗门风波周期（1..14 世界日）
WORLD_DYNAMIC_SECT_COUNT=3              # 江湖随机小宗门数（1..4 座）
WORLD_DYNAMIC_MAP_MAX_BRANCHES=12       # 动态长图全服支线上限（1..16）
WORLD_DYNAMIC_MAP_MAX_NODES=24          # 动态长图全服节点上限（2..32）
WORLD_DYNAMIC_MAP_MAX_PER_ZONE=4        # 单大区动态节点上限（1..6）
WORLD_DYNAMIC_MAP_DAILY_CAP_PER_PLAYER=1 # 单人每日辟地次数上限（1..3）

# 3) 调整托管日常 AI 频率与超时
HOST_DAILY_INTENT_EVERY_STEPS=3
HOST_TRAVEL_NOTE_EVERY_STEPS=4
HOST_DAILY_AI_TIMEOUT_MS=4000
```

**典型运营/调试组合**：
- **纯规则零 Token 压测 / 离线开发**：设置 `AI_ENABLED=0`（全局关）或把上面 `WORLD_MOD_*` 全部设为 `0`；
- **省预算模式**：保留 `WORLD_MOD_FREE_ENCOUNTER_AI=1` 与共享缓存类的 `WORLD_MOD_TOWN_GAZETTE_AI=1` / `WORLD_MOD_SECT_AFFAIRS_AI=1`（全服按周期仅调一次），关闭高频个人调用 `HOST_DAILY_AI_ENABLED=0`；
- **单模块排错**：只保留待调模块的 `WORLD_MOD_*=1`，其余置 `0`，精准隔离日志与 Token 消耗。

---

## 五、多模型混用与 Thinking 模型配置规范

业务层采用标准 OpenAI Chat Completions 协议且零厂商名耦合，可自由混用 DeepSeek / Qwen / Gemini / OpenAI / Claude / 本地 Ollama：

1. **三槽位按职责分流**：
   - `AI_SLOT_FAST_MODEL`：承载 `npc_persona_seed`、`player_trait_forge`、`town_gazette`、`sect_affair_gen`、`dynamic_sect_forge`、`hidden_clan_forge`、`dynamic_place_forge`、`host_daily_intent`、`host_travel_note` —— **推荐 1~3 秒响应的非思考快模型**；
   - `AI_SLOT_JUDGE_MODEL`：承载 `free_encounter_proposal`、`cognition` —— 若接入慢速或思考模型，将 `AI_TIMEOUT_MS` 调宽至 `12000~20000`；
   - `AI_SLOT_NARRATIVE_MODEL`：承载 `npc_reply`、`free_encounter_result` —— 重文采与人设稳定。
2. **Thinking（思考模型）控制**：
   - 除 `cognition` 允许深度思考外，其余结构化/即时链路默认附带 `AI_REASONING_OFF`（默认 `reasoning_effort=none`）；
   - 若目标网关使用其他关思考字段名（如 `enable_thinking=false`），仅改 `.env` 的 `AI_REASONING_OFF`，**不要改源码**；
   - 若某思考模型拒绝 `none` 只接受低思考，将其精确模型名填入 `AI_REASONING_LOW_MODELS`（逗号分隔）。
3. **容灾**：配置 `AI_FALLBACK_MODEL` 后，主模型超时 / 5xx / 非法 JSON 时会自动切备选模型重试一次，仍失败则静默退回规则底座。详细超时矩阵另见 `docs/ARCHITECTURE.md` 第 4.2 节。

---

## 六、标准 6 步接入一个新的「规则 + 大模型」随机模块

后续若要新增同类模块（例如「秘境异象」「坊市拍品传闻」「天候节气志」），严格按以下 6 步接入即可天然具备防幻觉、幂等缓存、热开关、题材联动与持久化：

1. **纯规则层 (`server/src/domain/<mod>.ts`)**：
   - 写确定性规则生成函数（基于 `hashSeed` / `worldSeed`）与数值硬钳制函数；
   - 文案校验直接调用 `stripTextWrappers` + `isCleanWorldFlavorText(text, { claimScope })`（必要时在 `world-style-guards.ts` 的 `WorldClaimScope` 增加新域）。
2. **存储与迁移 (`server/src/db/schema.sql` + `server/src/db/driver.ts`)**：
   - 追加幂等 `CREATE TABLE IF NOT EXISTS ...`（含 `source TEXT NOT NULL DEFAULT 'rule'`），并在 `driver.ts` 同步登记列迁移。
3. **注册模块开关 (`server/src/shared/world-modules.ts` + `.env.example`)**：
   - 在 `WORLD_MODULE_REGISTRY` 增加一条描述符与 `WORLD_MOD_<NAME>_AI` 开关，自动进入 `GET /api/host/modules` 诊断快照。
4. **登记 AI 网关与提示词 (`ai-view.ts` / `ai-gateway.ts` / `ai-budget.ts` / `ai-slots.ts` / `ai-provider.ts`)**：
   - 注册新 `kind`、明确 `fast/narrative/judge` 槽位、加入 `STRUCTURED_KINDS` 与兜底表；
   - 在 `ai-provider.ts` 的 `buildStyledWorldPrompt` 中使用 `activeWorldStyle().voice` 拼接提示词。
5. **服务层与上下文反哺 (`server/src/game/<mod>-service.ts`)**：
   - 规则记录先同步落库；异步 AI 深化入口先检查 `isAiEnabled() && isWorldModuleAiEnabled('<id>')` 且对 `source === 'ai'` 幂等，**只覆盖文本列、绝不改动规则数值列**；
   - 按需将只读摘要喂给 `free-encounter.ts` / `dialogue-context.ts` / `host-daily-ai.ts` / `routes/host.ts`。
6. **补齐专测 (`scripts/verify-<mod>.ts` + `package.json`)**：
   - 使用独立临时 DB + Mock AI 验证：网关登记、数值钳制、防幻觉拒收与文学量词放行、AI 深化幂等、关开关回退、服务重启持久化；并将命令挂入 `verify:features`。

---

## 七、日常验证与真模型压测命令

> Windows PowerShell 5.1 下若提示 `npm.ps1` 策略受限，将下述命令中的 `npm` 替换为 `npm.cmd` 即可。

```powershell
# 1. 类型检查与前端构建
npm run check
npm run build

# 2. 单模块专测（均使用临时库 + Mock，零真模型费用）
npm run verify:npc      # 阶段一：动态偶遇活人与冻结人设（16 项）
npm run verify:traits   # 阶段二：角色命格词条 + 模块化风格闸门（20 项）
npm run verify:town     # 阶段三：周期小镇风貌与流言（12 项）
npm run verify:sects    # 阶段四：核心宗门风波 + 江湖随机小宗门（15 项）
npm run verify:clans    # 阶段五：隐世家族半隐匿、引荐拜帖与 AI 深化（25 项）
npm run verify:map        # 阶段六：固定主干 + 随机任务动态长图（31 项）
npm run verify:living-eco # 活世界 NPC 模块化插件生态·一期（35 项）
npm run verify:living-s2  # 活世界 NPC 二期插件 + living_npc_voice AI 润色（41 项）
npm run verify:living-s3  # 活世界 NPC 三期插件：节令雅集/名师传承/市井风闻（37 项）
npm run verify:living-s4  # 活世界 NPC 四期全景闭环：脉搏反哺/回归摘要/托管感知/众生世相（21 项）
npm run verify:living-s5  # 活世界 NPC 五期插件：NPC 结伴出行 + 帮派势力互动（37 项）
npm run verify:world      # 世界引擎 + 故事线 + 羁绊全量校验

# 3. 28 项全特性回归汇总
npm run verify:features

# 4. 真实大模型端到端演练（读取 .env 中模型，使用临时库自动清理）
npm run demo:world:live

# 5. 长程压测（防幻觉与记忆压测 / 活世界 18 插件多轮压测 / 12 小时全系统综合压测，独立临时库）
npm run soak:hm -- --duration-min 4
npm run soak:living -- --rounds 48 --restart-every 12
npm run soak:12h -- --duration-min 30
```
