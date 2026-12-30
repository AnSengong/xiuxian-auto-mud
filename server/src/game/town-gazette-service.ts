/**
 * 小镇周期风貌与时局服务（SQLite 全服共享 + 规则兜底 + town_gazette 大模型采风润色）。
 *
 * 纪律：
 * 1. 每 3 个世界日一个周期，主键 (town_id, cycle) 保证全服共享、绝不因多玩家重复烧 Token；
 * 2. 规则层先按世界变量加权抽定 seed_kind 与 mods_json 并落库，大模型仅执笔 title / sketch / rumors；
 * 3. 任何 AI 失败、超时或防幻觉拦截均静默保留规则风貌志，绝不改变规则修正。
 */
import { getDb, transaction } from '../db/driver.ts';
import {
  buildRuleGazette,
  gazetteCycleOfDay,
  sanitizeTownMods,
  TOWN_SEED_SPECS,
  townDefOf,
  townIdForLocation,
  TOWNS,
  validateGazetteCopy,
  type TownGazetteRecord,
  type TownId,
  type TownSeedKind
} from '../domain/town-gazette.ts';
import { worldSeedOf } from '../domain/store.ts';
import { bandOf } from '../domain/world-evolution.ts';
import { AI_TIMEOUT_MS } from '../shared/config.ts';
import { isWorldModuleAiEnabled, worldModuleTunables } from '../shared/world-modules.ts';
import { aiBudget, isAiEnabled, requestAi, takeStructured } from './ai-gateway.ts';
import { structuredOfResult } from './cognition-runner.ts';
import { domainLog } from './domain-log.ts';
import { world } from './runtime.ts';
import { activeGlobalPulseOf } from './world-pulse.ts';

interface GazetteRow {
  town_id: string;
  cycle: number;
  seed_kind: string;
  title: string;
  sketch: string;
  rumors_json: string;
  mods_json: string;
  source: 'rule' | 'ai';
  created_day: number;
  created_tick: number;
}

function rowToRecord(r: GazetteRow): TownGazetteRecord | null {
  if (!Object.hasOwn(TOWNS, r.town_id)) return null;
  const townId = r.town_id as TownId;
  const town = townDefOf(townId);
  const seedKind: TownSeedKind = Object.hasOwn(TOWN_SEED_SPECS, r.seed_kind)
    ? r.seed_kind as TownSeedKind : 'wanderers_gather';
  const spec = TOWN_SEED_SPECS[seedKind];
  let rumors: [string, string] = spec.buildRule(town).rumors;
  try {
    const parsed = JSON.parse(String(r.rumors_json));
    if (Array.isArray(parsed) && parsed.length >= 2 && typeof parsed[0] === 'string' && typeof parsed[1] === 'string') {
      rumors = [parsed[0], parsed[1]];
    }
  } catch { /* 保留规则默认 */ }
  let rawMods: unknown = spec.mods;
  try { rawMods = JSON.parse(String(r.mods_json)); } catch { rawMods = spec.mods; }
  return {
    townId,
    townName: town.name,
    cycle: Number(r.cycle),
    seedKind,
    seedLabel: spec.label,
    title: String(r.title),
    sketch: String(r.sketch),
    rumors,
    mods: sanitizeTownMods(rawMods),
    modsSummary: spec.summary,
    source: r.source === 'ai' ? 'ai' : 'rule',
    createdDay: Number(r.created_day),
    createdTick: Number(r.created_tick)
  };
}

function resolveTownId(locOrTownId: string): TownId | null {
  if (Object.hasOwn(TOWNS, locOrTownId)) return locOrTownId as TownId;
  return townIdForLocation(locOrTownId);
}

/** 同步读取或按当前世界日周期幂等生成本周期规则镇志（零网络、全服共享）。 */
export function ensureTownGazetteSync(locOrTownId: string): TownGazetteRecord | null {
  const townId = resolveTownId(locOrTownId);
  if (!townId) return null;
  const w = world();
  const cycle = gazetteCycleOfDay(w.day, worldModuleTunables().townGazetteCycleDays);
  const db = getDb();
  const existing = db.prepare(
    'SELECT town_id, cycle, seed_kind, title, sketch, rumors_json, mods_json, source, created_day, created_tick FROM town_gazettes WHERE town_id=? AND cycle=?'
  ).get(townId, cycle) as unknown as GazetteRow | undefined;
  if (existing) return rowToRecord(existing);

  const built = buildRuleGazette(worldSeedOf(w), townId, cycle, w.day, w.tick, w.vars);
  try {
    db.prepare(
      `INSERT OR IGNORE INTO town_gazettes
        (town_id, cycle, seed_kind, title, sketch, rumors_json, mods_json, source, created_day, created_tick)
       VALUES (?,?,?,?,?,?,?,?,?,?)`
    ).run(
      built.townId, built.cycle, built.seedKind, built.title, built.sketch,
      JSON.stringify(built.rumors), JSON.stringify(built.mods), 'rule', built.createdDay, built.createdTick
    );
  } catch { /* 并发插入容错 */ }
  const after = db.prepare(
    'SELECT town_id, cycle, seed_kind, title, sketch, rumors_json, mods_json, source, created_day, created_tick FROM town_gazettes WHERE town_id=? AND cycle=?'
  ).get(townId, cycle) as unknown as GazetteRow | undefined;
  return after ? rowToRecord(after) : built;
}

