/**
 * ★ **SOC · Social Event Orchestrator（社会事件编排层）—— 规则**（对白在 `game/`）。
 *
 * 依据：用户 2026-09-30 口径（本轮 TASK）· `TASKS.yaml` 的 **T-154 ~ T-158** ·
 * 决策见 `DECISIONS.md` **D-183**（复杂度审计与收口见 **D-184**）。
 *
 * ============================================================================
 * 一、它回答的唯一问题
 * ============================================================================
 *
 * > **「此刻，某地的两个 NPC 是不是正因为一件真实发生的事在互动？」**
 *
 * 玩家进门时，看到的不是"两个人在等玩家点"，而是**已经在进行**的一场对话。
 *
 * ```
 * 世界事件（跨档 / 事件实例 / 传播命中 —— 全部已有）
 *   → detectSocialScenes()   纯读，产出 drafts（**零 LLM**）
 *   → applySocialScenes()    唯一写入口：只写 world.socialScenes（+ 受影响者的 Knowledge）
 *   → game/social-scene-*    玩家**真正看见**时才生成 2~4 句对白（唯一 LLM 调用点）
 *   → sceneQuestOpportunities()  场景 ⇒ 机会（复用 T-058 队列）
 *   → 既有 quest-runner / quest-proposal（AI 只能提案，落地仍走 applyQuestProposal）
 * ```
 *
 * ============================================================================
 * 二、四条不许让步的边界
 * ============================================================================
 *
 * 1. **不新增表**：落 `world_meta` 的 `social_scenes` 键（零 DDL，同 `incident:<kind>`）。
 * 2. **规则层零 LLM**：本文件连 `ai.ts` / `ai-gateway` 都不 import（有源码守卫）。
 * 3. **不看玩家**：场景产生与过期只由世界状态与事件决定（D-033 决策二）。
 *    玩家只决定"值不值得生成对白"（那是 `game/` 层的事）。
 * 4. **不建第二套系统**：知识走 `learnKnowledge`（唯一写入口）、机会走
 *    `applyQuestOpportunities`（唯一接纳口）、行当走 `socialProfileOf`、位置走
 *    `npcDefsAt` —— 一个平行实现都没有。
 *
 * ============================================================================
 * 三、四类触发（**只有这四类**，用户明令不许扩展）
 * ============================================================================
 *
 * | trigger | 结构化来源 | 话题 | 谁被卷进来 |
 * |---|---|---|---|
 * | `SHORTAGE` | 跨档：`bandit_supply:shortage` / `zhen_food_pressure:high` | `supply` | 坐商 / 手艺人 / 赶路的 / 干力气活的 |
 * | `DANGER` | 跨档：`route_safety:unsafe` / `bandit_men:thin` / `bandit_power:weak` / `bandit_morale:low`；或**事件实例进行中** | `danger` | 猎户 / 赶路的 / 干力气活的 / 当差的 / 坐商 |
 * | `RUMOR` | **T-055 传播命中**（他刚听说了什么） | `rumor` | 同地点的两位（不限行当） |
 * | `CONFLICT` | 短缺 / 危险档下，**买卖双方同处一地**（`CONFLICT_ROLE_PAIR`） | `price` | 坐商 × 手艺人 |
 *
 * ⚠️ 曾经想过的"随机抽两人聊天"**明确不做**：每一条场景都必须指回一个真实的结构化变化
 * （`sourceEventId` 是真实事件 id —— 指不回去就不发）。
 *
 * ============================================================================
 * 四、Token 纪律（用户口径的落点）
 * ============================================================================
 *
 * ```
 * 世界演化 → 只创建**结构化**场景（0 token）
 * 无人看见 → 自然过期（0 token）
 * 玩家与场景同处一地并执行了动作 → 才允许生成 2~4 句短对白（至多一次/场景）
 * 第二个玩家进门 → 回放已生成的台词（0 token）
 * ```
 *
 * 本文件一行 LLM 代码都没有 —— 它连"要不要调 AI"都不知道。
 */
import type {
  FactRef, KnowledgeOriginSource, NpcKnowledgeView, Player, SocialScene, SocialSceneTopic,
  SocialSceneTrigger, WorldState
} from './types.ts';
import { npcDefOf, npcDefsAt } from './npc-registry.ts';
import { socialGoalOwnsNpc } from './living-world/social-reservation.ts';
/* ★ T-193：NPC 作息（睡下的人不上戏） */
import { isAsleep } from './npc-schedule.ts';
import { socialProfileOf } from './social.ts';
import { knowledgeOf, learnKnowledge } from './facts.ts';
import { activeIncident } from './incident.ts';
import { LOCATIONS } from './world-data.ts';
import { BASE_MAP_PLACEMENTS } from './data/map-groups.ts';
import { INCIDENTS } from './data/incidents.ts';
import { sectAtLocation } from './data/sects.ts';
import { markMetaChanged } from './persistence-change.ts';
/* ★ T-187：交情的唯一写入口（结构化 CONFLICT ⇒ 这两位彼此更不信一点） */
import { TIE_TRUST_PER_CONFLICT, recordTie } from './npc-ties.ts';
import {
  CONFLICT_ROLE_PAIR, SCENE_ROLES, SCENE_SCRIPTS, TOPIC_OF_TRIGGER,
  fillSceneLine, sceneMatchedBy, type SceneScriptDef
} from './data/social-scene.ts';
import type { CommittedBatch, OpportunityChangeSet } from './quest-opportunity.ts';
import type { QuestOpportunity } from './types.ts';
import { opportunityKeyOf } from './quest-opportunity.ts';

/* ============================================================================
 * 一、常量（**只写在这里一处**）
 * ========================================================================== */

/** 场景的寿命（世界刻）= 2 个世界日。没人看见就自然过期 —— 0 token。 */
export const SOCIAL_SCENE_TTL_TICKS = 24;

/** 同一个 `trigger|sourceEventId|loc` 的冷却（世界刻）—— 场景过期后不会立刻原地复活 */
export const SOCIAL_SCENE_COOLDOWN_TICKS = 12;

/** 同时存在的场景上界（满额 ⇒ 确定性拒绝新场景，不驱逐现存项） */
export const MAX_SOCIAL_SCENES = 8;

