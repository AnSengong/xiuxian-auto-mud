/**
 * 动态 NPC 生命周期与 Simulation LOD **基础**（M5-B / T-073）。
 *
 * 依据：`docs/DYNAMIC_WORLD_NPC_INTELLIGENCE_ARCHITECTURE.md` **§7.4**
 * （transient 的生命周期与上限）+ **§7.1**（三档生命周期）+ DECISIONS **D-048 / D-051**。
 *
 * ## 这个模块为什么必须存在
 *
 * M5-B 自己就会引入两个风险（D-048 复核发现）：
 *   ① **随机 NPC 无限膨胀** —— 生成容易、回收没人管；
 *   ② **每 tick 全量模拟** —— 一旦有几百个路人，每个都走一遍完整行为链。
 * 所以「有上限 + 能冻结」必须先于「生成」（T-048）落地，而不是推给 M5-D（T-057）。
 *
 * ## 三条不可让步的红线（用户 2026-09-19 拍板）
 *
 * 1. **确定性优先**：所有规则是纯函数，结果不得依赖 `Object.keys(world.npc)` 的遍历顺序
 *    （容量判定与回收清单都返回**排序后**的结果）。
 * 2. **冻结只决定"写不写事件"**，**绝不改变**世界的随机消耗序列与演化次数 ——
 *    世界仍然只演化一次、与在线人数无关（D-033 决策二）。所以：
 *      · 冻结**不**阻止 `tickNpcMove` 的位置演化（那是世界状态，必须在线上无关）；
 *      · 冻结只 gate 「叙述 / 事件产出 / 派生的记忆与关系」。
 *    ⚠️ 这是对架构 §7.4 字面表述（"不动、不做事"）的**有依据的收窄**，已登记 D-052：
 *    架构那句若照做，`transient` 的位置就会随"有没有玩家在旁边"改变，
 *    直接违反 D-033 决策二 —— 用户点名的红线优先。
 * 3. **AI_ENABLED=0 parity 必须保持 SAME**：本模块不消耗任何随机数、不改 `newWorld()` 输出，
 *    且在没有 transient 的世界里（今天就是）是**空操作**。
 *
 * ## 边界（本轮刻意不做，登记在 TASKS 的 out_of_scope）
 *
 * - ❌ 不做生成（T-048）、不做升格（T-049）—— 本模块只**提供判定接口**给它们消费；
 * - ❌ 不做 Personality / Memory / Knowledge / Relationship / Cognition / Quest / Mainline；
 * - ❌ 不做完整 Active Region 系统（M5-D / T-057）—— 本轮 `activeRegionsOf` 只认"玩家所在区域"。
 */
import type { TickState, WorldState } from './types.ts';
import type { ResolvedNpc } from './npc-registry.ts';
import { npcDefOf, staticNpcDef } from './npc-registry.ts';
import { isNpcAliveAt } from './personality.ts';
/* ★ PERF-P1：回收一个运行时对象之后，**库里的那一行**要不要删是另一件事
   （用户 §十六：不许把"runtime object 删除"自动等价成"DELETE DB row"）。
   判据由 `markNpcRemoved` 的第三参数承担，这里只交出"删之前是哪个档位"。 */
import { markNpcRemoved } from './persistence-change.ts';

/* ============================================================================
 * 三道上限 —— Alpha 初值，**不是**未来架构的硬上限
 *
 * 为什么是这三个数（架构 §7.4 的原话，逐条抄下来免得后人重算）：
 *   · `MAX_TRANSIENT = 24` —— 地图 9 个地点，平均每个 ≈ 2.7 个路人已经"像有人"了；
 *   · `MAX_PERSISTENT_DYNAMIC = 32` —— 升格后永不 despawn，必须另设天花板，
 *     否则长程运行必然累积（这才是 §7.4 对 Q14 的答案：**不是"全部永久落库"**）；
 *   · `TRANSIENT_TTL_TICKS = 24`（= 2 个世界日）—— 没产生任何因果的路人，两天后清掉。
 *
 * ⚠️ 上限**只写在这一处**。TASKS 提到过 `shared/config.ts` 可配，但既有纪律是
 * 「domain 规则常量不进 config」（`config.ts` 读 `process.env`，而 domain 层无 IO；
 * `MOVE_RATE` / `HOME_RETURN_RATE` / `ACTION_RATE` 全都在 domain 文件里）。
 * 真要可配，应当由装配层注入 —— 那要等第一个消费方（T-048 的生成），已登记 D-052。
 * ========================================================================== */

