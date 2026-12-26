/**
 * 阶段四服务层：核心宗门周期风波 + 江湖随机中小宗门/洞府持久化与互动结算。
 *
 * 纪律：
 * 1. 核心宗门风波按 (sect_id, cycle) 全服唯一，规则先落库，AI 深化不改风波类型与数值修正；
 * 2. 江湖随机中小宗门按 worldSeed 在边地锚点生成 3 座（上限 4 座），持久化冻结，不改动主线拓扑；
 * 3. 玩家拜访/交流/切磋严格校验位置、境界与每日一次防刷，经 checkAttr（自动含词条加值）与 grantInTransaction 原子落库。
 */
import { getDb, transaction } from '../db/driver.ts';
import { appendEventsWithIds } from '../db/repositories/event-repo.ts';
import { rememberEntryOnce } from '../db/repositories/llm-world-state-repo.ts';
import { loadPlayerById, savePlayer } from '../db/repositories/player-repo.ts';
import { playerAgeViewOf } from '../domain/age-lifespan.ts';
import { checkAttr } from '../domain/check.ts';
import {
  buildRuleDynamicSect,
  buildRuleSectAffair,
  coreSectIdForLocation,
  coreSectNameOf,
  DEFAULT_DYNAMIC_SECT_COUNT,
  DYNAMIC_SECT_STANDING_MAX,
  DYNAMIC_SECT_STANDING_MIN,
  dynamicSectStandingBand,
  MAX_DYNAMIC_SECTS,
  sanitizeSectAffairMods,
  SECT_AFFAIR_SPECS,
  SECT_ALIGNMENT_LABELS,
  SECT_STYLE_CHECK_ATTR,
  SECT_STYLE_LABELS,
  sectAffairCycleOfDay,
  validateDynamicSectCopy,
  validateSectAffairCopy,
  type DynamicSectAlignment,
  type DynamicSectRecord,
  type DynamicSectStandingView,
  type DynamicSectStyle,
  type SectAffairKind,
  type SectAffairRecord
} from '../domain/dynamic-sects.ts';
import { worldSeedOf } from '../domain/store.ts';
import { LOCATIONS } from '../domain/world-data.ts';
import { bandOf } from '../domain/world-evolution.ts';
import { AI_TIMEOUT_MS } from '../shared/config.ts';
import { isWorldModuleAiEnabled, worldModuleTunables } from '../shared/world-modules.ts';
import { aiBudget, isAiEnabled, requestAi, takeStructured } from './ai-gateway.ts';
import { structuredOfResult } from './cognition-runner.ts';
import { domainLog } from './domain-log.ts';
import { traitCheckBonusOf } from './player-traits-service.ts';
import { grantInTransaction } from './reward-service.ts';
import { world } from './runtime.ts';
import { activeGlobalPulseOf } from './world-pulse.ts';

/* ================= 一、核心宗门动态风波 ================= */

interface SectAffairRow {
  sect_id: string;
  cycle: number;
  affair_kind: string;
  title: string;
  notice: string;
  rumors_json: string;
  mods_json: string;
  source: 'rule' | 'ai';
  created_day: number;
  created_tick: number;
}

function affairRowToRecord(r: SectAffairRow): SectAffairRecord {
  const affairKind: SectAffairKind = Object.hasOwn(SECT_AFFAIR_SPECS, r.affair_kind)
    ? r.affair_kind as SectAffairKind : 'elder_lecture';
  const spec = SECT_AFFAIR_SPECS[affairKind];
  const sectName = coreSectNameOf(r.sect_id);
  let rumors: [string, string] = spec.buildRule(sectName).rumors;
  try {
    const arr = JSON.parse(String(r.rumors_json));
    if (Array.isArray(arr) && arr.length >= 2 && typeof arr[0] === 'string' && typeof arr[1] === 'string') {
      rumors = [arr[0], arr[1]];
    }
  } catch { /* 保留默认 */ }
  let rawMods: unknown = spec.mods;
  try { rawMods = JSON.parse(String(r.mods_json)); } catch { rawMods = spec.mods; }
  return {
    sectId: String(r.sect_id),
    sectName,
    cycle: Number(r.cycle),
    affairKind,
    affairLabel: spec.label,
    title: String(r.title),
    notice: String(r.notice),
    rumors,
    mods: sanitizeSectAffairMods(rawMods),
    modsSummary: spec.summary,
    source: r.source === 'ai' ? 'ai' : 'rule',
    createdDay: Number(r.created_day),
    createdTick: Number(r.created_tick)
  };
}

