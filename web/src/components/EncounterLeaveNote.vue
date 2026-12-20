<script setup lang="ts">
/**
 * UX-06：有待选奇遇时，在会让人「动身」的几个入口旁提醒一句，并给一个直达奇遇卡的入口。
 * 线上复测发现：奇遇卡在页面靠下（窄屏约 1500px），提醒只说「有一件事待你拿主意」却没说在哪。
 * 纯展示：只读快照里有没有 `encounter`；结算仍完全由服务端按原规则处理（没拿主意 ⇒ 按被动选项了结）。
 */
import { computed, nextTick } from 'vue';
import { useGameStore } from '../stores/game.ts';
const store = useGameStore();
const pending = computed(() => !!store.snapshot?.encounter);
async function goto(): Promise<void> {
  await nextTick();
  const card = document.querySelector<HTMLElement>('[data-testid="encounter-card"]');
  if (!card) return;
  card.scrollIntoView({ block: 'center', behavior: 'instant' });
  card.focus({ preventScroll: true });
}
</script>
<template>
  <p v-if="pending" class="quiet tiny encounter-leave-note" data-encounter-leave-note>
    眼下还有一件事待你拿主意；现在动身会当作没拿主意了结。
    <button type="button" class="text-button" data-encounter-goto @click="goto">去处理 ›</button>
  </p>
</template>
