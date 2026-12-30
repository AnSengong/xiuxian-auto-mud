/**
 * 活世界 NPC 二期交互服务（纯规则 + SQLite 单事务原子提交，零 LLM）：
 * 1. **NPC 间恩怨调停 / 选边站队**（`mediateNpcConflict`）：
 *    - `mediate`（劝和调停）：经 `checkAttr('insight', 12)` 检定，成则化解纠纷、双方 `ties.trust +2`、
 *      玩家与双方各增交情 +3 并留传记 `npc_mediate`；未成仍得温和周旋之情 +1；
 *    - `side_a` / `side_b`（选边助威）：偏向一方交情 +4 / 信任 +2，另一方交情 -3、心绪 -2，双方 `ties.trust -1`。
 * 2. **交付实体缺料悬赏**（`fulfillNpcBounty`）：
 *    - 校验同地、NPC 存活清醒、背包足量，原子扣物 → 经 `grantInTransaction` 发灵石 →
 *      补满 NPC 商铺库存（+25）、物品记入 `notableItems`、提振心绪 +2、增进羁绊 +4 与传记 `npc_bounty`。
 * 3. **向药师/铁匠/道士带料定制**（`orderNpcCraft`）：
 *    - 校验配方归属、交情门槛、原料与工费（含熟客与心绪折扣）、每日每人每匠师上限 2 次；
 *    - 原子扣原料与灵石 → 经 `grantInTransaction` 发放成品（满包自动转待领收据）→
 *      给匠师实体账本加灵石与提振心绪 +1，并记入传记 `npc_craft`。
 * 4. **只读聚合视图**（`livingNpcWorldViewOf`、`npcCraftAndBountyViewFor`）：
 *    - 严守认人脱敏与防剧透边界，供场景头卡、NPC 快捷卡与 `/api/host/living-npc/world` 消费。
 */
import { getDb, transaction } from '../../db/driver.ts';
import { appendEventsWithIds } from '../../db/repositories/event-repo.ts';
import { rememberEntryOnce } from '../../db/repositories/llm-world-state-repo.ts';
import { loadPlayerById, savePlayer } from '../../db/repositories/player-repo.ts';
import { saveWorldDelta } from '../../db/repositories/world-repo.ts';
import { displayNameOf, maskNarration, unknownNamePairs } from '../../domain/acquaintance.ts';
import { worldModulesSnapshot } from '../../shared/world-modules.ts';
import { playerAgeViewOf } from '../../domain/age-lifespan.ts';
import { checkAttr } from '../../domain/check.ts';
import { itemCount, removeItem } from '../../domain/store.ts';
import { LOCATIONS } from '../../domain/world-data.ts';
import { npcDefOf } from '../../domain/npc-registry.ts';
import { isNpcAliveAt } from '../../domain/personality.ts';
import { hiddenAsleep } from '../../domain/npc-schedule.ts';
import { normalizeRelationVec, relationOf, serializeRelation } from '../../domain/relations.ts';
import { recordTie } from '../../domain/npc-ties.ts';
import {
  activeRumorsOf,
  craftRecipesForNpc,
  isLivingNpcPluginEnabled,
  moodPriceOffsetPercent,
  mutateNpcEntity,
  openBountiesOf,
  openConflictsOf,
  recordNpcNotableItem,
  shiftNpcMood,
  stage2StateOf,
  successionsOf,
  touchStage2State,
  type CraftRecipeSpec,
  type NpcConflictRecord,
  type NpcCraftBounty
} from '../../domain/living-npc/index.ts';
import type { Player, WorldState } from '../../domain/types.ts';
import { recordBondLedgerInTx } from '../npc-bonds.ts';
import { grantInTransaction } from '../reward-service.ts';
import { world } from '../runtime.ts';
import { schedulePolishChronicleAndEvent } from './plugins/living-npc-voice.ts';
import { livingNpcStage3WorldViewOf } from './stage3-services.ts';
import { livingNpcStage5WorldViewOf } from './stage5-services.ts';

export const DAILY_CRAFT_LIMIT_PER_NPC = 2;

