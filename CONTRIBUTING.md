# 协作开发指南（CONTRIBUTING）

本项目为团队内部协作开发工程，修改前请先读完本页与 `README.md`。

## 1. 环境要求

- Node.js ≥ 22.6（实测 v22.12.0），自带 `node:sqlite` 与 `--experimental-strip-types`
- npm（随 Node.js 安装）
- Windows 可直接用 `start.bat` / `start.ps1`；macOS / Linux 参照下方手工命令
- 不需要数据库服务端：运行期使用本地 SQLite 文件 `data/xiuxian.db`

## 2. 首次拉取与启动

```powershell
git clone <仓库地址>
cd xiuxian-auto-mud
.\start.ps1
```

`start.ps1` 会自动完成：从 `.env.example` 生成 `.env`（已存在则不覆盖）、创建 `data/`、安装
`server/` 与 `web/` 依赖、构建 `web/dist`、启动后端并监听 `http://localhost:3100`。

手工启动（macOS / Linux 或调试用）：

```bash
cp .env.example .env
mkdir -p data
cd server && npm install && cd ..
cd web && npm install && npm run build && cd ..
cd server && npm run dev        # http://localhost:3100
# 前端热更新另开终端：
cd web && npm run dev           # http://localhost:5174，/api 自动代理到 3100
```

默认 `AI_ENABLED=0`，纯规则即可游玩；需要接大模型时再编辑本机 `.env`（配置方式见 `README.md` 第 2 节）。

## 3. 分支与提交规范

- 主干为 `master`（或 `main`），**不要直接向主干推送**；需求/修复统一走分支 + Pull Request。
- 分支命名建议：
  - `feat/<简短功能>`：新功能
  - `fix/<问题>`：缺陷修复
  - `docs/<文档>`：文档
  - `refactor/<模块>`：重构
  - `test/<范围>`：测试 / 验收脚本
- 提交信息采用 Conventional Commits 前缀，中文说明一句话即可，例如：
  - `feat: 新增药铺打听线索`
  - `fix: 修复背包满时待领取收据重复发奖`
  - `docs: 补充世界引擎设计说明`
  - `test: 增加多步事件链回归验收`
- 一次提交只做一件事；涉及规则/文案/数据结构变更时，同时更新对应 `docs/` 或 `scripts/verify-*.ts`。
- PR 描述请写清：改了什么、为什么改、怎么验证（执行的命令与结果）、是否有破坏性变更。

### 进度记录（每次必做）

- 每次修改（每次提交 / PR）都必须同步更新 `docs/PROGRESS.md`：在文末**追加**一条记录，不覆盖历史。
- 未完成的改动先登记到 `docs/PROGRESS.md` 的「进行中」一节（写清文件、当前进度、阻塞原因、下一步）；完成后移除并转为正式记录。
- 追加模板：

  ```markdown
  ### YYYY-MM-DD · <type>: <一句话摘要>（提交 `<hash>` 或「本次提交」）

  - 内容：改了什么、为什么改
  - 涉及文件：主要文件 / 模块
  - 验证：执行的命令与结果（如 `tsc --noEmit`、`verify-all.ts`）
  - 遗留/备注：未完成项、已知问题、需要同事注意的事项
  ```

- 提交信息和 `docs/PROGRESS.md` 的记录要保持一致（摘要、验证结果不能互相矛盾）。

## 4. 禁止提交的内容

以下内容已写入 `.gitignore`，**不要**用 `git add -f` 强行提交，也不要把真实密钥写进任何源码 / 文档 / 截图：

- `.env`（含真实大模型 Key）
- `data/`（SQLite 运行时库；包含通过页面保存的 API Key）
- `*.db`、`*.db-wal`、`*.db-shm`
- `*.log`、`docs/live-*.json`
- `node_modules/`、`web/dist/`
- 任何形式的真实 API Key / Token / 私钥

新增环境变量请同步写入 `.env.example`（只留空值或示例值）。

## 5. 代码约定

- 语言：TypeScript（ESM，`"type": "module"`）；服务端 Fastify + `node:sqlite`，前端 Vite + 原生 TypeScript。
- 缩进 2 空格、UTF-8、LF 换行（Windows 脚本 `.bat` / `.ps1` 为 CRLF），详见 `.editorconfig` 与 `.gitattributes`。
- 规则内核放在 `server/src/domain/`，内容数据放在 `server/src/domain/data/`（已纳入版本管理，改动面较大时先沟通）。
- 运行期调度 / AI 网关 / 托管 / 奖励等领域编排放在 `server/src/game/`；路由在 `server/src/routes/`。
- 前端保持单页三栏结构，`web/legacy-vue/` 下的旧 Vue 组件仅作历史参考、不参与构建，不再扩展。
- AI 输出必须经过现有防幻觉闸门（`guardPolishedText`、白名单、JSON 校验与回退），不要绕过。
- 所有玩家动作统一走 `runAction`，不要绕开权威状态与事务另外写库。

## 6. 验证命令（提交前必跑）

```powershell
# 服务端类型检查
cd server; npx tsc --noEmit

# 前端类型检查 + 构建
cd web; npx tsc --noEmit; npm run build

# 全量自动验收（使用独立临时库，不污染 data/xiuxian.db）
cd <仓库根目录>
node --experimental-strip-types --experimental-sqlite --disable-warning=ExperimentalWarning scripts/verify-all.ts
```

- `verify-all.ts` 会生成 `docs/verify-report.json`（初始提交中包含一份基线报告）。
- 其中「源目录零污染复核」默认检查本机 `D:\weixin-mud`（原只读抽取源）；如果该目录不存在会自动跳过，也可以用环境变量 `XIUXIAN_SOURCE_ROOT` 指定路径。
- 真模型冒烟脚本 `scripts/live-smoke.ts` 默认零网络；只有显式加 `--run` 且 `.env` 已开启 AI 时才会发真实请求。

## 7. 目录速览

```
server/      Fastify + node:sqlite 服务端（domain 规则内核 / game 编排 / db 仓储 / routes 接口）
web/         Vite + TypeScript 单页
scripts/     自动验收与冒烟脚本
docs/        设计文档、提取清单、验收报告（其中 D:\ 路径为原开发机历史记录）
data/        运行时 SQLite 目录（git 忽略）
.env.example 环境变量模板
```
