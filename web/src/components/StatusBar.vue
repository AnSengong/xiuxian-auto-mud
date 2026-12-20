<script setup lang="ts">
/**
 * 常驻状态栏（T-161）：气血 / 内力 / 修为 / 灵石，点它进「修行」页看详情。
 *
 * 为什么要有：此前要知道"该不该歇息"得先切到「角色」页 —— 而野外一轮里最常要做的判断就是这个。
 * 铁律 6：这里只**显示**服务端下发的原值与 store 里已有的百分比 getter，不新增任何运算。
 */
import { useGameStore } from '../stores/game.ts';
const store = useGameStore();
</script>

<template>
  <button v-if="store.player" class="status-bar" type="button" aria-label="状态：点开查看修行" @click="store.tab = 'm3'">
    <span class="st st-hp" title="气血"><i :style="{ width: store.hpPercent + '%' }"></i><b>气血 {{ store.player.hp }}/{{ store.player.hpMax }}</b></span>
    <span class="st st-mp" :title="store.player.mpName ?? '内力'"><i :style="{ width: store.mpPercent + '%' }"></i><b>{{ store.player.mpName ?? '内力' }} {{ store.player.mp }}/{{ store.player.mpMax }}</b></span>
    <!-- ★ T-174a：精力（服务端结算好的原值；旧服务端没有这个键 ⇒ 不显示） -->
    <span v-if="store.snapshot?.stamina" class="st st-sp" title="精力（每分钟回 2 点；歇息也能缓一口）"><i :style="{ width: store.staminaPercent + '%' }"></i><b>精力 {{ store.snapshot.stamina.cur }}/{{ store.snapshot.stamina.max }}</b></span>
    <span class="st st-cult" title="修为"><i :style="{ width: store.cultPercent + '%' }"></i><b>修为 {{ store.cultPercent }}%</b></span>
    <span class="st-stones" title="灵石">灵石 <b>{{ store.player.stones }}</b></span>
  </button>
</template>
