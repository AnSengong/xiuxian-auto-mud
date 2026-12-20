/**
 * ★ **M8 · NPC Social Life v1** —— NPC 愿意跟你聊多久、怎么结束、关系好了有什么不同。
 *
 * ============================================================================
 * 一、它回答的唯一问题
 * ============================================================================
 *
 * 玩家对一位（非脚本的）NPC 开口时：**这一轮他怎么接？** 继续 / 正面答 / 岔开 / 婉拒 /
 * 反问 / 多透露一点 / 还是**结束这次谈话**（以及谈完了走不走）。
 *
 * ```
 * talk ─► takeSocialTurn()  ── 会话（M8-01）── 预算（M8-02）── 决策（M8-03）
 *              │
 *              ├─ END_CONVERSATION / 结束后又来搭话 ⇒ 规则层台词（**0 次 AI**）
 *              │        └─ shouldDepartAfterConversation() ⇒ departAfterConversation()（M8-06）
 *              └─ 其余 ⇒ 规则台词（AI 关）或 占位 + `SocialCue` 交给 AI 措辞（AI 开，M8-04）
 * ```
 *
 * ⚠️ **它与 AI 开关无关**：会话、耐心、决策、收尾、离场全部在规则层；AI 关掉时行为逻辑
 * 一模一样，差别只是"答话那一句"用规则台词（D-127 §3）。
 *
 * ============================================================================
 * 二、四条边界（每一条都是刻意的）
 * ============================================================================
 *
 * ① **不挡规则效果**：社交层只决定"他怎么说"，**不**改 `talked` 计数、话题账、任务发布 /
 *    结算、传功、好感 —— 于是主线与支线里"和某人说话"那一级**不可能被耐心卡死**。
 * ② **不碰 `Math.random`**：选句用 `hashSeed`（纯哈希），离场掷骰用 `lod.draw`（子种子）——
 *    一次交谈不会让世界的随机序列错位（parity 的漂移只来自"台词变了 / 他走了"这两件事）。
 * ③ **会话住内存、按世界隔离**：`WeakMap<WorldState, …>`（与 `npc-intent` 的日配额同一手法）——
 *    新世界 / 重置世界 / 回滚替换世界 ⇒ 会话自然清零，**零 schema、零迁移、零存档字节**。
 *    代价如实登记：重启后每个人的耐心回满（D-127 §2）。
 * ④ **不接 cognition / intent / 长期记忆写入**：只**读**关系、记忆、人格；离场复用
 *    `npc-move` 的寻路与 LOD 重排，**不**走 `applyNpcIntent`（那是 AI 意图的闸门，
 *    tier < 2 会被它按设计拒绝 —— 这里是规则层的决定，不是 AI 的意图，见 D-127 §6）。
 */
import type {
  ExitDir, GameEvent, NpcPersonality, NpcTier, Player, RelationVec, SocialCue, SocialDecision, WorldState
} from './types.ts';
import { npcDefOf } from './npc-registry.ts';
import { personalityOf } from './npc-identity.ts';
/* ★ T-187：交情的口吻三档与对应台词池（他讲"听谁说的"时用哪一副口气） */
import { toneOf } from './npc-ties.ts';
import { REVEAL_TONE_LINES } from './data/npc-ties.ts';
import { normalizeRelationVec, relationOf } from './relations.ts';
import { layerOf, memoryOf } from './npc-memory.ts';
import { hashSeed, pickAt, worldSeedOf } from './store.ts';
import { moveRateOf, stepToward } from './npc-move.ts';
import { draw, evolutionSeqOf, noteMoveEvaluated } from './lod.ts';
import { causalScriptPending } from './causal-script.ts';
import { markNpcChanged } from './persistence-change.ts';
import { DIRNAME, LOCATIONS } from './world-data.ts';
import { configuredSectPeer } from './data/sects.ts';
import { lifeEvadeLine } from './data/life-persona.ts';
/* 规则态 REVEAL 只读**隐私读口**（T-092）：别的玩家的私事、旧知识一律读不到 */
import { knowledgeVisibleTo } from './facts.ts';
import {
  ASK_BACK_LINES, BRUSH_OFF, CLOSING_BY_ROLE, CLOSING_GENERIC, DEFLECT_LINES, DEPART_LINES,
  GREET_LINES, IMPATIENCE_CUE, RECALL_LINES, REFUSE_LINES, REVEAL_FACT_MAX_CHARS, REVEAL_TEMPLATE, SOCIAL_PROFILES,
  fallbackProfile, type SocialEndReason, type SocialProfile, type SocialRole
} from './data/social.ts';

export type { SocialEndReason, SocialRole } from './data/social.ts';

/* ============================================================================
 * 〇、常量（**一处写死**）
 * ========================================================================== */

/** 决策闭集（与 `types.ts` 的 `SocialDecision` 同序；有定向断言对齐两者） */
export const SOCIAL_DECISIONS: readonly SocialDecision[] = [
  'CONTINUE', 'ANSWER', 'DEFLECT', 'REFUSE', 'ASK_BACK', 'REVEAL', 'END_CONVERSATION'
];

/** 社交预算的下界：再不耐烦、再忙的人也会接你两句（第三次开口才收尾） */
export const SOCIAL_BUDGET_MIN = 2;
/** 社交预算的上界：再熟的人也不会无限陪聊（⇒ 一个会话里 AI 至多答 12 次） */
export const SOCIAL_BUDGET_MAX = 12;
/** 进行中的会话多久没说话算"散了"（世界刻）—— 超过即新会话 */
export const SOCIAL_IDLE_TTL_TICKS = 4;
/** 谈话**结束后**多久他才愿意重新搭理你（世界刻，从结束那一刻起算；12 刻 = 一日） */
export const SOCIAL_COOLDOWN_TICKS = 6;
/** 每个世界最多记几组（玩家 × NPC）会话；超出按最久未动淘汰 */
export const SOCIAL_MAX_SESSIONS = 512;
/** 话题签名最多看几个不同的汉字（只用来判"是不是同一件事"；签名不可还原成原话） */
export const SOCIAL_TOPIC_MAX_CHARS = 24;
/** 剩余耐心 ≤ 它时给一次"不耐烦"提示（每个会话至多一次） */
export const SOCIAL_CUE_AT = 1;
/** 会动身的人（`departs`）谈完之后真的动身的概率（`lod.draw` 子种子，不碰 Math.random） */
export const SOCIAL_DEPART_RATE = 0.6;
/** 夜里（亥 / 子 / 丑 / 寅）—— `SHICHEN` 下标 */
export const NIGHT_HOURS: readonly number[] = [11, 0, 1, 2];

/* ============================================================================
 * 一、M8-01 Conversation Session（内存、按世界隔离、有界）
 * ========================================================================== */

/**
 * 一组（玩家 × NPC）的会话状态。**只存计数与话题键**：不存聊天原文、不存 prompt。
 */
export interface ConversationSession {
  npcId: string;
  playerId: string;
  /** 开场的世界刻 */
  startedAt: number;
  /** 本会话里的交互次数（含收尾那一次；不含结束之后的碰壁） */
  turnCount: number;
  /** 最近一次交互的世界刻 */
  lastInteractionAt: number;
  /** 上一个话题键（`topicOf().key`；按钮交谈不改它） */
  lastTopic?: string;
  /** 连着问同一件事的程度（0 = 没重复；完全同一句 +2，同一类话头 +1） */
  repeatedTopicCount: number;
  /** 开场时算好的社交预算（`calculateSocialBudget`） */
  budget: number;
  /** 剩余耐心（≤ 0 时下一次开口就是收尾） */
  remainingPatience: number;
  /** 会话发生在哪（NPC 离开这里 ⇒ 进行中的会话自然结束） */
  loc: string;
  /** 本会话里他反问过几次 */
  askedBack: number;
  /** 本会话是否已经给过"不耐烦"提示 */
  cueShown: boolean;
  ended: boolean;
  endReason?: SocialEndReason;
  endedAt?: number;
  /** 结束之后又来搭话的次数 */
  pester: number;
  /** 谈完之后他动身离开了 */
  departed?: boolean;
  /* ---- ★ T-233：本场记账（只供结束钩子上报；**不参与**任何决策 / 台词 / 耐心） ---- */
  /** 本场打字交谈的次数（按钮搭话不算；结束之后的碰壁不算） */
  typed: number;
  /** 本场聊过的话题（`chatMemoKeyOf` 的**闭集键**，不是原话；去重、按首次出现序） */
  topics: string[];
  /** 本场他有没有没细说的（岔开 / 婉拒 / 收尾 / 剧情句或沉默 —— 与 T-228 的 `h` 同一口径） */
  held: boolean;
  /** 这一场的结束已经上报过（每场至多一次） */
  reported: boolean;
  /** 已上报后又"复活"（他走开又在 TTL 内回来）⇒ 记账从这一刻重开；缺省 = `startedAt` */
  recStartedAt?: number;
}

