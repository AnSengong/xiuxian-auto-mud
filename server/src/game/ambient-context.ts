/**
 * ★ **Ambient Chat 的上下文与确定性上界**（T-087）。
 *
 * ## 它与 `dialogue-context.ts` 的关系（**只复用，不改动**）
 *
 * `dialogue-context.ts` 是 T-081 的文件，它的上界是**重要 NPC 对话**的口径
 * （最多6轮 / 3条知识 / 每句120字）。Ambient 的每一维都要**更小**，所以这里**另立一份上界**，
 * 但底层纯函数**一律复用**（`truncateText` / `recentTurnsOf` / `knownFactsForReply` /
 * `dialogueHistoryKey`）—— 于是 T-081 的文件**一行都不用改**，
 * 而两条链路的"有界"是同一个实现保证的，不会各写一套截断。
 *
 * ## 四条上界（全部只写在这里一处）
 *
 * | 常量 | 值 | 管什么 |
 * |---|---|---|
 * | `AMBIENT_HISTORY_TURNS` | **4** | 最多4轮，满载回收新增历史，保留原2轮预算 |
 * | `AMBIENT_TURN_MAX_CHARS` | 80 | 每一句的字符上限（写入历史时即截断） |
 * | `AMBIENT_MAX_KNOWN_FACTS` | 2 | 他能带进 prompt 的**自己的**知识条数 |
 * | `AMBIENT_FACT_MAX_CHARS` | 60 | 每条知识的字符上限 |
 *
 * 最坏情况字节数**可算**（远小于上限）：
 *
 * ```
 * 玩家原话 100 + 兜底 100 + 4 条 × 80 + 2 条 × 60 ≈ 640 字符
 * 中文按 UTF-8 最多 3 字节 ⇒ ≈ 1.9 KB（上限取 4 KB，留足转义与键名的余量）
 * ```
 *
 * ⚠️ **"最多 2 轮"说的是历史，不是 AI 轮数** —— 后者由社交预算决定（★ M8，`domain/social.ts`，
 * 上限 `SOCIAL_BUDGET_MAX = 12`）。这两件事别混：预算再大，载荷里的历史也只有最近 2 轮。
 *
 * ★ M8：知识条数再按**关系**收窄一次（`social.knownLimit`：生人 0 · 熟人 1 · 愿意透露 2）——
 * 只收窄、不放宽：上限仍是 `AMBIENT_MAX_KNOWN_FACTS`，而来源仍只有 `knowledgeVisibleTo`
 * （他不知道的事，关系再好也进不了 prompt）。
 * ★ T-112（D-142）：挑哪几条改由 `relevantKnownFor`（与 T-081 同一个）按**这一问**决定 ——
 * 先权限、后相关、最后截断；关于本人的记忆同理（`aboutPlayerFor`）。
 * ★ T-111（D-141）：多一个 `voice` 键（与 T-081 同一个 `voiceOf`），只管"怎么说"。
 *
 * ## 历史住在内存里（不落库）—— 与 T-081 同一个桶、同一条口径
 *
 * 键的形状与 `dialogueHistoryKey` **逐字相同**（`ambientSessionKey` 的注释说明了理由），
 * 所以两条链路共用同一个"最近几轮"历史桶；一个 NPC 只会走其中一条 ⇒ 不存在串台。
 * 代价与 T-081 一样如实登记：**重启后"最近几句"丢失**（玩家重新开口即重建）。
 */
import type { Player, SocialCue, WorldState } from '../domain/types.ts';
import { playerViewOf, npcViewOf } from '../domain/ai-view.ts';
import type { AmbientChatView } from '../domain/ai-view.ts';
import { npcDefOf } from '../domain/npc-registry.ts';
import { chapterCueOf, type ChapterCue } from './chapter-context.ts';
import { chapterPolicy, chapterEvasion, guardChapterReply, filterChapterContext, strictChapterPolicy, type ChapterPolicy } from './chapter-guard.ts';
/* ⚠️ 知识条目与 `dialogue-context.ts` 走**同一个** `knownItemOf`（内部用同一个 `factKeyOf`）：
   同一个 NPC 的知识在两条链路里的 `known.ref` 必须是同一串，否则对端看到两套口径。 */
