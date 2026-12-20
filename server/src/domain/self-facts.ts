/**
 * ★ T-237 / D-253 · D-255 · D-260：**NPC 自述事实锁定的裁决**（纯函数；不读库、不写世界、不掷随机数）。
 *
 * AI 在自由应答（`npc_reply`，仅 tier2/3）里可以附带 `self_facts`（他第一次讲自己的出身 / 师承 /
 * 年纪 / 旧事）。本模块只回答一个问题：**这几条和他以前说过的、作者给他写好的，对不对得上？**
 *
 * - 对不上（单值键与预置 / 已锁相左；或 PAST_SILENT 的人开口讲自己）⇒ `conflict`：整条回复作废走兜底。
 * - 对得上 ⇒ `ok`，`toLock` = 这次新出现、可以锁住的条目（由调用方在**回复被采纳之后**写库）。
 * - 推托话 / 张冠李戴 / 旧事槽满 ⇒ 该条 `dropped`（不判冲突，也不锁）。
 *
 * ⚠️ 铁律 3：锁定的只是「他嘴上说过什么」，**只约束说什么**，不参与任何判定 / 剧情 / 数值。
 *    domain 规则层**不许** import `self-fact-repo`（有源码守卫）；本文件也不 import 它 —— 已锁事实由调用方传入。
 *
 * ## 比对口径（D-255 探针修正）
 * 模型同一件事每次措辞不同 ⇒ 不逐字比，用「内容二字词」重合判相近：
 * 规范化（NFKC）→ 按标点 / 空白切段 → 段内相邻两个汉字成词 → 去掉含虚字的词。
 * - **AI 对 AI（已锁）**：`Jaccard ≥ 0.2` 或 `重合 / 较小集 ≥ 0.5`（小集基本被大集包含）或规范化后互相包含。
 * - **AI 对预置**（作者写的 bio / former / oldEvent，比 AI 的一句长得多）：重合二字词 ≥ 1 即一致。
 *   宽：宁可漏判冲突（那只是"没锁住一句说法"），也不误杀整条回复；样本表见 t237 测试。
 */
import type { NpcPast, WorldState } from './types.ts';
import { PAST_SILENT, pastOf } from './npc-past.ts';
import { LOCATIONS, NPCS } from './world-data.ts';

/* ============================================================================
 * 一、键与参数（唯一出处；`dialogue-runner.SELF_FACT_KEYS` 与之逐项相同，有断言）
 * ========================================================================== */

export const SELF_FACT_SINGLE_KEYS = ['origin', 'master', 'age_band'] as const;
export const PAST_EVENT_KEYS = ['past_event:1', 'past_event:2', 'past_event:3'] as const;
export const ALL_SELF_FACT_KEYS: readonly string[] = [...SELF_FACT_SINGLE_KEYS, ...PAST_EVENT_KEYS];

export const SELF_FACTS = Object.freeze({
  /** 每条 value 上限（code point） */
  valueMax: 40,
  /** 入 prompt 最多几条 */
  promptMax: 6,
  /** AI 对 AI：Jaccard 阈值 */
  jaccardMin: 0.2,
  /** AI 对 AI：重合 / 较小集 阈值（"互相包含"的宽松版） */
  containMin: 0.5,
  /** AI 对预置：至少重合几个二字词 */
  presetOverlapMin: 1,
  /** 旧事 AI 对 AI：再宽一档 —— 共享内容二字词 ≥ 2 也算同一件（误判只是少锁一条） */
  pastSharedMin: 2
});

export interface FactLike { readonly key: string; readonly value: string }

/** 已锁（库里来的）—— 只要键值 */
export type LockedFact = FactLike;

/** 预置（每次从 `pastOf` 现算，**不入库**） */
export interface PresetSelfFacts {
  /** origin 的比对参照（bio + former 原文）；无 ⇒ undefined */
  readonly origin?: string;
  /** 旧事比对参照（oldEvent、bio）—— 只做去重 */
  readonly pastRefs: readonly string[];
  /** 预置旧事占住的槽（有 oldEvent ⇒ `past_event:1`） */
  readonly pastSlotsTaken: readonly string[];
  /** 入 prompt 的预置条目（非 past：origin = bio 截 40 字） */
  readonly prompt: readonly FactLike[];
}

