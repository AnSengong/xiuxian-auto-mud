/**
 * D-NPC-LIFE-AI-01（NPC-LIFE-AI-GEN-01 B0）：NPC 生活小事的 AI 续写 —— 视图构造与校验器。
 *
 * 职责只有两件，都是纯函数、零 IO：
 *   ① `lifeAiDraftInputFor` / `lifeAiViewOf`：把「这个人是谁、前情是什么、能写谁、能写哪儿、不能写什么」
 *      冻结成一份白名单载荷。载荷里**没有任何玩家数据**，也不含尚未发生的作者段落（防剧透、防抢写）。
 *   ② `validateLifeAiArc`：模型回来的文字只是提案；结构、字数、禁用词、人名、地点、钱物境界、
 *      委托口吻、宗门名、重复度逐项检查，任何一项不过整段拒收并给出全部原因（供管理页统计）。
 *
 * 不在这里：写存档、推进、可见性（B1）。AI 段永远不碰数值、物品、关系、奖励、修为。
 */
import type { WorldState } from './types.ts';
import type { LifeAiArcView } from './ai-view.ts';
import { LIFE_CONTENT } from './data/npc-life-content.ts';
import { LIFE_PERSONA } from './data/life-persona.ts';
import { SOCIAL_PROFILES } from './data/social.ts';
import { SECTS } from './data/sects.ts';
import { TOWN_LIFE_CAST, TOWN_LIFE_LOCATIONS, SECT_LIFE_DEPARTMENTS } from './data/npc-life-bindings.ts';
import { LIFE_AI_FORBIDDEN_TERMS } from './data/npc-life-ai-forbidden.ts';
import { npcNameOf, staticNpcDef } from './npc-registry.ts';

export const LIFE_AI_LIMITS = Object.freeze({
  title: 6, rumor: 60, line: 50, scene: 40, recap: 80, beats: 4, recent: 2, repeatJaccard: 0.4,
});

export interface LifeAiRecap { title: string; stage: string; end: string }
export interface LifeAiDraftInput {
  npcId: string;
  /** 作者代号（镇上 = npcId；宗门 = 配置 cast 键）。文本以该代号的作者名书写，显示时再按宗门映射。 */
  actor: string;
  scope: 'town' | 'sect';
  sectId?: string;
  name: string;
  desc: string;
  voice: string;
  recent: LifeAiRecap[];
  /** 可出场的人：自己 + 已登记关系人 + 作者段里同场过的人（显示名）。 */
  people: string[];
  /** 显示名 → 作者代号（不含本人）；落账时把同场的人换成代号。 */
  actorsByName: Record<string, string>;
  places: string[];
}
export interface LifeAiBeat { rumor: string; speaker: string; line: string; place: string; scene: string; with: string[] }
export interface LifeAiArcDraft { title: string; beats: LifeAiBeat[]; stage: string; end: string }
export type LifeAiRejectReason =
  | 'json_invalid' | 'shape_invalid' | 'length' | 'line_quote' | 'place_invalid' | 'with_invalid'
  | 'forbidden_term' | 'unknown_named_npc' | 'new_named_person' | 'money_item_realm' | 'player_directed'
  | 'sect_name' | 'repetitive' | 'speaker_mismatch';
export type LifeAiValidation =
  | { ok: true; arc: LifeAiArcDraft }
  | { ok: false; reasons: LifeAiRejectReason[]; detail: string[] };

const shortName = (name: string) => name.split('·').at(-1)!.trim();
const own = <T>(rec: Readonly<Record<string, T>>, k: string): T | undefined => Object.hasOwn(rec, k) ? rec[k] : undefined;

/** 该 NPC 的作者绑定；不在生活层名单里 ⇒ null（v1 只开首批 19 人）。 */
function bindingOf(npcId: string): { actor: string; scope: 'town' | 'sect'; sectId?: string } | null {
  if (Object.values(TOWN_LIFE_CAST).includes(npcId)) {
    const actor = Object.entries(TOWN_LIFE_CAST).find(([, id]) => id === npcId)![0];
    return { actor, scope: 'town' };
  }
  for (const sect of Object.values(SECTS)) {
    const hit = Object.entries(sect.life?.cast ?? {}).find(([, id]) => id === npcId);
    if (hit) return { actor: hit[0], scope: 'sect', sectId: sect.id };
  }
  return null;
}

