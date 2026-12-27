# 固定主干 + 随机任务动态长图设计文档（Dynamic Frontier Map Growth）

> **状态**：三阶段均已实现并完成自动验收 · 2026-12-27  
> **适用范围**：`D:\xiuxian-auto-mud`（服务端规则层、世界引擎、SQLite 持久化、AI 网关与前端拓扑/场景视图）  
> **关联文档**：[ARCHITECTURE.md](ARCHITECTURE.md)、[WORLD_MODULAR_GUIDE.md](WORLD_MODULAR_GUIDE.md)、[codex-task-llm-random-world-engine.md](codex-task-llm-random-world-engine.md)、[architecture-and-anti-hallucination.md](architecture-and-anti-hallucination.md)

---

## 0. 设计目标与已拍板口径

本项目现有地图为**青岚郡 4 大板块 / 10 个分区 / 132 处静态固定地点**（[world-data.ts](../server/src/domain/world-data.ts)）。本设计在不破坏固定主干与既有 132 处地点数值、门禁、随机流的前提下，引入**「随随机任务匹配长出新实体地界，并永久固定入地图」**的能力：

| 设计维度 | 拍板方案 |
| :--- | :--- |
| **总体格局** | **固定主干 + 动态边地生长**（132 处固定地点不动，仅在合法户外边缘锚点向外生长新节点） |
| **数量约束** | **严格有界，绝不无限生长**：全服默认上限 **12 条支线 / 24 个节点**（硬钳制 ≤ 32），单大区上限 **2 条支线 / 4 个节点**，单锚点最多挂接 **1 条**支线 |
| **触发入口（方案 1）** | 优先接入 **AI 随机奇遇与多步事件链**（`llm-world-engine` / `free-encounter` / `world-event-settlement`）；先匹配复用同区已有新地界，满足条件时再开辟新地 |
| **生长规模（混合）** | **按任务级别混合**：普通单步奇遇长 **1 格秘处**；多步事件链 / 高阶探秘长 **2～3 格短支线**（`入口 → 岔径 → 秘所`），且事件链下一幕目标自动绑定新地界深处 |
| **可见性原则** | **严格守住现有认知迷雾**：长出后永久入全服地图；发现者立即可见入口，其他玩家默认不可见，需经锚点探索、模糊出口亲探或风声传闻发现 |
| **可玩深度（进阶版）** | 继承锚点生态（狩猎怪池/探索表/境界门禁）+ 深处专属奇物点（古灵泉/残阵遗藏/残碑古刻，每人幂等限一次 + 全服首探留痕）+ 奇遇背景反哺 + 偶遇活人常驻落脚 |
| **核心工程纪律** | **规则为骨，AI 为笔**：拓扑、ID、边界、危险度、门禁、怪池、奇物数值 100% 由程序决定；LLM 仅负责地名、白描、伏笔与探索回执，过 `world-style-guards` 闸门，失败无缝退回规则兜底 |

---

## 1. 现有版图基线与硬红线

### 1.1 青岚郡固定主干基线

现有世界由 `CH3_REGIONS`（[ch3-regions.ts](../server/src/domain/data/ch3-regions.ts)）与 `MAP_ZONES`（[map-groups.ts](../server/src/domain/data/map-groups.ts)）组织为 10 个分区，共 132 个固定地点：

- **青云山麓**：`qingshi`（青石镇，12 处）、`qingyun`（青云山，5 公开 + 青云宗 22 处）
- **云集商道**：`yunji`（云集坊市，6 处）、`neighbor`（柳溪镇，5 处）
- **黑水泽外缘**：`heishui`（黑水泽，9 公开 + 丹霞谷 18 处）
- **苍岭群峰**：`cangling`（苍岭，9 公开 + 苍灵剑阁 18 处）、`foundation`（断碑遗墟，7 处）、`golden`（烬灯原，9 处）、`nascent`（照夜渡，6 处）、`deity`（云阙山境，6 处）

### 1.2 必须遵守的 6 条硬红线

1. **静态主干逐字节不变**：不得修改现有 132 处静态地点的名字、描述、原 NPC、原探索表或 `beastsAt()` 顺序与长度（保证旧验收 `verify-all.ts` 全部基线断言零漂移）。
2. **锚点禁区**：不得在镇内核心铺面、三大宗门内部殿堂挂接动态地点；必须避开后金丹隐藏势力 [hidden-host.ts](../server/src/game/post-golden-extensions/hidden-host.ts) 预留的两个出口：`shanlin` 向西（`w`）与 `wangyunpo` 向东（`e`）。
3. **拓扑与赶路守卫**：每条动态边必须严格双向对称（`n↔s` / `e↔w`），落库前必须校验全图直径仍 ≤ `TRAVEL_MAX_HOPS`（30，[travel.ts](../server/src/domain/travel.ts)）且全图地点总数远低于 `mapKnowledge.MAX_KEYS`（512，[map-cognition.ts](../server/src/domain/map-cognition.ts)）。
4. **启动装载先于读档**：`parseMapKnowledge()` 会按 `Object.hasOwn(LOCATIONS, k)` 过滤存档认知；因此 `bootstrap()` 必须在任何玩家读档前将 SQLite 中的动态地点装载进内存 `LOCATIONS` 与 `BASE_MAP_PLACEMENTS`。
5. **事务原子性与测试隔离**：DB 落库在 `BEGIN IMMEDIATE` 事务内完成，内存挂接仅在 `afterCommit` 执行；`resetWorld()` 必须卸载全部动态地图内存挂载，保证测试间零串污染。
6. **无外部只读目录侵入**：遵循工程基线纪律，所有改动仅限本仓库；不泄露或修改 `.env` 真实密钥。

