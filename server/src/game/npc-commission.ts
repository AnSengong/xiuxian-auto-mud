import type { Player, WorldState, PlayerQuest } from '../domain/types.ts';
import type { BoundCandidateV1, QuestRecipeV1, RecipeDiagnostic, AIQuestSelectionV1 } from '../shared/quest-combination.ts';
import type { QuestProposal } from '../domain/quest-proposal.ts';
import { MAX_QUEST_LOG, canonicalQuest, rewardTextOf, locationReachable, questStateOf } from '../domain/quest-proposal.ts';
import { PRIVATE_QUEST_RECIPES, NPC_COMMISSION_TEXT_POOLS, npcCommissionRecipe, fieldInquiryRecipe, fieldHuntRecipe, itemHandoverRecipe, escortMeetRecipe, HANDOVER_ITEM_POOLS, handoverItemOfRecipe, type NpcCommissionTextPoolId, type HandoverItemPool, type HandoverItemPoolId } from '../domain/data/npc-commission-recipes.ts';
import { tableOf } from '../domain/data/explore-tables.ts';
import { opportunitiesOf } from '../domain/quest-opportunity.ts';
import { npcDefOf } from '../domain/npc-registry.ts';
/* ★ C2-52c：除害的目标只从**野外怪**里挑（试炼石傀 `locs: []`、秘境守关 / 压封印非致死，都不在其中） */
import { BEASTS, LOCATIONS } from '../domain/world-data.ts';
import { hashSeed, worldSeedOf } from '../domain/store.ts';
import { enemiesForPlayer, npcRankOf } from '../domain/enemy-catalog.ts';
import { hasUnfinishedQuestFrom } from '../domain/quest-entrust.ts';
import { ruleSideQuestPlansOf, ruleHuntProposalOf } from './quest-runner.ts';
import { SIDEQUEST_LOCATIONS, sideQuestCovers, aiSideQuestCooling, sideQuestPlanInvalidReason, type SideQuestPlan } from './sidequest-context.ts';
import { interactionForQuest } from '../domain/task-interaction.ts';

export interface NpcCommissionBundle {
  recipe: QuestRecipeV1;
  candidate: BoundCandidateV1;
  plan: { kind: 'npc_commission' | 'field_inquiry' | 'field_hunt' | 'item_delivery' | 'item_fetch' | 'escort_meet'; source: SideQuestPlan; targetId: string; targetLocation: string; issuerName: string; targetName: string };
}
export interface CommissionOffer { bundle: NpcCommissionBundle; text: AIQuestSelectionV1; source: 'rule' | 'ai' }
export type PreparedQuestProposal = QuestProposal & { commission?: CommissionOffer };

