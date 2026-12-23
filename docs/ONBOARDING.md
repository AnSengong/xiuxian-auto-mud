# 新人上手指南（ONBOARDING）

欢迎加入《仙途自衍》。按下面顺序做，第一天就能在**不碰高风险内核**的情况下跑通项目并交出一份可合并的 PR。

## 0. 先知道这是一款什么游戏

> 规则为骨、AI 为笔的托管式文字修仙：世界与 NPC 自己在时间里活着运转，玩家只定下所求、在关键处拍板，其余交给规则推进；大模型只把已经裁定的事实演绎成有温度的文字，绝不凭空改写玩家的命数。

- 默认 `AI_ENABLED=0`，纯规则即可游玩（自动托管、探索、固定 21 条奇遇池）。
- 开启 AI 后，大模型只出严格 JSON 提案，所有结果必须过白名单、Validator、`guardPolishedText` 与回退，**权威状态永远在规则与 SQLite**。

## 1. 环境与启动（约 10 分钟）

要求：Node.js ≥ 22.6（实测 v22.12.0）+ npm；不需要单独安装数据库。

```powershell
# Windows（PowerShell，在仓库根目录）
.\start.ps1
```

```bash
# macOS / Linux（在仓库根目录）
chmod +x start.sh && ./start.sh
```

脚本会自动：从 `.env.example` 生成 `.env`（已存在则不覆盖）、创建 `data/`、安装 `server/` 与 `web/` 依赖、构建 `web/dist`，然后启动服务。

打开 **http://localhost:3100** ，点几下托管、探索、奇遇、背包，先对游戏有体感。默认不消耗任何 Token。

> 前端热更新开发：另开终端 `cd web && npm run dev`，访问 http://localhost:5174（`/api` 自动代理到 3100）。

## 2. 阅读顺序（约半天，按需跳读）

1. `README.md` —— 它是什么、怎么玩、有哪些核心机制
2. `CONTRIBUTING.md` —— 协作规范、分支、禁区、验证命令、进度记录要求
3. `docs/PROGRESS.md` —— 已经做过什么、当前状态与遗留事项
4. `docs/ARCHITECTURE.md` —— 分层、关键数据流、改某功能该看哪些文件
5. `docs/player-life-design.md` —— 玩法设计思想
6. `docs/architecture-and-anti-hallucination.md` —— 防幻觉闸门与设计红线
7. `docs/extraction-manifest.md` —— 哪些来自旧工程、抽取边界
8. 可选：`docs/codex-task-llm-random-world-engine.md`（世界引擎阶段任务书）

## 3. 跑一遍验收（提交前必跑）

在仓库根目录：

```powershell
npm run check          # 服务端 + 前端 tsc --noEmit
npm run verify         # 全量自动验收 verify-all.ts（最近一次 117/117）
npm run verify:scarce  # 稀缺资源专项（16/16）
```

单独跑前端构建：`npm run build`。  
验收脚本使用独立临时 SQLite，不会污染你的 `data/xiuxian.db`；没有旧源目录 `D:\weixin-mud` 时会自动跳过源目录只读复核。

## 4. 第一项任务怎么挑

**先从文档、脚本或外围入手，不要一上来改规则内核和 `game/runtime.ts`。** 候选（先与 owner 确认避免撞车）：

1. `docs/architecture-overview`：补充或改进 `docs/ARCHITECTURE.md`（读代码后把模块职责/数据流写清楚）。
2. `docs/scripts-index`：完善 `scripts/README.md`（每个脚本的用途、命令、预期结果）。
3. `test/story-cases`：给 `scripts/verify-world-stories.ts` 增加一条多步故事链回归用例（只增不改现有语义）。
4. `docs/onboarding-faq`：把你在启动/验收中踩到的坑补进本文件「常见问题」。

开始前：

```powershell
git checkout master
git pull
git checkout -b docs/architecture-overview   # 或 feat/ fix/ test/ 前缀
```

完成后：

1. 在 `docs/PROGRESS.md` 文末追加一条记录（模板见 `CONTRIBUTING.md`）。
2. 跑 `npm run check` 与 `npm run verify`（前端改动再加 `npm run build`）。
3. 提交并推送分支，在 GitHub 开 PR，写清改了什么、为什么、怎么验证。
4. **不要直接 push `master`**（建议 owner 已在仓库设置 master 分支保护，要求 PR）。

## 5. 常见问题

- **`tsc` 报找不到 `data/` 里的模块？** 确认克隆完整；`server/src/domain/data/` 已纳入 Git。
- **`verify-all.ts` 里源目录复核被跳过？** 正常：非原开发机没有 `D:\weixin-mud`。想指定路径可设环境变量 `XIUXIAN_SOURCE_ROOT`。
- **3100 端口被占用？** 改 `.env` 里 `PORT=...`，或先关掉占用进程。
- **页面打开是空白 / 404？** 先 `npm run build` 生成 `web/dist`，或直接重新跑 `start.ps1` / `start.sh`。
- **AI 不回复 / 没消耗 Token？** 默认 `AI_ENABLED=0` 是故意的；要接模型自行在**本机** `.env` 填 endpoint、key 与模型名，切勿提交 `.env`。
- **Windows 控制台中文乱码？** `start.ps1` 已是 UTF-8 BOM + CRLF；若手动改过请保持该编码。
- **提交前必须检查**：`git status` 里不能有 `.env`、`data/`、`*.db`、`*.log`、`node_modules/`、`web/dist/`。

## 6. PR 检查清单

- [ ] 分支基于最新 `master`，一次 PR 只做一件事
- [ ] 改动已在 `docs/PROGRESS.md` 追加记录
- [ ] `npm run check` 通过
- [ ] `npm run verify` 通过（前端改动再加 `npm run build`）
- [ ] 未提交任何密钥、数据库、日志
- [ ] PR 描述包含：改了什么 / 为什么 / 怎么验证 / 是否破坏兼容
