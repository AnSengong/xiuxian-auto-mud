/**
 * 核心运行时：`world()` 世界状态入口、`bootstrap()` 建库与恢复、`evolveWorldOnce()` 世界演化、
 * `runAction()` 唯一玩家动作入口，以及世界时钟 / 闲置冻结 / 私人世界的接线。
 * ⚠️ 抽取遗留的大文件：新逻辑优先拆到独立模块后从本文件调用，不要继续往里堆。
 */
import {parseFortuneAction} from '../domain/hidden-fortune.ts';
import { isNpcAliveAt } from '../domain/personality.ts';
import { pruneStatuses } from '../domain/status.ts';
import {executePgxIncident} from './post-golden-extensions/world.ts';
import {parsePgxExtensionRequest} from '../domain/post-golden-extension-action.ts';
import {executePgxExtension,extendPgxView,pgxExtensionBusy,maintainPgxCompetitions,maintainM5,activeM5Team} from './post-golden-extensions/index.ts';
import {withProjectionScope,inProjectionScope} from '../domain/projection-scope.ts';
import {chapter5View} from '../domain/chapter5.ts';
import {configurePostGolden,preparePgxHost,registerPgxWorld,pgxViewOf,pgxReplay,planPgxIdentity,pgxReceiptId,applyPgxPlan,pgxWorldId,pgxPackets,pgxContext,commitPgxObservation,pgxSurveyOf,pgxEntryHandle,pgxEnabled,pgxPendingArts,pgxRecoveryBattles} from './post-golden-runtime.ts';
import {withPgxVisibility,pgxProjectedSnapshot,pgxEventVisible,pgxDecision,pgxPermissionContext} from './post-golden-visibility.ts';
import {pgxRequestDigest} from '../db/repositories/sect-affiliation-repo.ts';
import {currentTransactionContext,withReadProjection,hasActiveTransaction} from '../db/driver.ts';
import {parsePgxIdentityRequest,type PgxReceipt} from '../domain/sect-affiliation.ts';
export {configurePostGolden} from './post-golden-runtime.ts';
import { worldIncidentUiView } from './world-incident-view.ts';
import { chapter4View } from '../domain/chapter4-view.ts';
import { asksIncident } from '../domain/world-incident/visibility.ts';
import { maintainWorldIncidents, worldIncidentView, worldIncidentTalkContext, worldIncidentEnabled, openSectOffices } from './world-incident-runtime.ts';
import { maintainClanCampaigns } from './clan-campaigns-service.ts';
import { contributeToIncident, claimIncidentReward } from '../db/repositories/world-incident-repo.ts';
import { CONTRIBUTION_MESSAGES } from '../domain/actions/world-incident.ts';
import {chapter4DiplomacyTalkView} from '../domain/chapter4-diplomacy.ts';
import {chapter4CombatTalkView} from '../domain/chapter4-challenge.ts';
import { chapter4TalkView } from '../domain/chapter4-investigation.ts';
import { randomUUID } from 'node:crypto';
import {
  auctionBidEnabled, auctionBidViewFor, auctionEnabled, openAuctionBidding,
  placeAuctionBid as placeAuctionBidRuntime, runAuctionAction,
} from './auction-runtime.ts';
import type { AuctionBidView } from './auction-runtime.ts';
import { advanceAuctionFair, auctionFairEnabled, auctionFairViewFor, isFairAction, runFairAction, startAuctionFairClock, stopAuctionFairClock } from './auction-fair-runtime.ts';
import { leaveFairOnTravel } from '../db/repositories/auction-fair-repo.ts';
import type { AuctionFairView } from '../shared/auction-fair-view.ts';
import { fairLotContext } from '../db/repositories/auction-repo.ts';
import { FAIR_RULES,fairErrorText } from '../domain/auction/fair.ts';
import { isPartyAction } from '../domain/actions/party.ts';
import { runPartyAction, refreshPartyReservations } from './party-runtime.ts';
import { PARTY_COMPANIONS } from '../domain/data/party-npcs.ts';
import { bondOf } from '../domain/party/bond-band.ts';
import { followPartyLeader } from '../db/repositories/party-dungeon-repo.ts';
import { partyUiView,partyErrorText } from './party-view.ts';
import { maintainParties, partyMaintenanceDue, partyViewFor, type PartyOutcome, type PartyReceipt, type PartyView } from '../db/repositories/party-repo.ts';
import { maintainPartySessions, partySessionsDue, partySessionView, sessionForMember } from '../db/repositories/party-session-repo.ts';
import { isPartyBattleAction } from '../domain/actions/party-battle.ts';
import { auctionBidOpenPlan, auctionBidPlacePlan } from '../domain/actions/auction.ts';
import { auctionAccessOf } from '../domain/auction/access.ts';
import { listAuctionsForView } from '../db/repositories/auction-repo.ts';
import type { BidStoredReceipt } from '../db/repositories/auction-repo.ts';
import { buildAuctionHall } from '../domain/auction/listings.ts';
import type { AuctionHallView } from '../shared/auction-view.ts';
import {
  AUCTION_EXPIRY_BATCH, polishNpcVoice, runNpcAuctionBidders, runNpcAuctionShoppers,
  sweepDueAuctionBids, sweepExpiredAuctions,
} from './auction-settlement.ts';
import type { AuctionReceipt } from '../domain/auction/contracts.ts';
import { alchemyView } from '../domain/alchemy.ts';
import { LGE_ALCHEMY_ENABLED } from '../shared/config.ts';
import {configureM5Alchemy} from './post-golden-extensions/m5.ts';
let alchemyEnabled = LGE_ALCHEMY_ENABLED;
/** Host permission; tests restore it, saved recipes never grant this permission. */
export function configureAlchemy(enabled: boolean): void { alchemyEnabled = enabled;configureM5Alchemy(enabled); }
import { P0_PLEDGE_ENABLED } from '../shared/config.ts';
import { COMPANION_RECIPES, type CompanionRecipe } from '../domain/data/companion-pledges.ts';
import { archivedPledgeStage } from '../domain/pledge-state.ts';
import { companionOfferOf, confirmPledge, guardPledgeConversation } from '../domain/pledge.ts';
import { reconcilePledges, materializePledgeArrival } from '../domain/pledge-lifecycle.ts';
import { registerTournamentWorld,maintainTournaments,attachTournament,commitTournament,tournamentView } from './ch3-tournament-integration.ts';
import {causalRejectionText} from '../domain/ch3-causal-runtime.ts';
import {attachCausal,commitCausalAction,syncCausalSources,maintainCausal,prepareCausalIntents,commitCausalIntents,causalView} from './ch3-causal-integration.ts';
import { registerClinicWorld, attachClinic, commitClinic, expireClinics, clinicView } from './ch3-clinic-integration.ts';
import { CH3_CLINIC_ENABLED, CH3_CAUSAL_ENABLED } from '../shared/config.ts';
import type { ClinicAtomicHost } from '../db/repositories/ch3-clinic-draft-repo.ts';
import { PUBLIC_CLINICS } from '../domain/data/ch3-danxia-visitor.ts';
import {registerSchoolWorld,attachSchool,commitSchool,schoolView,schoolContext,isSchoolNpc} from './ch3-school-integration.ts';
import {registerMentorLifeWorld,mentorReviewedProfiles,prepareMentorNotices,commitMentorLifeTick,commitMentorLifeSources,commitMentorTask} from './ch3-mentor-life-integration.ts';
import {CH3_MENTOR_LIFE_ENABLED} from '../shared/config.ts';
import {generateMentorGuidance} from './ch3-mentor-guidance-runner.ts';
import {SchoolSupportRepository} from '../db/repositories/ch3-school-support-repo.ts';
import {buildMentorGuidance} from '../domain/ch3-mentor-guidance.ts';
import {aidContext} from '../domain/ch3-school-runtime.ts';
import {controlPrivateWorld,privateWorldsAvailable,ownedPrivateWorlds,privateWorldRequest,closePrivateWorlds} from './private-world-instances.ts';
import type {PrivateWorldControlKind,ControlReceipt} from '../domain/private-world-instances.ts';
export {ownedPrivateWorlds,privateWorldRequest,closePrivateWorlds};
export async function runPrivateWorldAction(p:Player,action:Action):Promise<ActionOutcome> {
  try {
    const receipt=await controlPrivateWorld(p.id,action.type.slice('private_world_'.length) as PrivateWorldControlKind,action.privateWorld,(context,commit)=>commitAtomically(snapshotWorld(),()=>{
      const fresh=loadPlayerById(p.id);if(!fresh)throw Error('unauthorized');
      const result=performAction({player:fresh,world:WORLD,now:Date.now(),privateWorldContext:context},action);
      const plan=result.privateWorldPlan??{ok:false as const,error:(result.error??'bad_request') as import('../domain/private-world-instances.ts').PrivateWorldError};
      commit(plan);return plan;
    }));
    return {ok:true,privateWorldReceipt:receipt,events:[],eventIds:[],presentation:[],snapshot:buildSnapshot(p)};
  }catch(error){const code=error instanceof Error?error.message:'host_failed';const allowed=['disabled','unauthorized','not_found','bad_request','request_conflict','owner_limit','instance_limit','stale_generation','instance_not_ready','host_failed','path_invalid'];return {ok:false,error:allowed.includes(code)?code:'host_failed',events:[],eventIds:[],presentation:[],snapshot:buildSnapshot(p)};}
}
import {publicationContextFor,publicationInput} from './public-creations.ts';
import * as PublicationRepo from '../db/repositories/public-creation-repo.ts';
import type {PublicationReceipt} from '../domain/public-creations.ts';
import { LIVING_WORLD_PUBLIC_CREATIONS_ENABLED, LIVING_WORLD_CREATIONS_ENABLED } from '../shared/config.ts';
import { NPC_SOCIAL_EXCHANGE_ENABLED } from '../shared/config.ts';
import { tickSocialExchange } from '../domain/living-world/social-exchange.ts';
import { prepareSocialMovementIntent,socialMovementOutcome,prepareMentorLifeIntents,mentorSchedulePermit } from './living-world-runner.ts';
import {
  dynamicFeatureViewForPlayer,
  dynamicMapNodeMetaForSnapshot,
  dynamicPlaceViewForPlayer,
  loadDynamicMapIntoRuntime,
  unloadDynamicMapFromRuntime,
  type DynamicFeatureSnapshotView,
  type DynamicPlaceSnapshotView
} from './dynamic-map-service.ts';
import { socialExchangeSources } from './social-exchange-sources.ts';
import { recordSocialExchangeWitnesses } from './social-exchange-witnesses.ts';
import { creationContextFor, authorizedCreationLocations } from './private-creations.ts';
import { commitSave as commitCreationSave, loadVersion as loadCreationVersion } from '../db/repositories/private-creation-repo.ts';
import { validateSceneText, type ValidationResult } from '../domain/private-creations.ts';
import { loadPlayerById as loadCreationOwner } from '../db/repositories/player-repo.ts';
import type { CreationReceipt } from '../db/repositories/private-creation-repo.ts';
import { syncEscortTravelers, escortOffersOf } from '../domain/escort.ts';
import { loadEscortTravelers } from '../db/repositories/player-repo.ts';
import { npcRealmName } from '../domain/data/npc-realm-baselines.ts';
import { validateNpcRealmConfiguration } from '../domain/npc-realm-baseline.ts';
import {createSectVoiceDispatcher} from './sect-voice-runner.ts';
import { taskConfirmationsOf } from './task-confirmation.ts';
import { chapter2StoryView } from '../domain/chapter2-story.ts';
import { anchorSectPeerGrowth, peerGrowthLine } from '../domain/sect-peer-growth.ts';
import { chapterClueView, chapterClueReviewRows, materializeChapterClues } from '../domain/chapter-clues.ts';
import { demographicsViewOf } from '../domain/data/player-demographics.ts';
import { ensurePlayerAgeRecord, npcAgeProfileOf, playerAgeViewOf } from '../domain/age-lifespan.ts';
import { ensurePlayerDemographics } from '../domain/store.ts';
/**
 * 运行时装配 —— 把领域层、数据层、HTTP 层粘起来。
 *
 * 关键设计：
 *  - **世界状态放在服务端内存里，全局唯一一份** → 这就是 PRD 说的"共享世界"。
 *    所有玩家读写的是同一个 WorldState，不是各自一份。
 *  - 玩家私有状态落 SQLite，每次请求按 token 载入、改完立即落盘（自动保存）。
 *  - 本模块是 domain 与 db 的**唯一交汇点**：domain 保持 IO-free，
 *    routes 不直接碰 db，也不直接改状态。
 *
 * 依赖方向：routes -> game/runtime -> { domain/*, db/repositories/* }
 * 这里不存在循环依赖，所以全部用顶层 import。
 */
import type { GameState, Player, WorldState, GameEvent, Action } from '../domain/types.ts';
import { serialize, deserialize } from 'node:v8';
import {captureKnowledgeSnapshot,restoreKnowledgeSnapshot,ReusableKnowledgeSnapshot} from '../domain/world-rollback-snapshot.ts';
import { STAMINA_COST, journeyViewOf, staminaViewOf, type JourneyView, type StaminaView } from '../domain/stamina.ts';
import { battleViewOf, type BattleView } from '../domain/battle/session.ts';
import { secretRealmViewOf, type SecretRealmView } from '../domain/secret-realm/view.ts';
import { dangerViewOf, type DangerView } from '../domain/location-danger.ts';
import { carriageQuoteOf } from '../domain/carriage.ts';
import { flyingSwordEnabled, swordQuoteOf } from '../domain/flying-sword.ts';
import { flyingSwordViewOf } from '../domain/flying-sword-view.ts';
import type { FlyingSwordView } from '../shared/flying-sword-view.ts';
import { battlePrepViewOf, type BattlePrepView } from '../domain/battle/attributes.ts';
import { newWorld, timeLabel, atkOf, advanceTime } from '../domain/store.ts';
import { syncSectPeerLife, deriveSectPeerDutyKnowledge,peerActivityOf } from '../domain/sect-peer-life.ts';
import { mpNameOf } from '../domain/data/foundation.ts';
import { foundationViewOf } from '../domain/foundation-view.ts';
import { breakthroughViewOf } from '../domain/breakthrough-view.ts';
import { foundationViewOf as foundationPreparationOf } from '../domain/cultivation/foundation-action.ts';
import { sparViewOf } from '../domain/spar-action.ts';
import { registerMentorGuardianSource } from '../domain/cultivation/golden-guardian.ts';
import { registerMirrorSource } from '../domain/spar-mirror.ts';
import { listMirrorCandidates } from '../db/repositories/player-repo.ts';
import { playerStage, playerStageName } from '../domain/cultivation/player-stage.ts';
import { enrichTraitWithAi, grantBreakthroughTraitInTx } from './player-traits-service.ts';
/* M4（T-024）结构拆分后，各自的权威位置：
   seedWorld 在 rumor.ts（T-026 的地盘），worldTick / tickClock 仍在 world-tick.ts（编排层）。
   world-tick.ts 保留了一行转发，但新代码一律直连源文件 —— 两条导入路径迟早会漂移。 */
import { deriveRumors, seedWorld } from '../domain/rumor.ts';
/* ★ T-188：告示落地（拿到真实事件 id 之后才写成真告示） */
import { yamenBulletinViewOf, type YamenBulletinView } from '../domain/situation.ts';
import { materializeNotices, noticeBoardViewOf, noticeComposerOf, type NoticeBoardView, type NoticeComposerView } from '../domain/notice.ts';
/* ★ T-057：**Simulation Boundary**（到期回收 → 生成）。
   它从 `worldTick` 里搬到这里、排在 `promoteEligible` 之后 —— 但**不是**挂在 `persistBatch`
   上：唯一判据是"本次真的跑过 worldTick"（见 `settleSimulationBoundaryAfterEvolution`）。 */
import { settleSimulationBoundary } from '../domain/world-tick.ts';
/* ★ T-057：展示通道（独立的 pid 序列，**不占** `world_events` 的自增 id） */
import {
  pushPresentationEvents, applyPresentationText, clearPresentation, presentationItemOf,
  presentationCursorOf,
  type PresentationItem, type PresentationRef
} from './presentation.ts';
/* ★ T-057：润色分两路（权威 → world_events.polish_text；展示 → 内存项）。类型在这里。 */
import type { PresentationPolishInput } from './presenter.ts';
/* T-028：关系与记忆。与传闻同一个理由挂在落库那一刻 —— 记忆要记 eventId（见 relations.ts） */
import { deriveRelations, impressionView, relationOf } from '../domain/relations.ts';
import type { ImpressionView } from '../domain/relations.ts';
/* ★ T-051：现场感知（Observation）。与传闻 / 关系**同一个理由**挂在落库那一刻 ——
   它产出的每条知识都要用真实 `world_events.id` 当 `FactRef`（见 observation.ts 文件头）。 */
import { deriveObservation } from '../domain/observation.ts';
import { worldTick, tickClock } from '../domain/world-tick.ts';
/* ★ T-181：NPC 近况线（按现实日推进；结算点见 setNpcLifeClock 一节） */
import { settleLifeLayer, lifeDayOf, lifeViewFor, lifeTracesFor, linkLifeEvents, mergeLifeAwayNews, updateLifeAiSettings, withdrawLifeAiArc } from '../domain/npc-life.ts';
import { NPC_LIFE_PER_DAY } from '../shared/npc-life-config.ts';
import { npcLifeSource, npcLifeFollowUp, guardNpcLifeReply, recordNpcLifeDelivery, rememberNpcLifeDelivery, npcLifeDeliveryProof } from './npc-life-voice.ts';
import { observeLifeDialogueAction } from '../domain/npc-life-dialogue.ts';
import type { LifeVoiceInput } from './life-voice.ts';
/* ★ T-193：NPC 作息（人物卡挂「睡下了」） */
import { restLabelOf, hiddenAsleep, doorOf } from '../domain/npc-schedule.ts';
/* ★ T-198：认人（不认识的人用外貌称呼；出口处替换） */
import { displayNameOf, strangerLabelOf, unknownNamePairs, maskForViewer, maskNarration } from '../domain/acquaintance.ts';
import { createWorldClock } from './world-clock.ts';
import type { WorldClock } from './world-clock.ts';
/* ★ World Idle Freeze：无人在线超过 grace ⇒ 世界冻结（纯状态机，定时器在本文件里起） */
import { createWorldIdleController } from './world-idle.ts';
import type { WorldIdleController, WorldIdleStatus } from './world-idle.ts';
import { domainLog } from './domain-log.ts';
import { performAction } from '../domain/actions.ts';
import { clearLimubaiPrior } from '../domain/actions/talk.ts';
import { materializePeerGrowthReviews } from '../domain/sect-peer-growth.ts';
import { materializeSectDeeds } from '../domain/sect-deed-source.ts';
import { materializeStoryCloseout } from '../domain/story-closeout.ts';
import { materializeCouplingReceipts, materializeCaravanAid, couplingRecordFor } from '../domain/chapter-coupling-record.ts';
import {settleChapterReturns} from '../domain/chapter-coupling-settlement.ts';
import { withChapterCouplingFacts } from './chapter-coupling-integration.ts';
import {settleChapterReputation,settleClinicReputation} from './chapter-reputation-integration.ts';
import { chapterCouplingEnabled } from '../domain/chapter3-personal-facts.ts';
import { deedsViewOf } from '../domain/deeds-view.ts';
import { setUsageSink } from '../domain/ai.ts';
import { isAiEnabled, setAiUsageSink, configureAiBudget, configureChatAdjudicationMeter, getAiProvider, requestAi, remoteGatewayInFlight } from './ai-gateway.ts';
import { createLifeAiRunner, type LifeAiRunnerDeps } from './npc-life-ai-runner.ts';
import { lifeAiAdminView as buildLifeAiAdminView, type LifeAiAdminView } from '../domain/npc-life-ai-admin.ts';
import type { LifeAiSettings } from '../domain/npc-life-ai-store.ts';
import { loadChatAdjudicationMeter } from './npc-chat-adjudication-meter.ts';
import { NPC_CHAT_ADJUDICATION_ENABLED, NPC_CHAT_ADJUDICATION_METER_BINDING } from '../shared/npc-chat-adjudication-config.ts';
import { settleChatAdjudicationAiBudget } from '../db/repositories/npc-chat-adjudication-repo.ts';
import { reserveAiBudget, settleLivingWorldAiBudget } from '../db/repositories/ai-budget-repo.ts';
import { recoverLivingWorldAttempts } from '../db/repositories/living-world-repo.ts';
import { createLivingWorldRunner, type LivingWorldConfiguration } from './living-world-runner.ts';
import { LW_PROFILES } from '../domain/living-world/profiles.ts';
import { LIVING_WORLD_ENABLED, LIVING_WORLD_NPCS, LIVING_WORLD_TIER1_REVIEWED, LIVING_WORLD_NEWS_ENABLED, LIVING_WORLD_CAUSAL_ENABLED, LIVING_WORLD_EVOLUTION_EVIDENCE_ENABLED } from '../shared/config.ts';
import { newsCandidatesFor, newsQueryOf } from '../domain/living-world/news.ts';
import { newsSourceContexts } from '../db/repositories/event-repo.ts';
import type { NpcIntentBatchResult } from '../domain/npc-intent.ts';
import { ensureChapter2Clock } from '../domain/chapter2-tick.ts';
import { ensureScopedWorld, materializeScopedWorldEvents } from '../domain/scoped-world.ts';
import { sectViewOf } from '../domain/sect-view.ts';
/* ★ T-062：Intent 的承载 + 异步认知 runner。
   ⚠️ 队列与 runner **只在这一层（`game/`）被持有** —— domain 不认识它们
   （T-061 的 D-074 §3：drain 的调用点在 game 层；`worldTick` 只收"已 drain 的快照"）。 */
import {
  clearIntentQueue, consumeIntents, createIntentQueue, queueSize, enqueueIntent,
  type IntentQueue
} from './intent-queue.ts';
import {
  cognitionStatusLine, createCognitionRunner,
  type CognitionDispatch, type CognitionRunner, type CognitionRunnerStatus
} from './cognition-runner.ts';
import { polishBatch } from './presenter.ts';
import { linkSectRumorEvents } from '../domain/sect-rumor.ts';
import { createSectRumorVoiceDispatcher } from './sect-rumor-voice.ts';
import { createPeerVoiceDispatcher,linkPeerOpeningEvents } from './sect-peer-voice.ts';
/* ★ T-081：**重要 NPC 自由对话**（带外、独立超时、兜底规则台词）。
   与认知同一条模式：动作先返回，回答算出来后补进**展示通道**。 */
import {
  createDialogueRunner, dialogueCovers, dialogueStatusLine, DB_SELF_FACT_PORT, DB_PAIR_MEMORY_PORT, clearSelfFactLocks,
  type DialogueRunner, type DialogueRunnerStatus
} from './dialogue-runner.ts';
import { clearDialogueHistory, clearPlayerDialogueHistory, parkPlayerDialogueHistory, resumePlayerDialogueHistory, recordTurn, dialogueHistoryKey, dialogueSessionGeneration, answeringNpcQuestion, syncDialogueSession } from './dialogue-context.ts';
import { rememberCommittedDialogue } from './dialogue-delivery.ts';
/* ★ T-087：**普通 NPC 的轻量闲聊**（带外、独立超时、关思考、最多 3 轮）。
   与 T-081 并列的第二条对话链路 —— 判据是**显式名单**，出口是 `ambient-runner`。 */
import {
  ambientCovers, ambientStatusLine, createAmbientRunner,
  type AmbientRunner, type AmbientRunnerStatus
} from './ambient-runner.ts';
/* ★ T-087：会话计数器与对话历史同一条命（都是"响应的表达"，换世界即作废） */
/* ★ M8：T-087 的会话计数（`clearAmbientSessions`）已由社交层取代 —— 社交会话按世界对象隔离
   （`WeakMap<WorldState, …>`），换世界即清零，不再需要在 `resetWorld` 里手动清。
   这里只接一处：玩家下线 ⇒ 丢掉他**进行中**的会话（`presence`）。 */
import { dropActiveSocialSessions, socialSessionOf, coreSessionOf, SOCIAL_IDLE_TTL_TICKS } from '../domain/social.ts';
/* ★ T-233：会话结束钩子 —— 规则层收取已结束的会话，交给可注入的 sink（T-235 接摘要） */
import { collectEndedSessions, type SessionEnded } from '../domain/social.ts';

/** ★ T-233：会话结束的去处（缺省 = 只记 domainLog）。T-235 用 `setSessionEndSink` 接摘要生成 */
export type SessionEndSink = (ended: readonly SessionEnded[]) => void;
let sessionEndSink: SessionEndSink | null = null;

/** 注入 / 撤掉会话结束的 sink（`null` = 缺省 no-op）。sink 抛错只记日志，不影响调用方 */
export function setSessionEndSink(fn: SessionEndSink | null): void {
  sessionEndSink = fn;
}

/**
 * ★ T-233：主动收取已结束的会话（世界钟每拍 / 每个动作之后 / 下线之后）。
 * 每场至多一次（领域层 `reported` 守门）；空闲冻结期间世界钟不走，下线路径自己会调。
 */
function flushEndedSessions(): void {
  const ended = collectEndedSessions(WORLD, WORLD.tick);
  if (!ended.length) return;
  for (const e of ended) {
    domainLog('SESSION_END', {
      actor: e.playerId, npc: e.npcId, reason: e.reason, turns: e.turns, topics: e.topics.join(','),
      held: e.held, from: e.startedAt, tick: e.endedAt
    });
  }
  if (!sessionEndSink) return;
  try {
    sessionEndSink(ended);
  } catch (err) {
    domainLog('SESSION_END_SINK_FAILED', { count: ended.length, reason: err instanceof Error ? err.message.slice(0, 80) : 'sink_threw' });
  }
}
/* ★ T-076：**世界机会 ⇒ 当面发布**（纯规则路径）与玩家任务视图（目标 + 进度）。
   ⚠️ 它住 `game/`（编排层）：domain 不认识"发布"这件事（那是编排 + 玩家维度的事）。 */
import {
  publishQuestsForPlayer, publishAiSideQuest, questLogViewOf, issuerWillEntrust, entrustRollPasses,
  takeQuestRefusalLine,
  /* ★ T-148："玩家主动提出帮忙 ⇒ 免掷"（一天一次）—— 纯读判据 ＋ 唯一记账口 */
  volunteerEntrustAvailable, markVolunteerEntrustUsed,
  /* ★ 本轮修复：委托卡带上"接受前该知道的时限"（与任务面板 / 核对弹窗同一份文案） */
  offerViewForSnapshot,
  type QuestPublicationResult, type QuestView
} from './quest-runner.ts';
/* ★ M7-09：**玩家引导**（「我现在该做什么」）—— 主线与**已接**支线的当前级名称 + hint。
   它是 domain 的**纯只读**函数（不写 p、不产事件、不掷随机数），所以不进 parity。 */
import { guidanceFocusOf, guidanceOf, questLines, type QuestGuidance } from '../domain/questline.ts';
import { storyGuidanceOf } from '../domain/story-guidance.ts';
import { bridgeGuidanceOf } from '../domain/story-bridge.ts';
import { threadGuidanceOf } from '../domain/side-thread.ts';
/* ★ M7-07：**AI 支线**（第四条 AI 链路）。开关默认**关**（`AI_SIDEQUEST`），
   产出只进有界队列，真正的落地仍然在 `runAction` 的事务里（见该模块文件头 §二）。 */
import {
  createSideQuestRunner, sideQuestIssuerName, sideQuestStatusLine,
  type SideQuestRunner, type SideQuestRunnerStatus
} from './sidequest-ai-runner.ts';
import { aiSideQuestCooling, issuerHasMatter, sideQuestCovers, sideQuestPlanOf } from './sidequest-context.ts';
/* ★ SOC / T-154~T-158：**社会事件编排层**（世界事件 → 社会场景 → 对白 → 机会 → 委托）。
 *
 * 三条接线点，各只有一处（与既有链路同构）：
 *   ① **场景的产生 / 过期**：`persistBatch` 的派生段（与传闻 / 关系 / 感知 / 机会同一层，
 *      因为场景要指回**真实的事件 id**）—— 由 `runQuestOpportunity` 一并跑（同一份变化集）；
 *   ② **对白的生成**：`runAction` 事务内 `materializeSocialScene()`（首次可见的账）
 *      + COMMIT 之后 `dispatch()`（带外，至多一次/场景）；
 *   ③ **场景 ⇒ 机会**：`sceneQuestOpportunities()` 交给**既有**的 T-058 接纳口
 *      （委托仍只由 `quest-runner` / `applyQuestProposal` 发布与落地）。 */
import {
  createSocialSceneRunner, materializeSocialScene, socialSceneStatusLine,
  type SocialSceneRequest, type SocialSceneRunner, type SocialSceneRunnerStatus
} from './social-scene-runner.ts';
/* ★ T-191 / D-210：机缘自述（铁律 8 的第二个显式例外：每桩机缘一生至多一次 AI） */
import { createFortuneTaleRunner, type FortuneTaleRunner } from './fortune-tale-runner.ts';
/* ★ C2-11d / D-310：破境资料 / 经历的 AI 改写（玩家自己的资料；event_polish 个人子模板，只进展示缓存） */
import { createRealmAiRunner, overlayRealmAiText, type RealmAiRunner } from './realm-ai-runner.ts';
/* ★ T-235：会话结束 → 规则摘要（每场）+ tier2/3 后台 AI 摘要（接 T-233 的 sink） */
import { createSummaryRunner, createSessionSummarySink, type SummaryRunner, type SummaryRunnerStatus } from './summary-runner.ts';
import { deliverLetter, reunionAfterLetter, recordReunion } from './personal-letter.ts';
import { describeLivingNpc } from '../domain/living-npc/index.ts';
import { runLivingNpcPlayerActionHooks, schedulePolishLivingWorldEvents } from './living-npc/index.ts';
import { disabledLivingNpcPluginsFromEnv } from '../shared/world-modules.ts';
import { tellClue } from './world-inquiry.ts';
import { LEGACY_STORY_TEXT_ENABLED } from '../shared/config.ts';
import { applySocialScenes, detectSocialScenes, sceneQuestOpportunities } from '../domain/social-scene.ts';
/* ★ T-078：**完成后才结算**（唯一的发放点）与到期判定 —— 都在 `runAction` 的事务里。
   ★ T-080：`acceptQuest` 由 `domain/actions/quest.ts` 调用（那条路走 Action Gateway）。 */
import { expireQuests, settleCompletedQuests } from '../domain/quest-proposal.ts';
import { setupAi } from './ai-provider.ts';
import { openingEvents } from '../domain/opening.ts';
import { NPCS, LOCATIONS, REALMS, SHICHEN, ITEMS, rootDef, bodyDef, originDef } from '../domain/world-data.ts';
import { foesFor, beastByKey } from '../domain/actions/fight.ts';
import { TIER_BUDGET } from '../domain/data/enemy-tiers.ts';
import { encounterViewOf, type EncounterView } from '../domain/encounter.ts';
import { boardViewOf } from '../domain/commission-board.ts';
/* ★ 本轮修复：`offerViewOf` 由 `offerViewForSnapshot`（quest-runner）在快照路径上代调 —— 委托卡要补时限 */
import { type OfferView } from '../domain/offer.ts';
/* ★ T-162 / T-163（D-186）：行事栏 · 摊子货单 · 走熟的路 —— 都是服务端拼好的展示视图 */
import { quickActionsOf, type QuickAction } from '../domain/quick-actions.ts';
import { inventoryViewOf, topicsViewOf } from '../domain/interaction-view.ts';
import { trainingViewOf } from '../domain/training-place.ts';
import { shopViewOf, type ShopView } from '../domain/shop-view.ts';
/* ★ T-192：人物卡上的小习惯（过往的唯一读口） */
import { pastOf } from '../domain/npc-past.ts';
import { visitedRoute } from '../domain/travel.ts';
/* ★ MAP-COG 首期（MAP-COG-1b）：全图 / 当前出口按**玩家认知**过滤 ——
   未知地名不下发、未知出口给"向南的大路"这类提示；能不能去仍归 visited 与门禁（认知只决定名字可不可见）。 */
import { exitNameOf, placeVisibleTo,revealPlace,revealRoute } from '../domain/map-cognition.ts';
/* ★ C2-20e / C2-29b：大千世界导航投影（门禁 / 逐段路线 / 车马报价与移动、赶路、车马提交同一判据） */
import { worldAtlasOf } from '../domain/world-atlas.ts';
import type { WorldAtlasView } from '../shared/map-view.ts';
/* ★ B-4 收口：试炼对手的**准入判据与 fight 同源**（`trialOpen`），
   不允许这里再写一套"阶段 ≥8 且境界 ≥1" —— 那会分家。 */
import { TRIAL_LOC, TRIAL_FOE_KEY, trialOpen } from '../domain/sect-trial.ts';
/* ★ C2-64：外门小比的名单 / 身份 / 届 / 已交手的**同一个判据**（与 fight 同源，不另立一套） */
import { arenaOpenFoes } from '../domain/sect-arena.ts';
/* ★ C2-63：愿望线的三选一（拼进「可办之事」，与章内选项同形） */
import { wishlineTalkView } from '../domain/wishline.ts';
import { noteIncidentEventIds } from '../domain/incident.ts';
import { npcDefOf, npcDefsAt } from '../domain/npc-registry.ts';
import { configuredChapter2Cast, syncChapter2Cast, chapter2CastTopics, chapter2CastRefusal, chapter2CastCapacityNote } from '../domain/chapter2-cast.ts';
/* ★ T-049：升格（transient → persistent）。挂在 persistBatch —— 理由见那里的注释
   ★ T-074：入口改叫 `promoteEligible`（`promoteFromBatch` 是它的薄转发）；
   **空批也要评估一次**（T-055 传播可能在别处刚写进一条关键知识）。 */
import { planPromotions, promoteEligible } from '../domain/npc-promotion.ts';
/* ★ T-129：分层晋升（tier ≤ 1 → tier 2）—— 与 persistence 升格**并列的第二个「改档位」机制**，
   挂在**同两个评估点**（`persistBatch` 的空批 / 有事件两支）。理由与 T-074 完全一样：
   它判据（core memory / 关键知识 / 关系）的写入方不在本批事件里。 */
import { planTierPromotions, promoteTierEligible } from '../domain/npc-tier-promotion.ts';
/* ★ T-058：QuestOpportunity 信号（世界长出的任务需求）。
   检测纯读、接纳只写两个新字段；**不产事件、不反写世界真值、不接 AI**。
   挂点与 `deriveObservation` / `promoteEligible` 同一处（`persistBatch`）—— 理由见那里的说明。 */
import {
  IMPORTANCE_FACTION_CHANGED, applyQuestOpportunities, detectQuestOpportunities, factionChangesOf,
  importanceOfBand, takePropagationHits, thresholdChangesOf
} from '../domain/quest-opportunity.ts';
import type { CommittedBatch, OpportunityChangeSet, RelationBandChange } from '../domain/quest-opportunity.ts';
/* ★ T-062：认知的**变化集形状**（T-059 定义、T-058 复用同一批变化） */
import { emptyCognitionChanges, mergeCognitionChanges, type CognitionChangeSet } from '../domain/cognition.ts';
/* T-055 的传播命中形状（T-058 的机会与 T-062 的认知共用同一次取用） */
import type { PropagationHit } from '../domain/propagation.ts';
import {prepareEventDelivery} from '../domain/event-delivery.ts';
/* T-048 / T-056：装配层是**唯一**读 env 的地方（domain 层不读），
   "要不要自动长路人"与"要不要跑世界演化"都由这里注入。 */
