# 规则内容数据目录（domain/data）

这里存放**带类型的规则内容数据**：物品、功法、法宝、门派、NPC 设定、区域、事件原型、文案池等，共 200+ 个 `.ts` 文件。
大部分文件只导出常量 / 只读表（如 `ITEMS`、`GONGFA`、`EVENT_ARCHETYPES`），极少数提供纯函数（如 `fate.ts` 的 `rollFate` / `gradeOf`）。

## 约定

- **纯数据、无副作用**：不连数据库、不发网络请求、不读环境变量、不依赖运行时状态；类型由 `server/src/domain/` 与 `types.ts` 约束。
- **业务逻辑放规则层**：判断、结算、校验写在 `server/src/domain/*.ts` 或 `server/src/game/*.ts`，这里只提供表与文案。
- **不要在运行时动态改写导出表**（除非原文件本来就是可变服务，如内容工坊的 service 层）。
- 汇总入口：`server/src/domain/world-data.ts` 会 re-export 常用表；新增大表时优先在对应文件导出、再由使用方按需 import。
- 该目录已纳入 Git（`.gitignore` 只忽略仓库根目录的运行时 `data/`，不会忽略这里）。

## 常见文件速查

| 类别 | 示例文件 |
| --- | --- |
| 玩家/境界/地点/物品 | `world-data.ts`（位于上一级 `domain/`）、`realm-expansion.ts`、`realm-pills.ts`、`region-maps.ts`、`item-grades.ts`、`item-slots.ts`、`shops.ts` |
| 修炼与战斗 | `gongfa.ts`、`battle-gear.ts`、`advanced-gongfa.ts`、`enemy-battle.ts`、`spell-*`（在 `domain/` 侧） |
| 奇遇与世界事件 | `encounters.ts`、`encounters-lead.ts`、`encounters-late.ts`、`event-archetypes.ts`、`world-incidents.ts`、`incidents.ts`、`event-*` |
| NPC 与人生 | `npc-life*.ts`、`npc-past.ts`、`npc-ties.ts`、`npc-react.ts`、`persona.ts`、`birth-bios-*.ts`、`ch2-npcs.ts`、`ch3-*` |
| 门派与社交 | `sects.ts`、`sect-*.ts`、`factions.ts`、`faction-relations.ts`、`social.ts`、`acquaintance.ts` |
| 章节剧情 | `chapter1.ts`、`chapter2-story-pack.ts`、`later-chapter-contracts.ts`、`story-*.ts` |
| 文案与风味 | `release-notes.ts`、`topic-lines.ts`、`zone-flavor.ts`、`zone-names.ts`、`ambient-chat.ts` |
| 稀缺/活动 | `event-archetypes.ts`、`npc-commission-recipes.ts`、`sect-competition/*`（子目录） |

## 改动流程

1. 确认改动属于「内容数据」而不是规则逻辑（拿不准先在群里问）。
2. 小步修改，保持已有导出名与字段类型不变；需要新增字段时同步更新对应 `interface` / `type` 与引用处。
3. 运行：
   ```powershell
   cd server; npx tsc --noEmit
   # 回到仓库根目录
   npm run verify
   ```
4. 在 `docs/PROGRESS.md` 追加记录；涉及抽取来源的内容边界参考 `docs/extraction-manifest.md`。
5. 该目录文件很大、改动容易产生宽 diff：大范围格式调整请单独开 PR，不要和功能改动混在一起。