/** 同步确保当前宗门地点的本周期规则风波已落库；非宗门地点返回 null。 */
export function sectAffairForLocation(loc: string): SectAffairRecord | null {
  const sectId = coreSectIdForLocation(loc);
  if (!sectId) return null;
  const w = world();
  const cycle = sectAffairCycleOfDay(w.day, worldModuleTunables().sectAffairCycleDays);
  const db = getDb();
  const existing = db.prepare(
    'SELECT sect_id, cycle, affair_kind, title, notice, rumors_json, mods_json, source, created_day, created_tick FROM sect_affairs WHERE sect_id=? AND cycle=?'
  ).get(sectId, cycle) as unknown as SectAffairRow | undefined;
  if (existing) return affairRowToRecord(existing);

  const built = buildRuleSectAffair(worldSeedOf(w), sectId, cycle, w.day, w.tick, w.vars);
  try {
    db.prepare(
      `INSERT OR IGNORE INTO sect_affairs
        (sect_id, cycle, affair_kind, title, notice, rumors_json, mods_json, source, created_day, created_tick)
       VALUES (?,?,?,?,?,?,?,?,?,?)`
    ).run(
      built.sectId, built.cycle, built.affairKind, built.title, built.notice,
      JSON.stringify(built.rumors), JSON.stringify(built.mods), 'rule', built.createdDay, built.createdTick
    );
  } catch { /* 并发容错 */ }
  const after = db.prepare(
    'SELECT sect_id, cycle, affair_kind, title, notice, rumors_json, mods_json, source, created_day, created_tick FROM sect_affairs WHERE sect_id=? AND cycle=?'
  ).get(sectId, cycle) as unknown as SectAffairRow | undefined;
  return after ? affairRowToRecord(after) : built;
}

/** 为本周期核心宗门风波调用 `sect_affair_gen` 深化告示与同门议论（共享预算、幂等、绝不改规则修正）。 */
export async function enrichSectAffairWithAi(loc: string): Promise<{ ok: boolean; upgraded: boolean; affair: SectAffairRecord | null; reason?: string }> {
  const current = sectAffairForLocation(loc);
  if (!current) return { ok: false, upgraded: false, affair: null, reason: 'not_a_sect' };
  if (current.source === 'ai') return { ok: true, upgraded: false, affair: current, reason: 'already_ai' };
  if (!isAiEnabled() || !isWorldModuleAiEnabled('sect_affairs')) {
    return { ok: true, upgraded: false, affair: current, reason: !isAiEnabled() ? 'ai_disabled' : 'module_disabled' };
  }

  const w = world();
  const pulse = activeGlobalPulseOf(w, { loc });
  const payload = JSON.stringify({
    sect_name: current.sectName,
    affair_type: current.affairLabel,
    public_situation: {
      route_safety: bandOf('route_safety', w.vars.route_safety, 'steady'),
      prosperity: bandOf('zhen_prosperity', w.vars.zhen_prosperity, 'steady')
    },
    ...(pulse.activeIncidents.length ? { active_incidents: pulse.activeIncidents.map(i => i.summary) } : {}),
    ...(pulse.majorWorldIncidents.length ? { major_world_incidents: pulse.majorWorldIncidents.map(i => `${i.title}（${i.phase}）`) } : {}),
    ...(pulse.situationHighlights.length ? { situation_highlights: pulse.situationHighlights } : {}),
    fallback_reference: { title: current.title, notice: current.notice, rumors: current.rumors }
  });

  try {
    const r = await requestAi({
      kind: 'sect_affair_gen',
      view: { kind: 'sect_affair_gen', ruleText: payload, loc },
      accounting: { scope: 'shared' },
      budget: { ...aiBudget('light', Math.max(5000, Math.min(8000, AI_TIMEOUT_MS)), 'off'), maxRetries: 0, maxOutputTokens: 500 }
    });
    const copy = takeStructured({ ...r, json: structuredOfResult(r) }, raw => validateSectAffairCopy(raw));
    if (!copy) {
      domainLog('SECT_AFFAIR_GEN_REJECTED', {
        sectId: current.sectId, cycle: current.cycle, aiOk: r.ok,
        error: r.error ?? 'validator_reject',
        sample: typeof r.text === 'string' ? r.text.slice(0, 140) : ''
      });
      return { ok: true, upgraded: false, affair: current, reason: r.ok ? 'validator_reject' : (r.error ?? 'ai_failed') };
    }
    const updated = transaction<SectAffairRecord | null>(() => {
      const db = getDb();
      const fresh = db.prepare(
        'SELECT sect_id, cycle, affair_kind, title, notice, rumors_json, mods_json, source, created_day, created_tick FROM sect_affairs WHERE sect_id=? AND cycle=?'
      ).get(current.sectId, current.cycle) as unknown as SectAffairRow | undefined;
      if (!fresh) return null;
      if (fresh.source === 'ai') return affairRowToRecord(fresh);
      db.prepare(
        "UPDATE sect_affairs SET title=?, notice=?, rumors_json=?, source='ai' WHERE sect_id=? AND cycle=?"
      ).run(copy.title, copy.notice, JSON.stringify(copy.rumors), current.sectId, current.cycle);
      const after = db.prepare(
        'SELECT sect_id, cycle, affair_kind, title, notice, rumors_json, mods_json, source, created_day, created_tick FROM sect_affairs WHERE sect_id=? AND cycle=?'
      ).get(current.sectId, current.cycle) as unknown as SectAffairRow | undefined;
      return after ? affairRowToRecord(after) : null;
    }, true);
    return updated
      ? { ok: true, upgraded: updated.source === 'ai', affair: updated }
      : { ok: false, upgraded: false, affair: current, reason: 'persist_failed' };
  } catch {
    return { ok: true, upgraded: false, affair: current, reason: 'exception' };
  }
}