const STORE = new WeakMap<WorldState, Map<string, ConversationSession>>();

function sessionsOf(world: WorldState): Map<string, ConversationSession> {
  let m = STORE.get(world);
  if (!m) { m = new Map(); STORE.set(world, m); }
  return m;
}

/** 会话键（与 `dialogueHistoryKey` 同形：`playerId|npcId`） */
export function socialSessionKey(playerId: string, npcId: string): string {
  return playerId + '|' + npcId;
}

function tickOf(world: WorldState): number {
  const t = world.tick;
  return typeof t === 'number' && Number.isFinite(t) && t >= 0 ? Math.trunc(t) : 0;
}

/**
 * 这一组会话**此刻是否还算数**（纯判断，不改任何东西）。
 *
 * 四条"作废"判据合在一处：时钟倒退（世界重置）· 结束后冷却已过 · 进行中但太久没说话 ·
 * 进行中但他已经不在会话发生的地方。
 * ⚠️ **结束了的**会话不因为他走开而作废 —— 否则"他说完要走、你追到隔壁"就能把耐心刷满。
 */
function sessionAlive(s: ConversationSession, now: number, npcLoc: string | undefined): boolean {
  if (now < s.lastInteractionAt || now < s.startedAt) return false;
  if (s.ended) return now - (s.endedAt ?? s.lastInteractionAt) <= SOCIAL_COOLDOWN_TICKS;
  if (now - s.lastInteractionAt > SOCIAL_IDLE_TTL_TICKS) return false;
  return npcLoc === s.loc;
}

/** 诊断 / 测试用：读这一组会话（**副本**；已作废 ⇒ `null`） */
export function socialSessionOf(world: WorldState, playerId: string, npcId: string): ConversationSession | null {
  const s = sessionsOf(world).get(socialSessionKey(playerId, npcId));
  if (!s) return null;
  if (!sessionAlive(s, tickOf(world), world.npc[npcId]?.loc)) return null;
  return { ...s, topics: [...s.topics] };
}

/** 诊断 / 测试用：这个世界记了几组会话（含已作废、尚未被淘汰的） */
export function socialSessionCount(world: WorldState): number {
  return sessionsOf(world).size;
}

/** Rule autonomy yields to a player's live conversation, without reading any player text. */
export function npcHasActiveSocialSession(world: WorldState, npcId: string): boolean {
  return [...sessionsOf(world).values()].some(s => s.npcId === npcId && !s.ended
    && sessionAlive(s, tickOf(world), world.npc[npcId]?.loc));
}

/**
 * 玩家下线 ⇒ 丢掉他**进行中**的会话（M8-01 第 7 条：长期离线不能永远挂着活动会话）。
 *
 * ⚠️ **已结束**的留着（冷却按世界刻自己过期）—— 否则"下线再上线"就能让不耐烦的人回心转意。
 * 世界空闲冻结时 tick 不走，进行中的会话若不在这里清，会在冻结期间一直"活着"。
 */
export function dropActiveSocialSessions(world: WorldState, playerId: string): number {
  const now = tickOf(world);
  const m = sessionsOf(world);
  let n = 0;
  for (const [k, s] of m) {
    if (s.playerId === playerId && !s.ended) { reportEnd(world, s, 'logout', now); m.delete(k); n++; }
  }
  /* ★ T-233：核心 NPC（李慕白）的会话同样随下线结束并上报 */
  const c = coreSessionsOf(world);
  for (const [k, s] of c) {
    if (s.playerId === playerId && !s.ended) { reportEnd(world, s, 'logout', now); c.delete(k); n++; }
  }
  return n;
}

/** 超出上界 ⇒ 先扫掉已作废的，仍超就按"最久未动"淘汰（Map 保序 + 每次触碰重新插入） */
function evict(world: WorldState, m: Map<string, ConversationSession>): void {
  if (m.size <= SOCIAL_MAX_SESSIONS) return;
  const now = tickOf(world);
  for (const [k, s] of m) {
    if (!sessionAlive(s, now, world.npc[s.npcId]?.loc)) {
      /* ★ T-233：作废了还没上报的（闲置 / 他走开）按真实原因报，不算"淘汰" */
      if (!s.ended) reportEnd(world, s, lapseReasonOf(s, now), lapseEndedAt(s, now));
      m.delete(k);
    }
  }
  while (m.size > SOCIAL_MAX_SESSIONS) {
    const oldest = m.keys().next();
    if (oldest.done) return;
    const s = m.get(oldest.value);
    /* ★ T-233：还活着就被挤掉 ⇒ 'evicted'（已结束 / 已上报的不重复报） */
    if (s && !s.ended) reportEnd(world, s, 'evicted', now);
    m.delete(oldest.value);
  }
}

/* ============================================================================
 * 一·五、★ T-233 会话结束钩子（M5-H / D-253）
 * ========================================================================== */

/**
 * 一场对话**怎么结束的**（结束钩子的闭集；与 M8 收尾措辞的 `SocialEndReason` 是两回事）：
 *
 * - `end_conversation`：M8 规则收尾（耐心见底，他说了最后一句）；
 * - `idle`：进行中但 `SOCIAL_IDLE_TTL_TICKS` 刻没人说话（或世界时钟倒退）；
 * - `npc_left`：进行中但他已经不在会话发生的地方；
 * - `logout`：玩家下线（`dropActiveSocialSessions`）；
 * - `budget`：核心 NPC（李慕白）一场打字问话到了 `CORE_SESSION_MAX_TURNS`；
 * - `evicted`：还活着就被内存上界挤掉（`SOCIAL_MAX_SESSIONS`）。
 */
export type SessionEndReason = 'end_conversation' | 'idle' | 'npc_left' | 'logout' | 'budget' | 'evicted';

/**
 * ★ **一场对话结束的上报**（规则层、确定性；T-235 据此写规则摘要）。
 * 只有计数与闭集话题键 —— **不含原话、不含 AI 文本**（M8 / T-228 同一条纪律）。
 */
export interface SessionEnded {
  playerId: string;
  npcId: string;
  /** 会话发生在哪 */
  loc: string;
  /** 本场开始的世界刻（复活重开的场次 = 重开那一刻） */
  startedAt: number;
  /** 本场结束的世界刻（闲置 = 最后一次交互 + TTL + 1，且不晚于发现它的那一刻） */
  endedAt: number;
  reason: SessionEndReason;
  /** 本场打字交谈的次数（按钮搭话不算） */
  turns: number;
  /** 本场话题（`chatMemoKeyOf` 闭集键；去重、按首次出现序） */
  topics: string[];
  /** 他有没有没细说的 */
  held: boolean;
}

/** 核心 NPC（李慕白）一场的打字问话上限（D-253） */
export const CORE_SESSION_MAX_TURNS = 8;
/** 待取的上报最多攒几条（没人来取时防无界增长；超出丢最旧的） */
export const SESSION_END_OUTBOX_MAX = SOCIAL_MAX_SESSIONS;

