/**
 * NPC 快捷交互服务：赠礼、点到为止切磋、交易货单投影与大模型随机互动事件入口。
 *
 * 纪律：
 * 1. 所有物品扣除、灵石/修为奖惩、好感/信任变更与记忆沉淀均走 SQLite `BEGIN IMMEDIATE` 原子事务；
 * 2. 沿用既有 `world_npcs.relation` 作为唯一好感真相，并同步写入 `npc_bond_ledger` 与 `world_npcs.memory`；
 * 3. 严守每日频控防刷：同一 NPC 每日至多赠礼 2 次、点到为止切磋 1 次；
 * 4. 严守认人脱敏：展示名称一律经 `displayNameOf(w, p, npcId)`。
 */
import { getDb, transaction } from '../db/driver.ts';
import { appendEventsWithIds } from '../db/repositories/event-repo.ts';
import { loadPlayerById, savePlayer } from '../db/repositories/player-repo.ts';
import { displayNameOf } from '../domain/acquaintance.ts';
import { npcAgeProfileOf } from '../domain/age-lifespan.ts';
import { describeLivingNpc, type NpcLivingStateSummary } from '../domain/living-npc/index.ts';
import {
  npcCraftAndBountyViewFor,
  npcStage3ViewFor,
  runLivingNpcGiftHooks,
  type LivingNpcBountyView,
  type LivingNpcCraftRecipeView,
  type LivingNpcGuidanceView,
  type LivingNpcRumorView
} from './living-npc/index.ts';
import { saveWorldDelta } from '../db/repositories/world-repo.ts';
import { checkAttr } from '../domain/check.ts';
import { partyNpcRoleFor } from '../domain/data/party-npcs.ts';
import { shopViewOf } from '../domain/shop-view.ts';
import { hiddenAsleep } from '../domain/npc-schedule.ts';
import { npcDefOf } from '../domain/npc-registry.ts';
import { npcPartyRefusal } from '../domain/party/contracts.ts';
import { npcInvitationFactsOf } from '../domain/party/invitation-relation.ts';
import { isNpcAliveAt } from '../domain/personality.ts';
import { normalizeRelationVec, relationOf, serializeRelation } from '../domain/relations.ts';
import { itemCount, removeItem } from '../domain/store.ts';
import { ITEMS } from '../domain/world-data.ts';
import { loadParty, partyOccupancies, partyOfMember } from '../db/repositories/party-repo.ts';
import { bondTierOf, recordBondLedgerInTx, type BondTier } from './npc-bonds.ts';
import { getPendingFreeEncounter, npcInteractEventCooldownLeft, requestNpcInteractionEvent } from './free-encounter.ts';
import { otherBreakpoint } from './llm-world-engine.ts';
import { partyErrorText } from './party-view.ts';
import { grantInTransaction } from './reward-service.ts';
import { npcFrontierQuestAvailability, type NpcFrontierQuestView } from './npc-frontier-quest-service.ts';
import { world } from './runtime.ts';

const DAILY_GIFT_LIMIT_PER_NPC = 2;
const DAILY_SPAR_LIMIT_PER_NPC = 1;

/** 不可赠予的任务凭证/关键令符 */
const UNGIFTABLE_RE = /令牌|密函|手令|印信|文书|秘境令|荐书|凭证|简图/;

const ROLE_LABELS: Readonly<Record<string, string>> = {
  vanguard: '前锋',
  scout: '侦查',
  support: '补给',
  formation: '阵法'
};

const BOND_TIER_LABELS: Readonly<Record<BondTier, string>> = {
  nemesis: '宿敌死对头',
  rival: '结怨对手',
  wary: '心存芥蒂',
  neutral: '萍水相逢',
  friendly: '相熟之人',
  close: '故人知己',
  sworn: '生死之交'
};

