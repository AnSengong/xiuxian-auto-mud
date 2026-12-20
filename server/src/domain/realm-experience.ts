/** C2-11e fixed experience core; C2-11d / D-310 binds it to real sect places and people through SectConfig roles. */
import type { GameState, GameEvent, Player } from './types.ts';
import { LOCATIONS } from './world-data.ts';
import { staticNpcDef } from './npc-registry.ts';
import { hasRealmMethod, realmRecords, type RealmExperience } from './realm-records.ts';
import { npcPresent } from './sect-economy.ts';
import { gainGanwu } from './breakthrough.ts';
import { sectConfig, type SectDepartment, type SectRole } from './data/sects.ts';
import { selectedSectId } from './sect-account.ts';
import { isSectMember } from './sect-membership.ts';
export interface RealmExperienceBinding { issuer: string; start: string; quiet: string; garden: string; report: string }
export const EXPERIENCE_CHOICES = ['observe', 'protect', 'report'] as const;
export const EXPERIENCE_STEPS = {
  3: ['请教或查阅方法', '进入静处', '问心选择'],
  6: ['接下夜巡', '赴药园', '观察药苗', '取得线索', '作出判断', '回报夜巡'],
  9: ['接下维护核验', '核对公开维护资料', '核验外围维护范围', '回报九层核验']
} as const;
/**
 * ★ C2-11d / D-310：经历落点按**宗门职责**取（铁律 9）—— 换宗门、换人只改 SectConfig，规则不动。
 * 心关：传功讲师处请教 → 修炼室静坐问心；药园夜巡：事务执事处接下 → 药园三步 → 回事务堂回报。
 */