export const EMPTY_PRESET: PresetSelfFacts = Object.freeze({ pastRefs: [], pastSlotsTaken: [], prompt: [] });

export type DropReason = 'evasive' | 'foreign_entity' | 'slots_full' | 'same_as_known';

export interface SelfFactJudgement {
  verdict: 'ok' | 'conflict';
  /** 可以锁的条目（past_event 已改成实际落位的槽键） */
  toLock: FactLike[];
  dropped: Array<{ fact: FactLike; why: DropReason }>;
  /** conflict 时：哪一条、对的是什么 */
  conflict?: { fact: FactLike; against: 'preset' | 'locked' | 'silent' };
}

export interface SelfFactJudgeCtx {
  /** 覆盖默认的"别人名字 / 地名"表（测试用；缺省 = 静态表，见 `foreignTermsOf`） */
  foreignTerms?: readonly string[];
}

/* ============================================================================
 * 二、文本口径
 * ========================================================================== */

/** 推托话：模型会把"不提师承""含糊，只说虚长几岁"当值交出来（D-255 ③）⇒ 不锁 */
export const EVASIVE_MARKS: readonly string[] = [
  '不提', '不愿', '不说', '不肯', '不便', '含糊', '随缘', '记不清', '记不得', '莫问', '不足道', '不值一提', '无可奉告', '不必问', '忘了'
];

/** 虚字：含它的二字词不算"内容词" */
const STOP_CHARS: ReadonlySet<string> = new Set(Array.from('的了是在我他她你也就便才只那这一个着过之而与和又都很么吗呢吧啊把被给让说其此'));

export function normalizeFactText(s: string): string {
  return (typeof s === 'string' ? s : '').normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, '');
}

/** 内容二字词（段内相邻两个汉字；不跨标点；去虚字） */
export function contentBigrams(s: string): Set<string> {
  const out = new Set<string>();
  const segs = (typeof s === 'string' ? s : '').normalize('NFKC').split(/[^\p{L}\p{N}]+/u);
  for (const seg of segs) {
    const cs = Array.from(seg);
    for (let i = 0; i + 1 < cs.length; i++) {
      const a = cs[i]!, b = cs[i + 1]!;
      if (!/\p{Script=Han}/u.test(a) || !/\p{Script=Han}/u.test(b)) continue;
      if (STOP_CHARS.has(a) || STOP_CHARS.has(b)) continue;
      out.add(a + b);
    }
  }
  return out;
}

function overlapOf(a: Set<string>, b: Set<string>): number {
  let n = 0;
  for (const x of a) if (b.has(x)) n++;
  return n;
}

/** AI 对 AI：两句说的是不是同一回事 */
export function similarFacts(a: string, b: string): boolean {
  const na = normalizeFactText(a), nb = normalizeFactText(b);
  if (!na || !nb) return false;
  if (na.includes(nb) || nb.includes(na)) return true;
  const A = contentBigrams(a), B = contentBigrams(b);
  if (A.size === 0 || B.size === 0) return false;
  const inter = overlapOf(A, B);
  const jac = inter / (A.size + B.size - inter);
  return jac >= SELF_FACTS.jaccardMin || inter / Math.min(A.size, B.size) >= SELF_FACTS.containMin;
}

/** AI 对预置（作者原文）：有重合二字词即一致 */
export function matchesPreset(ref: string, value: string): boolean {
  const nr = normalizeFactText(ref), nv = normalizeFactText(value);
  if (!nr || !nv) return false;
  if (nr.includes(nv)) return true;
  return overlapOf(contentBigrams(ref), contentBigrams(value)) >= SELF_FACTS.presetOverlapMin;
}

export function isEvasive(value: string): boolean {
  const v = normalizeFactText(value);
  return EVASIVE_MARKS.some((m) => v.includes(m));
}

/**
 * 地名短称（D-255 ④：玄清子把传闻里「破庙那位」说成师承）。只收**专指本作某处**的短称；
 * 「山林 / 山脚 / 官道 / 北门」这类泛词不收 —— 它们也是普通人说自己来历时的常用词。
 */
const PLACE_ALIASES: readonly string[] = ['破庙', '酒肆', '药铺', '铁匠铺', '青云山', '青云宗', '河湾', '青蒲'];

