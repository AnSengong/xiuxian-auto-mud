/**
 * Mainline Hook 层 —— **主线骨架稳定、进入路径动态**（M5-F / T-067）。
 *
 * 依据：`docs/DYNAMIC_WORLD_NPC_INTELLIGENCE_ARCHITECTURE.md`
 * **§21.2 / §21.3 / §21.4**（Canon 骨架 · MainlineHook 不绑 questId · 与 questline 的关系）·
 * `TASKS.yaml` 的 T-067 · 决策见 `D-080`。
 *
 * ============================================================================
 * 一、一句话
 * ============================================================================
 *
 * > **主线关心的是"玩家已经知道什么"，而不是"玩家完成了编号 Q-123"。**
 *
 * 于是 `MainlineHook` 里**根本没有 questId 字段**（架构 §21.3 原文）：它只声明
 * "玩家**知道**某个事实（且置信度够）" ⇒ 推进到某个里程碑。
 * 同一 Hook 可以被**多种方式**满足：调查 / 偷听 / 审讯 / NPC 告知 / 探索 / 信件 / Rumor /
 * World Event —— 判定只看 `(factId, confidence)`，**不看这些知识是从哪条路来的**。
 *
 * ============================================================================
 * 二、★ 四样东西**绝不能**混成一个结构（本 TASK 的核心边界）
 * ============================================================================
 *
 * | 名字 | 回答的问题 | 住在哪 | 谁写 |
 * |---|---|---|---|
 * | `NpcState.knowledge` | **某个 NPC** 认为世界是什么样 | `world_npcs.knowledge` | Observation / 传播 / Talk |
 * | **`PlayerFlags.knowledge`** | **这名玩家**已获得什么**正式**知识 | `players.flags` | **只**本文件的 `grantPlayerKnowledge()` |
 * | `PlayerFlags.questLog` | 他手上有哪些**动态任务** | `players.flags` | T-065 的 `applyQuestProposal()` |
 * | `Player.quests` | 既有**主线**走到第几级（`number`） | `players.quests` | **只** `questline.advanceQuests()` |
 *
 * ★ 玩家知识**形状**复用 `NpcKnowledge`（`TASKS.yaml` 原文要求），于是校验 / 存储身份 /
 * 有界淘汰**只有一份实现**（`facts.asKnowledge` / `knowledgeKey` / `recordKnowledge` /
 * `capKnowledge`）。但**存储与语义分开**：它不参与 NPC 的 Observation / 传播 / 升格任何一条链路
 * （有源码守卫钉着），也**没有 prune 路径**（主线里程碑不该过期）。
 *
 * ============================================================================
 * 三、本文件**不**做什么（T-067 的 out_of_scope / 强制停止条件）
 * ============================================================================
 *
 * - ❌ **不写 `Player.quests`、不改 stage**：本文件**没有**任何推进主线的接口。
 *   推进仍然只能由 `questline.advanceQuests()` 在**玩家动作产出事件之后**做
 *   （它读 Hook 只当"下一级成立吗"的一条判据）。
 * - ❌ 不改 `questline.ts` 的六级顺序 / 编号 / 旧判据（只允许**追加**一条 Hook 判据）。
 * - ❌ 不做多结局 / 分支主线 / 新 Mainline Engine。
 * - ❌ 不让 Hook 任意指定"进入第几章"：`STAGE_HOOKS` 是一张**写死的闭集表**，
 *   且它**只覆盖第 2/3/4 章**（第 1 章是传闻源头、第 5/6 章是"真的得到功法 / 入炼气"，
 *   那两级**不许**被"知道某件事"顶替）。
 * - ❌ 不调 AI、不做 IO、不掷骰、不看时钟。
 */
import type { KnowledgeSourceRef, Player, PlayerKnowledge } from './types.ts';
import { HOOKS, HOOK_IDS, type CanonHook } from './data/canon.ts';
import { asKnowledge, capKnowledge, knowledgeKey, MAX_KNOWLEDGE, recordKnowledge } from './facts.ts';

/* ============================================================================
 * 一、Hook 契约（架构 §21.3 的形状）
 * ========================================================================== */

/**
 * 一条 Hook 被满足所需的**最低置信度**。
 *
 * 取 `0.5` 的理由：`NpcKnowledge` 的来源基线里，"听说"是 0.4、"亲眼"是 0.9
 * —— 0.5 的含义是"**至少比道听途说更可信**"。它是**产品口径**，只写在这里一处。
 */