/** Separate closed adapter registry: a private recipe never enters the sect daily button/ledger. */
export function validateCommissionRecipes(raw: readonly unknown[]): { recipes: QuestRecipeV1[]; diagnostics: RecipeDiagnostic[] } {
  const counts = new Map<string, number>();
  for (const v of raw) if (v && typeof v === 'object' && typeof (v as QuestRecipeV1).recipeId === 'string') {
    const id = (v as QuestRecipeV1).recipeId; counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const recipes: QuestRecipeV1[] = [], diagnostics: RecipeDiagnostic[] = [];
  raw.forEach((v, index) => {
    const r = v as QuestRecipeV1, id = r?.recipeId;
    const reject = (code: RecipeDiagnostic['code']) => diagnostics.push({ index, recipeId: typeof id === 'string' ? id : undefined, code });
    if (id && counts.get(id)! > 1) { reject('DUPLICATE_RECIPE'); return; }
    if (!r || typeof r !== 'object' || typeof id !== 'string' || !/^[a-z][a-z0-9_]{0,63}$/.test(id) || !Number.isSafeInteger(r.revision) || r.revision < 1) { reject('INVALID_RECIPE'); return; }
    if (r.family === 'field_inquiry') {
      const kind = r.eligibilityPolicyId === 'opportunity:world_threshold' ? 'world_threshold' : r.eligibilityPolicyId === 'opportunity:faction_changed' ? 'faction_changed' : undefined;
      if (!kind || r.capabilityId !== 'field_search_return_v1') { reject('UNSUPPORTED_CAPABILITY'); return; }
      const expected = fieldInquiryRecipe(id, kind, r.revision);
      if (Object.keys(r).length !== Object.keys(expected).length || Object.entries(expected).some(([k, val]) => (r as unknown as Record<string, unknown>)[k] !== val)) { reject('INVALID_RECIPE'); return; }
      recipes.push({ ...r }); return;
    }
    if (r.family === 'item_delivery' || r.family === 'item_fetch') {
      /* ★ C2-52c：送物 / 取物 —— **同一个能力的两个方向**；托付物由配方行写的**池名**决定 */
      const kind = r.eligibilityPolicyId === 'opportunity:relation_band' ? 'relation_band'
        : r.eligibilityPolicyId === 'opportunity:knowledge_changed' ? 'knowledge_changed' : undefined;
      if (r.capabilityId !== 'item_handover_v1') { reject('UNSUPPORTED_CAPABILITY'); return; }
      const pool = typeof r.stepPoolId === 'string' ? r.stepPoolId.slice(r.stepPoolId.indexOf(':') + 1) : '';
      if (!kind || !Object.hasOwn(HANDOVER_ITEM_POOLS, pool)) { reject('INVALID_RECIPE'); return; }
      const expected = itemHandoverRecipe(id, r.family, kind, pool as HandoverItemPoolId, r.revision);
      if (Object.keys(r).length !== Object.keys(expected).length || Object.entries(expected).some(([k, val]) => (r as unknown as Record<string, unknown>)[k] !== val)) { reject('INVALID_RECIPE'); return; }
      recipes.push({ ...r }); return;
    }
    if (r.family === 'escort_meet') {
      /* ★ C2-52c：护送（会合弱化版）—— 由头与调查 / 除害同一套（那一带不太平 / 势力有变） */
      const kind = r.eligibilityPolicyId === 'opportunity:world_threshold' ? 'world_threshold'
        : r.eligibilityPolicyId === 'opportunity:faction_changed' ? 'faction_changed' : undefined;
      if (!kind || r.capabilityId !== 'escort_meet_v1') { reject('UNSUPPORTED_CAPABILITY'); return; }
      const expected = escortMeetRecipe(id, kind, r.revision);
      if (Object.keys(r).length !== Object.keys(expected).length || Object.entries(expected).some(([k, val]) => (r as unknown as Record<string, unknown>)[k] !== val)) { reject('INVALID_RECIPE'); return; }
      recipes.push({ ...r }); return;
    }
    if (r.family === 'field_hunt') {
      /* ★ C2-52c：野外除害 —— 由头同样是既有机会（那一带不太平 / 势力有变） */
      const kind = r.eligibilityPolicyId === 'opportunity:world_threshold' ? 'world_threshold'
        : r.eligibilityPolicyId === 'opportunity:faction_changed' ? 'faction_changed' : undefined;
      if (!kind || r.capabilityId !== 'field_hunt_v1') { reject('UNSUPPORTED_CAPABILITY'); return; }
      const expected = fieldHuntRecipe(id, kind, r.revision);
      if (Object.keys(r).length !== Object.keys(expected).length || Object.entries(expected).some(([k, val]) => (r as unknown as Record<string, unknown>)[k] !== val)) { reject('INVALID_RECIPE'); return; }
      recipes.push({ ...r }); return;
    }
    if (r.family !== 'npc_commission' || r.capabilityId !== 'npc_talk_return_v1') { reject('UNSUPPORTED_CAPABILITY'); return; }
    const kind = r.eligibilityPolicyId === 'opportunity:relation_band' ? 'relation_band'
      : r.eligibilityPolicyId === 'opportunity:knowledge_changed' ? 'knowledge_changed' : undefined;
    if (!kind) { reject('INVALID_RECIPE'); return; }
    if (!Object.hasOwn(NPC_COMMISSION_TEXT_POOLS, r.fallbackTextPoolId)) { reject('INVALID_RECIPE'); return; }
    const expected = npcCommissionRecipe(id, kind, r.revision, r.fallbackTextPoolId as NpcCommissionTextPoolId);
    if (Object.keys(r).length !== Object.keys(expected).length || Object.entries(expected).some(([k, val]) => (r as unknown as Record<string, unknown>)[k] !== val)) { reject('INVALID_RECIPE'); return; }
    recipes.push({ ...r });
  });
  return { recipes, diagnostics };
}

/**
 * ★ **C2-52c：除害的计划源**（只有 `field_hunt` 这一族用它；纯读，不发布、不消费机会）。
 *
 * 三处口径（AnSen 2026-10-08；2026-10-15 改为按玩家境界动态挑怪，不再写死六种）：
 *   ① 怪**只取野外普通怪** —— 候选 = `enemy-catalog.enemiesForPlayer`（强度阶落在玩家阶 [-3, +1]、有现有出没地、玩家进得去），
 *      带顺序的确定性洗牌（玩家 × 发布者）让同一境界的玩家也不总被托同一种怪；
 *      试炼石傀、秘境守关 / 压封印、首领 / 守点精英依旧**不可能进**（目录里不收；后两者非致死战斗不产击杀事实）；
 *   ② 出没地取该怪**现有出没地里玩家进得去且可达**的那一处（不再限制在 13 个旧地点里，新区域的怪也能托）；
 *   ②′ **发布者配得上这只怪**：怪的强度阶 ≤ 发布者自身强度阶 + `HUNT_ISSUER_REACH`（凡人只管得了山脚下的狼与猪；
 *      高阶怪的活只能由同阶或更高的人、或宗门告示栏发布，见 `commission-board`）；
 *   ③ 由头仍走既有机会（"那一带不太平"）—— 除害**不另造机会种类**，也就不碰世界演化那条链。
 *
 * 只取**第一种**能凑出可行计划的怪（不把六种 × 所有机会的组合全铺开）；发布者已有一件没结的委托
 * ⇒ 与另两族同一条口径：不再发。
 */
/** 发布者能托付的怪的强度阶上限 = 他自己的强度阶 + 这个余量（候选值：略高于自身，知道一点"再往上"的传闻） */
export const HUNT_ISSUER_REACH = 4;

function huntPlansFor(
  world: WorldState, player: Player, issuerId: string
): Array<{ opportunityKey: string; expiresAt: number; proposal: QuestProposal }> {
  const plans: Array<{ opportunityKey: string; expiresAt: number; proposal: QuestProposal }> = [];
  if (hasUnfinishedQuestFrom(player, issuerId, world)) return plans;
  const publisher = { id: issuerId, name: npcDefOf(world, issuerId)?.name ?? issuerId };
  const salt = hashSeed(worldSeedOf(world), 'hunt-target', player.id, issuerId);
  const issuerRank = npcRankOf(npcDefOf(world, issuerId)?.realm ?? 0);
  const foes = enemiesForPlayer(player, { tier: 'normal' }).filter((e) => e.rank <= issuerRank + HUNT_ISSUER_REACH)
    .map((e) => ({ e, k: hashSeed(salt, e.key) >>> 0 })).sort((a, b) => a.k - b.k || (a.e.key < b.e.key ? -1 : 1)).map((x) => x.e);
  for (const foe of foes) {
    const beast = BEASTS.find((b) => b.key === foe.key);
    const loc = foe.locs.find((l) => !!LOCATIONS[l] && locationReachable(player.loc, l, LOCATIONS));
    if (!beast || !loc) continue;
    for (const opp of opportunitiesOf(world)) {
      if (opp.expiresAt <= world.tick) continue;
      if (opp.sourceNpcId !== issuerId && opp.location !== world.npc[issuerId]?.loc) continue;
      const proposal = ruleHuntProposalOf(world, player, opp, publisher, { key: beast.key, name: beast.name, loc });
      if (proposal) plans.push({ opportunityKey: opp.key, expiresAt: opp.expiresAt, proposal });
    }
    if (plans.length) break;      /* 第一种凑得出计划的怪就够了 */
  }
  return plans;
}

/**
 * ★ C2-52c：从配方行取回**托付物池**那一行（配方行只写池名；查不到 ⇒ `null`，调用方跳过这个配方）。
 * 送物与取物共用同一张池表（`HANDOVER_ITEM_POOLS`），差别只在**方向**（由 `recipe.family` 决定）。
 */
function handoverPoolOf(recipe: QuestRecipeV1): HandoverItemPool | null {
  const bare = recipe.stepPoolId.slice(recipe.stepPoolId.indexOf(':') + 1);
  return (HANDOVER_ITEM_POOLS as Record<string, HandoverItemPool>)[bare] ?? null;
}

/** Read-only genuine needs. No synthetic family relabeling, quotas, AI or publication. */
export function listCommissionCandidates(world: WorldState, player: Player, issuerId: string, now: number,
  raw: readonly unknown[] = PRIVATE_QUEST_RECIPES): NpcCommissionBundle[] {
  if (!Number.isSafeInteger(now) || now < 0 || !Number.isSafeInteger(now + 60000) ||
      player.flags.offer || player.flags.encounter || (player.flags.questLog ?? []).filter(q => ['offered', 'active'].includes(questStateOf(world, player, q))).length >= MAX_QUEST_LOG ||
      !sideQuestCovers(world, issuerId) || aiSideQuestCooling(world, player, issuerId) || world.npc[issuerId]?.loc !== player.loc) return [];
  const out: NpcCommissionBundle[] = [], issuerName = npcDefOf(world, issuerId)?.name ?? issuerId;
  const recipes = validateCommissionRecipes(raw).recipes;
  const sources = ruleSideQuestPlansOf(world, player, issuerId, SIDEQUEST_LOCATIONS);
  /* ★ C2-52c：除害的计划走**自己那一条**（怪白名单 + 出没地可达），与另两族并列、互不干扰 */
  const huntSources = recipes.some((r) => r.family === 'field_hunt') ? huntPlansFor(world, player, issuerId) : [];
  for (const recipe of recipes) {
    const hunt = recipe.family === 'field_hunt';
    const field = recipe.family === 'field_inquiry';
    /* ★ C2-52c：送物 / 取物 —— 目标与寻人回话一样是**人**（都走 talk 计划），差别在交接方向 */
    const handover = recipe.family === 'item_delivery' || recipe.family === 'item_fetch';
    /* ★ C2-52c：护送（会合弱化版）—— 目标是**地点**（去到那里会合），与短程调查同型但**不要求可搜表** */
    const escort = recipe.family === 'escort_meet';
    const atPlace = field || escort;
    for (const source of (hunt ? huntSources : sources)) {
      const obj = source.proposal.objectives[0]!;
      const okObjective = hunt ? obj.kind === 'defeat' && !!obj.targetId
        : atPlace ? obj.kind === 'go' && !!obj.locId
          : obj.kind === 'talk' && !!obj.targetId;
      if (!okObjective) continue;
      const targetId = (atPlace ? obj.locId : obj.targetId)!;
      const targetName = hunt ? (BEASTS.find((b) => b.key === targetId)?.name ?? targetId)
        : atPlace ? LOCATIONS[targetId]?.name : npcDefOf(world, targetId)?.name ?? targetId;
      /* 除害的目标是**怪**、不是地点人物：地点取计划里那处出没地（involvedLocations[0]，由 ruleHuntProposalOf 写下） */
      const targetLocation = hunt ? source.proposal.involvedLocations[0] : atPlace ? targetId : world.npc[targetId]?.loc;
      const opp = opportunitiesOf(world).find(o => o.key === source.opportunityKey);
      if (!targetLocation || !targetName || !LOCATIONS[targetLocation] || !opp || sideQuestPlanInvalidReason(world, player, source)) continue;
      /* 短程调查要求"那处能细搜"；**护送只要求那处真实且可达**（会合地点不必有可搜表） */
      if (field && !tableOf(targetLocation)) continue;
      if ((field || escort || hunt) && !locationReachable(player.loc, targetLocation, LOCATIONS)) continue;
      if (recipe.eligibilityPolicyId !== `opportunity:${opp.kind}`) continue;
      const snapshotRef = JSON.stringify([player.id, issuerId, source.opportunityKey, world.tick, targetId, targetLocation]);
      /* 显式收窄：`recipe.family` 的静态类型含 `sect_daily`，而这一分支已经排除了它 */
      const familyOf: 'npc_commission' | 'field_inquiry' | 'field_hunt' | 'item_delivery' | 'item_fetch' | 'escort_meet' =
        hunt ? 'field_hunt' : field ? 'field_inquiry' : escort ? 'escort_meet'
          : handover ? (recipe.family as 'item_delivery' | 'item_fetch') : 'npc_commission';
      const pool = handover ? handoverPoolOf(recipe) : null;
      if (handover && !pool) continue;                     /* 池名没登记 ⇒ 不发（校验器那一关也拦了） */
      const facts = escort ? ['会合护送', `在${LOCATIONS[targetLocation]!.name}会合`, `向${issuerName}回报`,
        rewardTextOf(source.proposal.allowedRewardTags)] : handover
        /*
         * ⚠️ **每一条保护事实都必须是规则模板里的逐字子串**（`validateQuestSelection` 的判据就是
         * `all.includes(fact)`）——所以这里刻意用**短片段**（物名 / "地点+人" / "向谁取来"），
         * 不写"把X交给Y"这种长句：模板里为了通顺会插"这件""的"等字，长句就不再是子串了。
         */
        ? [pool!.title, pool!.item,
          recipe.family === 'item_delivery'
            ? `${LOCATIONS[targetLocation]!.name}的${targetName}`
            : `向${targetName}取来`,
          `向${issuerName}回报`, rewardTextOf(source.proposal.allowedRewardTags)]
        : [hunt ? '野外除害' : field ? '短程调查' : '寻人回话',
          hunt ? `在${LOCATIONS[targetLocation]!.name}击杀${targetName}` : field ? `在${targetName}细搜` : `与${targetName}交谈`,
          `向${issuerName}回报`, rewardTextOf(source.proposal.allowedRewardTags)];
      out.push({ recipe, plan: { kind: familyOf, source, targetId, targetLocation, issuerName, targetName },
        candidate: { candidateId: JSON.stringify([recipe.recipeId, recipe.revision, snapshotRef]), recipeId: recipe.recipeId,
          revision: recipe.revision, family: familyOf, scope: { playerId: player.id },
          /* ★ C2-52c：除害 / 地点型（调查、护送）的"目标"不是人 ⇒ `targetIds` 为空 */
          binding: { issuerId, targetIds: hunt || atPlace ? [] : [targetId], locationIds: [player.loc, targetLocation] },
          stepPlanId: recipe.stepPoolId, rewardQuoteId: recipe.rewardPolicyId, protectedFacts: facts,
          expiresAt: now + 60000, snapshotRef } });
    }
  }
  return out;
}

export function commissionSeed(world: WorldState, player: Player, issuerId: string): number {
  return hashSeed(worldSeedOf(world), world.day, player.id, issuerId, 'npc_commission');
}
export function commissionTemplate(b: NpcCommissionBundle): AIQuestSelectionV1 {
  if (b.plan.kind === 'field_inquiry') return { schemaVersion: 1, candidateId: b.candidate.candidateId, title: '短程调查',
    premise: `请在${b.plan.targetName}细搜，再向${b.plan.issuerName}回报；酬谢：${rewardTextOf(b.plan.source.proposal.allowedRewardTags)}。`,
    stepTexts: [`到${b.plan.targetName}，在${b.plan.targetName}细搜`, `向${b.plan.issuerName}回报`] };
  /* ★ C2-52c：野外除害的规则模板（措辞由规则给；AI 只在这之上改说法，失败即回退这一份） */
  if (b.plan.kind === 'field_hunt') return { schemaVersion: 1, candidateId: b.candidate.candidateId, title: '野外除害',
    premise: `请在${LOCATIONS[b.plan.targetLocation]!.name}一带除掉${b.plan.targetName}，再向${b.plan.issuerName}回报；酬谢：${rewardTextOf(b.plan.source.proposal.allowedRewardTags)}。`,
    stepTexts: [`到${LOCATIONS[b.plan.targetLocation]!.name}，击杀${b.plan.targetName}`, `向${b.plan.issuerName}回报`] };
  /* ★ C2-52c：护送（会合弱化版）—— 两步只说"去到那里会合 / 回来回报"（真跟随不做） */
  if (b.plan.kind === 'escort_meet') {
    const locName = LOCATIONS[b.plan.targetLocation]!.name;
    return { schemaVersion: 1, candidateId: b.candidate.candidateId, title: '会合护送',
      premise: `请在${locName}会合，再向${b.plan.issuerName}回报；酬谢：${rewardTextOf(b.plan.source.proposal.allowedRewardTags)}。`,
      stepTexts: [`到${locName}会合`, `向${b.plan.issuerName}回报`] };
  }
  /* ★ C2-52c：送物 / 取物 —— 标题与三段措辞来自**托付物池**那一行（配方行只写池名） */
  if (b.plan.kind === 'item_delivery' || b.plan.kind === 'item_fetch') {
    const hp = handoverPoolOf(b.recipe);
    if (hp) {
      const locName = LOCATIONS[b.plan.targetLocation]!.name;
      const deliver = b.plan.kind === 'item_delivery';
      return { schemaVersion: 1, candidateId: b.candidate.candidateId, title: hp.title,
        premise: `${hp.premisePrefix}${deliver
          ? `把这件${hp.item}交给${locName}的${b.plan.targetName}`
          : `到${locName}向${b.plan.targetName}取来${hp.item}`}，再向${b.plan.issuerName}回报；酬谢：${rewardTextOf(b.plan.source.proposal.allowedRewardTags)}。`,
        stepTexts: [
          `${hp.targetPrefix}${deliver
            ? `到${locName}，把${hp.item}交给${b.plan.targetName}`
            : `到${locName}，向${b.plan.targetName}取来${hp.item}`}`,
          `${hp.returnPrefix}向${b.plan.issuerName}回报`
        ] };
    }
  }
  const pool = NPC_COMMISSION_TEXT_POOLS[b.recipe.fallbackTextPoolId as NpcCommissionTextPoolId];
  return { schemaVersion: 1, candidateId: b.candidate.candidateId, title: pool.title,
    premise: `${pool.premisePrefix}与${b.plan.targetName}交谈，再向${b.plan.issuerName}回报；酬谢：${rewardTextOf(b.plan.source.proposal.allowedRewardTags)}。`,
    stepTexts: [`${pool.targetPrefix}到${LOCATIONS[b.plan.targetLocation]!.name}找人，与${b.plan.targetName}交谈`, `${pool.returnPrefix}向${b.plan.issuerName}回报`] };
}

/** Caller holds the offer server-side. At landing, recheck need, scope, whitelist, target and quotas. */
export function commissionInvalidReason(world: WorldState, player: Player, offer: CommissionOffer, now: number): string | null {
  const b = offer.bundle;
  if (b.candidate.scope.playerId !== player.id) return 'wrong_player';
  if (b.candidate.expiresAt <= now) return 'candidate_expired';
  if (player.flags.offer || player.flags.encounter || (player.flags.questLog ?? []).filter(q => ['offered', 'active'].includes(questStateOf(world, player, q))).length >= MAX_QUEST_LOG) return 'player_busy';
  return sideQuestPlanInvalidReason(world, player, b.plan.source);
}

/** After the existing applyQuestProposal succeeds, lock prose/plan on that exact new quest. */
export function lockCommissionQuest(quest: PlayerQuest, offer: CommissionOffer, player: Player): PlayerQuest {
  const b = offer.bundle;
  const locked = canonicalQuest({ ...quest, combination: { recipeId: b.recipe.recipeId, revision: b.recipe.revision,
    family: b.plan.kind, opportunityKey: b.plan.source.opportunityKey, targetId: b.plan.targetId,
    title: offer.text.title, stepTexts: [...offer.text.stepTexts], stage: 0,
    targetTalks: player.flags.talked[b.plan.targetId] ?? 0, issuerTalks: player.flags.talked[quest.issuerNpcId] ?? 0 } });
  return canonicalQuest({ ...locked, interaction: interactionForQuest(locked) ?? locked.interaction });
}
