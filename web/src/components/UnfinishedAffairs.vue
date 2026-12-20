<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { useGameStore } from '../stores/game.ts';
import GuidanceGo from './GuidanceGo.vue';
import { sceneArt } from '../world-presentation.ts';
import { readScroll, restoreScroll } from '../feedback-scroll.ts';
const store = useGameStore();
const emit = defineEmits<{ locate: [target: string] }>();
/* 入宗安顿办完之后，第一章的未了之事只是「可选的旧事」：折起来，别压过眼前的宗门线索。 */
const folded = computed(() => !!store.player?.sectView && !store.player.sectView.openingActive);
const affairs = computed(() => store.snapshot?.ch1Affairs ?? []);
const category = ref('全部'), selectedKey = ref(''), detailOpen = ref(false);
const categories = computed(() => ['全部', ...new Set(affairs.value.map(a => a.category))]);
const visible = computed(() => affairs.value.filter(a => category.value === '全部' || a.category === category.value));
const selected = computed(() => visible.value.find(a => a.key === selectedKey.value));
watch(visible, values => { if (!values.some(a => a.key === selectedKey.value)) { selectedKey.value = ''; detailOpen.value = false; } });
const guidance = computed(() => store.guidance.find(g => g.line === selected.value?.line));
const quest = computed(() => store.questView.find(q => q.id === selected.value?.questId));
const destination = computed(() => guidance.value?.target?.go ?? guidance.value?.go);
function affairArt(line?: string): string { const g=store.guidance.find(g=>g.line===line); return sceneArt(g?.target?.go ?? g?.go); }
const detail = ref<HTMLElement | null>(null);
let listScroll = 0, opener: HTMLElement | null = null;
watch(affairs, values => { if (!values.some(a => a.key === selectedKey.value)) { selectedKey.value = ''; detailOpen.value = false; } });
async function choose(key: string, event: Event): Promise<void> {
  listScroll = readScroll(); opener = event.currentTarget as HTMLElement;
  selectedKey.value = key; detailOpen.value = true; await nextTick();
  if (window.matchMedia('(max-width: 760px)').matches) detail.value?.scrollIntoView({ block: 'start', behavior: 'instant' });
  detail.value?.focus({ preventScroll: true });
}
async function back(): Promise<void> { detailOpen.value = false; await nextTick(); restoreScroll(listScroll); opener?.focus({ preventScroll: true }); }
</script>
<template>
  <component :is="folded ? 'details' : 'section'" id="journal-unfinished" tabindex="-1" class="journal-card journal-wide unfinished-affairs" :data-folded="folded || undefined" aria-label="第一章未完事项">
    <summary v-if="folded" class="affairs-summary"><b>山下旧事</b><small>{{ affairs.length ? '还有 ' + affairs.length + ' 件未了，可随时回访' : '没有未了之事' }}</small></summary>
    <h2 v-else>第一章 · 未完事项</h2>
    <p class="quiet">主线、已应下的固定支线和动态委托汇总在此；类别保留，详情仍按原规则查看。</p>
    <p v-if="!affairs.length" class="quiet">当前没有未完成的第一章事项。</p>
    <div class="affairs-workspace" :class="{ 'detail-open': detailOpen }">
      <div class="affairs-catalog"><nav v-if="categories.length > 2" class="affair-filters" aria-label="事项类别"><button v-for="kind in categories" :key="kind" :aria-pressed="category === kind" @click="category = kind">{{ kind }}</button></nav>
        <button v-for="affair in visible" :key="affair.key" class="affair-select" :data-affair-key="affair.key" :aria-pressed="selectedKey === affair.key" @click="choose(affair.key, $event)"><img class="affair-thumbnail" :src="affairArt(affair.line)" alt="" loading="lazy" /><span class="affair-category">{{ affair.category }}</span><b>{{ affair.title }}</b><small v-if="store.trackedLine === affair.line">正在跟踪</small><p>{{ affair.detail }}</p><span aria-hidden="true">›</span></button>
      </div>
      <section v-if="selected" ref="detail" class="affair-detail" tabindex="-1" aria-label="事项详情" @keydown.esc="back">
        <button class="text-button affair-back" @click="back">‹ 返回事项列表</button><header class="affair-detail-heading" :style="{ backgroundImage: 'linear-gradient(90deg, #163c3cbb, #163c3c05), url(' + sceneArt(destination) + ')' }"><span>{{ selected.category }}</span><h2>{{ selected.title }}</h2></header>
        <p>{{ selected.detail }}</p><p v-if="guidance && guidance.hint !== selected.detail">{{ guidance.hint }}</p>
        <div v-for="(objective, i) in quest?.objectives ?? []" :key="i" class="affair-condition"><span>{{ objective.done ? '✓' : '○' }} {{ objective.text }}</span><small>{{ objective.done ? '已了' : '未了' }}</small></div>
        <p v-if="quest">{{ quest.rewardText }}<br />{{ quest.expiresText }}</p>
        <p class="quiet">你在{{ store.snapshot?.here.name }}。办理条件与结果以当前现场为准。</p>
        <div class="affair-actions"><GuidanceGo :go="destination" /><button v-if="selected.line" class="affair-primary" @click="store.followGuidance(selected.line)">跟踪并返回游历</button><button v-if="selected.line && store.trackedLine === selected.line" class="affair-ghost" @click="store.trackGuidance('')">取消指定跟踪</button><button class="affair-ghost" @click="emit('locate', selected.questId ? 'quest:' + selected.questId : 'line:' + selected.line)">查看全部{{ selected.questId ? '委托' : '线索' }}详情</button></div>
        <details v-if="guidance?.purpose"><summary>已知经过</summary><p>{{ guidance.purpose }}</p></details>
      </section>
      <div v-else class="affair-empty"><img src="/art/v2/empty-journal.webp" alt="" /><h3>行旅有记</h3><p>选择一件事项，查看已知线索与下一步。</p></div>
    </div>
  </component>