export const MAINLINE_HOOK_MIN_CONFIDENCE = 0.5;

/**
 * 一条主线上游 Hook（架构 §21.3 逐字段照抄）。
 *
 * ⚠️ **没有 `questId`** —— 这正是"不绑固定任务"在类型上的落法。
 */
export interface MainlineHook {
  hookId: string;
  /** 满足方式：玩家**知道**这个事实（canon `factId`）且 `confidence ≥ minConfidence` */
  requires: { factId: string; minConfidence: number };
  /** 满足后推进到哪个里程碑（`data/canon.ts` 的 `MILESTONES` 闭集内） */
  advancesMilestone: string;
  /** 是否允许由动态 Quest 演化为 Bridge Quest（架构 §21.5；**配额判据归 T-068**） */
  bridgeable: boolean;
}

/**
 * 全部 Hook —— **从 Canon 派生，不手抄**。
 *
 * ★ 为什么派生而不是在本文件另写一份：`data/canon.ts` 的 `HOOKS` 才是
 * "作者控制的世界骨架"（架构 §21.2 明说 HOOKS 住 canon）；本文件只补上
 * T-067 特有的那一个字段（`minConfidence`）。两份表迟早漂移 —— 有 `mainlineSelfCheck()` 兜着。
 */
export const MAINLINE_HOOKS: readonly MainlineHook[] = HOOKS.map((h: CanonHook): MainlineHook => ({
  hookId: h.hookId,
  requires: { factId: h.requiresFactId, minConfidence: MAINLINE_HOOK_MIN_CONFIDENCE },
  advancesMilestone: h.advancesMilestone,
  bridgeable: h.bridgeable
}));

/** Hook id 的**稳定闭集**（排序后；与 canon 的 `HOOK_IDS` 必须一致，见 `mainlineSelfCheck`） */
export const MAINLINE_HOOK_IDS: readonly string[] =
  MAINLINE_HOOKS.map((h) => h.hookId).slice().sort();

export function mainlineHookOf(hookId: string): MainlineHook | undefined {
  return MAINLINE_HOOKS.find((h) => h.hookId === hookId);
}

export function isMainlineHookId(v: unknown): v is string {
  return typeof v === 'string' && MAINLINE_HOOK_IDS.includes(v);
}

/* ============================================================================
 * 二、玩家知识：读口（**只读视图**，与 `facts.knowledgeOf` 同一条纪律）
 * ========================================================================== */

/** 玩家知识的上界。**直接复用 NPC 知识那一条**（同一套有界淘汰口径，不另立一个数） */
export const MAX_PLAYER_KNOWLEDGE = MAX_KNOWLEDGE;

/**
 * 结构化读**一条玩家知识**（坏值 ⇒ `null`）。
 *
 * ⚠️ 它**就是** `facts.asKnowledge` —— 玩家知识与 NPC 知识**形状同源**，
 * 于是"什么算一条合法知识"只有一个答案（少一处写错的机会）。
 */
export function asPlayerKnowledge(v: unknown): PlayerKnowledge | null {
  return asKnowledge(v);
}

/**
 * 解析 `flags.knowledge` 的原文（**唯一口径**）。
 *
 * 三条口径与 `parseKnowledgeColumn` / `parseQuestLog` **逐字一致**：
 *   ① 空 / 坏 JSON / 非数组 ⇒ `[]`；
 *   ② 逐条校验，**坏条目丢弃**（其余照收）；
 *   ③ 超上界 ⇒ 用**同一套**有界淘汰收敛（`capKnowledge`）。
 */
export function parsePlayerKnowledge(raw: unknown): PlayerKnowledge[] {
  if (raw === null || raw === undefined) return [];
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    if (raw.trim() === '') return [];
    try { parsed = JSON.parse(raw); } catch { return []; }
  }
  if (!Array.isArray(parsed)) return [];
  const out: PlayerKnowledge[] = [];
  for (const item of parsed) {
    const k = asKnowledge(item);
    if (k) out.push(k);
  }
  return capKnowledge(out);
}

/**
 * 读这名玩家的**全部正式知识**（只读拷贝）。
 *
 * ★ 每次读都过一遍校验（`parsePlayerKnowledge`）：调用方 mutate 它改不到玩家状态，
 * 手改坏的一条也不会顺着判据扩散。
 */
