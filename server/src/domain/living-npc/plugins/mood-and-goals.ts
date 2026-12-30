/**
 * 插件 3：心绪波动与心境联动（mood_and_goals）
 *
 * 盘活既有字段 `NpcState.mood`（钳制在 -10..+10）：
 * 1. 每次世界演化末尾，根据本批真实权威事件（当地战火/异变、机缘突破、互动摩擦等）
 *    确定性微调在场/当事 NPC 的心绪；
 * 2. 每个世界日子时，极端心绪向平和态（0）自然缓回 1 点，避免情绪永久卡死；
 * 3. 输出心绪中文态与温和价格系数（供 `customer-price.ts` 与对话/场景视图消费）。
 */
import type { WorldState } from '../../types.ts';
import { isNpcAliveAt, npcWeights } from '../../personality.ts';
import { markNpcChanged } from '../../persistence-change.ts';
import type { LivingNpcPlugin } from '../contracts.ts';

export const NPC_MOOD_MIN = -10;
export const NPC_MOOD_MAX = 10;

export function clampMood(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(NPC_MOOD_MIN, Math.min(NPC_MOOD_MAX, Math.round(v)));
}

export function moodLabelOf(mood: number): string {
  const m = clampMood(mood);
  if (m >= 6) return '意气风发';
  if (m >= 2) return '心情舒畅';
  if (m <= -6) return '心绪低落';
  if (m <= -2) return '略显焦灼';
  return '心境平和';
}

/** 心绪对普通坊市报价的温和修正百分比（仅在心绪极端时微调 ±3%）。 */
export function moodPriceOffsetPercent(mood: number): number {
  const m = clampMood(mood);
  if (m >= 6) return -3;
  if (m <= -6) return 3;
  return 0;
}

/** 唯一安全拨动 NPC 心绪的纯函数入口。 */
export function shiftNpcMood(world: WorldState, npcId: string, delta: number): number {
  const st = world.npc[npcId];
  if (!st || !isNpcAliveAt(world, npcId) || !delta) return st?.mood ?? 0;
  const before = clampMood(st.mood);
  const after = clampMood(before + delta);
  if (after !== before) {
    st.mood = after;
    markNpcChanged(world, npcId);
  }
  return after;
}

export const moodAndGoalsPlugin: LivingNpcPlugin = {
  id: 'mood_and_goals',
  label: '心绪波动与心境联动',
  order: 30,
  description: '依据权威事件动态调整 NPC 心绪，每日自然缓回并输出心境状态',

  onWorldTick({ world, events }) {
    if (!events.length) return;
    const touched = new Set<string>();
    for (const ev of events) {
      if (ev.presentation === true) continue;
      if (ev.t === 'bad' || ev.t === 'combat_start' || ev.t === 'unit_died') {
        if (!ev.loc) continue;
        for (const id of Object.keys(world.npc).sort()) {
          if (touched.has(id) || !isNpcAliveAt(world, id, ev.loc)) continue;
          const w = npcWeights(world.npc[id], id);
          // 谨慎型/守序型目击战火或灾厄更容易焦灼
          if (w.caution >= 55 || w.aggression < 45) {
            shiftNpcMood(world, id, -1);
            touched.add(id);
          }
        }
      } else if (ev.t === 'epic' && ev.npcId && isNpcAliveAt(world, ev.npcId) && !touched.has(ev.npcId)) {
        shiftNpcMood(world, ev.npcId, 2);
        touched.add(ev.npcId);
      }
    }
  },

  onWorldDay({ world }) {
    for (const id of Object.keys(world.npc).sort()) {
      const st = world.npc[id];
      if (!st || !isNpcAliveAt(world, id)) continue;
      const cur = clampMood(st.mood);
      if (cur > 0) shiftNpcMood(world, id, -1);
      else if (cur < 0) shiftNpcMood(world, id, 1);
    }
  },

  onDescribeNpc({ world, npcId }) {
    const st = world.npc[npcId];
    if (!st) return undefined;
    const moodScore = clampMood(st.mood);
    const moodLabel = moodLabelOf(moodScore);
    const cues = moodScore >= 4
      ? [`此刻${moodLabel}，谈兴颇佳`]
      : moodScore <= -4
        ? [`此刻${moodLabel}，眉宇间带着几分烦忧`]
        : undefined;
    return { moodScore, moodLabel, cues };
  }
};
