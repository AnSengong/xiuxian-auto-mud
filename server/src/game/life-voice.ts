/**
 * ★ **生活层 · 表达侧的只读投影与追问挑拍**（NPC-LIFE-DEV-01-B；契约见 docs/npc-life-layer-20261101/DEV-A-B-CONTRACT.md）
 *
 * ## 分工
 *
 * A 侧（`domain/npc-life*.ts`）决定「哪些拍已发生、谁知情、这个玩家能不能听」，并通过只读接口交出
 * **已经过滤**的事实（`lifeFactsFor`）与关系评价（`lifeRelationsFor`）。本文件**不读世界、不做权限判断、不写任何状态**：
 * 它只做三件纯函数的事——
 *
 *   ① `pickLifeFacts`      ：按这一问从**已过滤**的事实里挑（人名/物件命中 → 追问取最新一拍 → 宽泛打听取最新几拍）；
 *   ② `lifeFollowUpReply`  ：规则模式（AI 关/额度耗尽）的追问回答：命中某拍 ⇒ 那一拍；追问却无事实 ⇒ 人物表的「不知道」句；
 *   ③ `lifeVoiceViewOf`    ：AI 载荷里的 `life` / `ties` 两个键，条数与字数在这里**唯一**收口。
 *
 * ## 为什么不另建检索
 *
 * 顺序沿用 DRAFT §4.3：**权限与知情过滤（A）→ 相关检索（这里复用 `queryShapeOf` 的同一口径）→ 人设口吻（`voice`）→ 回答**。
 * 没有新增存储、没有向量库、没有记忆写入。D-NPC-LIFE-08增加受审候选ref入口，编码器扩展默认关闭；
 * 规则回退仍使用确定性判据（话题别名 / 实体名 / 二字词重合），跨句追问另经实际交付上下文校验。
 *
 * ## 不变量（有定向断言）
 *
 *   · 输入里没有的事实，输出里一定没有（不拼接、不改写、不补全）；
 *   · 不相关的问话 ⇒ 不带 `life`（免得模型句句往近况上扯）；`ties` 只在问句点名了那个人时才带；
 *   · 同样的输入 ⇒ 同样的输出（无随机、无时间）；输入数组不被修改。
 */
import type { KnowledgeSource, Player, WorldState } from '../domain/types.ts';
import { lifeUnknownLine } from '../domain/data/life-persona.ts';
import { lifeQuestionKind } from '../domain/npc-life-dialogue.ts';
import { innPriceQuestion } from '../domain/talk-input.ts';
import { generalLifeInquiry } from '../domain/talk-turn.ts';
import { VIA_LABEL, contentBigramsOf, queryShapeOf, truncateText } from './dialogue-context.ts';
import { staticNpcDef } from '../domain/npc-registry.ts';

/* ============================================================================
 * 一、上界（唯一处）
 * ========================================================================== */

/** 载荷里最多带几条近况事实 / 关系评价，以及各自的字数上限（Ambient 与重要人物共用） */
export const LIFE_VOICE_MAX_FACTS = 2;
export const LIFE_VOICE_FACT_CHARS = 60;
export const LIFE_VOICE_MAX_TIES = 1;
export const LIFE_VOICE_TIE_CHARS = 60;

/* ============================================================================
 * 二、输入契约（A 侧交来的、已过滤的只读投影）
 * ========================================================================== */

/** 一条 NPC 本人可对该玩家透露的近况事实（来源拍已发生、知情、可见范围均已由 A 判过） */
export interface LifeFactIn {
  /** 第三人称的事实句（A 侧 rumor 口径或回顾句）；原样使用，不改写 */
  text: string;
  /** 他是怎么知道的：亲历 `observed`（本人/当事人）· 听来 `heard` · 传闻 `rumor`——听来的事不能被说成亲眼所见 */
  via: KnowledgeSource;
  /** 来源段 / 拍（排序用，越大越新；不进载荷） */
  arc: number;
  beat: number;
  /** Internal provenance stays out of the model payload, but survives asynchronous delivery. */
  source?: { actor: string; arc: number; beat: number };
  ref?: string;
  eventId?: number;
  at?: number;
  state?: 'current' | 'past';
  /** A supplies a dedicated historical line; never reuse an old present-tense rumor. */
  line?: string;
}

/** 一条 NPC 对另一人的评价（前置拍已发生、说话人知情、档位已满足，均由 A 判过） */
export interface LifeTieIn {
  /** 被评价的人的显示名 */
  with: string;
  text: string;
}

