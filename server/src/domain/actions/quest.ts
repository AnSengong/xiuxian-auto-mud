import { abandonPeerQuest } from '../sect-peer-commission.ts';
import {closePeerInvitation} from '../sect-peer-interaction.ts';
import {isPeerQuest} from '../sect-peer-lock.ts';
/**
 * QUEST_ACCEPT —— **接下一条委托**。**0 耗时**（M5-F / T-080）。
 *
 * 依据：`TASKS.yaml` 的 T-080 · 用户 2026-09-23 口径
 *   （"不能把自动发布称为玩家已接任务"）· 取舍见 **D-087**。
 *
 * ## 为什么它是一个**独立动作**，而不是 `talk` 的副作用
 *
 * T-076 的发布是**世界机会 ⇒ NPC 当面交代** —— 那是**NPC 的意图**：
 * "有人托你办件事"。而"我应下了"是**玩家的意图**。
 * 把两者合成一件事，就等于"NPC 一开口，任务自动挂在我身上" ——
 * 那不是委托，那是摊派；而且"完成后才发奖"也就失去了"玩家真的接了"这个前提。
 *
 * 于是状态机被拆成两段，每一段都有各自的判据：
 *
 * ```
 * publishQuestsForPlayer()  → offered（acceptedTick = undefined，**不发奖**）
 * quest_accept { id }       → accepted（acceptedTick = 世界刻）
 * 真实行动                  → 目标达成
 * settleCompletedQuests()   → completed（**唯一的发放点**）
 * ```
 *
 * ## 它为什么 0 耗时
 *
 * 应下一句话不该推进世界时间：接任务本身不改变世界上任何东西（只改玩家自己的任务簿）。
 * 与 `buy` / `say` 同一条口径 —— 只有**真的对外做了事**才走 `afterAction`。
 */
import type { GameEvent, GameState } from '../types.ts';
import { abandonPledge } from '../pledge-lifecycle.ts';
import {
  acceptQuest, acceptRejectionText, declineDoneText, declineRejectionText, questDeclineOutcome, abandonHandoverQuest
} from '../quest-proposal.ts';
import { displayNameOf } from '../acquaintance.ts';
import { registerAction } from '../action-kernel.ts';

function doAccept(state: GameState, events: GameEvent[], id: string, choiceId?: string): void {
  const p = state.player;
  const w = state.world;

  /* ★ 领域层**不做 IO、不读 env**：能不能接、接哪一条，全部由 `acceptQuest()` 判。 */
  const r = acceptQuest(w, p, id, events, choiceId);
  if (r.ok) {if(r.accepted&&r.quest&&isPeerQuest(r.quest))closePeerInvitation(p,w,'accept',r.quest.issuerNpcId);return;}

  /* ★ 文案的唯一实现在 `acceptRejectionText()`（选择卡的委托分支共用同一份 —— 两处不许各写一份） */
  events.push({ t: 'bad', text: acceptRejectionText(r.rejected), loc: p.loc, actor: p.id, audience: 'self' });
}

registerAction('quest_accept', (state, events, action) => doAccept(state, events, action.id ?? '', action.name));

registerAction('quest_abandon', (state,events,action)=>{
  if(abandonPledge(state,events,action.id??''))return;
  if(abandonPeerQuest(state.world,state.player,action.id??'',events))closePeerInvitation(state.player,state.world,'abandon');
  else if(!abandonHandoverQuest(state.world,state.player,action.id??'',events)) events.push({t:'bad',text:'这桩事眼下不能放弃。',loc:state.player.loc,actor:state.player.id,audience:'self'});
});

/**
 * QUEST_DECLINE —— **婉拒一条还没接下的委托**（D1 / AnSen 2026-10-07 选方案 A）。**0 耗时**。
 *
 * 三条边界（与 `quest_accept` 同形）：
 *   · `id` = **具体那一条委托的 id**（前端从卡的 `questId` / 任务面板的 `q.id` 取）；
 *     服务端**不猜、不取第一条**，"同一次点击落到另一条委托上"结构上写不出来；
 *   · 领域层不产 IO、不读 env：能不能婉拒、为什么不能，全部由 `questDeclineOutcome()` 判
 *     （它走的是**同一个** `questStateOf()` 状态机 —— 已接受 / 已办成 / 已被了结一律拒绝）；
 *   · 0 耗时、0 精力（只改玩家自己的任务簿）—— 与 `quest_accept` 同一条口径。
 *
 * 幂等：同一条重复婉拒 ⇒ `declined: false` + 一句说明，**零写入、不碰别的委托**。
 * 语义不变（T-196）：不算失约、不扣信任与关系。
 */
function doDecline(state: GameState, events: GameEvent[], id: string): void {
  const p = state.player;
  const r = questDeclineOutcome(state.world, p, id);
  const at = { loc: p.loc, actor: p.id, audience: 'self' as const };
  if (r.declined) {
    const issuerId = r.quest?.issuerNpcId;
    const peer = !!r.quest && isPeerQuest(r.quest);
    if(peer&&issuerId)closePeerInvitation(p,state.world,'decline',issuerId);
    events.push({
      t: 'sys',
      text: declineDoneText(issuerId ? displayNameOf(state.world, p, issuerId) : '他'),
      ...at,
      ...(issuerId ? { npcId: issuerId } : {}),
      ...(peer ? {sectPeerNotice:'declined' as const} : {})
    });
    return;
  }
  events.push({ t: 'sys', text: declineRejectionText(r.rejected), ...at });
}

registerAction('quest_decline', (state, events, action) => doDecline(state, events, action.id ?? ''));
