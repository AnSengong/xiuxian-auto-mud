/**
 * ★ C2-11d / D-310：破境资料 / 经历 AI 改写的**载荷与审核**（纯函数，可单测）。
 *
 * 事实由规则先定：资料的 noteId / factIds / 变体 / 固定原文、经历的关口 / 步骤 / 选择都已落进玩家存档，
 * 这里只把「同一份事实」交给 AIGateway 的 event_polish 个人子模板换一种讲法，并对回来的文本做五道审核：
 *   ① 结构 / 长度（≤240 字，单段，不像 JSON / 标记语言）
 *   ② 标注口径：资料必须以「讲解：」或「寓言：」开头；经历必须保留原文的关口标签（如「心关：」）
 *   ③ 不许数字与数值性承诺（阿拉伯数字、百分比、几成 / 倍、原文里没有的中文数目）
 *   ④ 白名单实体：已登记的地点 / 物品 / NPC 名，只有原文里出现过的与本条来源允许的才可出现；另加核心禁词
 *   ⑤ 剧透边界（复用 chapter-guard）+ 事实一致性（主题关键词至少保留一个；经历还要保留所作选择的关键词）
 * 不通过 ⇒ 调用方保留固定版本。本模块不写任何东西。
 */
import type { Player } from '../domain/types.ts';
import { ruleSeed, type RealmExperience, type RealmNote, type RealmTheme } from '../domain/realm-records.ts';
import { experienceBindingFor, experienceRuleText, EXPERIENCE_CHOICE_LABELS } from '../domain/realm-experience.ts';
import { BREAKTHROUGH } from '../domain/data/breakthrough.ts';
import { LOCATIONS, ITEMS, NPCS } from '../domain/world-data.ts';
import { chapterPolicy, chapterSpoiler, type ChapterPolicy } from './chapter-guard.ts';
import type { RealmAiSubtemplate } from '../db/repositories/realm-ai-text-repo.ts';

export const REALM_AI_MAX_CHARS = 240;
/** 规则版本之外，改写口径（提示 + 审核）自身的版本；改审核规则时 +1，旧缓存随 anchor 失效 */
export const REALM_AI_AUDIT_VERSION = 2;

/** 事实一致性：每个主题至少保留其中一个（30 个固定变体自身都满足，有定向断言） */
export const REALM_THEME_KEYWORDS: Readonly<Record<RealmTheme, readonly string[]>> = {
  accumulation: ['积累', '周天', '修为'],
  insight: ['感悟', '读经', '体会', '点拨', '阅读'],
  risk: ['强冲', '风险', '失手'],
  protection: ['护脉'],
  recovery: ['心魔', '静坐', '问心', '清心', '心神', '失手'],
  experience: ['经历']
};
export const EXPERIENCE_GATE_KEYWORDS: Readonly<Record<3 | 6, readonly string[]>> = {
  3: ['心关', '问心', '静处'],
  6: ['夜巡', '药园', '药苗']
};
export const EXPERIENCE_CHOICE_KEYWORDS: Readonly<Record<3 | 6, Readonly<Record<string, readonly string[]>>>> = {
  3: { observe: ['静观', '杂念'], protect: ['清明', '守住'], report: ['师长', '心事'] },
  6: { observe: ['暗处', '究竟'], protect: ['药苗'], report: ['痕迹', '禀报'] }
};
/** 核心禁词：原文里没有就不许出现（奖励 / 前置 / 丹方 / 隐藏命格 / 承诺 / 元话语） */
export const REALM_AI_BANNED: readonly string[] = [
  '奖励', '报酬', '赏赐', '丹方', '配方', '配料', '命格', '底牌', '任务', '系统', '玩家', '数值', '属性',
  '概率', '几率', '成功率', '必定', '必然', '一定成功', '保证', '万无一失', '百发百中', '包过', '稳过',
  '真相', '人工智能', '模型', '提示词', '作为一个'
];