---

## 2. 总体分层架构与模块开关

严格遵循 [WORLD_MODULAR_GUIDE.md](WORLD_MODULAR_GUIDE.md) 的 5 层解耦与标准 6 步接入规范：

```text
┌─────────────────────────────────────────────────────────────────────────┐
│ 1. 风格与防幻觉中枢  server/src/domain/world-style-guards.ts             │
│    - 新增 WorldClaimScope: 'dynamicMap'                                 │
│    - 校验地名格式、防重名、禁数字/现代词/越权神兵/越权奖励声明              │
├─────────────────────────────────────────────────────────────────────────┤
│ 2. 模块注册表与开关  server/src/shared/world-modules.ts + .env.example   │
│    - 新增模块 id: 'dynamic_map'                                         │
│    - WORLD_MOD_DYNAMIC_MAP（总开关）/ WORLD_MOD_DYNAMIC_MAP_AI（AI 开关）│
│    - 可调上限：全服支线数 / 全服节点数 / 单大区节点数 / 单人每日辟地冷却    │
├─────────────────────────────────────────────────────────────────────────┤
│ 3. 纯规则域与动态登记  server/src/domain/dynamic-map.ts                  │
│    - 锚点白名单、拓扑生成器、直径守卫、规则地名/白描兜底池                  │
│    - 动态元数据内存注册表（danger / gate / ecology / feature / discovery）│
├─────────────────────────────────────────────────────────────────────────┤
│ 4. SQLite 持久化层   schema.sql + driver.ts + dynamic-map-repo.ts       │
│    - dynamic_map_branches / dynamic_locations / dynamic_location_claims │
├─────────────────────────────────────────────────────────────────────────┤
│ 5. 业务服务与奇遇联动  server/src/game/dynamic-map-service.ts            │
│    - 启动装图 / 卸载、同步短超时 AI 锻造、事务落库与并发锚点冲突检测        │
│    - 接入 free-encounter / world-event-settlement / encounter-npc       │
│    - 奇物点交互结算（古灵泉 / 残阵遗藏 / 残碑古刻）                        │
└─────────────────────────────────────────────────────────────────────────┘
```

### 2.1 新增环境变量（写入 `.env.example` 与 `world-modules.ts`）

```dotenv
# 是否启用「随机任务动态长图」功能（0 关闭，1 开启；关闭后滞留玩家读档时安全回退至锚点）
WORLD_MOD_DYNAMIC_MAP=1
# 动态长图是否启用大模型执笔地名/白描/伏笔（0 时自动走确定性规则地名与地形描述兜底）
WORLD_MOD_DYNAMIC_MAP_AI=1
# 全服动态支线总数上限（1..16，默认 12）
WORLD_DYNAMIC_MAP_MAX_BRANCHES=12
# 全服动态节点总数上限（2..32，默认 24）
WORLD_DYNAMIC_MAP_MAX_NODES=24
# 单个大区（MAP_ZONE）动态节点上限（1..6，默认 4；单区最多 2 条支线）
WORLD_DYNAMIC_MAP_MAX_PER_ZONE=4
# 单名玩家每个世界日最多开辟新地界次数（1..3，默认 1，防止刷爆全服配额）
WORLD_DYNAMIC_MAP_DAILY_CAP_PER_PLAYER=1
```

---

## 3. 锚点白名单、容量限额与拓扑算法

### 3.1 按大区分组的合法固定锚点池

以下锚点均已按当前 [world-data.ts](../server/src/domain/world-data.ts) 核实存在空闲方向，且完全避开核心铺面、宗门内殿及后金丹预留口（`shanlin:w`、`wangyunpo:e`）：

| 所属大区（`MAP_ZONE`） | 境界档 | 合法固定锚点及可用方向（`allowedDirs`） | 继承生态 / 门禁说明 |
| :--- | :--- | :--- | :--- |
| `qingshi`（青石镇） | 凡人～炼气初 | `shanlin`（`s`）、`pomeao`（`n,e`）、`wangyunpo`（`n,w`） | 危险度 1，无境界门禁 |
| `qingyun`（青云山） | 炼气 1–3 层 | `qy_zhulin`（`s`）、`qy_qiaojing`（`e,w`）、`qy_songlin`（`e,w`） | 危险度 1，继承青云野外池 |
| `yunji`（云集坊市） | 炼气 2–4 层 | `yj_shangdao`（`w`）、`yj_huozhan`（`s,e,w`） | 危险度 2，继承坊市郊野池 |
| `neighbor`（柳溪镇） | 炼气 3–5 层 | `lz_huangcun`（`n,e,w`）、`lz_tiangeng`（`n,s`）、`lz_jiudu`（`s,e,w`） | 危险度 2，继承柳溪矿野池 |
| `heishui`（黑水泽） | 炼气 4–7 / 筑基 1–3 | `hs_wulin`（`n,s`）、`fd_mire`（`n,s,e`）、`fd_hold`（`s,e,w`） | 危险度 3，继承黑水泽生态 |
| `cangling`（苍岭） | 炼气 6–9 / 筑基 1–3 | `cl_yingchou`（`n,s`）、`fd_den`（`n,e,w`）、`fd_aerie`（`n,s`） | 危险度 3–4，继承苍岭生态 |
| `foundation`（断碑遗墟） | 筑基 4 / 7 层 | `fd_sword`（`n,s,e`）、`fd_stele`（`e,w`）、`fd_vein`（`n,s,e`） | 危险度 4–5，**继承锚点筑基层数门禁** |
| `golden`（烬灯原） | 金丹 1 / 4 / 7 层 | `gd_ash_vale`（`n,s,w`）、`gd_bell_tower`（`n,e,w`）、`gd_ridge_vein`（`n,e,w`） | 危险度 4–5，**继承锚点金丹层数与总开关门禁** |
| `nascent`（照夜渡） | 元婴 1 / 4 / 7 层 | `ns_reed`（`s,e`）、`ns_watch`（`n,w`） | 危险度 3–4，**继承元婴入口门禁** |
| `deity`（云阙山境） | 化神 1 / 4 / 7 层 | `dy_marsh`（`s,e`）、`dy_watch`（`n,w`） | 危险度 3–4，**继承化神入口门禁** |

