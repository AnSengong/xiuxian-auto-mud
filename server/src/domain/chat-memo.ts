/**
 * ★ **T-228 / D-250：对话摘要** —— 玩家 × NPC 一份，「上回你问我的那件事」。
 *
 * ```
 * 打字交谈（规则层，talk.ts）
 *   → 先渲染「这次会面之前」的摘要（chatMemoLinesFor）→ 随占位带给 dialogue-runner（只给 tier2/3 自由应答）
 *   → 再把这一句记成一个闭集话题（recordChatMemo）：次数 +1、时刻更新、他这回细没细说
 *   → 同时淡化（过期删）+ 淘汰（每位 4 件、每人 24 位）
 * ```
 *
 * 三条边界：
 *   · **不经 AI、不存玩家原话** —— 只存闭集话题键（与 M8 会话只存话题签名同一条纪律）；
 *     他讲过什么也不存原文（只记"讲没讲"，问从前时带一句他的旧行当，那来自作者写的过往）；
 *   · **存玩家这边**（`flags.chatMemo`）：这是这名玩家的私有往来，别的玩家看不到，删号即消失；
 *   · **会忘**：参数全在 `data/chat-memo.ts`，超过最后一档就删；上限保证再怎么聊也只有几 KB。
 *
 * 纯函数为主：`recordChatMemo` 只改传入的 `Player.flags.chatMemo`；不掷随机数、不读真实时间。
 */
import type { ChatMemoEntry, Player, WorldState } from './types.ts';
import { TICKS_PER_DAY } from './npc-memory.ts';
import { topicOf } from './social.ts';
import { pastOf } from './npc-past.ts';
import { CHAT_MEMO, CHAT_MEMO_AGO, CHAT_MEMO_PAST, CHAT_MEMO_TOPICS } from './data/chat-memo.ts';

const KEYS: ReadonlySet<string> = new Set([...Object.keys(CHAT_MEMO_TOPICS), CHAT_MEMO_PAST]);
const NPC_ID_MAX = 64;

type Band = keyof typeof CHAT_MEMO_AGO;

/** 这一条此刻在哪一档（`null` = 已经忘了） */
function bandOf(e: ChatMemoEntry, now: number): Band | null {
  const f = e.n >= CHAT_MEMO.sticky.count ? CHAT_MEMO.sticky.factor : 1;
  const age = Math.max(0, now - e.at);
  const d = CHAT_MEMO.fadeDays;
  if (age <= d.fresh * f * TICKS_PER_DAY) return 'fresh';
  if (age <= d.recent * f * TICKS_PER_DAY) return 'recent';
  if (age <= d.faint * f * TICKS_PER_DAY) return 'faint';
  return null;
}

function lastAt(list: readonly ChatMemoEntry[]): number {
  return list.reduce((m, e) => Math.max(m, e.at), 0);
}

/** 上限收敛（每位按新近留 `maxTopicsPerNpc` 件；人数按最近一次交谈留 `maxNpcs` 位）。改的是传入对象 */
function capMemo(memo: Record<string, ChatMemoEntry[]>): void {
  for (const id of Object.keys(memo)) {
    memo[id] = memo[id]!.sort((a, b) => (b.at - a.at) || (a.k < b.k ? -1 : 1)).slice(0, CHAT_MEMO.maxTopicsPerNpc);
    if (!memo[id]!.length) delete memo[id];
  }
  const ids = Object.keys(memo).sort((a, b) => (lastAt(memo[b]!) - lastAt(memo[a]!)) || (a < b ? -1 : 1));
  for (const id of ids.slice(CHAT_MEMO.maxNpcs)) delete memo[id];
}

/**
 * 读档校验：库里的值不可信 —— 键不在闭集、次数 / 时刻不是合法整数的条目一律丢；再按上限收敛。
 * 一条都不剩 ⇒ `null`（不写这个键）。
 */
export function parseChatMemo(v: unknown): Record<string, ChatMemoEntry[]> | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const out: Record<string, ChatMemoEntry[]> = {};
  for (const [id, raw] of Object.entries(v as Record<string, unknown>)) {
    if (!id || id.length > NPC_ID_MAX || !Array.isArray(raw)) continue;
    const seen = new Set<string>();
    const list: ChatMemoEntry[] = [];
    for (const r of raw) {
      if (!r || typeof r !== 'object') continue;
      const o = r as Record<string, unknown>;
      const k = o['k'];
      const n = o['n'];
      const at = o['at'];
      if (typeof k !== 'string' || !KEYS.has(k) || seen.has(k)) continue;
      if (typeof n !== 'number' || !Number.isInteger(n) || n < 1) continue;
      if (typeof at !== 'number' || !Number.isInteger(at) || at < 0) continue;
      seen.add(k);
      list.push({ k, n: Math.min(n, CHAT_MEMO.maxCount), at, ...(o['h'] === 1 ? { h: 1 as const } : {}) });
    }
    if (list.length) out[id] = list;
  }
  capMemo(out);
  return Object.keys(out).length ? out : null;
}