export interface RealmAiTarget {
  subtemplate: RealmAiSubtemplate;
  /** rule-owned 实例（玩家内唯一）：'note:3:risk' / 'experience:3' */
  instanceId: string;
  /** 同实例同规则版本判据（规则版本 | 种子 | 获得时刻 | 原文指纹 | 审核版本） */
  anchor: string;
  /** 记给预算账本的实例键（≤120；含 anchor 指纹，新实例不被旧实例的「已用」挡住） */
  ledgerInstanceId: string;
  /** 规则固定原文（权威；审核失败就用它） */
  ruleText: string;
  /** 开头必须保留的标注（资料：讲解 / 寓言 二选一；经历：原文标签） */
  labels: readonly string[];
  /** 至少保留一个 */
  keywords: readonly string[];
  /** 经历：所作选择的关键词（至少保留一个）；资料为空 */
  choiceKeywords: readonly string[];
  /** 除原文外允许出现的已登记名字（来源地点 / 经历绑定的地点与发布者） */
  allowedNames: readonly string[];
  policy: ChapterPolicy;
}

const nameOf = (rec: Record<string, { name?: string }>, id: string | undefined): string | undefined =>
  id && rec[id]?.name ? rec[id]!.name : undefined;

export function noteAnchorOf(n: RealmNote): string {
  return ['n', n.templateVersion, n.ruleSeed, n.variantId, n.at, ruleSeed(n.text), REALM_AI_AUDIT_VERSION].join('|');
}
export function experienceAnchorOf(x: RealmExperience): string {
  return ['x', BREAKTHROUGH.version, x.gate, x.at, x.choices.join(','), ruleSeed(experienceRuleText(x)), REALM_AI_AUDIT_VERSION].join('|');
}
const ledgerIdOf = (instanceId: string, anchor: string): string => instanceId + '@' + ruleSeed(anchor).toString(36);

export function noteTargetOf(p: Player, n: RealmNote): RealmAiTarget {
  const anchor = noteAnchorOf(n), theme = n.factIds[0]!;
  return {
    subtemplate: 'realm_note', instanceId: n.noteId, anchor, ledgerInstanceId: ledgerIdOf(n.noteId, anchor),
    ruleText: n.text, labels: ['讲解：', '寓言：'], keywords: REALM_THEME_KEYWORDS[theme] ?? [], choiceKeywords: [],
    allowedNames: [nameOf(LOCATIONS, n.loc)].filter((s): s is string => !!s),
    policy: chapterPolicy(p, '', '')
  };
}

/** 只给**已完成、非遗留**的经历建目标（遗留通过没有可讲的经过） */
export function experienceTargetOf(p: Player, x: RealmExperience): RealmAiTarget | null {
  // Nine-layer verification is rules-only; existing AI scope remains 3/6.
  if (!x.completed || x.legacy || x.gate === 9) return null;
  const ruleText = experienceRuleText(x), cut = ruleText.indexOf('：');
  if (cut < 1) return null;
  const anchor = experienceAnchorOf(x), b = experienceBindingFor(p, x.gate);
  const pick = x.choices[0];
  const choiceKeywords = pick && EXPERIENCE_CHOICE_LABELS[x.gate][pick as keyof typeof EXPERIENCE_CHOICE_LABELS[3]]
    ? EXPERIENCE_CHOICE_KEYWORDS[x.gate][pick] ?? [] : [];
  const names = [nameOf(LOCATIONS, x.loc), nameOf(NPCS, x.npcId),
    ...(b ? [b.start, b.quiet, b.garden, b.report].map(id => nameOf(LOCATIONS, id)) : []), nameOf(NPCS, b?.issuer)];
  return {
    subtemplate: 'realm_experience', instanceId: x.instanceId, anchor, ledgerInstanceId: ledgerIdOf(x.instanceId, anchor),
    ruleText, labels: [ruleText.slice(0, cut + 1)], keywords: EXPERIENCE_GATE_KEYWORDS[x.gate], choiceKeywords,
    allowedNames: [...new Set(names.filter((s): s is string => !!s))],
    policy: chapterPolicy(p, '', '')
  };
}

/** 发给 event_polish 的规则底稿（system 提示已要求「不新增数字、不改事实」；这里只补本子模板的口径） */
export function realmAiPrompt(t: RealmAiTarget): string {
  if (t.subtemplate === 'realm_note') {
    return '改写这段破境资料，只换比喻、口吻与景物，道理不变。要求：以「讲解：」或「寓言：」开头；'
      + '只讲原文已有的道理，不写数字，不写人名、地名、物品名，不提奖励；一段话，一百字以内。原文：' + t.ruleText;
  }
  return '改写这段修行经历的记述，只换景物与口吻，经过与选择不变。要求：以「' + t.labels[0] + '」开头；'
    + '不写数字，不添新的人、地、物；一段话，一百字以内。原文：' + t.ruleText;
}