/** 作者名单内的显示名（宗门文本一律用作者名，显示时由生活层 rewrite 换成实际宗门的人）。 */
function actorName(actor: string): string | undefined {
  const def = staticNpcDef(actor);
  return def ? shortName(def.name) : undefined;
}

export function lifeAiCandidates(): string[] {
  const out = Object.values(TOWN_LIFE_CAST);
  for (const sect of Object.values(SECTS)) out.push(...Object.values(sect.life?.cast ?? {}));
  return [...new Set(out)];
}

/**
 * 构造续写载荷的原料。`recent` 由调用方给出「已经发生完的段」的回顾（B0 工具取作者末两段，
 * 模拟作者内容走完后的空档；B1 由存档推进记录决定），本函数不读推进账，避免把未发生的段落交给模型。
 */
export function lifeAiDraftInputFor(npcId: string, recent: readonly LifeAiRecap[]): LifeAiDraftInput | null {
  const b = bindingOf(npcId);
  const name = b && actorName(b.actor);
  const def = b && staticNpcDef(b.actor);
  if (!b || !name || !def) return null;
  const peers = new Set<string>([b.actor]);
  for (const r of LIFE_CONTENT.relations) if (r.scope === b.scope && r.from === b.actor) peers.add(r.to);
  for (const a of LIFE_CONTENT.arcs) if (a.scope === b.scope && a.actor === b.actor)
    for (const beat of a.beats) for (const p of beat.participants) peers.add(p);
  const people = [...peers].map(actorName).filter((n): n is string => !!n);
  const actorsByName: Record<string, string> = {};
  for (const p of peers) { const n = actorName(p); if (n && p !== b.actor) actorsByName[n] = p; }
  const voice = own(LIFE_PERSONA, b.actor)?.hint ?? own(SOCIAL_PROFILES, b.actor)?.speechHint ?? '';
  const places = Object.keys(b.scope === 'town' ? TOWN_LIFE_LOCATIONS : SECT_LIFE_DEPARTMENTS);
  return {
    npcId, actor: b.actor, scope: b.scope, ...(b.sectId ? { sectId: b.sectId } : {}),
    name, desc: def.desc, voice, recent: recent.slice(-LIFE_AI_LIMITS.recent).map(r => ({ ...r })), people, actorsByName, places,
  };
}

/** 作者段的回顾（B0 工具用：把作者末两段当作「已经走完的前情」）。 */
export function authorRecapsOf(actor: string, scope: 'town' | 'sect'): LifeAiRecap[] {
  return LIFE_CONTENT.arcs.filter(a => a.actor === actor && a.scope === scope).sort((x, y) => x.arc - y.arc)
    .map(a => ({ title: a.title, stage: a.stage, end: a.end }));
}

export function lifeAiViewOf(input: LifeAiDraftInput): LifeAiArcView {
  const payload = {
    name: input.name, desc: input.desc, voice: input.voice, scope: input.scope === 'town' ? '青石镇' : '宗门',
    recent: input.recent, people: input.people, places: input.places, forbidden: [...LIFE_AI_FORBIDDEN_TERMS],
  };
  return Object.freeze({ kind: 'npc_life_ai_arc' as const, ruleText: JSON.stringify(payload), npcId: input.npcId });
}

/* ================= 校验器 ================= */

const MONEY = /[0-9０-９零一二三四五六七八九十百千万两几半]+\s*(?:块|枚|颗|锭)?\s*(?:灵石|银子|两银|文钱|铜钱|铜板|贯钱|金子)/u;
const VALUABLES = ['灵石', '丹药', '灵丹', '丹丸', '法宝', '法器', '功法', '秘籍', '心法', '符箓', '灵符', '飞剑', '储物袋',
  '炼气', '练气', '筑基', '金丹', '元婴', '化神', '突破', '境界', '修为'];
