# 仙途自衍 · 托管决策 + 活世界 NPC + 多模型防幻觉文字修仙

独立项目，从旧版只读 MUD 工程抽取规则内核，并新增托管调度、五维性情、三维模型路由、防幻觉闸门与单页 HTML 界面。本工程自带独立 Git、独立端口（后端 **3100** / 前端开发 **5174**）与全新 SQLite `data/xiuxian.db`。

> 团队协作：先读 [docs/ONBOARDING.md](docs/ONBOARDING.md)（新人上手 + 第一项任务）与 [CONTRIBUTING.md](CONTRIBUTING.md)（分支、提交规范、禁止提交的文件、验证命令）；全部文档索引见 [docs/README.md](docs/README.md)。

## 快速开始（克隆后）

```powershell
git clone <仓库地址> xiuxian-auto-mud
cd xiuxian-auto-mud
.\start.ps1           # Windows
# ./start.sh          # macOS / Linux（首次可先 chmod +x start.sh）
```

`start.ps1` / `start.sh` 会自动从 `.env.example` 生成 `.env`（已存在则不覆盖）、创建 `data/`、安装依赖并构建 `web/dist`，然后启动服务；浏览器打开 **http://localhost:3100** 即可游玩。

根目录提供统一 npm 快捷命令（在仓库根执行）：`npm run dev`（服务端）、`npm run dev:web`（前端热更新）、`npm run build`、`npm run check`、`npm run verify`、`npm run verify:world`、`npm run verify:features`（串行回归全部 21 套功能专项）、`npm run demo:world`、`npm run soak:12h`、`npm run smoke`；完整列表见 [scripts/README.md](scripts/README.md) 与 [package.json](package.json)。

## 一键启动（Windows）

1. 确保 Node.js ≥ 22.6（当前实测 v22.12.0）与 npm。
2. 在仓库根目录双击 `start.bat`，或在 PowerShell 执行：
   ```powershell
   .\start.ps1
   ```
3. 浏览器打开 **http://localhost:3100** 即可游玩。
   - 默认 `AI_ENABLED=0`：纯规则零 Token，可自动托管、探索、触发固定 21 条奇遇池。
   - 首次运行会自动从 `.env.example` 生成 `.env`、创建 `data/`、安装依赖并构建 `web/dist`。
   - 强制重装依赖加 `-Reinstall`，只跳过前端构建加 `-NoBuild`；macOS / Linux 手工命令见 [CONTRIBUTING.md](CONTRIBUTING.md)。

前端热更新开发：另开终端 `cd web; npm run dev` 访问 `http://localhost:5174`（`/api` 自动代理到 3100）。

## 接入大模型（多模型可插拔）

编辑项目根 `.env`（不要提交真实密钥，`.env` 已被忽略）：

### A. 国产 Chat Completions 直连（例如 DeepSeek）

```dotenv
AI_ENABLED=1
# 推荐写完整 /chat/completions；只写 .../v1 也会自动补齐一次
AI_ENDPOINT=https://api.deepseek.com/v1/chat/completions
AI_API_KEY=你的Key
AI_MODEL=deepseek-chat
AI_SLOT_FAST_MODEL=deepseek-chat
AI_SLOT_NARRATIVE_MODEL=deepseek-chat
AI_SLOT_JUDGE_MODEL=deepseek-chat
AI_FALLBACK_MODEL=deepseek-chat
# 国产直连：AI_PROXY 留空；若与代理混用，把 api.deepseek.com 写进 AI_NO_PROXY
```

### B. 海外模型（如 Gemini）走本地代理

```dotenv
AI_ENABLED=1
AI_ENDPOINT=https://generativelanguage.googleapis.com/v1beta/openai/chat/completions
AI_API_KEY=你的Key
AI_MODEL=gemini-2.5-flash
AI_PROXY=http://127.0.0.1:7890
AI_NO_PROXY=localhost,127.0.0.1
AI_FALLBACK_MODEL=gemini-2.5-lite
```

### C. 国产直连与海外代理混配（按槽位分开）

```dotenv
AI_ENABLED=1
# 默认槽位：国产直连
AI_ENDPOINT=https://api.deepseek.com/v1/chat/completions
AI_API_KEY=国产Key
AI_MODEL=deepseek-chat
AI_NO_PROXY=localhost,127.0.0.1,api.deepseek.com
# 仅叙事槽位走海外端点与海外 Key，且只让叙事槽位走代理
AI_SLOT_NARRATIVE_ENDPOINT=https://generativelanguage.googleapis.com/v1beta/openai/chat/completions
AI_SLOT_NARRATIVE_MODEL=gemini-2.5-flash
AI_SLOT_NARRATIVE_API_KEY=海外Key
AI_PROXY=http://127.0.0.1:7890
AI_PROXY_SLOTS=narrative
```

> `AI_NO_PROXY` 只按目标主机跳过代理；同一请求只会走一个端点（不会对海外端点误走国产直连，也不会让国产直连被全局代理劫持）。按槽位端点/Key 未配时回落 `AI_ENDPOINT`/`AI_API_KEY`。