/** 两类会话共有的"本场记账"字段 */
interface SessionRecordable {
  playerId: string;
  npcId: string;
  loc: string;
  startedAt: number;
  lastInteractionAt: number;
  ended: boolean;
  typed: number;
  topics: string[];
  held: boolean;
  reported: boolean;
  recStartedAt?: number;
}

/**
 * ★ 核心 NPC（tier3，李慕白）的会话：**只记账、不决策**。
 * 没有预算 / 耐心 / 收尾台词 —— 他的剧情节拍（按钮搭话、第 4 次旧案提示、传功）与它无关；
 * 一场打字问话到 `CORE_SESSION_MAX_TURNS` 次就结束并上报，下一句开新场。
 * 住在另一张表里：`socialSessionOf` 对他恒 `null`（M8 D⑥「李慕白不进社交层」照旧成立）。
 */
export interface CoreSession extends SessionRecordable {
  /** 本场交互次数（含按钮搭话） */
  interactions: number;
  endedAt?: number;
}

const CORE_STORE = new WeakMap<WorldState, Map<string, CoreSession>>();
const OUTBOX = new WeakMap<WorldState, SessionEnded[]>();

function coreSessionsOf(world: WorldState): Map<string, CoreSession> {
  let m = CORE_STORE.get(world);
  if (!m) { m = new Map(); CORE_STORE.set(world, m); }
  return m;
}

function outboxOf(world: WorldState): SessionEnded[] {
  let o = OUTBOX.get(world);
  if (!o) { o = []; OUTBOX.set(world, o); }
  return o;
}

/** 唯一的上报出口：每场至多一次（`reported` 守门） */
function reportEnd(world: WorldState, s: SessionRecordable, reason: SessionEndReason, endedAt: number): void {
  if (s.reported) return;
  s.reported = true;
  const o = outboxOf(world);
  o.push({
    playerId: s.playerId, npcId: s.npcId, loc: s.loc,
    startedAt: s.recStartedAt ?? s.startedAt, endedAt, reason,
    turns: s.typed, topics: [...s.topics], held: s.held
  });
  if (o.length > SESSION_END_OUTBOX_MAX) o.splice(0, o.length - SESSION_END_OUTBOX_MAX);
}

/** 记一句打字交谈的话题（闭集键；`null` = 按钮搭话，不记） */
function noteTopic(s: SessionRecordable, memoKey: string | null | undefined, held: boolean): void {
  if (!memoKey) return;
  s.typed++;
  if (!s.topics.includes(memoKey)) s.topics.push(memoKey);
  if (held) s.held = true;
}

/** 已上报、却又"活过来"（他走开又在 TTL 内回来）⇒ 记账另起一场（行为层的会话不动） */
function reopenRecord(s: SessionRecordable, now: number): void {
  if (!s.reported || s.ended) return;
  s.reported = false;
  s.typed = 0;
  s.topics = [];
  s.held = false;
  s.recStartedAt = now;
}

/** 进行中、已作废的会话**为什么**作废（闲置优先：判不出先后时取更早可确定的那条） */
function lapseReasonOf(s: SessionRecordable, now: number): SessionEndReason {
  if (now < s.lastInteractionAt || now < s.startedAt) return 'idle';
  if (now - s.lastInteractionAt > SOCIAL_IDLE_TTL_TICKS) return 'idle';
  return 'npc_left';
}

function lapseEndedAt(s: SessionRecordable, now: number): number {
  if (now < s.lastInteractionAt) return now;
  if (now - s.lastInteractionAt > SOCIAL_IDLE_TTL_TICKS) return Math.min(now, s.lastInteractionAt + SOCIAL_IDLE_TTL_TICKS + 1);
  return now;
}

/** 核心会话此刻还算不算数（与 `sessionAlive` 的进行中判据同口径；结束了就不算 —— 没有冷却） */
function coreSessionAlive(s: CoreSession, now: number, npcLoc: string | undefined): boolean {
  if (s.ended) return false;
  if (now < s.lastInteractionAt || now < s.startedAt) return false;
  if (now - s.lastInteractionAt > SOCIAL_IDLE_TTL_TICKS) return false;
  return npcLoc === s.loc;
}

/** 诊断 / 测试用：核心 NPC 的会话（副本；已作废 ⇒ `null`） */
export function coreSessionOf(world: WorldState, playerId: string, npcId: string): CoreSession | null {
  const s = coreSessionsOf(world).get(socialSessionKey(playerId, npcId));
  if (!s || !coreSessionAlive(s, tickOf(world), world.npc[npcId]?.loc)) return null;
  return { ...s, topics: [...s.topics] };
}

/**
 * ★ **核心 NPC（李慕白）的一次交谈记账**（talk.ts 每次与他交谈恰好调一次；按钮搭话 `memoKey = null`）。
 * 只记账：不改他说什么、不改剧情节拍。打字问话到 `CORE_SESSION_MAX_TURNS` ⇒ 本场结束（`budget`）并上报。
 */
export function noteCoreSessionTurn(
  world: WorldState, playerId: string, npcId: string, loc: string, memoKey: string | null, held: boolean
): CoreSession {
  const m = coreSessionsOf(world);
  const key = socialSessionKey(playerId, npcId);
  const now = tickOf(world);
  let s = m.get(key);
  if (s && !coreSessionAlive(s, now, loc)) {
    if (!s.ended) reportEnd(world, s, lapseReasonOf(s, now), lapseEndedAt(s, now));
    s = undefined;
  }
  if (!s) {
    s = {
      playerId, npcId, loc, startedAt: now, lastInteractionAt: now, ended: false,
      interactions: 0, typed: 0, topics: [], held: false, reported: false
    };
  }
  reopenRecord(s, now);
  s.interactions++;
  s.lastInteractionAt = now;
  noteTopic(s, memoKey, held);
  if (s.typed >= CORE_SESSION_MAX_TURNS) {
    s.ended = true;
    s.endedAt = now;
    reportEnd(world, s, 'budget', now);
  }
  m.delete(key);
  m.set(key, s);
  if (m.size > SOCIAL_MAX_SESSIONS) {
    for (const [k, x] of m) {
      if (!coreSessionAlive(x, now, world.npc[x.npcId]?.loc)) {
        if (!x.ended) reportEnd(world, x, lapseReasonOf(x, now), lapseEndedAt(x, now));
        m.delete(k);
      }
    }
    while (m.size > SOCIAL_MAX_SESSIONS) {
      const oldest = m.keys().next();
      if (oldest.done) break;
      const x = m.get(oldest.value);
      if (x && !x.ended) reportEnd(world, x, 'evicted', now);
      m.delete(oldest.value);
    }
  }
  return { ...s, topics: [...s.topics] };
}

function byEnd(a: SessionEnded, b: SessionEnded): number {
  return (a.endedAt - b.endedAt)
    || (a.playerId < b.playerId ? -1 : a.playerId > b.playerId ? 1 : 0)
    || (a.npcId < b.npcId ? -1 : a.npcId > b.npcId ? 1 : 0)
    || (a.startedAt - b.startedAt);
}

/**
 * ★ **主动收取已结束的会话**（结束钩子的唯一出口；装配层在世界钟每拍 / 每个动作之后 / 下线之后调）。
 *
 * ① 扫描两张会话表：进行中、已作废（闲置 / 他走开）、还没上报的 ⇒ 按原因上报
 *    （**只标 `reported`，不改 `ended`** —— 行为层的会话语义一个字不动：下次开口照旧是新会话）；
 * ② 取走待取的全部上报（收尾 / 下线 / 淘汰 / 预算到顶在发生那一刻已经放进来）并清空；
 * ③ 按 (endedAt, playerId, npcId, startedAt) 排序 —— 同输入同输出，每场至多一次。
 */