import {
  AI_AMBIENT_TIMEOUT_MS, AI_DIALOGUE_TIMEOUT_MS, AI_SCENE_TIMEOUT_MS, AMBIENT_CHAT_ENABLED,
  AI_SIDEQUEST, AI_SIDEQUEST_TIMEOUT_MS,
  NPC_SPAWN_ENABLED, WORLD_EVOLUTION_ENABLED, SITUATION_ENABLED, NPC_FORTUNE_ENABLED, NPC_LIFE_ENABLED, NPC_SCHEDULE_ENABLED, NPC_RANDOM_LIFE_ENABLED,
  LIVING_NPC_ECOSYSTEM_ENABLED,
  FORTUNE_TALE_ENABLED, AI_FORTUNE_TALE_TIMEOUT_MS,
  WORLD_IDLE_FREEZE_ENABLED, WORLD_IDLE_FREEZE_GRACE_MS
} from '../shared/config.ts';
import { EQUIP_SLOTS, resolveAudience } from '../domain/types.ts';
/* M3 面板的数据一律在服务端拼好（铁律 6：前端不做任何计算、也不自己查表拼文案） */
import { gongfaDef, pendingArts, artsViewOf } from '../domain/data/gongfa.ts';
import { mortalArtView, chapterTalkView } from '../domain/chapter1.ts';
import { SLOT_NAMES, slotOfItem } from '../domain/data/item-slots.ts';
import { threatOf, defenseOf } from '../domain/combat.ts';
import {
  savePlayer, loadPlayerByToken, loadPlayerById, isPlayerOnline, listPlayersAt, setOnline, markAllOffline, touchSeen,
  countOnlinePlayers, lastSeenAt
} from '../db/repositories/player-repo.ts';
/* ★ T-182：「你不在时」由服务端拼好（原料 = 离开之后落库的天下事） */
import { AWAY_KEEP_MS, buildAwayDigest, type AwayDigest } from '../domain/away.ts';
/* 只用 `appendEventsWithIds`：传闻提纯必须拿到本批的 id 表（见 persistBatch）。
   不再直接 import `appendEvents` —— 少一个"能绕开 persistBatch 落事件"的入口。 */
import {
  appendEventsWithIds, lastEventId, applyPresentation, visibleEventIdsAmong, worldNewsSince
} from '../db/repositories/event-repo.ts';
import { appendChat, pruneChat } from '../db/repositories/chat-repo.ts';
import { pruneChatEvents } from '../db/repositories/event-repo.ts';
import { CHAT_RETENTION } from '../domain/data/chat-limits.ts';
/* ★ PERF-P1：热路径走**增量**（`saveWorldDelta`）；`saveWorld`（全量）保留给
   bootstrap / resetWorld / 测试夹具 / benchmark —— 见 world-repo 的两处说明。 */
import {
  lastKnowledgeLoadReport, loadWorld, markKnowledgeOriginStrict, saveWorld, saveWorldDelta
} from '../db/repositories/world-repo.ts';
/* ★ PERF-P1：清账只允许发生在 **COMMIT 成功之后**（用户 §十）。
   ★ T-058：`markMetaChanged` 在这里用作"机会队列 / 账本脏了"的**唯一收口**
   （与 `world-tick` 为 `var:*` / `sim_clock` 记账是同一条编排层纪律）。 */
import { clearPersistenceTracking, markMetaChanged } from '../domain/persistence-change.ts';
import { recordAiUsage } from '../db/repositories/ai-usage-repo.ts';
import { clearAllPairMemory } from '../db/repositories/pair-memory-repo.ts';
import { migrate, transaction } from '../db/driver.ts';

/* ================= 共享世界 ================= */

import { npcContentService } from './npc-content-service.ts';
let WORLD: WorldState = newWorld();

// NPC-SIM-P3-B BEGIN
import { initializeSimulationSave, clearSimulationForWorldReset } from '../db/repositories/npc-simulation-repo.ts';
import { createPersistentSimulationPort } from './npc-simulation/persistence.ts';
import { simulationAuditEvents } from './npc-simulation/runtime-events.ts';
import type { SimulationHostPort } from './npc-simulation/host.ts';
import { createRuntimeSimulationActions, type SimulationExecutionConfiguration } from './npc-simulation/actions.ts';
import { validateSimulationRoster, installSimulationWorld, type SimulationRoster } from './npc-simulation/registration.ts';
import { withAuthoredNpcRegistry } from '../domain/npc-registry.ts';
import type { RuleAuthority } from '../domain/npc-simulation/authorization.ts';
import { activateIntentQuota, withIntentQuotaRollback } from '../domain/npc-intent-quota.ts';
import { isCompiled as isSimulationCompiled, type CompiledConfiguration as SimulationCompiledConfiguration } from '../domain/npc-simulation/validation.ts';
import { createSimulationClock } from './npc-simulation/clock.ts';
import { setSimulationMovementOwner } from '../domain/npc-simulation/ownership.ts';

let simulationClock:ReturnType<typeof createSimulationClock>|null=null;
let simulationClockError:string|null=null;
let simulationClockGeneration=0;
let simulationClockMode:'sync'|'sliced'='sync';
let simulationSliceBudgetMs=8;
let onlineEvolution:Promise<{tick:number;events:number}>|null=null;
let stoppedWorldDrain:Promise<void>=Promise.resolve();
/** Trusted explicit assembly after roster installation. No environment switch or production caller. */
export function configureNpcSimulationClock(execution:SimulationExecutionConfiguration|null,
  options:Readonly<{planningNpcIds?:readonly string[];mode?:'sync'|'sliced';sliceBudgetMs?:number}>={}):void {
  if(execution===null){simulationClockGeneration++;simulationClock?.stop();simulationClock=null;simulationClockMode='sync';simulationClockError=null;setSimulationMovementOwner(null);return;}
  const mode=options.mode??'sync',budget=options.sliceBudgetMs??8;
  if(!['sync','sliced'].includes(mode)||!Number.isFinite(budget)||budget<0||budget>100)throw Error('invalid_simulation_slice_configuration');
  if(!execution.configurations.length||execution.configurations.length>100||new Set(execution.configurations.map(c=>c.binding.id)).size!==execution.configurations.length
    ||execution.configurations.some(c=>!isSimulationCompiled(c)||!WORLD.npc[c.binding.id]||!execution.authority.permissions(c).includes('rule_life')))throw Error('unregistered_simulation_clock');
  const setup={configurations:[...execution.configurations],authority:execution.authority,...(execution.lifePlans?{lifePlans:execution.lifePlans}:{})};
  const planningNpcIds=[...(options.planningNpcIds??[])];
  if(new Set(planningNpcIds).size!==planningNpcIds.length||planningNpcIds.some(id=>!setup.configurations.some(c=>c.binding.id===id)))throw Error('invalid_simulation_planning_roster');
  const {port}=openNpcSimulationRuntimePort(setup);
  const next=createSimulationClock(()=>WORLD,port,setup,{planningNpcIds});
  const owned=new Set(setup.configurations.filter(c=>c.binding.identity.kind==='authored_draft'||planningNpcIds.includes(c.binding.id)).map(c=>c.binding.id));
  simulationClockGeneration++;simulationClock?.stop();simulationClock=next;simulationClockMode=mode;simulationSliceBudgetMs=budget;simulationClockError=null;
  setSimulationMovementOwner((w,id)=>w===WORLD&&simulationClock===next&&owned.has(id)
    &&setup.authority.permissions(setup.configurations.find(c=>c.binding.id===id)!).includes('rule_life'));
}
export function npcSimulationClockStatus(){return {enabled:simulationClock!==null,error:simulationClockError};}
export function npcSimulationSchedulingStatus(){return {mode:simulationClockMode,busy:onlineEvolution!==null};}
/** Wait for cancelled scheduling/LW work before a caller closes the database. */
export async function drainWorldClock():Promise<void>{await Promise.allSettled([stoppedWorldDrain,onlineEvolution??Promise.resolve()]);}
/** Explicit idle-window opt-in only; this never supplies an AI grant. */
export function npcSimulationPlanningWindow(config:SimulationCompiledConfiguration):number|null {
  try{return simulationClock&&!simulationClockError&&simulationClock.planningWindow(config)?simulationClockGeneration:null;}
  catch{return null;}
}
function pulseNpcSimulationClock(unavailable:ReadonlySet<string>=new Set()):void {
  if(!simulationClock)return;
  try{simulationClock.pulse(unavailable);simulationClockError=null;}
  catch(error){simulationClockError=error instanceof Error?error.message:String(error);domainLog('NPC_SIMULATION_CLOCK_FAILED',{tick:WORLD.tick,reason:simulationClockError});}
}

/** Explicit server assembly only. No automatic registration, Clock or AI enablement. */
export function registerNpcSimulationRoster(roster:SimulationRoster,authority:RuleAuthority):readonly string[] {
  validateSimulationRoster(WORLD,roster,authority);
  return withAuthoredNpcRegistry(roster.definitions,()=>commitAtomically(snapshotWorld(),()=>{
    const added=installSimulationWorld(WORLD,roster);initializeSimulationSave();saveWorldDelta(WORLD);return added;
  },true));
}

/** Server-only explicit assembly. No NPC registration, AI grant or Clock activation. */
export function openNpcSimulationRuntimePort(execution?:SimulationExecutionConfiguration): {epoch:string;port:SimulationHostPort} {
  const saved=withIntentQuotaRollback(()=>WORLD,()=>commitAtomically(snapshotWorld(),()=>{
    const saved=initializeSimulationSave();
    if(execution){
      if(execution.configurations.some(c=>!isSimulationCompiled(c)||!execution.authority.permissions(c).includes('rule_life')))throw Error('unreviewed_simulation_actor');
      activateIntentQuota(WORLD,execution.configurations.map(c=>c.binding.id));saveWorldDelta(WORLD);
    }
    return saved;
  },true));
  // This branch saved WORLD successfully; initialization without execution did not.
  if(execution)clearPersistenceTracking(WORLD);
  let pendingActionEvent:number|undefined;
  const port=createPersistentSimulationPort(saved.epoch,{
    atomic<T>(fn:()=>T):T {
      if(fn.constructor.name==='AsyncFunction')throw Error('async_simulation_transaction');
      const committed=withIntentQuotaRollback(()=>WORLD,()=>commitAtomically(snapshotActionWorld(),()=>{
        pendingActionEvent=undefined;
        try {
        const result=fn();
        if(result && (typeof result==='object'||typeof result==='function')
          && typeof (result as {then?:unknown}).then==='function')throw Error('async_simulation_transaction');
        if(pendingActionEvent!==undefined)throw Error('missing_simulation_action_receipt');
        saveWorldDelta(WORLD);
        return result;
        }finally{pendingActionEvent=undefined;}
      },true));
      // Only after the original COMMIT. Failure keeps rollback's conservative full-save fallback.
      clearPersistenceTracking(WORLD);
      return committed;
    },
    publish(events){const ids=persistBatch(simulationAuditEvents(events,pendingActionEvent)).ids;pendingActionEvent=undefined;return ids;},
    ...(execution?{actions:createRuntimeSimulationActions(()=>WORLD,execution,events=>{
      if(pendingActionEvent!==undefined)throw Error('unreceipted_simulation_action');
      const ids=persistBatch([...events]).ids;pendingActionEvent=ids[0];return ids;
    })}:{}),
  });
  return {epoch:saved.epoch,port};
}
// NPC-SIM-P3-B END


export function world(): WorldState {
  return WORLD;
}

/* ============================================================================
 * ★ T-062：异步 Cognition 的装配（Intent Queue + runner）
 *
 * 三条边界（每一条都决定"永不阻塞"能不能成立）：
 *  ① **队列由运行时持有**（T-060 的契约：不是模块单例，也不进 `WorldState`、不落库）；
 *  ② runner 在 `bootstrap()` 里按 `isAiEnabled()` 装配 —— **AI 关闭 ⇒ 关闭态实例**：
 *     `dispatch()` 第 0 行返回 0（不检测、不发请求、不入队、零日志噪音）；
 *  ③ **drain 点只有一个**：`evolveWorldOnce`（世界时钟那一次演化）的开头 ——
 *     理由见那一段的说明（编排层唯一能控制 `worldTick` 调用点的地方）。
 * ========================================================================== */

const INTENT_QUEUE: IntentQueue = createIntentQueue();
let livingWorldConfiguration: LivingWorldConfiguration = {
  enabled: LIVING_WORLD_ENABLED && LIVING_WORLD_NPCS.every(id => LW_PROFILES.some(p => p.npcId === id)),
  profiles: LW_PROFILES.map(p => ({ ...p, enabled: LIVING_WORLD_NPCS.includes(p.npcId) })),
  tier1Reviewed: LIVING_WORLD_TIER1_REVIEWED
};
let mentorLifeEnabled=CH3_MENTOR_LIFE_ENABLED;
/** Independent host switch; no Action/HTTP grants autonomous permission. */
export function configureMentorLife(enabled:boolean):void {
  commitAtomically(snapshotWorld(),()=>registerMentorLifeWorld(WORLD,enabled));mentorLifeEnabled=enabled;
  refreshMentorLivingWorld();
}
function refreshMentorLivingWorld():void {
  livingWorld.stop();
  const reviewed=mentorReviewedProfiles(WORLD);
  if(reviewed.length)recoverLivingWorldAttempts(reviewed.map(p=>p.npcId));
  const profiles=(livingWorldConfiguration.profiles??LW_PROFILES).filter(p=>p.autonomyCapability!=='tier2_mentor_reviewed');
  const requested=livingWorldConfiguration.profiles?.filter(p=>p.autonomyCapability==='tier2_mentor_reviewed').map(p=>p.npcId);
  const mentorProfiles=livingWorldConfiguration.mentorReviewed===false?[]:mentorReviewedProfiles(WORLD).filter(p=>!requested?.length||requested.includes(p.npcId));
  livingWorld=createLivingWorldRunner(()=>WORLD,INTENT_QUEUE,{...livingWorldConfiguration,
    enabled:livingWorldConfiguration.enabled||mentorLifeEnabled,mentorReviewed:mentorLifeEnabled,
    profiles:[...profiles,...mentorProfiles]});
}
import { NPC_DAILY_LIFE_ENABLED } from '../shared/config.ts';
import { maintainDailyLife } from '../domain/npc-daily-rules.ts';
import { recordDailyBatch, withoutDailyFacts } from './npc-daily-commit.ts';
import { tickTownDaily } from './npc-daily-town-runner.ts';
import { tickSectDaily } from './npc-daily-sect-runner.ts';
import { dailyActivityText, guardDailyReply } from '../domain/npc-daily-view.ts';
let dailyLifeEnabled = NPC_DAILY_LIFE_ENABLED;
/** Default OFF; explicit shutdown releases optional reservations in the original world transaction. */
export function configureDailyLife(enabled:boolean):void {
  const on=enabled===true;
  commitAtomically(snapshotWorld(),()=>{
    if(on)WORLD.npcDailyLifeEnabled=true;else delete WORLD.npcDailyLifeEnabled;
    maintainDailyLife(WORLD,new Set(INTENT_QUEUE.items.map(i=>i.actorId)));
    saveWorldDelta(WORLD);
  });
  dailyLifeEnabled=on;clearPersistenceTracking(WORLD);
}
let socialExchangeEnabled = NPC_SOCIAL_EXCHANGE_ENABLED;
/** Rule-only rollout switch; persisted goals are retained while disabled. */
export function configureSocialExchange(enabled: boolean): void {
  socialExchangeEnabled=enabled;
  if(enabled)WORLD.npcSocialExchangeEnabled=true;else delete WORLD.npcSocialExchangeEnabled;
}
let livingWorld = createLivingWorldRunner(() => WORLD, INTENT_QUEUE, livingWorldConfiguration);
/** Server configuration boundary; never exposed through an Action/HTTP route. */
export function configureLivingWorld(configuration: LivingWorldConfiguration): void {
  livingWorld.stop();
  recoverLivingWorldAttempts();
  const { rulePolicy, planningGuard, ...data } = configuration;
  livingWorldConfiguration = { ...structuredClone(data), rulePolicy, planningGuard };
  livingWorld = createLivingWorldRunner(() => WORLD, INTENT_QUEUE, livingWorldConfiguration);
  if(WORLD.mentorLife)refreshMentorLivingWorld();
}
export function livingWorldStatus() { return livingWorld.status(); }
export function waitForLivingWorld(): Promise<void> { return livingWorld.idle(); }

/** 装配前的占位：关闭态、零调用（`bootstrap()` 会按配置重新装配） */
let cognition: CognitionRunner = createCognitionRunner({
  queue: INTENT_QUEUE, enabled: false, reason: '未装配（bootstrap 之前）'
});

/**
 * 是否要把**批内变化集**交出来给认知（`persistBatch` 的增量成本开关）。
 *
 * `false` 时：`persistBatch` **不算**变化集、`PersistResult.cognition` 恒 `null`、
 * 不派发任何认知 ⇒ AI 关闭路径与 T-061 **逐字节等价**（有定向断言钉着）。
 */
let cognitionOn = false;

/** Recheck authoritative participant location and world time after asynchronous model work. */
function dialogueParticipantsStillPresent(req: {playerId:string;npcId:string;loc:string;tick:number}): boolean {
  const npc = WORLD.npc[req.npcId];
  if (!npc || npc.departed || npc.loc !== req.loc || WORLD.tick < req.tick || WORLD.tick - req.tick > SOCIAL_IDLE_TTL_TICKS) return false;
  return loadPlayerById(req.playerId)?.loc === req.loc;
}

/* ============================================================================
 * ★ T-081：自由对话的装配（与认知并列的第二条 AI 链路）
 *
 * 三条边界与认知逐条对齐：
 *  ① runner 按 `isAiEnabled()` 装配 —— 关闭 ⇒ `dispatch()` 第一行返回 0；
 *  ② 投递点在 `runAction` 的 **COMMIT 之后**（回滚的批次不该发起对话）；
 *  ③ **没有自己的 timer**（唯一计时器在 `ai-gateway.withTimeout`，已 `unref()`）。
 * ========================================================================== */

/** 装配前的占位：关闭态、零调用（`bootstrap()` 会按配置重新装配） */
let dialogue: DialogueRunner = createDialogueRunner({
    canDeliver: dialogueParticipantsStillPresent,
    finalReplyGuard: pledgeReplyGuard,
    lifeSource: npcLifeSource,
    lifeReplyGuard,
    onLifeDelivered: lifeDelivered,
  enabled: false, reason: '未装配（bootstrap 之前）',
  submit: submitAuthoritativeEvent,         /* ★ T-090：回答走权威落库出口 */
  selfFacts: DB_SELF_FACT_PORT,             /* ★ T-237：自述锁定（快照在派发同步段取） */
  pairMemory: DB_PAIR_MEMORY_PORT          /* ★ T-236：长期记忆三区（快照在派发同步段取） */
});

/**
 * ★ 自由对话的**总开关**（与 `cognitionOn` 并列、同一条理由）。
 *
 * 为什么要这个布尔而不是每次问 `dialogue.status()`：`status()` 会复制一份对象，
 * 而它在**每个 talk 动作**上都会被问一次。更重要的是语义：
 * "这一轮装配到底有没有开"应该是一个**稳定的判断**，不是每次现查。
 */
let dialogueOn = false;

/* ★ T-087：Ambient Chat 的装配（第三条 AI 链路，与上面两条同一条纪律）。
   ⚠️ 它比 T-081 多一个**部署开关**（`AMBIENT_CHAT`）：关掉 ⇒ 连注入都不发生，
   于是 `talk` 逐字节回到"只有规则台词"的形态。 */
let ambient: AmbientRunner = createAmbientRunner({
    canDeliver: dialogueParticipantsStillPresent,
    finalReplyGuard: pledgeReplyGuard,
    lifeSource: npcLifeSource,
    lifeReplyGuard,
    onLifeDelivered: lifeDelivered,
  enabled: false, reason: '未装配（bootstrap 之前）'
});

/** ★ Ambient Chat 的总开关（与 `dialogueOn` 并列、同一条理由：稳定判断，不每次现查） */
let ambientOn = false;

/* ============================================================================
 * ★ SOC：社会场景对白的装配（第五类 AI 链路，与上面几条同一条纪律）
 *
 * ⚠️ 它比别的链路多一道**逐场景**的闸：**两位在场者都得在 `AMBIENT_CHAT_NPCS` 里**
 * （`ambientCovers`）—— 铁律 8 的例外是"显式名单里的人才许调 LLM"，
 * 于是一旦戏里有一位不在名单上，这场戏就只有**规则台词**（玩家照旧看得见）。
 * ========================================================================== */
let socialScene: SocialSceneRunner = createSocialSceneRunner({
  enabled: false, reason: '未装配（bootstrap 之前）'
});

/** ★ SOC 的总开关（与 `ambientOn` 并列；部署闸门也沿用 `AMBIENT_CHAT`） */
let socialSceneOn = false;

/* ★ T-191 / D-210：机缘自述的装配（第六类 AI 链路，同一条纪律）。判据只有「AI 可用 且 `FORTUNE_TALE` 没关」——
   不看名单、不看 tier：例外的边界是「撞上机缘」本身（规则层掷中），每桩一生至多一次（runner + 展示缓存）。 */
let fortuneTale: FortuneTaleRunner = createFortuneTaleRunner({ enabled: false, reason: '未装配（bootstrap 之前）' });
let fortuneTaleOn = false;
/* ★ C2-11d / D-310：资料 / 经历改写 runner（AI 关 ⇒ 关闭态：不 claim、不调用，快照照旧显示固定原文） */
let realmAi: RealmAiRunner = createRealmAiRunner({ enabled: false, reason: '未装配（bootstrap 之前）' });

/* ★ T-235：摘要 runner（AI 关 ⇒ 关闭态，只剩规则摘要）与生产 sink（`bootstrap()` 里装上） */
let summary: SummaryRunner = createSummaryRunner({ enabled: false, reason: '未装配（bootstrap 之前）' });
export const SESSION_SUMMARY_SINK = createSessionSummarySink({
  world: () => WORLD, runner: () => summary, playerOf: loadPlayerById
});
export function summaryRunnerStatus(): SummaryRunnerStatus {
  return summary.status();
}

/* ★ M7-07：AI 支线的装配。⚠️ 它是**唯一会写 `player.flags.questLog` 的 AI 链路**，
   所以默认关闭（`AI_SIDEQUEST` 要显式 `=1`），而且它的产出**不在这里落地**。 */
let sidequest: SideQuestRunner = createSideQuestRunner({
  enabled: false, reason: '未装配（bootstrap 之前）'
});

/** ★ AI 支线的总开关（与 `dialogueOn` / `ambientOn` 并列、同一条理由） */
let sideQuestOn = false;

/* ★ T-129：分层晋升的总开关（与上面几条并列、同一条理由：稳定判断，不每次现查）。
   语义 = **AI 可用** —— tier2 的价值是"能跟玩家自由对话"，AI 关着时晋升没有意义，
   而且会让"AI 关闭路径与改动前逐字节等价"这条纪律破掉（晋升会改 LOD 分档 / 移动频率）。 */
let tierPromotionOn = false;

/* ============================================================================
 * ★ World Idle Freeze（Friends Alpha 运营规则）：无人在线超过 grace ⇒ 世界冻结
 *
 * 装配三条讲究：
 *  ① **在线人数的唯一权威来源**是 `countOnlinePlayers()`（`players` 表的
 *     `online = 1 AND last_seen > now - STALE_MS`）—— 与 `/world` 的附近玩家列表
 *     用的是同一条条件，本模块**不自造第二套在线口径**；
 *  ② **定时器不在这里起**（与 `startWorldClock()` 同一条纪律：`bootstrap()` 会被测试
 *     反复调用，起钟/起 watch 必须显式，见 `startWorldIdleWatch()`）；
 *  ③ 判定只有一处：`evaluate()`。世界时钟问 `isFrozen()`，玩家心跳问 `noteActivity()`。
 * ========================================================================== */

const WORLD_IDLE: WorldIdleController = createWorldIdleController({
  enabled: WORLD_IDLE_FREEZE_ENABLED,
  graceMs: WORLD_IDLE_FREEZE_GRACE_MS,
  onlineCount: countOnlinePlayers,
  tick: () => WORLD.tick
});

/**
 * 诊断 / 测试用：**World Idle 控制器本身**（活引用，与 `world()` / `intentQueue()` 同一条口径）。
 *
 * 为什么交出活引用而不是只给一个只读状态：判定函数带可选时刻参数（`evaluate(nowMs)`），
 * 定向测试要用**确定的时刻**驱动"grace 到点"这件事 —— 否则只能真的睡 3 分钟。
 */
export function worldIdle(): WorldIdleController {
  return WORLD_IDLE;
}

/** 诊断 / 运维用：世界闲置状态的只读快照（含在线人数） */
export function worldIdleStatus(): WorldIdleStatus {
  return WORLD_IDLE.status();
}

/**
 * 诊断 / 测试用：**Intent 队列本身**。
 *
 * ⚠️ 与 `world()` 同一条口径：交出的是**活引用** —— 只给测试 / 探针 / 将来的诊断端点用。
 * 生产路径上往它里面放东西的只有 runner（`enqueueIntent`），取走它的只有
 * `evolveWorldOnce` 的那一次 `consumeIntents`。
 */
export function intentQueue(): IntentQueue {
  return INTENT_QUEUE;
}

/** 诊断 / 测试用：当前 Intent 队列长度（只读，不改队列） */
export function intentQueueSize(): number {
  return queueSize(INTENT_QUEUE);
}

/** 诊断 / 测试用：认知链路的只读状态快照（含一行人类可读的摘要） */
export function cognitionRunnerStatus(): CognitionRunnerStatus & { line: string } {
  const s = cognition.status();
  return { ...s, line: cognitionStatusLine(s) };
}

/** 诊断 / 测试用：自由对话链路的只读状态快照（含一行人类可读的摘要） */
export function dialogueRunnerStatus(): DialogueRunnerStatus & { line: string } {
  const s = dialogue.status();
  return { ...s, line: dialogueStatusLine(s) };
}

/** ★ T-087：诊断 / 测试用：Ambient Chat 链路的只读状态快照（含一行人类可读的摘要） */
export function ambientRunnerStatus(): AmbientRunnerStatus & { line: string } {
  const s = ambient.status();
  return { ...s, line: ambientStatusLine(s) };
}

/** ★ SOC：诊断 / 测试用：社会场景对白链路的只读状态快照（含一行人类可读的摘要） */
export function socialSceneRunnerStatus(): SocialSceneRunnerStatus & { line: string } {
  const s = socialScene.status();
  return { ...s, line: socialSceneStatusLine(s) };
}

/**
 * 取一份**行动开始前**的内存世界快照，供落盘失败时回滚（审计 P1-03）。
 *
 * ⚠️ 必须在领域层改 `WORLD` **之前**调用 —— 领域层是原地修改的，
 * 等 `performAction` / `advanceTime` 跑完再取就晚了：那时快照里已经是"行动后"的世界，
 * 回滚等于没回滚。所以调用点在 `runAction` / `evolveWorldOnce` 的最开头。
 *
 * 为什么是深拷贝（而不是任务里写的浅拷贝）：`WORLD.npc` / `WORLD.vars` / `WORLD.rumors`
 * 都是**在领域层被原地修改**的对象，浅拷贝只复制顶层引用 —— 回滚时这些嵌套对象仍是
 * 改过后的样子，内存态并没有真的回滚。`structuredClone` 对 `WorldState`（纯数据）是安全的。
 */
function snapshotWorld(): WorldState {
  return structuredClone(WORLD);
}

/** LW-RUNTIME-PERF-02/03：行动与后台事件提交前捕获完整世界，仅失败时分配还原对象。
 * 只供本次同步提交回滚使用，不落库、不跨进程、不省略任何世界字段。
 * 其他路径继续使用原 snapshotWorld，保留心跳无写入快路径的合同。
 */
function snapshotActionWorld(): Buffer | ReusableKnowledgeSnapshot {
  return captureKnowledgeSnapshot(WORLD);
}

/**
 * 一次「落盘 + 内存」的原子提交（审计 P1-03 修复）。
 *
 * `snapshot` 是**行动开始前**由 `snapshotWorld()` 取好的世界副本；落盘事务任一步失败时，
 * 用它覆盖当前 `WORLD` —— 否则会出现"数据库回滚了、内存还是新状态"的分裂：
 * 下一个请求会读到一份并不存在于存档里的世界。
 *
 * 事务本身把「保存玩家 + 追加事件 + 保存世界」包在一起（失败整体回滚），
 * 细节见 `db/driver.ts` 的 `transaction()`。
 */
/* CH3-SPAR S-B：镜像对手的存档快照来源（只读） */
registerMirrorSource({ candidates: (p) => listMirrorCandidates(p.id), load: (id) => loadCreationOwner(id) });
/* CH3-GOLDEN：师傅护法——有效师承里的师傅与其登记境界（学堂账在 game 层，domain 只拿结果） */
registerMentorGuardianSource((p, w) => {
  try { const c = schoolContext(p, w)?.mentor.contract; return c && c.endedTick === undefined ? { npcId: c.mentorId, realm: w.npc[c.mentorId]?.realm ?? 0 } : undefined; } catch { return undefined; }
});
function commitAtomically<T>(snapshot: WorldState | Buffer | ReusableKnowledgeSnapshot, fn: () => T, immediate = false): T {
  try {
    return transaction(fn,immediate || (CH3_CAUSAL_ENABLED&&CH3_CLINIC_ENABLED));
  } catch (e) {
    WORLD = snapshot instanceof ReusableKnowledgeSnapshot ? restoreKnowledgeSnapshot(snapshot) : Buffer.isBuffer(snapshot) ? deserialize(snapshot) as WorldState : snapshot;
    // Rollback also preserves the current host permission, including explicit OFF.
    if(!mentorLifeEnabled)delete WORLD.mentorLife;
    throw e;
  }
}

/**
 * **事件的唯一落库出口** —— 落盘 + 立刻提纯出本批的传闻（T-026）。
 *
 * 为什么必须收成一个函数：传闻要记 `causeEventId`，而 `events[i]` 的真实 id
 * 只有 `appendEventsWithIds` 知道。也就是说，**"事件"与"它们的 id"同时在手的那一刻**
 * 只存在于这一行之后 —— 分散到各个调用点去写，迟早有一处漏掉，
 * 而"漏掉"的表现是**传闻静默消失**（不是报错），最难发现的那种坏法。
 *
 * 顺序：先落事件（拿到 id）→ 再提纯传闻（翻成真实 id）→ 最后由调用方 `saveWorld`。
 * 提纯必须在 `saveWorld` 之前，否则本批传闻要等下一次落库才写盘，
 * 进程在这里挂掉就白丢一条。
 *
 * 返回最后一条事件的 id（供需要游标的调用方使用），以及**本批的真实 id 表**。
 *
 * 为什么要交出 id 表（审计 P1-02）：动作响应只带本次动作自己的事件，
 * 前端据此判断"我确实拿到了哪些 id"，才能安全推进轮询游标而不越过别人的事件。
 * 这张表本来就由 `appendEventsWithIds` 产出，转交出去比前端猜"最新 id"可靠。
 *
 * ★ **T-057：返回的是"本批的权威子集 + 展示子集"**（见 `PersistResult`）——
 * 调用方（`runAction` / `evolveWorldOnce` / …）必须用 `ids` 配 `authoritative`、
 * 用 `presentation` 走展示通道，**不要再拿完整的 `events` 去配 `ids`**（下标会对不上）。
 */
export interface PersistResult {
  /** 权威事件里最后一条的 id（没有权威事件时 = 当前全表最大 id） */
  last: number;
  /** 与 `authoritative` **同序**的真实 id —— 这就是 `ActionOutcome.eventIds` */
  ids: number[];
  /** 本批的**权威**事件（与 `ids` 同序） */
  authoritative: GameEvent[];
  /** 本批的**展示**事件（带自己的 `pid`；不占权威 id） */
  presentation: PresentationItem[];
  /** 展示事件与 pid 的配对，供 `polishBatch` 的展示线用 */
  presentationTargets: PresentationPolishInput[];
  /**
   * ★ **T-062：认知投递所需的批内变化集**（`null` = 不投递）。
   *
   * 只在 **AI 开启**时非空（`cognitionOn`）—— AI 关闭时这一项恒 `null`，
   * 且连计算都不做 ⇒ 与 T-061 逐字节等价。
   *
   * ⚠️ 它是**纯数据、批内有效**：不进 `WorldState`、不落库、不参与 parity。
   * 为什么必须由 `persistBatch` 交出来（而不是调用方自己算）：变化的**唯一真实来源**
   * （T-055 传播命中）是"取走即清"的消费语义，而它只在这一层可取。
   */
  cognition: CognitionDispatch | null;
}

/* ============================================================================
 * ★ T-058：QuestOpportunity —— 「本轮世界真的变了什么」的观测与接纳
 *
 * ## 它挂在哪、为什么必须挂在那里
 *
 * 挂 `persistBatch` 的**既有派生与 promotion 之后**（架构 §19.0 明令）：
 *   · 机会要引用**真实事件 id** ⇒ 只有 `appendEventsWithIds` 之后才存在（同传闻 / 关系 / 感知）；
 *   · 它读**本轮的 change set**（传播命中 / 跨档 / 势力变化 / 关系跨档），
 *     而不是"保存时重读世界再和上一版 diff 猜"（那正是 §19.0 禁止的做法）。
 *
 * ## 两条纪律
 *
 * 1. **空批也要跑**：传播（T-055）挂在 `tickClock`，而世界时钟那一轮的 evolve 事件
 *    可以是空的 —— 只在"有事件"那一支检测，就会漏掉"空批但学到新知识"那一类机会
 *    （与 T-074 的 `key_knowledge` 漏接是同一个形状）。
 * 2. **只写两个新字段**：`questOpportunities` / `opportunityLedger`。
 *    本函数**不** push 任何事件、**不**碰 Fact / Knowledge / Memory / Relation / Promotion ——
 *    于是"开了机会检测"与"关着"对世界真值逐字节等价（有定向断言钉着）。
 * ========================================================================== */

/** 关系跨档的"变化前"读数（**必须在 `deriveRelations` 之前取** —— 它才是改分数的那个） */
interface RelationBandProbe {
  npcId: string;
  playerId: string;
  /** 那条**真实**事件 id（就是造成这次关系变化的原因事件） */
  eventId: number;
  before: number;
}

/**
 * 采集"关系可能被改变"的那些（NPC, 玩家）对，并记下**变化前的 `score`**。
 *
 * 只扫本批的**权威**事件（展示事件不进派生，与 T-057 同一条口径），
 * 且只取同时带 `npcId` 与 `actor` 的那些 —— 那正是 `deriveRelations` 会写关系的那一类。
 */
function collectRelationBandProbes(events: readonly GameEvent[], ids: readonly number[]): RelationBandProbe[] {
  const out: RelationBandProbe[] = [];
  for (let i = 0; i < events.length; i++) {
    const e = events[i]!;
    const id = ids[i];
    if (e.presentation === true) continue;
    if (!e.npcId || !e.actor) continue;
    if (typeof id !== 'number' || !Number.isInteger(id) || id <= 0) continue;
    const st = WORLD.npc[e.npcId];
    if (!st) continue;
    out.push({ npcId: e.npcId, playerId: e.actor, eventId: id, before: relationOf(st, e.actor).score });
  }
  return out;
}

