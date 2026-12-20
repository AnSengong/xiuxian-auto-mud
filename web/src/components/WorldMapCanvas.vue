<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { useGameStore } from '../stores/game.ts';
import { featuredPlaces, placeState } from '../world-presentation.ts';
const props = withDefaults(defineProps<{ interactive?: boolean; selectedId?: string }>(), { interactive: true, selectedId: '' });
const emit = defineEmits<{ select: [id: string] }>();
const store = useGameStore();
const canvas = ref<HTMLElement | null>(null);
const coordinates = [...featuredPlaces,
  { id: 'qingyun_men', x: 50, y: 7 }, { id: 'qingyun_yantai', x: 87, y: 25 },
  { id: 'qingyun_shilian', x: 91, y: 45 }, { id: 'qingyun_dian', x: 91, y: 8 },
  { id: 'dongyi', x: 61, y: 93 }, { id: 'qinghedu', x: 79, y: 87 },
  { id: 'hewan', x: 92, y: 73 }, { id: 'wangyunpo', x: 38, y: 16 }
];
const places = computed(() => coordinates.flatMap(place => {
  if (!props.interactive && !featuredPlaces.some(p => p.id === place.id)) return [];
  const node = store.snapshot?.map.find(n => n.id === place.id);
  return node ? [{ ...place, ...node }] : [];
}));
const routePoints = computed(() => (store.snapshot?.journey?.path ?? []).flatMap(id => {
  const point = coordinates.find(p => p.id === id);
  return point ? [point] : [];
}));
const routeLine = computed(() => routePoints.value.map(p => `${p.x},${p.y}`).join(' '));
async function centerTraveler(): Promise<void> {
  if (!props.interactive) return;
  await nextTick();
  const element = canvas.value;
  const viewport = element?.parentElement;
  const point = coordinates.find(p => p.id === store.snapshot?.here.loc);
  if (!element || !viewport || !point) return;
  viewport.scrollLeft = element.clientWidth * point.x / 100 - viewport.clientWidth / 2;
  viewport.scrollTop = element.clientHeight * point.y / 100 - viewport.clientHeight / 2;
}
onMounted(() => { void centerTraveler(); });
watch(() => store.snapshot?.journey?.path?.[0], loc => { if (loc) void centerTraveler(); });
defineExpose({ centerTraveler });
</script>

<template>
  <div ref="canvas" class="atlas-canvas" :class="{ 'map-thumbnail': !props.interactive }">
    <span v-if="props.interactive" class="map-compass" aria-hidden="true"><b>北</b><i>✧</i><span>西　东</span><b>南</b></span>
    <svg v-if="props.interactive && routePoints.length > 1" class="map-route" viewBox="0 0 100 100" preserveAspectRatio="none" aria-label="正在赶路的路线">
      <polyline :points="routeLine" fill="none" class="route-dashes" />
      <circle :cx="routePoints[0]!.x" :cy="routePoints[0]!.y" r="1.4" class="route-traveler" />
    </svg>
    <component :is="props.interactive ? 'button' : 'span'" v-for="node in places" :key="node.id"
      class="atlas-pin" :data-place-id="node.id"
      :class="{ here: node.here, near: node.near && !node.here, selected: selectedId === node.id, unseen: !node.visited && !node.near && !node.here }"
      :style="{ left: node.x + '%', top: node.y + '%' }" :aria-pressed="props.interactive ? selectedId === node.id : undefined"
      :aria-label="node.name + '，' + placeState(node)" @click="props.interactive && emit('select', node.id)">
      <span class="pin-dot" aria-hidden="true"></span><b>{{ node.name }}</b><small>{{ placeState(node) }}</small>
    </component>
  </div>
</template>