</template>
<style scoped>
article { padding: 12px 0; border-top: 1px solid #b6a17a55; min-width: 0; } h2 { margin: 0; }
header { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.affair-category { border: 1px solid #b6a17a; border-radius: 5px; padding: 3px 6px; font-size: 12px; }
p { line-height: 1.7; overflow-wrap: anywhere; }
.affairs-summary { display: flex; flex-wrap: wrap; align-items: baseline; gap: 10px; min-height: 44px; cursor: pointer; font-size: 18px; color: #173e35; }
.affairs-summary small { font-size: 14px; color: var(--ink-muted, #526664); }
.affair-actions { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 6px; }
/* 水墨按钮：主按钮用墨绿渐变（与「当前目标」主操作同色），次按钮用宣纸底描边 */
.affair-actions button { min-height: 44px; padding: 8px 18px; white-space: normal; font: inherit; font-size: 16px; letter-spacing: .06em; cursor: pointer; border-radius: var(--ink-control-radius, 9px); }
.affair-primary { color: #f8f1df; border: 1px solid #96ab9580; background: linear-gradient(135deg, #3a6660, #254e4c 65%, #305a52); box-shadow: inset 0 1px 0 #e4eccf1a, 0 2px 5px #143b3512; }
.affair-primary:hover { background: linear-gradient(135deg, #447169, #2b5855 65%, #386359); }
.affair-ghost { color: #294d41; border: 1px solid #b6a17a99; background: #eceee1; }
.affair-ghost:hover { background: #e2e6d4; border-color: #b6a17a; }
.affair-actions button:focus-visible, .affairs-summary:focus-visible { outline: 2px solid #315c53; outline-offset: 2px; }
</style>
<style scoped>
.affair-thumbnail {width:105px;height:86px;object-fit:cover;border-radius:4px;grid-row:1 / span 3;grid-column:1}.affair-empty img {width:240px;max-width:100%;height:200px;object-fit:contain}
.affairs-workspace { display: grid; grid-template-columns: minmax(240px, .8fr) minmax(0, 1.2fr); gap: 24px; }
.affair-filters { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 12px; }
.affair-filters button { min-height: 44px; padding: 6px 12px; border: 1px solid var(--ink-edge); border-radius: 8px; background: var(--paper-2); color: var(--ink); }
.affair-filters [aria-pressed='true'] { background: var(--jade); color: var(--paper-2); }
.affair-select { width: 100%; display: grid; grid-template-columns:105px minmax(0,1fr) auto; align-items:center; gap:5px 12px; text-align: left; padding: 16px; margin-bottom: 10px; border: 1px solid var(--ink-edge); border-radius: 10px; background: var(--paper-2); color: var(--ink); }
.affair-select[aria-pressed='true'] { border: 2px solid var(--jade); background: #edf0e3; padding: 15px; }
.affair-select > :not(.affair-thumbnail) {grid-column:2}.affair-select > span[aria-hidden] {grid-column:3;grid-row:1 / span 3;font-size:24px}.affair-select .affair-category {justify-self:start}.affair-select b { font: 600 21px KaiTi, serif; }.affair-select p { flex-basis: 100%; margin: 0; font-size: 14px; }
.affair-detail { min-width: 0; }.affair-detail-heading { display: block; min-height:260px;padding:22px;display:flex;flex-direction:column;justify-content:flex-end;align-items:flex-start;color:#fff9e9;text-shadow:0 1px 4px #183c36; background-size: cover; background-position: center; border-radius: 10px; }
.affair-detail-heading h2 { margin-top: 8px; font:600 32px KaiTi,serif;color:inherit; }.affair-back { display: none; }
.affair-condition { display: flex; justify-content: space-between; padding: 14px 0; border-bottom: 1px solid var(--ink-edge); gap: 12px; }
.affair-empty { padding: 48px 24px; text-align: center; border: 1px dashed var(--ink-edge); border-radius: 12px; }
.affair-detail details summary { min-height: 44px; padding-block: 12px; }
@media(max-width:760px) { .affair-select {grid-template-columns:86px minmax(0,1fr) auto;padding:10px;gap:6px 10px}.affair-select[aria-pressed=true] {padding:9px}.affair-thumbnail {width:86px;height:100%;min-height:90px}.affair-select b {font-size:20px}.affair-select p {font-size:13px}.affair-detail-heading h2 {font-size:27px} .affairs-workspace { display: block; }.affair-empty, .affair-detail { display: none; }.detail-open .affairs-catalog { display: none; }.detail-open .affair-detail { display: block; }.affair-back { display: block; margin-bottom: 10px; }.affair-detail-heading { min-height:210px;padding:16px; }.affair-actions > * { flex: 1 1 100%; } }
</style>
