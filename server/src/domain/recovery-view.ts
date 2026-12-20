/** 与物品结算共用恢复标称值；实际收益只在动作内记录，不从轮询快照反推。 */
import type { Player } from './types.ts';
import { ITEMS } from './world-data.ts';
import { foundationOf, mpNameOf } from './data/foundation.ts';

export function recoveryOf(p: Player, name: string) {
  const def = ITEMS[name];
  if (!def || def.type !== 'use' || def.gate || def.realmPill) return null;
  const bonus = 1 + foundationOf(p).pillHeal;
  const hp = (def.heal ? Math.round(def.heal * bonus) : 0) + (def.food ?? 0);
  const mp = def.mp ? Math.round(def.mp * bonus) : 0;
  if (!hp && !mp) return null;
  const effect = [hp ? '气血 +' + hp : '', mp ? mpNameOf(p) + ' +' + mp : ''].filter(Boolean).join('，');
  const noGain = (!hp || p.hp >= p.hpMax) && (!mp || p.mp >= p.mpMax);
  return { hp, mp, effect, notice: noGain ? '当前对应状态已满，使用无恢复收益，仍会消耗一份。' : '' };
}