export interface LifeVoiceInput {
  /** Exact allowed references chosen before dispatch; never exposed in the model payload. */
  selectedRefs?: readonly string[];
  /** Dispatch location, checked before a delayed line can be delivered/recorded. Never in payload. */
  loc?: string;
  facts: readonly LifeFactIn[];
  ties?: readonly LifeTieIn[];
}

/** A 侧的装配点：在派发那一刻同步读世界，返回已过滤的投影（读不到/无权 ⇒ null） */
export type LifeSource = (world: WorldState, player: Player, npcId: string, question: string) => LifeVoiceInput | null;

/** Safe even after the listener changes sect or the original rule reply becomes stale. */
export const LIFE_UNKNOWN_REPLY = '“这事我不清楚，不敢乱说。”';

/** Detach the dispatch snapshot from mutable world/adaptor arrays before any await. */
export function freezeLifeVoiceInput(input: LifeVoiceInput | null | undefined): LifeVoiceInput | null {
  if (!input) return null;
  const copy: LifeVoiceInput = structuredClone(input);
  for (const fact of copy.facts) {
    if (fact.source) Object.freeze(fact.source);
    Object.freeze(fact);
  }
  Object.freeze(copy.facts);
  if(copy.selectedRefs)Object.freeze(copy.selectedRefs);
  if (copy.ties) {
    for (const tie of copy.ties) Object.freeze(tie);
    Object.freeze(copy.ties);
  }
  return Object.freeze(copy);
}

function speakableFact(f: LifeFactIn): boolean {
  return f.state !== 'past' || (typeof f.line === 'string' && f.line.trim().length > 0);
}

function factText(f: LifeFactIn): string {
  return f.state === 'past' ? f.line! : f.text;
}

/* ============================================================================
 * 三、追问挑拍（纯函数）
 * ========================================================================== */

/** 接着上一句问「然后呢」一类的追问口头标记（不要求有历史：规则模式没有历史桶） */
const BEAT_FOLLOW_UP: readonly string[] = [
  '后来', '然后', '接着', '结果', '怎么样了', '怎样了', '后面', '又怎么', '怎么收场', '怎么办了'
];

function newerFirst(a: LifeFactIn, b: LifeFactIn): number {
  return ((b.at ?? 0) - (a.at ?? 0)) || (b.arc - a.arc) || (b.beat - a.beat)
    || ((a.ref ?? a.text) < (b.ref ?? b.text) ? -1 : (a.ref ?? a.text) > (b.ref ?? b.text) ? 1 : 0);
}

/** The existing garden duty uses these names for the same place. */
function canonicalLifeText(text: string): string { return text.replace(/药田|药圃/g, '药园'); }

function relevance(f: LifeFactIn, q: ReturnType<typeof queryShapeOf>): number {
  let s = 0;
  for (const g of q.groups) if (g.some((t) => canonicalLifeText(factText(f)).includes(t))) s += 50;
  for (const bg of contentBigramsOf(canonicalLifeText(factText(f)))) if (q.bigrams.has(bg)) s += 10;
  return s;
}

export function isBeatFollowUp(question: string): boolean {
  const q = typeof question === 'string' ? question : '';
  return BEAT_FOLLOW_UP.some((c) => q.includes(c));
}

/**
 * 按这一问从已过滤的事实里挑至多 `limit` 条。
 *
 * ```
 * 有相关的（人名 / 物件二字词命中）    ⇒ 只给相关的：相关分高 → 新（段、拍）→ 兜底序
 * 点名了具体的人 / 地点却没有相关的     ⇒ 不给（不拿无关的凑数）
 * 追问「后来呢」或宽泛打听「最近怎样」   ⇒ 最新的几条
 * 其余（寒暄、问价、问路……）           ⇒ 不给
 * ```
 */
export function pickLifeFacts(question: string, facts: readonly LifeFactIn[], limit: number, speakerId?: string): LifeFactIn[] {
  const cap = Math.max(0, Math.trunc(limit));
  if (!facts.length || cap === 0 || speakerId==='wangzhanggui'&&innPriceQuestion(question)) return [];
  const available = facts.filter(speakableFact);
  const q = queryShapeOf(canonicalLifeText(question), speakerId);
  // Addressing the speaker is not evidence that a fact answers the question.
  const speakerWords=contentBigramsOf(speakerId ? staticNpcDef(speakerId)?.name ?? '' : '');
  q.bigrams=new Set([...q.bigrams].filter(word=>!speakerWords.has(word)));
  const scored = available.map((f) => ({ f, s: relevance(f, q) })).filter((x) => x.s > 0);
  if (scored.length) {
    scored.sort((a, b) => (b.s - a.s) || newerFirst(a.f, b.f));
    return scored.slice(0, cap).map((x) => x.f);
  }
  if (q.specific) return [];
  if (!q.broad && !isBeatFollowUp(question) && lifeQuestionKind(question) !== 'life') return [];
  if (!generalLifeInquiry(question)) return [];
  return [...available].sort(newerFirst).slice(0, cap);
}