const ERRANDS = ['帮我', '替我', '托你', '麻烦你', '劳烦', '报酬', '酬谢', '酬劳', '赏钱', '委托', '悬赏', '谢礼'];
// "名叫阿福" / "一个叫阿福的" / "姓刘的": a stranger being given a name. Bare 叫/姓 alone (叫卖、百姓) is not enough.
const INTRO = /(?:(?:名叫|叫做|唤作|名唤|人称)([一-鿿]{1,3}?)(?=的|，|。|、|\s|$)|(?:个|位|名)叫([一-鿿]{1,3}?)的|(?<!百)姓([一-鿿])的)/gu;
const TITLED = /([一-鿿])(师兄|师姐|师弟|师妹|长老|掌柜|大夫|药师|婶|嫂|叔|伯|大爷|大娘|姑娘|丫头)/gu;
// Kinship/rank prefixes ("表叔", "师伯") are titles, not new names.
const GENERIC_PREFIX = new Set('老小大那这新隔邻同各众位个的二三两几诸一俩此该某表堂师族亲舅姑姨阿'.split(''));

function bigrams(text: string): Set<string> {
  const chars = Array.from(text.replace(/[^一-鿿]/gu, ''));
  const out = new Set<string>();
  for (let i = 0; i + 1 < chars.length; i++) out.add(chars[i]! + chars[i + 1]!);
  return out;
}
function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let hit = 0; for (const x of a) if (b.has(x)) hit++;
  return hit / (a.size + b.size - hit);
}
/**
 * 台词统一成作者格式“……”。B0 实测模型约一半台词不带引号（内容本身合规），所以引号由规则补，
 * 不当拒收理由；但台词中间夹引号（像两人对话或转述）仍拒收。
 */
