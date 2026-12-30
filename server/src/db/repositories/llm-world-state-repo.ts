import { getDb } from '../driver.ts';
import { LOCATIONS, NPCS } from '../../domain/world-data.ts';
import { DEFAULT_AUTO_POLICY, normalizeAutoPolicy, type HostAutoPolicy } from '../../domain/host-policy.ts';

export const ASPIRATIONS = {
  wander: '游历天下', cultivate: '潜修破境', sword: '磨砺剑道', alchemy: '寻药炼丹',
  sect: '求师入门', trade: '积攒资财', outlaw: '险中求道'
} as const;
export type Aspiration = keyof typeof ASPIRATIONS;
export function isAspiration(s: unknown): s is Aspiration {
  return typeof s === 'string' && Object.hasOwn(ASPIRATIONS, s);
}
export interface PersonalClue {
  title:string; hint:string; factId:number; expiresAt:number;
}
export interface ActiveChain {
  chain_id:string; step:number; title:string; hint:string; expire_tick:number;
  last_event_id:string; last_fact_id:number; last_choice_id:string; last_result:string;
  locations:string[]; witnesses:string[]; archetype_id?:string; name?:string; persona_hint?:string;
  incidentStart?:number; informed?:string[];
}
export interface WorldProgress {
  chain:ActiveChain|null;
  clues:PersonalClue[];
  gauge: number;
  cooldown: number;
  aspiration: Aspiration;
  seen: { id: number; expiresAt: number }[];
  lastTick: number;
}

export function progressOf(id: string, tick: number): WorldProgress {
  const r = getDb().prepare('SELECT * FROM llm_world_state WHERE player_id=?').get(id);
  const list: WorldProgress['seen'] = JSON.parse(String(r?.seen_sources_json ?? '[]'));
  const chain:ActiveChain|null=JSON.parse(String(r?.active_chain_json ?? 'null'));
  const clues:PersonalClue[]=JSON.parse(String(r?.clues_json ?? '[]'));
  return {
    chain:chain && tick<chain.expire_tick ? chain : null,
    clues:clues.filter(c=>tick<c.expiresAt),
    gauge: Number(r?.event_gauge ?? 0), cooldown: Number(r?.cooldown_steps ?? 0),
    aspiration: isAspiration(r?.aspiration) ? r.aspiration : 'wander',
    seen: list.filter(x => tick < x.expiresAt), lastTick: Number(r?.last_event_tick ?? 0)
  };
}

export function saveProgress(id: string, tick: number, p: WorldProgress): void {
  getDb().prepare(`INSERT INTO llm_world_state
    (player_id,event_gauge,cooldown_steps,aspiration,active_chain_json,clues_json,seen_sources_json,last_event_tick,updated_tick)
    VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(player_id) DO UPDATE SET
    event_gauge=excluded.event_gauge,cooldown_steps=excluded.cooldown_steps,aspiration=excluded.aspiration,
    active_chain_json=excluded.active_chain_json,clues_json=excluded.clues_json,
    seen_sources_json=excluded.seen_sources_json,last_event_tick=excluded.last_event_tick,updated_tick=excluded.updated_tick`)
    .run(id, p.gauge, p.cooldown, p.aspiration, p.chain ? JSON.stringify(p.chain) : null, JSON.stringify(p.clues), JSON.stringify(p.seen), p.lastTick, tick);
}