- 三槽位：`AI_SLOT_FAST_MODEL`（高速日志/摘要）、`AI_SLOT_NARRATIVE_MODEL`（关键奇遇/斗法/交涉叙事）、`AI_SLOT_JUDGE_MODEL`（受限 JSON 提案/裁判）；未填自动回落到 `AI_MODEL`。
- 单次故障切换：主模型超时 / 5xx / 非 JSON 时自动用 `AI_FALLBACK_MODEL` 再试一次（保留原超时不重试纪律，只切一次备用）。
- 预算：`AI_PERSONAL_DAY_LIMIT`（默认 144）、`AI_SHARED_DAY_LIMIT`（默认 3336），本地单人调试可调大。
- 页面「模型与预算」弹窗可临时改 endpoint / API Key / 默认模型（Key 只写不读，永不回显）；页面提交的 Key 覆盖保存在本机 `data/xiuxian.db` 的 `world_meta.ai:config`，重启后仍保留。环境变量控制的槽位、代理状态只读展示。
- `AI_ENDPOINT` 填完整 `.../chat/completions`，或只填 `.../v1` / `.../v1beta/openai`（自动补一次，不会拼成 `/chat/completions/chat/completions`）；其它地址按兼容代理 `{model,purpose,rule_text}` 形状发送。
- 真模型冒烟（默认不发请求，必须显式 `--run` 且 `.env` 中 `AI_ENABLED=1` 与 `AI_API_KEY` 非空）：
  ```powershell
  # 在仓库根目录执行
  node --experimental-strip-types --experimental-sqlite --disable-warning=ExperimentalWarning scripts/live-smoke.ts --run --max-calls 12
  ```
  结果脱敏写入 `docs/live-smoke-report.json`（已 `.gitignore`，不含 Key/Authorization）。

## 试玩故人来信与随机奇遇

在「此生所求」选「磨砺剑道」，到悦来酒肆和在场醒着的王掌柜交谈，往西回镇中歇息。等歇息生效后，到「修仙纪 · 尺素」点开未拆信。来信要求身份已知且交情为正，每位故人只寄首信；拆信后再次与寄信人交谈会触发一次重逢记录并引用原信。关闭 AI 也能体验。

启用 AI 时默认开启世界引擎（已接入 V2 多效果提案、8 类临时原型 NPC、最多 3 步事件链、5 类公开/在场世界机会筛选与药铺打听线索）。选择「原地探索」并单步推进，机缘满后下一步尝试生成奇遇，托管停下等你拍板。默认阈值为 4，冷却为 2 个有效行动。设置 `LLM_WORLD_ENGINE_ENABLED=0` 恢复旧模式。新模式下可用 `LEGACY_STORY_TEXT_ENABLED=1` 恢复旧剧情引导。详见[玩家的一生](docs/player-life-design.md)和[开发任务书](docs/codex-task-llm-random-world-engine.md)。

## 核心机制

- **权威状态**：SQLite + 事务（`server/src/db`）；世界时钟（默认 1 刻=2.5 分钟）、玩家动作不推进全服时辰；NPC 移动/日程/LOD/认知传播沿用旧内核。
- **托管**：`server/src/game/host-runner.ts`，按五维性情与策略自动 move/explore/rest/cultivate，所有动作只经 `runAction`；遇奇遇/战斗/待领/委托/异常立即暂停。
- **随机奇遇**：`free-encounter.ts` 让 LLM 只出严格 JSON 提案（2–4 选项、效果/幅度枚举、可选检定），Validator 过白名单后挂起；玩家拍板后先规则检定与落库，再让模型演绎结果；失败/关闭/非法回退 21 条固定奇遇池。
- **防幻觉**：事实只读注入、信息迷雾（Fate.sense + 境界差）、ID 白名单、软属性限幅、`guardPolishedText` 拦截新增 ASCII/中文数字与无依据强动词、NPC 存活/在场门禁与认知隔离、JSON 校验失败回退+Token 预算与 `rid/trace_id/slot/snapshot_hash/fallback` 记账。
- **待领奖励**：`reward-service.ts` 幂等发奖；背包容量满时进入 `pending_rewards` 待领收据，可在左侧/决策坞确认拿走或放弃；唯一道具支持 `instanceId` 与 `chronicle[]` 来源履历。

## 开发与目录

```
xiuxian-auto-mud
├─ package.json        根快捷命令（dev / build / check / verify / verify:world / verify:scarce / smoke）
├─ server/             Fastify + node:sqlite 服务端（阶段 1 抽取 + 阶段 2/3 扩展）
│  └─ src/
│     ├─ game/         runtime / host-runner / free-encounter / reward-service / ai-*.ts / llm-world-engine.ts / personal-letter.ts / scarce-resources.ts
│     ├─ domain/       纯规则内核（抽取优先复用，未重写战斗与记忆公式）
│     │  └─ data/      规则内容数据（已纳入 Git；说明见该目录 README.md）
│     ├─ db/           schema.sql / driver.ts / repositories
│     ├─ routes/       game / auth / health / extensions / host
│     └─ shared/       config.ts（PORT/DB/AI 全配置）与 view/contract 类型
├─ web/                Vite + TypeScript 单页（legacy-vue/ 为 14 个旧 Vue 组件，仅历史参考、不参与构建）
├─ scripts/            验收 / 冒烟脚本（索引见 scripts/README.md）
├─ docs/               README.md（导航）/ ONBOARDING.md / ARCHITECTURE.md / PROGRESS.md / 设计与提取文档
├─ .env.example        环境变量模板（真实 .env 不提交）
├─ .editorconfig / .gitattributes
├─ CONTRIBUTING.md     协作开发指南（分支、提交规范、禁止提交的文件、验证命令、进度记录）
├─ start.ps1 / start.bat / start.sh
└─ data/               SQLite 运行时目录（git 忽略）
```