function quoteLine(line: string): string | null {
  let s = line.trim();
  if (/^“[^“”]+”$/u.test(s)) return s;
  s = s.replace(/^["'「『]+|["'」』]+$/gu, '').trim();
  if (!s || /["“”「」『』]/u.test(s)) return null;
  return '“' + s + '”';
}
/** Ways others address this person ("王掌柜" -> "掌柜"): seen in their own line, the line is someone else's. */
const selfRefs = (name: string) => Array.from(name).length >= 3 ? [name, Array.from(name).slice(1).join('')] : [name];
const str = (v: unknown, max: number): v is string => typeof v === 'string' && v.trim().length > 0 && Array.from(v).length <= max;

/**
 * 所有登记过的 NPC 显示名（世界里的固定卡司 + 各宗门配置人物）。用于抓「名单外的熟人被写进来」。
 * 取自 world 而不是直接枚举静态表（T-071：静态表只在 registry 内部索引）。
 */
export function knownNpcNames(w: WorldState): string[] {
  const names = new Set<string>();
  for (const id of Object.keys(w.npc)) { const n = npcNameOf(w, id); if (n) names.add(shortName(n)); }
  for (const sect of Object.values(SECTS)) for (const npc of Object.values(sect.npcs)) if (npc?.name) names.add(shortName(npc.name));
  return [...names].filter(n => Array.from(n).length >= 2);
}

export function sectNames(): string[] {
  const out = new Set<string>();
  for (const s of Object.values(SECTS)) { out.add(s.name); if (s.name.endsWith('宗') && s.name.length > 2) out.add(s.name.slice(0, -1)); }
  return [...out];
}

export interface LifeAiValidateContext {
  input: LifeAiDraftInput;
  knownNames: readonly string[];
  /** 该人最近几段（作者或 AI）的全文，用于重复度检查。 */
  recentTexts: readonly string[];
}

export function parseLifeAiText(text: string | undefined, json?: unknown): unknown {
  if (json !== undefined) return json;
  if (typeof text !== 'string') return undefined;
  try { return JSON.parse(text); } catch { return undefined; }
}

export function validateLifeAiArc(raw: unknown, ctx: LifeAiValidateContext): LifeAiValidation {
  const reasons = new Set<LifeAiRejectReason>(); const detail: string[] = [];
  const fail = (r: LifeAiRejectReason, d: string) => { reasons.add(r); detail.push(r + ':' + d); };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, reasons: ['json_invalid'], detail: ['json_invalid'] };
  const o = raw as Record<string, unknown>;
  const keys = Object.keys(o).sort().join(',');
  if (keys !== 'beats,end,stage,title' || !Array.isArray(o.beats) || o.beats.length !== LIFE_AI_LIMITS.beats)
    return { ok: false, reasons: ['shape_invalid'], detail: ['shape_invalid:' + keys] };
  const beats: LifeAiBeat[] = [];
  for (const [i, b] of (o.beats as unknown[]).entries()) {
    if (!b || typeof b !== 'object' || Array.isArray(b)
      || Object.keys(b).sort().join(',') !== 'line,place,rumor,scene,speaker,with' || !Array.isArray((b as LifeAiBeat).with)
      || (b as LifeAiBeat).with.some(x => typeof x !== 'string') || typeof (b as LifeAiBeat).scene !== 'string')
      return { ok: false, reasons: ['shape_invalid'], detail: ['shape_invalid:beat' + (i + 1)] };
    beats.push(b as LifeAiBeat);
  }
  const { input } = ctx;
  if (!str(o.title, LIFE_AI_LIMITS.title) || Array.from(o.title).length < 2) fail('length', 'title');
  if (!str(o.stage, LIFE_AI_LIMITS.recap)) fail('length', 'stage');
  if (!str(o.end, LIFE_AI_LIMITS.recap)) fail('length', 'end');
  beats.forEach((b, i) => {
    const n = 'beat' + (i + 1);
    if (!str(b.rumor, LIFE_AI_LIMITS.rumor)) fail('length', n + '.rumor');
    if (!str(b.line, LIFE_AI_LIMITS.line)) fail('length', n + '.line');
    else if (!quoteLine(b.line)) fail('line_quote', n);
    // B0 round 1: half the arcs put another person's words in the protagonist's line.
    if (b.speaker !== input.name) fail('speaker_mismatch', n + '.speaker=' + String(b.speaker));
    else if (typeof b.line === 'string' && selfRefs(input.name).some(r => b.line.includes(r))) fail('speaker_mismatch', n + '.line addresses self');
    if (Array.from(b.scene).length > LIFE_AI_LIMITS.scene) fail('length', n + '.scene');
    if (!input.places.includes(b.place)) fail('place_invalid', n + '=' + String(b.place));
    for (const who of b.with) if (!input.people.includes(who)) fail('with_invalid', n + '=' + who);
  });
  const texts = [o.title, o.stage, o.end, ...beats.flatMap(b => [b.rumor, b.line, b.scene])].filter((t): t is string => typeof t === 'string');
  const all = texts.join('\n');
  for (const term of LIFE_AI_FORBIDDEN_TERMS) if (all.includes(term)) fail('forbidden_term', term);
  for (const s of sectNames()) if (all.includes(s)) fail('sect_name', s);
  for (const name of ctx.knownNames)
    if (all.includes(name) && !input.people.some(p => p.includes(name) || name.includes(p))) fail('unknown_named_npc', name);
  for (const m of all.matchAll(INTRO)) {
    const named = m[1] ?? m[2] ?? m[3]!;
    if (!input.people.some(p => p.includes(named))) fail('new_named_person', m[0]);
  }
  for (const m of all.matchAll(TITLED)) {
    const token = m[1]! + m[2]!;
    if (!GENERIC_PREFIX.has(m[1]!) && !input.people.some(p => p.includes(token))) fail('new_named_person', token);
  }
  const money = all.match(MONEY); if (money) fail('money_item_realm', money[0]);
  for (const w of VALUABLES) if (all.includes(w)) fail('money_item_realm', w);
  for (const w of ERRANDS) if (all.includes(w)) fail('player_directed', w);
  const mine = bigrams(all);
  for (const prev of ctx.recentTexts) {
    const j = jaccard(mine, bigrams(prev));
    if (j > LIFE_AI_LIMITS.repeatJaccard) fail('repetitive', j.toFixed(2));
  }
  if (reasons.size) return { ok: false, reasons: [...reasons], detail };
  return { ok: true, arc: {
    title: (o.title as string).trim(), stage: (o.stage as string).trim(), end: (o.end as string).trim(),
    beats: beats.map(b => ({ rumor: b.rumor.trim(), speaker: b.speaker, line: quoteLine(b.line)!, place: b.place, scene: b.scene.trim(), with: [...b.with] })),
  } };
}

/** 作者段全文（重复度检查用）。 */
export function authorArcTexts(actor: string, scope: 'town' | 'sect'): string[] {
  return LIFE_CONTENT.arcs.filter(a => a.actor === actor && a.scope === scope).slice(-3)
    .map(a => [a.title, a.stage, a.end, ...a.beats.flatMap(b => [b.rumor, b.line])].join('\n'));
}