let KNOWN_NAMES: string[] | null = null;
/** 已登记的地点 / 物品 / NPC 名（长名在前，便于先剔除允许的长名） */
function knownNames(): string[] {
  if (KNOWN_NAMES) return KNOWN_NAMES;
  const set = new Set<string>();
  for (const v of Object.values(LOCATIONS)) if (v?.name && [...v.name].length >= 2) set.add(v.name);
  for (const [k, v] of Object.entries(ITEMS)) { const n = (v as { name?: string }).name ?? k; if ([...n].length >= 2) set.add(n); }
  for (const v of Object.values(NPCS)) if (v?.name && [...v.name].length >= 2) set.add(v.name);
  KNOWN_NAMES = [...set].sort((a, b) => b.length - a.length);
  return KNOWN_NAMES;
}

const NUM_RUN = /[零〇一二两三四五六七八九十百千万亿]+/g;
/** 常见非数值用法（先剔除再查数目） */
const NUM_IDIOMS = /十分|千万|万一|万物|万千|一一|一些|一般|一样|一时|一切|一心|一念|一点|一道|一盏|一位|一片|一阵|一缕|一丝|一口|一层层/g;
const NUM_PROMISE = /[零〇一二两三四五六七八九十百千万]+(?:成|倍)|翻倍|加倍|百分|几成/;

export type RealmAiAudit = { ok: true; text: string } | { ok: false; reason: string };
const bad = (reason: string): RealmAiAudit => ({ ok: false, reason });

export function auditRealmAiText(raw: unknown, t: RealmAiTarget): RealmAiAudit {
  if (typeof raw !== 'string') return bad('not_text');
  let s = raw.replace(/\s+/g, '').trim();
  /* 整段被引号包住 ⇒ 去掉那一对 */
  const pair: Record<string, string> = { '"': '"', '“': '”', '「': '」', '『': '』' };
  if (s.length >= 2 && pair[s[0]!] && s.endsWith(pair[s[0]!]!)) s = s.slice(1, -1);
  /* 半角冒号的标注 ⇒ 规整成原文口径 */
  for (const label of t.labels) {
    const half = label.slice(0, -1) + ':';
    if (s.startsWith(half)) s = label + s.slice(half.length);
  }
  const len = [...s].length;
  if (len < 6 || len > REALM_AI_MAX_CHARS) return bad('length');
  if (/^[\[{]/.test(s) || /[{}\[\]<>#*`|\\]/.test(s)) return bad('structure');
  const label = t.labels.find(l => s.startsWith(l));
  if (!label || [...s.slice(label.length)].length < 4) return bad('label');
  if (t.labels.some(l => s.indexOf(l, label.length) >= 0)) return bad('structure');
  const n = s.normalize('NFKC');
  if (/[0-9]/.test(n)) return bad('digit');
  if (/[A-Za-z]/.test(n)) return bad('latin');
  if (/[%‰]/.test(n)) return bad('number_promise');
  const rule = t.ruleText.normalize('NFKC');
  if (NUM_PROMISE.test(n) && !NUM_PROMISE.test(rule)) return bad('number_promise');
  const ruleRuns = new Set(rule.match(NUM_RUN) ?? []);
  const scan = n.replace(NUM_IDIOMS, '');
  for (const m of scan.matchAll(NUM_RUN)) {
    if (m[0] === '一' || ruleRuns.has(m[0])) continue;
    return bad('number');
  }
  for (const w of REALM_AI_BANNED) if (s.includes(w) && !t.ruleText.includes(w)) return bad('banned');
  /* 白名单实体：先剔除原文里出现过的与本条来源允许的名字，再看剩下的是否还有已登记名字 */
  let rest = s;
  const known = knownNames();
  for (const name of known) if (t.ruleText.includes(name) || t.allowedNames.includes(name)) rest = rest.split(name).join('〇');
  for (const name of known) if (rest.includes(name)) return bad('entity');
  if (chapterSpoiler(t.policy, s)) return bad('spoiler');
  if (t.keywords.length && !t.keywords.some(k => s.includes(k))) return bad('keyword');
  if (t.choiceKeywords.length && !t.choiceKeywords.some(k => s.includes(k))) return bad('keyword');
  return { ok: true, text: s };
}
