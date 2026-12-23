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
| 全量自动验收 | `scripts/verify-all.ts` 117/117 通过（2026-12-23，见 `docs/verify-report.json`） |
| 世界引擎专项 | `scripts/verify-world-engine.ts`（含 `verify-world-stories.ts`）50/50 通过 |
| 专项验收（合计） | `npm run verify:features` 72/72 通过（`scarce` 16、`chronicle` 17、`summary` 10、`aspiration` 10、`policy` 9、`bonds` 10） |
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

## 进行中（未提交，不在主干）

当前无未提交的进行中改动。

## 记录模板（追加到本文件末尾）

```markdown
### YYYY-MM-DD · <type>: <一句话摘要>（提交 `<hash>` 或「本次提交」）

- 内容：改了什么、为什么改
- 涉及文件：主要文件 / 模块
- 验证：执行的命令与结果（如 `tsc --noEmit`、`verify-all.ts`）
- 遗留/备注：未完成项、已知问题、需要同事注意的事项
```
