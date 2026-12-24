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
| （汇总命令） | `npm run verify:features` | 串行执行以上 8 个功能专项脚本 | 全部 127 项通过 | 适合提交前快速回归新玩法模块 |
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
