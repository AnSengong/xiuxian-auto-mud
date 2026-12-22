<script setup lang="ts">
import { computed } from 'vue';
import { useGameStore } from '../stores/game.ts';
import GuidanceGo from './GuidanceGo.vue';
const props = defineProps<{ history?: boolean }>();
const emit = defineEmits<{ continue: [] }>();
const store = useGameStore();
const receipts = computed(() => props.history ? store.ch1Receipts : store.ch1Receipts.slice(0, 1));
// A response receipt key is the event-backed boundary. Reload has no current action.
const currentKey = computed(() => !props.history && !store.pendingAction && store.lastAction?.ok ? store.lastAction.rewardReceipt?.key : undefined);
const currentNext = (line?: string) => store.guidance.find(g => g.line === line);
/* ★ T-253：「继续下一步」只是切回游历页，不会走路；线索有目的地时在旁边直接给「前往」（路线由服务端算好，前端只摆） */
const goOf = (line?: string) => { const g = currentNext(line); return g && g.line !== 'ch2' ? (g.target?.go ?? g.go) : undefined; };
function next(line?: string): void {
  if (line) store.trackGuidance(line);
  store.tab = 'main'; store.selectedNpc = null; emit('continue');
}
</script>
<template>
  <section v-if="receipts.length" class="reward-receipts" :class="{ 'journal-card journal-wide': history }" aria-label="已结算奖励回执">
    <h3 v-if="history || currentKey">{{ history ? '奖励回执' : '已结算 · 奖励回执' }}</h3>
    <details v-for="receipt in receipts" :key="receipt.key + ':' + (currentKey === receipt.key)" :data-reward-key="receipt.key" :open="currentKey === receipt.key">
      <summary>{{ currentKey === receipt.key ? '本次结果' : '历史回执 · 展开查看' }} · {{ receipt.title }}</summary>
      <header><small>{{ receipt.locName }} · 第 {{ receipt.tick }} 刻</small></header>
      <p class="receipt-settled">已结算 · {{ receipt.title }}</p>
      <!-- UX-11：先给本次所得（与历史回执同一份 summary），完整交代经过紧随其后，原文不删 -->
      <p v-for="(text, i) in receipt.summary" :key="i" class="good" data-reward-summary>{{ text }}</p>
      <p class="quiet tiny">此回执只记录本次办理；后续事项请按当前线索继续。</p>
      <div v-if="currentKey === receipt.key" class="receipt-story"><p v-for="(text, i) in receipt.details" :key="i">{{ text }}</p></div>
      <details v-if="receipt.details.length && currentKey !== receipt.key"><summary>查看交代经过</summary><p v-for="(text, i) in receipt.details" :key="i">{{ text }}</p></details>
      <p v-if="currentNext(receipt.next?.line)" class="quiet">当前可继续 · {{ currentNext(receipt.next?.line)!.title }}：{{ currentNext(receipt.next?.line)!.hint }}</p>
      <div class="receipt-actions"><GuidanceGo v-if="goOf(receipt.next?.line)" :go="goOf(receipt.next?.line)" /><button v-if="currentNext(receipt.next?.line)" type="button" class="receipt-next" @click="next(receipt.next!.line)">查看当前线索 · 继续下一步</button><button type="button" @click="store.openJournal('unfinished')">查看未完事项</button><button type="button" @click="store.closeCh1Receipt(receipt.key)">关闭本条回执</button></div>
    </details>
    <button v-if="!history && receipts.length" class="text-button" @click="store.openJournal('rewards')">查看历史回执 ›</button>
    <p v-if="history" class="quiet tiny">最近10条回执可随时展开；更多经历见「我的行迹」。</p>
  </section>
</template>
<style scoped>
.reward-receipts { border: 1px solid #b6a17a; border-radius: 12px; padding: 14px; background: #faf6e9; margin-top: 12px; min-width: 0; }
.receipt-settled { padding: 16px; border-block: 1px solid var(--ink-edge); color: var(--jade); font: 600 23px/1.5 KaiTi, serif; background:linear-gradient(90deg,#e8eddd,#e8edddaa),url('/art/v2/receipt-scroll.webp') right center/auto 160px no-repeat;min-height:110px;display:flex;align-items:center; }
header { display: flex; flex-wrap: wrap; gap: 8px; justify-content: space-between; } article + article { margin-top: 18px; border-top: 1px solid #b6a17a66; padding-top: 12px; }
p { white-space: pre-line; overflow-wrap: anywhere; line-height: 1.7; margin: 10px 0; } small { color: #526664; } h3 { margin: 0 0 12px; }
.receipt-actions { display: flex; flex-wrap: wrap; gap: 8px; } button { min-height: 44px; white-space: normal; }
.receipt-actions button:not(.guide-go) { padding: 8px 16px; color: #294d41; background: #eceee1; border: 1px solid #b6a17a99; border-radius: var(--ink-control-radius, 9px); font: inherit; font-size: 16px; letter-spacing: .05em; cursor: pointer; }
.receipt-actions button:not(.guide-go):hover { background: #e2e6d4; border-color: #b6a17a; }
.receipt-actions .receipt-next { color: #f8f1df; border: 1px solid #96ab9580; background: linear-gradient(135deg, #3a6660, #254e4c 65%, #305a52); box-shadow: inset 0 1px 0 #e4eccf1a, 0 2px 5px #143b3512; }
.receipt-actions .receipt-next:hover { background: linear-gradient(135deg, #447169, #2b5855 65%, #386359); }
.receipt-actions button:focus-visible { outline: 2px solid #315c53; outline-offset: 2px; } details { margin: 10px 0; } summary { cursor: pointer; padding: 8px 0; }
</style>
