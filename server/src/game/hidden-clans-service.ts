/**
 * 隐世家族服务层：确定性生成、半隐匿发现门禁、多人引荐拜帖、客卿密托原子结算与 AI 底蕴深化。
 *
 * 纪律：
 * 1. 未识破且未破隐出世的隐世家族，绝不向不知情玩家返回名称、家主、长老或底蕴白描；
 * 2. 识破路径：① 锚点高神识察微（Fate.sense >= 阈值且达境界）或手持线索；② 客卿好友当面签发引荐拜帖；③ 全服破隐大事件显现；
 * 3. 所有物品交付、灵石/修为奖惩、客卿档位变更、修仙纪留痕全部走 SQLite 原子事务与 grantInTransaction。
 */
import { getDb, transaction } from '../db/driver.ts';
import { appendEventsWithIds } from '../db/repositories/event-repo.ts';
import { progressOf, rememberEntryOnce } from '../db/repositories/llm-world-state-repo.ts';
import { loadPlayerById, savePlayer } from '../db/repositories/player-repo.ts';
import { playerAgeViewOf } from '../domain/age-lifespan.ts';
import { checkAttr } from '../domain/check.ts';
import {
  buildRuleHiddenClan,
  CLAN_LINEAGE_ATTR,
  CLAN_LINEAGE_ERRAND_ITEM,
  CLAN_LINEAGE_LABELS,
  CLAN_RANK_LABELS,
  CLAN_STANCE_LABELS,
  DEFAULT_HIDDEN_CLAN_COUNT,
  HIDDEN_CLAN_GUEST_STANDING,
  HIDDEN_CLAN_STANDING_MAX,
  HIDDEN_CLAN_STANDING_MIN,
  hiddenClanRankOf,
  MAX_HIDDEN_CLANS,
  validateHiddenClanCopy,
  type HiddenClanLineage,
  type HiddenClanRecord,
  type HiddenClanRelationView,
  type HiddenClanStance
} from '../domain/hidden-clans.ts';
import { SECTS } from '../domain/data/sects.ts';
import { itemCount, removeItem, worldSeedOf } from '../domain/store.ts';
import { LOCATIONS } from '../domain/world-data.ts';
import { AI_TIMEOUT_MS } from '../shared/config.ts';
import { isWorldModuleAiEnabled } from '../shared/world-modules.ts';
import { aiBudget, isAiEnabled, requestAi, takeStructured } from './ai-gateway.ts';
import { structuredOfResult } from './cognition-runner.ts';
import { domainLog } from './domain-log.ts';
import { ensureDynamicSectsSync } from './dynamic-sects-service.ts';
import { traitCheckBonusOf } from './player-traits-service.ts';
import { grantInTransaction } from './reward-service.ts';
import { world } from './runtime.ts';

interface HiddenClanRow {
  clan_id: string;
  slot_index: number;
  anchor_loc: string;
  surname: string;
  name: string;
  lineage: HiddenClanLineage;
  stance: HiddenClanStance;
  min_realm: number;
  sense_threshold: number;
  patriarch_name: string;
  elder_name: string;
  creed: string;
  secret_intro: string;
  heirloom_art: string;
  allied_sect_id: string;
  rival_sect_id: string;
  revealed_globally: number;
  source: 'rule' | 'ai';
  created_tick: number;
}

function rowToClan(r: HiddenClanRow): HiddenClanRecord {
  const errandItem = CLAN_LINEAGE_ERRAND_ITEM[r.lineage] ?? '灵芝草';
  return {
    clanId: String(r.clan_id),
    slotIndex: Number(r.slot_index),
    anchorLoc: String(r.anchor_loc),
    anchorLocName: LOCATIONS[r.anchor_loc]?.name ?? String(r.anchor_loc),
    surname: String(r.surname),
    name: String(r.name),
    lineage: r.lineage,
    lineageLabel: CLAN_LINEAGE_LABELS[r.lineage] ?? '隐世古族',
    stance: r.stance,
    stanceLabel: CLAN_STANCE_LABELS[r.stance] ?? '闭门守拙',
    minRealm: Number(r.min_realm ?? 0),
    senseThreshold: Number(r.sense_threshold ?? 14),
    patriarchName: String(r.patriarch_name),
    elderName: String(r.elder_name),
    creed: String(r.creed),
    secretIntro: String(r.secret_intro),
    heirloomArt: String(r.heirloom_art),
    alliedSectId: String(r.allied_sect_id),
    alliedSectName: SECTS[r.allied_sect_id]?.name ?? String(r.allied_sect_id),
    rivalSectId: String(r.rival_sect_id),
    rivalSectName: SECTS[r.rival_sect_id]?.name ?? String(r.rival_sect_id),
    errandItem,
    revealedGlobally: Number(r.revealed_globally ?? 0) === 1,
    source: r.source === 'ai' ? 'ai' : 'rule',
    createdTick: Number(r.created_tick ?? 0)
  };
}

