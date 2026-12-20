/** Protected player facts. AI text never grants any record or numerical effect. */
import type { Player } from './types.ts';
import { BREAKTHROUGH } from './data/breakthrough.ts';
export const REALM_THEMES = ['accumulation', 'insight', 'risk', 'protection', 'recovery', 'experience'] as const;
export type RealmTheme = typeof REALM_THEMES[number];
export interface RealmSource { npcId?: string; loc: string; eventId: string; at: number }
export interface RealmFact extends RealmSource { factId: RealmTheme; ruleVersion: string; realm: number }
export interface RealmNote extends RealmSource {
  noteId: string; factIds: RealmTheme[]; variantId: number; ruleSeed: number; templateVersion: string; text: string;
}
export interface RealmExperience extends RealmSource {
  instanceId: string; gate: 3 | 6 | 9; step: number; choices: string[]; completed: boolean; legacy?: true;
}
export interface RealmRecords { facts: RealmFact[]; notes: RealmNote[]; experiences: RealmExperience[]; readings: string[] }
const validSource = (v: Record<string, unknown>) => typeof v.loc === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(v.loc) &&
  typeof v.eventId === 'string' && /^[a-zA-Z0-9:_-]{1,160}$/.test(v.eventId) &&
  typeof v.at === 'number' && Number.isSafeInteger(v.at) && v.at >= 0 &&
  (v.npcId === undefined || typeof v.npcId === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(v.npcId));
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v) &&
  (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);
const theme = (v: unknown): v is RealmTheme => REALM_THEMES.includes(v as RealmTheme);
const source = (v: Record<string, unknown>): RealmSource => ({ loc: v.loc as string, eventId: v.eventId as string,
  at: v.at as number, ...(v.npcId ? { npcId: v.npcId as string } : {}) });