export const EXPERIENCE_ROLES: Readonly<Record<3 | 6 | 9, { issuer: SectRole } & Record<'start' | 'quiet' | 'garden' | 'report', SectDepartment>>> = {
  3: { issuer: 'lecturer', start: 'teaching', quiet: 'training', garden: 'training', report: 'training' },
  6: { issuer: 'officer', start: 'office', quiet: 'office', garden: 'garden', report: 'office' },
  9: { issuer: 'officer', start: 'office', quiet: 'library', garden: 'backhill', report: 'office' }
};
export function experienceBindingFor(p: Player, gate: 3 | 6 | 9): RealmExperienceBinding | undefined {
  if (!isSectMember(p)) return undefined;
  const c = sectConfig(selectedSectId(p)); if (!c) return undefined;
  const r = EXPERIENCE_ROLES[gate];
  return { issuer: c.roles[r.issuer], start: c.departments[r.start], quiet: c.departments[r.quiet], garden: c.departments[r.garden], report: c.departments[r.report] };
}
/** 选择的说法（只影响叙事；每个有效选择都能取得基本资格） */
export const EXPERIENCE_CHOICE_LABELS: Readonly<Record<3 | 6 | 9, Readonly<Record<typeof EXPERIENCE_CHOICES[number], string>>>> = {
  3: { observe: '静观杂念起落', protect: '守住一点清明', report: '把心事说给师长' },
  6: { observe: '守在暗处看个究竟', protect: '先护住受惊的药苗', report: '记下痕迹回去禀报' },
  9: { observe: '分清亲历与公开记录', protect: '核清维护的安全范围', report: '记下未能核实的部分' }
};
export const GATE_NAME = { 3: '心关', 6: '药园夜巡', 9: '九层维护核验' } as const;
/** 本步要在哪儿做（与 progressRealmExperience 的判据同一份） */
export function experienceStepPlace(b: RealmExperienceBinding, gate: 3 | 6 | 9, step: number): string {
  const max = EXPERIENCE_STEPS[gate].length;
  if (gate === 9) return step === 0 ? b.start : step === 1 ? b.quiet : step === 2 ? b.garden : b.report;
  return gate === 3 ? step === 0 ? b.start : b.quiet : step === 0 ? b.start : step === max - 1 ? b.report : b.garden;
}
/** 规则固定描述（AI 改写只在展示层叠加，见 D-310） */
export function experienceRuleText(x: RealmExperience): string {
  const steps = EXPERIENCE_STEPS[x.gate], name = GATE_NAME[x.gate];
  if (x.legacy) return name + '：旧角色已越过此关，记为遗留通过。';
  const pick = x.choices[0] as typeof EXPERIENCE_CHOICES[number] | undefined;
  if (x.completed) return name + '：' + steps.join(' → ') + '，都已走完' + (pick ? '；当时你选择「' + EXPERIENCE_CHOICE_LABELS[x.gate][pick] + '」' : '') + '。基本资格与助益已记下。';
  return name + '：已完成「' + steps.slice(0, x.step).join('、') + '」，下一步「' + steps[x.step] + '」。';
}
export function progressRealmExperience(state: GameState, events: GameEvent[], gate: 3 | 6 | 9,
  expectedStep: number, choice: string | undefined, binding: RealmExperienceBinding | undefined): boolean {
  const p = state.player, say = (text: string) => events.push({ t: 'sys', text, actor: p.id, loc: p.loc, audience: 'self', memo: true });
  // No fabricated actors, locations or completion until the real map adapter supplies a valid binding.
  if (!binding || ![binding.start, binding.quiet, binding.garden, binding.report].every(loc => Object.hasOwn(LOCATIONS, loc))) {
    say('这段经历要在本宗里走：先完成入宗手续。'); return false;
  }
  if (p.realm !== gate || gate !== 9 && p.cult < p.cultNeed * .6 || !hasRealmMethod(p, 'experience')) {
    say('先到对应境界、积累火候并查阅经历方法。'); return false;
  }
  const old = p.flags.chapter2?.records?.experiences.find(e => e.gate === gate);
  if (old?.completed) { say('此段经历已经完成；冲关失手也不必重做。'); return false; }
  const step = old?.step ?? 0, max = EXPERIENCE_STEPS[gate].length;
  if (!Number.isInteger(expectedStep) || expectedStep !== step) { say('经历进度已更新，请回看记录。'); return false; }
  const required = experienceStepPlace(binding, gate, step);
  if (p.loc !== required) { say('这一步要到「' + (LOCATIONS[required]?.name ?? required) + '」去做。'); return false; }
  if (step === 0 && state.world.npc[binding.issuer]?.loc !== p.loc) { say((staticNpcDef(binding.issuer)?.name ?? '发布者') + '此刻不在这里；先找到他，才能接下这段经历。'); return false; }
  if (gate === 9 && (step === 0 || step === max - 1) && !npcPresent(state,binding.issuer)) { say('须向本宗当面在场的事务执事办理核验。'); return false; }
  const choiceStep = gate === 6 ? 4 : 2;
  if (step === choiceStep && !EXPERIENCE_CHOICES.includes(choice as typeof EXPERIENCE_CHOICES[number])) {
    say('请从当前经历的有效选项中作出判断。'); return false;
  }
  const r = realmRecords(p);
  const instance = old ?? { instanceId: `experience:${gate}`, gate, step: 0, choices: [], completed: false,
    npcId: binding.issuer, loc: binding.start, eventId: `experience:${gate}:accepted`, at: state.now ?? 0 };
  if (!old) r.experiences.push(instance);
  instance.step++;
  if (step === choiceStep) instance.choices.push(choice!);
  if (instance.step === max) {
    instance.completed = true; instance.eventId = `experience:${gate}:completed`;
    ((p.flags.chapter2 ??= {}).realmEvents ??= {})[gate === 3 ? 'l3' : gate === 6 ? 'l6' : 'l9'] = true;
    // Nine-layer verification grants a chapter receipt only, no new cultivation reward.
    if (gate !== 9) gainGanwu(p, 10);
    say(GATE_NAME[gate] + (gate === 9 ? '经历完成。本人核验已记下，不代表实际维护出力或筑基。' : '经历完成。基本资格与助益已记下，失败不会要求重做。'));
  } else say(EXPERIENCE_STEPS[gate][step] + '已经记下；下一步：' + EXPERIENCE_STEPS[gate][instance.step] + '。');
  return true;
}