function applyRelationDeltaInTx(
  w: WorldState,
  p: Player,
  npcId: string,
  delta: number,
  trustDelta: number,
  eventKind: 'coop' | 'rival_clash' | 'gift',
  reason: string,
  factEventId: number,
  idempotencyKey: string,
  afterCommit: Array<() => void>
): void {
  const st = w.npc[npcId];
  if (!st) return;
  const db = getDb();
  const row = db.prepare('SELECT relation FROM world_npcs WHERE id=?').get(npcId) as { relation?: string } | undefined;
  const relMap: Record<string, unknown> = row?.relation ? JSON.parse(String(row.relation)) : { ...(st.relation ?? {}) };
  const cur = normalizeRelationVec(relMap[p.id] ?? st.relation?.[p.id]);
  const nextVec = {
    ...cur,
    score: Math.max(-100, Math.min(100, cur.score + delta)),
    familiarity: Math.max(0, Math.min(100, cur.familiarity + 1)),
    trust: Math.max(-100, Math.min(100, cur.trust + trustDelta)),
    affinity: Math.max(-100, Math.min(100, cur.affinity + Math.trunc(delta / 2)))
  };
  relMap[p.id] = nextVec;
  db.prepare('UPDATE world_npcs SET relation=? WHERE id=?').run(serializeRelation(relMap as never), npcId);
  recordBondLedgerInTx(w, {
    playerId: p.id,
    npcId,
    eventKind,
    delta,
    scoreBefore: cur.score,
    scoreAfter: nextVec.score,
    reason,
    factEventId,
    idempotencyKey
  }, afterCommit);
  afterCommit.push(() => {
    if (w.npc[npcId]) {
      w.npc[npcId]!.relation = { ...(w.npc[npcId]!.relation ?? {}), [p.id]: nextVec };
    }
  });
}

/** 计算定制工费（含熟客与心绪温和折扣）。 */
export function craftFeeFor(w: WorldState, p: Player, npcId: string, recipe: CraftRecipeSpec): number {
  const st = w.npc[npcId];
  if (!st) return recipe.baseFee;
  const score = relationOf(st, p.id).score;
  const relPct = score >= 10 ? 85 : score >= 4 ? 92 : 100;
  const moodOffset = isLivingNpcPluginEnabled(w, 'mood_and_goals') ? moodPriceOffsetPercent(st.mood) : 0;
  const pct = Math.max(80, Math.min(108, relPct + moodOffset));
  return Math.max(1, Math.ceil(recipe.baseFee * pct / 100));
}

function dailyCraftCount(playerId: string, npcId: string, day: number): number {
  const row = getDb().prepare(
    "SELECT COUNT(*) AS c FROM reward_receipts WHERE player_id=? AND idempotency_key LIKE ?"
  ).get(playerId, `craft:${playerId}:${npcId}:d${day}:%`) as { c?: number } | undefined;
  return Number(row?.c ?? 0);
}

/* ============================================================================
 * 一、NPC 间恩怨调停 / 选边站队
 * ========================================================================== */

export type ConflictStance = 'mediate' | 'side_a' | 'side_b';

