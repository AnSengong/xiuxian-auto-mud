import { openLetter, queryChronicle, traceChronicleFact, type ChronicleFilterKind } from '../db/repositories/llm-world-state-repo.ts';
/**
 * 托管调度器 REST 接口（独立项目）。所有回合仍由 runAction 规则结算。
 */
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { currentPlayer } from './auth.ts';
import {
  hostStart, hostPause, hostStep, hostStatus, hostConfigure, hostDiscardFree
} from '../game/host-runner.ts';
import { buildReturnSummary, acknowledgeReturnSummary } from '../game/return-summary.ts';
import { listNpcBonds } from '../game/npc-bonds.ts';
import {
  assistNpcTroupe,
  attendNpcGathering,
  fulfillNpcBounty,
  inquireNpcRumor,
  interveneFactionOp,
  livingNpcWorldViewOf,
  mediateNpcConflict,
  orderNpcCraft,
  seekNpcGuidance,
  type ConflictStance,
  type FactionOpChoice
} from '../game/living-npc/index.ts';
import {
  dismissAcquiredTrait,
  enrichTraitWithAi,
  ensureInnateTraitSync,
  playerTraitsViewOf
} from '../game/player-traits-service.ts';
import { enrichTownGazetteWithAi, townGazetteForLocation } from '../game/town-gazette-service.ts';
import {
  enrichDynamicSectWithAi,
  enrichSectAffairWithAi,
  listDynamicSectsForPlayer,
  sectAffairForLocation,
  visitDynamicSect,
  type DynamicSectVisitAction
} from '../game/dynamic-sects-service.ts';
import {
  enrichHiddenClanWithAi,
  hiddenClanProbeHintAt,
  interactHiddenClan,
  issueClanReferral,
  listVisibleHiddenClansForPlayer,
  probeHiddenClan,
  visibleHiddenClanAtLocation,
  type HiddenClanAction
} from '../game/hidden-clans-service.ts';
import {
  claimClanCampaignReward,
  contributeClanCampaign,
  listClanCampaignsForPlayer,
  type ClanCampaignContribKind,
  type ClanCampaignSide
} from '../game/clan-campaigns-service.ts';
import {
  friendlySparWithNpc,
  giftNpcItem,
  inspectNpcInteraction,
  requestNpcInteractionEvent
} from '../game/npc-interaction-service.ts';
import { requestNpcFrontierQuest } from '../game/npc-frontier-quest-service.ts';
import { loadPlayerById } from '../db/repositories/player-repo.ts';
import { buildSnapshot } from '../game/runtime.ts';
import { worldModulesSnapshot } from '../shared/world-modules.ts';

function requirePlayer(req: FastifyRequest, reply: FastifyReply) {
  const p = currentPlayer(req);
  if (!p) { reply.code(401); return null; }
  return p;
}
function bodyObj(req: FastifyRequest): Record<string, unknown> {
  const b = req.body;
  return b && typeof b === 'object' && !Array.isArray(b) ? b as Record<string, unknown> : {};
}