> **硬规则**：
> - 每个固定锚点最多只挂接 **1 条**动态支线（一旦占用即从后续可用锚点中剔除，剩余空闲方向永久留给未来主干扩展）；
> - 仅当玩家本人当前满足该锚点的 `locationRefusal(p, anchorLoc) === null` 时，该锚点才可被选为本次奇遇的匹配锚点。

### 3.2 按任务级别混合规模

| 支线级别（`tier`） | 节点数 | 触发条件（规则自动映射） | 结构形态 | 危险度与奇物分配 |
| :--- | :---: | :--- | :--- | :--- |
| **`spot`**（单点秘处） | **1 格** | 选项含 `discover_place`、不含 `start_chain`，或 `magnitude = 'small'` | `锚点 ⇄ 秘处` | 危险度 = 锚点档位；该格即深处节点，带 1 处奇物 |
| **`branch`**（双格秘径） | **2 格** | 选项含 `discover_place` + `start_chain` 且 `magnitude = 'medium'`（或大区剩余配额 = 2） | `锚点 ⇄ 入口小径 ⇄ 深处秘所` | 入口同锚点，深处 = `min(5, anchorDanger + 1)`；深处带 1 处奇物 |
| **`deep_branch`**（三格秘境支线） | **3 格** | 选项含 `discover_place` + `start_chain` 且 `magnitude = 'large'`（且大区剩余配额 ≥ 3） | `锚点 ⇄ 入口 ⇄ 岔径 ⇄ 秘所`（线形或 L 形折线） | 入口/岔径同锚点，深处 = `min(5, anchorDanger + 1)`；深处带 1 处奇物 |

### 3.3 确定性 ID、方向布局与直径守卫

1. **ID 规则**：
   - 支线 ID：`br_<zone>_<8位确定性hex>`
   - 节点 ID：`dyn_<zone>_<8位确定性hex>_<0|1|2>`（绝不与静态 key 或 `pgx_*` 冲突）
2. **防折返布局**：
   - 第 1 步沿 `anchorDir` 外延；第 2 步优先保持同方向或顺时针转 90°（绝不沿 `opposite(anchorDir)` 回折），确保前端 [map.ts](../web/src/modals/map.ts) 的 BFS 网格排布舒展少碰撞。
3. **直径守卫**：
   - 落库前在内存中对临时拷贝图执行一次全图 BFS 直径检查（或从新支线最深节点到全图最远节点距离验证），确认 `maxDistance <= TRAVEL_MAX_HOPS`（30）；不满足时自动降级为 1 格或拒绝本次生长。

---

## 4. 随机任务（方案 1）匹配与生长闭环

### 4.1 复用优先策略（避免“只生不养”）

在 `llm-world-engine.ts` / `free-encounter.ts` 组装 V2 提案快照前，先执行一次只读匹配 `resolveFrontierContext(p)`：

1. **情况 A · 玩家正身处动态地点内**：
   - 不再开放 `discover_place`（避免在动态节点上套娃长图）；
   - 将当前动态地界的 `branchTitle`、`lore`、`discovererName` 与 `featureStatus` 写入快照 `dynamic_place_context`，引导大模型围绕这片地界本身生成后续奇遇与事件链。
2. **情况 B · 当前大区已有动态支线，且玩家尚未发现其中某条**：
   - **优先引流复用**（默认 70% 倾向或大区配额已满时 100%）：不在本次开辟新图，而是提供 `known_unexplored_frontier` 摘要（仅含该支线主题/方位线索），允许模型通过 `clue_add` / 奇遇选项把这处**已有动态地界的入口**揭示给当前玩家（结算时调用 `revealPlace` + `revealRoute`）。
3. **情况 C · 允许开辟新地界**：
   - 需同时满足：
     1. `WORLD_MOD_DYNAMIC_MAP=1`；
     2. 全服支线/节点未满 & 当前大区未满；
     3. 玩家当日辟地次数 `< WORLD_DYNAMIC_MAP_DAILY_CAP_PER_PLAYER`；
     4. 从 `p.loc` 出发 0～2 跳内存在至少 1 个**同大区、未占用、玩家可进入**的合法固定锚点；
   - 满足时，`limitsFor()` 将 **`discover_place`** 加入 `allowed_effects`，快照附带裁剪后的 `frontier_growth_hint`（锚点所在大区名、锚点名、可选规模上限，不含任何隐藏系统键）。

### 4.2 V2 提案协议扩展（`free-encounter.ts`）

