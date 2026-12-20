import { npcTalkText, ordinarySpeech, requestsAction } from '../domain/talk-input.ts';
import {dailyQuestionFor} from '../domain/npc-daily-view.ts';
/** D-NPC-LIFE-09: resolve an otherwise unanswered consultation, then execute one original talk. */
import { randomUUID } from 'node:crypto';
import type { Action, GameState } from '../domain/types.ts';
import type { ChatAdjudicationView } from '../domain/ai-view.ts';
import { reviewedChatAdjudicationNpc } from '../domain/data/npc-chat-adjudication.ts';
import { SECTS } from '../domain/data/sects.ts';
import { npcDefOf } from '../domain/npc-registry.ts';
import { isSectMember } from '../domain/sect-membership.ts';
import { selectedSectId } from '../domain/sect-account.ts';
import { hiddenAsleep } from '../domain/npc-schedule.ts';
import { chapter2CastRefusal } from '../domain/chapter2-cast.ts';
import { previewNpcIntent, intentRevision, npcIntentProfile, publicActionFactsFor } from '../domain/npc-cn-intent/index.ts';
import { talkTurnOf, ordinaryConversation } from '../domain/talk-turn.ts';
import { chineseClauses, negativeClause } from '../domain/npc-cn-intent/clauses.ts';
import { isLegacyNpcDutyTopic, isDutyProfile, npcDutyIntentProfile, npcDutyIntentReply } from '../domain/npc-cn-intent/duties.ts';
import { intentsFor, type DutyIntentId } from '../domain/npc-cn-intent/catalog.ts';
import { lifeDayOf, lifeFactsFor } from '../domain/npc-life.ts';
import { lifeQuestionKind, lifeActiveQuestion, lifeDialogueContext, lifeFollowupSelection, withLifeSelection, personalLifeCause } from '../domain/npc-life-dialogue.ts';
import { withChatAdjudicationReply, withChatAdjudicationRuleFallback, validateChatAdjudicationDecision, type ChatAdjudicationOption,
  type ChatAdjudicationDecision, type ChatAdjudicationReply } from '../domain/npc-chat-adjudication.ts';
import { npcLifeSource, npcLifeFollowUp, LIFE_CLARIFY_REPLY } from './npc-life-voice.ts';
import { LIFE_UNKNOWN_REPLY, lifeFollowUpReply } from './life-voice.ts';
import { requestChatAdjudication, type AiRequest, type AiResult } from './ai-gateway.ts';
import { NPC_CHAT_ADJUDICATION_ENABLED, NPC_CHAT_ADJUDICATION_TIMEOUT_MS } from '../shared/npc-chat-adjudication-config.ts';
import { canResolveNpcIntent, resolveNpcIntent, withResolvedNpcIntent } from './npc-cn-intent/index.ts';
import type { ScoreProvider } from './npc-cn-intent/service.ts';
import {awaitActionSemantic,canAwaitActionSemantic,type ActionRequestBudget} from './action-request-budget.ts';

interface FactChoice { kind: 'life_fact'; ref: string }
interface DutyChoice { kind: 'duty_consultation'; intent: DutyIntentId }
type Choice = FactChoice | DutyChoice;
export type ChatAdjudicationPlan = { kind: 'passthrough' } | { kind: 'rule'; reply: ChatAdjudicationReply }
  | { kind: 'model'; view: ChatAdjudicationView; options: readonly ChatAdjudicationOption[];
    choices: readonly Choice[]; sourceProof: string };
export type ChatAdjudicationModelPlan = Extract<ChatAdjudicationPlan, {kind: 'model'}>;
const playerSect = (s: GameState) => isSectMember(s.player) ? selectedSectId(s.player) : '';
const passthrough = (): ChatAdjudicationPlan => ({ kind: 'passthrough' });
const rule = (line: string): ChatAdjudicationPlan => ({ kind: 'rule', reply: { line } });

