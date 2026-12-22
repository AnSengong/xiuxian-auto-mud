import { LEGACY_STORY_TEXT_ENABLED as storyEnabled } from '../shared/config.ts';
import {pgxPublicVisitAllowed} from './post-golden-disclosure.ts';
import {pgxExplorationScope} from './post-golden-exploration.ts';
import {resolvePgxAccess as explorationAccess} from './sect-permissions.ts';
import {meetsStageRequirement as explorationStage} from './cultivation/stage-access.ts';
import {pgxExtensionAction} from './post-golden-extension-action.ts';
import {chapter5TrialPending} from './chapter5-state.ts';
import {pgxIdentityAction} from './actions/sect-affiliation.ts';
import {chapter4DiplomacySearchPending} from './chapter4-diplomacy.ts';
import {chapter4SupplyPending} from './chapter4-challenge.ts';
import { WORLD_INCIDENT_CLAIM, parseIncidentClaim } from './actions/world-incident.ts';
import {chapter4ChallengeQuick} from './chapter4-challenge.ts';
import { chapter4SearchPending, chapter4StageRefusal } from './chapter4-investigation.ts';
import { deityActionRefusal, deityStageRefusal } from './deity-access.ts';
import { nascentActionRefusal, nascentStageRefusal } from './nascent-access.ts';
import './actions/alchemy.ts';
import { auctionBidOpenPlan, auctionBidPlacePlan, auctionBuyPlan, auctionCancelPlan, auctionListPlan } from './actions/auction.ts';
import { FAIR_ACTIONS,isFairAction,parseFairPlan } from './auction/fair.ts';
import {planPrivateWorldControl, type PrivateWorldControlKind} from './private-world-instances.ts';
import { parseCreationSave, planCreationSave } from './private-creations.ts';
/**
 * Action Gateway —— 全部玩家意图的唯一入口。
 *
 * 铁律：
 *  1. 客户端不得直接改状态，只能提交 Action。
 *  2. Action 是「试图做什么」，Event 是「实际发生了什么」，二者严格分离：
 *     本模块返回 events，由上层决定如何持久化与下发。
 *  3. 本模块**无 IO**：不碰数据库、不发网络请求，因此可以完整单测。
 *
 * T-014 起本文件只剩「分发」这一件事：
 *   各动作实现搬到 ./actions/<name>.ts，通过下方的副作用导入自注册到
 *   action-kernel 的动作表。**新增动作不需要改本文件的任何逻辑** ——
 *   这正是让 T-015~T-018 能并行施工的前提。
 *
 * 本文件承载的、与动作无关的三条 Gateway 语义（改这里要格外小心）：
 *   ① invalid_state / dead 的前置拦截
 *   ② 动作结束后的死亡收尾
 *   ③ 事件可见范围兜底（组 A）
 */
import type { Action, ActionResult, GameState, GameEvent } from './types.ts';
import { ACTION_TYPES } from './types.ts';
import { LOCATIONS } from './world-data.ts';
import {authoredNpcDef} from './npc-registry.ts';
import { getActionHandler, onDeath, registeredActions } from './action-kernel.ts';
import { advanceQuests } from './questline.ts';
import { recordBoardKills } from './commission-board.ts';
import { recordCommissionTalk } from './quest-progress.ts';
import { collapseChapterScene } from './chapter-story.ts';
import { tickWorldVars } from './world-vars.ts';
import { PLAYER_DEED_ACTIONS, PLAYER_DEED_KINDS } from './data/knowledge-sources.ts';
import { c2ProgressSnapshot, observeC2Progress } from './chapter2-observation.ts';
import { observeIntentAction } from './npc-cn-intent/context.ts';

/* ---------------------------------------------------------------------------
 * 副作用导入：每个动作模块在**模块求值时**把自己注册进动作表。
 * 新增一个动作 = 新建 actions/<name>.ts + 在此加一行 ——
 * 都是追加式改动，多人并行时不会互相覆盖。
 *
 * 顺序无关紧要：注册表按 type 取 handler，不依赖注册先后。
 * ------------------------------------------------------------------------- */
