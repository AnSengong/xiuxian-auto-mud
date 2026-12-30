/**
 * **自由对话的上下文与确定性上界**（M5-F / T-081）。
 *
 * 依据：用户 2026-09-23 口径
 *   （"「最近几轮对话」必须像 knownFacts 一样有明确上界：固定条数 + 每轮字节上限 + 稳定排序，
 *    不得把全量对话历史丢给 Provider；聊天轮数远超上界时 payload 大小仍不超过既定上限，
 *    且截断策略可复现"）· 与 `cognition-runner.knownFactsOf` 同一条纪律。
 *
 * ============================================================================
 * 一、四条上界（**全部只写在这里一处**）
 * ============================================================================
 *
 * | 常量 | 值 | 管什么 |
 * |---|---|---|
 * | `DIALOGUE_MAX_TURNS` | 12 | 最多6来回；满载先淘汰新增的最旧历史，旧6句预算优先（D-NPC-MEMORY-WINDOW-01） |
 * | `DIALOGUE_TURN_MAX_CHARS` | 120 | **每一句**的字符上限（超过即截断，带省略号） |
 * | `DIALOGUE_MAX_KNOWN_FACTS` | 3 | 他能带进 prompt 的**自己的、与这一问相关的**知识条数（★ T-112：6 → 3） |
 * | `DIALOGUE_FACT_MAX_CHARS` | 80 | 每条知识的字符上限 |
 *
 * ★ T-236 / D-259：载荷其余各段的上界也都在第一节常量区（下表是**全部**字段的最坏预算，实测见 `t236` 上界测试）：
 *
 * | 字段 | 上界（字） | 改前 → 改后 | 最坏字节（含键名，改后实测） |
 * |---|---|---|---|
 * | `chapter_cue` | 2 × 48 | 2 × 60 → 2 × 48（`CHAPTER_CUE_VIEW_MAX_CHARS`） | ≈ 350 |
 * | `player` | 16 | 不截 → 16（`PLAYER_NAME_VIEW_MAX_CHARS`） | ≈ 60 |
 * | `player_says` | 120 | 200 → 120（`DIALOGUE_SAYS_MAX_CHARS`） | ≈ 376 |
 * | `fallback_reply` | 100 | 200 → 100（`FALLBACK_VIEW_MAX_CHARS`） | ≈ 319 |
 * | `history` | 最多12 × 120 | 6→12句；新增历史只用剩余预算 | 旧6句≈2330，新增最多≈2330，由8192B总上限收敛 |
 * | `known` | 3 × 80 | 不变 | ≈ 930 |
 * | `about_you` | 2 × 24 | 2 × 80 → 2 × 24（`ABOUT_YOU_MAX_CHARS`） | ≈ 160 |
 * | `past` | 3 × 60 | 不变（T-237 已收） | ≈ 584 |
 * | `self_facts` | 6 × 40 | 不变 | ≈ 922 |
 * | `memory`（新） | core 2 × 80 · recent 2 × (10 + 120) · older 4 × 20 | — | ≈ 1564 |
 * | `earlier` | 3 × 40 | 有摘要时不出（与 `memory.recent/older` 互斥） | ≈ 380（只在没有摘要时） |
 * | voice / social / npc / at / 其余 | — | 不变 | ≈ 450 |
 *
 * | `life / ties`（可选） | 2 × 60 / 1 × 60 | 超总预算先丢 ties，再逐条丢 life；不挤占原有必需字段 |
 * 原6句基线全部取满为8056B（含三区）；新增最多6句只使用剩余字节，超限先移除最旧新增句。
 * ⚠️ 加字段先在这张表上记账；`DIALOGUE_PAYLOAD_MAX_BYTES` = 8192 不许为了过线而调高。
 *
 * ⚠️ 这四条是**结构性**的：`recordTurn()` 在**写入时**就把每句截断到 120 字，
 * 于是"历史里存着一万字的句子、只在渲染时截断"这种"看着有界其实没界"的写法
 * 在本模块里**写不出来**。
 *
 * ============================================================================
 * 二、为什么历史住在内存里（不落库、不落 flags）
 * ============================================================================
 *
 * 与 Intent Queue / 展示通道同一条口径：它是**响应的表达**，不是世界事实。
 * 代价如实登记：**重启后"最近几轮"丢失**（玩家重新开口即重建）。
 * 换来的是：零迁移、零脏写、以及"这段历史永远不会变成权威数据"。
 *
 * ============================================================================
 * 三、截断必须**可复现**
 * ============================================================================
 *
 * `truncateText()` 是纯函数：按 **code point** 切（不劈开代理对），固定加 `…`。
 * 同一段历史截断两次 ⇒ 逐字节相同（有定向断言）；
 * 聊天轮数远超上界 ⇒ 载荷字节数仍 ≤ `DIALOGUE_PAYLOAD_MAX_BYTES`（有定向断言）。
 */
import type { KnowledgeSource, KnowledgeTopic, NpcKnowledgeView, NpcMemory, Player, SocialCue, WorldState } from '../domain/types.ts';
import { createHash } from 'node:crypto';
import { ch1ActionFactsOf, type Ch1ActionFacts } from '../domain/ch1-action-facts.ts';
import {npcTalkText} from '../domain/talk-input.ts';
import { factKeyOf } from '../domain/npc-intent.ts';
import { chapterCueOf } from './chapter-context.ts';
import { chapterPolicy, chapterSpoiler, chapterEvasion, guardChapterReply, filterChapterContext, strictChapterPolicy, type ChapterPolicy } from './chapter-guard.ts';
import { npcDefOf } from '../domain/npc-registry.ts';
import { npcViewOf, playerViewOf } from '../domain/ai-view.ts';
import { knowledgeVisibleTo } from '../domain/facts.ts';
import { relationBand, relationOf } from '../domain/relations.ts';
import { layerOf, memoryOf, TICKS_PER_DAY } from '../domain/npc-memory.ts';
/* ★ T-111：表达投影只读这两处（人格照旧来自 personalityOf；行当与说话习惯来自本职档案） */
import { dossierOf, personalityOf } from '../domain/npc-identity.ts';
import { describeLivingNpc } from '../domain/living-npc/index.ts';
import { socialProfileOf, topicOf, SOCIAL_IDLE_TTL_TICKS } from '../domain/social.ts';
import type { SocialRole } from '../domain/data/social.ts';
/* ★ T-112：实体名只取静态表的名字（不读世界真值） */
import { LOCATIONS, NPCS } from '../domain/world-data.ts';
/* ★ T-225：问起从前 / 追问时带作者写的来历；入宗消息说的是本人时改口 */
import { asksAboutPast, speakablePastOf } from '../domain/npc-past.ts';
import { admissionAboutListener } from '../domain/sect-admission.ts';
import { CHAT_MEMO, CHAT_MEMO_AGO } from '../domain/data/chat-memo.ts';
import { lifePersonaOf } from '../domain/data/life-persona.ts';
import { honorificGuidanceOf, npcAgeProfileOf, playerAgeViewOf } from '../domain/age-lifespan.ts';
import { townGazetteForLocation } from './town-gazette-service.ts';
import { sectAffairForLocation } from './dynamic-sects-service.ts';
import { publicGlobalCueLine } from './world-pulse.ts';

/* ============================================================================
 * 一、上界（唯一处）
 * ========================================================================== */

/** D-NPC-MEMORY-WINDOW-01：最多12句（6来回），新增历史不挤占原6句与事实预算。 */
export const DIALOGUE_MAX_TURNS = 12;
/** 满载时保留原窗口；仅新增的历史可以让位于已有载荷字段。 */
export const DIALOGUE_BASE_HISTORY_SENTENCES = 6;
export const DIALOGUE_TURN_MAX_CHARS = 120;
/** ★ T-112（D-142）：6 → 3 —— 只带和这一问相关的那几条（收紧，不是放宽；挑法见 `selectRelevantKnowledge`） */
export const DIALOGUE_MAX_KNOWN_FACTS = 3;
export const DIALOGUE_FACT_MAX_CHARS = 80;
/**
 * 玩家的原话与规则兜底台词各自的上限（写进载荷的那一份）—— ★ T-236 起**只作旧名保留**（= 输入框 maxlength 200），
 * 载荷里实际用下面两条更紧的上界。
 */
export const DIALOGUE_INPUT_MAX_CHARS = 200;
/**
 * ★ T-236 / D-259：载荷里 `player_says` 的上限 200 → 120 —— 与 `DIALOGUE_TURN_MAX_CHARS` 同口径：
 * 这句话派发后进历史桶时本来就只留 120 字（`recordTurn` 写入即截），下一轮模型看到的也是这 120 字。
 */
export const DIALOGUE_SAYS_MAX_CHARS = 120;
/**
 * ★ T-236 / D-259：载荷里 `fallback_reply` 的上限 200 → 100 —— 它在载荷里只是「语气参考 / 意思可以取自」，
 * 模型自己的回答硬上限就是 `REPLY_HARD_MAX_CHARS` = 100（提示词要 ≤60）；超过 100 字的参考它用不上。
 * ⚠️ 只截**载荷里那一份**：失败时真正上屏的兜底仍是 `req.ruleReply` 原句（runner 不读载荷），一字不丢。
 */
export const FALLBACK_VIEW_MAX_CHARS = 100;
/**
 * ★ T-236 / D-259：`about_you` 每条 80 → 40 —— 它的来源只有 `relations.ts` 规则表的固定句式，
 * 作者数据最长 14 字（「他在这儿碰上了一件不小的事。」）；24 字仍留 10 字余量。
 */