export function mediateNpcConflict(
  playerId: string,
  conflictId: string,
  stance: ConflictStance
): { ok: boolean; error?: string; text?: string; status?: NpcConflictRecord['status']; checkSummary?: string } {
  const w = world();
  if (!isLivingNpcPluginEnabled(w, 'npc_rivalry')) {
    return { ok: false, error: 'plugin_disabled', text: 'NPC 恩怨调停插件当前未开启。' };
  }
  const afterCommit: Array<() => void> = [];
  const res = transaction(() => {
    const p = loadPlayerById(playerId);
    if (!p) return { ok: false as const, error: 'player_not_found', text: '角色不存在。' };
    const conflict = stage2StateOf(w).conflicts.find(c => c.id === conflictId);
    if (!conflict || conflict.status !== 'open') {
      return { ok: false as const, error: 'conflict_not_open', text: '这桩纠纷已经了结或散去了。' };
    }
    if (p.loc !== conflict.loc) {
      const locName = LOCATIONS[conflict.loc]?.name ?? conflict.loc;
      return { ok: false as const, error: 'wrong_location', text: `须亲至「${locName}」当面介入此事。` };
    }
    if (!isNpcAliveAt(w, conflict.npcA) || !isNpcAliveAt(w, conflict.npcB)) {
      return { ok: false as const, error: 'npc_unavailable', text: '当事人物已不在世或已离去。' };
    }

    const nameA = displayNameOf(w, p, conflict.npcA);
    const nameB = displayNameOf(w, p, conflict.npcB);
    const locName = LOCATIONS[conflict.loc]?.name ?? '此地';
    let text = '';
    let nextStatus: NpcConflictRecord['status'] = 'mediated';
    let checkSummary: string | undefined;
    let polishInfo: { entryId: string; factId: number; npcName: string; otherName: string; loc: string } | null = null;

    if (stance === 'mediate') {
      const chk = checkAttr(p, 'insight', 12, `mediate:${conflict.id}:${p.id}`);
      const okCheck = chk.outcome === 'success' || chk.outcome === 'crit_success' || chk.outcome === 'partial';
      checkSummary = `悟性检定 ${chk.total}/${chk.dc}`;
      nextStatus = 'mediated';
      text = okCheck
        ? `你在${locName}从容折中劝解，${nameA}与${nameB}各自松口罢手，两下皆承了你的情（${checkSummary}）。`
        : `你在${locName}费了番口舌劝和，${nameA}与${nameB}虽仍余气未消，却也给面子暂且各退一步（${checkSummary}）。`;
      const factId = appendEventsWithIds(w, [{
        t: 'good', actor: p.id, loc: p.loc, audience: 'scene', npcId: conflict.npcA, memo: true, text
      }]).ids[0]!;
      const entryId = `med_${conflict.id}_${p.id}`;
      polishInfo = { entryId, factId, npcName: nameA, otherName: nameB, loc: p.loc };
      const bondGain = okCheck ? 3 : 1;
      applyRelationDeltaInTx(w, p, conflict.npcA, bondGain, 1, 'coop', `出面调停与${nameB}的纠纷`, factId, `med:${conflict.id}:${p.id}:a`, afterCommit);
      applyRelationDeltaInTx(w, p, conflict.npcB, bondGain, 1, 'coop', `出面调停与${nameA}的纠纷`, factId, `med:${conflict.id}:${p.id}:b`, afterCommit);
      rememberEntryOnce(p.id, {
        id: entryId,
        tick: w.tick, day: w.day,
        title: `居中调停 · ${nameA}与${nameB}`,
        body: text, factId, subjectId: conflict.npcA, eventType: 'npc_mediate',
        playerAge: playerAgeViewOf(p, w.day).ageYears
      });
      afterCommit.push(() => {
        conflict.status = nextStatus;
        conflict.resolvedByPlayerId = p.id;
        conflict.resolvedDay = w.day;
        touchStage2State(w);
        recordTie(w, conflict.npcA, conflict.npcB, { fam: 1, trust: okCheck ? 2 : 1 }, w.tick);
        shiftNpcMood(w, conflict.npcA, 2);
        shiftNpcMood(w, conflict.npcB, 2);
      });
    } else {
      const favoredId = stance === 'side_a' ? conflict.npcA : conflict.npcB;
      const rivalId = stance === 'side_a' ? conflict.npcB : conflict.npcA;
      const favoredName = stance === 'side_a' ? nameA : nameB;
      const rivalName = stance === 'side_a' ? nameB : nameA;
      nextStatus = stance === 'side_a' ? 'sided_a' : 'sided_b';
      text = `你在${locName}旗帜鲜明地替${favoredName}说话，${rivalName}冷哼一声拂袖而去；${favoredName}向你郑重抱拳致谢。`;
      const factId = appendEventsWithIds(w, [{
        t: 'sys', actor: p.id, loc: p.loc, audience: 'scene', npcId: favoredId, memo: true, text
      }]).ids[0]!;
      const entryId = `side_${conflict.id}_${p.id}`;
      polishInfo = { entryId, factId, npcName: favoredName, otherName: rivalName, loc: p.loc };
      applyRelationDeltaInTx(w, p, favoredId, 4, 2, 'coop', `在纠纷中力挺相助`, factId, `side:${conflict.id}:${p.id}:fav`, afterCommit);
      applyRelationDeltaInTx(w, p, rivalId, -3, -2, 'rival_clash', `在纠纷中偏袒${favoredName}`, factId, `side:${conflict.id}:${p.id}:riv`, afterCommit);
      rememberEntryOnce(p.id, {
        id: entryId,
        tick: w.tick, day: w.day,
        title: `江湖站队 · 力挺${favoredName}`,
        body: text, factId, subjectId: favoredId, eventType: 'npc_mediate',
        playerAge: playerAgeViewOf(p, w.day).ageYears
      });
      afterCommit.push(() => {
        conflict.status = nextStatus;
        conflict.resolvedByPlayerId = p.id;
        conflict.resolvedDay = w.day;
        touchStage2State(w);
        recordTie(w, conflict.npcA, conflict.npcB, { trust: -1 }, w.tick);
        shiftNpcMood(w, favoredId, 2);
        shiftNpcMood(w, rivalId, -2);
      });
    }

    return { ok: true as const, text, status: nextStatus, polishInfo, ...(checkSummary ? { checkSummary } : {}) };
  }, true);

  for (const fn of afterCommit) fn();
  if (res.ok) {
    saveWorldDelta(w);
    if (res.polishInfo) {
      void schedulePolishChronicleAndEvent({
        playerId,
        entryId: res.polishInfo.entryId,
        factId: res.polishInfo.factId,
        scene: 'conflict_resolve',
        loc: res.polishInfo.loc,
        npcName: res.polishInfo.npcName,
        otherName: res.polishInfo.otherName,
        ruleText: res.text
      });
    }
    return { ok: true, text: res.text, status: res.status, ...(res.checkSummary ? { checkSummary: res.checkSummary } : {}) };
  }
  return res;
}