/** 一个场景最多几位在场者（v1 固定两位：能对得上话的最小规模） */
export const MAX_SCENE_ACTORS = 2;

/** 不进场景的最高分层（tier3 是脚本人物：李慕白 / 长老，**不参与**任何即兴互动） */
export const SCENE_ACTOR_MAX_TIER = 2;

/** `factText` 的角色上限（来源事件原文的截断） */
export const SCENE_FACT_MAX_CHARS = 160;

/**
 * ★ T-168：**琐事不成传闻** —— 来源是 NPC 本职白描（`npc_routine`）且重要度低于此值的知识，不开 RUMOR 场景。
 *
 * 2026-10-01 真人试玩：「货郎蹲在路边，把担子里的针线重新码了一遍」被两个人凑在一处当成
 * 「你听说没有？」来说，还追问「谁传出来的？」。本职白描是 `sys` 档（0.30 + 目击 0.10 = 0.40），
 * 门槛取 0.5 ⇒ 它们一律够不着；被点名 / 死人 / 重头戏这类更重的事照旧能成戏。
 * ⚠️ 只管**开不开戏**：知识照常写、照常传播（传闻系统本身不动）。
 */
export const RUMOR_ROUTINE_MIN_IMPORTANCE = 0.5;

/** 场景 ⇒ 机会的重要度（规则表赋值；**不来自文本或 AI**） */
export const IMPORTANCE_SCENE = 0.8;

/** 跨档 → 触发类别的映射（**唯一口径**；不解析事件文案） */
const THRESHOLD_TRIGGERS: Readonly<Record<string, SocialSceneTrigger | undefined>> = {
  'bandit_supply:shortage': 'SHORTAGE',
  'zhen_food_pressure:high': 'SHORTAGE',
  'route_safety:unsafe': 'DANGER',
  'bandit_men:thin': 'DANGER',
  'bandit_power:weak': 'DANGER',
  'bandit_morale:low': 'DANGER'
};

/**
 * 冷却 / 去重账（**内存、按世界隔离、有界**）。
 *
 * 与 `npc-react` 的冷却账 / M8 的会话同一取舍：零 schema、零存档字节，
 * **重启后重置**（代价如实登记：重启后同一条危机可能再长出一个场景）。
 */
const SCENE_LEDGER = new WeakMap<WorldState, Map<string, number>>();
const MAX_LEDGER = 256;

function ledgerOf(w: WorldState): Map<string, number> {
  let m = SCENE_LEDGER.get(w);
  if (!m) { m = new Map(); SCENE_LEDGER.set(w, m); }
  return m;
}

/**
 * ★ **"谁已经看过这一场"的账**（表达层；内存、按世界隔离、**不进存档**）。
 *
 * 为什么需要它：对白是**一次生成、多人回放**的 ——
 *   · 第一个进门的玩家触发一次生成；
 *   · 之后进门的玩家应当**看得到**（前端进门时把展示游标对到最新 pid，历史项不会自动补发）；
 *   · 但**已经看过**的人再做一次动作，不该把同一段戏又演一遍。
 * 三条判据里只有第三条能靠"缓存里有没有"回答，所以这本账是必需的。
 *
 * 与 `SCENE_LEDGER` 同一取舍：零 schema、零存档字节；重启后重置（代价如实登记：
 * 重启后同一位玩家可能再看一遍同一场戏 —— 那不是世界事实的错，只是屏幕上的重复）。
 */
const SCENE_HEARD = new WeakMap<WorldState, Map<string, Set<string>>>();

function heardOf(world: WorldState): Map<string, Set<string>> {
  let m = SCENE_HEARD.get(world);
  if (!m) { m = new Map(); SCENE_HEARD.set(world, m); }
  return m;
}

/** 这位玩家已经听过这一场了吗 */
export function hasHeardScene(world: WorldState, sceneId: string, playerId: string): boolean {
  return heardOf(world).get(sceneId)?.has(playerId) === true;
}

/** 记下"这位玩家听过这一场"（唯一写入口；超出上界按最久未动淘汰） */
export function markSceneHeard(world: WorldState, sceneId: string, playerId: string): void {
  if (!sceneId || !playerId) return;
  const m = heardOf(world);
  const set = m.get(sceneId) ?? new Set<string>();
  set.add(playerId);
  m.delete(sceneId);
  m.set(sceneId, set);                       /* 触碰即挪到最后（按最久未动淘汰） */
  while (m.size > MAX_LEDGER) {
    const oldest = m.keys().next();
    if (oldest.done) break;
    m.delete(oldest.value);
  }
}

/** 诊断 / 测试用：清掉某个世界的冷却账与"谁看过"的账 */
export function clearSceneLedgerForTest(w: WorldState): void {
  SCENE_LEDGER.delete(w);
  SCENE_HEARD.delete(w);
}

function tickOf(world: WorldState): number {
  const t = world.tick;
  return typeof t === 'number' && Number.isFinite(t) && t >= 0 ? Math.trunc(t) : 0;
}

/* ============================================================================
 * 二之二、★ 两个「唯一实现」的微谓词（D-184 收口：此前各出现两份）
 * ========================================================================== */

/**
 * ★ **场景身份键**（`trigger#sourceEventId#loc`）—— **唯一实现**。
 *
 * 它同时是三件事的身份：draft 的 `id` 前缀（detect）、批内去重（detect 的 `seen`）、
 * 冷却账本的键（apply 的 `SCENE_LEDGER`）。曾经 detect 与 apply 各拼一遍 ——
 * 一处改了另一处没跟，冷却就会**静默失配**（这是本轮复杂度审计抓到的第一处真重复）。
 */
function sceneKeyOf(trigger: SocialSceneTrigger, sourceEventId: number, loc: string): string {
  return trigger + '#' + sourceEventId + '#' + loc;
}

/**
 * ★ **一条场景此刻是否「活着」**（active 且未到期）—— **唯一实现**。
 *
 * 读视图（`socialScenesOf`）与存档载入（`parseSceneColumn`）曾经各写一遍同一谓词 ——
 * 这是审计抓到的第二处真重复。
 * ⚠️ `pruneSocialScenes` **刻意不用它**：清理问的是"到没到删的刻"（只看 `expiresAt`），
 * 不看 `status` —— 两个问题不一样，不硬合成一个。
 */
