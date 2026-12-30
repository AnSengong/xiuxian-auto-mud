# 文档导航

先看哪份、什么时候看：

| 文档 | 内容 | 什么时候看 |
| --- | --- | --- |
| [../README.md](../README.md) | 项目定位、启动、AI 配置、核心机制 | 第一次接触项目 |
| [ONBOARDING.md](ONBOARDING.md) | 新人上手路线、验收命令、第一批任务 | 刚加入协作 |
| [ARCHITECTURE.md](ARCHITECTURE.md) | 分层结构、关键数据流、模块地图 | 动手改代码前 |
| [PROGRESS.md](PROGRESS.md) | 每次修改的进度、验证结果与遗留问题 | **提交前必读、改完必写** |
| [../CONTRIBUTING.md](../CONTRIBUTING.md) | 分支、提交规范、禁止提交的文件、验证命令 | 提 PR 前 |
| [../scripts/README.md](../scripts/README.md) | 验收 / 冒烟脚本用途与运行方式 | 跑测试前 |
| [player-life-design.md](player-life-design.md) | 玩法设计思想「玩家的一生」 | 设计 / 产品方向 |
| [ui-ux-redesign-plan.md](ui-ux-redesign-plan.md) | 前端 UI / UX 重构与沉浸式交互方案 | 调整前端信息架构与交互体验 |
| [architecture-and-anti-hallucination.md](architecture-and-anti-hallucination.md) | 防幻觉闸门、属性激活表与专项设计 | 改 AI 相关逻辑 |
| [extraction-manifest.md](extraction-manifest.md) | 从旧工程抽取的边界与历史清单 | 查历史来源 |
| [codex-task-llm-random-world-engine.md](codex-task-llm-random-world-engine.md) | 世界引擎任务书与阶段验收记录 | 深入世界引擎 |
| [dynamic-map-growth-design.md](dynamic-map-growth-design.md) | 固定主干 + 随机任务动态长图正式设计文档 | 设计或开发动态地界生长功能 |
| [living-npc-modular-plan.md](living-npc-modular-plan.md) | 活世界 NPC 模块化插件架构与首批 9 大插件方案 | 扩展或调试活世界 NPC 插件生态 |
| [WORLD_MODULAR_GUIDE.md](WORLD_MODULAR_GUIDE.md) | 规则 + 大模型随机世界模块开关、风格切换与 6 步接入规范 | 调整随机模块或新增子模块 |
| [verify-report.json](verify-report.json) | 最近一次 `verify-all.ts` 输出（自动生成） | 核对验收结果 |
| [../server/src/domain/data/README.md](../server/src/domain/data/README.md) | 规则内容数据目录说明 | 改物品 / 功法 / 文案数据前 |

> 文档里的 `D:\weixin-mud`、`D:\xiuxian-auto-mud` 等绝对路径是原开发机历史记录；
> 同事机器上请使用仓库相对路径，验收脚本在没有旧源目录时会自动跳过源目录只读复核。