- `WORLD_EFFECTS` 新增 `'discover_place'`（无必填 `target`，可带可选短提示字段或复用提案 `title/narrative` 与 `chain_next` 作为主题种子，**无需改动 V2 严格外层键白名单或仅在 `discover_place` 时允许可选 `target` 为主题标签闭集**）：
  - 推荐采用**闭集主题标签**作为 `discover_place` 的可选 `target`：
    `ruins`（古修遗迹）/ `herb_hollow`（隐秘药谷）/ `cave`（山岩秘窟）/ `water_cove`（水岸暗湾）/ `shrine`（荒废旧祠）/ `mine_vein`（残脉支洞）
  - Validator 严格校验：`discover_place` 只能出现在允许开辟的快照中；一个选项最多出现 1 次 `discover_place`；不得与 `retreat` 同选；若组合了 `trigger_battle`，先判检定与战斗规则不冲突（建议规定单选项中 `discover_place` 不与 `trigger_battle` 同时出现，保持结算路径干净）。

### 4.3 零跳变、无事务内网络等待的结算流程

为避免“事务内等待模型网络 IO”以及“玩家先看到规则名、两秒后名字突变”的割裂感，采用 **「预匹配 → 事务外短超时锻造 → 单事务落库与并发重检 → `afterCommit` 挂图」** 四步流：

```text
玩家拍板选择了含 discover_place 的选项
   ↓
[步骤 1 · 事务外预校验]
   校验 pending 事件有效、检定资格（或先在事务内？注意：检定种子是确定性的！）
   ★ 关键细节：check(attr, dc, seed) 使用事件固定 seed（或服务端决定），
     可在读取 pending 后先判断本次选择是否包含 discover_place 与候选锚点。
     更稳做法：先进行一次轻量检定预判（仅在确定性 seed 下），或直接按主题在事务外
     预锻造文案草案（超时 2800ms，失败或 AI 关闭立即用确定性规则草案）。
   ↓
[步骤 2 · BEGIN IMMEDIATE 事务（零网络 IO）]
   1. 正常执行检定与常规效果；
   2. 若检定成功（success / crit_success）且触发 discover_place：
      - 在事务内重检全服/大区配额、玩家当日次数、以及目标锚点是否仍空闲（防并发抢占）；
      - 若预选锚点刚好被另一玩家占走，立即在事务内从同区另选空闲锚点或优雅降级为「获得线索 + 灵石/修为」不报错；
      - 校验名称在当前 DB 全表唯一（静态 132 名 + dynamic_locations 全表），撞名自动切规则兜底名；
      - 写入 dynamic_map_branches + dynamic_locations；
      - 若本次同时触发 start_chain，自动将 active_chain.locations 设为 [deepNodeId]（事件链下一幕直指新地图深处！）；
      - 点亮触发者认知：revealPlace(p, entryId, 'quest') + revealRoute(p, anchorLoc, anchorDir, 'quest')；
        若存在多步事件链，同步 revealPlace(p, deepId, 'quest') 以展示目标名，中途路径仍由玩家亲自迈步揭雾；
      - 写入 player_chronicle 留痕（辟地记）。
   ↓
[步骤 3 · afterCommit（仅事务提交成功后执行）]
   - 原子挂入内存 LOCATIONS、锚点 exits、BASE_MAP_PLACEMENTS 及动态元数据注册表；
   - 推送场景回执事件（例如：「循着线索拨开藤蔓，你在荒村北侧探出一条隐径，通往【塌崖药窖】。」）。
```

> **并发与幂等保障**：
> - `dynamic_map_branches` 对 `(anchor_loc, anchor_dir)` 建 `UNIQUE` 唯一索引，且对 `anchor_loc` 建 `UNIQUE` 唯一索引（每锚点最多 1 条支线），数据库层彻底杜绝双人并发抢占同一锚点；
> - `origin_event_id` 建 `UNIQUE` 约束，确保重复提交同一奇遇拍板绝对幂等、不会长出两条重复支线。

---

## 5. AI 锻造协议（`dynamic_place_forge`）与防幻觉校验

### 5.1 AI 网关全量登记清单（6 处同步更新）

按 [codex-task-llm-random-world-engine.md](codex-task-llm-random-world-engine.md) §5.4 与 [WORLD_MODULAR_GUIDE.md](WORLD_MODULAR_GUIDE.md) 规范，新增 kind `dynamic_place_forge` 必须同步登记以下全部位置：

1. `server/src/game/ai-gateway.ts`：`AI_KINDS`、`AI_KIND_LABELS`、`AI_FALLBACKS`
2. `server/src/game/ai-slots.ts`：加入 `FAST_KINDS`（快模型槽位）与 `STRUCTURED_RESULT_KINDS`
3. `server/src/game/ai-budget.ts`：`AI_CALL_LIMITS`（如 `dynamic_place_forge: 16`）
4. `server/src/domain/ai-view.ts`：新增 `DynamicPlaceForgeView`（`readonly kind: 'dynamic_place_forge'`）及 `kindOfView` 分支
5. `server/src/game/ai-provider.ts`：`STRUCTURED_KINDS`、`systemFor()` 及基于 `activeWorldStyle().voice` 拼接的 `SYSTEM_DYNAMIC_PLACE_FORGE`
6. `server/src/domain/world-style-guards.ts`：`WorldClaimScope` 新增 `'dynamicMap'`，防止地名/白描里编造已发神兵、击杀、奖励数值或系统破壁词

### 5.2 受限 JSON 输出契约

输入快照仅传：当前题材声线、锚点名、所属大区名、地貌主题标签、节点个数（1/2/3）、奇遇缘由标题（已脱敏）、深处奇物类型（`spirit_spring | sealed_cache | ancient_stele`）、以及需要避开的已有地名样本。

模型仅允许输出以下严格键集合：

