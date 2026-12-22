import { LEGACY_STORY_TEXT_ENABLED as storyEnabled } from '../../shared/config.ts';
import { npcTalkText, TALK_ACTION_REFUSAL, ordinaryGreetingReply, declinesInnPrice } from '../talk-input.ts';
import {handleChapter5Talk} from '../chapter5.ts';
import {dailyReplyFor} from '../npc-daily-view.ts';
import {maintainDailyLife} from '../npc-daily-rules.ts';
import {handleChapterReturnTalk} from '../chapter-coupling-settlement.ts';
import { incidentDutyReply } from '../world-incident/visibility.ts';
import {handleChapter4DiplomacyTalk,chapter4DiplomacyRevisit} from '../chapter4-diplomacy.ts';
import {handleChapter4Revisit} from '../chapter4-view.ts';
import {handleChapter4CombatTalk,chapter4CombatRevisit} from '../chapter4-challenge.ts';
import { handleChapter4Talk, chapter4RevisitLine } from '../chapter4-investigation.ts';
import { deityRevisitLine } from '../deity-revisit.ts';
import { handlePledgeTalk } from '../pledge.ts';
import { isAmbientChatNpc } from '../data/ambient-chat.ts';
import {sectFacilityVoiceOf,sectDeedRetellVoiceOf} from '../sect-voice-context.ts';
import { noteSocialPlayerTalk,socialExchangeFollowup } from '../living-world/social-exchange.ts';
import { chapterStoryTalk, firstChapterGreeting } from '../chapter-story.ts';
import { talkTurnOf, generalLifeInquiry } from '../talk-turn.ts';
import { sectAdmissionEvent } from '../sect-admission.ts';
/**
 * TALK —— 交谈。**1 耗时**。
 *
 * 真人试玩第二轮（P2）重构后的职责边界：
 *   本文件只做**流程编排** —— 计数、传功数值、好感、时间推进；
 *   「NPC 说什么」一律从 `npc-dialogue.ts`（Response Provider 唯一边界）取。
 *   未来接 AI 时只替换 npc-dialogue 内部实现，本文件与前端零改动。
 *
 * 自由输入：`talk` 可携带 `text`（玩家想说什么）。它与按钮交谈走**同一条**
 * 数值节奏（计数照加、时间照推、传功仍只在第 4 次）—— 玩家输入什么都不能
 * 改变"发生了什么"，只影响"他怎么回"（见 npc-dialogue.ts 的三条硬约束）。
 *
 * audience 的用法（不变）：
 *   tier3 的私人台词虽然带 speaker，但**必须显式声明 self** ——
 *   否则会被兜底规则推成 scene，同地点的人就会读到"（他抬眼看你）"这种
 *   第二人称句子，读起来是别人身上发生的事（组 A 修过的正是这个）。
 */
import type { GameEvent, GameState } from '../types.ts';
import {newsReplyFor} from '../living-world/news.ts';
import {causalReplyFor} from '../living-world/causal-reply.ts';
import { npcDefOf } from '../npc-registry.ts';
import { npcIntentReply, npcIntentAllowsKeyword, npcIntentProfile, prefersNpcDuty, publicActionFactsFor, isRuleDutyRequest } from '../npc-cn-intent/index.ts';
import { clearIntentContext } from '../npc-cn-intent/context.ts';
import { isLifeDialogueNpc, lifeQuestionKind, lifeActiveQuestion, lifeSelectionFor, lifeDialogueContext, clearLifeDialogue, mayMentionChatOffer } from '../npc-life-dialogue.ts';
import { chatOfferFor } from '../npc-chat-offer.ts';
import { chatAdjudicationReplyFor, chatAdjudicationRuleFallback } from '../npc-chat-adjudication.ts';
import { KEYWORD_TOPICS } from '../data/keyword-topics.ts';
import { afterAction, registerAction } from '../action-kernel.ts';
import { npcReply, limubaiLine } from '../npc-dialogue.ts';
import { awayNotice } from '../npc-move.ts';
/* ★ T-178：关键词接话（纯读，不掷随机数） */
import { keywordReplyFor } from '../keyword-talk.ts';
import { configuredChapter2Cast, chapter2CastRefusal, chapter2CastReply } from '../chapter2-cast.ts';
import { closePeerInvitation,peerChatOffer } from '../sect-peer-interaction.ts';
import { peerRetellReply } from '../deed-retell.ts';
import { peerResultLine,markPeerResultSaid } from '../sect-peer-display.ts';
import { configuredSectPeer } from '../data/sects.ts';
/* ★ 首期地图认知：真拿到**结构化**指路（周大眼的问路）才写认知 —— AI 台词与纯文字提及都不写 */
import { hearingDirections } from '../map-cognition.ts';
import { sectDutyReplyFor } from '../sect-duty-talk.ts';
import { sectTaskVoiceOf } from '../sect-task-voice.ts';
/* ★ T-192：问起从前（纯读，不掷随机数） */
import { asksAboutPast, pastOf, pastReplyFor } from '../npc-past.ts';
/* ★ T-228：对话摘要（规则层记账；渲染的几句只随占位带给 tier2/3 自由应答） */
import { chatMemoKeyOf, chatMemoLinesFor, recordChatMemo } from '../chat-memo.ts';
import { CHAT_MEMO } from '../data/chat-memo.ts';
/* ★ T-095：话题台词（只读世界与玩家，不写任何东西） */
import { topicReplyFor } from '../topic-talk.ts';
import { bridgeReplyFor, markBridgeSaid } from '../story-bridge.ts';
import { threadReplyFor, advanceThread } from '../side-thread.ts';
/* ★ SOC / T-158：他正在跟人说的那件事（同样是纯读；改状态的只有"已说过"的账，跟在 topic 那条上） */
import { socialSceneReplyFor } from '../social-scene.ts';
/* ★ M7-05：李慕白"往北去"那句桥的**门** —— 只读主线阶段，不写任何东西。
   依赖方向：`talk → questline` 无环（`questline` 不认识任何动作模块）。 */
import { mentionLineOf, stageOf } from '../questline.ts';
/* ★ M7-08：问心 / 入宗的**脚本**与"现场交货"。
   ⚠️ 这一段必须在 AI 分支**之前**返回（与李慕白同档的写死分支）——
   于是"AI 说『你已通过』不会有任何后果"不是被拒绝了，而是**够不着**。 */
import { ZHANGLAO_ID, zhanglaoPlan } from '../sect-trial.ts';
import { addItem } from '../store.ts';
/* ★ T-087：Ambient Chat（普通 NPC 的轻量闲聊）的占位白描。
   ★ M8：T-087 的"固定 3 轮"会话状态机已由社交层取代（`domain/social.ts`，D-127）——
   会话、耐心、决策、收尾、离场全部在规则层，AI 开关只决定"答话那一句"由谁来说。 */
import { AMBIENT_PLACEHOLDER, BUTTON_TALK_INTENT } from '../data/ambient-chat.ts';
import {
  brushOffLineOf, closingLineOf, departAfterConversation, greetLineOf, impatienceCueOf,
  markSocialDeparted, noteCoreSessionTurn, revealLineOf, shouldDepartAfterConversation, socialCueOf, socialReplyText, takeSocialTurn
} from '../social.ts';
/* ★ PERF-P1：talk 是**唯一**在动作层直接改 `NpcState` 的地方（台词下标 / 心情）——
   `st.last` 与 `st.mood` 是 `world_npcs` 的列，所以在改它们的地方记账。
   （漏掉这一处会表现为"NPC 的台词轮换重启后回到初始"，是极易被忽略的一类漏标。） */
import { markNpcChanged } from '../persistence-change.ts';
/* ★ T-130：提及账的窗口口径（一个世界日）与仓内其它冷却同源 */
import { TICKS_PER_DAY } from '../npc-memory.ts';
import { handleChapterTalk, noteOralSource } from '../chapter1.ts';
/* ★ C2-63：愿望线的三选一（与章内交谈同一条通道：talk + name 前缀） */
import { handleWishlineTalk } from '../wishline.ts';
/* ★ T-181：NPC 近况（熟人当面说一句）+ 当面感知（隔了够久先认出你） */
import { lifeLineFor, markLifeHeard, noteMet, reunionLineFor, reunionVoiceOf, lifeRelationsFor } from '../npc-life.ts';
/* ★ T-193：NPC 作息（夜里找上门 ⇒ 叫醒） */
import { wakeIfAsleep } from '../npc-schedule.ts';
/* ★ T-198：认人（初见自报家门） */
import { introLineOf } from '../acquaintance.ts';
import { LIMUBAI_INTRO } from '../data/acquaintance.ts';
/* ★ T-191：他撞上的那桩机缘（纯读 + 讲出口才记账；AI 路径只出占位 + 标记，回答由 runner 带外补） */
import { fortuneTaleLineFor, markTaleHeard } from '../fortune-tale.ts';
import { FORTUNE_TALE_PLACEHOLDER } from '../data/fortune-tale.ts';
/* ★ T-189：未了之事（只读任务账的投影 + 展示账；模板台词、零 AI） */
import { markUnfinishedSaid, unfinishedLineFor } from '../unfinished-matters.ts';

/**
 * ★ **T-130：提及账** —— 同一名 NPC 对同一名玩家、**一个世界日至多提一次**。
 *
 * 纯展示的账（与 T-125 的进门反应冷却、T-087 的会话计数同一纪律）：
 * `WeakMap` 按世界对象隔离 ⇒ 换世界 / 重置自然清零，**零 schema、零存档字节**；
 * 代价如实登记：重启后每人每天的那一次会被重置（与 D-153 §3 同一条取舍）。
 */
const MENTION_LEDGER = new WeakMap<GameState['world'], Map<string, number>>();

