/** C2-52e: private inventory custody. Ordinary item APIs never consume entrusted stacks. */
import type { ItemStack, Player } from './types.ts';

export type QuestItemRole = 'delivery' | 'fetch';
export const QUEST_ITEM_NOTICE = '这是受托保管的任务物，不能使用、装备、出售或丢弃；交接或结束委托时归还。';

export function questItemCount(p: Player, name: string, questId: string, role: QuestItemRole): number {
  return p.items.filter(it => it.name === name && it.quest?.questId === questId && it.quest.role === role)
    .reduce((n, it) => n + Math.max(0, it.n), 0);
}
/** One custody parcel per quest/role; retries never mint another parcel. */
export function addQuestItem(p: Player, name: string, questId: string, role: QuestItemRole): void {
  if (!questId || p.items.some(it => it.quest?.questId === questId && it.quest.role === role)) return;
  p.items.push({ name, n: 1, quest: { questId, role } });
}
export function removeQuestItem(p: Player, name: string, questId: string, role: QuestItemRole): boolean {
  const i = p.items.findIndex(it => it.name === name && it.n >= 1 && it.quest?.questId === questId && it.quest.role === role);
  if (i < 0) return false;
  if (--p.items[i]!.n === 0) p.items.splice(i, 1);
  return true;
}
/** Exact owner quest only; never deduct untagged legacy/ordinary items. */
export function reclaimQuestItems(p: Player, questId: string): void {
  p.items = p.items.filter(it => it.quest?.questId !== questId);
}
export function onlyQuestItem(p: Player, name: string): boolean {
  return p.items.some(it => it.name === name && it.n > 0 && it.quest !== undefined)
    && !p.items.some(it => it.name === name && it.n > 0 && it.quest === undefined);
}
/** Invalid custody metadata drops the stack, never downgrades it to spendable goods. */
export function parseItemStacks(raw: unknown): ItemStack[] {
  if (!Array.isArray(raw)) return [];
  const out: ItemStack[] = [];
  for (const it of raw) {
    if (!it || typeof it !== 'object' || typeof it.name !== 'string' || !it.name.trim()
      || !Number.isSafeInteger(it.n) || it.n < 0) continue;
    if (it.quest === undefined) {
      const stack: ItemStack = { name: it.name, n: it.n };
      const rawStack = it as unknown as { instanceId?: unknown; chronicle?: unknown };
      if (typeof rawStack.instanceId === 'string' && rawStack.instanceId.trim() !== '') stack.instanceId = rawStack.instanceId;
      if (Array.isArray(rawStack.chronicle)) {
        stack.chronicle = rawStack.chronicle.filter((x): x is { tick: number; reason: string; from?: string; loc?: string } =>
          !!x && typeof x === 'object' && Number.isSafeInteger((x as { tick?: unknown }).tick)
          && typeof (x as { reason?: unknown }).reason === 'string');
      }
      out.push(stack);
      continue;
    }
    const q = it.quest;
    if (!q || typeof q !== 'object' || typeof q.questId !== 'string' || !q.questId.trim()
      || !['delivery', 'fetch'].includes(q.role)) continue;
    out.push({ name: it.name, n: it.n, quest: { questId: q.questId, role: q.role } });
  }
  return out;
}
