/**
 * 业务层插件 3：实体账本与交互联动（entity_sync）
 *
 * 将玩家的赠礼与 NPC 竞拍行为真实落入 NPC 实体账本（`entity_ledger`）：
 * 1. 赠礼入账：收下的物件进入 `notableItems`，同步提振心绪（偏好物 +2，寻常物 +1）；
 * 2. 赠药治伤：若对方眼下带伤（`injury > 0`）且收到疗伤丹药/草药，立即减伤 1~2 级并回赠额外羁绊留痕；
 * 3. 坊市拍品入账：NPC 在拍卖获胜后将拍品记入其 `notableItems` 并提振心绪。
 */
import { npcDefOf } from '../../../domain/npc-registry.ts';
import {
  injuryLabelOf,
  mutateNpcEntity,
  npcEntityOf,
  recordNpcNotableItem
} from '../../../domain/living-npc/plugins/entity-ledger.ts';
import { shiftNpcMood } from '../../../domain/living-npc/plugins/mood-and-goals.ts';
import { recordBondEvent } from '../../npc-bonds.ts';
import type { LivingNpcPlayerPlugin } from '../plugin-host.ts';

const HEALING_GIFT_RE = /疗伤丹|回春|止血|长青灵露|灵草|凝血|活血|药/;

export const entitySyncPlugin: LivingNpcPlayerPlugin = {
  id: 'entity_sync',
  label: '实体账本交互联动',
  order: 10,
  description: '将赠礼、疗伤丹治伤与坊市拍品同步至 NPC 实体账本与心绪',

  onNpcGiftAfter({ world, player, npcId, itemName, liked, factEventId }) {
    recordNpcNotableItem(world, npcId, itemName, 0);
    shiftNpcMood(world, npcId, liked ? 2 : 1);

    const before = npcEntityOf(world, npcId);
    if (before.injury > 0 && HEALING_GIFT_RE.test(itemName)) {
      const healSteps = /疗伤丹|回春|长青灵露/.test(itemName) ? 2 : 1;
      const after = mutateNpcEntity(world, npcId, (rec) => {
        rec.injury = Math.max(0, rec.injury - healSteps) as 0 | 1 | 2 | 3;
      });
      shiftNpcMood(world, npcId, 2);
      const def = npcDefOf(world, npcId);
      recordBondEvent({
        playerId: player.id,
        npcId,
        eventKind: 'coop',
        delta: 2,
        reason: `雪中送炭赠予${itemName}助其疗伤`,
        idempotencyKey: `gift_heal:${player.id}:${npcId}:${factEventId}`
      });
      const statusHint = after.injury === 0 ? '伤势大为好转' : `伤势缓和许多（现仍${injuryLabelOf(after.injury) ?? '微恙'}）`;
      return { extraMessage: `${def?.name ?? '对方'}服下/收好${itemName}，${statusHint}，对你倍添感激。` };
    }
    return undefined;
  },

  onNpcAuctionWin({ world, npcId, itemName, price }) {
    recordNpcNotableItem(world, npcId, itemName, -Math.min(40, Math.max(5, Math.round(price / 3))));
    shiftNpcMood(world, npcId, 2);
  }
};