/* ============================================================================
 * 二、交付实体缺料悬赏
 * ========================================================================== */

export function fulfillNpcBounty(
  playerId: string,
  bountyId: string
): { ok: boolean; error?: string; text?: string; rewardStones?: number } {
  const w = world();
  if (!isLivingNpcPluginEnabled(w, 'npc_craft_service')) {
    return { ok: false, error: 'plugin_disabled', text: '实体缺料悬赏插件当前未开启。' };
  }
  const afterCommit: Array<() => void> = [];
  const res = transaction(() => {
    const p = loadPlayerById(playerId);
    if (!p) return { ok: false as const, error: 'player_not_found', text: '角色不存在。' };
    const bounty = stage2StateOf(w).bounties.find(b => b.id === bountyId);
    if (!bounty || bounty.status !== 'open') {
      return { ok: false as const, error: 'bounty_not_open', text: '这单悬赏已有人交付或已过期。' };
    }
    const st = w.npc[bounty.npcId];
    const def = npcDefOf(w, bounty.npcId);
    if (!st || !def || !isNpcAliveAt(w, bounty.npcId, p.loc) || hiddenAsleep(w, p, bounty.npcId)) {
      return { ok: false as const, error: 'npc_unavailable', text: '须与悬赏人同处一地且对方醒着方可交付。' };
    }
    if (itemCount(p, bounty.itemName) < bounty.count) {
      return { ok: false as const, error: 'missing_materials', text: `行囊中「${bounty.itemName}」不足 ${bounty.count} 份。` };
    }

    removeItem(p, bounty.itemName, bounty.count);
    const grant = grantInTransaction(
      p,
      `bounty:${bounty.id}:${p.id}`,
      { stones: bounty.rewardStones, reason: `交付${def.name}缺料悬赏（${bounty.itemName}×${bounty.count}）` },
      w.tick
    );
    if (!grant.ok) return { ok: false as const, error: grant.error ?? 'grant_failed', text: '悬赏结算失败。' };
    savePlayer(p);

    const npcName = displayNameOf(w, p, bounty.npcId);
    const text = `你将「${bounty.itemName}」×${bounty.count}如数交予${npcName}解了燃眉之急，对方大喜付酬 ${bounty.rewardStones} 灵石（交情 +4，信任 +2）。`;
    const factId = appendEventsWithIds(w, [{
      t: 'good', actor: p.id, npcId: bounty.npcId, loc: p.loc, audience: 'self', memo: true, text
    }]).ids[0]!;
    applyRelationDeltaInTx(w, p, bounty.npcId, 4, 2, 'coop', `交付缺料悬赏「${bounty.itemName}」`, factId, `bty_bond:${bounty.id}:${p.id}`, afterCommit);
    rememberEntryOnce(p.id, {
      id: `bty_${bounty.id}_${p.id}`,
      tick: w.tick, day: w.day,
      title: `解囊交料 · ${npcName}`,
      body: text, factId, subjectId: bounty.npcId, eventType: 'npc_bounty',
      playerAge: playerAgeViewOf(p, w.day).ageYears
    });

    afterCommit.push(() => {
      bounty.status = 'fulfilled';
      bounty.fulfilledByPlayerId = p.id;
      bounty.fulfilledDay = w.day;
      touchStage2State(w);
      recordNpcNotableItem(w, bounty.npcId, bounty.itemName, -Math.min(20, Math.round(bounty.rewardStones / 3)));
      mutateNpcEntity(w, bounty.npcId, (rec) => {
        if (rec.shopStock !== undefined) rec.shopStock = Math.min(100, rec.shopStock + 25);
      });
      shiftNpcMood(w, bounty.npcId, 2);
    });

    return { ok: true as const, text, rewardStones: bounty.rewardStones };
  }, true);

  for (const fn of afterCommit) fn();
  if (res.ok) saveWorldDelta(w);
  return res;
}