/**
 * 玩家这一句算哪个话题：关键词话题（表里有的）> 问从前 > 原话大类（`topicOf`）。
 * 顺序与 talk.ts 的规则回话一致（话题表先命中，轮不到过往）—— 「以前那桩旧案」记成旧案，不记成问从前。
 * 空串（按钮搭话）⇒ `null`（不记：按钮没有"问了什么"）。
 */
export function chatMemoKeyOf(text: string, keywordTopic: string | null, asksPast: boolean): string | null {
  const t = (text ?? '').trim();
  if (!t) return null;
  if (keywordTopic && KEYS.has(keywordTopic) && keywordTopic !== CHAT_MEMO_PAST) return keywordTopic;
  if (asksPast) return CHAT_MEMO_PAST;
  const kind = topicOf(t)?.kind ?? 'other';
  return KEYS.has(kind) ? kind : 'other';
}

/**
 * 淡化 + 清掉已不存在的 NPC + 上限收敛（改传入的玩家）。`exists` 缺省 ⇒ 不判存在性。
 */
export function pruneChatMemo(p: Player, now: number, exists?: (npcId: string) => boolean): void {
  const memo = p.flags.chatMemo;
  if (!memo) return;
  for (const id of Object.keys(memo)) {
    if (exists && !exists(id)) { delete memo[id]; continue; }
    memo[id] = memo[id]!.filter((e) => bandOf(e, now) !== null);
  }
  capMemo(memo);
  if (!Object.keys(memo).length) delete p.flags.chatMemo;
}

/** 记下这一句（同一话题合并：次数 +1、时刻更新、细没细说以这回为准），随后淡化与收敛 */
export function recordChatMemo(
  p: Player, npcId: string, key: string, held: boolean, now: number, exists?: (npcId: string) => boolean
): void {
  if (!npcId || npcId.length > NPC_ID_MAX || !KEYS.has(key)) return;
  const at = Math.max(0, Math.trunc(now));
  const memo = (p.flags.chatMemo ??= {});
  const list = memo[npcId] ?? [];
  const old = list.find((e) => e.k === key);
  const next: ChatMemoEntry = { k: key, n: Math.min((old?.n ?? 0) + 1, CHAT_MEMO.maxCount), at, ...(held ? { h: 1 as const } : {}) };
  memo[npcId] = [next, ...list.filter((e) => e.k !== key)];
  pruneChatMemo(p, at, exists);
}

function clip(s: string, max: number): string {
  const pts = Array.from(s);
  return pts.length <= max ? s : pts.slice(0, max - 1).join('') + '…';
}

/**
 * 「这次会面之前」他记得的几件（**他的视角**的短句，≤ `maxLinesInPayload` 句，按新近排）。
 * `before`：只取这个世界刻**之前**的（这次会面里聊的已在 history 里，不重复）。纯读。
 */
export function chatMemoLinesFor(world: WorldState, p: Player, npcId: string, now: number, before: number): string[] {
  const list = p.flags.chatMemo?.[npcId];
  if (!list?.length) return [];
  const out: string[] = [];
  for (const e of [...list].sort((a, b) => b.at - a.at)) {
    if (e.at >= before) continue;
    const band = bandOf(e, now);
    if (!band) continue;
    let what: string;
    if (e.k === CHAT_MEMO_PAST) {
      const former = pastOf(world, npcId)?.former;
      what = e.h || !former ? '对方问起你从前，你没细说' : '对方问起你从前，你讲了早年当' + former + '的事';
    } else {
      what = CHAT_MEMO_TOPICS[e.k]! + (e.h ? '，你当时没细说' : '');
    }
    const often = e.n >= CHAT_MEMO.sticky.count ? '，问过好几回' : '';
    out.push(clip(CHAT_MEMO_AGO[band] + '，' + what + often, CHAT_MEMO.lineMaxChars));
    if (out.length >= CHAT_MEMO.maxLinesInPayload) break;
  }
  return out;
}
