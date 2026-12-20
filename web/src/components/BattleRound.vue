<script setup lang="ts">
import {computed,ref,watch} from 'vue';
import type {BattleOptionView} from '../api/types.ts';
import {useGameStore} from '../stores/game.ts';
import {sceneArt} from '../world-presentation.ts';
import {enemyNamesArt} from '../visual-assets.ts';
import {battleIllustrations} from '../scene-art.ts';
import {battleGroups,battleOptionMeta,statusLine} from '../battle-presentation.ts';
import {useBattleReview} from '../battle-review.ts';
import ItemArt from './ItemArt.vue';
import SceneSheet from './SceneSheet.vue';
import SceneGlyph from './SceneGlyph.vue';
const emit=defineEmits<{continue:[]}>();
const store=useGameStore(),review=useBattleReview();
const battle=computed(()=>store.snapshot?.battle??null);
const foeImage=computed(()=>battle.value ? battleIllustrations[battle.value.foe.name] ?? enemyNamesArt[battle.value.foe.name] : undefined);
const failedFoeImage=ref<string>();
watch(foeImage,()=>{failedFoeImage.value=undefined;});
function foeImageFailed(event:Event){if((event.target as HTMLImageElement).getAttribute('src')===foeImage.value)failedFoeImage.value=foeImage.value;}
const sending=ref(false),sheet=ref<'commands'|'report'|null>(null);
const blocked=computed(()=>sending.value||store.busy||!!review.pending.value||review.checking.value);
const resource=computed(()=>store.player?.mpName??'灵力');
const commands=computed(()=>battleGroups(battle.value?.options??[]));
const mainOptions=computed(()=>['attack','defend','flee'].map(key=>battle.value?.options.find(o=>o.key===key)).filter((o):o is BattleOptionView=>!!o));
const currentReceipt=computed(()=>store.lastAction?.body.type==='battle_cmd' && (!battle.value||store.lastAction.body.battleId===battle.value.id)?store.lastAction:null);
// Some legacy rule refusals are successful HTTP replies carrying a public sys event.
// Show that fact verbatim rather than treating transport success as an accepted command.
const actionNotes=computed(()=>currentReceipt.value?.events.filter(e=>e.audience!=='scene'&&['sys','bad'].includes(e.t))??[]);
const cachedHistory=ref<{turn:number;lines:{t:string;text:string}[]}[]>([]);
watch(()=>battle.value?.id,(id,old)=>{if(id&&id!==old)cachedHistory.value=[];});
watch(()=>battle.value?.roundHistory,history=>{if(history)cachedHistory.value=history;},{immediate:true});
watch(()=>battle.value?.id,()=>{sheet.value=null;});
const lastRound=computed(()=>battle.value?.roundHistory?.at(-1)?.lines ?? currentReceipt.value?.events.filter(e=>e.audience!=='scene'&&e.text)??[]);
// ★ D-COMBAT-DEPTH-01：摘要保留这一回合的全部过程句，按发生顺序——落空、被制住、守住、护盾吃住这些「为什么」
// 都是 combat_hit / good 类，之前只留伤害行会把它们藏起来；只去掉「—— 第 N 回合」头与开场白，最多 8 句。
const summary=computed(()=>lastRound.value.filter(e=>e.t!=='combat'&&e.t!=='combat_start').slice(-8));
const report=computed(()=>[...cachedHistory.value.flatMap(h=>h.lines),...(!battle.value?currentReceipt.value?.events.filter(e=>e.audience!=='scene'&&e.text)??[]:[])]);
function meta(o:BattleOptionView){return battleOptionMeta(o,resource.value);}
async function choose(o:BattleOptionView){
 const b=battle.value;if(!b||!o.ok||blocked.value)return;
 sending.value=true;sheet.value=null;
 const key=review.begin({battleId:b.id,turn:b.turn,name:o.name});
 try{
  await store.act({type:'battle_cmd',name:o.action.name,...(o.action.id?{id:o.action.id}:{}),battleId:b.id,turn:b.turn});
  const result=store.lastAction;
  if(result?.body.battleId===b.id&&result.body.turn===b.turn&&!result.uncertain)review.settle(key);
 }finally{sending.value=false;}
}
</script>
<template>
 <section v-if="battle || lastRound.length" class="battle-round scene-combat" aria-label="交手">
  <template v-if="battle">
   <div class="combat-main">
    <p class="combat-desktop-place">{{ store.snapshot?.here.name }} <span>战斗中 · 第 {{ battle.turn }} 回合</span></p>
    <div class="combat-landscape world-lit-background" :class="{'has-scene-illustration':!!battleIllustrations[battle.foe.name]&&foeImage!==failedFoeImage}" :style="{backgroundImage:'url('+sceneArt(store.snapshot?.here.loc)+')'}"><img v-if="foeImage && foeImage!==failedFoeImage" :src="foeImage" @error="foeImageFailed" :alt="battle.foe.name" loading="eager"/><span v-else>{{ battle.foe.name }}</span></div>
    <section class="combat-paper combat-state" aria-label="战斗状态"><h2><SceneGlyph kind="scene"/>战斗状态</h2>
     <div class="battle-sides">
      <div class="battle-side me"><h3>我方</h3><p>气血 <b>{{ battle.me.hp }} / {{ battle.me.hpMax }}</b></p><meter :value="battle.me.hp" :max="battle.me.hpMax" min="0" aria-label="我方气血"/><p>{{ resource }} <b>{{ battle.me.mp }} / {{ battle.me.mpMax }}</b></p><meter class="mp" :value="battle.me.mp" :max="battle.me.mpMax || 1" min="0" :aria-label="resource"/><p v-if="battle.me.shield" class="combat-status">护盾 {{ battle.me.shield }}</p><p v-if="battle.me.statuses.length" class="combat-status">{{ statusLine(battle.me.statusTurns,battle.me.statuses) }}</p></div>
      <div class="battle-side foe"><h3>{{ battle.foe.name }}</h3><p>气血 <b>约 {{ battle.foe.hpPct }}%</b></p><meter :value="battle.foe.hpPct" max="100" min="0" :aria-label="battle.foe.name+'气血约'+battle.foe.hpPct+'%'"/><p class="combat-status">{{ battle.foe.condition }}</p><p v-if="battle.foe.elementText" class="combat-status">{{ battle.foe.elementText }}</p><p v-if="battle.foe.shield" class="combat-status">护盾 {{ battle.foe.shield }}</p><p v-if="battle.foe.statuses.length" class="combat-status">{{ statusLine(battle.foe.statusTurns,battle.foe.statuses) }}</p></div>
     </div>
     <div v-if="battle.foe.intent" class="battle-intent" role="status"><h3>对手动向</h3><p>{{ battle.foe.intent.text }}</p><small v-if="battle.foe.intent.hint">{{ battle.foe.intent.hint }}</small></div>
     <p v-if="battle.tip" class="combat-status combat-tip" role="note"><small>{{ battle.tip }}</small></p>
    </section>
    <section class="combat-paper battle-decision" :aria-busy="sending||store.busy"><h2><SceneGlyph kind="sign"/>本回合行动</h2>
     <p v-if="sending||store.busy" class="combat-action-state" role="status">正在出招，请稍候…</p>
     <p v-else-if="review.pending.value" class="combat-action-state" role="status">本次行动结果待核对，暂不能继续出招。</p>
     <p v-else-if="currentReceipt?.error && !currentReceipt.uncertain" class="combat-action-error" role="alert">{{ currentReceipt.error }}</p>
     <p v-for="(note,i) in actionNotes" :key="i" class="combat-action-feedback" :class="note.t" role="status">{{ note.text }}</p>
     <div class="combat-primary-grid">
      <template v-for="o in mainOptions" :key="o.key"><button :class="'combat-'+o.key" :data-battle-cmd="o.key" :disabled="!o.ok||blocked" @click="choose(o)"><b>{{ o.key==='attack'?'普通攻击':o.name }}</b><small v-if="meta(o)">{{ meta(o) }}</small></button></template>
      <button class="combat-more" aria-label="招式与物品 ›" :disabled="blocked" @click="sheet='commands'"><b>招式与物品 ›</b><small>{{ commands.map(g=>g.title).join(' · ') || '暂无其他指令' }}</small></button>
     </div>
    </section>
   </div>
  </template>
  <aside class="combat-context">
   <section class="combat-paper battle-last-round" :class="{ended:!battle}"><header><h2><SceneGlyph kind="journal"/>{{ battle?'最近回合':'战罢回看' }}</h2><button class="combat-text" @click="sheet='report'">完整战报 ›</button></header><p v-if="!lastRound.length">尚无当前战斗的回合记录。</p><p v-for="(e,i) in summary" :key="i" :class="e.t">{{ e.text }}</p><button v-if="!battle" @click="emit('continue')">返回场景</button></section>
   <details v-if="battle" class="combat-paper combat-equipment"><summary><span>装备与补给</span><span>展开⌄</span></summary><div v-for="s in store.slots" :key="s.slot" class="combat-slot"><ItemArt v-if="s.item" :name="s.item"/><span><b>{{ s.slotName }}</b><small>{{ s.item??'未装备' }}</small></span></div><p>交手中不能更换装备。可用补给通过战斗指令提交，按原规则消耗回合。</p><button :disabled="blocked" @click="sheet='commands'">查看可用招式与补给</button><p class="combat-auto-hint">{{ battle.autoHint }}</p></details>
  </aside>
  <SceneSheet class="combat-sheet" :open="sheet==='commands' && !!battle" title="招式与物品" @close="sheet=null"><p>选择指令才会行动；可用状态和消耗以当前战况为准。</p><section v-for="g in commands" :key="g.title"><h3>{{ g.title }}</h3><button v-for="o in g.items" :key="o.key" :data-battle-cmd="o.key" :disabled="!o.ok||blocked" @click="choose(o)"><b>{{ o.name }}</b><small>{{ meta(o) || (o.key==='auto'?'按已有规则自动打完此战':'当前可用') }}</small></button></section></SceneSheet>
  <SceneSheet class="combat-sheet combat-report" :open="sheet==='report'" title="完整战报" @close="sheet=null"><p v-if="!report.length">当前没有可读取的完整记录；旧会话可能没有保存此前回合。</p><p v-for="(e,i) in report" :key="i" :class="e.t">{{ e.text }}</p></SceneSheet>
 </section>
</template>
