/** 决策坞待确认卡片投影：汇总待接受的委托/支线/请教/宗门差事等需要玩家拍板的事项。 */
import type { Player, WorldState } from '../domain/types.ts';
import { questLogViewOf, offerViewForSnapshot } from './quest-runner.ts';
import { sectViewOf } from '../domain/sect-view.ts';
import { breakthroughViewOf } from '../domain/breakthrough-view.ts';
import { templateOf } from '../domain/task-interaction.ts';
import { taskActionKey, type TaskConfirmationView } from '../shared/task-confirmation.ts';
import { acceptRecipeOf } from '../domain/quest-combination.ts';
import { SECT_DAILIES, type SectDailyKey } from '../domain/data/sect-economy.ts';
import { playerSectConfig } from '../domain/sect-economy.ts';
import { taskDepartment, taskMaterials } from '../domain/sect-task-policy.ts';
import { LOCATIONS } from '../domain/world-data.ts';
import { npcDefOf } from '../domain/npc-registry.ts';
import { MORTAL_ART } from '../domain/data/chapter1.ts';
import { STAMINA_COST } from '../domain/stamina.ts';
import { SIDEQUEST_ACCEPTANCE } from '../domain/data/sidequests.ts';
export function taskConfirmationsOf(w: WorldState, p: Player, now: number, sectProjection?: ReturnType<typeof sectViewOf>): TaskConfirmationView[] {
  const rows: TaskConfirmationView[] = [];
  const add = (action: TaskConfirmationView['action'], title: string, issuerName: string, premise: string, objectives: string[], rewardText: string, deadlineText: string,
    choices: TaskConfirmationView['choices'] = [], motivation = '') => {
    const key = taskActionKey(action); if (!rows.some(r => r.key === key)) rows.push({ key, action, title, issuerName, premise, motivation, objectives, rewardText, deadlineText, choices });
  };
  for (const q of questLogViewOf(w, p)) if (q.state === 'offered') {
    const stored = p.flags.questLog?.find(x => x.id === q.id), t = stored?.interaction && templateOf(stored.interaction);
    add({ type: 'quest_accept', id: q.id }, '核对委托', q.issuerName, q.premise, q.objectives.map(x => x.text), q.rewardText,
      q.acceptanceDeadlineText ?? '这件委托没有到期时限。', t ? t.choices.map(c => ({ id: c.id, label: c.label,
        explanation: c.explanation, rewardText: c.keepRewards ? q.rewardText : '不领取这件委托的回报' + (stored?.objectives.some(o => o.kind === 'defeat') ? '；战斗掉落照常' : '') })) : [], q.motivation);
  }
  const o = offerViewForSnapshot(w, p);
  if (o && o.kind !== 'commission') add({ type: 'offer', id: '0' }, o.kind === 'sideline' ? '核对支线' : '核对请教', '', o.text,
    o.kind === 'sideline' ? [...(SIDEQUEST_ACCEPTANCE[p.flags.offer?.key ?? ''] ?? [o.choices[0]!.hint])] : [o.choices[0]!.hint],
    o.kind === 'sideline' ? '随办理进度结算，详见手记' : o.choices[0]!.hint, '此事项没有到期时限。');
  if (o?.kind === 'newcomer') {
    const row = rows.find(r => r.key === taskActionKey({ type: 'offer', id: '0' }))!;
    row.objectives = ['当面请教《' + MORTAL_ART.name + '》'];
    row.costText = '精力 ' + (STAMINA_COST.learn ?? 0);
    row.rewardText = '学会《' + MORTAL_ART.name + '》第一式；气血上限 +' + MORTAL_ART.hp;
  }
  const sect = sectProjection === undefined ? sectViewOf(p, w, now) : sectProjection;
  for (const g of sect?.groups ?? []) for (const c of g.controls) if (c.enabled && ((c.action.type === 'sect_task' && c.action.name === 'accept') ||
    (c.action.type === 'sect_settle' && c.action.name === 'start'))) {
    const recipe = c.action.type === 'sect_task' ? acceptRecipeOf(c.action.id) : undefined;
    const key = recipe?.stepPoolId.slice('sect_daily:'.length) as SectDailyKey | undefined, row = key && SECT_DAILIES[key], cfg = playerSectConfig(p);
    const goals = row && cfg && key ? Array.from({ length: row.steps }, (_, i) => `第${i + 1}次工作：${LOCATIONS[cfg.departments[taskDepartment(key, i)]]!.name}，消耗5精力`) : g.lines;
    const reward = row && key ? `${row.stones}下品灵石、${row.contribution}贡献、${taskMaterials(key).map(m => m + '×1').join('、')}` : c.confirm ?? g.lines.join('\n');
    add(c.action, '核对宗门差事', cfg ? npcDefOf(w, cfg.roles.officer)?.name ?? '' : '', c.label, goals, reward, '额度与办理资格以确认时的本宗状态为准。');
  }
  const x = breakthroughViewOf(p, now)?.experience;
  if (x?.step === 0 && x.ready && x.atPlace) add({ type: 'realm_experience', id: String(x.gate), name: '0' }, '核对经历', x.issuer ?? '', x.name,
    [x.stepName, '按经历面板逐步办理'], x.gate===9?'只记录本人核验，不增加数值奖励或筑基资格':'完成后获得经历资格与悟性助益', '此经历没有到期时限。');
  return rows;
}
