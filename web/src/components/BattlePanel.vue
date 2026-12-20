<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import type { QuickAction } from '../api/types.ts';
import { useGameStore } from '../stores/game.ts';
import { sceneArt } from '../world-presentation.ts';
import ActionButton from './ActionButton.vue';
import ActionReceipt from './ActionReceipt.vue';
import FieldGear from './FieldGear.vue';
import GuidanceGo from './GuidanceGo.vue';
import BattleRound from './BattleRound.vue';
import { useFocusActions } from '../focus-actions.ts';
const props = defineProps<{ choice: QuickAction }>();
const emit = defineEmits<{ close: []; quick: [q: QuickAction]; continue: [] }>();
const store = useGameStore();
const focus = useFocusActions();
const panel = ref<HTMLElement | null>(null);
const result = ref<typeof store.lastAction>(null);
const pending = ref(false);
const initialGoal = { line: store.focusGuidance?.line, stage: store.focusGuidance?.stage };
const nextGoal = computed(() => {
  const g = store.focusGuidance;
  return result.value && g && (g.line !== initialGoal.line || g.stage !== initialGoal.stage) ? g : null;
});
const nextDestination = computed(() => nextGoal.value?.target?.go ?? nextGoal.value?.go);
const nextActions = computed(() => nextDestination.value && nextDestination.value !== store.player?.loc ? []
  : store.quick.filter(q => nextGoal.value?.target?.quickKeys?.includes(q.key) && q.key !== props.choice.key && !focus.actions.value.some(a => a.key === q.key)));