/** 把"变化前"读数与**变化后**读数比一遍：只有真的跨档的才交出去（判据在检测层） */
function relationBandChangesOf(probes: readonly RelationBandProbe[]): RelationBandChange[] {
  const out: RelationBandChange[] = [];
  for (const p of probes) {
    const st = WORLD.npc[p.npcId];
    if (!st) continue;
    const after = relationOf(st, p.playerId).score;
    if (after === p.before) continue;
    out.push({ npcId: p.npcId, playerId: p.playerId, eventId: p.eventId, before: p.before, after });
  }
  return out;
}

/**
 * 检测 + 接纳一轮 QuestOpportunity（**纯只读 + 两个新字段**）。
 *
 * 脏标记只在"队列 / 账本真的动过"时打 —— 于是没有任何因果变化的轮次
 * 连一个键都不会多写（PERF-P1 的增量落库仍然精确）。
 */
function runQuestOpportunity(
  batch: CommittedBatch,
  probes: readonly RelationBandProbe[],
  /**
   * ★ T-062：本轮的**传播命中**由调用方取一次再传进来。
   *
   * 它是"取走即清"的消费语义（`takePropagationHits`），而 T-058 的机会与 T-062 的认知
   * **都要吃它** —— 在函数里各取一次，第二个必然拿到空数组（静默少一半来源）。
   * 于是取用点收在 `persistBatch` 一处，这里只收结果（语义与改动前逐字节一致）。
   */
  knowledgeHits: readonly PropagationHit[]
): void {
  const changes: OpportunityChangeSet = {
    thresholds: thresholdChangesOf(batch),
    factions: factionChangesOf(batch),
    /* ★ 传播命中是**消费**语义（取走即清）——同一批不会被检测两次 */
    knowledge: knowledgeHits,
    relationBands: relationBandChangesOf(probes)
  };
  /*
   * ★★ **SOC（T-154/T-155）：世界事件 → 社会场景** —— 排在机会检测**之前**。
   *
   * 顺序就是产品口径本身（用户 §核心原则 1）：**World Event 先于 Quest**。
   * 它读的是**同一份**变化集（跨档 / 势力 / 传播命中）——不重读末态、不另造一套判据；
   * 场景的产生**零 LLM**（对白是玩家真正看见时才发生的事，见 `runAction`）。
   *
   * ⚠️ 它**每批都跑**（含空批）：到期清理必须每批必经，否则过期场景会一直留在世界里
   * （与 T-058 那条"空批也要跑"的理由不同，但同样必要）。
   */
  const sceneDrafts = detectSocialScenes(WORLD, batch, changes);
  const sceneApplied = applySocialScenes(WORLD, sceneDrafts, WORLD.tick);
  /*
   * ★ 场景 ⇒ 机会（**复用 T-058 的队列**）：委托仍然要玩家当面交谈才可能被托付，
   * 落地仍走 `applyQuestProposal` —— 这里只是让"他有事在身"这道理有真实依据。
   */
  const sceneOpps = sceneApplied.created.length ? sceneQuestOpportunities(sceneApplied.created) : [];

  const drafts = detectQuestOpportunities(WORLD, batch, changes);
  const applied = applyQuestOpportunities(WORLD, [...drafts, ...sceneOpps], WORLD.tick);
  if (applied.accepted > 0 || applied.pruned > 0 || applied.ledgerPruned > 0) {
    markMetaChanged(WORLD, 'questOpportunities');
  }
}

/* ============================================================================
 * ★ T-062：把「本轮世界真的变了什么」交给认知（与 T-058 **同一批变化**，不重读末态猜）
 *
 * 形状来自 T-059 的 `CognitionChangeSet`，四类来源全部**结构化**（不解析文案）：
 *   · `knowledge`        —— T-055 传播命中（**与 T-058 共用同一次取用**）
 *   · `worldChanges`     —— 跨档 / 势力变化（重要度由 T-058 的规则表赋值）
 *   · `keyNpcPresence`   —— 本批 **world 级**且点名到 NPC 的事件（"关键人物出现 / 离开"）
 *   · `relationBands`    —— 关系跨档（沿用 T-058 的前后读数）
 * ========================================================================== */

function cognitionChangesOf(
  events: readonly GameEvent[],
  ids: readonly number[],
  knowledgeHits: readonly PropagationHit[],
  probes: readonly RelationBandProbe[]
): CognitionChangeSet {
  const changes = emptyCognitionChanges();
  const worldChanges: Array<{ location: string; eventId: number; importance: number }> = [];
  const keyNpcPresence: Array<{ npcId: string; eventId: number; to: string }> = [];

  const batch: CommittedBatch = { events, ids };
  for (const t of thresholdChangesOf(batch)) {
    if (!t.location) continue;
    worldChanges.push({ location: t.location, eventId: t.eventId, importance: importanceOfBand(t.toBand) });
  }
  for (const f of factionChangesOf(batch)) {
    if (!f.location) continue;
    worldChanges.push({ location: f.location, eventId: f.eventId, importance: IMPORTANCE_FACTION_CHANGED });
  }

  for (let i = 0; i < events.length; i++) {
    const e = events[i]!;
    const id = ids[i];
    if (e.presentation === true) continue;
    if (!e.npcId) continue;
    if (resolveAudience(e) !== 'world') continue;      /* 只有"天下皆知"那一档才是关键人物变动的载体 */
    if (typeof id !== 'number' || !Number.isInteger(id) || id <= 0) continue;
    const to = WORLD.npc[e.npcId]?.loc;
    if (typeof to !== 'string' || to === '') continue;
    keyNpcPresence.push({ npcId: e.npcId, eventId: id, to });
  }

  return {
    knowledge: knowledgeHits,
    worldChanges,
    keyNpcPresence,
    relationBands: relationBandChangesOf(probes)
  };
}

/**
 * **认知的带外投递**（fire-and-forget）—— 排在 **COMMIT 之后**。
 *
 * 三条纪律：
 *  ① **不 await、不返回 promise**：调用方（`runAction` / `evolveWorldOnce`）拿到的是
 *     "已派发"这件事本身，**不是结果**；
 *  ② **排在事务之外**：回滚的批次不该派发（`batch.cognition` 会随回滚一起作废）；
 *  ③ **异常不外溢**：认知是增强层 —— 它炸了只能是一条日志，绝不能弄坏一次成功的落库。
 */
function dispatchCognition(batch: PersistResult): void {
  // This entry is called only after the enclosing world transaction has committed.
  try { livingWorld.dispatch(batch.authoritative, batch.ids); }
  catch { domainLog('LIVING_WORLD_FAILED', { reason: 'persistence_failed' }); }
  if (!batch.cognition) return;
  try {
    cognition.dispatch(WORLD, { ...batch.cognition, excludedRoots: livingWorld.ownedRoots() });
  } catch (e) {
    domainLog('COGNITION_RESULT', {
      ok: false,
      reason: e instanceof Error ? e.message : 'dispatch_threw'
    });
  }
}

/**
 * ★ **自由对话的带外投递**（fire-and-forget）—— 排在 **COMMIT 之后**（与认知并列）。
 *
 * 为什么读 `events` 里的 `freeDialogue` 载荷、而不是在这里重算一次规则台词：
 * 那句兜底台词是**领域层已经选好**的（`npcReply()` 会推进 `st.last`，重放会推两格）。
 * 载荷随事件带出，装配层只做"搬运 + 起 promise"。
 *
 * 三条纪律（与 `dispatchCognition` 逐条同构）：
 *  ① **不 await**：`runAction` 拿到的是"已派发"这件事，不是回答；
 *  ② **排在事务之外**：回滚的批次不该发起对话（玩家会等一个不存在的回答）；
 *  ③ **异常不外溢**：对话是增强层，它炸了只能是一条日志。
 */
function dispatchDialogue(events: readonly GameEvent[], p: Player): void {
  for (const e of events) {
    const pending = e.freeDialogue;
    if (!pending || !e.npcId) continue;
    /* 下面这些字段的搬运与 T-087 完全同构 —— 两条链路的载荷**刻意分开**
       （`e.ambientChat` 走 `dispatchAmbient`），runner 因此不需要再判"这次算哪条"。 */
    try {
      dialogue.dispatch(WORLD, p, {
        playerId: p.id,
        playerName: p.name,
        npcId: e.npcId,
        /* 显示名在这里解析（领域层不查表；展示项需要"谁在说"） */
        npcName: npcDefOf(WORLD, e.npcId)?.name ?? e.npcId,
        loc: e.loc ?? p.loc,
        playerText: pending.playerText,
        ...(pending.talkTurnId?{talkTurnId:pending.talkTurnId}:{}),
        ruleReply: pending.ruleReply,
        tick: WORLD.tick,
        sessionGeneration: dialogueSessionGeneration(dialogueHistoryKey(p.id, e.npcId)),
        ...(pending.social ? { social: pending.social } : {}),    /* ★ M8 */
        ...(pending.priorLine ? { priorLine: pending.priorLine } : {}),  /* ★ T-226 */
        ...(pending.earlier?.length ? { earlier: pending.earlier } : {}) /* ★ T-228 */
      });
    } catch (err) {
      domainLog('DIALOGUE_RESULT', {
        ok: false, npc: e.npcId,
        reason: err instanceof Error ? err.message : 'dispatch_threw'
      });
    }
  }
}

/**
 * ★ **Ambient Chat 的带外投递**（T-087）—— 与 `dispatchDialogue` **并列的第二处**投递。
 *
 * 三条纪律与上面那一条**逐字相同**（不 await · 排在事务之外 · 异常不外溢），
 * 所以这里不重复解释；只说明**为什么是第二个循环而不是合并成一个**：
 *
 *   · 载荷不同（`e.ambientChat` vs `e.freeDialogue`）；
 *   · 目标 runner 不同（`ambient` vs `dialogue`）；
 *   · 多带四个字段（`turn` / `maxTurns` / `closing`），而它们**只对 ambient 有意义**。
 *
 * 合并成一个循环就得在循环里按"载荷是哪个"再分叉一次 —— 那正是本设计要避免的
 * "同一个判据两处各判"（两条链路的判据已经各自落在 `*Covers` 里了）。
 */
/**
 * ★ **T-191 / D-210：机缘自述的带外投递** —— 与 `dispatchAmbient` 并列。载荷是 `e.fortuneTale`；
 * 讲哪桩、用掉没有、回放还是兜底，全在 runner 里判（不在这里再判一遍）。异常不外溢。
 */
function dispatchFortuneTale(events: readonly GameEvent[], p: Player): void {
  for (const e of events) {
    const pending = e.fortuneTale;
    if (!pending || !e.npcId) continue;
    try {
      fortuneTale.dispatch(WORLD, p, {
        key: pending.key, ruleReply: pending.ruleReply, npcId: e.npcId,
        npcName: npcDefOf(WORLD, e.npcId)?.name ?? e.npcId,
        loc: e.loc ?? p.loc, tick: WORLD.tick
      });
    } catch (err) {
      domainLog('FORTUNE_TALE_RESULT', { ok: false, npc: e.npcId, reason: err instanceof Error ? err.message : 'dispatch_threw' });
    }
  }
}

function dispatchAmbient(events: readonly GameEvent[], p: Player): void {
  for (const e of events) {
    const pending = e.ambientChat;
    if (!pending || !e.npcId) continue;
    try {
      ambient.dispatch(WORLD, p, {
        playerId: p.id,
        playerName: p.name,
        npcId: e.npcId,
        /* 显示名在这里解析（领域层不查表；展示项需要"谁在说"） */
        npcName: npcDefOf(WORLD, e.npcId)?.name ?? e.npcId,
        loc: e.loc ?? p.loc,
        playerText: pending.playerText,
        ...(pending.talkTurnId?{talkTurnId:pending.talkTurnId}:{}),
        ruleReply: pending.ruleReply,
        turn: pending.turn,
        maxTurns: pending.maxTurns,
        social: pending.social,
        tick: WORLD.tick,
        sessionGeneration: dialogueSessionGeneration(dialogueHistoryKey(p.id, e.npcId)),
        ...(pending.earlier?.length ? { earlier: pending.earlier } : {})   /* ★ T-230 */
      });
    } catch (err) {
      domainLog('AMBIENT_RESULT', {
        ok: false, npc: e.npcId,
        reason: err instanceof Error ? err.message : 'dispatch_threw'
      });
    }
  }
}

function clinicAtomicHost(batch:PersistResult,actor?:Player):ClinicAtomicHost {
  const host:ClinicAtomicHost={enabled:CH3_CLINIC_ENABLED,snapshot:()=>snapshotActionWorld(),restore:snapshot=>{
      WORLD=snapshot instanceof ReusableKnowledgeSnapshot?restoreKnowledgeSnapshot(snapshot):Buffer.isBuffer(snapshot)?deserialize(snapshot) as WorldState:snapshot as WorldState;
    },
    append:event=>{
      const prior=batch.cognition?{...batch.cognition,events:[...batch.cognition.events],ids:[...batch.cognition.ids]}:null;
      const one=persistBatch([structuredClone(event)]);
      batch.authoritative.push(...one.authoritative);batch.ids.push(...one.ids);batch.presentation.push(...one.presentation);
      batch.presentationTargets.push(...one.presentationTargets);batch.last=one.last;
      if(one.cognition){const next=one.cognition;
        batch.cognition=prior?{events:[...prior.events,...next.events],ids:[...prior.ids,...next.ids],
          excludedRoots:[...(prior.excludedRoots??[]),...(next.excludedRoots??[])],changes:mergeCognitionChanges(prior.changes,next.changes)}:next;
      }
      return one.ids[0]!;
    },onOutcome:chapterCouplingEnabled()?(outcome,_event,eventId)=>{
      const receipt=outcome.receipt;if(!receipt||outcome.replay||outcome.rejected||receipt.op!=='report'||receipt.state!=='completed')return;
      const p=loadPlayerById(receipt.actorId);if(!p)return;
      const notice=settleClinicReputation(WORLD,p,outcome,eventId);if(!notice)return;
      savePlayer(p);if(actor?.id===p.id)Object.assign(actor,p);
      // Same original append/Observation transaction, private rule text only.
      host.append(notice);
    }:undefined};
  return host;
}
function persistBatch(events: GameEvent[],nowUtc?:number): PersistResult {
  /*
   * ★★ T-057：**在落库之前把两类事件分开**（用户 2026-09-21 裁决 2）。
   *
   * 分流发生在这一行，而不是"落库之后再过滤" —— 因为过滤不掉的东西是
   * `world_events` 的自增值本身：展示事件只要占号，"玩家在不在场"就会改变
   * 后续**真实事件**的数字 id，而那个 id 会进 Knowledge / Memory / 升格快照 /
   * 确定性 tie-break。所以展示事件从这里起就**不碰权威序列**。
   */
  const authoritative: GameEvent[] = [];
  const presentationEvents: GameEvent[] = [];
  for (const e of events) {
    if(e.npcDailyLife && e.presentation === true)throw Error('npc_daily_stage_commit_rejected');
    prepareEventDelivery(e);
    (e.presentation === true ? presentationEvents : authoritative).push(e);
  }

  /*
   * ★ T-062：**传播命中只取一次**（`takePropagationHits` 是"取走即清"的消费语义）。
   * T-058 的机会检测与 T-062 的认知**都要吃它** —— 各取一次的话第二个必然拿到空数组。
   * 取用点收在这一行，两家只收结果（对 T-058 而言语义与改动前逐字节一致）。
   */
  const knowledgeHits = takePropagationHits(WORLD);
  let cognitionInput: CognitionDispatch | null = null;

  let last: number;
  let ids: number[];

  if (!authoritative.length) {
    /*
     * ★★ T-074：**本批没有权威事件，也必须评估一次升格。**
     *
     * 为什么这一行不能省（用户 §六 点名的漏接）：
     *   `key_knowledge` 的写入方**不在本批事件里** —— 除了 `deriveObservation` 那条，
     *   还有 **T-055 传播**：它挂在 `world-tick.tickClock`（逐 tick），由
     *   `evolveWorldOnce` 或 `afterAction` 调用。而**世界时钟那一轮的 evolve 事件列表可以是空的**
     *   ⇒ 如果评估只挂在"有事件"那一支，那个刚听说了要命事情的路人就得等
     *   **下一次无关的 persistBatch** 才碰巧升格，甚至永远不升。
     *
     * 代价：空批也要扫一遍世界。`evaluatePromotionReasons` 是纯读、`promoteNpcPersistence`
     * 只在真的够格时才写 —— 世界演化/空动作的频率下这点开销可以忽略（NPC 数量 ≤ 34）。
     *
     * ⚠️ 它**不产出事件、不消耗随机数**：`parity` 走 `performAction`（不经 persistBatch），
     * 所以这条接线对 parity 的哈希零影响。
     */
    promoteEligible(WORLD);
    /*
     * ★ T-129：**空批也要评估分层晋升** —— 与上面 `promoteEligible` 逐字同一条理由：
     * 关键知识的写入方 T-055 传播挂在 `tickClock`，那一轮的 evolve 事件列表**可以是空的**。
     * 不评估的话，"刚听说了要命事情的人"就得等下一次无关动作才碰巧晋升，甚至永远不升。
     */
    if (tierPromotionOn) promoteTierEligible(WORLD);
    last = lastEventId();
    ids = [];
    /*
     * ★ T-058：**空批也必须跑一次机会检测。**
     *
     * 传播（T-055）挂在 `tickClock`，而世界时钟那一轮的 evolve 事件列表**可以是空的** ——
     * 那时 `changes.knowledge` 里仍有真实命中（带着**原始** sourceEventId）。
     * 若只在"有事件"那一支检测，这类机会永远长不出来。
     * （与 T-074 的 `key_knowledge` 漏接是同一个形状：判据的写入方不在本批事件里。）
     */
    runQuestOpportunity({ events: authoritative, ids }, [], knowledgeHits);
    /*
     * ★ T-062：**空批也要投递认知**（与上面 T-058 那条同一条理由）：传播挂 `tickClock`，
     * 而世界时钟那一轮的 evolve 事件列表可以是空的 —— 那种轮次里"某 NPC 刚听说了要命的事"
     * 正是最该想一下的时候。
     *
     * ⚠️ 只在 `cognitionOn` 时构造 ⇒ AI 关闭路径连这次构造都不做（与 T-061 逐字节等价）。
     */
    if (cognitionOn) {
      cognitionInput = {
        events: authoritative,
        ids,
        changes: { ...emptyCognitionChanges(), knowledge: knowledgeHits }
      };
    }
  } else {
    const r = appendEventsWithIds(WORLD, authoritative, {evolutionEvidence:LIVING_WORLD_EVOLUTION_EVIDENCE_ENABLED,
      situationIncidentEvidence:worldIncidentEnabled(),...(nowUtc===undefined?{}:{nowUtc})});
    last = r.last;
    ids = r.ids;
    recordDailyBatch(WORLD,{authoritative,ids},new Set(INTENT_QUEUE.items.map(i=>i.actorId)));
    const ordinaryBatch=withoutDailyFacts(authoritative,ids);
    { // Daily receipts are not a new Knowledge, cognition, task or numeric-write source.
    const {authoritative,ids}=ordinaryBatch;
    linkLifeEvents(WORLD,authoritative,ids,nowUtc??Date.now());
    materializeScopedWorldEvents(WORLD, authoritative, ids);
    linkSectRumorEvents(WORLD,authoritative,ids);
    materializePeerGrowthReviews(WORLD,authoritative,ids);

    /*
     * ★ T-058：关系跨档的**"变化前"读数** —— 必须在这里取。
     * `deriveRelations` 就在下面几行：它是**唯一**改关系分的地方，等它跑完再取"前值"就晚了
     * （题面就是"关系跨档"，前后读数缺一不可）。只扫本批带 `npcId` + `actor` 的权威事件，
     * 成本与"本批事件数"同阶（不扫全体 NPC）。
     */
    const bandProbes = collectRelationBandProbes(authoritative, ids);

    deriveRumors(WORLD, authoritative, ids);
    /* ★ T-188：**告示落地** —— 与传闻同位置同理由：告示要指回真实 `world_events.id`，
       而主键只有落库之后才存在。动作层只在事件上挂"要贴什么"，这里拿到 id 才写成真告示。 */
    materializeNotices(WORLD, authoritative, ids);
    /* ★ T-096：出事事件的真实 id 回填进事件记录（委托机会的持续信号只能指回真实事件） */
    noteIncidentEventIds(WORLD, authoritative, ids);
    deriveRelations(WORLD, authoritative, ids);   /* 同批：两者都靠这串 id 指回源头事件 */
    /*
     * ★ T-051：现场感知 —— 「世界发生了」 ⇒ 「谁真的看到了」。
     *
     * 为什么必须挂在**这里**（与传闻 / 关系是同一条理由）：
     *   每条知识的主语是一个 `FactRef{kind:'event', id}`，而那个 id 是 `world_events.id` ——
     *   **事件在落库之前根本不知道自己 id**。所以"事件"与"它们的 id"同时在手的那一刻
     *   只有 `appendEventsWithIds` 的这一行之后；**绝不**给没落库的事件编一个 id。
     *
     * 它**不产出事件、不消耗随机数**，只经 `learnKnowledge()` 写 `NpcState.knowledge`
     * 一个字段（不写 memory、不改 relation、不触发升格、不调 AI）。
     * ⇒ 对"世界怎么演化"零扰动；知识是记账，不是叙事事实。
     *
     * 顺序：排在 `deriveRelations` 之后（架构 §3.1 的派生物顺序）。
     * ★ T-074 起它**不只是** Observation 的下游：`key_knowledge` 的判据读的是 `NpcState.knowledge`，
     * 而那条链的另一个写入方是 T-055 传播（挂在 `tickClock`）—— 所以**空批那一支也要评估**
     * （见上面那段）。两条路都收敛到同一个 `promoteEligible()`，没有第二套评估。
     *
     * ★ T-057：入参一律是**权威子集** —— 展示事件不进 Observation（这就是"观察者不再
     * 改写 NPC 知识"的落点）。
     */
    deriveObservation(WORLD, authoritative, ids);
    deriveSectPeerDutyKnowledge(WORLD, authoritative, ids);
    /*
     * ★ T-049 / T-074：本批里有没有谁"值得被世界记住"（transient → persistent）。
     *
     * 为什么必须挂在**这里**（而不是 worldTick / tickClock）：
     *   ① 触发器要读**本批事件**（`important_event` 的判据是"点名到他的世界级/重头戏事件"）；
     *   ② 它还要读**刚写下的关系分与 core 记忆**（`relation_band` / `core_memory`）——
     *      那是 `deriveRelations` 刚写的；
     *   ③ `sourceEventId` 要填**真实事件 id**，那串 id 只有 `appendEventsWithIds` 之后才存在。
     * 与 T-026 传闻、T-028 关系是同一条理由：**"事件"与"它们的 id"同时在手的那一刻只有这里**。
     *
     * ⚠️ 它**不产出事件、不消耗随机数**，只按判定改 `npcDefs` 与 `persistence`。
     * 升格是记账，不是叙事事实：玩家不会收到"某某被世界记住了"这种旁白（同 D-052 的口径）。
     */
    promoteEligible(WORLD, { events: authoritative, ids });
    /*
     * ★ T-129：**排在 persistence 升格之后** —— 两者读同一批刚写下的状态
     * （`deriveRelations` 写的 core 记忆 / 关系、`deriveObservation` 写的关键知识），
     * 但彼此独立（一个改 `persistence`、一个改 `tier`），没有顺序依赖，排在一起只为可读。
     * 名额在这一刻现算：够格的人多于剩余名额时，按"关系强度降序 → id 升序"取（确定性）。
     */
    if (tierPromotionOn) promoteTierEligible(WORLD);
    /*
     * ★ T-058：**排在既有派生与 promotion 之后**（架构 §19.0 的位置要求），
     * 且在 `saveWorldDelta` 之前 —— 于是本轮的脏标记与世界状态在同一次落盘里。
     */
    runQuestOpportunity({ events: authoritative, ids }, bandProbes, knowledgeHits);
    /*
     * ★ T-062：把**同一批**变化交给认知（不重读末态猜 —— 架构 §19.0 / T-059 的同一口径）。
     * 放在 `runQuestOpportunity` 之后只是可读性考虑：两者都是**纯读 + 各自账本**，
     * 没有任何顺序依赖（认知只写 runner 内的计数器与队列，一个字节都不写世界）。
     */
    if (cognitionOn) {
      cognitionInput = {
        events: authoritative,
        ids,
        changes: cognitionChangesOf(authoritative, ids, knowledgeHits, bandProbes)
      };
    }
    }
  }

  /*
   * ⚠️⚠️ T-057 收口：**这里刻意不再做 Simulation Boundary 结算**。
   *
   * 曾经的写法是在本函数末尾直接调 `settleLifecycleBoundary(...)` —— 那是错的：
   * `persistBatch` 服务的路径远多于"一次世界演化"（`look` / `presence` / `markSeen` /
   * `seedWorld` / `openingFor` 都走它），于是**看一眼就能让到期的路人被回收、
   * 或让世界长出一个生面孔**，直接违反第一条红线。
   *
   * 现在这条链由 `settleSimulationBoundaryAfterEvolution()` 在**并且只在**
   * "本次真的跑过 `worldTick`"的路径上收口（见它的说明）。判据在
   * `world-tick.settleSimulationBoundary`，是结构性的（`worldTick` 才发信号）。
   */

  /* 展示事件进**独立通道**（自己的 pid，绝不占 `world_events` 的号） */
  const refs: PresentationRef[] = pushPresentationEvents(presentationEvents, WORLD.tick);
  const presentation: PresentationItem[] = [];
  /* polish 需要 (事件原文, pid) 的配对 —— 按传入顺序对齐（`pushPresentationEvents` 保序） */
  const presentationTargets: PresentationPolishInput[] = [];
  for (let i = 0; i < presentationEvents.length && i < refs.length; i++) {
    const item = presentationItemOf(refs[i]!.pid);
    if (!item) continue;
    presentation.push(item);
    presentationTargets.push({ event: presentationEvents[i]!, loc: refs[i]!.loc, pid: refs[i]!.pid });
  }

  /* 润色由调用方在整个提交成功后调度；这里不能启动不可回滚的异步任务。 */
  /* P4 领域日志：重要事件（行迹）落库即留痕 —— 数量极少，逐条记不刷屏 */
  for (const e of authoritative) {
    if (e.memo) domainLog('IMPORTANT_EVENT', { actor: e.actor, kind: e.t, text: e.text.slice(0, 40) });
  }
  return { last, ids, authoritative, presentation, presentationTargets, cognition: cognitionInput };
}

/**
 * ★★ **T-090（F-6）：带外但走权威的单条事件提交出口**。
 *
 * 用途：让**自由对话的 AI 回答**落库（进 `world_events`），从而
 *   ① **刷新后仍在**（`scope=self` 回放）；
 *   ② **被对话的那个** NPC 以 `directed` 角色形成 Knowledge（事件带 `npcId`）。
 *
 * ## 为什么它不是"第三条写入路径"
 *
 * 它**原样复用 `persistBatch`**（唯一的落库出口）⇒ 传闻 / 关系 / 观察 / 升格 / 任务机会
 * 全部走**同一条派生序列**；事务写法与 `runAction` / `evolveWorldOnce` 同构
 * （`commitAtomically` + `saveWorldDelta`，事件与世界**同成同败**）。
 * 换言之：只是把那一条既有出口开了一个**单条**入口，没有新增任何旁路。
 *
 * ## 刻意**不**做的两件事（都写在这里，免得后人以为漏了）
 *
 * - **不派发润色**（`polishCommitted`）：那是"给**规则**文本润色"，而这里的文本
 *   **本来就是 AI 写的那一句** —— 再润一次等于让 AI 改写 AI。
 * - **不派发认知**（`dispatchCognition`）：避免"AI 回答 ⇒ 再触发一次 AI 思考"的连锁。
 *
 * @returns 落库后这条事件的真实 `world_events.id`（`persistBatch` 的 `last`）。
 */
export function submitAuthoritativeEvent(event: GameEvent): number {
  const committedTick=WORLD.tick;
  /*
   * 失败时回滚**内存**世界（`commitAtomically` 的既有语义）——
   * 否则会出现"数据库回滚了、内存还是新状态"的分裂（审计 P1-03 的同一处修法）。
   */
  const before = snapshotActionWorld();
  const batch = commitAtomically(before, () => {
    const r = persistBatch([event]);
    saveWorldDelta(WORLD);
    return r;
  });
  recordTalkDelivery(batch.last,event,Date.now(),committedTick);
  return batch.last;
}

/**
 * 奇遇/世界事件公开后效的权威级联发布出口（`world_shift` / `rumor_add` 等公开或场景事实）。
 *
 * 复用 `persistBatch` + `saveWorldDelta` + `dispatchCognition`，使奇遇产生的公开变故与传闻
 * 能够真实进入在场 NPC 观察（`NpcState.knowledge`）、传闻派生、路人升格、世界机会队列
 * （`world_threshold` / `faction_changed` / `knowledge_changed`）与后台认知；
 * 刻意不走 `polishCommitted`（避免二次润色）且不触发 `settleSimulationBoundaryAfterEvolution`（严守 T-057 红线）。
 */
export function publishWorldEncounterEvents(events: readonly GameEvent[]): { ids: number[]; last: number } {
  if (!events.length) return { ids: [], last: lastEventId() };
  const before = snapshotActionWorld();
  const batch = commitAtomically(before, () => {
    const r = persistBatch([...events]);
    saveWorldDelta(WORLD);
    return r;
  });
  dispatchCognition(batch);
  return { ids: batch.ids, last: batch.last };
}

/**
 * ★ **T-057：提交成功后派发润色** —— 权威线写 `world_events.polish_text`，
 * 展示线写展示通道里的内存项。
 *
 * 为什么必须等提交之后（D-046 决策七 / 既有纪律）：润色是**不可回滚的异步任务**，
 * 在事务里启动它，回滚之后 AI 的写回会落在一份并不存在的批次上。
 * 所以调用点一律在 `commitAtomically` 之后。
 */
/**
 * ★★ **T-057：Simulation Boundary 的收口点** —— 只有**真正完成过一次世界演化**的
 * 路径才允许调用它（用户 2026-09-22 收口裁决）。
 *
 * ```
 * ✅ commitWorldEvolution() —— 同步/异步世界钟共用的 advanceTime + worldTick。
 * ❌ 生产 runAction()       —— 注入 now 后只跑玩家上下文，不推进全服 tick；下方调用为空操作。
 *    领域测试未注入 now 的 afterAction 仍保留同步世界演化，不代表生产玩家路径。
 * ❌ 其余全部（look / presence / markSeen / seedWorld / openingFor / resetWorld）
 * ```
 *
 * ## 为什么必须是一个**独立**于 `persistBatch` 的调用（而不是挂在后者里面）
 *
 * `persistBatch` 的语义是"把这一批事件落库并派生"，它与"世界演化了一次"**不等价**：
 * 0 成本的 `look` 也走 `persistBatch`。把结算挂在落库上，等于"玩家看一眼就能推动
 * 生命周期回收与生成" —— 那正是 T-057 的第一条红线。
 *
 * ## 为什么不用 `if (action 耗时) …` 这类本地判断
 *
 * 那会把"哪些动作耗时"这张清单抄第二遍（清单会漂移：新动作忘了登记 = 静默失去驱动）。
 * 判据统一放在 `settleSimulationBoundary` 里：**只有 `worldTick` 置过信号才结算**，
 * 于是调用点写得再随手也不会错。
 *
 * ⚠️ **必须排在 `promoteEligible` 之后、`saveWorld` 之前**：
 * 前者的顺序由用户裁决 1 钉住（先评估升格再回收，否则"本刻到期 + 够格升格"的路人会被误删）；
 * 后者保证"回收 / 生成的结果与世界状态在同一次落盘里"。
 */
function settleSimulationBoundaryAfterEvolution(): void {
  settleSimulationBoundary({ world: WORLD });
}

function polishCommitted(batch: PersistResult, dialogueUpdates?: ReadonlyMap<number, (text: string) => void>): void {
  batch={...batch,...withoutDailyFacts(batch.authoritative,batch.ids)};
  void createSectVoiceDispatcher({world:()=>WORLD,playerOf:loadPlayerById,onEventApplied:(id,text)=>dialogueUpdates?.get(id)?.(text)})(batch.authoritative,batch.ids,batch.presentationTargets).catch(()=>undefined);
  void createSectRumorVoiceDispatcher({world:()=>WORLD})(batch.authoritative,batch.ids).catch(()=>undefined);
  void createPeerVoiceDispatcher({world:()=>WORLD,playerOf:loadPlayerById,onEventApplied:(id,text)=>dialogueUpdates?.get(id)?.(text)})(batch.authoritative,batch.ids).catch(()=>undefined);
  polishBatch(
    WORLD,
    batch.authoritative,
    batch.ids,
    (id, text) => {
      const applied = applyPresentation(id, text);
      if (applied) dialogueUpdates?.get(id)?.(text);
      return applied;
    },
    { targets: batch.presentationTargets, apply: applyPresentationText }
  );
}

/**
 * 服务启动时调用：建表 + 清残留会话 + **载入或新建世界**。
 *
 * RB-03：世界现在会落库。此前每次启动都无条件 `newWorld()` ——
 * 时辰归零、NPC 回原位、李慕白耐心回到 100，而玩家数据却留着 → **状态错位**。
 *
 * 区分「首次启动」与「重启」：`loadWorld()` 在没有记录时返回 null。
 */
/**
 * 造**新世界**时用的种子（M5-B / T-044）。
 *
 * ⚠️ 全项目**只有这里**允许用真随机造世界种子，理由是它在 parity / 单测路径之外：
 * 那些路径调 `newWorld()`（缺省种子 = 常量），所以"行为零变化"仍可字节级验证。
 * 一旦让 `newWorld()` 自己掷骰，整条随机序列会整体后移，parity 立刻 DIFF —— 那是真变了。
 */