export function playerKnowledgeOf(player: Player): readonly PlayerKnowledge[] {
  const list = player?.flags?.knowledge;
  if (!Array.isArray(list) || !list.length) return Object.freeze([] as PlayerKnowledge[]);
  return Object.freeze(parsePlayerKnowledge(list));
}

/**
 * **主线判据的唯一读法**：这名玩家知道（且至少这么信）某条 **canon 事实**吗。
 *
 * ⚠️ 只认 `{kind:'canon', id}` 那一支 —— `{kind:'event'}` 引用的是"某一条具体事件"，
 * 而 Hook 的 `requires.factId` 是**跨重启稳定的定义**（架构 §9）。两者别混：
 * "我看过那晚的事" 与 "我知道黑风寨盘踞" 不是同一件事。
 */
export function playerKnowsFact(player: Player, factId: string, minConfidence = 0): boolean {
  if (typeof factId !== 'string' || factId === '') return false;
  const min = Number.isFinite(minConfidence) ? minConfidence : MAINLINE_HOOK_MIN_CONFIDENCE;
  for (const k of playerKnowledgeOf(player)) {
    if (k.ref.kind !== 'canon' || k.ref.id !== factId) continue;
    if (k.confidence >= min) return true;
  }
  return false;
}

/* ============================================================================
 * 三、玩家知识：**唯一写入口**
 * ========================================================================== */

/** 写入口的拒绝原因（闭集） */
export const KNOWLEDGE_GRANT_REJECTIONS = [
  'bad_shape',    /* 不合知识契约（缺 ref / confidence 越界 / 来源不合法 …） */
  'max_reached'   /* 知识簿已满且这是一条**新**知识（**不驱逐旧的**） */
] as const;
export type KnowledgeGrantRejection = (typeof KNOWLEDGE_GRANT_REJECTIONS)[number];

export interface PlayerKnowledgeGrant {
  ok: boolean;
  /** 这一次真的写下了新知识 */
  applied: boolean;
  /** 同一条知识（同 `(FactRef, sourceRef)`）已经在簿里 ⇒ 幂等 no-op */
  duplicate: boolean;
  rejected: KnowledgeGrantRejection[];
  /** 写入 / 命中的那一条 */
  entry: PlayerKnowledge | null;
}

function filledLearnedAt(raw: unknown, tick: number): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const o = raw as Record<string, unknown>;
  if (o['learnedAt'] !== undefined) return raw;
  return { ...o, learnedAt: tick };
}

/**
 * ★★ **玩家正式知识的唯一写入口**（全仓只有这一个函数会写 `flags.knowledge`）。
 *
 * ## 为什么必须只有一个
 *
 * 规格点名的坏法是"三种不同写法"：`questline` 写一套、动态任务完成写一套、
 * Bridge 再写一套 —— 于是同一件事在三处有三次机会写歪（校验口径、上界、幂等各不同）。
 * 收成一个口子之后，**所有满足路径**（调查 / 偷听 / 审讯 / NPC 告知 / 探索 / 信件 /
 * Rumor / World Event）走的是同一段代码，判据自然只认 `(ref, confidence)`。
 *
 * ## 四条纪律
 *
 * | # | 纪律 | 落法 |
 * |---|---|---|
 * | 1 | **结构化** | 只接受 `NpcKnowledge` 形状（`asKnowledge` 逐字段校验），多带的键被丢弃 |
 * | 2 | **白名单** | `canon factId` 必须登记过 / `event id` 必须是正整数 → 由 `asKnowledge` 挡 |
 * | 3 | **幂等** | 同 `(FactRef, sourceRef)` 已在簿里 ⇒ **no-op**，**保留第一次的 `learnedAt`**、不覆盖 |
 * | 4 | **有界 + 确定** | 超上界用 `capKnowledge`（同一套 worst-first），输出按规范化键排序 ⇒ 字节稳定 |
 *
 * ⚠️ **它不写 `Player.quests`、不推进 stage**（本文件没有那个接口）。
 * `learnedAt` 缺省时由调用方给的 `tick` 填（世界刻，不是墙钟）。
 */