function isGiftPreferredForNpc(npcId: string, npcName: string, npcDesc: string, itemName: string): boolean {
  const hay = `${npcId} ${npcName} ${npcDesc}`;
  if (/药|医|丹|herb|pill|chenyaoshi|duheng/.test(hay) && /草|芝|丹|露|药|散|花/.test(itemName)) return true;
  if (/铁|锻|剑|战|zhaotieshan|luyuanzhou|sword/.test(hay) && /矿|铁|石|剑|刀|甲|护/.test(itemName)) return true;
  if (/道|阵|符|书|xuanqingzi|laoge|scholar/.test(hay) && /符|砂|玉|纸|丹|露/.test(itemName)) return true;
  if (/酒|掌柜|商|猎|渡|wangzhanggui|zhoudatyan|luchi|shenbo/.test(hay) && /粮|酒|肉|皮|牙|骨|灵露/.test(itemName)) return true;
  return false;
}

function dailyActionCount(playerId: string, npcId: string, day: number, prefix: string): number {
  const row = getDb().prepare(
    'SELECT COUNT(*) AS n FROM npc_bond_ledger WHERE player_id=? AND npc_id=? AND day=? AND idempotency_key LIKE ?'
  ).get(playerId, npcId, day, `${prefix}%`) as { n?: number } | undefined;
  return Number(row?.n ?? 0);
}

export interface NpcInteractionView {
  npcId: string;
  name: string;
  desc: string;
  ageLabel: string;
  lifeStageLabel: string;
  activity: string;
  livingState?: NpcLivingStateSummary;
  bounty?: LivingNpcBountyView | null;
  craft?: { usedToday: number; limitToday: number; recipes: LivingNpcCraftRecipeView[] };
  guidance?: LivingNpcGuidanceView;
  rumor?: LivingNpcRumorView;
  lineageLabel?: string;
  relation: {
    score: number;
    trust: number;
    familiarity: number;
    tier: string;
    tierLabel: string;
  };
  gift: {
    usedToday: number;
    limitToday: number;
    canGift: boolean;
    items: Array<{ name: string; count: number; preferred: boolean; hint: string }>;
  };
  spar: {
    canSpar: boolean;
    usedToday: number;
    reason?: string;
  };
  aiEvent: {
    canTrigger: boolean;
    cooldownTicks: number;
    reason?: string;
  };
  shop: {
    hasShop: boolean;
    tradeRevision?: number;
    note?: string;
    goods: Array<{ name: string; price: number; quotedPrice?: number; desc: string; canAfford: boolean }>;
    sellables: Array<{ name: string; count: number; sellPrice: number }>;
  };
  party: {
    recruitable: boolean;
    roleLabel?: string;
    inMyParty: boolean;
    canInviteNow: boolean;
    canCreateAndInvite: boolean;
    needScore: number;
    needTrust: number;
    reason?: string;
  };
  frontierQuest: NpcFrontierQuestView;
}

