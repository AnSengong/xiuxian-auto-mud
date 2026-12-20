<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { useGameStore } from '../stores/game.ts';
import type { ActionBody } from '../api/types.ts';
import ItemArt from './ItemArt.vue';
import { readScroll, restoreScroll } from '../feedback-scroll.ts';
import { useEquipmentClick } from '../equipment-click.ts';
import { useUiBack } from '../ui-back.ts';
import { actionReceiptLines } from '../api/action-receipt.ts';
const store = useGameStore();
useUiBack(() => !!store.selectedItem && store.tab === 'm3' && store.cultivationPane === 'inventory', () => { void back(); });
const equipmentClick = useEquipmentClick();
const configurationLocked = computed(() => !!store.snapshot?.secretRealm?.run || !!store.snapshot?.battle);
const items = computed(() => store.player?.inventoryView ?? []);
const selected = computed(() => items.value.find(i => (i.key ?? i.name) === store.selectedItem));
const lastSelectedName = ref('');
watch(selected, item => { if (item) lastSelectedName.value = item.name; }, { immediate: true });
const category = ref('全部');
const custodyItems = computed(() => items.value.filter(item => item.custodyText));
const categories = computed(() => ['全部', ...new Set(items.value.filter(item => !item.custodyText).map(item => item.category))]);
const visibleItems = computed(() => items.value.filter(item => !item.custodyText && (category.value === '全部' || item.category === category.value)));
const comparedSlot = computed(() => {
  const slot = store.equipables.find(it => it.name === selected.value?.name)?.slot;
  return slot ? store.slots.find(s => s.slot === slot) : undefined;
});
watch(categories, values => { if (!values.includes(category.value)) category.value = '全部'; });
const messages = ref<Record<string, string[]>>({});
watch(() => store.lastAction, receipt => {
  if (!receipt || !['use','equip','unequip','learn','drop'].includes(receipt.body.type) || !receipt.body.name) return;
  messages.value[receipt.body.name] = [...actionReceiptLines(receipt), ...(receipt.error ? [receipt.error] : [])];
});
/* UX-24：丢弃单独放、先确认（只改展示与确认步骤；动作本身仍是服务端下发的原 drop 意图） */
const normalActions = computed(() => (selected.value?.actions ?? []).filter(a => a.action.type !== 'drop'));
const dropAction = computed(() => (selected.value?.actions ?? []).find(a => a.action.type === 'drop'));
const confirmingDrop = ref(false);
/* 线上复测：1440×900 下确认区落在视口底边之外 ⇒ 点「丢弃…」后把它滚进可见范围，焦点放在更安全的「取消」上 */
const dropConfirmBox = ref<HTMLElement | null>(null);
async function startDrop(): Promise<void> {
  confirmingDrop.value = true;
  await nextTick();
  dropConfirmBox.value?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
  dropConfirmBox.value?.querySelector<HTMLElement>('[data-drop-cancel]')?.focus({ preventScroll: true });
}
watch(() => store.selectedItem, () => { confirmingDrop.value = false; });
async function confirmDrop(): Promise<void> {
  const a = dropAction.value;
  confirmingDrop.value = false;
  if (a) await run(a.action);
}
const listScroll = ref(0);
const itemDetail = ref<HTMLElement | null>(null);
const itemList = ref<HTMLElement | null>(null);
const reservedDetailHeight = ref(0);
async function choose(name: string): Promise<void> {
  listScroll.value = readScroll();
  reservedDetailHeight.value = 0;
  store.selectedItem = name;
  await nextTick();
  // 只在玩家主动打开手机子页时移动阅读位置；轮询与物品使用均不抢滚动。
  if (window.matchMedia('(max-width: 899px)').matches) {
    itemDetail.value?.scrollIntoView({ block: 'start', behavior: 'instant' });
    itemDetail.value?.focus({ preventScroll: true });
  }
}
async function back(): Promise<void> {
  const previous = store.selectedItem;
  reservedDetailHeight.value = 0;
  store.selectedItem = '';
  await nextTick();
  if (window.matchMedia('(max-width: 899px)').matches) restoreScroll(listScroll.value);
  const buttons = Array.from(itemList.value?.querySelectorAll<HTMLButtonElement>('[data-item]') ?? []);
  (buttons.find(button => button.dataset.item === previous) ?? buttons[0])?.focus({ preventScroll: true });
}
async function run(action: ActionBody): Promise<void> {
  if (store.busy || store.travelling || !selected.value) return;
  if (action.type === 'equip' || action.type === 'unequip') {
    if (configurationLocked.value) return;
    await equipmentClick.run(() => submit(action));
  } else await submit(action);
}
async function submit(action: ActionBody): Promise<void> {
  if (!selected.value) return;
  const name = selected.value.key ?? selected.value.name;
  // 用尽后正文变短也保留本次阅读高度，避免浏览器把页尾滚动位置强行收回。
  // 只保留版面高度；动作与数量仍立即按服务端快照更新。
  reservedDetailHeight.value = itemDetail.value?.getBoundingClientRect().height ?? 0;
  const before = store.lastAction;
  await store.act(action);
  const receipt = store.lastAction;
  if (receipt && receipt !== before) messages.value[name] = [...actionReceiptLines(receipt), ...(receipt.error ? [receipt.error] : [])];
}
</script>
<template>
  <section class="inventory-panel" :class="{ 'has-selection': store.selectedItem }" aria-label="随身背包">
    <header class="section-heading"><h2>随身背包</h2><span class="inventory-stones">{{ store.player?.stones }} 灵石</span></header>
    <section class="inventory-equipped" aria-label="已装备"><h3>已装备</h3><div class="inventory-equipped-slots"><button v-for="s in store.slots.filter(s=>['weapon','armor'].includes(s.slot)||s.item)" :key="s.slot" :disabled="!s.item" @click="s.item && choose(s.item)"><ItemArt v-if="s.item" :name="s.item"/><span>{{s.slotName}} · {{s.item ?? '尚未装备'}}</span></button></div></section>
    <div v-if="!items.length" class="inventory-empty"><img src="/art/v2/empty-pack.webp" alt="" /><p>背包是空的。</p></div>
    <div class="inventory-layout">
      <div ref="itemList" class="inventory-catalog">
        <section v-if="custodyItems.length" class="custody-items" aria-label="委托代管物"><h3>委托代管物</h3><button v-for="item in custodyItems" :key="item.key ?? item.name" class="inventory-item" :data-item="item.key ?? item.name" @click="choose(item.key ?? item.name)"><ItemArt :name="item.name" /><span><b>{{ item.name }} ×{{ item.n }}</b><small>{{ item.custodyText }}</small></span></button></section>
        <nav v-if="items.length" class="inventory-filters" aria-label="物品类别"><button v-for="kind in categories" :key="kind" :aria-pressed="category === kind" @click="category = kind">{{ kind }}</button></nav>
        <div class="inventory-list"><button v-for="item in visibleItems" :key="item.key ?? item.name" class="inventory-item" :data-item="item.key ?? item.name" :aria-pressed="store.selectedItem === (item.key ?? item.name)" @click="choose(item.key ?? item.name)"><ItemArt :name="item.name" :category="item.category" /><span class="inventory-item-copy"><b>{{ item.name }}</b><small>{{ item.category }}{{ item.equipped ? ' · 已装备' : item.comparison ? ' · 未装备' : '' }}</small></span><span class="item-count">×{{ item.n }}</span></button></div>
      </div>
      <section ref="itemDetail" class="item-detail interaction-surface" :style="{ minHeight: reservedDetailHeight ? reservedDetailHeight + 'px' : undefined }" aria-label="物品详情" tabindex="-1" @keydown.esc.stop="back">
        <button v-if="store.selectedItem" class="text-button inventory-back" @click="back">‹ 返回物品列表</button>
        <template v-if="selected">
          <div class="item-detail-heading"><figure><ItemArt :name="selected.name" :category="selected.category" /></figure><div><span class="item-category">{{ selected.category }}</span><h3>{{ selected.name }}</h3><p>持有数量 <b>{{ selected.n }}</b></p><p v-if="selected.comparison" class="equipped-mark">{{selected.equipped ? '已装备' : '未装备'}}</p></div></div>
          <p v-if="selected.custodyText" class="quiet">{{ selected.custodyText }}</p><div class="item-description"><h4>物品说明</h4><p>{{ selected.desc }}</p></div><p v-if="store.travelling" class="quiet">正在赶路，停下后可使用或整理装备。</p>
          <section v-if="selected.comparison" class="item-comparison" aria-label="与当前装备对比"><h4>与当前装备对比 · {{selected.comparison.slotName}}</h4><div class="comparison-names"><span>当前：{{selected.comparison.current ?? '尚未装备'}}</span><span aria-hidden="true">→</span><span>{{selected.equipped?'已装备':'替换为'}}：{{selected.comparison.candidate}}</span></div><table><thead><tr><th>属性</th><th>当前</th><th>装备后</th><th>变化</th></tr></thead><tbody><tr v-for="stat in selected.comparison.stats" :key="stat.label"><th>{{stat.label}}</th><td>{{stat.before}}</td><td>{{stat.after}}</td><td :class="stat.delta>0?'positive':stat.delta<0?'negative':''">{{stat.delta>0?'+':''}}{{stat.delta}}</td></tr></tbody></table><p v-if="!selected.equipped && selected.comparison.current" class="quiet">替换后，{{selected.comparison.current}}仍在背包。</p></section><section v-else-if="comparedSlot" class="item-comparison"><h4>当前{{comparedSlot.slotName}}</h4><p>{{comparedSlot.item ?? '尚未装备'}}；属性比较暂未取得。</p></section>
          <p v-if="selected.actions.some(a => a.action.type === 'learn') && store.snapshot?.training?.quiet.allowed === false" class="quiet">{{ store.snapshot.training.quiet.reason }} <button class="text-button" @click="store.cultivationPane = 'arts'">查看静修场所 ›</button></p>
          <div class="object-menu item-actions"><button v-for="a in normalActions" :key="a.action.type" class="primary-action" :disabled="a.disabled || store.busy || store.travelling || ((equipmentClick.locked.value || configurationLocked) && ['equip', 'unequip'].includes(a.action.type)) || (a.action.type === 'learn' && store.snapshot?.training?.quiet.allowed === false)" @click="run(a.action)">{{ a.label }}</button></div>
          <!-- UX-24 / UX-19：丢弃弱化并就地二次确认；取消不发任何动作，确认才发原 drop 意图 -->
          <div v-if="dropAction" class="item-drop">
            <button v-if="!confirmingDrop" class="text-button danger-action" data-drop-start :disabled="dropAction.disabled || store.busy || store.travelling" @click="startDrop">{{ dropAction.label }}…</button>
            <div v-else ref="dropConfirmBox" class="drop-confirm" role="group" aria-label="确认丢弃">
              <p>丢弃一件「{{ selected.name }}」？扔了就没了，不退灵石。</p>
              <button class="danger-action" data-drop-confirm :disabled="store.busy || store.travelling" @click="confirmDrop">确认丢弃</button>
              <button class="text-button" data-drop-cancel @click="confirmingDrop = false">取消</button>
            </div>
          </div>
          <template v-if="selected.category === '功法书'"><p v-if="!selected.actions.length" class="quiet">当前没有可用的参悟动作；可在功法页查看已习得与待参悟功法。</p><button class="text-button" @click="store.cultivationPane = 'arts'">查看功法 ›</button></template>
          <p v-else-if="!selected.actions.length" class="quiet">可以查看；可出售的物品请在对应商人的买卖里交易。</p>
        </template>
        <div v-else-if="store.selectedItem" class="item-empty"><ItemArt category="材料与杂物" /><p>{{ lastSelectedName || '这件物品' }}已经用尽或不在背包中。</p><p class="quiet">返回物品列表，查看其余随身之物。</p></div>
        <div v-else class="item-empty"><img class="empty-pack-art" src="/art/v2/empty-pack.webp" alt="" /><h3>收纳天地之物</h3><p class="quiet">选一件随身之物，查看说明与可用动作。</p></div>
        <div v-if="messages[store.selectedItem]?.length" class="inline-result" role="status"><p v-for="(line, i) in messages[store.selectedItem]" :key="i" style="white-space: pre-line">{{ line }}</p></div>
      </section>
    </div>
  </section>
</template>