export function grantPlayerKnowledge(player: Player, raw: unknown, tick = 0): PlayerKnowledgeGrant {
  if (!player || typeof player !== 'object') {
    return { ok: false, applied: false, duplicate: false, rejected: ['bad_shape'], entry: null };
  }
  const now = Number.isFinite(tick) ? Math.trunc(tick) : 0;
  const k = asKnowledge(filledLearnedAt(raw, now));
  if (!k) {
    return { ok: false, applied: false, duplicate: false, rejected: ['bad_shape'], entry: null };
  }

  const cur = parsePlayerKnowledge(player.flags?.knowledge);
  const key = knowledgeKey(k);
  for (const x of cur) {
    if (knowledgeKey(x) === key) {
      /* ★ 幂等：**保留第一次那一条**（`learnedAt` 不动、不覆盖、不重复计上界） */
      return { ok: true, applied: false, duplicate: true, rejected: [], entry: x };
    }
  }

  if (cur.length >= MAX_PLAYER_KNOWLEDGE) {
    /* 满了 ⇒ 拒绝新的（**绝不驱逐旧知识**：玩家知识的每一条都可能是主线里程碑） */
    return { ok: false, applied: false, duplicate: false, rejected: ['max_reached'], entry: null };
  }

  if (!player.flags) player.flags = { met: {}, talked: {} };
  player.flags.knowledge = recordKnowledge(cur, k);
  return { ok: true, applied: true, duplicate: false, rejected: [], entry: k };
}

/** 便捷构造：一条**由 rules 授予**的玩家知识（唯一来源是规则链，绝不是 AI 文本） */
export function playerKnowledgeEntry(
  factId: string,
  perceived: string,
  confidence: number,
  learnedAt: number,
  sourceRef: KnowledgeSourceRef = { kind: 'self' }
): Record<string, unknown> {
  return {
    ref: { kind: 'canon', id: factId },
    perceived,
    confidence,
    importance: 1,
    sourceType: 'inferred',
    sourceRef,
    learnedAt
  };
}

/* ============================================================================
 * 四、Hook ←→ 主线章节的绑定（**写死的闭集表**，"不许 Hook 指定第几章"的落法）
 * ========================================================================== */

/**
 * 每一章**允许被哪些 Hook 满足**（追加判据的**唯一**来源）。
 *
 * ## 只覆盖第 2/3/4 章，是刻意的
 *
 * ```
 * 第 1 章 酒肆传闻   —— 只能靠"跟王掌柜说过话"（传闻的源头；不给 Hook 入口）
 * 第 2 章 有人指路   ← hook_limubai_waits   （知道那位青衣客在等人）
 * 第 3 章 山林痕迹   ← hook_blackwind_fort  （知道黑风寨盘踞青云山外）
 * 第 4 章 商队遇袭   ← hook_supply_line     （知道补给线已经被人发现）
 * 第 5 章 得功法     —— 只能靠 `p.arts` 非空（**"知道世间有修行之法"顶替不了"真的得到功法"**）
 * 第 6 章 炼气       —— 只能靠"有功法 + realm ≥ 1"
 * ```
 *
 * ⇒ 一条 Hook 最多打开**前三章里的某一章**中的一章，而**"得功法 → 炼气"那两级
 * 永远只能靠真实状态**。这就是"受限"在结构上的落法（也顺带满足了
 * "不允许 Hook 任意指定进入第几章"）。
 *
 * ⚠️ 表里**只有 id**：Hook 本身（依赖事实 / 里程碑）在 `MAINLINE_HOOKS` 里，只有一份。
 */
export const STAGE_HOOKS: Readonly<Record<number, readonly string[]>> = {
  2: ['hook_limubai_waits'],
  3: ['hook_blackwind_fort'],
  4: ['hook_supply_line']
};

/** 允许被 Hook 打开的最高章节（**上界写死**：Hook 越不过第 5 章"得功法"） */
export const MAX_HOOK_REACHABLE_STAGE = 4;

/**
 * ★ **追加给 `questline.reached()` 的那条判据**（`questline.ts` 里**只**调这一个函数）。
 *
 * 语义：该章的**任一**合法 Hook 被满足 ⇒ 这一章算达成。
 * 没有绑定的章（1 / 5 / 6）恒 `false` —— 于是"旧判据原样生效"是默认行为，
 * 而不是要靠读代码确认的事。
 */
export function stageReachedByHook(player: Player, stage: number): boolean {
  const ids = STAGE_HOOKS[stage];
  if (!Array.isArray(ids) || ids.length === 0) return false;
  for (const id of ids) {
    const hook = mainlineHookOf(id);
    if (!hook) continue;
    if (playerKnowsFact(player, hook.requires.factId, hook.requires.minConfidence)) return true;
  }
  return false;
}

