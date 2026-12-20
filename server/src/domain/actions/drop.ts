import { onlyQuestItem, QUEST_ITEM_NOTICE } from '../quest-items.ts';
/**
 * DROP —— 把手里的东西扔掉。**扔了就没了**（AnSen 2026-10-08 要的口子）。
 *
 * 为什么单独做一个动作：本仓此前**没有**让物品离开背包的路子 —— `sell` 要有买家、
 * `use` 要真能用，于是"不想留的东西"（托付物、探索翻出来的杂物）只能一直躺着。
 *
 * 四条口径：
 *   1. **0 耗时**（与 `sell` / `buy` 对称）：扔东西不该推进世界时间。
 *   2. **扔了就没了**：不落地、不给钱、别人也捡不到（本仓没有"地上物品"这一概念，
 *      所以这是取舍而不是实现细节 —— 见 TASKS 的登记）。
 *   3. **只扔手里的东西**：`name` 必须在背包里（`itemCount > 0`），且**不是装备中**的
 *      —— 与 `sell` 同一条理由：装备不搬动背包，不守就会出现"剑还在手上，人已经把它扔了"。
 *   4. **不解析文案**：`name` 是结构化字段，直接查 `ITEMS`；未知物品 / 空名一律拒绝、**零写入**。
 *
 * C2-52e：带托付标记的物品不可丢弃；同名普通物品仍走原规则。
 */
import type { GameEvent, GameState } from '../types.ts';
import { ITEMS } from '../world-data.ts';
import { itemCount, removeItem } from '../store.ts';
import { isEquipped } from '../data/item-slots.ts';
import { registerAction } from '../action-kernel.ts';

function doDrop(state: GameState, events: GameEvent[], name: string): void {
  const p = state.player;
  const at = { loc: p.loc, actor: p.id };
  if (name && onlyQuestItem(p, name)) { events.push({ t: 'bad', text: QUEST_ITEM_NOTICE, ...at }); return; }

  if (!name || !ITEMS[name]) {
    events.push({ t: 'sys', text: '要扔的是哪样东西？', ...at });
    return;
  }
  if (itemCount(p, name) <= 0) {
    events.push({ t: 'bad', text: '你身上没有' + name + '。', ...at });
    return;
  }
  if (isEquipped(p, name)) {
    events.push({ t: 'sys', text: '你正用着' + name + '。先卸下来再说。', ...at });
    return;
  }

  // Ordinary inventory only; custody parcels are never selected.
  removeItem(p, name, 1);
  events.push({ t: 'sys', text: '你把' + name + '扔了。', ...at });
}

registerAction('drop', (state, events, action) => doDrop(state, events, action.name ?? ''));