/** 幂等确保本世界已按 worldSeed 生成 3 座隐世修仙世家（纯规则、零随机漂移）。 */
export function ensureHiddenClansSync(count = DEFAULT_HIDDEN_CLAN_COUNT): HiddenClanRecord[] {
  const safeCount = Math.max(1, Math.min(MAX_HIDDEN_CLANS, Math.trunc(count)));
  const db = getDb();
  const existing = db.prepare(
    `SELECT clan_id, slot_index, anchor_loc, surname, name, lineage, stance, min_realm, sense_threshold,
            patriarch_name, elder_name, creed, secret_intro, heirloom_art, allied_sect_id, rival_sect_id,
            revealed_globally, source, created_tick
     FROM hidden_clans ORDER BY slot_index ASC`
  ).all() as unknown as HiddenClanRow[];
  if (existing.length >= safeCount) return existing.slice(0, MAX_HIDDEN_CLANS).map(rowToClan);

  const w = world();
  const seed = worldSeedOf(w);
  for (let slot = 0; slot < safeCount; slot++) {
    if (existing.some(e => Number(e.slot_index) === slot)) continue;
    const built = buildRuleHiddenClan(seed, slot, w.tick);
    try {
      db.prepare(
        `INSERT OR IGNORE INTO hidden_clans
          (clan_id, slot_index, anchor_loc, surname, name, lineage, stance, min_realm, sense_threshold,
           patriarch_name, elder_name, creed, secret_intro, heirloom_art, allied_sect_id, rival_sect_id,
           revealed_globally, source, created_tick)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
      ).run(
        built.clanId, built.slotIndex, built.anchorLoc, built.surname, built.name, built.lineage,
        built.stance, built.minRealm, built.senseThreshold, built.patriarchName, built.elderName,
        built.creed, built.secretIntro, built.heirloomArt, built.alliedSectId, built.rivalSectId,
        0, 'rule', built.createdTick
      );
    } catch { /* 并发容错 */ }
  }
  const rows = db.prepare(
    `SELECT clan_id, slot_index, anchor_loc, surname, name, lineage, stance, min_realm, sense_threshold,
            patriarch_name, elder_name, creed, secret_intro, heirloom_art, allied_sect_id, rival_sect_id,
            revealed_globally, source, created_tick
     FROM hidden_clans ORDER BY slot_index ASC LIMIT ?`
  ).all(MAX_HIDDEN_CLANS) as unknown as HiddenClanRow[];
  return rows.map(rowToClan);
}

export function relationOfPlayerInClan(playerId: string, clan: HiddenClanRecord, currentDay: number): HiddenClanRelationView {
  const row = getDb().prepare(
    `SELECT discovered, discovered_via, standing, tasks_done, last_interact_day, last_referral_day, invited_by
     FROM hidden_clan_relations WHERE player_id=? AND clan_id=?`
  ).get(playerId, clan.clanId) as {
    discovered?: number; discovered_via?: string; standing?: number; tasks_done?: number;
    last_interact_day?: number; last_referral_day?: number; invited_by?: string | null;
  } | undefined;
  const discovered = Number(row?.discovered ?? 0) === 1 || clan.revealedGlobally;
  const standing = Number(row?.standing ?? 0);
  const rank = hiddenClanRankOf(discovered, standing);
  const lastInteractDay = Number(row?.last_interact_day ?? 0);
  const lastReferralDay = Number(row?.last_referral_day ?? 0);
  return {
    discovered,
    discoveredVia: row?.discovered_via || (clan.revealedGlobally ? '破隐出世' : ''),
    standing,
    rank,
    rankLabel: CLAN_RANK_LABELS[rank],
    tasksDone: Number(row?.tasks_done ?? 0),
    lastInteractDay,
    canInteractToday: lastInteractDay < currentDay,
    canReferToday: discovered && standing >= HIDDEN_CLAN_GUEST_STANDING && lastReferralDay < currentDay,
    invitedBy: row?.invited_by ?? null
  };
}

export interface PlayerHiddenClanView extends HiddenClanRecord {
  relation: HiddenClanRelationView;
}

/** 严守半隐匿门禁：只返回该玩家已识破或已全服破隐出世的隐世家族。 */
export function listVisibleHiddenClansForPlayer(playerId: string): PlayerHiddenClanView[] {
  const w = world();
  const clans = ensureHiddenClansSync();
  const out: PlayerHiddenClanView[] = [];
  for (const c of clans) {
    const rel = relationOfPlayerInClan(playerId, c, w.day);
    if (!rel.discovered) continue;
    out.push({ ...c, relation: rel });
  }
  return out;
}

/** 查询当前地点对本玩家可见的隐世家族；未识破时返回 null（零剧透）。 */
export function visibleHiddenClanAtLocation(loc: string, playerId: string): PlayerHiddenClanView | null {
  const w = world();
  const clan = ensureHiddenClansSync().find(c => c.anchorLoc === loc);
  if (!clan) return null;
  const rel = relationOfPlayerInClan(playerId, clan, w.day);
  if (!rel.discovered) return null;
  return { ...clan, relation: rel };
}

/** 在锚点但尚未识破时，仅返回不含家族名/家主名的模糊阵纹感应提示，供玩家主动「神识察微」。 */
export function hiddenClanProbeHintAt(playerId: string, loc: string): { canProbe: boolean; hint: string; minRealm: number; senseThreshold: number } | null {
  const clan = ensureHiddenClansSync().find(c => c.anchorLoc === loc);
  if (!clan) return null;
  const w = world();
  const rel = relationOfPlayerInClan(playerId, clan, w.day);
  if (rel.discovered) return null;
  const p = loadPlayerById(playerId);
  if (!p) return null;
  const sense = Number(p.flags.fate?.sense ?? 10);
  const hasClue = progressOf(playerId, w.tick).clues.length > 0;
  const canProbe = p.realm >= clan.minRealm && (sense >= clan.senseThreshold || hasClue);
  return {
    canProbe,
    hint: canProbe
      ? '此地林石间隐有古阵余韵，你以神识或线索似可窥破隐世门庭。'
      : '此地偶有若隐若现的雾障，似藏隐秘居所（需更高神识、手中线索或客卿引荐）。',
    minRealm: clan.minRealm,
    senseThreshold: clan.senseThreshold
  };
}

/** 标记某座隐世家族因全服大事件「破隐出世」（全服可见）。 */
export function revealHiddenClanGloballyInTx(clanId: string): boolean {
  return getDb().prepare('UPDATE hidden_clans SET revealed_globally=1 WHERE clan_id=?').run(clanId).changes === 1;
}

/** 在锚点以神识/线索识破隐世门庭（原子事务 + 写入修仙纪）。 */
export function probeHiddenClan(playerId: string) {
  const clans = ensureHiddenClansSync();
  const w = world();
  return transaction(() => {
    const p = loadPlayerById(playerId);
    if (!p) return { ok: false, error: 'player_not_found' };
    const clan = clans.find(c => c.anchorLoc === p.loc);
    if (!clan) return { ok: false, error: 'no_clan_here' };

    const rel = relationOfPlayerInClan(p.id, clan, w.day);
    if (rel.discovered) return { ok: true, alreadyDiscovered: true, clan: { ...clan, relation: rel } };
    if (p.realm < clan.minRealm) return { ok: false, error: 'realm_too_low', message: '修为尚浅，难以穿透此处护族禁制。' };

    const sense = Number(p.flags.fate?.sense ?? 10);
    const hasClue = progressOf(p.id, w.tick).clues.length > 0;
    if (sense < clan.senseThreshold && !hasClue) {
      return { ok: false, error: 'sense_too_low', message: '神识未能穿透雾障，可另寻线索或请世家客卿引荐。' };
    }

    const via = sense >= clan.senseThreshold ? '神识察微' : '循迹寻访';
    const text = `你在${clan.anchorLocName}借${via}窥破护族雾阵，识得隐世${clan.lineageLabel}「${clan.name}」（家主${clan.patriarchName}）。`;
    const factId = appendEventsWithIds(w, [{
      t: 'epic', actor: p.id, loc: p.loc, audience: 'self', memo: true, text
    }]).ids[0] ?? 0;

    getDb().prepare(
      `INSERT INTO hidden_clan_relations (player_id, clan_id, discovered, discovered_via, standing, last_fact_id)
       VALUES (?, ?, 1, ?, 2, ?)
       ON CONFLICT(player_id, clan_id) DO UPDATE SET
         discovered=1, discovered_via=excluded.discovered_via,
         standing=MAX(hidden_clan_relations.standing, 2), last_fact_id=excluded.last_fact_id`
    ).run(p.id, clan.clanId, via, factId);

    rememberEntryOnce(p.id, {
      id: `clan_disc_${clan.clanId}`,
      tick: w.tick, day: w.day,
      title: `识破门庭 · ${clan.name}`,
      body: text, factId,
      eventType: 'hidden_clan_discover',
      playerAge: playerAgeViewOf(p, w.day).ageYears
    });

    return {
      ok: true,
      discovered: true,
      text,
      factEventId: factId,
      clan: { ...clan, relation: relationOfPlayerInClan(p.id, clan, w.day) }
    };
  }, true);
}

/** 多人协作亮点：客卿及以上玩家每日可签发 1 份引荐拜帖，带同地好友识破隐世门庭。 */
export function issueClanReferral(issuerId: string, targetPlayerId: string, clanId: string) {
  if (issuerId === targetPlayerId) return { ok: false, error: 'cannot_refer_self' };
  const clan = ensureHiddenClansSync().find(c => c.clanId === clanId);
  if (!clan) return { ok: false, error: 'clan_not_found' };
  const w = world();
  return transaction(() => {
    const issuer = loadPlayerById(issuerId);
    const target = loadPlayerById(targetPlayerId);
    if (!issuer || !target) return { ok: false, error: 'player_not_found' };
    if (issuer.loc !== target.loc) return { ok: false, error: 'target_not_here', message: '对方不在当前地点，无法当面递交拜帖。' };

    const issuerRel = relationOfPlayerInClan(issuer.id, clan, w.day);
    if (!issuerRel.discovered || issuerRel.standing < HIDDEN_CLAN_GUEST_STANDING) {
      return { ok: false, error: 'not_clan_guest', message: '需达到「世家客卿」及以上身份方可签发引荐拜帖。' };
    }
    if (!issuerRel.canReferToday) {
      return { ok: false, error: 'referred_today', message: '今日已签发过该世家引荐拜帖，明日再试。' };
    }

    const targetRel = relationOfPlayerInClan(target.id, clan, w.day);
    if (targetRel.discovered) {
      return { ok: false, error: 'already_discovered', message: '对方早已识得该世家门庭。' };
    }

    const locName = LOCATIONS[issuer.loc]?.name ?? issuer.loc;
    const textIssuer = `你在${locName}将「${clan.name}」的引荐拜帖交予${target.name}，助其识得世家门庭。`;
    const textTarget = `${issuer.name}在${locName}递给你一枚「${clan.name}」引荐拜帖，你由此识得隐世${clan.lineageLabel}「${clan.name}」（锚点：${clan.anchorLocName}）。`;
    const ids = appendEventsWithIds(w, [
      { t: 'good', actor: issuer.id, loc: issuer.loc, audience: 'self', memo: true, text: textIssuer },
      { t: 'epic', actor: target.id, loc: target.loc, audience: 'self', memo: true, text: textTarget }
    ]).ids;
    const issuerFactId = ids[0] ?? 0;
    const targetFactId = ids[1] ?? 0;

    const db = getDb();
    db.prepare('UPDATE hidden_clan_relations SET last_referral_day=?, standing=MIN(?, standing+1) WHERE player_id=? AND clan_id=?')
      .run(w.day, HIDDEN_CLAN_STANDING_MAX, issuer.id, clan.clanId);
    db.prepare(
      `INSERT INTO hidden_clan_relations (player_id, clan_id, discovered, discovered_via, standing, invited_by, last_fact_id)
       VALUES (?, ?, 1, ?, 3, ?, ?)
       ON CONFLICT(player_id, clan_id) DO UPDATE SET
         discovered=1, discovered_via=excluded.discovered_via,
         standing=MAX(hidden_clan_relations.standing, 3), invited_by=excluded.invited_by, last_fact_id=excluded.last_fact_id`
    ).run(target.id, clan.clanId, `${issuer.name}引荐`, issuer.name, targetFactId);

    rememberEntryOnce(issuer.id, {
      id: `clan_ref_out_${clan.clanId}_${target.id}_d${w.day}`,
      tick: w.tick, day: w.day,
      title: `引荐入世家 · ${clan.name}`,
      body: textIssuer, factId: issuerFactId,
      eventType: 'hidden_clan_referral',
      playerAge: playerAgeViewOf(issuer, w.day).ageYears
    });
    rememberEntryOnce(target.id, {
      id: `clan_disc_${clan.clanId}`,
      tick: w.tick, day: w.day,
      title: `受荐识门庭 · ${clan.name}`,
      body: textTarget, factId: targetFactId,
      eventType: 'hidden_clan_discover',
      playerAge: playerAgeViewOf(target, w.day).ageYears
    });

    return {
      ok: true,
      text: textIssuer,
      targetName: target.name,
      clanName: clan.name,
      issuerRelation: relationOfPlayerInClan(issuer.id, clan, w.day)
    };
  }, true);
}

export type HiddenClanAction = 'pay_respect' | 'secret_errand' | 'consult_lore';

/** 玩家在隐世家族锚点进行日常客卿互动（拜会论道 / 交付家族密托 / 请教古籍秘闻），每日每族限一次防刷。 */
export function interactHiddenClan(playerId: string, clanId: string, action: HiddenClanAction = 'pay_respect') {
  const clan = ensureHiddenClansSync().find(c => c.clanId === clanId);
  if (!clan) return { ok: false, error: 'clan_not_found' };
  const w = world();
  return transaction(() => {
    const p = loadPlayerById(playerId);
    if (!p) return { ok: false, error: 'player_not_found' };
    if (p.loc !== clan.anchorLoc) return { ok: false, error: 'not_at_anchor_loc', message: `需前往【${clan.anchorLocName}】方可登门拜会。` };
    const rel = relationOfPlayerInClan(p.id, clan, w.day);
    if (!rel.discovered) return { ok: false, error: 'clan_not_discovered', message: '尚未识破该世家门庭。' };
    if (rel.rank === 'banished') return { ok: false, error: 'clan_banished', message: '该世家已对你下逐客令。' };
    if (!rel.canInteractToday) return { ok: false, error: 'interacted_today', message: '今日已拜会过该世家，明日再来。' };

    const attr = CLAN_LINEAGE_ATTR[clan.lineage];
    const traitBonus = traitCheckBonusOf(p.id, attr);
    const seed = `hidden_clan:${clan.clanId}:${p.id}:day${w.day}:${action}`;
    const dc = action === 'secret_errand' ? 11 : action === 'consult_lore' ? 13 : 10;
    const check = checkAttr(p, attr, dc, seed, traitBonus);
    const passed = check.outcome === 'success' || check.outcome === 'crit_success' || check.outcome === 'partial';

    let standingDelta = 0;
    let cultGain = 0;
    let stonesGain = 0;
    let rewardItems: Array<{ name: string; n: number }> | undefined;
    let consumedNote = '';
    const actionLabel = action === 'secret_errand' ? '交付家族密托' : action === 'consult_lore' ? '请教古籍秘闻' : '登门拜会论道';

    if (action === 'secret_errand') {
      if (itemCount(p, clan.errandItem) < 1) {
        return { ok: false, error: 'missing_errand_item', message: `此番家族密托需携「${clan.errandItem}」1 份方可交差。` };
      }
      removeItem(p, clan.errandItem, 1);
      consumedNote = `交付「${clan.errandItem}」1 份，`;
      standingDelta = passed ? 5 : 3;
      stonesGain = passed ? 14 : 8;
      cultGain = passed ? 16 : 8;
      if (rel.standing + standingDelta >= HIDDEN_CLAN_GUEST_STANDING && check.outcome === 'crit_success') {
        rewardItems = [{ name: '长青灵露', n: 1 }];
      }
    } else if (action === 'consult_lore') {
      standingDelta = passed ? 3 : 1;
      cultGain = passed ? 18 + Math.min(12, p.realm * 2) : 6;
    } else {
      standingDelta = passed ? 3 : 1;
      cultGain = passed ? 12 + Math.min(8, p.realm * 2) : 4;
      stonesGain = passed ? 4 : 0;
    }

    const nextStanding = Math.max(HIDDEN_CLAN_STANDING_MIN, Math.min(HIDDEN_CLAN_STANDING_MAX, rel.standing + standingDelta));
    const idemKey = `hidden_clan_act:${clan.clanId}:${p.id}:day${w.day}`;
    const grant = grantInTransaction(p, idemKey, {
      reason: `${clan.name} · ${actionLabel}`,
      ...(cultGain > 0 ? { cult: cultGain } : {}),
      ...(stonesGain > 0 ? { stones: stonesGain } : {}),
      ...(rewardItems ? { items: rewardItems } : {})
    }, w.tick);
    if (!grant.ok) throw new Error(grant.error ?? 'grant_failed');

    const rewardParts: string[] = [];
    if (grant.applied?.cult) rewardParts.push(`修为 +${grant.applied.cult}`);
    if (grant.applied?.stones) rewardParts.push(`灵石 +${grant.applied.stones}`);
    if (rewardItems?.length) rewardParts.push(`${rewardItems[0]!.name} ×1${grant.pending?.length ? '（转待领）' : ''}`);
    const nextRank = hiddenClanRankOf(true, nextStanding);
    const text = `你在${clan.anchorLocName}拜访隐世${clan.lineageLabel}「${clan.name}」（${clan.patriarchName}）${actionLabel}，${consumedNote}${rewardParts.length ? '获' + rewardParts.join('、') : '略有感悟'}；如今你在该族身份为「${CLAN_RANK_LABELS[nextRank]}」。`;

    const factEventId = appendEventsWithIds(w, [{
      t: 'epic', actor: p.id, loc: p.loc, audience: 'self', memo: true, text
    }]).ids[0] ?? 0;

    getDb().prepare(
      `INSERT INTO hidden_clan_relations (player_id, clan_id, discovered, discovered_via, standing, tasks_done, last_interact_day, last_fact_id)
       VALUES (?, ?, 1, ?, ?, ?, ?, ?)
       ON CONFLICT(player_id, clan_id) DO UPDATE SET
         discovered=1,
         standing=excluded.standing,
         tasks_done=hidden_clan_relations.tasks_done + ?,
         last_interact_day=excluded.last_interact_day,
         last_fact_id=excluded.last_fact_id`
    ).run(
      p.id, clan.clanId, rel.discoveredVia || '登门拜会', nextStanding,
      action === 'secret_errand' ? 1 : 0, w.day, factEventId,
      action === 'secret_errand' ? 1 : 0
    );

    rememberEntryOnce(p.id, {
      id: `clan_act_${clan.clanId}_d${w.day}`,
      tick: w.tick, day: w.day,
      title: `${actionLabel} · ${clan.name}`,
      body: text, factId: factEventId,
      eventType: 'hidden_clan_interact',
      playerAge: playerAgeViewOf(p, w.day).ageYears
    });

    savePlayer(p);
    return {
      ok: true,
      text,
      factEventId,
      check,
      applied: grant.applied,
      pending: !!grant.pending?.length,
      relation: relationOfPlayerInClan(p.id, clan, w.day)
    };
  }, true);
}

/** 为指定隐世家族调用 `hidden_clan_forge` 深化族名、祖训、隐居白描、家主/长老名与镇族秘术（幂等冻结）。 */
export async function enrichHiddenClanWithAi(clanId: string): Promise<{ ok: boolean; upgraded: boolean; clan: HiddenClanRecord | null; reason?: string }> {
  const all = ensureHiddenClansSync();
  const current = all.find(c => c.clanId === clanId) ?? null;
  if (!current) return { ok: false, upgraded: false, clan: null, reason: 'clan_not_found' };
  if (current.source === 'ai') return { ok: true, upgraded: false, clan: current, reason: 'already_ai' };
  if (!isAiEnabled() || !isWorldModuleAiEnabled('hidden_clans')) {
    return { ok: true, upgraded: false, clan: current, reason: !isAiEnabled() ? 'ai_disabled' : 'module_disabled' };
  }

  const w = world();
  const takenClanNames = new Set<string>([
    ...all.filter(c => c.clanId !== clanId).map(c => c.name),
    ...ensureDynamicSectsSync().map(s => s.name)
  ]);
  const takenNpcNames = new Set<string>([
    ...all.filter(c => c.clanId !== clanId).flatMap(c => [c.patriarchName, c.elderName]),
    ...ensureDynamicSectsSync().map(s => s.leaderName),
    ...Object.values(w.npcDefs ?? {}).map(d => d.identity?.name).filter((x): x is string => typeof x === 'string' && x.length > 0)
  ]);

  const payload = JSON.stringify({
    surname: current.surname,
    anchor_loc_name: current.anchorLocName,
    lineage: current.lineageLabel,
    stance: current.stanceLabel,
    allied_sect: current.alliedSectName,
    rival_sect: current.rivalSectName,
    existing_names: [...takenClanNames, ...takenNpcNames].slice(0, 28),
    fallback_reference: {
      name: current.name, creed: current.creed, secretIntro: current.secretIntro,
      patriarchName: current.patriarchName, elderName: current.elderName, heirloomArt: current.heirloomArt
    }
  });

  try {
    const r = await requestAi({
      kind: 'hidden_clan_forge',
      view: { kind: 'hidden_clan_forge', ruleText: payload, loc: current.anchorLoc },
      accounting: { scope: 'shared' },
      budget: { ...aiBudget('light', Math.max(5000, Math.min(8000, AI_TIMEOUT_MS)), 'off'), maxRetries: 0, maxOutputTokens: 500 }
    });
    const copy = takeStructured({ ...r, json: structuredOfResult(r) }, raw =>
      validateHiddenClanCopy(raw, current.surname, takenClanNames, takenNpcNames)
    );
    if (!copy) {
      domainLog('HIDDEN_CLAN_FORGE_REJECTED', {
        clanId, aiOk: r.ok, error: r.error ?? 'validator_reject',
        sample: typeof r.text === 'string' ? r.text.slice(0, 140) : ''
      });
      return { ok: true, upgraded: false, clan: current, reason: r.ok ? 'validator_reject' : (r.error ?? 'ai_failed') };
    }

    const updated = transaction<HiddenClanRecord | null>(() => {
      const db = getDb();
      const fresh = db.prepare(
        `SELECT clan_id, slot_index, anchor_loc, surname, name, lineage, stance, min_realm, sense_threshold,
                patriarch_name, elder_name, creed, secret_intro, heirloom_art, allied_sect_id, rival_sect_id,
                revealed_globally, source, created_tick
         FROM hidden_clans WHERE clan_id=?`
      ).get(clanId) as unknown as HiddenClanRow | undefined;
      if (!fresh) return null;
      if (fresh.source === 'ai') return rowToClan(fresh);
      const alreadyDiscovered = Number(fresh.revealed_globally ?? 0) === 1
        || Boolean(db.prepare('SELECT 1 FROM hidden_clan_relations WHERE clan_id=? AND discovered=1 LIMIT 1').get(clanId));
      const finalName = alreadyDiscovered ? String(fresh.name) : copy.name;
      const finalPatriarch = alreadyDiscovered ? String(fresh.patriarch_name) : copy.patriarchName;
      const finalElder = alreadyDiscovered ? String(fresh.elder_name) : copy.elderName;
      db.prepare(
        "UPDATE hidden_clans SET name=?, creed=?, secret_intro=?, patriarch_name=?, elder_name=?, heirloom_art=?, source='ai' WHERE clan_id=?"
      ).run(finalName, copy.creed, copy.secretIntro, finalPatriarch, finalElder, copy.heirloomArt, clanId);
      const after = db.prepare(
        `SELECT clan_id, slot_index, anchor_loc, surname, name, lineage, stance, min_realm, sense_threshold,
                patriarch_name, elder_name, creed, secret_intro, heirloom_art, allied_sect_id, rival_sect_id,
                revealed_globally, source, created_tick
         FROM hidden_clans WHERE clan_id=?`
      ).get(clanId) as unknown as HiddenClanRow | undefined;
      return after ? rowToClan(after) : null;
    }, true);
    return updated
      ? { ok: true, upgraded: updated.source === 'ai', clan: updated }
      : { ok: false, upgraded: false, clan: current, reason: 'persist_failed' };
  } catch {
    return { ok: true, upgraded: false, clan: current, reason: 'exception' };
  }
}

/** 供防撞名守卫只读获取全部隐世家族家主/长老名（仅用于服务端内部校验，绝不下发给未识破玩家）。 */
export function allHiddenClanPersonNames(): Array<{ clanId: string; anchorLoc: string; name: string }> {
  try {
    return ensureHiddenClansSync().flatMap(c => [
      { clanId: c.clanId, anchorLoc: c.anchorLoc, name: c.patriarchName },
      { clanId: c.clanId, anchorLoc: c.anchorLoc, name: c.elderName }
    ]);
  } catch {
    return [];
  }
}