/** 这名玩家当前满足的全部 Hook（按 hookId 稳定排序；诊断 / 测试 / Bridge 判定用） */
export function satisfiedHooksOf(player: Player): MainlineHook[] {
  const out = MAINLINE_HOOKS.filter((h) =>
    playerKnowsFact(player, h.requires.factId, h.requires.minConfidence));
  return out.slice().sort((a, b) => (a.hookId < b.hookId ? -1 : a.hookId > b.hookId ? 1 : 0));
}

/** 这条 Hook 允许被动态 Quest 演化成 Bridge 吗（架构 §21.5） */
export function isBridgeableHook(hookId: string): boolean {
  return mainlineHookOf(hookId)?.bridgeable === true;
}

/**
 * ★ **Bridge 候选的唯一实现**（T-068 用）：从 Quest 声明的 Hook 里挑出**要判定的那一条**。
 *
 * ```
 * ① 只认 Canon 里登记过的 Hook（未登记 ⇒ 不算候选 —— "AI 发明 chapter_999" 死在这里）
 * ② 按 hookId 升序取第一条（**确定性**：与声明顺序无关，也与"哪条先满足"无关）
 * ```
 *
 * ⚠️ 它**不筛 `bridgeable`**：登记过但 `bridgeable=false` 的 Hook 要交给调用方
 * **明确拒绝**（`hook_not_bridgeable`），而不是在这里被静默跳过 ——
 * 那样"Canon 说这条 Hook 不该由随机任务演化而来"就变成了一个没人看见的结果。
 *
 * ⚠️ 它**不看玩家是否已经知道** —— "已经知道"由调用方判成 **no-op**（幂等），
 * 而不是"换一条 Hook 再试"。若在这里跳过已满足的，同一条任务重复完成时会去写
 * **另一条** Hook，主线就会被重复推进（那是幂等反例）。
 */
export function selectBridgeHook(declaredHookIds: readonly string[]): MainlineHook | null {
  if (!Array.isArray(declaredHookIds) || declaredHookIds.length === 0) return null;
  const ids = [...new Set(declaredHookIds)].slice().sort();
  for (const id of ids) {
    const hook = mainlineHookOf(id);
    if (hook) return hook;
  }
  return null;
}

/* ============================================================================
 * 五、自洽检查（纯函数；与 `canonSelfCheck` 同一条"骨架要能自证"的纪律）
 * ========================================================================== */

/**
 * 这份 Hook 层自洽吗（空数组 = 自洽）。
 *
 * 检查四件事：
 *   ① Hook 闭集与 Canon 的 `HOOK_IDS` **完全一致**（两个方向都查）；
 *   ② `STAGE_HOOKS` 引用的 hookId 都真实存在；
 *   ③ **每个 Hook 至多绑定一个章节**（不许一条 Hook 同时打开两章）；
 *   ④ 绑定的章节都 ≤ `MAX_HOOK_REACHABLE_STAGE`（第 5/6 章不许被 Hook 顶替）。
 */
export function mainlineSelfCheck(): string[] {
  const bad: string[] = [];
  for (const id of HOOK_IDS) {
    if (!isMainlineHookId(id)) bad.push('Canon 有这条 Hook，Hook 层却没有: ' + id);
  }
  for (const id of MAINLINE_HOOK_IDS) {
    if (!HOOK_IDS.includes(id)) bad.push('Hook 层多出一条未被 Canon 承认的 Hook: ' + id);
  }
  const bound = new Map<string, number[]>();
  for (const [stageStr, ids] of Object.entries(STAGE_HOOKS)) {
    const stage = Number(stageStr);
    if (!Number.isInteger(stage) || stage < 1 || stage > MAX_HOOK_REACHABLE_STAGE) {
      bad.push('STAGE_HOOKS 绑定了越界章节: ' + stageStr);
    }
    for (const id of ids) {
      if (!isMainlineHookId(id)) bad.push('STAGE_HOOKS 引用了不存在的 Hook: ' + id);
      const arr = bound.get(id) ?? [];
      arr.push(stage);
      bound.set(id, arr);
    }
  }
  for (const [id, stages] of bound) {
    if (stages.length > 1) bad.push('同一条 Hook 绑定了多个章节: ' + id + ' -> ' + stages.join(','));
  }
  return bad;
}
