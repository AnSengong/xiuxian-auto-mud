/**
 * FLYING-SWORD-01 第一层任务线「钓剑·寻鞘」—— 规则层（D-FLYING-SWORD-01）。
 *
 * 四拍：旧渡口钓剑翁交待（begin）→ 步行把剑送回剑阁外院、在试剑坪完成一次试剑 → 回外院唤醒无鞘、习得《御剑诀·凡铁篇》（draw）
 *      → 无鞘借一程回旧渡口（首飞，见 `swordQuoteOf` 的借剑，只一次、不扣耐久）→ 向钓剑翁复命（claim），得一把凡铁飞剑。
 *
 * 进度记在 `flags.flyingSword.quest`（服务端事实）；动作 `sword_quest` 的 `id` 是办理的人（钓剑翁 / 无鞘）、`name` 是哪一步，
 * 两者都只当「选择」用，资格与结果全由这里按服务端状态重判（客户端传什么都改不了进度）。
 * 入口按钮由 `swordQuestControls` 下发（服务端写好文案与原因，前端只摆、原样回传动作）。
 *
 * 门槛：筑基一层；炼气期看不到钓剑翁、任务不出现。开关 `FLYING_SWORD_ENABLED` 关闭时整条线不存在。
 * 钓剑翁与无鞘都是任务角色而非场景 NPC（原因见 data/flying-sword-quest.ts 顶部），所以这里没有「NPC 在场」的判断，只看人在不在对的地点。
 */
import type { GameEvent, GameState, Player } from './types.ts';
import { itemCount } from './store.ts';
import { meetsStageRequirement } from './cultivation/stage-access.ts';
import { changeStones } from './stone-wallet.ts';
import { visitorLedgerOf } from './visitor-activity.ts';
import { SWORD_VISITOR } from './data/ch3-visitor.ts';
import { SWORD_MIN_REALM, swordTierDef } from './data/flying-sword.ts';
import { CLAIM_COMPENSATION_STONES, DIAOJIAN_ID, QUEST_FERRY, QUEST_TEXT, WUQIAO_ID, type QuestLine } from './data/flying-sword-quest.ts';
import { flyingSwordEnabled, grantSword, grantSwordArt, swordArtTier } from './flying-sword.ts';

export type QuestStep = 'begin' | 'draw' | 'claim';
export type QuestStage = 'none' | 'found' | 'drawn' | 'done';

export interface QuestControl {
  key: string;
  label: string;
  enabled: boolean;
  reason?: string;
  action: { type: 'sword_quest'; id: string; name: QuestStep };
}

const SPEAKER_BY_STEP: Readonly<Record<QuestStep, string>> = { begin: DIAOJIAN_ID, draw: WUQIAO_ID, claim: DIAOJIAN_ID };

export const questStage = (p: Player): QuestStage => p.flags.flyingSword?.quest?.stage ?? 'none';

/** 钓剑翁不是场景 NPC（见 data/flying-sword-quest.ts 的说明）：接任务与复命只看人在不在旧渡口 */
const FERRY_HINT = '钓剑翁蹲在旧渡口的桩子上 —— 到那里去找他。';

/** 访客试剑账本的开场流水号（开场时加一）；记录损坏 ⇒ null（任务暂不推进，不猜） */
function trialStarted(p: Player): number | null {
  const ledger = visitorLedgerOf(p, SWORD_VISITOR);
  return ledger ? ledger.sequence : null;
}

/**
 * 接下事情之后，是否**结算过**一场试剑。账本里 `sequence` 在开场时就加一，回执（`receipts`）要等收场才写，
 * 所以必须看回执：流水号超过基线的回执 ⇒ 接下之后开场并收了场（胜负认输都算）。接下之前就开了没打完的那场，收场的回执流水号 ≤ 基线，不算。
 * 记录损坏 ⇒ null。
 */
function trialFinishedAfter(p: Player, base: number): boolean | null {
  const ledger = visitorLedgerOf(p, SWORD_VISITOR);
  return ledger ? ledger.receipts.some(r => r.sequence > base) : null;
}

/**
 * 这一步现在能不能办；空串 = 可以。按钮与提交共用这一份判据。
 * 顺序：开关 → 步骤合法 → 办理的人对 → 所处进度对 → 地点 / 在场 → 本步自己的条件。
 */