/** 查询当前地点指定 NPC 的完整快捷交互面板视图（纯读，严格校验在场、存活与清醒）。 */
export function inspectNpcInteraction(playerId: string, npcId: string):
  { ok: true; view: NpcInteractionView } | { ok: false; error: string; message: string } {
  const p = loadPlayerById(playerId);
  if (!p) return { ok: false, error: 'player_not_found', message: '角色不存在。' };
  const w = world();
  const st = w.npc[npcId];
  const def = npcDefOf(w, npcId);
  if (!st || !def || st.loc !== p.loc || st.departed === true || !isNpcAliveAt(w, npcId, p.loc)) {
    return { ok: false, error: 'npc_not_here', message: '对方此刻不在此地。' };
  }
  if (hiddenAsleep(w, p, npcId)) {
    return { ok: false, error: 'npc_asleep', message: '对方已经歇下，请天亮再来或先叩门。' };
  }

  const name = displayNameOf(w, p, npcId);
  const age = npcAgeProfileOf(w, npcId, def.realm ?? 0);
  const rel = relationOf(st, p.id);
  const tier = bondTierOf(rel.score);

  // 1) 赠礼候选
  const giftUsed = dailyActionCount(p.id, npcId, w.day, `gift:${p.id}:${npcId}:d${w.day}:`);
  const giftItems: Array<{ name: string; count: number; preferred: boolean; hint: string }> = [];
  for (const stack of p.items) {
    if (!stack || stack.n <= 0 || UNGIFTABLE_RE.test(stack.name)) continue;
    const itemDef = ITEMS[stack.name];
    if (!itemDef) continue;
    const preferred = isGiftPreferredForNpc(npcId, def.name, def.desc ?? '', stack.name);
    giftItems.push({
      name: stack.name,
      count: stack.n,
      preferred,
      hint: preferred ? '投其所好（交情与信任加成更高）' : '寻常薄礼（略增交情）'
    });
  }
  giftItems.sort((a, b) => (b.preferred ? 1 : 0) - (a.preferred ? 1 : 0) || a.name.localeCompare(b.name, 'zh'));

  // 2) 切磋状态
  const sparUsed = dailyActionCount(p.id, npcId, w.day, `fspar:${p.id}:${npcId}:d${w.day}`);
  let sparReason: string | undefined;
  if (sparUsed >= DAILY_SPAR_LIMIT_PER_NPC) sparReason = '今日已与对方切磋过，明日再来。';
  else if (rel.score < 0) sparReason = '对方对你心存芥蒂，不愿点到为止的切磋。';
  else if (p.hp < Math.max(10, Math.floor(p.hpMax * 0.25))) sparReason = '你气血不足，先歇息调养再切磋。';
  else if (p.flags.battle) sparReason = '正在交手中，暂不可切磋。';

  // 3) 大模型随机互动事件
  const cooldownTicks = npcInteractEventCooldownLeft(p.id);
  let aiEventReason: string | undefined;
  if (getPendingFreeEncounter(p.id) !== null || otherBreakpoint(p)) {
    aiEventReason = '尚有待决奇遇、战斗或委托未处理。';
  } else if (cooldownTicks > 0) {
    aiEventReason = `还需 ${cooldownTicks} 刻后方可再次触发。`;
  }

  // 4) 商铺买卖（复用唯一真相 shopViewOf，携带 tradeRevision 与 quotedPrice）
  const sv = shopViewOf(p, npcId, w);
  const goods = (sv?.goods ?? []).map(g => ({
    name: g.name,
    price: g.price,
    ...(g.quotedPrice !== undefined ? { quotedPrice: g.quotedPrice } : {}),
    desc: g.desc,
    canAfford: g.canAfford
  }));
  const sellables = (sv?.sells ?? []).slice(0, 12).map(s => ({
    name: s.name,
    count: s.n,
    sellPrice: s.price
  }));

  // 5) 同行小队资格（含已在队中判定、精准好感门槛进度、以及一键建队并邀同行资格）
  const role = partyNpcRoleFor(npcId, def);
  const myPartyId = partyOfMember('player', p.id);
  const myPartyBook = myPartyId ? loadParty(myPartyId) : undefined;
  const inMyParty = !!myPartyBook?.party.members.some(m => m.kind === 'npc' && m.id === npcId);
  let partyCanInvite = false;
  let partyCanCreateAndInvite = false;
  let partyReason: string | undefined;
  if (inMyParty) {
    partyReason = '已在你的同行小队中。';
  } else if (!role) {
    partyReason = '对方有自身职责或不便随队远行。';
  } else if (!myPartyId) {
    const ref = npcPartyRefusal(npcInvitationFactsOf(w, npcId, { inviterId: p.id, inviterLoc: p.loc, occupancy: partyOccupancies() }));
    if (ref === 'relation_unfamiliar') {
      partyReason = `交情与信任尚不足（当前交情 ${rel.score}/4 · 信任 ${rel.trust}/2），先多些可靠的往来再邀同行。`;
    } else if (ref) {
      partyReason = partyErrorText('npc_' + ref);
    } else {
      partyCanCreateAndInvite = true;
      partyReason = '交情已足，可直接建队并邀对方同行。';
    }
  } else {
    const ref = npcPartyRefusal(npcInvitationFactsOf(w, npcId, { inviterId: p.id, inviterLoc: p.loc, occupancy: partyOccupancies(), partyId: myPartyId }));
    if (ref === 'relation_unfamiliar') {
      partyReason = `交情与信任尚不足（当前交情 ${rel.score}/4 · 信任 ${rel.trust}/2），先多些可靠的往来再邀同行。`;
    } else if (ref) {
      partyReason = partyErrorText('npc_' + ref);
    } else {
      partyCanInvite = true;
    }
  }

  const frontierQuest = npcFrontierQuestAvailability(w, p, npcId);
  const craftAndBounty = npcCraftAndBountyViewFor(w, p, npcId);
  const stage3View = npcStage3ViewFor(w, p, npcId);

  return {
    ok: true,
    view: {
      npcId,
      name,
      desc: def.desc ?? '',
      ageLabel: age.ageLabel,
      lifeStageLabel: age.lifeStageLabel,
      activity: st.activity ?? '',
      ...(describeLivingNpc(w, npcId, def, p) ? { livingState: describeLivingNpc(w, npcId, def, p)! } : {}),
      bounty: craftAndBounty.bounty,
      craft: craftAndBounty.craft,
      guidance: stage3View.guidance,
      rumor: stage3View.rumor,
      ...(stage3View.lineageLabel ? { lineageLabel: stage3View.lineageLabel } : {}),
      relation: {
        score: rel.score,
        trust: rel.trust,
        familiarity: rel.familiarity,
        tier,
        tierLabel: BOND_TIER_LABELS[tier] ?? '萍水相逢'
      },
      gift: {
        usedToday: giftUsed,
        limitToday: DAILY_GIFT_LIMIT_PER_NPC,
        canGift: giftUsed < DAILY_GIFT_LIMIT_PER_NPC && giftItems.length > 0,
        items: giftItems.slice(0, 12)
      },
      spar: {
        canSpar: !sparReason,
        usedToday: sparUsed,
        ...(sparReason ? { reason: sparReason } : {})
      },
      aiEvent: {
        canTrigger: !aiEventReason,
        cooldownTicks,
        ...(aiEventReason ? { reason: aiEventReason } : {})
      },
      shop: {
        hasShop: !!sv && (goods.length > 0 || sellables.length > 0 || Boolean(sv.note)),
        ...(sv?.tradeRevision !== undefined ? { tradeRevision: sv.tradeRevision } : {}),
        ...(sv?.note ? { note: sv.note } : {}),
        goods,
        sellables
      },
      party: {
        recruitable: !!role,
        ...(role ? { roleLabel: ROLE_LABELS[role] ?? '同行' } : {}),
        inMyParty,
        canInviteNow: partyCanInvite,
        canCreateAndInvite: partyCanCreateAndInvite,
        needScore: 4,
        needTrust: 2,
        ...(partyReason ? { reason: partyReason } : {})
      },
      frontierQuest
    }
  };
}

