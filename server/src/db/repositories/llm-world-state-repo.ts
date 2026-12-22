import { getDb } from '../driver.ts';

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
  locations:string[]; witnesses:string[]; archetype_id?:string; name?:string;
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
  id: string; tick: number; day: number; title: string; body: string; factId: number; sender?: string; eventType?: string;
}): void {
  getDb().prepare(`INSERT INTO player_chronicle
    (player_id,entry_id,kind,tick,day,title,body,fact_id,sender_id,event_type,opened) VALUES(?,?,?,?,?,?,?,?,?,?,?)`)
    .run(id, entry.id, entry.sender ? 'letter' : 'decision', entry.tick, entry.day, entry.title,
      entry.body, entry.factId, entry.sender ?? null, entry.eventType ?? null, entry.sender ? 0 : 1);
}

export function recentDecisions(id: string) {
  return getDb().prepare(`SELECT title,event_type FROM player_chronicle
    WHERE player_id=? AND kind='decision' AND (event_type IS NULL OR event_type<>'reunion') ORDER BY tick DESC,rowid DESC LIMIT 10`).all(id);
}

export function chronicleOf(id: string) {
  return getDb().prepare(`SELECT entry_id AS id,kind,day,title,opened,event_type,
    CASE WHEN opened=1 THEN body ELSE NULL END AS body FROM player_chronicle
    WHERE player_id=? ORDER BY opened ASC,tick DESC,rowid DESC LIMIT 24`).all(id);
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
