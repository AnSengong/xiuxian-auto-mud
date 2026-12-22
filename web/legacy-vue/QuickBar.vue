<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { useGameStore } from '../stores/game.ts';
import type { QuickAction } from '../api/types.ts';
import ActionButton from './ActionButton.vue';
import ActionReceipt from './ActionReceipt.vue';
import FieldGear from './FieldGear.vue';
import GuidanceGo from './GuidanceGo.vue';
import { readScroll, revealActionReceipt } from '../feedback-scroll.ts';
import { useFocusActions } from '../focus-actions.ts';
const store = useGameStore();
const focus = useFocusActions();
const trainingPlaces = computed(() => [...new Map([...(store.snapshot?.training?.quiet.places ?? []), ...(store.snapshot?.training?.martial.places ?? [])].map(p => [p.loc, p])).values()]);
const emit = defineEmits<{ run: [q: QuickAction] }>();
const more = ref(false);
const section = ref<HTMLElement | null>(null);
let actionScroll: number | null = null;
let actionType = '';
function run(q: QuickAction): void {
  actionScroll = readScroll(); actionType = q.action.type;
  emit('run', q);
}
watch(() => store.pendingAction, async (pending, previous) => {
  if (pending) {
    if (pending.type !== actionType) actionScroll = null;
    return;
  }
  const startedAt = actionScroll; actionScroll = null;
  if (!previous || startedAt === null || store.tab !== 'main') return;
  await nextTick();
  revealActionReceipt(section.value, startedAt);
});
const available = computed(() => store.quick.filter(q => (!store.travelling || q.action.type === 'look') && !focus.actions.value.some(a => a.key === q.key)));
// 只改变摆放顺序，资格、提示与动作原样取服务端。
const primary = computed(() => available.value.filter(q => q.tone === 'urge' || ['look', 'explore', 'search', 'rest', 'hunt'].includes(q.key)));
const secondary = computed(() => available.value.filter(q => !primary.value.includes(q)));
const groups = computed(() => [
  { title: '修行与练武', actions: secondary.value.filter(q => !['fight', 'use'].includes(q.action.type)) },
  { title: '选择对手', actions: secondary.value.filter(q => q.action.type === 'fight') },
  { title: '服药与补给', actions: secondary.value.filter(q => q.action.type === 'use') }
].filter(g => g.actions.length));
</script>
<template>
  <section ref="section" class="scene-quick" aria-label="当前可用动作">
    <header class="section-heading"><h2>此刻行事</h2><button class="text-button" @click="store.openInventory()">随身背包 ›</button></header>
    <div class="quick-actions" role="group" aria-label="行事"><ActionButton v-for="q in primary" :key="q.key" :data-key="q.key" :class="['quick', 'tone-' + q.tone]" :action-type="q.action.type" :label="q.label" :hint="q.hint" :disabled="store.busy" @run="run(q)" /></div>
    <ActionReceipt :types="['rest', 'look', 'search', 'explore', 'use', 'cultivate', 'learn', 'meditate']" />
    <details v-if="store.snapshot?.training" class="training-links"><summary>寻找静修 / 练武场所</summary><div class="training-destinations"><GuidanceGo v-for="place in trainingPlaces" :key="place.loc" :go="place.loc" /></div></details>
    <FieldGear />
    <button v-if="secondary.length" class="more-actions-toggle" :aria-expanded="more" @click="more = !more">{{ more ? '收起行事' : '更多行事' }} · {{ secondary.length }}</button>
    <div class="secondary-actions" :class="{ 'actions-expanded': more }"><section v-for="group in groups" :key="group.title" class="action-group"><h3>{{ group.title }}</h3><div class="quick-actions"><ActionButton v-for="q in group.actions" :key="q.key" :data-key="q.key" :class="['quick', 'tone-' + q.tone]" :action-type="q.action.type" :label="q.label" :hint="q.hint" :disabled="store.busy" @run="run(q)" /></div></section></div>
  </section>
</template>
<style scoped>
.secondary-actions { display: none; }
.secondary-actions.actions-expanded { display: block; }
.action-group h3 { margin: 12px 0 8px; color: #355b44; font-size: 16px; }
@media (min-width: 900px) { .secondary-actions { display: block; } .more-actions-toggle { display: none; } }
</style>
