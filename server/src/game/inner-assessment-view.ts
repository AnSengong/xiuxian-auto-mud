/** UX-B7a: read-only projection of the inner assessment (three paths + progress) for the sect page card. No writes, no new rules:
 *  every state comes from the stored InnerRecord, the player's own arena record and the sect config. Controls are the existing `inner` ones. */
import type { Player, WorldState } from '../domain/types.ts';
import type { SchoolContext } from '../domain/ch3-school-runtime.ts';
import type { InnerPath } from '../domain/ch3-inner.ts';
import { innerEligibility } from '../domain/ch3-inner.ts';
import { accountOf } from '../domain/sect-account.ts';
import { arenaRosterOf, arenaRoundOf, arenaNextDayOf } from '../domain/sect-arena.ts';
import { displayNameOf } from '../domain/acquaintance.ts';
import { LOCATIONS } from '../domain/world-data.ts';

export interface AssessmentControl { key: string; label: string; enabled: boolean; reason?: string; action: { type: string; id?: string; name?: string; text?: string } }
export interface AssessmentStep { state: 'done' | 'on' | 'todo'; title: string; detail: string; foes?: { id: string; name: string; state: 'won' | 'lost' | 'open' | 'later' }[]; go?: { loc: string; label: string } }
export interface InnerAssessmentView {
  state: 'choose' | 'pending' | 'passed' | 'promoted';
  summary: string;
  paths: { key: InnerPath; name: string; where: string; how: string; mine: boolean; here: boolean; control?: AssessmentControl; note?: string }[];
  steps?: AssessmentStep[];
  confirm?: AssessmentControl;
  withdraw?: AssessmentControl;
}
const NAMES: Record<InnerPath, string> = { promise: '守诺', skill: '技艺', arena: '小比夺魁' };
const HOW: Record<InnerPath, string> = {
  promise: '登记后领一份新的宗门日常，照常做完交付。',
  skill: '十回合内胜过监督试招，并至少一次防御挡下蓄势重击。',
  arena: '登记后的一届外门小比，胜过名单上全部对手。',
};

export function innerAssessmentView(p: Player, w: WorldState, x: SchoolContext, valid: boolean, inner: readonly AssessmentControl[]): InnerAssessmentView | undefined {
  const c = x.c, a = x.inner.assessment;
  if (valid) { const via = x.inner.promotion?.path; return { state: 'promoted', summary: '正式内门' + (via ? ' · 经「' + NAMES[via] + '」晋升' : ''), paths: [] }; }
  if (innerEligibility(p, c)) return undefined;
  const roster = arenaRosterOf(c, p);
  const place = (dept: 'office' | 'teaching', role: 'officer' | 'lecturer') => (LOCATIONS[c.departments[dept]]?.name ?? '') + ' · ' + displayNameOf(w, p, c.roles[role]);
  const deptOf = (k: InnerPath) => (k === 'skill' ? 'teaching' : 'office') as 'office' | 'teaching';
  const keys: InnerPath[] = roster.length ? ['promise', 'skill', 'arena'] : ['promise', 'skill'];
  const active = a && a.status !== 'withdrawn' ? a : undefined;
  const paths = keys.map(k => {
    const here = p.loc === c.departments[deptOf(k)], control = inner.find(i => i.key === 'inner:' + k);
    const where = place(deptOf(k), k === 'skill' ? 'lecturer' : 'officer');
    const note = active ? (active.path === k ? undefined : '已选「' + NAMES[active.path] + '」，撤回后可改选') : here ? undefined : '请到' + (LOCATIONS[c.departments[deptOf(k)]]?.name ?? '对应堂口') + '登记';
    return { key: k, name: NAMES[k], where, how: HOW[k], mine: active?.path === k, here, ...(control && !active ? { control: here ? control : { ...control, enabled: false, reason: note } } : {}), ...(note ? { note } : {}) };
  });
  const confirm = inner.find(i => i.key === 'inner:confirm'), withdraw = inner.find(i => i.key === 'inner:withdraw');
  if (!active) return { state: 'choose', summary: '三条路任选其一', paths };
  const passed = active.status === 'passed';
  const steps: AssessmentStep[] = [];
  let summary = NAMES[active.path] + (passed ? ' · 已完成，回事务堂确认' : ' · 进行中');
  if (active.path === 'arena') {
    const counting = active.arenaRound ?? 0, cur = arenaRoundOf(w.day), rec = accountOf(p, c.id).sect?.arena;
    const days = (r: number) => '第 ' + arenaNextDayOf(r - 1) + '–' + (arenaNextDayOf(r) - 1) + ' 日';
    const waiting = cur < counting, sameRound = !!rec && rec.round === cur && cur >= counting;
    const won = new Set(sameRound ? rec!.wins : []), lost = new Set(sameRound ? rec!.losses : []);
    const foes = roster.map(f => ({ id: f.npcId, name: displayNameOf(w, p, f.npcId), state: (passed || won.has(f.npcId) ? 'won' : lost.has(f.npcId) ? 'lost' : waiting ? 'later' : 'open') as 'won' | 'lost' | 'open' | 'later' }));
    const wins = foes.filter(f => f.state === 'won').length, failed = foes.some(f => f.state === 'lost');
    steps.push({ state: 'done', title: '已登记', detail: waiting ? '计入下一届（第 ' + arenaNextDayOf(cur) + ' 日开赛）· 登记时本届你已上场，不计' : '本届计入（' + days(cur) + '）' });
    steps.push({ state: passed ? 'done' : 'on', title: '本届对手 · 已胜 ' + wins + ' / ' + foes.length, detail: passed ? '已胜过名单上全部对手。' : waiting ? '下一届开赛后再上场。' : failed ? '本届未能全胜；等下一届再战，或撤回改选别的路。' : '到外门小比场逐一比试。', foes, ...(!passed && !waiting && !failed && p.loc !== c.departments.arena ? { go: { loc: c.departments.arena, label: '前往' + (LOCATIONS[c.departments.arena]?.name ?? '小比场') } } : {}) });
    if (!passed) summary = '小比夺魁 · ' + (waiting ? '等下一届开赛（第 ' + arenaNextDayOf(cur) + ' 日）' : '已胜 ' + wins + '/' + foes.length);
  } else if (active.path === 'promise') {
    steps.push({ state: 'done', title: '已登记', detail: '在事务堂登记了守诺考察。' });
    steps.push({ state: passed ? 'done' : 'on', title: '做完一份新的宗门日常', detail: passed ? '已交付。' : '到事务堂领一份新的日常，照常做完交付。' });
  } else {
    steps.push({ state: 'done', title: '已登记', detail: '在传功堂申请了监督试招。' });
    steps.push({ state: passed ? 'done' : 'on', title: '胜过监督试招', detail: passed ? '已胜，并挡下蓄势重击。' : '十回合内取胜，并至少一次防御挡下蓄势重击。' });
  }
  steps.push({ state: passed ? 'on' : 'todo', title: '回事务堂确认', detail: passed ? '考察已完成，可确认为正式内门。' : '完成后在此确认。' });
  return { state: passed ? 'passed' : 'pending', summary, paths, steps, ...(confirm ? { confirm } : {}), ...(withdraw ? { withdraw } : {}) };
}
