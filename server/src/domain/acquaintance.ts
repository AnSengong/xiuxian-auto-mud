/**
 * ★ T-198 / D-215：**认人** —— 没打过交道的人，你只看得见他的样子，不知道他叫什么。
 *
 * ```
 * 认识 = 跟他说过话（talked > 0）；李慕白例外：传功那一刻才报名姓（flags.taught）
 * 不认识 ⇒ 人物列表 / 人物卡 / 门上那一句：用外貌称呼（data/acquaintance.ts）
 *        ⇒ 你「亲眼看见」的叙述（走动 / 本职 / 叫醒 / 你看见：/ 说话人标签）：出口处替换成称呼
 * 不替换：NPC 嘴里提到的名字（引号里的话）· 天下事 / 传闻（world 级，那是别人告诉你的）· 线索提示 · 你自己说的话
 * ```
 *
 * 替换只发生在**送到这名玩家眼前的那一刻**（动作响应 / 事件轮询 / 展示流 / 开场）—— 库里的事件原文不动，
 * 同一条事件给认识他的人和不认识他的人，可以是两种说法。纯函数：不写任何状态。
 */
import type { Player, WorldState } from './types.ts';
import { npcDefOf, npcNameOf, npcPersistenceOf } from './npc-registry.ts';
import { hashSeed } from './store.ts';
import { STRANGER_LABELS, STRANGER_POOL, INTRO_LINES, INTRO_DEFAULT, KNOWN_ROLE_PREFIXES } from './data/acquaintance.ts';
import { configuredSectPeer } from './data/sects.ts';

/** 这名玩家认不认识他 */
export function knowsNpc(p: Player, id: string): boolean {
  if (id === 'limubai') return p.flags.taught === true;
  return (p.flags.talked[id] ?? 0) > 0;
}

/** 名字里「·」后面那段（「猎户·周大眼」⇒「周大眼」）；没有「·」就是全名 */
function shortOf(name: string): string {
  const i = name.lastIndexOf('·');
  return i >= 0 ? name.slice(i + 1) : name;
}

/**
 * 不认识时的称呼。固定卡司按表；名字本身就是身份的人（茶博士……）⇒ null（不用藏）；
 * 随机路人 ⇒ 称呼池按 id 哈希挑。
 */
export function strangerLabelOf(w: WorldState, id: string): string | null {
  const peer = configuredSectPeer(id)?.peer;
  if (peer?.strangerLabel) return peer.strangerLabel;
  if (STRANGER_LABELS[id]) return STRANGER_LABELS[id]!;
  const persistence = npcPersistenceOf(w, id);
  if (persistence === null || persistence === 'static') return null;
  return STRANGER_POOL[(hashSeed(0, 'stranger', id) >>> 0) % STRANGER_POOL.length]!;
}

/** 这名玩家眼里他叫什么 */
export function displayNameOf(w: WorldState, p: Player, id: string): string {
  const def = npcDefOf(w, id);
  const name = def?.name ?? id;
  if (knowsNpc(p, id)) return def && KNOWN_ROLE_PREFIXES[id] ? `${KNOWN_ROLE_PREFIXES[id]}·${name}` : name;
  return strangerLabelOf(w, id) ?? name;
}

/** 第一次搭话时让你知道他名字的那一句（不用藏名字的人 ⇒ null） */
export function introLineOf(w: WorldState, id: string): string | null {
  if (id === 'limubai') return null;                      /* 他在传功那一刻才报（actions/talk.ts） */
  if (!strangerLabelOf(w, id)) return null;
  const def = npcDefOf(w, id);
  if (!def) return null;
  return INTRO_LINES[id] ?? INTRO_DEFAULT.replace('{short}', shortOf(def.name));
}

/** 保护名表：记录与未知人名存在子串碰撞的已知/免遮蔽更长人名（如已知「陆迟砚」包含未知「陆迟」），不改变 unknownNamePairs 返回结构。 */
const PROTECTED_SUPERSTRINGS = new WeakMap<ReadonlyArray<[string, string]>, readonly string[]>();

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 这名玩家不认识的人：每个名字写法 → 称呼（长的写法在前，免得「周大眼」先把「猎户·周大眼」切碎） */
export function unknownNamePairs(w: WorldState, p: Player): Array<[string, string]> {
  const pairs: Array<[string, string]> = [];
  const unmaskedNames: string[] = [];
  for (const id of Object.keys(w.npc)) {
    const name = npcNameOf(w, id);
    if (name === null) continue;
    const short = shortOf(name);
    const label = knowsNpc(p, id) ? null : strangerLabelOf(w, id);
    if (!label) {
      unmaskedNames.push(name);
      if (short !== name && short.length >= 2) unmaskedNames.push(short);
      continue;
    }
    pairs.push([name, label]);
    if (short !== name && short.length >= 2) pairs.push([short, label]);
  }
  pairs.sort((a, b) => b[0].length - a[0].length);
  if (pairs.length && unmaskedNames.length) {
    const protectedList = [...new Set(unmaskedNames)].filter(known =>
      pairs.some(([unk]) => known.length > unk.length && known.includes(unk))
    );
    if (protectedList.length) PROTECTED_SUPERSTRINGS.set(pairs, protectedList);
  }
  return pairs;
}