/** 这一轮该不该提（提了就记账）；同一位对同一名玩家一个世界日内只提一次 */
function markMentioned(w: GameState['world'], playerId: string, npcId: string): boolean {
  const tick = typeof w.tick === 'number' && Number.isFinite(w.tick) ? Math.trunc(w.tick) : 0;
  let m = MENTION_LEDGER.get(w);
  if (!m) { m = new Map(); MENTION_LEDGER.set(w, m); }
  const key = playerId + '|' + npcId;
  const last = m.get(key);
  if (typeof last === 'number' && tick >= last && tick - last < TICKS_PER_DAY) return false;
  m.set(key, tick);
  return true;
}

/**
 * ★ **T-225：「熟络了些」的账** —— 同一名玩家与同一位 tier2，**一次会面**（社交会话的 `startedAt`）至多记一回。
 * 与 `MENTION_LEDGER` 同一纪律：纯展示的内存账，按世界对象隔离，零 schema；重启后至多多记一回。
 */
const WARMED_LEDGER = new WeakMap<GameState['world'], Map<string, number>>();

function markWarmed(w: GameState['world'], playerId: string, npcId: string, sessionStartedAt: number): boolean {
  let m = WARMED_LEDGER.get(w);
  if (!m) { m = new Map(); WARMED_LEDGER.set(w, m); }
  const key = playerId + '|' + npcId;
  if (m.get(key) === sessionStartedAt) return false;
  m.set(key, sessionStartedAt);
  return true;
}

/**
 * ★ **T-226：李慕白上一轮由规则层说出口的那句**（按钮搭话的剧情台词不经 AI，也就不在对话历史里）。
 * 下一次打字问话时随占位带出一次（`priorLine`）、随即清掉；隔了 3 刻以上就不算"刚才"。
 * 与上面两本账同一纪律：纯展示的内存账，按世界对象隔离，零 schema。
 */
const LIMUBAI_PRIOR = new WeakMap<GameState['world'], Map<string, { line: string; tick: number }>>();

/** Drop only this player's ephemeral in-person cue when they leave the scene. */
export function clearLimubaiPrior(w: GameState['world'], playerId: string): void {
  LIMUBAI_PRIOR.get(w)?.delete(playerId);
}
const PRIOR_LINE_MAX_AGE = 3;

function noteLimubaiLine(w: GameState['world'], playerId: string, line: string): void {
  let m = LIMUBAI_PRIOR.get(w);
  if (!m) { m = new Map(); LIMUBAI_PRIOR.set(w, m); }
  m.set(playerId, { line, tick: w.tick });
}

function limubaiPriorLine(w: GameState['world'], playerId: string): string | undefined {
  const m = LIMUBAI_PRIOR.get(w);
  const rec = m?.get(playerId);
  m?.delete(playerId);
  return rec && w.tick - rec.tick <= PRIOR_LINE_MAX_AGE ? rec.line : undefined;
}

function limubaiJustTaught(w: GameState['world'], playerId: string): boolean {
  const rec = LIMUBAI_PRIOR.get(w)?.get(playerId);
  return !!rec && w.tick - rec.tick <= PRIOR_LINE_MAX_AGE && rec.line.includes('压低声音念了四句口诀');
}

function asksNpcName(text: string): boolean {
  return /^(?:请问|敢问)?(?:你|您|前辈|阁下)(?:的)?(?:叫(?:什么|啥)(?:名字)?|姓名|名字|名讳|尊姓(?:大名)?|是谁|怎么称呼)[？?。！!\s]*$/.test(text);
}

