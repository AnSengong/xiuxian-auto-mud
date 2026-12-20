/**
 * C2-62 宗门面板「后山 · 封印」分组（服务端投影；前端只渲染文字与按钮）。
 * 纯读：不初始化账、不结算。出力只给本人看自己的数，不列任何人名（与事迹默认匿名同一条边界）。
 */
import type { GameState } from '../types.ts';
import type { SectControl } from '../../shared/sect-view.ts';
import { SEAL_RULES, SEAL_TEXT } from '../data/seal.ts';
import { worldScopeValues } from '../scoped-world.ts';
import { realDayOf } from '../sect-economy.ts';
import { sectWorldEffectLines } from '../sect-world-effects.ts';
import { sealPhaseOf, peekSectSeal } from './state.ts';
import { dailyRise } from './tick.ts';
import { sealSectOf, suppressRefusal, suppressedToday } from './suppress.ts';

export function sealGroup(s: GameState): { key: string; title: string; lines: string[]; controls: SectControl[] } | undefined {
  const p = s.player, cfg = sealSectOf(p);
  if (!cfg) return undefined;
  const phase = sealPhaseOf(s.world, cfg.id), st = peekSectSeal(s.world, cfg.id);
  const lines = ['封印：' + SEAL_TEXT.phaseName[phase] + '。' + SEAL_TEXT.phaseLine[phase]];
  if (phase === 'dormant' || phase === 'loosening' || phase === 'worsening') {
    const balance = worldScopeValues(s.world, `sect:${cfg.id}`).sect_faction_balance ?? 50;
    if (phase !== 'dormant') lines.push('封印压力：' + (st?.pressure ?? 0) + ' / ' + SEAL_RULES.pressureMax + '（每个世界日约 +' + dailyRise(phase, balance) + '，压满即加剧；压封印可卸压）');
  } else if (phase === 'critical') {
    lines.push('平息进度：' + Math.min(st?.progress ?? 0, SEAL_RULES.criticalGoal) + ' / ' + SEAL_RULES.criticalGoal + '（全宗合力，满额即平息）');
  } else if (st?.top?.includes(p.id)) {
    lines.push('你是压封印出力最多的几人之一。');
  }
  /* ★ C2-47b：灵气此刻对本宗的实际影响（修炼 / 药园 / 修炼室），原因与后果摆在一起 */
  lines.push(...sectWorldEffectLines(s.world, cfg.id));
  const mine = st?.contrib[p.id] ?? 0;
  const day = realDayOf(s);
  if (phase !== 'dormant') lines.push('你的出力：' + mine + (day !== undefined ? ' · 今日已压 ' + suppressedToday(st, p.id, day) + ' / ' + SEAL_RULES.dailyCap + ' 回' : '') + '。');
  const controls: SectControl[] = [];
  if (phase !== 'dormant') {
    const reason = suppressRefusal(s);
    controls.push({
      key: 'seal_suppress', label: phase === 'resolved' ? '清剿后山余孽' : '上前压封印',
      enabled: !reason, ...(reason ? { reason } : {}), action: { type: 'seal_suppress' }
    });
  }
  return { key: 'seal', title: '后山 · 封印', lines, controls };
}
