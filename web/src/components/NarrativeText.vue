<script setup lang="ts">
import { computed } from 'vue';
const props = defineProps<{ text: string }>();
const paragraphs = computed(() => props.text.split('\n'));
</script>
<template>
  <span v-if="paragraphs.length === 1">{{ text }}</span>
  <span v-else class="narrative-text"><span v-for="(paragraph, i) in paragraphs" :key="i" class="narrative-paragraph" :style="{ animationDelay: `${Math.min(i, 8) * 120}ms` }">{{ paragraph }}</span></span>
</template>
<style scoped>
.narrative-paragraph { display: block; margin-top: .45em; animation: narrative-reveal .5s both; }
.narrative-paragraph:first-child { margin-top: 0; }
@keyframes narrative-reveal { from { opacity: 0; } to { opacity: 1; } }
@media (prefers-reduced-motion: reduce) { .narrative-paragraph { animation: none; } }
</style>