function isLiveScene(s: SocialScene, now: number): boolean {
  return s.status === 'active' && s.expiresAt > now;
}

/** 拒绝原因闭集（**只用于 debug / 测试**；不进玩家文本、不进存档、不影响任何判定） */
export const SCENE_SKIP_REASONS = [
  'NO_SOURCE_EVENT',      /* 信号指不回可读的事实原文（拿不到事件 / 读不出他的说法）⇒ 指不回去就不发 */
  'ACTORS_NOT_COLOCATED', /* 任何相关地点都凑不出两位够格的在场者 */
  'DUPLICATE_SCENE',      /* 同一条场景已经存在（批内 / 队列里同 id） */
  'SCENE_LOC_BUSY',       /* 这个地点已经有一场戏（一地同时至多一场） */
  'COOLDOWN',             /* 同键在冷却期内被接纳过 */
  'SCENE_CAP',            /* 全局上界已满（不驱逐现存项） */
  'ROUTINE_NOT_NEWS'      /* ★ T-168：来源是 NPC 本职白描这类琐事（不值得凑在一处说） */
] as const;
export type SceneSkipReason = (typeof SCENE_SKIP_REASONS)[number];

/** 长度上限：按 **code point** 截断（不劈开代理对）—— 与 `dialogue-context.truncateText` 同一口径 */
function clip(s: string, max: number): string {
  const pts = Array.from(typeof s === 'string' ? s : '');
  if (pts.length <= max) return pts.join('');
  return pts.slice(0, Math.max(0, max - 1)).join('') + '…';
}

/* ============================================================================
 * 二、读（只读视图）
 * ========================================================================== */

