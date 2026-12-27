import { traceTalkEvents } from '../game/talk-delivery.ts';
import { randomUUID } from 'node:crypto';
import { parseTournamentRequest } from '../domain/ch3-tournament-runtime.ts';
import {parsePgxExtensionRequest} from '../domain/post-golden-extension-action.ts';
import {parseFortuneAction} from '../domain/hidden-fortune.ts';
import {parsePgxIdentityRequest} from '../domain/sect-affiliation.ts';
import {parseCausalRequest} from '../domain/ch3-causal-runtime.ts';
import { parseWorkRequest } from '../domain/ch3-clinic.ts';
import {handlePrivateWorldAction} from './private-world-instances.ts';
import {registerPrivateWorldInstances} from './private-world-instances.ts';
import {registerPublicCreations} from './public-creations.ts';
import {parsePublish,parseWithdraw} from '../domain/public-creations.ts';
import { registerPrivateCreations } from './private-creations.ts';
import { parseCreationSave } from '../domain/private-creations.ts';
import {sectVoiceUpdatesOf} from '../game/sect-voice-runner.ts';
/**
 * 游戏 HTTP 路由 —— 全部是 Action Gateway 的薄包装。
 *
 * 注意：**这里不写任何游戏规则**。规则一律在 domain/actions.ts。
 * 本层只负责：鉴权 -> 参数校验 -> 调 runtime -> 返回。
 */
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { ACTION_TYPES } from '../domain/types.ts';
import type { Action, ActionType, ExitDir } from '../domain/types.ts';
import { runAction, buildSnapshot, presence, world, markSeen, kickIdlePlayer, viewForPlayer, viewForPlayerPair } from '../game/runtime.ts';
/* ★ T-106：无操作自动下线（判据与"什么算操作"见 idle-kick.ts 文件头） */
import { idleKickDue, idleKickedBody, idleMsOf, noteActive } from '../game/idle-kick.ts';
import { currentPlayer } from './auth.ts';
import { eventsPageSince, eventPageLimit, eventsOfPlayer, memosOfPlayer, worldClock,visibleEventIdsAmong } from '../db/repositories/event-repo.ts';
import { chatSince, chatRecent, lastChatId } from '../db/repositories/chat-repo.ts';
/* ★ T-057：展示通道的读取口（独立 pid 游标；**不碰** world_events） */
import { presentationPage } from '../game/presentation.ts';
import { requiresTradeRevision } from '../domain/ch1-trade.ts';
import { isConfiguredMerchant } from '../domain/data/npc-trade-services.ts';
import { withCh1Ux } from '../game/ch1-ux-projection.ts';
import { sceneSettlementOf } from '../domain/scene-settlement.ts';
import { lifeRumorsFor } from '../domain/npc-life.ts';
import { ch1RewardOf } from '../domain/ch1-ux-view.ts';
import { peerOpeningUpdateOf } from '../game/sect-peer-voice.ts';
import { runWithNpcIntent } from '../game/npc-cn-intent/index.ts';
import { runWithNpcChatAdjudication } from '../game/npc-chat-adjudication.ts';
import {createActionRequestBudget} from '../game/action-request-budget.ts';
import { auditNote } from '../game/audit-log.ts';
import { LLM_WORLD_ENGINE_ENABLED, RED_EDGE_CUSTOMER_PRICE_ENABLED } from '../shared/config.ts';
import { tickEventGauge } from '../game/llm-world-engine.ts';
import { maybeTriggerManualWorldEvent } from '../game/host-runner.ts';
import { releaseInvalidProposal } from '../game/free-encounter.ts';
import { progressOf } from '../db/repositories/llm-world-state-repo.ts';
import { LLM_WORLD_EVENT_GAUGE_THRESHOLD } from '../shared/config.ts';

const VALID = new Set<string>(ACTION_TYPES as readonly string[]);
const DIRS = new Set<string>(['n', 's', 'e', 'w']);
const TARGET_TYPES = new Set<string>(['player', 'npc']);