import {
  DIALOGUE_MAX_ABOUT_YOU, aboutPlayerFor, dialogueHistoryKey, historyWithOpener, knownItemOf, linkedEventIdsOf,
  recentTurnsOf, relevantKnownFor, truncateText, voiceOf, renderLifeBudgetedPayload,
  type AboutPlayerView, type DialogueTurn, type VoiceView
} from './dialogue-context.ts';
import type { NpcKnowledgeView } from '../domain/types.ts';
import { CHAT_MEMO } from '../domain/data/chat-memo.ts';
import { ch1ActionFactsOf, type Ch1ActionFacts } from '../domain/ch1-action-facts.ts';
/* ★ NPC-LIFE-B：生活层只读投影（A 侧已过滤的事实/评价；条数与字数在 life-voice 唯一收口） */
import { npcTalkText } from '../domain/talk-input.ts';
import { lifeVoiceViewOf, type LifeVoiceInput, type LifeVoiceView } from './life-voice.ts';

/* ============================================================================
 * 一、上界（唯一处）
 * ========================================================================== */

/** D-NPC-MEMORY-WINDOW-01：最多4轮，新增历史只用剩余字节，4096B上限不变。 */
export const AMBIENT_HISTORY_TURNS = 4;
/** 每一句的字符上限 */
export const AMBIENT_TURN_MAX_CHARS = 80;
/** 他能带进 prompt 的**自己的**知识条数（比 T-081 的 6 条更小） */
export const AMBIENT_MAX_KNOWN_FACTS = 2;
/** 每条知识的字符上限 */
export const AMBIENT_FACT_MAX_CHARS = 60;
/** 玩家原话与规则兜底台词各自的上限（写进载荷的那一份） */
export const AMBIENT_INPUT_MAX_CHARS = 100;
/** 载荷字节上限（`Buffer.byteLength`；上面那些上界共同保证远小于它） */
export const AMBIENT_PAYLOAD_MAX_BYTES = 4096;
/**
 * 最终回答（AI 或兜底）的字符上限。
 *
 * 用户口径是「建议 20~60 中文字」：上限 60 落在源码里（**硬上限，照旧**）。
 * ★ T-111（D-141）：prompt 里的"至少 20 字"**已取消** —— 寡言的人（冷淡 / 简短 / 土白）一句几个字才像他，
 * 下限只会逼模型把话编长（而编就可能编出事实，撞铁律 3）。下限从来不做代码截断，这里也不做。
 */
export const AMBIENT_REPLY_MAX_CHARS = 60;
/**
 * ★ **AI-VOICE-VARIETY-01**：载荷里最多带几句"他近来对别人说过的"（禁复述清单）。
 *
 * 来源只有 `game/npc-rule-lines.ts`（**跨玩家、只收规则台词**）；
 * 条数比桶的上界（8）再收一刀 —— 6 句已经覆盖一个小台词池，再多只是白烧 input token。
 */
export const AMBIENT_AVOID_MAX = 6;
/** 禁复述清单里每句的上限（只用来判"像不像同一句"，不是展示文本） */
export const AMBIENT_AVOID_LINE_MAX_CHARS = 40;

/* ============================================================================
 * 二、纯函数：历史与净化
 * ========================================================================== */

/**
 * 这个（玩家 × NPC）最近的闲聊轮次（**只读副本、带上界、从旧到新**）。
 *
 * 复用 `recentTurnsOf` 的有界桶，再按 Ambient 自己的上界切一刀：
 * `AMBIENT_HISTORY_TURNS × 2` 条 = 最多4轮，每句再限80字。
 */