function doTalk(state: GameState, events: GameEvent[], id: string, raw?: string, name?: string): void {
  const chapter4 = handleChapterReturnTalk(state,events,id,name) ?? handleChapter5Talk(state,events,id,name) ?? handleChapter4Revisit(state,events,id,name) ?? handleChapter4DiplomacyTalk(state, events, id, name) ?? handleChapter4CombatTalk(state, events, id, name) ?? handleChapter4Talk(state, events, id, name);
  if (chapter4 !== undefined) {
    if (chapter4) { state.inConversation = true; afterAction(state, events, 1); }
    return;
  }
  const chapter = handleChapterTalk(state, events, id, name);
  if (chapter !== undefined) {
    if (chapter) {
      state.inConversation = true;   /* ★ T-177：交谈中不插环境白描 */
      afterAction(state, events, 1);
    }
    return;
  }
  /* ★ C2-63：愿望线的三选一 —— 与章内交谈同形（undefined 回落普通交谈、false 拦下、true 完成） */
  const wish = handleWishlineTalk(state, events, id, name);
  if (wish !== undefined) {
    if (wish) {
      state.inConversation = true;
      afterAction(state, events, 1);
    }
    return;
  }
  const p = state.player;
  const w = state.world;
  const originalText = (raw ?? '').trim();
  const playerText = npcTalkText(w,id,originalText);
  raw=playerText;
  const turn = talkTurnOf(playerText, !!state.answeringNpcQuestion);
  /* ★ T-228：对话摘要只留还在的人（路人散了、人离开了 ⇒ 下次记账时顺手清掉） */
  const memoExists = (nid: string): boolean => !!npcDefOf(w, nid) && w.npc[nid]?.departed !== true;
  /* 定义经注册表解析（T-071）：随机路人也有兜底台词库，因此"谈得上" */
  const def = npcDefOf(w, id);
  if (!def) {
    events.push({ t: 'sys', text: '无人可谈。', loc: p.loc, actor: p.id });
    return;
  }
  const st = w.npc[id];
  const castRefusal = chapter2CastRefusal(w, p, id);
  if (castRefusal) {
    events.push({ t: 'sys', text: castRefusal, loc: p.loc, actor: p.id, audience: 'self' });
    return;
  }
  if (!st || st.departed || st.loc !== p.loc) {
    /* T-023：带上"他往哪去了"（与 buy/sell 同一话术），而不是干巴巴的"此人不在这里" ——
       玩家分不清是"他出门了"还是"我走错地方了"。 */
    events.push({ t: 'sys', text: st?.departed ? def.name + '已经离开此地，眼下无法交谈。' : awayNotice(def.name, p.loc, st?.loc), loc: p.loc, actor: p.id });
    return;
  }

  /* ★ T-193：他睡下了 ⇒ 先把他叫醒（「你敲门，他披衣出来」+ 一句抱怨；今晚第一次才念叨、才记亲近 −1）。
     这一句抱怨顶替本轮的开场招呼（见 pushAnswer），一次交谈仍只出一句他的寒暄。 */
  if (!name && handlePledgeTalk(state, events, id, playerText)) return;
  const wokeGrumble = wakeIfAsleep(state, events, id, { deferGrumble: true });
  noteSocialPlayerTalk(w,id);
  const woke = wokeGrumble !== null;

  p.flags.talked[id] = (p.flags.talked[id] ?? 0) + 1;
  const seen = p.flags.talked[id]!;

  /* 自由输入的回声（按钮交谈无）：我说过的话要在日志里留痕，
     否则 NPC 突然回话、玩家自己那半句却不见了。 */
  let playerEcho: GameEvent | undefined;
  if (playerText) {
    const clipped = originalText.length > 60 ? originalText.slice(0, 60) + '…' : originalText;
    playerEcho = {
      t: 'say',
      text: '你道："' + clipped + '"',
      loc: p.loc, actor: p.id, audience: 'self', npcId: id
    };
    events.push(playerEcho);
  }

  if(!name&&turn.actionRequest&&!isRuleDutyRequest(state,id,playerText)){
    clearLifeDialogue(state);clearIntentContext(state);
    advanceSocialTurn({pendingReveal:false,hasMetBefore:seen>1});
    if(playerEcho)playerEcho.dialogueFinal=true;
    events.push({t:'say',text:TALK_ACTION_REFUSAL,speaker:def.name,loc:p.loc,actor:p.id,npcId:id,audience:'self',dialogueFinal:true});
    state.inConversation=true;afterAction(state,events,1);return;
  }

  // Admission consultations and the scripted elder ordinarily return before general chat.
  // A direct name question is not a request to advance the admission scene.
  if (!name && asksNpcName(playerText) && (id === ZHANGLAO_ID || npcIntentProfile(id) === 'admission')) {
    if (seen === 1) {
      const intro = introLineOf(w,id);
      events.push({t:'sys',text:def.desc+(intro?' '+intro:''),loc:p.loc,actor:p.id,npcId:id,audience:'self'});
    }
    events.push({t:'say',text:'“叫我' + def.name.split('·').at(-1)! + '便是。”',speaker:def.name,loc:p.loc,actor:p.id,npcId:id,audience:'self'});
    state.inConversation=true;afterAction(state,events,1);return;
  }

  const incidentReply = !name && state.worldIncidentContext ? incidentDutyReply(p,id,state.worldIncidentContext) : undefined;
  if (incidentReply) {
    if (wokeGrumble) events.push({t:'say',text:wokeGrumble,speaker:def.name,loc:p.loc,actor:p.id,npcId:id,audience:'self',presentation:true});
    events.push({t:'say',text:incidentReply,speaker:def.name,loc:p.loc,actor:p.id,npcId:id,audience:'self',dialogueFinal:true});
    state.inConversation = true; afterAction(state,events,1); return;
  }
  const ch4Revisit = !name ? chapter4DiplomacyRevisit(w,p,id,playerText) ?? chapter4CombatRevisit(w,p,id,playerText) ?? chapter4RevisitLine(w, p, id, playerText) : null;
  if (ch4Revisit) {
    if (wokeGrumble) events.push({ t: 'say', text: wokeGrumble, speaker: def.name, loc: p.loc, actor: p.id, npcId: id, audience: 'self', presentation: true });
    events.push({ t: 'say', text: ch4Revisit, speaker: def.name, loc: p.loc, actor: p.id, npcId: id, audience: 'self', chapterScene: true, dialogueFinal: true });
    state.inConversation = true; afterAction(state, events, 1); return;
  }
  const deityRevisit = !name ? deityRevisitLine(w, p, id, playerText) : null;
  if (deityRevisit) {
    if (wokeGrumble) events.push({ t: 'say', text: wokeGrumble, speaker: def.name, loc: p.loc, actor: p.id, npcId: id, audience: 'self', presentation: true });
    if (seen === 1) events.push({ t: 'sys', text: def.desc, loc: p.loc, actor: p.id, npcId: id, audience: 'self' });
    events.push({ t: 'say', text: deityRevisit, speaker: def.name, loc: p.loc, actor: p.id, npcId: id, audience: 'self', dialogueFinal: true });
    if (state.now !== undefined) noteMet(w, p, id, state.now);
    state.inConversation = true; afterAction(state, events, 1); return;
  }
  const socialFollowup = playerText ? socialExchangeFollowup(w,id,playerText) : null;
  if(socialFollowup){
    events.push({t:'say',text:socialFollowup,speaker:def.name,loc:p.loc,actor:p.id,npcId:id,audience:'self'});
    state.inConversation=true;afterAction(state,events,1);return;
  }
  const dailyReply = !name && playerText ? dailyReplyFor(w,p,id,playerText) : undefined;
  if(dailyReply){
    // The player's echo carries the addressee's npcId for UI grouping. A closed daily
    // answer must not let that echo enter the tier2 NPC-polish path either.
    if(playerEcho)playerEcho.dialogueFinal=true;
    advanceSocialTurn({pendingReveal:false,hasMetBefore:seen>1});maintainDailyLife(w);
    if(wokeGrumble)events.push({t:'say',text:wokeGrumble,speaker:def.name,loc:p.loc,actor:p.id,npcId:id,audience:'self',presentation:true});
    events.push({t:'say',text:dailyReply,speaker:def.name,loc:p.loc,actor:p.id,npcId:id,audience:'self',dialogueFinal:true});
    state.inConversation=true;afterAction(state,events,1);return;
  }
  const adjudicated = chatAdjudicationReplyFor(state, id);
  if (adjudicated) {
    if(wokeGrumble)events.push({t:'say',text:wokeGrumble,speaker:def.name,loc:p.loc,actor:p.id,npcId:id,audience:'self',presentation:true});
    if(seen===1)events.push({t:'sys',text:def.desc,loc:p.loc,actor:p.id,audience:'self'});
    events.push({t:'say',text:adjudicated.line,speaker:def.name,loc:p.loc,actor:p.id,npcId:id,audience:'self',dialogueFinal:true});
    if(adjudicated.view)markLifeHeard(p,id,adjudicated.view.beat,adjudicated.view);
    state.inConversation=true;afterAction(state,events,1);return;
  }
  // A life question is a fact consultation; role keywords must not turn it into a duty request.
  const preferDuty=prefersNpcDuty(state,id,playerText,!!lifeDialogueContext(state,id));
  const actionFacts = publicActionFactsFor(state, id, playerText);
  if (actionFacts || turn.news) { clearLifeDialogue(state); clearIntentContext(state); }
  if(preferDuty)clearLifeDialogue(state);
  const asksLife=w.npcLife?.layer&&isLifeDialogueNpc(id)&&playerText&&
    !preferDuty&&!turn.actionRequest&&!actionFacts&&!turn.news&&
    (lifeQuestionKind(playerText)!=='none'||lifeSelectionFor(w,p,id));
  const directLife=asksLife ? (state.lifeReplyFor?.(id,playerText)
    ?? (!state.lifeReplyFor && lifeQuestionKind(playerText)==='life' && generalLifeInquiry(playerText) ? lifeLineFor(w,id,p) : null)) : null;
  if(directLife){
    if(wokeGrumble)events.push({t:'say',text:wokeGrumble,speaker:def.name,loc:p.loc,actor:p.id,npcId:id,audience:'self',presentation:true});
    if(seen===1)events.push({t:'sys',text:def.desc,loc:p.loc,actor:p.id,npcId:id,audience:'self'});
    events.push({t:'say',text:directLife.line,speaker:def.name,loc:p.loc,actor:p.id,npcId:id,audience:'self'});
    if(directLife.view)markLifeHeard(p,id,directLife.view.beat,directLife.view);
    state.inConversation=true;afterAction(state,events,1);return;
  }
  const intentLine = actionFacts || turn.news ? null : npcIntentReply(state, id, playerText);
  if (intentLine) {
    const voice = sectTaskVoiceOf(state, id);
    const facilityVoice = sectFacilityVoiceOf(state, id, intentLine);
    if (seen === 1) events.push({ t: 'sys', text: def.desc, loc: p.loc, actor: p.id, npcId: id, audience: 'self' });
    events.push({ t: 'say', text: facilityVoice?.fallback ?? intentLine, speaker: def.name, loc: p.loc, actor: p.id, npcId: id, audience: 'self',
      ...(voice?.text === intentLine ? { sectTaskVoice: voice.pending } : {}),
      ...(facilityVoice ? { sectVoice: facilityVoice } : {}) });
    state.inConversation = true; afterAction(state, events, 1); return;
  }
  const causal=state.causalReplyEnabled&&playerText?causalReplyFor(w,id,p,playerText):null;
  if(causal){
    state.causalReplyHandled=true;
    if(seen===1){const intro=introLineOf(w,id);events.push({t:'sys',text:def.desc+(intro?' '+intro:''),loc:p.loc,actor:p.id,npcId:id,audience:'self'});}
    events.push({t:'say',text:causal,speaker:def.name,loc:p.loc,actor:p.id,npcId:id,audience:'self'});
    state.inConversation=true;afterAction(state,events,1);return;
  }
  const firstStory = turn.unsolicited ? firstChapterGreeting(p, id, seen) : null;
  const news=state.newsSources&&playerText?newsReplyFor(w,id,p,playerText,state.newsSources):null;
  if(news){
    if(seen===1){const intro=introLineOf(w,id);events.push({t:'sys',text:def.desc+(intro?' '+intro:''),loc:p.loc,actor:p.id,npcId:id,audience:'self'});}
    events.push({t:'say',text:news,speaker:def.name,loc:p.loc,actor:p.id,npcId:id,audience:'self'});
    state.inConversation=true;afterAction(state,events,1);return;
  }
  const publicCast = configuredChapter2Cast(id) !== undefined;
  const castReply = chapter2CastReply(w, p, id, playerText);
  if (castReply !== undefined) {
    if (seen === 1) {
      const intro = introLineOf(w, id);
      events.push({ t: 'sys', text: def.desc + (intro ? ' ' + intro : ''), loc: p.loc, actor: p.id, npcId: id });
    }
    const retellVoice = sectDeedRetellVoiceOf(w, p, id, castReply);
    events.push({ t: 'say', text: retellVoice?.fallback ?? castReply, speaker: def.name, loc: p.loc, actor: p.id, npcId: id, audience: 'self',
      ...(retellVoice ? { sectVoice: retellVoice } : {}) });
    state.inConversation = true; afterAction(state, events, 1); return;
  }
  /* ★ C2-48b：同门（何四）转述公示事迹，与桂嫂同一读口 */
  const retellReply = peerRetellReply(w, p, id, playerText);
  if (retellReply !== undefined) {
    const retellVoice = sectDeedRetellVoiceOf(w, p, id, retellReply);
    events.push({ t: 'say', text: retellVoice?.fallback ?? retellReply, speaker: def.name, loc: p.loc, actor: p.id, npcId: id, audience: 'self',
      ...(retellVoice ? { sectVoice: retellVoice } : {}) });
    state.inConversation = true; afterAction(state, events, 1); return;
  }
  const allowsDuty = npcIntentAllowsKeyword(id, playerText);
  const dutyReply = allowsDuty ? sectDutyReplyFor(state, id, playerText) : null;
  if (dutyReply) {
    const voice = sectTaskVoiceOf(state, id);
    const facilityVoice=sectFacilityVoiceOf(state,id,dutyReply);
    events.push({ t: 'say', text: facilityVoice?.fallback??dutyReply, speaker: def.name, loc: p.loc, actor: p.id, npcId: id, audience: 'self',
      ...(voice?.text === dutyReply ? { sectTaskVoice: voice.pending } : {}),
      ...(facilityVoice?{sectVoice:facilityVoice}:{}) });
    state.inConversation = true; afterAction(state, events, 1); return;
  }
  // Public action facts were resolved before the personal-life and classifier branches.
  /* ★ 首期地图认知：这一次真的得到了路线（结构化事实）⇒ 揭示目标名与那一步走法。
     只认事实计算给出的 route；AI 改写的台词、只提到地名的闲话都不写认知。 */
  if (actionFacts?.route) hearingDirections(p, actionFacts.route);
  const askedKeyword = allowsDuty
    ? actionFacts ?? (playerText ? keywordReplyFor(id, p, playerText,w) : null) : null;
  // Scripted scenes are offered by an explicit conversation action, not consumed by an unrelated question.
  const story = askedKeyword || playerText ? null : chapterStoryTalk(p, id);
  if (story && storyEnabled) {
    events.push({ t: 'say', text: story, speaker: def.name, loc: p.loc, actor: p.id, audience: 'self', npcId: id, chapterScene: true, memo: true });
    state.inConversation = true;
    afterAction(state, events, 1);
    return;
  }

  /* ---- tier3 核心因果 NPC：有状态，不是复读机 ---- */
  if (id === 'limubai') {
    /*
     * ★ T-225：问他从前 ⇒ 他的沉默（过往表里他的 `tell`），**不**推进剧情台词的次数。
     * T-223 实测：问「说说你的经历」，他答「你身上有血腥气」—— 像没听见。沉默至少是听见了、不肯说（悬念照旧不交代）。
     * 传功那一刻（交代完旧案、还没得授）照常传，不让一句问话把它挡掉。
     */
    const silentTell = playerText && asksAboutPast(playerText) && !(p.flags.chapter1?.caseReported === true && !p.flags.taught)
      ? pastOf(w, id)?.tell : undefined;
    /*
     * ★ **T-226（AnSen 2026-10-04 裁决：李慕白接 AI）**：**打字问话**挂占位交给 dialogue-runner，
     * 兜底就是这一轮规则层本来要说的那句。按钮搭话、第 4 次旧案提示、传功仍是写死的剧情节拍（不经 AI）。
     * 上一轮规则层说出口的那句随占位带出（`priorLine`），AI 才知道自己刚说了什么。
     */
    /* ★ T-228：他记得的「从前几次聊过的」（3 刻以内的已在对话历史里，不重复）；这一句聊完再记 */
    const lmbEarlier = playerText ? chatMemoLinesFor(w, p, id, w.tick, w.tick - PRIOR_LINE_MAX_AGE) : [];
    let lmbHeld = true;   /* 走 AI ⇒ 他接了话；剧情句 / 沉默 ⇒ 算没细说 */
    const noteLmb = (): void => {
      const lmbKey = playerText ? chatMemoKeyOf(playerText, askedKeyword?.topic ?? null, asksAboutPast(playerText)) : null;
      if (playerText) recordChatMemo(p, id, lmbKey!, lmbHeld, w.tick, memoExists);
      /* ★ T-233：他也有「一场」—— 只记账（打字问话计次、话题闭集键），满 8 次本场结束并上报；不改他说什么 */
      noteCoreSessionTurn(w, p.id, id, st.loc, lmbKey, lmbHeld);
    };
    const toAi = (ruleReply: string): void => {
      const prior = limubaiPriorLine(w, p.id);
      lmbHeld = false;
      events.push({
        t: 'sys', text: '（他看了你一眼，没有立刻开口。）',
        loc: p.loc, actor: p.id, audience: 'self', npcId: id,
        freeDialogue: {
          playerText, ruleReply, historyKey: p.id + '|' + id,
          ...(prior ? { priorLine: prior } : {}), ...(lmbEarlier.length ? { earlier: lmbEarlier } : {})
        }
      });
    };
    /* Only the actual recipient of his teaching has heard his name and instruction.
       A vague question refers to the teaching only while that scene is the prior line. */
    const taughtByLimubai = p.flags.taught === true && p.flags.chapter1?.oralSource === 'limubai';
    const asksName = /(?:你|您|前辈).{0,6}(?:叫(?:什么|啥)|姓名|名讳|尊姓|是谁)|(?:敢问|请问).{0,4}(?:尊姓|名讳)/.test(playerText);
    const asksTeaching = /口诀|传功|授功|参悟/.test(playerText)
      || (limubaiJustTaught(w, p.id) && /(?:怎么回事|怎么了|什么意思)/.test(playerText));
    const groundedReply = taughtByLimubai && asksName ? '“李慕白。”'
      : taughtByLimubai && asksTeaching ? (p.arts.includes('yin_qi_jue')
        ? '“口诀既已参悟，往后还须自己勤练。”'
        : '“那四句口诀，先参悟明白，再自己练。”') : null;
    if (groundedReply) {
      if (state.freeDialogue === true) toAi(groundedReply);
      else {
        events.push({ t: 'say', text: groundedReply, loc: p.loc, speaker: def.name, actor: p.id, audience: 'self', npcId: id });
        noteLimubaiLine(w, p.id, groundedReply);
      }
      noteLmb();
      state.inConversation = true;
      afterAction(state, events, 1);
      return;
    }
    if (silentTell) {
      if (state.freeDialogue === true) toAi(silentTell);
      else events.push({ t: 'sys', text: silentTell, loc: p.loc, actor: p.id, audience: 'self', npcId: id });
      lmbHeld = true;   /* 问从前：兜底是沉默，AI 也只会回避 —— 记成没细说 */
      noteLmb();
      state.inConversation = true;
      afterAction(state, events, 1);
      return;
    }
    // Free text is a reply or question, not a request to consume the next scripted beat.
    // The case-report teaching gate remains authoritative and still takes precedence.
    if (playerText && !(p.flags.chapter1?.caseReported === true && !p.flags.taught)) {
      const ruleReply = /学剑|剑术|剑法|练剑|学艺/.test(playerText) ? '“学剑须循规矩，不能凭一句话就传授。”'
        : /[?？]|为什么|为何|什么|怎么|如何|哪里|哪儿|谁|几时|何时/.test(playerText)
        ? '“你问的这件事，我一时说不清。”' : '“嗯，我听见了。”';
      if (state.freeDialogue === true) toAi(ruleReply);
      else events.push({ t:'say', text:ruleReply, loc:p.loc, speaker:def.name, actor:p.id, audience:'self', npcId:id });
      noteLmb();
      state.inConversation = true;
      afterAction(state, events, 1);
      return;
    }
    p.flags.limubai = (p.flags.limubai ?? 0) + 1;
    const n = p.flags.limubai;
    /*
     * ★ **T-171：传功的门 =「交代完旧案、他听说了你」**（AnSen 2026-10-01 裁决）。
     *
     * 旧门是 `n === 4`：点满四下就教，不看前因、也不看说了什么（审查 P0-2）。
     * 现在的门只看一件**规则层的事实**：`flags.chapter1.caseReported`（当面向王掌柜交代过商队旧案）。
     * 旧案的证词里写着「伤者亲眼见青衣人斩开捆人的绳索」—— 他救过那批人；你把案子查到底，
     * 他就听说了你（王掌柜交代时那句桥：「破庙那位，怕是也该听说了」）。
     * 于是交代之后**下一次**搭话就传功，第几次无所谓；没交代 ⇒ 说多少遍也不传。
     * 数值口径不变（D-107：传功只写得授）。
     */
    const heardOfYou = p.flags.chapter1?.caseReported === true;

    if (heardOfYou && !p.flags.taught) {
      p.flags.taught = true;
      noteOralSource(p, 'limubai');
      const taughtLine = '“你查官道的事，我听说了。”他看了一眼四周，压低声音念了四句口诀，念完就别过头去，像是怕被人看见与你说过话。';
      events.push({ t: 'say', text: taughtLine, loc: p.loc, speaker: def.name, actor: p.id, audience: 'self', npcId: id });
      noteLimubaiLine(w, p.id, taughtLine);
      events.push({ t: 'epic', text: '他忽然抬手，用剑鞘在你肩上按了一下。', loc: p.loc, actor: p.id, npcId: id, memo: true });
      events.push({
        t: 'epic',
        text: '"气要走这儿，不是那儿。"——他说完就闭上了眼。你丹田里像被谁挪开了一块石头。',
        loc: p.loc, actor: p.id, npcId: id, memo: true
      });
      /* ★ T-198：青衣客到这一刻才报名姓 */
      events.push({ t: 'sys', text: LIMUBAI_INTRO, loc: p.loc, actor: p.id, audience: 'self', npcId: id, memo: true });
      /*
       * ★ **M7-02：传功只写「得授」（`flags.taught`），不再给修为、也不再给属性。**
       *
       * 老口径在这里给 `gainCult(120)` + 内力上限 +10。那 120 点修为会把一个凡人
       * **直接推过炼气门槛**（`REALM_COST[0]` 只有 30），于是 M7-02 要立的
       * 「学功法 → 修为满 → 服引气丹 → 冲关」四步里，最后一步形同虚设。
       *
       * 属性收益归 `learn`（《引气诀》本身给内力 +10，见 data/gongfa.ts）；
       * 传功只负责"他教过你"这一件事 —— 资格与收益分开，是 D-020 起就定的口径。
       * 取舍见 DECISIONS **D-107** 与规格 `docs/M7-CHAPTER1-SPEC.md` §2.4。
       */
      events.push({
        t: 'sys',
        /* ★ T-173：旧句「先自己练起来」—— 紧接着去打坐会被拒（还没参悟成功法），读起来前后矛盾。
           与 encounter.ts 的同类句（「先把它学会，再自己练起来」）对齐，并点名下一步。 */
        text: '口诀你听懂了，可丹田里那口气还沉不下去 —— 先把它参悟成功法，再自己练起来。',
        loc: p.loc, actor: p.id, npcId: id
      });
    } else {
      /* 台词全部来自 npc-dialogue（Response Provider 唯一边界）。
         私人对话：显式标 self（理由见文件头）。 */
      /* ★ T-171：旧案没交代、也没从别处得授 ⇒ 第 4 句点一下那桩旧案（之后照旧沉默） */
      const caseOpen = storyEnabled && !heardOfYou && p.flags.taught !== true;
      const line = limubaiLine(n, p.loc, caseOpen);
      /* ★ T-226：打字问话 ⇒ AI（兜底 = 这句）；但第 4 次的旧案提示是剧情节拍，照旧规则层说，不让 AI 改掉 */
      if (playerText && state.freeDialogue === true && !(n === 4 && caseOpen)) {
        toAi(line);
        noteLmb();
        state.inConversation = true;
        afterAction(state, events, 1);
        return;
      }
      events.push({ t: 'say', text: line, loc: p.loc, speaker: def.name, actor: p.id, audience: 'self', npcId: id });
      noteLimubaiLine(w, p.id, line);
      /*
       * ★ **M7-05：指向宗门的桥**（规格 §11.1 的决定）。
       *
       * 得授之后、且已经走到**第 6 级（炼气）**的人再跟他说话，他会补一句往北的指路 ——
       * 第 7 级（青云山收徒）因此有一条**文本上的来路**，而不是凭空冒出来一个弟子。
       *
       * ⚠️ 三道边界（都不是可选的）：
       *   ① 门是 `stageOf(p) >= 6`：**parity 探针的玩家 stage = 0，够不到** ⇒ 零行为变化；
       *   ② 它**只加一句 `self` 台词** —— 不改位置、不写世界事实、不碰 `flags`；
       *   ③ 因此**不必**动 `world-tick.ts`（AGENTS §十三 点名的共用热点文件）。
       */
      if (p.flags.taught === true && stageOf(p) >= 6) {
        events.push({
          t: 'sys',
          text: '你要走时，他忽然补了一句：“往北去。山上有收人的地方。”',
          loc: p.loc, actor: p.id, audience: 'self', npcId: id
        });
      }
    }
    noteLmb();                     /* ★ T-228 */
    state.inConversation = true;   /* ★ T-177：交谈中不插环境白描 */
    afterAction(state, events, 1);
    return;
  }

  /* ---- ★ M7-08：考核长老 —— 问心 / 入宗（写死分支，与李慕白同档） ----
   *
   * 为什么它**不能**走 `npcReply`：问心的两问、入宗的五幕、三件信物，
   * 都是**规则层已定的事实**，不是"他今天想说什么"。走规则应答等于让台词
   * 与"发不发牌"解耦 —— 玩家会看到他说了问心的话，包里却什么都没有。
   *
   * ⚠️ 段落的判定全在 `sect-trial.zhanglaoPlan()`（纯函数：`stageOf` + 背包信物），
   * 这里只负责**渲染**（谁说的、给谁看、要不要记行迹）。判据与文案分开，
   * 与 M7-02 的 `breakThroughWithPill` 是同一条手法。
   *
   * ⚠️ 本支**在 AI 分支之前**返回 ⇒ 长老的按钮交谈**永远走脚本**（规格 §6.2）。
   * 于是 `state.freeDialogue` / `state.ambientChat` 对他一律不生效，
   * "AI 宣布你已通过"在结构上不可能写到 `p.items`。
   */
  if (id === ZHANGLAO_ID) {
    /* ★ T-198：头一回到他跟前 ⇒ 知道了他是谁（从旁人口中） */
    if (seen === 1) {
      const intro = introLineOf(w, id);
      if (intro) events.push({ t: 'sys', text: intro, loc: p.loc, actor: p.id, audience: 'self', npcId: id });
    }
    const plan = zhanglaoPlan(p);
    const sceneStart = events.length;
    for (const step of plan.steps) {
      if (step.k === 'say') {
        events.push({
          t: 'say', text: step.text,
          loc: p.loc, speaker: def.name, actor: p.id, audience: 'self', npcId: id
        });
      } else if (step.k === 'mine') {
        /* 玩家的答话由脚本给定（第一问按出身、入宗报名字；★ T-180：第二问不在这里 ——
           由玩家在人物卡里自己选，见 `chapter1.handleChapterTalk`）。
           形状与自由输入的回收一致（`你道："…"`），读起来是一次真对话。 */
        events.push({
          t: 'say', text: '你道："' + step.text + '"',
          loc: p.loc, actor: p.id, audience: 'self', npcId: id
        });
      } else if (step.k === 'nar') {
        events.push({
          t: 'sys', text: step.text,
          loc: p.loc, actor: p.id, audience: 'self', npcId: id
        });
      } else if (step.k === 'epic') {
        events.push({
          t: 'epic', text: step.text,
          loc: p.loc, actor: p.id, audience: 'self', npcId: id, memo: true
        });
      } else {
        /* ★ 现场交付：**唯一**写 `p.items` 的地方（AI 路径碰不到这里）。 */
        addItem(p, step.item, 1);
        events.push({
          t: 'good', text: '得物：' + step.item,
          loc: p.loc, actor: p.id, audience: 'self', npcId: id, memo: true
        });
      }
    }
    for (const e of events.slice(sceneStart)) if (e.actor === p.id && e.audience === 'self') e.chapterScene = true;
    if (plan.act === 'induct') events.push(sectAdmissionEvent(p));
    if (plan.broadcast) {
      /* 同地点第三人称广播：旁观者看到的是一场入门礼，不是"你……"的句子。 */
      /* ★ T-173：广播里点的是他自己的名字（「长老向某某拱了拱手」），本人刚亲历过入门礼 ⇒ 只给旁人 */
      events.push({ t: 'sys', text: plan.broadcast, loc: p.loc, actor: p.id, audience: 'scene', othersOnly: true });
    }
    state.inConversation = true;   /* ★ T-177：交谈中不插环境白描 */
    afterAction(state, events, 1);
    return;
  }

  /* ---- tier0~2：规则应答（选句/回声在 npc-dialogue，计数与好感在这里） ---- */
  /* ★ T-177 / D-196：初见的外貌白描**先于**他开口（先看见这个人，再听他说话）。
     此前排在答话之后，读起来是「他说完话，你才注意到他长什么样」。只挪位置，判据与文案不变。 */
  if (seen === 1) {
    /* ★ T-198：初见 ⇒ 先看见他（外貌），再知道他叫什么（自报家门；名字本身就是身份的人不用报） */
    const intro = introLineOf(w, id);
    events.push({ t: 'sys', text: def.desc + (intro ? ' ' + intro : ''), loc: p.loc, actor: p.id, npcId: id });
  }

  /*
   * ★ **T-095：话题优先**（"他听说了一件事，再见面说法就变了"）。
   *
   * 他心里挂着一件有台词的事、而且还没对这名玩家说过 ⇒ 这一轮说它（按生熟取句），
   * 并记下"已对你说过这件事"（同一件事只说一次；同一类事再次发生会再说）。
   * 否则照旧从台词库里选。AI 路径（自由对话 / 闲聊）拿它当兜底台词 —— 同一个 `d.reply`。
   * ⚠️ 采用话题句时**不推进** `st.last`：台词轮换的位置属于日常台词，不该被一件事打乱。
   */
  /*
   * ★ **T-178 / D-197：关键词接话** —— 玩家问到点子上（破庙 / 青衣 / 旧案 / 黑风寨 …），他就答那件事。
   * 排在「他听说的新鲜事」之前：问的是破庙、答的却是别处的新闻，就是「打的字没人听」（审查 P1-3）。
   * 这一轮用了关键词 ⇒ 新鲜事**不记已说**（下次再说）。纯读，不掷随机数。
   */
  /* ★ T-192 / D-208：话题表没命中、而玩家问的是他从前 ⇒ 他说自己的过往（同一形状，后续分支一视同仁） */
  // A place name in an answer is not a new question about that place.
  const answering = turn.kind === 'answer' && !actionFacts;
  const keyword = answering ? null : askedKeyword ?? (playerText ? pastReplyFor(w, id, playerText) : null);
  // Other characters become known on the first valid talk; Li Mubai has his own later disclosure gate above.
  const ownName = !keyword && asksNpcName(playerText) ? '“叫我' + def.name.split('·').at(-1)! + '便是。”' : null;
  // For a specific location follow-up use a rule-backed answer, or admit it is unknown.
  const referentialPlace = /^(?:请问)?(?:你|您|前辈|阁下)(?:刚说|刚才说|刚刚说|方才说|刚才提到)[^？?]{0,24}(?:哪一处|哪里|哪儿|哪边|什么地方)[？?。！!\s]*$/.test(playerText);
  const unclearPlace = referentialPlace && !keyword && !ownName && !actionFacts
    ? '“你问的地方，我一时说不清。”' : null;
  // Do not consume a fresh topic or fortune while the player answers this NPC's question.
  const answerTurn = answering && !ownName && !unclearPlace;
  const candidateTopic = keyword || ownName || unclearPlace || answerTurn || (!turn.unsolicited && !turn.news) ? null : topicReplyFor(w, id, p);
  const topic = turn.newsScope === 'woods' && candidateTopic && !['beast_threat','beast_threat_cleared'].includes(candidateTopic.topic) ? null : candidateTopic;
  if (topic) p.flags.heardTopic = { ...(p.flags.heardTopic ?? {}), [topic.flagKey]: topic.sourceEventId };
  /*
   * ★ **SOC / T-158：他正在跟人说的那件事** —— 玩家问到点子上（关键词命中）时，
   * 他用**他自己在这场戏里的那句话**回答，而不是日常台词。
   *
   * 优先级与 T-095 的话题**并列**：知识话题（更具体）优先，场景次之；
   * 两者的取舍相同 —— **有更具体的那句就不掷日常台词、也不推进 `st.last`**
   * （台词轮换的位置属于日常台词）。于是"他正在气头上，你再问，他还是那句话"是**一致**的。
   *
   * ⚠️ 只在**他确实在场**（此地的活动场景里有点名他）时成立；世界没有场景时（parity 路径 /
   * 无场景的世界）这一行是**纯 no-op**，随机序列与改动前逐字节相同（有定向断言）。
   */
  const sceneLine = topic || keyword || ownName || unclearPlace || answerTurn ? null : socialSceneReplyFor(w, id, p, playerText);
  /*
   * ★ **T-191 / D-210：他撞上的那桩机缘** —— 这是他这辈子最近最大的事，排在近况之前；
   * 比关键词 / 话题 / 眼前这场戏靠后（那些是玩家问的、或更具体的）。每位玩家只听一次（真讲出口才记）。
   * 没有机缘的世界（含 parity）⇒ 恒 null。
   */
  /* ★ STORY-THREAD-B2：他认得你手里的主线线头（奇遇碰上的）⇒ 主动说那一句；排在机缘之前、其余更具体的话之后；说出口才记 */
  const bridgeHit = !storyEnabled || topic || sceneLine || keyword || ownName || unclearPlace || answerTurn || !turn.unsolicited ? null : bridgeReplyFor(p, id);
  /* ★ STORY-THREAD-B7：支线下一拍与线头回应同一个槽位（一轮一事）；线头回应优先 */
  const threadHit = !storyEnabled || bridgeHit || topic || sceneLine || keyword || ownName || unclearPlace || answerTurn || !turn.unsolicited ? null : threadReplyFor(w, p, id);
  const bridgeTalk = bridgeHit ?? (threadHit ? { id: threadHit.id, line: threadHit.line } : null);
  const fortune = bridgeTalk || topic || sceneLine || keyword || ownName || unclearPlace || answerTurn || !turn.unsolicited ? null : fortuneTaleLineFor(w, id, p);
  /*
   * ★ **T-181 / D-200：他这几天自己的事**（近况线的最新一拍；只对熟人说、同一拍只说一次）。
   * 排在关键词 / 话题 / 眼前这场戏之后（那些更具体），日常台词之前；与话题句同一条原则：
   * 用它就不推进 `st.last`。没有注入 `now`（parity / 单测）时世界没有近况账 ⇒ 恒 null。
   * 真说出口了才记「已听过」（被心事提及顶替 / 他岔开 / 婉拒 ⇒ 不记，下次再说）。
   */
  const lifeRelation = turn.relationship && !turn.actionRequest && !ownName && !unclearPlace && !answerTurn && w.npcLife?.layer && raw && lifeActiveQuestion(raw) ? lifeRelationsFor(w,id,p).find(r=>{
    const name=npcDefOf(w,r.targetNpcId)?.name;
    return !!name&&raw.includes(name.split('·').at(-1)!);
  }):undefined;
  const lifeFollowUp = topic || sceneLine || keyword || ownName || unclearPlace || answerTurn || turn.actionRequest || bridgeTalk || fortune || lifeRelation || !playerText ? null : state.lifeReplyFor?.(id,playerText);
  const life = topic || sceneLine || keyword || ownName || unclearPlace || answerTurn || turn.actionRequest || bridgeTalk || fortune || lifeRelation || playerText&&!lifeActiveQuestion(playerText) ? null
    : lifeFollowUp?.view ? {line:lifeFollowUp.line,beat:lifeFollowUp.view.beat,view:lifeFollowUp.view}
    : lifeFollowUp || !turn.unsolicited ? null : lifeLineFor(w, id, p);
  /* ★ T-181：当面感知 —— 只在新会话开场、生产路径（注入了真实时间）才判；见 pushAnswer 的开场认人 */
  const nowMs = state.now;
  const d = topic
    ? { reply: topic.line } as ReturnType<typeof npcReply>
    : sceneLine
      ? { reply: sceneLine.line } as ReturnType<typeof npcReply>
      : keyword
        ? { reply: keyword.line, routed: true } as ReturnType<typeof npcReply>   /* ★ T-178：问中了，不让心事提及顶替 */
        : ownName
          ? { reply: ownName, routed:true } as ReturnType<typeof npcReply>
        : unclearPlace
          ? { reply: unclearPlace, routed:true } as ReturnType<typeof npcReply>
        : turn.actionRequest
          ? { reply: '“这件事不能只凭一句话办成。要办理，还得按原来的规矩来。”', routed:true } as ReturnType<typeof npcReply>
        : bridgeTalk
          ? { reply: bridgeTalk.line, routed: true } as ReturnType<typeof npcReply>
        : fortune
          ? { reply: fortune.line } as ReturnType<typeof npcReply>
        : lifeRelation
          ? { reply: lifeRelation.line, routed:true } as ReturnType<typeof npcReply>
        : lifeFollowUp
          ? { reply: lifeFollowUp.line, routed:true } as ReturnType<typeof npcReply>
        : life
          ? { reply: life.line } as ReturnType<typeof npcReply>
          : publicCast && turn.unsolicited ? { reply: def.lines[0]! } as ReturnType<typeof npcReply> : npcReply({
        npcId: id, playerName: p.name,
        ...(playerText ? { text: playerText } : {}),
        ...(state.answeringNpcQuestion ? { answeringNpcQuestion: true } : {}),
        requireGroundedQuestion: turn.kind === 'question',
        lines: def.lines, lastIndex: st.last
      });
  /* ★ T-169：先记下轮换位置 —— 这一轮若由「心事提及」顶替了日常台词，要把它退回去（下面 pushAnswer） */
  const lastBefore = st.last;
  if (d.lineIndex !== undefined) { st.last = d.lineIndex; markNpcChanged(w, id); }   /* ★ PERF-P1 */

  /*
   * ★ **M8：社交层（会话 · 耐心 · 决策）** —— 规则层，**与 AI 开关无关**。
   *
   * 上面几行（话题账、`npcReply` 的随机选句、`st.last`）**一字未动、顺序未动**：
   * 社交层只决定"他怎么接"，不改"发生了什么"（`talked` 计数、话题账、任务发布 / 结算、
   * 好感全都照旧）—— 于是主线 / 支线里"和某人说话"那一级不可能被耐心卡死（D-127 §4）。
   *
   * ```
   * 结束之后又来搭话 ⇒ 碰壁白描（0 次 AI）
   * END_CONVERSATION ⇒ 规则层收尾句（0 次 AI）＋ 可能离场（复用既有移动）
   * 其余            ⇒ 开场认人 ＋ 答话（AI 关：规则台词；AI 开：占位 + SocialCue）＋ 可能的不耐烦提示
   * ```
   */
  /* ★ T-233：这一句的摘要话题键（闭集）—— 进本场记账供结束钩子上报；与下面 T-228 记账是同一个键 */
  const memoKey = playerText ? chatMemoKeyOf(playerText, askedKeyword?.topic ?? null, asksAboutPast(playerText)) : null;
  const groundedAnswer = !!playerText && !!(actionFacts || keyword || unclearPlace || turn.actionRequest || lifeRelation || lifeFollowUp?.resolved || topic || sceneLine);
  const focusedQuestion = turn.kind === 'question' || groundedAnswer;
  // One synchronous social accounting entry for both rule daily answers and ordinary conversation.
  function advanceSocialTurn(options: Parameters<typeof takeSocialTurn>[4]) {
    return takeSocialTurn(w, p, id, playerText, options);
  }
  const social = advanceSocialTurn({ pendingReveal: topic !== null, memoKey, hasMetBefore: seen > 1 });
  const decision = social.verdict.decision;
  const peerFarewell=!!configuredSectPeer(id)&&/告辞|再见|先走|不接|不帮|不得闲/.test(playerText);
  if(peerFarewell)closePeerInvitation(p,w,'farewell',id);
  /* ★ T-228：他记得的「这次会面之前」聊过的几件（这次会面里聊的已在对话历史里）。先渲染、聊完再记 */
  const earlier = playerText ? chatMemoLinesFor(w, p, id, w.tick, social.session.startedAt) : [];

  /* ★ GUIDE-CLUE-01 修订：行动事实（问路等）**不顶替收尾句** —— 收尾轮必须有界模板（M8-05 D①）。
     只有"会话已结束后再来问"才让事实照答（问路随时可问）。 */
  if (groundedAnswer && !configuredSectPeer(id) && (social.verdict.afterEnd || decision === 'END_CONVERSATION' || decision === 'REFUSE' || decision === 'DEFLECT')) {
    // Keep social accounting/departure intact; an authorized rule answer needs no AI turn.
    events.push({t:'say',text:actionFacts?.line ?? d.reply,speaker:def.name,npcId:id,actor:p.id,loc:p.loc,audience:'self'});
    if(life?.view)markLifeHeard(p,id,life.beat,life.view);
  } else if (askedKeyword && (
    (actionFacts && social.verdict.afterEnd)
    || (!actionFacts && (askedKeyword.topic === 'sect_process' || KEYWORD_TOPICS.some(t => t.key === askedKeyword.topic)))
  ) && (social.verdict.afterEnd || decision === 'END_CONVERSATION' || decision === 'REFUSE' || decision === 'DEFLECT')) {
    // Public, rule-backed questions remain answerable after small talk has ended.
    events.push({ t: 'say', text: askedKeyword.line, speaker: def.name, loc: p.loc, actor: p.id, npcId: id, audience: 'self', memo: true });
  } else if (social.verdict.afterEnd && decision !== 'REVEAL') {
    /* 结束之后又来搭话：他不接（白描，只给本人看）。不重开会话、不耗耐心、不调 AI。 */
    events.push({
      t: 'sys', text: brushOffLineOf(w, social, def.name),
      loc: p.loc, actor: p.id, audience: 'self', npcId: id, presentation: true
    });
  } else if (decision === 'END_CONVERSATION') {
    /* 规则层收尾：他说的最后一句（与规则答话同形：`⟨名字⟩ …` · scene） */
    events.push({
      t: 'say', text: '⟨' + def.name + '⟩ ' + closingLineOf(w, social),
      loc: p.loc, speaker: def.name, npcId: id, audience: 'scene'
    });
  } else {
    pushAnswer();
  }
  if (playerText && (social.verdict.afterEnd || decision === 'END_CONVERSATION')) {
    events.push({t:'sys',text:'本场交谈已结束。已知事实仍可查询，闲聊请稍后再来。',loc:p.loc,actor:p.id,npcId:id,audience:'self',presentation:true});
  }
  if (decision === 'END_CONVERSATION' && !social.verdict.afterEnd) {
    /* M8-06：回答保护只替换台词，不吞掉原本的离场；坐商仍留在铺子里。 */
    const plan = shouldDepartAfterConversation(w, id, social.session.startedAt);
    if (plan) {
      for (const e of departAfterConversation(w, id, plan)) events.push(e);
      markSocialDeparted(w, p.id, id);
    }
  }

  function pushAnswer(): void {
    if(id==='wangzhanggui'&&declinesInnPrice(playerText)&&decision!=='REFUSE'&&decision!=='DEFLECT'){
      events.push({t:'say',text:'好，先不谈价钱。想问别的，你慢慢说。',speaker:def!.name,npcId:id,actor:p.id,loc:p.loc,audience:'self',dialogueFinal:true});return;
    }
    const peerPermitted=!!configuredSectPeer(id)&&!social.verdict.afterEnd&&decision!=='REFUSE'&&decision!=='DEFLECT'&&!peerFarewell;
    if(peerPermitted)peerChatOffer(state,id,playerText,events);
    const peerResult=peerPermitted&&(!keyword||/当值|忙什么|帮忙|什么事/.test(playerText))?peerResultLine(w,p,id):null;
    if(peerResult){
      events.push({t:'say',text:peerResult.line,speaker:def!.name,npcId:id,actor:p.id,loc:p.loc,audience:'self',sectPeerRuleReply:'result'});
      markPeerResultSaid(w,p,peerResult);return;
    }
    /* 开场认人（新会话第一轮、关系够了才有）：点头 / 招呼（+ 提起一件旧事）/ 冷脸 */
    /* ★ T-181：隔了够久再见（或入宗后头一回见熟人）⇒ 他先认出你，这一句顶替寻常的招呼。
       不另叠「新会话」前提：两种情形本身都是一次性的（见面即更新 metAt / disciple），
       而空服冻结时世界刻不走、会话未必过期 —— 叠上它，隔了两天的人反而认不出你。 */
    const reunion = !focusedQuestion && seen > 1 && !woke && nowMs !== undefined ? reunionLineFor(w, id, p, nowMs) : null;
    const pledgeReunion = !!reunion && !!p.flags.questLog?.some(q=>q.pledge?.sourceNpcId===id&&q.pledge.playerId===p.id);
    /* ★ C2-59b：名单内旧识的专线台词挂标记 ⇒ 走自己那份 AI 子模板与审核（名单外不挂，行为一个字不改） */
    const reunionVoice = reunion && !pledgeReunion && nowMs !== undefined ? reunionVoiceOf(w, id, p, nowMs) : null;
    /* ★ T-193：刚被叫醒 ⇒ 他那句抱怨就是这一轮的开场招呼（排在初见的外貌白描之后） */
    const greet = woke ? { spoken: wokeGrumble! } : focusedQuestion ? null : reunion ? { spoken: reunion } : greetLineOf(w, social, def!.name);
    if (greet?.spoken) {
      events.push({
        t: 'say', text: '⟨' + def!.name + '⟩ ' + greet.spoken,
        loc: p.loc, speaker: def!.name, npcId: id, audience: pledgeReunion ? 'self' : 'scene',
        ...(pledgeReunion ? {actor:p.id,dialogueFinal:true,pledgePrivate:true as const} : {presentation:true as const}),
        ...(reunionVoice ? { reunionVoice: { npcId: id, scene: reunionVoice.scene, ownerId: p.id } } : {})
      });
    } else if (greet?.narration) {
      events.push({
        t: 'sys', text: greet.narration,
        loc: p.loc, actor: p.id, audience: 'self', npcId: id, presentation: true
      });
    }
    /*
     * ★ **T-130：他主动提一句与"你该做的事"相关的** —— **只提及，不发布**。
     *
     * 三条讲究：
     *   ① 只在**新会话开场**说（`isNewSession` ⇒ 一次会话至多一句），且同一位对同一名玩家
     *      **一个世界日至多一次**（`markMentioned`；纯展示的内存账，不进存档）；
     *   ② **不写任务簿、不占委托名额** —— 它是一句话，不是一条委托（"NPC 不是任务板"）；
     *      ★ T-169 起它**顶替**本轮的日常台词（见下），因此与日常台词一样走答话通道；
     *   ③ 台词来自线表的 `mention`（规则文本），**不经 AI、不解析任何文案**；
     *      只有被那一级点名的 NPC 会说（`mentionLineOf` 按 `npcId` 判）。
     * ⚠️ 刻意**不要求关系够**：第 1 级的"破庙那位"正是第一次搭话时该听到的话。
     */
    /* REVEAL 且没有现成话题句：他压低声音说一件**他确实知道**的事（T-092 隐私读口）；
       他什么都不知道 ⇒ 照常答话（不做"凑近了却没话说"的姿态）。 */
    const reveal = (turn.unsolicited || turn.news && !turn.newsScope) && !publicCast && decision === 'REVEAL' && !topic && !keyword && !ownName && !unclearPlace && !answerTurn && !lifeRelation ? revealLineOf(w, id, p.id) : null;   /* ★ T-178：问中了就答所问 */
    /*
     * ★ **T-169：提及顶替日常台词，而不是叠在它前面**（一次交谈只出一句他的话）。
     *
     * 旧做法是先推一条提及（展示通道）、再照常说一句随机日常台词 ⇒ 王掌柜开口就是
     * 「北边破庙里那位……」紧跟「住店五十文，酒另算」，两句各说各的（审查 P1-1；
     * AnSen 同一天的原话：「沉吟了一下，下文是其他的？」）。T-169 让五位支线发布者第一次搭话
     * 也走提及（心事），叠加只会更多。现在：本轮本来要说的是**日常轮换台词**时，由提及顶替它；
     * 有更具体的那句（话题 / 场景 / 透露 / 玩家问到点子上的关键词路由）或他要拒绝 / 岔开时，不顶替、也不记账（改天再提）。
     * 顶替后它就是本轮的答话：照常过 `socialReplyText`（反问会接在后面）、AI 开着时作为底稿交给 AI
     * （AI 只改措辞，铁律 3）；轮换位置退回去 —— 与「采用话题句时不推进 `st.last`」同一条原则。
     * 其余讲究不变：只在**新会话开场**、同一位对同一名玩家一个世界日至多一次（`markMentioned`）、
     * 不写任务簿、台词来自线表、只有被点名的那位会说。
     */
    const mentionable = turn.unsolicited && social.isNewSession && !topic && !sceneLine && !reveal && d.routed !== true
      && decision !== 'REFUSE' && decision !== 'DEFLECT';
    const mention = mentionable ? mentionLineOf(p, id) : null;
    const useMention = mention !== null && markMentioned(w, p.id, id);
    if (useMention && st!.last !== lastBefore) { st!.last = lastBefore; markNpcChanged(w, id); }
    /*
     * ★ **T-189 / D-302：未了之事** —— 他托过你、你还没办完（或刚办完）⇒ 开场提一句。
     * 与 T-130 提及同一个槽位、排在它之后：同样只在新会话开场、同样顶替日常台词（轮换位置退回去）、
     * 同样让位给更具体的那句；同一件事同一世界日只提一次（展示账在 unfinished-matters 里）。
     * 只读任务账（questLog / 线表阶段），不写；台词是模板，**不走 AI**（下面直接按规则台词出）。
     */
    const unfinished = mentionable && !useMention && !actionFacts ? unfinishedLineFor(w, p, id) : null;
    if (unfinished) {
      markUnfinishedSaid(w, p, id, unfinished);
      if (st!.last !== lastBefore) { st!.last = lastBefore; markNpcChanged(w, id); }
    }
    const offered = mentionable&&!useMention&&!unfinished&&!playerText&&isLifeDialogueNpc(id)?chatOfferFor(w,p,id):null;
    const offeredLine=offered&&mayMentionChatOffer(w,p,id,offered.questIds)?offered.line:null;
    const reply = actionFacts?.line ?? reveal ?? (useMention ? socialReplyText(w, social, mention!)
      : unfinished ? socialReplyText(w, social, unfinished.line)
      : offeredLine ? socialReplyText(w, social, offeredLine) : focusedQuestion && decision === 'ASK_BACK' ? d.reply : socialReplyText(w, social, d.reply));
    /* ★ T-181：近况真说出口了（没被提及 / 透露顶替，他也没岔开、婉拒）才记已听过 */
    if (life && !actionFacts && !reveal && !useMention && !unfinished && !offeredLine && decision !== 'REFUSE' && decision !== 'DEFLECT') markLifeHeard(p, id, life.beat, life.view);
    /* ★ T-191：机缘同理 —— 真讲出口了才记；装配层开着 AI ⇒ 占位 + 标记，唯一的回答由 runner 带外补上 */
    if (bridgeTalk && !reveal && !useMention && !unfinished && decision !== 'REFUSE' && decision !== 'DEFLECT') { if (threadHit) advanceThread(p, w, threadHit); else markBridgeSaid(p, bridgeTalk.id); }
    const telling = fortune !== null && !reveal && !useMention && !unfinished && decision !== 'REFUSE' && decision !== 'DEFLECT';
    if (telling) markTaleHeard(w, fortune!.key, p.id);
    if (telling && state.fortuneTale === true) {
      events.push({
        t: 'sys', text: FORTUNE_TALE_PLACEHOLDER,
        loc: p.loc, actor: p.id, audience: 'self', npcId: id,
        fortuneTale: { key: fortune!.key, ruleReply: reply }
      });
    } else if (unfinished || offeredLine) {
      /* ★ T-189：模板原样出（零 AI）；托付是玩家私事 ⇒ 只给本人看 */
      events.push({ t: 'say', text: (firstStory ? firstStory + '\n' : '') + reply, speaker: def!.name, npcId: id, actor: p.id, loc: p.loc, audience: 'self' });
    } else {
      pushReply(reply);
    }
    if (social.cue) {
      events.push({
        t: 'sys', text: impatienceCueOf(social, def!.name),
        loc: p.loc, actor: p.id, audience: 'self', npcId: id, presentation: true
      });
    }
  }

  function pushReply(ruleReply: string): void {
    if(!firstStory&&!actionFacts&&!keyword&&!topic&&!sceneLine)ruleReply=ordinaryGreetingReply(playerText)??ruleReply;
    if (actionFacts?.ruleOnly || (turn.news && !turn.newsScope) || ownName || unclearPlace || (referentialPlace && !!keyword)
        || (answerTurn && d.routed === true && !state.freeDialogue && !state.ambientChat)) {
      events.push({t:'say',text:(firstStory ? firstStory + '\n' : '') + ruleReply,speaker:def!.name,npcId:id,actor:p.id,loc:p.loc,audience:'self',...(actionFacts?.ruleOnly?{dialogueFinal:true as const}:{})});
      return;
    }
    // A owns exact disclosure accounting. B may enable polishing after wiring a final-delivery callback.
    if(life?.view||lifeRelation||lifeFollowUp){
      events.push({t:'say',text:ruleReply,speaker:def!.name,npcId:id,actor:p.id,loc:p.loc,audience:'self'});
      return;
    }
    // This slice enables public author content, not a new free/ambient AI capability.
    // Existing fortune has already taken its separately authorized D-207 marker branch.
    if (publicCast && !(state.ambientChat === true && isAmbientChatNpc(id))) {
      events.push({ t: 'say', text: ruleReply, speaker: def!.name, npcId: id, actor: p.id, loc: p.loc, audience: 'self' });
      return;
    }
    if(configuredSectPeer(id)&&keyword&&!social.verdict.afterEnd&&decision!=='REFUSE'&&decision!=='DEFLECT'){
      events.push({t:'say',text:ruleReply,speaker:def!.name,npcId:id,actor:p.id,loc:p.loc,audience:'self',
        ...(['sect_peer_duty','sect_peer_busy'].includes(keyword.topic)?{sectPeerRuleReply:'duty' as const}:{})});return;
    }
    if (keyword && !topic && !sceneLine && ['jiuan', 'yaoxiang', 'fengfu', 'sect_process'].includes(keyword.topic)) {
      events.push({ t: 'say', text: (firstStory ? firstStory + '\n' : '') + keyword.line, speaker: def!.name, npcId: id, actor: p.id, loc: p.loc, audience: 'self', memo: true });
      return;
    }
    if (firstStory) {
      events.push({ t: 'say', text: firstStory + '\n' + ruleReply, speaker: def!.name, npcId: id, actor: p.id, loc: p.loc, audience: 'self', memo: true });
      return;
    }
    /*
     * ★ **T-081：重要 NPC 的自由对话（异步）**。
     *
     * 判据只看**注入的布尔** `state.freeDialogue`（装配层判：链路开着 + 这位够格）——
     * 领域层不读 env、也不认识 AI runner。
     *
     * 于是这里产出的是**一条占位白描**（`sys`，无 speaker ⇒ audience 兜底成 self），
     * 并把**已经算好的规则兜底台词**随事件带出（`freeDialogue`）：
     *
     * ```
     * 本次响应：  玩家回声 + 「（他沉吟了一下…）」
     * 随后（带外）：唯一一条 NPC 回答 —— 成功 = AI 文本；失败 / 超时 / 在飞 = 上面那句兜底
     * ```
     *
     * ⚠️ 为什么**不**在这里先推规则台词：那样玩家会先看到完整台词、几秒后又多一条 AI 回答
     * ——"一次交谈两条回答"正是用户点名的坏法。占位白描不是回答，它只是"他在想"。
     *
     * ★ M8：兜底台词是**已按社交决策改写过的**那一句（岔开 / 婉拒 / 反问），
     * 并带上 `social`（AI 只负责把已经决定的事说得像人）。
     *
     * ★ **T-124：按钮交谈也走 AI**。此前两支都要求 `playerText` 非空 ⇒ 点按钮永远只出规则台词。
     * 现在没打字 = "上前搭话"（`BUTTON_TALK_INTENT`）：AI 就着那句规则台词、时辰、他手上的事、
     * 交情与旧事说一句当下的话；失败 / 超时 ⇒ 仍是那句规则台词（兜底不变）。
     * 判据仍是装配层注入的两个布尔 —— AI 关着 / 不在名单里的人 ⇒ 下面第三支，**逐字节不变**。
     */
    const aiText = playerText || BUTTON_TALK_INTENT;
    const expressionCue=socialCueOf(social);
    if (focusedQuestion) {
      // Keep the original knowledge cap and session accounting; describe only what was delivered.
      if(expressionCue.decision==='ASK_BACK')expressionCue.decision='ANSWER';
      delete expressionCue.opener;delete expressionCue.recall;
    }
    // Both paths share one Ambient payload; public cast can only use its reviewed exception.
    function pushAmbientReply():void {
      events.push({
        t: 'sys',
        text: AMBIENT_PLACEHOLDER,
        loc: p.loc, actor: p.id, audience: 'self', npcId: id,
        ambientChat: {
          playerText: aiText, ruleReply,
          turn: social.session.turnCount, maxTurns: social.session.budget,
          social: expressionCue,
          historyKey: p.id + '|' + id,
          /* ★ T-230：比自由应答少带一句，仍只读既有规则摘要 */
          ...(earlier.length ? { earlier: earlier.slice(0, CHAT_MEMO.maxLinesInAmbient) } : {})
        }
      });
    }
    if (state.freeDialogue === true) {
      if(publicCast){pushAmbientReply();return;}
      events.push({
        t: 'sys',
        text: '（他沉吟了一下，似乎在斟酌。）',
        loc: p.loc, actor: p.id, audience: 'self', npcId: id,
        /* ★ T-228：earlier 只给自由应答；闲聊链路（D-098）不接长期记忆 */
        freeDialogue: { playerText: aiText, ruleReply, historyKey: p.id + '|' + id, social: expressionCue, ...(earlier.length ? { earlier } : {}) }
      });
    } else if (state.ambientChat === true) {
      /*
       * ★ **T-087：Ambient Chat（普通 NPC 的轻量闲聊）**。
       *
       * 与上面那一支**判据不同**（那个是 tier2，这个是显式名单），与下面那一支**出口不同**
       * （那个直接出规则台词，这个出占位白描 + 带外回答）。三支互斥，读起来就是一张表。
       *
       * ★ M8：T-087 的"固定 3 轮 + 第 3 轮 AI 回答后规则收尾"已由社交层取代 ——
       * 走到这里的**一定是答话轮**（收尾 / 碰壁在上面已经由规则层处理、0 次 AI），
       * `turn` / `maxTurns` 取自会话（第几次交互 / 这次会话的预算），只供对端约束语气。
       */
      pushAmbientReply();
    } else {
      /* ★ T-089（F-1）：NPC 规则应答**显式** scene（此前靠 speaker 启发式兜底） */
      events.push({ t: 'say', text: '⟨' + def!.name + '⟩ ' + ruleReply, loc: p.loc, speaker: def!.name, npcId: id, audience: 'scene' });
    }
  }

  /* ★ T-228：记下这一句聊了什么（闭集话题，不存原话）；碰壁那种「结束后又来搭话」不记。岔开 / 婉拒 / 收尾 ⇒ 他没细说 */
  if (playerText && !(social.verdict.afterEnd && decision !== 'REVEAL')) {
    recordChatMemo(p, id, memoKey!,
      decision === 'DEFLECT' || decision === 'REFUSE' || decision === 'END_CONVERSATION', w.tick, memoExists);
  }

  /* ★ T-225：一次会面至多一回（T-223 实测：连问三句，句句后面跟一行「待你比方才熟络了些」） */
  if (def.tier === 2 && seen >= 3 && markWarmed(w, p.id, id, social.session.startedAt)) {
    st.mood = Math.min(100, st.mood + 8);
    markNpcChanged(w, id);                     /* ★ PERF-P1 */
    events.push({ t: 'good', text: '（' + def.name + '待你比方才熟络了些。）', loc: p.loc, actor: p.id, npcId: id });
  }

  /* ★ T-181：记下这次见面（真实时刻 / 初次见面把近况记到当前拍 / 入宗后见过）。只在生产路径（注入了 now） */
  if (nowMs !== undefined) noteMet(w, p, id, nowMs);

  state.inConversation = true;   /* ★ T-177：交谈中不插环境白描 */
  afterAction(state, events, 1);
}