/** 原子赠礼给当前在场 NPC：扣物品、按偏好提好感与信任、同步 world_npcs.relation/memory 与 npc_bond_ledger。 */
export function giftNpcItem(playerId: string, npcId: string, itemName: string):
  { ok: true; text: string; delta: number; trustDelta: number; scoreAfter: number; trustAfter: number; preferred: boolean }
  | { ok: false; error: string; message: string } {
  const cleanItem = itemName.trim();
  if (!cleanItem || !(cleanItem in ITEMS) || UNGIFTABLE_RE.test(cleanItem)) {
    return { ok: false, error: 'item_not_giftable', message: '此物不宜作为礼赠。' };
  }
  const w = world();
  const afterCommit: Array<() => void> = [];

  const res = transaction(() => {
    const p = loadPlayerById(playerId);
    if (!p) return { ok: false as const, error: 'player_not_found', message: '角色不存在。' };
    const st = w.npc[npcId];
    const def = npcDefOf(w, npcId);
    if (!st || !def || st.loc !== p.loc || st.departed === true || !isNpcAliveAt(w, npcId, p.loc) || hiddenAsleep(w, p, npcId)) {
      return { ok: false as const, error: 'npc_unavailable', message: '对方不在此地或正在歇息。' };
    }
    if (itemCount(p, cleanItem) < 1) {
      return { ok: false as const, error: 'missing_item', message: `行囊中没有「${cleanItem}」。` };
    }
    const used = dailyActionCount(p.id, npcId, w.day, `gift:${p.id}:${npcId}:d${w.day}:`);
    if (used >= DAILY_GIFT_LIMIT_PER_NPC) {
      return { ok: false as const, error: 'gift_limit_today', message: '今日赠礼已足，情分贵在细水长流，明日再赠。' };
    }

    removeItem(p, cleanItem, 1);
    savePlayer(p);

    const price = Number(ITEMS[cleanItem]?.price ?? 0);
    const preferred = isGiftPreferredForNpc(npcId, def.name, def.desc ?? '', cleanItem);
    const delta = preferred ? (price >= 40 ? 5 : 4) : (price >= 40 ? 3 : 2);
    const trustDelta = preferred ? 2 : 1;
    const famDelta = 1;

    const db = getDb();
    const row = db.prepare('SELECT relation FROM world_npcs WHERE id=?').get(npcId) as { relation?: string } | undefined;
    const relMap: Record<string, unknown> = row?.relation ? JSON.parse(String(row.relation)) : { ...(st.relation ?? {}) };
    const cur = normalizeRelationVec(relMap[p.id] ?? st.relation?.[p.id]);
    const nextVec = {
      ...cur,
      score: Math.max(-100, Math.min(100, cur.score + delta)),
      familiarity: Math.max(0, Math.min(100, cur.familiarity + famDelta)),
      trust: Math.max(0, Math.min(100, cur.trust + trustDelta)),
      affinity: Math.max(-100, Math.min(100, cur.affinity + Math.max(1, Math.floor(delta / 2))))
    };
    relMap[p.id] = nextVec;
    db.prepare('UPDATE world_npcs SET relation=? WHERE id=?').run(serializeRelation(relMap as never), npcId);

    const npcName = displayNameOf(w, p, npcId);
    const toneNote = preferred ? '对方眼前一亮，连声称谢，对你大生好感' : '对方含笑收下，拱手致意';
    const text = `你将「${cleanItem}」赠予${npcName}，${toneNote}（交情 +${delta}，信任 +${trustDelta}）。`;
    const factEventId = appendEventsWithIds(w, [{
      t: 'good', actor: p.id, npcId, loc: p.loc, audience: 'self', memo: true, text
    }]).ids[0] ?? 0;

    recordBondLedgerInTx(w, {
      playerId: p.id,
      npcId,
      eventKind: 'gift',
      delta,
      scoreBefore: cur.score,
      scoreAfter: nextVec.score,
      reason: `赠礼「${cleanItem}」`,
      factEventId,
      idempotencyKey: `gift:${p.id}:${npcId}:d${w.day}:${used + 1}`
    }, afterCommit);

    afterCommit.push(() => {
      if (w.npc[npcId]) {
        w.npc[npcId]!.relation = { ...(w.npc[npcId]!.relation ?? {}), [p.id]: nextVec };
      }
    });

    return {
      ok: true as const,
      text,
      delta,
      trustDelta,
      scoreAfter: nextVec.score,
      trustAfter: nextVec.trust,
      preferred,
      factEventId
    };
  }, true);

  for (const fn of afterCommit) fn();
  if (res.ok) {
    const pAfter = loadPlayerById(playerId);
    if (pAfter) {
      const notes = runLivingNpcGiftHooks({
        world: w,
        player: pAfter,
        npcId,
        itemName: cleanItem,
        liked: res.preferred,
        factEventId: res.factEventId
      });
      saveWorldDelta(w);
      if (notes.length) {
        return { ...res, text: `${res.text} ${notes.join(' ')}` };
      }
    }
  }
  return res;
}