export function ambientHistoryOf(playerId: string, npcId: string): DialogueTurn[] {
  const all = recentTurnsOf(dialogueHistoryKey(playerId, npcId));
  return all
    .slice(-(AMBIENT_HISTORY_TURNS * 2))
    .map((t) => ({ role: t.role, text: truncateText(t.text, AMBIENT_TURN_MAX_CHARS) }));
}

/**
 * 把对端输出收敛成"一句能上屏的短话"。
 *
 * 与 `dialogue-runner.sanitizeReply` **同一套判据、不同的上限**（60 vs 200）——
 * 之所以不共用一个函数：那个的上限是它自己的常量，共用会变成"改一个动两条"。
 * 三条行为逐字对齐：折叠空白 → 空 / 非串 ⇒ 兜底 → 截断；
 * 并且同样**刻意不剥引号**（本作的规则台词自带引号，剥了会把兜底台词改样）。
 */
export function sanitizeAmbientReply(raw: unknown, fallback: string): string {
  const fb = truncateText((fallback ?? '').trim(), AMBIENT_REPLY_MAX_CHARS);
  if (typeof raw !== 'string') return fb;
  const s = raw.replace(/\s+/g, ' ').trim();
  if (!s) return fb;
  return truncateText(s, AMBIENT_REPLY_MAX_CHARS);
}

/* ============================================================================
 * 三、载荷渲染（**唯一实现**；加字段必须来这里加）
 * ========================================================================== */

export interface AmbientPayloadInput {
  actionFacts?: Ch1ActionFacts | null;
  chapterCue?: readonly ChapterCue[];
  npc: { id: string; name: string; tier: number };
  loc: string;
  playerName: string;
  playerText: string;
  ruleReply: string;
  history: readonly DialogueTurn[];
  /** ★ T-112：已按这一问挑过的知识（渲染时取 ref / 说法 / via / state，与 T-081 同一个 `knownItemOf`） */
  known: readonly NpcKnowledgeView[];
  turn: number;
  maxTurns: number;
  /** ★ M8：规则层已经做好的社交决策（AI 只把它说得像人） */
  social: SocialCue;
  /** ★ T-094 → T-112：他对**这名玩家**的关系档与**与这一问相关的** ≤2 条记忆（与 T-081 同一个 `aboutPlayerFor`） */
  aboutPlayer: AboutPlayerView;
  /** ★ T-111：表达投影（与 T-081 同一个 `voiceOf`；可选 —— 缺省时键闭集与 T-111 之前相同） */
  voice?: VoiceView;
  /** ★ T-230：从前几次见面聊过的（缺省 / 空 ⇒ 没有这个键，键闭集与之前相同） */
  earlier?: readonly string[];
  /** ★ AI-VOICE-VARIETY-01：他近来对别人说过的几句（缺省 / 空 ⇒ 没有这个键，键闭集与之前相同） */
  avoid?: readonly string[];
  /** ★ NPC-LIFE-B：他自己的近况（按这一问挑过的 ≤2 条）与对被点名者的评价（≤1 条）；缺省 ⇒ 没有 life / ties 键 */
  life?: LifeVoiceView;
}

/**
 * 把白名单字段确定性装配成**一段 JSON 文本**（作为 `ruleText` 交给传输层）。
 *
 * ⚠️ 键名就是与对端的约定，**加字段必须显式来这里加**（有一条定向断言扫这些键）。
 * ⚠️ **绝不含**：`WorldState` 任何字段、别人的知识 / 记忆 / 关系、玩家的背包 / 灵石 /
 * token、以及"世界真值表"（`evaluateFact` 是上帝视角）。
 * ⚠️ **绝不含** `allowed_intents` / `allowed_places` —— Ambient 不是决策（D-098 §4）。
 */
