/** Read-only projection; no hidden birth attributes or numerical probabilities leave the rules. */
import type { Player } from './types.ts';
import type { MapAccess } from '../shared/map-view.ts';
import { hasRealmMethod, REALM_THEMES } from './realm-records.ts';
import { breakthroughRefusal, experienceComplete, breakthroughMode, breakthroughChance, breakthroughPreparationHint, displayGanwu } from './breakthrough.ts';
import { LOCATIONS } from './world-data.ts';
import { staticNpcDef } from './npc-registry.ts';
import { realmPill } from './data/realm-pills.ts';
import { trainingRefusal, trainingPlacesOf } from './training-place.ts';
import { sectConfig } from './data/sects.ts';
import { selectedSectId } from './sect-account.ts';
import { isSectMember } from './sect-membership.ts';
import { mapAccessOf } from './world-atlas.ts';
import { visitedRoute } from './travel.ts';
import {
  GATE_NAME, EXPERIENCE_CHOICES, EXPERIENCE_CHOICE_LABELS, EXPERIENCE_STEPS, experienceBindingFor, experienceRuleText, experienceStepPlace
} from './realm-experience.ts';
const topicNames = ['周天积累', '感悟补足', '强冲风险', '护脉原理', '心魔恢复', '三／六层经历'];
const nameOf = (loc: string) => LOCATIONS[loc]?.name ?? loc;

/** ★ C2-11d / D-310：缺项入口 —— 去哪儿、怎么去，全由服务端判（移动仍走 move / travel，前端不推断） */
export interface RealmEntry { key: string; label: string; place: string; loc: string; access: MapAccess }

