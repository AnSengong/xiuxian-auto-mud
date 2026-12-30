# 开发进度记录（PROGRESS）

> 本文件记录本工程每一次修改的进度、验证结果与遗留事项。
> **约定：每次改动（提交 / PR）都必须在文末追加一条记录，不覆盖历史；未完成的改动也先登记在「进行中」一节。**
> 协作流程与记录模板见 [CONTRIBUTING.md](../CONTRIBUTING.md)。

## 当前状态总览

| 项 | 状态 |
| --- | --- |
| 仓库 | https://github.com/AnSengong/xiuxian-auto-mud （分支 `master`） |
| 最近提交 | 以 `git log --oneline` 为准（本文件随每次修改同步更新） |
| 服务端 / 前端类型检查 | 主干通过（`npx tsc --noEmit`） |
| 全量自动验收 | `scripts/verify-all.ts` 126/126 通过（无外部源目录或仅业务断言时以实际报告为准，见 `docs/verify-report.json`） |
| 世界引擎专项 | `scripts/verify-world-engine.ts`（含 `verify-world-stories.ts`）52/52 通过 |
| 专项验收（合计） | `npm run verify:features` 28 套专项全绿通过（新增 `verify:living-s5` 37/37 + `soak:living` 48 世界日 0 错通过） |
| 进行中（未提交） | 无 |

## 变更记录

### 2026-12-20 · chore: 抽取核心引擎与基础配置（`.git` 初始基线，Commit 1）

- 内容：从只读源工程抽取规则内核与 911+ 依赖闭包；默认关闭世界冻结 / 空闲踢下线；独立端口 3100 与独立 SQLite 路径 `data/xiuxian.db`。
- 验证：源目录只读一致性检查通过；基础验收脚本可运行。

### 2026-12-20 · feat: AI 网关、防幻觉与受限自由奇遇协议（Commit 2，`e72986b`）

- 内容：多模型三槽位（fast / narrative / judge）、按槽位端点与代理、单次故障切换、观测列；幂等奖励与待领收据；`guardPolishedText` 升级；受限自由奇遇协议（JSON 提案 + Validator 白名单 + 回退）。
- 验证：防幻觉与奖励幂等断言通过。

### 2026-12-20 · feat: 托管调度、派生属性与五维性情权重（Commit 3，`1b3e946`）

- 内容：Fate 转正、`check` 五档检定、持久状态 `statuses[]`、`deriveStats` 收口、五维性情权重、NPC 生命周期、前台托管调度器 `host-runner.ts`。
- 验证：托管循环与属性派生断言通过。

### 2026-12-20 · feat: 单页三栏界面与单端口托管（Commit 4，`483c91c`）

- 内容：三栏单页界面（规则事实 / AI 演绎分标）、模型与预算弹窗、底部决策坞、单端口 3100 托管。
- 验证：前端类型检查与 Vite 构建通过。

### 2026-12-20 · test: 防幻觉与宿主循环自动验收套件（`4fb894d`）

- 内容：`scripts/verify-all.ts` 自动验收（独立临时 SQLite，不污染正式库）、防幻觉与析构文档。
- 验证：验收脚本全部通过。

### 2026-12-20 · chore: 代理路由加固与真模型冒烟（`cdd7e58`）

- 内容：修正代理路由与 `guard` 误报；新增 `scripts/live-smoke.ts`（默认零网络，显式 `--run` 且 `.env` 开启 AI 才发真实请求，报告脱敏）。
- 验证：`live-smoke.ts` 默认路径零网络通过；mock 12/12 调用上限通过。

### 2026-12-21 · docs: 世界引擎开发任务书（`f3a5514`）

- 内容：新增 `docs/codex-task-llm-random-world-engine.md`，明确 Phase 1/2/3 目标与只读约束。
- 验证：文档性改动，无代码影响。

### 2026-12-22 · feat: LLM 世界引擎、故人来信与多步事件链（`c1b53a6`）

- 内容：
  - 新增 `server/src/game/llm-world-engine.ts`、`personal-letter.ts`、`world-event-options.ts`、`world-event-settlement.ts`、`world-inquiry.ts`、`server/src/db/repositories/llm-world-state-repo.ts`。
  - 新增 `scripts/verify-world-engine.ts`、`scripts/verify-world-stories.ts`、`docs/player-life-design.md`。
  - V2 多效果提案、8 类临时原型 NPC、最多 3 步事件链、5 类公开/在场世界机会筛选、药铺打听线索；故人来信与重逢记录。
  - 修正 `.gitignore` 中无锚点 `data/` 误忽略 `server/src/domain/data/`（217 个源码文件）的问题，规则内容数据纳入版本管理。
- 涉及文件：见上述新增文件及 `runtime.ts`、`driver.ts`、`schema.sql`、`event-repo.ts`、`routes/extensions.ts`、`routes/host.ts`、`web/src/main.ts` 等。
- 验证：前后端 `tsc --noEmit` 通过；`verify-all.ts` 116/116 通过；世界引擎专项 48/48 通过。
- 备注：`.env`、`data/`、`*.db`、日志等仍保持忽略，未提交任何密钥。

### 2026-12-22 · docs: 协作指南、格式规范与验证脚本便携化（`fef620f`）