/** 本 NPC 自己的称呼（静态整名 + `·` 两段） */
function ownTermsOf(npcId: string): string[] {
  const d = (NPCS as Record<string, { name: string } | undefined>)[npcId];
  return d ? [...new Set([d.name, ...d.name.split('·')])].filter((t) => Array.from(t).length >= 2) : [];
}

/**
 * "别人的名字或地名"表（静态）：其他卡司的整名与专名段（`·` 后那段；无 `·` 用整名）、
 * 地名整名 + 少量专指短称。**他自己的称呼除外**。确定性排序。
 */
export function foreignTermsOf(npcId: string): string[] {
  const own = new Set(ownTermsOf(npcId));
  const terms = new Set<string>();
  for (const [id, d] of Object.entries(NPCS as Record<string, { name: string }>)) {
    if (id === npcId) continue;
    const parts = d.name.split('·');
    for (const t of [d.name, parts[parts.length - 1]!]) if (Array.from(t).length >= 2) terms.add(t);
  }
  for (const L of Object.values(LOCATIONS as Record<string, { name: string }>)) if (Array.from(L.name).length >= 2) terms.add(L.name);
  for (const a of PLACE_ALIASES) terms.add(a);
  return [...terms].filter((t) => !own.has(t)).sort();
}

/* ============================================================================
 * 三、预置
 * ========================================================================== */

function clip(s: string, max: number): string {
  const cs = Array.from(s);
  return cs.length <= max ? s : cs.slice(0, max).join('');
}

/** 从一份过往映射出预置（纯函数） */
export function presetFromPast(past: NpcPast | null): PresetSelfFacts {
  if (!past) return EMPTY_PRESET;
  const origin = [past.bio, past.former].filter((s) => typeof s === 'string' && s.trim() !== '').join('；');
  const pastRefs = [past.oldEvent, past.bio].filter((s) => typeof s === 'string' && s.trim() !== '');
  return Object.freeze({
    ...(origin ? { origin } : {}),
    pastRefs,
    pastSlotsTaken: past.oldEvent && past.oldEvent.trim() ? ['past_event:1'] : [],
    prompt: past.bio && past.bio.trim() ? [{ key: 'origin', value: clip(past.bio.trim(), SELF_FACTS.valueMax) }] : []
  });
}

/** 他是不是"不谈从前"的人（PAST_SILENT：脚本角色 + 李慕白） */
export function isPastSilent(npcId: string): boolean {
  return PAST_SILENT.has(npcId);
}

/** 预置（读世界：`pastOf`）。PAST_SILENT ⇒ 空（他什么都不该说，也不给 prompt 看） */
export function presetSelfFactsOf(world: WorldState, npcId: string): PresetSelfFacts {
  if (isPastSilent(npcId)) return EMPTY_PRESET;
  return presetFromPast(pastOf(world, npcId));
}

/**
 * 入 prompt 的 `self_facts`：每个键取**一条**（预置优先，否则已锁），按键升序、≤6 条、每条 ≤40 字。
 * PAST_SILENT ⇒ 空。
 */