/** 点到为止的切磋过招（每日每 NPC 限 1 次，不致死，换修为感悟 + 交情与信任成长）。 */
export function friendlySparWithNpc(playerId: string, npcId: string):
  { ok: true; outcome: 'win' | 'draw' | 'lose'; text: string; cultGain: number; delta: number; trustDelta: number }
  | { ok: false; error: string; message: string } {
  const w = world();
  const afterCommit: Array<() => void> = [];

  const res = transaction(() => {
    const p = loadPlayerById(playerId);
    if (!p) return { ok: false as const, error: 'player_not_found', message: '角色不存在。' };
    if (p.flags.battle) return { ok: false as const, error: 'in_battle', message: '正在交手中，无法另行切磋。' };
    if (p.hp < Math.max(10, Math.floor(p.hpMax * 0.25))) {
      return { ok: false as const, error: 'low_hp', message: '你气血不足，先休整片刻再来讨教。' };
    }
    const st = w.npc[npcId];
    const def = npcDefOf(w, npcId);
    if (!st || !def || st.loc !== p.loc || st.departed === true || !isNpcAliveAt(w, npcId, p.loc) || hiddenAsleep(w, p, npcId)) {
      return { ok: false as const, error: 'npc_unavailable', message: '对方不在此地或正在歇息。' };
    }
    const curRel = relationOf(st, p.id);
    if (curRel.score < 0) {
      return { ok: false as const, error: 'hostile', message: '对方对你心存芥蒂，不愿点到为止的切磋。' };
    }
    const used = dailyActionCount(p.id, npcId, w.day, `fspar:${p.id}:${npcId}:d${w.day}`);
    if (used >= DAILY_SPAR_LIMIT_PER_NPC) {
      return { ok: false as const, error: 'spar_limit_today', message: '今日已与对方切磋过，明日再来。' };
    }

    const dc = Math.max(8, Math.min(20, 10 + (def.realm ?? 0) - p.realm));
    const chk = checkAttr(p, 'resolve', dc, `fspar:${p.id}:${npcId}:d${w.day}`);
    const outcome: 'win' | 'draw' | 'lose' =
      chk.outcome === 'crit_success' || chk.outcome === 'success' ? 'win'
        : chk.outcome === 'partial' ? 'draw' : 'lose';

    const cultGain = outcome === 'win' ? 18 : outcome === 'draw' ? 14 : 10;
    const hpCost = Math.min(Math.max(0, p.hp - 5), outcome === 'win' ? 3 : outcome === 'draw' ? 5 : 8);
    if (hpCost > 0) p.hp = Math.max(1, p.hp - hpCost);

    const idemKey = `fspar:${p.id}:${npcId}:d${w.day}`;
    const grant = grantInTransaction(p, idemKey, {
      reason: `与${def.name}切磋感悟`,
      cult: cultGain
    }, w.tick);
    if (!grant.ok) throw new Error(grant.error ?? 'grant_failed');
    savePlayer(p);

    const delta = outcome === 'win' ? 3 : 2;
    const trustDelta = 1;
    const db = getDb();
    const row = db.prepare('SELECT relation FROM world_npcs WHERE id=?').get(npcId) as { relation?: string } | undefined;
    const relMap: Record<string, unknown> = row?.relation ? JSON.parse(String(row.relation)) : { ...(st.relation ?? {}) };
    const cur = normalizeRelationVec(relMap[p.id] ?? st.relation?.[p.id]);
    const nextVec = {
      ...cur,
      score: Math.max(-100, Math.min(100, cur.score + delta)),
      familiarity: Math.max(0, Math.min(100, cur.familiarity + 2)),
      trust: Math.max(0, Math.min(100, cur.trust + trustDelta)),
      affinity: Math.max(-100, Math.min(100, cur.affinity + 1))
    };
    relMap[p.id] = nextVec;
    db.prepare('UPDATE world_npcs SET relation=? WHERE id=?').run(serializeRelation(relMap as never), npcId);

    const npcName = displayNameOf(w, p, npcId);
    const verdict = outcome === 'win'
      ? `你招式沉稳略占上风，${npcName}收手赞叹`
      : outcome === 'draw'
        ? `你与${npcName}拆招十余合不相上下，相视一笑`
        : `你虽稍逊半筹，${npcName}却收力指点了两处破绽`;
    const text = `你与${npcName}点到为止地切磋一番，${verdict}（修为 +${grant.applied?.cult ?? cultGain}，交情 +${delta}，信任 +${trustDelta}）。`;
    const factEventId = appendEventsWithIds(w, [{
      t: 'good', actor: p.id, npcId, loc: p.loc, audience: 'self', memo: true, text
    }]).ids[0] ?? 0;

    recordBondLedgerInTx(w, {
      playerId: p.id,
      npcId,
      eventKind: 'coop',
      delta,
      scoreBefore: cur.score,
      scoreAfter: nextVec.score,
      reason: '切磋印证武学',
      factEventId,
      idempotencyKey: idemKey
    }, afterCommit);

    afterCommit.push(() => {
      if (w.npc[npcId]) {
        w.npc[npcId]!.relation = { ...(w.npc[npcId]!.relation ?? {}), [p.id]: nextVec };
      }
    });

    return { ok: true as const, outcome, text, cultGain: grant.applied?.cult ?? cultGain, delta, trustDelta };
  }, true);

  for (const fn of afterCommit) fn();
  return res;
}

export { requestNpcInteractionEvent };
