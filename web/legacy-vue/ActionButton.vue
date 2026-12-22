<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { useGameStore } from '../stores/game.ts';
const props = defineProps<{ actionType: string; label: string; hint?: string; disabled?: boolean }>();
const emit = defineEmits<{ run: [] }>();
const store = useGameStore();
const now = ref(Date.now());
let timer: ReturnType<typeof setInterval> | undefined;
onMounted(() => { timer = setInterval(() => { now.value = Date.now(); }, 1000); });
onUnmounted(() => { if (timer) clearInterval(timer); });
const gate = computed(() => store.snapshot?.stamina?.actions?.[props.actionType]);
// 只显示服务端相对剩余时间；归零不自行放行，等下一份权威快照。
const left = computed(() => Math.max(0, (gate.value?.remainingSec ?? 0) - Math.max(0, Math.floor((now.value - store.refreshedAt) / 1000))));
const reason = computed(() => gate.value?.allowed === false
  ? gate.value.remainingSec ? (left.value ? '约 ' + left.value + ' 秒后可再歇' : '正在确认可用时间…') : gate.value.reason
  : '');
const blocked = computed(() => props.disabled || gate.value?.allowed === false);
</script>
<template>
  <button :disabled="blocked" :title="reason || hint" @click="!blocked && emit('run')"><span class="q-text"><b>{{ label }}</b><small>{{ reason || hint }}</small></span></button>
</template>