- 内容：
  - 新增 `CONTRIBUTING.md`（环境、克隆后启动、分支与提交规范、禁区、验证命令）、`.gitattributes`、`.editorconfig`。
  - `README.md` 去掉本机 `D:\` 绝对路径，补充克隆后快速开始与目录说明。
  - `scripts/verify-all.ts`：本机不存在旧源目录 `D:\weixin-mud` 时自动跳过「源目录只读复核」，并支持 `XIUXIAN_SOURCE_ROOT` 指定路径（同事机器可直接跑通）。
  - `start.ps1` 转为 UTF-8（带 BOM）+ CRLF，避免 Windows PowerShell 5.1 中文乱码。
  - 初始化 GitHub 仓库并首次推送 `master`（`git@github.com:AnSengong/xiuxian-auto-mud.git`）。
- 验证：前后端 `tsc --noEmit` 通过；`verify-all.ts` 116/116 通过（含源目录只读复核）。

### 2026-12-22 · docs: 开发进度文档与协作记录要求（本次提交）

- 内容：
  - 新增 `docs/PROGRESS.md`（本文件），记录历次修改与验证结果。
  - `CONTRIBUTING.md` 增加「进度记录（每次必做）」要求与模板。
  - `README.md` 文档清单补 `docs/PROGRESS.md`，更新验收数字为 116 项，并补充后续阶段状态。
- 验证：纯文档改动；沿用前次 `verify-all.ts` 116/116 与 `tsc --noEmit` 通过结果。
- 备注：并行开发中的「多人稀缺资源竞争裁定」仍未提交，已在下方登记。

### 2026-12-22 · feat: 多人稀缺资源竞争裁定（本次提交）

- 内容：
  - 新增纯规则、SQLite 事务原子结算的稀缺资源竞争：`instant` 先到先得；`contested` 报名期内多人提交，到期或显式裁定时按确定性全序裁出唯一胜者。
  - 满包奖励经 `grantInTransaction` 幂等进入 `pending_rewards` 待领收据；失利者收到明确归属、裁定说明与替代去处；公开视图不泄露胜者内部 ID、评分与私有记忆；到期无人报名自动 `expired`。
  - 接入 `GET /api/scarce-resources`、`POST /api/scarce-resources/bid`、`POST /api/scarce-resources/resolve`，前端接入轻量展示与竞夺入口。
- 涉及文件：新增 `server/src/game/scarce-resources.ts`、`scripts/verify-scarce-resources.ts`；修改 `server/src/db/driver.ts`、`server/src/db/schema.sql`、`server/src/routes/extensions.ts`、`web/src/api/client.ts`、`web/src/main.ts`、`web/src/style.css`、`docs/codex-task-llm-random-world-engine.md`。
- 收尾修复：
  - `sanitizeReward` 对可选字段 `RewardItem.n` 做显式类型收窄，修复 `TS18048: 'it.n' is possibly 'undefined'`（行为等价：非正整数的物品数量仍整体拒绝）。
  - 同分同 tick 的并列排序由随机 `player_id ASC` 改为报名顺序 `rowid ASC`，使「分数并列时先报名者胜出」可复现；同步更新函数头注释。
  - 专项验收夹具补齐 `Fate.grade`（原先会被读档白名单丢弃而回落到按随机 ID 派生的 `legacyBirth`），并用 c 气运补 5 分与 b 构造真实同分（71:71）验证先手规则。
- 验证：前后端 `tsc --noEmit` 通过；`verify-scarce-resources.ts` 连续 6 次均 16/16 通过；`verify-all.ts` 117/117 通过。
- 备注：无。

### 2026-12-22 · docs/chore: P0 清理（本次提交）

**P0 范围与验收标准**：① 隔离会误导新人的失效旧 Vue 组件；② 处理未提交的稀缺资源代码并修掉类型错误与偶发测试失败；③ 清理启动日志旧项目名与过时文档数字。

- 内容：
  1. 失效旧 Vue 组件隔离：`web/src/components/` 的 14 个 `.vue` 迁至 `web/legacy-vue/`，新增 `web/legacy-vue/README.md` 说明不参与构建、缺少依赖且不能直接运行；同步更新 `README.md`、`CONTRIBUTING.md`、`docs/architecture-and-anti-hallucination.md`、`docs/extraction-manifest.md` 与 `web/package.json` 描述。
  2. 启动横幅改为「仙途自衍」：`server/src/index.ts` 的启动日志不再使用旧项目名。
  3. 收尾并提交「多人稀缺资源竞争裁定」：见上一条记录（类型错误修复 + 排序确定性修复 + 测试夹具修复）。
  4. 文档同步：`README.md` 验收数字改为以 `docs/verify-report.json` 为准（最近一次 117/117）；`docs/verify-report.json` 更新为本次运行结果；本文件状态总览与记录更新。
- 验收：`web/src` 下不再有 `.vue` 文件；前后端 `tsc --noEmit` 通过；`web` 的 `npm run build` 通过；`verify-scarce-resources.ts` 16/16；`verify-all.ts` 117/117。
- 遗留/备注：
  - 后台管理页面标题与部分内容数据中仍保留抽取来源的旧名「天道无常」（属原文/历史文案），本档未改，留待 P1/P2 评估是否统一品牌。
  - P1（工程化与文档体系：根脚本入口、架构文档/文档导航、脚本索引、注释补齐）与 P2（CI、许可与治理）尚未开始。

### 2026-12-23 · feat: 修仙纪 / 人生传记升级（本次提交）

- 内容：
  - `player_chronicle` 新增可空列 `subject_id` 与索引 `ix_chronicle_person`（登记于 `REQUIRED_COLUMNS`），仅用于关联人物归类，绝不污染 `sender_id` 与寄信规则 `maySendLetter`。
  - 补齐「放弃 / 散去」留档：`discardFreeEncounter` 支持显式记录 `discarded` / `expired`（写入权威 `world_events` 与 `rememberEntryOnce`）；`recordReunion` 与 `world-event-settlement.ts` 写入 `subjectId`；`recentDecisions` 排除 `reunion / scarce_win / scarce_loss / discarded / expired`，避免污染模型 `recent_event_types`。
  - 新增 `queryChronicle`（支持按类型 `all/letter/decision/reunion/scarce/missed`、关联人物、世界日时期筛选，返回 facets 计数）与 `traceChronicleFact`（严格校验本人权限、未拆信不泄密、联查 `world_events` 时限定本人或公开事件）。
  - 接入 `GET /api/host/chronicle` 与 `GET /api/host/chronicle/:entryId/fact`；前端右栏「修仙纪 · 尺素」新增「翻阅传记」弹窗，支持多维筛选、就地拆信与「追溯原始事实」。
- 涉及文件：新增 `scripts/verify-chronicle.ts`；修改 `server/src/db/schema.sql`、`server/src/db/driver.ts`、`server/src/db/repositories/llm-world-state-repo.ts`、`server/src/game/personal-letter.ts`、`server/src/game/world-event-settlement.ts`、`server/src/game/free-encounter.ts`、`server/src/game/host-runner.ts`、`server/src/routes/extensions.ts`、`server/src/routes/host.ts`、`web/src/api/client.ts`、`web/src/main.ts`、`web/src/style.css`、`docs/verify-report.json`。
- 验证：
  - `scripts/verify-all.ts`：117/117 通过（含源目录 685183 文件清单与 941 源码哈希零变动）
  - `scripts/verify-chronicle.ts`：17/17 通过
  - `scripts/verify-world-engine.ts`（含 `verify-world-stories.ts`）：48/48 通过
  - `scripts/verify-scarce-resources.ts`：16/16 通过
  - `server` `tsc --noEmit`：通过（exit 0）
  - `web` `tsc --noEmit` + Vite 构建：通过（280ms）
- 遗留/备注：无。

### 2026-12-23 · feat: 离线 / 久别回归摘要（本次提交）

- 内容：
  - `llm_world_state` 新增 `last_seen_tick`、`last_seen_day`（登记于 `REQUIRED_COLUMNS`），`saveProgress` 与 `acknowledgeReturnSummary` 互不覆盖。
  - 新增 `server/src/game/return-summary.ts`（纯规则、零 LLM）：世界时钟未推进时返回 `worldPaused=true` 且不补造任何年月；只汇总本人有权知道的 `world_events`（`actor=本人` / `audience='world'` / 当地 `scene`）、未拆信标题与数量（不泄露正文）、期间新落定的本人稀缺争锋与替代去处、新修仙纪节点与当前待办。
  - 接入 `GET /api/host/return-summary` 与 `POST /api/host/return-summary/ack`；前端顶栏新增轻量「久别摘要」按钮与角标计数及弹窗。
- 涉及文件：新增 `server/src/game/return-summary.ts`、`scripts/verify-return-summary.ts`；修改 `server/src/db/schema.sql`、`server/src/db/driver.ts`、`server/src/routes/host.ts`、`web/src/api/client.ts`、`web/src/main.ts`。
- 验证：
  - `scripts/verify-return-summary.ts`：10/10 通过（含世界停走不补造年月、他人私有/异地场景严格隔离、未拆信不泄密、`ack` 不污染机缘槽/冷却/志向、重载一致）
  - `scripts/verify-world-engine.ts`：48/48 通过
  - `scripts/verify-chronicle.ts`：17/17 通过
  - `server` `tsc --noEmit` & `web` `tsc --noEmit` + Vite 构建：通过
- 遗留/备注：待提交/推送前未重跑全量 `verify-all.ts`（本批未改动 `verify-all.ts` 覆盖的旧规则内核与 AI 网关）。

### 2026-12-23 · docs/chore: P1 工程化与文档体系（本次提交）

**P1 范围与验收标准**：① 根目录统一 npm 快捷命令与跨平台启动脚本；② 补齐新人上手 / 架构 / 文档导航 / 脚本索引 / 内容数据目录说明；③ 为重点缺失注释的服务端文件补文件头并写入注释约定。验收：根命令全部可跑、文档齐全、`npm run check` / `npm run build` / `npm run verify` 通过。

- 内容：
  1. 根 `package.json`：`dev`、`dev:web`、`build`、`check`、`verify`、`verify:world`、`verify:scarce`、`verify:chronicle`、`verify:summary`、`smoke`；新增 `start.sh`（macOS / Linux，支持 `--no-build` / `--reinstall`，与 `start.ps1` 行为对齐）。
  2. 文档体系：
     - 新增 `docs/README.md`（文档导航与阅读顺序）、`docs/ONBOARDING.md`（新人上手、验收、第一批任务与 PR 清单）、`docs/ARCHITECTURE.md`（分层、关键数据流、模块地图、验收地图）。
     - 新增 `scripts/README.md`（7 个验收 / 冒烟脚本的用途、命令、预期结果与约定）与 `server/src/domain/data/README.md`（内容数据目录约定与常见文件速查）。
     - 更新 `README.md`、`CONTRIBUTING.md`：补充 `start.sh`、根 npm 命令、注释约定、目录速览与文档入口。
  3. 重点文件头注释：为 21 个缺少顶部说明的服务端文件补一句话职责注释，覆盖 `game/runtime.ts`、`game/llm-world-engine.ts`、`world-event-options.ts`、`ch3-mentor-guidance-runner.ts`、`monster/spell-content-service.ts`、`party-view.ts`、`private/public-creations.ts`、`task-confirmation.ts`，`routes/` 的管理内容与自建/公开创作路由，以及 `shared/` 的 auction-fair / post-golden / task-confirmation 视图与请求契约。
- 验证：
  - `npm run check`：在 `67e838a` 基线上通过（server + web `tsc --noEmit`；本档只改注释/文档/配置，不影响类型）
  - `npm run build`：通过
  - `npm run verify`：117/117 通过（首次运行遇源目录 `.code-graph/*.db-wal` 被外部进程写入导致只读复核失败；重跑通过，与 P0 基线一致）
  - `npm run verify:world`：48/48 通过
  - `npm run verify:scarce`：16/16 通过
  - `npm run verify:chronicle`：17/17 通过
  - `npm run verify:summary`：10/10 通过
  - `bash -n start.sh` 与 `bash start.sh --help`：通过
- 遗留/备注：
  - P2（CI、LICENSE 与治理、后台旧品牌文案统一评估）尚未开始。
  - 本档基于并行开发已提交的 `ff90e69`（传记升级）与 `67e838a`（久别回归摘要）之上，未改动其代码；根快捷命令与脚本索引已把新增专项脚本一并纳入。
  - 本机工作区另有并行开发中的未提交改动（如 `aspiration-lens`），不属于本档，未纳入本提交、仅在本地保留。

### 2026-12-23 · feat: 志向差异化解法（本次提交）

- 内容：
  - 新增 `server/src/domain/aspiration-lens.ts`（纯函数、零 IO、不激活休眠属性）：为 7 种志向定义 `preferredAttr / preferredIntents / hint / checkBonus`，并确定性生成同一张 V2 奇遇卡上的志向专属选项 `ASP`（严格受限于当下真实条件：无药材池不 `item_roll`、无在场真实 NPC 不 `relation_delta`）。
  - `checkAttr` 增加可选 `bonusMod` 参数，透明计入 `bonus` 与 `total`。
  - `free-encounter.ts` 在 `worldContext` 快照注入 `aspiration_lens`；在 `resolveFreeEncounter` 支持 `choiceId='ASP'`（服务端现场重算，不信前端参数，规则事实明确写入「志向『…』契合（检定 +2）」，与 A–D 完全共用 `settleWorldChoice` 原子事务与幂等键）。
  - `hostStatus.pendingFree` 实时投影 `aspirationChoice`；切换志向仅刷新当前/后续专属选项，绝不改写 `player_chronicle` 旧经历。前端决策坞高亮渲染「志向 · …」按钮。
- 涉及文件：新增 `server/src/domain/aspiration-lens.ts`、`scripts/verify-aspiration-lens.ts`；修改 `server/src/domain/check.ts`、`server/src/game/world-event-settlement.ts`、`server/src/game/free-encounter.ts`、`server/src/game/host-runner.ts`、`web/src/main.ts`、`web/src/style.css`。
- 验证：
  - `scripts/verify-aspiration-lens.ts`：10/10 通过
  - `scripts/verify-world-engine.ts`：48/48 通过
  - `server` `tsc --noEmit` & `web` `tsc --noEmit` + Vite 构建：通过
- 遗留/备注：无。

### 2026-12-23 · feat: 托管低风险授权边界（本次提交）

- 内容：
  - 新增纯函数模块 `server/src/domain/host-policy.ts`：默认全关（`allowSafeRetreat / allowSafeObserve / allowSafeClaim` 均为 `false`）。
  - 确立硬红线：拜师/委托、战斗、交情与恩怨、多步事件链、灵力气血消耗、状态变更、随机/稀缺物品、带检定选项、中高风险选项、以及带 `instanceId / chronicle` 的唯一待领战利品，无论如何开启授权一律强制暂停确认。
  - `llm_world_state` 新增 `auto_policy_json`（登记于 `REQUIRED_COLUMNS`），`autoPolicyOf / saveAutoPolicy` 与进度/摘要互不覆盖；`host-runner.ts` 按授权执行低风险项或自动领取普通待领物（满包立即暂停），并在 `hostStatus` 暴露 `autoPolicy` 与 `confirmReason`。
  - 前端右栏新增「托管授权边界」开关组与红线说明；决策坞显示「须本人确认」原因提示。
- 涉及文件：新增 `server/src/domain/host-policy.ts`、`scripts/verify-host-policy.ts`；修改 `server/src/db/schema.sql`、`server/src/db/driver.ts`、`server/src/db/repositories/llm-world-state-repo.ts`、`server/src/game/host-runner.ts`、`web/src/main.ts`、`web/src/style.css`。
- 验证：
  - `scripts/verify-host-policy.ts`：8/8 通过（含默认全关、安全观察/退避放行、全部硬红线强制暂停、唯一战利品强制确认、普通待领自动领取与重载一致）
  - `scripts/verify-world-engine.ts`：48/48 通过
  - `server` `tsc --noEmit` & `web` `tsc --noEmit` + Vite 构建：通过
- 遗留/备注：待下一批补齐 Codex 卡住的迟到回复不串卡专项断言，并跑全量 `verify-all.ts` 刷新验收报告。

### 2026-12-23 · test: 补齐迟到结果演绎防串卡与过期卡释放断言（本次提交）

- 内容：
  - 收紧 `free-encounter.ts` V1 旧分支 `UPDATE free_encounters` 条件，补齐 `AND status = 'pending'` 与 `changes === 1` 检查，与 V2 并发语义对齐。
  - `verify-world-engine.ts` 与 `verify-world-stories.ts` 新增两条专项断言：① 旧卡结果演绎在途时新卡落库，迟到演绎回复不得覆盖或污染新卡（`status='pending'`、`result_json=NULL`、`event_id` 保持不变）；② 过期卡在托管 `hostStep` 中自动释放、写入 `expired` 修仙纪留档且不阻塞后续推进。
- 涉及文件：`server/src/game/free-encounter.ts`、`scripts/verify-world-engine.ts`、`scripts/verify-world-stories.ts`。
- 验证：
  - `server` `tsc --noEmit`：通过（exit 0）
  - `scripts/verify-all.ts`：115 项功能断言与 50/50 世界引擎专项全部通过；末尾源目录只读复核因外部进程写入 `D:\weixin-mud\.code-graph\index.db-wal` 触发 `failed=1`（`total=116`，非本工程写入；未修改校验脚本排除规则，未用红报告覆盖基线 `docs/verify-report.json`）。
- 遗留/备注：如希望排除 `.code-graph` 后刷新 `docs/verify-report.json`（预计 119/119），确认后可调整 `scripts/verify-all.ts`。

### 2026-12-23 · feat: 故人深化与宿敌成长（本次提交）

- 内容：
  - 新增 `npc_bond_ledger` 表（登记于 `REQUIRED_TABLES`），沿用 `world_npcs.relation` 作为唯一关系权威分数，不另造第二套好感系统；每条变动强制绑定真实 `world_events.id`、单步限幅 `-10..+10`、幂等键防重放。
  - 新增 `server/src/game/npc-bonds.ts`：`bondTierOf` 区分「生死之交 / 故人知己 / 相熟之人 / 萍水相逢 / 心存芥蒂 / 结怨对手 / 宿敌死对头」；跨入关键档位自动写入 `player_chronicle`（`bond_ally` / `bond_rival`，仅写 `subject_id` 不碰 `sender_id`）；`listNpcBonds` 同步返回对方真实所在位置与存活/离场状态，严防跨玩家泄露。
  - 与 `world-event-settlement.ts`（`relation_delta` 同事务原子提交与回滚）及 `personal-letter.ts`（重逢留档 `delta=0`）联动；暴露只读接口 `GET /api/host/bonds`（绝不开放前端直接改好感的写接口）。
  - 前端右栏「修仙纪 · 尺素」旁新增「故人与宿敌」按钮与弹窗，展示身份档位、真实位置、交情分及每条可追溯事件与 `#factEventId`。
- 涉及文件：新增 `server/src/game/npc-bonds.ts`、`scripts/verify-npc-bonds.ts`；修改 `server/src/db/schema.sql`、`server/src/db/driver.ts`、`server/src/game/world-event-settlement.ts`、`server/src/game/personal-letter.ts`、`server/src/routes/host.ts`、`web/src/api/client.ts`、`web/src/main.ts`。
- 验证：
  - `scripts/verify-npc-bonds.ts`：10/10 通过（含限幅、幂等、挚友/宿敌隔离、NPC 真实移动同步、事务原子回滚与重载一致）
  - `scripts/verify-world-engine.ts`：50/50 通过
  - `server` `tsc --noEmit` & `web` `tsc --noEmit` + Vite 构建：通过
- 遗留/备注：「玩家的一生」文档规划的七项核心体验现已全部拥有可运行、可验证的第一版实现。

### 2026-12-23 · chore/ci/docs: 补齐根脚本与文档索引、新增 CI 工作流并修复待领单步偶发（本次提交）

- 内容：
  1. 根 `package.json`：补充 `"type": "module"`（消除直接跑 `scripts/*.ts` 时的 `MODULE_TYPELESS_PACKAGE_JSON` 警告），补齐 `verify:aspiration`、`verify:policy`、`verify:bonds` 及汇总命令 `verify:features`。
  2. 新增 `.github/workflows/ci.yml`：在 push / PR 上自动运行 `npm run check`、`npm run build`、`npm run verify`、`npm run verify:features` 与默认零网络 `npm run smoke`。
  3. 同步更新 `scripts/README.md`、`docs/ARCHITECTURE.md`、`docs/player-life-design.md`、`docs/codex-task-llm-random-world-engine.md` 的模块地图、脚本清单与状态口径。
  4. 顺手修复 `npm run verify:features` 实测暴露的两处稳定性问题：`host-runner.ts` 自动领取普通待领物后当步直接返回（不与同一步移动/遇敌混叠）；`scripts/verify-host-policy.ts` 显式清空初始背包并补充满包暂停断言（9/9）。
- 涉及文件：新增 `.github/workflows/ci.yml`；修改 `package.json`、`scripts/README.md`、`docs/ARCHITECTURE.md`、`docs/player-life-design.md`、`docs/codex-task-llm-random-world-engine.md`、`server/src/game/host-runner.ts`、`scripts/verify-host-policy.ts`。
- 验证：
  - `npm run check`：通过（server + web `tsc --noEmit`）
  - `npm run build`：通过（197ms）
  - `npm run verify:features`：72/72 全绿（零 ESM 警告）
  - `npm run smoke`：默认零网络通过
- 遗留/备注：`LICENSE`（属内部协作仓库法律选型）与后台管理旧名「天道无常」的统一评估留待团队人工拍板；真模型 `live-smoke.ts --run` 与 `3100` 真人浏览器交互走查按需执行。

### 2026-12-23 · chore: 统一后台管理页面品牌名为「仙途自衍」（本次提交）

- 内容：
  - 将 `server/src/routes/admin-*-page.ts` 共 9 个后台管理页面的 `<title>`、页眉与页脚中的旧品牌名「天道无常」统一改为「仙途自衍」（共 15 处）。
  - 保留 `server/src/domain/world-data.ts` 中属于角色台词的 `"天道无常，人道有常。"` 原文不动。
- 涉及文件：9 个 `server/src/routes/admin-*-page.ts`。
- 验证：`npm run check`、`npm run build` 通过；重启本地 `3100` 服务并用浏览器走查新功能交互。
- 遗留/备注：无。

### 2026-12-23 · feat: 骨龄、寿元与 NPC 年岁体系（第一阶段 · 混合流速与全链路联动）（本次提交）

- 内容：
  - 新增纯规则模块 `server/src/domain/age-lifespan.ts`：解冻 `18~35` 岁初始年龄，采用**混合流逝**（30 世界日 = 1 年，世界停走不补造年月 + 有效打坐 +1 月、入道 +3 月、炼气冲关 +4 月、筑基 +6 月、金丹/元婴/化神 +12 月）；按境界计算寿元上限（凡人 80 → 炼气 104~136 → 筑基 210~290 → 金丹 505~705 → 元婴 1000~1400 → 化神 1900~2700）并叠加灵根/体质微调与人生阶段（少年/风华/盛年/中年/暮年/大限将至）。
  - 新增延寿丹药「长青灵露」（+3 年）、「固元延寿丹」（+10 年）并加入回春药铺陈药师货单，凡丹延寿一生上限 60 年（超限先校验拒收、绝不扣丹）；破境自动更新寿元并输出增长播报。
  - 奇遇与托管红线：`world-event-options.ts` 与 `world-event-settlement.ts` 新增 `lifespan_cost` / `lifespan_gain`；`host-policy.ts` 将损寿/延寿纳入硬红线拦截；`host-runner.ts` 在余寿 ≤ 10 年时暂停警示 `lifespan_low`（第一阶段先轻后重，不删档坐化）。
  - 传记纪年、NPC 年岁与 AI 称呼联动：`player_chronicle` 新增可空列 `player_age`（同步登记 `schema.sql` 与 `driver.ts` `REQUIRED_COLUMNS`）；NPC 具备确定性初始年岁与凡人/修士寿元差异（随世界日同步长岁），投影到场景卡片、故人宿敌弹窗、久别摘要、故人来信与自由奇遇 / NPC 对话上下文（`age_cue` 严守 8192B 字节上限，超限时优先裁去）。
  - 前端左栏、右栏、场景头卡、传记弹窗、故人与宿敌弹窗、久别摘要弹窗及 `i18n.ts` / `style.css` 全面展示骨龄、寿元进度条、阶段徽标与 NPC 年岁。
- 涉及文件：新增 `server/src/domain/age-lifespan.ts`、`scripts/verify-age-lifespan.ts`；修改 `server/src/domain/types.ts`、`world-data.ts`、`data/shops.ts`、`actions/use.ts`、`actions/cultivate.ts`、`breakthrough.ts`、`cultivation/foundation-action.ts`、`cultivation/golden-action.ts`、`cultivation/expanded-action.ts`、`host-policy.ts`、`server/src/db/schema.sql`、`driver.ts`、`repositories/player-repo.ts`、`repositories/llm-world-state-repo.ts`、`server/src/game/runtime.ts`、`host-runner.ts`、`world-event-options.ts`、`world-event-settlement.ts`、`free-encounter.ts`、`ai-provider.ts`、`dialogue-context.ts`、`personal-letter.ts`、`npc-bonds.ts`、`return-summary.ts`、`scarce-resources.ts`、`web/src/panels/left.ts`、`right.ts`、`scene-card.ts`、`web/src/modals/biography.ts`、`bonds.ts`、`return-summary.ts`、`web/src/i18n.ts`、`api/types.ts`、`style.css`、`package.json`、`docs/ARCHITECTURE.md`、`scripts/README.md`。
- 验证：
  - `server` & `web` `tsc --noEmit` + Vite 构建：通过
  - `scripts/verify-age-lifespan.ts`：22/22 通过（连续两次运行全绿）
  - 全部专项（`scarce` 16 + `chronicle` 17 + `summary` 10 + `aspiration` 10 + `policy` 9 + `bonds` 10 + `age` 22）：94/94 通过
  - `scripts/verify-world-engine.ts`：50/50 通过
  - `scripts/verify-all.ts`：119/119 通过（含源目录 685183 文件与 941 哈希零变动）
- 遗留/备注：大限坐化与转世轮回闭环按约定留作第二阶段推进；第一阶段已有余寿 ≤ 10 年托管警示暂停与「大限将至」状态呈现。

### 2026-12-23 · feat: 托管日常「规则+大模型」随机念头与途中手记（本次提交）

- 内容：
  - 新增 `server/src/game/host-daily-ai.ts`：
    - **安全候选池与规则加权随机**：`travel`（游历）模式下构造 2~5 项合法无红线候选（沿路线前行、当地探查/细搜、随性绕道相邻地点、与在场清醒 NPC 搭话、顺道吐纳静修），结合角色五维性情与「此生所求」加权随机择行；低血量/低精力强制收束歇息，夜里绝不打扰睡下的 NPC，`explore` / `cultivate` 保持定点单焦点不破坏原节奏。
    - **快模型自主念头（`host_daily_intent`）**：走 `fast` 槽位与结构化 JSON 校验，按步数节流（默认每 3 步或踏入有熟人/异动的新地点）由模型在候选池内拍小板并附一句 6~48 字「起心动念」，越界/数字/强宣称/超时无缝回退规则。
    - **途中手记（`host_travel_note`）**：攒够数步（默认 4 步）已落库日常事实后，经 `fast` 槽位织写 1~2 句行旅小记，强制通过 `guardPolishedTextReason` 防幻觉闸门，不通过即静默跳过、不改事实。
  - 在 `ai-gateway.ts`、`ai-view.ts`、`ai-slots.ts`、`ai-budget.ts`、`ai-provider.ts` 完整登记两种新 `AI_KINDS`、只读视图、fast 槽位路由、独立日限额与降级说明；在 `config.ts` / `.env.example` 新增 `HOST_DAILY_AI_ENABLED`、`HOST_DAILY_INTENT_EVERY_STEPS`、`HOST_TRAVEL_NOTE_EVERY_STEPS`、`HOST_DAILY_AI_TIMEOUT_MS`。
  - 接入 `host-runner.ts`（`HostConfig.dailyAi` 开关、`HostLog` 新增 `thought` / `note` 与 `ruleFact`、`waitingText` 增「心念流转中…」与异步重入位置复核）及前端右栏「日常随机模拟」开关与叙事区「起心动念 / 途中手记（可展开原始规则事实）」样式。
- 涉及文件：新增 `server/src/game/host-daily-ai.ts`、`scripts/verify-host-daily-ai.ts`；修改 `server/src/shared/config.ts`、`.env.example`、`server/src/domain/ai-view.ts`、`server/src/game/ai-slots.ts`、`server/src/game/ai-budget.ts`、`server/src/game/ai-gateway.ts`、`server/src/game/ai-provider.ts`、`server/src/game/host-runner.ts`、`web/src/panels/right.ts`、`web/src/panels/narrative.ts`、`web/src/main.ts`、`web/src/style.css`、`package.json`、`docs/ARCHITECTURE.md`、`scripts/README.md`、`docs/verify-report.json`。
- 验证：
  - `npm run check`（server + web `tsc --noEmit`）与 `npm run build`（Vite 构建 321ms）：通过
  - `npm run verify:daily`：33/33 通过
  - `npm run verify:world`：50/50 通过
  - `npm run verify:features`（8 个专项合计）：127/127 通过
  - `npm run verify`（`verify-all.ts`）：119/119 通过（含源目录只读清单与哈希复核）
- 遗留/备注：无。

### 2026-12-23 · feat: 活世界 NPC 三合一升级（默认活世界开关、随机生活引擎与奇遇人物落户）（本次提交）

- 内容：
  1. **盘活现成活世界开关并修复生面孔抽点**：在 `server/src/shared/config.ts` 中默认开启 `NPC_SPAWN`、`NPC_DAILY_LIFE_ENABLED`、`NPC_SOCIAL_EXCHANGE_ENABLED`、`WORLD_EVOLUTION`、`SITUATION` 与新增的 `NPC_RANDOM_LIFE`（均保留 `=0` 显式关闭能力，`newWorld()` 仍不预置，保持纯领域 parity 零漂移）；修复 `world-tick.ts` 中 `spawnLocations()` 未排除受保护宗门地点导致生面孔长时间空转的问题，并将 `SPAWN_CHANCE` 调至 `0.15`。
  2. **永不枯竭的 NPC 随机生活引擎**：新增纯规则模块 `server/src/domain/npc-random-life.ts`，基于 `lod.draw` 确定性驱动全图清醒存活 NPC（固定卡司 / 生面孔路人 / 奇遇落户活人）按职业、身份、境界、时辰与地点持续演化单人生活态、同地双人随机互动（同步推进 `npc-ties` 交情）、以及午时世界级随机生活风闻；写入既有 `NpcState.activity`（自动落库零迁移）并经 `runtime.ts` 透出到场景快照；接入 `npc-daily-view.ts` 的 `dailyReplyFor` 兜底，支持任意活人被追问「在忙什么 / 近来如何」时结合其当下真实 `activity` 自然作答，且不抢占买卖/委托/拜师等功能意图。
  3. **打通「奇遇偶遇 → 世界活人」**：新增 `server/src/game/encounter-npc-materializer.ts` 并接入 `world-event-settlement.ts`，在单步有效人际互动或事件链收束时（跳过抽身离开、非人型幼兽与进行中的多步链），将原型人物以确定性动态 ID（`enc_<archetype>_<hash>`，绝不污染原型 ID）落户为持久活人（`NpcPersistentDef` 写入 `world_meta`、`world_npcs` 与 `npc_bond_ledger` 同事务提交，`afterCommit` 更新内存，失败完整回滚），支持全图游走、直接交谈、复遇叠加、故人与宿敌追踪、异地来信与重启持久；同步完善 `npc-registry.ts` 职业风味台词与 `llm-world-state-repo.ts` 传记动态人物姓名解析。
  4. **前端烟火气与夜半敲门**：升级 `web/src/panels/scene-card.ts`、`web/src/main.ts` 与 `web/src/style.css`，新增「此地烟火」实时活计展示条与夜半 `doors` 敲门/叫醒交互。
- 涉及文件：新增 `server/src/domain/npc-random-life.ts`、`server/src/game/encounter-npc-materializer.ts`、`scripts/verify-npc-living-world.ts`；修改 `server/src/shared/config.ts`、`.env.example`、`server/src/domain/types.ts`、`server/src/domain/world-tick.ts`、`server/src/domain/npc-registry.ts`、`server/src/game/runtime.ts`、`server/src/game/world-event-settlement.ts`、`server/src/db/repositories/llm-world-state-repo.ts`、`web/src/panels/scene-card.ts`、`web/src/main.ts`、`web/src/style.css`、`package.json`、`docs/verify-report.json`。
- 验证：
  - `npm run check`（server + web `tsc --noEmit`）与 `npm run build`（Vite 构建 217ms）：通过
  - `npm run verify:living`：16/16 通过
  - `npm run verify:world`：50/50 通过
  - `npm run verify:features`（9 个专项合计）：143/143 全绿
  - `npm run verify`（`verify-all.ts`）：118/118 通过（含源目录只读清单与哈希零变动）
- 遗留/备注：无。

### 2026-12-24 · feat: 渐进随机世界阶段一 · 动态 NPC 扩展（开放古风命名 + 落户冻结人设档案 + 全链路反哺）（本次提交）

- 内容：
  1. **开放奇遇原型人物命名与白描提示**：扩充 V2 奇遇协议（`free-encounter.ts`、`world-event-options.ts`、`ai-provider.ts`），在保留 8 类地区合法原型边界的前提下，放行 2~4 字合法古风中文新名（新增 `isValidDynamicNpcName`，严格拦截泛称、数字、系统词、与静态 NPC 或其他已落户活人重名；多步事件链延续时锁定旧名）以及可选 `persona_hint`（≤36 字白描，传递至 `ActiveChain` 并在收束落户时继承）。
  2. **落户深化人设档案（`npc_persona_seed`）**：在 `types.ts`、`npc-identity.ts` 为 `NpcPersistentDef` 扩展可选持久化字段 `dossier`（`appearance / speechStyle / backstory / obsession / source / seededAtTick`）与只读入口 `dossierOf`；在 `ai-view.ts`、`ai-gateway.ts`、`ai-budget.ts`、`ai-slots.ts`、`ai-provider.ts` 完整登记 `npc_persona_seed`（`fast` 槽位、结构化 JSON、每日共享预算 24、每名新活人幂等只深化一次）。事务内先落确定性规则兜底档案，提交后再经 `enrichDynamicNpcDossier` 异步深化并严格校验防幻觉，绝不改动已冻结的 `identity` 与 `personality`。
  3. **反哺对话、来信、羁绊与再遇奇遇**：`dialogue-context.ts` 将冻结档案注入 `voice.hint` 与 `past`；`personal-letter.ts` 在异地故人来信中自然带入其 `obsession`；`free-encounter.ts` 的 `worldContext` 为在场落户活人透出 `appearance / speech_style / obsession` 与已占名字表；`npc-bonds.ts` 与前端 `web/src/modals/bonds.ts` 展示活人印象、口吻、前尘与所求。
- 涉及文件：新增 `scripts/verify-dynamic-npc.ts`；修改 `server/src/domain/types.ts`、`server/src/domain/npc-identity.ts`、`server/src/domain/ai-view.ts`、`server/src/db/repositories/llm-world-state-repo.ts`、`server/src/game/ai-gateway.ts`、`server/src/game/ai-budget.ts`、`server/src/game/ai-slots.ts`、`server/src/game/ai-provider.ts`、`server/src/game/world-event-options.ts`、`server/src/game/world-event-settlement.ts`、`server/src/game/encounter-npc-materializer.ts`、`server/src/game/free-encounter.ts`、`server/src/game/dialogue-context.ts`、`server/src/game/personal-letter.ts`、`server/src/game/npc-bonds.ts`、`web/src/modals/bonds.ts`、`package.json`、`docs/PROGRESS.md`。
- 验证：
  - `npm run check`（server + web `tsc --noEmit`）与 `npm run build`（Vite 构建 313ms）：通过
  - `npm run verify:npc`：16/16 通过
  - `npm run verify`（`verify-all.ts`）：通过
  - `npm run verify:world`：通过
  - `npm run verify:features`（10 个专项全套）：通过
- 遗留/备注：后续按计划依次推进阶段二（人物命格与成长词条）、阶段三（小镇随机风貌与时局）、阶段四（宗门风波与随机江湖小宗门）。

### 2026-12-24 · feat: 渐进随机世界阶段二 · 人物命格与成长词条（先天伏笔 + 后天历练烙印 + 全链路反哺）（本次提交）

- 内容：
  1. **数据表与纯规则模型**：在 `schema.sql` / `driver.ts` 新增幂等表 `player_traits`（零改动 `rollCharacter()` 与 `players` 表）；新增纯函数模块 `server/src/domain/player-traits.ts`，确立「1 先天 + 最多 4 后天」上限与严格数值硬钳制（单条检定修正 `-1..+2`、所有词条累计检定修正 `-3..+3`；单条托管权重偏移 `-10..+15`、累计 `-20..+25`），提供先天/破境/羁绊/历劫四类确定性规则草稿与 `validateTraitCopy` 防幻觉文本校验。
  2. **大模型执笔（`player_trait_forge`）与词条服务**：在 `ai-view.ts`、`ai-gateway.ts`、`ai-budget.ts`、`ai-slots.ts`、`ai-provider.ts` 完整登记 `player_trait_forge`（`fast` 槽位、结构化 JSON、个人日限额 16）；新增 `server/src/game/player-traits-service.ts`，规则数值先落库，AI 仅深化古风名称/来历批注/前尘伏笔（幂等、绝不改动 `mods_json`、失败静默保留规则文案），支持遗忘后天词条腾位（先天禁止遗忘）。
  3. **里程碑触发与全链路反哺**：`runtime.ts` 破境同事务授予破境词条并在提交后异步深化；`npc-bonds.ts` 跨入生死之交/宿敌死对头授予羁绊词条；`world-event-settlement.ts` 奇遇大成功或重伤残血触发历劫词条；`free-encounter.ts` 将词条与前尘伏笔注入奇遇上下文并在 `checkAttr` 透明叠加词条检定修正；`host-daily-ai.ts` 将词条偏好接入游历候选权重与日常念头上下文。
  4. **接口与前端呈现**：在 `routes/host.ts` 新增 `GET /api/host/traits`、`POST /api/host/traits/forge`、`POST /api/host/traits/dismiss`；`host-runner.ts` 在 `hostStatus` 投影 `traitsView`；前端 `web/src/panels/left.ts`、`main.ts`、`api/client.ts` 新增「命格与历练词条」展示区及「演命 / 忘」交互。
- 涉及文件：新增 `server/src/domain/player-traits.ts`、`server/src/game/player-traits-service.ts`、`scripts/verify-player-traits.ts`；修改 `server/src/db/schema.sql`、`server/src/db/driver.ts`、`server/src/db/repositories/llm-world-state-repo.ts`、`server/src/domain/ai-view.ts`、`server/src/game/ai-gateway.ts`、`server/src/game/ai-budget.ts`、`server/src/game/ai-slots.ts`、`server/src/game/ai-provider.ts`、`server/src/game/free-encounter.ts`、`server/src/game/world-event-settlement.ts`、`server/src/game/npc-bonds.ts`、`server/src/game/host-daily-ai.ts`、`server/src/game/host-runner.ts`、`server/src/game/runtime.ts`、`server/src/routes/host.ts`、`web/src/api/client.ts`、`web/src/panels/left.ts`、`web/src/main.ts`、`package.json`、`docs/PROGRESS.md`。
- 验证：
  - `npm run check`（server + web `tsc --noEmit`）与 `npm run build`（Vite 构建 217ms）：通过
  - `npm run verify:traits`：20/20 通过
  - `npm run verify`（`verify-all.ts`）：通过
  - `npm run verify:world`：通过
  - `npm run verify:features`（11 个专项全套）：全部通过
- 遗留/备注：后续按计划依次推进阶段三（小镇随机风貌与时局）、阶段四（宗门风波与随机江湖小宗门）。

### 2026-12-24 · feat: 渐进随机世界阶段三 · 小镇随机风貌与时局（3 日周期全服共享 + 世界变量加权 + 全链路反哺）（本次提交）

- 内容：
  1. **数据表与纯规则模型**：在 `schema.sql` / `driver.ts` 新增幂等表 `town_gazettes`（主键 `(town_id, cycle)`，每 3 世界日一周期、全服共享防重复刷 Token）；新增纯规则模块 `server/src/domain/town-gazette.ts`，覆盖青石镇、河湾村、云集坊市、柳溪镇 4 大城镇区域及 6 类时局种子（草木丰茂/行商云集/夜雾生寒/江湖客聚/灵气微潮/市井清淡），结合 `world.vars`（繁荣度/商路安全/粮压/黑风寨实力 `bandit_power`）加权确定性抽签，提供温和数值修正与 `validateGazetteCopy` 防幻觉文本校验。
  2. **大模型执笔（`town_gazette`）与服务层**：在 `ai-view.ts`、`ai-gateway.ts`、`ai-budget.ts`、`ai-slots.ts`、`ai-provider.ts` 完整登记 `town_gazette`（`fast` 槽位、结构化 JSON、共享日限额 24）；新增 `server/src/game/town-gazette-service.ts`，规则镇志同步先落库，AI 采风全服幂等只润色当期标题/街景白描/两条茶馆流言，绝不改动时局种子与数值修正，失败静默回退规则版。
  3. **全链路反哺与规则生效**：`free-encounter.ts` 将当期镇志注入奇遇上下文并透明叠加当地时局检定助力（`exploreCheckMod`）；`world-event-settlement.ts` 在奇遇修为/灵石结算中透明应用 `cultBonusPct` / `stonesBonusPct`；`dialogue-context.ts` 与 `chapter-context.ts` 在不突破 8192B 硬上界的前提下将当期小镇流言融入镇上 NPC 自由对话；`host-daily-ai.ts` 接通小镇权重偏移与日常念头上下文。
  4. **接口与前端呈现**：`routes/host.ts` 新增 `GET /api/host/town-gazette` 与 `POST /api/host/town-gazette/refresh`；`host-runner.ts` 在 `hostStatus` 投影 `townGazette`；前端 `web/src/panels/scene-card.ts`、`main.ts`、`api/client.ts` 在场景头卡渲染「近日风貌」、规则效果提示、两条茶馆流言及「采风」按钮。
- 涉及文件：新增 `server/src/domain/town-gazette.ts`、`server/src/game/town-gazette-service.ts`、`scripts/verify-town-gazette.ts`；修改 `server/src/db/schema.sql`、`server/src/db/driver.ts`、`server/src/domain/ai-view.ts`、`server/src/game/ai-gateway.ts`、`server/src/game/ai-budget.ts`、`server/src/game/ai-slots.ts`、`server/src/game/ai-provider.ts`、`server/src/game/chapter-context.ts`、`server/src/game/dialogue-context.ts`、`server/src/game/free-encounter.ts`、`server/src/game/world-event-settlement.ts`、`server/src/game/host-daily-ai.ts`、`server/src/game/host-runner.ts`、`server/src/routes/host.ts`、`web/src/api/client.ts`、`web/src/panels/scene-card.ts`、`web/src/main.ts`、`package.json`、`docs/PROGRESS.md`。
- 验证：
  - `npm run check`（server + web `tsc --noEmit`）与 `npm run build`（Vite 构建 249ms）：通过
  - `npm run verify:town`：12/12 通过
  - `npm run verify`（`verify-all.ts`）：通过
  - `npm run verify:world`：通过
  - `npm run verify:features`（12 个专项全套）：全部通过
- 遗留/备注：后续进入最终阶段四（宗门动态风波 + 江湖随机中小宗门/洞府势力）。

### 2026-12-24 · feat: 渐进随机世界阶段四 · 宗门随机化（核心宗门周期风波 + 江湖随机中小宗门与洞府）（本次提交）

- 内容：
  1. **数据表与纯规则模型**：在 `schema.sql` / `driver.ts` 新增幂等表 `sect_affairs`（主键 `(sect_id, cycle)`，每 4 世界日一周期）、`dynamic_sects`（每世界按 `worldSeed` 确定性在边地锚点生成 3 座、上限 4 座，不改主线地图拓扑）与 `dynamic_sect_relations`（记录玩家对各随机小宗门的立场 `-20..+20`、累计拜访与每日一次防刷）；新增纯规则模块 `server/src/domain/dynamic-sects.ts`，定义 5 类核心宗门风波与 5 流派 × 3 倾向的江湖中小宗门规则骨架及防重名/防幻觉校验器。
  2. **大模型执笔（`sect_affair_gen` / `dynamic_sect_forge`）与服务层**：在 `ai-view.ts`、`ai-gateway.ts`、`ai-budget.ts`、`ai-slots.ts`、`ai-provider.ts` 完整登记两种新 `AI_KINDS`（均走 `fast` 槽位、结构化 JSON、共享预算）；新增 `server/src/game/dynamic-sects-service.ts`，规则版先落库，AI 深化幂等冻结且绝不改规则骨架与数值修正；提供 `visitDynamicSect` 原子事务互动（拜山论道 / 以礼相交 / 登门切磋），校验锚点位置、准入境界与每日一次防刷，经 `checkAttr`（自动叠加阶段二词条加值）与 `grantInTransaction` 结算并写入修仙纪。
  3. **全链路反哺与结算微调**：`free-encounter.ts` 将当期核心宗门风波与锚点江湖小宗门（含玩家当前立场）注入奇遇上下文并叠加风波检定助力；`world-event-settlement.ts` 透明叠加核心宗门风波修为/灵石比例增益（严格向下取整，不破坏小额精确断言）；`dialogue-context.ts` 与 `chapter-context.ts` 在 8192B 硬上界内将宗门风波融入宗门 NPC 自由对话；`llm-world-state-repo.ts` 在 `recentDecisions` 排除 `dynamic_sect_visit`。
  4. **接口与前端呈现**：`routes/host.ts` 新增 `/host/sect-affair`、`/host/sect-affair/refresh`、`/host/dynamic-sects`、`/host/dynamic-sects/forge`、`/host/dynamic-sects/visit`；`host-runner.ts` 在 `hostStatus` 投影 `sectAffair`、`localDynamicSect`、`dynamicSects`；前端 `web/src/panels/scene-card.ts`、`main.ts`、`api/client.ts` 在场景头卡渲染「宗门风波（含问讯）」与「隐世宗门（含打探、拜山论道、以礼相交、登门切磋）」。
- 涉及文件：新增 `server/src/domain/dynamic-sects.ts`、`server/src/game/dynamic-sects-service.ts`、`scripts/verify-dynamic-sects.ts`；修改 `server/src/db/schema.sql`、`server/src/db/driver.ts`、`server/src/db/repositories/llm-world-state-repo.ts`、`server/src/domain/ai-view.ts`、`server/src/game/ai-gateway.ts`、`server/src/game/ai-budget.ts`、`server/src/game/ai-slots.ts`、`server/src/game/ai-provider.ts`、`server/src/game/chapter-context.ts`、`server/src/game/dialogue-context.ts`、`server/src/game/free-encounter.ts`、`server/src/game/world-event-settlement.ts`、`server/src/game/host-runner.ts`、`server/src/routes/host.ts`、`web/src/api/client.ts`、`web/src/panels/scene-card.ts`、`web/src/main.ts`、`package.json`、`docs/PROGRESS.md`。
- 验证：
  - `npm run check`（server + web `tsc --noEmit`）与 `npm run build`（Vite 构建 229ms）：通过
  - `npm run verify:sects`：15/15 通过
  - `npm run verify:world`：50/50 通过
  - `npm run verify:features`（全部 13 个专项）：全绿通过
  - `npm run smoke`（默认零网络）：通过
  - `npm run verify`（`verify-all.ts`）：116/116 业务与世界引擎断言全部通过（末尾源目录只读复核偶遇外部索引进程触碰 `D:\weixin-mud\.code-graph\*.db-wal`）
- 遗留/备注：「规则 + 大模型」渐进随机世界四阶段扩展至此全部收官。

### 2026-12-24 · chore/docs: 补齐四阶段端到端演练脚本、跨模型校验微调与 Thinking/超时文档（本次提交）

- 内容：
  1. 新增 `scripts/demo-random-world.ts`（`npm run demo:world` 零 Token 拟真模拟 / `npm run demo:world:live` 接入 `.env` 真模型实测），以六幕连贯体验串联动态 NPC 落户、先天/破境/宿敌词条、小镇风貌流言、核心宗门风波与江湖随机小宗门拜山。
  2. 跨模型防误杀微调：统一收准 `player-traits.ts`、`town-gazette.ts`、`dynamic-sects.ts`、`encounter-npc-materializer.ts` 的中文量词过滤口径（聚焦真实数值/资源量词，不误杀「炼气一层」「一件旧衣」等通用表达）、自动剥离外层书名号/引号并适度放宽白描字数上限，提升 DeepSeek / GPT / Gemini / Claude / Qwen 等多模型通用首过率；同步微调 `ai-provider.ts` 中 `SYSTEM_PLAYER_TRAIT_FORGE` 提示词。
  3. 完善文档：在 `docs/ARCHITECTURE.md` 补充「多模型接入、Thinking（思考模型）策略与各链路超时表」及完整 13 项专项/演练命令索引；在 `.env.example` 补齐 `AI_DIALOGUE_TIMEOUT_MS`、`AI_REASONING_OFF`、`AI_REASONING_LOW_MODELS` 说明。
- 涉及文件：新增 `scripts/demo-random-world.ts`；修改 `server/src/domain/player-traits.ts`、`server/src/domain/town-gazette.ts`、`server/src/domain/dynamic-sects.ts`、`server/src/game/encounter-npc-materializer.ts`、`server/src/game/ai-provider.ts`、`package.json`、`.env.example`、`docs/ARCHITECTURE.md`、`docs/PROGRESS.md`。
- 验证：
  - `npm run check`、`npm run verify:npc`（16/16）、`npm run verify:traits`（20/20）、`npm run verify:town`（12/12）、`npm run verify:sects`（15/15）：全部通过
  - `npm run demo:world`（模拟 8/8）与 `npm run demo:world:live`（真实 DeepSeek 全六幕 7/7）：全部通过
- 遗留/备注：无。

### 2026-12-24 · refactor/docs: 全随机世界模块统一接入风格闸门与开关中枢，补齐模块化使用手册（本次提交）

- 内容：
  1. 新增纯域模块 `server/src/domain/world-style-guards.ts`（默认 `xianxia_gufeng` 仙侠古风），提供 `WorldStyleProfile`、`createWorldStyleProfile`、`registerWorldStyle`、`activeWorldStyle`、精准中文数值防幻觉闸门（放行「一枚旧符」「十年前」等文学量词，拦截「增加三点修为」「五块灵石」等真实数值幻觉）与统一命名校验；全部 7 个随机世界/叙述模块及 `ai-provider.ts` 提示词均统一接入。
  2. 新增模块开关与参数中枢 `server/src/shared/world-modules.ts` 与只读诊断接口 `GET /api/host/modules`，支持按模块独立开关（`WORLD_MOD_*` / `HOST_DAILY_AI_ENABLED`）及周期/数量参数微调（`WORLD_TOWN_GAZETTE_CYCLE_DAYS` / `WORLD_SECT_AFFAIR_CYCLE_DAYS` / `WORLD_DYNAMIC_SECT_COUNT`），关闭任一模块 AI 时静默回退规则底座。
  3. 新增 `scripts/soak-hallucination-memory.ts`（`npm run soak:hm`）用于长程真模型防幻觉与记忆压测（双模型实测 8 分钟零漏网幻觉、探针 100% 通过）。
  4. 新增完整手册 `docs/WORLD_MODULAR_GUIDE.md` 并同步更新 `.env.example`、`docs/ARCHITECTURE.md` 与 `docs/PROGRESS.md`。
- 涉及文件：新增 `server/src/domain/world-style-guards.ts`、`server/src/shared/world-modules.ts`、`scripts/soak-hallucination-memory.ts`、`docs/WORLD_MODULAR_GUIDE.md`；修改 `server/src/domain/player-traits.ts`、`server/src/domain/town-gazette.ts`、`server/src/domain/dynamic-sects.ts`、`server/src/game/encounter-npc-materializer.ts`、`server/src/game/player-traits-service.ts`、`server/src/game/town-gazette-service.ts`、`server/src/game/dynamic-sects-service.ts`、`server/src/game/host-daily-ai.ts`、`server/src/game/free-encounter.ts`、`server/src/game/ai-provider.ts`、`server/src/routes/host.ts`、`scripts/verify-player-traits.ts`、`package.json`、`.env.example`、`docs/ARCHITECTURE.md`、`docs/PROGRESS.md`。
- 验证：
  - `npm run check`、`npm run build`：通过
  - `npm run verify:features`（全部 13 个专项，含模块化诊断/开关/自定义题材派生断言）：全部通过
  - `npm run verify:world`：50/50 通过
- 遗留/备注：无。

### 2026-12-24 · feat: 打通手动行动触发主奇遇（异步不阻塞）与奇遇反推宏观世界演化（`world_shift` + `persistBatch` 级联）（本次提交）

- 内容：
  1. **手动行动接入主奇遇机缘槽（异步不阻塞）**：`routes/game.ts` 的 `POST /api/action` 为手动行动传入 `tickEventGauge` 回调（`move` +3、`explore/search/hunt` +2、`cultivate/meditate/rest` +1），并在活跃行旅/探查动作（`move/explore/search/hunt`）满机缘后通过 `host-runner.ts#maybeTriggerManualWorldEvent` 在后台异步发起 V2 提案（歇息/闭关仅累计机缘不打断静修），共享并发锁、等待态与失败回退固定池，不阻塞 `/api/action` 返回；响应附带 `worldEventTriggered` 与 `worldEngineGauge`，前端 `web/src/main.ts` 收到后非阻塞轻提示并在 900ms 后快刷新弹出决策坞。
  2. **受限宏观世界变局原语（`world_shift`）**：新增纯域模块 `server/src/domain/world-shift.ts`，按当前地点区域白名单限定可改动的公开世界变量（`<varKey>:up|down`），单步硬限幅 ±1 / ±2 / ±3、单玩家单世界日累计上限 6 点（记于 `world_meta` 同事务原子提交与回滚），对外零原始数字；同步接入 `world-event-options.ts`、`free-encounter.ts` 严格校验、`ai-provider.ts` V2 提示词、`host-policy.ts` 托管硬红线与 `web/src/i18n.ts` 中文展示。
  3. **打通 `persistBatch` 级联传播**：在 `runtime.ts` 新增 `publishWorldEncounterEvents`（复用 `commitAtomically` + `persistBatch` + `saveWorldDelta` + `dispatchCognition`，不二次润色、不触发 `worldTick` 生命周期边界），在 `free-encounter.ts` 结算提交后统一发布 `world_shift` 与 `rumor_add` 公开/场景事件，使在场清醒 NPC 真实观察并沉淀知识、跨档与势力变动自动写入 `evolutionReceipt` 并进入共享 `world.questOpportunities` 供后续其他玩家承接。
  4. **新增专项验收**：新增 `scripts/verify-manual-world-shift.ts`（`npm run verify:world-shift`）并纳入 `verify:features`。
- 涉及文件：新增 `server/src/domain/world-shift.ts`、`scripts/verify-manual-world-shift.ts`；修改 `server/src/game/llm-world-engine.ts`、`server/src/game/host-runner.ts`、`server/src/routes/game.ts`、`server/src/game/runtime.ts`、`server/src/game/world-event-options.ts`、`server/src/game/world-event-settlement.ts`、`server/src/game/free-encounter.ts`、`server/src/domain/host-policy.ts`、`server/src/game/ai-provider.ts`、`web/src/i18n.ts`、`web/src/main.ts`、`package.json`、`docs/PROGRESS.md`。
- 验证：
  - `npm run check`（server + web `tsc --noEmit`）与 `npm run build`（Vite 构建 226ms）：通过
  - `npm run verify:world-shift`：25/25 通过
  - `npm run verify:features`（全部 14 个专项全套）：全部通过
  - `npm run verify`（`verify-all.ts`）：118/118 通过（0 失败，含源目录只读清单与哈希零变动）
- 遗留/备注：无。

### 2026-12-24 · fix: 全面修复人物 / NPC / 随机奇遇 / 全局大事件跨模块一致性并打通全局脉搏联动（本次提交）

- 内容：
  1. **P0 修复（3 处）**：
     - 动态 NPC 年岁唯一真相：`server/src/domain/age-lifespan.ts` 的 `npcAgeProfileOf` 优先读取 `w.npcDefs[npcId].identity.age0` 与 `birthTick`，彻底消除动态活人人设档案与场景卡/羁绊/来信/自由对话年岁不一致问题；
     - 未命名原型奇遇防串改：`server/src/game/encounter-npc-materializer.ts` 在更新已落户活人前严格校验 `isNpcAliveAt(w, npcId, p.loc) && !departed`，若未显式命名且默认名已被异地/已故活人占用则改选同原型未占用候选名，绝不跨地或对已故 NPC 改写关系；
     - 场景卡片活计「认人」遮蔽：`server/src/game/runtime.ts` 快照投影 `activity` 经 `maskNarration(..., unknownNamePairs)` 脱敏，未相识前不再泄漏陌生 NPC 真名。
  2. **P1 修复（3 处）**：
     - 夜间入睡门禁统一：`free-encounter.ts`（`aliveNpcsAt` / `aspirationChoiceFor`）、`llm-world-engine.ts`（`stillValid`）与 `world-inquiry.ts`（`inquiryFor`）统一补齐 `hiddenAsleep` 过滤，与主快照、托管日常一致；
     - 全系统人名防撞与未在场拦截：`free-encounter.ts` 拆分静态 NPC `·` 短名防撞，并将已落户动态活人及异地小宗门掌门纳入 `takenDynamicNames` 与 `unlisted_name` 校验；`dynamic-sects.ts` / `dynamic-sects-service.ts` 同步校验小宗门掌门不得与已落户动态活人重名；
     - 奇遇/羁绊与 NPC 对话记忆双轨同步：`npc-bonds.ts#recordBondLedgerInTx` 同事务将羁绊事件沉淀至 `world_npcs.memory`（经 `afterCommit` 更新内存，失败完整回滚），并在 `dialogue-context.ts` 扩充相关回忆主题词，奇遇相助/结怨/重逢后立即对话即可真实召回。
  3. **P2 全局大事件联动与稀缺资源补给**：
     - 新增共享只读脉搏模块 `server/src/game/world-pulse.ts`，统一汇总活跃本地异变（`domain/incident.ts`）、开启 `LGE_WORLD_INCIDENT` 时本人有权知晓的活跃大型世界事件（`worldIncidentView`）、局势层（`w.situation` 势力关系与府衙告示）及当地开放稀缺资源；
     - 同步接入 `free-encounter.ts`、`town-gazette-service.ts`、`dynamic-sects-service.ts`、`dialogue-context.ts`（`chapter-context.ts` 新增 `global_pulse` 来源，严守 8192B 上界）、`return-summary.ts`（新增只读 `globalAlerts`）与 `host-daily-ai.ts`；
     - 在 `scarce-resources.ts` 新增 `replenishPeriodicScarceResource`（`day >= 5` 且无开放项时按 4 日周期确定性补给）与 `listOpenScarceAtLocation`。
  4. **新增跨系统一致性专项验收**：新增 `scripts/verify-cross-consistency.ts`（`npm run verify:consistency` 并纳入 `verify:features`），34 项断言端到端覆盖全部 P0/P1/P2 边界。
- 涉及文件：新增 `server/src/game/world-pulse.ts`、`scripts/verify-cross-consistency.ts`；修改 `server/src/domain/age-lifespan.ts`、`server/src/domain/dynamic-sects.ts`、`server/src/domain/world-style-guards.ts`、`server/src/game/encounter-npc-materializer.ts`、`server/src/game/runtime.ts`、`server/src/game/free-encounter.ts`、`server/src/game/llm-world-engine.ts`、`server/src/game/world-inquiry.ts`、`server/src/game/npc-bonds.ts`、`server/src/game/world-event-settlement.ts`、`server/src/game/dialogue-context.ts`、`server/src/game/chapter-context.ts`、`server/src/game/town-gazette-service.ts`、`server/src/game/dynamic-sects-service.ts`、`server/src/game/return-summary.ts`、`server/src/game/host-daily-ai.ts`、`server/src/game/scarce-resources.ts`、`server/src/game/ai-provider.ts`、`package.json`、`docs/PROGRESS.md`、`scripts/README.md`。
- 同步优化：在不放宽任何防幻觉红线的前提下，将 `free-encounter.ts#invalidProse` 接入 `world-style-guards.ts` 精准数值闸门（消除「一块青石/一枚旧符」等景物量词误杀，同时补强倒序「灵石两枚」及「一枚疗伤丹」硬拦截）并收紧 `SYSTEM_WORLD_PROPOSAL` 与镇志/宗门提示词契约；真模型 2 分钟压测 V2 奇遇首过率由 **35.3%（6/17）** 提升至 **84.6%（11/13）**，漏网幻觉仍为 **0**，记忆与防诱导探针 **8/8** 全通过。
- 验证：
  - `npm run check`（server + web `tsc --noEmit`）与 `npm run build`（Vite 构建 331ms）：通过
  - `npm run verify:consistency`：34/34 通过
  - `npm run verify:features`（全部 15 个专项）：全绿通过
  - `npm run verify:world`：50/50 通过
  - `npm run verify`（`verify-all.ts`）：119/119 通过（0 失败，含源目录只读清单与哈希复核）
  - `npm run smoke`（默认零网络）：通过
- 遗留/备注：无。

### 2026-12-25 · feat: 多人联机社交、大型全服/宗门世界事件界面化、隐世家族与跨势力「破隐出世」战役（本次提交）

- 内容：
  1. **阶段一 · 多人联机基础（账号绑定/切换/改名 + 跨地点传音玉简）**：
     - 后端新增 `server/src/game/world-chat-service.ts` 与 `world_chat_messages` 表，并在 `routes/extensions.ts` 开放 `GET /api/world-chat`、`POST /api/world-chat`，支持全服（`world`）、同门（`sect:<sectId>`，按权威 `isSectMember` 鉴权）与隐世家族客卿（`clan:<clanId>`，要求 `discovered=1 AND standing>=8`）跨地点传音，内置 120 字上限、2 秒限频（429）与不可见字符清洗；
     - 前端新增 `web/src/modals/account.ts`（顶栏「绑定邮箱/账号」入口：游客原存档绑定邮箱、注册新号、登录切换账号与修改道号，复用 `/api/auth/*`、`/api/me`、`/api/character/name`）与右栏可折叠 `web/src/panels/world-chat.ts`「传音玉简」面板。
  2. **阶段二 · 全服/宗门大型世界事件界面化与好友服节奏缩放**：
     - `server/src/shared/config.ts` 新增 `WORLD_INCIDENT_WINDOW_SCALE`（默认 `1`，安全钳制 `[0.0005, 1]`；`.env.example` 推荐好友服设为 `0.05` ≈ 2.4~3.6h），同步接入 `domain/world-incident/rules.ts`、`db/repositories/world-incident-repo.ts` 与 `game/world-incident-runtime.ts`，保持原模板验证与默认 48~72h 行为零破坏；
     - 前端新增统一「天下大势 · 跨势力战役」面板 `web/src/panels/world-incidents.ts`，渲染 `snapshot.worldIncidentUi` 卡片、阶段合力进度条与可执行控件，并在久别摘要弹窗 `web/src/modals/return-summary.ts` 补齐 `globalAlerts` 播报。
  3. **阶段三 · 隐世家族体系（半隐匿门禁 + 多人引荐拜帖 + 客卿密托 + AI 底蕴深化）**：
     - 新增纯规则模块 `server/src/domain/hidden-clans.ts` 与服务 `server/src/game/hidden-clans-service.ts`（新增 `hidden_clans`、`hidden_clan_relations` 表，按 `worldSeed` 确定性生成 3 座姓氏/前缀/流派互不碰撞的隐世家族，锚定山林/望云坡/黑水泽外沿）；
     - 严格零剧透边界：未识破且未破隐出世的家族绝不下发名称/家主/长老，仅在锚点呈现模糊隐阵波动；支持「神识察微/线索识破」、客卿玩家当面签发「引荐拜帖」带好友识破、`pay_respect / secret_errand / consult_lore` 每日客卿互动与原子物资扣发；
     - 完整登记 `hidden_clan_forge`（`ai-view.ts`、`ai-budget.ts`、`ai-gateway.ts`、`ai-provider.ts`、`ai-slots.ts`、`world-modules.ts` `WORLD_MOD_HIDDEN_CLANS_AI`），同步接入 `free-encounter.ts`（仅注入当前地点已识破家族 + 防未识破家主名泄漏守卫）与 `llm-world-state-repo.ts` 编年史过滤；前端场景卡与右栏完整呈现隐阵察微、客卿互动与同地引荐按钮。
  4. **阶段四 · 破隐出世跨势力大型战役（隐世家族 × 宗门 × 全服协同）**：
     - 新增 `server/src/game/clan-campaigns-service.ts`（新增 `clan_campaigns`、`clan_campaign_contribs` 表），实现 2 套动态危机模板（灵脉异动 `hidden_clan_vein_aid_v1` / 匪患蔓延 `hidden_clan_bandit_truce_v1`）、开启时事务内自动将对应隐世家族置为全服破隐出世（`revealed_globally=1`）；
     - 四阶段协同推进（`rumor → investigation → preparation → confrontation → settled`），严格执行单人阶段上限（`target > perActorCap`）、幂等键重放保护、每阶段 ≤50% 规则 NPC 支援、三阵营立场选择（`clan / neutral / sect`）与 `WORLD_INCIDENT_WINDOW_SCALE` 时限缩放；
     - 结算原子联动 `world.vars`、`w.situation`（关联/竞争宗门关系）、参与玩家隐世家族声望、`world_events`、`world-pulse.ts` 与 `player_chronicle`，支持战役落幕后幂等领取功赏。
- 涉及文件：新增 `server/src/game/world-chat-service.ts`、`server/src/domain/hidden-clans.ts`、`server/src/game/hidden-clans-service.ts`、`server/src/game/clan-campaigns-service.ts`、`web/src/modals/account.ts`、`web/src/panels/world-incidents.ts`、`web/src/panels/world-chat.ts`、`scripts/verify-multiplayer-social.ts`、`scripts/verify-world-incident-ui.ts`、`scripts/verify-hidden-clans.ts`、`scripts/verify-cross-faction-campaign.ts`；修改 `server/src/db/schema.sql`、`driver.ts`、`repositories/world-incident-repo.ts`、`repositories/llm-world-state-repo.ts`、`shared/config.ts`、`shared/world-modules.ts`、`domain/ai-view.ts`、`domain/world-incident/rules.ts`、`game/ai-budget.ts`、`ai-gateway.ts`、`ai-provider.ts`、`ai-slots.ts`、`free-encounter.ts`、`world-incident-runtime.ts`、`world-pulse.ts`、`host-runner.ts`、`routes/extensions.ts`、`routes/host.ts`、`web/src/api/client.ts`、`state.ts`、`panels/topbar.ts`、`panels/scene-card.ts`、`panels/right.ts`、`modals/return-summary.ts`、`main.ts`、`style.css`、`.env.example`、`package.json`、`scripts/verify-player-traits.ts`、`docs/PROGRESS.md`、`scripts/README.md`。
- 验证：
  - `npm run check`（server + web `tsc --noEmit`）与 `npm run build`（Vite 构建 261ms）：通过
  - `npm run verify:multiplayer`：20/20 通过
  - `npm run verify:incidents`：10/10 通过
  - `npm run verify:clans`：25/25 通过
  - `npm run verify:campaigns`：22/22 通过
  - `npm run verify:features`（全部 19 个专项）：全绿通过
  - `npm run verify:world`：50/50 通过
  - `npm run verify`（`verify-all.ts`）：119/119 通过（0 失败，含源目录只读清单与哈希复核）
  - `npm run smoke`（默认零网络）：通过
- 遗留/备注：如需启用全服世界事件与好友联机快节奏，可在 `.env` 中设置 `LGE_WORLD_INCIDENT=1` 与 `WORLD_INCIDENT_WINDOW_SCALE=0.05` 并重启服务。

### 2026-12-25 · feat: 同行小队与秘境界面化、扩充可邀 NPC 名单（10 位静态 + 奇遇动态故人）与默认友好度门禁（本次提交）

- 内容：
  1. **扩充可邀 NPC 名单（3 位 → 10 位静态 + 无限奇遇动态故人）**：
     - `server/src/domain/data/party-npcs.ts` 在保留原青云宗 3 同门（陆远舟 / 叶知秋 / 杜衡）基础上，新增 7 位非固定岗位江湖/城镇人物（猎户·周大眼、老道士·玄清子、赵铁山、陈药师、驿卒·陆迟、渡夫·沈泊、老葛），同时严格保留 `PARTY_NPC_EXCLUDED`、`anchored` 岗位人及 `tier3` 核心人物不可抽走契约；
     - 新增 `dynamicPartyNpcRoleOf / partyNpcRoleFor / partyNpcKitFor`：奇遇落户的持久动态活人（`enc_*`、`persistence='persistent'`、非固定岗位、`tier <= 2`）自动按身份映射前锋/侦查/补给/阵法职能与独立随队补给包，并修复 `instance.ts` 中凡人/低阶同行 NPC 基准战力下限（`Math.max(1, npcRankOf(def.realm))`），避免进入秘境报 `spar_no_baseline`。
  2. **默认开启组队与友好度门禁**：
     - `party-runtime.ts` 默认开启 `LGE_PARTY`（`!== '0'`），`shared/config.ts` 默认开启 `RED_EDGE_PARTY_RELATION_ENABLED`（`!== '0'`）：所有静态与动态 NPC 均要求与邀请人达到 `score >= 4 && trust >= 2` 且非敌对（`score >= 0`）才同意随队下秘境；未达标/交恶在候选列表中明确提示原因；熟识（`friend`）进本额外多备一颗疗伤丹。
  3. **前端接入「同行小队」与「单人秘境探索」完整界面**：
     - 新增 [web/src/panels/party.ts](file:///d:/xiuxian-auto-mud/web/src/panels/party.ts)（右栏建队、成员与交情档位、邀同地真人/NPC、4 处试炼入口清单、出发前检查、准备与进入、通关领奖与羁绊增长；试炼交手时在中栏场景卡下方置顶展示回合战与全队血条）与 [web/src/panels/secret-realm.ts](file:///d:/xiuxian-auto-mud/web/src/panels/secret-realm.ts)（秘境入口、守境台兑换、探索进度条、石刻解谜作答与深入/离开）；
     - 托管断点 `llm-world-engine.ts#otherBreakpoint` 与 `host-runner.ts` 补齐 `secret_realm` 防打断，并在 `web/src/main.ts` 统一分发 `party-act` 与 `secret-realm-act`。
- 涉及文件：新增 `web/src/panels/party.ts`、`web/src/panels/secret-realm.ts`、`scripts/verify-party-secret-realm.ts`；修改 `server/src/domain/data/party-npcs.ts`、`server/src/domain/party/contracts.ts`、`npc-availability.ts`、`rules.ts`、`instance.ts`、`server/src/game/party-runtime.ts`、`party-view.ts`、`llm-world-engine.ts`、`host-runner.ts`、`server/src/shared/config.ts`、`web/src/panels/scene-card.ts`、`right.ts`、`i18n.ts`、`main.ts`、`style.css`、`.env.example`、`package.json`、`scripts/README.md`、`docs/PROGRESS.md`。
- 验证：
  - `npm run check`（server + web `tsc --noEmit`）& `npm run build`（Vite 构建 267ms）：通过
  - `npm run verify:party`：23/23 通过
  - `npm run verify:features`（全部 20 套专项）、`npm run verify:world`（50/50）：全绿通过
  - `npm run verify`（`verify-all.ts`）：115/115 业务断言全通过（末尾只读扫描外部 `D:\weixin-mud\.code-graph\*.db-wal` 被外部索引进程写入，未改动 `docs/verify-report.json` 基线）
- 遗留/备注：无。

### 2026-12-25 · feat: NPC 快捷交互卡片（赠礼/切磋/买卖/邀入队）与大模型自动生成 NPC 随机互动事件（本次提交）

- 内容：
  1. **NPC 快捷交互服务**（新增 `server/src/game/npc-interaction-service.ts`，在 `routes/host.ts` 开放 `GET /api/host/npc/:npcId/actions` 与 `POST /gift`、`/spar`、`/event`）：
     - **赠礼（`giftNpcItem`）**：自动识别 NPC 职业偏好（药师喜灵草丹药、铁匠喜矿石兵器、道士喜符阵灵材、掌柜/猎户喜干粮灵露，带 ★ 标识），排除任务/秘境令等关键凭证，每日每 NPC 限 2 次；原子扣物并同步写入 `world_npcs.relation`、`npc_bond_ledger` 与 `world_npcs.memory`，方便自然积累组队所需的交情与信任；
     - **点到为止切磋（`friendlySparWithNpc`）**：每日每 NPC 限 1 次，走确定性规则检定、不致死、经 `grantInTransaction` 给予修为感悟并同步增进交情与信任；
     - **商铺买卖 & 邀入小队**：在同张面板内直接透出掌柜/药师/铁匠的货单与可出售背包物资（复用 `/api/action` 的 `buy/sell`），并展示该 NPC 的同行小队职能与入队门槛。
  2. **大模型专属 NPC 随机互动事件**（扩展 `server/src/game/free-encounter.ts#requestNpcInteractionEvent`）：
     - 在 `worldContext` 新增 `interaction_focus` 聚焦当前在场清醒 NPC，复用 V2 `free_encounter_proposal` 全量防幻觉校验器，并强制要求 `involved_npcs` 包含该焦点 NPC；
     - 内置 6 刻主动触发冷却防刷；当 AI 关闭、超时或校验拒收时自动无缝降级为确定性规则专属人物互动事件卡，挂起为标准待决奇遇卡供玩家拍板与结果演绎。
  3. **前端场景交互卡片**（新增 `web/src/panels/npc-actions.ts`，接入 `scene-card.ts`、`main.ts`、`api/client.ts`、`state.ts`、`style.css`）：
     - 点击场景卡任意在场清醒 NPC，即在原位展开快捷交互条（一键「随机互动（AI）」、展开「赠礼」芯片、点到为止「切磋过招」、展开「商铺买卖」、一键「邀入小队」）。
- 涉及文件：新增 `server/src/game/npc-interaction-service.ts`、`web/src/panels/npc-actions.ts`、`scripts/verify-npc-interaction.ts`；修改 `server/src/game/free-encounter.ts`、`server/src/routes/host.ts`、`web/src/api/client.ts`、`web/src/state.ts`、`web/src/panels/scene-card.ts`、`web/src/main.ts`、`web/src/style.css`、`package.json`、`scripts/README.md`、`docs/PROGRESS.md`。
- 验证：
  - `npm run check` & `npm run build`（Vite 构建 273ms）：通过
  - `npm run verify:npc-interact`：16/16 通过
  - `npm run verify:features`（全部 21 套专项）& `npm run verify:world`（50/50）：全绿通过
- 遗留/备注：无。

### 2026-12-26 · feat/fix: 默认开启全服大势与坊市拍卖、新增拍卖前端面板、右栏五页签重构及真实浏览器端到端巡检修复（本次提交）

- 内容：
  1. **全量核心玩法默认开启**：`server/src/shared/config.ts` 将 `LGE_WORLD_INCIDENT`、`LGE_AUCTION`、`LGE_AUCTION_BID`、`LGE_AUCTION_NPC_BID`、`LGE_AUCTION_FAIR` 由 `=== '1'` 改为 `!== '0'` 默认开启（仍支持 `=0` 显式关闭），并同步更新 `.env.example`。
  2. **前端「坊市拍卖」完整面板与右栏 5 页签减负重构**：
     - 新增 `web/src/panels/auction.ts`，完整接入一口价寄售（在售挂单/自有挂单识别/上架/撤单）、真竞价（含 NPC 参拍人展示/一键举牌/开拍）与专场拍卖会（阶段汉化/入场/当前拍品举牌/送拍/撤回）；
     - 重构 `web/src/panels/right.ts` 为吸顶 5 页签导航（`江湖 / 大势 / 同行 / 坊市 / 传音`）带动态数字徽标，彻底消除 5 大子系统纵向堆叠的长滚动问题；
     - 升级 `web/src/main.ts` 2.6 秒轮询防打断逻辑：当右栏内任意 `INPUT` / `TEXTAREA` / `SELECT` 处于聚焦状态时跳过重绘，彻底避免输入丢字/失焦。
  3. **真实 Web 浏览器实测与 9 项前后端展示/操作缺陷修复**：
     - 修复 `npc-interaction-service.ts` 商铺买卖未带 `tradeRevision` / `quotedPrice` 导致 `bad_trade_revision`（400）的接口缺陷，统一复用 `shopViewOf`；
     - 修复 `1024×768` 桌面视口被断点提前折叠成 6586px 单栏长卷及弹窗底栏裁切问题（941px 以上保持三栏锁高，941–1180px 紧凑三栏；940px 以下限制纪实面板高度；弹窗加外边距与 `100dvh - 32px` 上限）；
     - 修复 `.btn.good:hover` / `.btn.danger:hover` 被通用 `.btn:hover` 白底覆盖导致按钮文字隐形的问题；
     - 将 `.toast` 提示条移至顶栏下方并设 `pointer-events: none`，不再遮挡底部交互坞；
     - 修复 `同行` 试炼列表中受防剧透滤镜遮蔽的高阶试炼卡片出现空标题与空徽章的问题，改为优雅呈现「高阶秘境试炼（未探明）/ 远方秘地」；
     - 补全 `constitution`（体魄）等检定属性、`scheduled` 等拍卖会阶段、后端错误码中文映射，并将日志与久别摘要中的 UTC ISO 时间戳格式化为本地易读时间；
     - 为坊市表单补充行内标签、按选中物品动态同步数量上限、前置中文校验（`novalidate`），自有挂单在「在售挂单」中直接显示「我的挂单 + 撤单」；
     - 保持 `游历纪实` 在交互坞展开/收起后的吸底滚动位置，移除「传音」页签多余内部「收起」按钮及「故人与宿敌」台账中的内部 `事实 #xx` 编号。
- 涉及文件：新增 `web/src/panels/auction.ts`；修改 `server/src/shared/config.ts`、`.env.example`、`server/src/game/npc-interaction-service.ts`、`web/src/state.ts`、`web/src/i18n.ts`、`web/src/panels/right.ts`、`party.ts`、`npc-actions.ts`、`world-chat.ts`、`web/src/modals/bonds.ts`、`return-summary.ts`、`web/src/main.ts`、`web/src/style.css`、`docs/PROGRESS.md`。
- 验证：
  - 真实浏览器端到端实测与二轮复测（独立测试服 `127.0.0.1:3105` + 隔离库 `data/verify-web-ui.db`，覆盖 `1280×800` 与 `1024×768`）：复测 50 个请求 0 控制台报错、0 页面异常、0 个 4xx/5xx 报错，全部 5 组验收项通过；测试后已清理临时库，未触碰正式库 `data/xiuxian.db`
  - `npm run check` & `npm run build`（Vite 构建 306ms）：通过
  - `npm run verify:features`（全部 21 套专项）& `npm run verify:world`（50/50）：100% 通过
- 遗留/备注：如本地 3100 端口仍在运行旧版进程，请重启一次服务以加载最新默认开关与 `web/dist`。

### 2026-12-26 · fix/feat: 真人 121 步深度试玩审计全量修复（10 项 Bug 清零 + 已探地界简图/快捷赶路/吸底操作坞等 11 项体验升级）（本次提交）

- 内容：
  1. **10 项实测 Bug 全部清零（B1–B10）**：
     - **B1**：`web/src/panels/left.ts` 对接 `snapshot.player.equipables` / `slots` 与 `main.ts` 的 `equip` / `unequip` 动作，修复行囊武器缺失「装备 / 卸下」按钮与攻伐未实时随装备刷新的问题；
     - **B2**：`server/src/game/hidden-clans-service.ts#enrichHiddenClanWithAi` 在家族已被任意玩家识破后冻结 `name / patriarch_name / elder_name`，仅深化祖训/白描/镇族秘术，彻底消除「探源后改名变脸」矛盾；
     - **B3**：`server/src/game/npc-interaction-service.ts` 新增 `inMyParty`、`canCreateAndInvite` 与精准门槛进度，已入队 NPC 卡片改显「已在队中」灰态按钮，不再可点报红错；
     - **B4**：`web/src/panels/dock.ts` 将托管暂停提示改为可关闭的轻量通知条（`知道了 ×`），绝不遮挡底部自由搭话栏；
     - **B5**：`web/src/i18n.ts` 补齐 `bond_ally`、`bond_rival`、`hidden_clan_*`、`trait_*`、`clan_campaign` 等中文标签，且 `llm-world-state-repo.ts` 将 `bond_ally/bond_rival` 移出 `recentDecisions`；
     - **B6**：`web/src/panels/dock.ts` 识别已离开事发地界的旧奇遇卡并只提供「收起已散机缘」，避免误点报红错；
     - **B7**：`server/src/game/return-summary.ts` 对未识 NPC 经 `maskNarration` 脱敏，并过滤玩家自身移动的第三人称场景回声（消除重复移动行）；
     - **B8**：`llm-world-state-repo.ts`、`routes/host.ts` 与 `web/src/modals/biography.ts` 新增 `milestone`（世事与缘法）筛选页签，使各分类计数之和完整覆盖「全部」；
     - **B9**：当日赠礼触顶（2/2）置灰为「今日已赠满」；修复顶栏 `单步` 按钮聚焦态纯白失对比问题；`青云山门`「问讯」同步写入游历纪实；
     - **B10**：`server/src/game/host-runner.ts` 在 `cultivate` 闭关策略下检测无功法或修为圆满时自动暂停并说明原因，杜绝无限空转。
  2. **核心操作顺手度与多端体验升级（P0–P2）**：
     - 新增 `web/src/modals/map.ts`「已探地界简图 · 快捷赶路」弹窗（顶栏定位胶囊与底部「地界简图」均可一键开启，严守防剧透只列已认知地界，支持一键赶路/雇车/御剑与轮询自动推进多段行程）；
     - 窄屏（`<= 940px`，实测 `768×900`）底部操作坞改固定吸底（`position: sticky; bottom: 0`），不再被挤到三屏下方；
     - 修为满值提示破境条件并提供一键「破境」入口；非静处保留灰态「修炼（需静处）」与提示；
     - 战斗卡展示 `foe.intent`（对手动向）、护盾、状态与最近一回合战报；限制 `.dock-card` 最大高度并保护 `.narrative-panel` 最小高度，防止纪实区被压扁；
     - NPC 卡片支持「建队并邀同行」一键操作并明示交情/信任数值门槛；
     - 全站 6 个弹窗统一补齐右上角 `×` 与 `Esc` 快捷键关闭；「同行」试炼折叠展开自动滚入视口；「恢复默认路线」即刻保存生效；坊市上架/开拍表单展示手续费预扣提示与拍卖会开场指引；传音消息补齐 `HH:MM` 时间戳；`1024×768` 右栏 5 页签徽标单行微调。
- 涉及文件：新增 `web/src/modals/map.ts`；修改 `server/src/game/hidden-clans-service.ts`、`npc-interaction-service.ts`、`return-summary.ts`、`host-runner.ts`、`server/src/db/repositories/llm-world-state-repo.ts`、`server/src/routes/host.ts`、`web/src/state.ts`、`i18n.ts`、`main.ts`、`style.css`、`web/src/panels/left.ts`、`topbar.ts`、`dock.ts`、`npc-actions.ts`、`right.ts`、`scene-card.ts`、`auction.ts`、`world-chat.ts`、`web/src/modals/account.ts`、`settings.ts`、`biography.ts`、`bonds.ts`、`return-summary.ts`、`docs/PROGRESS.md`。
- 验证：
  - 真实浏览器 7 组全项复测（`1280×800` / `1024×768` / `768×900`）：**7/7 PASS**，0 控制台报错、0 页面异常、0 个 HTTP 4xx/5xx；
  - `npm run check` & `npm run build`（25 modules，313ms）：通过；
  - `npm run verify:features`（全部 21 套专项）& `npm run verify:world`（50/50）：**100% 通过**。
- 遗留/备注：本地 `http://127.0.0.1:3105/` 测试服保持运行中（使用独立隔离库 `data/live-qa-3105.db`，未触碰正式库 `data/xiuxian.db`）。

### 2026-12-26 · feat: 行业标杆对标前端体验三阶段全量升级（SVG 拓扑图/罗盘、读写解耦与 AI 等待卡、纪实分频、快捷键、墨玉夜读、属性浮标、人际刻度与 T0 要务）（本次提交）

- 内容：
  1. **第一阶段（手感质变）**：
     - 读写操作解耦 + 情境等待卡：`withBusy` 期间仅禁用写动作按钮，右栏 5 页签/地界简图/传记/故人/设置可随时浏览；AI 推演时在游历纪实底部展示带微光动画的 `.ai-wait-card`；
     - 游历纪实 4 分频过滤（`全部 / 奇遇与抉择 / 人物交谈 / 战斗与收获`）与场景「近日风貌 / 宗门风波」一键折叠记忆（释放 +57px 纪实阅读高度）；
     - 完整 PC 键盘快捷流（`WASD`/方向键、`Space`、`H`、`M`、`R`、`L`、`1–4`、`?`、`Esc`）与新增 `web/src/modals/hotkeys.ts` 快捷键速查窗。
  2. **第二阶段（空间可视化与护眼主题）**：
     - `server/src/game/runtime.ts` 在 `snapshot.map` 为每个已认知节点透出仅限可见节点的防剧透 `links` 边；`web/src/modals/map.ts` 新增原生交互式 **SVG 拓扑小地图**（自动居中定位当前脉冲节点、点击节点直接赶路），并在底部交互坞新增紧凑**四向迷你罗盘**；
     - 新增「宣纸昼读 / 墨玉夜读」双主题（含深色滚动条、暗色 SVG 图与文字对比度调优）与三档字号（`13px / 14px / 16px`），顶栏一键切换且 `localStorage` 持久化。
  3. **第三阶段（修仙仪式感与状态可视化）**：
     - 左栏新增属性变动浮动增量（`+3` / `+15` 动画）、破境/识破隐阵古风印章横幅（`.ceremony-banner`）与零幻觉 **T0 当下修行要务条**；
     - 「久别摘要」顶部新增四卡数字总览（流逝刻数 / 期间世事 / 未拆来信 / 新记传记）；
     - `server/src/game/npc-bonds.ts` 补齐 `trust` 字段，`web/src/modals/bonds.ts` 升级为 4 筛选页签 + 双向关系刻度条（宿敌 ◄──•──► 挚交）+ 同地可访 NPC 一键「赶路寻访」。
- 涉及文件：新增 `web/src/modals/hotkeys.ts`；修改 `server/src/game/runtime.ts`、`npc-bonds.ts`、`web/src/state.ts`、`main.ts`、`style.css`、`web/src/panels/narrative.ts`、`scene-card.ts`、`topbar.ts`、`dock.ts`、`left.ts`、`web/src/modals/map.ts`、`settings.ts`、`return-summary.ts`、`bonds.ts`、`docs/PROGRESS.md`。
- 验证：
  - 真实浏览器 7 组全项验证（`1280×800`，含 SVG 拓扑直达、键盘移动、墨玉夜读、AI 等待期间非阻塞切页、人际刻度与寻访）：**7/7 PASS**，0 控制台报错、0 页面异常、0 个 HTTP 4xx/5xx；
  - `npm run check` & `npm run build`（26 modules，334ms）：通过；
  - `npm run verify:features`（全部 21 套专项）& `npm run verify:world`（50/50）：**100% 通过**。
- 遗留/备注：本地 `http://127.0.0.1:3105/` 测试服保持运行中，刷新页面即可加载最新 `web/dist` 体验全部升级。

### 2026-12-27 · fix: 修复实机测试暴露的异步交谈同步、稀缺重复、过期奇遇残留与弹窗无障碍及排版细节（本次提交）

- 内容：
  1. **主叙事流异步交谈实时同步**：`web/src/api/client.ts` 新增 `eventsSince(since)`，`web/src/state.ts` 新增 `lastEventId` 游标，`web/src/main.ts` 在 `appendOutcomeEvents` 对齐 `data.eventIds` 并在交谈后补一次快刷新、`refresh()` 中增量调用 `syncNewEvents` 拉取 `GET /events?since=<id>`，使人物交谈的异步 AI 回复实时回填到主叙事流「人物交谈」气泡。
  2. **稀缺机缘历史去重**：`server/src/game/scarce-resources.ts#listScarceResources` 保留全部 `open` 与本人参与记录，对多周期同标题同归属的历史已归属条目按 `(title, status, winner_name)` 去重仅留最新一条。
  3. **手动跨地点移动自动释放过期奇遇**：`server/src/routes/game.ts` 在 `POST /action` 成功移至新地点后自动调用 `releaseInvalidProposal(p)`，离开原地即静默清理旧卡并记为“已散”，不再残留「收起已散机缘」死卡。
  4. **奇遇卡排版与无障碍细节**：`web/src/style.css` 将 `.dock-card.encounter-card` 高度放宽至 `56vh`、`.choice-grid` 升级为 2 列网格且 `.asp-choice` 横跨整行、`.t0-banner` 增加 `gap: 10px` 与防挤压换行；全部 7 个弹窗（`web/src/modals/*.ts`）补齐 `role="dialog"`、`aria-modal="true"` 与 `aria-label`。
- 涉及文件：修改 `server/src/game/scarce-resources.ts`、`server/src/routes/game.ts`、`web/src/api/client.ts`、`web/src/state.ts`、`web/src/main.ts`、`web/src/style.css`、`web/src/modals/*.ts`、`web/src/panels/*.ts`、`docs/PROGRESS.md`；新增压测脚本 `scripts/sim-multiplayer-live.ts`、`scripts/sim-ui-3h.ts`。
- 验证：
  - `npm run check`、`npm run build`（Vite 335ms）、`npm run verify:scarce`、`npm run verify:world-shift`（25/25）、`npm run verify:world`（50/50）：全部通过；
  - `http://localhost:3100/` 实机浏览器复测：异步交谈回复 2 秒内回填主叙事流、稀缺条目无重复、奇遇卡 2 列+全宽志向与离开自动清除、弹窗 ARIA 属性全部通过，0 控制台错误、0 个 HTTP 4xx/5xx。
- 遗留/备注：无。

### 2026-12-27 · ui/a11y: 按 Stitch 二轮设计评审落地短屏防溢出、奇遇焦点锁定、全局焦点环/对比度与 SVG 拓扑图升级（本次改动）

- 内容：
  1. **短屏中栏防溢出与场景头卡减负（P0-1 / P1-5）**：`web/src/state.ts` 将「近日风貌 / 宗门风波」默认折叠（`gazetteCollapsed` 默认 `true`），新增 `hasBlockingDecision()`；奇遇/战斗待决卡激活时自动折叠风貌并临时收起 NPC 快捷交互条；`web/src/style.css` 为中栏补齐 `overflow-y: auto` 兜底与 `max-height: 860px` 紧凑适配，确保 `1280×800` / `1280×720` 短屏下无按钮裁切。
  2. **奇遇待决焦点锁定与选项网格均衡（P0-2 / P1-8）**：`web/src/panels/dock.ts` 为决策卡增加 `.is-spotlight` 聚焦强调，将底部常驻行动与四向罗盘默认收拢进单行 `<details class="dock-secondary-fold">` 并在 `web/src/main.ts` 屏蔽非决策热键防误触；触发 NPC 随机互动后不再弹出遮挡场景标题的顶部 Toast，改平滑定位至奇遇卡；常规选项为奇数（如 3 项）时切换 `.choice-grid.choice-odd` 单列排布消除孤儿格留白。
  3. **全局无障碍焦点环、昼/夜读 WCAG AA 对比度与可聚焦伪禁用态（P0-3 / P0-4 / P1-7）**：建立昼/夜读与深色顶栏统一 `:focus-visible` 高对比度焦点环（移除无替代方案的 `outline: none`）；昼读加深 `--ink-muted` / `--gold` / `.choice .hint`，夜读提亮弱化文案与拓扑连线并修复 `.svg-map-node.visited` 夜读底色；将 NPC 快捷交互条（抬升卡片样式 + 单行 `.npc-status-line`）、底部「修炼（需静处）」与右栏「需至某地」统一为可 Tab 聚焦并点击弹原因提示的 `aria-disabled="true"` 伪禁用态。
  4. **SVG 拓扑图语义、虚实线一致与侧栏/字体打磨（P1-6 / P2-9~11）**：`web/src/modals/map.ts` 改用 `aria-labelledby="map-modal-title"`、将 `<svg>` 由冲突的 `role="img"` 改为 `role="group"` 并支持节点 `Enter / Space` 键盘寻路；未连通地界连线与节点统一改虚线弱化并叠加非纯色符号（`◉`/`▸`/虚线图例），新增「居中定位」与区域筛选；左栏命格卡片支持点击「详情 / 收起」展开完整伏笔，右栏「游历路线 / 托管授权边界」前移并折叠低频概况，优化 Windows 字体栈避免回落细锯齿 `SimSun`。
- 涉及文件：修改 `web/src/state.ts`、`web/src/main.ts`、`web/src/style.css`、`web/src/panels/scene-card.ts`、`web/src/panels/npc-actions.ts`、`web/src/panels/dock.ts`、`web/src/panels/left.ts`、`web/src/panels/right.ts`、`web/src/panels/topbar.ts`、`web/src/modals/map.ts`、`docs/PROGRESS.md`。
- 验证：
  - `npm run check`（`server` + `web` `tsc --noEmit`）& `npm run build`（Vite 26 modules，367ms）：全部通过；
  - 独立隔离测试服（`http://127.0.0.1:3198`，临时库未碰 `data/xiuxian.db`）真实浏览器全项复测（`1280×800` 昼/夜读 + `1280×720` 短屏 + SVG 虚实线/筛选/回车寻路 + 伪禁用提示 + 命格展开）：4 大组全通过，并捕获修复 1 处夜读已探节点底色遗漏后二轮复验通过（31 个请求、0 控制台错误、0 个 HTTP 4xx/5xx）；测试后已停止临时服务并清理临时库。
- 遗留/备注：关联 Stitch 评审项目 `projects/11555678937274886309`。

### 2026-12-27 · docs: 盘点并同步全量开发文档（导航、架构、模块化手册、脚本索引与进度总览）（本次改动）

- 内容：
  - [docs/README.md](README.md) 补齐 [ui-ux-redesign-plan.md](ui-ux-redesign-plan.md) 导航条目（连同新定稿的 [dynamic-map-growth-design.md](dynamic-map-growth-design.md) 与 [WORLD_MODULAR_GUIDE.md](WORLD_MODULAR_GUIDE.md) 完整覆盖 `docs/` 全部入库文档）。
  - [docs/PROGRESS.md](PROGRESS.md) 同步顶部「当前状态总览」（`verify:features` 21 套专项）与「进行中」清单。
  - [docs/ARCHITECTURE.md](ARCHITECTURE.md) 补齐 12-25 ~ 12-27 新增的多人传音、隐世家族与破隐战役、全局脉搏、NPC 快捷交互、同行小队/秘境/拍卖与前端 `panels/*` + `modals/*` 模块化结构，并将测试验收地图补齐至 21 套专项及压测脚本。
  - [docs/WORLD_MODULAR_GUIDE.md](WORLD_MODULAR_GUIDE.md) 同步 `world-modules.ts` 当前注册的 9 个模块（补录 `hidden_clans` 与 `dynamic_map`）、对应环境变量开关与 21 套回归命令。
  - [scripts/README.md](../scripts/README.md) 补全缺失的 6 个 `verify-*` 专项脚本与演练/压测脚本索引；根目录 [README.md](../README.md) 同步最新阶段进展与快捷命令。
- 涉及文件：`docs/README.md`、`docs/PROGRESS.md`、`docs/ARCHITECTURE.md`、`docs/WORLD_MODULAR_GUIDE.md`、`scripts/README.md`、`README.md`。
- 验证：纯文档同步，逐项核对 `server/src/shared/world-modules.ts`、`package.json`、`scripts/` 与 `git status` 一致。
- 遗留/备注：无。

### 2026-12-27 · feat: 阶段六「固定主干 + 随机任务动态长图」三阶段完整落地（配额/迷雾/复用优先/混合规模/AI防幻觉/奇物幂等/UI）（本次改动）

- 内容：
  1. **持久化与核心引擎接缝（阶段 1）**：新增 SQLite 3 表（`dynamic_map_branches`、`dynamic_locations`、`dynamic_location_claims`）与零循环依赖叶子注册表 `server/src/domain/dynamic-map-registry.ts`、纯规则域 `server/src/domain/dynamic-map.ts`（27 处合法户外锚点避开预留口 `shanlin:w`/`wangyunpo:e`、全图直径守卫 ≤ `TRAVEL_MAX_HOPS`、确定性规则地名/白描兜底与防幻觉防重名校验）；`runtime.ts#bootstrap` 优先装图、`resetWorld` 对称卸载清空；`location-danger.ts` / `fight.ts` / `explore-tables.ts` / `meditate.ts` / `map-cognition.ts` / `player-repo.ts` 完整接通门禁继承、生态继承、古灵泉 `1.12x` 温和打坐加成、锚点探索动态发现与关开关滞留玩家安全回退锚点；原 132 处静态地点零改动。
  2. **奇遇匹配长图与 LLM 地界锻造（阶段 2）**：全量登记 `dynamic_place_forge`（`ai-gateway` / `ai-slots` / `ai-budget` / `ai-view` / `ai-provider` / `world-style-guards` 新增 `dynamicMap` 校验域 / `world-modules` 注册 `dynamic_map`）；`free-encounter.ts` 与 `world-event-settlement.ts` 接入受控效果 `discover_place`，实现「同区未探动态地界优先复用 → 配额/冷却/锚点合法时开放开辟 → 按任务级别混合长出 1 格秘处或 2–3 格短支线 → 多步事件链目标自动绑定最深节点 → 事务外短超时 AI 锻造 + 单事务并发重检落库 + `afterCommit` 挂图 + 身处动态地界反哺 `lore`」。
  3. **进阶奇物交互、活人落脚与前端呈现（阶段 3）**：新增 `POST /api/dynamic-place/interact` 与 `GET /api/dynamic-map/status`，支持深处 3 类奇物（古灵泉 / 残阵遗藏 / 残碑古刻）每人限一次幂等领取与全服首探留痕；偶遇原型人物在新地界直接常驻落户；前端 [map.ts](../web/src/modals/map.ts) 为动态节点增加玉色虚线样式与首辟留痕提示，[scene-card.ts](../web/src/panels/scene-card.ts) 增加秘地奇物交互卡片与按钮。
- 涉及文件：新增 `docs/dynamic-map-growth-design.md`、`server/src/domain/dynamic-map-registry.ts`、`server/src/domain/dynamic-map.ts`、`server/src/db/repositories/dynamic-map-repo.ts`、`server/src/game/dynamic-map-service.ts`、`scripts/verify-dynamic-map.ts`；修改 `.env.example`、`package.json`、`server/src/db/schema.sql`、`server/src/db/driver.ts`、`server/src/db/repositories/player-repo.ts`、`server/src/shared/world-modules.ts`、`server/src/domain/world-style-guards.ts`、`server/src/domain/location-danger.ts`、`server/src/domain/actions/fight.ts`、`server/src/domain/actions/meditate.ts`、`server/src/domain/data/explore-tables.ts`、`server/src/domain/map-cognition.ts`、`server/src/domain/ai-view.ts`、`server/src/game/ai-gateway.ts`、`server/src/game/ai-slots.ts`、`server/src/game/ai-budget.ts`、`server/src/game/ai-provider.ts`、`server/src/game/runtime.ts`、`server/src/game/world-event-options.ts`、`server/src/game/free-encounter.ts`、`server/src/game/world-event-settlement.ts`、`server/src/routes/extensions.ts`、`web/src/api/client.ts`、`web/src/modals/map.ts`、`web/src/panels/scene-card.ts`、`web/src/main.ts`、`web/src/style.css`、`docs/README.md`、`docs/WORLD_MODULAR_GUIDE.md`、`scripts/README.md`、`docs/PROGRESS.md`。
- 验证：
  - `server` + `web` `npx tsc --noEmit` & Vite `npm run build`：全部通过；
  - `npm run verify:map`（`scripts/verify-dynamic-map.ts`）：**31/31 全绿通过**；
  - `npm run verify:world`（50/50）：**100% 通过**；
  - `verify-all.ts`：全部 115 项业务与世界引擎断言通过（唯一外部项为 `D:\weixin-mud\.code-graph\*.db-wal` 外部索引进程变动，非本工程写入）；
  - `npm run verify:features`（全部 22 套专项）：全绿通过；
  - **真模型隔离实机试跑（`http://127.0.0.1:3199/`，独立临时库，模型 `deepseek-v4.1-flash-1017`）**：角色 `范伯言` 于 `镇后山林` 触发随机奇遇「腐叶下的刮土声」，真模型自主提案 `discover_place` 并经 `dynamic_place_forge` 锻造出永久新地界「`苔封石隙`」（`source=ai`，挂接 `shanlin` 南出口，带深处奇物「`残阵石函`」）；SVG 地界简图玉色虚线节点与「`新辟`」徽标渲染正常、点击直达、启封残阵遗藏获全服首探留痕且二次点击严格幂等、继承探索产出 `兽皮`、昼/夜读主题切换零异常、0 控制台错误、0 个 HTTP 4xx/5xx；试跑后已停服并清理临时库。
- 遗留/备注：无。

### 2026-12-27 · feat: 阶段六·二期「NPC 探秘委托联动长图 + 动态地界双轨水墨意境底图」与左栏委托视图修复（本次改动）

- 内容：
  1. **NPC 支线探秘委托联动动态长图**：新增 `server/src/game/npc-frontier-quest-service.ts` 与 `POST /api/host/npc/:npcId/frontier-quest`，扩展同区锚点发现半径至 `0..3` 跳，使城镇人物（如 `悦来酒肆` 的 `王掌柜`）也能发出「探秘委托 / 秘地传闻委托」；严格遵守同区未探支线复用优先、配额/冷却守卫与夜间入睡/重复/满栏拦截；登记专用配方 `DYNAMIC_FRONTIER_QUEST_RECIPE`（`dynamic_frontier_inquiry`）豁免机会时效校验，无缝接入原生 `field_inquiry` 细搜推进（`stage 0 → 1`）与回禀自动结算（`settleCompletedQuests` 发放灵石/丹药）。
  2. **动态地界双轨水墨意境底图**：`dynamic_map_branches` 幂等迁移新增 `art_poem` / `art_palette` / `art_file` / `art_source` 4 列；轨道一 `server/src/domain/dynamic-map-art.ts` 零外部成本按 `branchId` / `theme` / `palette` / LLM 题画诗与朱砂印章渲染 720×196 宽幅水墨山水 SVG（动态响应 `paper` 宣纸昼读与 `ink` 墨玉夜读）；轨道二 `server/src/game/dynamic-map-art-service.ts` 支持 `WORLD_MOD_DYNAMIC_MAP_IMAGE_AI=1` 接入 OpenAI 兼容或 Gemini 文生图协议，经魔数/4MB 校验原子落盘缓存，失败静默保留 SVG 卷轴；新增 `GET /api/dynamic-map/art/:branchId` 与 `POST /api/dynamic-map/art/:branchId/generate`。
  3. **前端呈现与实机巡检修复**：场景卡新增可折叠「水墨意境卷」横幅（「收卷 / 展卷」持久化、昼/夜读主题切换即时刷新、可选「挥毫绘景」按钮）；人物快捷卡新增「探秘委托 / 秘地传闻委托」按钮；实机试跑顺带定位并修复 `web/src/panels/left.ts` 左栏「委托与历练」误读旧对象字段 `player.quests` 导致进行中委托不显示的既有缺陷，改为渲染权威 `snap.questView` 卡片（标题、进度徽标、当前步骤指引、托付人与奖励）。
- 涉及文件：新增 `server/src/domain/dynamic-map-art.ts`、`server/src/game/dynamic-map-art-service.ts`、`server/src/game/npc-frontier-quest-service.ts`、`scripts/verify-dynamic-map-p2.ts`；修改 `.env.example`、`package.json`、`server/src/db/schema.sql`、`server/src/db/driver.ts`、`server/src/db/repositories/dynamic-map-repo.ts`、`server/src/shared/world-modules.ts`、`server/src/domain/dynamic-map-registry.ts`、`server/src/domain/dynamic-map.ts`、`server/src/domain/quest-proposal.ts`、`server/src/domain/npc-chat-offer.ts`、`server/src/game/ai-provider.ts`、`server/src/game/dynamic-map-service.ts`、`server/src/game/npc-interaction-service.ts`、`server/src/game/runtime.ts`、`server/src/routes/host.ts`、`server/src/routes/extensions.ts`、`web/src/state.ts`、`web/src/api/client.ts`、`web/src/panels/npc-actions.ts`、`web/src/panels/scene-card.ts`、`web/src/panels/left.ts`、`web/src/main.ts`、`web/src/style.css`、`docs/dynamic-map-growth-design.md`、`docs/WORLD_MODULAR_GUIDE.md`、`scripts/README.md`、`docs/PROGRESS.md`。
- 验证：
  - `server` + `web` `tsc --noEmit` & Vite `npm run build`：全部 0 错误通过；
  - `npm run verify:map`：**31/31 通过**；
  - `npm run verify:map-p2`：**36/36 通过**；
  - `npm run verify:world`（50/50）与全部 23 套 `npm run verify:features`：一次性全绿通过；
  - **真模型隔离实机浏览器试跑（`http://127.0.0.1:3199/`，独立临时库）**：
    - 玩家 A（`陈锦瑟`）在 `悦来酒肆` 点击 `王掌柜` → 「探秘委托」，真模型锻造出 2 格新地界「`北坡石窦`」（`苔隙窄门` → `落石回廊`，含 `残碑古刻` 奇物，题诗「`苔封断刻无人识，风过空廊有石声。`」，`amber_earth` 色系）；踏入 `落石回廊` 后「水墨意境卷」在宣纸昼读与墨玉夜读双主题下均清晰渲染（720×196）、「收卷 / 展卷」正常；执行 `细搜` 推进委托并参悟残碑获首探留痕，返回 `悦来酒肆` 交谈自动结算获得 `灵石 +10，疗伤丹×1`；
    - 新访客玩家 B（`莫霜刃`）在 `悦来酒肆` 看到「秘地传闻委托」（复用优先），接取后复用「`北坡石窦`」未重复长图，左栏「委托与历练」完整显示 `秘地探查 · 落石回廊`（`0/2`、步骤指引与酬谢）；全过程 0 控制台报错、0 个 HTTP 4xx/5xx；试跑后已停服并清理临时库。
- 遗留/备注：无。

### 2026-12-27 · feat(web)/test: 冲关准备弹窗、游历纪实实时去重、左栏首屏优化与长程压测脚本适配动态长图（本次提交）

- 内容：
  1. **冲关准备弹窗**：新增 `web/src/modals/breakthrough.ts` 并在 `web/src/main.ts` / `state.ts` / `style.css` 接入完整交互，承接服务端 `breakthroughView` 只读投影（修为/感悟/场所/心境、火候评估、缺项指引一键前往、三/六/九层瓶颈经历推进、6 门冲关法门静处研读与请教师长、心魔问心静坐、破境丹/护脉丹选药、上次冲关回执），正式发起冲关严格携带 `id = attemptSeq` 与选药 `text`，修复此前炼气期直接点击左栏破境被拒单（`请从准备面板发起冲关，未消耗丹药`）的缺陷。
  2. **`游历纪实` 实时去重**：`web/src/state.ts` 的 `pushLog` 增加 3.5 秒 / 最近 6 条实时窗口去重，拦截 `/events` 轮询与动作直返产生的同句双写与冗余拼接复述，不影响历史回填与奇遇规则事实卡。
  3. **左栏去重与首屏优化**：`web/src/panels/left.ts` 与 `style.css` 消除 `t0-banner` 与 `cult-full-tip` 重复破境横幅；将「命格四维」上移至「命格与词条」上方并将词条默认收紧为标题 + 增益标签（点击「详情」展开批注与伏笔），确保满 5 词条角色仍可在 `1440×900` 首屏直览数值与四维。
  4. **长程压测脚本升级**：`scripts/sim-ui-3h.ts` 接入动态长图状态监测、NPC 探秘委托、双轨水墨画卷加载与展/收卷、深处奇物交互、拓扑图动态节点与无障碍校验、右栏折叠区、伪禁用原因提示、阻塞决策聚焦与冲关准备弹窗；`scripts/soak-all-12h.ts` 新增动态长图一期/二期与冷重启持久化校验模块。
- 涉及文件：新增 `web/src/modals/breakthrough.ts`；修改 `web/src/main.ts`、`web/src/state.ts`、`web/src/panels/left.ts`、`web/src/style.css`、`scripts/sim-ui-3h.ts`、`scripts/soak-all-12h.ts`、`docs/PROGRESS.md`。
- 验证：
  - `npm run check`（server + web `tsc --noEmit`）与 `npm run build`（Vite）全绿通过；
  - 升级后 `soak-all-12h.ts` 冒烟（43 轮 + 1 次冷重启）：0 错通过，验证动态支线冷重启恢复；
  - 真实浏览器实机压测（`http://127.0.0.1:3100/`，老号 `问仙行者862`，含 1h + 30m + 1m 回归，累计 525 轮 / 17,361 次 HTTP）：`0` 个 4xx/5xx、`0` 前端报错、`0` 布局异常、冲关准备弹窗与左栏首屏四维（`fateBottom=547px`）实机截图核验通过。
- 遗留/备注：无。

### 2026-12-27 · fix(web)/test: 优化游历纪实截断合写去重、补齐凡人入道指引与远端新号压测模式（本次提交）

- 内容：
  1. **`游历纪实` 截断合写去重加固**（`web/src/state.ts`）：`pushLog` 实时 3.5 秒窗口去重新增末尾省略号 `…` / `...` 截断前缀匹配，消除分拆 `行脚 / 世事动静` 后紧跟截断合写 `行历` 的偶发回显。
  2. **凡人入道三步指引**（`web/src/panels/left.ts`、`web/src/modals/breakthrough.ts`）：修为蓄满但尚未习得引气功法时，左栏提供「入道指引」入口，弹窗内按真实规则清晰展示「寻得引气功法 → 蓄满修为 → 服引气丹入道」三步状态，并按已探舆图提供一键「立即参悟 / 去酒肆 / 去破庙 / 服丹入道」。
  3. **压测脚本增强**（`scripts/sim-ui-3h.ts`）：支持 `--base-url` 远端测试服直连（通过 `/api/ai/status` 观测远端真实 AI 用量）与 `--fresh-account` 全新账号建号/绑邮/改名与重复日志巡检。
- 涉及文件：`web/src/state.ts`、`web/src/panels/left.ts`、`web/src/modals/breakthrough.ts`、`scripts/sim-ui-3h.ts`、`docs/PROGRESS.md`。
- 验证：`npm run check`、`npm run build` 全绿通过；已同步推送 `origin/master` 并部署至 `192.168.2.44:3100` 完成实机抽检。
- 遗留/备注：无。

### 2026-12-28 · feat(web): 行囊格子化、右栏折叠、日志去噪、底栏强化与移动端导航优化（本次提交）

- 内容：
  1. **行囊格子化与详情卡**（`web/src/panels/left.ts`、`web/src/state.ts`、`web/src/main.ts`、`web/src/style.css`）：接入服务端只读 `inventoryView`，将行囊文字列表升级为 4 列方格 + 底部选中物品详情卡，按服务端品阶（凡/下/中品）区分边框色，展示堆叠数量、「佩 / 任」角标、完整说明与服务端操作按钮（服用/装备/卸下/丢弃/参悟），旧快照自动回退文字列表。
  2. **右栏可折叠分组与移动端顶栏/底部页签导航**（`web/src/panels/right.ts`、`web/src/main.ts`、`web/src/state.ts`、`web/src/style.css`）：右栏「游历路线」（默认展开）与「托管授权边界」（默认收起）改为可折叠分组并持久化开合状态；移动端（`<=940px`）顶栏控制行支持横滑不截断，并新增固定底部三页签导航「游历 / 角色行囊 / 江湖世事」（带待决、待领/破境、未拆信/邀约提醒徽标）。
  3. **日志去噪与底栏主操作放大**（`web/src/panels/narrative.ts`、`web/src/panels/dock.ts`、`web/src/style.css`）：隐藏默认高频标签「往日行历 / 行历」并合并连续相同时刻的重复时间标，修复窄屏「游历纪实」折行；底栏主行动按钮改为 `.quick-btn` 大尺寸卡片样式、放大四向罗盘并适配墨玉夜读，修复 `<=640px` 移动端罗盘遮挡「开口」按钮的重叠问题。
  4. **空态引导、英文阶段汉化与设置开发者区折叠**（`web/src/modals/bonds.ts`、`web/src/modals/biography.ts`、`web/src/modals/return-summary.ts`、`web/src/modals/settings.ts`、`web/src/i18n.ts`）：故人图谱与人生传记无记录时提供清晰触发引导（传记空档隐藏无用下拉框）；`localizeIncidentText` 汉化久别摘要中的英文阶段枚举（如 `investigation` → `调查`）并柔化全 0 指标；设置弹窗将「模型接口配置」默认折叠进「开发者 · 模型接口配置」，避免默认页直接暴露接口域名与 Key 尾号。
- 涉及文件：`web/src/i18n.ts`、`web/src/main.ts`、`web/src/state.ts`、`web/src/style.css`、`web/src/panels/left.ts`、`web/src/panels/right.ts`、`web/src/panels/narrative.ts`、`web/src/panels/dock.ts`、`web/src/modals/bonds.ts`、`web/src/modals/biography.ts`、`web/src/modals/return-summary.ts`、`web/src/modals/settings.ts`、`docs/PROGRESS.md`。
- 验证：
  - `server` + `web` `tsc --noEmit` 与 Vite `npm run build` 全部通过；
  - 无头 Edge（1600×1000 昼/夜读 + 390×844 移动端）实拍核验行囊、右栏折叠、日志流、底栏与罗盘、移动端底部三页签、设置折叠、久别摘要汉化及故人/传记空态引导均正常；
  - `npm run verify:world`（50/50）、`verify:summary`（10/10）、`verify:bonds`、`verify:chronicle`（17/17）、`verify:incidents`（10/10）全绿通过；`npm run verify` 116/116 业务断言全部通过（仅外部索引进程修改只读源仓 `.code-graph/*.db-wal` 触发 1 条源目录核对提示，本轮改动仅在 `web/src/` 内）。
- 遗留/备注：无。

### 2026-12-29 · chore/feat/fix: 清理冗余死代码、接入信息迷雾生产链路并补齐跨势力战役主循环调度（本次提交）

- 内容：
  1. **跨势力战役主循环接线与防连刷冷却**（`server/src/game/clan-campaigns-service.ts`、`server/src/game/runtime.ts`、`scripts/verify-cross-faction-campaign.ts`）：新增 `CLAN_CAMPAIGN_COOLDOWN_TICKS = 12` 与 `maintainClanCampaigns`，接入 `runtime.bootstrap()` 与 `commitWorldEvolution()`，修复自然触发战役未接入世界主循环的问题；补充六路行者联机/漫游长跑脚本（`scripts/sim-six-party-3h.ts`、`scripts/sim-six-roam-4h.ts`）。
  2. **代码库证据化清理（S1 / S3）**：移除已不参与构建的 `web/legacy-vue/`（15 文件）与未被引用的 `web/src/api/types.ts`；移除服务端 15 个零消费者孤立模块（NPC Simulation 离线/旧授权实验残留、未接线章节提案/因果链、废弃 barrel/adapter）及 `config.ts` 无主导出 `POLL_MS`，并将 `AI_PROFILE_LIGHT` / `AI_PROFILE_HEAVY` 降级为模块内部常量。
  3. **信息迷雾闸门生产接线（S4）**（`server/src/game/info-fog.ts`、`server/src/game/free-encounter.ts`、`scripts/verify-all.ts`、`scripts/verify-world-engine.ts`）：将 `info-fog.ts` 接入 V1/V2 随机奇遇提案快照（在场 NPC `perceived_realm` / `aura_fogged`、野外野兽池 `perceived_beasts`）与结果演绎战斗敌方安全摘要（`perceived_enemy`），并补齐 V1/V2 端到端低/高神识对比断言。
- 涉及文件：`server/src/game/clan-campaigns-service.ts`、`server/src/game/runtime.ts`、`server/src/game/info-fog.ts`、`server/src/game/free-encounter.ts`、`server/src/game/presentation.ts`、`server/src/shared/config.ts`、`server/src/domain/data/README.md`、`web/package.json`、`scripts/verify-all.ts`、`scripts/verify-world-engine.ts`、`scripts/verify-cross-faction-campaign.ts`、`scripts/sim-six-party-3h.ts`、`scripts/sim-six-roam-4h.ts`、`docs/PROGRESS.md`（及删除 31 个无消费者冗余文件）。
- 验证：
  - `npm run check`（server + web `tsc --noEmit`）与 `npm run build`（Vite）全绿通过；
  - `npm run verify:world`（52/52）、`npm run verify:features` 全部 23 套专项回归全绿通过（`verify:town` 偶发 d20 检定失败后连续复跑 2 次 12/12 通过）；
  - `npm run verify` 120/120 仓内业务与防幻觉断言全部通过（仅外部只读源仓 `.code-graph/*.db-wal` 变动触发 1 条目录核对提示，与本仓无关）。
- 遗留/备注：无。

### 2026-12-29 · fix/feat(web): 修复前端隐蔽交互缺陷并打磨叙事去重、行囊格子、传音未读与多人拍卖/提示体验（本次提交）

- 内容：
  1. **修复 3 处交互与角标缺陷**（`web/src/main.ts`、`web/src/state.ts`、`web/src/panels/right.ts`、`web/src/panels/world-chat.ts`）：修复「挥毫绘景」按钮 `data-id` / `dataset.branch` 不匹配导致点击无响应的问题；修复移动端底部「江湖世事」误读 `worldEngine.entries`（应为 `chronicle`）导致未拆信红点恒为 0 的问题；传音红点改为按频道已读水位统计真实未读数（首次载入不将旧历史标红，进入「传音」即清零），面板展示与后端 40 条缓冲对齐。
  2. **阅读与视觉交互打磨**（`web/src/state.ts`、`web/src/main.ts`、`web/src/panels/left.ts`、`web/src/panels/right.ts`、`web/src/style.css`）：`pushLog` 实时 6 秒窗口去重补齐 `prev.ruleFact` 与跨势力战役广播比对，消除奇遇融合卡与跨势力战役在叙事流中双卡复读，并压缩 28 字内短数值行避免撑大「当下实时」卡；行囊格子由首字单字改为两行短名便于一眼区分；左栏词条标题防挤压折行；右栏稀缺机缘将已归属/已过期且本人未参与的旧条目默认折叠至「近期已落定」。
  3. **多人拍卖代拍/离场、统一原因提示、表单回车与切号状态收口**（`web/src/panels/auction.ts`、`web/src/panels/party.ts`、`web/src/panels/world-incidents.ts`、`web/src/panels/secret-realm.ts`、`web/src/panels/scene-card.ts`、`web/src/modals/account.ts`、`web/src/modals/settings.ts`、`web/src/modals/breakthrough.ts`、`web/src/modals/map.ts`、`web/src/modals/hotkeys.ts`、`web/src/i18n.ts`、`web/src/main.ts`）：专场拍卖会拍品名录补齐「委托代拍」上限提交表单、「离开会场」按钮及错误码汉化；全站规则不可用按钮（坊市、同行小队、天下大势、秘境、地界简图雇车/御剑、场景隐世宗门/家族/察微）统一为可聚焦点击弹中文原因的 `is-unavail` 伪禁用态；快捷键补齐数字键 `5`；新增 `resetAccountUiState()` 消除切号/重开残留假数值红字与旧 NPC 卡片；修复「设置 → 重开一世」确认框夜读刺眼亮底；账号弹窗与模型配置补齐 `<form>` 回车提交；冲关准备弹窗补齐 `role="dialog" aria-modal="true"`；清理未使用的 `'world-chat-toggle'` 死处理器；并同步收录 `scripts/sim-six-roam-4h.ts` 拍卖会临开拍留场优化。
- 涉及文件：`web/src/state.ts`、`web/src/main.ts`、`web/src/i18n.ts`、`web/src/style.css`、`web/src/panels/left.ts`、`web/src/panels/right.ts`、`web/src/panels/world-chat.ts`、`web/src/panels/auction.ts`、`web/src/panels/party.ts`、`web/src/panels/world-incidents.ts`、`web/src/panels/secret-realm.ts`、`web/src/panels/scene-card.ts`、`web/src/modals/account.ts`、`web/src/modals/settings.ts`、`web/src/modals/breakthrough.ts`、`web/src/modals/map.ts`、`web/src/modals/hotkeys.ts`、`scripts/sim-six-roam-4h.ts`、`docs/PROGRESS.md`。
- 验证：
  - `npm run check`（server + web `tsc --noEmit`）与 `npm run build`（Vite 27 modules，434ms）均 0 错误通过；
  - `http://127.0.0.1:3100/` 两轮真浏览器实机核验（桌面 `1440×900` 昼/夜读 + 移动端 `390×844`）：0 控制台报错、0 页面报错、0 个 HTTP 4xx/5xx；逐项确认行囊短名、传音真实未读与 `最近 40 条`、稀缺 `近期已落定` 折叠、全站 `is-unavail` 原因提示、快捷键 `1 – 5`、夜读重开确认框暗色样式、重开切号零假 `.stat-delta`、账号改名回车提交与移动端三页签均正常。
- 遗留/备注：无。

### 2026-12-29 · fix(web): 落地 Stitch 全量交互评审 P0/P1/P2 优化并打磨移动端与子流程体验（本次提交）

- 内容：
  1. **移动端单轴滚动、底导航联动与顶栏收敛**（`web/src/style.css`、`web/src/panels/topbar.ts`、`web/src/main.ts`、`web/src/state.ts`）：移除 `<=940px` 下 `.narrative-panel` 限高与嵌套滚动，`html, body` 使用 `overflow-x: clip` 保护 `#slot-dock` 粘性吸附；待决奇遇/战斗（`.dock.has-decision`）改为底部固定 Bottom Sheet 并配轻量遮罩（`.dock-decision-scrim`）；跨栏跳转（`t0-party-tab`、`travel-*`、`bt-goto`）同步联动 `mobileTab` 与滚顶；移动端顶栏新增「更多」抽屉收纳久别摘要与低频工具，消除横滚。
  2. **左栏首屏提效、商铺伪禁用统一与同道徽标去误导**（`web/src/panels/left.ts`、`web/src/panels/npc-actions.ts`、`web/src/style.css`）：将高频「行囊」与「委托与历练」上移至首屏直达，低频「命格与词条」合并入可持久化折叠块并在摘要保留四维与词条计数；破障丹等含 `useWarning` 丹药降级「使用」为幽灵按钮、主按钮改为「去冲关准备」；商铺灵石不足项改用 `.is-unavail` + `aria-disabled` + `unavail-hint` 提示精确差额；同道芯片 `.scene-chip.peer` 改为圆点无边框纯展示徽标；修正 CSS 未定义变量 `--surface` / `--panel-2`。
  3. **奇遇待决、专场拍卖、拓扑简图与冲关/大势闭环**（`web/src/panels/dock.ts`、`web/src/panels/auction.ts`、`web/src/modals/map.ts`、`web/src/modals/breakthrough.ts`、`web/src/panels/world-incidents.ts`、`web/src/style.css`）：3 常规 + 1 志向奇遇改为 `.choice-3` 三列均分（`<=1080px` 自适应回落、`<=640px` 单列）并补齐 `1–5` 快捷键角标及待决期不可搭话说明；专场拍卖会当前拍品「设代拍」收敛至顶部主控并显式展示押金及「提交后不可撤销，落槌自动退余」规则，名录去重；SVG 拓扑地界节点热区放大至 `88×34` 且全节点可聚焦，点击改为选中联动 `.map-selected-bar`（步行/雇车/御剑）并高亮卡片；冲关准备弹窗补齐单选 `radiogroup/radio/aria-checked` 与 `✓` 标记、虚线区隔立即服用丹药、默认折叠「上次冲关回执」并底栏吸底；「天下大势」行动按钮内联消耗标签。
- 涉及文件：`web/src/state.ts`、`web/src/main.ts`、`web/src/style.css`、`web/src/panels/topbar.ts`、`web/src/panels/left.ts`、`web/src/panels/npc-actions.ts`、`web/src/panels/dock.ts`、`web/src/panels/auction.ts`、`web/src/panels/world-incidents.ts`、`web/src/modals/map.ts`、`web/src/modals/breakthrough.ts`、`docs/PROGRESS.md`。
- 验证：
  - `server` + `web` `tsc --noEmit` 与 Vite `build` 全部 0 错误通过；
  - Google Stitch 5 屏真实 DOM 复审通过（桌面端 `~75 → 88/100`，移动端与子流程 `~55 → 82/100`，0 个 P0/P1 遗留），并顺带落地复审提出的全部 3 项 P2 微打磨。
- 遗留/备注：无。

### 2026-12-30 · fix(web): 修复实机巡检发现的左栏命格折叠折行截断并收紧移动端底栏（本次提交）

- 内容：
  - `web/src/style.css`：将 `.left-fate-fold > summary` 改为 `flex-wrap: wrap` 且标题 `white-space: nowrap`，摘要四维数据独立排在次行完整展示，消除 `264px / 224px` 左栏下「命格与词 / 条」折行与末尾截断；`<=640px` 收紧 `.dock` / `.quick-row` / `.quick-btn` / `.talk-bar` 间距，为移动端游历区留出更多阅读视野。
  - `web/src/panels/dock.ts`：精简 `#talk-input` 占位文案，避免 390px 窄屏截断。
- 涉及文件：`web/src/style.css`、`web/src/panels/dock.ts`、`docs/PROGRESS.md`。
- 验证：`web` `tsc --noEmit` + Vite `build` 通过；同步推送 `origin/master` 并热更 `192.168.2.44:3100`。
- 遗留/备注：无。

### 2026-12-30 · feat(web): 升级背包防误弃与筛选、战斗双栏血条与战报、地图目标标记与缩放搜索及移动端回底（本次提交）

- 内容：
  1. **背包/行囊升级**（`web/src/panels/left.ts`、`web/src/main.ts`、`web/src/state.ts`、`web/src/style.css`）：丢弃按钮改为两段式防误触（`丢弃` → `确认丢弃？ / 取消`）；已穿戴槽位芯片改为可点击，一键定位并展开行囊对应物品详情；物品数 `>=6` 时展示轻量分类筛选（`全部 / 丹药 / 装备 / 杂物`）；不可用物品操作统一改用 `.is-unavail` + `aria-disabled` 点击弹原因提示。
  2. **战斗体验升级**（`web/src/panels/dock.ts`、`web/src/panels/party.ts`、`web/src/modals/hotkeys.ts`、`web/src/main.ts`、`web/src/style.css`）：单人逐回合战斗卡新增左右双栏可视化血条 / 灵力条 / 护盾与对手红血条；不可用招式改用 `.is-unavail` 点击弹原因；多回合战斗新增可折叠「本场全部回合战报」并持久化开合；同行试炼战补齐 `1–5` 快捷键角标与键盘触发。
  3. **地图寻路升级**（`web/src/modals/map.ts`、`web/src/main.ts`、`web/src/style.css`）：严格防剧透，仅在已认知地界节点与卡片上叠加 `任`（委托/冲关指引）、`争`（稀缺争锋）、`缘`（未了因缘）目标角标与选中详情；新增地名/目标关键词实时搜索（含中文输入法合成防断焦）与 SVG 拓扑缩放（`− / 100% / +`）；超 5 字地界名改为省略号截断。
  4. **移动端回底与托管状态条**（`web/src/panels/narrative.ts`、`web/src/panels/dock.ts`、`web/src/main.ts`、`web/src/style.css`）：适配 `<=940px` 单主轴滚动，监听 `window` 滚动动态定位「有新游历动态 / 回到底部 ↓」悬浮钮于交互坞正上方；托管运行中在交互坞补齐轻量实时状态条（策略、下一站、步数与一键暂停）。
- 涉及文件：`web/src/state.ts`、`web/src/main.ts`、`web/src/style.css`、`web/src/panels/left.ts`、`web/src/panels/dock.ts`、`web/src/panels/party.ts`、`web/src/panels/narrative.ts`、`web/src/modals/map.ts`、`web/src/modals/hotkeys.ts`、`docs/PROGRESS.md`。
- 验证：`server` + `web` `tsc --noEmit`、Vite `build`、DOM 模块断言与远端 `192.168.2.44:3100` 热更新校验全部通过。
- 遗留/备注：无。

### 2026-12-30 · feat: 活世界 NPC 模块化插件架构与 9 大内置插件生态全量落地（本次提交）

- 内容：
  1. **完整架构方案与双层插件总线**：新增设计文档 `docs/living-npc-modular-plan.md`，建立纯域插件总线（`server/src/domain/living-npc/contracts.ts` + `registry.ts` + `index.ts`）与业务层主动因果插件总线（`server/src/game/living-npc/plugin-host.ts` + `index.ts`），支持按 `order` 确定性调度、单插件独立开关（`LIVING_NPC_ECOSYSTEM` / `LIVING_NPC_MOD_*`）、热插拔扩展与 `GET /api/host/modules` 实时透出 `livingNpcPlugins[]`；`newWorld()` 不预置生态标志，保证纯领域 parity 零漂移。
  2. **纯域 6 大内置插件**（`server/src/domain/living-npc/plugins/`）：
     - `dynamic-parity.ts`：动态落户活人纳入夜间作息（`npc-schedule.ts`）、执念 `dossier.obsession` 映射为结构化 `currentGoals` 驱动昼间寻访、开放确定性机缘破境成长；
     - `intent-executors.ts`：为 `npc-intent.ts` 建立可扩展执行器注册表，新增 `persist_goal` / `avoid` / `seek_help` / `give_hint` 四类纯规则执行器（1/11 → 5/11）；
     - `mood-and-goals.ts`：激活 `NpcState.mood`（-10..+10）随权威事件波动、每日缓回，并联动 `customer-price.ts` 熟客 + 心绪温和报价（兼容无 `quotedPrice` 老接口）；
     - `world-migration.ts`：商路险恶/匪患势大时谨慎行人自动回撤安全城镇，繁荣/涨价时行商散修向云集大街汇聚；
     - `lifecycle-metabolism.ts`：正式接通 `setNpcLifeStatus('dead' | 'departed')`，动态活人寿终正寝/坐化留 `world` 级讣告并释放动态人口名额；逼近 `MAX_PERSISTENT_DYNAMIC` 时保护强羁绊故人、引导最老闲置游人远游离境腾位；
     - `entity-ledger.ts`：新增惰性 `world_meta['living_npc_entities']` 轻量实体账本（灵石档、伤势与自然缓愈、最多 4 件标志持有物、商铺周期库存），接入 `world-repo.ts` 与 `buy.ts`。
  3. **业务层 3 大主动因果插件**（`server/src/game/living-npc/plugins/`）：
     - `bond-proactive.ts`：挚交静修来访（`ally_visit` + NPC 记忆留痕）、生死之交残血急难捎药（`ally_aid` + `grantInTransaction` 幂等发奖）、宿敌野外截阻与当众造谣（`rival_act`，绝不秒杀）；
     - `dynamic-letters.ts`：在保留首信契约前提下，新增故人远游辞行、破境报喜、受伤求助、城镇危局等事件驱动续信（遵守未拆信保护与 3 日冷却）；
     - `entity-sync.ts`：玩家赠礼入账 `notableItems` 与提振心绪、赠疗伤丹即时治伤并获额外羁绊、坊市 NPC 拍品同步入账。
  4. **上下文与前端轻量化透出**：`runtime.ts`、`npc-bonds.ts`、`npc-interaction-service.ts`、`dialogue-context.ts`（预算内注入 `living_cue`）、`web/src/i18n.ts`、`web/src/modals/bonds.ts`、`web/src/panels/scene-card.ts` 同步呈现 NPC 心绪、目标、体况与财力状态。
- 涉及文件：新增 `docs/living-npc-modular-plan.md`、`server/src/domain/living-npc/*`（8 文件）、`server/src/game/living-npc/*`（5 文件）、`scripts/verify-living-npc-ecosystem.ts`；修改 `.env.example`、`package.json`、`docs/README.md`、`docs/WORLD_MODULAR_GUIDE.md`、`docs/PROGRESS.md`、`scripts/README.md`、`server/src/shared/config.ts`、`server/src/shared/world-modules.ts`、`server/src/domain/types.ts`、`persistence-change.ts`、`world-tick.ts`、`npc-move.ts`、`npc-schedule.ts`、`npc-intent.ts`、`npc-lifecycle.ts`、`customer-price.ts`、`actions/buy.ts`、`server/src/db/repositories/world-repo.ts`、`llm-world-state-repo.ts`、`server/src/game/runtime.ts`、`npc-interaction-service.ts`、`npc-bonds.ts`、`dialogue-context.ts`、`auction-settlement.ts`、`web/src/i18n.ts`、`web/src/modals/bonds.ts`、`web/src/panels/scene-card.ts`。
- 验证：
  - `npm run check`（`server` + `web` `tsc --noEmit`）与 `npm run build`（Vite 440ms）：全部 0 错误通过；
  - `npm run verify:living-eco`：**35/35 全绿通过**；
  - `npm run verify`（`verify-all.ts`）：**126/126 全绿通过**（含源目录只读清单与哈希复核）；
  - `npm run verify:world`（52/52）与全部 24 套 `verify:features`（含 `verify:consistency` 35/35）：**100% 全绿通过**。
- 遗留/备注：无。

### 2026-12-30 · feat: 活世界 NPC 二期插件（恩怨调停/寿终衣钵/缺料定制）与 `living_npc_voice` AI 润色层（本次提交）

- 内容：
  1. **零侵入接入双层插件总线**：未改动 `world-tick.ts` / `npc-move.ts` / `npc-schedule.ts` / `npc-intent.ts` 一行代码，直接以 3 个独立纯域插件 + 1 个业务层 AI 润色插件注册进活世界插件总线（全局活世界插件数由 9 扩至 **13**，AI 世界模块由 9 扩至 **10**），二期数据共享惰性 KV `world_meta['living_npc_stage2']`（`stage2-store.ts` + `world-repo.ts`，零 DDL 迁移与 parity 零漂移）。
  2. **二期 3 大纯规则插件落地**：
     - **`npc_rivalry`（NPC 间恩怨冲突与调停站队）**：`server/src/domain/living-npc/plugins/npc-rivalry.ts` 依据 `npc-ties` 负信任与市集压力在同地演化真实纠纷（全服上限 4 桩、存续 3 日）；业务层 `mediateNpcConflict` 支持同地「居中调停」（`checkAttr` 悟性检定、提升双方 `ties.trust` 与玩家双边交情）或「选边站队」（偏方大增好感、对立方结怨），严禁异地调停与重复结算；
     - **`npc_succession`（寿终衣钵承接与旧物托付）**：`server/src/domain/living-npc/plugins/npc-succession.ts` 排在 `lifecycle_metabolism` 之后（`order: 55`），每当持久 NPC 寿终或远游离境即按 `npc-ties` 亲疏选定存活继承人，移交标志旧物（`notableItems`）与随身灵石、将逝者遗志写入继承人 `currentGoals` 并发布 `world` 级传承事件（幂等防重）；
     - **`npc_craft_service`（实体缺料悬赏与带料定制）**：`server/src/domain/living-npc/plugins/npc-craft-service.ts` 依据实体库存/伤势自动发布真实 `ITEMS` 收料悬赏（`fulfillNpcBounty` 原子扣料付酬并回升商铺库存 +25）；并为药师/铁匠/道士提供 9 门带料定制配方（`orderNpcCraft` 校验交情门槛、享熟客与心绪工费折扣、满包转待领收据、每日每匠师上限 2 次）。
  3. **第 13 插件 `living_npc_voice`（规则为骨、AI 为笔防幻觉润色层）**：`server/src/game/living-npc/plugins/living-npc-voice.ts` 注册为第 10 个世界 AI 模块（独立开关 `WORLD_MOD_LIVING_NPC_VOICE_AI`，预算 `living_npc_voice: 36`，走 `fast` 结构化 JSON `{text}` 槽位，`maxOutputTokens: 200`、`maxRetries: 0`）。所有规则事实与账本在 SQLite 事务提交后再异步润色，经 `explainFlavorTextViolation` + `guardPolishedTextReason` + 主人物名必含校验双闸门放行后静默覆写正文；AI 关闭、超时或跑偏时零阻塞保留规则原文。覆盖动态续信、挚交来访、宿敌使绊、纠纷结案及衣钵/纠纷世界动态。
  4. **REST 接口与前端场景/交互卡**：`server/src/routes/host.ts` 新增 `GET /host/living-npc/world` 与 `POST /host/living-npc/{mediate,bounty/fulfill,craft}`；`host-runner.ts` 投影 `livingNpcWorld`；`web/src/panels/scene-card.ts` 展示同地江湖纠纷一键调停/站队条，`web/src/panels/npc-actions.ts` 接入缺料悬赏交付按钮与「带料定制」页签，`web/src/i18n.ts` 补齐 `npc_mediate / npc_bounty / npc_craft / npc_legacy` 中文标签。
- 涉及文件：新增 `server/src/domain/living-npc/stage2-store.ts`、`server/src/domain/living-npc/plugins/npc-rivalry.ts`、`npc-succession.ts`、`npc-craft-service.ts`、`server/src/game/living-npc/stage2-services.ts`、`server/src/game/living-npc/plugins/living-npc-voice.ts`、`scripts/verify-living-npc-stage2.ts`；修改 `.env.example`、`package.json`、`docs/living-npc-modular-plan.md`、`docs/WORLD_MODULAR_GUIDE.md`、`docs/PROGRESS.md`、`scripts/README.md`、`server/src/domain/ai-view.ts`、`server/src/domain/living-npc/contracts.ts`、`index.ts`、`server/src/domain/types.ts`、`persistence-change.ts`、`server/src/db/repositories/world-repo.ts`、`llm-world-state-repo.ts`、`server/src/shared/world-modules.ts`、`server/src/game/ai-budget.ts`、`ai-gateway.ts`、`ai-provider.ts`、`ai-slots.ts`、`runtime.ts`、`server/src/game/living-npc/index.ts`、`plugins/bond-proactive.ts`、`plugins/dynamic-letters.ts`、`server/src/game/npc-interaction-service.ts`、`host-runner.ts`、`server/src/routes/host.ts`、`web/src/state.ts`、`api/client.ts`、`i18n.ts`、`panels/npc-actions.ts`、`panels/scene-card.ts`、`main.ts`、`scripts/verify-living-npc-ecosystem.ts`。
- 验证：
  - `npm run check`（`server` + `web` `tsc --noEmit`）与 `npm run build`（Vite 473ms）：全部 0 错误通过；
  - `npm run verify:living-s2`：**41/41 全绿通过**（含 `living_npc_voice` 防幻觉双闸门、合规润色升级与独立关闸 7 项断言）；
  - `npm run verify:living-eco`：**35/35 全绿通过**；
  - `npm run verify:traits`：**21/21 全绿通过**；
  - `npm run verify:npc-interact`（16/16）、`verify:bonds`（10/10）、`verify:chronicle`（17/17）、`verify:living`（全通过）与 `npm run verify`（`verify-all.ts` 全部 123 项业务与世界引擎断言全绿；末段本机旧源目录 `D:\weixin-mud\.code-graph\*.db-wal` 受本机外部索引进程实时写入影响，不涉及本仓库改动）。
- 遗留/备注：第一阶段已提交为 `5733289`；二期三插件与 `living_npc_voice` 随本次一并提交（`b52a7a8`）。

### 2026-12-30 · feat: 活世界 NPC 三期三大江湖社会插件（节令雅集 + 名师传承 + 市井风闻网）（本次提交）

- 内容：
  1. **零侵入扩容至 16 大活世界插件**：仍未改动 `world-tick.ts` / `npc-move.ts` / `npc-schedule.ts` / `npc-intent.ts` 一行代码，直接向纯域总线注册 3 个三期插件（`npc_gathering` / `npc_mentorship` / `npc_rumor_network`），共享零 DDL 惰性存储 `world_meta['living_npc_stage3']`（`stage3-store.ts` + `world-repo.ts`），`newWorld()` 保持 parity 零漂移。
  2. **三期 3 大纯域插件与联动闭环**：
     - **`npc_gathering`（节令集市 / 论道雅集 / 回春义诊）**：`server/src/domain/living-npc/plugins/npc-gathering.ts`（order 22）按 3 日周期开启持续 2 日的公开聚会（青石/云集大集、悦来论道茶话、回春堂义诊药会），白昼经 `proposeDestination` 牵引游方/带伤活人奔赴会场；业务层 `attendNpcGathering` 支持当场赴会获灵石、论道获修为或助治在场伤者（治愈实体伤势并加交情），每场幂等不重领；
     - **`npc_mentorship`（名师指点与师徒传承脉络）**：`server/src/domain/living-npc/plugins/npc-mentorship.ts`（order 48）识别镇中匠师/宗师与高境持久活人所擅科目（丹道/锻器/符阵/吐纳/剑意），NPC 间可自发结成有界师徒脉络（全服上限 6 对），并在 `npc_succession` 寿终托付时赋予徒弟衣钵第一顺位；业务层 `seekNpcGuidance` 校验交情门槛与每日 1 次上限，经 `grantInTransaction` 守界授予修为（挚交免茶仪、累计受教 3 次正式授「记名受业」）；
     - **`npc_rumor_network`（市井风闻与熟人打听网）**：`server/src/domain/living-npc/plugins/npc-rumor-network.ts`（order 60）自动采撷公开活世界事件（聚会/纠纷/悬赏/衣钵/师承/破境）并在同地清醒活人间口耳相传（货郎/王掌柜/茶博士/乞儿等耳目传播更快）；业务层 `inquireNpcRumor` 严格零剧透，仅返公开风闻与玩家已相识故人去处（每 NPC 每日限 2 次）。
  3. **AI 润色层扩展、REST 接口与前端界面**：`living-npc-voice.ts` 新增 `'gathering' | 'guidance' | 'rumor'` 三类润色场景并继续严守双防幻觉闸门；`routes/host.ts` 新增 `POST /host/living-npc/{gathering/attend,guidance,rumor}`；`stage2-services.ts` 将三期 `localGatherings / worldGatherings / recentLineages / activeRumorCount` 聚合进 `/host/living-npc/world`；前端 `scene-card.ts` 展示同地节令雅集一键赴会条，`npc-actions.ts` 接入「请益 · 科目」「打听风闻」与「记名受业 / 师承」展示。
- 涉及文件：新增 `server/src/domain/living-npc/stage3-store.ts`、`server/src/domain/living-npc/plugins/npc-gathering.ts`、`npc-mentorship.ts`、`npc-rumor-network.ts`、`server/src/game/living-npc/stage3-services.ts`、`scripts/verify-living-npc-stage3.ts`；修改 `.env.example`、`package.json`、`docs/living-npc-modular-plan.md`、`docs/WORLD_MODULAR_GUIDE.md`、`docs/PROGRESS.md`、`scripts/README.md`、`server/src/domain/living-npc/contracts.ts`、`index.ts`、`plugins/npc-succession.ts`、`server/src/domain/types.ts`、`persistence-change.ts`、`server/src/db/repositories/world-repo.ts`、`llm-world-state-repo.ts`、`server/src/shared/world-modules.ts`、`server/src/game/living-npc/index.ts`、`stage2-services.ts`、`plugins/living-npc-voice.ts`、`server/src/game/npc-interaction-service.ts`、`server/src/routes/host.ts`、`web/src/api/client.ts`、`i18n.ts`、`panels/scene-card.ts`、`panels/npc-actions.ts`、`main.ts`、`scripts/verify-living-npc-stage2.ts`。
- 验证：
  - `npm run check`（`server` + `web` `tsc --noEmit`）与 `npm run build`（Vite 457ms）：全部 0 错误通过；
  - `npm run verify:living-s3`：**37/37 全绿通过**；
  - `npm run verify:living-s2`（41/41）、`verify:living-eco`（35/35）、`verify:npc-interact`（17/17）、`verify:bonds`（10/10）、`verify:chronicle`（17/17）、`verify:living`（18/18）、`verify:traits`（21/21）、`verify:consistency`（35/35）：**全部 100% 全绿通过**。
- 遗留/备注：一/二/三期活世界插件生态（16 大插件）均已提交本地 `master`（`09c5260`）。

### 2026-12-30 · feat: 活世界 NPC 四期全景闭环（全局脉搏反哺 + 托管日常感知 + 众生世相全服总览弹窗）（本次提交）

- 内容：
  1. **活世界脉搏统一反哺 6 大核心系统**：`server/src/game/world-pulse.ts` 新增 `livingHighlights`（严格按 `displayNameOf` 对未相识人物脱敏、上限 3 条、受 `world.livingNpcEcosystem` 门控），并升级 `publicGlobalCueLine` 回落支持；同步接入 `free-encounter.ts`（V2 奇遇提案 `global_pulse.living_world_highlights`）、`town-gazette-service.ts`（周期镇志采风）、`dialogue-context.ts`（自由对话预算内提示）、`return-summary.ts`（久别归来摘要新增 `kind: 'living'` 众生世相播报，停走时严守 `worldPaused=true` 不补造年月）与 `host-daily-ai.ts`。
  2. **托管日常安全感知活世界**：`server/src/game/host-daily-ai.ts` 在 `travel` + `dailyAi` 模式下，当相邻地界正开公开节令雅集时优先将其推荐为安全 `detour` 绕道去处（绝不越权花灵石/接单），身处雅集或纠纷现场时温和提升 `talk` 权重并把 `living_world_highlights` 注入 `host_daily_intent` 载荷。
  3. **全服视图扩展与「众生世相」总览弹窗**：`server/src/game/living-npc/stage2-services.ts` 扩展 `GET /api/host/living-npc/world` 返回全服 `worldConflicts` / `recentRumors`（全量经 `maskNarration` 对未相识人物脱敏）与实时 `pluginSummary`（16 插件启停明细）；前端新增 `web/src/modals/living-world.ts` 弹窗并在右栏 `web/src/panels/right.ts` 增设「众生世相」入口（含实时计数角标），支持 6 分页筛选、同地一键赴会/调停/交料、异地一键「赶路前往」及 16 插件状态一览；`web/src/modals/return-summary.ts` 同步补齐「世相 / 异变 / 大势 / 世局」分类徽章。
- 涉及文件：新增 `web/src/modals/living-world.ts`、`scripts/verify-living-npc-stage4.ts`；修改 `package.json`、`docs/living-npc-modular-plan.md`、`docs/WORLD_MODULAR_GUIDE.md`、`docs/PROGRESS.md`、`scripts/README.md`、`server/src/game/world-pulse.ts`、`free-encounter.ts`、`town-gazette-service.ts`、`return-summary.ts`、`host-daily-ai.ts`、`server/src/game/living-npc/stage2-services.ts`、`web/src/state.ts`、`web/src/panels/right.ts`、`web/src/modals/return-summary.ts`、`web/src/main.ts`。
- 验证：
  - `npm run check`（`server` + `web` `tsc --noEmit`）与 `npm run build`（Vite 431ms）：全部 0 错误通过；
  - `npm run verify:living-s4`：**21/21 全绿通过**；
  - `npm run verify:living-s3`（37/37）、`verify:living-s2`（41/41）、`verify:living-eco`（35/35）、`verify:summary`（10/10）、`verify:daily`（33/33）、`verify:consistency`（35/35）、`verify:town`（12/12）：**全部 100% 全绿通过**。
- 遗留/备注：四期改动均保留在本地 `master`（`b3fcd0d`）。

### 2026-12-30 · feat: 活世界 NPC 五期插件（NPC 结伴出行 + 帮派势力互动）与 18 插件多轮长程 soak 校验（本次提交）

- 内容：
  1. **零侵入扩容至 18 大活世界插件**：仍未改动 `world-tick.ts` / `npc-move.ts` / `npc-schedule.ts` / `npc-intent.ts` 一行代码，在 `world_meta['living_npc_stage3']` 惰性结构向后兼容追加 `troupes`（上限 8）与 `factionOps`（上限 8），新增 2 大纯域插件并登记于 `LIVING_NPC_PLUGIN_REGISTRY`（16 → 18）：
     - **`npc_companion_travel`（NPC 结伴出行与同行漫游）**：`server/src/domain/living-npc/plugins/npc-companion-travel.ts`（order 24）让非坐镇活人结成商旅/采药/巡防/访道结伴小队（全服上限 2 支，每队 2–3 人），白昼领队沿真实路网推进、同伴自动向领队靠拢，抵埠完结互增 `ties` 并播报；业务层 `assistNpcTroupe` 支持同地护持获酬、结交全队与轻推商路安全（严禁远程、幂等防重）；
     - **`npc_faction_dynamics`（帮派势力互动与江湖立契）**：`server/src/domain/living-npc/plugins/npc-faction-dynamics.ts`（order 42）正式联动 `FACTIONS`（青岚郡府/云集坊市/黑风寨/青云宗/散修）与 `world.vars`/`world.situation` 演化剿匪护商令、联防保商契、灵材共市议与山门协查；无人协防的匪患到期恶化商路安全；业务层 `interveneFactionOp` 支持助阵/说合/反制三向介入，真实撬动世界变量、局势关系与派驻使者交情。
  2. **多轮长程压测 Soak 校验与真机缺陷闭环修复**：
     - 新增 `scripts/soak-living-npc.ts`（`npm run soak:living`），以 3 名并发角色跨越 48 轮 / 48 世界日 / 576 刻并穿插 4 次真实 SQLite 冷重启，连续校验 18 插件全路径、有界存储上限、对抗式幻觉注入 0 漏网、陌生人 0 泄密及冷重启零漂移；同时将 `living_npc_ecosystem` 作为模块 15 接入 `scripts/soak-all-12h.ts`；
     - **借长程 soak 实测发现并根治两处隐蔽边界问题**：① 修正 8 个二/三/五期纯域插件原先先 `touchStageXState` 截断再 `.push()` 导致满容时内存比冷重启多 1 条的越界漂移（统一改为先 `ensureStageXState` 追加再 `touchStageXState` 裁剪）；② 优化 `living-npc-voice.ts` 校验顺序，允许合规润色保留规则原文自身合法检定/收益数字（仍经 `guardPolishedTextReason` 严格禁止编造任何新数字）。
  3. **脉搏、AI 润色、REST 与前端「众生世相」扩展**：`living-npc-voice.ts` 新增 `troupe / faction` 场景；`world-pulse.ts` 与 `npc-rumor-network.ts` 自动纳入活跃结伴小队与帮派交涉；`routes/host.ts` 新增 `POST /host/living-npc/{troupe/assist,faction/intervene}`；前端 `scene-card.ts` 新增同地结伴护持条与帮派交涉条，`modals/living-world.ts` 扩展「结伴出行」「帮派互动」分页并实时展示 18 插件运行态。
- 涉及文件：新增 `server/src/domain/living-npc/plugins/npc-companion-travel.ts`、`npc-faction-dynamics.ts`、`server/src/game/living-npc/stage5-services.ts`、`scripts/verify-living-npc-stage5.ts`、`scripts/soak-living-npc.ts`；修改 `.env.example`、`package.json`、`docs/living-npc-modular-plan.md`、`docs/WORLD_MODULAR_GUIDE.md`、`docs/PROGRESS.md`、`scripts/README.md`、`scripts/soak-all-12h.ts`、`scripts/verify-living-npc-stage3.ts`、`verify-living-npc-stage4.ts`、`server/src/domain/living-npc/contracts.ts`、`index.ts`、`stage3-store.ts`、`plugins/{npc-rivalry,npc-succession,npc-craft-service,npc-gathering,npc-mentorship,npc-rumor-network}.ts`、`server/src/db/repositories/llm-world-state-repo.ts`、`server/src/shared/world-modules.ts`、`server/src/game/living-npc/{index,stage2-services,plugins/living-npc-voice}.ts`、`server/src/game/world-pulse.ts`、`server/src/routes/host.ts`、`web/src/{api/client,i18n,state,main,panels/scene-card,panels/right,modals/living-world}.ts`。
- 验证：
  - `npm run check`（`server` + `web` `tsc --noEmit`）与 `npm run build`（Vite）：全部 0 错误通过；
  - `npm run verify:living-s5`：**37/37 全绿通过**；
  - 全 5 期活世界专测：`verify:living-s4`（21/21）、`verify:living-s3`（37/37）、`verify:living-s2`（41/41）、`verify:living-eco`（35/35）全部 0 失败；
  - `npm run soak:living -- --rounds 48 --restart-every 12`：**48 轮 / 48 世界日 / 576 刻 / 4 次真实 SQLite 冷重启 / 0 报错 / 0 幻觉漏网 / 0 陌生人泄密 / 0 冷重启漂移 / 峰值堆 92.4 MB**（处理纠纷 16、交悬赏 39、赴雅集 32、请益 24、打听风闻 48、护持结伴 28、帮派介入 36、寿终衣钵传承 8）；
  - `npm run soak:12h -- --duration-min 0.25 --mock-ai --cycle-delay-ms 100`（含模块 15 活世界 18 插件）：**14 周期 / 1 次冷重启 / `errTotal: 0` 通过**。
- 遗留/备注：一至五期活世界 NPC 模块化生态（18 大插件 + 长程 soak 校验）均已提交本地 `master`，未推送远端。

## 进行中（未提交，不在主干）

- 无。

## 记录模板（追加到本文件末尾）

```markdown
### YYYY-MM-DD · <type>: <一句话摘要>（提交 `<hash>` 或「本次提交」）

- 内容：改了什么、为什么改
- 涉及文件：主要文件 / 模块
- 验证：执行的命令与结果（如 `tsc --noEmit`、`verify-all.ts`）
- 遗留/备注：未完成项、已知问题、需要同事注意的事项
```