export function collectEndedSessions(world: WorldState, now: number): SessionEnded[] {
  const t = typeof now === 'number' && Number.isFinite(now) && now >= 0 ? Math.trunc(now) : 0;
  for (const s of sessionsOf(world).values()) {
    if (s.ended || s.reported) continue;
    if (!sessionAlive(s, t, world.npc[s.npcId]?.loc)) reportEnd(world, s, lapseReasonOf(s, t), lapseEndedAt(s, t));
  }
  for (const s of coreSessionsOf(world).values()) {
    if (s.ended || s.reported) continue;
    if (!coreSessionAlive(s, t, world.npc[s.npcId]?.loc)) reportEnd(world, s, lapseReasonOf(s, t), lapseEndedAt(s, t));
  }
  const o = OUTBOX.get(world);
  if (!o?.length) return [];
  OUTBOX.set(world, []);
  return o.sort(byEnd);
}

/* ============================================================================
 * 二、本职（"当前事务"）
 * ========================================================================== */

export interface DutyView {
  role: SocialRole;
  /** 本职短词（进 AI 载荷） */
  duty: string;
  /** 此刻的忙碌度：0 闲 · 1 手上有活 · 2 正忙 */
  busy: 0 | 1 | 2;
  /** 是否夜里 */
  night: boolean;
  /** 谈完会不会动身（只是"可能"） */
  departs: boolean;
}

/** 本职档案：固定卡司查表；表外的人按 `roam` 兜底 */
export function socialProfileOf(world: WorldState, npcId: string): SocialProfile {
  const peer=configuredSectPeer(npcId)?.peer;
  if(peer) { const phase=world.npc[npcId]?.sectPeerNeed?.phase;
    return {role:'local',duty:phase==='duty'?peer.dutyText:phase==='closing'?peer.closingText:'夜间休息',busy:0,departs:false}; }
  const own = SOCIAL_PROFILES[npcId];
  if (own) return own;
  const def = npcDefOf(world, npcId);
  return fallbackProfile(def?.roam === true, (def?.tier ?? 0) as NpcTier);
}

/**
 * 他**此刻**在忙什么、有多忙（纯读世界）。
 *
 * 忙碌度 = 本职底数 + 忙时（饭点 / 早茶）+1 + 心里挂着事（`currentGoals` 非空）+1，封顶 2。
 */
export function dutyOf(world: WorldState, npcId: string): DutyView {
  const profile = socialProfileOf(world, npcId);
  const hour = typeof world.hour === 'number' ? world.hour : 0;
  let busy = profile.busy;
  if (profile.busyHours?.includes(hour)) busy++;
  if ((world.npc[npcId]?.currentGoals?.length ?? 0) > 0) busy++;
  return {
    role: profile.role,
    duty: profile.duty,
    busy: Math.min(2, busy) as 0 | 1 | 2,
    night: NIGHT_HOURS.includes(hour),
    departs: profile.departs
  };
}

/* ============================================================================
 * 三、M8-02 Social Budget（纯规则 · 可解释 · 有上下界）
 * ========================================================================== */

export interface SocialBudgetContext {
  tier: NpcTier;
  personality: NpcPersonality | null;
  relation: RelationVec;
  busy: 0 | 1 | 2;
  night: boolean;
}

export interface SocialBudget {
  /** 夹取后的预算（`[SOCIAL_BUDGET_MIN, SOCIAL_BUDGET_MAX]`） */
  budget: number;
  /** 夹取前的和（诊断用） */
  raw: number;
  /** 逐项修正 —— **可解释**：每一项都能回答"为什么多 / 少了几句" */
  parts: { base: number; relation: number; personality: number; duty: number; time: number };
}

/** 基础值：越重要的人越有耐心跟你说话（tier3 走脚本，不会进来；给个同 tier2 的值兜底） */
export const SOCIAL_BASE: Readonly<Record<NpcTier, number>> = { 0: 4, 1: 5, 2: 6, 3: 6 };