function freshWorldSeed(): number {
  return (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
}

/**
 * ★ T-251：聊天记录保留清理（7 天 + 每地点行数上限，见 `data/chat-limits.ts`）。
 * 开机一次，之后随世界时钟顺带、至多每小时一次；只删聊天，失败只记日志、不影响世界演化。
 */
let lastChatPruneAt = 0;
export function pruneChatHistory(now: number = Date.now(), force = false): number {
  if (!force && now - lastChatPruneAt < CHAT_RETENTION.everyMs) return 0;
  lastChatPruneAt = now;
  try {
    return pruneChat(now, CHAT_RETENTION.days, CHAT_RETENTION.perLoc) + pruneChatEvents(now, CHAT_RETENTION.days, CHAT_RETENTION.perLoc);
  } catch (e) {
    console.error('[chat] prune failed', e instanceof Error ? e.message : e);
    return 0;
  }
}

let chatMeterGeneration = 0;
let chatMeter: Awaited<ReturnType<typeof loadChatAdjudicationMeter>> | undefined;
function setupChatAdjudicationMeter(): void {
  const generation = ++chatMeterGeneration;
  chatMeter?.close(); chatMeter = undefined; configureChatAdjudicationMeter(null);
  if (!NPC_CHAT_ADJUDICATION_ENABLED || !NPC_CHAT_ADJUDICATION_METER_BINDING) return;
  if (!getAiProvider()) return;
  void loadChatAdjudicationMeter(NPC_CHAT_ADJUDICATION_METER_BINDING).then(service => {
    if (generation !== chatMeterGeneration) { service.close(); return; }
    chatMeter = service;
    // Normal admission verifies actual Usage in requestChatAdjudication itself.
    // Keep the shared Provider unchanged so the existing LW wrapper retains its identity.
    // The meter checks the current Provider's exact wire against its calibrated binding.
    configureChatAdjudicationMeter(service.meter, service.prepare);
  }).catch(() => { /* Missing or unreviewed binding: rules remain available, no remote request. */ });
}

export function bootstrap(): { offlineReset: number; worldResumed: boolean; ai: string; knowledge: string } {
  if(onlineEvolution)throw Error('simulation_evolution_in_flight');
  migrate();
  preparePgxHost();
  npcContentService.prepare({ commit: operation => commitAtomically(snapshotWorld(), () => {
    const result = operation(WORLD);
    saveWorldDelta(WORLD);
    return result;
  }, true) });
  pruneChatHistory(Date.now(), true);
  /* ★ T-057：展示通道是**进程级**的（不落库）。每次装配都从零开始 ——
     于是"服务重启后前端游标大于服务端 pid"这件事有一个确定的处理点：
     `presentationPage` 会把越界的 since 夹回 0，客户端重新对齐。 */
  clearPresentation();
  const offlineReset = markAllOffline();
  /*
   * ★ World Idle Freeze：**装配点 = 状态归零**。
   *
   * 三条理由：
   *  ① 这是"进程（重新）开始"的唯一入口 ⇒ 上一次运行残留的 frozen/grace 必须作废，
   *     否则测试里第二次 `bootstrap()` 会读到一个属于上一轮的冻结态；
   *  ② 起手态是 `running`，随后由 `startWorldIdleWatch()` 的**第一次判定**决定去哪 ——
   *     重启时若没有在线玩家（`markAllOffline()` 刚把全员置 0）会自动进入 grace，
   *     而 grace 默认 3 分钟，`WORLD_TICK_MS` 当前默认 2.5 分钟；冻结还须独立及时判定
   *     ⇒ 宽限期仍按原节拍运行，重启不会按现实离线时长补算tick；
   *  ③ 它**不碰世界、不落库**：权威世界状态仍然只是那个持久化的 `world tick`。
   */
  WORLD_IDLE.reset();

  /* RB-12：把 AI usage 的落库端接上（domain 自己不碰数据库） */
  setUsageSink(recordAiUsage);
  /*
   * T-038：Gateway 的 usage 落库端。
   *
   * ⚠️ 两条纪律：
   *  ① **记账失败绝不影响玩法** —— `ai-gateway.ts` 内部已用 try/catch 包住 sink，
   *     所以写库抛异常只会丢一条账，不会让 AI 调用 / 玩家 Action 失败。
   *  ② provider / model / queueMs / token 由 T-039 补进 `ai_usage` 表，此处一并映射；
   *     拿不到的一律留 NULL（External-only 阶段 queue_ms 恒 NULL）。
   */
  setAiUsageSink((r) => {
    recordAiUsage({
      kind: r.kind,
      source: r.provider === 'none' ? 'rule' : r.provider === 'local_encoder' ? 'local' : 'remote',
      chars: r.chars,
      ok: r.ok,
      latencyMs: r.latencyMs,
      provider: r.provider,
      model: r.model,
      ...(r.queueMs !== undefined ? { queueMs: r.queueMs } : {}),
      ...(r.inputTokens !== undefined ? { inputTokens: r.inputTokens } : {}),
      ...(r.outputTokens !== undefined ? { outputTokens: r.outputTokens } : {}),
      ...(r.npcId !== undefined ? { npcId: r.npcId } : {}),
      ...(r.playerId !== undefined ? { playerId: r.playerId } : {}),
      ...(r.rid !== undefined ? { rid: r.rid } : {}),
      ...(r.traceId !== undefined ? { traceId: r.traceId } : {}),
      ...(r.slot !== undefined ? { slot: r.slot } : {}),
      ...(r.snapshotHash !== undefined ? { snapshotHash: r.snapshotHash } : {}),
      ...(r.fallback !== undefined ? { fallback: r.fallback } : {}),
      ...(r.note !== undefined ? { note: r.note } : {})
    });
  });
  /* RC-05：把 AI_* 配置接上（此前是死配置） */
  /* C2-04b / D-265：AI 预算按现实日（北京时间 0 点换日，与 NPC 近况同一个 lifeDayOf），不按 30 分钟的世界日 */
  configureAiBudget({ day: () => lifeDayOf(Date.now()), now: () => Date.now(),
    reserve: reserveAiBudget, settleLivingWorld: settleLivingWorldAiBudget, settleChatAdjudication: settleChatAdjudicationAiBudget });
  const ai = setupAi();
  setupChatAdjudicationMeter();

  /*
   * ★ T-062：装配**异步认知**（必须在 `setupAi()` 之后 —— 它要读 `isAiEnabled()`）。
   *
   * ⚠️ 这里只**装配**，不起任何定时器：本框架**没有自己的 timer**（唯一的定时器在
   * `ai-gateway.withTimeout`，且它 `unref()` 过）。调度点只有两个：
   * `runAction` / `evolveWorldOnce` 之后的**带外投递**。
   * ⇒ 测试里任何一次 `bootstrap()` 都不会留下挂住事件循环的句柄
   * （与 `startWorldClock()` 刻意放在 `index.ts` 而不是这里，是同一条纪律）。
   *
   * ⚠️ `enabled` 由**装配层**注入（`isAiEnabled()`）：`AI_ENABLED=0` ⇒ 关闭态实例 ⇒
   * `dispatch()` 第 0 行返回 0（不检测、不发请求、不入队）。
   */
  cognition = createCognitionRunner({
    queue: INTENT_QUEUE,
    enabled: isAiEnabled(),
    reason: ai.reason
  });
  cognitionOn = isAiEnabled();
  /* ★ T-129：分层晋升只有"AI 可用"一个条件（没有部署层旋钮 —— 它本身不产出任何
     玩家可见的东西，只改档位；关掉它反而会让"世界长不出重要人物"）。 */
  tierPromotionOn = isAiEnabled();
  /* ★ T-081：自由对话 runner（同一个总开关；关闭 ⇒ 关闭态实例，零调用）。
     ⚠️ 超时是**这条路径自己的旋钮**（`AI_DIALOGUE_TIMEOUT_MS`），不动认知 / 润色的那个。 */
  dialogue = createDialogueRunner({
    canDeliver: dialogueParticipantsStillPresent,
    finalReplyGuard: pledgeReplyGuard,
    lifeSource: npcLifeSource,
    lifeReplyGuard,
    onLifeDelivered: lifeDelivered,
    enabled: isAiEnabled(), reason: ai.reason, timeoutMs: AI_DIALOGUE_TIMEOUT_MS,
    submit: submitAuthoritativeEvent,       /* ★ T-090：回答走权威落库出口 */
    selfFacts: DB_SELF_FACT_PORT,           /* ★ T-237 */
    pairMemory: DB_PAIR_MEMORY_PORT          /* ★ T-236：长期记忆三区（快照在派发同步段取） */
  });
  dialogueOn = isAiEnabled();
  /*
   * ★ T-087：Ambient Chat runner。开关 = **AI 可用 且 `AMBIENT_CHAT` 没被关掉** ——
   * 两个条件都必要：AI 关了它必须零调用（铁律：AI 挂了不能让玩法中断），
   * 而部署方也该有一条"不想要闲聊"的硬闸（与 `DOMAIN_LOG=0` 同一种写法）。
   */
  ambient = createAmbientRunner({
    canDeliver: dialogueParticipantsStillPresent,
    finalReplyGuard: pledgeReplyGuard,
    lifeSource: npcLifeSource,
    lifeReplyGuard,
    onLifeDelivered: lifeDelivered,
    enabled: isAiEnabled() && AMBIENT_CHAT_ENABLED,
    reason: isAiEnabled() ? (AMBIENT_CHAT_ENABLED ? ai.reason : 'AMBIENT_CHAT=0（部署层关闭）') : ai.reason,
    timeoutMs: AI_AMBIENT_TIMEOUT_MS
  });
  ambientOn = isAiEnabled() && AMBIENT_CHAT_ENABLED;
  /*
   * ★ SOC：社会场景对白 runner。开关 = **AI 可用 且 `AMBIENT_CHAT` 没被关掉** ——
   * 与 Ambient 共用同一份名单（`AMBIENT_CHAT_NPCS`）与同一道部署闸门：
   * 关掉闲聊的部署方，也不想要"NPC 之间"的闲聊。逐场景还有第二道（两位在场者都在名单里）。
   */
  socialScene = createSocialSceneRunner({
    enabled: ambientOn,
    reason: ambientOn ? ai.reason : (AMBIENT_CHAT_ENABLED ? ai.reason : 'AMBIENT_CHAT=0（部署层关闭）'),
    timeoutMs: AI_SCENE_TIMEOUT_MS
  });
  socialSceneOn = ambientOn;
  /* ★ T-191：机缘自述 runner。开关 = AI 可用 且 `FORTUNE_TALE` 没被关 */
  fortuneTale = createFortuneTaleRunner({
    enabled: isAiEnabled() && FORTUNE_TALE_ENABLED,
    reason: isAiEnabled() ? (FORTUNE_TALE_ENABLED ? ai.reason : 'FORTUNE_TALE=0（部署层关闭）') : ai.reason,
    timeoutMs: AI_FORTUNE_TALE_TIMEOUT_MS
  });
  fortuneTaleOn = isAiEnabled() && FORTUNE_TALE_ENABLED;
  /* ★ C2-11d / D-310：资料 / 经历改写 runner。玩家私有、与世界无关 ⇒ 世界重置不必重装 */
  realmAi.stop();
  realmAi = createRealmAiRunner({ enabled: isAiEnabled(), reason: ai.reason });
  /* ★ T-235：摘要 runner（AI 可用即开）+ 装上生产 sink（规则摘要不看 AI 开关，每场都写） */
  summary = createSummaryRunner({ enabled: isAiEnabled(), reason: ai.reason });
  setSessionEndSink(SESSION_SUMMARY_SINK);
  /*
   * ★ M7-07：AI 支线 runner。开关 = **AI 可用 且 `AI_SIDEQUEST=1`**。
   *
   * ⚠️ 它与上面三条的差别不是"少一个开关"，而是**默认值反过来**：
   * 前面三条默认开（失败就退回规则路径，玩家几乎无感），这一条默认关 ——
   * 因为它产出的东西会**写进玩家任务簿**，那是状态而不是叙述（配置里的对照表见 `config.ts`）。
   */
  sidequest = createSideQuestRunner({
    commissionSelection: true,
    enabled: isAiEnabled() && AI_SIDEQUEST,
    reason: isAiEnabled() ? (AI_SIDEQUEST ? ai.reason : 'AI_SIDEQUEST=0（默认关）') : ai.reason,
    timeoutMs: AI_SIDEQUEST_TIMEOUT_MS
  });
  sideQuestOn = isAiEnabled() && AI_SIDEQUEST;

  validateNpcRealmConfiguration(NPCS);
  recoverLivingWorldAttempts();
  livingWorld.stop();
  livingWorld = createLivingWorldRunner(() => WORLD, INTENT_QUEUE, livingWorldConfiguration);
  const loaded = loadWorld();
  WORLD = applySpawnSwitch(loaded ?? newWorld(freshWorldSeed()));
  loadDynamicMapIntoRuntime();
  registerPgxWorld(WORLD);
  syncPartyState();
  // Duty initialization, its real source events and derived Knowledge commit together.
  // A failed write restores the selected pre-initialization world as well as the database.
  const batch = commitAtomically(snapshotWorld(), () => {
    /*
     * T-026：开局**不再是"往传闻列表里塞 3 条编的"**，而是先产出 3 条
     * **真实的世界事件**（`seedWorld` 返回它们），落库并提纯成传闻。
     * 于是"世界早就在运转"这件事有了凭据：每条传闻都能指回一条真实事件。
     * ⚠️ 顺序不能改：事件必须先落库（才有 id），传闻才提得出来。
     */
    ensureChapter2Clock(WORLD);
    ensureScopedWorld(WORLD);
    const events:GameEvent[] = loaded ? [] : seedWorld(WORLD);
    registerSchoolWorld(WORLD);
    registerClinicWorld(WORLD);
    registerTournamentWorld(WORLD);
    registerMentorLifeWorld(WORLD,mentorLifeEnabled);
    syncChapter2Cast(WORLD);
    npcContentService.attachWorld(WORLD);
    syncSectPeerLife(WORLD,events);
    anchorSectPeerGrowth(WORLD);
    const batch = persistBatch(events);
    maintainTournaments(WORLD,event=>clinicAtomicHost(batch).append(event));
    maintainPgxCompetitions(currentTransactionContext(),WORLD);maintainM5(currentTransactionContext(),WORLD,Date.now());
    saveWorld(WORLD);
    /* ★ T-093（D-123）：新库出生即严格期 —— 新代码写不出无 origin 的知识，这里只是把以后混进旧知识堵死 */
    if (!loaded) markKnowledgeOriginStrict('fresh_world');
    return batch;
  });
  clearPersistenceTracking(WORLD);
  polishCommitted(batch);
  /* ★ T-093：知识存储校验的阶段（严格 / 过渡）与严格期被拒条数，一并打在启动行里 */
  if(WORLD.mentorLife)refreshMentorLivingWorld();
  /*
   * ★ AUC-01-C：重启跨期限**立即有界处理**。
   * 到期按持久 UTC 判定，与 world tick / 空服冻结无关；这里只扫一批，剩下的交给世界钟。
   * 失败静默（拍卖不是启动前置条件，绝不能因为寄售表异常而起不来）。
   */
  maintainWorldIncidents({world:WORLD,nowUtc:Date.now(),worldFrozen:worldIdleStatus().frozen},true);
  maintainClanCampaigns(Date.now(), worldIdleStatus().frozen);
  sweepExpiredAuctions(WORLD, Date.now(), AUCTION_EXPIRY_BATCH);
  /* 启动时也让坊市散修看一眼（有界、受开关与预算约束）。 */
  runNpcAuctionShoppers(WORLD, Date.now());
  /* ★ D-323：启动时也扫一批 NPC 竞价（有界；AI 关闭时走确定性加价）。 */
  runNpcAuctionBidders(WORLD, Date.now());
  advanceAuctionFair(WORLD, Date.now(), true);
  /* ★ AUC-02-D：重启跨期限的竞价立即有界结算（不依赖是否有人在线）。 */
  sweepDueAuctionBids(WORLD, Date.now());
  npcContentService.worldReady();
  const kr = lastKnowledgeLoadReport();
  const knowledge = !loaded ? '严格期（新库）'
    : kr?.strict ? '严格期 · 载入时拒绝无 origin ' + kr.rejectedNoOrigin + ' 条'
    : '过渡期（旧库无迁移标记：无 origin 的旧知识原样保存、读侧隔离）';
  return {
    offlineReset,
    worldResumed: !!loaded,
    /* ★ T-062 / T-081：把两条链路（认知 / 自由对话）的装配状态一并打在启动行里
       （运维一眼能看出"AI 关了没有、关在哪一条上"） */
    ai: (ai.enabled ? '已启用 ' : '未启用 ') + ai.reason
      + ' · ' + cognitionStatusLine(cognition.status())
      + ' · ' + dialogueStatusLine(dialogue.status())
      + ' · ' + ambientStatusLine(ambient.status())
      + ' · ' + socialSceneStatusLine(socialScene.status()),
    knowledge
  };
}

/**
 * 把**部署开关**注入世界 —— M5-B / T-048 的"生面孔"总闸。
 *
 * 三条位置上的讲究：
 *
 * - **不写进 `saveWorld`**：它是部署决定，不是世界状态。落盘会让"这台机器开不开路人"
 *   跟着存档走（同一个档换个部署方式读出来行为就变了），也给 `world_meta` 平添一个键。
 * - **不写进 `newWorld()`**：那会让 parity 的哈希漂移 —— `tools/parity-check.ts`
 *   把整个 `w.npc` 喂进哈希，而"开与不开"必须由**装配层**决定（`domain` 不读 env）。
 * - **关掉时也要显式 `delete`**：旧档 / 别处若残留过一个 `true`，这里要把它收回来。
 *   否则"配了 `NPC_SPAWN=0` 却不生效"会变成一个很难查的谜。
 *
 * 载入路径也要调它（`loaded` 那一支）：开关**不进存档**，所以重启后必须重新注入。
 */
function applySpawnSwitch(w: WorldState): WorldState {
  w.sectPeerLife = true;
  if (NPC_SPAWN_ENABLED) w.npcSpawn = true;
  else delete w.npcSpawn;
  /*
   * ★ T-056：世界演化开关 —— 与 `npcSpawn` **同一条纪律**（部署决定、不落库、载入也要重注入）：
   *   · 不写进 `saveWorld`：它不进存档，"同一个档换个部署方式读出来行为不同"这件事就不存在；
   *   · 不写进 `newWorld()`：那会让 parity 的哈希漂移（域层不读 env，开合只在这里）；
   *   · 关掉时也要显式 `delete`：旧档 / 别处若残留过一个 `true`，这里必须把它收回来。
   *
   * ⚠️ 它**不重置** `evolutionState`（周期游标 + 迟滞档位）：那是**世界状态**，
   * 归 `loadWorld` / `saveWorld` 管；关掉开关只是"这一轮不跑演化"，
   * 再打开时游标照旧接上（不重放、也不跳过）。
   */
  if (WORLD_EVOLUTION_ENABLED) w.worldEvolution = true;
  else delete w.worldEvolution;
  /* ★ SITUATION-v2：局势层开关 —— 同上一条纪律（部署决定、不落库、载入也要重注入、关掉显式 delete） */
  if (SITUATION_ENABLED) w.situationOn = true;
  else delete w.situationOn;
  /* ★ T-179：NPC 机缘开关 —— 同上一条纪律（部署决定、不落库、载入也要重注入、关掉显式 delete） */
  if (NPC_FORTUNE_ENABLED) w.npcFortune = true;
  else delete w.npcFortune;
  /* ★ T-193：NPC 作息开关 —— 同上一条纪律（部署决定、不落库、载入也要重注入、关掉显式 delete） */
  if(!mentorLifeEnabled)delete w.mentorLife;
  if (NPC_SCHEDULE_ENABLED) w.npcSchedule = true;
  else delete w.npcSchedule;
  if (NPC_RANDOM_LIFE_ENABLED) w.npcRandomLife = true;
  else delete w.npcRandomLife;
  if (LIVING_NPC_ECOSYSTEM_ENABLED) {
    w.livingNpcEcosystem = true;
    const disabledPlugins = disabledLivingNpcPluginsFromEnv();
    if (disabledPlugins.length) w.livingNpcDisabledPlugins = disabledPlugins;
    else delete w.livingNpcDisabledPlugins;
  } else {
    delete w.livingNpcEcosystem;
    delete w.livingNpcDisabledPlugins;
  }
  if(socialExchangeEnabled)w.npcSocialExchangeEnabled=true;else delete w.npcSocialExchangeEnabled;
  if(dailyLifeEnabled)w.npcDailyLifeEnabled=true;else delete w.npcDailyLifeEnabled;
  return w;
}

/**
 * 危险操作：重置世界（管理用，会把所有人扔回酒肆）。重置后同样落库。
 *
 * ★ T-057：换世界时**清空展示通道** —— 否则 pid 会跨世界连续，
 * 而前端手里那个游标属于旧世界，两边对不上（展示会静默地少一段或重复一段）。
 */
export function resetWorld(): void {
  configureNpcSimulationClock(null); // NPC-SIM-P3-H: new epoch requires explicit reattachment.
  clearPresentation();
  /* ★ T-081：换世界 ⇒ "最近几轮对话"也作废（它与展示通道同一条命：都是响应的表达） */
  clearDialogueHistory();
  /* ★ M8：社交会话挂在世界对象上（WeakMap），`WORLD` 换成新世界即自然清零 —— 这里无需再清。 */
  /*
   * ★ T-238（D-261）：NPC×玩家摘要与 NPC 自述锁定随世界一起清 —— 新世界里 NPC 的关系 / 记忆归零、世界刻回 0，
   * 留着它们就会「不认得你却记得聊过什么」，且 created_tick 落在新世界的未来。玩家自己的 flags（含 chatMemo）照旧不动。
   * 写库失败只记日志：重置世界本身不能因为清表失败而中断。
   */
  try {
    domainLog('RESET_MEMORY_CLEARED', { pairMemory: clearAllPairMemory(), selfFacts: clearSelfFactLocks() });
  } catch (e) {
    domainLog('RESET_MEMORY_CLEAR_FAILED', { reason: e instanceof Error ? e.message : String(e) });
  }
  /*
   * ★ T-062：**换世界 ⇒ 旧世界的 Intent 与在飞认知全部作废**。
   *
   * 三件事，一件都不能少：
   *   ① 旧 runner `stop()` —— 在飞的请求回来时**不再入队**；
   *   ② 清空队列 —— 那些 Intent 的世界版本锚点属于**旧世界**；
   *   ③ 换一个新 runner —— 计数器从零开始（诊断面不跨世界累加）。
   *
   * 注意：即使漏了 ①②，T-061 也会因为"锚点在**未来**"（新世界 tick 从 0 开始）
   * 把它们判成 `stale` 而拒绝 —— 但那是**兜底**，不该拿它当设计。
   */
  cognition.stop();
  livingWorld.stop();
  livingWorld = createLivingWorldRunner(() => WORLD, INTENT_QUEUE, livingWorldConfiguration);
  clearIntentQueue(INTENT_QUEUE);
  cognition = createCognitionRunner({
    queue: INTENT_QUEUE, enabled: cognitionOn, reason: '世界重置后重新装配'
  });
  /* ★ T-081：自由对话同样"旧世界在飞的回答作废"（`stop()` 之后结果不再补进展示） */
  dialogue.stop();
  dialogue = createDialogueRunner({
    canDeliver: dialogueParticipantsStillPresent,
    finalReplyGuard: pledgeReplyGuard,
    lifeSource: npcLifeSource,
    lifeReplyGuard,
    onLifeDelivered: lifeDelivered,
    enabled: cognitionOn, reason: '世界重置后重新装配', timeoutMs: AI_DIALOGUE_TIMEOUT_MS,
    submit: submitAuthoritativeEvent,       /* ★ T-090：回答走权威落库出口 */
    selfFacts: DB_SELF_FACT_PORT,           /* ★ T-237 */
    pairMemory: DB_PAIR_MEMORY_PORT          /* ★ T-236：长期记忆三区（快照在派发同步段取） */
  });
  dialogueOn = cognitionOn;
  /* ★ T-087：Ambient 同样"旧世界在飞的回答作废"（`stop()` 之后结果不再补进展示） */
  ambient.stop();
  ambient = createAmbientRunner({
    canDeliver: dialogueParticipantsStillPresent,
    finalReplyGuard: pledgeReplyGuard,
    lifeSource: npcLifeSource,
    lifeReplyGuard,
    onLifeDelivered: lifeDelivered,
    enabled: cognitionOn && AMBIENT_CHAT_ENABLED,
    reason: '世界重置后重新装配', timeoutMs: AI_AMBIENT_TIMEOUT_MS
  });
  ambientOn = cognitionOn && AMBIENT_CHAT_ENABLED;
  /* ★ SOC：同样"旧世界在飞的场景对白作废"（`stop()` 之后结果不再补进展示） */
  socialScene.stop();
  socialScene = createSocialSceneRunner({
    enabled: ambientOn,
    reason: '世界重置后重新装配',
    timeoutMs: AI_SCENE_TIMEOUT_MS
  });
  socialSceneOn = ambientOn;
  /* ★ T-191：同样「旧世界在飞的自述作废」 */
  fortuneTale.stop();
  fortuneTale = createFortuneTaleRunner({
    enabled: cognitionOn && FORTUNE_TALE_ENABLED, reason: '世界重置后重新装配', timeoutMs: AI_FORTUNE_TALE_TIMEOUT_MS
  });
  fortuneTaleOn = cognitionOn && FORTUNE_TALE_ENABLED;
  /* ★ T-235：旧世界在飞的 AI 摘要作废（规则摘要已在库里） */
  summary.stop();
  summary = createSummaryRunner({ enabled: cognitionOn, reason: '世界重置后重新装配' });
  /* ★ M7-07：AI 支线同样"旧世界在飞的提案作废"（`stop()` 会清空待落地队列） */
  sidequest.stop();
  sidequest = createSideQuestRunner({
    commissionSelection: true,
    enabled: cognitionOn && AI_SIDEQUEST,
    reason: '世界重置后重新装配', timeoutMs: AI_SIDEQUEST_TIMEOUT_MS
  });
  sideQuestOn = cognitionOn && AI_SIDEQUEST;
  // NPC-SIM-P3-B RESET BEGIN
  unloadDynamicMapFromRuntime(true);
  const batch = commitAtomically(snapshotWorld(), () => {
    clearSimulationForWorldReset();
    WORLD = applySpawnSwitch(newWorld(freshWorldSeed()));
    ensureChapter2Clock(WORLD);
    ensureScopedWorld(WORLD);
    const events = seedWorld(WORLD);
    const batch = persistBatch(events);
    saveWorld(WORLD);
    /* ★ T-093（D-123）：重置 = 新世界 ⇒ 同样进入严格期（标记已在则不动） */
    markKnowledgeOriginStrict('reset_world');
    return batch;
  }, true);
  // NPC-SIM-P3-B RESET END
  polishCommitted(batch);
}

/* ================= 独立世界时钟（M4 / T-024） =================
   接入方式：index.ts 在 listen 之后起钟，在 SIGINT/SIGTERM 停钟。
   刻意**不**在 bootstrap() 里自动起钟 —— 那样 tests 里任何一次 bootstrap()
   都会拉起一个定时器，"测试挂住"与"测试变慢"会成为新的坑。起停必须显式。
============================================================= */

let clock: WorldClock | null = null;

/* ================= 领域日志的 NPC 位置 diff（P4） =================
   世界行为（NPC 走动 / 因果线）发生在 domain 内部，runtime 只能在
   演化前后对 NPC 位置做快照对比 —— 这正是"谁在什么时候挪了李慕白"的归因入口。
   reason 只能给出触发侧（玩家动作 / 世界时钟），domain 内部不再细分。

   ★ **T-057：这一行就是"NPC 移动"的 Domain Fact**（用户裁决 3 的原文：
   「NPC_MOVE 的真实 from/to/actor 必须是 Domain Event / Domain Fact」）。
   结构化的 `{npc, from, to, reason, tick, worldHour}` 在这里与"有没有读者"无关地留痕，
   而屏幕上那句「铁匠走了过来」只是**展示**（`tickNpcMove` 里标了 `presentation`）——
   文案丢了不丢事实，事实丢了文案也没意义。 */

function snapshotNpcLocs(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const id of Object.keys(WORLD.npc)) out[id] = WORLD.npc[id]!.loc;
  return out;
}

function logNpcMoves(before: Record<string, string>, reason: string): void {
  for (const [id, from] of Object.entries(before)) {
    const to = WORLD.npc[id]?.loc;
    if (to !== undefined && to !== from) {
      domainLog('NPC_MOVE', { npc: id, from, to, reason, tick: WORLD.tick, worldHour: WORLD.hour });
    }
  }
}

/**
 * 推进世界**一次**，且不依赖任何玩家上下文。
 *
 * ⚠️ 这是 M4 的**第二条落库路径**。M0~M3 的世界只在 `runAction` 之后落库；
 * 定时器推进世界后若不自己落库，重启即回档 —— 这是拆解时列出的第 4 条硬事实。
 *
 * ⚠️ 顺序与 `afterAction` 一致：先逐 tick 跑时钟判定（`tickClock`：传闻 / 耐心），
 * 再跑一次场景演化（`worldTick`：走动 / 环境 / 因果）。
 * **刻意不传玩家上下文**（只给 `{ world }`）—— 世界只演化一次、与在线人数无关（D-033）。
 * 于是 1 次触发 = 1 个 tick = 1 个时辰，与玩家一次行动推进的量相同。
 *
 * 注意落库范围：**只落世界，不落玩家**（时钟没有玩家可存；玩家数据由各自的行动存）。
 */
function commitWorldEvolution() {
  maintainWorldIncidents({world:WORLD,nowUtc:Date.now(),worldFrozen:worldIdleStatus().frozen},true);
  maintainClanCampaigns(Date.now(), worldIdleStatus().frozen);
  syncPartyState();
  pruneChatHistory();
  syncEscortTravelers(WORLD, loadEscortTravelers());
  /*
   * ★★ **World Idle Freeze：唯一的冻结闸门。**
   *
   * 位置三条讲究：
   *  ① 在 `snapshotWorld()` / `snapshotNpcLocs()` **之前** —— 冻结时那一轮本来就什么
   *     都不做，没必要再付一次全世界深拷贝（那是 ~104 ms/次的最贵一步）；
   *  ② 在 `consumeIntents` **之前** —— 冻结期间既不 drain 也不执行任何 Intent；
   *  ③ **不动时钟本身的节拍**：`setInterval` 照旧按时触发（频率一个字不改），
   *     只是这一轮什么也不产生、什么也不落库、什么也不派发 —— 于是"恢复"不需要重建定时器
   *     （也就不存在"重复 runner / timer"那一类坏法）。
   *
   * 判据来源：`WORLD_IDLE`（无人在线且超过 grace）。有玩家在线时它恒为 `false`，
   * 所以本行在"有人在线"这条路上与改动前**逐字节等价**。
   */
  if (WORLD_IDLE.isFrozen()) {
    return { result:{ tick: WORLD.tick, events: 0 }, batch:null, npcBefore:{}, unavailable:new Set<string>() };
  }

  const events: GameEvent[] = [];
  const npcBefore = snapshotNpcLocs();
  /* 审计 P1-03：快照必须在**任何演化之前**取（演化是原地改 WORLD），供落盘失败时回滚 */
  const worldBefore = snapshotWorld();

  /*
   * ★★ T-062：**Intent 的 drain 点 —— 全世界只有这一处**（tick boundary 的正式口径）。
   *
   * ```
   * 本 tick 开始时 drain 的 snapshot ⇒ 决定本 tick 的执行集合
   * 本 tick 之后新产生的 Intent     ⇒ 最早**下一次**演化执行
   * ```
   *
   * 为什么 drain 在**这里**、而不是"每一个 worldTick 之前"：
   *   · `worldTick` 有两类调用方 —— 本函数（编排层可控）与 `performAction` 内部的
   *     `afterAction`（玩家动作路径，在 domain 里、T-062 明令**不进**那条同步路径）；
   *   · `worldTick` 的 `intents` 参数只能由**调用方**交进来，而编排层唯一能控制的
   *     调用点就是这一行 ⇒ 把 drain 收在这里，语义是**确定**的
   *     （不存在"有时同 tick、有时下 tick"这种竞态）。
   *   · 代价（如实登记）：玩家动作那一类 worldTick **不执行** Intent ——
   *     Intent 是**世界层面**的决定，它在世界时钟的节拍上生效（D-075 §5）。
   *
   * ⚠️ 队列为空时 `consumeIntents()` 是**纯 no-op**（返回 `[]`，不改世界、不产事件）⇒
   * AI 关闭 / 无机会时，这一行与 T-061 之前**逐字节等价**。
   */
  const socialSources = socialExchangeSources(WORLD);

  /* ⚠️ 两处刻意**都写 `{ world: WORLD }`**（原来是"一处用回调参数、一处用全局"，T-033 统一）：
     它们是**同一个对象** —— `advanceTime` 是原地推进、不改引用（见 `store.advanceTime`），
     回调参数 `w` 与 `WORLD` 恒等。两种写法混用会让人怀疑
     "tickClock 看到的"和"worldTick 看到的"是不是两个世界。
     ⚠️ `worldTick` **不能挪进回调里** —— 回调是**逐 tick** 的，而 worldTick 每次演化只该跑一次
     （n > 1 时会变成每 tick 演化一遍世界，那是 D-031 那一类口径错误）。 */
  advanceTime(WORLD, 1, () => { tickClock({ world: WORLD }, events); });
  // Resolve the previous committed social goal against the *new* hour's physical guards.
  let socialMovement = prepareSocialMovementIntent(WORLD,socialSources,INTENT_QUEUE.items);
  if(socialMovement&&enqueueIntent(INTENT_QUEUE,socialMovement.intent)!=='ok')socialMovement=null;
  let mentorMoves:ReturnType<typeof prepareMentorLifeIntents>;
  try{mentorMoves=prepareMentorLifeIntents(WORLD,INTENT_QUEUE.items);}catch(error){WORLD=worldBefore;throw error;}
  for(const move of mentorMoves)enqueueIntent(INTENT_QUEUE,move.intent);
  const causalQueueBefore=[...INTENT_QUEUE.items];
  let causalPrepared:ReturnType<typeof prepareCausalIntents>;
  try{causalPrepared=prepareCausalIntents(WORLD,INTENT_QUEUE.items,loadPlayerById);}catch(error){WORLD=worldBefore;INTENT_QUEUE.items=causalQueueBefore;throw error;}
  for(const item of causalPrepared)enqueueIntent(INTENT_QUEUE,item.intent);
  const pendingIntents = consumeIntents(INTENT_QUEUE);
  let applied: NpcIntentBatchResult = { events: [], moved: [], outcomes: [] };
  try {worldTick({ world: WORLD }, events, undefined, pendingIntents,
    { permitFor: intent => {
        if(intent.reason==='mentor_life_schedule'){const move=mentorMoves.find(m=>JSON.stringify(m.intent)===JSON.stringify(intent));return move?mentorSchedulePermit(WORLD,move,intent):undefined;}
        return intent.reason==='npc_social_exchange'?socialMovement?.permit:livingWorld.permitFor(intent);
      },
      causalPermitFor:intent=>causalPrepared.find(p=>p.intent.seq===intent.seq&&p.intent.actorId===intent.actorId)?.permit,
      onApplied: result => { applied = result; } });}catch(error){WORLD=worldBefore;INTENT_QUEUE.items=causalQueueBefore;throw error;}
  /* ★ T-181：有人在线时跨过零点 ⇒ 当场结算当天的近况（空服期间的日子由 markSeen 在有人回来时补） */
  for (const e of settleLifeNow()) events.push(e);

  /* 顺序：落事件（拿 id）→ 提纯本批传闻 → 最后存世界。
     T-026 之前在 `appendEvents` 之前就 `saveWorld`，那会让本批提纯出的传闻
     要等下一次落库才写盘 —— 进程在这里挂掉就丢一条。
     ⚠️ 审计 P1-03：事件与世界必须**一起成/败**，所以整段包进一个事务；
     失败时同时回滚内存世界（见 commitAtomically）。 */
  let batch: PersistResult;
  try { batch = commitAtomically(worldBefore, () => {
    tickSocialExchange(WORLD,socialSources,events,socialMovementOutcome(applied));
    maintainDailyLife(WORLD,new Set([...pendingIntents,...INTENT_QUEUE.items].map(i=>i.actorId)));
    tickTownDaily(WORLD,events,new Set([...pendingIntents,...INTENT_QUEUE.items].map(i=>i.actorId)));
    tickSectDaily(WORLD,events,new Set([...pendingIntents,...INTENT_QUEUE.items].map(i=>i.actorId)));
    commitMentorLifeTick(WORLD,events);
    prepareMentorNotices(WORLD,events);
    const r = persistBatch(events);
    commitCausalIntents(WORLD,causalPrepared,r.authoritative,r.ids,loadPlayerById);
    syncCausalSources(WORLD);
    maintainCausal(WORLD,clinicAtomicHost(r),loadPlayerById);
    expireClinics(WORLD,clinicAtomicHost(r));
    maintainTournaments(WORLD,event=>clinicAtomicHost(r).append(event));
    maintainPgxCompetitions(currentTransactionContext(),WORLD);maintainM5(currentTransactionContext(),WORLD,Date.now());
    recordSocialExchangeWitnesses(WORLD,r);
    commitMentorLifeSources(WORLD,r);
    livingWorld.finishInsideTransaction(applied, r);
    /* ★ 本路径**一定**跑过 `worldTick`（上面那一行）⇒ 边界必须结清；
       即使这一轮 **0 条权威事件**也要结清（空批不改变这条判据）。 */
    settleSimulationBoundaryAfterEvolution();
    saveWorldDelta(WORLD);
    return r;
  }); } catch (error) {
    livingWorld.rolledBack(pendingIntents);
    throw error;
  }
  livingWorld.afterCommit(applied);
  /* ★ PERF-P1：到这里说明 COMMIT 已成功 ⇒ 本轮账本描述的每个变化都真的落了盘，可以清账。
     失败时上面那行会抛，本行**根本到不了**（旧账随被回滚的 world 对象一起作废）。 */
  clearPersistenceTracking(WORLD);
  // Original movement has already committed. The rule Clock must not move the same actor again.
  const unavailable=new Set(Object.keys(WORLD.npc).filter(id=>WORLD.npc[id]!.moved!==worldBefore.npc[id]?.moved));
  return {result:{tick:WORLD.tick,events:events.length},batch,npcBefore,unavailable};
}

