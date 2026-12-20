import { registerAction } from '../action-kernel.ts';
import { attemptBreakthrough, breakthroughState, gainGanwu, type BreakthroughSelection } from '../breakthrough.ts';
import { grantRealmFact, realmRecords, REALM_THEMES, type RealmTheme } from '../realm-records.ts';
import { trainingRefusal } from '../training-place.ts';
import { progressRealmExperience, experienceBindingFor } from '../realm-experience.ts';
import { npcPresent } from '../sect-economy.ts';
import { sectConfig } from '../data/sects.ts';
import { selectedSectId } from '../sect-account.ts';
import { isSectMember } from '../sect-membership.ts';
import { staticNpcDef } from '../npc-registry.ts';
import { attemptExpanded } from '../cultivation/expanded-action.ts';
registerAction('breakthrough', (state, events, action) => {
  let selection: BreakthroughSelection = {};
  try {
    const raw: unknown = action.text === undefined ? {} : JSON.parse(action.text);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('invalid selection');
    const r = raw as Record<string, unknown>;
    if (Object.keys(r).some(key => !['breakPill', 'protectPill', 'pills', 'talismans', 'treasure', 'array'].includes(key) || typeof r[key] !== 'string')) throw new Error('invalid selection');
    selection = r;
  } catch { events.push({ t: 'sys', text: '选药请求有误，未进行冲关或扣药。', actor: state.player.id }); return; }
  const id = action.id;
  if (typeof id === 'string' && /^(nascent|spirit)(-layer)?:/.test(id)) {
    attemptExpanded(state, events, id, selection); return;
  }
  if (typeof id !== 'string' || !/^(0|[1-9]\d{0,15})$/.test(id)) {
    events.push({ t: 'sys', text: '请从准备面板发起冲关，未消耗丹药。', actor: state.player.id }); return;
  }
  attemptBreakthrough(state, events, Number(id), selection);
});
registerAction('realm_read', (state, events, action) => {
  const p = state.player, id = action.id as RealmTheme;
  const reason = trainingRefusal(p, 'quiet');
  if (p.cultivation || p.realm < 1 || p.realm > 9 || !p.arts.length || !REALM_THEMES.includes(id) || reason) {
    events.push({ t: 'sys', text: reason || '先入道并学会功法，才能阅读冲关方法。', actor: p.id }); return;
  }
  // Stable fallback: studying one's own learned art. Formal teacher/library sources attach in M2/M4.
  const existing = p.flags.chapter2?.records?.notes.some(n => n.noteId === `note:${p.realm}:${id}`);
  const note = grantRealmFact(p, id, { loc: p.loc, at: state.now ?? 0, eventId: `read:${p.realm}:${id}` });
  const r = realmRecords(p), key = `book:${p.realm}`;
  if (!r.readings.includes(key)) { r.readings.push(key); gainGanwu(p, 3); }
  events.push({ t: 'sys', text: note.text, actor: p.id, loc: p.loc, audience: 'self', memo: true,
    ...(!existing ? { realmRecord: { noteId: note.noteId } } : {}) });
});
/**
 * ★ C2-11d / D-310：请教冲关方法 —— 到本宗传功讲师 / 藏经阁管事跟前（职责从宗门配置取），规则台词、零 AI。
 * 与静处阅读同一份资料（同主题每层一份）；每位每层首次请教 +2 感悟。`id` = 主题，`name` = 职责（lecturer / librarian）。
 */
export const REALM_TEACHERS = ['lecturer', 'librarian'] as const;
registerAction('realm_ask', (state, events, action) => {
  const p = state.player, id = action.id as RealmTheme, role = action.name as typeof REALM_TEACHERS[number];
  const c = isSectMember(p) ? sectConfig(selectedSectId(p)) : undefined;
  const refuse = (text: string) => { events.push({ t: 'sys', text, actor: p.id }); };
  if (!c) return refuse('请教冲关方法要先成为本宗弟子。');
  if (p.cultivation || p.realm < 1 || p.realm > 9 || !REALM_THEMES.includes(id) || !REALM_TEACHERS.includes(role)) return refuse('请从破境准备里选要请教的方法。');
  const npcId = c.roles[role], loc = c.departments[role === 'lecturer' ? 'teaching' : 'library'];
  if (p.loc !== loc || !npcPresent(state, npcId)) return refuse((staticNpcDef(npcId)?.name ?? '师长') + '此刻不在跟前；到他当值的地方再请教。');
  const existing = p.flags.chapter2?.records?.notes.some(n => n.noteId === `note:${p.realm}:${id}`);
  const note = grantRealmFact(p, id, { npcId, loc: p.loc, at: state.now ?? 0, eventId: `ask:${p.realm}:${id}` });
  const r = realmRecords(p), key = `${role}:${p.realm}`;
  if (!r.readings.includes(key)) { r.readings.push(key); gainGanwu(p, 2); }
  events.push({ t: 'sys', text: (staticNpcDef(npcId)?.name ?? '师长') + '点拨你：' + note.text.replace(/^讲解：/, ''), actor: p.id, loc: p.loc, audience: 'self', memo: true,
    ...(!existing ? { realmRecord: { noteId: note.noteId } } : {}) });
});
/** ★ C2-11d / D-310：推进经历。`id` = 3 / 6 / 9，`name` = 期望步数（防重放），`text` = 选择（只在判断步）。 */
registerAction('realm_experience', (state, events, action) => {
  const gate = action.id === '3' ? 3 : action.id === '6' ? 6 : action.id === '9' ? 9 : 0;
  if (state.player.cultivation || !gate || typeof action.name !== 'string' || !/^\d{1,2}$/.test(action.name)) {
    events.push({ t: 'sys', text: '请从破境准备里推进经历。', actor: state.player.id }); return;
  }
  const before = events.length;
  const ok = progressRealmExperience(state, events, gate, Number(action.name), action.text, experienceBindingFor(state.player, gate));
  if (ok && events.length > before) events[events.length - 1]!.realmRecord = { experienceId: `experience:${gate}` };
});
registerAction('realm_calm', (state, events) => {
  const p = state.player, reason = trainingRefusal(p, 'quiet');
  if (reason || p.realm < 1 || !p.flags.chapter2?.breakthrough?.demon) {
    events.push({ t: 'sys', text: reason || '心神已定，无须重复问心。', actor: p.id }); return;
  }
  breakthroughState(p).demon = false;
  events.push({ t: 'sys', text: '你静坐问心，理清杂念。心魔已平，已完成的准备仍在。', actor: p.id, loc: p.loc, memo: true });
});
