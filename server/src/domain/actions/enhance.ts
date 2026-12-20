import { ITEMS } from '../world-data.ts';
import { registerSectAction, forgerTarget } from './sect-gate.ts';
import { enhancementQuote } from '../enhancement.ts';
import { changeStones } from '../stone-wallet.ts';
import { removeItem } from '../store.ts';
import { economyEvent } from '../sect-economy.ts';
/* 强化可在本宗器房或城里铁铺办：只有办理人是某个新增宗门的器房师傅时才过该宗的开关，城里铁铺永远不受影响 */
registerSectAction('enhance', (s, e, a) => {
  const name = a.name ?? '', q = enhancementQuote(s, a.id ?? '', name);
  if (!q || q.reason || a.text !== String(q.level)) { economyEvent(s, e, q?.reason || '此装备已满级、不可强化或报价已更新。'); return; }
  if (!changeStones(s.player, { [q.cost.grade]: -q.cost.count })) { economyEvent(s, e, '余额不足，未强化。'); return; }
  for (const m of q.materialPlan) removeItem(s.player, m.name, m.n);
  ((s.player.flags.chapter2 ??= {}).enhance ??= {})[name] = q.next;
  economyEvent(s, e, `${name}强化至+${q.next}，消耗${q.cost.count}${q.cost.grade === 'low' ? '下品' : '中品'}灵石、${q.materialPlan.map(m => `${m.name}×${m.n}`).join("、")}。同名共用等级，已强化不可出售；${ITEMS[name]!.slot === 'weapon' ? '攻伐' : '防御'}累计加成+${q.next}，装备时生效。`, true);
}, forgerTarget);