function finishWorldEvolution(boundary:ReturnType<typeof commitWorldEvolution>):void {
  const {batch,npcBefore,result}=boundary;if(!batch)return;
  polishCommitted(batch);
  schedulePolishLivingWorldEvents(WORLD, batch.authoritative, batch.ids);
  /*
   * ★ T-062：认知**带外**投递（fire-and-forget）。
   * 位置三条讲究：① **COMMIT 之后**（回滚的批次不派发）；② 不 await、不返回；
   * ③ 与"世界时钟按节拍推进"完全解耦 —— provider 慢 / 挂 / 报错都不影响本函数的返回值。
   */
  dispatchCognition(batch);

  domainLog('WORLD_CLOCK_ADVANCE', result);
  logNpcMoves(npcBefore, 'clock');
  flushEndedSessions();   /* ★ T-233：闲置 / 他走开 —— 世界钟每拍主动扫 */

}

/** Legacy synchronous API; a pending online evolution must never be bypassed. */
export function evolveWorldOnce():{tick:number;events:number}{
  if(onlineEvolution)throw Error('simulation_evolution_in_flight');
  const boundary=commitWorldEvolution();
  if(boundary.batch)pulseNpcSimulationClock(boundary.unavailable);
  finishWorldEvolution(boundary);return boundary.result;
}

/** Explicit online entry. It resolves after the NPC pass and original post-commit work. */
export function evolveWorldOnceAsync():Promise<{tick:number;events:number}>{
  if(hasActiveTransaction())throw Error('async_simulation_transaction');
  if(onlineEvolution)return onlineEvolution;
  const stamp=simulationClockGeneration;
  const task=Promise.resolve().then(async()=>{
    if(stamp!==simulationClockGeneration)return {tick:WORLD.tick,events:0};
    const boundary=commitWorldEvolution(),active=simulationClock;
    const current=()=>stamp===simulationClockGeneration&&WORLD.tick===boundary.result.tick;
    if(boundary.batch&&active){
      try{
        const result=await active.pulseAsync(boundary.unavailable,{budgetMs:simulationSliceBudgetMs,isCurrent:current});
        if(result.cancelled||!current())return boundary.result;
        simulationClockError=null;
      }catch(error){
        if(!current())return boundary.result;
        simulationClockError=error instanceof Error?error.message:String(error);
        domainLog('NPC_SIMULATION_CLOCK_FAILED',{tick:WORLD.tick,reason:simulationClockError});
      }
    }
    if(current())finishWorldEvolution(boundary);return boundary.result;
  });
  onlineEvolution=task;void task.then(()=>{if(onlineEvolution===task)onlineEvolution=null;},()=>{if(onlineEvolution===task)onlineEvolution=null;});return task;
}

/* ================= ★ T-181 / D-200：NPC 近况线的时钟 =================
   生产 = 真实时间（`NPC_LIFE` 默认开）；测试入口默认关；定向测试注入假时钟（`setNpcLifeClock`）。
   结算点只有两处：世界钟每一拍（有人在线时跨过零点）与 `markSeen` 的「有人回来」——
   后者是空服冻结期间唯一会推进近况的地方（D-200 对 D-100 的口径修订：世界钟照旧停，近况按现实日记账）。 */
let npcLifeClock: (() => number) | null = NPC_LIFE_ENABLED ? () => Date.now() : null;

/** 诊断 / 测试用：换近况线的时钟（`null` = 关） */
export function setNpcLifeClock(fn: (() => number) | null): void {
  npcLifeClock = fn;
}

/* ★ D-NPC-LIFE-AI-01：生活小事的后台续写。开关在 world 里（npcLife.ai.settings，默认关）；关闭/AI 关闭时 dispatch 第一行返回。 */
let lifeAiRequest: LifeAiRunnerDeps['request'] = req => requestAi(req);
let lifeAiEnabled: () => boolean = () => isAiEnabled();
let lifeAiBusy: () => boolean = () => remoteGatewayInFlight() >= 1;
/** 测试用：换续写请求与「AI 可用」判断；传 null 恢复生产接线。 */
export function setLifeAiTransport(t: { request: LifeAiRunnerDeps['request']; enabled: () => boolean } | null): void {
  lifeAiRequest = t ? t.request : req => requestAi(req);
  lifeAiEnabled = t ? t.enabled : () => isAiEnabled();
}
const lifeAiRunner = createLifeAiRunner({ request: req => lifeAiRequest(req), now: () => npcLifeClock?.() ?? Date.now(), enabled: () => lifeAiEnabled(), gatewayBusy: () => lifeAiBusy() });
/* D-NPC-LIFE-AI-01 B2：管理页的三个入口（只改设置/撤回/手动触发，不碰别的存档）。 */
export function lifeAiAdminView(): LifeAiAdminView & { engine: { lifeLayer: boolean; aiAvailable: boolean } } {
  return { ...buildLifeAiAdminView(WORLD, npcLifeClock?.() ?? Date.now()), engine: { lifeLayer: !!npcLifeClock, aiAvailable: lifeAiEnabled() } };
}
export function lifeAiAdminUpdate(patch: Partial<LifeAiSettings>) {
  updateLifeAiSettings(WORLD, npcLifeClock?.() ?? Date.now(), patch);
  return lifeAiAdminView();
}
export function lifeAiAdminWithdraw(npcId: string, arc: number): boolean { return withdrawLifeAiArc(WORLD, npcId, arc); }
/** 手动让某个已参与的 NPC 现在发起一次生成；返回是否真的发起（门槛不满足为 false）。 */
export function lifeAiAdminGenerate(npcId: string): boolean {
  if (!WORLD.npcLife?.ai?.settings.npcs[npcId]) return false;
  return lifeAiRunner.dispatch(WORLD, npcId) > 0;
}
function settleLifeNow(): GameEvent[] {
  if (!npcLifeClock) return [];
  const events = settleLifeLayer(WORLD, npcLifeClock(),NPC_LIFE_PER_DAY);
  lifeAiRunner.dispatch(WORLD);
  return events;
}

/* ================= ★ T-182 / D-201：「你不在时」 =================
   进程级（不落库，同展示通道）：重启后丢了也无妨 —— 重启会把全员置离线，下一次心跳照样重拼。
   只在 `markSeen` 的「回来」分支写；快照读（不消费，留 `AWAY_KEEP_MS`，前端按 id 记已看过）。 */
const AWAY = new Map<string, { digest: AwayDigest; until: number; lastSeen:number; news:Array<{id:number;text:string}> }>();

function noteAway(playerId: string, lastSeen: number): void {
  const now = Date.now();
  const player=loadPlayerById(playerId);
  const news=worldNewsSince(lastSeen,20);
  const digest = buildAwayDigest({
    returnAt: now, lastSeen, clock: timeLabel(WORLD),
    news: player ? mergeLifeAwayNews(WORLD,player,lastSeen,news,now) : []
  });
  if (digest) AWAY.set(playerId, { digest, until: now + AWAY_KEEP_MS,lastSeen,news });
}

function awayOf(player: Player): AwayDigest | null {
  const playerId=player.id, a = AWAY.get(playerId);
  if (!a) return null;
  if (Date.now() > a.until) { AWAY.delete(playerId); return null; }
  return {...a.digest,items:mergeLifeAwayNews(WORLD,player,a.lastSeen,a.news,Number(a.digest.id))};
}

/**
 * ★ T-198：一批要送到这名玩家眼前的事件 / 展示项 —— 不认识的人换成称呼（路由层的出口用它，库里原文不动）。
 */
type ViewerEvent={text:string;speaker?:string;audience?:string};
export function viewForPlayer<E extends ViewerEvent>(p:Player,list:readonly E[]):E[]{return viewForPlayerPair(p,list,[])[0];}
/** Two streams in one response share read-only disclosure inputs; their rows/cursors remain separate. */
export function viewForPlayerPair<A extends ViewerEvent,B extends ViewerEvent>(p:Player,first:readonly A[],second:readonly B[]):[A[],B[]]{
  if(!first.length&&!second.length)return [[],[]];
  return withReadProjection(()=>withProjectionScope(p,()=>withPgxVisibility(p,()=>{
    let pairs:ReturnType<typeof unknownNamePairs>|undefined;
    const project=<E extends ViewerEvent>(list:readonly E[]):E[]=>{
      const visible=list.filter(e=>pgxEventVisible(p,e));if(!visible.length)return [];
      pairs??=unknownNamePairs(WORLD,p);return visible.map(e=>maskForViewer(e,pairs!));
    };
    return [project(first),project(second)] as [A[],B[]];
  },true),true));
}

/** 起钟（幂等）。返回时钟句柄，供启动日志与诊断使用。 */
export function startWorldClock(intervalMs?: number): WorldClock {
  if (clock) return clock;
  clock = createWorldClock({
    ...(intervalMs !== undefined ? { intervalMs } : {}),
    evolve: () => {
      const stamp=simulationClockGeneration;
      const after=(result:{tick:number;events:number})=>{
      if(stamp!==simulationClockGeneration)return result;
      /*
       * ★ AUC-01-C：到期结算走**独立事务**，且独立于空服冻结 —— `evolveWorldOnce` 冻结时会提前返回，
       * 但挂单到期必须照常退款；这里在世界钟每一拍后扫一批（有界）。
       */
      sweepExpiredAuctions(WORLD, Date.now(), AUCTION_EXPIRY_BATCH);
      /* ★ 坊市 NPC 抢购：到期结算之后再看货（有界；与空服冻结无关）。 */
      runNpcAuctionShoppers(WORLD, Date.now());
      /* ★ D-323：世界钟每拍的 NPC 竞价（有界；与空服冻结无关）。 */
      runNpcAuctionBidders(WORLD, Date.now());
      /* ★ AUC-02-D：世界钟每拍结算到期竞价（独立事务；空服冻结时也会走到）。 */
      sweepDueAuctionBids(WORLD, Date.now());
      return result;
      };
      const result=simulationClockMode==='sliced'?evolveWorldOnceAsync():evolveWorldOnce();
      return 'then' in result?result.then(after):after(result);
    }
  });
  clock.start();
  startAuctionFairClock(() => WORLD);
  return clock;
}

/* ================= ★ World Idle Freeze 的判决节拍 =================
   为什么需要一个**独立的小定时器**、而不是"每次 world tick 时顺手判一下"：

   `WORLD_TICK_MS` 当前默认 **2.5 分钟**，而 grace 默认 **3 分钟**。若只在 tick 里判，
   最后一个玩家离开后至下一次tick检查之前世界仍可能推进（甚至连 grace 什么时候开始都说不清），
   冻结最多迟到两个 tick。判决节拍与演化节拍**解耦**之后，"无人在线满 3 分钟即冻结"
   才是一条真的规则，而不是"大概在某个 tick 前后"。

   ⚠️ 它**不改世界运行的频率**：这个定时器只做一件事 —— 读一次在线人数、维护三态。
   频率由 grace 派生（`grace/4`，夹在 100~1000ms），**不新增配置项**。
============================================================= */

let idleWatch: ReturnType<typeof setInterval> | null = null;
let idleWatchIntervalMs = 0;
let idleWatchTicks = 0;

/** 判决节拍的默认间隔（毫秒）：grace 的四分之一，夹在 100 ~ 1000 ms 之间 */
function idleWatchEveryMs(): number {
  const derived = Math.floor(WORLD_IDLE_FREEZE_GRACE_MS / 4);
  return Math.min(1000, Math.max(100, derived || 100));
}

/**
 * 起判决节拍（幂等）。返回实际使用的间隔，供启动日志与探针核对。
 *
 * ⚠️ 与 `startWorldClock()` **刻意分开**、由 `index.ts` 显式调用：
 * `bootstrap()` 会被测试反复调用，起定时器必须显式（同一条纪律）。
 * 收尾则**并入 `stopWorldClock()`** —— 它是既有的"进程收尾钩子"，
 * 于是 shutdown 路径不需要多记一件事（漏停一个定时器会让它去碰已关闭的库）。
 */
export function startWorldIdleWatch(intervalMs?: number): number {
  const everyMs = Math.max(10, Math.trunc(intervalMs ?? idleWatchEveryMs()));
  if (idleWatch) return idleWatchIntervalMs;
  idleWatchIntervalMs = everyMs;
  idleWatch = setInterval(() => {
    idleWatchTicks++;
    WORLD_IDLE.evaluate();
  }, everyMs);
  /* 与时钟同一条纪律：**不负责保住进程** */
  idleWatch.unref?.();
  /* 起手先判一次：重启后若没有在线玩家，立刻进入 grace 并留一行痕（而不是等一个节拍） */
  WORLD_IDLE.evaluate();
  return everyMs;
}

/** 停判决节拍（幂等）。由 `stopWorldClock()` 一并调用 —— 收尾只记一件事。 */
export function stopWorldIdleWatch(): void {
  if (!idleWatch) return;
  clearInterval(idleWatch);
  idleWatch = null;
}

/** 诊断 / 测试用：判决节拍的只读状态（是否在跑 / 间隔 / 已判定次数） */
export function worldIdleWatchStatus(): { active: boolean; intervalMs: number; ticks: number } {
  return { active: idleWatch !== null, intervalMs: idleWatchIntervalMs, ticks: idleWatchTicks };
}

/**
 * 停钟（幂等）。优雅退出时必须调用 —— 否则定时器还在跑，而库已经关了。
 *
 * ★ **T-062：这里同时是「异步认知」的收尾钩子。**
 *
 * `index.ts` 的 SIGINT / SIGTERM 里调用的第一个收尾函数就是本函数（先停钟 → 再关 HTTP →
 * 最后关库），所以后台工作收在**同一处**：不再派发、在飞的 provider 请求**放弃**
 * （结果回来也不入队）。
 *
 * ⚠️ 两处刻意的写法：
 *   · `cognition.stop()` **放在 `!clock` 判断之前** —— 测试里常常压根没起过钟，
 *     而"停用"这件事必须照做（否则一个开了 AI 的测试会把在飞请求的结果塞进队列）；
 *   · 本模块**没有自己的 timer**（唯一的定时器在 `ai-gateway.withTimeout`，且已 `unref()`）
 *     ⇒ 这里不需要 `clearTimeout`，也不会因为"还有东西在等 AI"而挂住进程。
 */
export function stopWorldClock(): void {
  const oldClock=clock,oldSimulation=simulationClock;
  configureNpcSimulationClock(null);
  livingWorld.stop();
  stoppedWorldDrain=Promise.allSettled([stoppedWorldDrain,onlineEvolution??Promise.resolve(),
    oldClock?.drain()??Promise.resolve(),oldSimulation?.drain()??Promise.resolve(),livingWorld.idle()]).then(()=>undefined);
  stopAuctionFairClock();
  cognition.stop();
  /* ★ T-081：与认知一并停用（在飞的回答不再补进展示） */
  dialogue.stop();
  /* ★ T-087：Ambient Chat 同样停用（三条 AI 链路一条不漏 —— 漏了它，"停世界"之后
     还会有一次闲聊结果补进展示，那正是本函数要防的形态）。 */
  ambient.stop();
  /* ★ SOC：与上面三条一并停用（漏了它，"停世界"之后还会有一次场景对白补进展示）。 */
  socialScene.stop();
  /*
   * ★ World Idle Freeze：判决节拍也收在这里。
   *
   * 为什么不放在 `index.ts` 的 shutdown 里各停一次：本函数已经是**既有的唯一收尾钩子**
   * （先停钟 → 再关 HTTP → 最后关库），多一个"忘记停"的定时器只会多一种
   * "库都关了它还在判"的坏法。它幂等，测试里没起过 watch 也不会抛。
   */
  stopWorldIdleWatch();
  if (!clock) return;
  clock.stop();
  clock = null;
}

/* ================= 会话 ================= */

export function session(token: string): Player | null {
  if (!token) return null;
  const p = loadPlayerByToken(token);
  if (!p) return null;
  /* 存量数据修复：`visited` 是组 A 新加的列，老角色读出来是空的。
     以当前所在地兜底，否则地图页会显示「已踏足 0/9」这种明显不对的状态。 */
  if (!p.visited || Object.keys(p.visited).length === 0) {
    p.visited = { [p.loc]: 1 };
  }
  return p;
}

export function markOnline(id: string, online: boolean): void {
  const p = loadPlayerById(id);
  if (p) presence(p, online);
}

/** 退出/启动时把所有人置离线（返回被改动的行数） */
export function markOfflineAll(): number {
  return markAllOffline();
}

/* ================= 快照 ================= */

export interface Snapshot {
  pgx?:import('../shared/post-golden-view.ts').PgxView;
  worldIncidents?: ReturnType<typeof worldIncidentView>;
  worldIncidentUi?: import('../shared/world-incident-view.ts').WorldIncidentUiView;
  chapter4Ui?: import('../shared/chapter4-view.ts').Chapter4View;
  chapter5Ui?: import('../shared/chapter5-view.ts').Chapter5View;
  partyUi?: import('../shared/party-view.ts').PartyUiView;
  party?: PartyView;
  partyBattle?: ReturnType<typeof partySessionView>;
  alchemy?: import('../shared/alchemy-view.ts').AlchemyView | null;
  /** ★ AUC-01-D：坊市寄售（服务端拼好；关闭时没有这个键）。 */
  auction?: AuctionHallView;
  /** ★ FLYING-SWORD-01：御剑术 / 飞剑耐久 / 任务按钮 / 铁匠铺炼修；开关关闭或与玩家无关时不下发 */
  flyingSword?: FlyingSwordView;
  /** ★ AUC-02-C：竞价（关闭时没有这个键；不含卖家/买家身份与钱包）。 */
  auctionBids?: AuctionBidView;
  auctionFair?: AuctionFairView;
  school?:import('./ch3-school-integration.ts').SchoolView;
  tournament?:ReturnType<typeof tournamentView>;
  clinic?:ReturnType<typeof clinicView>;
  causal?:ReturnType<typeof causalView>;
  privateWorldsAvailable?:boolean;
  privateCreationsEnabled?: boolean;
  publicCreationsAvailable?: boolean;
  story: import('../shared/story-view.ts').StoryView | null;
  chapterClues: ReturnType<typeof chapterClueView>;
  taskConfirmations: Array<import('../shared/task-confirmation.ts').TaskConfirmationView>;
  player: Record<string, unknown>;
  world: { day: number; hour: number; tick: number; clock: string };
  here: { loc: string; name: string; tag: string; desc: string; exits: Record<string, string>; danger: DangerView; dynamicPlace?: DynamicPlaceSnapshotView; dynamicFeature?: DynamicFeatureSnapshotView };
  /**
   * 此地的人。`impression` 是**「他对我的印象」**（T-028）：
   * 展示视图由服务端拼好（铁律 6），且只给档位与最近几条由来、**不给分数**。
   */
  npcs: Array<{
    recent?:string;
    activity?:string;
    dailyActivity?:string;
    id: string; name: string; tier: number; desc: string;
    /** T-210：既有公开外貌称呼；认识前后不变，不含真名或隐性身份。 */
    appearanceLabel?: string;
    impression: ImpressionView | null;
    /** ★ T-162：他摆摊吗？摆 ⇒ 货单 + 我能卖什么（服务端判好「买得起吗」）；不摆 ⇒ `null` */
    shop: ShopView | null;
    /** ★ T-179：因机缘修为高过出身 ⇒ 当前境界名；否则没有这个键 */
    realmName?: string;
    growthLine?: string;
    /** ★ T-192：看得见的小习惯（过往的一部分；身世本身要开口问才说） */
    quirk?: string;
    /** ★ T-193：他此刻睡下了 ⇒「睡下了」（服务端拼好，前端只摆）；醒着 ⇒ 没有这个键 */
    restLabel?: string;
    /** ★ UX-B7c：同行同门相熟时的加成一句；否则没有这个键 */
    partyPerk?: string;
  }>;
  /**
   * ★ T-197：夜里**睡着、你还没叫醒**的人不在 `npcs` 里 —— 只剩这一句（「赵记铁匠铺上了门板」/「茶博士缩在镇中心一角睡着了」）
   * 与一个按钮（敲门 / 叫醒 = 对他发起交谈）。叫醒之后这一夜他就回到 `npcs`。没有 ⇒ 空数组。
   */
  doors: Array<{ npcId: string; line: string; label: string }>;
  players: Array<{ id: string; name: string; realmName: string }>;
  /**
   * 我身上**当前可用**的消耗品（RB-09）。
   * 由服务端按"物品类型"筛出来，前端不再硬编码 ['疗伤丹','聚气散','干粮'] ——
   * 那等于把数据抄了一份到 UI 里，加一件新物品就得改两处。
   */
  usables: Array<{ name: string; n: number; desc: string }>;
  /** 全图概览：地图页用。地点数据由服务端权威提供，前端不硬编码。 */
  /**
   * `route`（★ T-163）：去过的、**不相邻**的地点，沿去过的路要走几段（1 段的就是「可去之处」，不给）。
   * 前端据此显示「赶路前往（N 段）」；没有 `route` ⇒ 不能一口气赶过去。
   */
  map: Array<{ id: string; name: string; tag: string; here: boolean; near: boolean; visited: boolean; dynamic?: true; branchId?: string; branchTitle?: string; lore?: string; artUrl?: string; artSource?: 'svg' | 'ai_image'; discoverer?: string; originTitle?: string; links?: Array<{ dir: string; to: string }>; route?: number; carriage?: { ok: boolean; reason?: string; cost: number; seconds: number; stamina: number } }>;
  /**
   * 此地**可战之物**（T-018：野 / 山才有）。
   *
   * 刻意**只下发名字与威胁档位**，不下发气血与攻击力 ——
   * 一旦把原始数值给到前端，"我打不打得过"就会变成前端的一次减法，
   * 那是铁律 6 明令禁止的（前端不得实现任何数值计算）。
   * 威胁由 `combat.threatOf` 在服务端判好，前端只负责显示三个字。
   */
  foes: Array<{ name: string; threat: string; tier?: string }>;
  /**
   * ★ **T-162：行事栏** —— 此刻、此地、此身能做的事（排好序、写好文案；点击原样回传 `action`）。
   * 前端只摆成一排按钮，**不再自己判断**「能不能狩猎 / 有没有可服的药 / 该不该先歇息」。
   */
  quick: QuickAction[];
  training: ReturnType<typeof trainingViewOf>;
  /** ★ T-174a：精力（服务端按墙钟结算好；前端只摆） */
  stamina: StaminaView;
  /** ★ T-174d：在路上的行程（没在赶路 ⇒ `null`）；前端到 `nextStepAt` 自动发 `travel/step` */
  journey: JourneyView | null;
  escortOffers?: ReturnType<typeof escortOffersOf>;
  companionOffer?: ReturnType<typeof companionOfferOf>;
  /** 委托告示栏（站在告示栏所在地点才有；规则 / 投影见 domain/commission-board.ts） */
  commissionBoard?: ReturnType<typeof boardViewOf>;
  escortCompanion?: { npcId: string; name: string };
  /** ★ C2-91：进行中的战斗（指令可用性、双方状况都由服务端算好） */
  battle: BattleView | null;
  /** ★ C2-87：秘境（站在入口 ⇒ entrance；身在秘境 ⇒ run；都不是 ⇒ null） */
  secretRealm: SecretRealmView | null;
  /** ★ C2-95：战前准备（开打方式 / 携带 / 法力法抗法宝） */
  battlePrep: BattlePrepView;
  /**
   * ★ T-121：**待选的奇遇**（没有 ⇒ `null`）。只有文字与选项，不含任何数值；
   * 前端把选项渲染成按钮，点了发 `{ type: 'encounter', id: 选项序号 }`。
   */
  encounter: EncounterView | null;
  /** ★ T-196：选择卡（支线 / 初入江湖 / 委托）；有奇遇没选完时为 null */
  offer: OfferView | null;
  lastEventId: number;
  /**
   * ★ **T-076：动态任务面板的展示视图**（目标 + 进度，**服务端拼好**）。
   *
   * 铁律 6：前端不得做任何计算 —— 所以"前往镇中心"这类文案、以及 `2/3` 这种进度
   * 都在 `quest-runner.questLogViewOf()` 里算完再下发；前端只渲染。
   * 空数组 = 没有动态任务（大多数玩家的常态），不是错误。
   */
  questView: QuestView[];
  /**
   * ★ **T-188：告示栏** —— 玩家张贴的告示（族 / 正文 / 是不是你贴的 / 时效 / 经过了谁）。
   *
   * 与 `questView` 同一条纪律：**服务端拼好，前端只渲染**（铁律 6）。
   * 栏上没告示 ⇒ 空数组（不是 `undefined` —— 前端据此显示"栏上还空着"）。
   */
  board: NoticeBoardView[];
  /** ★ T-188：张贴入口 —— 选项（族 + 槽位，仅玩家知道的东西）与此刻能不能贴，服务端拼好；前端只摆 */
  noticeComposer: NoticeComposerView;
  /** ★ SITUATION-v2：青岚郡府告示 —— 只在云集坊市（郡城坊市区）有；其他地点 / 开关关着 ⇒ null。服务端拼好，前端只渲染。 */
  yamenBulletin: YamenBulletinView | null;
  deeds: import('../shared/deeds-view.ts').DeedsView | null;
  /**
   * ★ **M7-09：玩家引导** —— 主线与**已接**支线的「当前级名称 + hint」。
   *
   * 与 `questView` 是**两件事**，别合并：
   *   · `questView`  = **世界长出来的**动态委托（有发布者、有进度、可接下）；
   *   · `guidance`   = **固定线表**（主线《求仙》+ 五条人工支线）的"下一级做什么"。
   *
   * 文案 100% 由 `questline.guidanceOf()` 从线表里取（**不在这里拼一个字**）：
   * 前端只负责显示，**不得出现任何 hint 字面量**（契约守卫见 `m7-09-guidance.test.ts`）。
   * 空数组 = 没有"该做的事"（全线走完，或本玩家还没接上任何支线）。
   */
  guidance: QuestGuidance[];
  /** ★ T-177：游历页挂哪一条（`guidance[].line`；空列表时缺省）。其余在手记里 */
  guidanceFocus?: string;
  /**
   * ★ **T-182：「你不在时」**（服务端拼好的一张卡；没有 ⇒ 不带这个键）。
   * 玩家离开够久再回来时生成，留 `AWAY_KEEP_MS`；前端按 `id` 记「已看过」，只摆字符串。
   */
  away?: AwayDigest;
  /**
   * ★ **T-057：当前地点的展示游标**（该地点缓冲里最新的 `pid`；空 = 0）。
   *
   * 前端换地点时用它对齐展示流 —— 与 `lastEventId` 对事件流的作用完全对称：
   * "新地点从现在开始收展示，不追旧账"。没有它，进新场景会把该地点最多 60 条
   * 旧白描一次性刷出来。
   */
  presentationCursor: number;
  /**
   * ★ **C2-20e / C2-29b：大千世界导航**（大地图 → 区域 → 宗门四片）。每个目的地的可去 / 锁定原因 / 动作 / 车马报价
   * 都由 `worldAtlasOf` 用真实门禁（`locationRefusal`）与逐段路线（`visitedRoute`）判好，前端只摆、原样回传动作。
   * 地点归组配置不全（如测试里临时挂上、没配区域的宗门）⇒ 不带这个键，前端回退旧地图，整张快照不受牵连。
   */
  atlas?: WorldAtlasView;
}

/** 玩家自身摘要（可公开，仅自己可见的字段也一并返回给自己） */
export function snapshotOf(p: Player, sectProjection?: ReturnType<typeof sectViewOf>): Record<string, unknown> {
  return withPgxVisibility(p,()=>pgxProjectedSnapshot(p,playerSnapshotProjection(p,sectProjection)));
}
function playerSnapshotProjection(p: Player, sectProjection?: ReturnType<typeof sectViewOf>): Record<string, unknown> {
  const pending=pgxPendingArts(p);
  return {
    id: p.id,
    /* ★ T-159：邮箱（仅本人可见的那一份快照）。游客账号 ⇒ 不写这个键。
       ⚠️ `pass_hash` 永不在这里出现 —— 它只有一个读口（loadAuthByEmail）。 */
    ...(p.email ? { email: p.email } : {}),
    /* ★ T-165：入世小传 / 外貌 / 口头禅（纯展示）。存量角色没有 ⇒ 不写这个键。 */
    ...(p.flags.birth ? { birth: p.flags.birth } : {}),
    ...(demographicsViewOf(p.flags.demographics) ? { demographics: demographicsViewOf(p.flags.demographics)! } : {}),
    age: playerAgeViewOf(p, WORLD.day),
    name: p.name,
    root: p.root,
    rootName: rootDef(p.root).name,
    body: p.body,
    bodyName: bodyDef(p.body).name,
    origin: p.origin,
    originName: originDef(p.origin).name,
    realm: p.realm,
    realmName: p.cultivation ? playerStageName(p) : REALMS[p.realm] ?? '凡人',
    cultivation: playerStage(p),
    foundationPreparation: foundationPreparationOf(p, WORLD),
    spar: sparViewOf({ player: p, world: WORLD }),
    cult: p.cult,
    cultNeed: p.cultNeed,
    hp: Math.round(p.hp), hpMax: p.hpMax,
    mp: Math.round(p.mp), mpMax: p.mpMax,
    mpName: mpNameOf(p), foundationView: foundationViewOf(p),
    /* ★ C2-11d / D-310：资料 / 经历的 text 只读叠加审核通过的同实例同版本 AI 改写；否则原样（固定版本） */
    breakthroughView: overlayRealmAiText(breakthroughViewOf(p, Date.now()), p),
    sectView: sectProjection === undefined ? sectViewOf(p, WORLD, Date.now()) : structuredClone(sectProjection),
    /* `atk` 是**基础攻击**（掷命 + 境界成长），
       `atkTotal` 才是算上装备后的实际攻击。前端展示用后者 ——
       否则玩家装上剑，界面上攻击力纹丝不动。 */
    atk: p.atk,
    atkTotal: atkOf(p),
    defTotal: defenseOf(p),
    stones: p.stones,
    items: p.items,
    inventoryView: inventoryViewOf(p,pending),
    loc: p.loc,
    online: p.online,
    visited: p.visited ?? {},
    /* M3 状态（T-015 / T-016）：功法与装备槽由服务端权威下发。
       不下发的话，刷新页面装备就"不见了" —— 客户端只能自行推算，违反铁律 6。 */
    arts: p.arts ?? [],
    equip: p.equip ?? {},
    quests: p.quests ?? {},

    /*
     * ---- 下面四项是给 M3 面板（T-020）的**展示视图** ----
     * 为什么不让前端拿 `arts` / `equip` 自己拼：
     *   ① 拼展示串要查 `GONGFA` / `SLOT_NAMES` 两张表 —— 那是把数据抄进 UI，
     *      加一部功法就得改两处（RB-09 的"可用物品下发"是同一个教训）；
     *   ② 前端一旦有了 key，就很难忍住不去"顺带算一下加成"，直接撞上铁律 6。
     * 所以这里只下发**已经拼好、只差渲染**的形状。
     */
    /** 已学功法（键 -> 展示用定义） */
    artsView: artsViewOf(p),
    /** 已得授、尚未习成的功法 —— 面板据此显示「可参悟」，而不是让玩家去猜 */
    /* ★ T-174b：参悟入口带上耗费标签（服务端拼好；前端不再写死「1 时辰」） */
    pendingView: pending.map((d) => ({ key: d.key, name: d.name, grade: d.grade, costLabel: '精力 ' + (STAMINA_COST.learn ?? 0) })),
    martialView: mortalArtView(p, WORLD),
    /* ★ C2-63：愿望线的三选一与章内选项共用同一批「可办之事」行（前端按 npcId 过滤后渲染） */
    chapterTalks: [...chapter4DiplomacyTalkView(p, WORLD), ...chapter4CombatTalkView(p, WORLD), ...chapter4TalkView(p, WORLD), ...chapterTalkView(p, WORLD), ...wishlineTalkView(p, WORLD, Date.now()), ...chapterClueReviewRows(p,WORLD)],
    /** 装备槽的现状（含槽位中文名：加槽位不该要改前端） */
    slots: EQUIP_SLOTS.map((s) => ({
      slot: s,
      slotName: SLOT_NAMES[s],
      item: (p.equip ?? {})[s] ?? null
    })),
    /** 背包里**可装备**的东西（丹药与材料不出现在这里） */
    equipables: (p.items ?? [])
      .map((it) => {
        const slot = slotOfItem(it.name);
        if (!slot) return null;
        return {
          name: it.name,
          n: it.n,
          slot,
          slotName: SLOT_NAMES[slot],
          equipped: ((p.equip ?? {})[slot] ?? null) === it.name
        };
      })
      .filter((x) => x !== null)
  };
}

/** ★ T-163：去过的、不相邻的地点 ⇒ `{ route: 段数 }`；其余不带这个键（对旧客户端 / 旧断言零影响） */
function routeField(p: Player, id: string, near: ReadonlySet<string>): { route?: number; carriage?: { ok: boolean; reason?: string; cost: number; seconds: number; stamina: number }; sword?: { ok: boolean; reason?: string; item?: string; seconds?: number; stamina?: number; mp?: number; durabilityNote?: string } } {
  if (id === p.loc || near.has(id) || (p.visited?.[id] ?? 0) <= 0) return {};
  const r = visitedRoute(p, id);
  if (!r || r.length <= 1) return {};
  /* ★ C2-24：跨区域才报车马价（同区 / 宗门内部不报，免得前端多一个灰按钮） */
  const q = carriageQuoteOf(p, id, Date.now(), WORLD);
  const showCarriage = q?.applicable === true;
  /* ★ FLYING-SWORD-01：御剑同理，只在适用（跨区域、宗门外、已学御剑术）时报；不可用的带原因置灰 */
  const sq = swordQuoteOf(p, id, Date.now());
  const showSword = sq?.applicable === true;
  return {
    route: r.length,
    ...(showCarriage ? { carriage: { ok: q!.ok, ...(q!.reason ? { reason: q!.reason } : {}), cost: q!.cost, seconds: q!.seconds, stamina: q!.stamina } } : {}),
    ...(showSword ? { sword: { ok: sq!.ok, ...(sq!.reason ? { reason: sq!.reason } : {}), ...(sq!.item ? { item: sq!.item, seconds: sq!.seconds!, stamina: sq!.stamina!, mp: sq!.mp!, durabilityNote: sq!.durabilityNote } : {}) } } : {})
  };
}

