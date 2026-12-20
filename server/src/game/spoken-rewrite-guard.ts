/**
 * ★ **共用判据：一段「规则文本」被 AI 只换说法之后的审核**（纯函数，可单测）。
 *
 * 为什么要有这一层：C2-58b（奇遇白描）与 C2-59b（山下旧识专线台词）要守的是**同一件事** ——
 * 规则先定事实，AI 只换说法；变出来的新东西一律判死，由调用方**整句回退规则原文**。
 * 两条线只差"必须以什么开头"（白描是 `【奇遇 · 标题】`，台词是 `⟨名字⟩`），
 * 所以判据写一份、参数化 label —— **不许长出第二套**（本仓最忌讳的漂移形状）。
 *
 * 五道（不过即 `null`）：
 *   ① 结构：单段（换行直接判死）· 无 ASCII 尖括号 / 花括号 / Markdown 记号 · 无拉丁字母（防提示词泄漏）
 *   ② 长度：≤ `maxChars`（含 label）
 *   ③ label 原样：玩家据此认出"这是哪一条奇遇 / 谁在说话"；label 之后还要有 `minTail` 个字（缺省 6）
 *   ④ 数字：全角 / 半角直接禁；中文数目只许**原文里出现过**的串（先剔 `NUM_IDIOMS` 惯用语）
 *   ⑤ 实体与禁词：已登记的地点 / 物品 / NPC / 宗门名，原文里没出现过的不许出现；奖励类与元话语禁词同理
 *
 * ⚠️ **覆盖边界（如实登记，不假装更宽）**：它拦得住"新数字 / 新专名 / 禁词 / 结构破坏 / 丢 label"，
 * 拦不住"用普通词汇编一句原文里没有的事实"。所以每条线的提示词都明写"事实一句不增"，
 * 而**数值与结算本来就不在这条线上**（AI 文本永不参与结算）。
 */
import { ITEMS, LOCATIONS, NPCS } from '../domain/world-data.ts';
import { SECTS } from '../domain/data/sects.ts';

export interface SpokenRewriteOptions {
  /** 输出**必须原样以它开头**（白描：`【奇遇 · 标题】`；台词：`⟨名字⟩`） */
  label: string;
  /** 长度上限（含 label） */
  maxChars: number;
  /** label 之后至少要有几个字（缺省 6） */
  minTail?: number;
}

/** 中文数目（与破境审核同一套口径：先剔惯用语，再逐串比原文） */
const NUM_RUN = /[零〇一二两三四五六七八九十百千万亿]+/g;
const NUM_IDIOMS = /十分|千万|万一|万物|万千|一一|一些|一般|一样|一时|一切|一心|一念|一点|一道|一盏|一位|一片|一阵|一缕|一丝|一口|一层层/g;
const NUM_PROMISE = /[零〇一二两三四五六七八九十百千万]+(?:成|倍)|翻倍|加倍|百分|几成/;

/** 核心禁词：原文里没有就不许出现（奖励 / 前置 / 元话语 / 承诺） */
const BANNED = [
  '奖励', '报酬', '赏赐', '任务', '系统', '玩家', '数值', '属性', '概率', '几率', '成功率',
  '必定', '必然', '一定成功', '保证', '万无一失', '百发百中', '包过', '稳过', '提示词', '人工智能', '作为一个'
];

let KNOWN_NAMES: string[] | null = null;
/** 已登记的地点 / 物品 / NPC / 宗门名（长名在前，便于先剔除允许的长名） */
export function knownNameList(): string[] {
  if (KNOWN_NAMES) return KNOWN_NAMES;
  const set = new Set<string>();
  for (const v of Object.values(LOCATIONS)) if (v?.name && [...v.name].length >= 2) set.add(v.name);
  for (const [k, v] of Object.entries(ITEMS)) { const n = (v as { name?: string }).name ?? k; if ([...n].length >= 2) set.add(n); }
  for (const v of Object.values(NPCS)) if (v?.name && [...v.name].length >= 2) set.add(v.name);
  for (const s of Object.values(SECTS)) {
    set.add(s.name);
    for (const l of Object.values(s.locations)) if (l.name && [...l.name].length >= 2) set.add(l.name);
    for (const n of Object.values(s.npcs)) if (n.name && [...n.name].length >= 2) set.add(n.name);
  }
  KNOWN_NAMES = [...set].sort((a, b) => b.length - a.length);
  return KNOWN_NAMES;
}

/**
 * 审核一段改写结果。
 *
 * @returns 通过 ⇒ 规范化后的文本（换行折成单段，但**含换行的原文会被直接判死**）；不通过 ⇒ `null`
 */
export function guardSpokenRewrite(original: string, text: unknown, o: SpokenRewriteOptions): string | null {
  if (typeof text !== 'string') return null;
  if (!o.label) return null;
  /* ① 结构：单段（换行直接判死）· 无 ASCII 尖括号 / 花括号 / Markdown 记号 · 无拉丁字母 */
  if (/[\r\n]/.test(text)) return null;
  const out = text.replace(/\s+/g, ' ').trim();
  if (!out || /[<>{}#*`|\\]/.test(out) || /[A-Za-z]/.test(out)) return null;
  /* ② 长度（含 label） */
  if ([...out].length > o.maxChars) return null;
  /* ③ label 原样、且 label 之后还有正文 */
  if (!out.startsWith(o.label)) return null;
  if ([...out.slice(o.label.length)].length < (o.minTail ?? 6)) return null;
  /* ④ 数字 */
  const n = out.normalize('NFKC');
  if (/[0-9０-９%‰]/.test(n)) return null;
  const rule = original.normalize('NFKC');
  if (NUM_PROMISE.test(n) && !NUM_PROMISE.test(rule)) return null;
  const ruleRuns = new Set(rule.match(NUM_RUN) ?? []);
  const scan = n.replace(NUM_IDIOMS, '');
  for (const m of scan.matchAll(NUM_RUN)) {
    if (m[0] === '一' || ruleRuns.has(m[0])) continue;
    return null;
  }
  /* ⑤ 实体与禁词 */
  for (const w of BANNED) if (out.includes(w) && !original.includes(w)) return null;
  let rest = out;
  const known = knownNameList();
  for (const name of known) if (original.includes(name)) rest = rest.split(name).join('〇');
  for (const name of known) if (rest.includes(name)) return null;
  return out;
}