/** 查询当前地点所属小镇的当期风貌志；非小镇区域返回 null。 */
export function townGazetteForLocation(loc: string): TownGazetteRecord | null {
  return ensureTownGazetteSync(loc);
}

export interface EnrichGazetteResult {
  ok: boolean;
  upgraded: boolean;
  gazette: TownGazetteRecord | null;
  reason?: string;
}

/**
 * 为当前地点所属小镇的本周期风貌志调用 `town_gazette`（共享预算，fast 槽位）深化街景与流言。
 * - 幂等：本周期已为 `source === 'ai'` 绝不重复调用；
 * - 绝不改动 `seed_kind` 与 `mods_json`；
 * - 失败/超时/防幻觉拒收静默保留规则版本。
 */
export async function enrichTownGazetteWithAi(locOrTownId: string): Promise<EnrichGazetteResult> {
  const current = ensureTownGazetteSync(locOrTownId);
  if (!current) return { ok: false, upgraded: false, gazette: null, reason: 'not_a_town' };
  if (current.source === 'ai') return { ok: true, upgraded: false, gazette: current, reason: 'already_ai' };
  if (!isAiEnabled() || !isWorldModuleAiEnabled('town_gazette')) {
    return { ok: true, upgraded: false, gazette: current, reason: !isAiEnabled() ? 'ai_disabled' : 'module_disabled' };
  }

  const w = world();
  const town = townDefOf(current.townId);
  const publicSituation = {
    prosperity: bandOf('zhen_prosperity', w.vars.zhen_prosperity, 'steady'),
    route_safety: bandOf('route_safety', w.vars.route_safety, 'steady'),
    food_pressure: bandOf('zhen_food_pressure', w.vars.zhen_food_pressure, 'steady')
  };
  const pulse = activeGlobalPulseOf(w, { loc: town.locations[0] });
  const payload = JSON.stringify({
    town_name: town.name,
    town_flavor: town.flavor,
    period_theme: current.seedLabel,
    public_situation: publicSituation,
    ...(pulse.activeIncidents.length ? { active_incidents: pulse.activeIncidents.map(i => i.summary) } : {}),
    ...(pulse.majorWorldIncidents.length ? { major_world_incidents: pulse.majorWorldIncidents.map(i => `${i.title}（${i.phase}）`) } : {}),
    ...(pulse.situationHighlights.length ? { situation_highlights: pulse.situationHighlights } : {}),
    ...(pulse.livingHighlights.length ? { living_world_highlights: pulse.livingHighlights } : {}),
    fallback_reference: {
      title: current.title,
      sketch: current.sketch,
      rumors: current.rumors
    }
  });

  try {
    const r = await requestAi({
      kind: 'town_gazette',
      view: { kind: 'town_gazette', ruleText: payload, loc: town.locations[0]! },
      accounting: { scope: 'shared' },
      budget: { ...aiBudget('light', Math.max(5000, Math.min(8000, AI_TIMEOUT_MS)), 'off'), maxRetries: 0, maxOutputTokens: 500 }
    });
    const copy = takeStructured({ ...r, json: structuredOfResult(r) }, raw => validateGazetteCopy(raw));
    if (!copy) {
      domainLog('TOWN_GAZETTE_REJECTED', {
        townId: current.townId, cycle: current.cycle, aiOk: r.ok,
        error: r.error ?? 'validator_reject',
        sample: typeof r.text === 'string' ? r.text.slice(0, 140) : ''
      });
      return { ok: true, upgraded: false, gazette: current, reason: r.ok ? 'validator_reject' : (r.error ?? 'ai_failed') };
    }
    const updated = transaction<TownGazetteRecord | null>(() => {
      const db = getDb();
      const fresh = db.prepare(
        'SELECT town_id, cycle, seed_kind, title, sketch, rumors_json, mods_json, source, created_day, created_tick FROM town_gazettes WHERE town_id=? AND cycle=?'
      ).get(current.townId, current.cycle) as unknown as GazetteRow | undefined;
      if (!fresh) return null;
      if (fresh.source === 'ai') return rowToRecord(fresh);
      db.prepare(
        "UPDATE town_gazettes SET title=?, sketch=?, rumors_json=?, source='ai' WHERE town_id=? AND cycle=?"
      ).run(copy.title, copy.sketch, JSON.stringify(copy.rumors), current.townId, current.cycle);
      const after = db.prepare(
        'SELECT town_id, cycle, seed_kind, title, sketch, rumors_json, mods_json, source, created_day, created_tick FROM town_gazettes WHERE town_id=? AND cycle=?'
      ).get(current.townId, current.cycle) as unknown as GazetteRow | undefined;
      return after ? rowToRecord(after) : null;
    }, true);
    return updated
      ? { ok: true, upgraded: updated.source === 'ai', gazette: updated }
      : { ok: false, upgraded: false, gazette: current, reason: 'persist_failed' };
  } catch {
    return { ok: true, upgraded: false, gazette: current, reason: 'exception' };
  }
}