import './actions/look.ts';
/* ★ AnSen 2026-10-08：丢弃（扔掉就没了）—— 新增动作只加这一行 + 那个新文件 */
import './actions/drop.ts';
/* ★ C2-52d（AnSen 2026-10-09 批）：护送「真跟随」的起手 —— 同样只加这一行 + 那个新文件 */
import './actions/escort.ts';
import './actions/pledge.ts';
import './actions/move.ts';
import './actions/talk.ts';
import './actions/cultivate.ts';
import './actions/rest.ts';
import './actions/use.ts';
import './actions/breakthrough.ts';
import './cultivation/golden-acquire.ts';
import './cultivation/golden-guardian.ts';
import './spar-action.ts';
import { syncGoldenWeak } from './cultivation/golden-weak.ts';
import './actions/sect-exchange.ts';
/* ★ C2-98：秘境入口守境台兑换（灵石 + 秘境材料） */
import './actions/realm-exchange.ts';
import './actions/sect-economy.ts';
import './actions/deed-name.ts';
import './actions/stone-exchange.ts';
import './actions/sect-settlement.ts';
import './actions/sect-study.ts';
import './actions/enhance.ts';
import './actions/sword-forge.ts';
import './actions/sword-quest.ts';
import './actions/buy.ts';
import './actions/hunt.ts';
import './actions/say.ts';
import './actions/learn.ts';
import './actions/main-art.ts';
import './actions/equip.ts';
import './actions/sell.ts';
import './actions/explore.ts';
import './actions/fight.ts';
/* ★ T-080：接下委托（发布 ≠ 接受 —— 这是"玩家意图"那一半） */
import './actions/quest.ts';
/* ★ T-121：对待选的奇遇拿主意 */
import './actions/encounter.ts';
import './actions/meditate.ts';
import './actions/travel.ts';
import './actions/practice.ts';
import './actions/offer.ts';
import './actions/visitor.ts';
import './actions/battle.ts';
import './actions/school.ts';
import './actions/clinic.ts';
import './actions/causal.ts';
import './actions/tournament.ts';
/* ★ T-188：张贴告示（镇口告示栏 · 闭集模板 + 结构化槽位 · 不收玩家原话） */
import './actions/post-notice.ts';
import './actions/secret-realm.ts';
import './actions/seal.ts';
import './actions/story.ts';
import './actions/board.ts';
import { settlePendingEncounter } from './encounter.ts';
import { autoFinishIfIdle, battleAllows } from './battle/session.ts';
import {pgxNpcVisible} from './post-golden-disclosure.ts';
import {PGX_BOOKS} from './data/post-golden/gear.ts';
import { maybeOfferAfterTalk, dropStaleOffer } from './offer.ts';
import { settleJourney, journeyAllows } from './actions/travel.ts';
import { secretRealmAllows, secretRealmBlockText } from './secret-realm/rules.ts';
import { settleStamina, spendStamina, staminaCostOf, staminaOf, staminaMaxOf, tiredText, journeyViewOf } from './stamina.ts';

/** ACTION_TYPES 的快速判定表：用来区分「还没实现」与「根本不认识」 */
const KNOWN = new Set<string>(ACTION_TYPES as readonly string[]);

/**
 * ★ T-174：提前收口（在路上被拦 / 精力不够）。结算路程时若倒下了照常收尾；audience 缺省补 self
 * （与下面主路径的收口同一条规则）。不跑 handler、不推进主线（路程的每一格已在 `settleJourney` 里推进过）。
 */
function closeEarly(state: GameState, events: GameEvent[]): ActionResult {
  if (state.player.hp <= 0) onDeath(state, events);
  for (const e of events) if (!e.audience) e.audience = 'self';
  return { ok: true, events };
}

import {parsePublish,parseWithdraw,planPublication,type PublicationInput} from './public-creations.ts';
import { parseContributionRequest, WORLD_INCIDENT_CONTRIBUTE } from './actions/world-incident.ts';
import { isPartyAction, partyActionPlan, PARTY_ACTIONS } from './actions/party.ts';
import { isPartyBattleAction, partyBattlePlan, PARTY_BATTLE_ACTIONS } from './actions/party-battle.ts';
/** Diagnostics include both kernel handlers and the Gateway's transaction-planning branches. */
export function registeredGatewayActions():Action['type'][] {
  return [...registeredActions(),'pgx','creation_save','creation_publish','creation_withdraw','private_world_create','private_world_start','private_world_enter','private_world_stop',
    /* AUC-01-B：只产计划、由运行时同事务提交的三类拍卖动作 */
    'auction_list','auction_buy','auction_cancel',
    /* AUC-02-C：竞价开拍/出价（同一套"先计划、后事务"） */
    'auction_bid_open','auction_bid', ...FAIR_ACTIONS, WORLD_INCIDENT_CONTRIBUTE, WORLD_INCIDENT_CLAIM, ...PARTY_ACTIONS, ...PARTY_BATTLE_ACTIONS];
}