export function breakthroughViewOf(p: Player, now: number) {
  if (p.cultivation) return null;
  if (p.realm < 1) return null;
  const b = p.flags.chapter2?.breakthrough, quiet = !trainingRefusal(p, 'quiet');
  const reason = breakthroughRefusal(p, now, {}), known = hasRealmMethod(p, 'accumulation');
  const mode = breakthroughMode(p);
  const chance = breakthroughChance(p);
  const supplies = p.items.filter(it => it.quest === undefined && it.n > 0 && !!realmPill(it.name)).map(it => {
    const def = realmPill(it.name)!;
    return { name: it.name, n: it.n, kind: def.realmPill!.kind, desc: def.desc,
      canUse: p.realm >= def.realmPill!.minRealm && p.realm <= 9 };
  });
  const c = isSectMember(p) ? sectConfig(selectedSectId(p)) : undefined;
  const records = p.flags.chapter2?.records;
  const unlearned = REALM_THEMES.some(id => !hasRealmMethod(p, id));

  /* 经历：当前这一步在哪儿、做什么（与 progressRealmExperience 同一份判据） */
  const gate = p.realm === 3 || p.realm === 6 || p.realm === 9 ? p.realm as 3 | 6 | 9 : undefined;
  const binding = gate ? experienceBindingFor(p, gate) : undefined;
  let experience: null | {
    gate: 3 | 6 | 9; name: string; step: number; total: number; stepName: string; place: string; loc: string; atPlace: boolean;
    issuer?: string; ready: boolean; blocker: string; choices: Array<{ id: string; label: string }>;
  } = null;
  const complete = gate === 9 ? !!records?.experiences.some(x=>x.gate===9&&x.completed&&!x.legacy) : experienceComplete(p);
  if (gate && !complete) {
    const old = records?.experiences.find(x => x.gate === gate);
    const step = old?.step ?? 0, steps = EXPERIENCE_STEPS[gate];
    const blocker = !binding ? '这段经历要在本宗里走：先完成入宗手续。' :
      !hasRealmMethod(p, 'experience') ? '先请教或阅读「三／六层经历」，记下这段经历怎么走。' :
      gate !== 9 && p.cult < p.cultNeed * .6 ? '火候还差一些：修为到六成以上再开始这段经历。' : '';
    const loc = binding ? experienceStepPlace(binding, gate, step) : '';
    experience = {
      gate, name: GATE_NAME[gate], step, total: steps.length, stepName: steps[step]!,
      place: loc ? nameOf(loc) : '', loc, atPlace: !!loc && p.loc === loc,
      ...(binding && step === 0 ? { issuer: staticNpcDef(binding.issuer)?.name ?? '' } : {}),
      ready: !blocker, blocker,
      choices: step === (gate === 6 ? 4 : 2) ? EXPERIENCE_CHOICES.map(id => ({ id, label: EXPERIENCE_CHOICE_LABELS[gate][id] })) : []
    };
  }

  /* 缺项入口：按缺什么给去处；同一地点只列一次 */
  const entries: RealmEntry[] = [];
  const add = (key: string, label: string, loc: string | undefined) => {
    if (!loc || !LOCATIONS[loc] || entries.some(e => e.loc === loc)) return;
    entries.push({ key, label, place: nameOf(loc), loc, access: mapAccessOf(p, loc, now) });
  };
  if (experience?.ready && !experience.atPlace) add('experience', experience.name + '：' + experience.stepName, experience.loc);
  if (!quiet) {
    /* 静处：本宗弟子去修炼室；其余挑走得通的最近一处 */
    const spots = c ? [c.departments.training] : trainingPlacesOf('quiet').map(x => x.loc)
      .filter(loc => visitedRoute(p, loc)).sort((a, z) => (visitedRoute(p, a)?.length ?? 99) - (visitedRoute(p, z)?.length ?? 99));
    add('quiet', b?.demon ? '去静处问心静坐' : '去静处阅读、修炼与冲关', spots[0]);
  }
  if (c && unlearned) {
    add('lecturer', '请教' + (staticNpcDef(c.roles.lecturer)?.name ?? '传功讲师'), c.departments.teaching);
    add('librarian', '请教' + (staticNpcDef(c.roles.librarian)?.name ?? '藏经阁管事'), c.departments.library);
  }
  if (c && p.realm < 9 && !supplies.some(s => s.kind === 'breakthrough' && s.canUse)) add('pills', '去丹房备药', c.departments.pills);

  /* 在师长跟前：可请教（人在不在场由动作判，视图不读世界） */
  const teachers = c ? (['lecturer', 'librarian'] as const)
    .filter(role => p.loc === c.departments[role === 'lecturer' ? 'teaching' : 'library'])
    .map(role => ({ role, name: staticNpcDef(c.roles[role])?.name ?? '' })) : [];

  return { attemptSeq: b?.attemptSeq ?? 0, canAttempt: !reason, reason, quiet, known,
    canCultivate: quiet && p.cult < p.cultNeed,
    preparationHint: p.realm < 9 && !reason ? breakthroughPreparationHint(p) : '',
    readiness: p.realm >= 9 ? '本章已到顶' : !known ? '先读方法' : mode === 'forced' ? '强行冲关：建议继续积累' :
      chance >= .8 ? '把握很足，仍可能失手' : chance >= .6 ? '把握较稳，仍可能失手' : chance >= .4 ? '已有火候，可继续补足准备' : '把握偏低，建议补足准备',
    ganwu: displayGanwu(b?.ganwu ?? 0), demon: b?.demon ?? false,
    cooldownLeftSec: Math.max(0, Math.ceil(((b?.cooldownUntilMs ?? 0) - now) / 1000)),
    experienceComplete: complete,
    experiencePending: !!experience,
    experienceHint: experience ? (experience.blocker || '经历进行中：' + experience.name + ' · 第 ' + (experience.step + 1) + ' / ' + experience.total + ' 步「' + experience.stepName + '」，在' + experience.place + '。') : '',
    experience, entries, teachers,
    clear: b?.clear ? { ...b.clear } : null, cultivation: b?.cultivation ? { ...b.cultivation } : null,
    receipt: b?.receipt ? { ...b.receipt, pills: b.receipt.pills.slice() } : null, supplies,
    topics: REALM_THEMES.map((id, i) => ({ id, name: i===5&&p.realm===9?'九层维护核验':topicNames[i]!, learned: hasRealmMethod(p, id), canRead: quiet && p.realm <= 9 && p.arts.length > 0 })),
    notes: records?.notes.map(n => ({ noteId: n.noteId, text: n.text, loc: nameOf(n.loc), npcId: n.npcId,
      from: n.npcId ? staticNpcDef(n.npcId)?.name ?? '师长' : '已学功法自修' })) ?? [],
    experiences: records?.experiences.map(x => ({ instanceId: x.instanceId, gate: x.gate, completed: x.completed, step: x.step, text: experienceRuleText(x) })) ?? []
  };
}
