import { onlyQuestItem, QUEST_ITEM_NOTICE } from '../quest-items.ts';
/**
 * EQUIP / UNEQUIP —— 穿戴与卸下。**均 0 耗时**。
 *
 * 为什么 0 耗时：与 use / buy / say 同属「整理行装」，不该让世界时钟往前走
 * （口径见 ARCHITECTURE 第六节）。穿上脱下本身不产生任何收益，不存在刷的问题。
 *
 * 一条刻意的设计：**装备不改动背包**。
 * `p.items` 里始终留着那把剑，`p.equip.weapon` 只是「我正用着它」这一个事实。
 * 好处是不必在装备/卸下时搬运物品条目（少一处可能丢东西的地方），
 * 代价是「装备中的东西不能卖」这条规则必须由 sell 自己守住（见 actions/sell.ts）。
 *
 * 两个动作注册在同一个文件里，是因为它们**共享同一份槽位语义** ——
 * 分开写迟早会出现「装得上、卸不下」这类不对称 bug。
 */
import type { EquipSlot, GameEvent, GameState } from '../types.ts';
import { EQUIP_SLOTS } from '../types.ts';
import { ITEMS } from '../world-data.ts';
import { atkOf, itemCount } from '../store.ts';
import { SLOT_NAMES, equipView, inSlot, slotOfItem } from '../data/item-slots.ts';
import { registerAction } from '../action-kernel.ts';
import { cultivationAccessRefusal, stageRequirementRefusal } from '../cultivation/stage-access.ts';

function doEquip(state: GameState, events: GameEvent[], name?: string): void {
  const p = state.player;
  const at = { loc: p.loc, actor: p.id };
  const stageReason = cultivationAccessRefusal(p);
  if (stageReason) { events.push({ t: 'sys', text: stageReason, ...at }); return; }
  if (name && onlyQuestItem(p, name)) { events.push({ t: 'bad', text: QUEST_ITEM_NOTICE, ...at }); return; }

  if (!name) {
    events.push({ t: 'sys', text: '要佩上什么？' + equipView(p), ...at });
    return;
  }
  const def = ITEMS[name];
  if (!def || !itemCount(p, name)) {
    events.push({ t: 'bad', text: '你身上没有' + name + '。', ...at });
    return;
  }
  const slot = slotOfItem(name);
  if (!slot) {
    events.push({ t: 'sys', text: name + '不能佩在身上。', ...at });
    return;
  }
  if (def.realmReq) {
    const refusal = stageRequirementRefusal(p, def.realmReq, name);
    if (refusal) { events.push({ t: 'bad', text: refusal, ...at }); return; }
  }
  if (inSlot(p, slot) === name) {
    events.push({ t: 'sys', text: '你已经用着' + name + '了。', ...at });
    return;
  }

  const prev = inSlot(p, slot);
  p.equip[slot] = name;

  events.push({ t: 'equip', text: '你把' + name + '佩在' + SLOT_NAMES[slot] + '上。', ...at });
  if (prev) {
    /* 同槽换装：被换下来的仍在背包里，只是不再是「在用」的那件 */
    events.push({ t: 'sys', text: '（' + prev + '收回了包袱。）', ...at });
  }
  events.push({
    t: 'good',
    text: '攻击 ' + atkOf(p) + '　' + equipView(p),
    ...at
  });
}

function doUnequip(state: GameState, events: GameEvent[], name?: string): void {
  const p = state.player;
  const at = { loc: p.loc, actor: p.id };

  if (!name) {
    events.push({ t: 'sys', text: '要卸下哪一件？' + equipView(p), ...at });
    return;
  }

  /* 先按物品定义找槽；定义若被改过（不再可装备）则退而求其次，
     直接找哪个槽里正装着它 —— 否则会出现「装着却卸不下来」的死角。 */
  let slot: EquipSlot | null = slotOfItem(name);
  if (!slot || inSlot(p, slot) !== name) {
    slot = EQUIP_SLOTS.find((s) => inSlot(p, s) === name) ?? null;
  }
  if (!slot || inSlot(p, slot) !== name) {
    events.push({ t: 'sys', text: '你没有佩着' + name + '。', ...at });
    return;
  }

  p.equip[slot] = null;
  events.push({ t: 'equip', text: '你把' + name + '解了下来。', ...at });
  events.push({ t: 'good', text: '攻击 ' + atkOf(p) + '　' + equipView(p), ...at });
}

registerAction('equip', (state, events, action) => doEquip(state, events, action.name));
registerAction('unequip', (state, events, action) => doUnequip(state, events, action.name));