export const ABOUT_YOU_MAX_CHARS = 24;
/**
 * ★ T-236 / D-259：载荷里 `player`（玩家名）的上限 —— 原先不截。服务端起名校验 `NAME_MAX` = 8 字；
 * 取 16 给旧档 / 手改库留一倍余量（一个名字写满 50 字的输入此前能吃掉 150 B）。
 */
export const PLAYER_NAME_VIEW_MAX_CHARS = 16;
/**
 * ★ T-236 / D-259：载荷里每条 `chapter_cue` 60 → 48 字（`chapter-context` 那边仍按 60 产出，这里再收一次）。
 * 作者写的提示最长 42 字（掌柜两条），问心那条 = 14 + 心愿答句最长 15 + 9 = 38 字；48 一字不丢。
 */
export const CHAPTER_CUE_VIEW_MAX_CHARS = 48;
/**
 * ★ T-236 / D-253 / D-259：长期记忆三区（参数照 D-253，AnSen 2026-10-04 确认）。
 *   核心区：该 NPC 关于这名玩家的 **core 层**记忆（规则写入），固定显示，≤2 × 80 字；
 *   活跃区：最近两条对话摘要全文（`npc_player_memory.content` ≤120），前面加「多久以前」与可选「（印象）」；
 *   目录区：再往前四条只给标题（≤20）；更早的不进。
 */
export const MEMORY_CORE_MAX = 2;
export const MEMORY_CORE_MAX_CHARS = 80;
export const MEMORY_RECENT_MAX = 2;
export const MEMORY_RECENT_MAX_CHARS = 120;
export const MEMORY_OLDER_MAX = 4;
export const MEMORY_OLDER_MAX_CHARS = 20;
/** 活跃区一条的前缀上界（「早些时候（印象）：」= 10 字；渲染端整条再收一次到 正文 + 前缀） */
export const MEMORY_RECENT_PREFIX_MAX_CHARS = 10;
/** AI 摘要喂回时的口吻标记（提示词里讲了它的意思：大概印象、未必准） */
export const MEMORY_IMPRESSION_MARK = '（印象）';
/** 载荷字节上限（`Buffer.byteLength`；上面那些上界共同保证远小于它） */
export const DIALOGUE_PAYLOAD_MAX_BYTES = 8192;
/**
 * ★ T-225：载荷里 `past` 每段的字符上限（这里再截一次，不信快照）。
 * ★ T-237 / D-260：120 → 60 —— 给 `self_facts`（≤6 × 40 字 ≈ 0.9 KB）腾字节；作者写的过往实测最长 44 字
 * （55 套：former 7 / bio 42 / oldEvent 44），收到 60 现有数据一个字不丢。
 */
export const PAST_VIEW_MAX_CHARS = 60;
/** ★ T-237：载荷里 `self_facts` 的条数 / 每条字数上限（与 `domain/self-facts.SELF_FACTS` 同数；这里再收一次） */
export const SELF_FACTS_VIEW_MAX = 6;
export const SELF_FACT_VIEW_MAX_CHARS = 40;
/** 最终回答（AI 或兜底）的字符上限 —— 太长会淹没有效信息 */
export const DIALOGUE_REPLY_MAX_CHARS = 200;

/* ============================================================================
 * 二、纯函数：截断与稳定序
 * ========================================================================== */

/**
 * 按 **code point** 截断到 `max` 个字符（超出加 `…`）。**纯函数**。
 *
 * 为什么不用 `slice(0, n)`：那会按 UTF-16 码元切，碰上代理对（emoji 之类）
 * 会把一个字符劈成两半，产出非法字符串 —— 而这段文本要进 JSON 发上网。
 */
export function truncateText(s: string, max: number): string {
  const str = typeof s === 'string' ? s : '';
  const pts = Array.from(str);
  if (pts.length <= max) return str;
  return pts.slice(0, Math.max(0, max - 1)).join('') + '…';
}

/** 一句对话（载荷里的最小单位；★ T-232：上界按句计） */
export interface DialogueTurn {
  role: 'player' | 'npc';
  text: string;
}

/**
 * 把一串轮次**收敛成规范形态**（纯函数）：逐句截断 + 只留最近 N 句。
 *
 * 顺序语义是"**从旧到新**"（最旧的在前面，最新的在最后）—— 它承载语义，
 * 所以**不排序**，只做截尾（保留最近的）。
 */
export function truncateTurns(turns: readonly DialogueTurn[]): DialogueTurn[] {
  return turns
    .map((t) => ({ role: t.role, text: truncateText(t.text, DIALOGUE_TURN_MAX_CHARS) }))
    .slice(-DIALOGUE_MAX_TURNS);
}

/* ============================================================================
 * 三、内存历史（按 `playerId|npcId` 分桶，**每桶仍有上界**）
 * ========================================================================== */

/**
 * 历史桶的键：**玩家 + NPC 一对**（用户口径："排队只限制同一组玩家与 NPC"）。
 *
 * 为什么键里必须有玩家：同一个 NPC 对不同玩家说的最近几句话是不同的上下文；
 * 混在一个桶里会让 A 的对话出现在 B 的 prompt 里（串线）。
 */
export function dialogueHistoryKey(playerId: string, npcId: string): string {
  return playerId + '|' + npcId;
}

