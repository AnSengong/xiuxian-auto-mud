# 抽取清单（阶段 1）

> 源目录 `D:\weixin-mud` 全程只读；本工程在 `D:\xiuxian-auto-mud` 独立初始化，未复制 `.git`、`node_modules`、`.env`、任何 `*.db*`、`STORE-COLD-SNAPSHOT-*.json` 或正式存档。

## 1. 已搬运（服务端）

| 范围 | 源路径 | 目标路径 | 说明 |
|---|---|---|---|
| 服务入口与装配 | `server/src/index.ts`、`app.ts`、`routes/*`、`shared/config.ts` | `server/src/...` | `app.ts` 重写为只挂健康/身份/游戏核心与单页；`admin` 内容编辑不再注册 |
| 数据库与仓库 | `server/src/db/*` | `server/src/db/*` | `driver.ts` 的 `DB_FILE` 改为相对独立项目根解析，默认 `data/xiuxian.db` |
| 规则内核 | `server/src/domain/*` | `server/src/domain/*` | 未重写 `combat.ts`、`battle/engine.ts`、`action-kernel.ts`、`npc-memory.ts` 等核心公式 |
| AI 网关与守卫 | `server/src/game/ai-*.ts`、`presenter.ts`、`*-guard.ts`、`realm-ai-context.ts`、`audit-log.ts`、`domain-log.ts` | 同名 | 阶段 2 在其上扩展代理/故障切换/三槽位/新守卫 |
| 世界时钟/NPC | `game/world-clock.ts`、`world-idle.ts`、`idle-kick.ts`、`runtime.ts`、`npc-simulation/*` | 同名 | `WORLD_IDLE_FREEZE_ENABLED` 与 `IDLE_KICK_ENABLED` 改为默认关闭（仅加开关） |
| 配置表 | `domain/data/*` | 同名 | 保留既有配置表与 key；新属性/协议另加文件 |

## 2. 明确未暴露的旧内容（余下文件保留以满足静态 import 闭包）

源入口的静态 import 闭包在只读盘点中为 **911 个 TS 文件**，直接删除三章/多人/经营文件会迫使大面积改写 `runtime.ts`/`routes/game.ts`/`types.ts` 核心入口，违背“不要重写核心公式”的约束。因此阶段 1 采取边界裁剪：

- **不注册**：`routes/admin*.ts` 内容编辑/管理后台；`app.ts` 不再 `registerAdmin`。
- **不构建/不打包**：`web/` 只保留基础配置与 14 个核心可复用 Vue 组件 + API 参考；不搬入原 81 个面板与旧 store。
- **默认关闭**：`PGX_*`、`LGE_AUCTION*`、`LIVING_WORLD_*`、`CH3_*`、`NPC_SIMULATION_PILOT` 等原始 opt-in 开关保持默认 0；`WORLD_IDLE_FREEZE_ENABLED`/`IDLE_KICK_ENABLED` 默认 0。
- **运行期动作边界**：新扩展与前端只走核心动作；后续阶段如需硬禁用可加动作黑名单（阶段 2/3 完成）。

## 3. 与旧环境的差异

| 项 | 旧 `D:\weixin-mud` | 新 `D:\xiuxian-auto-mud` |
|---|---|---|
| 端口 | `PORT` 默认 8787 | 默认 3100 |
| 数据库路径 | `server/data/daowu.db`（相对 server） | 项目根 `data/xiuxian.db`（相对项目根） |
| 世界无人冻结 | 默认开（`!== '0'`） | 默认关（仅 `=== '1'` 开） |
| 30 分钟踢下线 | 默认开 | 默认关（需 `IDLE_KICK_ENABLED=1`） |
| 路由前缀 | 根路径，原部署用 Nginx 去 `/api` | 同时挂根路径与 `/api` 前缀，单端口 3100 可直接访问 |
| 前端 | 原 81 组件 + 大型 store | 独立精简单页（阶段 4），保留 14 组件作参考抽取 |

## 4. 未改动源目录

所有读取仅用 `read_file`/`search_content`/`Copy-Item`；未对 `D:\weixin-mud` 执行写、删、Git 操作。
