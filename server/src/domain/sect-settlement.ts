import type { GameState } from './types.ts';
import { economyOf, playerSectConfig, npcPresent, officeReady } from './sect-economy.ts';
import { sectRankOf } from './sect-membership.ts';
import { itemCount } from './store.ts';
export function settlementRefusal(s: GameState, node: 'start' | 'badge' | 'lesson' | 'herb'): string {
  const cfg = playerSectConfig(s.player), r = economyOf(s.player);
  if (!cfg || !sectRankOf(s.player)) return '须先完成本宗入宗手续。';
  if (node === 'start') return !officeReady(s) ? '请到事务堂当面接下安顿事项。' : r.settlement || (s.player.quests.ch2 ?? 0) > 0 ? '安顿已有记录，不能重新接下或补领旧奖励。' : '';
  const expected = node === 'badge' ? 0 : node === 'lesson' ? 1 : 2;
  if (r.settlement?.stage !== expected) return '节点尚未开放或已经办完，请查看当前进度。';
  if (node === 'badge') return officeReady(s) ? '' : '请到事务堂当面核验腰牌、登记住处。';
  const loc = node === 'lesson' ? cfg.departments.teaching : cfg.departments.garden;
  const npc = node === 'lesson' ? cfg.roles.lecturer : cfg.roles.gardener;
  if (s.player.loc !== loc || !npcPresent(s, npc)) return '请到对应部门找管事当面完成。';
  if (node === 'herb' && itemCount(s.player, '基础灵草') < 1) return '需要基础灵草1份；先做药园日常或领取药田收成。';
  return '';
}