export function rememberEntry(id: string, entry: {
  id: string; tick: number; day: number; title: string; body: string; factId: number;
  sender?: string; subjectId?: string; eventType?: string; playerAge?: number;
}): void {
  getDb().prepare(`INSERT INTO player_chronicle
    (player_id,entry_id,kind,tick,day,title,body,fact_id,sender_id,subject_id,player_age,event_type,opened) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(id, entry.id, entry.sender ? 'letter' : 'decision', entry.tick, entry.day, entry.title,
      entry.body, entry.factId, entry.sender ?? null, entry.subjectId ?? entry.sender ?? null,
      entry.playerAge !== undefined && Number.isInteger(entry.playerAge) ? entry.playerAge : null,
      entry.eventType ?? null, entry.sender ? 0 : 1);
}

/** 仅在明确记录非阻塞留档（如放弃/过期）时使用，主键重复时静默忽略。 */
export function rememberEntryOnce(id: string, entry: Parameters<typeof rememberEntry>[1]): boolean {
  return getDb().prepare(`INSERT OR IGNORE INTO player_chronicle
    (player_id,entry_id,kind,tick,day,title,body,fact_id,sender_id,subject_id,player_age,event_type,opened) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(id, entry.id, entry.sender ? 'letter' : 'decision', entry.tick, entry.day, entry.title,
      entry.body, entry.factId, entry.sender ?? null, entry.subjectId ?? entry.sender ?? null,
      entry.playerAge !== undefined && Number.isInteger(entry.playerAge) ? entry.playerAge : null,
      entry.eventType ?? null, entry.sender ? 0 : 1).changes === 1;
}

const NON_ENCOUNTER_TYPES = [
  'reunion', 'scarce_win', 'scarce_loss', 'discarded', 'expired',
  'bond_ally', 'bond_rival', 'ally_visit', 'ally_aid', 'rival_act',
  'npc_mediate', 'npc_bounty', 'npc_craft', 'npc_legacy', 'npc_gathering', 'npc_guidance', 'npc_troupe', 'npc_faction',
  'trait_innate', 'trait_breakthrough', 'trait_bond', 'trait_ordeal',
  'dynamic_sect_visit', 'hidden_clan_discover', 'hidden_clan_referral', 'hidden_clan_interact', 'clan_campaign'
] as const;

const MILESTONE_TYPES = new Set<string>([
  'bond_ally', 'bond_rival', 'ally_visit', 'ally_aid', 'rival_act',
  'npc_mediate', 'npc_bounty', 'npc_craft', 'npc_legacy', 'npc_gathering', 'npc_guidance', 'npc_troupe', 'npc_faction',
  'trait_innate', 'trait_breakthrough', 'trait_bond', 'trait_ordeal',
  'dynamic_sect_visit', 'hidden_clan_discover', 'hidden_clan_referral', 'hidden_clan_interact', 'clan_campaign'
]);

export function recentDecisions(id: string) {
  return getDb().prepare(`SELECT title,event_type FROM player_chronicle
    WHERE player_id=? AND kind='decision'
      AND (event_type IS NULL OR event_type NOT IN ('reunion','scarce_win','scarce_loss','discarded','expired','bond_ally','bond_rival','ally_visit','ally_aid','rival_act','npc_mediate','npc_bounty','npc_craft','npc_legacy','trait_innate','trait_breakthrough','trait_bond','trait_ordeal','dynamic_sect_visit','hidden_clan_discover','hidden_clan_referral','hidden_clan_interact','clan_campaign'))
    ORDER BY tick DESC,rowid DESC LIMIT 10`).all(id);
}

export function chronicleOf(id: string) {
  return getDb().prepare(`SELECT entry_id AS id,kind,day,title,opened,event_type,player_age AS playerAge,
    CASE WHEN opened=1 THEN body ELSE NULL END AS body FROM player_chronicle
    WHERE player_id=? ORDER BY opened ASC,tick DESC,rowid DESC LIMIT 24`).all(id);
}

export type ChronicleFilterKind = 'all' | 'letter' | 'decision' | 'reunion' | 'scarce' | 'missed' | 'milestone';
export interface ChronicleFilter {
  kind?: ChronicleFilterKind;
  person?: string;
  fromDay?: number;
  toDay?: number;
  limit?: number;
}

function npcNameOf(npcId: string | null): string | null {
  if (!npcId) return null;
  if (NPCS[npcId]?.name) return NPCS[npcId]!.name;
  try {
    const row = getDb().prepare('SELECT value FROM world_meta WHERE key=?').get('npcdef:' + npcId) as { value?: string } | undefined;
    if (row?.value) {
      const parsed = JSON.parse(row.value) as { identity?: { name?: string } };
      if (parsed?.identity?.name) return parsed.identity.name;
    }
  } catch { /* 回落原 ID */ }
  return npcId;
}

function matchesKind(row: { kind: string; event_type: string | null }, filterKind: ChronicleFilterKind): boolean {
  if (filterKind === 'all') return true;
  const et = row.event_type ?? '';
  if (filterKind === 'letter') return row.kind === 'letter';
  if (filterKind === 'reunion') return et === 'reunion';
  if (filterKind === 'scarce') return et === 'scarce_win' || et === 'scarce_loss';
  if (filterKind === 'missed') return et === 'discarded' || et === 'expired' || et === 'scarce_loss';
  if (filterKind === 'milestone') return row.kind === 'decision' && MILESTONE_TYPES.has(et);
  return row.kind === 'decision' && !(NON_ENCOUNTER_TYPES as readonly string[]).includes(et);
}

/** 人生传记多维查询：支持按类型、关联人物、世界日时期筛选；未拆信永不泄露正文。 */
export function queryChronicle(playerId: string, filter: ChronicleFilter = {}) {
  const db = getDb();
  const rawRows = db.prepare(`SELECT entry_id AS id,kind,day,tick,title,opened,event_type,fact_id,player_age,
      COALESCE(subject_id, sender_id) AS person_id,
      CASE WHEN opened=1 THEN body ELSE NULL END AS body
    FROM player_chronicle
    WHERE player_id=?
    ORDER BY tick DESC,rowid DESC`).all(playerId) as Array<{
    id: string; kind: string; day: number; tick: number; title: string; opened: number;
    event_type: string | null; fact_id: number; player_age: number | null; person_id: string | null; body: string | null;
  }>;

  const peopleMap = new Map<string, number>();
  const periodsMap = new Map<number, number>();
  const counts = { all: 0, letter: 0, decision: 0, reunion: 0, scarce: 0, missed: 0, milestone: 0 };
  for (const r of rawRows) {
    counts.all++;
    if (matchesKind(r, 'letter')) counts.letter++;
    if (matchesKind(r, 'decision')) counts.decision++;
    if (matchesKind(r, 'reunion')) counts.reunion++;
    if (matchesKind(r, 'scarce')) counts.scarce++;
    if (matchesKind(r, 'missed')) counts.missed++;
    if (matchesKind(r, 'milestone')) counts.milestone++;
    if (r.person_id) peopleMap.set(r.person_id, (peopleMap.get(r.person_id) ?? 0) + 1);
    periodsMap.set(r.day, (periodsMap.get(r.day) ?? 0) + 1);
  }

  const kind: ChronicleFilterKind = filter.kind && ['all', 'letter', 'decision', 'reunion', 'scarce', 'missed', 'milestone'].includes(filter.kind)
    ? filter.kind : 'all';
  const person = typeof filter.person === 'string' && filter.person.trim() ? filter.person.trim() : null;
  const fromDay = typeof filter.fromDay === 'number' && Number.isFinite(filter.fromDay) ? filter.fromDay : null;
  const toDay = typeof filter.toDay === 'number' && Number.isFinite(filter.toDay) ? filter.toDay : null;
  const limit = Math.max(1, Math.min(100, Math.floor(filter.limit ?? 40)));

  const entries = rawRows.filter(r => {
    if (!matchesKind(r, kind)) return false;
    if (person && r.person_id !== person) return false;
    if (fromDay !== null && r.day < fromDay) return false;
    if (toDay !== null && r.day > toDay) return false;
    return true;
  }).slice(0, limit).map(r => ({
    id: r.id,
    kind: r.kind,
    day: r.day,
    tick: r.tick,
    title: r.title,
    opened: r.opened,
    event_type: r.event_type,
    playerAge: r.player_age === null || r.player_age === undefined ? null : Number(r.player_age),
    personId: r.person_id,
    personName: npcNameOf(r.person_id),
    hasFact: Number(r.fact_id) > 0,
    body: r.opened === 1 ? r.body : null
  }));

  const people = [...peopleMap.entries()]
    .map(([id, count]) => ({ id, name: npcNameOf(id) ?? id, count }))
    .sort((a, b) => b.count - a.count || a.id.localeCompare(b.id));
  const periods = [...periodsMap.entries()]
    .map(([day, count]) => ({ day, count }))
    .sort((a, b) => b.day - a.day);

  return { entries, facets: { people, periods, counts } };
}

/** 追溯某条本人传记背后的权威 world_events 事实（越权或未拆信均严格屏蔽）。 */
export function traceChronicleFact(playerId: string, entryId: string) {
  const db = getDb();
  const row = db.prepare(`SELECT entry_id AS id,kind,day,tick,title,opened,event_type,fact_id,
      COALESCE(subject_id, sender_id) AS person_id,
      CASE WHEN opened=1 THEN body ELSE NULL END AS body
    FROM player_chronicle WHERE player_id=? AND entry_id=?`).get(playerId, entryId) as {
    id: string; kind: string; day: number; tick: number; title: string; opened: number;
    event_type: string | null; fact_id: number; person_id: string | null; body: string | null;
  } | undefined;
  if (!row) return null;

  const entry = {
    id: row.id,
    kind: row.kind,
    day: row.day,
    tick: row.tick,
    title: row.title,
    opened: row.opened,
    event_type: row.event_type,
    personId: row.person_id,
    personName: npcNameOf(row.person_id),
    body: row.opened === 1 ? row.body : null
  };
  if (row.kind === 'letter' && row.opened !== 1) {
    return { entry, sealed: true, fact: null };
  }

  const factRow = Number(row.fact_id) > 0
    ? db.prepare(`SELECT id,tick,loc,text,cause_event_id AS causeEventId FROM world_events
        WHERE id=? AND (actor=? OR audience IN ('scene','world'))`).get(row.fact_id, playerId) as {
        id: number; tick: number; loc: string | null; text: string; causeEventId: number | null;
      } | undefined
    : undefined;

  return {
    entry,
    sealed: false,
    fact: factRow ? {
      id: Number(factRow.id),
      tick: Number(factRow.tick),
      loc: factRow.loc,
      locName: factRow.loc ? (LOCATIONS[factRow.loc]?.name ?? factRow.loc) : null,
      text: String(factRow.text),
      causeEventId: factRow.causeEventId === null ? null : Number(factRow.causeEventId)
    } : null
  };
}

export function autoPolicyOf(playerId: string): HostAutoPolicy {
  const row = getDb().prepare('SELECT auto_policy_json FROM llm_world_state WHERE player_id=?')
    .get(playerId) as { auto_policy_json?: string | null } | undefined;
  if (!row?.auto_policy_json) return { ...DEFAULT_AUTO_POLICY };
  try {
    return normalizeAutoPolicy(JSON.parse(row.auto_policy_json)) ?? { ...DEFAULT_AUTO_POLICY };
  } catch {
    return { ...DEFAULT_AUTO_POLICY };
  }
}

export function saveAutoPolicy(playerId: string, policy: HostAutoPolicy, tick: number): void {
  getDb().prepare(`INSERT INTO llm_world_state (player_id, auto_policy_json, updated_tick)
    VALUES (?, ?, ?)
    ON CONFLICT(player_id) DO UPDATE SET
      auto_policy_json = excluded.auto_policy_json,
      updated_tick = excluded.updated_tick`)
    .run(playerId, JSON.stringify(policy), tick);
}

export function openLetter(id: string, entryId: string): boolean {
  return getDb().prepare(`UPDATE player_chronicle SET opened=1
    WHERE player_id=? AND entry_id=? AND kind='letter'`).run(id, entryId).changes === 1;
}

export function maySendLetter(id: string, day: number, sender?: string): boolean {
  const db = getDb();
  if (sender) return !db.prepare('SELECT 1 FROM player_chronicle WHERE player_id=? AND sender_id=?')
    .get(id, sender);
  return !db.prepare("SELECT 1 FROM player_chronicle WHERE player_id=? AND kind='letter' AND (day>=? OR opened=0)")
    .get(id, day);
}