interface ActionBody {
  quotedPrice?: number;
  quantity?: number;
  pgx?:unknown;
  offerId?: string;
  causal?:unknown;
  tournament?:unknown;
  clinic?:unknown;
  privateWorld?: unknown;
  creation?: unknown;
  publication?: unknown;
  tradeRevision?: number;
  type?: string;
  dir?: string;
  id?: string;
  name?: string;
  text?: string;
  targetId?: string;
  targetType?: string;
  /* ★ C2-91：battle_cmd 专用 */
  battleId?: string;
  turn?: number;
  /* ★ T-188：post_notice 专用 —— 只收「族 + 槽位」，没有任何自由文本入口 */
  notice?: { family?: unknown; slot?: unknown };
}

export function registerGame(app: FastifyInstance): void {
  const requestStarted=new WeakMap<FastifyRequest,number>();
  app.addHook('onRequest',async req=>{requestStarted.set(req,performance.now());});
  registerPrivateWorldInstances(app);
  registerPrivateCreations(app);
  registerPublicCreations(app);

  /** 唯一写入口：所有玩家意图都从这里进 */
  app.post('/action', async (req: FastifyRequest, reply: FastifyReply) => {
    const requestBudget=createActionRequestBudget(requestStarted.get(req));
    let p = currentPlayer(req);
    if (!p) {
      reply.code(401);
      return { ok: false, error: 'no_session' };
    }
    auditNote(req, { actor: p.id, from: p.loc });

    const body = (req.body ?? {}) as ActionBody;
    if(typeof body.type==='string' && body.type.startsWith('private_world_'))return handlePrivateWorldAction(req,reply,p,body);
    if(body.privateWorld!==undefined)return reply.code(400).send({ok:false,error:'bad_request'});
    if (!body.type || !VALID.has(body.type)) {
      reply.code(400);
      return { ok: false, error: 'bad_action_type', got: body.type ?? null };
    }
    /* C2-73：字符串字段必须真是字符串（对象 / 数字 / 数组曾能一路打进 domain 抛 500） */
    for (const k of ['id', 'name', 'dir', 'targetId', 'targetType', 'battleId'] as const) {
      if (body[k] != null && typeof body[k] !== 'string') {
        reply.code(400);
        return { ok: false, error: 'bad_field', field: k };
      }
    }
    if (body.type === 'move' && (!body.dir || !DIRS.has(body.dir))) {
      reply.code(400);
      return { ok: false, error: 'bad_direction', got: body.dir ?? null };
    }

    const action: Action = { type: body.type as ActionType };
    if(body.pgx!==undefined||body.type==='pgx'){
      if(body.type==='pgx'&&(body.pgx as {kind?:unknown}|null)?.kind==='identity'){
        const parsed=parsePgxIdentityRequest(body.pgx);
        if(!parsed.ok||Object.keys(body).some(k=>k!=='type'&&k!=='pgx'))return reply.code(400).send({ok:false,error:'invalid_request'});
        action.pgx=parsed.value;
      }else{
        const parsed=parsePgxExtensionRequest(body.pgx);
        if(!parsed||(parsed.kind==='fortune'?!parseFortuneAction(body).ok:body.type!=='pgx'||Object.keys(body).some(k=>k!=='type'&&k!=='pgx')))return reply.code(400).send({ok:false,error:'invalid_request'});
        action.pgx=parsed;
      }
    }
    if(body.type==='pledge_confirm'||body.type==='pledge_cancel'){
      if(typeof body.offerId!=='string'||!/^[-a-zA-Z0-9_:]{1,128}$/.test(body.offerId)||Object.keys(body).some(k=>!['type','offerId'].includes(k)))return reply.code(400).send({ok:false,error:'bad_pledge_request'});
      action.offerId=body.offerId;
    }else if(body.offerId!==undefined)return reply.code(400).send({ok:false,error:'bad_pledge_request'});
    if(body.type==='tournament'){
      const r=parseTournamentRequest(body.tournament,true);
      if(!r||Object.keys(body).some(k=>!['type','tournament'].includes(k)))return reply.code(400).send({ok:false,error:'bad_tournament_request'});
      action.tournament=r;
    }else if(body.tournament!==undefined)return reply.code(400).send({ok:false,error:'bad_tournament_request'});
    if(body.type==='causal'){
      const q=parseCausalRequest(body.causal);
      if(!q||Object.keys(body).some(k=>!['type','causal'].includes(k)))return reply.code(400).send({ok:false,error:'bad_causal_request'});
      action.causal=q;
    }else if(body.causal!==undefined)return reply.code(400).send({ok:false,error:'bad_causal_request'});
    if(body.type==='clinic_service'){
      const r=parseWorkRequest(body.clinic);
      if(!r||Object.keys(body).some(k=>!['type','clinic'].includes(k)))return reply.code(400).send({ok:false,error:'bad_clinic_request'});
      action.clinic=r;
    }else if(body.clinic!==undefined)return reply.code(400).send({ok:false,error:'bad_clinic_request'});
    if(body.type==='creation_publish'||body.type==='creation_withdraw') {
      if(Object.keys(body).some(key=>!['type','publication'].includes(key)))return reply.code(400).send({ok:false,error:'bad_publication'});
      const parsed=body.type==='creation_publish'?parsePublish(body.publication):parseWithdraw(body.publication);
      if(!parsed.ok)return reply.code(400).send({ok:false,error:parsed.error});
      action.publication=parsed.value;
    } else if(body.publication!==undefined)return reply.code(400).send({ok:false,error:'bad_publication'});
    if(body.type==='creation_save') {
      if(Object.keys(body).some(key=>!['type','creation'].includes(key))) return reply.code(400).send({ok:false,error:'invalid_save'});
      const parsed=parseCreationSave(body.creation);
      if(!parsed.ok) return reply.code(400).send({ok:false,error:parsed.error});
      action.creation=parsed.value;
    } else if(body.creation!==undefined) return reply.code(400).send({ok:false,error:'invalid_save'});
    if ((body.type === 'buy' || body.type === 'sell') && requiresTradeRevision(body.id ?? '')) {
      if (!Number.isSafeInteger(body.tradeRevision) || body.tradeRevision! < 0) {
        reply.code(400);
        return { ok: false, error: 'bad_trade_revision', events: [{ t: 'sys', text: '请刷新当前货单后再交易。', audience: 'self' }] };
      }
      action.tradeRevision = body.tradeRevision;
    }
    if (body.quantity !== undefined) {
      if (body.type !== 'sell' || !Number.isSafeInteger(body.quantity) || body.quantity <= 0) {
        return reply.code(400).send({ ok: false, error: 'bad_sell_quantity', events: [{ t: 'bad', text: '出售数量必须是正整数。', audience: 'self' }] });
      }
      action.quantity = body.quantity;
    }
    if (body.type === 'buy' && (RED_EDGE_CUSTOMER_PRICE_ENABLED||isConfiguredMerchant(body.id??'')) && body.quotedPrice !== undefined) {
      if (!Number.isSafeInteger(body.quotedPrice) || body.quotedPrice <= 0) return reply.code(400).send({ok:false,error:'bad_quoted_price'});
      action.quotedPrice = body.quotedPrice;
    }
    if (body.dir) action.dir = body.dir as ExitDir;
    if (body.id) action.id = body.id;
    if (body.name) action.name = body.name;
    if (body.text !== undefined) action.text = String(body.text);
    /* P2「对谁说」：type 只接受 player|npc（格式校验）；"目标在场"是游戏规则，归 domain */
    if (body.targetId !== undefined || body.targetType !== undefined) {
      if (body.targetType !== undefined && !TARGET_TYPES.has(body.targetType)) {
        reply.code(400);
        return { ok: false, error: 'bad_target_type', got: body.targetType ?? null };
      }
      if (body.targetId) action.targetId = String(body.targetId);
      if (body.targetType) action.targetType = body.targetType as 'player' | 'npc';
    }

    /* ★ C2-91：出招带哪一场、第几回合（格式校验在这里；"对不对得上"是游戏规则，归 domain） */
    if (body.battleId !== undefined) action.battleId = String(body.battleId);
    if (body.turn !== undefined) {
      if (typeof body.turn !== 'number' || !Number.isSafeInteger(body.turn) || body.turn < 1) {
        reply.code(400);
        return { ok: false, error: 'bad_turn', got: body.turn };
      }
      action.turn = body.turn;
    }

    /* ★ T-188：张贴告示只认「族 + 槽位」（形状在这里卡死，字典闭集由 domain 的 slotOf 校验）；不收 text */
    if (body.notice !== undefined) {
      const n = body.notice, slot = n && typeof n === 'object' ? (n as { slot?: unknown }).slot : undefined;
      const fam = n && typeof n === 'object' ? (n as { family?: unknown }).family : undefined;
      const okSlot = slot === undefined || (slot !== null && typeof slot === 'object' && !Array.isArray(slot)
        && Object.entries(slot as Record<string, unknown>).every(([k, v]) => ['item', 'foe', 'place'].includes(k) && typeof v === 'string' && v.length > 0 && v.length <= 40));
      if (body.type !== 'post_notice' || typeof fam !== 'string' || fam.length > 20 || !okSlot) {
        reply.code(400);
        return { ok: false, error: 'bad_notice' };
      }
      action.notice = { family: fam as never, slot: { ...((slot ?? {}) as Record<string, string>) } as never };
    }

    noteActive(p.id);                  /* ★ T-106：真操作 ⇒ 重新计时（也是被踢之后回来的正路） */
    markSeen(p);
    let settlementBefore = structuredClone(p);
    let tournamentBefore: ReturnType<typeof buildSnapshot>['tournament'];
    const refreshIntentState = () => {
      const fresh = currentPlayer(req);
      if (!fresh) throw Object.assign(new Error('no_session'), { statusCode: 401 });
      return { player: fresh, world: world(), now: Date.now() };
    };
    if(action.type==='talk')action.talkTurnId='talk:'+randomUUID();
    let actionFromLoc = p.loc;
    const outcome = await runWithNpcChatAdjudication({ player: p, world: world(), now: Date.now() }, action,
      current => runWithNpcIntent(current, action,
      current => {
        p = current.player;
        const fromLoc = current.player.loc;
        actionFromLoc = fromLoc;
        settlementBefore = structuredClone(p);
        if (action.type === 'tournament') tournamentBefore = buildSnapshot(p).tournament;
        return runAction(
          current.player,
          action,
          LLM_WORLD_ENGINE_ENABLED ? actor => tickEventGauge(actor, action.type, actor.loc !== fromLoc) : undefined
        );
      }, undefined, refreshIntentState,requestBudget), refreshIntentState,{budget:requestBudget});
    if (outcome.ok && p.loc !== actionFromLoc) {
      releaseInvalidProposal(p);
    }
    const worldEventTriggered = outcome.ok ? maybeTriggerManualWorldEvent(p.id, action.type) : false;
    const engineProgress = LLM_WORLD_ENGINE_ENABLED ? progressOf(p.id, world().tick) : null;
    if (!outcome.ok && outcome.error) {
      /* 非法意图返回 400 而不是 500 —— 这是玩家输入问题，不是服务端故障 */
      reply.code(400);
    }
    auditNote(req, {
      ok: outcome.ok, loc: p.loc, tick: outcome.snapshot?.world?.tick,
      ...(outcome.error ? { err: String(outcome.error).slice(0, 60) } : {}),
      ...(outcome.eventIds?.length ? { events: outcome.eventIds.slice(0, 20) } : {})
    });
    const snapshot = withCh1Ux(outcome.snapshot, p);
    const ch1RewardReceipt = outcome.ok ? ch1RewardOf({ p, events: outcome.events,
      eventIds: outcome.eventIds ?? [], guidance: snapshot.guidance, tick: snapshot.world.tick }) : undefined;
    const sceneSettlement = sceneSettlementOf(settlementBefore, p, action, outcome.events, outcome.eventIds ?? [], outcome.ok, ch1RewardReceipt,
      { tournamentBefore, tournamentAfter: snapshot.tournament });
    return {
      ...outcome,
      ...(action.talkTurnId ? { talkTurnId: action.talkTurnId } : {}),
      snapshot,
      ...(ch1RewardReceipt ? { ch1RewardReceipt } : {}),
      ...(sceneSettlement ? { sceneSettlement } : {}),
      ...(worldEventTriggered ? { worldEventTriggered: true } : {}),
      ...(engineProgress ? {
        worldEngineGauge: {
          gauge: engineProgress.gauge,
          threshold: LLM_WORLD_EVENT_GAUGE_THRESHOLD,
          cooldownSteps: engineProgress.cooldown,
          triggering: worldEventTriggered
        }
      } : {})
    };
  });

  /** 世界快照：当前地点 / 出口 / 在场 NPC 与玩家 / 世界时间 / 自身状态 */
  app.get('/world', async (req: FastifyRequest, reply: FastifyReply) => {
    const p = currentPlayer(req);
    if (!p) {
      reply.code(401);
      return { ok: false, error: 'no_session' };
    }
    /*
     * ★ T-106：轮询**不算**操作。30 分钟没有真操作 ⇒ 请下线，并且**不调 markSeen**
     * （它会把 online 置回 1 —— 那样下一次轮询就把人拉回来了）。前端见 409 停轮询、保留令牌、回登录页。
     */
    if (idleKickDue(p.id)) {
      kickIdlePlayer(p, idleMsOf(p.id));
      reply.code(409);
      return idleKickedBody();
    }
    markSeen(p);
    return { ok: true, snapshot: withCh1Ux(buildSnapshot(p), p) };
  });

  /**
   * 事件流增量拉取（轮询用）。
   *
   * `since` 由**前端按地点分别持有**（`{ [loc]: id }`）——
   * 因为 id 是全局自增空间，用一个全局游标会在换地点后永久漏掉历史。
   * scope=self 走完整回放（自己的经历 + 世界事件），忽略 since。
   */
  app.get('/events', async (req: FastifyRequest, reply: FastifyReply) => {
    const p = currentPlayer(req);
    if (!p) {
      reply.code(401);
      return { ok: false, error: 'no_session' };
    }
    const q = req.query as { since?: string; scope?: string; limit?: string; before?: string; psince?: string };
    const since = Number(q.since ?? 0) || 0;
    const limit = eventPageLimit(q.limit === undefined ? undefined : Number(q.limit));
    /*
     * 可选区间上界（审计 P1-02）：`since` 为下界（开），`before` 为上界（闭）。
     * 前端在一次动作后用它做定区间补拉，确保不越过同地点里别人的未读事件。
     * 只接受正整数，非法值一律忽略（其余动作不传它就是无上界的增量查询）。
     */
    const beforeRaw = Number(q.before ?? NaN);
    const before = Number.isInteger(beforeRaw) && beforeRaw > 0 ? beforeRaw : undefined;

    /* scope 三档：
       · here（默认）：当前地点的增量（since 游标）
       · self：自己的完整经历回放（刷新页面用，忽略 since）
       · memo：我的行迹 —— 只取与本人直接相关、值得长期回看的事件（P3） */
    const page = q.scope === 'self' || q.scope === 'memo' ? null
      : eventsPageSince({ since, limit, loc: p.loc, actor: p.id, ...(before !== undefined ? { before } : {}) });
    const events = q.scope === 'self'
      ? eventsOfPlayer(p.id, Math.min(limit, 200))
      : q.scope === 'memo'
        ? memosOfPlayer(p.id, Math.min(limit, 200))
        : page!.events;

    /*
     * ★ **T-057：展示通道**（用户裁决 2 的读侧落点）。
     *
     * 展示事件**不在** `world_events` 里（它们不占权威 eventId），所以它们有**自己**的
     * 游标（`psince` / `presentationCursor`）。两条流共用这一个响应是刻意的：
     * 前端一次轮询就把"事实"与"眼前所见"都拿到，且各自推进各自的游标 ——
     * 权威游标因此**永远**只由权威 id 推进（这是裁决 2 要保住的性质）。
     *
     * `scope=self`（刷新回放）**不带**展示：架构 §14.6 的口径是
     * "展示不承诺刷新历史回放"，而且它本来就不落库。
     *
     * ★ `p.id` 是**读者**（不是"谁产生的"）：展示项里 `audience:'self'` 的那些
     * （我的动作白描 / 我对 NPC 说的那一问与他的回答）只发给本人 ——
     * 同地点的另一位玩家读不到（`presentation.visibleTo`）。
     */
    const psince = Number(q.psince ?? 0) || 0;
    const pres = q.scope === 'self' || q.scope === 'memo'
      ? null
      : presentationPage(p.loc, psince, p.id);
    const sectVoiceUpdates=page?sectVoiceUpdatesOf(world(),p).flatMap(x=>{const line=viewForPlayer(p,[{text:x.text}])[0];return line?[{...x,text:line.text}]:[];}):[];
    const rawPeerUpdate=page?peerOpeningUpdateOf(world(),p):undefined;
    const peerText=rawPeerUpdate&&viewForPlayer(p,[{text:rawPeerUpdate.text}])[0]?.text;
    const peerOpeningUpdate=rawPeerUpdate&&peerText?{eventId:rawPeerUpdate.eventId,text:peerText}:undefined;

    /* ★ T-198：不认识的人换成称呼（出口处，库里原文不动） */
    const [viewerEvents,viewerPresentation]=viewForPlayerPair(p,traceTalkEvents(events,p.id),pres?.items??[]);
    return { ok: true, events: viewerEvents, loc: p.loc, cursor: since,
      ...(peerOpeningUpdate?{peerOpeningUpdate}:{}),
      ...(sectVoiceUpdates.length?{sectVoiceUpdates}:{}),
      ...(pres ? { presentation: viewerPresentation, presentationCursor: pres.cursor } : {}),
      ...(page ? { hasMore: page.hasMore, nextAfter: page.nextAfter, limit: page.limit } : {}) };
  });

  /** 附近聊天增量拉取（轮询用）。同地点可见。 */
  app.get('/chat', async (req: FastifyRequest, reply: FastifyReply) => {
    const p = currentPlayer(req);
    if (!p) {
      reply.code(401);
      return { ok: false, error: 'no_session' };
    }
    const q = req.query as { since?: string };
    const since = Number(q.since ?? 0) || 0;
    return { ok: true, messages: viewForPlayer(p,chatSince(since, p.loc)), loc: p.loc };
  });

  /**
   * 刚进入某地点时拉最近一小段聊天（时间窗 + 条数双限）。
   *
   * P1/F 修复（真人试玩第二轮）：响应带上 `cursor`（该地点当前最新聊天 id，**不受
   * 30 分钟时间窗限制**）。前端必须在**任何情况下**（包括 messages 为空、请求失败后重试）
   * 都用它对齐增量游标 —— 此前前端在"最近窗口内没人说话"时把游标留在 0，
   * 之后每 3 秒的轮询就变成 `since=0` 全量扫描该地点聊天历史。
   */
  app.get('/chat/recent', async (req: FastifyRequest, reply: FastifyReply) => {
    const p = currentPlayer(req);
    if (!p) {
      reply.code(401);
      return { ok: false, error: 'no_session' };
    }
    return { ok: true, messages: viewForPlayer(p,chatRecent(p.loc)), loc: p.loc, cursor: lastChatId(p.loc) };
  });

  /**
   * 说话。
   * **刻意走 Action Gateway**，不在路由里直接插库 —— 否则就出现了第二个写入口，
   * 违反"单一 Action Gateway"铁律。
   *
   * P2「对谁说」：body 可带 targetId/targetType（player|npc）。
   * 附近聊天仍按地点可见 —— target 是"话语指向"，不是私聊（本轮不做私聊）。
   */
  app.post('/chat', async (req: FastifyRequest, reply: FastifyReply) => {
    const p = currentPlayer(req);
    if (!p) {
      reply.code(401);
      return { ok: false, error: 'no_session' };
    }
    auditNote(req, { actor: p.id, loc: p.loc });
    const body = (req.body ?? {}) as { text?: string; targetId?: string; targetType?: string };
    if (body.targetType !== undefined && !TARGET_TYPES.has(body.targetType)) {
      reply.code(400);
      return { ok: false, error: 'bad_target_type', got: body.targetType };
    }
    noteActive(p.id);                  /* ★ T-106：说话是真操作 */
    markSeen(p);
    const outcome = runAction(p, {
      type: 'say',
      text: String(body.text ?? ''),
      ...(body.targetId ? { targetId: String(body.targetId) } : {}),
      ...(body.targetType ? { targetType: body.targetType as 'player' | 'npc' } : {})
    });
    const accepted = outcome.events.some((e) => e.t === 'chat');
    if (!accepted) reply.code(400);
    // Display-only refusals still reach the caller. The chat client shows error
    // text on HTTP 400; presentation is also returned for normal log consumers.
    const refusal = !accepted ? outcome.presentation.find((e) => e.t === 'bad') : undefined;
    auditNote(req, { ok: accepted, ...(refusal ? { err: String(refusal.text).slice(0, 60) } : {}),
      ...(outcome.eventIds?.length ? { events: outcome.eventIds.slice(0, 20) } : {}) });
    /* 与 /action 同构：回传本批事件的真实 id，前端据此安全推进按地点的轮询游标（P1-02） */
    return { ok: accepted, events: outcome.events, eventIds: outcome.eventIds,
      presentation: outcome.presentation, ...(refusal ? { error: refusal.text } : {}), snapshot: outcome.snapshot };
  });

  /** 天下传闻。**只下发摘要** —— 曾经把整个 WorldState 发出去了，含每个 NPC 的
      位置/心情/耐心与全世界足迹，与「只暴露公开字段」的设计自相矛盾（审计 P1-2）。 */
  app.get('/rumors', async (req: FastifyRequest, reply: FastifyReply) => {
    const p = currentPlayer(req);
    if (!p) {
      reply.code(401);
      return { ok: false, error: 'no_session' };
    }
    const w = world();
    const rumors=w.rumors;
    const visible=visibleEventIdsAmong(rumors.map(r=>r.causeEventId),{loc:p.loc,actor:p.id});
    return {
      ok: true,
      rumors: [...lifeRumorsFor(w,p),...rumors.filter(r=>visible.has(r.causeEventId))].sort((a,b)=>b.causeEventId-a.causeEventId).slice(0,14),
      clock: { day: w.day, hour: w.hour, tick: w.tick, clock: worldClock(w) }
    };
  });

  /** 在线状态登记（上线/下线事件，M2）。事件只落库给同地点其他人看，**不回给当事人**（T-033） */
  app.post('/presence', async (req: FastifyRequest, reply: FastifyReply) => {
    const p = currentPlayer(req);
    if (!p) {
      reply.code(401);
      return { ok: false, error: 'no_session' };
    }
    const body = (req.body ?? {}) as { online?: boolean };
    const online = body.online !== false;
    /* ★ T-106：`presence(true)` 走 markSeen、同样会把人置回在线 ⇒ 与 `GET /world` 同一道闸（它不算操作） */
    if (online && idleKickDue(p.id)) {
      kickIdlePlayer(p, idleMsOf(p.id));
      reply.code(409);
      return idleKickedBody();
    }
    presence(p, online);
    return { ok: true, events: [], snapshot: buildSnapshot(p) };
  });
}