/**
 * Only the facts the question really names (same scoring as `pickLifeFacts`, without its broad "latest" fallbacks).
 * D-NPC-LIFE-AI-01 uses it to let rules answer about AI-written facts before any local semantic ranking.
 */
export function scoredLifeFacts(question: string, facts: readonly LifeFactIn[], limit: number, speakerId?: string): LifeFactIn[] {
  const cap = Math.max(0, Math.trunc(limit));
  if (!facts.length || cap === 0 || speakerId==='wangzhanggui'&&innPriceQuestion(question)) return [];
  const q = queryShapeOf(canonicalLifeText(question), speakerId);
  const speakerWords = contentBigramsOf(speakerId ? staticNpcDef(speakerId)?.name ?? '' : '');
  q.bigrams = new Set([...q.bigrams].filter(word => !speakerWords.has(word)));
  return facts.filter(speakableFact).map(f => ({ f, s: relevance(f, q) })).filter(x => x.s > 0)
    .sort((a, b) => (b.s - a.s) || newerFirst(a.f, b.f)).slice(0, cap).map(x => x.f);
}

export type LifeFollowUp =
  | { kind: 'beat'; fact: LifeFactIn }
  | { kind: 'unknown'; text: string };

/**
 * 规则模式（AI 关 / 额度耗尽 / 失败回退）下的追问回答。
 *
 * - 问句不涉及近况（既不追问、也没命中任何已发生的事实） ⇒ `null`，由既有规则路径照常回答；
 * - 命中某一拍 ⇒ `{ beat }`：调用方说那一拍的话（先过 A 侧的透露门槛，本函数不知道门槛）；
 * - 明确追问「后来呢」，却没有任何可说的已发生事实 ⇒ `{ unknown }`：人物表里的「不知道」句，
 *   **不**编后续（DRAFT 例 1：被问到不知道结果的事，按人设拐开话头）。
 *   名单外的人没有人物表句 ⇒ 通用一句，且仍是「不知道」而不是编造。
 */
export function lifeFollowUpReply(npcId: string, question: string, facts: readonly LifeFactIn[]): LifeFollowUp | null {
  const picked = pickLifeFacts(question, facts, 1, npcId);
  if (picked.length) return { kind: 'beat', fact: picked[0]! };
  if (isBeatFollowUp(question)) return { kind: 'unknown', text: lifeUnknownLine(npcId) ?? LIFE_UNKNOWN_REPLY };
  return null;
}

/* ============================================================================
 * 四、AI 载荷投影（唯一实现；两条链路共用）
 * ========================================================================== */

export interface LifeVoiceView {
  life?: Array<{ text: string; via: string; state: 'current' | 'past' }>;
  ties?: Array<{ with: string; text: string }>;
}

/**
 * 载荷里的 `life` / `ties`：
 *   · `life`：按这一问挑出的 ≤ 2 条（不相关 ⇒ 没有这个键），`via` 沿用知识的来源口径；
 *   · `ties`：只有问句**点名了那个人**才带，≤ 1 条。
 * 两个键缺省时载荷与改动前**逐字节相同**。
 */
export function lifeVoiceViewOf(input: LifeVoiceInput | null | undefined, question: string, speakerId?: string): LifeVoiceView {
  const out: LifeVoiceView = {};
  if (!input) return out;
  const picked = input.selectedRefs
    ? input.selectedRefs.flatMap(ref=>input.facts.filter(f=>f.ref===ref&&speakableFact(f))).slice(0,LIFE_VOICE_MAX_FACTS)
    : pickLifeFacts(question, input.facts, LIFE_VOICE_MAX_FACTS, speakerId);
  if (picked.length) {
    out.life = picked.map((f) => ({ text: truncateText(factText(f), LIFE_VOICE_FACT_CHARS), via: VIA_LABEL[f.via] ?? VIA_LABEL.heard, state: f.state ?? 'current' }));
  }
  const q = typeof question === 'string' ? question : '';
  const ties = (input.ties ?? []).filter((t) => t.with.length > 0 && q.includes(t.with)).slice(0, LIFE_VOICE_MAX_TIES);
  if (ties.length) out.ties = ties.map((t) => ({ with: t.with, text: truncateText(t.text, LIFE_VOICE_TIE_CHARS) }));
  return out;
}