const BUCKETS = new Map<string, DialogueTurn[]>();
const TURN_SOURCE_HASHES = new WeakMap<DialogueTurn, Set<string>>();
const sourceHash = (text: string) => createHash('sha256').update(text).digest('hex');
export interface DialogueSessionScope {loc: string; tick: number; session: number}
const BUCKET_SCOPES = new Map<string, DialogueSessionScope>();
const BUCKET_GENERATIONS = new Map<string, number>();
const MAX_SCOPED_DIALOGUES = 2048;
let nextDialogueGeneration = 0;
export function dialogueSessionGeneration(key: string): number | undefined { return BUCKET_GENERATIONS.get(key); }
export function dialogueGenerationCurrent(key: string, generation: number | undefined): boolean {
  return generation === undefined || BUCKET_GENERATIONS.get(key) === generation;
}
const SESSION_IDLE_LIMIT = SOCIAL_IDLE_TTL_TICKS;
/** A quick authenticated reconnect can recover expression only, never a social session. */
export const DIALOGUE_RECONNECT_GRACE_MS = 60_000;
const PARKED_DIALOGUES = new Map<string, { scope: DialogueSessionScope; at: number; turns: DialogueTurn[] }>();
function pruneParkedDialogues(now: number): void {
  for (const [key, entry] of PARKED_DIALOGUES) {
    if (now < entry.at || now - entry.at > DIALOGUE_RECONNECT_GRACE_MS) PARKED_DIALOGUES.delete(key);
  }
}
/** Invalidate active generations immediately, including duplicate page-exit beacons. */
export function parkPlayerDialogueHistory(playerId: string, loc: string, now = Date.now()): void {
  pruneParkedDialogues(now);
  const prefix = playerId + '|';
  for (const [key, turns] of BUCKETS) {
    if (!key.startsWith(prefix)) continue;
    const scope = BUCKET_SCOPES.get(key);
    if (scope?.loc === loc && turns.length) {
      PARKED_DIALOGUES.delete(key);
      PARKED_DIALOGUES.set(key, {scope: {...scope}, at: now, turns: turns.map(turn => ({...turn}))});
    }
  }
  clearActivePlayerDialogueHistory(playerId);
  while (PARKED_DIALOGUES.size > MAX_SCOPED_DIALOGUES) PARKED_DIALOGUES.delete(PARKED_DIALOGUES.keys().next().value!);
}
/** Only this authenticated player, same place, <=60 real seconds and <=4 world ticks. */
export function resumePlayerDialogueHistory(playerId: string, loc: string, tick: number, now = Date.now()): void {
  pruneParkedDialogues(now);
  const prefix = playerId + '|';
  for (const [key, entry] of PARKED_DIALOGUES) {
    if (!key.startsWith(prefix)) continue;
    PARKED_DIALOGUES.delete(key);
    if (entry.scope.loc !== loc || tick < entry.scope.tick || tick - entry.scope.tick > SESSION_IDLE_LIMIT) continue;
    // Sentinel permits exactly the ordinary next-session synchronization. Old async
    // work retains its invalid generation and cannot edit the copied history.
    syncDialogueSession(key, {...entry.scope, session: -1});
    for (const turn of entry.turns) recordTurn(key, turn.role, turn.text);
  }
}
function sameDialogueScope(old: DialogueSessionScope | undefined, next: DialogueSessionScope): boolean {
  return !!old && old.loc === next.loc && old.session === next.session && next.tick >= old.tick && next.tick - old.tick <= SESSION_IDLE_LIMIT;
}
export function syncDialogueSession(key: string, scope: DialogueSessionScope): void {
  const old = BUCKET_SCOPES.get(key);
  const reset = !!old && !sameDialogueScope(old, scope) && !(old.session === -1 && old.loc === scope.loc
      && scope.tick >= old.tick && scope.tick - old.tick <= SESSION_IDLE_LIMIT);
  if (reset) BUCKETS.delete(key);
  if (reset || !BUCKET_GENERATIONS.has(key)) BUCKET_GENERATIONS.set(key, ++nextDialogueGeneration);
  BUCKET_SCOPES.delete(key);
  BUCKET_SCOPES.set(key, { ...scope });
  while (BUCKET_SCOPES.size > MAX_SCOPED_DIALOGUES) {
    const oldest = BUCKET_SCOPES.keys().next().value;
    if (oldest === undefined) break;
    BUCKET_SCOPES.delete(oldest); BUCKETS.delete(oldest); BUCKET_GENERATIONS.delete(oldest);
  }
}
export function answeringNpcQuestion(key: string, scope: DialogueSessionScope, text: string): boolean {
  if (!sameDialogueScope(BUCKET_SCOPES.get(key), scope) || !text.trim() || /[?？]/.test(text)
      || /为什么|为何|怎么|如何|哪里|哪儿|什么|多少|能否|可否|我要|我想|想要|请(?:帮|给|带|教|告诉)|购买|兑换|领取|接取|交付|报名|拜师|交易/.test(text)) return false;
  const last = recentTurnsOf(key).at(-1);
  return last?.role === 'npc' && /[?？][”"'」』）)\s]*$/.test(last.text);
}

/** 清空（新建 / 重置世界 / 测试夹具用 —— 与 `clearPresentation()` 同一个位置感） */
export function clearDialogueHistory(): void {
  BUCKETS.clear();
  BUCKET_SCOPES.clear();
  BUCKET_GENERATIONS.clear();
  PARKED_DIALOGUES.clear();
}

/** A player's presence or location changed: leave other players' histories intact. */
export function clearPlayerDialogueHistory(playerId: string): void {
  clearActivePlayerDialogueHistory(playerId);
  const prefix = playerId + '|';
  for (const key of PARKED_DIALOGUES.keys()) if (key.startsWith(prefix)) PARKED_DIALOGUES.delete(key);
}
function clearActivePlayerDialogueHistory(playerId: string): void {
  const prefix = playerId + '|';
  for (const key of BUCKETS.keys()) if (key.startsWith(prefix)) BUCKETS.delete(key);
  for (const key of BUCKET_SCOPES.keys()) if (key.startsWith(prefix)) BUCKET_SCOPES.delete(key);
  for (const key of BUCKET_GENERATIONS.keys()) if (key.startsWith(prefix)) BUCKET_GENERATIONS.delete(key);
}

/** 记一轮（**写入时就截断**，于是桶本身天然有界） */
export function recordTurn(key: string, role: DialogueTurn['role'], text: string): void {
  if (!key) return;
  const body = truncateText((text ?? '').trim(), DIALOGUE_TURN_MAX_CHARS);
  if (!body) return;
  let bucket = BUCKETS.get(key);
  if (!bucket) { bucket = []; BUCKETS.set(key, bucket); }
  bucket.push({ role, text: body });
  /* 保留上界的两倍（给本轮留余量），渲染时收敛到12句；桶最多24句。 */
  while (bucket.length > DIALOGUE_MAX_TURNS * 2) bucket.shift();
}

/** Update only the exact still-live turn, never a newer session or a recycled event id. */
export function recordTrackedTurn(key: string, role: DialogueTurn['role'], text: string, sourceLines: readonly string[] = []): (text: string) => void {
  recordTurn(key, role, text);
  const turn = BUCKETS.get(key)?.at(-1);
  if (turn && sourceLines.length) TURN_SOURCE_HASHES.set(turn, new Set(sourceLines.map(sourceHash)));
  return (next: string) => {
    if (!turn || !BUCKETS.get(key)?.includes(turn)) return;
    const body = truncateText((next ?? '').trim(), DIALOGUE_TURN_MAX_CHARS);
    if (body) turn.text = body;
  };
}

export function latestNpcTurnContainsSource(key: string, line: string): boolean {
  const turn = BUCKETS.get(key)?.at(-1);
  return !!turn && turn.role === 'npc' && (TURN_SOURCE_HASHES.get(turn)?.has(sourceHash(line))
    || turn.text === truncateText(line.trim(), DIALOGUE_TURN_MAX_CHARS));
}

/** 读出该桶的**只读副本**（从旧到新；**不交可变引用** —— 与 `knownFactsOf` 同一条纪律） */
export function recentTurnsOf(key: string): DialogueTurn[] {
  const bucket = BUCKETS.get(key);
  if (!Array.isArray(bucket)) return [];
  return truncateTurns(bucket);
}

/**
 * ★ T-116：这一轮开场规则层**已经说出口**的那句（`SocialCue.opener`）作为**他自己的上一句**接在历史末尾 ——
 * 只进本次载荷，不写历史桶。
 *
 * 为什么放 history 而不是另起一个键：真 Provider 实测（`artifacts/t116-t117-recall-trace/`），
 * 另起键（`opened` / `you_just_said`）时模型把"多亏了你"读成对方在谢它，回"客官客气了"（9/10）；
 * 作为它自己的上一句放进 history 就几乎不会（1/30 —— 模型本来就懂 history 里 `npc` 是自己）。见 D-145 §2。
 */
export function historyWithOpener(history: readonly DialogueTurn[], opener: string | undefined): DialogueTurn[] {
  return opener ? [...history, { role: 'npc', text: opener }] : [...history];
}

/** 诊断用：当前有多少个桶（探针/测试看"有没有泄漏式增长"） */
export function dialogueBucketCount(): number {
  return BUCKETS.size;
}

/* ============================================================================
 * 四、他自己的知识（**只给自己的、有上界、稳定排序**）
 * ========================================================================== */

/**
 * 这个 NPC **自己**当前知道的事（只读副本，确定性排序，带上界）。
 *
 * 排序：`importance` 降序 → 规范化 `FactRef` 升序（同分不随机）。
 * 与 `cognition-runner.knownFactsOf` 是**同一条口径**，只是上界更小
 * （对话比认知更不需要一堆知识：它只要"他该知道的"那几条）。
 */
export function knownFactsForReply(world: WorldState, npcId: string, viewerId: string | null): NpcKnowledgeView[] {
  /* ★ T-092：只经唯一读口 `knowledgeVisibleTo` —— 旧知识（无 origin）不给、
     别的玩家的事迹不给（D-115 §3）。`viewerId` 必填：漏传在类型上写不出来。 */
  const list = knowledgeVisibleTo(world, npcId, viewerId);
  if (!list.length) return [];
  return [...list]
    .sort((a, b) => (b.importance - a.importance) || (factKeyOf(a.ref) < factKeyOf(b.ref) ? -1 : 1))
    .slice(0, DIALOGUE_MAX_KNOWN_FACTS)
    .map((k) => Object.freeze({ ...k, ref: Object.freeze({ ...k.ref }), sourceRef: Object.freeze({ ...k.sourceRef }) }));
}

/* ============================================================================
 * ★ T-111（MIN-CHAT-01，D-141）：表达投影 —— `npc_reply` 与 Ambient 两条链路共用
 * ========================================================================== */

/** `voice.hint` 的字符上限（作者表里的句子本来就短；这是结构性上界） */
export const VOICE_HINT_MAX_CHARS = 48;

/** 行当（`SocialRole` 闭集）的中文叫法 */
const ROLE_LABEL: Readonly<Record<SocialRole, string>> = {
  shopkeeper: '坐商', craftsman: '手艺人', laborer: '干力气活的', traveler: '赶路的',
  wanderer: '游民', hunter: '猎户', recluse: '修道人', official: '当差的', local: '本地人'
};
/** 说话方式（`SPEECH_STYLE_POOL` 闭集）的中文叫法；表外的值 ⇒ 不下发（不猜） */
export const SPEECH_STYLE_LABEL: Readonly<Record<string, string>> = {
  concise: '简短', polite: '客气', rustic: '土白', scholarly: '文绉绉', blunt: '直冲', evasive: '含糊',
  /* ★ T-192 v2（必须覆盖整张表，有断言） */
  longwinded: '絮叨', joking: '爱打趣', sharp_tongued: '刻薄', soft: '软和', proverbial: '爱说老话', halting: '磕巴'
};
/** 性情（`TEMPERAMENT_POOL` 闭集）的中文叫法；表外的值 ⇒ 不下发 */
export const TEMPERAMENT_LABEL: Readonly<Record<string, string>> = {
  calm: '平和', warm: '温热', cold: '冷淡', irritable: '躁', sly: '圆滑',
  /* ★ T-192 v2 */
  cheerful: '爽朗', gloomy: '阴郁', mild: '温吞', haughty: '傲', restless: '急'
};

/** 载荷里的 `voice`：只管"怎么说"，不含任何事实 */
export interface VoiceView {
  /** 行当（本职档案的 role） */
  role: string;
  /** 说话方式（人格的 `speechStyle`） */
  speech_style?: string;
  /** 性情（人格的 `temperament`） */
  temperament?: string;
  /** 这一行的称呼 / 用词习惯（作者写的 `speechHint`，≤ `VOICE_HINT_MAX_CHARS` 字） */
  hint?: string;
}

/**
 * 这个 NPC **怎么说话**的小型只读投影（纯读、确定性）。
 *
 * 只取四样：行当 · 说话方式 · 性情 · 作者写的说话习惯。**不带**完整人格对象
 * （traits / values / coreDrives / coreFears …）、`desc`、台词库、出身年龄、关系、知识 ——
 * 那些要么与"怎么说"无关，要么各有自己的权限边界（关系只给本人、知识只给他知道的）。
 * 人格来源照旧（快照 > 作者 > seed 派生）：这里**不生成、不覆盖**。
 * 冷热不写死在这里：`temperament` 是底色，载荷里的 `social.familiar` 决定对这个人的冷热。
 */
export function voiceOf(world: WorldState, npcId: string, player?: Player): VoiceView {
  const profile = socialProfileOf(world, npcId);
  const persona = personalityOf(world, npcId);
  /* ★ T-226：李慕白没有社交档案（走剧情分支，不进社交层），缺省会投影成「本地人」—— 单独给他行当 */
  const out: VoiceView = { role: npcId === 'limubai' ? '剑客' : ROLE_LABEL[profile.role] ?? ROLE_LABEL.local };
  const style = persona ? SPEECH_STYLE_LABEL[persona.speechStyle] : undefined;
  const temper = persona ? TEMPERAMENT_LABEL[persona.temperament] : undefined;
  if (style) out.speech_style = style;
  if (temper) out.temperament = temper;
  const limit = !player ? '' : npcId === 'wangzhanggui' && !player.flags.chapter1?.caseDeep ? '不说封材。' : npcId === 'kaohe_zhanglao' ? '不解释自己，不透露签收单。' : npcId === 'limubai' ? '话极少，常一两句便住口。不说自己为什么下山，不说当年与谁比剑。' : '';
  /* ★ NPC-LIFE-B：作者 speechHint 缺省时，用生活层人物表或动态落户档案的口吻提示（只管怎么说；作者原文优先） */
  const dossier = dossierOf(world, npcId);
  const hint = profile.speechHint ?? lifePersonaOf(npcId)?.hint ?? dossier?.speechStyle;
  if (hint || limit) out.hint = truncateText(limit + (hint ?? ''), VOICE_HINT_MAX_CHARS);
  return out;
}

/* ============================================================================
 * ★ T-112（MIN-CHAT-02，D-142）：按当前问题挑知识与本人记忆（纯读 · 确定性 · 不改入参）
 *
 * 顺序写死（这是本节的全部要点）：
 *
 * ```
 * knowledgeVisibleTo(world, npcId, playerId)   ← 权限：他知道的、这个玩家可以听的
 *   → 相关性过滤 / 排序（本节）                  ← 在**全部**合法知识上挑，不是先取重要度前 N 条再找
 *   → 条数与字数截断
 * ```
 *
 * 只用简单规则：小型别名表 · 已有 `topic` / `FactRef` / `sourceEventId` · 文本二字词重合 ·
 * 得知时间 · 重要度。没有检索平台、没有索引字段；数据不够就少给或不给。
 * ========================================================================== */

/**
 * 话题别名（小表）：问句里出现这些词 ⇒ 挑他**已有的**、带这些 `topic` 的知识。
 * ⚠️ 只用于**挑选**，不产生知识：他不知道，世界上有异兽也进不来（来源仍只有 `knowledgeVisibleTo`）。
 */
const TOPIC_ALIASES: ReadonlyArray<{ words: readonly string[]; topics: readonly KnowledgeTopic[] }> = [
  { words: ['青眼猞猁', '猞猁', '异兽', '吃羊', '爪印'], topics: ['beast_threat', 'beast_threat_cleared'] }
];

/**
 * 实体名分组：一位静态卡司的整名与 `·` 两段、一个地点名（≥ 2 字）。只读静态表。
 * `owner` 记下是哪位卡司 —— 玩家开口先叫一声对方的名字（"玄清子，最近有什么事？"）
 * 不算"点名了具体的人"，否则一句宽泛打听会因为称呼被误判成实体问题。
 */
const ENTITY_GROUPS: ReadonlyArray<{ owner: string | null; terms: readonly string[] }> = (() => {
  const groups: Array<{ owner: string | null; terms: string[] }> = [];
  for (const [id, d] of Object.entries(NPCS)) {
    const terms = [...new Set([d.name, ...d.name.split('·')])].filter((t) => Array.from(t).length >= 2);
    if (terms.length) groups.push({ owner: id, terms });
  }
  for (const L of Object.values(LOCATIONS)) if (Array.from(L.name).length >= 2) groups.push({ owner: null, terms: [L.name] });
  return groups;
})();

/**
 * 文本匹配时**不算数**的二字词：问句里的虚词 / 泛词 / 宽泛打听的套话。
 * 不收它们，"什么""知道""最近"就会把一堆无关知识拉进来（宽泛问题另走 `broad` 那条路）。
 */
const STOP_BIGRAMS: ReadonlySet<string> = new Set([
  '什么', '么事', '么的', '么样', '怎么', '怎样', '为何', '为什', '如何', '是否', '是不', '不是', '有没', '没有',
  '有什', '有人', '可曾', '曾经', '知道', '道吗', '你知', '听说', '说说', '告诉', '请问', '一下', '一个', '一些',
  '这个', '那个', '这些', '那些', '这里', '那里', '这儿', '那儿', '哪里', '哪儿', '在哪', '现在', '今天', '昨天',
  '最近', '近来', '近日', '这几', '几天', '镇上', '事情', '的事', '出了', '了什', '发生', '消息', '传闻', '新鲜',
  '动静', '风声', '你们', '我们', '他们', '好像', '可以', '还在', '大事', '小事', '怪事', '了一'
]);

/** 问"还记不记得我"这类关系问题 ⇒ 关于本人的记忆都算相关 */
const ABOUT_ME_CUES: readonly string[] = ['记得', '认得', '认识我', '见过我', '上次', '上回'];

/**
 * 记忆的主题小表：问句带 `cues` 之一，且记忆句式含 `marks` 之一 ⇒ 这条记忆与这一问相关。
 * 记忆的 `what` 是 `relations.ts` 的固定句式（不含人名地名），所以不做自由文本匹配。
 */
const MEMORY_THEMES: ReadonlyArray<{ cues: readonly string[]; marks: readonly string[] }> = [
  { cues: ['买', '卖', '生意', '价钱', '多少钱'], marks: ['买卖'] },
  { cues: ['托付', '委托', '差事', '帮忙', '办成', '答应'], marks: ['托付', '应下', '帮过', '守约'] },
  { cues: ['动手', '打架', '打我', '威胁', '结怨', '恩怨'], marks: ['动了手', '威胁', '结怨', '失约'] },
  { cues: ['搭话', '说过话', '聊过', '来信', '重逢', '奇遇', '相助', '救过'], marks: ['搭过话', '帮过', '往来', '来见过'] }
];

/** 连续两个汉字组成的词（去掉停用词）—— 文本相关性的唯一口径 */
export function contentBigramsOf(text: string): Set<string> {
  const cs = Array.from(typeof text === 'string' ? text : '');
  const out = new Set<string>();
  for (let i = 0; i + 1 < cs.length; i++) {
    const a = cs[i]!;
    const b = cs[i + 1]!;
    if (!/[一-鿿]/.test(a) || !/[一-鿿]/.test(b)) continue;
    const bg = a + b;
    if (!STOP_BIGRAMS.has(bg)) out.add(bg);
  }
  return out;
}

/** 一句问话里能读出的东西（纯函数） */
export interface QueryShape {
  /** 别名表命中的话题 */
  topics: ReadonlySet<KnowledgeTopic>;
  /** 命中的话题别名本身（知识文本里出现同一个词也算相关） */
  topicWords: readonly string[];
  /** 命中的实体名分组 */
  groups: ReadonlyArray<readonly string[]>;
  /** 内容二字词 */
  bigrams: ReadonlySet<string>;
  /** 点名了具体的话题或实体 ⇒ 只给相关的，**不拿无关知识凑数** */
  specific: boolean;
  /** 宽泛打听（"最近镇上有什么事"）—— 口径复用社交层的 `topicOf`，不另立一套 */
  broad: boolean;
  /** 问的是"你还记不记得我" */
  aboutMe: boolean;
}

/** `speakerId`：正在答话的 NPC（他自己的名字不算实体点名） */
export function queryShapeOf(text: string, speakerId?: string): QueryShape {
  const q = typeof text === 'string' ? text : '';
  const topics = new Set<KnowledgeTopic>();
  const topicWords: string[] = [];
  for (const a of TOPIC_ALIASES) {
    const hit = a.words.filter((w) => q.includes(w));
    if (hit.length) { for (const t of a.topics) topics.add(t); topicWords.push(...hit); }
  }
  const groups = ENTITY_GROUPS
    .filter((g) => g.owner === null || g.owner !== speakerId)
    .filter((g) => g.terms.some((t) => q.includes(t)))
    .map((g) => g.terms);
  return {
    topics,
    topicWords,
    groups,
    bigrams: contentBigramsOf(q),
    specific: topics.size > 0 || groups.length > 0,
    broad: topicOf(q)?.kind === 'rumor',
    aboutMe: ABOUT_ME_CUES.some((c) => q.includes(c))
  };
}

/** 一条知识与这一问的相关分（0 = 不相关）。话题 > 实体 > 文本重合 */
function knowledgeRelevance(k: NpcKnowledgeView, q: QueryShape): number {
  const text = typeof k.perceived === 'string' ? k.perceived : '';
  let s = 0;
  if (k.topic && q.topics.has(k.topic)) s += 100;
  if (q.topicWords.some((w) => text.includes(w))) s += 50;
  for (const g of q.groups) if (g.some((t) => text.includes(t))) s += 50;
  for (const bg of contentBigramsOf(text)) if (q.bigrams.has(bg)) s += 10;
  return s;
}

/** 完全确定的兜底序：规范化 FactRef → 来源事件 → 说法 → 来源类型（与数组原顺序无关） */
function knowledgeTieBreak(a: NpcKnowledgeView, b: NpcKnowledgeView): number {
  const ka = factKeyOf(a.ref) + '|' + String(a.sourceEventId ?? '') + '|' + a.perceived + '|' + a.sourceType;
  const kb = factKeyOf(b.ref) + '|' + String(b.sourceEventId ?? '') + '|' + b.perceived + '|' + b.sourceType;
  return ka < kb ? -1 : ka > kb ? 1 : 0;
}

export interface KnowledgePick {
  /** 按这一问挑出来的（只读副本，已截断到 `limit`） */
  known: NpcKnowledgeView[];
  /** 走了哪条路：`relevant` 相关 · `broad` 宽泛打听 · `none` 不带（诊断 / 断言用） */
  mode: 'relevant' | 'broad' | 'none';
}

/**
 * ★ **从一份已经过权限的知识里，按这一问挑出至多 `limit` 条**（纯函数；不改入参）。
 *
 * ```
 * 有相关的（话题 / 实体 / 文本重合）        ⇒ 只给相关的：相关分高 → 得知新 → 重要度高 → 兜底序
 * 点名了具体话题 / 实体，但他没有相关的     ⇒ 不给（不拿无关的高重要度知识凑数）
 * 宽泛打听，或规则已决定"多透露一点"（REVEAL）⇒ 当地线索（说法里提到此地）→ 得知新 → 重要度高 → 兜底序
 * 其余（寒暄、问价、问路……）              ⇒ 不给
 * ```
 *
 * ⚠️ "当地线索"只看**说法里有没有此地的名字** —— `learnedLoc` 是**得知**地点，不是事发地点，这里不用它。
 * ⚠️ 同一件事的"出事"与"已了结"都在时，得知新的排前面；两条都带上 `state`，由对端按"以已了结为准"说。
 */
export function selectRelevantKnowledge(
  list: readonly NpcKnowledgeView[],
  question: string,
  opts: { loc: string; reveal: boolean; limit: number; speakerId?: string }
): KnowledgePick {
  const limit = Math.max(0, Math.trunc(opts.limit));
  if (!list.length || limit === 0) return { known: [], mode: 'none' };
  const q = queryShapeOf(question, opts.speakerId);
  const freeze = (k: NpcKnowledgeView): NpcKnowledgeView =>
    Object.freeze({ ...k, ref: Object.freeze({ ...k.ref }), sourceRef: Object.freeze({ ...k.sourceRef }) });

  const scored = list.map((k) => ({ k, s: knowledgeRelevance(k, q) })).filter((x) => x.s > 0);
  if (scored.length) {
    scored.sort((a, b) => (b.s - a.s) || (b.k.learnedAt - a.k.learnedAt) || (b.k.importance - a.k.importance)
      || knowledgeTieBreak(a.k, b.k));
    return { known: scored.slice(0, limit).map((x) => freeze(x.k)), mode: 'relevant' };
  }
  if (q.specific) return { known: [], mode: 'none' };
  if (!q.broad && !opts.reveal) return { known: [], mode: 'none' };

  const here = LOCATIONS[opts.loc]?.name ?? '';
  const local = (k: NpcKnowledgeView): number => (here && k.perceived.includes(here) ? 1 : 0);
  const broad = [...list].sort((a, b) => (local(b) - local(a)) || (b.learnedAt - a.learnedAt)
    || (b.importance - a.importance) || knowledgeTieBreak(a, b));
  return { known: broad.slice(0, limit).map(freeze), mode: 'broad' };
}

/** 读世界的那一层：权限读口 → `selectRelevantKnowledge`（先权限、后相关、最后截断） */
export function relevantKnownFor(
  world: WorldState,
  npcId: string,
  viewerId: string | null,
  opts: { question: string; loc: string; reveal: boolean; limit: number; chapter?: ChapterPolicy }
): KnowledgePick {
  const visible = knowledgeVisibleTo(world, npcId, viewerId).filter(k => !opts.chapter || !chapterSpoiler(opts.chapter, k.perceived));
  return selectRelevantKnowledge(visible, opts.question, { ...opts, speakerId: npcId });
}

/** 知识的来源类型 → 载荷里的 `via`（听来的事不能被说成亲眼所见） */
export const VIA_LABEL: Readonly<Record<KnowledgeSource, string>> = {
  observed: '亲见', heard: '听说', rumor: '传闻', inferred: '推断', public: '众所周知'
};
/** 话题 → 载荷里的 `state`（区分"出了事"与"已经了结"） */
const STATE_LABEL: Readonly<Record<KnowledgeTopic, string>> = {
  beast_threat: '出事', beast_threat_cleared: '已了结', sect_admission: '已入宗'
};

/** 载荷里的一条知识（两条链路共用）：规范化 ref · 截断后的说法 · 来源 · 处境（有才带） */
export interface KnownItem { ref: string; text: string; via?: string; state?: string }

export function knownItemOf(k: NpcKnowledgeView, maxChars: number): KnownItem {
  const item: KnownItem = { ref: factKeyOf(k.ref), text: truncateText(k.perceived, maxChars) };
  const via = VIA_LABEL[k.sourceType];
  if (via) item.via = via;
  const state = k.topic ? STATE_LABEL[k.topic] : undefined;
  if (state) item.state = state;
  return item;
}

/* ============================================================================
 * ★ T-225：追问与过往（T-223 真人复核：「NPC 职业口吻稳定，但经历与追问承接偏弱」）
 *
 * 两个根因都在载荷里：
 *   ① 问「说说你的经历」—— 载荷里**没有**他的来历，提示词又不许新增事实 ⇒ 只能推说"哪有什么经历好讲"；
 *   ② 问「你为什么这样想」—— history 在，但模型更贴 fallback_reply（一句与上文无关的日常台词）⇒ 另起话头。
 * 于是：问起从前或追问时带 `past`（作者写的，三段各 ≤ `PAST_VIEW_MAX_CHARS`），追问时带 `follow_up`。
 * 平常寒暄**不带** past —— 带了模型会句句往身世上扯。
 * ========================================================================== */

/** 追问的口头标记（只看玩家这一句；没有他说过的话时不算追问） */
const FOLLOW_UP_CUES: readonly string[] = [
  '为什么', '为何', '怎么说', '什么意思', '何出此言', '此话怎讲', '怎么讲', '怎么会',
  '接着说', '接着刚才', '然后呢', '后来呢', '后来怎样', '后来怎么', '刚才', '方才',
  '怎么回事', '怎么一回事', '是什么意思', '刚说', '刚刚说'
];

/** 玩家这一句是不是在接着 NPC 上一句追问（纯函数） */
export function isFollowUp(text: string, history: readonly DialogueTurn[]): boolean {
  const t = typeof text === 'string' ? text : '';
  return history.some((h) => h.role === 'npc') && FOLLOW_UP_CUES.some((c) => t.includes(c));
}

/** 载荷里的 `past`（他自己的来历；不含 `tell` —— 被问起从前时那句已经是 fallback_reply） */
export interface PastView { former: string; bio: string; old_event: string }

/* ============================================================================
 * 五、载荷渲染（**唯一实现**；加字段必须来这里加）
 * ========================================================================== */

export interface DialoguePayloadInput {
  actionFacts?: Ch1ActionFacts | null;
  chapterCue?: ReadonlyArray<import('./chapter-context.ts').ChapterCue>;
  npc: { id: string; name: string; tier: number };
  loc: string;
  playerName: string;
  playerText: string;
  ruleReply: string;
  history: readonly DialogueTurn[];
  known: readonly NpcKnowledgeView[];
  /** ★ T-094：他对**这名玩家**的关系档与关于他的少量记忆（只给本人，见 `aboutPlayerOf`） */
  aboutPlayer: AboutPlayerView;
  /**
   * ★ M8：社交决策（可选）。**有它才多一个 `social` 键**；
   * 缺省时载荷与 M8 之前**逐字节相同**（T-081 的键闭集断言因此不必改）。
   * 重要 NPC 的知识条数**不**按关系收窄（他们本就是"该说得多"的那一层；见 D-127 §5）。
   */
  social?: SocialCue;
  /** ★ T-111：表达投影（可选；`replyViewOf` 总会给）。只管"怎么说" */
  voice?: VoiceView;
  /** 独立项目：双方年岁与称呼提示（可选；超字节预算时优先裁去，绝不挤占核心事实） */
  ageCue?: string;
  livingCue?: string;
  /** ★ T-225：他自己的来历（只在问起从前 / 追问时给；缺省 ⇒ 没有这个键） */
  past?: PastView;
  /** ★ T-225：玩家在接着他上一句追问（缺省 ⇒ 没有这个键） */
  followUp?: boolean;
  /** ★ T-228：从前几次见面聊过的（缺省 / 空 ⇒ 没有这个键） */
  earlier?: readonly string[];
  /** ★ T-237：他以前亲口说过的自己的事（已锁 + 预置 origin；缺省 / 空 ⇒ 没有这个键） */
  selfFacts?: ReadonlyArray<{ key: string; value: string }>;
  /**
   * ★ T-236：长期记忆三区（缺省 / 三段全空 ⇒ 没有 `memory` 键）。
   * 活跃区或目录区非空（= 这一对已有摘要）⇒ **不再渲染 `earlier`**（结构性：两者不同时出现）。
   */
  memory?: MemoryZonesView;
  /** ★ NPC-LIFE-B：近况 / 点名评价的只读投影（由 runner 经 `lifeVoiceViewOf` 算好；缺省 ⇒ 没有 life / ties 键） */
  life?: { life?: ReadonlyArray<{ text: string; via: string; state?: 'current' | 'past' }>; ties?: ReadonlyArray<{ with: string; text: string }> };
}

/* ============================================================================
 * ★ T-094（O1，D-115 ⑤）：熟人记忆 —— "他记得与你的关系和你帮过的事"
 * ========================================================================== */

/** 关于这名玩家最多带几条关系记忆（与知识条数分开计） */
export const DIALOGUE_MAX_ABOUT_YOU = 2;

/** 一名 NPC 对**某一名玩家**的只读投影（喂给 AI 的那一份） */
export interface AboutPlayerView {
  /** 关系档（`relationBand` 的展示文案：无甚往来 / 面熟 / 亲近 / 敬你 / 提防你 / 结怨） */
  band: string;
  /** 关于他的关系记忆（**固定句式** `what`；核心记忆优先，再按最近；去重；≤ `DIALOGUE_MAX_ABOUT_YOU`） */
  aboutYou: string[];
}

/**
 * ★ **T-094：这名 NPC 对这名玩家的关系档 + 关于他的 ≤2 条记忆**（纯读、确定性）。
 *
 * 三条边界（D-115 ⑤）：
 *   · **只给本人**：关系只取 `relationOf(npc, playerId)`，记忆只取 `about === playerId` 的；
 *     别的玩家与他的关系 / 往来一个字都不进来；
 *   · **不含玩家原文**：记忆的 `what` 是 `relations.ts` 规则表里的固定句式
 *     （"他和我搭过话。" / "他与我一同经过一件大事。"……），不是玩家说过的话；
 *   · **有界且稳定**：核心记忆优先 → tick 新者先 → eventId 大者先 → 文案升序；同句去重。
 */
export function aboutPlayerOf(world: WorldState, npcId: string, playerId: string): AboutPlayerView {
  const st = world.npc[npcId];
  if (!st) return { band: relationBand(0), aboutYou: [] };
  const band = relationBand(relationOf(st, playerId).score);
  const mine = memoryOf(world, npcId)
    .filter((m) => m.about === playerId)
    .slice()
    .sort((a, b) => {
      const ca = layerOf(a) === 'core' ? 0 : 1;
      const cb = layerOf(b) === 'core' ? 0 : 1;
      return (ca - cb) || (b.tick - a.tick) || ((b.eventId ?? 0) - (a.eventId ?? 0))
        || (a.what < b.what ? -1 : a.what > b.what ? 1 : 0);
    });
  const aboutYou: string[] = [];
  for (const m of mine) {
    const text = truncateText(m.what, DIALOGUE_FACT_MAX_CHARS);
    if (aboutYou.includes(text)) continue;
    aboutYou.push(text);
    if (aboutYou.length >= DIALOGUE_MAX_ABOUT_YOU) break;
  }
  return { band, aboutYou };
}

/**
 * ★ **T-112：只带与这一问相关的本人记忆**（纯读、确定性）—— 对话载荷用它，不再用 `aboutPlayerOf` 的"全部取前两条"。
 *
 * 边界与 `aboutPlayerOf` 完全相同（只 `about === playerId`、固定句式、≤ 2 条、同句去重、关系档照给）；
 * 差别只在"哪些记忆算相关"：
 *
 * | 相关分 | 条件 |
 * |---|---|
 * | 3 | 与选中知识**同一个来源事件**（`eventId ∈ linkedEventIds`） |
 * | 2 | 记忆主题与问句对得上（`MEMORY_THEMES`：问价 ↔ 做过买卖 · 问托付 ↔ 托付 / 应下 …） |
 * | 1 | 问的就是"你还记得我吗"这类（`ABOUT_ME_CUES`）—— 此时本人的记忆都算相关 |
 *
 * 没有相关的 ⇒ `aboutYou` 为空（关系档仍在）。排序：相关分 → 核心记忆先 → 新的先 → eventId → 句式 ——
 * 于是"无关的买卖 / 搭话记忆靠 core 优先级每轮都进 prompt"这件事不再发生。
 *
 * ★ T-116：`pinned` = 开场规则层**已经提起**的那件旧事（`SocialCue.recall`）⇒ 相关分 4、排第一 ——
 * 否则开口说了"上回那件事，多亏了你"，AI 却不知道"那件事"是什么（T-112 按问题挑记忆之后，闲聊时 `about_you` 是空的）。
 */
export function aboutPlayerFor(
  world: WorldState,
  npcId: string,
  playerId: string,
  question: string,
  linkedEventIds: readonly number[],
  pinned?: string,
  /** ★ T-236：已经进了核心区的那几句（`what` 原文）—— 不再进 about_you（不重复）；闲聊链路不传 */
  exclude?: ReadonlySet<string>
): AboutPlayerView {
  const st = world.npc[npcId];
  if (!st) return { band: relationBand(0), aboutYou: [] };
  const band = relationBand(relationOf(st, playerId).score);
  const q = typeof question === 'string' ? question : '';
  // Explicit questions about this pair's past dealings are as relevant as "remember me".
  // Keep third-party dealings out; still rank only this player's existing rule memories.
  const aboutMe = ABOUT_ME_CUES.some((c) => q.includes(c))
    || /^(?:我们|咱们)(?:之前|以前|从前)(?:有过|有|都有哪些|有哪些)?(?:什么往来|什么交情|什么买卖)[？?。]*$/.test(q.trim());
  const themes = MEMORY_THEMES.filter((t) => t.cues.some((c) => q.includes(c)));
  const linked = new Set(linkedEventIds);
  const score = (m: NpcMemory): number => {
    if (pinned !== undefined && m.what === pinned) return 4;
    if (typeof m.eventId === 'number' && linked.has(m.eventId)) return 3;
    if (themes.some((t) => t.marks.some((mk) => m.what.includes(mk)))) return 2;
    return aboutMe ? 1 : 0;
  };
  const ranked = memoryOf(world, npcId)
    .filter((m) => m.about === playerId && !(exclude?.has(m.what)))
    .map((m) => ({ m, s: score(m) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => {
      const ca = layerOf(a.m) === 'core' ? 0 : 1;
      const cb = layerOf(b.m) === 'core' ? 0 : 1;
      return (b.s - a.s) || (ca - cb) || (b.m.tick - a.m.tick) || ((b.m.eventId ?? 0) - (a.m.eventId ?? 0))
        || (a.m.what < b.m.what ? -1 : a.m.what > b.m.what ? 1 : 0);
    });
  const aboutYou: string[] = [];
  for (const { m } of ranked) {
    const text = truncateText(m.what, DIALOGUE_FACT_MAX_CHARS);
    if (aboutYou.includes(text)) continue;
    aboutYou.push(text);
    if (aboutYou.length >= DIALOGUE_MAX_ABOUT_YOU) break;
  }
  return { band, aboutYou };
}

/** 选中知识的来源事件 id（给 `aboutPlayerFor` 找"同一件事"的记忆用） */
export function linkedEventIdsOf(known: readonly NpcKnowledgeView[]): number[] {
  const ids: number[] = [];
  for (const k of known) {
    if (typeof k.sourceEventId === 'number') ids.push(k.sourceEventId);
    if (k.ref.kind === 'event') ids.push(k.ref.id);
  }
  return [...new Set(ids)].sort((a, b) => a - b);
}

/* ============================================================================
 * ★ T-236（D-253 / D-259）：长期记忆三区（核心 / 活跃 / 目录）—— 只给 tier2/3 自由应答
 *
 * | 区 | 来源 | 条数 × 字数 | 排序 |
 * |---|---|---|---|
 * | `memory.core` | 世界里该 NPC 的 core 层记忆、`about === playerId`（规则写入） | 2 × 80 | tick ↓ → eventId ↓ → 文案 ↑ |
 * | `memory.recent` | `npc_player_memory` 这一对（派发同步段快照） | 2 × (前缀 ≤10 + 正文 ≤120) | created_tick ↓ → id ↓ |
 * | `memory.older` | 同上，再往前 | 4 × 标题 ≤20 | 同上 |
 *
 * - 核心区**固定显示**（不按这一问挑）；`about_you` 照旧按相关性挑，但排除已进核心区的句子。
 * - 活跃区前缀 =「多久以前」（前不久 / 前几天 / 早些时候，按 created_tick 与此刻的世界日差，阈值复用
 *   `CHAT_MEMO.fadeDays.fresh / recent`）+ AI 摘要的「（印象）」。摘要本身**不淡化、不删**（D-253），
 *   所以第三档只说「早些时候」，不带 chatMemo 那句「记不太清了」。
 * - 排序只看 `created_tick` 与 `id`（不按 `last_used_tick`：读一次就改序 ⇒ 不可复现）。
 * - 有摘要 ⇒ 不再带 T-228 的 `earlier`；一条摘要都没有（存量玩家上线首日）⇒ 回落到 `earlier`（见渲染）。
 * ========================================================================== */

/** 喂进视图的一条摘要（`pair-memory-repo.PairMemoryRow` 的子集；本模块不 import repo，保持纯函数） */
export interface PairMemoryEntry {
  readonly id: number;
  readonly title: string;
  readonly content: string;
  readonly source: 'rule' | 'ai';
  readonly createdTick: number;
}

/** 载荷里的 `memory`（三段都可能为空；渲染时空段不出键） */
export interface MemoryZonesView {
  core: string[];
  recent: string[];
  older: string[];
}

/** 摘要的「多久以前」（纯函数）：≤1 日前不久 · ≤3 日前几天 · 更早「早些时候」 */
export function memoryAgoOf(createdTick: number, now: number): string {
  const age = Math.max(0, Math.trunc(now) - Math.trunc(createdTick));
  if (age <= CHAT_MEMO.fadeDays.fresh * TICKS_PER_DAY) return CHAT_MEMO_AGO.fresh;
  if (age <= CHAT_MEMO.fadeDays.recent * TICKS_PER_DAY) return CHAT_MEMO_AGO.recent;
  return '早些时候';
}

/** 稳定序：created_tick ↓ → id ↓（与 repo 读序同口径；这里再排一次，不信调用方） */
function pairMemoryOrder(a: PairMemoryEntry, b: PairMemoryEntry): number {
  return (b.createdTick - a.createdTick) || (b.id - a.id);
}

/**
 * ★ **三区装配**（纯函数；不读库、不改入参）。`mems` 是该 NPC 的全部记忆（这里自己按 `about` 过滤），
 * `rows` 是派发同步段经端口读出的**这一对**的摘要（端口只按 npcId + playerId 读；本函数不再判归属）。
 */
export function memoryZonesOf(
  mems: readonly NpcMemory[], rows: readonly PairMemoryEntry[], playerId: string, now: number
): { zones: MemoryZonesView; coreWhats: ReadonlySet<string>; usedIds: number[] } {
  const coreSorted = mems
    .filter((m) => m.about === playerId && layerOf(m) === 'core')
    .slice()
    .sort((a, b) => (b.tick - a.tick) || ((b.eventId ?? 0) - (a.eventId ?? 0)) || (a.what < b.what ? -1 : a.what > b.what ? 1 : 0));
  const core: string[] = [];
  const coreWhats = new Set<string>();
  for (const m of coreSorted) {
    const text = truncateText(m.what, MEMORY_CORE_MAX_CHARS);
    if (core.includes(text)) { coreWhats.add(m.what); continue; }
    if (core.length >= MEMORY_CORE_MAX) break;
    core.push(text);
    coreWhats.add(m.what);
  }
  const sorted = rows
    .filter((r) => r && typeof r.content === 'string' && typeof r.title === 'string' && Number.isFinite(r.createdTick))
    .slice()
    .sort(pairMemoryOrder);
  const recentRows = sorted.slice(0, MEMORY_RECENT_MAX);
  const olderRows = sorted.slice(MEMORY_RECENT_MAX, MEMORY_RECENT_MAX + MEMORY_OLDER_MAX);
  const recent = recentRows.map((r) => memoryAgoOf(r.createdTick, now) + (r.source === 'ai' ? MEMORY_IMPRESSION_MARK : '') + '：'
    + truncateText(r.content, MEMORY_RECENT_MAX_CHARS));
  const older = olderRows.map((r) => truncateText(r.title, MEMORY_OLDER_MAX_CHARS));
  return { zones: { core, recent, older }, coreWhats, usedIds: [...recentRows, ...olderRows].map((r) => r.id) };
}

/**
 * 把白名单字段确定性装配成**一段 JSON 文本**（作为 `ruleText` 交给传输层）。
 *
 * ⚠️ 键名就是与对端的约定，**加字段必须显式来这里加**（有一条定向断言扫这些键）。
 * ⚠️ **绝不含**：`WorldState` 任何字段、别人的知识 / 记忆 / 关系、玩家的背包 / 灵石 /
 * token、以及"世界真值表"（`evaluateFact` 是上帝视角）。
 * ★ T-094：`relationship` / `about_you` 只含**本人**的那一份（`aboutPlayerOf`）。
 */
export function renderDialoguePayload(f: DialoguePayloadInput): string {
  return renderLifeBudgetedPayload({
    ...(f.actionFacts ? { action_facts: f.actionFacts } : {}),
    task: 'reply',
    ...(f.chapterCue?.length ? { chapter_cue: f.chapterCue.slice(0, 2).map((cue) => ({ source: cue.source, text: truncateText(cue.text, CHAPTER_CUE_VIEW_MAX_CHARS) })) } : {}),
    npc: { id: f.npc.id, name: f.npc.name, tier: f.npc.tier },
    ...(f.npc.id==='limubai'?{self_facts_allowed:false}:{}),
    ...(f.voice ? { voice: f.voice } : {}),
    ...(f.ageCue ? { age_cue: truncateText(f.ageCue, 40) } : {}),
    ...(f.livingCue ? { living_cue: truncateText(f.livingCue, 48) } : {}),
    at: f.loc,
    player: truncateText(f.playerName, PLAYER_NAME_VIEW_MAX_CHARS),          /* ★ T-236：原先不截 */
    player_says: truncateText(f.playerText, DIALOGUE_SAYS_MAX_CHARS),          /* ★ T-236：200 → 120 */
    fallback_reply: truncateText(f.ruleReply, FALLBACK_VIEW_MAX_CHARS),        /* ★ T-236：200 → 100 */
    history: truncateTurns(f.history).map((t) => ({ role: t.role, speaker: t.role === 'player' ? '玩家（对方）' : 'NPC（你）', text: t.text })),
    known: f.known
      .slice(0, DIALOGUE_MAX_KNOWN_FACTS)
      .map((k) => knownItemOf(k, DIALOGUE_FACT_MAX_CHARS)),   /* ★ T-112：多带 via / state（听来的不许说成亲见） */
    relationship: { band: f.aboutPlayer.band },
    about_you: f.aboutPlayer.aboutYou.slice(0, DIALOGUE_MAX_ABOUT_YOU).map((t) => truncateText(t, ABOUT_YOU_MAX_CHARS)),  /* ★ T-236：80 → 40 */
    ...(f.past
      ? {
        past: {
          former: truncateText(f.past.former, PAST_VIEW_MAX_CHARS),
          bio: truncateText(f.past.bio, PAST_VIEW_MAX_CHARS),
          old_event: truncateText(f.past.old_event, PAST_VIEW_MAX_CHARS)
        }
      }
      : {}),
    ...(f.followUp ? { follow_up: true } : {}),
    /* ★ T-236：三区（条数与字数在这里再收一次，不信调用方） */
    ...memoryKeyOf(f.memory),
    /* ★ NPC-LIFE-B：条数与字数在这里再收一次，不信调用方（≤2 条 / ≤1 条，各 ≤60 字） */
    ...(f.life?.life?.length ? { life: f.life.life.slice(0, 2).map((x) => ({ text: truncateText(x.text, 60), via: x.via, state: x.state ?? 'current' })) } : {}),
    ...(f.life?.ties?.length ? { ties: f.life.ties.slice(0, 1).map((x) => ({ with: x.with, text: truncateText(x.text, 60) })) } : {}),
    /* ★ T-228：条数与字数在这里再收一次（不信调用方）；★ T-236：已有摘要（活跃 / 目录区非空）⇒ 不带 */
    ...(f.earlier?.length && !hasPairMemory(f.memory)
      ? { earlier: f.earlier.slice(0, CHAT_MEMO.maxLinesInPayload).map((t) => truncateText(t, CHAT_MEMO.lineMaxChars)) }
      : {}),
    /* ★ T-237：键升序、≤6 条、每条 ≤40 字（在这里再收一次，不信调用方） */
    ...(f.selfFacts?.length
      ? {
        self_facts: [...f.selfFacts]
          .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
          .slice(0, SELF_FACTS_VIEW_MAX)
          .map((x) => ({ key: x.key, value: truncateText(x.value, SELF_FACT_VIEW_MAX_CHARS) }))
      }
      : {}),
    ...(f.social
      ? {
        social: {
          decision: f.social.decision,
          patience: f.social.patience,
          duty: truncateText(f.social.duty, 12),
          familiar: f.social.familiar
        }
      }
      : {})
  }, DIALOGUE_PAYLOAD_MAX_BYTES);
}

/** Optional new context yields to the existing byte budget; authored facts are never cut mid-clause here. */
export function renderLifeBudgetedPayload(body: Record<string, unknown>, maxBytes: number,
  baseHistorySentences = DIALOGUE_BASE_HISTORY_SENTENCES): string {
  let raw = JSON.stringify(body);
  if (Buffer.byteLength(raw, 'utf8') > maxBytes && 'living_cue' in body) {
    delete body.living_cue;
    raw = JSON.stringify(body);
  }
  if (Buffer.byteLength(raw, 'utf8') > maxBytes && 'age_cue' in body) {
    delete body.age_cue;
    raw = JSON.stringify(body);
  }
  // Optional speaker glosses never displace the existing bounded facts/history.
  // role remains authoritative when the payload is already at its byte ceiling.
  if (Buffer.byteLength(raw, 'utf8') > maxBytes && Array.isArray(body.history)) {
    for (const turn of body.history) delete turn.speaker;
    raw = JSON.stringify(body);
  }
  // Expanded history uses spare bytes only. Keep the newest original window,
  // current question, known facts and summaries; remove whole oldest sentences.
  while (Buffer.byteLength(raw, 'utf8') > maxBytes && Array.isArray(body.history)
      && body.history.length > baseHistorySentences) {
    body.history.shift();
    raw = JSON.stringify(body);
  }
  if (Buffer.byteLength(raw, 'utf8') > maxBytes && 'ties' in body) {
    delete body.ties;
    raw = JSON.stringify(body);
  }
  while (Buffer.byteLength(raw, 'utf8') > maxBytes && Array.isArray(body.life) && body.life.length) {
    body.life.pop();
    if (!body.life.length) delete body.life;
    raw = JSON.stringify(body);
  }
  return raw;
}

/** ★ T-236：这一对是否已有摘要（活跃区 / 目录区非空）—— 有就不回落 earlier */
function hasPairMemory(m: MemoryZonesView | undefined): boolean {
  return !!m && (m.recent.length > 0 || m.older.length > 0);
}

/** ★ T-236：渲染 `memory` 键（空段不出键；三段全空 ⇒ 不出 `memory`）。条数与字数在这里再收一次 */
function memoryKeyOf(m: MemoryZonesView | undefined): { memory?: Partial<MemoryZonesView> } {
  if (!m) return {};
  const core = m.core.slice(0, MEMORY_CORE_MAX).map((t) => truncateText(t, MEMORY_CORE_MAX_CHARS));
  const recent = m.recent.slice(0, MEMORY_RECENT_MAX)
    .map((t) => truncateText(t, MEMORY_RECENT_MAX_CHARS + MEMORY_RECENT_PREFIX_MAX_CHARS));
  const older = m.older.slice(0, MEMORY_OLDER_MAX).map((t) => truncateText(t, MEMORY_OLDER_MAX_CHARS));
  if (!core.length && !recent.length && !older.length) return {};
  return { memory: { ...(core.length ? { core } : {}), ...(recent.length ? { recent } : {}), ...(older.length ? { older } : {}) } };
}

/** 载荷的 UTF-8 字节数（诊断 / 断言用；**纯函数**） */
export function payloadBytesOf(payload: string): number {
  return Buffer.byteLength(payload, 'utf8');
}

/* ============================================================================
 * 六、视图装配（**同步**在派发那一刻完成 —— 异步段不读世界）
 * ========================================================================== */

export interface ReplyContext {
  chapter?: ChapterPolicy;
  playerId: string;
  playerName: string;
  npcId: string;
  loc: string;
  playerText: string;
  ruleReply: string;
  /** ★ M8：规则层已经做好的社交决策（缺省 ⇒ 载荷与 M8 之前逐字节相同） */
  social?: SocialCue;
  /** ★ T-228：他记得的「这次会面之前」聊过的几件（规则层渲染；缺省 ⇒ 没有 `earlier` 键） */
  earlier?: readonly string[];
  /** ★ T-237：派发那一刻读好的自述事实（已锁 + 预置；缺省 / 空 ⇒ 没有 `self_facts` 键） */
  selfFacts?: ReadonlyArray<{ key: string; value: string }>;
  /** ★ T-236：派发同步段经端口读出的这一对摘要（缺省 / 空 ⇒ 无活跃 / 目录区，回落 earlier） */
  pairMemory?: readonly PairMemoryEntry[];
  /** ★ NPC-LIFE-B：已由 `lifeVoiceViewOf` 按这一问挑好的近况投影（缺省 / 空 ⇒ 没有 life / ties 键） */
  life?: { life?: ReadonlyArray<{ text: string; via: string; state?: 'current' | 'past' }>; ties?: ReadonlyArray<{ with: string; text: string }> };
}

/**
 * ★ 把一次对话装配成只读视图（**同步、纯读世界**）。
 *
 * 返回 `null` ⇒ **不发请求**（NPC 解析不出来 / 没有立足点）——
 * "没有上下文就不该有一次调用"，也**不记账**（调用没有发生）。
 *
 * ⚠️ `world` 只在**这一个同步函数**里被读；调用方在 `await` 之后不许再读它
 * （与 T-062 的铁律 3 同构，有源码守卫）。
 */
export function replyViewOf(world: WorldState, player: Player, input: ReplyContext) {
  if (!input.loc) return null;
  const def = npcDefOf(world, input.npcId);
  if (!def) return null;
  const policy = input.chapter ?? chapterPolicy(player, input.npcId, input.playerText);
  const npc = npcViewOf({ key: def.id, name: def.name, tier: def.tier });
  /* ★ T-112：先权限（knowledgeVisibleTo）→ 再按这一问挑 → 最后截断到 3 条 */
  const known = relevantKnownFor(world, input.npcId, input.playerId, {
    question: input.playerText, loc: input.loc, reveal: input.social?.decision === 'REVEAL', limit: DIALOGUE_MAX_KNOWN_FACTS, chapter: policy
  }).known.map((k) => k.topic === 'sect_admission' && admissionAboutListener(k.perceived, player)
    /* ★ T-225：说的就是眼前这人 ⇒ 告诉模型"是对方本人"，免得它对白无常说「听说白无常入宗了」 */
    ? Object.freeze({ ...k, perceived: '眼前这人（' + player.name + '）自己拜入了青云宗。' })
    : k);
  /* ★ T-116：开场那句（若有）作为他自己的上一句接在末尾（不写历史桶） */
  const history = historyWithOpener(recentTurnsOf(dialogueHistoryKey(input.playerId, input.npcId)), input.social?.opener);
  /* ★ T-225：追问 / 问起从前 ⇒ 带上他的来历（不肯谈从前的人不带）；动态落户人物优先用其冻结档案 */
  const followUp = isFollowUp(input.playerText, history);
  const dossier = dossierOf(world, input.npcId);
  const pastRec = followUp || asksAboutPast(input.playerText) ? speakablePastOf(world, input.npcId) : null;
  /* ★ T-236：三区（核心区读世界里的 core 记忆；活跃 / 目录区用派发时的快照）—— 核心区里的句子不再进 about_you */
  const mz = memoryZonesOf(memoryOf(world, input.npcId), input.pairMemory ?? [], input.playerId, world.tick);
  const past: PastView | undefined = dossier
    ? { former: dossier.appearance, bio: dossier.backstory, old_event: dossier.obsession }
    : pastRec ? { former: pastRec.former, bio: pastRec.bio, old_event: pastRec.oldEvent } : undefined;
  const pAge = playerAgeViewOf(player, world.day);
  const nAge = npcAgeProfileOf(world, input.npcId, def.realm);
  const honor = honorificGuidanceOf({
    npcAge: nAge.ageYears, npcRealm: def.realm,
    playerAge: pAge.ageYears, playerRealm: player.realm,
    playerGender: player.flags.demographics?.gender
  });
  const ageCue = `你${nAge.ageYears}岁(${nAge.lifeStageLabel})，对方${pAge.ageYears}岁(${pAge.lifeStageLabel})，宜称「${honor.npcCallsPlayer}」`;
  const living = describeLivingNpc(world, input.npcId, def, player);
  const livingCue = living && living.cues.length ? living.cues.slice(0, 2).join('；') : undefined;
  const baseCues = chapterCueOf(player, input.npcId, policy);
  const cues = [...baseCues];
  if (cues.length < 2) {
    try {
      const gz = townGazetteForLocation(input.loc);
      if (gz) cues.push({ source: 'town_gazette', text: `${gz.title}：${gz.rumors[0]}` });
      else {
        const affair = sectAffairForLocation(input.loc);
        if (affair) cues.push({ source: 'sect_affair', text: `${affair.title}：${affair.rumors[0]}` });
      }
      if (cues.length < 2) {
        const globalCue = publicGlobalCueLine(world, input.loc, player);
        if (globalCue) cues.push({ source: 'global_pulse', text: globalCue });
      }
    } catch { /* 非库环境静默跳过 */ }
  }
  const ruleText = renderDialoguePayload({
    actionFacts: ch1ActionFactsOf(world, player, input.npcId, npcTalkText(world,input.npcId,input.playerText)),
    npc: { id: npc.id, name: npc.name, tier: npc.tier },
    loc: input.loc,
    playerName: input.playerName,
    playerText: input.playerText,
    ruleReply: guardChapterReply(policy, input.ruleReply, chapterEvasion(input.npcId)),
    history: filterChapterContext(history, policy),
    known,
    /* ★ T-094 → T-112：只带与这一问相关的本人记忆（同一来源事件 / 主题 / "还记得我吗"）；
       ★ T-116：开场已提起的那件旧事一定带上 */
    aboutPlayer: filterChapterContext(aboutPlayerFor(world, input.npcId, input.playerId, input.playerText, linkedEventIdsOf(known), input.social?.recall, mz.coreWhats), policy),
    ...(input.social ? { social: input.social } : {}),                /* ★ M8 */
    voice: voiceOf(world, input.npcId, player),                                /* ★ T-111 */
    ageCue,
    ...(livingCue ? { livingCue } : {}),
    ...(past ? { past: filterChapterContext(past, policy) } : {}),                                                 /* ★ T-225 */
    ...(followUp ? { followUp: true } : {}),                                   /* ★ T-225 */
    ...(input.earlier?.length ? { earlier: filterChapterContext(input.earlier, strictChapterPolicy(policy)) } : {}),              /* ★ T-228 */
    ...(input.selfFacts?.length ? { selfFacts: input.selfFacts.filter(x => !chapterSpoiler(strictChapterPolicy(policy), x.value)) } : {}),        /* ★ T-237 */
    memory: filterChapterContext(mz.zones, strictChapterPolicy(policy)),                                                          /* ★ T-236 */
    ...(input.life ? { life: filterChapterContext(input.life, strictChapterPolicy(policy)) } : {}),                                  /* ★ NPC-LIFE-B */
    chapterCue: cues
  });
  return Object.freeze({
    kind: 'npc_reply' as const,
    ruleText,
    npc,
    player: playerViewOf(player),
    loc: input.loc
  });
}