registerAction('talk', (state, events, action) => {
  const first=events.length;
  try{return handleTalkAction(state,events,action);}
  finally{for(const e of events.slice(first)){
    if(e.npcId!==action.id||e.actor!==undefined&&e.actor!==state.player.id)continue;
    if(e.ambientChat)e.ambientChat.playerText=action.text?.trim()||e.ambientChat.playerText;
    if(e.freeDialogue)e.freeDialogue.playerText=action.text?.trim()||e.freeDialogue.playerText;
    if(!action.talkTurnId)continue;
    e.talkTurnId=action.talkTurnId;
    e.talkActorId=state.player.id;
    if(e.ambientChat)e.ambientChat.talkTurnId=action.talkTurnId;
    else if(e.freeDialogue)e.freeDialogue.talkTurnId=action.talkTurnId;
    else if(e.speaker)e.replySource='rule';
  }
  if(action.talkTurnId){const answer=events.slice(first).filter(e=>e.npcId===action.id&&(e.actor===state.player.id||e.talkActorId===state.player.id)&&e.speaker&&!e.presentation).at(-1);if(answer)answer.talkReply=true;}}
});
function handleTalkAction(state:GameState,events:GameEvent[],action:import('../types.ts').Action):void {
  const id = action.id ?? '';
  if (!chatAdjudicationRuleFallback(state, id)) return doTalk(state, events, id, action.text, action.name);
  const previous = [state.freeDialogue, state.ambientChat, state.fortuneTale] as const;
  const start = events.length;
  state.freeDialogue = false; state.ambientChat = false; state.fortuneTale = false;
  try { return doTalk(state, events, id, action.text, action.name); }
  finally {
    [state.freeDialogue, state.ambientChat, state.fortuneTale] = previous;
    for (const event of events.slice(start)) if (event.npcId === id && event.speaker) {
      event.dialogueFinal = true;
      delete event.freeDialogue; delete event.ambientChat; delete event.fortuneTale;
      delete event.sectTaskVoice; delete event.sectVoice;
    }
  }
}