export function registerHost(app: FastifyInstance): void {
  app.get('/host/status', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    return hostStatus(p.id);
  });
  app.post('/host/start', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    const body = bodyObj(req);
    const r = hostStart(p.id, Object.keys(body).length ? body : undefined);
    if (!r.ok) reply.code(400);
    return r;
  });
  app.post('/host/pause', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    return hostPause(p.id);
  });
  app.post('/host/step', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    return await hostStep(p.id);
  });
  app.patch('/host/config', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    const r = hostConfigure(p.id, bodyObj(req));
    if (!r.ok) reply.code(400);
    return r;
  });
  /* 放弃当前自由奇遇提案（仅丢弃待决卡，不结算、不发奖） */
  app.post('/host/free-encounter/discard', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    const id = bodyObj(req).event_id;
    return { ok: hostDiscardFree(p.id,typeof id==='string'?id:undefined) };
  });
  app.post('/host/letter/open', async (req,reply)=>{
    const p=requirePlayer(req,reply); if(!p) return {ok:false,error:'no_session'};
    const id = bodyObj(req).id;
    return {ok:typeof id==='string' && openLetter(p.id,id)};
  });
  app.get('/host/chronicle', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    const q = (req.query ?? {}) as Record<string, unknown>;
    const kind = typeof q.kind === 'string' && ['all', 'letter', 'decision', 'reunion', 'scarce', 'missed', 'milestone'].includes(q.kind)
      ? q.kind as ChronicleFilterKind : 'all';
    const person = typeof q.person === 'string' && q.person.trim() ? q.person.trim() : undefined;
    const fromDay = q.fromDay !== undefined && q.fromDay !== '' && Number.isFinite(Number(q.fromDay)) ? Number(q.fromDay) : undefined;
    const toDay = q.toDay !== undefined && q.toDay !== '' && Number.isFinite(Number(q.toDay)) ? Number(q.toDay) : undefined;
    const limit = q.limit !== undefined && q.limit !== '' && Number.isFinite(Number(q.limit)) ? Number(q.limit) : 40;
    return { ok: true, ...queryChronicle(p.id, { kind, person, fromDay, toDay, limit }) };
  });
  app.get('/host/chronicle/:entryId/fact', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    const entryId = String((req.params as { entryId?: unknown }).entryId ?? '').trim();
    if (!entryId) { reply.code(400); return { ok: false, error: 'bad_entry_id' }; }
    const traced = traceChronicleFact(p.id, entryId);
    if (!traced) { reply.code(404); return { ok: false, error: 'not_found' }; }
    return { ok: true, ...traced };
  });
  app.get('/host/return-summary', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    const summary = buildReturnSummary(p.id);
    if (!summary) { reply.code(404); return { ok: false, error: 'player_not_found' }; }
    return { ok: true, ...summary };
  });
  app.post('/host/return-summary/ack', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    return { ok: true, ...acknowledgeReturnSummary(p.id) };
  });
  app.get('/host/bonds', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    return { ok: true, bonds: listNpcBonds(p.id) };
  });
  app.get('/host/modules', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    return { ok: true, ...worldModulesSnapshot() };
  });
  app.get('/host/traits', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    return { ok: true, ...playerTraitsViewOf(p.id) };
  });
  app.post('/host/traits/forge', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    const traitId = typeof bodyObj(req).traitId === 'string' ? String(bodyObj(req).traitId).trim() : '';
    const innate = ensureInnateTraitSync(p.id);
    const targetId = traitId || innate?.traitId || '';
    if (!targetId) { reply.code(404); return { ok: false, error: 'trait_not_found' }; }
    const res = await enrichTraitWithAi(p.id, targetId);
    return { ...res, ...playerTraitsViewOf(p.id) };
  });
  app.post('/host/traits/dismiss', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    const traitId = typeof bodyObj(req).traitId === 'string' ? String(bodyObj(req).traitId).trim() : '';
    if (!traitId) { reply.code(400); return { ok: false, error: 'bad_trait_id' }; }
    const res = dismissAcquiredTrait(p.id, traitId);
    if (!res.ok) reply.code(400);
    return { ...res, ...playerTraitsViewOf(p.id) };
  });
  app.get('/host/town-gazette', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    return { ok: true, gazette: townGazetteForLocation(p.loc) };
  });
  app.post('/host/town-gazette/refresh', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    const res = await enrichTownGazetteWithAi(p.loc);
    return res;
  });
  app.get('/host/sect-affair', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    return { ok: true, affair: sectAffairForLocation(p.loc) };
  });
  app.post('/host/sect-affair/refresh', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    return await enrichSectAffairWithAi(p.loc);
  });
  app.get('/host/dynamic-sects', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    return { ok: true, sects: listDynamicSectsForPlayer(p.id) };
  });
  app.post('/host/dynamic-sects/forge', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    const sectId = typeof bodyObj(req).sectId === 'string' ? String(bodyObj(req).sectId).trim() : '';
    if (!sectId) { reply.code(400); return { ok: false, error: 'bad_sect_id' }; }
    return await enrichDynamicSectWithAi(sectId);
  });
  app.post('/host/dynamic-sects/visit', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    const b = bodyObj(req);
    const sectId = typeof b.sectId === 'string' ? b.sectId.trim() : '';
    const actRaw = typeof b.action === 'string' ? b.action.trim() : 'visit';
    const action: DynamicSectVisitAction = actRaw === 'exchange' || actRaw === 'challenge' ? actRaw : 'visit';
    if (!sectId) { reply.code(400); return { ok: false, error: 'bad_sect_id' }; }
    const res = visitDynamicSect(p.id, sectId, action);
    if (!res.ok) reply.code(400);
    return res;
  });

  /* ===== 隐世家族 REST 接口（严格半隐匿零剧透 + 多人引荐拜帖 + 客卿密托） ===== */
  app.get('/host/hidden-clans', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    return {
      ok: true,
      clans: listVisibleHiddenClansForPlayer(p.id),
      localClan: visibleHiddenClanAtLocation(p.loc, p.id),
      probeHint: hiddenClanProbeHintAt(p.id, p.loc)
    };
  });
  app.post('/host/hidden-clans/probe', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    const res = probeHiddenClan(p.id);
    if (!res.ok) reply.code(400);
    return res;
  });
  app.post('/host/hidden-clans/forge', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    const clanId = typeof bodyObj(req).clanId === 'string' ? String(bodyObj(req).clanId).trim() : '';
    if (!clanId) { reply.code(400); return { ok: false, error: 'bad_clan_id' }; }
    const visible = listVisibleHiddenClansForPlayer(p.id).some(c => c.clanId === clanId);
    if (!visible) { reply.code(403); return { ok: false, error: 'clan_not_discovered' }; }
    return await enrichHiddenClanWithAi(clanId);
  });
  app.post('/host/hidden-clans/interact', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    const b = bodyObj(req);
    const clanId = typeof b.clanId === 'string' ? b.clanId.trim() : '';
    const actRaw = typeof b.action === 'string' ? b.action.trim() : 'pay_respect';
    const action: HiddenClanAction = actRaw === 'secret_errand' || actRaw === 'consult_lore' ? actRaw : 'pay_respect';
    if (!clanId) { reply.code(400); return { ok: false, error: 'bad_clan_id' }; }
    const res = interactHiddenClan(p.id, clanId, action);
    if (!res.ok) reply.code(400);
    return res;
  });
  app.post('/host/hidden-clans/refer', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    const b = bodyObj(req);
    const clanId = typeof b.clanId === 'string' ? b.clanId.trim() : '';
    const targetPlayerId = typeof b.targetPlayerId === 'string' ? b.targetPlayerId.trim() : '';
    if (!clanId || !targetPlayerId) { reply.code(400); return { ok: false, error: 'bad_referral_params' }; }
    const res = issueClanReferral(p.id, targetPlayerId, clanId);
    if (!res.ok) reply.code(400);
    return res;
  });

  /* ===== 破隐出世 · 跨势力（隐世家族 × 宗门 × 全服）大型战役 REST 接口 ===== */
  app.get('/host/campaigns', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    return { ok: true, campaigns: listClanCampaignsForPlayer(p.id) };
  });
  app.post('/host/campaigns/contribute', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    const b = bodyObj(req);
    const campaignId = typeof b.campaignId === 'string' ? b.campaignId.trim() : '';
    const contribKind = typeof b.contribKind === 'string' ? b.contribKind.trim() as ClanCampaignContribKind : 'investigate';
    const sideRaw = typeof b.side === 'string' ? b.side.trim() : 'neutral';
    const side: ClanCampaignSide = sideRaw === 'sect' || sideRaw === 'clan' ? sideRaw : 'neutral';
    const idempotencyKey = typeof b.idempotencyKey === 'string' && b.idempotencyKey.trim() ? b.idempotencyKey.trim() : undefined;
    if (!campaignId) { reply.code(400); return { ok: false, error: 'bad_campaign_id' }; }
    const res = contributeClanCampaign(p.id, { campaignId, contribKind, side, idempotencyKey });
    if (!res.ok) reply.code(400);
    return res;
  });
  app.post('/host/campaigns/claim', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    const campaignId = typeof bodyObj(req).campaignId === 'string' ? String(bodyObj(req).campaignId).trim() : '';
    if (!campaignId) { reply.code(400); return { ok: false, error: 'bad_campaign_id' }; }
    const res = claimClanCampaignReward(p.id, campaignId);
    if (!res.ok) reply.code(400);
    return res;
  });

  /* ===== NPC 快捷交互（查看交互项 / 赠礼 / 点到为止切磋 / 大模型随机互动事件） ===== */
  app.get('/host/npc/:npcId/actions', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    const npcId = String((req.params as { npcId?: unknown }).npcId ?? '').trim();
    if (!npcId) { reply.code(400); return { ok: false, error: 'bad_npc_id' }; }
    const res = inspectNpcInteraction(p.id, npcId);
    if (!res.ok) {
      // NPC 在两次轮询之间离场或歇下属于常态世界变化，纯读查询返回 200 + unavailable 避免前端控制台刷 400 红错
      if (res.error === 'npc_not_here' || res.error === 'npc_asleep') {
        return { ...res, unavailable: true };
      }
      reply.code(400);
    }
    return res;
  });
  app.post('/host/npc/:npcId/gift', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    const npcId = String((req.params as { npcId?: unknown }).npcId ?? '').trim();
    const itemName = typeof bodyObj(req).itemName === 'string' ? String(bodyObj(req).itemName).trim() : '';
    if (!npcId || !itemName) { reply.code(400); return { ok: false, error: 'bad_gift_params' }; }
    const res = giftNpcItem(p.id, npcId, itemName);
    if (!res.ok) reply.code(400);
    return res;
  });
  app.post('/host/npc/:npcId/spar', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    const npcId = String((req.params as { npcId?: unknown }).npcId ?? '').trim();
    if (!npcId) { reply.code(400); return { ok: false, error: 'bad_npc_id' }; }
    const res = friendlySparWithNpc(p.id, npcId);
    if (!res.ok) reply.code(400);
    return res;
  });
  app.post('/host/npc/:npcId/event', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    const npcId = String((req.params as { npcId?: unknown }).npcId ?? '').trim();
    if (!npcId) { reply.code(400); return { ok: false, error: 'bad_npc_id' }; }
    const res = await requestNpcInteractionEvent(p.id, npcId);
    if (!res.ok) reply.code(400);
    return res;
  });
  app.post('/host/npc/:npcId/frontier-quest', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    const npcId = String((req.params as { npcId?: unknown }).npcId ?? '').trim();
    if (!npcId) { reply.code(400); return { ok: false, error: 'bad_npc_id' }; }
    const res = await requestNpcFrontierQuest(p.id, npcId);
    if (!res.ok) reply.code(400);
    const fresh = loadPlayerById(p.id);
    return { ...res, ...(fresh ? { snapshot: buildSnapshot(fresh) } : {}) };
  });

  /* ===== 活世界 NPC 二期互动（同地恩怨调停/站队 · 实体缺料悬赏交付 · 带料定制） ===== */
  app.get('/host/living-npc/world', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    return { ok: true, ...livingNpcWorldViewOf(p.id) };
  });
  app.post('/host/living-npc/mediate', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    const b = bodyObj(req);
    const conflictId = typeof b.conflictId === 'string' ? b.conflictId.trim() : '';
    const stanceRaw = typeof b.stance === 'string' ? b.stance.trim() : '';
    const stance: ConflictStance = stanceRaw === 'side_a' || stanceRaw === 'side_b' ? stanceRaw : 'mediate';
    if (!conflictId) { reply.code(400); return { ok: false, error: 'bad_conflict_id' }; }
    const res = mediateNpcConflict(p.id, conflictId, stance);
    if (!res.ok) reply.code(400);
    const fresh = loadPlayerById(p.id);
    return { ...res, ...(fresh ? { snapshot: buildSnapshot(fresh) } : {}) };
  });
  app.post('/host/living-npc/bounty/fulfill', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    const bountyId = typeof bodyObj(req).bountyId === 'string' ? String(bodyObj(req).bountyId).trim() : '';
    if (!bountyId) { reply.code(400); return { ok: false, error: 'bad_bounty_id' }; }
    const res = fulfillNpcBounty(p.id, bountyId);
    if (!res.ok) reply.code(400);
    const fresh = loadPlayerById(p.id);
    return { ...res, ...(fresh ? { snapshot: buildSnapshot(fresh) } : {}) };
  });
  app.post('/host/living-npc/craft', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    const b = bodyObj(req);
    const npcId = typeof b.npcId === 'string' ? b.npcId.trim() : '';
    const recipeId = typeof b.recipeId === 'string' ? b.recipeId.trim() : '';
    if (!npcId || !recipeId) { reply.code(400); return { ok: false, error: 'bad_craft_params' }; }
    const res = orderNpcCraft(p.id, npcId, recipeId);
    if (!res.ok) reply.code(400);
    const fresh = loadPlayerById(p.id);
    return { ...res, ...(fresh ? { snapshot: buildSnapshot(fresh) } : {}) };
  });

  /* ===== 活世界 NPC 三期互动（节令雅集赴会 · 名师请益指点 · 打听市井风闻） ===== */
  app.post('/host/living-npc/gathering/attend', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    const gatheringId = typeof bodyObj(req).gatheringId === 'string' ? String(bodyObj(req).gatheringId).trim() : '';
    if (!gatheringId) { reply.code(400); return { ok: false, error: 'bad_gathering_id' }; }
    const res = attendNpcGathering(p.id, gatheringId);
    if (!res.ok) reply.code(400);
    const fresh = loadPlayerById(p.id);
    return { ...res, ...(fresh ? { snapshot: buildSnapshot(fresh) } : {}) };
  });
  app.post('/host/living-npc/guidance', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    const npcId = typeof bodyObj(req).npcId === 'string' ? String(bodyObj(req).npcId).trim() : '';
    if (!npcId) { reply.code(400); return { ok: false, error: 'bad_npc_id' }; }
    const res = seekNpcGuidance(p.id, npcId);
    if (!res.ok) reply.code(400);
    const fresh = loadPlayerById(p.id);
    return { ...res, ...(fresh ? { snapshot: buildSnapshot(fresh) } : {}) };
  });
  app.post('/host/living-npc/rumor', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    const npcId = typeof bodyObj(req).npcId === 'string' ? String(bodyObj(req).npcId).trim() : '';
    if (!npcId) { reply.code(400); return { ok: false, error: 'bad_npc_id' }; }
    const res = await inquireNpcRumor(p.id, npcId);
    if (!res.ok) reply.code(400);
    const fresh = loadPlayerById(p.id);
    return { ...res, ...(fresh ? { snapshot: buildSnapshot(fresh) } : {}) };
  });

  /* ===== 活世界 NPC 五期互动（结伴出行沿途护持 · 帮派势力交涉介入） ===== */
  app.post('/host/living-npc/troupe/assist', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    const troupeId = typeof bodyObj(req).troupeId === 'string' ? String(bodyObj(req).troupeId).trim() : '';
    if (!troupeId) { reply.code(400); return { ok: false, error: 'bad_troupe_id' }; }
    const res = assistNpcTroupe(p.id, troupeId);
    if (!res.ok) reply.code(400);
    const fresh = loadPlayerById(p.id);
    return { ...res, ...(fresh ? { snapshot: buildSnapshot(fresh) } : {}) };
  });
  app.post('/host/living-npc/faction/intervene', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    const b = bodyObj(req);
    const opId = typeof b.opId === 'string' ? b.opId.trim() : '';
    const choiceRaw = typeof b.choice === 'string' ? b.choice.trim() : '';
    const choice: FactionOpChoice = choiceRaw === 'broker' || choiceRaw === 'oppose' ? choiceRaw : 'support';
    if (!opId) { reply.code(400); return { ok: false, error: 'bad_faction_op_id' }; }
    const res = interveneFactionOp(p.id, opId, choice);
    if (!res.ok) reply.code(400);
    const fresh = loadPlayerById(p.id);
    return { ...res, ...(fresh ? { snapshot: buildSnapshot(fresh) } : {}) };
  });
}
