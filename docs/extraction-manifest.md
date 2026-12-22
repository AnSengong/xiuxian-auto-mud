# 抽取清单（最终）

> 源目录 `D:\weixin-mud` **全程只读**，未执行写入/删除/Git 变更；新工程在 `D:\xiuxian-auto-mud` 独立 `git init`，未复制 `.git`、`node_modules`、`.env`、`*.db*`、`STORE-COLD-SNAPSHOT-*.json`、正式存档。初次抽取验收前后 `git status --porcelain` 与 `server/src` 内容哈希一致（941 文件）。

**阶段 1–2 增量**　随机世界引擎、V2 多效果协议、临时原型 NPC（`event-archetypes.ts`）、多步事件链与效果结算（`world-event-options.ts` / `world-event-settlement.ts` / `world-inquiry.ts`）、私人修仙纪与故人来信/重逢（`personal-letter.ts` / `llm-world-state-repo.ts`）见[玩家的一生](player-life-design.md)与[开发任务书](codex-task-llm-random-world-engine.md)。当前验收通过只读清单、索引摘要和源码哈希复核源目录，不调用源仓库 Git。下表保留抽取时的历史记录。

## 1. 已复用（来自 `D:\weixin-mud`）

| 范围 | 源路径 | 实际落点 | 说明 / 实际差异 |
|---|---|---|---|
| 运行时与入口 | `server/src/index.ts`, `app.ts`, `routes/*`, `shared/config.ts` | `server/src/*` | `app.ts` 重写为：仅注册 health/auth/game + 新扩展/托管路由，不注册 admin；同时挂根路径与 `/api`；单端口托管 `web/dist` 与 `/assets/*`。`config.ts` 增加新 env 与新默认值。 |
| DB/仓库 | `server/src/db/*` | `server/src/db/*` | `driver.ts`：`DB_FILE` 相对**项目根**解析（默认 `data/xiuxian.db`），不再是 `server/` 下；`schema.sql` 追加新表与列；`REQUIRED_COLUMNS/REQUIRED_TABLES` 登记迁移；`world-repo.ts` 扩展 NPC 读取/保存列；`player-repo.ts` 扩展读档白名单；`quest-items.ts` 保留 instanceId/chronicle。 |
| 纯规则内核 | `server/src/domain/*`（含 `data/*`） | `server/src/domain/*` | 未重写 `combat.ts`、`battle/engine.ts`、`action-kernel.ts`、`npc-memory.ts`、`world-data.ts` 等公式与配置；仅加状态/派生/NPC 存活接入点（见下）。 |
| AI 网关与守卫 | `server/src/game/ai-*.ts`, `presenter.ts`, `realm-ai-context.ts`, `encounter-brief-guard.ts`, `chapter-guard.ts`, `audit-log.ts`, `domain-log.ts`, `request-context.ts` | 同名 | 阶段 2/3 在其上新增 `ai-slots.ts`、代理/failover/三槽位/usage 观测与新 kind；未移除既有审核与 `AI_FALLBACKS`。 |
| 世界时钟 / NPC | `world-clock.ts`, `world-idle.ts`, `idle-kick.ts`, `runtime.ts`, `npc-simulation/*` | 同名 | 实际改动：`idle-kick` 默认关闭需 `IDLE_KICK_ENABLED=1`（`IDLE_KICK_MS` 为 0 当关闭）；`world-idle` 默认关闭需 `WORLD_IDLE_FREEZE_ENABLED=1`；`runtime.buildSnapshot` 过滤非 active NPC；`runAction` 前裁剪到期状态；新增 `host-runner.ts` 未塞进 `world-clock`。 |
| 动作 | `domain/actions/*`, `domain/actions.ts`, `action-kernel.ts` | 同名 | 复用全部动作注册与校验；新增托管只通过已有 `runAction` 调用。 |
| NPC 认知 | `relations.ts`, `npc-memory.ts`, `facts.ts`, `perception.ts`, `propagation.ts`, `npc-move.ts`, `npc-action.ts`, `npc-lifecycle.ts`, `lod.ts`, `ai-view.ts` | 同名 | `npc-move/npc-action` 循环加存活过滤；`ai-view` 增加 `FreeEncounterView/FreeEncounterResultView` 并纳入 `AgentView`。 |

## 2. 明确丢弃 / 未暴露的旧内容

源入口静态 import 闭包实测为 **941 个 TS 文件**，若物理删除三章/多人/经营文件，需要大面积改写 `runtime.ts`/`routes/game.ts`/`types.ts` 核心入口，违背“不要重写核心公式”且会破坏编译。因此按边界裁剪：

