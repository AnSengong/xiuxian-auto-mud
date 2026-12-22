<script setup lang="ts">
import { useGameStore } from '../stores/game.ts';
import { hourRange } from '../world-time.ts';
const store = useGameStore();
</script>
<template>
  <div v-if="store.snapshot" class="world-clock" aria-label="世界时辰">
    <b>{{ store.snapshot.world.clock }}</b><span>世界24小时 · {{ hourRange(store.snapshot.world.hour) }}</span>
  </div>
</template>