/* ============================================================================
 * 三、向药师 / 铁匠 / 道士带料定制
 * ========================================================================== */

export function orderNpcCraft(
  playerId: string,
  npcId: string,
  recipeId: string
): { ok: boolean; error?: string; text?: string; outputItem?: string; fee?: number; pending?: boolean } {
  const w = world();
  if (!isLivingNpcPluginEnabled(w, 'npc_craft_service')) {
    return { ok: false, error: 'plugin_disabled', text: '带料定制插件当前未开启。' };
  }
  const afterCommit: Array<() => void> = [];
  const res = transaction(() => {
    const p = loadPlayerById(playerId);
    if (!p) return { ok: false as const, error: 'player_not_found', text: '角色不存在。' };
    const st = w.npc[npcId];
    const def = npcDefOf(w, npcId);
    if (!st || !def || !isNpcAliveAt(w, npcId, p.loc) || hiddenAsleep(w, p, npcId)) {
      return { ok: false as const, error: 'npc_unavailable', text: '对方不在此地或正在歇息。' };
    }
    const recipe = craftRecipesForNpc(w, npcId).find(r => r.id === recipeId);
    if (!recipe) {
      return { ok: false as const, error: 'recipe_not_supported', text: '对方并不擅长炼制此物。' };
    }
    const score = relationOf(st, p.id).score;
    if (score < recipe.minRelation) {
      return { ok: false as const, error: 'relation_too_low', text: `此物费工颇深，须交情达到 ${recipe.minRelation}（当前 ${score}）对方才肯接单。` };
    }
    const usedToday = dailyCraftCount(p.id, npcId, w.day);
    if (usedToday >= DAILY_CRAFT_LIMIT_PER_NPC) {
      return { ok: false as const, error: 'craft_limit_today', text: '对方今日炉火/精力已竭，明日再来定制吧。' };
    }
    for (const m of recipe.materials) {
      if (itemCount(p, m.item) < m.count) {
        return { ok: false as const, error: 'missing_materials', text: `缺少原料「${m.item}」×${m.count}。` };
      }
    }
    const fee = craftFeeFor(w, p, npcId, recipe);
    if (p.stones < fee) {
      return { ok: false as const, error: 'insufficient_stones', text: `工费需 ${fee} 灵石，眼下灵石不足。` };
    }

    for (const m of recipe.materials) removeItem(p, m.item, m.count);
    p.stones -= fee;
    const key = `craft:${p.id}:${npcId}:d${w.day}:${usedToday + 1}`;
    const grant = grantInTransaction(
      p,
      key,
      { items: [{ name: recipe.outputItem, n: recipe.outputCount }], reason: `委托${def.name}带料定制「${recipe.outputItem}」` },
      w.tick
    );
    if (!grant.ok) return { ok: false as const, error: grant.error ?? 'grant_failed', text: '定制交付失败。' };
    savePlayer(p);

    const npcName = displayNameOf(w, p, npcId);
    const pending = (grant.pending?.length ?? 0) > 0;
    const matText = recipe.materials.map(m => `${m.item}×${m.count}`).join('、');
    const text = `你将${matText}与 ${fee} 灵石工费交给${npcName}，片刻后制成「${recipe.outputItem}」×${recipe.outputCount}${pending ? '（行囊已满，已转入待领收据）' : ''}。`;
    const factId = appendEventsWithIds(w, [{
      t: 'good', actor: p.id, npcId, loc: p.loc, audience: 'self', memo: true, text
    }]).ids[0]!;
    applyRelationDeltaInTx(w, p, npcId, 1, 1, 'coop', `带料定制「${recipe.outputItem}」`, factId, `craft_bond:${key}`, afterCommit);
    rememberEntryOnce(p.id, {
      id: `craft_${npcId}_d${w.day}_${usedToday + 1}`,
      tick: w.tick, day: w.day,
      title: `带料定制 · ${recipe.outputItem}`,
      body: text, factId, subjectId: npcId, eventType: 'npc_craft',
      playerAge: playerAgeViewOf(p, w.day).ageYears
    });

    afterCommit.push(() => {
      mutateNpcEntity(w, npcId, (rec) => { rec.stones += Math.min(25, fee); });
      shiftNpcMood(w, npcId, 1);
    });

    return { ok: true as const, text, outputItem: recipe.outputItem, fee, pending };
  }, true);

  for (const fn of afterCommit) fn();
  if (res.ok) saveWorldDelta(w);
  return res;
}