const repeatLabel = computed(() => props.choice.action.type === 'hunt' ? '再次狩猎（随机遇敌）' : '再战 · ' + props.choice.action.name);
const stillAvailable = computed(() => store.quick.some(q => q.key === props.choice.key) && !store.travelling);
const records = computed(() => result.value?.events.filter(e => ['combat_hit', 'damage'].includes(e.t)) ?? []);
const summary = computed(() => result.value?.events.filter(e => !['combat_hit', 'damage', 'combat_start'].includes(e.t) && e.audience === 'self') ?? []);
const rest = computed(() => store.quick.find(q => q.key === 'rest'));
const supplies = computed(() => store.quick.filter(q => q.action.type === 'use' && q.usePurpose === 'recovery'));
const otherSupplies = computed(() => store.quick.filter(q => q.action.type === 'use' && q.usePurpose !== 'recovery'));
const battleScene = ref({ name: store.snapshot?.here.name ?? '', art: sceneArt(store.snapshot?.here.loc) });
/* ★ C2-95：逐回合进行中 ⇒ 嵌入回合面板；打完（最后一招结算）⇒ 把那次结算当作本次结果，回到原来的战后视图 */
const inRound = computed(() => !!store.snapshot?.battle);
const resolved = computed(() => !!result.value && !inRound.value && !pending.value);
watch(() => store.lastAction, (a) => {
  if (a && a.body.type === 'battle_cmd' && !store.snapshot?.battle) { result.value = a; void showResultAt('.battle-result'); }
});
const manual = computed(() => store.snapshot?.battlePrep?.mode === 'manual');
async function showResultAt(selector: string): Promise<void> {
  await nextTick();
  if (store.tab === 'main') panel.value?.querySelector(selector)?.scrollIntoView({ block: 'start', behavior: 'instant' });
}
async function recover(q: QuickAction): Promise<void> {
  if (store.busy || store.travelling) return;
  await store.runQuick(q);
  await showResultAt('.battle-current-state');
}
async function fight(): Promise<void> {
  if (store.busy || pending.value || !stillAvailable.value) return;
  battleScene.value = { name: store.snapshot?.here.name ?? '', art: sceneArt(store.snapshot?.here.loc) };
  result.value = null; pending.value = true;
  try { await store.runQuick(props.choice); result.value = store.lastAction; } finally { pending.value = false; }
  await showResultAt('.battle-result');
}
</script>
<template>
  <section ref="panel" class="interaction-surface battle-panel" :class="{ 'battle-resolved': resolved, 'battle-pending': pending }" aria-label="战斗">
    <header class="object-heading"><div><small>{{ pending ? '请求处理中' : inRound ? '交手中' : resolved ? '战后' : '战前' }}</small><h2>{{ choice.label }}</h2></div><button class="return-action" :disabled="pending || inRound" @click="emit('close')">‹ 返回行事</button></header>
    <div class="battle-scene world-lit-background" :style="{ backgroundImage: 'linear-gradient(90deg, #f4efe2f2 0%, #f4efe2d9 42%, #f4efe21a), url(' + battleScene.art + ')' }"><span>{{ battleScene.name }}</span><h3>{{ inRound ? '交手进行中' : pending ? '静候此战' : resolved ? '战罢回看' : '临阵之前' }}</h3><p>{{ pending ? '正在结算本次行动' : inRound ? '看清对手的动静，再选一招。' : resolved ? '胜负与得失，皆在此间。' : '看清自身，再作决断。' }}</p></div>
    <BattleRound v-if="inRound" />
    <template v-else-if="pending"><p class="inline-result" role="status">正在结算，请稍候…</p><p class="quiet">结果回来后显示本次行动与回合记录。</p></template>
    <template v-else-if="result">
      <div class="battle-result" role="status"><small>本次行动回执</small><h3>战罢回看</h3><p v-if="result.error" class="bad">{{ result.error }}</p><p v-for="(e, i) in summary" :key="i" :class="e.t">{{ e.text }}</p><b class="battle-final-hp">战后气血 {{ result.hp }} / {{ result.hpMax }}</b></div>
      <details v-if="records.length" class="battle-records"><summary>展开回合记录 · {{ records.length }} 条</summary><p v-for="(e, i) in records" :key="i">{{ e.text }}</p></details>
      <section v-if="nextGoal" class="battle-next-task" aria-label="战后下一任务">
        <h3>下一步 · {{ nextGoal.stageTitle }}</h3><p>{{ nextGoal.hint }}</p>
        <div class="task-actions"><ActionButton v-for="q in nextActions" :key="q.key" :data-next-key="q.key" class="primary-action" :action-type="q.action.type" :label="q.label" :hint="q.hint" :disabled="store.busy || store.travelling" @run="emit('quick', q)" /><GuidanceGo :go="nextDestination" /><button v-if="!nextActions.length" :disabled="store.busy" @click="emit('continue')">查看并继续当前线索</button></div>
      </section>
      <div class="battle-current-state" aria-label="当前战斗准备状态"><b>当前状态</b><span>气血 {{ store.player?.hp }} / {{ store.player?.hpMax }}</span><span>{{ store.player?.mpName ?? '内力' }} {{ store.player?.mp }} / {{ store.player?.mpMax }}</span><span v-if="store.snapshot?.stamina">精力 {{ store.snapshot.stamina.cur }} / {{ store.snapshot.stamina.max }}</span></div>
      <div class="object-menu"><ActionButton v-if="rest" action-type="rest" label="歇息" :disabled="store.busy || store.travelling" @run="recover(rest)" /><ActionButton data-repeat-battle :action-type="choice.action.type" :label="repeatLabel" :disabled="store.busy || !stillAvailable" @run="fight" /></div>
      <div class="battle-supplies"><ActionButton v-for="q in supplies" :key="q.key" :data-supply="q.key" action-type="use" :label="q.label" :hint="q.hint" :disabled="store.busy || store.travelling" @run="recover(q)" /></div>
      <details v-if="otherSupplies.length" class="battle-other-supplies"><summary>其他丹药与用品 · {{ otherSupplies.length }}</summary><div class="battle-supplies"><ActionButton v-for="q in otherSupplies" :key="q.key" :data-supply="q.key" action-type="use" :label="q.label" :hint="q.hint" :disabled="store.busy || store.travelling" @run="recover(q)" /></div></details>
      <ActionReceipt :types="['rest', 'use']" :next="false" />
      <FieldGear />
    </template>
    <template v-else>
      <p class="battle-risk">{{ choice.hint }}</p><p v-if="choice.action.type === 'hunt'">狩猎会随机遇敌，无法指定这次遇见谁。</p>
      <div class="battle-player-state"><h3>{{ store.player?.name }}<small>{{ store.player?.realmName }}</small></h3><div><span>气血 <b>{{ store.player?.hp }} / {{ store.player?.hpMax }}</b></span><span>{{ store.player?.mpName ?? '内力' }} <b>{{ store.player?.mp }} / {{ store.player?.mpMax }}</b></span></div><p class="quiet">{{ store.slots.map(s => s.slotName + '：' + (s.item ?? '空')).join(' · ') }}</p></div>
      <p>{{ manual ? '出手后逐回合出招：看清对手的动静，再选一招，也可以交给自动。请先看清本场限制，再确认出手。' : '出手后将自动完成本次战斗。请先看清本场限制，再确认出手。' }}</p>
      <p v-if="store.snapshot?.battlePrep" class="quiet" data-current-mode>交手方式：{{ store.snapshot.battlePrep.modeLabel }} <button class="text-button" data-inline-mode :disabled="store.busy || store.travelling" @click="store.act({ type: store.snapshot.battlePrep.modeAction.type, name: store.snapshot.battlePrep.modeAction.name })">{{ store.snapshot.battlePrep.modeAction.label }}</button> <button class="text-button" @click="store.openBattlePrep()">查看招式与完整准备 ›</button></p>
      <ActionReceipt :types="['battle_mode', 'battle_carry']" :next="false" />
      <FieldGear before-battle />
      <ActionButton class="primary-action battle-confirm" :action-type="choice.action.type" :label="choice.action.type === 'hunt' ? '开始狩猎' : '确认出手'" :disabled="store.busy || !stillAvailable" @run="fight" />
      <p v-if="!stillAvailable" class="quiet">当前地点或行程已变化，请返回行事查看。</p>
    </template>
  </section>
</template>
