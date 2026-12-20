import { afterAction } from '../action-kernel.ts';
/* EXP-SECT-01 / SC-22：办理类动作统一经 registerSectAction 登记，新增宗门在开关关着时被挡在 handler 之前 */
import { registerSectAction, joinTarget } from './sect-gate.ts';
import { SECT_DAILIES, SECT_DUTY, FACILITIES, DONATION_TIERS, type SectDailyKey, type FacilityKey } from '../data/sect-economy.ts';
import { officeReady, realDayOf, periodOf, economyOf, writableEconomy, promotionMissing, stipendQuote, economyEvent, playerSectConfig } from '../sect-economy.ts';
import { writableAccount } from '../sect-account.ts';
import { sectRankOf, ensureSectMembership, isSectMember, sectAdmission } from '../sect-membership.ts';
import { selectedSectId } from '../sect-account.ts';
import { sectConfig } from '../data/sects.ts';
import { npcPresent } from '../sect-economy.ts';
import { CH2_DUAL_WINDOWS, admitDualWindow } from '../chapter2-quota.ts';
import { beginContributionAction, grant } from '../sect-contribution.ts';
import { changeStones, stoneBalance, canChangeStones } from '../stone-wallet.ts';
import { addConstruction, facilitiesOf } from '../sect-construction.ts';
import { addItem } from '../store.ts';
import type { GameState, GameEvent } from '../types.ts';
import { validCount } from '../sect-economy-record.ts';
import { acceptRecipeOf, instanceLockOf, listBoundCandidates } from '../quest-combination.ts';
import { taskDepartment, taskMaterials, taskQuota, taskCredit } from '../sect-task-policy.ts';
import { sectTaskVoiceOf } from '../sect-task-voice.ts';
import { rememberDutyDeedSource } from '../sect-deed-source.ts';
import { harvestEffect, mineYieldEffect } from '../sect-world-effects.ts';
const canReward = (s: GameState, amount: number): boolean => canChangeStones(s.player, { low: amount });
registerSectAction('sect_join', (s, e, a) => {
  const cfg = sectConfig(a.id ?? '');
  if (!cfg || !sectAdmission(s.player, cfg.id) || s.player.loc !== cfg.departments.office || !npcPresent(s, cfg.roles.officer) ||
      (isSectMember(s.player) && selectedSectId(s.player) !== cfg.id)) { economyEvent(s, e, '本宗入宗资格或办理地点不符。'); return; }
  s.player.flags.chapter2 ??= {}; s.player.flags.chapter2.sectId = cfg.id;
  (writableAccount(s.player).sect ??= {}).rank ??= 'registered';
  economyEvent(s, e, '已核对入宗资格，登记为记名弟子；不补发奖励。', true);
}, joinTarget);
function contribute(s: GameState, e: GameEvent[], source: 'sect_task' | 'duty_bonus' | 'sect_construction', amount: number, key: string): boolean {
  const result = grant(beginContributionAction(s.player, e), source, amount, key);
  if (!result.ok) economyEvent(s, e, '贡献账目无法结算，未扣费或交付。');
  return result.ok;
}
registerSectAction('sect_task', (s, e, a) => {
  const p = s.player, day = realDayOf(s), old = economyOf(p);
  if (!officeReady(s) || day === undefined) { economyEvent(s, e, '请入宗后到事务堂，当面向事务执事办理。'); return; }
  const task = old.task;
  if (a.name === 'accept') {
    /* AIQ-04: legacy key or registered recipe; both resolve to a versioned recipe and are revalidated as a legal candidate. */
    const recipe = acceptRecipeOf(a.id), key = recipe ? recipe.stepPoolId.slice('sect_daily:'.length) as SectDailyKey : undefined;
    const row = key ? SECT_DAILIES[key] : undefined;
    if (!recipe || !key || !row || task || a.text !== String(old.seq ?? 0) || (row.outer && !['outer','inner'].includes(sectRankOf(p)??''))) { economyEvent(s, e, '任务状态或资格已变化，请刷新勤务面板。'); return; }
    const quota = taskQuota(old.quota, s.world.day, day, key);
    if (!quota.ok) { economyEvent(s, e, quota.reason === 'real_day_full' ? '今日已领取12次日常，明日再来。' : '本世界日已领取3次日常，下一个世界日再来。'); return; }
    const pool = listBoundCandidates({ state: s, sectId: selectedSectId(p) });
    const bundle = pool.ok ? pool.value.find(b => b.recipe.recipeId === recipe.recipeId && b.recipe.revision === recipe.revision) : undefined;
    if (!bundle) { economyEvent(s, e, '本宗这项差事的职责安排或资格已变化，未领取；请刷新勤务面板。'); return; }
    if (!validCount((old.seq ?? 0) + 1)) return;
    const r = writableEconomy(p); r.seq = (r.seq ?? 0) + 1; r.quota = quota.next;
    r.task = { seq: r.seq, key, progress: 0, recipe: instanceLockOf(bundle) }; ensureSectMembership(p);
    economyEvent(s, e, `已领取${row.name}。到对应地点做完${row.steps}次工作，再回事务堂交付。`, true); return;
  }
  if (!task || a.id !== String(task.seq)) { economyEvent(s, e, '此任务已交付、放弃或更新。请查看当前回执。'); return; }
  if (task.recipe && task.recipe.sect !== selectedSectId(p)) { economyEvent(s, e, '这份差事记在别宗账上，本宗不能办理。'); return; }
  if (a.name === 'abandon') { delete writableEconomy(p).task; economyEvent(s, e, '已放弃日常；领取次数不返还。', true); return; }
  const row = SECT_DAILIES[task.key];
  if (a.name !== 'submit' || task.progress < (task.recipe?.steps ?? row.steps)) { economyEvent(s, e, '差事尚未做完，先到任务地点工作。'); return; }
  if (!canReward(s, row.stones) || !validCount((old.completed ?? 0) + taskCredit(task.key))) { economyEvent(s, e, '奖励余额无法结算。'); return; }
  if (!contribute(s, e, 'sect_task', row.contribution, `daily:${task.seq}`)) return;
  /* ★ 灵矿风声（C2-45 → 47b）：只动「灵矿整理」的炼器材料份数；其余差事照旧 ×1 */
  const cfgNow = playerSectConfig(p), mineBoost = task.key === 'mine' && cfgNow ? mineYieldEffect(s.world, cfgNow.id, 1) : { n: 1, note: '' };
  changeStones(p, { low: row.stones }); for (const material of taskMaterials(task.key)) addItem(p, material, mineBoost.n);
  const r = writableEconomy(p), period = periodOf(day);
  r.completed = (r.completed ?? 0) + taskCredit(task.key);
  if (r.dutyPeriod === undefined || r.dutyPeriod < period) { r.dutyPeriod = period; r.dutyCount = 0; }
  if (r.dutyPeriod === period) r.dutyCount = Math.min(SECT_DUTY.count, (r.dutyCount ?? 0) + taskCredit(task.key));
  delete r.task;
  economyEvent(s, e, `${row.name}已交付：${row.stones}下品灵石、${row.contribution}贡献、${taskMaterials(task.key).map(m => `${m}×${mineBoost.n}`).join('、')}。${mineBoost.note ? '（' + mineBoost.note + '）' : ''}`, true);
  const cfg = playerSectConfig(p), voice = cfg && sectTaskVoiceOf(s, cfg.roles.officer, task.key);
  if (cfg && voice) e.push({ t: 'say', text: voice.text, npcId: cfg.roles.officer, speaker: cfg.npcs[cfg.roles.officer]!.name,
    actor: p.id, loc: p.loc, audience: 'self', sectTaskVoice: voice.pending });
});
registerSectAction('sect_work', (s, e, a) => {
  const task = economyOf(s.player).task, row = task && SECT_DAILIES[task.key];
  const cfg = playerSectConfig(s.player);
  const steps = task?.recipe?.steps ?? row?.steps ?? 0;
  if (!cfg || !sectRankOf(s.player) || !task || !row || (task.recipe && task.recipe.sect !== cfg.id) || a.id !== String(task.seq) || a.text !== String(task.progress) || s.player.loc !== cfg.departments[taskDepartment(task.key, task.progress)] || task.progress >= steps) {
    economyEvent(s, e, '工作地点或任务进度已变化，未进行工作。'); return;
  }
  task.progress++; economyEvent(s, e, `${row.name}：完成工作 ${task.progress}/${steps}。`); afterAction(s, e);
});
registerSectAction('sect_promote', (s, e) => {
  const missing = promotionMissing(s.player);
  const day = realDayOf(s);
  if (!officeReady(s) || missing || day === undefined) { economyEvent(s, e, missing || '请到事务堂当面申请。'); return; }
  (writableAccount(s.player).sect ??= {}).rank = 'outer';
  writableEconomy(s.player).outerDay = day;
  economyEvent(s, e, '事务执事核过勤务簿与贡献账，将你的职阶记为外门弟子。贡献不扣除。', true);
});
registerSectAction('sect_duty', (s, e, a) => {
  const day = realDayOf(s), r = economyOf(s.player), period = day === undefined ? -1 : periodOf(day);
  if (!officeReady(s) || a.id !== String(period) || r.dutyPeriod !== period || (r.dutyCount ?? 0) < SECT_DUTY.count || (r.dutyClaimPeriod ?? -1) >= period) {
    economyEvent(s, e, '本周期须完成5次日常；勤务奖励每周期只能领取一次。'); return;
  }
  const before = { dutyPeriod: r.dutyPeriod!, dutyCount: r.dutyCount!, ...(r.dutyClaimPeriod !== undefined ? { dutyClaimPeriod: r.dutyClaimPeriod } : {}) };
  if (!canReward(s, SECT_DUTY.stones) || !contribute(s, e, 'duty_bonus', SECT_DUTY.contribution, `duty:${period}`)) return;
  changeStones(s.player, { low: SECT_DUTY.stones }); writableEconomy(s.player).dutyClaimPeriod = period;
  const receiptIndex = e.length;
  economyEvent(s, e, `勤务奖励已领：${SECT_DUTY.stones}下品灵石、${SECT_DUTY.contribution}贡献。`, true);
  // Bind only this exact successful producer event, never classify arbitrary good/text.
  rememberDutyDeedSource(e[receiptIndex]!, { worldDay: s.world.day, period, actorId: s.player.id,
    memberSectId: selectedSectId(s.player), action: { type: 'sect_duty', id: a.id! }, before,
    after: { dutyPeriod: period, dutyCount: economyOf(s.player).dutyCount!, dutyClaimPeriod: period } });
});
registerSectAction('sect_stipend', (s, e, a) => {
  const day = realDayOf(s), r = economyOf(s.player), quote = stipendQuote(s.player, s);
  if (!officeReady(s) || day === undefined || a.id !== String(day) || (r.stipendDay ?? -1) >= day || !quote) {
    economyEvent(s, e, '俸禄每现实日当面领取一次，不补漏领。'); return;
  }
  if (!changeStones(s.player, { low: quote.amount })) { economyEvent(s, e, '余额无法结算，未领取。'); return; }
  Object.assign(writableEconomy(s.player), { stipendDay: day, stipendRemainder: quote.remainder }); ensureSectMembership(s.player);
  economyEvent(s, e, `今日俸禄已领：${quote.amount}下品灵石。不足一颗的余量留待下次结算。`, true);
});
registerSectAction('sect_donate', (s, e, a) => {
  const day = realDayOf(s), r = economyOf(s.player), key = a.id as FacilityKey, count = Number(a.name);
  const cfg = playerSectConfig(s.player);
  if (!officeReady(s) || day === undefined || a.text !== String(day) || !Object.hasOwn(FACILITIES, key) ||
      !DONATION_TIERS.includes(count as 1 | 2 | 4) || a.name !== String(count) || (r.donationDay ?? -1) >= day) {
    economyEvent(s, e, '捐献每日一次，请到事务堂选择1、2或4中品的档位。'); return;
  }
  if (!cfg) return;
  if (facilitiesOf(s.world, cfg.id)[key].level >= 5) { economyEvent(s, e, '该设施已经满级，未收捐献。'); return; }
  if (!canChangeStones(s.player, { mid: -count })) { economyEvent(s, e, '中品灵石不足或账目异常。不会自动用下品找零；请先兑换。'); return; }
  const contribution = count * (cfg.rules?.donationContributionPerMid ?? 5), points = count * (cfg.rules?.donationPointsPerMid ?? 10);
  if (!contribute(s, e, 'sect_construction', contribution, `donate:${day}`)) return;
  if (!changeStones(s.player, { mid: -count })) throw new Error('validated donation wallet changed');
  addConstruction(s.world, key, points, cfg.id); writableEconomy(s.player).donationDay = day;
  const f = facilitiesOf(s.world, cfg.id)[key];
  economyEvent(s, e, `已捐${count}中品灵石：${FACILITIES[key].name}增加${points}建设点，现为${f.level}级，余额${f.points}点；个人贡献增加${contribution}。`, true);
});
registerSectAction('sect_harvest', (s, e, a) => {
  const day = realDayOf(s), period = day === undefined ? -1 : periodOf(day), r = economyOf(s.player);
  const cfg = playerSectConfig(s.player);
  if (!cfg || !sectRankOf(s.player) || s.player.loc !== cfg.departments[FACILITIES.field.department] || day === undefined || a.id !== String(period) || (r.fieldPeriod ?? -1) >= period) {
    economyEvent(s, e, '药田每三现实日周期在药园领取一次，不补漏领。'); return;
  }
  /* ★ C2-47b：本宗灵气 < 50 ⇒ 药园减产（原因写进回执） */
  const yieldNow = harvestEffect(s.world, cfg.id, facilitiesOf(s.world, cfg.id).field.level), n = yieldNow.n;
  addItem(s.player, '基础灵草', n); writableEconomy(s.player).fieldPeriod = period;
  economyEvent(s, e, `本周期药田收成已领：基础灵草×${n}。${yieldNow.note ? '（' + yieldNow.note + '）' : ''}`, true);
});
