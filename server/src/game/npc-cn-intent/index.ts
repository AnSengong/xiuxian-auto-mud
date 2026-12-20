import { npcTalkText, ordinarySpeech, requestsAction } from '../../domain/talk-input.ts';
import {dailyQuestionFor} from '../../domain/npc-daily-view.ts';
import { fileURLToPath } from 'node:url';
import type { Action, GameState } from '../../domain/types.ts';
import { npcIntentProfile, previewNpcIntent, intentRevision, prefersNpcDuty, publicActionFactsFor } from '../../domain/npc-cn-intent/index.ts';
import { talkTurnOf, ordinaryConversation, generalLifeInquiry } from '../../domain/talk-turn.ts';
import { scoredLifeFacts } from '../life-voice.ts';
import { isLifeAiRef } from '../../domain/npc-life-ai-store.ts';
import { selectSemantic, normalizeChinese, type Recognition, type SemanticScore } from '../../domain/npc-cn-intent/recognize.ts';
import { withIntentHint } from '../../domain/npc-cn-intent/context.ts';
import type { ScoreProvider, SemanticRankProvider } from './service.ts';
import { AI_ENABLED, NPC_INTENT_SEMANTIC, NPC_INTENT_CACHE_DIR, NPC_INTENT_TIMEOUT_MS } from '../../shared/config.ts';
import { requestLocalEncoder } from '../ai-gateway.ts';
import { ALL_INTENTS, intentsFor, type Profile } from '../../domain/npc-cn-intent/catalog.ts';
import { isDutyProfile } from '../../domain/npc-cn-intent/duties.ts';
import { NPC_LIFE_SEMANTIC_ENABLED } from '../../shared/npc-life-semantic-config.ts';
import { lifeFactsFor } from '../../domain/npc-life.ts';
import { npcLifeSource } from '../npc-life-voice.ts';
import { isLifeDialogueNpc, lifeQuestionKind, lifeActiveQuestion, lifeFollowupSelection, lifeDialogueContext, clearLifeDialogue, withLifeSelection, observeLifeDialogueAction } from '../../domain/npc-life-dialogue.ts';
import { rankAllowedLifeFacts } from '../npc-life-semantic.ts';
import { chatAdjudicationReplyFor, chatAdjudicationRuleFallback } from '../../domain/npc-chat-adjudication.ts';
import { NPC_INTENT_CONFIG } from '../../shared/npc-intent-model-config.ts';
import { ProcessSemanticService } from './process-service.ts';
import { modelPolicy } from './model-policy.ts';
import {awaitActionSemantic,type ActionRequestBudget} from '../action-request-budget.ts';

// An invalid configuration never serves (policyReady is false), so its usage label is only nominal.
const MODEL = NPC_INTENT_CONFIG.mode === 'process' ? NPC_INTENT_CONFIG.model.usageModel : 'invalid-npc-intent-config';
const options = {
  cacheDir: NPC_INTENT_CACHE_DIR || fileURLToPath(new URL('../../../data/npc-cn-intent-models/', import.meta.url)),
  timeoutMs: NPC_INTENT_TIMEOUT_MS
};
// A large-model policy needs its own frozen calibration; never silently borrow small thresholds.
const policyReady = !!modelPolicy(NPC_INTENT_CONFIG, 'life');

// The retired bge-small single-worker service is no longer reachable from configuration (2026-11-09).
export const npcIntentSemantic = new ProcessSemanticService({ ...options, config: NPC_INTENT_CONFIG.mode === 'process' ? NPC_INTENT_CONFIG : undefined,
  prepare: async start => await requestLocalEncoder({ kind: 'npc_cn_intent_prepare', model: MODEL, timeoutMs: 30_050,
    inputChars: ALL_INTENTS.reduce((n, d) => n + d.examples.reduce((m, text) => m + text.length, 0), 0)
  }, start, ready => ready) ?? false });
export async function warmNpcIntent(): Promise<boolean> {
  if (!AI_ENABLED || !NPC_INTENT_SEMANTIC) return false;
  return npcIntentSemantic.warm();
}

