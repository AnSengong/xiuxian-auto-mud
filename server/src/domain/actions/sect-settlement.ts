import { afterAction } from '../action-kernel.ts';
import { registerSectAction } from './sect-gate.ts';
import { settlementRefusal } from '../sect-settlement.ts';
import { economyOf, writableEconomy, economyEvent, playerSectConfig } from '../sect-economy.ts';
import { SETTLEMENT_NODES } from '../data/sect-settlement.ts';
import { canChangeStones, changeStones } from '../stone-wallet.ts';
import { beginContributionAction, grant } from '../sect-contribution.ts';
import { addItem, removeItem, itemCount } from '../store.ts';
import type { GameState, GameEvent, Action } from '../types.ts';
function settle(s: GameState, events: GameEvent[], a: Action): void {
  const node = a.type === 'sect_settle_lesson' ? 'lesson' : a.name;
  if (node !== 'start' && node !== 'badge' && node !== 'lesson' && node !== 'herb') return;
  if (node === 'lesson' && a.type !== 'sect_settle_lesson') { economyEvent(s, events, '修习须使用真实入堂修习动作。'); return; }
  const refusal = settlementRefusal(s, node), current = economyOf(s.player).settlement?.stage;
  if (refusal || a.text !== (node === 'start' ? 'new' : String(current))) { economyEvent(s, events, refusal || '节点进度已变化，请刷新。'); return; }
  if (node === 'start') {
    writableEconomy(s.player).settlement = { stage: 0 };
    economyEvent(s, events, '事务执事翻开名册：“先核验腰牌、登记住处，再去传功堂上入门课。药园交接也办妥，这才算安顿下来。”接下事项尚无奖励。', true); return;
  }
  const index = current!, row = SETTLEMENT_NODES[index]!;
  if (!canChangeStones(s.player, { low: row.stones })) { economyEvent(s, events, '奖励余额无法结算，未办理。'); return; }
  if (!grant(beginContributionAction(s.player, events), 'event_reward', row.contribution, `settlement:${index}`).ok) { economyEvent(s, events, '贡献账无法结算，未办理。'); return; }
  const suppliedBadge = node === 'badge' && itemCount(s.player, '宗门腰牌') === 0;
  if (suppliedBadge) addItem(s.player, '宗门腰牌', 1);
  if (node === 'herb' && !removeItem(s.player, '基础灵草', 1)) throw Error('validated settlement herb changed');
  changeStones(s.player, { low: row.stones });
  writableEconomy(s.player).settlement = { stage: (index + 1) as 1 | 2 | 3 };
  const cfg = playerSectConfig(s.player)!;
  const fact = node === 'badge' ? `${cfg.name}名册已登记你的住处，${suppliedBadge ? '缺失的宗门腰牌已补领' : '已有宗门腰牌已核验，未重复发放'}。` : node === 'lesson' ? '你照着经络图练完一遍运气次序，讲师核过了这堂入门课。研习功法可另向讲师了解。' : '你把基础灵草1份交给药园管事，药畦交接已记入安顿簿。';
  economyEvent(s, events, `${fact}${row.title}完成：${row.stones}下品灵石、${row.contribution}贡献。${index === 2 ? '入门第一天已办妥。' : ''}`, true);
  if (node === 'lesson') afterAction(s, events, 1);
}
registerSectAction('sect_settle', settle);
registerSectAction('sect_settle_lesson', settle);