/** 同时存在的 transient（路人）上限。见文件头"为什么是 24" */
export const MAX_TRANSIENT = 24;

/** 升格后的**动态** NPC 上限（固定卡司不计入）。见文件头"为什么是 32" */
export const MAX_PERSISTENT_DYNAMIC = 32;

/** transient 的存活上限（世界刻）。超过它且未被升格 ⇒ 可 despawn */
export const TRANSIENT_TTL_TICKS = 24;

/* ============================================================================
 * 一、容量查询（纯查询，T-048 / T-049 消费；本轮**不**自己调用）
 * ========================================================================== */

/**
 * 现在有几个 transient。
 *
 * 档位一律问注册表（`npcDefOf`）—— 那是"当前值只有一个真相"的唯一出口（D-051 决策二）。
 * 静态卡司缺省 `'static'`、随机路人缺省 `'transient'`，所以这里不需要再看静态表。
 */
export function transientCount(world: WorldState): number {
  let n = 0;
  for (const id of Object.keys(world.npc)) {
    const def = npcDefOf(world, id);
    if (def?.persistence === 'transient') n++;
  }
  return n;
}

/**
 * 现在有几个**动态**的 persistent NPC（`MAX_PERSISTENT_DYNAMIC` 的分子）。
 *
 * 为什么要把固定卡司排除：常量名是 `MAX_PERSISTENT_**DYNAMIC**` —— 它管的是
 * "由路人升格来的人"，而不是作者手写的那十个（后者是 `static` 档，本来就有上限）。
 * 判据用 `staticNpcDef(id)` 而不是直接读静态表（T-071 的源码守卫要求）。
 */
export function persistentDynamicCount(world: WorldState): number {
  let n = 0;
  for (const id of Object.keys(world.npc)) {
    const def = npcDefOf(world, id);
    if (!def || def.persistence !== 'persistent') continue;
    if (staticNpcDef(id) !== null) continue;      /* 固定卡司不算"动态" */
    if (!isNpcAliveAt(world, id)) continue;       /* 已坐化/远游离境者释放动态人口名额 */
    n++;
  }
  return n;
}

/** 还能再生成几个 transient（0 = 已满）。**达到上限一律拒绝新 spawn，不淘汰已有的** */
export function spawnQuota(world: WorldState): number {
  return Math.max(0, MAX_TRANSIENT - transientCount(world));
}

/**
 * 现在允不允许生成一个 transient。
 *
 * ★ **为什么选"拒绝新 spawn"而不是"淘汰一个已有的"**（用户 2026-09-19 拍板的容量策略
 *   在实现上的落法，架构 §7.4 列了两种口径，本轮取前者）：
 *   · 淘汰要回答"淘汰谁"，那需要一条 tie-break 规则；任何基于"最久未见"的规则都得
 *     再引入一个可靠的时间戳（今天没有），否则就会退化成"按遍历顺序删"——
 *     而遍历顺序是 `Object.keys` 的插入顺序，正是用户明令禁止的随机淘汰；
 *   · 拒绝新 spawn 让**已有世界状态零变化**，也就零风险；
 *   · 名额由 TTL 回收自然补充（超期路人两天后清掉）。
 *   代价：路人变少时不会立刻补满 —— Alpha 阶段接受。
 */
export function canSpawnTransient(world: WorldState): boolean {
  return spawnQuota(world) > 0;
}

/**
 * 现在允不允许把某个动态 NPC 升格为 persistent。
 *
 * ⚠️ **本轮不负责 promote**（那是 T-049）。这里只提供判定接口，让未来的
 * `promoteNpcPersistence()` 在达到 `MAX_PERSISTENT_DYNAMIC` 时能**拒绝 / 延期**，
 * 而不是把上限这条纪律只写在文档里（用户 2026-09-19 明确要求"达到上限后
 * 未来 promote 应能被拒绝/延期"）。
 */
export function canPromoteToPersistent(world: WorldState): boolean {
  return persistentDynamicCount(world) < MAX_PERSISTENT_DYNAMIC;
}

/* ============================================================================
 * 二、TTL 与回收
 * ========================================================================== */

/**
 * 读一个 NPC 的出生刻（只有 transient 会被写）。
 *
 * **结构化读 + 取值校验**：读不到 / 读到坏值一律返回 `undefined`，
 * 口径与 `npc-registry.runtimeOverride`、`world-repo` 的读取校验一致 ——
 * **坏数据不能让世界崩，也不能顺着世界扩散成一个假的生命周期**。
 */
