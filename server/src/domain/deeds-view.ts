import type { Player, WorldState } from './types.ts';
import type { DeedsView, OwnDeedRow } from '../shared/deeds-view.ts';
import { publicDeeds } from './deeds.ts';
import { isSectMember } from './sect-membership.ts';
import { selectedSectId } from './sect-account.ts';
import { sectConfig } from './data/sects.ts';

export function deedsViewOf(world: WorldState, player: Player): DeedsView | null {
  if (!isSectMember(player)) return null;
  const sectId = selectedSectId(player), cfg = sectConfig(sectId);
  if (!cfg) return null;
  const ledger = world.sectDeeds ?? [], visible = publicDeeds(ledger, sectId, world.day);
  const own: OwnDeedRow[] = [];
  const blocked = player.hp <= 0 ? '先恢复气血。' : player.flags.journey ? '抵达后再选择。'
    : player.flags.battle ? '交手结束后再选择。' : player.flags.encounter ? '先处理眼前的奇遇。' : '';
  // Reuse the exact public whitelist per row, never spread private ledger records.
  for (const record of ledger) {
    if (record.actorId !== player.id || record.sectId !== sectId) continue;
    const row = publicDeeds([record], sectId, world.day)[0];
    if (!row) continue;
    own.push({ ...row, status: row.named ? '已留名' : '匿名公示', controls: [{
      label: row.named ? '撤回留名' : '选择留名', enabled: !blocked, ...(blocked ? { reason: blocked } : {}),
      confirm: row.named ? '撤回后，这条事迹将恢复匿名公示。' : `留名后，本宗同门会在这条事迹中看见你的名字「${player.name}」。`,
      action: { type: 'deed_name', id: String(record.sourceEventId), name: row.named ? 'anonymous' : 'name' }
    }] });
  }
  return { title: `${cfg.name} · 同门事迹`, notice: '事迹默认匿名，七个世界日后淡出。只有本人可以选择留名，也可以撤回。',
    empty: '眼下没有正在传说的同门事迹。', public: visible, own };
}