export function promptSelfFacts(npcId: string, locked: readonly LockedFact[], preset: PresetSelfFacts): FactLike[] {
  if (isPastSilent(npcId)) return [];
  const byKey = new Map<string, string>();
  for (const f of preset.prompt) if (ALL_SELF_FACT_KEYS.includes(f.key)) byKey.set(f.key, f.value);
  for (const f of locked) if (ALL_SELF_FACT_KEYS.includes(f.key) && !byKey.has(f.key)) byKey.set(f.key, f.value);
  return [...byKey.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .slice(0, SELF_FACTS.promptMax)
    .map(([key, value]) => ({ key, value: clip(value, SELF_FACTS.valueMax) }));
}

/* ============================================================================
 * 四、裁决
 * ========================================================================== */

/**
 * ★ 裁决一批自述（顺序 = 模型给的顺序；结果只取决于入参，可复现）。
 *
 * 1. PAST_SILENT（含李慕白）且有任何条目 ⇒ `conflict`。
 * 2. 逐条：推托话 ⇒ dropped(evasive)；含别人名字 / 地名 ⇒ dropped(foreign_entity)。
 * 3. 单值键：预置有 ⇒ 与预置比（`matchesPreset`）；否则与已锁比（`similarFacts`）；都没有 ⇒ 锁。
 *    不一致 ⇒ `conflict`（整批作废，`toLock` 清空）。
 * 4. past_event：集合语义，模型给的编号不看。与预置 / 已锁 / 本批已收的任一相近 ⇒ dropped(same_as_known)；
 *    否则占下一个空槽（预置 oldEvent 占 1 号）；槽满 ⇒ dropped(slots_full)。
 */
export function judgeSelfFacts(
  npcId: string,
  incoming: readonly FactLike[],
  locked: readonly LockedFact[],
  preset: PresetSelfFacts,
  ctx: SelfFactJudgeCtx = {}
): SelfFactJudgement {
  const toLock: FactLike[] = [];
  const dropped: SelfFactJudgement['dropped'] = [];
  if (!incoming.length) return { verdict: 'ok', toLock, dropped };
  if (isPastSilent(npcId)) return { verdict: 'conflict', toLock: [], dropped: [], conflict: { fact: incoming[0]!, against: 'silent' } };

  /* 他自己的预置原文里就有的名字 / 地名（乞儿的旧事里有玄清子、酒肆）不算张冠李戴 */
  const ownText = [preset.origin ?? '', ...preset.pastRefs].join('｜');
  const foreign = (ctx.foreignTerms ?? foreignTermsOf(npcId)).filter((t) => !ownText.includes(t));
  const lockedByKey = new Map<string, string>();
  for (const f of locked) if (ALL_SELF_FACT_KEYS.includes(f.key) && !lockedByKey.has(f.key)) lockedByKey.set(f.key, f.value);
  const pastKnown: string[] = [...preset.pastRefs];
  for (const k of PAST_EVENT_KEYS) { const v = lockedByKey.get(k); if (v) pastKnown.push(v); }
  const taken = new Set<string>([...preset.pastSlotsTaken, ...PAST_EVENT_KEYS.filter((k) => lockedByKey.has(k))]);

  for (const fact of incoming) {
    const value = typeof fact.value === 'string' ? fact.value.trim() : '';
    if (!value || !ALL_SELF_FACT_KEYS.includes(fact.key)) continue;
    if (isEvasive(value)) { dropped.push({ fact, why: 'evasive' }); continue; }
    if (foreign.some((t) => value.includes(t))) { dropped.push({ fact, why: 'foreign_entity' }); continue; }

    if ((SELF_FACT_SINGLE_KEYS as readonly string[]).includes(fact.key)) {
      const presetRef = fact.key === 'origin' ? preset.origin : undefined;
      if (presetRef !== undefined) {
        if (!matchesPreset(presetRef, value)) return { verdict: 'conflict', toLock: [], dropped, conflict: { fact, against: 'preset' } };
        continue;
      }
      const prev = lockedByKey.get(fact.key);
      if (prev !== undefined) {
        if (!similarFacts(prev, value)) return { verdict: 'conflict', toLock: [], dropped, conflict: { fact, against: 'locked' } };
        continue;
      }
      toLock.push({ key: fact.key, value });
      lockedByKey.set(fact.key, value);
      continue;
    }

    /* past_event：集合 */
    const same = preset.pastRefs.some((r) => matchesPresetPast(r, value))
      || pastKnown.slice(preset.pastRefs.length).some((r) => similarPast(r, value));
    if (same) { dropped.push({ fact, why: 'same_as_known' }); continue; }
    const slot = PAST_EVENT_KEYS.find((k) => !taken.has(k));
    if (!slot) { dropped.push({ fact, why: 'slots_full' }); continue; }
    taken.add(slot);
    pastKnown.push(value);
    toLock.push({ key: slot, value });
  }
  return { verdict: 'ok', toLock, dropped };
}

/** 旧事 AI 对 AI：`similarFacts` 或共享内容二字词 ≥ pastSharedMin */
export function similarPast(a: string, b: string): boolean {
  return similarFacts(a, b) || overlapOf(contentBigrams(a), contentBigrams(b)) >= SELF_FACTS.pastSharedMin;
}

/** 旧事对预置：与 origin 同一口径（有重合二字词 ⇒ 同一件） */
function matchesPresetPast(ref: string, value: string): boolean {
  return matchesPreset(ref, value);
}