/* ================= 二、江湖随机中小宗门与洞府 ================= */

interface DynamicSectRow {
  sect_id: string;
  slot_index: number;
  anchor_loc: string;
  school_style: DynamicSectStyle;
  alignment: DynamicSectAlignment;
  min_realm: number;
  name: string;
  creed: string;
  intro: string;
  leader_name: string;
  leader_title: string;
  signature_art: string;
  specialty_json: string;
  source: 'rule' | 'ai';
  created_tick: number;
}

function sectRowToRecord(r: DynamicSectRow): DynamicSectRecord {
  let specialtyItems: string[] = ['干粮'];
  try {
    const arr = JSON.parse(String(r.specialty_json));
    if (Array.isArray(arr) && arr.length) specialtyItems = arr.filter((x): x is string => typeof x === 'string');
  } catch { /* 保留默认 */ }
  return {
    sectId: String(r.sect_id),
    slotIndex: Number(r.slot_index),
    anchorLoc: String(r.anchor_loc),
    anchorLocName: LOCATIONS[r.anchor_loc]?.name ?? String(r.anchor_loc),
    schoolStyle: r.school_style,
    styleLabel: SECT_STYLE_LABELS[r.school_style] ?? '散修一脉',
    alignment: r.alignment,
    alignmentLabel: SECT_ALIGNMENT_LABELS[r.alignment] ?? '隐世散脉',
    minRealm: Number(r.min_realm ?? 0),
    name: String(r.name),
    creed: String(r.creed),
    intro: String(r.intro),
    leaderName: String(r.leader_name),
    leaderTitle: String(r.leader_title),
    signatureArt: String(r.signature_art),
    specialtyItems,
    source: r.source === 'ai' ? 'ai' : 'rule',
    createdTick: Number(r.created_tick ?? 0)
  };
}