function clamp(lo: number, hi: number, v: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/** 关系修正：熟悉度每 3 点 +1（至多 +4）· 信任 / 亲近达到门槛各 +1 · 戒心 / 恶感 −1~−2；合计夹在 [−3, +6] */
export function relationBonus(r: RelationVec): number {
  let v = Math.floor(clamp(0, 12, r.familiarity) / 3);
  if (r.trust >= 3) v++;
  if (r.trust >= 8) v++;
  if (r.affinity >= 3) v++;
  const worst = Math.min(r.trust, r.affinity);
  if (worst <= -6) v -= 2;
  else if (worst <= -2) v -= 1;
  return clamp(-3, 6, v);
}

/** 性格修正：性情（温热·爽朗 +1 / 冷淡·阴郁·傲 −1 / 躁·急 −2）+ 秉性 + 倾向；合计夹在 [−2, +2] */
export function personalityBonus(p: NpcPersonality | null, familiarity: number): number {
  if (!p) return 0;
  let v = 0;
  if (p.temperament === 'warm' || p.temperament === 'cheerful') v += 1;
  else if (p.temperament === 'cold' || p.temperament === 'gloomy' || p.temperament === 'haughty') v -= 1;
  else if (p.temperament === 'irritable' || p.temperament === 'restless') v -= 2;
  for (const t of p.traits) {
    if (t === 'patient' || t === 'curious' || t === 'indolent' || t === 'gossipy') v += 1;
    else if (t === 'diligent' || t === 'taciturn') v -= 1;
    /* 多疑只对生人起作用：熟了就不防你了 */
    else if (t === 'suspicious' && familiarity < 3) v -= 1;
  }
  for (const t of p.tendencies) {
    if (t === 'helpful' || t === 'talebearer') v += 1;
    else if (t === 'secretive') v -= 1;
    /* ★ T-192 v2：慢热与多疑同理，只对生人 */
    else if (t === 'slow_to_trust' && familiarity < 3) v -= 1;
  }
  return clamp(-2, 2, v);
}

/**
 * ★ **社交预算** = 基础值 + 关系修正 + 性格修正 − 忙碌度 − 夜里 1，夹在 `[1, 12]`。
 *
 * 语义：**能正常接几次话**（每次至少耗 1；重复 / 冒犯耗得更多）。耗尽之后下一次开口就是收尾，
 * 所以"第几句结束"是预算消耗的**结果**，不是写死的轮数。
 *
 * 量级（中性性格、白天、不忙）：生人 tier0 = 4 · tier1 = 5 · tier2 = 6；
 * 熟人（熟悉度 9 + 信任 4 + 亲近 3）再 +5。急躁的人 −2，忙时再 −1~−2，夜里 −1，最少 2。
 */
export function calculateSocialBudget(ctx: SocialBudgetContext): SocialBudget {
  const parts = {
    base: SOCIAL_BASE[ctx.tier] ?? SOCIAL_BASE[0],
    relation: relationBonus(ctx.relation),
    personality: personalityBonus(ctx.personality, ctx.relation.familiarity),
    duty: -ctx.busy,
    time: ctx.night ? -1 : 0
  };
  const raw = parts.base + parts.relation + parts.personality + parts.duty + parts.time;
  return { budget: clamp(SOCIAL_BUDGET_MIN, SOCIAL_BUDGET_MAX, raw), raw, parts };
}

/* ============================================================================
 * 四、话题（只判"是不是同一件事 / 是不是私事 / 客不客气"，不留原话）
 * ========================================================================== */

export type TopicKind = 'rumor' | 'way' | 'trade' | 'dao' | 'self' | 'other';

export interface TopicInfo {
  /**
   * `kind:整句哈希:字形掩码` —— **不可还原的签名**（不存玩家原话，M8-01 第 1 条）。
   * 整句哈希判"一字不差"；64 位字形掩码（每个汉字落一位）判"字面高度重合"。
   */
  key: string;
  kind: TopicKind;
  /** 打听他的私事（身世 / 家里 / 年纪） */
  private: boolean;
  /** 出言不逊 */
  rude: boolean;
}

const RUDE_RE = /(滚|蠢|笨蛋|废物|老东西|找死|闭嘴|狗东西|混账|去死|他妈)/;
const PRIVATE_RE = /(你家|家里|妻|老婆|儿子|女儿|身世|来历|年纪|多大了|秘密|私事)/;
const TOPIC_RULES: ReadonlyArray<[TopicKind, RegExp]> = [
  ['rumor', /(最近|近来|传闻|消息|听说|出事|异兽|怪事|什么事|发生|不太平)/],
  ['way', /(怎么走|往哪|在哪|哪里|路上|去路|方向)/],
  ['trade', /(买|卖|价钱|多少钱|灵石|铜板|生意|赊)/],
  ['dao', /(修仙|修炼|仙人|宗门|功法|灵根|青云|求道|入道|收徒)/],
  ['self', /(你是谁|你叫|名字|哪里人|你家|身世|来历|年纪|多大)/]
];

/** 从玩家原话里判话题（纯函数；空串 ⇒ `null` = 按钮交谈） */
export function topicOf(text: string): TopicInfo | null {
  const t = (text ?? '').trim();
  if (!t) return null;
  let kind: TopicKind = 'other';
  for (const [k, re] of TOPIC_RULES) {
    if (re.test(t)) { kind = k; break; }
  }
  const han = Array.from(t).filter((c) => /[一-鿿]/.test(c));
  return { key: kind + ':' + topicSignature(han), kind, private: PRIVATE_RE.test(t), rude: RUDE_RE.test(t) };
}

/**
 * 话题签名：`整句哈希:掩码高32位:掩码低32位`（全是 36 进制数字）。
 *
 * 为什么不存汉字本身：短句的"前 24 个汉字"**就是原话**，而会话里不许留聊天原文。
 * 64 位掩码足够判重合度：10 个不同汉字随机落位，两句无关的话重合率约 16%，远低于 60% 的门槛。
 */
function topicSignature(han: readonly string[]): string {
  const whole = hashSeed(0, 'topic', han.join('')) >>> 0;
  let hi = 0;
  let lo = 0;
  for (const c of [...new Set(han)].slice(0, SOCIAL_TOPIC_MAX_CHARS)) {
    const bit = (hashSeed(0, 'topic-char', c) >>> 0) % 64;
    if (bit < 32) lo = (lo | (1 << bit)) >>> 0;
    else hi = (hi | (1 << (bit - 32))) >>> 0;
  }
  return whole.toString(36) + ':' + hi.toString(36) + ':' + lo.toString(36);
}

function popcount(v: number): number {
  let n = 0;
  let x = v >>> 0;
  while (x) { x &= x - 1; n++; }
  return n;
}

/** 掩码两半（签名第 2、3 段） */
function maskOf(key: string): [number, number] {
  const parts = key.split(':');
  return [parseInt(parts[2] ?? '0', 36) >>> 0, parseInt(parts[3] ?? '0', 36) >>> 0];
}

/**
 * 这一句与上一句的**重复程度**：完全同一句 ⇒ 2；同一类话头（或汉字高度重合）⇒ 1；否则 0。
 *
 * "同一类"只对有明确类别的话头成立（`other` 要靠字面重合 ≥ 60% 才算）——
 * 否则两句毫不相干的闲话会被当成"又问了一遍"。
 */
export function repeatLevel(prevKey: string | undefined, cur: TopicInfo): 0 | 1 | 2 {
  if (!prevKey) return 0;
  if (prevKey === cur.key) return 2;
  const prevKind = prevKey.slice(0, prevKey.indexOf(':'));
  if (prevKind === cur.kind && cur.kind !== 'other') return 1;
  const [ah, al] = maskOf(prevKey);
  const [bh, bl] = maskOf(cur.key);
  const small = Math.min(popcount(ah) + popcount(al), popcount(bh) + popcount(bl));
  if (small < 2) return 0;
  const common = popcount(ah & bh) + popcount(al & bl);
  return common / small >= 0.6 ? 1 : 0;
}

/** 这一轮耗掉多少耐心：1 + 重复程度（至多 +2）+ 出言不逊 +2 */
export function turnCost(repeated: number, rude: boolean): number {
  return 1 + Math.min(2, Math.max(0, repeated)) + (rude ? 2 : 0);
}

/* ============================================================================
 * 五、M8-03 Social Decision（纯规则）
 * ========================================================================== */

/** 熟悉程度分档（决策与 AI 提示共用一处） */
export function familiarityOf(r: RelationVec): SocialCue['familiar'] {
  if (r.score < 0 || Math.min(r.trust, r.affinity) <= -2) return 'wary';
  if (r.familiarity >= 6 || r.score >= 4 || r.trust >= 4) return 'friend';
  if (r.familiarity >= 2 || r.score >= 1) return 'acquaintance';
  return 'stranger';
}

export interface SocialDecisionInput {
  /** 会话已经结束（冷却中）又来搭话 */
  ended: boolean;
  /** 这一轮开始前的剩余耐心 */
  remainingBefore: number;
  /** 本轮的话题（`null` = 按钮交谈） */
  topic: TopicInfo | null;
  /** 本轮之后的重复程度（`repeatedTopicCount`） */
  repeated: number;
  relation: RelationVec;
  personality: NpcPersonality | null;
  busy: 0 | 1 | 2;
  night: boolean;
  /** ★ 剧情保护：他心里挂着一件还没对你说的事（T-095 话题 / T-096 道谢）⇒ 一定说出来 */
  pendingReveal: boolean;
  /** 本轮是这个会话的第几次交互（1-based） */
  turnIndex: number;
  /** 本会话里已经反问过几次 */
  askedBack: number;
}

export interface SocialVerdict {
  decision: SocialDecision;
  /** 本轮是"结束之后又来搭话"（碰壁；不耗耐心、不调 AI） */
  afterEnd: boolean;
  /** 收尾（或碰壁）用哪一格的理由 */
  endReason?: SocialEndReason;
  /** 本轮耗掉的耐心 */
  cost: number;
  /** 本轮之后的剩余耐心（≥ 0） */
  remainingAfter: number;
}

/** 耐心耗尽时，**为什么**结束（决定收尾措辞）—— 按"最说得出口的那个理由"取 */
export function endReasonOf(topic: TopicInfo | null, repeated: number, busy: number, night: boolean): SocialEndReason {
  if (topic?.rude) return 'rude';
  if (repeated >= 2) return 'repeat';
  if (busy >= 2) return 'busy';
  if (night) return 'night';
  return busy >= 1 ? 'busy' : 'patience';
}

/**
 * ★ **决策**（纯函数：同输入必同输出，不碰随机数）。
 *
 * 判据顺序即优先级：
 * ```
 * ① 已结束（冷却中）          ⇒ 碰壁（REFUSE · afterEnd）；但心里有事没说 ⇒ REVEAL（剧情保护）
 * ② 剩余耐心 ≤ 0              ⇒ END_CONVERSATION；但心里有事没说 ⇒ 先 REVEAL，下一次再收尾
 * ③ 出言不逊                  ⇒ REFUSE
 * ④ 同一件事问到第 3 遍以上    ⇒ REFUSE；问到第 2 遍 ⇒ DEFLECT
 * ⑤ 陌生人打听私事            ⇒ DEFLECT
 * ⑥ 心里有事没说              ⇒ REVEAL
 * ⑦ 问近来的事，且信得过你     ⇒ REVEAL
 * ⑧ 熟人（或好奇的人）第 2 轮起 ⇒ ASK_BACK（每会话至多 1 次；熟人至多 2 次）
 * ⑨ 其余：有话题 ANSWER，按钮交谈 CONTINUE
 * ```
 */
export function decideSocial(input: SocialDecisionInput): SocialVerdict {
  const { topic, repeated, relation, pendingReveal } = input;

  /* ① 结束之后又来搭话：不耗耐心、不重开会话 */
  if (input.ended) {
    if (pendingReveal) return { decision: 'REVEAL', afterEnd: true, cost: 0, remainingAfter: 0 };
    return {
      decision: 'REFUSE', afterEnd: true, cost: 0, remainingAfter: 0,
      endReason: topic?.rude ? 'rude' : undefined
    };
  }

  const cost = turnCost(repeated, topic?.rude === true);

  /* ② 耐心见底 ⇒ 收尾（剧情保护：心里有事的那一轮先说完） */
  if (input.remainingBefore <= 0) {
    if (pendingReveal) return { decision: 'REVEAL', afterEnd: false, cost: 0, remainingAfter: 0 };
    return {
      decision: 'END_CONVERSATION', afterEnd: false, cost: 0, remainingAfter: 0,
      endReason: endReasonOf(topic, repeated, input.busy, input.night)
    };
  }
  const remainingAfter = Math.max(0, input.remainingBefore - cost);
  const verdict = (decision: SocialDecision): SocialVerdict => ({ decision, afterEnd: false, cost, remainingAfter });

  const fam = familiarityOf(relation);
  /* ③ ④ 客不客气 / 是不是翻来覆去 */
  if (topic?.rude) return verdict('REFUSE');
  if (repeated >= 3) return verdict('REFUSE');
  if (repeated >= 2) return verdict('DEFLECT');
  /* ⑤ 生人打听私事 */
  if (topic?.private && (fam === 'stranger' || fam === 'wary')) return verdict('DEFLECT');
  /* ⑥ ⑦ 多说一点 */
  if (pendingReveal) return verdict('REVEAL');
  if (topic?.kind === 'rumor' && (fam === 'friend' || relation.trust >= 3)) return verdict('REVEAL');
  /* ⑧ 反问：熟人第 2 轮起；生人只有好奇的人会问（且只问一次） */
  const curious = input.personality?.traits.includes('curious') === true;
  const askCap = fam === 'friend' ? 2 : (curious && fam !== 'wary' ? 1 : 0);
  if (input.turnIndex >= 2 && input.askedBack < askCap && input.turnIndex % 2 === 0) return verdict('ASK_BACK');
  /* ⑨ */
  return verdict(topic ? 'ANSWER' : 'CONTINUE');
}

/* ============================================================================
 * 六、一轮的编排（**唯一**会写会话的函数）
 * ========================================================================== */

export interface SocialTurn {
  verdict: SocialVerdict;
  /** 本轮之后的会话（副本） */
  session: ConversationSession;
  duty: DutyView;
  /** 本轮开启了新会话（预算在这一轮算好） */
  isNewSession: boolean;
  /** 新会话的预算明细（`isNewSession` 时才有） */
  budget: SocialBudget | null;
  /** 开场认出你（新会话第一轮才有）：点头 / 招呼 / 冷脸 */
  greet: 'none' | 'nod' | 'warm' | 'wary';
  /** 开场提起的一件旧事（关系记忆的 `what`；★ T-116：熟人与面熟的人才有，只提**上次说话之后**的事，至多 1 条） */
  recall: string | null;
  /**
   * ★ T-116：开场他**先说出口**的那句（不含"⟨名字⟩ "前缀）：
   * 熟人 = 招呼（+ 旧事）；面熟且有可提的旧事 = 只提那件旧事；其余 `null`（点头 / 冷脸是白描，不算开口）。
   * 规则台词与 AI 载荷（`SocialCue.opener`）用的是**同一句**。
   */
  opener: string | null;
  /** 本轮给一次"不耐烦"提示 */
  cue: boolean;
  familiar: SocialCue['familiar'];
  relation: RelationVec;
  /** 本轮的话题（`null` = 按钮交谈） */
  topic: TopicInfo | null;
}

/**
 * 开场会提起的那一件旧事（核心记忆优先，再按最近；只取有对应说法的几种）。
 *
 * ★ T-116：只提 `since`（上一次跟你说话那一刻）**之后**记下的事 —— 同一件事见一次面提一次，
 * 不会每回开口都把"上回买过东西的是你吧？"再问一遍。`since = null`（这阵子没说过话）⇒ 不限。
 * 严格大于：记忆盖的是**动作结算之后**的刻（`deriveRelations` 在落库时读 `w.tick`），
 * 所以上次说话之前那个动作留下的记忆恰好等于 `since`（旧事），上次说话本身留下的是 `since + 1`（新事）。
 */
function recallOf(world: WorldState, npcId: string, playerId: string, since: number | null): string | null {
  const mine = memoryOf(world, npcId)
    .filter((m) => m.about === playerId && RECALL_LINES[m.what] !== undefined && (since === null || m.tick > since))
    .slice()
    .sort((a, b) => {
      const ca = layerOf(a) === 'core' ? 0 : 1;
      const cb = layerOf(b) === 'core' ? 0 : 1;
      return (ca - cb) || (b.tick - a.tick) || ((b.eventId ?? 0) - (a.eventId ?? 0));
    });
  return mine[0]?.what ?? null;
}

/**
 * ★ **取本轮**（读 + 推进合在一处 —— 与 T-087 `takeAmbientTurn` 同一条理由：分两次读，
 * "第几轮"与"该不该收尾"就有可能不一致）。
 *
 * 在 `talk` 的同步路径上被调用**恰好一次**；与 AI 开没开、成没成**无关**。
 * 若这次动作最终回滚，会话计数不回退（它是**表达的计数器**，不是世界事实 —— 与 T-087 同一取舍）。
 */
export function takeSocialTurn(
  world: WorldState,
  player: Player,
  npcId: string,
  playerText: string,
  opts: {
    pendingReveal: boolean;
    /** Action Gateway captures this before incrementing the current meeting. */
    hasMetBefore?: boolean;
    /** ★ T-233：这一句的对话摘要话题键（`chatMemoKeyOf`；按钮搭话 / 缺省 ⇒ 不记）—— 只进本场记账，不参与决策 */
    memoKey?: string | null;
  }
): SocialTurn {
  const m = sessionsOf(world);
  const key = socialSessionKey(player.id, npcId);
  const now = tickOf(world);
  const st = world.npc[npcId];
  const npcLoc = st?.loc ?? player.loc;
  const def = npcDefOf(world, npcId);
  const tier = (def?.tier ?? 0) as NpcTier;
  const relation = st ? relationOf(st, player.id) : normalizeRelationVec(null);
  const personality = personalityOf(world, npcId);
  const duty = dutyOf(world, npcId);
  const familiar = familiarityOf(relation);

  let s = m.get(key);
  /* ★ T-116：上一次跟你说话是哪一刻（旧会话作废前的最后一次交互）—— 开场只提那之后的旧事 */
  const lastTalkAt = s ? s.lastInteractionAt : null;
  let budget: SocialBudget | null = null;
  if (!s || !sessionAlive(s, now, npcLoc)) {
    /* ★ T-233：旧的那场作废了还没上报（闲置 / 他走开，没赶上主动扫描）⇒ 先报它 */
    if (s && !s.ended) reportEnd(world, s, lapseReasonOf(s, now), lapseEndedAt(s, now));
    budget = calculateSocialBudget({ tier, personality, relation, busy: duty.busy, night: duty.night });
    s = {
      npcId, playerId: player.id, startedAt: now, turnCount: 0, lastInteractionAt: now,
      repeatedTopicCount: 0, budget: budget.budget, remainingPatience: budget.budget,
      loc: npcLoc, askedBack: 0, cueShown: false, ended: false, pester: 0,
      typed: 0, topics: [], held: false, reported: false
    };
  }
  /* ★ T-233：扫描报过"他走开了"、他又在 TTL 内回来 ⇒ 行为层照旧接着这场，记账另起一场 */
  reopenRecord(s, now);
  const isNewSession = s.turnCount === 0 && !s.ended;

  const topic = topicOf(playerText);
  if (!s.ended && topic) {
    const lvl = repeatLevel(s.lastTopic, topic);
    s.repeatedTopicCount = lvl === 0 ? 0 : s.repeatedTopicCount + lvl;
    s.lastTopic = topic.key;
  }

  const verdict = decideSocial({
    ended: s.ended,
    remainingBefore: s.remainingPatience,
    topic,
    repeated: s.ended ? 0 : s.repeatedTopicCount,
    relation,
    personality,
    busy: duty.busy,
    night: duty.night,
    pendingReveal: opts.pendingReveal,
    turnIndex: s.turnCount + 1,
    askedBack: s.askedBack
  });

  let cue = false;
  if (verdict.afterEnd) {
    s.pester++;
    s.lastInteractionAt = Math.max(s.lastInteractionAt, now);
  } else if (verdict.decision === 'END_CONVERSATION') {
    s.turnCount++;
    s.ended = true;
    s.endReason = verdict.endReason;
    s.endedAt = now;
    s.remainingPatience = 0;
    s.lastInteractionAt = now;
    /* ★ T-233：收尾这一句也算本场（他没细说）；随即上报 —— 每场至多一次 */
    noteTopic(s, opts.memoKey, true);
    reportEnd(world, s, 'end_conversation', now);
  } else {
    noteTopic(s, opts.memoKey, verdict.decision === 'DEFLECT' || verdict.decision === 'REFUSE');
    s.turnCount++;
    s.remainingPatience = verdict.remainingAfter;
    s.lastInteractionAt = now;
    if (verdict.decision === 'ASK_BACK') s.askedBack++;
    /* 第一句就露不耐烦太生硬：至少答过一次之后才提示 */
    if (!s.cueShown && s.turnCount >= 2 && s.remainingPatience <= SOCIAL_CUE_AT) { s.cueShown = true; cue = true; }
  }

  /* 触碰即挪到最后（淘汰按"最久未动"） */
  m.delete(key);
  m.set(key, s);
  evict(world, m);

  const metBefore=opts.hasMetBefore!==false||memoryOf(world,npcId).some(m=>m.about===player.id&&(RECALL_LINES[m.what]!==undefined||m.what==='他和我搭过话。'));
  const greet: SocialTurn['greet'] = !metBefore || !isNewSession || verdict.decision === 'END_CONVERSATION'
    ? 'none'
    : familiar === 'wary' ? 'wary'
      : familiar === 'friend' ? 'warm'
        : familiar === 'acquaintance' ? 'nod' : 'none';
  /* ★ T-116：提旧事从"熟人"放宽到"面熟"；面熟的人不寒暄，开口就是那件事（认出你已在这句话里）。
     心里挂着一件这回要说的事（话题 / 道谢，`pendingReveal`）⇒ 这回不提旧事：先说那件 ——
     否则刚帮完他，会先听到"上回那件事，多亏了你"、紧接着又是一遍道谢。 */
  const recall = (greet === 'warm' || greet === 'nod') && !opts.pendingReveal
    ? recallOf(world, npcId, player.id, lastTalkAt) : null;
  const recallLine = recall ? RECALL_LINES[recall] ?? '' : '';
  const opener = greet === 'warm'
    ? pickLine(world, GREET_LINES.warm, s.npcId, s.playerId, s.startedAt, 'greet') + recallLine
    : recallLine || null;

  return { verdict, session: { ...s, topics: [...s.topics] }, duty, isNewSession, budget, greet, recall, opener, cue, familiar, relation, topic };
}

/** 记下"他谈完之后走了"（离场由调用方执行；这里只改会话上的标记） */
export function markSocialDeparted(world: WorldState, playerId: string, npcId: string): void {
  const s = sessionsOf(world).get(socialSessionKey(playerId, npcId));
  if (s) s.departed = true;
}

/* ============================================================================
 * 七、给 AI 的提示（只装"已经决定好的事"）
 * ========================================================================== */

/** 剩余耐心的档位（不下发数字） */
export function patienceLevelOf(remaining: number): SocialCue['patience'] {
  if (remaining >= 3) return 'high';
  if (remaining >= 1) return 'mid';
  return 'low';
}

/**
 * 这一轮最多能带几条"他自己知道的事"进 prompt —— **关系只收窄、不放宽**：
 * REVEAL 给满（2）· 正常答话熟人 1 / 生人 0 · 岔开 / 婉拒 0。
 * 上限仍是 Knowledge 本身（他不知道的，关系再好也给不出来）。
 */
export function knownLimitOf(decision: SocialDecision, familiar: SocialCue['familiar']): number {
  if (decision === 'REVEAL') return 2;
  if (decision === 'DEFLECT' || decision === 'REFUSE' || decision === 'END_CONVERSATION') return 0;
  return familiar === 'friend' || familiar === 'acquaintance' ? 1 : 0;
}

/** 把一轮的结果收成交给 AI 的 `SocialCue`（收尾 / 碰壁不会走到 AI，调用方保证） */
export function socialCueOf(turn: SocialTurn): SocialCue {
  const d = turn.verdict.decision;
  return {
    decision: d === 'END_CONVERSATION' ? 'REFUSE' : d,
    patience: patienceLevelOf(turn.session.remainingPatience),
    duty: turn.duty.duty,
    familiar: turn.familiar,
    knownLimit: knownLimitOf(d, turn.familiar),
    /* ★ T-116：开场那句规则层已经说了 ⇒ 告诉 AI（它接着说、不重复）；提到的旧事进 about_you */
    ...(turn.opener ? { opener: turn.opener } : {}),
    ...(turn.recall ? { recall: turn.recall } : {})
  };
}

/* ============================================================================
 * 八、规则层台词（确定性选句 —— 不碰 Math.random）
 * ========================================================================== */

function pickLine(world: WorldState, list: readonly string[], ...salt: Array<string | number>): string {
  if (!list.length) return '';
  const r = (hashSeed(worldSeedOf(world), 'social', ...salt) >>> 0) / 0x100000000;
  return pickAt(list, r);
}

function fill(tpl: string, name: string, dir = ''): string {
  return tpl.replace(/\{name\}/g, name).replace(/\{dir\}/g, dir);
}

/** 收尾那一句（他说的话，不含"⟨名字⟩ "前缀） */
export function closingLineOf(world: WorldState, turn: SocialTurn): string {
  const reason = turn.verdict.endReason ?? 'patience';
  const salt = [turn.session.npcId, turn.session.playerId, turn.session.startedAt, 'close'];
  if (reason === 'busy' || reason === 'patience') {
    return pickLine(world, CLOSING_BY_ROLE[turn.duty.role][reason], ...salt);
  }
  return pickLine(world, CLOSING_GENERIC[reason], ...salt);
}

/** 结束之后又来搭话（白描，含名字） */
export function brushOffLineOf(world: WorldState, turn: SocialTurn, name: string): string {
  const s = turn.session;
  const pool = turn.topic?.rude || s.endReason === 'rude'
    ? BRUSH_OFF.rude
    : s.pester >= 3 ? BRUSH_OFF.pester : BRUSH_OFF.generic;
  return fill(pickLine(world, pool, s.npcId, s.playerId, s.startedAt, 'brush', s.pester), name);
}

/** "不耐烦"提示（白描，含名字） */
export function impatienceCueOf(turn: SocialTurn, name: string): string {
  return fill(IMPATIENCE_CUE[turn.duty.role], name);
}

/**
 * ★ **规则态 REVEAL**（AI 关时"熟人多透露一点"的落点）：他压低声音，说一件**他确实知道**的事。
 *
 * - 来源只有 `knowledgeVisibleTo(world, npcId, playerId)`（T-092 隐私读口）——
 *   **关系不能绕过 Knowledge**：他不知道的，这里一个字也给不出来（⇒ `null`，调用方照常答话）；
 * - 取最重要、最新的一条（确定性排序，不掷骰）；截断到 `REVEAL_FACT_MAX_CHARS`。
 */
export function revealLineOf(world: WorldState, npcId: string, playerId: string): string | null {
  const list = knowledgeVisibleTo(world, npcId, playerId);
  if (!list.length) return null;
  const k = [...list].sort((a, b) => (b.importance - a.importance) || (b.learnedAt - a.learnedAt)
    || (a.perceived < b.perceived ? -1 : a.perceived > b.perceived ? 1 : 0))[0]!;
  const chars = Array.from((k.perceived ?? '').replace(/\s+/g, ' ').trim());
  if (!chars.length) return null;
  const fact = chars.length > REVEAL_FACT_MAX_CHARS ? chars.slice(0, REVEAL_FACT_MAX_CHARS).join('') + '…' : chars.join('');
  /*
   * ★ **T-187：他提这件事时，会带出"是谁告诉他的"，口吻按他对那人的交情分三档**
   * （信得过 / 一般 / 嘴碎 —— 见 `npc-ties.toneOf`，零 AI、确定性）。
   *
   * 两条保守：
   *  · 指不出来源人（亲见 / 天下皆知 / 事件来源）⇒ **沿用原来的那一张模板**，行为零变化；
   *  · 取不到那人的名字 ⇒ 同上（绝不拿 id 去凑一句台词）。
   */
  const from = k.sourceRef.kind === 'npc' && typeof k.sourceRef.id === 'string' ? k.sourceRef.id : '';
  if (from !== '' && from !== npcId) {
    const who = npcDefOf(world, from)?.name ?? '';
    if (who !== '') {
      const pool = REVEAL_TONE_LINES[toneOf(world, npcId, from)];
      const tpl = pickLine(world, pool, npcId, playerId, from, k.learnedAt, 'reveal-tone');
      return tpl.replace(/\{who\}/g, who).replace(/\{fact\}/g, fact);
    }
  }
  return REVEAL_TEMPLATE.replace('{fact}', fact);
}

/**
 * 开场认人：`{ spoken }` 是他说的话，`{ narration }` 是白描（两者至多其一）。
 * ★ T-116：说出口的那句就是 `turn.opener`（在 `takeSocialTurn` 里定好，AI 载荷用同一句）。
 */
export function greetLineOf(world: WorldState, turn: SocialTurn, name: string): { spoken?: string; narration?: string } | null {
  const s = turn.session;
  const salt = [s.npcId, s.playerId, s.startedAt, 'greet'];
  if (turn.opener) return { spoken: turn.opener };
  if (turn.greet === 'nod') return { narration: fill(pickLine(world, GREET_LINES.nod, ...salt), name) };
  if (turn.greet === 'wary') return { narration: fill(pickLine(world, GREET_LINES.wary, ...salt), name) };
  return null;
}

/**
 * ★ **按决策改写规则台词**（AI 关着时就是玩家看到的那句；AI 开着时是它失败 / 超时的兜底）。
 *
 * - `DEFLECT` / `REFUSE` ⇒ **换掉**原台词（翻来覆去问，他不会把同一句再背一遍）；
 * - `ASK_BACK` ⇒ 原台词后面**补一句反问**；
 * - 其余 ⇒ 原台词不动（`REVEAL` 的原台词就是话题句或关键词命中的那句）。
 */
export function socialReplyText(world: WorldState, turn: SocialTurn, ruleReply: string): string {
  const s = turn.session;
  const salt = [s.npcId, s.playerId, s.startedAt, s.turnCount];
  const d = turn.verdict.decision;
  if (d === 'REFUSE') {
    const pool = turn.topic?.rude ? REFUSE_LINES.rude
      : s.repeatedTopicCount >= 3 ? REFUSE_LINES.repeat : REFUSE_LINES.generic;
    return pickLine(world, pool, ...salt, 'refuse');
  }
  if (d === 'DEFLECT') {
    /* ★ NPC-LIFE-B：生活层首批人物用自己的回避句（AI 开着时它同样是兜底台词） */
    const evade = lifeEvadeLine(s.npcId);
    if (evade) return evade;
    const pool = s.repeatedTopicCount >= 2 ? DEFLECT_LINES.generic : DEFLECT_LINES.private;
    return pickLine(world, pool, ...salt, 'deflect');
  }
  if (d === 'ASK_BACK') {
    const pool = turn.familiar === 'friend' ? ASK_BACK_LINES.familiar : ASK_BACK_LINES.stranger;
    return ruleReply + '（顿了顿）' + pickLine(world, pool, ...salt, 'ask');
  }
  return ruleReply;
}

/* ============================================================================
 * 九、M8-06 离场（结束谈话 ≠ 离开地点）
 * ========================================================================== */

import { partyNpcReserved } from './party/reservation.ts';

export interface DeparturePlan {
  /** `home` = 在外、回自己的地方；`onward` = 本来就在路上，接着走 */
  kind: 'home' | 'onward';
  dir: ExitDir;
  dest: string;
}

/**
 * ★ **谈完之后走不走**（纯判断，不改任何东西）。
 *
 * ```
 * 核心 NPC / 已离场 / 开场脚本未收束 / 找不到人       ⇒ 不走
 * 有归属地、此刻不在归属地（在别处串门）              ⇒ 回去（必走，朝归属地一步）
 * 本职会动身（赶路 / 砍柴 / 打猎 …）                  ⇒ 可能走（`lod.draw` 子种子 < 0.6）
 * 其余（坐商、守门的、乞儿、老道）                    ⇒ 留在原地（继续按世界 tick 行动）
 * ```
 */
export function shouldDepartAfterConversation(world: WorldState, npcId: string, seedSalt = 0): DeparturePlan | null {
  if (partyNpcReserved(world, npcId)) return null;
  const def = npcDefOf(world, npcId);
  const st = world.npc[npcId];
  if (!def || !st || st.departed === true || def.tier >= 3) return null;
  if (causalScriptPending(world, npcId)) return null;
  const here = LOCATIONS[st.loc];
  if (!here) return null;

  const roam = def.roam === true;
  const home = def.home ?? def.loc;
  if (!roam && st.loc !== home) {
    const step = stepToward(st.loc, home);
    return step ? { kind: 'home', dir: step.dir, dest: step.dest } : null;
  }
  /* 坐镇的人（D-133）在家谈完也不走 —— 与 `tickNpcMove` 的在家速率 0 同一条 */
  if (def.anchored === true || !socialProfileOf(world, npcId).departs) return null;

  const seq = evolutionSeqOf(world);
  if (draw(world, 'move', npcId, seq, 'social-depart:' + seedSalt) >= SOCIAL_DEPART_RATE) return null;
  const dirs = (Object.keys(here.exits) as ExitDir[]).filter((d) => here.exits[d]);
  if (!dirs.length) return null;
  const dir = pickAt(dirs, draw(world, 'move', npcId, seq, 'social-depart-exit:' + seedSalt));
  const dest = here.exits[dir];
  return dest ? { kind: 'onward', dir, dest } : null;
}

/**
 * ★ **执行离场**（唯一会改 NPC 位置的社交函数）—— 复用既有移动的三件套：
 * `stepToward` / 出口（寻路）· `markNpcChanged`（落盘）· `noteMoveEvaluated`（LOD 重排）。
 * 与 `tickNpcMove` / `execMoveTo` 改位置的写法**逐项相同**，不是第二套移动规则。
 *
 * 产出一条 `sys` · `scene` 的离场白描（落在**出发地**）：位置变化是世界事实，
 * 同地点的人都该看见。它**不带** `knowledgeSource`（T-092 缺省拒绝：一句白描不形成知识）。
 */
export function departAfterConversation(world: WorldState, npcId: string, plan: DeparturePlan): GameEvent[] {
  if (partyNpcReserved(world, npcId)) return [];
  const def = npcDefOf(world, npcId);
  const st = world.npc[npcId];
  if (!def || !st) return [];
  const from = st.loc;
  st.loc = plan.dest;
  st.moved++;
  markNpcChanged(world, npcId);
  noteMoveEvaluated(world, npcId, moveRateOf(def, st.loc));
  const tpl = plan.kind === 'home' ? DEPART_LINES.home : DEPART_LINES[socialProfileOf(world, npcId).role];
  return [{
    t: 'sys',
    text: fill(tpl, def.name, DIRNAME[plan.dir]),
    loc: from,
    audience: 'scene',
    npcId
  }];
}