export function questStepRefusal(s: GameState, id: string, step: string): string {
  const p = s.player;
  if (!flyingSwordEnabled()) return '这件事眼下无从谈起。';
  if (step !== 'begin' && step !== 'draw' && step !== 'claim') return '这件事眼下无从谈起。';
  if (id !== SPEAKER_BY_STEP[step]) return '找错了人。';
  const stage = questStage(p);
  if (step === 'begin') {
    if (stage !== 'none') return '这件事你已经接下了。';
    if (!meetsStageRequirement(p, SWORD_MIN_REALM)) return '钓剑翁瞟了你一眼，没接话 —— 筑基之后再来。';
    if (swordArtTier(p) > 0) return '你已经会御剑了。';
    if (p.loc !== QUEST_FERRY) return FERRY_HINT;
    return '';
  }
  if (step === 'draw') {
    if (stage === 'none') return '你背上并没有什么剑。';
    if (stage !== 'found') return '它已经醒过了。';
    if (p.loc !== SWORD_VISITOR.outer.id) return '先回剑阁外院 —— 它认的是剑坪上拔过它的人。';
    const finished = trialFinishedAfter(p, p.flags.flyingSword?.quest?.trialBase ?? 0);
    if (finished === null) return '试剑记录不完整，暂时唤不醒它。';
    if (!finished) return '背后的剑没有动静。先在外院查看规则、确认试剑，上坪走一回（胜负认输都算）。';
    return '';
  }
  /* claim */
  if (stage === 'none' || stage === 'found') return '你还没有什么可复命的。';
  if (stage === 'done') return '这件事已经了结了。';
  if (p.loc !== QUEST_FERRY) return FERRY_HINT;
  return '';
}

/** 当前地点能做的任务步骤（给前端摆按钮；没有可摆的 ⇒ 空） */
export function swordQuestControls(s: GameState): QuestControl[] {
  const p = s.player;
  if (!flyingSwordEnabled()) return [];
  const stage = questStage(p);
  const out: QuestControl[] = [];
  const add = (step: QuestStep, label: string): void => {
    const reason = questStepRefusal(s, SPEAKER_BY_STEP[step], step);
    out.push({ key: 'sword_quest:' + step, label, enabled: reason === '', ...(reason ? { reason } : {}), action: { type: 'sword_quest', id: SPEAKER_BY_STEP[step], name: step } });
  };
  /* 入口只给「现在这里确实有这件事」的人：炼气的人在渡口看不到任何按钮 */
  if (stage === 'none' && p.loc === QUEST_FERRY && meetsStageRequirement(p, SWORD_MIN_REALM) && swordArtTier(p) === 0) add('begin', '下水接住那把剑');
  if (stage === 'found' && p.loc === SWORD_VISITOR.outer.id) add('draw', '唤醒背后的剑');
  if (stage === 'drawn' && p.loc === QUEST_FERRY) add('claim', '向钓剑翁复命');
  return out;
}

/** 任务角色说话：带说话者名，不带 `npcId`（它们不是 NPC，不进关系 / 记忆 / 知情的链路） */
function say(s: GameState, events: GameEvent[], line: QuestLine): void {
  const p = s.player;
  events.push({
    t: line.t, text: line.text, actor: p.id, loc: p.loc, audience: 'self',
    ...(line.speaker ? { speaker: line.speaker } : {}),
    ...(line.t === 'epic' || line.t === 'good' ? { memo: true } : {})
  });
}

/** 办理一步：先全部校验，再一次性写进度、授予与叙述；被拒只说一句话，什么都不动 */
export function runSwordQuest(s: GameState, events: GameEvent[], id: string, step: string): void {
  const p = s.player;
  const refusal = questStepRefusal(s, id, step);
  if (refusal) { events.push({ t: 'sys', text: refusal, actor: p.id, loc: p.loc, audience: 'self' }); return; }
  const rec = (p.flags.flyingSword ??= {});
  if (step === 'begin') {
    rec.quest = { stage: 'found', trialBase: trialStarted(p) ?? 0 };
    for (const line of QUEST_TEXT.begin) say(s, events, line);
    return;
  }
  if (step === 'draw') {
    grantSwordArt(p, 1);
    rec.quest = { stage: 'drawn', trialBase: rec.quest?.trialBase ?? 0, loan: true };
    for (const line of QUEST_TEXT.draw) say(s, events, line);
    return;
  }
  /* claim：已经有凡铁飞剑（比如自己炼了）就改给等价的灵石，不凭空多出第二把 */
  const iron = swordTierDef(1)!;
  const held = itemCount(p, iron.item) > 0;
  rec.quest = { ...rec.quest!, stage: 'done' };
  if (held) changeStones(p, { low: CLAIM_COMPENSATION_STONES });
  else grantSword(p, iron);
  for (const line of held ? QUEST_TEXT.claimHeld : QUEST_TEXT.claim) say(s, events, line);
  events.push({
    t: 'good', actor: p.id, loc: p.loc, audience: 'self', memo: true,
    text: held ? `（钓剑翁谢你送剑，给了${CLAIM_COMPENSATION_STONES}块下品灵石。）` : `（得到一把${iron.item}，耐久${iron.durability}趟。）`
  });
}