/* ============================================================================
 * 四、只读视图（场景卡 + NPC 快捷交互卡 + 诊断接口）
 * ========================================================================== */

export interface LivingNpcConflictView {
  id: string;
  npcA: string;
  npcB: string;
  nameA: string;
  nameB: string;
  loc: string;
  locName: string;
  kind: NpcConflictRecord['kind'];
  summary: string;
  expiresDay: number;
  isHere: boolean;
}

export interface LivingNpcCraftRecipeView {
  id: string;
  title: string;
  outputItem: string;
  outputCount: number;
  materials: Array<{ item: string; count: number; owned: number; enough: boolean }>;
  fee: number;
  minRelation: number;
  canCraft: boolean;
  reason?: string;
  desc: string;
}

export interface LivingNpcBountyView {
  id: string;
  npcId: string;
  npcName: string;
  loc: string;
  locName: string;
  itemName: string;
  count: number;
  owned: number;
  rewardStones: number;
  reason: string;
  expiresDay: number;
  canFulfill: boolean;
  isHere: boolean;
}

export function npcCraftAndBountyViewFor(w: WorldState, p: Player, npcId: string): {
  bounty: LivingNpcBountyView | null;
  craft: { usedToday: number; limitToday: number; recipes: LivingNpcCraftRecipeView[] };
} {
  const craftOn = isLivingNpcPluginEnabled(w, 'npc_craft_service');
  if (!craftOn) {
    return { bounty: null, craft: { usedToday: 0, limitToday: DAILY_CRAFT_LIMIT_PER_NPC, recipes: [] } };
  }
  const openB = openBountiesOf(w, { npcId })[0];
  const bounty: LivingNpcBountyView | null = openB ? (() => {
    const owned = itemCount(p, openB.itemName);
    const isHere = w.npc[openB.npcId]?.loc === p.loc && isNpcAliveAt(w, openB.npcId, p.loc) && !hiddenAsleep(w, p, openB.npcId);
    return {
      id: openB.id,
      npcId: openB.npcId,
      npcName: displayNameOf(w, p, openB.npcId),
      loc: openB.loc,
      locName: LOCATIONS[openB.loc]?.name ?? openB.loc,
      itemName: openB.itemName,
      count: openB.count,
      owned,
      rewardStones: openB.rewardStones,
      reason: openB.reason,
      expiresDay: openB.expiresDay,
      canFulfill: isHere && owned >= openB.count,
      isHere
    };
  })() : null;

  const usedToday = dailyCraftCount(p.id, npcId, w.day);
  const score = w.npc[npcId] ? relationOf(w.npc[npcId]!, p.id).score : 0;
  const recipes: LivingNpcCraftRecipeView[] = craftRecipesForNpc(w, npcId).map(r => {
    const materials = r.materials.map(m => {
      const owned = itemCount(p, m.item);
      return { item: m.item, count: m.count, owned, enough: owned >= m.count };
    });
    const fee = craftFeeFor(w, p, npcId, r);
    let reason: string | undefined;
    if (usedToday >= DAILY_CRAFT_LIMIT_PER_NPC) reason = '今日已达定制上限';
    else if (score < r.minRelation) reason = `需交情 ≥ ${r.minRelation}（现 ${score}）`;
    else if (materials.some(m => !m.enough)) reason = '原料尚缺';
    else if (p.stones < fee) reason = `灵石不足（需 ${fee}）`;
    return {
      id: r.id,
      title: r.title,
      outputItem: r.outputItem,
      outputCount: r.outputCount,
      materials,
      fee,
      minRelation: r.minRelation,
      canCraft: !reason,
      ...(reason ? { reason } : {}),
      desc: r.desc
    };
  });

  return {
    bounty,
    craft: { usedToday, limitToday: DAILY_CRAFT_LIMIT_PER_NPC, recipes }
  };
}