/** ★ FLYING-SWORD-01：御剑术 / 飞剑耐久 / 任务按钮 / 铁匠铺炼修（开关关闭 ⇒ 不下发；投影失败不影响快照整体） */
function flyingSwordField(p: Player): { flyingSword?: FlyingSwordView } {
  if (!flyingSwordEnabled()) return {};
  try {
    const v = flyingSwordViewOf({ player: p, world: WORLD });
    return v ? { flyingSword: v } : {};
  } catch (err) {
    console.warn('[flying-sword] 视图投影不可用：' + (err instanceof Error ? err.message : String(err)));
    return {};
  }
}

/** ★ C2-20e：投影失败只回退旧地图（同一原因只告警一次），不让轮询快照整体失败 */
let atlasFailure = '';
function atlasField(p: Player, now: number): { atlas?: WorldAtlasView } {
  try {
    return { atlas: worldAtlasOf(p, now, WORLD) };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    if (reason !== atlasFailure) { atlasFailure = reason; console.warn('[atlas] 地图投影不可用，回退旧地图：' + reason); }
    return {};
  }
}

/** ★ AUC-01-D：坊市寄售视图；功能关闭 / 投影失败都不影响快照整体。 */
function auctionField(p: Player): { auction?: AuctionHallView } {
  if (!auctionEnabled()) return {};
  try {
    return { auction: buildAuctionHall(p, listAuctionsForView(), Date.now(), null) };
  } catch (error) {
    console.warn('[auction] 视图不可用：' + (error instanceof Error ? error.message : String(error)));
    return {};
  }
}
function auctionFairField(p:Player):{auctionFair?:AuctionFairView} {
  const fair=auctionFairViewFor(p);return fair?{auctionFair:fair}:{};
}

/** ★ AUC-02-C：竞价视图；关闭 / 投影失败都不影响快照整体。 */
function auctionBidField(p: Player): { auctionBids?: AuctionBidView } {
  if (!auctionBidEnabled()) return {};
  try {
    return { auctionBids: auctionBidViewFor(p) };
  } catch (error) {
    console.warn('[auction] 竞价视图不可用：' + (error instanceof Error ? error.message : String(error)));
    return {};
  }
}

export function buildSnapshot(p: Player): Snapshot {
  // The existing deadline-driven incident commit must finish before the read-only snapshot.
  const worldIncidents = worldIncidentView(p.id,{world:WORLD,nowUtc:Date.now(),worldFrozen:worldIdleStatus().frozen},p);
  return withReadProjection(() => withProjectionScope(p, () => withPgxVisibility(p,()=>withChapterCouplingFacts(WORLD,p,()=>pgxProjectedSnapshot(p,buildSnapshotProjection(p,worldIncidents))),true),true));
}
function buildSnapshotProjection(p: Player,worldIncidents:ReturnType<typeof worldIncidentView>): Snapshot {
  const pgx=extendPgxView(p,WORLD,pgxViewOf(p,WORLD));
  const party = partyViewFor(p.id, Date.now());
  const partyBattle = partySessionView(p.id,id=>displayNameOf(WORLD,p,id));
  const partyUi = partyUiView(p,WORLD,Date.now());
  const worldIncidentUi = worldIncidentUiView(p,WORLD,Date.now(),worldIncidents.unavailable);
  const school=schoolView(p,WORLD);
  const clinic=clinicView(p,WORLD);
  const tournament=tournamentView(p,WORLD);
  const loc = LOCATIONS[p.loc] ?? LOCATIONS['jiushi']!;

  const exits: Record<string, string> = {};
  for (const dir of Object.keys(loc.exits) as Array<keyof typeof loc.exits>) {
    const dest = loc.exits[dir];
    if(!CH3_CLINIC_ENABLED&&PUBLIC_CLINICS.some(c=>dest===c.outer.id&&p.loc===c.anchor.locationId))continue;
    /* ★ MAP-COG-1b：认得的出口给真名，不认得的给真实提示（如"向南的大路"）——提示语绝不出现真名 */
    if (dest && LOCATIONS[dest]) {const label=exitNameOf(p, loc.key, dir);if(label!==undefined)exits[String(dir)]=label;}
  }

  /* 此地的人一律经注册表解析（T-071）—— 原先对静态表的非空断言遇到
     不在表里的人（随机路人）会把整个快照打崩。 */
  /* ★ T-197：睡着、还没被这名玩家叫醒的人 ⇒ 不进人物列表，换成门上那一句 */
  const doors = npcDefsAt(WORLD, p.loc)
    .filter((def) => hiddenAsleep(WORLD, p, def.id) && !chapter2CastRefusal(WORLD, p, def.id))
    .map((def) => { const d = doorOf(WORLD, def.id, (id) => displayNameOf(WORLD, p, id)); return d ? { npcId: def.id, ...d } : null; })
    .filter((d): d is { npcId: string; line: string; label: string } => d !== null);
  const strangerPairs = unknownNamePairs(WORLD, p);
  const npcs = npcDefsAt(WORLD, p.loc).filter((def) => isNpcAliveAt(WORLD, def.id, p.loc) && !hiddenAsleep(WORLD, p, def.id) && !chapter2CastRefusal(WORLD, p, def.id)).map((def) => { const quirk = pastOf(WORLD, def.id)?.quirk; const appearanceLabel = strangerLabelOf(WORLD, def.id); const rawActivity = peerActivityOf(WORLD, def.id) ?? def.activity; const maskedActivity = rawActivity ? maskNarration(rawActivity, strangerPairs) : undefined; return {
    /* ★ T-198：没打过交道的人 ⇒ 外貌称呼（「赤膊的铁匠」）；说过话 ⇒ 名字 */
    id: def.id, name: displayNameOf(WORLD, p, def.id), tier: def.tier as number, desc: def.desc,
    /* ★ UX-B7c：同行同门与你相熟时的一句实际加成（服务端拼好，前端只摆） */
    ...(Object.hasOwn(PARTY_COMPANIONS, def.id) && bondOf(WORLD, def.id, p.id)?.perk ? { partyPerk: bondOf(WORLD, def.id, p.id)!.perk } : {}),
    ...(maskedActivity ? { activity: maskedActivity } : {}),
    ...(dailyActivityText(WORLD,p,def.id,new Set(INTENT_QUEUE.items.map(i=>i.actorId)))?{dailyActivity:dailyActivityText(WORLD,p,def.id,new Set(INTENT_QUEUE.items.map(i=>i.actorId)))!}:{}),
    ...(appearanceLabel ? { appearanceLabel } : {}),    /* ★ T-210：只读公开外貌，头像不随认识后的姓名变化 */
    /* T-028：「他记得我做过什么」。档位文字与"由来"都在服务端拼好，
       前端只渲染 —— 这也是 known_gap「玩家能看到多少」当前取的保守口径。 */
    impression: impressionView(WORLD, def.id, p.id),
    ...(lifeViewFor(WORLD,def.id,p)?{recent:lifeViewFor(WORLD,def.id,p)!.rumor}:{}),
    shop: shopViewOf(p, def.id, WORLD),                  /* ★ T-162 · C2-47b：坊市收价随灵材价 */
    topics: configuredChapter2Cast(def.id) ? chapter2CastTopics(WORLD, p, def.id) : topicsViewOf(def.id, p),
    /* ★ T-179：因机缘变强过的人（当前修为高于出身）挂一个境界名 —— 世界变了，玩家看得见；出身就有修为的人不挂（不剧透） */
    ...(peerGrowthLine(WORLD, def.id) ? { growthLine: peerGrowthLine(WORLD, def.id) } : {}),
    ...(def.realmBaseline || def.realm > def.realm0 ? { realmName: npcRealmName(def.realm) } : {}),
    /* ★ T-192：人物卡只挂「看得见的」那一样；身世、旧事要玩家开口问（talk → pastReplyFor） */
    ...(quirk ? { quirk } : {}),
    ageView: npcAgeProfileOf(WORLD, def.id, def.realm),
    ...(describeLivingNpc(WORLD, def.id, def, p) ? { livingState: describeLivingNpc(WORLD, def.id, def, p)! } : {}),
    ...(restLabelOf(WORLD, def.id, p) ? { restLabel: restLabelOf(WORLD, def.id, p)! } : {})   /* ★ T-193 / T-197 */
  }; });

  /* 同地点其他玩家（M2）。不含他人隐私字段。 */
  const players = listPlayersAt(p.loc, p.id).map((r) => ({
    id: r.id, name: r.name, realmName: r.realmName
  }));

  /* 全图概览（地图页）：地点数据由服务端提供，前端只负责画。
     ⚠️「曾至」读的是**玩家自己**的 visited（组 A 修正：之前误读全局 WORLD.visited，
     导致新玩家看到别人去过的地方标「曾至」）。 */
  /* 我身上当前可用的消耗品 —— 由服务端按类型筛，前端不抄一份数据 */
  const usables = p.items
    .filter((it) => ITEMS[it.name]?.type === 'use')
    .map((it) => ({ name: it.name, n: it.n, desc: ITEMS[it.name]?.desc ?? '' }));

  /* 此地可战之物（T-018）。威胁档位在服务端判 —— 前端只显示三个字，不做减法。 */
  /* ★ T-095：改用 `beastsAt(此地, 世界)` —— 与 hunt / fight 同一个口径（按地点过滤 + 因事件而出没的异兽）。
     此前列的是全表 `BEASTS`，玩家在山林会看到只在青云山出没的东西（审计 P2）。 */
  /* ★ C2-25a：含守点精英与玩家撞见的精英（foesFor：与 fight 同一个口径）；精英带 tier 标签 */
  const foes: Array<{ name: string; threat: string; tier?: string }> = (loc.tag === '野' || loc.tag === '山')
    ? foesFor(p, WORLD).map((b) => ({ name: b.name, threat: threatOf(p, b), ...(b.tier && b.tier !== 'normal' ? { tier: TIER_BUDGET[b.tier].name } : {}) }))
    : [];
  /*
   * ★ **B-4 收口（2026-09-25）**：把试炼对手接进「此地可战之物」。
   *
   * 病灶：`trial_golem` 的 `locs: []`（刻意不入路遇池），而快照 `foes` 只取 `beastsAt()`
   * ⇒ H5 的「战斗」区永远列不出石傀 ⇒ 页面上**点不到**「出手」⇒
   * 第一章第 9 级在浏览器里根本进不去（M7-10 / M7-11 的退出条件因此不可达）。
   * 此前 `trialOpen()` **只**出现在 `fight.ts` 的报错文案里 —— 服务端"知道"台上能打什么，
   * 却从没告诉前端。
   *
   * 判据**复用** `trialOpen()`（与 `fight` 的准入同一个函数，不另立一套）。
   * 刻意**不看伤势**：`sect-trial.ts` 已写明理由 —— 伤是暂时的，
   * 把"台上有什么"挂在血量上，会让同处一地的人看到不同的世界（拒绝文案由 fight 给）。
   */
  if (p.loc === TRIAL_LOC && trialOpen(p)) {
    const b = beastByKey(TRIAL_FOE_KEY);
    if (b) foes.push({ name: b.name, threat: threatOf(p, b) });
  }
  /*
   * ★ C2-64：本宗小比场上的对手（名单里**本届还没交过手**的同门）也进「此地可战之物」。
   *
   * 与试炼石傀同一手法：判据复用规则层的 `arenaOpenFoes`（外门身份 / 场地 / 届号 /
   * 已交手全在里面），这里不发数值、只发名字与威胁档 —— 前端零改动，
   * 点击走 `fight:<名字>`，由 `fight` 的分发改走小比分支。
   */
  for (const { foe, beast } of arenaOpenFoes(p, WORLD)) {
    /* ★ T-198：不认识的人以小比场上的称呼示人（按钮名 = 出口名；入口解析两种写法都收） */
    foes.push({ name: displayNameOf(WORLD, p, foe.npcId), threat: threatOf(p, beast) });
  }

  const story = chapter2StoryView(WORLD, p);
  const sect = sectViewOf(p, WORLD, Date.now());
  const storyGoal = storyGuidanceOf(story, !!sect && !sect.openingActive);
  const guidance = guidanceOf(p, questLines(), WORLD);
  if (storyGoal) guidance.push(storyGoal);
  guidance.push(...threadGuidanceOf(WORLD, p));                       /* ★ STORY-THREAD-B7：进行中的支线 = 一行下一步 */
  guidance.push(...bridgeGuidanceOf(p));                              /* ★ STORY-THREAD-B2：持有的线头 = 一行下一步 */
  const focus = storyGoal?.line ?? guidanceFocusOf(guidance);          /* ★ T-177 / CH3-GUIDANCE-SERVER-01 */

  const nearSet = new Set(Object.values(loc.exits).filter(Boolean) as string[]);

  /* ★ MAP-COG-1b：未知地点**不进全图**（名字是认知的产物）；可去 / 路线 / 车马照旧只认 visited 与门禁 */
  const visibleMapIds = Object.keys(LOCATIONS).filter((id) => placeVisibleTo(p, id));
  const visibleMapSet = new Set(visibleMapIds);
  const map = visibleMapIds.map((id) => {
    const l = LOCATIONS[id]!;
    const links = Object.entries(l.exits)
      .filter(([, dest]) => typeof dest === 'string' && visibleMapSet.has(dest))
      .map(([dir, to]) => ({ dir, to: to as string }));
    return {
      id,
      name: l.name,
      tag: l.tag,
      here: id === p.loc,
      near: nearSet.has(id),
      visited: (p.visited?.[id] ?? 0) > 0,
      ...dynamicMapNodeMetaForSnapshot(id),
      ...(links.length ? { links } : {}),
      ...routeField(p, id, nearSet)                        /* ★ T-163 */
    };
  });

  return {
    ...(pgx?{pgx}:{}),
    ...(school?{school}:{}),
    ...(clinic?{clinic}:{}),
    ...(causalView(p,WORLD)?{causal:causalView(p,WORLD)}:{}),
    ...(tournament?{tournament}:{}),
    ...auctionField(p),
    ...flyingSwordField(p),
    ...(party ? { party } : {}),
    ...(partyBattle ? { partyBattle } : {}),
    ...(worldIncidents.enabled || worldIncidents.incidents.length || worldIncidents.unavailable ? {worldIncidents} : {}),
    ...(partyUi?{partyUi}:{}),
    ...(worldIncidentUi?{worldIncidentUi}:{}),
    chapter4Ui:chapter4View(p,WORLD,!!sessionForMember(p.id)),
    chapter5Ui:chapter5View(p,WORLD,!!sessionForMember(p.id)),
    ...auctionBidField(p),
    ...auctionFairField(p),
    privateWorldsAvailable: privateWorldsAvailable(p.id),
    privateCreationsEnabled: LIVING_WORLD_CREATIONS_ENABLED,
    publicCreationsAvailable: LIVING_WORLD_PUBLIC_CREATIONS_ENABLED || PublicationRepo.listOwned(p.id).length>0,
    player: playerSnapshotProjection(p, sect),
    world: {
      day: WORLD.day,
      hour: WORLD.hour,
      tick: WORLD.tick,
      /* 时间文案只在 store.timeLabel 里实现一份，别处一律复用 */
      clock: timeLabel(WORLD)
    },
    here: {
      loc: p.loc, name: loc.name, tag: loc.tag,
      desc: [loc.desc, chapter2CastCapacityNote(WORLD, p), ...lifeTracesFor(WORLD,p.loc,p)].filter(Boolean).join(' '),
      exits, danger: dangerViewOf(p, p.loc),
      ...(dynamicPlaceViewForPlayer(p.loc) ? { dynamicPlace: dynamicPlaceViewForPlayer(p.loc) } : {}),
      ...(dynamicFeatureViewForPlayer(p, p.loc) ? { dynamicFeature: dynamicFeatureViewForPlayer(p, p.loc) } : {})
    },
    npcs,
    doors,                                                              /* ★ T-197 */
    players,
    usables,
    map,
    foes,
    quick: quickActionsOf(p, foes),                                    /* ★ T-162 */
    training: trainingViewOf(p),
    stamina: staminaViewOf(p, Date.now()),                             /* ★ T-174a */
    escortOffers: escortOffersOf(WORLD, p),
    ...(alchemyEnabled ? { alchemy: alchemyView({ player: p, world: WORLD, now: Date.now(), alchemyEnabled }) } : {}),
    ...(pledgeEnabled ? {companionOffer:companionOfferOf({player:p,world:WORLD,now:Date.now(),pledgeEnabled,pledgeRecipes})} : {}),
    ...(p.flags.journey?.escort ? { escortCompanion: { npcId: p.flags.journey.escort.npcId,
      name: npcDefOf(WORLD, p.flags.journey.escort.npcId)?.name ?? '同行的人' } } : {}),
    journey: journeyViewOf(p, Date.now()),                             /* ★ T-174d */
    battle: battleViewOf(p, Date.now(), WORLD),                        /* ★ C2-91 / D-285（★ C2-64：小比对手按 T-198 出口名） */
    secretRealm: secretRealmViewOf({ player: p, world: WORLD, now: Date.now() }),   /* ★ C2-87 / D-M3P-01 */
    battlePrep: battlePrepViewOf(p),                                   /* ★ C2-95 / D-287 */
    encounter: encounterViewOf(p),                                     /* ★ T-121 */
    commissionBoard: boardViewOf({ player: p, world: WORLD, now: Date.now() }),  /* 委托告示栏（遗墟委托告示；与镇口玩家告示 `board` 是两回事） */
    offer: offerViewForSnapshot(WORLD, p),                             /* ★ T-196 · 委托卡带时限 */
    lastEventId: lastEventId(),
    presentationCursor: presentationCursorOf(p.loc),
    /* ★ T-076：动态任务面板 —— 目标与进度都在服务端拼好（前端零计算） */
    taskConfirmations: taskConfirmationsOf(WORLD, p, Date.now(), sect),
    story,
    chapterClues: chapterClueView(p),
    questView: questLogViewOf(WORLD, p),
    /* ★ T-188：告示栏 —— 族 / 正文 / 是不是你贴的 / 还能贴多久 / 经过了谁，全在服务端拼好 */
    board: noticeBoardViewOf(WORLD, p.id),
    noticeComposer: noticeComposerOf(WORLD, p),
    yamenBulletin: yamenBulletinViewOf(WORLD, p.loc),
    deeds: deedsViewOf(WORLD, p),
    /*
     * ★ M7-09：玩家引导 —— 从线表取"下一级"的名称与 hint（前端零字面量、零计算）。
     * ★ 2026-09-26：**多传一个 `WORLD`** —— 有一句 hint 提到了"人会去哪"
     *   （主线第 5 级的青衣客会离场，见 `questline.limubaiWhere`），那是世界真值。
     *   本文件仍然**一个字都不拼**：动态那一句也住在 `questline.ts`。
     */
    guidance,
    ...(focus ? { guidanceFocus: focus } : {}),
    ...(awayOf(p) ? { away: awayOf(p)! } : {}),                   /* ★ T-182 */
    ...atlasField(p, Date.now())                                        /* ★ C2-20e / C2-29b */
  };
}

/* ================= 统一的 action 执行路径 =================
   这是**服务端唯一**的写状态通道。前端无法绕过。
========================================================= */

export interface ActionOutcome {
  pgxReceipt?:PgxReceipt;
  worldIncidentReceipt?: import('../db/repositories/world-incident-repo.ts').StoredReceipt;
  worldIncidentReward?: import('../db/repositories/world-incident-repo.ts').IncidentRewardReceipt;
  replayed?: boolean;
  partyReceipt?: PartyReceipt;
  privateWorldReceipt?: ControlReceipt;
  creationReceipt?: CreationReceipt & {validation: ValidationResult};
  publicationReceipt?: PublicationReceipt;
  /**
   * ★ AUC-01-C：拍卖动作的已提交回执。
   * 拍卖事件由 Repository 在自己的事务里私有落库 ⇒ 这里**不重复**产出 events，只把回执交给上层展示。
   */
  auctionReceipt?: AuctionReceipt;
  /** ★ AUC-02-C：竞价动作的已提交回执（事件由 Repository 私有落库）。 */
  auctionBidReceipt?: BidStoredReceipt;
  ok: boolean;
  error?: string;
  /**
   * ★ **T-057：这里只有权威事件**（与 `eventIds` 逐位对齐）。
   *
   * 展示事件（"他走了过来" / 环境白描 / 因果线现场一幕）搬到 `presentation` ——
   * 两条流分开之后，`eventIds[i]` 与 `events[i]` 的**下标对应关系**才继续成立，
   * 而"玩家在不在场"也不再改变任何事件的数字 id（裁决 2）。
   */
  events: GameEvent[];
  /**
   * `events` 落库后拿到的**真实 id**（与本数组同序，见 audit P1-02）。
   *
   * 前端据此判断"我确实拿到了哪些 id"，才能安全推进按地点的轮询游标 ——
   * 否则只能退而求其次地跳到全局 `lastEventId`，从而越过别人的事件。
   * 空数组 = 本次动作没有产生落库事件。
   */
  eventIds: number[];
  /**
   * ★ 本批的**展示事件**（带自己的 `pid`，与权威 id 空间互不相干）。
   *
   * 前端把它渲染到同一本日志里，并用 `pid` 推进**独立的展示游标**——
   * 于是同一条白描不会"内联一次、轮询又一次"。
   */
  presentation: PresentationItem[];
  snapshot: Snapshot;
}

let pledgeEnabled = P0_PLEDGE_ENABLED;
let pledgeRecipes: readonly CompanionRecipe[] = COMPANION_RECIPES;
/** Host/test configuration; never populated from an action or model output. */
export function configurePledges(enabled:boolean,recipes:readonly CompanionRecipe[]=COMPANION_RECIPES):void {
  if(recipes.length>16||new Set(recipes.map(r=>r.id)).size!==recipes.length
    ||recipes.some(r=>!/^[a-z][a-z0-9_]{0,63}$/.test(r.id)||!/^[-a-zA-Z0-9_]{1,64}$/.test(r.version)
      ||![r.sourceNpcId,r.recipientNpcId,r.destinationId].every(id=>/^[-a-zA-Z0-9_:]{1,64}$/.test(id))
      ||r.sourceNpcId===r.recipientNpcId||!Number.isInteger(r.dailyLimit)||r.dailyLimit<1
      ||!Number.isInteger(r.expiresTicks)||r.expiresTicks<1))throw new Error('bad_pledge_recipe');
  pledgeEnabled=enabled;pledgeRecipes=structuredClone(recipes);
}
function attachPledge(state:GameState):void {
  state.pledgeEnabled=pledgeEnabled;state.pledgeRecipes=pledgeRecipes;state.pledgeOfferId=randomUUID;
}
function pledgeReplyGuard(playerId:string,npcId:string,text:string,playerText:string):string {
  const p=loadPlayerById(playerId);
  if(!p||(!pledgeEnabled&&!p.flags.questLog?.some(q=>q.pledge)))return text;
  return guardPledgeConversation(WORLD,p,npcId,text,pledgeRecipes,playerText);
}
function lifeReplyGuard(playerId:string,npcId:string,question:string,text:string,source:LifeVoiceInput|null):string {
  const p=loadPlayerById(playerId)??undefined;
  return guardDailyReply(WORLD,p,npcId,question,guardNpcLifeReply(WORLD,p,npcId,question,text,source));
}
function lifeDelivered(playerId:string,npcId:string,text:string,source:LifeVoiceInput|null):void {
  // Only rule disclosure keys persist; never store model text or advance world state here.
  let delivered:Player|undefined;
  transaction(()=>{
    const p=loadPlayerById(playerId);
    if(p){if(source&&recordNpcLifeDelivery(WORLD,p,npcId,text))savePlayer(p);delivered=p;}
  });
  if(delivered)rememberNpcLifeDelivery(WORLD,delivered,npcId,text,Date.now());
}
/** Synchronous Gateway execution under the original Runtime transaction; no nested Gateway call. */
function runPledgeAction(p:Player,action:Action):ActionOutcome {
  let committed:Player|undefined, batch:ReturnType<typeof persistBatch>|undefined;
  try{
    commitAtomically(snapshotWorld(),()=>{
      const fresh=loadPlayerById(p.id);
      if(!fresh)throw new Error('pledge_player_missing');
      syncEscortTravelers(WORLD,[...loadEscortTravelers().filter(other=>other.id!==p.id),fresh]);
      const state:GameState={player:fresh,world:WORLD,now:Date.now(),alchemyEnabled};attachPledge(state);
      state.pledgeReadOnly=true;
      state.pledgeAction=(request,events)=>confirmPledge(state,request,events);
      const result=performAction(state,action);
      if(!result.ok)throw new Error(result.error??'pledge_rejected');
      reconcilePledges(state,result.events);
      batch=persistBatch(result.events);
      materializePledgeArrival(WORLD,fresh,batch.authoritative,batch.ids);
      savePlayer(fresh);saveWorldDelta(WORLD);committed=fresh;
    });
  }catch(error){
    syncEscortTravelers(WORLD,loadEscortTravelers());
    const code=error instanceof Error?error.message:'';
    if(!/^pledge_|^bad_pledge_request$/.test(code))throw error;
    return {ok:false,error:code,events:[{t:'sys',text:'这次同行未能确认，请查看当前提议后重试。',
      loc:p.loc,actor:p.id,audience:'self'}],eventIds:[],presentation:[],snapshot:buildSnapshot(loadPlayerById(p.id)??p)};
  }
  // The caller receives changed authoritative state only after COMMIT.
  for(const key of Object.keys(p))delete (p as unknown as Record<string,unknown>)[key];
  Object.assign(p,committed!);
  clearPersistenceTracking(WORLD);
  polishCommitted(batch!);
  const visible=visibleEventIdsAmong(batch!.ids,{loc:p.loc,actor:p.id}), pairs=unknownNamePairs(WORLD,p);
  const events:GameEvent[]=[], ids:number[]=[];
  batch!.authoritative.forEach((e,i)=>{if(visible.has(batch!.ids[i]!)){events.push(maskForViewer(e,pairs));ids.push(batch!.ids[i]!);}});
  return {ok:true,events,eventIds:ids,presentation:batch!.presentation.map(e=>maskForViewer(e,pairs)),snapshot:buildSnapshot(p)};
}

function runPgxIdentityAction(p:Player,action:Action):ActionOutcome{
  if(action.pgx?.kind!=='identity')return runPgxExtensionAction(p,action);
  const parsed=parsePgxIdentityRequest(action.pgx);
  if(!parsed.ok||Reflect.ownKeys(action).some(k=>k!=='type'&&k!=='pgx'))return {ok:false,error:'invalid_request',events:[],eventIds:[],presentation:[],snapshot:buildSnapshot(p)};
  const digest=pgxRequestDigest(action),request=parsed.value;
  let receipt:PgxReceipt|undefined,committed:Player|undefined,batch:ReturnType<typeof persistBatch>|undefined;
  try{commitAtomically(snapshotWorld(),()=>{
    const fresh=loadPlayerById(p.id);if(!fresh)throw Error('pgx_player_missing');
    const state:GameState={player:fresh,world:WORLD,now:Date.now(),alchemyEnabled};
    state.pgxIdentity={ownerId:fresh.id,execute(q){
      const replay=pgxReplay(fresh,action);if(replay){receipt=replay;return {ok:true,events:[]};}
      if(fresh.hp<=0||fresh.flags.battle||fresh.flags.journey||fresh.flags.secretRealm?.run)return {ok:false,error:'pgx_busy',events:[]};
      if(sessionForMember(fresh.id))return {ok:false,error:'in_party_instance',events:[]};
      const id=pgxReceiptId(fresh,q.requestId);
      const plan=planPgxIdentity(fresh,WORLD,q,id,state.now);
      const events:GameEvent[]=[{t:'sys',text:plan.text,actor:fresh.id,loc:fresh.loc,audience:'self',...(plan.contentIds.length?{pgxDisclosure:{version:1 as const,contentIds:plan.contentIds,ownerId:fresh.id,scope:'self' as const}}:{})}];
      for(const relation of plan.relationNotes??[])events.push({t:'sys',text:relation.note.what,actor:fresh.id,npcId:relation.npcId,loc:fresh.loc,audience:'self',relationNote:relation.note,
        pgxDisclosure:{version:1,contentIds:plan.contentIds,ownerId:fresh.id,scope:'self'}});
      if(!pgxEnabled())events.push({t:'sys',text:'既有事项已核对并登记。',actor:fresh.id,audience:'self'});
      batch=persistBatch(events);
      receipt=applyPgxPlan(currentTransactionContext(),fresh,plan,q.requestId,digest,batch.ids,state.now,WORLD);
      for(const place of plan.discovery.places)revealPlace(fresh,place,'quest');
      for(const route of plan.discovery.routes)revealRoute(fresh,route.from,route.direction,'quest');
      return {ok:true,events,pgxReceipt:receipt};
    }};
    const result=withPgxVisibility(fresh,()=>performAction(state,action));if(!result.ok)throw Error(result.error??'pgx_rejected');
    savePlayer(fresh);saveWorldDelta(WORLD);committed=fresh;
  });}catch(error){
    const code=error instanceof Error?error.message:'pgx_commit_failed';
    domainLog('PGX_IDENTITY_REFUSED',{actor:p.id,operation:request.operation,reason:code.slice(0,160)});
    const safe=['invalid_request','request_conflict','stale','in_party_instance'].includes(code)?code:'pgx_unavailable';
    return {ok:false,error:safe,events:[{t:'sys',text:'当前无法办理此事，请按已知线索继续。',actor:p.id,audience:'self'}],eventIds:[],presentation:[],snapshot:buildSnapshot(loadPlayerById(p.id)??p)};
  }
  Object.assign(p,committed!);refreshPartyReservations(WORLD);clearPersistenceTracking(WORLD);
  return withPgxVisibility(p,()=>{
    const events=batch?.authoritative??[],ids=batch?.ids??[];
    const visible=events.map((event,i)=>({event,id:ids[i]!})).filter(row=>pgxEventVisible(p,row.event));
    return {ok:true,pgxReceipt:receipt,events:viewForPlayer(p,visible.map(row=>row.event)),eventIds:visible.map(row=>row.id),presentation:[],snapshot:buildSnapshot(p)};
  },true);
}
function runPgxExtensionAction(p:Player,action:Action):ActionOutcome{
  const request=parsePgxExtensionRequest(action.pgx);
  if(request?.kind==='incident')return runPgxIncidentAction(p,action,request);
  if(!request||(request.kind==='fortune'?!parseFortuneAction(action).ok:Reflect.ownKeys(action).some(k=>k!=='type'&&k!=='pgx')))return {ok:false,error:'invalid_request',events:[],eventIds:[],presentation:[],snapshot:buildSnapshot(p)};
  let receipt:PgxReceipt|undefined,committed:Player|undefined,batch:ReturnType<typeof persistBatch>|undefined;
  try{commitAtomically(snapshotWorld(),()=>{
    const fresh=loadPlayerById(p.id);if(!fresh)throw Error('pgx_player_missing');
    const state:GameState={player:fresh,world:WORLD,now:Date.now(),alchemyEnabled};
    state.pgxExtension={ownerId:fresh.id,execute(q){
      const replay=pgxReplay(fresh,action);if(replay){receipt=replay;return {ok:true,events:[],pgxReceipt:receipt};}
      if(sessionForMember(fresh.id)&&q.kind!=='team_competition')throw Error('in_party_instance');
      receipt=executePgxExtension(currentTransactionContext(),state,q,action,text=>{
        const next=persistBatch(typeof text==='string'?[{t:'sys',text,actor:fresh.id,loc:fresh.loc,audience:'self'}]:[...text],state.now);batch=batch?{...next,ids:[...batch.ids,...next.ids],authoritative:[...batch.authoritative,...next.authoritative],presentation:[...batch.presentation,...next.presentation]}:next;return next.ids;
      });return {ok:true,events:batch?.authoritative??[],pgxReceipt:receipt};
    }};
    const result=withPgxVisibility(fresh,()=>performAction(state,action));if(!result.ok)throw Error(result.error??'pgx_rejected');
    savePlayer(fresh);if(request.kind==='craft_competition'&&request.op==='batch')saveWorld(WORLD);else saveWorldDelta(WORLD);committed=fresh;
  });}catch(error){
    const reason=error instanceof Error?error.message:'pgx_commit_failed';domainLog('PGX_EXTENSION_REFUSED',{actor:p.id,reason:reason.slice(0,160)});
    return {ok:false,error:reason,events:[],eventIds:[],presentation:[],snapshot:buildSnapshot(loadPlayerById(p.id)??p)};
  }
  Object.assign(p,committed!);refreshPartyReservations(WORLD);clearPersistenceTracking(WORLD);
  return {ok:true,pgxReceipt:receipt,events:batch?.authoritative??[],eventIds:batch?.ids??[],presentation:[],snapshot:buildSnapshot(p)};
}
function runPgxIncidentAction(p:Player,action:Action,q:import('../shared/post-golden-extension-request.ts').PgxIncidentRequest):ActionOutcome{
  if(Reflect.ownKeys(action).some(k=>k!=='type'&&k!=='pgx')||sessionForMember(p.id)||pgxExtensionBusy(p))return {ok:false,error:'invalid_or_busy',events:[],eventIds:[],presentation:[],snapshot:buildSnapshot(p)};
  try{
    const state:GameState={player:p,world:WORLD,now:Date.now()};let committed:ReturnType<typeof executePgxIncident>|undefined;
    state.pgxExtension={ownerId:p.id,execute(request){if(request.kind!=='incident')throw Error('invalid_request');committed=executePgxIncident(p,WORLD,request,action,state.now!);return {ok:true,events:committed.events,pgxReceipt:committed.receipt};}};
    const result=performAction(state,action);if(!result.ok||!committed)throw Error(result.error??'incident_rejected');
    Object.assign(p,committed.player);if(q.op==='report'&&committed.eventIds.length)Object.assign(WORLD.storedFacts??={},{[q.templateId+'_reported']:{truth:true,since:WORLD.tick}});return {ok:true,pgxReceipt:committed.receipt,events:committed.events,eventIds:[...committed.eventIds],presentation:[],snapshot:buildSnapshot(p)};
  }catch(error){return {ok:false,error:error instanceof Error?error.message:'incident_rejected',events:[],eventIds:[],presentation:[],snapshot:buildSnapshot(loadPlayerById(p.id)??p)};}
}
function syncPartyState(): void {
  const now = Date.now();
  if (partyMaintenanceDue(now) || partySessionsDue()) commitAtomically(snapshotWorld(), () => {
    maintainPartySessions(WORLD,now);
    maintainParties(WORLD,now);
  }, true);
  refreshPartyReservations(WORLD);
}