```json
{
  "branch_title": "塌崖旧药窖",
  "lore": "早年柳溪镇外一位孤僻丹徒避祸掘出的药窖，山石崩落后隐入荒藤，余药气息尚存。",
  "discovery_receipt": "你拨开荒村北侧断墙后的乱藤，露出一道被碎石半掩的窄缝，隐隐飘出陈年苦药味，似通向【{place}】。",
  "nodes": [
    {
      "name": "塌崖石缝",
      "desc": "两壁青岩向内倾斜，缝底铺着被雨水冲亮的碎砾。岩壁上留有旧凿痕，再往深处透出一丝微凉草药气。"
    },
    {
      "name": "旧药窖",
      "desc": "石室不大，靠墙排着几排霉黑的木架，残存的陶罐大多已裂。角落石槽里仍蓄着一汪清亮的渗水。"
    }
  ],
  "feature_name": "残阵药匣",
  "feature_desc": "石架最底层压着一只青铜药匣，匣面刻着半残的禁制纹路，似乎还能试着启封。"
}
```

### 5.3 严格校验规则（不通过即静默回退规则兜底）

- `nodes.length` 必须精确等于规则给定的节点数（1/2/3）；
- 每个 `node.name`：2～6 个纯中文字符，过 `isCleanWorldFlavorText(..., { claimScope: 'dynamicMap' })`，**不得与全服已有静态地名、已有动态地名及本支线内部重名**；
- `node.desc`：25～110 字，禁数字、禁现代词、禁越权神兵、禁声明已获得道具/修为；
- `branch_title`：2～10 字；`lore`：20～90 字；`feature_name`：2～8 字；`feature_desc`：15～70 字；
- `discovery_receipt`：15～80 字，必须包含 `{place}` 占位符，且**不得直接泄漏真实地名**（守住 `map-cognition` 无泄漏铁律）。

---

## 6. 认知迷雾与多人发现机制

1. **触发者本人**：
   - 新支线提交成功即写入 `revealPlace(p, entryId, 'quest')` 与 `revealRoute(p, anchorLoc, anchorDir, 'quest')`；
   - 若为 2～3 格支线且挂接了多步事件链，同步 `revealPlace(p, deepId, 'quest')` 让事件链目标可读，但从入口到深处的路段仍需玩家亲自走通（`noteArrival`）。