/** 当前**未过期**的场景（`createdAt↑ → id↑` 稳定排序；与写入顺序无关） */
export function socialScenesOf(world: WorldState, nowTick = tickOf(world)): readonly SocialScene[] {
  const list = world.socialScenes;
  if (!Array.isArray(list) || !list.length) return [];
  return [...list]
    .filter((s) => isLiveScene(s, nowTick))
    .sort((a, b) => (a.createdAt - b.createdAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** 这个地点此刻正在进行的社会场景（没有 ⇒ `null`；同一地点至多一个） */
export function activeSceneAt(world: WorldState, loc: string, nowTick = tickOf(world)): SocialScene | null {
  for (const s of socialScenesOf(world, nowTick)) if (s.loc === loc) return s;
  return null;
}

/** 按 id 取场景（**含已过期**的——发布侧要用它做"实例还成立吗"的判定） */
export function sceneById(world: WorldState, id: string): SocialScene | null {
  const list = world.socialScenes;
  if (!Array.isArray(list)) return null;
  return list.find((s) => s.id === id) ?? null;
}

/* ============================================================================
 * 三、检测（**纯读** —— 只读 world / batch / changes，返回 drafts）
 * ========================================================================== */

/** 一条"应该开一场社会场景"的信号（结构化，指得回真实事件） */
export interface SceneSignal {
  trigger: SocialSceneTrigger;
  /** 首选地点（缺省 = 让 `pickSceneLoc` 自己找） */
  loc?: string;
  /** **真实**事件 id（指不回去就不发） */
  sourceEventId: number;
  /** 他们正在说的那件事（来源事件的规则原文，截断） */
  factText: string;
  /**
   * ★ **受影响者怎么会知道**：来源事件的 `knowledgeSource`（批内字段）。
   *
   * 缺省 = `undefined` ⇒ **不写知识**（例如 RUMOR：他已经知道了，传播命中就是"他刚听说"）。
   * 它不是新机制：`learnKnowledge` 本来就要 origin，这里只是把源头如实带过去
   * （与 `propagation` 原样携带 origin 是同一条纪律）。
   */
  origin?: KnowledgeOriginSource;
}

/** 一条待建立的场景（`SocialScene` + 建它时要用的 origin；origin **不落库**） */
export interface SocialSceneDraft extends SocialScene {
  origin?: KnowledgeOriginSource;
}

/** 本批事件的 id → `{ text, origin }` 索引（只看**权威**事件；展示事件不参与） */
function batchIndex(batch: CommittedBatch): Map<number, { text: string; origin?: KnowledgeOriginSource }> {
  const m = new Map<number, { text: string; origin?: KnowledgeOriginSource }>();
  for (let i = 0; i < batch.events.length; i++) {
    const e = batch.events[i]!;
    const id = batch.ids[i];
    if (typeof id !== 'number' || !Number.isInteger(id) || id <= 0) continue;
    if (e.presentation === true) continue;
    const item: { text: string; origin?: KnowledgeOriginSource } = { text: typeof e.text === 'string' ? e.text : '' };
    if (e.knowledgeSource !== undefined) item.origin = e.knowledgeSource;
    m.set(id, item);
  }
  return m;
}

/**
 * ★ **检测的唯一实现**（纯函数：不写世界、不掷骰、不产事件）。
 *
 * 三类信号按**确定性顺序**处理（跨档 → 事件实例 → 传播命中），每类内部再按
 * `eventId↑ / key↑` 排 —— 于是"给定同一组变化，drafts 的顺序"也是确定的。
 *
 * @param why 可选的**拒绝原因收集器**（debug / 测试专用；生产不传 ⇒ 零开销）。
 *   与 `facts.ts` 的 `KnowledgeParseOptions.rejected` 同一手法：往调用方的数组里
 *   append `SCENE_SKIP_REASONS` 闭集里的值。**不影响任何判定结果**。
 */
export function detectSocialScenes(
  world: WorldState,
  batch: CommittedBatch,
  changes: OpportunityChangeSet,
  why?: string[]
): SocialSceneDraft[] {
  const now = tickOf(world);
  const index = batchIndex(batch);
  const signals: SceneSignal[] = [];

  /* ---- ① 世界变量跨档（T-056 的 world.threshold 事件）---- */
  for (const t of [...changes.thresholds].sort((a, b) => (a.eventId - b.eventId) || (a.key < b.key ? -1 : 1))) {
    const trigger = THRESHOLD_TRIGGERS[t.key + ':' + t.toBand];
    if (!trigger) continue;
    const hit = index.get(t.eventId);
    if (!hit || !hit.text.trim()) {                       /* 指得回事件，才拿得到"他们说的是什么" */
      why?.push('NO_SOURCE_EVENT');
      continue;
    }
    signals.push({
      trigger,
      loc: t.location || undefined,
      sourceEventId: t.eventId,
      factText: clip(hit.text, SCENE_FACT_MAX_CHARS),
      ...(hit.origin !== undefined ? { origin: hit.origin } : {})
    });
  }

  /* ---- ② 有唯一结局的世界事件**正在进行**（T-095/T-096 的持续信号）---- */
  for (const kind of Object.keys(INCIDENTS).sort()) {
    const rec = activeIncident(world, kind as keyof typeof INCIDENTS);
    /* 没有进行中的事件 = **无信号**（世界的常态）—— 不算拒绝，不记 why（与 ① 的"档位与场景无关"同一条口径） */
    if (!rec) continue;
    if (rec.startEventId === undefined) {                 /* 有实例却指不回事件（落库回填前的瞬态）⇒ 真拒绝 */
      why?.push('NO_SOURCE_EVENT');
      continue;
    }
    const def = INCIDENTS[kind as keyof typeof INCIDENTS];
    signals.push({
      trigger: 'DANGER',
      loc: def.loc,
      sourceEventId: rec.startEventId,
      /* 原文由**同一条规则**重放（`startText(seq)` 是纯函数）—— 不是另编一句 */
      factText: clip(def.startText(rec.seq), SCENE_FACT_MAX_CHARS),
      origin: 'world_incident'
    });
  }

  /* ---- ③ T-055 传播命中：他刚听说了什么（二手消息 ⇒ RUMOR）---- */
  for (const h of [...changes.knowledge].sort((a, b) => (a.sourceEventId - b.sourceEventId)
    || (a.receiverNpcId < b.receiverNpcId ? -1 : a.receiverNpcId > b.receiverNpcId ? 1 : 0))) {
    if (!Number.isInteger(h.sourceEventId) || h.sourceEventId <= 0) continue;
    const known = knownOfRef(world, h.receiverNpcId, h.ref);
    const perceived = known?.perceived.trim() ?? '';
    if (!perceived) {                                     /* 说不出"他听到的是什么" ⇒ 不发 */
      why?.push('NO_SOURCE_EVENT');
      continue;
    }
    if (known!.origin?.source === 'npc_routine' && known!.importance < RUMOR_ROUTINE_MIN_IMPORTANCE) {
      why?.push('ROUTINE_NOT_NEWS');                      /* ★ T-168：琐事不成传闻 */
      continue;
    }
    signals.push({
      trigger: 'RUMOR',
      loc: h.loc,
      sourceEventId: h.sourceEventId,
      factText: clip(perceived, SCENE_FACT_MAX_CHARS)
      /* 他**已经**知道了（传播刚写进他的知识）⇒ 不重复写 */
    });
  }

  /* ---- 信号 → 场景（逐条挑选地点与在场者；同键去重）---- */
  const drafts: SocialSceneDraft[] = [];
  const seen = new Set<string>();
  for (const sig of signals) {
    const pick = pickSceneSpot(world, sig.trigger, sig.loc);
    if (!pick) {
      why?.push('ACTORS_NOT_COLOCATED');
      continue;
    }
    const trigger = refineConflict(world, sig.trigger, pick.loc, pick.actors);
    const key = sceneKeyOf(trigger, sig.sourceEventId, pick.loc);
    if (seen.has(key)) {
      why?.push('DUPLICATE_SCENE');
      continue;
    }
    seen.add(key);
    drafts.push({
      id: key + '#' + now,
      trigger,
      topic: TOPIC_OF_TRIGGER[trigger],
      loc: pick.loc,
      sourceEventId: sig.sourceEventId,
      factText: sig.factText,
      actors: pick.actors,
      createdAt: now,
      expiresAt: now + SOCIAL_SCENE_TTL_TICKS,
      status: 'active',
      ...(sig.origin !== undefined ? { origin: sig.origin } : {})
    });
  }

  /* 全序（确定）：事件 id ↑ → trigger ↑ → 地点 ↑ */
  drafts.sort((a, b) => (a.sourceEventId - b.sourceEventId)
    || (a.trigger < b.trigger ? -1 : a.trigger > b.trigger ? 1 : 0)
    || (a.loc < b.loc ? -1 : a.loc > b.loc ? 1 : 0));
  return drafts;
}

/** 某个 NPC 对某个 `FactRef` 的那条知识（唯一读口 `knowledgeOf`；没有 / 说法为空 ⇒ `null`） */
function knownOfRef(world: WorldState, npcId: string, ref: FactRef): NpcKnowledgeView | null {
  for (const k of knowledgeOf(world, npcId)) {
    if (k.ref.kind === ref.kind && k.ref.id === ref.id && k.perceived.trim()) return k;
  }
  return null;
}

/**
 * 这一组在场者的行当里，**买卖双方是否同时在场** ⇒ 把短缺 / 危险档的对话**升级为冲突**。
 *
 * 这是「利益冲突」的结构化判据（不建 NPC↔NPC 关系）：同一场短缺里，卖的人想抬价、
 * 买的人嫌贵 —— 而这恰好就是 `CONFLICT_ROLE_PAIR` 那两个行当。
 */
function refineConflict(world: WorldState, trigger: SocialSceneTrigger, loc: string, actors: readonly string[]): SocialSceneTrigger {
  if (trigger !== 'SHORTAGE' && trigger !== 'DANGER') return trigger;
  const roles = new Set<string>(actors.map((id) => String(socialProfileOf(world, id).role)));
  return CONFLICT_ROLE_PAIR.every((r) => roles.has(r)) ? 'CONFLICT' : trigger;
}

/**
 * **在哪儿开这场戏、谁来演**（纯读，确定性）。
 *
 * 挑选顺序（写死；每一步都可解释）：
 * ```
 * ① 首选地点（信号自己的地点，如果有）→ 不行就扫描：公共地点先、宗门内部地点后，各自优先事发区域，区域内按 location id **升序**
 * ② 地点里的候选：`departed !== true` · `tier ≤ 2` · 行当属于 `SCENE_ROLES[trigger]`
 * ③ 候选人 ≥ 2 ⇒ 取 id 最小的两位
 * ④ 候选人 == 1 ⇒ 再找一位**在场的旁人**（任何行当，同一条 tier / 在世判据）当对手
 * ⑤ 候选人 == 0 / 找不到旁人 ⇒ 这个地点不行，换下一个
 * ```
 *
 * ⚠️ 「受影响的人」与「他旁边的人」是**两种角色**：前者由行当判（他靠这条路过活），
 * 后者只要求"他在场"。所以"两个不相关的人"这件事在结构上写不出来：
 * 场景里**至少有一位**是被那件事真实影响的人。
 */
export function pickSceneSpot(
  world: WorldState,
  trigger: SocialSceneTrigger,
  preferredLoc?: string
): { loc: string; actors: string[] } | null {
  const locs: string[] = [];
  if (preferredLoc && preferredLoc !== '') locs.push(preferredLoc);
  /* 回落扫描：**公共地点先扫、宗门内部（职责）地点最后才轮到**，各自优先事发区域，区域内仍按 id 升序。
     否则"id 升序"会让名字排得靠前的宗门（如 aiq_ / cangling_ 排在 jiushi 之前）把镇上的买卖戏
     抢到自己的演武场去——结果取决于宗门叫什么名字（EXP-SECT 金丝雀实验发现；
     青云的 sect_* 恰好排在 jiushi 之后，所以以前没人发现）。 */
  // New remote regions must not take a local incident merely because their ids sort first.
  // Missing placement keeps the original deterministic ordering; no NPC/sect id whitelist.
  const sourceZone = BASE_MAP_PLACEMENTS.find(p => p.locationId === preferredLoc)?.zone;
  const local = new Set(BASE_MAP_PLACEMENTS.filter(p => sourceZone && p.zone === sourceZone).map(p => p.locationId));
  const rest = sceneLocations(world).filter((loc) => !locs.includes(loc));
  rest.sort((a, b) => Number(local.has(b)) - Number(local.has(a)) || (a < b ? -1 : a > b ? 1 : 0));
  for (const loc of rest) if (!sectAtLocation(loc)) locs.push(loc);
  for (const loc of rest) if (sectAtLocation(loc)) locs.push(loc);

  for (const loc of locs) {
    const eligible = eligibleActors(world, trigger, loc);
    if (eligible.length >= MAX_SCENE_ACTORS) return { loc, actors: eligible.slice(0, MAX_SCENE_ACTORS) };
    if (eligible.length === 1) {
      const mate = companionAt(world, loc, eligible[0]!);
      if (mate) return { loc, actors: [eligible[0]!, mate].sort((a, b) => (a < b ? -1 : 1)) };
    }
  }
  return null;
}

/** 可能开戏的地点（**升序** —— 与 `Object.keys` 的插入顺序无关） */
function sceneLocations(world: WorldState): string[] {
  const locs = new Set<string>();
  for (const id of Object.keys(world.npc)) {
    const loc = world.npc[id]?.loc;
    if (typeof loc === 'string' && loc) locs.add(loc);
  }
  return [...locs].sort();
}

/** 这一地点里**会被这件事卷进来**的人（行当判据；id 升序） */
export function eligibleActors(world: WorldState, trigger: SocialSceneTrigger, loc: string): string[] {
  const roles = SCENE_ROLES[trigger];
  const out: string[] = [];
  for (const def of npcDefsAt(world, loc)) {
    if (sceneActorOk(world, def.id) && roles.includes(socialProfileOf(world, def.id).role)) out.push(def.id);
  }
  return out.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** 在场的旁人（任何行当；同一条"在世 / 分层"判据） */
function companionAt(world: WorldState, loc: string, exceptId: string): string | null {
  for (const def of npcDefsAt(world, loc)) {
    if (def.id === exceptId) continue;
    if (sceneActorOk(world, def.id)) return def.id;
  }
  return null;
}

/** 这个人能不能出场：在世 · 分层 ≤ `SCENE_ACTOR_MAX_TIER` */
function sceneActorOk(world: WorldState, npcId: string): boolean {
  if(socialGoalOwnsNpc(world,npcId))return false;
  const def = npcDefOf(world, npcId);
  if (!def) return false;
  if (def.tier > SCENE_ACTOR_MAX_TIER) return false;
  if (isAsleep(world, npcId)) return false;        /* ★ T-193：睡下的人不上戏 */
  return world.npc[npcId]?.departed !== true;
}

/* ============================================================================
 * 四、接纳（**唯一写入口**）
 * ========================================================================== */

export interface SocialSceneApplyResult {
  /** 本次真正建立的场景（已含 id / 时间戳） */
  created: SocialScene[];
  /** 被到期清理掉的条数 */
  pruned: number;
  /** 因为上界被拒的条数（诊断用） */
  rejected: number;
  /**
   * ★ 每一条被拒的 draft 的**拒绝原因**（闭集 `SCENE_SKIP_REASONS`；debug / 测试专用）。
   *
   * 与 quest-runner 的 `skipped: QuestPublicationSkip[]` 同一手法：只记账、不影响判定。
   * 生产侧（runtime）不读它 —— 它存在的意义是"为什么这场戏没建起来"可回答。
   */
  reasons: string[];
}

/**
 * **到期清理**（`now >= expiresAt` 即失效，含该刻）。
 *
 * 与 `pruneQuestOpportunities` / `pruneExpiredKnowledge` 同一条口径：**到期即忘**。
 * 清空 ⇒ **删掉字段**（不留空数组）—— 与 `questOpportunities` 的惰性纪律一致。
 */
export function pruneSocialScenes(world: WorldState, nowTick: number): number {
  const now = Number.isFinite(nowTick) ? Math.trunc(nowTick) : 0;
  const list = world.socialScenes;
  if (!Array.isArray(list)) return 0;
  /*
   * 丢掉**到期**的场景（`now >= expiresAt`）—— 没人看见就自然过期（0 token）。
   *
   * ⚠️ **刻意不因为"人散了"就抹掉它**（这条是实测后定下来的）：
   *   · 场景记的是"**刚才发生过**的那场互动"，不是"此刻两个人的实时位置"；
   *   · 玩家进门那一刻，戏里的两位可能正好走了一位 —— 若按位置清掉，
   *     "看得见的那两句"与"他接着问时还能不能引那句话"就会自相矛盾
   *     （实测：玩家刚看见两人争论，下一句问过去 NPC 已经不认那件事了）。
   *   · 生命周期的上界仍在：`SOCIAL_SCENE_TTL_TICKS`（2 个世界日）到期即消失。
   * 于是"人到哪儿去了"由 `npc-move` 的世界事实负责，本模块只负责"这场戏存在过多久"。
   */
  const kept = list.filter((s) => s.expiresAt > now);
  const pruned = list.length - kept.length;
  if (kept.length) world.socialScenes = kept;
  else delete world.socialScenes;
  return pruned;
}

/**
 * ★★ **接纳的唯一实现** —— 去重 / 冷却 / 上界 / 到期清理，全在这一处。
 *
 * 它写**两样东西**（都在本函数的注释里写死，别的什么都不碰）：
 *   ① `world.socialScenes`（场景本身）；
 *   ② 新场景里**受影响者**的 Knowledge —— 经 `learnKnowledge`（唯一写入口），
 *      出处 `heard` + 来源事件的 `knowledgeSource`，`sourceEventId` 指回真实事件。
 *      ⇒ 这条就是"**NPC 确实知道相关事实**"（SOC-05 的一项校验）在数据上的落点：
 *      他不知道的事，`validateQuestProposal` 的 `issuer_knows_required` 会当场拒。
 */
export function applySocialScenes(
  world: WorldState,
  drafts: readonly SocialSceneDraft[],
  nowTick: number
): SocialSceneApplyResult {
  const now = Number.isFinite(nowTick) ? Math.trunc(nowTick) : 0;
  const pruned = pruneSocialScenes(world, now);
  const res: SocialSceneApplyResult = { created: [], pruned, rejected: 0, reasons: [] };
  if (!drafts.length) return res;

  const list: SocialScene[] = Array.isArray(world.socialScenes) ? world.socialScenes : [];
  const ledger = ledgerOf(world);
  let changed = pruned > 0;

  for (const d of drafts) {
    /* ① 同一场景已在队列里（同一个 id）⇒ 不重复 */
    if (list.some((s) => s.id === d.id)) { res.reasons.push('DUPLICATE_SCENE'); continue; }
    /* ② 同一地点**已经有**一场戏 ⇒ 不叠第二场（一个地点同时只有一场） */
    if (list.some((s) => s.loc === d.loc && s.expiresAt > now)) { res.reasons.push('SCENE_LOC_BUSY'); continue; }
    /* ③ 冷却（同键在 `SOCIAL_SCENE_COOLDOWN_TICKS` 内被接纳过）⇒ 跳过
          ★ 键 = `sceneKeyOf`（唯一实现）—— 与 detect 的 draft.id 同一条身份公式 */
    const key = sceneKeyOf(d.trigger, d.sourceEventId, d.loc);
    const last = ledger.get(key);
    if (last !== undefined && now - last < SOCIAL_SCENE_COOLDOWN_TICKS) { res.reasons.push('COOLDOWN'); continue; }
    /* ④ 上界：满额即拒（**不驱逐现存项** —— 与 T-058 同一条纪律） */
    if (list.length >= MAX_SOCIAL_SCENES) { res.rejected++; res.reasons.push('SCENE_CAP'); continue; }

    /* 落一条**干净**的场景记录（`origin` 等批内字段绝不进世界） */
    const scene: SocialScene = {
      id: d.id,
      trigger: d.trigger,
      topic: d.topic,
      loc: d.loc,
      sourceEventId: d.sourceEventId,
      factText: d.factText,
      actors: [...d.actors],
      createdAt: now,
      expiresAt: now + SOCIAL_SCENE_TTL_TICKS,
      status: 'active'
    };
    list.push(scene);
    ledger.set(key, now);
    res.created.push(scene);
    changed = true;

    /*
     * ★ T-187：**起了利益冲突**（结构化的 `CONFLICT` —— 短缺 / 危险档下买卖双方同处一地，
     * 由 `refineConflict` 判，不匹配文案）⇒ 这两位彼此更不信一点（`trust −1`）。
     *
     * 只在这里记一次：接纳本身有 **id / 同地点 / 冷却** 三重去重（上面 ①②③），
     * 所以同一场争执不会每个 tick 都扣一遍。
     */
    if (scene.trigger === 'CONFLICT') {
      const [x, y] = scene.actors;
      if (x && y) recordTie(world, x, y, { trust: TIE_TRUST_PER_CONFLICT }, now);
    }

    /* ⑤ 受影响者**真的知道**这件事（否则他不可能在谈它）—— 唯一知识写入口 */
    if (d.origin !== undefined) seedSceneKnowledge(world, scene, d.origin);
  }

  if (list.length) world.socialScenes = list;

  /* 账本上界（最久未动先淘汰；Map 保序 + 触碰即重插） */
  while (ledger.size > MAX_LEDGER) {
    const oldest = ledger.keys().next();
    if (oldest.done) break;
    ledger.delete(oldest.value);
  }
  if (changed) markMetaChanged(world, 'socialScenes');
  return res;
}

/**
 * 让在场者"知道"这件事（**唯一知识写入口** `learnKnowledge`）。
 *
 * 三条口径：
 *   · `sourceType: 'heard'` —— 它是"事情传到他耳朵里"，不是他亲眼所见；
 *   · `sourceRef: {kind:'event', id}` + `sourceEventId` —— 必须指回**那一条真实事件**；
 *   · `confidence 0.6` / `importance 0.6` / `ttl = 2 个世界日` —— 与 T-055 的二传同一个量级。
 */
export function seedSceneKnowledge(world: WorldState, scene: SocialScene, origin: KnowledgeOriginSource): void {
  for (const npcId of scene.actors) {
    learnKnowledge(world, npcId, {
      ref: { kind: 'event', id: scene.sourceEventId },
      perceived: scene.factText,
      confidence: 0.6,
      importance: 0.6,
      sourceType: 'heard',
      sourceRef: { kind: 'event', id: String(scene.sourceEventId) },
      sourceEventId: scene.sourceEventId,
      learnedAt: tickOf(world),
      learnedLoc: scene.loc,
      ttl: SOCIAL_SCENE_TTL_TICKS,
      origin: { source: origin },
      ...(scene.topic === 'danger' ? { topic: 'beast_threat' as const } : {})
    });
  }
}

/* ============================================================================
 * 五、场景 ⇒ 机会（**复用 T-058 的队列**，不新建信号系统）
 * ========================================================================== */

/**
 * 把新建立的场景转成 **QuestOpportunity drafts**（纯函数，调用方交给
 * `applyQuestOpportunities` 接纳 —— 去重 / 冷却 / 上界仍只有那一处）。
 *
 * 为什么 `kind` 用 `knowledge_changed`：它的语义**恰好**是"某个 NPC 知道的事变了"，
 * 而场景正是它的下游（他知道了 ⇒ 他在谈 ⇒ 他可能求你搭把手）。
 * 于是：
 *   · `pickPublisher` 会优先让**受影响的那位**当面托付（`sourceNpcId`）；
 *   · T-149 的 `issuerHasMatter` 立刻为真（"他有事在身"）—— 委托不会是无中生有。
 *
 * ⚠️ **它不产生任务**：机会只是"这里有件事"（T-058 的第一条纪律），
 * 委托仍然要玩家**当面交谈**才可能被托付，落地仍走 `applyQuestProposal`。
 */
export function sceneQuestOpportunities(created: readonly SocialScene[]): QuestOpportunity[] {
  const now = 0;                     /* `createdAt` / `expiresAt` 由接纳层按当前刻重写 */
  const out: QuestOpportunity[] = [];
  for (const s of created) {
    const issuer = s.actors[0];
    if (!issuer) continue;
    const ref: FactRef = { kind: 'event', id: s.sourceEventId };
    out.push({
      key: opportunityKeyOf('knowledge_changed', ref, s.sourceEventId, issuer),
      kind: 'knowledge_changed',
      sourceNpcId: issuer,
      location: s.loc,
      relatedFact: ref,
      relatedEventId: s.sourceEventId,
      importance: IMPORTANCE_SCENE,
      createdAt: now,
      expiresAt: now
    });
  }
  return out;
}

/* ============================================================================
 * 六、脚本（规则台词 —— AI 关着时玩家看到的就是它）
 * ========================================================================== */

export interface SceneScript {
  /** 开场那句白描（进门 / 本来就在屋里，两种说法见 `sceneScriptOf`） */
  frame: string;
  /** 正在说的 2~4 句（`speaker` 是显示名） */
  lines: Array<{ speaker: string; text: string }>;
}

function nameOf(world: WorldState, npcId: string): string {
  return npcDefOf(world, npcId)?.name ?? npcId;
}

/**
 * 这一场戏的规则脚本（**确定性**：同一场景、同一 `arrived` ⇒ 同一结果）。
 *
 * ★ T-168：`arrived` 只决定白描用哪种说法 —— 玩家**这一轮刚走进来** ⇒「你进门时…」；
 * 否则（他本来就在屋里，戏是在他眼前开场的）⇒ `frameStay`。台词与 `arrived` 无关。
 */
export function sceneScriptOf(world: WorldState, scene: SocialScene, arrived = false): SceneScript {
  const def: SceneScriptDef = SCENE_SCRIPTS[scene.trigger];
  const ids = scene.actors;
  const a = nameOf(world, ids[0] ?? '');
  const b = nameOf(world, ids[1] ?? ids[0] ?? '');
  const fact = scene.factText;
  const place = LOCATIONS[scene.loc]?.name;
  const heardAt = place ? '你在' + place + '听见两人的交谈。' : '你听见两人的交谈。';
  // 只用来源事件ID匹配现有实例，不能把交谈所在地当成事发地，也不能从AI文案猜地点。
  const incident = Object.values(INCIDENTS).find(def =>
    world.incidents?.[def.kind]?.startEventId === scene.sourceEventId);
  const sourcePlace = incident ? LOCATIONS[incident.loc]?.name : undefined;
  const provenance = sourcePlace ? '他们说起的是' + sourcePlace + '的事。' : '';
  return {
    frame: fillSceneLine(arrived ? def.frame : def.frameStay, { a, b }, fact) + '\n' + heardAt + provenance,
    lines: def.lines.map((l) => ({
      speaker: nameOf(world, ids[l.by] ?? ids[0] ?? ''),
      text: fillSceneLine(l.text, { a, b }, fact)
    }))
  };
}

/** 这一场戏里**他**说的那句（不在场 / 没有台词 ⇒ `null`） */
export function sceneSpeakerLineOf(world: WorldState, scene: SocialScene, npcId: string): string | null {
  const idx = scene.actors.indexOf(npcId);
  if (idx < 0) return null;
  const def = SCENE_SCRIPTS[scene.trigger];
  const mine = def.lines.find((l) => l.by === idx);
  if (!mine) return null;
  const a = nameOf(world, scene.actors[0] ?? '');
  const b = nameOf(world, scene.actors[1] ?? scene.actors[0] ?? '');
  return fillSceneLine(mine.text, { a, b }, scene.factText);
}

/**
 * ★ **玩家问到点子上没有** —— 他（在场者之一）用**他自己的那句话**回答。
 *
 * 判据（全部结构化 / 确定性）：
 * ```
 * ① 他必须是**此刻**（未过期）场景的在場者；
 * ② 玩家的这一句必须命中该场景的关键词（`sceneMatchedBy`）；
 * ③ 他说的话只能是他自己在这场戏里的台词（`sceneSpeakerLineOf`）；
 *    没有台词（例如他从"旁人"那一角进来）⇒ 用 `asked` 模板，仍然只引用 `{fact}`。
 * ```
 *
 * ⚠️ 它**不改任何状态**（"已说过"的账由 `talk.ts` 沿用既有 `heardTopic` 口径另行处理）——
 * 与 `topicReplyFor` 同一条分工。
 */
export function socialSceneReplyFor(
  world: WorldState,
  npcId: string,
  player: Player,
  text: string
): { line: string; sceneId: string; trigger: SocialSceneTrigger; topic: SocialSceneTopic } | null {
  const scene = activeSceneAt(world, player.loc);
  if (!scene) return null;
  if (!scene.actors.includes(npcId)) return null;
  if (!sceneMatchedBy(scene.trigger, text)) return null;

  const mine = sceneSpeakerLineOf(world, scene, npcId);
  const def = SCENE_SCRIPTS[scene.trigger];
  const line = mine ?? (def.asked
    ? fillSceneLine(def.asked, {
      a: nameOf(world, scene.actors[0] ?? ''),
      b: nameOf(world, scene.actors[1] ?? scene.actors[0] ?? '')
    }, scene.factText)
    : null);
  if (!line) return null;
  return { line, sceneId: scene.id, trigger: scene.trigger, topic: scene.topic };
}

/* ============================================================================
 * 七、首次可见（Lazy Generation 的结构化账）
 * ========================================================================== */

/**
 * 标记"这个场景**第一次被玩家真正看到**"（唯一写入口）。
 *
 * 只写一个刻数：`materializedAt`。它是"该不该生成对白"的前置账 ——
 * 没有它，`game/` 层不该发起任何一次调用。返回是否**本次才第一次**。
 */
export function markSceneMaterialized(world: WorldState, sceneId: string, tick: number): boolean {
  const list = world.socialScenes;
  if (!Array.isArray(list)) return false;
  for (const s of list) {
    if (s.id !== sceneId) continue;
    if (s.materializedAt !== undefined) return false;
    s.materializedAt = Number.isFinite(tick) ? Math.trunc(tick) : tickOf(world);
    markMetaChanged(world, 'socialScenes');
    return true;
  }
  return false;
}

/* ============================================================================
 * 八、序列化（`world_meta` 的 `social_scenes` 键；**唯一口径**）
 * ========================================================================== */

const TRIGGER_SET: ReadonlySet<string> = new Set([
  'SHORTAGE', 'DANGER', 'RUMOR', 'CONFLICT'
]);
const TOPIC_SET: ReadonlySet<string> = new Set(['supply', 'price', 'danger', 'rumor']);

function isTick(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0;
}

/**
 * 逐项校验**一条场景**（读侧最后一道闸）。
 *
 * 与 `asQuestOpportunity` / `asKnowledge` 同一条口径：**坏项一律丢弃**，
 * 绝不让一条手改坏的记录顺着世界扩散，也绝不让它把世界载不进来。
 */
export function asSocialScene(v: unknown): SocialScene | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const id = o['id'];
  if (typeof id !== 'string' || id === '') return null;
  const trigger = o['trigger'];
  if (typeof trigger !== 'string' || !TRIGGER_SET.has(trigger)) return null;
  const topic = o['topic'];
  if (typeof topic !== 'string' || !TOPIC_SET.has(topic)) return null;
  const loc = o['loc'];
  if (typeof loc !== 'string' || loc === '') return null;
  const sourceEventId = o['sourceEventId'];
  if (!(typeof sourceEventId === 'number' && Number.isInteger(sourceEventId) && sourceEventId > 0)) return null;
  const factText = o['factText'];
  if (typeof factText !== 'string' || factText.trim() === '') return null;
  const rawActors = o['actors'];
  if (!Array.isArray(rawActors) || rawActors.length < 2 || rawActors.length > MAX_SCENE_ACTORS) return null;
  const actors: string[] = [];
  for (const a of rawActors) {
    if (typeof a !== 'string' || a.trim() === '') return null;
    actors.push(a);
  }
  if (new Set(actors).size !== actors.length) return null;
  if (!isTick(o['createdAt']) || !isTick(o['expiresAt'])) return null;
  if (o['status'] !== 'active' && o['status'] !== 'expired') return null;
  const out: SocialScene = {
    id,
    trigger: trigger as SocialSceneTrigger,
    topic: topic as SocialSceneTopic,
    loc,
    sourceEventId,
    factText: clip(factText, SCENE_FACT_MAX_CHARS),
    actors: [...actors].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
    createdAt: Math.trunc(o['createdAt'] as number),
    expiresAt: Math.trunc(o['expiresAt'] as number),
    status: o['status'] as 'active' | 'expired'
  };
  const mat = o['materializedAt'];
  if (mat !== undefined && mat !== null) {
    if (!isTick(mat)) return null;
    out.materializedAt = Math.trunc(mat);
  }
  return out;
}

/**
 * 解析 `world_meta` 的 `social_scenes` 原文（**唯一口径**）。
 *
 * 三条防御（与 `parseOpportunityColumn` / `parseKnowledgeColumn` 同一类）：
 *   ① 坏 JSON / 坏形状 ⇒ 当作"没有"；
 *   ② 逐项校验，**坏项丢弃**；
 *   ③ **按当前刻过滤**：`now >= expiresAt` 的条目不载回来 ——
 *      于是"重启"天然等价于"再跑一次到期清理"，不会让已经结束的戏复活。
 */
export function parseSceneColumn(raw: unknown, nowTick: number): SocialScene[] {
  if (typeof raw !== 'string' || raw.trim() === '') return [];
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return []; }
  if (!Array.isArray(parsed)) return [];
  const now = Number.isFinite(nowTick) ? Math.trunc(nowTick) : 0;
  const out: SocialScene[] = [];
  for (const item of parsed) {
    const s = asSocialScene(item);
    if (!s) continue;
    /* ★ 存活谓词 = `isLiveScene`（唯一实现，与读视图同一答案）—— 已过期的戏不复活 */
    if (!isLiveScene(s, now)) continue;
    out.push(s);
  }
  return out.slice(0, MAX_SOCIAL_SCENES);
}

/** 序列化（**唯一口径**；空列表序列化成 `[]`，与"字段被写空"是同一件事） */
export function serializeScenes(list: readonly SocialScene[]): string {
  return JSON.stringify(list);
}

/** 诊断用：当前生效场景数（只读） */
export function activeSceneCount(world: WorldState): number {
  return socialScenesOf(world).length;
}