export function spawnTickOf(world: WorldState, npcId: string): number | undefined {
  const st = world.npc[npcId] as { spawnTick?: unknown } | undefined;
  if (!st) return undefined;
  const t = st.spawnTick;
  return typeof t === 'number' && Number.isFinite(t) ? t : undefined;
}

/**
 * 这个 NPC 现在该不该被回收（**唯一判定**，纯函数）。
 *
 * ★ 为什么只按 TTL、不看 `activeRegions`：架构 §7.4 的 despawn 触发条件①是
 *   "不在任何 activeRegion"，但那会让**世界状态依赖玩家在哪 / 在不在线** ——
 *   同一个 seed + 同一段 world progression 会因为观察者的存在与否留下不同的 NPC 集合，
 *   正撞在用户点名的红线上。所以 v1 的回收判据刻意**只由世界自己的时间决定**。
 *   （触发条件③"超 MAX_TRANSIENT 淘汰最久未见者"同理被换成"拒绝新 spawn"。D-052）
 *
 * ★ 边界是**严格超过**（`> TTL`）：`TRANSIENT_TTL_TICKS` 表示"至少活这么久"，
 *   到点那一刻还在，超过一整个 TTL 才清。
 *
 * ★ 没写过 `spawnTick` ⇒ **不清理**。把"不知道他什么时候来的"当成"他早就该走了"，
 *   会在 T-048 落地那一刻把整个世界的静态卡司清空一半 —— 保守判据在这里是廉价的。
 */
export function shouldDespawn(world: WorldState, npcId: string, nowTick: number = world.tick): boolean {
  const def = npcDefOf(world, npcId);
  if (!def) return false;

  /* static / persistent 一律不参与 TTL 回收：前者是固定卡司，后者已"被世界记住"
     （架构 §7.1 / §7.4）。被 promote 的人档位变成 'persistent'，于是**自动**豁免 —— 
     这就是"超 TTL 后如果没有重要因果关联可以 despawn"的实现方式：因果关联的判定
     收敛为"有没有被升格"，而不是在回收路径里再长一套关系/记忆判据。 */
  if (def.persistence !== 'transient') return false;

  const born = spawnTickOf(world, npcId);
  if (born === undefined) return false;

  return nowTick - born > TRANSIENT_TTL_TICKS;
}

/**
 * 本刻该被回收的 transient 清单。
 *
 * ★ 返回**排序后**的数组，不是"遍历到谁算谁" —— 用户明令"不允许因对象遍历顺序
 *   决定谁被删"。排序让调用方与测试拿到的是同一条稳定结果（key 顺序无关）。
 */
export function despawnCandidates(world: WorldState, nowTick: number = world.tick): string[] {
  const out: string[] = [];
  for (const id of Object.keys(world.npc)) {
    if (shouldDespawn(world, id, nowTick)) out.push(id);
  }
  return out.sort();
}

/**
 * 每个**世界演化**跑一次的生命周期回收 —— 由 `worldTick` 在既有步骤之后调用。
 *
 * 三条性质，每条都有对应的断言：
 *   · **不消耗随机数** ⇒ 既有步骤的随机序列一个数都不动（parity SAME 的字节级证据）；
 *   · **不产出任何事件** —— 路人离开视野是无声的，写一条"某人不见了"就是
 *     "无意义 Domain Event"（用户原话），还会污染传闻 / 记忆的原料；
 *   · **幂等** —— 同刻跑两次，第二次清单为空。
 */
export function tickLifecycle(state: TickState): string[] {
  const w = state.world;
  const doomed = despawnCandidates(w, w.tick);
  for (const id of doomed) {
    /*
     * ★ PERF-P1（用户 §十六）：`world_npcs` 里**只有 persistent 档有行**，
     * 所以只有它需要 DELETE；transient 本来就不落库 ⇒ 不做无意义 DB delete。
     *
     * 判据问**注册表**（"当前档位只有一个真相"），且必须在 `delete` **之前**读
     * ——对象删掉之后就没有档位可问了。绝不用 npcId 前缀猜（用户 §十三）。
     */
    const wasPersistent = npcDefOf(w, id)?.persistence === 'persistent';
    delete w.npc[id];
    markNpcRemoved(w, id, wasPersistent);
  }
  return doomed;
}