2. **其他玩家（零剧透）**：
   - 默认完全不可见（`placeVisibleTo(p, loc)` 返回 `false`），全图、区域图与 SVG 拓扑均不下发；
   - **发现渠道 ① · 锚点探索/细搜**：扩展 [map-cognition.ts](../server/src/domain/map-cognition.ts#L334-L351) 的 `discoverOnExplore()`，在遍历完静态 `DISCOVERIES` 后顺次检查挂接在 `loc` 上的动态支线发现项（`via: 'both'`，确定性、幂等，首次在锚点探索/细搜即触发 `discovery_receipt` 并点亮入口）；
   - **发现渠道 ② · 模糊出口亲探**：玩家站在锚点时，`exitNameOf()` 按现有规则返回模糊出口提示（如「向北的山道」），亲自迈步走入即经 `noteArrival()` 揭雾；
   - **发现渠道 ③ · 同区奇遇/传闻引路**：如 §4.1 情况 B 所述，其他玩家在同区触发随机奇遇时可顺理成章获得已有动态地界的线索与路引。
3. **启动顺序与关开关回退**：
   - `runtime.ts#bootstrap()` 在 `loadWorld()` 之后立刻调用 `loadDynamicMapIntoRuntime()`；
   - 若部署层将 `WORLD_MOD_DYNAMIC_MAP` 设为 `0`，`player-repo.ts` 或登录态校验检测到 `p.loc` 不在当前 `LOCATIONS` 且在 `dynamic_locations` 表中存在记录时，将其安全回退到对应支线的 `anchor_loc`（再兜底 `zhenzhong`）并写一条温和系统提示，绝不损坏玩家存档。

---

## 7. 进阶可玩内容与核心引擎接缝

### 7.1 生态、危险度与门禁无缝接通

在纯域模块 `server/src/domain/dynamic-map.ts` 维护只读内存索引（由 `dynamic-map-service.ts` 在启动/提交/卸载时更新）：

| 既有文件 | 接入点 | 行为保证 |
| :--- | :--- | :--- |
| [location-danger.ts](../server/src/domain/location-danger.ts) | `dangerOf` / `dangerViewOf` / `gateRefusal` | 命中动态地点时返回其 `danger`，并委托检查 `inheritGateLoc` 的全部境界/层数/开关门禁；静态地点 0 改动 |
| [fight.ts](../server/src/domain/actions/fight.ts) | `beastsAt` / `huntElitesAt` | 若 `loc` 为动态地点，用其 `ecologyAnchor` 查 `BEASTS` 池；静态地点走原分支，顺序与内容逐字节不变 |
| [explore-tables.ts](../server/src/domain/data/explore-tables.ts) | `tableOf` | 若 `loc` 为动态地点且无显式静态表，回落至 `ecologyAnchor` 的探索表（若锚点本身是「界」无表，则按同大区默认野外表兜底） |
| [meditate.ts](../server/src/domain/actions/meditate.ts) | `doMeditate` | 玩家身处 `feature_kind === 'spirit_spring'` 的动态地点时，若未叠加宗门修炼室加成，给予温和 `1.12x` 打坐倍率（受硬钳制） |

### 7.2 深处专属奇物点（每人限 1 次 + 首探留痕）

每条支线最深节点由规则确定性分配 1 种奇物（`feature_kind`），在场景中可通过动作交互（新增动作 `interact_frontier` 接入现有动作管线，或路由 `POST /api/game/dynamic-place/interact`，**推荐新增独立接口 `POST /api/game/dynamic-place/interact` 并在前端场景卡直接绑定按钮**，不干扰自动托管循环的普通动作集合）：

| 奇物类型 | 交互机制 | 规则结算（全部走既有权威服务与上限） | 幂等与重复交互 |
| :--- | :--- | :--- | :--- |
| **`spirit_spring`**<br>（古灵泉） | 直接引气汲饮 | 气血与法力回满；经 `RewardService` 发同境界系数修为（与奇遇 `medium` 档同口径）；此后在此地打坐享 `1.12x` 温和加成 | `dynamic_location_claims` 复合主键 `(location_id, player_id)` 拦截；已领后提示可常来打坐吐纳 |
| **`sealed_cache`**<br>（残阵遗藏） | 消耗少量法力/精力进行一次规则检定（`sense` 或 `insight`，DC 随危险度 10..18） | 成功：按当前大区合法注册物品池抽 1 件灵材/丹药 + 同档灵石，走 `RewardService.grantInTransaction`（幂等键 `dyn_feature:<locId>:<playerId>`，满包进待领）；失败：只扣少量消耗，**不写领取记录**，允许休整后再试 | 成功领取即写 `dynamic_location_claims`，永久不可二刷 |
| **`ancient_stele`**<br>（残碑古刻） | 静心参悟 | 经 `RewardService` 发同境界系数修为 + 向 `llm_world_state.clues` 写入一条绑定此地 `lore` 的个人线索（有效期 90 刻），下一次奇遇可直接续写 | 写入 `dynamic_location_claims`，每人限悟一次 |

- **全服首探留痕**：第一位在某动态深处节点完成奇物交互（或首探者开辟）的玩家记录在 `dynamic_location_claims.is_world_first = 1`，并在该地点的只读视图中展示（如「首辟此径：某道友 · 首启奇物：某道友」）。

### 7.3 活世界共生联动

1. **偶遇活人落脚**：[encounter-npc-materializer.ts](../server/src/game/encounter-npc-materializer.ts) 无需大幅改动——由于动态地点已真实挂入 `LOCATIONS` 且具备双向连通边，在动态地点结缘落户的活人天然将 `loc / home` 设为该动态节点，后续游走、重逢、写信与故人台账全部自动生效。
2. **奇遇上下文反哺**：`free-encounter.ts` 快照在玩家位于动态地点时自动注入 `dynamic_place_context`（地界名、`lore`、首探者、奇物是否已启封），模型生成的奇遇文案将紧扣这片由随机任务长出的新地图。
3. **前端呈现**：
   - `runtime.ts` 快照中：`snap.map[i]` 新增可选 `dynamic?: true`、`branchTitle?: string`、`discoverer?: string`；`snap.here` 新增可选 `dynamicFeature?: { kind, name, desc, claimed, worldFirstBy?, discoverer?, originTitle? }`；
   - [map.ts](../web/src/modals/map.ts)：SVG 拓扑节点为 `dynamic === true` 添加 `.dynamic` 样式类（玉色/虚线描边 + 悬停显示辟地缘由与首探者）；
   - [scene-card.ts](../web/src/panels/scene-card.ts)：玩家身处含奇物的动态深处节点时，渲染专属奇物交互卡片与按钮（汲取古灵泉 / 启封遗藏 / 参悟残碑）。

---

## 8. 数据库表结构与迁移登记

在 [schema.sql](../server/src/db/schema.sql) 追加以下 3 张表，并同步登记进 [driver.ts](../server/src/db/driver.ts) 的 `REQUIRED_TABLES`（全部幂等 `CREATE TABLE IF NOT EXISTS`，零破坏旧库）：

```sql
-- 动态地图支线元信息（每条支线独占 1 个固定锚点）
CREATE TABLE IF NOT EXISTS dynamic_map_branches (
  branch_id            TEXT PRIMARY KEY,
  zone                 TEXT NOT NULL,
  anchor_loc           TEXT NOT NULL UNIQUE,
  anchor_dir           TEXT NOT NULL,
  tier                 TEXT NOT NULL,            -- 'spot' | 'branch' | 'deep_branch'
  theme                TEXT NOT NULL,            -- 'ruins' | 'herb_hollow' | 'cave' | 'water_cove' | 'shrine' | 'mine_vein'
  title                TEXT NOT NULL,
  lore                 TEXT NOT NULL,
  discovery_receipt    TEXT NOT NULL,
  discoverer_player_id TEXT NOT NULL,
  discoverer_name      TEXT NOT NULL,
  origin_event_id      TEXT NOT NULL UNIQUE,
  origin_title         TEXT NOT NULL,
  source               TEXT NOT NULL DEFAULT 'rule', -- 'rule' | 'ai'
  created_day          INTEGER NOT NULL,
  created_tick         INTEGER NOT NULL,
  UNIQUE(anchor_loc, anchor_dir)
);

-- 动态地图节点实体（服务启动时优先装载进 LOCATIONS / BASE_MAP_PLACEMENTS）
CREATE TABLE IF NOT EXISTS dynamic_locations (
  location_id          TEXT PRIMARY KEY,
  branch_id            TEXT NOT NULL REFERENCES dynamic_map_branches(branch_id),
  depth                INTEGER NOT NULL,         -- 0=入口, 1=中段, 2=深处
  name                 TEXT NOT NULL UNIQUE,
  tag                  TEXT NOT NULL,            -- '野' | '山' | '界'
  desc                 TEXT NOT NULL,
  exits_json           TEXT NOT NULL,            -- JSON Record<ExitDir, string>
  zone                 TEXT NOT NULL,
  danger               INTEGER NOT NULL,
  inherit_gate_loc     TEXT NOT NULL,
  ecology_anchor       TEXT NOT NULL,
  feature_kind         TEXT,                     -- NULL 或 'spirit_spring' | 'sealed_cache' | 'ancient_stele'
  feature_name         TEXT,
  feature_desc         TEXT,
  created_tick         INTEGER NOT NULL
);

-- 深处奇物点每人限一次幂等领取表
CREATE TABLE IF NOT EXISTS dynamic_location_claims (
  location_id          TEXT NOT NULL REFERENCES dynamic_locations(location_id),
  player_id            TEXT NOT NULL,
  claimed_tick         INTEGER NOT NULL,
  is_world_first       INTEGER NOT NULL DEFAULT 0,
  reward_summary       TEXT NOT NULL,
  PRIMARY KEY (location_id, player_id)
);
```

---

## 9. 文件改动清单与分期实施计划

### 9.1 预计新增文件

| 文件 | 职责 |
| :--- | :--- |
| `server/src/domain/dynamic-map.ts` | 纯规则：锚点白名单、拓扑/直径校验、动态元数据内存注册表、按大区规则兜底地名/白描池、奇物结算纯函数 |
| `server/src/db/repositories/dynamic-map-repo.ts` | `dynamic_map_branches` / `dynamic_locations` / `dynamic_location_claims` 读写、配额统计与每日辟地计数 |
| `server/src/game/dynamic-map-service.ts` | 启动装图/卸载、随机任务匹配器、`dynamic_place_forge` AI 锻造与防幻觉校验、事务落库与 `afterCommit` 挂载、奇物点交互服务 |
| `scripts/verify-dynamic-map.ts` | 独立进程专项回归（临时 DB + Mock AI，挂入 `package.json` 的 `verify:map` 与 `verify:features`） |

### 9.2 预计修改文件

| 文件 | 改动概要 |
| :--- | :--- |
| `server/src/db/schema.sql`、`server/src/db/driver.ts` | 新增 3 张表与 `REQUIRED_TABLES` 登记 |
| `server/src/shared/world-modules.ts`、`.env.example` | 注册 `dynamic_map` 模块开关与上限可调参数 |
| `server/src/domain/world-style-guards.ts` | `WorldClaimScope` 新增 `'dynamicMap'` |
| `server/src/domain/location-danger.ts` | `dangerOf` / `dangerViewOf` / `gateRefusal` 支持动态地点元数据与门禁继承 |
| `server/src/domain/actions/fight.ts`、`server/src/domain/data/explore-tables.ts` | 动态地点生态继承（`ecologyAnchor` 回落，静态地点逐字节不变） |
| `server/src/domain/actions/meditate.ts` | 古灵泉 `1.12x` 温和打坐加成 |
| `server/src/domain/map-cognition.ts` | `discoverOnExplore()` 追加动态支线入口发现检查 |
| `server/src/game/runtime.ts`、`server/src/db/repositories/player-repo.ts` | `bootstrap()` 装载动态图、`resetWorld()` 卸载动态图、关开关时滞留玩家安全回退、快照补齐 `dynamic` 与 `dynamicFeature` 字段 |
| `server/src/game/ai-gateway.ts` / `ai-slots.ts` / `ai-budget.ts` / `domain/ai-view.ts` / `game/ai-provider.ts` | 全量登记 `dynamic_place_forge`（6 处一致） |
| `server/src/game/world-event-options.ts` / `free-encounter.ts` / `world-event-settlement.ts` / `llm-world-engine.ts` | 接入 `discover_place` 效果、同区复用优先、按任务级别混合 1～3 格、事件链落点自动绑定与奇遇反哺 |
| `server/src/routes/game.ts`（或 `extensions.ts`） | 新增 `POST /api/game/dynamic-place/interact` 奇物点交互路由 |
| `web/src/modals/map.ts`、`web/src/panels/scene-card.ts`、`web/src/main.ts`、`web/src/style.css` | SVG 地图新辟地界样式与首探留痕、场景卡奇物交互卡片与按钮 |

### 9.3 三阶段推进与验收里程碑

#### 阶段 1 · 动态地图持久化底座与核心引擎接缝
- **范围**：建表与 Repo、`domain/dynamic-map.ts`、装图/卸载接入 `bootstrap()` / `resetWorld()`、接通 `location-danger` / `fight` / `explore-tables` / `map-cognition` / `meditate`、模块开关登记与关开关回退。
- **验收**：手动/脚本挂载 1 格与 3 格测试支线后，重启可完整恢复，玩家移动/赶路/狩猎/探索/迷雾发现全通，原 132 地点零漂移，`verify-all` 全绿。

#### 阶段 2 · 奇遇匹配长图（方案 1）与 LLM 地界锻造
- **范围**：登记 `dynamic_place_forge`、接通 `discover_place` 与同区复用优先逻辑、按任务级别混合生成 1 格/2–3 格、短超时同步锻造 + 规则兜底 + 防幻觉防重名校验、事务原子落库与 `afterCommit` 挂图、多步事件链落点直指新地图深处。
- **验收**：Mock AI 覆盖单步 1 格、事件链 2–3 格、同区复用优先、全服/单区/每日上限拦截、并发抢占同锚点不崩、AI 非法地名/含数字/撞名被拒并退回规则兜底、奇遇反哺注入新地 `lore`。

#### 阶段 3 · 进阶奇物交互、活人落脚与前端验收
- **范围**：3 类深处奇物交互路由与幂等领奖（古灵泉/残阵遗藏/残碑古刻）、首探留痕、验证偶遇活人在动态地点落户并跨重启保留、前端 SVG 新辟地界样式与场景卡奇物按钮、`scripts/verify-dynamic-map.ts` 完整专测接入 `verify:features`。
- **验收**：前后端 `npx tsc --noEmit` + Vite `npm run build` + `verify-dynamic-map.ts` + `verify-all.ts` + `verify:features` 全部通过，同步更新 `docs/PROGRESS.md` 与 `docs/WORLD_MODULAR_GUIDE.md`。

---

## 10. 二期扩展（已落地）：NPC 探秘委托联动长图 + 双轨水墨底图

### 10.1 NPC 支线探秘委托联动动态长图

1. **交互入口与路由**：
   - 玩家点击在场、清醒的任意 NPC 打开快捷交互卡，新增「探秘委托」（新辟模式）或「秘地传闻委托」（复用优先模式）按钮，调用 `POST /api/host/npc/:npcId/frontier-quest`（由 `server/src/game/npc-frontier-quest-service.ts` 承载，`GET /api/host/npc/:npcId/actions` 下发 `frontierQuest` 可用性视图）。
   - 锚点搜索半径扩展至同大区 `0..3` 跳，使城镇内人物（如 `悦来酒肆` 的 `王掌柜`）可自然触达周边野外合法固定锚点（如 `镇后山林`、`山间破庙`）。
2. **复用优先与原生委托闭环**：
   - 若同大区已存在本玩家未探过的动态支线，直接复用引流而不重复长图；否则按既有配额与每日上限经 `dynamic_place_forge` 长出 `1~2` 格永久新地界并挂载进 `LOCATIONS`；
   - 随后在第二笔原子事务中写入并接取一条原生 `field_inquiry` 正式委托（专用配方 `DYNAMIC_FRONTIER_QUEST_RECIPE = 'dynamic_frontier_inquiry'`，在 `quest-proposal.ts` 与 `npc-chat-offer.ts` 中与宗门差事同等豁免机会时效校验），无缝衔接 `explore.ts#search`（深处细搜推进 `stage 0 → 1`）、回原 NPC 交谈（`stage 1 → 2`）与 `settleCompletedQuests()` 自动发放灵石/丹药奖励；
   - 完整保留既有守卫：夜间入睡 NPC、未了结同一 NPC 委托、近期失约、战斗中、身处动态地界内、委托簿达 `MAX_QUEST_LOG`（8 条）均优雅拦截。

### 10.2 动态地界双轨水墨意境底图

1. **表结构增量迁移**（`dynamic_map_branches` 新增 4 列，由 `driver.ts` `REQUIRED_COLUMNS` 幂等迁移）：
   - `art_poem`（题画诗句，由 `dynamic_place_forge` 可选生成并经防幻觉校验，缺失/违规自动回退主题诗池）；
   - `art_palette`（水墨色系：`mist_jade` / `autumn_ink` / `twilight_indigo` / `crimson_dusk` / `moon_silver` / `amber_earth`）；
   - `art_file`（可选 AI 生成并落盘的本地图片文件名）；
   - `art_source`（`'svg' | 'ai_image'`）。
2. **轨道一 · 零成本内置定制水墨 SVG 卷轴（默认开启）**：
   - `server/src/domain/dynamic-map-art.ts` 基于 `branchId` + `theme` + `artPalette` + `artPoem` + 竖排朱砂印与首辟落款，确定性渲染 720×196 中国风宽幅水墨山水 SVG，自动响应 `?theme=paper`（宣纸昼读）与 `?theme=ink`（墨玉夜读）。
3. **轨道二 · 可选真实 AI 文生图缓存**：
   - 通过 `.env` 配置 `WORLD_MOD_DYNAMIC_MAP_IMAGE_AI=1` 及 `AI_IMAGE_PROVIDER`（支持 OpenAI 兼容 `/images/generations` 与 Gemini 原生图像输出）、`AI_IMAGE_ENDPOINT`、`AI_IMAGE_MODEL`、`AI_IMAGE_API_KEY`；
   - `server/src/game/dynamic-map-art-service.ts` 严格执行 PNG/JPEG/WEBP 魔数与 4MB 上限校验、防路径穿越正则校验及 `.tmp` 原子 rename 落盘至 `data/dynamic-map-art/<branchId>.<ext>`（支持 `DYNAMIC_MAP_ART_DIR` 测试隔离），新支线提交后后台静默触发，亦可由场景卡「挥毫绘景」按需升格；生图失败自动无感保留 SVG 卷轴。
4. **接口与前端呈现**：
   - `GET /api/dynamic-map/art/:branchId?theme=paper|ink`（供 `<img>` 直连，按正则与已挂载支线白名单放行）；
   - `POST /api/dynamic-map/art/:branchId/generate`（需登录态，幂等升格为 AI 水墨图）；
   - `scene-card.ts` 展示可折叠的「水墨意境卷」横幅（支持「收卷 / 展卷」记忆持久化与切换昼/夜读即时重绘）；同步修复 `left.ts` 左栏「委托与历练」改读权威 `snap.questView` 渲染进行中委托卡片。
5. **专项验收**：新增 `scripts/verify-dynamic-map-p2.ts`（`npm run verify:map-p2`，**36/36 通过**），已挂入 `npm run verify:features`。