## 验证命令

```powershell
# 在仓库根目录执行
npm run check          # 服务端 + 前端 tsc --noEmit
npm run build          # 前端构建（web → dist）
npm run verify           # 全量自动验收 verify-all.ts（独立临时库）
npm run verify:world     # 世界引擎专项（含多步故事链）
npm run verify:scarce    # 稀缺资源专项
npm run verify:chronicle # 修仙纪 / 传记专项
```

> 也可直接运行 `node --experimental-strip-types --experimental-sqlite --disable-warning=ExperimentalWarning scripts/<脚本名>.ts`；各脚本用途与预期结果见 [scripts/README.md](scripts/README.md)。

`scripts/verify-all.ts` 使用独立临时数据库，不会污染正式 `data/xiuxian.db`；最近一次 **117/117 通过**（以 `docs/verify-report.json` 为准；含原 69 项基线、世界引擎与多步故事专项回归、源目录只读复核；同事机器上没有旧源目录 `D:\weixin-mud` 时会自动跳过该复核，也可用 `XIUXIAN_SOURCE_ROOT` 指定）。详细闸门与属性激活表见 `docs/architecture-and-anti-hallucination.md`，抽取边界见 `docs/extraction-manifest.md`。每次修改的进度记录见 `docs/PROGRESS.md`（提交前必须追加）。

> 真模型冒烟脚本 `scripts/live-smoke.ts` 已验证：不传 `--run` 零网络；使用本机 mock 完整试跑 12/12 物理调用硬上限、5 次提案 + 5 次润色 + 1 次短超时故障回退与脱敏（报告不含 Key/Bearer）。真实模型调用需你填好 `.env` 后自行执行。

## 当前阶段状态

- Commit 1：纯净分拆基线（911+ 依赖闭包复用、默认关闭世界冻结/踢下线、独立端口 3100 与 DB 路径）
- Commit 2：多模型三槽位/代理/单次故障切换/观测列、幂等奖励与待领、`guardPolishedText` 升级、受限自由奇遇协议
- Commit 3：Fate 转正、`check` 五档检定、持久状态 `statuses[]`、`deriveStats` 收口、五维性情权重、NPC 生命周期、前台托管调度器
- Commit 4：单页三栏界面（规则事实/AI 演绎分标）、模型与预算弹窗、底部决策坞、单端口 3100 托管
- Commit 5：自动验收脚本、防幻觉/析构文档与交付报告
- 阶段 6（`c1b53a6`）：LLM 世界引擎、故人来信、多步事件链与规则内容数据入库（`verify-all.ts` 116/116）
- 阶段 7（`fef620f`）：协作指南与格式规范、`verify-all.ts` 便携化、首个 GitHub 仓库推送
- 阶段 8（`a778bc6`）：P0 清理——稀缺资源竞争裁定收尾、旧 Vue 组件迁入 `web/legacy-vue/`、启动横幅与文档同步
- 阶段 9：P1 工程化与文档体系——根 `package.json` 快捷命令、`start.sh`、`docs/ONBOARDING.md` / `docs/ARCHITECTURE.md` / `docs/README.md` 文档导航、`scripts/README.md`、`server/src/domain/data/README.md`、重点文件头注释
- 阶段 10（`c85635c`）：渐进随机世界四阶段（动态 NPC 落户冻结人设、先天/后天命格词条、周期小镇风貌、宗门风波与随机小宗门）、骨龄寿元、托管日常 AI、手动奇遇机缘槽与 `world_shift` 宏观级联，以及统一风格闸门与模块开关中枢（详见 [docs/WORLD_MODULAR_GUIDE.md](docs/WORLD_MODULAR_GUIDE.md)）
- 阶段 11（`e245c17`、`46b86f4`）：多人账号与跨地点传音玉简、全服/宗门世界事件与坊市拍卖默认开启及前端化、隐世家族与破隐出世跨势力战役、同行小队（10 静态 + 动态故人）与秘境界面、NPC 快捷交互卡片、右栏 5 页签与 SVG 拓扑图/快捷键/昼夜主题全面升级
- 规划与进行中：固定主干 + 随机任务动态长图（[docs/dynamic-map-growth-design.md](docs/dynamic-map-growth-design.md)）；逐次完整记录见 [docs/PROGRESS.md](docs/PROGRESS.md)（每次修改必须追加）
