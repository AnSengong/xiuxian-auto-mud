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
| 全量自动验收 | `scripts/verify-all.ts` 116/116 通过（2026-12-22，见 `docs/verify-report.json`） |
| 世界引擎专项 | `scripts/verify-world-engine.ts`（含 `verify-world-stories.ts`）48/48 通过 |
| 进行中（未提交） | 多人稀缺资源竞争裁定（见下方「进行中」，`tsc` 尚有 1 处类型错误待修） |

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

## 进行中（未提交，不在主干）

### 多人稀缺资源竞争裁定（`scarce-resources`）

- 文件：`server/src/game/scarce-resources.ts`、`scripts/verify-scarce-resources.ts`；另有 `server/src/db/driver.ts`、`server/src/db/schema.sql`、`server/src/routes/extensions.ts`、`web/src/api/client.ts`、`web/src/main.ts`、`web/src/style.css`、`docs/codex-task-llm-random-world-engine.md` 的未提交修改。
- 当前进度：`scripts/verify-scarce-resources.ts` 专项验收 16/16 通过；但服务端 `npx tsc --noEmit` 报 `server/src/game/scarce-resources.ts(127,125): error TS18048: 'it.n' is possibly 'undefined'`，尚未提交。
- 下一步：修复该类型错误 → 复跑服务端 `tsc --noEmit`、`verify-scarce-resources.ts`、`verify-all.ts` → 按本文件与 `CONTRIBUTING.md` 追加记录并提交。

## 记录模板（追加到本文件末尾）

```markdown
### YYYY-MM-DD · <type>: <一句话摘要>（提交 `<hash>` 或「本次提交」）

- 内容：改了什么、为什么改
- 涉及文件：主要文件 / 模块
- 验证：执行的命令与结果（如 `tsc --noEmit`、`verify-all.ts`）
- 遗留/备注：未完成项、已知问题、需要同事注意的事项
```