export function performAction(state: GameState, action: Action): ActionResult {
  if(action.pgx?.kind==='fortune')return pgxExtensionAction(state,action);
  if(action.type==='pgx')return pgxIdentityAction(state,action);
  if(action.pgx!==undefined)return {ok:false,error:'invalid_request',events:[]};
  const exploration=['explore','search'].includes(action.type)?pgxExplorationScope(state.player.loc):undefined;
  if(exploration&&(!state.pgxContent?.enabled||!state.pgxContent.access||!explorationStage(state.player,exploration.minStage)||(!explorationAccess(state.pgxContent.access,exploration.institutionId,'enter',state.player.loc).allowed&&!pgxPublicVisitAllowed(state.player,state.player.loc))))return {ok:false,error:'pgx_exploration_denied',events:[]};
  if(state.pgxContent?.access&&['learn','fight','hunt'].includes(action.type)){
    try{staminaMaxOf(state.player);}catch{return {ok:false,error:'pgx_unavailable',events:[{t:'sys',text:'当前修为凭据无法核验，未进行结算。',actor:state.player.id,audience:'self'}]};}
  }
  if(state.player&&[action.id,action.targetId].some(id=>typeof id==='string'&&!!authoredNpcDef(id)&&!pgxNpcVisible(state.player,id)))return {ok:false,error:'unavailable',events:[]};
  if(action.type==='sell'&&PGX_BOOKS.some(b=>b.itemKey===action.name))return {ok:false,error:'bound_manual',events:[]};
  if((action.type==='auction_list'||action.type==='auction_bid_open')&&typeof action.text==='string'){
    try{const v=JSON.parse(action.text);if(PGX_BOOKS.some(b=>b.itemKey===v?.itemKey))return {ok:false,error:'bound_manual',events:[]};}catch{/* the closed auction parser reports malformed proofs */}
  }
  if (state.partyContext?.instanceLocked && action.type !== 'look' && !isPartyAction(action.type) && !isPartyBattleAction(action.type)) return { ok:false, events:[], error:'in_party_instance' };
  if(isFairAction(action.type)) {
    if(!state.auctionContext?.enabled||state.auctionContext.ownerId!==state.player.id)return {ok:false,events:[],error:'fair_disabled'};
    const result=parseFairPlan(state.player.id,action.type,action.text);
    return result.ok?{ok:true,events:[],auctionFairPlan:result.plan}:{ok:false,events:[],error:result.error};
  }
  if (action.type === WORLD_INCIDENT_CLAIM) {
    if (!state.player) return {ok:false,events:[],error:'invalid_state'};
    const r=parseIncidentClaim(state.player?.id??'',action.text);
    return r.ok ? {ok:true,events:[],worldIncidentClaimPlan:r.plan} : {ok:false,events:[],error:r.reason};
  }
  if (action.type === WORLD_INCIDENT_CONTRIBUTE) {
    if (!state.player) return {ok:false,events:[],error:'invalid_state'};
    const r = parseContributionRequest(state.player.id,action.text);
    return r.ok ? {ok:true,events:[],worldIncidentPlan:r.plan} : {ok:false,events:[],error:r.reason};
  }
  if (isPartyBattleAction(action.type)) {
    const result = partyBattlePlan(state, action);
    return result.ok ? {ok:true,events:[],partyBattlePlan:result.plan} : {ok:false,events:[],error:result.error};
  }
  if (isPartyAction(action.type)) {
    const result = partyActionPlan(state, action);
    return result.ok ? { ok: true, events: [], partyPlan: result.plan } : { ok: false, events: [], error: result.error };
  }
  const p = state.player;
  if(action.type==='pledge_confirm'||action.type==='pledge_cancel'){
    if(!state.pledgeAction)return {ok:false,error:'pledge_unavailable',events:[]};
    if(state.pledgeReadOnly){
      const events:GameEvent[]=[];
      getActionHandler(action.type)!(state,events,action);
      return {ok:true,events};
    }
  }
  if(action.type.startsWith('private_world_')) {
    const kind=action.type.slice('private_world_'.length) as PrivateWorldControlKind;
    if(!p||!state.privateWorldContext||state.privateWorldContext.trustedOwnerId!==p.id)return {ok:false,error:'unauthorized',events:[]};
    const plan=planPrivateWorldControl(kind,action.privateWorld!,state.privateWorldContext);
    return plan.ok?{ok:true,events:[],privateWorldPlan:plan}:{ok:false,error:plan.error,events:[]};
  }
  if(action.type==='creation_publish'||action.type==='creation_withdraw') {
    if(!p) return {ok:false,error:'invalid_state',events:[]};
    const ctx=state.publicationContext;
    if(!ctx||ctx.ownerId!==p.id)return {ok:false,error:'invalid_state',events:[]};
    const parsed=action.type==='creation_publish'?parsePublish(action.publication):parseWithdraw(action.publication);
    if(!parsed.ok)return {ok:false,error:parsed.error,events:[]};
    const input={kind:action.type==='creation_publish'?'publish':'withdraw',...parsed.value} as PublicationInput;
    const planned=planPublication(input,ctx);
    return planned.ok?{ok:true,events:[],publicationMutation:planned.plan}:{ok:false,error:planned.error,events:[]};
  }
  if (action.type === 'creation_save') {
    if (!p || !p.loc || !LOCATIONS[p.loc]) return {ok:false,error:'invalid_state',events:[]};
    if (p.hp <= 0) return {ok:false,error:'dead',events:[]};
    if (p.flags.battle) return {ok:false,error:'in_battle',events:[]};
    if (p.flags.secretRealm?.run) return {ok:false,error:'in_secret_realm',events:[]};
    if (p.flags.journey) return {ok:false,error:'traveling',events:[]};
    const ctx = state.privateCreationContext;
    if (!ctx?.enabled) return {ok:false,error:'creations_disabled',events:[]};
    if (ctx.ownerId !== p.id) return {ok:false,error:'invalid_context',events:[]};
    const parsed = parseCreationSave(action.creation);
    if (!parsed.ok) return {ok:false,error:parsed.error,events:[]};
    const planned = planCreationSave(parsed.value,ctx);
    return planned.ok ? {ok:true,events:[],privateCreationMutation:planned.plan} : {ok:false,error:planned.error,events:[]};
  }
  /*
   * ★ AUC-01-B：一口价寄售（上架 / 购买 / 撤销）。
   * Gateway 只做**凭据冻结与本地拒绝**，不碰数据库、不推进时间、不发事件；
   * 权威结算在 `game/auction-runtime.ts`（同一事务里 fresh-load 双方与挂单）。
   */
  if (action.type === 'auction_list' || action.type === 'auction_buy' || action.type === 'auction_cancel') {
    if (!p) return { ok: false, error: 'invalid_state', events: [] };
    /*
     * 必须由装配层注入可信上下文：没有它 ⇒ 拒绝。
     * 否则未接线时 `/action` 会拿到 ok + 计划却什么都没落库（"假成功"比 not_implemented 更坏）。
     */
    if (!state.auctionContext?.enabled || state.auctionContext.ownerId !== p.id) {
      return { ok: false, error: 'auction_unavailable', events: [] };
    }
    if (action.type === 'auction_list') {
      if (state.now === undefined) return { ok: false, error: 'invalid_state', events: [] };
      const planned = auctionListPlan(state, action, state.now);
      return planned.ok
        ? { ok: true, events: [], auctionListingPlan: planned.plan }
        : { ok: false, error: planned.code, events: [] };
    }
    if (action.type === 'auction_buy') {
      const planned = auctionBuyPlan(state, action);
      return planned.ok
        ? { ok: true, events: [], auctionPurchasePlan: planned.plan }
        : { ok: false, error: planned.code, events: [] };
    }
    const planned = auctionCancelPlan(state, action);
    return planned.ok
      ? { ok: true, events: [], auctionCancelPlan: planned.plan }
      : { ok: false, error: planned.code, events: [] };
  }
  /*
   * ★ AUC-02-C：竞价（开拍 / 出价）。
   * 与一口价同一条纪律：Gateway 只冻结凭据，不碰数据库、不发事件、不推进时间；
   * 最低加价、余额、自买、封盘与 revision 的权威判定都在持久事务里。
   */
  if (action.type === 'auction_bid_open' || action.type === 'auction_bid') {
    if (!p) return { ok: false, error: 'invalid_state', events: [] };
    if (!state.auctionContext?.enabled || state.auctionContext.ownerId !== p.id) {
      return { ok: false, error: 'auction_unavailable', events: [] };
    }
    if (action.type === 'auction_bid_open') {
      const planned = auctionBidOpenPlan(state, action);
      return planned.ok
        ? { ok: true, events: [], auctionBidOpenPlan: planned.plan }
        : { ok: false, error: planned.code, events: [] };
    }
    const planned = auctionBidPlacePlan(state, action);
    return planned.ok
      ? { ok: true, events: [], auctionBidPlacePlan: planned.plan }
      : { ok: false, error: planned.code, events: [] };
  }
  if (p && action.type === 'talk' && typeof action.name === 'string' && action.name.startsWith('chapter4:')) {
    const reason = chapter4StageRefusal(p);
    if (reason) return { ok: false, error: 'chapter4_unavailable', events: [{ t: 'sys', actor: p.id, loc: p.loc, audience: 'self', chapterScene: true, text: reason }] };
  }
  const deityReason = p && (action.type==='fight'&&chapter5TrialPending(p,action.name)?deityStageRefusal(p,p.loc):deityActionRefusal(p, action));
  if (deityReason) return { ok: false, error: 'deity_unavailable', events: [{ t: 'sys', actor: p.id, loc: p.loc, audience: 'self', text: deityReason }] };
  const nascentReason = p && ((action.type === 'search' && (chapter4SearchPending(p)||chapter4DiplomacySearchPending(p)) || action.type === 'fight' && action.name === '藏货处守卫' && !!chapter4ChallengeQuick(p) || chapter4SupplyPending(p,action)) ? nascentStageRefusal(p, p.loc) : nascentActionRefusal(p, action));
  if (nascentReason) return { ok: false, error: 'nascent_unavailable', events: [{ t: 'sys', actor: p.id, loc: p.loc, audience: 'self', text: nascentReason }] };
  if (p) observeIntentAction(state, action);
  if(p?.flags.companionContext&&(action.type!=='talk'||action.id!==p.flags.companionContext.npcId))delete p.flags.companionContext;
  const progressBefore = p && state.now !== undefined ? c2ProgressSnapshot(state.world,p) : undefined;
  const events: GameEvent[] = [];

  // G6 OFF: a real Gateway action can leave its removed public venue, preserving resources/save identity.
  const disabledExit=state.tournamentDisabledExit;
  if(p&&state.tournamentDisabled&&disabledExit&&p.loc===disabledExit.venue&&LOCATIONS[disabledExit.anchor]){
    p.loc=disabledExit.anchor;events.push({t:'sys',actor:p.id,loc:p.loc,audience:'self',text:'试会暂停，你沿原路离开会场，回到商道。'});
  }

  /* EVENT-SCOPE-READERS-01：提前拒绝与主路径同一口径——缺省只给本人（actor+self）。
     不写收件人时，D-EVENT-SCOPE-02 起会被当成无地点 world 事件转为内部行，本人反而看不到。 */
  if (!p || !p.loc || !LOCATIONS[p.loc]) {
    return { ok: false, error: 'invalid_state', events: [{ t: 'sys', text: '世界状态异常。', audience: 'self', ...(p ? { actor: p.id } : {}) }] };
  }
  if (p.hp <= 0 && action.type !== 'look') {
    return { ok: false, error: 'dead', events: [{ t: 'bad', text: '你伤重未愈，做不了别的。', actor: p.id, audience: 'self' }] };
  }

  /* ★ CH3-GOLDEN-CORE-01：虚弱到期统一在 Gateway 入口清除（没有金丹记录的玩家不进这一支） */
  if (p.flags.goldenCore) syncGoldenWeak(state);

  const handler = getActionHandler(action.type);
  if (!handler) {
    /*
     * 两种「没做成」必须分开报：
     *   - not_implemented：类型已在 ACTION_TYPES 里登记（M3 预留位），实现未到。
     *     属**预期中的**中间状态，且**不推进世界时间**。
     *   - unknown_action：客户端发了个根本不存在的类型。
     * 混成一个错误码，会让 M3 施工期分不清「还没做」与「发错了」。
     */
    return KNOWN.has(action.type)
      ? { ok: false, error: 'not_implemented', events: [{ t: 'sys', text: '此路尚未开通。', actor: p.id, audience: 'self' }] }
      : { ok: false, error: 'unknown_action', events: [{ t: 'sys', text: '不识此令。', actor: p.id, audience: 'self' }] };
  }

  /*
   * ★ C2-91 / D-285：交手中。先看是否 30 分钟没出招（超时 ⇒ 按自动打完并结算，再处理这次动作）；
   * 仍在打 ⇒ 只许出招 / 看一眼。放在精力 / 赶路之前：超时自动打完不该被"精力不够"挡住。
   */
  if (p.flags.battle) {
    autoFinishIfIdle(state, events);
    if (p.flags.battle && !battleAllows(action)) {
      events.push({ t: 'sys', text: '你正与' + p.flags.battle.state.enemy.name + '交手，先分出个结果' + (p.flags.battle.state.rules.allowFlee ? '（打不过可以「逃跑」）' : '（这一场不能退）') + '。', loc: p.loc, actor: p.id });
      return closeEarly(state, events);
    }
  }

  /* ★ C2-80 / C2-82：身在秘境 ⇒ 只许深入 / 离开 / 出招 / 观察 / 说话（锁构筑、不许移动赶路）。放在精力之前：被拦的动作不扣精力 */
  if (p.flags.secretRealm?.run && !secretRealmAllows(action)) {
    events.push({ t: 'sys', text: secretRealmBlockText(p), loc: p.loc, actor: p.id });
    return closeEarly(state, events);
  }

  /*
   * ★ **T-174a 精力 · T-174d 路程**（只在 runtime 注入了 `now` 时生效；见 `domain/stamina.ts` 文件头）。
   *
   * 顺序不可换：① 先把自然回复与**到点的路程**记进账（到点的格子走 `doMove`，叙述照常进本批）；
   * ② 还在路上 ⇒ 只放行观察 / 说话 / 停下；③ 精力不够 ⇒ 拒（不耗时辰、不扣任何东西）；
   * ④ 动作**真的发生了**（推进了时辰）才扣 —— 撞墙、伤重被拒、没功法打坐都不算。
   */
  const now = state.now;
  let staminaCost = 0;
  /* ★ T-174b：「本次动作成立」是**这一次**的事 —— 同一个 GameState 连做几次动作时（测试 / 探针）必须先清零 */
  state.acted = false;
  if (now !== undefined) {
    settleStamina(p, now);
    if (p.flags.journey) settleJourney(state, events, now);
    if (p.flags.journey && !journeyAllows(action) && !(action.type==='quest_abandon'&&p.flags.journey?.escort?.questId===action.id&&p.flags.questLog?.some(q=>q.id===action.id&&q.pledge))) {
      const left = journeyViewOf(p, now)?.leftSec ?? 0;
      events.push({
        t: 'sys',
        text: '你还在去【' + (LOCATIONS[p.flags.journey.to]?.name ?? '') + '】的路上（约 ' + left + ' 秒）。要做别的，先「停下」。',
        loc: p.loc, actor: p.id
      });
      return closeEarly(state, events);
    }
    staminaCost = staminaCostOf(action);
    if (staminaCost > 0 && staminaOf(p, now) < staminaCost) {
      events.push({ t: 'bad', text: tiredText(p, staminaCost, now), loc: p.loc, actor: p.id });
      return closeEarly(state, events);
    }
  }

  /* T-035：变量演化通道的判据 —— 本动作有没有推进世界 tick（见下方注释） */
  const tickBefore = state.world.tick;

  /* ★ T-121：有待选的奇遇、却去做别的耗时动作 ⇒ 先按该奇遇的 `ignore` 了结（奇遇不卡人；不另耗时间） */
  settlePendingEncounter(state, events, action);

  const talkedBefore = action.type === 'talk' && action.id ? state.player.flags.talked[action.id] ?? 0 : 0;
  handler(state, events, action);
  if(state.pledgeHandled)return {ok:true,events};
  if (action.type === 'talk' && action.id && (state.player.flags.talked[action.id] ?? 0) > talkedBefore) {
    recordCommissionTalk(state.player, action.id, events);
  }

  /* ★ T-174a：动作真的发生了（推进了时辰）才扣精力 */
  /* ★ T-174b：判据从「推进了时辰」改成显式的 `acted`（真实时间模型下动作不推时辰） */
  if (now !== undefined && staminaCost > 0 && (state.acted as boolean | undefined) === true) spendStamina(p, staminaCost, now);   /* handler 里经 afterAction 写下（TS 看不到这次改写） */

  if (state.player.hp <= 0) onDeath(state, events);

  /*
   * 主线《求仙》状态机（T-019）。挂在这里而不是挂在某个动作里，有两个理由：
   *   ① 它是**跨动作**的 —— 得功法来自 learn、炼气来自 cultivate，
   *      只挂 talk / explore 就会漏掉后半条线；
   *   ② 零动作实现体改动：原计划要改的 talk.ts / explore.ts 一个字节没动。
   * 判据只看服务端已写下的事实与本次产出的事件（见 questline.ts 文件头），
   * 唯一读的入参是 action.type，且只用来区分 explore 与 search。
   */
  advanceQuests(state, events, action);
  recordBoardKills(state, events);
  collapseChapterScene(p, events);

  /* ★ T-196：交谈之后（线已推进完）看要不要出一张选择卡；人走开了 ⇒ 那张卡当「再说吧」静默收起 */
  if (storyEnabled && action.type === 'talk' && (state.acted as boolean | undefined) === true) maybeOfferAfterTalk(state, action.id ?? '');
  dropStaleOffer(state);

  /*
   * T-035：世界变量演化的**第二条通道**。
   *
   * `tickWorldVars` 原先只挂在 `worldTick` 里 —— 而 **0 耗时动作**
   * （buy / sell / look / say …）不经过世界演化，它们的事件**到不了变量演化**，
   * 于是「买卖 → 繁荣度」这条规则写好了却永远打不到（T-030 收口时实测出的缺口）。
   *
   * 判据用「本动作有没有推进世界 tick」，而不是动作类型清单：
   * 清单会漂移（新动作忘了登记 = 静默失去驱动），tick 是硬事实。
   * 耗时动作的事件已经由 `afterAction -> worldTick` 跑过一次 —— 再跑就是重复计数。
   */
  if (state.world.tick === tickBefore) tickWorldVars(state, events);

  /*
   * 可见范围兜底（组 A）—— ★ **T-089（F-1）**：判据**只看结构化字段**。
   *
   * 这里**不再**用 `e.speaker` 猜 audience（旧的"有 speaker 就广播"）—— 那正是 F-1 明令禁止的
   * **启发式**：它把"谁看得见"建立在一个与可见性无关的字段上（改文案 / 加个 speaker 就静默变），
   * 且与"判据必须落在结构化字段上"（T-025 / T-028 / T-051 的同一条纪律）冲突。
   *
   * 现在只有一条口径：**显式声明的 audience 优先；缺省 = 私有 `self`**。
   * 想让同地点的人 / NPC 看见的事件，必须由**动作自己显式**写 `audience: 'scene'`
   * —— scene 事件一律**第三人称**（范式见 `move` 的 leave/join、`say` 的 chat、`fight` 的 combat_start）。
   */
  for (const e of events) {
    if (!e.audience) e.audience = 'self';
  }

  /*
   * ★ **T-092：玩家事迹进入 NPC 知识的唯一打标点**（D-115 ③ 缺省拒绝）。
   *
   * 只在**白名单动作**里、只给**白名单档位**、只给**本人为 actor 的非私密、非展示**事件打标
   * （表与理由见 `data/knowledge-sources.ts`）。`talk` / `say` 不在白名单 ⇒ 玩家原话
   * 永远到不了知识；今后新增的动作默认也到不了 —— 漏登记只会让 NPC "没看见"，不会泄漏。
   * 已经带标记的（世界侧生产点在 `afterAction → worldTick` 里打的）原样保留。
   */
  if (PLAYER_DEED_ACTIONS.has(action.type)) {
    for (const e of events) {
      if (e.knowledgeSource !== undefined || e.presentation === true) continue;
      if (e.actor !== p.id || e.audience === 'self') continue;
      if (!PLAYER_DEED_KINDS.has(e.t)) continue;
      e.knowledgeSource = 'player_deed';
    }
  }

  if(progressBefore && (state.acted as boolean|undefined)===true) {
    const progressAfter=c2ProgressSnapshot(state.world,p);
    const changed=progressBefore.sid!==progressAfter.sid||progressAfter.keys.some(key=>!progressBefore.keys.includes(key));
    // Conversational acknowledgements promise no state changes; record them only when a rule milestone actually changes.
    if(changed||!['talk','say','look'].includes(action.type))observeC2Progress(p,progressBefore,progressAfter,state.now);
  }
  return { ok: true, events };
}