export function runAction(p: Player, action: Action, onActed?: (player:Player) => void): ActionOutcome {
  if (p.flags.statuses?.length) pruneStatuses(p, WORLD.tick);
  observeLifeDialogueAction({player:p,world:WORLD,now:Date.now()},action);
  return withPgxVisibility(p,()=>{
    const out=runActionWithPgxContext(p,action,onActed);
    return withReadProjection(()=>withProjectionScope(p,()=>withPgxVisibility(p,()=>{
      const rows=out.events.map((event,i)=>({event,id:out.eventIds[i]})).filter(row=>pgxEventVisible(p,row.event));
      const receipt=out.pgxReceipt,concealed=receipt&&pgxDecision(p,receipt.targetId)?.disclosure==='hidden';
      const projectedReceipt=concealed?{...receipt,targetId:pgxEntryHandle(p,receipt.targetId),businessKey:'pgx_concealed_'+receipt.id}:receipt;
      return {...out,...(projectedReceipt?{pgxReceipt:projectedReceipt}:{}),events:rows.map(row=>row.event),eventIds:rows.flatMap(row=>row.id===undefined?[]:[row.id]),presentation:out.presentation.filter(e=>pgxEventVisible(p,e))};
    },true),true));
  });
}
function runActionWithPgxContext(p: Player, action: Action, onActed?: (player:Player) => void): ActionOutcome {
  if(action.pgx?.kind==='team_competition')syncPartyState();
  if((action.type!=='pgx'&&action.type!=='look'&&action.pgx?.kind!=='fortune'||action.type==='pgx'&&action.pgx?.kind==='identity')&&pgxExtensionBusy(p)&&!(isPartyAction(action.type)&&activeM5Team(p)))return {ok:false,error:'pgx_instance_busy',events:[],eventIds:[],presentation:[],snapshot:buildSnapshot(p)};
  if(action.pgx?.kind==='fortune')return runPgxExtensionAction(p,action);
  if(action.type==='pgx')return runPgxIdentityAction(p,action);
  if(auctionFairEnabled()&&p.loc!==FAIR_RULES.venue)leaveFairOnTravel(p.id);
  syncPartyState();
  if (sessionForMember(p.id) && action.type !== 'look' && !isPartyAction(action.type) && !isPartyBattleAction(action.type)) {
    const refused = performAction({player:loadPlayerById(p.id)??p,world:WORLD,now:Date.now(),partyContext:{ownerId:p.id,enabled:true,instanceLocked:true}},action);
    return {ok:false,error:refused.error??'in_party_instance',events:[],eventIds:[],presentation:[],snapshot:buildSnapshot(loadPlayerById(p.id)??p)};
  }
  if (isPartyAction(action.type) || isPartyBattleAction(action.type)) {
    let outcome: PartyOutcome;
    try {
      outcome = commitAtomically(snapshotWorld(), () => {
        syncEscortTravelers(WORLD, loadEscortTravelers());
        return runPartyAction(WORLD, p.id, action, Date.now());
      }, true);
    } catch (error) {
      console.warn('[party] commit failed:', error instanceof Error ? error.message : String(error));
      syncEscortTravelers(WORLD, loadEscortTravelers());
      refreshPartyReservations(WORLD);
      return { ok: false, error: 'party_commit_failed', events: [{t:'sys',actor:p.id,audience:'self',text:partyErrorText('party_commit_failed')}], eventIds: [], presentation: [], snapshot: buildSnapshot(loadPlayerById(p.id) ?? p) };
    }
    refreshPartyReservations(WORLD);
    const fresh = loadPlayerById(p.id);
    if (fresh) Object.assign(p, fresh);
    return { ok: outcome.ok, ...(outcome.ok ? { partyReceipt: outcome.receipt } : { error: outcome.error }), events: outcome.ok?(outcome.events??[]):[{t:'sys',actor:p.id,audience:'self',text:partyErrorText(outcome.error)}], eventIds: outcome.ok?(outcome.eventIds??[]):[], presentation: [], snapshot: buildSnapshot(p) };
  }
  if (action.type === 'world_incident_claim') {
    const fresh=loadPlayerById(p.id)??p,planned=performAction({player:fresh,world:WORLD,now:Date.now()},action);
    let result;
    try{result=planned.worldIncidentClaimPlan ? claimIncidentReward(planned.worldIncidentClaimPlan,{world:WORLD,nowUtc:Date.now(),worldFrozen:worldIdleStatus().frozen,offices:openSectOffices()}) : {ok:false as const,code:planned.error??'bad_request',message:CONTRIBUTION_MESSAGES[planned.error??'bad_request']!};}
    catch(e){console.warn('[world-incident] reward failed:',e instanceof Error?e.message:String(e));result={ok:false as const,code:'commit_failed',message:CONTRIBUTION_MESSAGES.commit_failed!};}
    const committed=loadPlayerById(p.id);if(committed)Object.assign(p,committed);
    return {ok:result.ok,...(result.ok?{worldIncidentReward:result.receipt,replayed:result.replayed}:{error:result.code}),events:result.ok?[]:[{t:'sys',actor:p.id,audience:'self',text:result.message}],eventIds:[],presentation:[],snapshot:buildSnapshot(p)};
  }
  if (action.type === 'world_incident_contribute') {
    const fresh = loadPlayerById(p.id) ?? p;
    const planned = performAction({player:fresh,world:WORLD,now:Date.now()},action);
    let result;
    try {
      result = planned.worldIncidentPlan ? contributeToIncident(planned.worldIncidentPlan,{world:WORLD,nowUtc:Date.now(),worldFrozen:worldIdleStatus().frozen,offices:openSectOffices(),switchOn:worldIncidentEnabled()})
        : {ok:false as const,code:planned.error ?? 'bad_request',message:CONTRIBUTION_MESSAGES[planned.error ?? 'bad_request'] ?? '贡献凭据无效。'};
    } catch (e) {
      console.warn('[world-incident] contribution failed:',e instanceof Error ? e.message : String(e));
      result = {ok:false as const,code:'commit_failed',message:CONTRIBUTION_MESSAGES.commit_failed!};
    }
    const committed = loadPlayerById(p.id); if (committed) Object.assign(p,committed);
    return {ok:result.ok,...(result.ok ? {worldIncidentReceipt:result.receipt,replayed:result.replayed} : {error:result.code}),
      events:result.ok ? [] : [{t:'sys',actor:p.id,audience:'self',text:result.message}],eventIds:[],presentation:[],snapshot:buildSnapshot(p)};
  }
  const newPledge=action.type==='pledge_confirm';
  const atomicAlchemy = action.type === 'alchemy_learn' || action.type === 'alchemy_craft';
  const atomicBreakthrough = action.type === 'breakthrough';
  const atomicChapter4Talk = action.type === 'talk' && typeof action.name === 'string' && action.name.startsWith('chapter4:');
  // Search may enter the chapter through the persisted location, which a stale caller cannot authorize.
  const atomicChapter4 = atomicChapter4Talk || action.type === 'search'
    || action.type === 'fight' && action.name === '藏货处守卫'
    || action.type === 'battle_cmd' && action.battleId?.startsWith('ch4:') === true
    || p.flags.battle?.kind === 'chapter4_guard';
  const atomicCouplingReceipt = chapterCouplingEnabled() && action.type === 'story_choose' && action.id === 'mixed_cargo'
    && ['submit_receipt','file_receipt','archive_receipts'].includes(action.name ?? '');
  const atomicCaravanAid = chapterCouplingEnabled() && action.type === 'encounter';
  const atomicReputation=chapterCouplingEnabled()&&(['tournament','clinic_service','sect_lesson','sect_aid','sect_guidance','sect_task','sect_work','battle_cmd','learn','meditate'].includes(action.type)
    ||action.type==='talk'&&action.name?.startsWith('chapter5:')||action.type==='sect_exchange'&&action.name==='归元露');
  const atomicChapterReturn=(action.type==='talk'&&action.name?.startsWith('chapter5:')||action.type==='battle_cmd'&&action.battleId?.startsWith('ch5:'))
    && (!!couplingRecordFor(p)?.claims.chapter_returns?.chapter5||action.name?.startsWith('chapter5:sect-return:')===true);
  const freshSettlement = atomicAlchemy || atomicBreakthrough || atomicChapter4 || atomicCouplingReceipt || atomicCaravanAid || atomicReputation || atomicChapterReturn;
  if(newPledge||action.type==='pledge_cancel'){
    const fresh=loadPlayerById(p.id);
    if(action.type==='pledge_cancel'||fresh?.flags.questLog?.some(q=>q.pledge?.offerId===action.offerId)
      ||archivedPledgeStage(fresh?.flags.questArchive,action.offerId??''))return runPledgeAction(p,action);
  }
  // Host operations require the async Runtime assembly, never ordinary game settlement.
  if(action.type.startsWith('private_world_'))return {ok:false,error:'bad_request',events:[],eventIds:[],presentation:[],snapshot:buildSnapshot(p)};
  if(action.type==='creation_publish'||action.type==='creation_withdraw') {
    const input=publicationInput(action.type,action.publication);
    if(!input)return {ok:false,error:'bad_publication',events:[],eventIds:[],presentation:[],snapshot:buildSnapshot(p)};
    let committedPlayer:Player|undefined;
    let receipt:PublicationReceipt|undefined;
    let rejected:string|undefined;
    try {
      commitAtomically(snapshotWorld(),()=>{
        PublicationRepo.acquireWriteLock();
        const fresh=loadPlayerById(p.id);
        if(!fresh){rejected='not_found';return;}
        const state:GameState={player:fresh,world:WORLD,now:Date.now(),alchemyEnabled};
        state.publicationContext=publicationContextFor(fresh,input,state.now!);
        const result=performAction(state,action);
        if(!result.ok||!result.publicationMutation){rejected=result.error??'bad_publication';return;}
        const plan=result.publicationMutation;
        if(plan.kind==='replay'){receipt=plan.receipt;committedPlayer=fresh;return;}
        if(plan.kind==='publish') {
          const next=structuredClone(fresh);next.stones-=plan.chargedStones;
          savePlayer(next);
          receipt=PublicationRepo.commitPublish(plan);
          if(receipt.replayed)throw new Error('unexpected_publication_replay');
          committedPlayer=next;
        } else {
          receipt=PublicationRepo.commitWithdraw(plan);
          if(receipt.replayed)throw new Error('unexpected_publication_replay');
          committedPlayer=fresh;
        }
      });
    }catch(error){
      const code=error instanceof Error?error.message:'';
      if(!['bad_publication','not_found','not_owner','revision_conflict','request_id_reused','invalid_reference','incomplete_creation','invalid_state','owner_limit','location_full','publication_limit'].includes(code))throw error;
      rejected=code==='not_owner'?'not_found':code;
    }
    if(rejected||!receipt||!committedPlayer)return {ok:false,error:rejected??'bad_publication',events:[],eventIds:[],presentation:[],snapshot:buildSnapshot(p)};
    Object.assign(p,committedPlayer);
    return {ok:true,events:[],eventIds:[],presentation:[],publicationReceipt:receipt,snapshot:buildSnapshot(p)};
  }
  if (action.type === 'creation_save') {
    const state: GameState = {player:p,world:WORLD,now:Date.now()};
    if(LIVING_WORLD_CREATIONS_ENABLED) state.privateCreationContext=creationContextFor(p,action.creation,state.now!);
    const result=performAction(state,action);
    if(!result.ok || !result.privateCreationMutation) return {ok:false,error:result.error ?? 'bad_creation',events:[],eventIds:[],presentation:[],snapshot:buildSnapshot(p)};
    let receipt: CreationReceipt & {validation: ValidationResult};
    try {
      receipt=commitAtomically(snapshotWorld(),()=>{
        const owner=loadCreationOwner(p.id);
        if(!owner) throw new Error('not_found');
        const locations=authorizedCreationLocations(owner);
        const committed=commitCreationSave(result.privateCreationMutation!,locations);
        const version=loadCreationVersion(p.id,committed.id,committed.revision);
        if(!version) throw new Error('bad_creation');
        return {...committed,validation:validateSceneText(version.content,locations)};
      });
    } catch(error) {
      const code=error instanceof Error?error.message:'';
      if(!['not_found','revision_conflict','request_id_reused','creation_limit','version_limit','invalid_reference','bad_creation'].includes(code)) throw error;
      return {ok:false,error:code,events:[],eventIds:[],presentation:[],snapshot:buildSnapshot(p)};
    }
    return {ok:true,events:[],eventIds:[],presentation:[],creationReceipt:receipt,snapshot:buildSnapshot(p)};
  }
  /*
   * ★ AUC-01-C：坊市寄售（上架 / 购买 / 撤回）。
   * 唯一结算入口是 `runAuctionAction()`：事务在 Repository 里，双方钱物 / 挂单 / 托管 / 回执 / 事件一起提交。
   * 这里只做三件事：开关门禁、把回执交回调用方、刷新玩家快照。
   * ⚠️ 事件已由 Repository 私有落库 ⇒ 返回值里**不再重复**塞权威事件（events 为空，展示用 auctionReceipt）。
   */
  if(isFairAction(action.type)) {
    const outcome=runFairAction(WORLD,p,action,Date.now());
    const fresh=loadPlayerById(p.id);if(fresh)Object.assign(p,fresh);
    return {ok:outcome.ok,...(!outcome.ok?{error:outcome.error}:{}),events:outcome.ok?[]:[{t:'sys' as const,text:fairErrorText(outcome.error),audience:'self' as const,actor:p.id,loc:p.loc}],eventIds:[],presentation:[],snapshot:buildSnapshot(p)};
  }
  if (action.type === 'auction_list' || action.type === 'auction_buy' || action.type === 'auction_cancel') {
    const access = auctionAccessOf(p.loc);
    if (!access.canTrade) {
      return {
        ok: false, error: 'auction_wrong_location',
        events: [{ t: 'sys', text: access.blockedReason ?? '需到坊市才能参与拍卖。', audience: 'self', actor: p.id, loc: p.loc }],
        eventIds: [], presentation: [], snapshot: buildSnapshot(p),
      };
    }
    const outcome = runAuctionAction(p, action, Date.now());
    if (!outcome.ok) {
      return {
        ok: false,
        error: (outcome.code ?? 'auction_failed').toLowerCase(),
        events: [{ t: 'sys', text: outcome.message ?? '寄售未能完成。', audience: 'self', actor: p.id, loc: p.loc }],
        eventIds: [], presentation: [], snapshot: buildSnapshot(p),
      };
    }
    const fresh = loadPlayerById(p.id);
    if (fresh) Object.assign(p, fresh);
    return {
      ok: true, events: [], eventIds: [], presentation: [],
      snapshot: buildSnapshot(p), auctionReceipt: outcome.receipt,
    };
  }
  /*
   * ★ AUC-02-C：竞价（开拍 / 出价）走原 `/action`。
   * Gateway 只冻结凭据；这里调运行时（内部事务）并刷新快照。
   * 事件由持久层私有落库，返回值只带回执。
   */
  if (action.type === 'auction_bid_open' || action.type === 'auction_bid') {
    if(action.type==='auction_bid') {
      let listingId:unknown;try{listingId=JSON.parse(action.text??'').listingId;}catch{}
      if(typeof listingId==='string'&&fairLotContext(listingId))return {ok:false,error:'fair_action_required',events:[],eventIds:[],presentation:[],snapshot:buildSnapshot(p)};
    }
    const access = auctionAccessOf(p.loc);
    if (!access.canTrade) {
      return {
        ok: false, error: 'auction_wrong_location',
        events: [{ t: 'sys', text: access.blockedReason ?? '需到坊市才能参与竞价。', audience: 'self', actor: p.id, loc: p.loc }],
        eventIds: [], presentation: [], snapshot: buildSnapshot(p),
      };
    }
    if (!auctionBidEnabled()) {
      return {
        ok: false, error: 'bid_disabled',
        events: [{ t: 'sys', text: '竞价尚未开放。', audience: 'self', actor: p.id, loc: p.loc }],
        eventIds: [], presentation: [], snapshot: buildSnapshot(p),
      };
    }
    const now = Date.now();
    const planState: GameState = { player: p, world: WORLD, now };
    const planFailed = (planned: { code: string; message: string }): ActionOutcome => ({
      ok: false, error: planned.code.toLowerCase(),
      events: [{ t: 'sys', text: planned.message, audience: 'self', actor: p.id, loc: p.loc }],
      eventIds: [], presentation: [], snapshot: buildSnapshot(p),
    });
    const finish = (outcome: ReturnType<typeof openAuctionBidding>): ActionOutcome => {
      if (!outcome.ok) {
        return {
          ok: false, error: outcome.code.toLowerCase(),
          events: [{ t: 'sys', text: outcome.message, audience: 'self', actor: p.id, loc: p.loc }],
          eventIds: [], presentation: [], snapshot: buildSnapshot(p),
        };
      }
      const fresh = loadPlayerById(p.id);
      if (fresh) Object.assign(p, fresh);
      if (outcome.npcVoice) polishNpcVoice(WORLD, outcome.npcVoice);
      return {
        ok: true, events: [], eventIds: [], presentation: [],
        snapshot: buildSnapshot(p), auctionBidReceipt: outcome.receipt,
      };
    };
    if (action.type === 'auction_bid_open') {
      const planned = auctionBidOpenPlan(planState, action);
      return planned.ok ? finish(openAuctionBidding(p, planned.plan, now)) : planFailed(planned);
    }
    const planned = auctionBidPlacePlan(planState, action);
    return planned.ok ? finish(placeAuctionBidRuntime(p, planned.plan, now)) : planFailed(planned);
  }
  syncEscortTravelers(WORLD, [...loadEscortTravelers().filter(other => other.id !== p.id), p]);
  const playerBefore = structuredClone(p);
  const stageBefore = playerStageName(p);
  const btEnrichQueue: Array<{ playerId: string; traitId: string; themeHint: string }> = [];
  let couplingBefore=playerBefore;
  const locBefore = p.loc;
  const npcBefore = snapshotNpcLocs();
  /* 审计 P1-03：落盘失败要能回滚内存世界，快照必须在 performAction **之前**取 */
  // Lazy settlement may commit world variables; capture the action rollback baseline after it.
  const incidentContext = action.type === 'talk' && !action.name && action.id && asksIncident(action.text)
    ? worldIncidentTalkContext(p.id,{world:WORLD,nowUtc:Date.now(),worldFrozen:worldIdleStatus().frozen}) : undefined;
  const worldBefore = snapshotActionWorld();
  /* ★ T-174a / T-174d：注入墙钟 ⇒ 精力与赶路路程生效（领域层不读时钟；不注入 = 惰性，见 domain/stamina.ts） */
  const state: GameState = { player: p, world: WORLD, now: Date.now() };
  if (action.type === 'talk' && action.id && action.text) {
    const session = socialSessionOf(WORLD, p.id, action.id);
    const core = session ? null : coreSessionOf(WORLD, p.id, action.id);
    if ((session && !session.ended && session.loc === p.loc) || (core && core.loc === p.loc)) {
      state.answeringNpcQuestion = answeringNpcQuestion(dialogueHistoryKey(p.id, action.id),
        {loc:p.loc, tick:WORLD.tick, session:session?.startedAt ?? core?.startedAt ?? -1}, action.text);
    }
  }
  const lifeDeliveryProof=action.type==='talk'&&action.id?npcLifeDeliveryProof(WORLD,p,action.id):undefined;
  state.lifeReplyFor=(id,question)=>npcLifeFollowUp(state.world,state.player,id,question,state.now);
  state.worldIncidentContext = incidentContext;
  state.alchemyEnabled = alchemyEnabled;
  attachPledge(state);
  attachSchool(state);
  attachClinic(state,action);
  attachCausal(state,action);
  attachTournament(state,action);
  state.causalReplyEnabled=LIVING_WORLD_CAUSAL_ENABLED;
  if(LIVING_WORLD_NEWS_ENABLED&&action.type==='talk'&&action.id&&typeof action.text==='string'
    &&newsQueryOf(action.text)&&WORLD.npc[action.id]?.loc===p.loc){
    const selected=newsCandidatesFor(WORLD,action.id,p.id,action.text);
    state.newsSources=newsSourceContexts(selected.map(k=>k.sourceEventId!));
  }

  /*
   * P2「对谁说」：say 携带**玩家目标**时，把同地点在线玩家注入 GameState.peers ——
   * 校验"目标在场"的规则在 domain（say.ts），但它无 IO 查不到在线名单，
   * 所以只在这一个分支查一次库（不带玩家目标的 say / 其他动作零开销）。
   */
  if (action.type === 'say' && action.targetId && action.targetType === 'player') {
    state.peers = listPlayersAt(p.loc, p.id).map((r) => ({ id: r.id, name: r.name }));
  }

  /*
   * ★ **T-081：自由对话的两个前提**（由装配层判、作为**一个布尔**注入 —— 与 `peers` 同一条纪律：
   * 领域层不读 env、不认识 runner）。
   *
   *   ① 这条链路开着（`dialogueOn`，= AI 可用）；
   *   ② 被搭话的这位够格（`dialogueCovers`：tier2 的重要 NPC）。
   *
   * 两条都不满足 ⇒ `talk` 走**既有的规则路径**（逐字节不变）——
   * 这正是"AI 关闭时走规则路径"的字面落地。
   */
  if (action.type === 'talk' && action.id) {
    state.freeDialogue = !isSchoolNpc(action.id) && dialogueOn && dialogueCovers(WORLD, action.id);
    /*
     * ★ **T-087：Ambient Chat 的两个前提**（同一条注入纪律：装配层判、注入**一个布尔**）。
     *
     *   ① 这条链路开着（`ambientOn` = AI 可用 **且** `AMBIENT_CHAT` 没被关掉）；
     *   ② 被搭话的这位在**显式名单**里、且当前 tier ≤ 1（`ambientCovers`）。
     *
     * ⚠️ 它与上面那一行**不是**同一件事的两个写法：`freeDialogue` 认 tier2，
     * 这一行认名单；名单只收 tier ≤ 1，所以两者不可能同时为真（有定向断言）。
     * ⚠️ `performAction`（parity 走的那条路）**根本不经过这里** ⇒ 这个布尔
     * 在 parity 里恒为 `undefined` ⇒ `talk` 的字节级行为与改动前逐字相同。
     */
    state.ambientChat = ambientOn && ambientCovers(WORLD, action.id);
    /* ★ T-191：机缘自述能不能走 AI（只是装配开关；讲不讲、讲哪桩由领域层的规则账决定） */
    state.fortuneTale = fortuneTaleOn;
  }

  if(action.type==='search')state.pgxSurvey=pgxSurveyOf(state.player,WORLD,state.now??Date.now());
  if(['learn','fight','hunt','explore','search'].includes(action.type))state.pgxContent={enabled:pgxEnabled(),access:pgxPermissionContext(state.player,state.now??Date.now()),recoveryBattles:action.type==='fight'?pgxRecoveryBattles(state.player,WORLD,state.now??Date.now()):[]};
  const result = newPledge || freshSettlement ? {ok:true,events:[] as GameEvent[]} : withChapterCouplingFacts(WORLD,state.player,()=>performAction(state, action));
  const chapterScene = atomicChapter4Talk || !!((atomicReputation||atomicChapterReturn)&&action.type==='talk'&&action.name?.startsWith('chapter5:')) || result.events.some(e => e.chapterScene && e.actor === state.player.id);
  const ordinaryTalk = !state.pledgeHandled && !state.clinicHandled && !state.schoolHandled && !chapterScene && !state.causalReplyHandled && result.ok && action.type === 'talk' && !!action.id
    && !state.player.flags.offer && !state.player.flags.encounter
    && !result.events.some(e => e.t === 'epic' && e.audience === 'self' && e.actor === state.player.id && e.memo);
  const talkId = action.type === 'talk' && !chapterScene && !state.pledgeHandled ? action.id : undefined;
  const entrustRolled = talkId !== undefined && entrustRollPasses(WORLD, state.player, talkId);
  const entrustByVolunteer = talkId !== undefined && !entrustRolled
    && volunteerEntrustAvailable(WORLD, state.player, talkId, action.text);
  const aiDraft = { deferred: false };

  /*
   * 玩家自动保存 + 事件落库 + 世界落库 —— **同一个事务**（审计 P1-03）。
   * 三者此前各写各的，任一步失败就会留下分裂存档（实测：玩家位置写成新地点、
   * 而世界表仍停在旧 tick）；现在整体成/败，失败时由 commitAtomically 一并回滚内存世界。
   * ⚠️ 顺序不变：事件必须排在 saveWorld **之前**（本批提纯出的传闻属于世界状态）。
   */
  let batch: PersistResult = {
    last: 0, ids: [], authoritative: [], presentation: [], presentationTargets: [], cognition: null
  };
  /**
   * ★ SOC：本动作里"玩家看见的那场戏"（事务内记下、COMMIT 之后才派发）。
   *
   * ⚠️ 用一个**容器对象**而不是 `let x: T | null = null`：赋值发生在
   * `commitAtomically` 的回调里，TypeScript 的控制流分析看不到它 ——
   * 用 `let` 会在 `if (sceneSighting)` 那一行把它收窄成 `never`（编译期就报错）。
   */
  const sceneSight = { hit: null as SocialSceneRequest | null };
  try {
  commitAtomically(worldBefore, () => {
    if(result.ok)followPartyLeader(WORLD,state.player,locBefore,result.events);
    if (freshSettlement) {
      const fresh = loadPlayerById(p.id);
      if (!fresh) throw new Error(atomicCouplingReceipt||atomicCaravanAid ? 'chapter_coupling_player_missing' : atomicChapter4 ? 'chapter4_player_missing' : atomicBreakthrough ? 'breakthrough_player_missing' : 'alchemy_player_missing');
      state.player = fresh;
      couplingBefore=structuredClone(fresh);
      syncEscortTravelers(WORLD, [...loadEscortTravelers().filter(other => other.id !== p.id), fresh]);
      attachSchool(state);
      if(atomicReputation){attachTournament(state,action);attachClinic(state,action);}
      if(action.type==='search')state.pgxSurvey=pgxSurveyOf(fresh,WORLD,state.now??Date.now());
      if(['learn','fight','hunt','explore','search'].includes(action.type))state.pgxContent={enabled:pgxEnabled(),access:pgxPermissionContext(fresh,state.now??Date.now()),recoveryBattles:action.type==='fight'?pgxRecoveryBattles(fresh,WORLD,state.now??Date.now()):[]};
      Object.assign(result, withPgxVisibility(fresh,()=>withChapterCouplingFacts(WORLD,fresh,()=>performAction(state, action))));
    }
    if(newPledge){
      const fresh=loadPlayerById(p.id);if(!fresh)throw new Error('pledge_player_missing');
      state.player=fresh;
      syncEscortTravelers(WORLD,[...loadEscortTravelers().filter(other=>other.id!==p.id),fresh]);
      attachSchool(state);
      let handled=false;
      state.pledgeAction=(request,events)=>{handled=true;return confirmPledge(state,request,events);};
      Object.assign(result,performAction(state,action));
      if(!result.ok||!handled)throw new Error('pledge_action_blocked');
    }
    /*
     * ★ T-076：**世界长出的机会 ⇒ 当面发布**（纯规则路径，AI 不参与）。
     *
     * 位置三讲究（每一处都有定向断言）：
     *  ① **在事务内**：任务（写 `player.flags.questLog`）与那条"当面交代"的事件
     *     要么一起落盘、要么一起不落；
     *  ② **在 `persistBatch` 之前**：发布事件必须进**本批**（否则玩家要等下一次
     *     落库才看到"某某托你办件事"）；
     *  ③ **在 `savePlayer` 之前**：任务簿是 `player.flags` 的一部分，随这一次保存写下去。
     *
     * ⚠️ 它是**规则路径**：机会来自 T-058（世界演化），提案由 `quest-runner` 用模板派生，
     * 落地仍走 T-065 的唯一产生者 —— AI 在这条路上根本不存在（AI 关闭时逐字节相同）。
     */
    /*
     * ★ **T-080：委托是从人嘴里出来的**（用户 2026-09-23 口径："玩家通过与 NPC 交谈获知"）。
     *
     * 于是发布**只在 `talk` 时**尝试，且**只由被搭话的那一位**发布（`action.id`）：
     * 路过 / 看 / 走 不会再凭空往任务簿里塞东西 —— 那正是 T-076 遗留的粗糙处，
     * 本 TASK 把它收窄（`pickPublisher` 的 `onlyIssuerId`，语义是**收窄**不是替换）。
     */
    /*
     * ★ **M7-07：AI 支线优先，规则模板兜底 —— 一次交谈至多发布一条**（来源二选一）。
     *
     * 三处讲究：
     *  ① `takeReady()` **只在这里被调用**（同步路径、事务内）—— 于是
     *     `applyQuestProposal` 的调用方仍然只有这一处，"唯一产生者"没被 AI 链路撬开；
     *  ② 队列空 ⇒ 落到下面的模板 ⇒ **逐字节等于既有行为**（AI 关闭时必然如此，
     *     因为关闭态的 `takeReady()` 恒 `null`）；
     *  ③ AI 提案落地失败（发布者已离场 / 指纹重复）⇒ **不重试、不报错**，直接落到模板
     *     —— 与"AI 挂了不能让玩法中断"同一条铁律。
     *
     * ⚠️ 写成"先算 AI、再 `|| 落到模板`"而不是两个 `if` 分支，有一个**测试侧的理由**：
     * T-076 有一条源码守卫盯着 `runtime.ts` 里 `publishQuestsForPlayer(` 的**出现次数**
     * （它断言"接线点只有一处"）。多写一个分支就会让那条守卫变红 —— 而让它变绿的正确做法
     * 不是放宽守卫，是**让事实上确实只有一处**。
     */
    sidequest.prune(WORLD, state.player);
    const aiReady = ordinaryTalk && action.id && sideQuestOn
      ? sidequest.takeReady(state.player.id, action.id, WORLD, state.player)
      : null;
    /* ★ T-122：落地前再看一眼 —— 派发之后他又托过你事（例如规则模板的委托）⇒ 这条 AI 提案丢掉，不再落 */
    const aiSideQuest = aiReady && aiSideQuestCooling(WORLD, state.player, aiReady.issuerNpcId) ? null : aiReady;
    if (aiReady && !aiSideQuest) {
      domainLog('SIDEQUEST_LAND_REJECTED', {
        actor: state.player.id, issuer: aiReady.issuerNpcId, rejected: 'issuer_cooldown', duplicates: 0
      });
      /*
       * ★ **T-144（复核稿 §三）：被闸门拦下时不沉默。**
       *
       * 只有**这一支**补台词，理由见 `takeQuestRefusalLine` 的对照表：
       * 派发前那一支玩家已经拿到 `npc_reply` 的答话（补了就成两条答话），
       * 失约那一支规则模板已经在说 `letDownLineOf`（补了就重复）。
       *
       * 走**展示通道**（`presentation: true`）：不占权威事件号、不进关系 / 传闻 / 观察 / 升格
       * —— 与 `letDownLineOf` 同一形态（`persistBatch` 会把它分流进 `batch.presentation`）。
       */
      const issuerName = sideQuestIssuerName(WORLD, aiReady.issuerNpcId);
      const refusal = takeQuestRefusalLine(WORLD, state.player, aiReady.issuerNpcId, issuerName);
      if (refusal) {
        result.events.push({
          t: 'say',
          text: refusal,
          loc: state.player.loc,
          speaker: issuerName,
          actor: state.player.id,
          audience: 'self',
          npcId: aiReady.issuerNpcId,
          presentation: true
        });
      }
    }
    const aiLanded = aiSideQuest
      ? publishAiSideQuest(
         WORLD, state.player, aiSideQuest, result.events, sideQuestIssuerName(WORLD, aiSideQuest.issuerNpcId), aiSideQuest.commission, state.now
      )
      : null;
    if (aiLanded && aiLanded.published.length) {
      domainLog('SIDEQUEST_LANDED', {
        actor: state.player.id, issuer: action.id, quest: aiLanded.published[0]!.id
      });
    } else if (aiLanded) {
      /* ★ T-102：AI 提案**过了①却没落地**（② / Budget / 指纹重复）时此前一行日志都没有 ——
         测试服实测撞上过一次、查不出原因。只记闭集理由与计数，不记提案文本。 */
      domainLog('SIDEQUEST_LAND_REJECTED', {
        actor: state.player.id, issuer: action.id,
        rejected: aiLanded.rejected.slice(0, 6).join('+') || 'none', duplicates: aiLanded.duplicates
      });
    }

    // C4：AI只润色这一个规则目标；启用且有合法目标时先等同目标回包，避免规则先发导致AI永远进不了。
    aiDraft.deferred = !!(ordinaryTalk && sideQuestOn && action.id && sideQuestCovers(WORLD, action.id)
      && issuerWillEntrust(WORLD, state.player, action.id) && !aiSideQuestCooling(WORLD, state.player, action.id)
      && (entrustRolled || entrustByVolunteer)
      && (sidequest.waitingFor(state.player.id, action.id) || sideQuestPlanOf(WORLD, state.player, action.id)));
    const publication: QuestPublicationResult = aiLanded && aiLanded.published.length
      ? aiLanded
      : (LEGACY_STORY_TEXT_ENABLED && !state.pledgeHandled && !state.clinicHandled && !chapterScene && !state.causalReplyHandled && !aiDraft.deferred && action.type === 'talk' && action.id
        ? publishQuestsForPlayer(WORLD, state.player, result.events, action.id)
        : { published: [], duplicates: 0, rejected: [], skipped: [] });
    if (publication.published.length) {
      domainLog('QUEST_PUBLISH', {
        actor: state.player.id,
        count: publication.published.length,
        quest: publication.published[0]!.id,
        issuer: publication.published[0]!.issuerNpcId
      });
    }

    /*
     * ★ **T-078：完成 ⇒ 结算**（与发布**同一个事务**，且都在 `savePlayer` 之前）。
     *
     * 两条顺序讲究：
     *  ① **先结算、后判过期**：同一次动作里"刚好达成"的委托不该被判成过期
     *     （`isQuestExpired` 用的是 `expiresAt <= tick`，两者在同刻会打架）；
     *  ② 两者都在 `persistBatch` 之前：结算事件要进**本批**（玩家这一次动作就看见奖励）。
     */
    reconcilePledges(state,result.events);
    const settled = settleCompletedQuests(WORLD, state.player, result.events);
    const expired = expireQuests(WORLD, state.player, result.events);
    if (settled.some((s) => s.settled)) {
      domainLog('QUEST_SETTLE', {
        actor: state.player.id,
        count: settled.filter((s) => s.settled).length
      });
    }
    if (expired.length) {
      domainLog('QUEST_EXPIRE', { actor: state.player.id, count: expired.length });
    }

    /* 玩家自动保存（PRD §33：服务器自动保存，无需手动存档） */
    savePlayer(state.player);

    /*
     * ★★ **SOC / T-156：玩家**真正看见**那场戏**（本轮唯一会生成对白的入口）。
     *
     * 位置三讲究：
     *  ① **在事务内**：`materializedAt`（首次可见的结构化账）与那条白描要么一起落盘、
     *     要么一起不落（与 T-076 的"发布事件进本批"同一条理由）；
     *  ② **在 `persistBatch` 之前**：白描必须进**本批**，玩家这一次响应里就看得见；
     *  ③ **在 `savePlayer` 之后**无所谓（它只读玩家 id / 名字，不写玩家）。
     *
     * ⚠️ 它**不发起任何调用**：只返回"该派发的请求"，真正的 `dispatch()` 在 COMMIT 之后
     * （回滚的批次不该起一次 AI 调用）。没有场景 ⇒ 纯 no-op（连世界都不读第二个字段）。
     */
    sceneSight.hit = materializeSocialScene(WORLD, state.player, result.events, {
      /* 逐场景判：链路开着 ∧ **两位在场者都在显式名单里且在世**（铁律 8 的同一份例外） */
      canGenerate: (scene) => socialSceneOn && scene.actors.every((id) => ambientCovers(WORLD, id)),
      cachedLines: (world, sceneId) => socialScene.cachedLinesOf(world, sceneId)
    });

    /* 事件落库 + 本批传闻提纯；聊天另落一张表，便于按地点增量拉取。 */
    const talked=result.ok && action.type==='talk' && action.id &&
      (state.player.flags.talked[action.id]??0)>(playerBefore.flags.talked[action.id]??0)
      ? action.id : undefined;
    const inquiry=talked && typeof action.name==='string' && action.name.startsWith('ask:')
      ? tellClue(state.player,WORLD,talked,action.name) : undefined;
    if(inquiry) result.events.push(inquiry);
    const reunion=talked && !inquiry ? reunionAfterLetter(state.player,WORLD,talked) : undefined;
    if(reunion) result.events.push(reunion);
    batch = persistBatch(result.events);
    if(reunion) {
      const index=batch.authoritative.findIndex(e=>e.causeEventId===reunion.causeEventId && e.text===reunion.text);
      recordReunion(state.player,WORLD,action.id!,reunion,batch.ids[index]!);
    }
    // 仅托管普通动作传入同步回调。与这次消耗、移动、回执共用事务。
    if (result.ok && state.acted) onActed?.(state.player);
    if (result.ok && state.acted && ['cultivate','meditate','rest'].includes(action.type)) {
      deliverLetter(state.player,WORLD);
    }
    if(result.ok&&commitPgxObservation(currentTransactionContext(),playerBefore,state.player,WORLD,action,batch.authoritative,batch.ids,state.now??Date.now()))savePlayer(state.player);
    if(materializePledgeArrival(WORLD,state.player,batch.authoritative,batch.ids))savePlayer(state.player);
    const clinicHost=clinicAtomicHost(batch,state.player);
    commitTournament(state,batch.authoritative,batch.ids);
    commitClinic(state,clinicHost,result.events);
    syncCausalSources(WORLD);
    commitCausalAction(state,clinicHost,loadPlayerById);
    maintainCausal(WORLD,clinicHost,loadPlayerById);
    expireClinics(WORLD,clinicHost);
    commitSchool(state,couplingBefore,action,batch.authoritative,batch.ids);
    commitMentorTask(state,playerBefore,action,batch);
    materializeSectDeeds(WORLD, state.player, action, batch.authoritative, batch.ids);   /* 勤务 + ★ 压封印出力前三（C2-48a 统一提交入口） */
    if(materializeStoryCloseout(WORLD,state.player,action,batch.authoritative,batch.ids))savePlayer(state.player);
    if(materializeCouplingReceipts(WORLD,state.player,action,batch.authoritative,batch.ids))savePlayer(state.player);
    if(materializeCaravanAid(WORLD,state.player,action,batch.authoritative,batch.ids))savePlayer(state.player);
    if(result.ok&&settleChapterReputation(state,couplingBefore,action,batch.authoritative,batch.ids,e=>clinicHost.append(e)))savePlayer(state.player);
    if(result.ok&&settleChapterReturns(state,couplingBefore,action,batch.authoritative,batch.ids,e=>clinicHost.append(e)))savePlayer(state.player);
    if(materializeChapterClues(WORLD,state.player,action,batch.authoritative,batch.ids))savePlayer(state.player);
    if(linkPeerOpeningEvents(WORLD,state.player,batch.authoritative,batch.ids))savePlayer(state.player);
    // Link private preparation records to committed rule events, atomically with the original mutation.
    let linkedRealmRecord = false;
    result.events.forEach((event, index) => {
      if (event.actor !== state.player.id || !event.realmRecord || !batch.ids[index]) return;
      const records = state.player.flags.chapter2?.records, tag = event.realmRecord, eventId = batch.ids[index]!;
      const note = tag.noteId && records?.notes.find(n => n.noteId === tag.noteId);
      if (note) {
        for (const fact of records!.facts) if (note.factIds.includes(fact.factId) && fact.eventId === note.eventId) fact.eventId = String(eventId);
        note.eventId = String(eventId); linkedRealmRecord = true;
      }
      const experience = tag.experienceId && records?.experiences.find(x => x.instanceId === tag.experienceId);
      if (experience) { experience.eventId = String(eventId); linkedRealmRecord = true; }
      const receipt = state.player.flags.chapter2?.breakthrough?.receipt;
      if (receipt && receipt.seq === tag.attemptSeq) { receipt.eventId = eventId; linkedRealmRecord = true; }
    });
    if (linkedRealmRecord) savePlayer(state.player);
    const stageAfter = playerStageName(state.player);
    if (result.ok && stageAfter !== stageBefore) {
      const btFactId = batch.ids.find(id => typeof id === 'number' && id > 0) ?? 0;
      const btGrant = grantBreakthroughTraitInTx(WORLD, state.player, stageAfter, btFactId);
      if (btGrant.granted && btGrant.traitId) {
        btEnrichQueue.push({ playerId: state.player.id, traitId: btGrant.traitId, themeHint: btGrant.draft?.themeHint ?? stageAfter });
      }
    }
    for (const e of result.events) {
      if (e.t === 'chat' && e.loc && e.speaker) {
        appendChat(
          e.speaker, p.id, e.loc, e.text,
          /* P2：交谈对象由 say 解析后随事件带出（targetName 已是显示名） */
          e.targetId
            ? { type: e.targetType ?? 'player', id: e.targetId, name: e.targetName ?? '' }
            : undefined
        );
      }
    }

    /*
     * ★ T-057：Simulation Boundary 只消费 worldTick 已置的信号。
     * 生产 performAction 注入 now，只跑玩家上下文，故这里为空操作；
     * 保留信号守卫，不按动作类型推断是否发生了世界演化。
     */
    settleSimulationBoundaryAfterEvolution();

    /*
     * 世界落库（RB-03）：时辰/NPC 位置/耐心/传闻/足迹都在里面。
     *
     * ★ PERF-P1：这里从**全量** `saveWorld` 改成**增量** `saveWorldDelta`
     * —— 只写这一轮真的改过的 NPC 与世界记录。0 成本的 `look` / `say` / `buy`
     * 若没改任何世界状态，这一次调用**连一条 SQL 都不会发**（`skippedSaveCount`）。
     * ⚠️ 事务边界一个字都没变：它仍在 `commitAtomically` 的回调里，
     * 与玩家行 / 事件 / 世界状态**同成同败**。
     */
    saveWorldDelta(WORLD);
  }, freshSettlement);
  } catch (error) {
    // The caller may retry with this object: restore it together with the transaction.
    for (const key of Object.keys(p)) delete (p as unknown as Record<string, unknown>)[key];
    Object.assign(p, playerBefore);
    syncEscortTravelers(WORLD,loadEscortTravelers());
    if(newPledge && error instanceof Error && /^(pledge_|bad_pledge_request$)/.test(error.message))return {ok:false,error:error.message,
      events:[{t:'sys',text:'这次同行未能确认，请查看当前提议后重试。',loc:p.loc,actor:p.id,audience:'self'}],
      eventIds:[],presentation:[],snapshot:buildSnapshot(loadPlayerById(p.id)??p)};
    const causalRejection=action.type==='causal'?causalRejectionText(error):undefined;
    if(causalRejection)return {ok:false,error:error instanceof Error?error.message:'causal_rejected',events:[{t:'sys',text:causalRejection,audience:'self',actor:p.id,loc:p.loc}],eventIds:[],presentation:[],snapshot:buildSnapshot(p)};
    throw error;
  }
  /* COMMIT 已成功：此后才允许派发异步润色，回滚批次不会进入这里。 */
  if (result.ok && state.acted) {
    runLivingNpcPlayerActionHooks({ world: WORLD, player: state.player, action, events: result.events });
    saveWorldDelta(WORLD);
  }
  if (result.ok && locBefore !== state.player.loc) {
    clearPlayerDialogueHistory(state.player.id);
    clearLimubaiPrior(WORLD, state.player.id);
  }
  let dialogueUpdates: ReadonlyMap<number, (text: string) => void> | undefined;
  if (result.ok && action.type === 'talk' && action.id) {
    try {
      const session = socialSessionOf(WORLD, state.player.id, action.id);
      const core = session ? null : coreSessionOf(WORLD, state.player.id, action.id);
      syncDialogueSession(dialogueHistoryKey(state.player.id, action.id),
        {loc:state.player.loc, tick:WORLD.tick, session:session && !session.ended ? session.startedAt : core?.startedAt ?? -1});
      // Async runners record their player turn after taking the history snapshot.
      // Direct rule answers need the same bounded input history, once after commit.
      if (action.text?.trim() && !batch.authoritative.some(e => e.freeDialogue || e.ambientChat)
          && batch.authoritative.some(e => e.t === 'say' && e.npcId === action.id && !!e.speaker)) {
        recordTurn(dialogueHistoryKey(state.player.id, action.id), 'player', action.text);
      }
      dialogueUpdates = rememberCommittedDialogue(batch.authoritative, { playerId: state.player.id, loc: state.player.loc, talkNpcId: action.id }, batch.ids);
    }
    catch { domainLog('DIALOGUE_CONTEXT_FAILED', { actor: state.player.id, npc: action.id }); }
  }
  if(result.ok)for(const event of result.events){
    if(event.t==='say'&&event.speaker&&!event.presentation&&event.npcId&&
      (event.actor===state.player.id&&event.audience==='self'||action.type==='talk'&&action.id===event.npcId&&event.audience==='scene'&&event.loc===state.player.loc))
      rememberNpcLifeDelivery(WORLD,state.player,event.npcId,event.text,state.now,action.id===event.npcId?lifeDeliveryProof:undefined);
  }
  /* ★ PERF-P1：清账也只在 COMMIT 之后（失败时上面已抛，到不了这里）。 */
  if(newPledge || freshSettlement){for(const key of Object.keys(p))delete (p as unknown as Record<string,unknown>)[key];Object.assign(p,state.player);}
  clearPersistenceTracking(WORLD);
  for (const pending of btEnrichQueue) {
    void enrichTraitWithAi(pending.playerId, pending.traitId, pending.themeHint);
  }
  polishCommitted(batch, dialogueUpdates);
  /*
   * ★ T-062：认知**带外**投递（fire-and-forget）。
   *
   * ⚠️ 位置就是 TASKS 里写的那一句「挂点只在 runtime（evolveWorldOnce / runAction 之后投递）」：
   * 它在**动作已经落库、响应即将返回**之后才发生，**不在** `performAction` 的同步路径里，
   * 也**不**参与本次响应 —— 玩家拿到的响应时间与 AI 快慢**完全无关**。
   */
  dispatchCognition(batch);
  /*
   * ★ T-081：**自由对话的带外投递**（也算在这一处：动作已落库、响应即将返回之后）。
   * 玩家在这一次响应里看到的是**占位白描**；真正的回答在随后的轮询里补进展示流。
   */
  dispatchSchoolGuidance(state);
  dispatchDialogue(result.events, state.player);
  /*
   * ★ T-087：**Ambient Chat 的带外投递** —— 与上一条并列的**第二处**、同一个位置
   * （动作已落库、响应即将返回之后）。玩家在响应里看到的是**占位白描**，
   * 真正的回答（以及第 3 轮的规则收尾白描）在随后的轮询里补进展示流。
   */
  dispatchAmbient(result.events, state.player);
  /* ★ T-191：机缘自述的带外投递（同一位置、同三条纪律；幂等键是这桩机缘） */
  dispatchFortuneTale(result.events, state.player);
  /* ★ C2-11d / D-310：资料 / 经历改写的带外投递（同一位置、同三条纪律；幂等键 = 玩家 × rule-owned 实例 × anchor） */
  try {
    realmAi.dispatch(state.player, result.events);
  } catch (err) {
    domainLog('REALM_AI_RESULT', { actor: state.player.id, ok: false, why: err instanceof Error ? err.message : 'dispatch_threw' });
  }
  /*
   * ★ **SOC / T-157：社会场景对白的带外投递**（与上面两条并列的**第三处**投递）。
   *
   * 三条纪律逐字相同（不 await · 排在事务之外 · 异常不外溢）；差别只有一处：
   * 它的幂等键是**场景**（不是玩家×NPC）—— 同一场戏至多生成一次，第二个读者回放缓存。
   */
  if (sceneSight.hit) {
    try {
      socialScene.dispatch(WORLD, state.player, sceneSight.hit);
    } catch (err) {
      domainLog('SOCIAL_SCENE_RESULT', {
        scene: sceneSight.hit.scene.id, ok: false,
        reason: err instanceof Error ? err.message : 'dispatch_threw'
      });
    }
  }
  /*
   * ★ **M7-07：AI 支线的带外投递**（第四条、也是唯一一条"产出会写玩家状态"的链路）。
   *
   * 三条讲究：
   *  ① **在事务之后**：异步回包本就落在事务外，这里只是"起点"——它**不写任何状态**，
   *     只把一条过了三道收窄的提案放进有界队列；
   *  ② **只在 `talk` 且发布者够格时**发起：与 T-080 的"委托是从人嘴里出来的"同一条口径，
   *     也让"路过的玩家"不会白白消耗一次调用；
   *  ③ 它**不 await**（fire-and-forget）—— 玩家的这次交谈立刻返回，AI 慢或挂都不影响他。
   */
  /* ★ T-122：他今天（12 刻内）已经托过你一件事 ⇒ 不再请 AI 写新的（省一次调用，也不让聊天被委托占满） */
  /* ★ T-128：生人不托 —— 还不熟（没到「面熟」）或他提防你 ⇒ 也不请 AI 写委托（与规则委托同一判据） */
  /* ★ T-130：门槛提高到"熟悉度 ≥ 3"，且**今天他想不想开口**也要掷一次（按世界日、确定性）——
     概率低不等于必然：够格也可能今天不开口；连点交谈刷不出来（种子含 world.day）。 */
  /* ★ T-148：**掷点与"免掷"分开求值** —— 免掷只补"本会被挡下"的那一次。
     用 `||` 的短路来隐式表达太脆；两个值都算出来之后，"这次是掷过的还是免掷的"在测试里看得见，
     而且**只有真的靠免掷放行时才记账**（掷点本来就过的那些**不占额度**）。 */


  if (!chapterScene && aiDraft.deferred && sideQuestOn && action.type === 'talk' && action.id && sideQuestCovers(WORLD, action.id)
    && !aiSideQuestCooling(WORLD, state.player, action.id) && issuerWillEntrust(WORLD, state.player, action.id)
    /* ★ T-149：**他手上真的有事**才托得动人（机会队列里有一条指向他 / 落在他这儿，且未失效）——
       用户口径「NPC 没有当前需求 ⇒ 不产生任务」。判据见 `sidequest-context.issuerHasMatter`。 */
    && issuerHasMatter(WORLD, action.id)
    && (entrustRolled || entrustByVolunteer)) {
    /* ★ T-148：额度只在**真的靠它放行**时扣（掷点过了的那一次不算） */

    const issuerId = action.id;
    const dispatched = sidequest.dispatch(WORLD, state.player, {
      playerId: state.player.id,
      playerName: state.player.name,
      npcId: issuerId,
      npcName: sideQuestIssuerName(WORLD, issuerId),
      loc: state.player.loc,
      /* 规则层给的"他想要你去办的那件事"—— AI 只把它**写成话**，而且只能在这几类里写 */
      rulePremise: '托人跑一趟：探看 / 寻人 / 猎获 / 取物，四类里挑一类',
      /* ★ T-144：把**玩家这一轮的原话**带上去 —— 它对端据此判断"这是不是一次可形成委托的自然机会"。
         按钮交谈（无自由输入）⇒ 空串 ⇒ 载荷与 T-144 之前逐字节相同（那条既有路径行为不变）。 */
      playerText: action.text ?? '',
      tick: WORLD.tick
    });
    if (dispatched && entrustByVolunteer) markVolunteerEntrustUsed(WORLD, state.player, action.id);
  }

  /* ---- P4 领域日志：玩家侧动作（只记既定清单，不记敏感值） ---- */
  if (action.type === 'move' || action.type === 'travel') {
    domainLog('PLAYER_MOVE', { actor: p.id, from: locBefore, to: p.loc });
  } else if (action.type === 'talk' && action.id) {
    domainLog('PLAYER_TALK', {
      actor: p.id, npc: action.id, loc: p.loc,
      ...(action.text ? { freeText: true, textLen: action.text.length } : {})
    });
    /* NPC_DIALOGUE 与 PLAYER_TALK 同批：证明 Response Provider 真的给了话 */
    const said = result.events.find((e) => e.t === 'say' && e.npcId === action.id);
    if (said) domainLog('NPC_DIALOGUE', { npc: action.id, actor: p.id });
  } else if (action.type === 'say') {
    const chat = result.events.find((e) => e.t === 'chat');
    domainLog('CHAT_SENT', {
      actor: p.id, loc: p.loc,
      ...(chat?.targetId ? { target: chat.targetId, targetType: chat.targetType } : {})
    });
  }
  logNpcMoves(npcBefore, 'action:' + action.type);
  flushEndedSessions();   /* ★ T-233：收尾 / 预算到顶 / 淘汰 / 动作推进时钟造成的闲置 —— 当场报出 */

  /*
   * ★ **S2-2 修复：动作响应不是"把这一批原样交给玩家"。**
   *
   * 一次耗时动作会顺带跑世界演化，于是本批里可能夹着**别的地点**产生的 scene 事件
   * （典型：远方 NPC 的本职白描）。此前 `out.events = batch.authoritative` 把这些一并交出去，
   * 玩家人在河湾村，日志里却出现"王掌柜在酒肆打算盘" —— 与 `/api/events` 的可见性契约不一致。
   *
   * 修法是**复用**轮询路径那条唯一规则（`event-repo.VISIBILITY_WHERE`，经
   * `visibleEventIdsAmong` 暴露），**不在这里另写一套 if**：两条读路径必须对同一条事件
   * 给出同一个答案，否则"消息是轮询来的还是动作带回的"就会决定玩家看到什么。
   *
   * `events` 与 `eventIds` **同序同长地一起过滤**（前端按位置配对这两者，
   * 见 `web/src/stores/game.ts` 的 `pushEvents(events, ids)`）。
   *
   * ⚠️ 被过滤掉的只是**这次响应里给谁看什么**；事件本身照旧已落库、照旧参与
   * 传闻 / 关系 / 感知 / 升格等一切权威派生（本行之前就已经完成）。
   */
  const visibleIds = visibleEventIdsAmong(batch.ids, {
    loc: state.player.loc, actor: state.player.id
  });
  const outEvents: GameEvent[] = [];
  const outIds: number[] = [];
  for (let i = 0; i < batch.authoritative.length; i++) {
    const id = batch.ids[i]!;              /* 与 authoritative 同序同长（appendEventsWithIds 的契约） */
    if (!visibleIds.has(id)) continue;
    outEvents.push(batch.authoritative[i]!);
    outIds.push(id);
  }

  /* ★ T-198：送到他眼前的那一刻，把不认识的人换成称呼（库里原文不动） */
  const pairs = unknownNamePairs(WORLD, state.player);
  const out: ActionOutcome = {
    ok: result.ok,
    /* ★ T-202：每条事件带上发生时的世界刻（与落库的 tick 同值）—— 前端见闻按它标时辰、排先后，不再拿手上的旧快照去猜 */
    events: outEvents.map((e) => ({ ...maskForViewer(e, pairs), tick: WORLD.tick })),
    eventIds: outIds,
    presentation: batch.presentation.map((e) => maskForViewer(e, pairs)),
    snapshot: buildSnapshot(state.player)
  };
  if (result.error !== undefined) out.error = result.error;
  return out;
}

