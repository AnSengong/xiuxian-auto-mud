<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { useGameStore } from '../stores/game.ts';
const store = useGameStore();
const dialog = ref<HTMLDialogElement | null>(null);
const quest = computed(() => store.taskAcceptance);
const reward = computed(() => quest.value?.choices.find(c => c.id === store.taskAcceptChoice)?.rewardText ?? quest.value?.rewardText);
const notice = computed(() => store.activeQuestNotice);
const noticeQuest = computed(() => store.questView.find(q => q.id === notice.value?.questId));
watch(() => quest.value?.key, async id => {
  await nextTick();
  if (!dialog.value) return;
  if (id && !dialog.value.open) dialog.value.showModal();
  else if (!id && dialog.value.open) dialog.value.close();
}, { immediate: true, flush: 'post' });
async function viewTask(): Promise<void> {
  const id = notice.value?.questId;
  store.tab = 'journal'; store.journalDot = false;
  await nextTick();
  const card = [...document.querySelectorAll<HTMLElement>('.quest-card')].find(el => el.dataset.questId === id);
  card?.scrollIntoView({ block: 'center', behavior: 'smooth' });
}
</script>

<template>
  <dialog ref="dialog" class="quest-confirm" aria-labelledby="quest-confirm-title" @cancel.prevent="store.cancelQuestAcceptance()">
    <template v-if="quest">
      <header><div><small>{{ quest.costText ? '当面请教' : '受人之托' }}</small><h2 id="quest-confirm-title">{{ quest.title }}</h2></div><button class="text-button" :disabled="store.busy" @click="store.cancelQuestAcceptance()">{{ quest.costText ? '暂不请教' : '暂不接下' }}</button></header>
      <p class="quiet">{{ quest.issuerName ? quest.issuerName + '的托付' : '请核对后再决定' }}</p>
      <p class="quest-summary">{{ quest.premise }}</p>
      <p class="quiet">{{ quest.motivation }}</p>
      <h3>要办的事</h3>
      <ul><li v-for="(goal, i) in quest.objectives" :key="i">{{ goal }}</li></ul>
      <p v-if="quest.costText" data-confirm-cost><b>消耗：</b>{{ quest.costText }}</p>
      <p data-confirm-effect><b>{{ quest.costText ? '获得效果：' : '酬谢：' }}</b>{{ reward }}</p>
      <p class="quest-confirm-time"><b>时限：</b>{{ quest.deadlineText }}</p>
      <fieldset v-if="quest.choices.length"><legend>这件事，你打算怎样办？</legend><label v-for="c in quest.choices" :key="c.id" class="task-choice"><input v-model="store.taskAcceptChoice" type="radio" :value="c.id" name="task-choice" /><b>{{ c.label }}</b><p>{{ c.explanation }}</p><small>酬谢：{{ c.rewardText }}</small></label></fieldset>
      <p v-if="store.error" class="bad" role="alert">{{ store.error }}</p>
      <button class="primary-action" :disabled="store.busy || store.travelling || (quest.choices.length > 0 && !store.taskAcceptChoice)" @click="store.confirmQuestAcceptance()">{{ store.busy ? '正在处理…' : quest.costText ? '确认请教' : '确认接下' }}</button>
    </template>
  </dialog>

  <aside v-if="notice && noticeQuest" class="quest-notice" :class="notice.kind" role="status" aria-live="polite" aria-atomic="true">
    <div><b>{{ notice.text }}</b><p>{{ noticeQuest.issuerName }} · {{ noticeQuest.premise }}</p>
      <p v-if="notice.kind === 'accepted'" class="quiet">{{ noticeQuest.expiresText ?? (noticeQuest.expiresAt !== undefined ? '期限请查看任务记录' : '无到期时限') }}</p>
    </div>
    <div class="quest-notice-buttons"><button class="text-button" @click="viewTask">查看任务</button><button class="text-button" @click="store.dismissQuestNotice(notice.key)">知道了</button></div>
  </aside>
</template>

<style scoped>
.quest-confirm { width: min(540px, calc(100vw - 32px)); max-height: calc(100dvh - 64px); box-sizing: border-box; overflow-y: auto; padding: 22px; color: var(--ink); background: var(--paper-2); border: 1px solid var(--gold); border-radius: 18px; box-shadow: var(--shadow); }
.quest-confirm::backdrop { background: #182e2bc0; }
.quest-confirm header { display: flex; align-items: start; justify-content: space-between; gap: 12px; }
.quest-confirm h2 { margin: 4px 0 12px; }
.quest-confirm h3 { font-size: 15px; }
.quest-confirm p, .quest-confirm li { font-size: 14px; line-height: 1.8; }
.quest-confirm ul { padding-left: 22px; }
.quest-confirm .primary-action { width: 100%; margin-top: 10px; min-height: 44px; }
.quest-confirm-time { padding: 10px; background: #e9eddf; border-radius: 10px; }
.quest-notice { position: fixed; z-index: 70; left: 50%; bottom: calc(82px + env(safe-area-inset-bottom)); transform: translateX(-50%); width: min(620px, calc(100vw - 28px)); box-sizing: border-box; max-height: 35dvh; overflow-y: auto; padding: 14px 18px; color: var(--ink); background: var(--paper-2); border: 1px solid var(--gold); border-radius: 14px; box-shadow: var(--shadow); }
.quest-notice.deadline { border-color: var(--cinnabar); }
.quest-notice.deadline b { color: var(--cinnabar); }
.quest-notice p { margin: 5px 0; font-size: 13px; line-height: 1.6; }
.quest-notice-buttons { display: flex; justify-content: end; gap: 18px; margin-top: 8px; }
.quest-notice-buttons button { min-height: 36px; }
</style>

<style scoped>
.task-choice { display: block; padding: 12px; margin: 8px 0; border: 1px solid var(--line); border-radius: 8px; cursor: pointer; }
.task-choice input { margin-right: 8px; }
</style>
