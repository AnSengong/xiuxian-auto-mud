import { registerSectAction } from './sect-gate.ts';
import { quoteStoneConversion } from '../spirit-stones.ts';
import { changeStones } from '../stone-wallet.ts';
import { economyOf, writableEconomy, npcPresent, realDayOf, economyEvent, officeReady, playerSectConfig } from '../sect-economy.ts';
import { mentorDepartment, mentorExchangeRefusal } from '../sect-mentor.ts';
import { validCount } from '../sect-economy-record.ts';
registerSectAction('stone_exchange', (s, e, a) => {
  const r = economyOf(s.player), day = realDayOf(s), mentor = !!a.id && !!mentorDepartment(s, a.id);
  if (day === undefined || !a.id || !npcPresent(s, a.id) || (!mentor && (a.id !== playerSectConfig(s.player)?.roles.officer || !officeReady(s)))) {
    economyEvent(s, e, '请到本宗事务堂找事务执事兑换；导师无损兑换须本人在场。'); return;
  }
  const bits = a.name?.split(':'), fields = /^(\d+):(\d+)$/.exec(a.text ?? ''), count = fields ? Number(fields[2]) : NaN;
  if (!fields || fields[1] !== String(r.exchangeSeq ?? 0) || !validCount((r.exchangeSeq ?? 0) + 1) || bits?.length !== 2 || bits[0] === 'high') {
    economyEvent(s, e, '兑换报价已过期或数量不合法；上品在第二章只获得、不消费。'); return;
  }
  const result = quoteStoneConversion(bits[0], bits[1], count, mentor ? 'waived' : 'standard');
  if (!result.ok) { economyEvent(s, e, '只兑换整颗灵石，请按面板报价选择。'); return; }
  const q = result.quote;
  if (mentor) { const refusal = mentorExchangeRefusal(s, a.id, q.grossValueLow); if (refusal) { economyEvent(s, e, refusal); return; } }
  const delta = { low: -q.feeLow, mid: 0, high: 0 };
  delta[q.from] -= q.inputCount; delta[q.to] += q.outputCount;
  // Output stones cannot fund the input denomination, but lower-grade proceeds may pay the lower-grade fee.
  if (!changeStones(s.player, delta)) { economyEvent(s, e, '兑换余额或下品手续费不足，未扣任何灵石。'); return; }
  const out = writableEconomy(s.player); out.exchangeSeq = (out.exchangeSeq ?? 0) + 1;
  if (mentor) out.mentorExchangeDay = day;
  economyEvent(s, e, `兑换完成：${q.inputCount}${q.from === 'low' ? '下品' : '中品'}换${q.outputCount}${q.to === 'low' ? '下品' : q.to === 'mid' ? '中品' : '上品'}灵石，另计${q.feeLow}下品手续费。`, true);
});