/** This plan exposes allowed sources only; there is no model request or world mutation here. */
export function chatAdjudicationPlan(s: GameState, id: string, raw: string): ChatAdjudicationPlan {
  return planFor(s, id, raw, false);
}
/** Only the two-stage runner can lift the legacy guard after a complete, valid local none. */
function planFor(s: GameState, id: string, raw: string, legacyNone: boolean): ChatAdjudicationPlan {
  const row = reviewedChatAdjudicationNpc(id) ?? reviewedChatAdjudicationNpc(id, playerSect(s));
  const npc = s.world.npc[id], def = npcDefOf(s.world, id), text = npcTalkText(s.world,id,raw);
  if (!row || !def || !npc || npc.departed || npc.loc !== s.player.loc || s.player.hp <= 0
    || s.player.flags.battle || s.player.flags.journey || s.player.flags.encounter
    || hiddenAsleep(s.world, s.player, id) || chapter2CastRefusal(s.world, s.player, id)) return passthrough();
  if ('sectId' in row && (SECTS[row.sectId!]?.life?.cast[row.castKey!] !== id || playerSect(s) !== row.sectId)) return passthrough();
  if (requestsAction(text) || ordinarySpeech(text)) return passthrough();
  if (!text || /^(?:你好|您好|嗨|谢谢|多谢|再见|告辞|先走了)[啊呀了。！!]*$/.test(text)) return passthrough();
  if (text.length > 240) return rule(LIFE_CLARIFY_REPLY);
  // Literal quotation is not permission to perform the quoted consultation.
  if (/(?:这句话|这句台词|这个词|一词|二字|两个字|读音|字义|笔画|怎么读|怎么念|怎么写|诗里|诗中|诗句|小说里|引用|引号|假如|假设)/.test(text))
    return rule('“你问的是字句和说法，具体含义我说不准。”');
  const unquoted = text.replace(/[“「『"][^”」』"]*[”」』"]/g, '');
  if (unquoted === text && ordinaryConversation(text)) return passthrough();
  const questionKind = lifeQuestionKind(text), preview = previewNpcIntent(s, id, unquoted);
  const narratedCause = personalLifeCause(unquoted);
  // Existing merchant/doctor consultations keep their established local semantic path.
  // Their new permission is life-only and must not preempt an old intent with life candidates.
  if (talkTurnOf(text).news || !narratedCause && publicActionFactsFor(s, id, text)) return passthrough();
  const legacyProfile = npcIntentProfile(id);
  if (legacyProfile && !isDutyProfile(legacyProfile) && questionKind === 'none' && !legacyNone) return passthrough();
  const input = npcLifeSource(s.world, s.player, id, text);
  const facts = input?.facts ?? [];
  const asks = (c: string) => /吗|么|呢|哪|怎么|如何|怎样|什么|何时|是否|想问|想知道|能不能|可不可以|有没有|会不会|是不是|需不需要|(?<![这那])几(?:时|点|天|日|个|处|种|遍|次|只|份|本)/.test(c);
  const questioning = narratedCause ? chineseClauses(unquoted).slice(-1) : chineseClauses(unquoted);
  const questions = questioning.filter(c => !negativeClause(c)
    && asks(c));
  if (unquoted !== text && !questions.length) return rule('“好，先不办这件事。想问别的，你慢慢说。”');
  const questionTargets = questions.map(c => {
    const duty = previewNpcIntent(s, id, c);
    if (duty.kind === 'match') return 'duty:' + duty.intent;
    const fact = lifeFollowUpReply(id, lifeActiveQuestion(c), facts);
    if (fact?.kind === 'beat' && fact.fact.ref) return 'life:' + fact.fact.ref;
    // A bare "where do I handle it?" inherits the already explicit duty, not a new subject.
    // Keep the whole clause closed so an unrelated second question cannot inherit permission.
    const entrance = c.trim().replace(/[？?！!。]+$/, '');
    if (preview.kind === 'match' && /^(?:那|那么|这事|这件事)?(?:我|咱|咱们)?(?:该|要|能|可以|应当|应该)?(?:在|到|去)?哪(?:里|儿|边|处)(?:办(?:理|事)?|办理手续)(?:呢|啊|呀|吗)?$/.test(entrance))
      return 'duty:' + preview.intent;
    return 'unknown';
  });
  const independentQuestions = questions.length > 1 && new Set(questionTargets).size > 1;
  const sameTarget = questions.length > 1 && new Set(questionTargets).size === 1 && questionTargets[0] !== 'unknown';
  if (questionKind === 'mixed' && !sameTarget || independentQuestions) return rule(LIFE_CLARIFY_REPLY);
  if (preview.kind === 'decline' || preview.kind === 'none' && preview.blockSemantic
    || !narratedCause && (isLegacyNpcDutyTopic(id, text) || preview.kind === 'match')) return passthrough();
  // Ambiguity inside the new four duties is precisely a use for bounded adjudication.
  if (!narratedCause && preview.kind === 'clarify' && !npcDutyIntentProfile(id)) return passthrough();
  if (input?.ties?.some(tie => tie.with && lifeActiveQuestion(unquoted).includes(tie.with))) return passthrough();
  const previous = lifeDialogueContext(s, id);
  if (questionKind === 'followup') {
    const selection = lifeFollowupSelection(s, id, lifeFactsFor(s.world, id, s.player), text);
    const reply = withLifeSelection(s, id, selection, () => npcLifeFollowUp(s.world, s.player, id, text, s.now));
    return reply ? { kind: 'rule', reply } : rule(LIFE_CLARIFY_REPLY);
  }
  // Existing deterministic life answers remain authoritative; an unavailable model must not erase them.
  const known = lifeFollowUpReply(id, lifeActiveQuestion(unquoted), facts);
  const asksBeyondSubject = /为什么|为何|缘故|原因|来历|从哪|哪儿来|哪里来|谁送|谁给|怎么来的|下回|以后|将来/.test(unquoted);
  if (!asksBeyondSubject && known?.kind === 'beat' && known.fact.ref && known.fact.line) {
    const reply = withLifeSelection(s, id, { kind: 'selected', refs: [known.fact.ref] },
      () => npcLifeFollowUp(s.world, s.player, id, text, s.now));
    if (reply && reply.line !== LIFE_UNKNOWN_REPLY && reply.line !== LIFE_CLARIFY_REPLY) return { kind: 'rule', reply };
  }
  const profile = npcDutyIntentProfile(id);
  const duties = profile && questionKind !== 'life' ? intentsFor(profile).filter(i => row.scopes.includes(i.id)) : [];
  const candidates: Array<{ text: string; kind: ChatAdjudicationOption['kind']; choice: Choice }> = [];
  for (const f of facts) if (f.ref && f.line && f.source) candidates.push({ kind: 'life_fact',
    text: (f.state === 'past' ? '已过去：' : '当前：') + f.text + '；本人原话：' + f.line,
    choice: { kind: 'life_fact', ref: f.ref } });
  for (const duty of duties) candidates.push({ kind: 'duty_consultation',
    // Keep the third reviewed phrase: it often carries the operational context (where to register/claim)
    // that distinguishes a duty consultation from a generic work or stipend question.
    text: duty.label + '：' + duty.examples.slice(0, 3).join('；') + (duty.id === 'canteen_duty' ? '；仅膳堂情况咨询，没有领取饭食入口' : '；只咨询，办理要确认'),
    choice: { kind: 'duty_consultation', intent: duty.id as DutyIntentId } });
  if (!candidates.length) return questionKind === 'life' ? rule(LIFE_UNKNOWN_REPLY) : passthrough();
  // Do not silently drop facts to fit a model payload. Asking for a narrower question is safe.
  if (candidates.length > 6) return rule(LIFE_CLARIFY_REPLY);
  const options = candidates.map((c, index) => Object.freeze({ id: 'C' + index, kind: c.kind, text: c.text }));
  const lastSpokenIds = previous?.refs.flatMap(ref => {
    const i = candidates.findIndex(c => c.choice.kind === 'life_fact' && c.choice.ref === ref.ref);
    return i < 0 ? [] : ['C' + i];
  }) ?? [];
  const view: ChatAdjudicationView = Object.freeze({ kind: 'npc_chat_adjudication', npc: Object.freeze({ id, name: def.name, tier: def.tier }),
    player: Object.freeze({ id: s.player.id }), ...('sectId' in row ? { sectId: row.sectId } : {}),
    ruleText: JSON.stringify({ question: text, candidates: options, ...(lastSpokenIds.length ? { lastSpokenIds } : {}) }) });
  return { kind: 'model', view, options: Object.freeze(options), choices: candidates.map(c => c.choice),
    sourceProof: JSON.stringify([input, duties.map(d => [d.id, npcDutyIntentReply(s, id, d.id, text)]), row]) };
}

export interface ChatAdjudicationDeps {
  budget?: ActionRequestBudget;
  enabled?: boolean;
  localProvider?: ScoreProvider;
  request?: (req: AiRequest, attemptId: string, plan?: ChatAdjudicationModelPlan) => Promise<AiResult>;
}
const sequences = new WeakMap<GameState['world'], Map<string, object>>();
/** Every real player action invalidates an older in-flight interpretation, including same-place talk. */
export function observeChatAdjudicationAction(s: GameState): object {
  let records = sequences.get(s.world); if (!records) { records = new Map(); sequences.set(s.world, records); }
  records.delete(s.player.id); if (records.size >= 1024) records.delete(records.keys().next().value!);
  const token = {}; records.set(s.player.id, token); return token;
}

export async function runWithNpcChatAdjudication<T>(s: GameState, action: Action, execute: (current: GameState) => T,
  refresh?: () => GameState, deps: ChatAdjudicationDeps = {}): Promise<T> {
  const token = observeChatAdjudicationAction(s);
  if(action.type==='talk'&&action.id&&action.text&&requestsAction(npcTalkText(s.world,action.id,action.text)))return execute(s);
  if(action.type==='talk'&&!action.name&&action.id&&action.text&&dailyQuestionFor(s.world,s.player,action.id,action.text))return execute(s);
  if (!(deps.enabled ?? NPC_CHAT_ADJUDICATION_ENABLED) || action.type !== 'talk' || action.name || !action.id || !action.text) return execute(s);
  const id = action.id, text = npcTalkText(s.world,action.id,action.text), initialWorld = s.world, initialPlayer = s.player.id;
  const revision = intentRevision(s), sect = playerSect(s), loc = s.player.loc;
  const isCurrent = () => s.world === initialWorld && s.player.id === initialPlayer && s.player.loc === loc && playerSect(s) === sect
    && intentRevision(s) === revision && sequences.get(initialWorld)?.get(initialPlayer) === token;
  const fallback = (current: GameState) => withChatAdjudicationRuleFallback(current, id, () => execute(current));
  let legacyNone = false, plan = chatAdjudicationPlan(s, id, text);
  const profile = npcIntentProfile(id), preview = previewNpcIntent(s, id, text);
  if (plan.kind === 'passthrough' && profile && !isDutyProfile(profile) && lifeQuestionKind(text) === 'none'
    && preview.kind === 'none' && !preview.blockSemantic) {
    const proposed = planFor(s, id, text, true);
    if (proposed.kind === 'model') {
      if (!canResolveNpcIntent(s, action, deps.localProvider)) return execute(s);
      const resolution = await resolveNpcIntent(s, action, deps.localProvider, refresh, deps.budget);
      s = resolution.current;
      // The same operation token spans both waits; a new same-place action also invalidates this one.
      if (!isCurrent() || resolution.status === 'stale') return fallback(s);
      if (resolution.status === 'skipped') return execute(s);
      if (resolution.status !== 'resolved' || resolution.result.kind !== 'none' || !resolution.completeScores)
        return withResolvedNpcIntent(s, id, text, resolution, () => execute(s));
      const current = planFor(s, id, text, true);
      if (current.kind !== 'model' || current.sourceProof !== proposed.sourceProof || current.view.ruleText !== proposed.view.ruleText)
        return fallback(s);
      legacyNone = true; plan = current;
    }
  }
  if (plan.kind === 'passthrough') return execute(s);
  if (plan.kind === 'rule') return withChatAdjudicationReply(s, id, plan.reply, () => execute(s));
  const req: AiRequest = { kind: 'npc_chat_adjudication', ...(action.talkTurnId?{talkTurnId:action.talkTurnId}:{}), view: plan.view, accounting: { scope: 'shared', npcId: id },
    budget: { maxModelCalls: 1, timeoutMs: NPC_CHAT_ADJUDICATION_TIMEOUT_MS, profile: 'light', reasoning: 'off', maxRetries: 0, maxOutputTokens: 64 } };
  let result: AiResult | undefined;
  try { result = await awaitActionSemantic(deps.budget,()=>{
    const attemptId='chat-adjudication:' + lifeDayOf(Date.now()) + ':' + randomUUID();
    return deps.request ? deps.request(req,attemptId,plan as ChatAdjudicationModelPlan)
      : requestChatAdjudication(req,attemptId,()=>canAwaitActionSemantic(deps.budget));
  }); }
  catch { return fallback(refresh?.() ?? s); }
  s = refresh?.() ?? s;
  const current = planFor(s, id, text, legacyNone);
  if (!isCurrent() || current.kind !== 'model' || current.sourceProof !== plan.sourceProof || current.view.ruleText !== plan.view.ruleText) return fallback(s);
  if (!result?.ok) return fallback(s);
  const decision = validateChatAdjudicationDecision(result.json, plan.options.map(o => o.id), result.text);
  if (!decision) return fallback(s);
  let reply: ChatAdjudicationReply | null = null;
  if (decision.decision === 'unknown') reply = { line: LIFE_UNKNOWN_REPLY };
  else if (decision.decision === 'clarify') reply = { line: LIFE_CLARIFY_REPLY };
  else {
    const choice = plan.choices[Number(decision.id.slice(1))];
    if (choice?.kind === 'life_fact') reply = withLifeSelection(s, id, { kind: 'selected', refs: [choice.ref] },
      () => npcLifeFollowUp(s.world, s.player, id, text, s.now));
    if (choice?.kind === 'duty_consultation') {
      const line = npcDutyIntentReply(s, id, choice.intent, text); if (line) reply = { line };
    }
  }
  return reply ? withChatAdjudicationReply(s, id, reply, () => execute(s)) : fallback(s);
}