export function parseRealmRecords(raw: unknown): RealmRecords | undefined {
  if (!object(raw)) return;
  const out: RealmRecords = { facts: [], notes: [], experiences: [], readings: [] };
  if (Array.isArray(raw.facts)) for (const f of raw.facts) {
    if (!object(f) || !validSource(f) || !theme(f.factId) || f.ruleVersion !== BREAKTHROUGH.version ||
        !Number.isInteger(f.realm) || Number(f.realm) < 1 || Number(f.realm) > 9 || out.facts.some(x => x.factId === f.factId)) continue;
    out.facts.push({ ...source(f), factId: f.factId, ruleVersion: f.ruleVersion, realm: Number(f.realm) });
  }
  if (Array.isArray(raw.notes)) for (const n of raw.notes) {
    if (!object(n) || !validSource(n) || typeof n.noteId !== 'string' || !/^note:[1-9]:(accumulation|insight|risk|protection|recovery|experience)$/.test(n.noteId) ||
        out.notes.some(x => x.noteId === n.noteId) || !Array.isArray(n.factIds) || n.factIds.length !== 1 || !theme(n.factIds[0]) ||
        !out.facts.some(f => f.factId === (n.factIds as unknown[])[0]) || n.noteId.split(':')[2] !== n.factIds[0] ||
        !Number.isInteger(n.variantId) || Number(n.variantId) < 0 || Number(n.variantId) > 4 ||
        !Number.isSafeInteger(n.ruleSeed) || Number(n.ruleSeed) < 0 || Number(n.ruleSeed) > 0xffffffff ||
        n.templateVersion !== BREAKTHROUGH.version || typeof n.text !== 'string' || !n.text.length || n.text.length > 240) continue;
    out.notes.push({ ...source(n), noteId: n.noteId, factIds: [n.factIds[0]], variantId: Number(n.variantId),
      ruleSeed: Number(n.ruleSeed), templateVersion: n.templateVersion, text: n.text });
  }
  if (Array.isArray(raw.experiences)) for (const x of raw.experiences) {
    if (!object(x) || !validSource(x) || (x.gate !== 3 && x.gate !== 6 && x.gate !== 9) || out.experiences.some(e => e.gate === x.gate) ||
        x.instanceId !== `experience:${x.gate}` || !Number.isInteger(x.step) || Number(x.step) < 0 || Number(x.step) > (x.gate === 3 ? 3 : x.gate === 6 ? 6 : 4) ||
        !Array.isArray(x.choices) || x.choices.length > 1 || !x.choices.every(c => ['observe', 'protect', 'report'].includes(c)) ||
        typeof x.completed !== 'boolean' || x.completed && x.step !== (x.gate === 3 ? 3 : x.gate === 6 ? 6 : 4)) continue;
    out.experiences.push({ ...source(x), instanceId: x.instanceId, gate: x.gate, step: Number(x.step), choices: x.choices.slice() as string[],
      completed: x.completed, ...(x.legacy === true ? { legacy: true } : {}) });
  }
  if (Array.isArray(raw.readings)) out.readings = [...new Set(raw.readings.filter((s): s is string => typeof s === 'string' &&
    /* ★ C2-11d：请教按职责记（lecturer / librarian，铁律 9）；旧 NPC 名键照认 */
    /^(book|lecturer|librarian|yanlao|fangshouyi):[1-9]$/.test(s)))];
  return out.facts.length || out.notes.length || out.experiences.length || out.readings.length ? out : undefined;
}
export function realmRecords(p: Player): RealmRecords {
  return (p.flags.chapter2 ??= {}).records ??= { facts: [], notes: [], experiences: [], readings: [] };
}
export const hasRealmMethod = (p: Player, id: RealmTheme): boolean => p.flags.chapter2?.records?.facts.some(f => f.factId === id) ?? false;
export function ruleSeed(text: string): number {
  let n = 2166136261;
  for (const c of text) n = Math.imul(n ^ c.charCodeAt(0), 16777619) >>> 0;
  return n;
}
export const REALM_NOTE_TEXT: Readonly<Record<RealmTheme, readonly string[]>> = {
  accumulation: ['如溪水入渠，周天积累可添修为；满盈后需主动冲关。', '如灯油渐满，积累足了再冲关更稳。', '如细雨入池，修为积累不会自行破境。', '如溪绕石，周天贵在积累，冲关贵在准备。', '如蓄水开闸，积累与破境是两件事。'],
  insight: ['如理清线团，读经与点拨能补足感悟。', '如认清水路，感悟足了，冲关会更稳。', '如擦亮灯罩，读经所得应记在心里。', '如认清脚下路，感悟帮你稳住步子。', '如静听雨声，勤修与阅读都能增长体会。'],
  risk: ['如逆风行路，强冲可试，失手会散修为与感悟。', '如未熟的果子，火候不足时冲关风险更高。', '如薄冰渡河，准备不足更易失手。', '如急水行舟，强冲仍需先有足够积累。', '如勉强开闸，强冲并不能绕过必需经历。'],
  protection: ['如护住渠壁，护脉丹减少失手时散去的修为。', '如裹紧衣襟，护脉减少损失，却不保证成功。', '如稳住根须，护脉守住积累。', '如加固堤岸，护脉之力用于失手时。', '如给灯遮风，护脉与提高冲关把握各有用途。'],
  recovery: ['如澄清浑水，问心静坐可以清除心魔。', '如放下背囊，静坐问心能让心神安定。', '如平息余波，清心之后可继续准备。', '如收好散线，心魔可由静坐或清心丹恢复。', '如雨后云开，一次失手不必重做已经完成的经历。'],
  experience: ['如先识水路，三升四与六升七都需完成对应经历。', '如走过一道桥，完成经历的记录会保留。', '如记下路标，冲关失手不抹去已经完成的经历。', '如识清岔路，每个有效选择都能完成基本经历。', '如带上行记，经历助益留到对应瓶颈冲过为止。']
};
/** Rule-only grant: caller must validate actual reading/teacher/action before calling. */
export function grantRealmFact(p: Player, id: RealmTheme, from: RealmSource): RealmNote {
  const r = realmRecords(p), noteId = `note:${p.realm}:${id}`;
  const old = r.notes.find(n => n.noteId === noteId); if (old) return old;
  if (!r.facts.some(f => f.factId === id)) r.facts.push({ ...from, factId: id, ruleVersion: BREAKTHROUGH.version, realm: p.realm });
  const seed = ruleSeed(`${p.id}:${noteId}:${BREAKTHROUGH.version}`), variant = seed % 5;
  const note: RealmNote = { ...from, noteId, factIds: [id], variantId: variant, ruleSeed: seed,
    templateVersion: BREAKTHROUGH.version, text: '讲解：' + REALM_NOTE_TEXT[id][variant]! };
  r.notes.push(note); return note;
}
/** Read compatibility only; no rewards or retroactive stat updates. */
export function migrateRealmExperiences(p: Player): void {
  if (p.realm < 4) return;
  const r = realmRecords(p);
  for (const gate of [3, 6] as const) {
    if (p.realm <= gate || r.experiences.some(e => e.gate === gate)) continue;
    r.experiences.push({ instanceId: `experience:${gate}`, gate, step: gate === 3 ? 3 : 6, choices: [], completed: true,
      legacy: true, loc: p.loc, eventId: `legacy:${gate}`, at: 0 });
    ((p.flags.chapter2 ??= {}).realmEvents ??= {})[gate === 3 ? 'l3' : 'l6'] = true;
  }
}
