# 脚本索引（scripts/）

所有脚本均为 TypeScript，直接用 Node.js ≥ 22.6 运行（需要 `--experimental-strip-types --experimental-sqlite`）。
在**仓库根目录**执行，推荐使用根 `package.json` 的 npm 快捷命令；也可以直接调用 `node`。

通用约定：

- 验收类脚本使用**独立临时 SQLite**（`data/verify-*.db`），不读写正式 `data/xiuxian.db`，结束时自动清理。
- 成功退出码 0，断言失败抛错退出码 1；`verify-all.ts` 会把结果写入 `docs/verify-report.json`（已纳入版本管理，作为最近一次基线）。
- 这些脚本默认关闭 AI（`AI_ENABLED=0`）或在脚本内起本地 mock，不消耗 Token；只有 `live-smoke.ts --run` 会发真实请求。

| 脚本 | npm 命令 | 用途 | 预期结果 | 备注 |
| --- | --- | --- | --- | --- |
| `verify-all.ts` | `npm run verify` | 全量自动验收：鉴权、动作、世界、防幻觉、托管循环、奖励/待领、奇遇与世界引擎子集、源目录只读复核 | 最近一次 117/117 通过，末行输出 `{"passed":117,"failed":0,"total":117}`（以实际输出为准） | 会覆盖 `docs/verify-report.json`；本机无 `D:\weixin-mud` 时自动跳过源目录复核（可用 `XIUXIAN_SOURCE_ROOT` 指定旧源目录） |
| `verify-world-engine.ts` | `npm run verify:world` | 世界引擎专项：提案/多效果 V2、多步事件链、人物/机会筛选、打听线索、迟到演绎防串卡、过期卡释放、旧模式回退等 | 输出 `WORLD_REPORT [...]`，全部 `ok:true`（50 项） | 内部会运行 `verify-world-stories.ts`；`verify-all.ts` 也会调用它并汇总结果 |
| `verify-world-stories.ts` | （无独立 npm 命令） | 多步故事链 / 故人来信与重逢 / 迟到演绎与过期卡释放等专项用例 | 由 `verify-world-engine.ts` 调用并汇总通过 | 通常无需单独执行 |
| `verify-scarce-resources.ts` | `npm run verify:scarce` | 多人稀缺资源竞争：instant 先到先得、contested 报名与确定性裁定、回滚、隐私裁剪、到期自动处理、重开库持久化 | 末尾 `SCARCE_REPORT PASSED 16/16` | 连续多次运行结果应稳定一致（排序规则含 `rowid ASC` 先报名优先） |
| `verify-chronicle.ts` | `npm run verify:chronicle` | 修仙纪 / 人生传记：多维筛选、权限隔离、事实追溯、放弃/过期留档 | 末尾 `CHRONICLE_REPORT PASSED 17/17` | 使用独立临时库与本地 mock，零网络 |
| `verify-return-summary.ts` | `npm run verify:summary` | 离线 / 久别回归摘要：世界停走不补造年月、私有与异地事件隔离、未拆信不泄密、确认不污染调度与重载一致 | 末尾 `RETURN_REPORT PASSED 10/10` | 纯规则零 LLM；使用独立临时库 |
| `verify-aspiration-lens.ts` | `npm run verify:aspiration` | 志向差异化解法：7 种志向专属 `ASP` 选项、剑修/丹修同卡不同解、透明检定加值、切换志向不改写旧经历 | 末尾 `ASPIRATION_REPORT PASSED 10/10` | 使用独立临时库与本地 mock，零网络 |
| `verify-host-policy.ts` | `npm run verify:policy` | 托管低风险授权边界：默认全关、红线（战斗/交情/事件链/消耗/检定/唯一战利品）永不放行、满包暂停与持久化 | 末尾 `HOST_POLICY_REPORT PASSED 9/9` | 使用独立临时库与本地 mock，零网络 |
| `verify-npc-bonds.ts` | `npm run verify:bonds` | 故人深化与宿敌成长：单步限幅、幂等、挚友/宿敌隔离、NPC 真实位置同步、奇遇事务原子回滚与重载一致 | 末尾 `BONDS_REPORT PASSED 10/10` | 使用独立临时库与本地 mock，零网络 |
| `verify-age-lifespan.ts` | `npm run verify:age` | 骨龄与寿元体系：混合流逝（世界日 + 闭关/破境）、境界增寿、延寿丹上限、奇遇损寿红线、NPC 年岁与称呼、传记纪年、AI 上下文与持久化 | 末尾 `ALL PASS: 22/22` | 使用独立临时库与本地 mock，零网络 |
| `verify-host-daily-ai.ts` | `npm run verify:daily` | 托管日常自主念头与途中手记：安全候选池、夜不扰眠、规则加权随机、fast 槽位、防幻觉校验与 `dailyAi` 开关 | 末尾 `HOST_DAILY_AI_PASS 33/33` | 使用独立临时库与本地 mock，零网络 |
| `verify-npc-living-world.ts` | `npm run verify:living` | 活世界 NPC 三合一升级：默认活世界开关、随机生活引擎、奇遇人物落户为世界活人、夜半敲门与重载持久 | 末尾 `ALL PASSED` | 使用独立临时库与本地 mock，零网络 |
| `verify-dynamic-npc.ts` | `npm run verify:npc` | 阶段一 · 动态 NPC 扩展：开放古风命名、`persona_hint`、`npc_persona_seed` 冻结人设与对话/来信/羁绊/再遇反哺 | 末尾「全部 16 项阶段一动态 NPC 扩展验收通过」 | 使用独立临时库与本地 mock，零网络 |
| `verify-player-traits.ts` | `npm run verify:traits` | 阶段二 · 人物命格与成长词条：1 先天 + 4 后天上限、数值钳制、风格闸门与检定/托管/奇遇反哺 | 末尾「全部 20 项阶段二人物命格与成长词条验收通过」 | 使用独立临时库与本地 mock，零网络 |
| `verify-town-gazette.ts` | `npm run verify:town` | 阶段三 · 小镇随机风貌与时局：3 日周期全服共享、世界变量加权、防幻觉与奇遇/对话/托管/结算反哺 | 末尾「全部 12 项阶段三小镇随机风貌与时局验收通过」 | 使用独立临时库与本地 mock，零网络 |
| `verify-dynamic-sects.ts` | `npm run verify:sects` | 阶段四 · 宗门随机化：4 日周期核心宗门风波、江湖随机中小宗门/洞府冻结档案与拜山论道立场闭环 | 末尾「全部 15 项阶段四宗门随机化验收通过」 | 使用独立临时库与本地 mock，零网络 |
| `verify-manual-world-shift.ts` | `npm run verify:world-shift` | 手动行动触发主奇遇机缘槽（异步不阻塞）与奇遇反推宏观世界演化（`world_shift` + `persistBatch` 级联） | 末尾 `VERIFY_MANUAL_WORLD_SHIFT PASS 25/25` | 使用独立临时库与本地 mock，零网络 |
| `verify-cross-consistency.ts` | `npm run verify:consistency` | 跨模块关联与信息一致性：动态 NPC 年岁唯一真相、未命名原型防串改、场景卡 activity 认人脱敏、夜间入睡门禁、全系统人名防撞、奇遇/羁绊同步 NPC 对话记忆、全局大事件脉搏与稀缺资源周期补给 | 末尾 `VERIFY_CROSS_CONSISTENCY PASS 34/34` | 使用独立临时库与本地 mock，零网络 |
| `verify-multiplayer-social.ts` | `npm run verify:multiplayer` | 多人联机基础：游客绑定邮箱保档、错密码 401、多角色同地互见、改道号、跨地点全服/同门/隐世家族客卿传音频道权限、2 秒限频与不可见字符清洗 | 末尾 `ALL 20/20 multiplayer-social checks PASSED.` | 使用独立临时库，零网络 |
| `verify-world-incident-ui.ts` | `npm run verify:incidents` | 全服/宗门世界事件界面化与节奏缩放：`LGE_WORLD_INCIDENT=1`、`WORLD_INCIDENT_WINDOW_SCALE` 缩放窗口、`snapshot.worldIncidentUi` 控件投影、`world-pulse` 与 `return-summary.globalAlerts` 联动 | 末尾 `ALL 10/10 world-incident-ui checks PASSED.` | 使用独立临时库，零网络 |
| `verify-hidden-clans.ts` | `npm run verify:clans` | 隐世家族全链路：确定性防撞名生成、未识破零剧透与奇遇防泄漏守卫、神识察微门禁、每日客卿互动与密托扣物发奖、多人同地引荐拜帖、`hidden_clan_forge` AI 深化冻结与冷重启持久 | 末尾 `ALL 25/25 hidden-clans checks PASSED.` | 使用独立临时库与本地 mock，零网络 |
| `verify-cross-faction-campaign.ts` | `npm run verify:campaigns` | 破隐出世跨势力战役：危机阈值触发、隐世家族全服破隐出世、四阶段多人 + 规则 NPC（≤50%）协同推进、单人上限与幂等重放、`world.vars`/`w.situation`/家族声望结算联动与幂等领功赏 | 末尾 `ALL 22/22 cross-faction-campaign checks PASSED.` | 使用独立临时库，零网络 |
| `verify-party-secret-realm.ts` | `npm run verify:party` | 同行小队与秘境探索：10 位静态可邀 NPC + 奇遇落户动态故人职能映射、友好度/信任门禁（陌生与交恶拒邀、达标入队）、3 人编队进入药谷同行试炼回合协同战斗与单人秘境入口视图 | 末尾 `ALL 23/23 party-secret-realm checks PASSED.` | 使用独立临时库，零网络 |
| `verify-npc-interaction.ts` | `npm run verify:npc-interact` | NPC 快捷交互与 AI 随机人物互动事件：赠礼（投其所好加成/排除关键令符/每日 2 次防刷/同步关系与记忆）、点到为止切磋（不致死/修为感悟/每日 1 次）、商铺货单、大模型 `interaction_focus` 专属随机互动事件与跑偏无缝降级规则兜底 | 末尾 `ALL 16/16 npc-interaction checks PASSED.` | 使用独立临时库与本地 mock，零网络 |
| `verify-dynamic-map.ts` | `npm run verify:map` | 阶段六 · 固定主干外围动态长图：全服/单区/每日配额、合法锚点与 132 静态基线零漂移、单步 1 格与事件链 3 格混合生长、同区复用优先、迷雾隔离与锚点探索发现、生态/门禁继承、AI 锻造防幻觉与规则兜底、深处奇物幂等领取、活人落脚、冷重启恢复、关开关安全回退与 `resetWorld` 清理 | 末尾 `ALL PASSED (31/31)` | 使用独立临时库与本地 mock，零网络 |
| `verify-dynamic-map-p2.ts` | `npm run verify:map-p2` | 阶段六·二期：城镇 NPC 探秘委托联动长图（3 跳锚点、复用优先、原生 `field_inquiry` 细搜推进与回禀自动结算、休眠/重复/满栏守卫）、昼/夜读定制水墨 SVG 卷轴、路径穿越拦截、AI 文生图魔数校验/原子落盘/幂等与冷重启恢复 | 末尾 `ALL PASSED (36/36)` | 使用独立临时库、独立临时画卷目录与本地 mock，零网络 |
| `verify-living-npc-ecosystem.ts` | `npm run verify:living-eco` | 活世界 NPC 模块化插件生态（一期）：插件登记与单插件热隔离、自定义插件热插拔、动态活人夜间作息/执念目标、自主意图执行器（`persist_goal/avoid/seek_help/give_hint`）、心绪与熟客报价、大势空间迁徙、生老病死与人口新陈代谢、轻量实体账本赠药治伤与重载持久、挚交急难捎药/宿敌野外截阻、事件驱动动态续信及对话 `living_cue` 透出 | 末尾 `总计：35/35 通过（失败 0）` | 使用独立临时库，零网络 |
| `verify-living-npc-stage2.ts` | `npm run verify:living-s2` | 活世界 NPC 模块化插件生态（二期 + AI 润色）：二期插件诊断透出、NPC 间恩怨纠纷生成与居中调停/选边站队（含异地与重放拦截）、寿终衣钵承接与旧物/遗志移交、实体缺料悬赏生成与原子交付补库存、药师/铁匠/道士带料定制（交情门槛/折扣/每日上限）、SQLite 冷重启持久及 `living_npc_voice` AI 润色防幻觉双闸门与独立关闸 | 末尾 `总计：41/41 通过（失败 0）` | 使用独立临时库与本地 mock，零网络 |
| `verify-living-npc-stage3.ts` | `npm run verify:living-s3` | 活世界 NPC 模块化插件生态（三期）：16 插件诊断透出、节令雅集与回春义诊赴约牵引/疗伤治愈在场伤者/幂等赴会、NPC 师徒传承脉络与衣钵第一顺位、名师请益（交情门槛/挚交免礼/每日 1 次/累计 3 次记名受业）、市井风闻自动采撷与口耳相传/零剧透故人动向打听、SQLite 冷重启持久及三期 `living_npc_voice` 润色双闸门 | 末尾 `总计：37/37 通过（失败 0）` | 使用独立临时库与本地 mock，零网络 |
| `verify-living-npc-stage4.ts` | `npm run verify:living-s4` | 活世界 NPC 全景闭环（四期）：`world-pulse` 活世界脉搏聚合与陌生人脱敏、NPC 自由对话 8192B 上界接入、`return-summary` 众生世相播报与停走守恒、托管日常安全绕道相邻雅集与 `host_daily_intent` 载荷反哺、`/api/host/living-npc/world` 全服众生世相脱敏视图与插件热状态诊断 | 末尾 `总计：21/21 通过（失败 0）` | 使用独立临时库与本地 mock，零网络 |
| `verify-living-npc-stage5.ts` | `npm run verify:living-s5` | 活世界 NPC 模块化插件生态（五期）：18 插件诊断透出、NPC 结伴出行协同移动/沿途护持/抵埠完结涨 `ties`/超期散队、帮派势力互动（官道剿匪令/联防保商/灵材共市/山门协查）助阵/说合/反制撬动 `world.vars` 与 `situation`、脉搏与全服脱敏视图、冷重启持久及五期 `living_npc_voice` 防幻觉双闸门 | 末尾 `总计：37/37 通过（失败 0）` | 使用独立临时库与本地 mock，零网络 |
| （汇总命令） | `npm run verify:features` | 串行执行全部 28 个功能专项脚本 | 全部通过 | 适合提交前快速回归全部新玩法、多人联机、组队秘境、NPC 互动、动态长图（一/二期）、活世界 NPC 插件生态（一至五期）与一致性模块 |
| `demo-random-world.ts` | `npm run demo:world` / `demo:world:live` | 四阶段渐进随机世界端到端六幕演练 | 输出六幕演练全流程通过 | 默认零 Token 拟真模拟；加 `--live` 接 `.env` 真实模型，独立临时库 |
| `soak-hallucination-memory.ts` | `npm run soak:hm` | 长程真模型「防幻觉 + 记忆连贯性」探针压测 | 输出 `data/soak-hm-*.json`，漏网幻觉为 0 | 支持 `--duration-min`，读取 `.env` 真模型，使用独立临时库 |
| `soak-living-npc.ts` | `npm run soak:living` | 活世界 NPC 18 插件多轮长程压测：3 名并发角色跨越 48+ 世界日与多次真实 SQLite 冷重启，连续校验有界存储上限、变量/账本守界、对抗幻觉 0 漏网、陌生人 0 泄密与冷重启零漂移 | 末尾 `SOAK_LIVING_NPC PASS (... 0 errors, 0 hallucinations)` | 独立临时库不碰正式库，支持 `--rounds` / `--duration-min` / `--restart-every` / `--keep-report` |
| `soak-all-12h.ts` | `npm run soak:12h` | 12 小时全系统综合长程压测：串联全部 15 个核心与扩展模块（含活世界 NPC 18 插件生态、多人账号/传音/奇遇/NPC交互/同行小队/隐世家族/破隐战役/世界事件/稀缺资源/词条镇志小宗门/动态长图/周期冷重启/内存与幻觉审计） | 持续输出 `data/soak-all-12h-*.log` 与每 5 分钟刷新的 `*-report.json`，结束时 `errorCount === 0` | 独立临时库不碰正式库；默认按 `.env` 决定真模型（带 45s 节流上限）或规则模式，支持 `--mock-ai` / `--duration-min` |
| `sim-living-world-1h.ts` / `sim-full-journey-2h.ts` | `npm run sim:living-1h` / `sim:journey-2h` | 1 小时活世界运行模拟 / 2 小时完整修仙旅程 HTTP 压测 | 定时输出运行统计与零 5xx 报告 | 面向本地运行中服务的端到端体验压测 |
| `sim-real-player.ts` / `sim-multiplayer-live.ts` / `sim-ui-1h.ts` / `sim-ui-3h.ts` | （直接 `node` 运行） | 真人脚本巡检、双账号真实 HTTP 联测与无头 Chrome CDP（1h / 3h）全界面交互与布局不变量压测 | 输出 `PASS` 摘要及零控制台/5xx 报错报告 | 按需用于上线前真机/真实浏览器回归，默认不纳入 CI |
| `live-smoke.ts` | `npm run smoke` | 真模型冒烟：三槽位调用、提案/润色、超时故障回退、物理调用上限与脱敏检查 | 默认零网络通过；加 `--run` 才发真实请求并写 `docs/live-smoke-report.json`（已 git 忽略） | `--run` 要求本机 `.env` 中 `AI_ENABLED=1` 且 `AI_API_KEY` 非空；报告不含 Key/Bearer |

## 直接运行（示例）

```powershell
# 在仓库根目录
node --experimental-strip-types --experimental-sqlite --disable-warning=ExperimentalWarning scripts/verify-all.ts
node --experimental-strip-types --experimental-sqlite --disable-warning=ExperimentalWarning scripts/verify-world-engine.ts
node --experimental-strip-types --experimental-sqlite --disable-warning=ExperimentalWarning scripts/verify-scarce-resources.ts

# 真模型冒烟（默认不发请求；确认 .env 已配置后再加 --run）
node --experimental-strip-types --experimental-sqlite --disable-warning=ExperimentalWarning scripts/live-smoke.ts --run --max-calls 12
```

## 排查提示

- **失败信息太长**：脚本会把每个断言以 `[PASS]/[FAIL]` 打印；先看最后一个 `[FAIL]` 与随后的堆栈。
- **怀疑污染正式库**：所有验收脚本都显式指定临时 `DB_PATH`；若 `data/` 下出现残留 `verify-*.db`，可直接删除。
- **新增验收脚本**：请沿用「独立临时库 + 结束清理 + 明确退出码」的约定，并在本表登记，同时在 `docs/PROGRESS.md` 记录。
