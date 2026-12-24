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
| 全量自动验收 | `scripts/verify-all.ts` 119/119 通过（2026-12-23，见 `docs/verify-report.json`） |
| 世界引擎专项 | `scripts/verify-world-engine.ts`（含 `verify-world-stories.ts`）50/50 通过 |
| 专项验收（合计） | `npm run verify:features` 127/127 通过（`scarce` 16、`chronicle` 17、`summary` 10、`aspiration` 10、`policy` 9、`bonds` 10、`age` 22、`daily` 33） |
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