export function livingNpcWorldViewOf(playerId: string) {
  const p = loadPlayerById(playerId);
  const plugins = worldModulesSnapshot().livingNpcPlugins;
  const pluginSummary = {
    total: plugins.length,
    enabled: plugins.filter(x => x.enabled).length,
    disabledIds: plugins.filter(x => !x.enabled).map(x => x.id),
    items: plugins.map(x => ({ id: x.id, layer: x.layer, label: x.label, enabled: x.enabled }))
  };
  if (!p) {
    return {
      localConflicts: [], worldConflicts: [], openBounties: [], recentSuccessions: [],
      localGatherings: [], worldGatherings: [], recentLineages: [], activeRumorCount: 0, recentRumors: [],
      activeTroupes: [], localTroupes: [], worldFactionOps: [], localFactionOps: [],
      pluginSummary
    };
  }
  const w = world();
  const strangerPairs = unknownNamePairs(w, p);
  const mapConflict = (c: NpcConflictRecord): LivingNpcConflictView => ({
    id: c.id,
    npcA: c.npcA,
    npcB: c.npcB,
    nameA: displayNameOf(w, p, c.npcA),
    nameB: displayNameOf(w, p, c.npcB),
    loc: c.loc,
    locName: LOCATIONS[c.loc]?.name ?? c.loc,
    kind: c.kind,
    summary: maskNarration(c.summary, strangerPairs),
    expiresDay: c.expiresDay,
    isHere: c.loc === p.loc
  });
  const worldConflicts: LivingNpcConflictView[] = openConflictsOf(w).map(mapConflict);
  const localConflicts: LivingNpcConflictView[] = worldConflicts.filter(c => c.isHere);
  const openBounties: LivingNpcBountyView[] = openBountiesOf(w).map(b => {
    const owned = itemCount(p, b.itemName);
    const isHere = b.loc === p.loc && isNpcAliveAt(w, b.npcId, p.loc) && !hiddenAsleep(w, p, b.npcId);
    return {
      id: b.id,
      npcId: b.npcId,
      npcName: displayNameOf(w, p, b.npcId),
      loc: b.loc,
      locName: LOCATIONS[b.loc]?.name ?? b.loc,
      itemName: b.itemName,
      count: b.count,
      owned,
      rewardStones: b.rewardStones,
      reason: b.reason,
      expiresDay: b.expiresDay,
      canFulfill: isHere && owned >= b.count,
      isHere
    };
  });
  const recentSuccessions = successionsOf(w).slice(-6).reverse();
  const recentRumors = activeRumorsOf(w).slice(-8).reverse().map(r => ({
    id: r.id,
    kind: r.kind,
    loc: r.loc,
    locName: LOCATIONS[r.loc]?.name ?? r.loc,
    text: maskNarration(r.text, strangerPairs),
    day: r.day,
    knownCount: r.knownByNpcIds.length
  }));
  const s3 = livingNpcStage3WorldViewOf(w, p);
  const s5 = livingNpcStage5WorldViewOf(w, p);
  return {
    localConflicts,
    worldConflicts,
    openBounties,
    recentSuccessions,
    ...s3,
    ...s5,
    recentRumors,
    pluginSummary
  };
}
