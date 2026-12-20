/**
 * ★ **T-235 / D-253：会话结束的规则摘要**（确定性模板；每场必写 —— D-253 闸①）。
 *
 * 输入只有 T-233 的 `SessionEnded`（闭集话题键 / 打字次数 / 他细没细说）；输出一条
 * `{title ≤20, content ≤120}`，**NPC 视角**（「对方向你问过路」—— 与 `CHAT_MEMO_TOPICS` 同一口吻），
 * 交给 `pair-memory-repo.appendPairMemory(source:'rule')` 落库。
 *
 * 三条边界：
 *   · **不含玩家原话** —— `SessionEnded` 本来就不带原话，这里也只读闭集措辞表；
 *   · **纯函数** —— 不读世界、不读时间、不掷随机数：同一个输入永远同一个输出；
 *   · **有界** —— 话题按首次出现序逐个放，放不下就停（不在半句处截断）；不认识的键丢掉。
 */
import type { SessionEnded } from './social.ts';
import { CHAT_MEMO_PAST, CHAT_MEMO_TOPICS } from './data/chat-memo.ts';

/** 上限（与 `pair-memory-repo.PAIR_MEMORY` 同值；domain 不依赖 db，两侧由 t235 测试钉住相等） */
export const PAIR_SUMMARY_LIMITS = Object.freeze({ titleMax: 20, contentMax: 120 });

/**
 * 标题用的短标签（闭集，键 = `CHAT_MEMO_TOPICS` 的键 + `past`；两侧由 t235 测试钉住相等）。
 * 措辞同样是 NPC 视角里「对方做过的事」的缩写。
 */
export const PAIR_SUMMARY_TITLE_LABELS: Readonly<Record<string, string>> = Object.freeze({
  rumor: '打听消息',
  way: '问路',
  trade: '问价钱',
  dao: '聊修行',
  self: '问来历',
  other: '闲聊',
  qingyike: '问青衣客',
  jiuan: '问旧案',
  yaoxiang: '问药箱封条',
  fengfu: '问封符',
  heifeng: '问黑风寨',
  qingyun: '问青云宗',
  xiulian: '请教修炼',
  wuyi: '请教武艺',
  yao: '问丹药',
  sect_process: '问入门考核',
  [CHAT_MEMO_PAST]: '问起从前'
});

/** 没有可识别话题时的标题 */
const TITLE_EMPTY = '闲聊几句';
const TITLE_SEP = '、';
const CONTENT_SEP = '；';

export interface RuleSummary {
  title: string;
  content: string;
}

function cpLen(s: string): number {
  return Array.from(s).length;
}

/** 某个话题键在正文里的那半句（NPC 视角）；不认识 ⇒ null */
function topicPhrase(k: string): string | null {
  if (k === CHAT_MEMO_PAST) return '对方问起你从前';
  return CHAT_MEMO_TOPICS[k] ?? null;
}

/** 收尾那半句：打字次数 + 他细没细说 */
function tailOf(turns: number, held: boolean): string {
  const n = Math.max(0, Math.trunc(turns));
  return '这一场对方开口' + n + '回' + (held ? '，有些话你没细说' : '') + '。';
}

/**
 * ★ 规则摘要（确定性）。`topics` 去重后按首次出现序；不认识的键丢掉；
 * 标题与正文都**整段放或不放**，不切半句。
 */
export function ruleSummaryOf(ended: Pick<SessionEnded, 'topics' | 'turns' | 'held'>): RuleSummary {
  const keys: string[] = [];
  for (const k of Array.isArray(ended.topics) ? ended.topics : []) {
    if (typeof k !== 'string' || keys.includes(k)) continue;
    if (PAIR_SUMMARY_TITLE_LABELS[k] === undefined || topicPhrase(k) === null) continue;
    keys.push(k);
  }

  /* 标题：短标签用「、」连，放不下就停 */
  let title = '';
  for (const k of keys) {
    const next = title ? title + TITLE_SEP + PAIR_SUMMARY_TITLE_LABELS[k]! : PAIR_SUMMARY_TITLE_LABELS[k]!;
    if (cpLen(next) > PAIR_SUMMARY_LIMITS.titleMax) break;
    title = next;
  }
  if (!title) title = TITLE_EMPTY;

  /* 正文：话题半句用「；」连，最后一定留得下收尾那半句 */
  const tail = tailOf(ended.turns, ended.held === true);
  const budget = PAIR_SUMMARY_LIMITS.contentMax - cpLen(tail);
  let body = '';
  for (const k of keys) {
    const ph = topicPhrase(k)!;
    const next = body ? body + CONTENT_SEP + ph : ph;
    if (cpLen(next) + 1 > budget) break;           /* +1 = 「。」 */
    body = next;
  }
  const content = body ? body + '。' + tail : '你们闲聊过几句。' + tail;
  return { title, content };
}