export function renderAmbientPayload(f: AmbientPayloadInput): string {
  return renderLifeBudgetedPayload({
    ...(f.actionFacts ? { action_facts: f.actionFacts } : {}),
    task: 'ambient_chat',
    ...(f.chapterCue?.length ? { chapter_cue: f.chapterCue.slice(0, 2).map((cue) => ({ source: cue.source, text: truncateText(cue.text, 60) })) } : {}),
    npc: { id: f.npc.id, name: f.npc.name, tier: f.npc.tier },
    ...(f.voice ? { voice: f.voice } : {}),
    at: f.loc,
    player: f.playerName,
    player_says: truncateText(f.playerText, AMBIENT_INPUT_MAX_CHARS),
    fallback_reply: truncateText(f.ruleReply, AMBIENT_INPUT_MAX_CHARS),
    history: f.history
      .slice(-(AMBIENT_HISTORY_TURNS * 2))
      .map((t) => ({ role: t.role, speaker: t.role === 'player' ? '玩家（对方）' : 'NPC（你）', text: truncateText(t.text, AMBIENT_TURN_MAX_CHARS) })),
    known: f.known
      .slice(0, Math.min(AMBIENT_MAX_KNOWN_FACTS, Math.max(0, f.social.knownLimit)))
      .map((k) => knownItemOf(k, AMBIENT_FACT_MAX_CHARS)),
    /* ★ AI-VOICE-VARIETY-01：他近来对别人说过的几句 —— 只作禁复述清单，不是事实、不是历史 */
    ...(f.avoid?.length
      ? { avoid: f.avoid.slice(-AMBIENT_AVOID_MAX).map((t) => truncateText(t, AMBIENT_AVOID_LINE_MAX_CHARS)) }
      : {}),
    turn: f.turn,
    max_turns: f.maxTurns,
    social: {
      decision: f.social.decision,
      patience: f.social.patience,
      duty: truncateText(f.social.duty, 12),
      familiar: f.social.familiar
    },
    relationship: { band: f.aboutPlayer.band },
    about_you: f.aboutPlayer.aboutYou.slice(0, DIALOGUE_MAX_ABOUT_YOU).map((t) => truncateText(t, AMBIENT_FACT_MAX_CHARS)),
    /* ★ T-230：条数（比自由应答少一句）与字数在这里再收一次 */
    ...(f.earlier?.length
      ? { earlier: f.earlier.slice(0, CHAT_MEMO.maxLinesInAmbient).map((t) => truncateText(t, CHAT_MEMO.lineMaxChars)) }
      : {}),
    /* ★ NPC-LIFE-B：已发生且可对这位玩家透露的近况 / 点名评价（字数在 life-voice 收口，这里再切一刀防漂移） */
    ...(f.life?.life?.length ? { life: f.life.life.slice(0, 2).map((x) => ({ text: truncateText(x.text, 60), via: x.via, state: x.state ?? 'current' })) } : {}),
    ...(f.life?.ties?.length ? { ties: f.life.ties.slice(0, 1).map((x) => ({ with: x.with, text: truncateText(x.text, 60) })) } : {})
  }, AMBIENT_PAYLOAD_MAX_BYTES, 4);
}

/** 载荷的 UTF-8 字节数（诊断 / 断言用；**纯函数**） */
export function ambientPayloadBytesOf(payload: string): number {
  return Buffer.byteLength(payload, 'utf8');
}

/* ============================================================================
 * 四、视图装配（**同步**在派发那一刻完成 —— 异步段不读世界）
 * ========================================================================== */

export interface AmbientContext {
  chapter?: ChapterPolicy;
  playerId: string;
  playerName: string;
  npcId: string;
  loc: string;
  playerText: string;
  ruleReply: string;
  turn: number;
  maxTurns: number;
  social: SocialCue;
  /** ★ T-230：他记得的「这次会面之前」聊过的几件（规则层渲染；缺省 ⇒ 没有 `earlier` 键） */
  earlier?: readonly string[];
  /** ★ AI-VOICE-VARIETY-01：他近来对别人说过的几句（装配层从 `npc-rule-lines` 读；缺省 ⇒ 没有 `avoid` 键） */
  avoid?: readonly string[];
  /** ★ NPC-LIFE-B：A 侧在派发那一刻同步读出的、已过滤的近况投影（缺省 ⇒ 不带） */
  lifeInput?: LifeVoiceInput | null;
}