/* ============================================================================
 * 三、Presentation（展示）—— T-057 起，这一节**不再**是 Simulation LOD
 * ========================================================================== */

/**
 * **展示区域**（本次请求读者能收到展示的地点集合）。
 *
 * ## 命名交接（M5-D / T-057 / D-068）
 *
 * 本函数原名 `activeRegionsOf`。那个名字是**误导**的：它从不表示"哪些区域在模拟"，
 * 只表示"哪个地点的展示会被这个读者看到"。T-057 把五个被混称的概念拆开之后
 * （Presentation Visibility / Simulation LOD / Sleeping / Wake-up / Catch-up，
 * 见 `lod.ts` 文件头），它归**第一类**：
 *
 * ```
 * activeRegionsOf        ⇒ presentationRegionsOf       （保留薄别名，见文件末）
 * isFrozen               ⇒ isPresentationSuppressed   （保留薄别名，见文件末）
 * ```
 *
 * ★ **它可以依赖观察者** —— "展示详略"本来就是给谁看的问题。
 * ★ 它**绝不可以**参与回收、容量、随机消耗或任何模拟判定 ——
 *   那会让"玩家站在哪"改变世界状态（D-033 决策二）。
 *
 * v1 只认一件事：**读者所在地点**。架构 §7.4 的另外两个来源
 * （"上一步发生过 world/scene 事件的地点"、"scheduled wake-up"）至今**没有消费方**；
 * T-057 的 scheduled wake-up 落在 `lod.ts`（模拟侧），与这里不是一回事。
 */
export function presentationRegionsOf(state: TickState): ReadonlySet<string> {
  const out = new Set<string>();
  const p = state.player;
  if (p && p.loc) out.add(p.loc);
  return out;
}

/**
 * **展示抑制**判据 —— `true` = 这条**展示**不该给这次读者看。
 *
 * 语义（T-073 立、T-057 改名，含义未变）：
 *   · NPC **仍然存在**（Identity / Runtime State 一个字段都不丢）；
 *   · 允许消失的只有**叙述**，不是**事实**；
 *   · `static` / `persistent` ⇒ 永不抑制；`transient` 且不在展示区域 ⇒ 抑制；
 *   · loc 未知 ⇒ 抑制（保守：宁可不写一句叙述）。
 *
 * ⚠️ **T-057 后的真实状态（如实登记，不粉饰）**：在 `tickNpcMove` 的调用点上它
 * **恒为 false** —— 叙述成立的硬前提是"有一端在读者所在地"，而读者所在地必在
 * `presentationRegionsOf` 里。也就是说它今天**不省任何计算**。
 * 保留它是因为它表达的是**展示侧**的语义边界（T-056 的地区级展示预算会用它），
 * 而 T-057 的 LOD 一律走 `lod.ts`，绝不用它当"省计算"的依据。
 */
export function isPresentationSuppressed(
  def: ResolvedNpc | null,
  loc: string | undefined,
  regions: ReadonlySet<string>
): boolean {
  if (!def) return false;
  if (def.persistence !== 'transient') return false;
  return loc === undefined || !regions.has(loc);
}

/* ============================================================================
 * 四、薄别名（旧名保留一版；**新代码请用上面的名字**）
 * ========================================================================== */

/**
 * `activeRegionsOf` —— T-073 的旧名，薄转发到 `presentationRegionsOf`。
 *
 * ⚠️ 保留理由：`tools/measure-npc-lod.mts` 与 T-073 的定向用例按名引用它，
 * 而"改名"这件事不该顺手把它们的语义也改掉（施工纪律第 1 条：不做顺手重构）。
 * **新代码一律用 `presentationRegionsOf`** —— T-056 起这两个名字会被逐步淘汰。
 */
export function activeRegionsOf(state: TickState): ReadonlySet<string> {
  return presentationRegionsOf(state);
}

/**
 * `isFrozen` —— T-073 的旧名，薄转发到 `isPresentationSuppressed`。
 *
 * ⚠️ 它**不是** Simulation Sleep（T-057 的第一件事就是把这个混称拆开）。
 * 要问"这个 NPC 现在要不要精细模拟"，一律去 `lod.deriveActivity()`。
 */
export function isFrozen(
  def: ResolvedNpc | null,
  loc: string | undefined,
  regions: ReadonlySet<string>
): boolean {
  return isPresentationSuppressed(def, loc, regions);
}