/** 幂等确保本世界已按 worldSeed 生成随机江湖中小宗门（默认 3 座，上限 4 座，可通过 WORLD_DYNAMIC_SECT_COUNT 调整）。 */
export function ensureDynamicSectsSync(count = worldModuleTunables().dynamicSectCount ?? DEFAULT_DYNAMIC_SECT_COUNT): DynamicSectRecord[] {
  const safeCount = Math.max(1, Math.min(MAX_DYNAMIC_SECTS, Math.trunc(count)));
  const db = getDb();
  const existing = db.prepare(
    `SELECT sect_id, slot_index, anchor_loc, school_style, alignment, min_realm, name, creed, intro,
            leader_name, leader_title, signature_art, specialty_json, source, created_tick
     FROM dynamic_sects ORDER BY slot_index ASC`
  ).all() as unknown as DynamicSectRow[];
  if (existing.length >= safeCount) return existing.slice(0, MAX_DYNAMIC_SECTS).map(sectRowToRecord);

  const w = world();
  const seed = worldSeedOf(w);
  for (let slot = 0; slot < safeCount; slot++) {
    if (existing.some(e => Number(e.slot_index) === slot)) continue;
    const built = buildRuleDynamicSect(seed, slot, w.tick);
    try {
      db.prepare(
        `INSERT OR IGNORE INTO dynamic_sects
          (sect_id, slot_index, anchor_loc, school_style, alignment, min_realm, name, creed, intro,
           leader_name, leader_title, signature_art, specialty_json, source, created_tick)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
      ).run(
        built.sectId, built.slotIndex, built.anchorLoc, built.schoolStyle, built.alignment, built.minRealm,
        built.name, built.creed, built.intro, built.leaderName, built.leaderTitle, built.signatureArt,
        JSON.stringify(built.specialtyItems), 'rule', built.createdTick
      );
    } catch { /* 并发容错 */ }
  }
  const rows = db.prepare(
    `SELECT sect_id, slot_index, anchor_loc, school_style, alignment, min_realm, name, creed, intro,
            leader_name, leader_title, signature_art, specialty_json, source, created_tick
     FROM dynamic_sects ORDER BY slot_index ASC LIMIT ?`
  ).all(MAX_DYNAMIC_SECTS) as unknown as DynamicSectRow[];
  return rows.map(sectRowToRecord);
}

export function standingOfPlayerInDynamicSect(playerId: string, sectId: string, currentDay: number): DynamicSectStandingView {
  const row = getDb().prepare(
    'SELECT standing, visits, last_visit_day FROM dynamic_sect_relations WHERE player_id=? AND sect_id=?'
  ).get(playerId, sectId) as { standing?: number; visits?: number; last_visit_day?: number } | undefined;
  const standing = Number(row?.standing ?? 0);
  const visits = Number(row?.visits ?? 0);
  const lastVisitDay = Number(row?.last_visit_day ?? 0);
  return {
    standing,
    band: dynamicSectStandingBand(standing),
    visits,
    lastVisitDay,
    canVisitToday: lastVisitDay < currentDay
  };
}

export function listDynamicSectsForPlayer(playerId: string) {
  const w = world();
  const sects = ensureDynamicSectsSync();
  return sects.map(s => ({
    ...s,
    relation: standingOfPlayerInDynamicSect(playerId, s.sectId, w.day)
  }));
}

export function dynamicSectAtLocation(loc: string, playerId?: string) {
  const w = world();
  const sect = ensureDynamicSectsSync().find(s => s.anchorLoc === loc) ?? null;
  if (!sect) return null;
  return {
    ...sect,
    ...(playerId ? { relation: standingOfPlayerInDynamicSect(playerId, sect.sectId, w.day) } : {})
  };
}

/** 为指定江湖小宗门调用 `dynamic_sect_forge`（一生至多深化一次、幂等、绝不改流派/倾向/锚点/准入境界）。 */
export async function enrichDynamicSectWithAi(sectId: string): Promise<{ ok: boolean; upgraded: boolean; sect: DynamicSectRecord | null; reason?: string }> {
  const all = ensureDynamicSectsSync();
  const current = all.find(s => s.sectId === sectId) ?? null;
  if (!current) return { ok: false, upgraded: false, sect: null, reason: 'sect_not_found' };
  if (current.source === 'ai') return { ok: true, upgraded: false, sect: current, reason: 'already_ai' };
  if (!isAiEnabled() || !isWorldModuleAiEnabled('dynamic_sects')) {
    return { ok: true, upgraded: false, sect: current, reason: !isAiEnabled() ? 'ai_disabled' : 'module_disabled' };
  }

  const takenNames = new Set(all.filter(s => s.sectId !== sectId).map(s => s.name));
  const w = world();
  const takenNpcNames = new Set<string>([
    ...all.filter(s => s.sectId !== sectId).map(s => s.leaderName),
    ...Object.values(w.npcDefs ?? {}).map(d => d.identity?.name).filter((x): x is string => typeof x === 'string' && x.length > 0)
  ]);
  const payload = JSON.stringify({
    anchor_loc_name: current.anchorLocName,
    school_style: current.styleLabel,
    alignment: current.alignmentLabel,
    leader_title: current.leaderTitle,
    existing_sect_names: [...takenNames],
    existing_npc_names: [...takenNpcNames].slice(0, 24),
    fallback_reference: {
      name: current.name, creed: current.creed, intro: current.intro,
      leaderName: current.leaderName, signatureArt: current.signatureArt
    }
  });

  try {
    const r = await requestAi({
      kind: 'dynamic_sect_forge',
      view: { kind: 'dynamic_sect_forge', ruleText: payload, loc: current.anchorLoc },
      accounting: { scope: 'shared' },
      budget: { ...aiBudget('light', Math.max(5000, Math.min(8000, AI_TIMEOUT_MS)), 'off'), maxRetries: 0, maxOutputTokens: 500 }
    });
    const copy = takeStructured({ ...r, json: structuredOfResult(r) }, raw => validateDynamicSectCopy(raw, takenNames, takenNpcNames));
    if (!copy) {
      domainLog('DYNAMIC_SECT_FORGE_REJECTED', {
        sectId, aiOk: r.ok, error: r.error ?? 'validator_reject',
        sample: typeof r.text === 'string' ? r.text.slice(0, 140) : ''
      });
      return { ok: true, upgraded: false, sect: current, reason: r.ok ? 'validator_reject' : (r.error ?? 'ai_failed') };
    }
    const updated = transaction<DynamicSectRecord | null>(() => {
      const db = getDb();
      const fresh = db.prepare(
        `SELECT sect_id, slot_index, anchor_loc, school_style, alignment, min_realm, name, creed, intro,
                leader_name, leader_title, signature_art, specialty_json, source, created_tick
         FROM dynamic_sects WHERE sect_id=?`
      ).get(sectId) as unknown as DynamicSectRow | undefined;
      if (!fresh) return null;
      if (fresh.source === 'ai') return sectRowToRecord(fresh);
      db.prepare(
        "UPDATE dynamic_sects SET name=?, creed=?, intro=?, leader_name=?, signature_art=?, source='ai' WHERE sect_id=?"
      ).run(copy.name, copy.creed, copy.intro, copy.leaderName, copy.signatureArt, sectId);
      const after = db.prepare(
        `SELECT sect_id, slot_index, anchor_loc, school_style, alignment, min_realm, name, creed, intro,
                leader_name, leader_title, signature_art, specialty_json, source, created_tick
         FROM dynamic_sects WHERE sect_id=?`
      ).get(sectId) as unknown as DynamicSectRow | undefined;
      return after ? sectRowToRecord(after) : null;
    }, true);
    return updated
      ? { ok: true, upgraded: updated.source === 'ai', sect: updated }
      : { ok: false, upgraded: false, sect: current, reason: 'persist_failed' };
  } catch {
    return { ok: true, upgraded: false, sect: current, reason: 'exception' };
  }
}

export type DynamicSectVisitAction = 'visit' | 'exchange' | 'challenge';

/**
 * 玩家在锚点处与江湖随机小宗门互动（纯规则原子事务，每日每宗限一次防刷）。
 * - visit（拜山论道）：温和修为 + 立场提升；
 * - exchange（以礼相交）：小额灵石往来 + 立场大幅提升；
 * - challenge（登门切磋）：较高难度检定，成则获较多修为但立场下降（偏门反敬强者略缓）。
 */
export function visitDynamicSect(playerId: string, sectId: string, action: DynamicSectVisitAction = 'visit') {
  const sects = ensureDynamicSectsSync();
  const sect = sects.find(s => s.sectId === sectId);
  if (!sect) return { ok: false, error: 'sect_not_found' };
  const w = world();
  return transaction(() => {
    const p = loadPlayerById(playerId);
    if (!p) return { ok: false, error: 'player_not_found' };
    if (p.loc !== sect.anchorLoc) return { ok: false, error: 'not_at_anchor_loc' };
    if (p.realm < sect.minRealm) return { ok: false, error: 'realm_too_low' };

    const rel = standingOfPlayerInDynamicSect(p.id, sect.sectId, w.day);
    if (!rel.canVisitToday) return { ok: false, error: 'visited_today' };

    const attr = SECT_STYLE_CHECK_ATTR[sect.schoolStyle];
    const traitBonus = traitCheckBonusOf(p.id, attr);
    const dc = action === 'challenge' ? 14 : action === 'exchange' ? 10 : 11;
    const seed = `dyn_sect:${sect.sectId}:${p.id}:day${w.day}:${action}`;
    const check = checkAttr(p, attr, dc, seed, traitBonus);
    const passed = check.outcome === 'success' || check.outcome === 'crit_success' || check.outcome === 'partial';

    let standingDelta = 0;
    let cultGain = 0;
    let stonesGain = 0;
    const actionLabel = action === 'challenge' ? '登门切磋' : action === 'exchange' ? '以礼相交' : '拜山论道';
    if (action === 'visit') {
      standingDelta = passed ? 3 : 1;
      cultGain = passed ? 12 + Math.min(10, p.realm * 2) : 4;
    } else if (action === 'exchange') {
      standingDelta = passed ? 5 : 2;
      stonesGain = passed ? 6 : 2;
    } else {
      standingDelta = sect.alignment === 'unorthodox' ? (passed ? -1 : -4) : (passed ? -3 : -5);
      cultGain = passed ? 20 + Math.min(12, p.realm * 3) : 6;
    }

    const nextStanding = Math.max(
      DYNAMIC_SECT_STANDING_MIN,
      Math.min(DYNAMIC_SECT_STANDING_MAX, rel.standing + standingDelta)
    );
    const idemKey = `dyn_sect_visit:${sect.sectId}:${p.id}:day${w.day}`;
    const grant = grantInTransaction(p, idemKey, {
      reason: `${sect.name} · ${actionLabel}`,
      ...(cultGain > 0 ? { cult: cultGain } : {}),
      ...(stonesGain > 0 ? { stones: stonesGain } : {})
    }, w.tick);
    if (!grant.ok) throw new Error(grant.error ?? 'grant_failed');

    const outcomeLabel: Record<string, string> = {
      crit_fail: '大败而归', fail: '略逊一筹', partial: '平分秋色', success: '颇有所得', crit_success: '惊艳四座'
    };
    const rewardParts: string[] = [];
    if (grant.applied?.cult) rewardParts.push(`修为 +${grant.applied.cult}`);
    if (grant.applied?.stones) rewardParts.push(`灵石 +${grant.applied.stones}`);
    const text = `你在${sect.anchorLocName}前往「${sect.name}」（${sect.leaderTitle}${sect.leaderName}）${actionLabel}，此番${outcomeLabel[check.outcome] ?? check.outcome}${rewardParts.length ? '，' + rewardParts.join('、') : ''}；如今该宗待你「${dynamicSectStandingBand(nextStanding)}」。`;

    const factEventId = appendEventsWithIds(w, [{
      t: 'epic', actor: p.id, loc: p.loc, audience: 'self', memo: true, text
    }]).ids[0] ?? 0;

    getDb().prepare(
      `INSERT INTO dynamic_sect_relations (player_id, sect_id, standing, visits, last_visit_day, last_fact_id)
       VALUES (?,?,?,?,?,?)
       ON CONFLICT(player_id, sect_id) DO UPDATE SET
         standing=excluded.standing, visits=dynamic_sect_relations.visits+1,
         last_visit_day=excluded.last_visit_day, last_fact_id=excluded.last_fact_id`
    ).run(p.id, sect.sectId, nextStanding, 1, w.day, factEventId);

    rememberEntryOnce(p.id, {
      id: `dyn_sect_${sect.sectId}_d${w.day}`,
      tick: w.tick,
      day: w.day,
      title: `${actionLabel} · ${sect.name}`,
      body: text,
      factId: factEventId,
      eventType: 'dynamic_sect_visit',
      playerAge: playerAgeViewOf(p, w.day).ageYears
    });

    savePlayer(p);
    return {
      ok: true,
      text,
      factEventId,
      check,
      applied: grant.applied,
      relation: standingOfPlayerInDynamicSect(p.id, sect.sectId, w.day)
    };
  }, true);
}