export function readyNpcIntentProvider(): ScoreProvider | undefined {
  return AI_ENABLED && NPC_INTENT_SEMANTIC && policyReady && npcIntentSemantic.status().state === 'ready' ? npcIntentSemantic : undefined;
}
export interface NpcIntentResolution {
  current: GameState;
  status: 'skipped' | 'resolved' | 'unavailable' | 'stale';
  result: Recognition;
  completeScores: boolean;
  revision: string;
}
function semanticInput(s: GameState, action: Action, provider: ScoreProvider | undefined) {
  if (!provider || action.type !== 'talk' || action.name || !action.id || !action.text) return;
  if (provider === npcIntentSemantic && readyNpcIntentProvider() !== provider) return;
  const npc = action.id, text = npcTalkText(s.world,npc,action.text), profile = npcIntentProfile(npc);
  if (requestsAction(text) || ordinarySpeech(text) || ordinaryConversation(text) || talkTurnOf(text).news || publicActionFactsFor(s, npc, text)) return;
  if (profile && isDutyProfile(profile) && provider === npcIntentSemantic && !NPC_LIFE_SEMANTIC_ENABLED) return;
  const preview = previewNpcIntent(s, npc, text);
  if (!profile || s.player.hp <= 0 || s.world.npc[npc]?.loc !== s.player.loc || s.world.npc[npc]?.departed ||
    s.player.flags.battle || s.player.flags.journey || preview.kind !== 'none' || preview.blockSemantic) return;
  return {npc, text, profile, provider};
}
/** A synchronous eligibility check preserves old fast paths without creating an await window. */
export function canResolveNpcIntent(s: GameState, action: Action, provider = readyNpcIntentProvider()): boolean {
  return !!semanticInput(s, action, provider);
}
/** Incomplete/filtered scores may preserve an old match, but never authorize a new remote purpose. */
function completeProfileScores(scores: unknown, profile: Profile): scores is SemanticScore[] {
  const allowed = intentsFor(profile).map(d => d.id);
  return Array.isArray(scores) && scores.length === allowed.length && allowed.every((_, i) => Object.hasOwn(scores, i))
    && new Set(scores.map(row => row?.intent)).size === allowed.length
    && scores.every(row => row && typeof row === 'object' && !Array.isArray(row)
      && Object.keys(row).sort().join(',') === 'intent,score' && allowed.includes(row.intent)
      && Number.isFinite(row.score) && row.score >= -1 && row.score <= 1);
}
/** One shared old semantic pass, including original thresholds, Usage and stale-state validation. */
export async function resolveNpcIntent(s: GameState, action: Action, provider = readyNpcIntentProvider(),
  refresh?: () => GameState, budget?:ActionRequestBudget): Promise<NpcIntentResolution> {
  const revision = intentRevision(s), none: Recognition = {kind: 'none'};
  const finish = (status: NpcIntentResolution['status'], result: Recognition = none, completeScores = false): NpcIntentResolution =>
    ({current: s, status, result, completeScores, revision});
  const prepared = semanticInput(s, action, provider); if (!prepared) return finish('skipped');
  const {npc, text, profile} = prepared;
  const originalWorld = s.world, originalPlayer = s.player.id, originalLoc = s.player.loc;
  let result: Recognition = none, complete = false, available = false;
  try {
    const scores = await awaitActionSemantic(budget,()=>requestLocalEncoder({kind: 'npc_cn_intent', model: MODEL, timeoutMs: NPC_INTENT_TIMEOUT_MS + 50,
      playerId: s.player.id, npcId: npc, inputChars: text.length, talkTurnId:action.talkTurnId},
      () => prepared.provider.score(normalizeChinese(text), profile), rows => rows.length > 0));
    // Constructor-injected test providers retain the legacy contract.
    const policy = modelPolicy(provider === npcIntentSemantic ? NPC_INTENT_CONFIG : {mode:'legacy'}, profile);
    if (!policy) return finish('unavailable');
    result = selectSemantic(scores ?? [], profile, policy.threshold, policy.margin);
    complete = completeProfileScores(scores, profile); available = Array.isArray(scores) && scores.length > 0;
  } catch { /* The old fallback remains none; an unavailable encoder grants no new permission. */ }
  s = refresh?.() ?? s;
  if (s.world !== originalWorld || s.player.id !== originalPlayer || s.player.loc !== originalLoc || revision !== intentRevision(s) ||
    s.player.hp <= 0 || s.player.flags.battle || s.player.flags.journey || s.world.npc[npc]?.loc !== s.player.loc || s.world.npc[npc]?.departed)
    return finish('stale');
  return finish(available ? 'resolved' : 'unavailable', result, complete);
}
const resolvedHandoffs = new WeakMap<GameState, {npc: string; text: string; resolution: NpcIntentResolution}>();
/** Consumed synchronously by runWithNpcIntent, before an async callback could remove an intent hint. */
export function withResolvedNpcIntent<T>(s: GameState, npc: string, text: string, resolution: NpcIntentResolution, execute: () => T): T {
  resolvedHandoffs.set(s, {npc, text: text.trim(), resolution});
  try { return execute(); } finally { resolvedHandoffs.delete(s); }
}
/** Keep the synchronous Gateway atomic: await before it, then revalidate current state. */
export async function runWithNpcIntent<T>(s: GameState, action: Action, execute: (current: GameState) => T,
  provider: ScoreProvider | undefined = readyNpcIntentProvider(),
  refresh?: () => GameState, budget?:ActionRequestBudget): Promise<T> {
  if(action.type==='talk'&&action.id&&action.text){const text=npcTalkText(s.world,action.id,action.text);if(requestsAction(text)||ordinarySpeech(text)){observeLifeDialogueAction(s,{...action,text});return execute(s);}}
  if (action.type === 'talk' && action.id && (chatAdjudicationReplyFor(s, action.id) || chatAdjudicationRuleFallback(s, action.id))) return execute(s);
  observeLifeDialogueAction(s,action);
  if (action.type === 'talk' && !action.name && action.id && action.text && ordinaryConversation(action.text)) return execute(s);
  if(action.type==='talk'&&!action.name&&action.id&&action.text&&dailyQuestionFor(s.world,s.player,action.id,action.text))return execute(s);
  if (action.type === 'talk' && !action.name && action.id && action.text && (talkTurnOf(action.text).news || publicActionFactsFor(s, action.id, action.text))) return execute(s);
  if(action.type==='talk'&&action.id&&action.text&&prefersNpcDuty(s,action.id,action.text,!!lifeDialogueContext(s,action.id)))clearLifeDialogue(s);
  const handoff = resolvedHandoffs.get(s);
  if (action.type === 'talk' && !action.name && handoff && handoff.npc === action.id && handoff.text === action.text?.trim()) {
    resolvedHandoffs.delete(s);
    const resolution = handoff.resolution, revision = intentRevision(s);
    return resolution.status === 'stale' || resolution.revision !== revision ? execute(s)
      : withIntentHint(s.player, handoff.npc, handoff.text, revision, resolution.result, () => execute(s));
  }
  if(action.type==='talk'&&!action.name&&action.id&&action.text&&isLifeDialogueNpc(action.id)&&s.world.npcLife?.layer&&
    s.world.npc[action.id]?.loc===s.player.loc&&!s.world.npc[action.id]?.departed&&s.player.hp>0&&!s.player.flags.battle&&!s.player.flags.journey&&
    !prefersNpcDuty(s,action.id,action.text,!!lifeDialogueContext(s,action.id))){
    const id=action.id,text=npcTalkText(s.world,action.id,action.text),kind=lifeQuestionKind(text),active=lifeActiveQuestion(text);
    if(kind==='mixed')return withLifeSelection(s,id,{kind:'clarify',refs:[]},()=>execute(s));
    if(kind==='followup')return withLifeSelection(s,id,lifeFollowupSelection(s,id,lifeFactsFor(s.world,id,s.player),text),()=>execute(s));
    const preview=previewNpcIntent(s,id,text);
    const ranker=(provider===npcIntentSemantic&&!NPC_LIFE_SEMANTIC_ENABLED?undefined:provider) as (ScoreProvider&Partial<SemanticRankProvider>)|undefined;
    const input=npcLifeSource(s.world,s.player,id,text);
    // D-NPC-LIFE-AI-01 D6: AI-written facts have no fixed author vector, so they never enter the local semantic candidates.
    const aiFacts=(input?.facts??[]).filter(f=>!!f.ref&&isLifeAiRef(f.ref));
    if(aiFacts.length&&active){
      // Rules first: a question that names an AI fact (and no authored one) is answered from it instead of a weak semantic guess.
      const hit=scoredLifeFacts(text,aiFacts,1,id)[0];
      if(hit&&!scoredLifeFacts(text,(input?.facts??[]).filter(f=>!aiFacts.includes(f)),1,id).length)
        return withLifeSelection(s,id,{kind:'selected',refs:[hit.ref!]},()=>execute(s));
      // A plain "what are you up to lately" reads the newest fact, authored or AI-written, through the rule path.
      if(!hit&&generalLifeInquiry(text))return execute(s);
    }
    const candidates=(input?.facts??[]).filter(f=>!!f.ref&&!isLifeAiRef(f.ref)).slice(0,48).map(f=>({id:f.ref!,text:f.text+(f.line?' '+f.line:'')}));
    if(active&&ranker?.rank&&candidates.length&&(kind==='life'||preview.kind==='none'&&!preview.blockSemantic&&/[?？吗么呢]|怎么|如何|好些|妥当/.test(text))){
      const originalWorld=s.world,originalPlayer=s.player.id,revision=intentRevision(s),loc=s.player.loc;
      const allowed=JSON.stringify(input);
      let rows:Awaited<ReturnType<typeof rankAllowedLifeFacts>>=[];
      try{rows=await awaitActionSemantic(budget,()=>requestLocalEncoder({kind:'npc_cn_intent',purpose:'life_retrieval',model:MODEL,timeoutMs:NPC_INTENT_TIMEOUT_MS+50,
        playerId:s.player.id,npcId:id,inputChars:text.length,candidateCount:candidates.length,talkTurnId:action.talkTurnId},
        ()=>rankAllowedLifeFacts(ranker as SemanticRankProvider,active,candidates),v=>v.length>0))??[];}catch{/* Rules remain available. */}
      s=refresh?.()??s;
      if(s.world!==originalWorld||s.player.id!==originalPlayer||s.player.loc!==loc||revision!==intentRevision(s)||
        allowed!==JSON.stringify(npcLifeSource(s.world,s.player,id,text)))return execute(s);
      const best=rows[0],second=rows[1];
      const policy=modelPolicy(provider===npcIntentSemantic?NPC_INTENT_CONFIG:{mode:'legacy'},'life');
      if(policy&&best&&best.score>=policy.threshold){
        const selection=second&&best.score-second.score<policy.margin
          ?{kind:'clarify' as const,refs:[]}:{kind:'selected' as const,refs:[best.id]};
        return withLifeSelection(s,id,selection,()=>execute(s));
      }
      // A recognized life question with weak evidence must not fall through to an unrelated duty.
      if(kind==='life'&&rows.length)return withLifeSelection(s,id,{kind:'unknown',refs:[]},()=>execute(s));
    }
    if(kind!=='none')return execute(s);
  }
  // Preserve the original synchronous exits when the feature/provider or rule fallback resolves it.
  if (!canResolveNpcIntent(s, action, provider)) return execute(s);
  const resolution = await resolveNpcIntent(s, action, provider, refresh, budget);
  s = resolution.current;
  if (resolution.status === 'skipped' || resolution.status === 'stale' || action.type !== 'talk' || !action.id || !action.text) return execute(s);
  return withIntentHint(s.player, action.id, npcTalkText(s.world,action.id,action.text), resolution.revision, resolution.result, () => execute(s));
}