/**
 * ★ 把一次闲聊装配成只读视图（**同步、纯读世界**）。
 *
 * 返回 `null` ⇒ **不发请求**（NPC 解析不出来 / 没有立足点）——
 * "没有上下文就不该有一次调用"，也**不记账**（调用没有发生）。
 *
 * ⚠️ `world` 只在**这一个同步函数**里被读；调用方在 `await` 之后不许再读它
 * （与 T-062 / T-081 同构，有源码守卫）。
 */
export function ambientViewOf(
  world: WorldState,
  player: Player,
  input: AmbientContext
): AmbientChatView | null {
  if (!input.loc) return null;
  const def = npcDefOf(world, input.npcId);
  if (!def) return null;
  const policy = input.chapter ?? chapterPolicy(player, input.npcId, input.playerText);
  /* ★ T-112：先权限 → 再按这一问挑 → 最后截断；条数上限在**挑之前**就按关系收窄（min(2, knownLimit)），
     否则会出现"挑了 2 条相关的、渲染时又被关系门槛砍掉"的错位（关系只收窄、不放宽）。 */
  const limit = Math.min(AMBIENT_MAX_KNOWN_FACTS, Math.max(0, input.social.knownLimit));
  const known = relevantKnownFor(world, input.npcId, input.playerId, {
    question: input.playerText, loc: input.loc, reveal: input.social.decision === 'REVEAL', limit, chapter: policy
  }).known;
  const ruleText = renderAmbientPayload({
    actionFacts: ch1ActionFactsOf(world, player, input.npcId, npcTalkText(world,input.npcId,input.playerText)),
    npc: { id: def.id, name: def.name, tier: def.tier },
    loc: input.loc,
    playerName: input.playerName,
    playerText: input.playerText,
    ruleReply: guardChapterReply(policy, input.ruleReply, chapterEvasion(input.npcId)),
    /* ★ T-116：开场那句（若有）作为他自己的上一句接在末尾（与 `replyViewOf` 同一个 helper，不写历史桶） */
    history: filterChapterContext(historyWithOpener(ambientHistoryOf(input.playerId, input.npcId), input.social.opener), policy),
    known,
    turn: input.turn,
    maxTurns: input.maxTurns,
    social: input.social,
    /* ★ T-094 → T-112：只带与这一问相关的本人记忆；★ T-116：开场已提起的那件旧事一定带上 */
    aboutPlayer: filterChapterContext(aboutPlayerFor(world, input.npcId, input.playerId, input.playerText, linkedEventIdsOf(known), input.social.recall), policy),
    voice: voiceOf(world, input.npcId, player),                              /* ★ T-111 */
    life: filterChapterContext(lifeVoiceViewOf(input.lifeInput, npcTalkText(world,input.npcId,input.playerText), input.npcId), strictChapterPolicy(policy)),   /* ★ NPC-LIFE-B */
    chapterCue: chapterCueOf(player, input.npcId, policy),
    ...(input.earlier?.length ? { earlier: filterChapterContext(input.earlier, strictChapterPolicy(policy)) } : {}),           /* ★ T-230 */
    /* ★ AI-VOICE-VARIETY-01：跨玩家的禁复述清单（来源已是公开规则台词，不过章节闸门；缺省 ⇒ 键不出现） */
    ...(input.avoid?.length ? { avoid: input.avoid } : {})
  });
  return Object.freeze({
    kind: 'npc_ambient_chat' as const,
    ruleText,
    npc: npcViewOf({ key: def.id, name: def.name, tier: def.tier }),
    player: playerViewOf(player),
    loc: input.loc
  });
}