| 类别 | 源文件示例 | 处理 |
|---|---|---|
| 第三章及后期内容 | `domain/data/ch3-foundation.ts`, `ch3-golden.ts`, `nascent.ts`, `deity.ts`, `domain/forging.ts`(PGX) 等 | 文件因静态 import 闭包仍保留在仓库，但**不在默认路由/UI 暴露**，并受既有 `CH3_*`/`POST_GOLDEN*`/`PGX*` 开关与角色境界门控；默认新角色从炼气起步，不进入这些流程。未改其公式。 |
| 经营/多人/后台 | `auction-*`, `*creations*`, `party-*`, `private-world-*`, `routes/admin*.ts`, `content-*_drafts/releases` 页面 | **未搬运 UI**（web 仅保留 14 参考组件 + 自写单页）；`routes/admin*` 文件存在但 `app.ts` 不注册；无新增内容编辑/拍卖/创建/多人入口。 |
| 未搬运前端 | 原 `web` 81 组件、大 store、old routes | 仅复制基础配置、`api/client.ts`(已替换为新封装)、`legacy-vue/` 14 个参考组件（原 `components/`，后移至 `web/legacy-vue/`）；不参与构建；新页面独立实现。 |

> 当前阶段没有需要补的 “typed stub”：未导出模块均在保留闭包内，因此没有凭空伪造接口；新增能力的路径/签名均为真实源码核对后的实现。

## 3. 新增文件（本工程原创）

| 文件 | 作用 |
|---|---|
| `server/src/game/ai-slots.ts` | 三槽位类型/映射、结构化 kind 集合。 |
| `server/src/game/check.ts` → 实际 `server/src/domain/check.ts` | 五档 `check(attr,dc,seed)` 检定、`Fate` 属性读取。 |
| `server/src/game/info-fog.ts` | 信息迷雾：低神识裁剪敌方境界/HP/底牌。 |
| `server/src/game/reward-service.ts` | 幂等 `grantReward`、背包容量转待领、唯一道具 `instanceId/chronicle`、待领 claim/discard。 |
| `server/src/game/free-encounter.ts` | `free_encounter_proposal` 严格 Validator、待决存储、拍板后规则先落账 + 结果演绎 + 回退。 |
| `server/src/game/host-runner.ts` | 独立托管调度器（travel/explore/cultivate、五维权重、精力歇息、断点暂停、熔断）。 |
| `server/src/domain/status.ts` | 最小持久状态解析、到期裁剪、修正合并、增删。 |
| `server/src/domain/derive.ts` | `deriveStats(player, tick?)` 统一派生读口与休眠字段投影。 |
| `server/src/domain/personality.ts` | 五维权重解析/默认派生、NPC 生命周期读写与 `canNpcGiveGift` 底线。 |
| `server/src/routes/extensions.ts` | 待领、自由奇遇、AI 状态/配置、槽位诊断接口。 |
| `server/src/routes/host.ts` | 托管 status/start/pause/step/config/放弃奇遇接口。 |
| `web/src/main.ts`, `style.css`, `api/client.ts`, `index.html` | 单页三栏界面 + 决策坞 + 模型设置弹窗。 |
| `server/src/game/ai-proxy-policy.ts` | 端点规范化（防 `/v1` 拼重）、`AI_NO_PROXY` 主机跳过与 `AI_PROXY_SLOTS` 槽位代理策略纯函数。 |
| `scripts/verify-all.ts` | 独立临时 DB + mock LLM 自动验收（69 项通过，含修辞豁免/伪造拦截/代理策略/围栏/托管互斥）。 |
| `scripts/live-smoke.ts` | 受控真模型冒烟（默认零网络、`--run`、12 物理调用硬熔断、临时库、脱敏报告）。 |
| `docs/verify-report.json` | 最近一次 `verify-all` 验收 JSON 输出；`docs/live-smoke-report.json` 运行时生成且被 `.gitignore` 忽略。 |
| `start.ps1`, `start.bat`, `.env.example` | Windows 启动、环境变量样板（无真实 Key；含 `AI_NO_PROXY`/`AI_PROXY_SLOTS`/按槽位端点与 Key 注释）。 |

## 4. 与旧环境的默认差异

| 项 | 旧 `D:\weixin-mud` | 新 `D:\xiuxian-auto-mud` |
|---|---|---|
| 端口 | 8787 | **3100**（Web dev 5174） |
| DB | `server/data/daowu.db`（相对 server） | **项目根 `data/xiuxian.db`**（相对项目根） |
| 无人在线冻结 | 默认开启 | **默认关闭**（仅 `WORLD_IDLE_FREEZE_ENABLED=1`） |
| 30 分钟无操作踢下线 | 默认开启 | **默认关闭**（仅 `IDLE_KICK_ENABLED=1`） |
| 路由前缀 | 根路径（原由反代去 `/api`） | 根路径与 `/api` 同时挂载，单端口直连 |
| AI | 无三槽位/failover/代理统一配置 | `AI_PROXY`、`AI_FALLBACK_MODEL`、`AI_SLOT_*`、`AI_PERSONAL/SHARED_DAY_LIMIT`；usage 观测列 |
| 旧测试/存档 | 不搬运 | 全新临时测试 DB；无 `STORE-COLD-SNAPSHOT-*.json` |

## 5. 源目录零污染记录

- 自动验收 `scripts/verify-all.ts` 第 9 项：`git -C D:\weixin-mud status --porcelain` 测试前后一致；`D:\weixin-mud\server\src` 内容 SHA-256 哈希一致（941 文件）。
- 本轮所有源目录操作仅 `read_file`/`search_content`/`Copy-Item` 读取，无写入、无删除、无 Git 操作。