/** 首分钟体验：生成开场事件并落库 */
export function openingFor(p: Player): GameEvent[] {
  const st: GameState = { player: p, world: WORLD };
  const events = openingEvents(st);
  const batch = persistBatch(events);
  polishCommitted(batch);
  return events;
}

/**
 * 上线 / 下线。
 * 注意：这不是玩家 Action（玩家没有"登录"这个意图），所以不走 performAction，
 * 而是作为**系统事件**直接由运行时产生 —— 与 PRD §16 的
 * PLAYER_JOINED / PLAYER_LEFT 对应。
 *
 * ⚠️⚠️ **刻意返回 `void`（T-033）**：这两句是 scene，但读者是**同地点的其他人**
 * （audience 契约里"别人进出"那一档）—— 当事人自己收到的只是"你走了进来。"这种复述，
 * 而且它会在两条读路径上漏回来（增量拉取、刷新回放）。
 * 返回类型设成 `void` 而不是"注释里提醒别用"，是为了让"把自己的上下线回给自己"
 * **在类型上写不出来**（与"不 import ai.ts 让铁律 8 结构性成立"同一条思路）。
 *
 * 读侧的两道闸在 `db/repositories/event-repo.ts`（`eventsSince` / `eventsOfPlayer`），
 * 判据 `kind IN ('join','leave') AND actor = 我` —— 只挡自己的，别人的进出照旧看得见。
 */
export function presence(p: Player, online: boolean): void {
  if (online) { markSeen(p); return; }
  const ev: GameEvent = {
    t: online ? 'join' : 'leave',
    text: p.name + (online ? '走了进来。' : '离开了。'),
    loc: p.loc,
    actor: p.id
  };
  const batch = commitAtomically(snapshotWorld(), () => {
    setOnline(p.id, false);
    const r = persistBatch([ev]);
    saveWorldDelta(WORLD);
    return r;
  });
  p.online = false;
  clearPersistenceTracking(WORLD);      /* ★ PERF-P1：COMMIT 之后才清账 */
  /*
   * ★ M8-01：下线 ⇒ 丢掉他**进行中**的社交会话（"长期离线不能永远挂着活动会话"）。
   * 世界空闲冻结时 tick 不走，按刻的 TTL 就不会到期 —— 所以必须在这里显式清。
   * 已结束（冷却中）的会话留着：下线再上线不该让不耐烦的人回心转意。
   */
  dropActiveSocialSessions(WORLD, p.id);
  parkPlayerDialogueHistory(p.id, p.loc);
  clearLimubaiPrior(WORLD, p.id);
  flushEndedSessions();   /* ★ T-233：下线 ⇒ 'logout'（冻结时世界钟不走，只能在这里报） */
  polishCommitted(batch);
  /*
   * ★ World Idle Freeze：**「最后一个人离开了」的即时信号**（与 `markSeen` 的
   * `noteActivity()` 完全对称）。
   *
   * 位置同样在事务提交之后 —— 此刻库里这位玩家的 `online` 已经是 0，
   * 若他是最后一位，判定会**立刻**进入 `idle_grace` 并打出 `[world-idle] grace started`，
   * 而不是"等判决节拍"（前端在 `beforeunload` / `pagehide` 上发的正是这个请求）。
   * 还有人围观时它是零日志、零状态变化的 no-op。
   */
  WORLD_IDLE.evaluate();
}

/**
 * ★ T-106：**无操作自动下线** —— 走 `presence(p, false)` 同一条下线路径（落"离开了"事件、清社交会话、
 * 通知 Idle Freeze），再留一行 `PLAYER_IDLE_KICK`。判据（到没到点）在 `game/idle-kick.ts`，调用点在路由层。
 *
 * 已经不在线（另一个标签页先踢过 / 页面卸载发过下线）⇒ 什么都不做、返回 false ——
 * 否则一个没关的旧标签页每 3 秒就会再写一条"某某离开了"。
 */
export function kickIdlePlayer(p: Player, idleMs: number): boolean {
  if (!isPlayerOnline(p.id)) return false;
  presence(p, false);
  domainLog('PLAYER_IDLE_KICK', { actor: p.id, idleMin: Math.floor(idleMs / 60000) });
  return true;
}

/**
 * 「活跃即在线」的心跳入口（审计 P1-01 修复）。
 *
 * 轮询（GET /world）与普通行动（POST /action）都调它。做两件事：
 *   ① `touchSeen`：刷新 last_seen **并把 online 置回 1**（见 player-repo）；
 *   ② 万一这个人此前被置成了离线（页面卸载发过 `presence(false)`，或服务重启时
 *      被 `markAllOffline()` 清过），补一条 **scene 的 join 事件**。
 *
 * 为什么第 ② 步不能省（审计明确要求）：只改数据库字段的话，同地点的其他玩家
 * 读快照时确实会重新看到他，但**事件流里没有任何痕迹** —— 别人的日志会显得
 * "他一直在"。补上 join 之后，恢复上线与首次进场走的是同一条可见路径。
 *
 * ## 关于「服务重启导致全员离线」
 *
 * 刻意**不做**“重启后首次心跳不广播”的特殊抑制：上面的 join 事件本身就是正确行为
 * （重启后世界确实不知道谁还在，玩家第一次活动就是"回来了"），而这条路径
 * **不是**批量刷屏 —— 每个玩家只在**自己**被置离线后的**下一次**活跃时各广播一条，
 * 且 `touchSeen` 已把 online 置 1，后续心跳不会再进这个分支。
 * 若在此加一次性抑制，就要引入"重启后首帧"这种跨请求的隐式状态，反而更难解释。
 */
export function markSeen(p: Player, saveAs?: 'new' | 'reroll'): Array<GameEvent & { id: number }> {
  /* 新建/重掷也复用同一事务。先读取旧的有效在线状态，再保存角色/刷新心跳，
     避免 upsert 的 last_seen 或默认 online=true 提前消耗恢复状态。 */
  const wasOffline = !isPlayerOnline(p.id);

  /*
   * ★★ **PERF-P2 / P2-3-safe：心跳快路径 —— 先证明"这一轮不可能改 WORLD"，再跳过快照。**
   *
   * ## 为什么它值得（实测归因）
   *
   * `snapshotWorld()` 是**对整个世界的一次深拷贝**：500 NPC × 24 条知识时
   * world JSON ≈ 2.8 MB ⇒ **~104 ms/次**。而 `/action` 与 `/chat` 每条请求都要
   * `markSeen()` + `runAction()` 各来一次 —— 也就是**每条请求 208 ms 的固定成本**，
   * 且其中 `markSeen` 这一次在**绝大多数请求上是纯浪费**（玩家本来就在线）。
   *
   * ## 判据（三条**同时**成立 ⇒ 本轮对 WORLD 零 mutation）
   *
   * | # | 条件 | 为什么它排除了什么 |
   * |---|---|---|
   * | ① | `saveAs === undefined` | 否则会产出开场事件、且要 `saveWorldDelta` |
   * | ② | `!wasOffline` | 否则会补一条 join 事件（`events` 非空 ⇒ 落库 + 落世界） |
   * | ③ | `planPromotions(WORLD, {}).length === 0` | 空批 `persistBatch` 里**唯一**的世界变更源就是那次 `promoteEligible`；计划为空 ⇒ 它必然一个字节都不动 |
   *
   * ⇒ 这一轮**只有 players 表的 `touchSeen` 会写**（那不是 WORLD，且行为一字未改）。
   * 于是"回滚保证"不需要被放松：**这条路径本来就没有东西需要回滚**。
   *
   * ## 三条不许越过的纪律
   *
   * 1. **不靠"最终结果通常相同"**：判据是"**逻辑上不可能** mutation"，不是"失败了也无所谓"。
   *    只要计划非空（③ 不成立），就**照旧**走 `snapshotWorld()` + 原子回滚那条路 —— 一条不缺。
   * 2. **不靠异常兜底**：这里没有 try/catch；失败时 `WORLD` 一个字节都没动过，
   *    而不是"出事后假装没事"（定向用例断言的是**对象身份都没换**，见 tests/perf-markseen.test.ts）。
   * 3. **判定不许复写**：③ 调的是 `planPromotions` —— 与 `promoteEligible` 应用阶段**同一套判定**。
   *    在 `markSeen` 里自己写一遍 eligibility 就会长出第二套 promotion engine，
   *    而它一旦漂移，判据③ 会变成假话（详见 `npc-promotion.ts` 的 `planPromotions` 文件头）。
   *
   * ⚠️ 代价：心跳路径会把那次评估**跑两遍**（这里一次、`persistBatch` 空批分支又一次），
   * 500 NPC 上 ≈ 1.2 ms —— 换掉的是 104 ms 的深拷贝。
   */
  const heartbeatPlan = saveAs === undefined && !wasOffline ? planPromotions(WORLD, {}) : null;
  /*
   * ★ **T-129：空批 `persistBatch` 现在有「两个」世界变更源 —— 判据必须同时看两个计划。**
   *
   * 原先的推理是"空批里唯一的 mutation 源是 `promoteEligible`"，加了分层晋升之后
   * 那句话不再成立。若只判 `promoteEligible`，会出现"计划为空、但 `promoteTierEligible`
   * 改了世界"⇒ 心跳快路径跳过了快照 ⇒ **回滚语义静默失效**（正是 P2-3 明令禁止的坏法）。
   *
   * ⚠️ 判定同样**不许复写**：这里调的是 `planTierPromotions` —— 与 `promoteTierEligible`
   * 应用阶段**同一套判定**（与 `planPromotions` 是同一条纪律）。
   */
  const heartbeatTierPlan = heartbeatPlan !== null && heartbeatPlan.length === 0 && tierPromotionOn
    ? planTierPromotions(WORLD)
    : null;
  const heartbeatNoMutation = heartbeatPlan !== null && heartbeatPlan.length === 0
    && (heartbeatTierPlan === null || heartbeatTierPlan.length === 0);

  /* ★ T-182：回来的人 ⇒ 在 touchSeen 刷新之前，先读他上一次离开的真实时刻（新建角色没有「上一次」） */
  const lastSeen = wasOffline && saveAs !== 'new' ? lastSeenAt(p.id) : null;
  const before = heartbeatNoMutation ? WORLD : snapshotWorld();
  const batch = commitAtomically(before, () => {
    // 旧档在本人恢复会话时一次补齐；通用 Repository 保持原档逐字节往返。
    const identityChanged = ensurePlayerDemographics(p);
    const ageChanged = !p.flags.ageRecord && !!ensurePlayerAgeRecord(p, WORLD.day);
    if (saveAs || identityChanged || ageChanged) savePlayer({ ...p, online: !wasOffline });
    touchSeen(p.id);
    const opening = saveAs === 'new' ? openingEvents({ player: p, world: WORLD }) : [];
    /* ★ T-181：有人回来 ⇒ 补结空服期间的近况（最多 3 天）；排在开场之后，开场事件的 id 偏移不变 */
    const life = wasOffline ? settleLifeNow() : [];
    const events: GameEvent[] = wasOffline
      ? [{ t: 'join', text: p.name + '走了进来。', loc: p.loc, actor: p.id }, ...opening, ...life]
      : opening;
    const persisted = persistBatch(events);
    /*
     * ★ PERF-P1：这条路径**可能不落世界**（在线玩家的普通心跳：没有新事件、也不是建号）。
     * 此时绝不 flush —— 用户 §二十一 明令 `/world` 轮询不得触发 dirty flush。
     * 但账本也**不清**：这一轮里 `persistBatch` 仍可能因升格而改了世界，
     * 那笔账留给下一次真正的落盘（`clearPersistenceTracking` 只在 saved 时调）。
     */
    const saved = events.length > 0 || !!saveAs;
    if (saved) saveWorldDelta(WORLD);
    /* ⚠️ 这里必须把 **persisted** 一起带出来：`events` 是完整批（含展示），
       而 `ids` / `presentationTargets` 分属两条流，出了作用域就配不上对了。 */
    return { events, ids: persisted.ids, opening, persisted, saved };
  });
  p.online = true;
  resumePlayerDialogueHistory(p.id, p.loc, WORLD.tick);
  // Active party rounds have real-time presence/deadlines. Reconnect cannot wait for the
  // 150-second world tick while every command is disabled by the paused projection.
  // Keep the ordinary no-party heartbeat fast path; instance maintenance uses its own
  // original commitAtomically boundary after the heartbeat has committed.
  if(partySessionsDue())syncPartyState();
  /* ★ PERF-P1：只有真的落过盘才清账（否则会把"还没写库的变化"静默抹掉） */
  if (batch.saved) clearPersistenceTracking(WORLD);
  polishCommitted(batch.persisted);
  // Only a newly committed world_daily event can pass the LW filter; heartbeats are no-ops.
  try { livingWorld.dispatch(batch.persisted.authoritative, batch.persisted.ids); }
  catch { domainLog('LIVING_WORLD_FAILED', { reason: 'persistence_failed' }); }
  /* ★ T-182：提交之后拼「你不在时」—— 这样刚补结的近况（本批）也在里头；离开不够久 ⇒ 不拼 */
  if (lastSeen !== null) noteAway(p.id, lastSeen);
  /*
   * ★ **World Idle Freeze：「有人在活跃」的唯一信号点。**
   *
   * 三条讲究：
   *  ① 位置在**事务提交之后** —— 此刻 `touchSeen` 已把这位玩家写成 `online=1` 且
   *     `last_seen=now`，于是控制器读到的在线人数**已经包含他**，恢复是真的；
   *  ② 它只做"读一次在线人数 + 维护三态"，**不写世界、不落库、不产事件** ——
   *     于是 PERF-P2 那条"心跳快路径对 WORLD 零 mutation"一个字都不受影响；
   *  ③ 有它在，"第一个玩家重新上线 ⇒ 立即恢复"不必等判决节拍（默认最多 1 秒，
   *     但"立即"就该是立即）。已经恢复/本来就在跑时它是**零日志、零状态变化**的 no-op。
   */
  WORLD_IDLE.noteActivity();
  /*
   * ★ **返回带真实 id 的开场事件**（T-084）。`join` 只供其他人读取，因此不在这里返回。
   *
   * 为什么必须带 id（真人试玩实测的坏法）：前端 `pushEvents` **按 `id` 去重**；
   * guest 响应若只给不带 id 的裸事件，紧接着的 `scope=self` 权威回放会把同一批开场
   * 事件**再渲染一遍** —— 玩家看到"开场叙述出现两遍"。
   * 那不是事件落了两遍（库里只有一份），而是**前端重复渲染**：修法是让客户端
   * 拿得到去重键（本行），而不是去动库。
   */
  const offset = wasOffline ? 1 : 0;
  // Online polls have no arrival lines; avoid walking all NPC identities for an empty result.
  if (!batch.opening.length) return [];
  const pairs = unknownNamePairs(WORLD, p);                        /* ★ T-198 */
  return batch.opening.map((e, i) => maskForViewer({ ...e, id: batch.ids[i + offset] ?? 0, tick: WORLD.tick }, pairs));   /* ★ T-202：带上世界刻 */
}

const schoolGuidancePending=new Set<string>();
function dispatchSchoolGuidance(state:GameState):void {
 const req=state.schoolGuidance;if(!req||!isAiEnabled()||schoolGuidancePending.has(state.player.id))return;
 const actor=state.player.id;schoolGuidancePending.add(actor);
 void generateMentorGuidance(req.guidance,actor,req.loc,req.question).then(reply=>{
  if(reply.mode!=='model')return;const fresh=loadPlayerById(actor);if(!fresh||fresh.loc!==req.loc)return;
  const ctx=schoolContext(fresh,WORLD),contract=ctx?.mentor.contract,l=ctx?.lessons.find(l=>l.id===req.lessonId);
  if(!ctx||!contract||contract.endedTick!==undefined||contract.id!==req.contractId||contract.profileRef!==req.profileRef||!l||
   new SchoolSupportRepository().selected(actor,contract.sectId)!==l.id)return;
  const current=buildMentorGuidance(fresh,ctx.c,ctx.k,l,aidContext({player:fresh,world:WORLD,schoolContext:ctx},l));
  if(!current.advice.some(a=>a.id===reply.adviceId))return;
  submitAuthoritativeEvent({t:'say',text:reply.text,loc:req.loc,speaker:req.guidance.mentorName,actor,npcId:req.guidance.mentorId,audience:'self',dialogueFinal:true});
 }).catch(error=>console.warn('[school guidance] fallback:',error instanceof Error?error.message:'failed')).finally(()=>schoolGuidancePending.delete(actor));
}
import { recordTalkDelivery } from './talk-delivery.ts';