/** 引号（“” / "" / 「」）里的话是别人说的 —— 名字不替换；只替换引号外面的叙述（单遍最长匹配，避免短名误切已知更长人名） */
export function maskNarration(
  text: string,
  pairs: ReadonlyArray<[string, string]>,
  extraProtected?: readonly string[]
): string {
  if (!pairs.length || !text) return text;
  const protectedNames = extraProtected ?? PROTECTED_SUPERSTRINGS.get(pairs);
  const replaceMap = new Map<string, string>();
  for (const [name, label] of pairs) {
    if (name && !replaceMap.has(name)) replaceMap.set(name, label);
  }
  if (protectedNames) {
    for (const known of protectedNames) {
      if (known) replaceMap.set(known, known);
    }
  }
  const keys = [...replaceMap.keys()].sort((a, b) => b.length - a.length);
  if (!keys.length) return text;
  const matcher = new RegExp(keys.map(escapeRegExp).join('|'), 'g');

  let out = '';
  let quote: string | null = null;
  let buf = '';
  const CLOSE: Record<string, string> = { '“': '”', '「': '」', '"': '"' };
  const flush = (): void => {
    if (!buf) return;
    out += quote === null ? buf.replace(matcher, m => replaceMap.get(m) ?? m) : buf;
    buf = '';
  };
  for (const ch of text) {
    if (quote === null && CLOSE[ch] !== undefined) { flush(); quote = CLOSE[ch]!; out += ch; continue; }
    if (quote !== null && ch === quote) { flush(); quote = null; out += ch; continue; }
    buf += ch;
  }
  flush();
  return out;
}

/**
 * 一条要送到这名玩家眼前的事件：说话人与叙述里不认识的人换成称呼。
 * 天下事（world 级）与「你道：」（你自己说的话）原样。返回新对象（不改入参）。
 */
export function maskForViewer<E extends { text: string; speaker?: string; audience?: string }>(
  e: E, pairs: ReadonlyArray<[string, string]>
): E {
  if (!pairs.length || e.audience === 'world' || e.text.startsWith('你道：')) return e;
  let text = e.text;
  let speaker = e.speaker;
  if (speaker) {
    const hit = pairs.find(([name]) => name === speaker);
    if (hit) speaker = hit[1];
  }
  /* 「⟨王掌柜⟩ "……"」—— 说话人标签换掉，引号里的话原样 */
  const tag = /^⟨([^⟩]+)⟩/.exec(text);
  if (tag) {
    const hit = pairs.find(([name]) => name === tag[1]);
    if (hit) text = '⟨' + hit[1] + '⟩' + text.slice(tag[0].length);
  }
  text = maskNarration(text, pairs);
  if (text === e.text && speaker === e.speaker) return e;
  return { ...e, text, ...(speaker !== undefined ? { speaker } : {}) };
}

/**
 * ★ T-198：线索提示里点了名、你却还不认识的人 —— 名字照旧（那是别人告诉你的），后面括注他的样子，
 * 让你在人物列表里认得出是谁：「点王掌柜搭话」⇒「点王掌柜（酒肆掌柜）搭话」。每个名字只括注第一次出现。
 */
export function annotateHearsayNames(text: string, pairs: ReadonlyArray<[string, string]>): string {
  const protectedNames = PROTECTED_SUPERSTRINGS.get(pairs);
  let out = text;
  const done = new Set<string>();
  for (const [name, label] of pairs) {
    if (done.has(label)) continue;                         /* 全名括注过了，短名不再括一遍 */
    let searchFrom = 0;
    let hit = -1;
    while (searchFrom <= out.length - name.length) {
      const i = out.indexOf(name, searchFrom);
      if (i < 0) break;
      const insideProtected = protectedNames?.some(known => {
        const minStart = Math.max(0, i - (known.length - name.length));
        const maxStart = Math.min(i, out.length - known.length);
        for (let s = minStart; s <= maxStart; s++) {
          if (out.startsWith(known, s)) return true;
        }
        return false;
      }) ?? false;
      if (!insideProtected) { hit = i; break; }
      searchFrom = i + 1;
    }
    if (hit < 0) continue;
    if (out.startsWith('（' + label + '）', hit + name.length)) { done.add(label); continue; }
    out = out.slice(0, hit + name.length) + '（' + label + '）' + out.slice(hit + name.length);
    done.add(label);
  }
  return out;
}
