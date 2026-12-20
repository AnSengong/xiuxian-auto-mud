import { RED_EDGE_FIX_ENABLED } from '../shared/config.ts';
import { beginContributionAction, grant } from './sect-contribution.ts';
import type { GameEvent } from './types.ts';
import { npcDefOf } from './npc-registry.ts';
/**
 * ★ C2-64 外门小比的规则层（纯函数；编排在 `actions/fight.ts`，事迹来源在 `sect-arena-deed-source.ts`）。
 *
 * 分工与项目其他玩法同一手法：本文件只回答「能不能打 / 还有谁没打 / 名次怎么算 / 打完怎么记」，
 * 不产出事件、不写世界；`fight.ts` 负责上台与叙述，`chapter2.ts` 负责存档解析，
 * `runtime.ts` 负责把小比场上的对手列进快照。
 *
 * 三条硬边界（都有定向断言）：
 *   ① **配置驱动**（D-275）：对手名单从 `SectConfig.arena.foes` 读，显式判据一律用 npcId；
 *      换人 / 加人 / 第二宗只改配置 —— 本文件与 `actions/fight.ts` 一行不动。
 *   ② **按本宗分账**：届号与胜负记在玩家本宗账里（`accounts[sectId].sect.arena`，
 *      青云走兼容投影 `flags.chapter2.sect.arena`），异宗记录互不串账。
 *   ③ **零 AI、零世界写**：不调 LLM、不写 `w.npc`、不写任何世界唯一事实；
 *      对手数值由 `layerBaseline(level)` 生成（与 C2-25a 同一套基线，不手写）。
 *
 * 届制：`round = floor(世界日 / ARENA_INTERVAL_DAYS)`（与 C2-46 公告同一把尺）。
 * 届内每位对手限一次；全部交过手 = 收场，下一届再开（旧届记录保留作历史，读时按届过滤）。
 */
import type { Player, WorldState } from './types.ts';
import type { SectConfig } from './data/sects.ts';
import { ARENA_INTERVAL_DAYS, ARENA_MAX_FOES, type ArenaRecord, type SectArenaFoe } from './data/sect-arena.ts';
import type { ArenaRefusal } from './data/sect-arena.ts';
import { accountOf, writableAccount } from './sect-account.ts';
import { sectRankOf } from './sect-membership.ts';
import { playerSectConfig } from './sect-economy.ts';
import { layerBaseline } from './data/enemy-tiers.ts';
import { wishlineConsequenceNpcs } from './wishline-consequence.ts';
/* ★ T-198：不认识的人只看得见称呼 —— 入口解析与快照出口共用这一个口径 */
import { displayNameOf } from './acquaintance.ts';

/* ================= 届 ================= */

/** 届号：每 `ARENA_INTERVAL_DAYS` 个世界日一届（第 0~6 日是第 0 届） */
export const arenaRoundOf = (day: number): number => Math.floor(day / ARENA_INTERVAL_DAYS);
/** 下一届开赛的世界日（收场文案用） */
export const arenaNextDayOf = (round: number): number => (round + 1) * ARENA_INTERVAL_DAYS;

/* ================= 存档解析（坏档整份丢弃，不半信） ================= */

const ARENA_ID = /^[a-z][a-z0-9_]{0,63}$/;
function arenaIdList(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: string[] = [];
  for (const k of raw) {
    if (typeof k !== 'string' || !ARENA_ID.test(k) || out.includes(k)) return undefined;
    out.push(k);
  }
  return out;
}

/** 本宗账里的一格 → 届记录；任何一处不合法 ⇒ 整份丢弃（视为未参赛，最坏重打本届） */
export function parseArenaRecord(raw: unknown): ArenaRecord | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const proto = Object.getPrototypeOf(raw);
  if (proto !== Object.prototype && proto !== null) return undefined;
  const r = raw as Record<string, unknown>;
  const round = r['round'];
  if (!Number.isSafeInteger(round) || (round as number) < 0) return undefined;
  const wins = arenaIdList(r['wins']), losses = arenaIdList(r['losses']);
  if (!wins || !losses) return undefined;
  if (wins.length + losses.length > ARENA_MAX_FOES) return undefined;
  if (wins.some((k) => losses.includes(k))) return undefined;
  return { round: round as number, wins, losses };
}

/* ================= 名单（配置驱动） ================= */

/** 本宗这一届的对手名单：坏项过滤、按 npcId 去重、上限截断；没配 = 空（本宗不办小比） */
export function arenaRosterOf(cfg: SectConfig | undefined, p?: Player): readonly SectArenaFoe[] {
  const foes = cfg?.arena?.foes;
  if (!foes || !Array.isArray(foes)) return [];
  const out: SectArenaFoe[] = [];
  for (const f of foes) {
    if (out.length >= ARENA_MAX_FOES) break;
    if (!f || typeof f.npcId !== 'string' || !cfg!.npcs?.[f.npcId]) continue;
    if (!Number.isInteger(f.level) || f.level < 1 || f.level > 9) continue;
    if (out.some((x) => x.npcId === f.npcId)) continue;
    out.push({ npcId: f.npcId, level: f.level });
  }
  /* C2-63：愿望线负面后果 —— 路线③选了「随他自己拿主意」，那位同门这届起不在本人的名单里 */
  const barred = p ? wishlineConsequenceNpcs(p, cfg, 'arena_barred') : [];
  return barred.length ? out.filter((f) => !barred.includes(f.npcId)) : out;
}

/**
 * 按**显示名**找名单项（入口解析用；重名取第一个）。
 *
 * ★ T-198：不认识的人以称呼示人 —— 快照按钮下发的是 `displayNameOf`（称呼或真名），
 * 所以这里**两种写法都收**：真名（脚本 / 认识后）与当前出口名（不认识时的称呼）。
 * 库里、事件里与战斗会话里一律用**真名**（出口替换在 `viewForPlayer` 那一层做）。
 */
export function arenaFoeByName(cfg: SectConfig, name: string, world: WorldState, p: Player): SectArenaFoe | undefined {
  return arenaRosterOf(cfg, p).find((f) => {
    const def = cfg.npcs[f.npcId];
    if (!def) return false;
    return def.name === name || displayNameOf(world, p, f.npcId) === name;
  });
}

/** 战斗登记键（同一位对手永远同一个 key；显示名不进判据） */
export const arenaBattleKey = (npcId: string): string => 'arena_' + npcId;
/** 登记键 → 对手 npcId（恰是本宗名单的键；不是小比键 ⇒ 空串，结算防御用） */
export const arenaNpcIdOf = (key: string): string => key.startsWith('arena_') ? key.slice(6) : '';

/** 小比对手 → 可战之物（给 fight/threat 用；不进路遇池、无掉落无修为） */
export interface ArenaBeast {
  key: string; name: string; hp: number; atk: number; drop: null; cult: number; locs: string[];
}
export function arenaBeastOf(cfg: SectConfig, foe: SectArenaFoe, world?: WorldState): ArenaBeast | undefined {
  const def = cfg.npcs?.[foe.npcId];
  if (!def) return undefined;
  const level=world ? (npcDefOf(world,foe.npcId)?.realm ?? foe.level) : foe.level;
  if(!Number.isInteger(level)||level<1||level>9)return;
  const base = layerBaseline(level);
  return { key: arenaBattleKey(foe.npcId), name: def.name, hp: base.hp, atk: base.atk, drop: null, cult: 0, locs: [] };
}

/* ================= 本届读模型 ================= */

export interface ArenaRoundState {
  round: number;
  /** 本届已胜 / 已负（含未分胜负）的对手 npcId */
  wins: readonly string[];
  losses: readonly string[];
  /** 还没交手的对手（顺序 = 名单顺序） */
  remaining: readonly SectArenaFoe[];
  /** 名单非空且全部交过手 = 本届收场 */
  done: boolean;
  /** 1..名单人数；0 胜 = null（榜上无名）。名单改小后仍不小于 1 */
  rank: number | null;
}

/** 记录 + 当前届号 → 本届读模型（记录不属于当前届 ⇒ 视为未参赛，不迁移不补算） */
export function arenaStateOf(rec: ArenaRecord | undefined, round: number, roster: readonly SectArenaFoe[]): ArenaRoundState {
  const fresh = !rec || rec.round !== round;
  const wins = fresh ? [] : rec!.wins;
  const losses = fresh ? [] : rec!.losses;
  const met = new Set<string>([...wins, ...losses]);
  const remaining = roster.filter((f) => !met.has(f.npcId));
  const rank = wins.length ? Math.max(1, 1 + roster.length - wins.length) : null;
  return { round, wins, losses, remaining, done: roster.length > 0 && remaining.length === 0, rank };
}

/** 玩家本宗账里的小比记录（只读投影；异宗不串账） */
export function arenaRecordOf(p: Player): ArenaRecord | undefined {
  return accountOf(p).sect?.arena;
}

/**
 * 记一场交手（胜 / 未胜）—— 唯一的写入口；返回写入后的本届读模型。
 * 胜与负互斥（同一对手不会同时出现在两栏）；跨届自动开新届。
 */
export function recordArenaDuel(p: Player, npcId: string, win: boolean, round: number, roster: readonly SectArenaFoe[]): ArenaRoundState {
  const account = writableAccount(p);
  const sect = account.sect ??= {};
  const prev = sect.arena && sect.arena.round === round ? sect.arena : { round, wins: [], losses: [] };
  const wins = win ? [...new Set([...prev.wins, npcId])] : prev.wins.filter((k) => k !== npcId);
  const losses = win ? prev.losses.filter((k) => k !== npcId) : [...new Set([...prev.losses, npcId])];
  const next: ArenaRecord = { round, wins: wins.slice(0, ARENA_MAX_FOES), losses: losses.slice(0, ARENA_MAX_FOES) };
  sect.arena = next;
  return arenaStateOf(next, round, roster);
}

/* ================= 准入与列表 ================= */

/**
 * 能不能上台（`null` = 可以）。顺序是刻意的：先看「你是不是本门外门弟子」（身份），
 * 再看「你人是不是在小比场」（位置），最后看本届的安排（收场 / 交过手）。
 *
 * ⚠️ 与 `arenaDuelHere()` 的差别：那个只回答「这个名字该不该走小比分支」（入口分发），
 * 不看身份与届 —— 拒绝的**理由**一律由本函数给（与 `trialRefusal` / `trialOpen` 同一条分工）。
 */
export function arenaRefusal(p: Player, world: WorldState, name?: string): ArenaRefusal | null {
  const cfg = playerSectConfig(p);
  if (!cfg) return 'not_member';
  const rank = sectRankOf(p);
  if (!rank) return 'not_member';
  if (rank !== 'outer') return 'not_outer';
  if (p.loc !== cfg.departments.arena) return 'not_here';
  const roster = arenaRosterOf(cfg, p);
  if (!roster.length) return 'no_roster';
  const state = arenaStateOf(arenaRecordOf(p), arenaRoundOf(world.day), roster);
  if (state.done) return 'finished';
  if (name === undefined) return null;
  const foe = arenaFoeByName(cfg, name, world, p);
  if (!foe) return 'unknown_foe';
  if (state.wins.includes(foe.npcId) || state.losses.includes(foe.npcId)) return 'already_met';
  return null;
}

/** `fight` 入口的分发判据：人在**本宗**小比场，且报的名字（真名或当前称呼）是名单上的同门 */
export function arenaDuelHere(p: Player, world: WorldState, name?: string): boolean {
  if (!name) return false;
  const cfg = playerSectConfig(p);
  return !!cfg && p.loc === cfg.departments.arena && !!arenaFoeByName(cfg, name, world, p);
}

export interface ArenaOpenFoe { foe: SectArenaFoe; beast: ArenaBeast }

/** 此刻（本宗小比场）还能上台的对手 —— 给快照的「此地可战」用；不能打 ⇒ 空 */
export function arenaOpenFoes(p: Player, world: WorldState): readonly ArenaOpenFoe[] {
  if (arenaRefusal(p, world) !== null) return [];
  const cfg = playerSectConfig(p)!;
  const roster = arenaRosterOf(cfg, p);
  const state = arenaStateOf(arenaRecordOf(p), arenaRoundOf(world.day), roster);
  const out: ArenaOpenFoe[] = [];
  for (const f of state.remaining) {
    const beast = arenaBeastOf(cfg, f, world);
    if (beast) out.push({ foe: f, beast });
  }
  return out;
}

/** Called only on a newly completed round, inside the original battle Action transaction. */
export function rewardArenaRound(p: Player, events: GameEvent[], state: ArenaRoundState): void {
  if (!RED_EDGE_FIX_ENABLED || !state.done || !state.rank || sectRankOf(p) !== 'outer') return;
  if (!Number.isSafeInteger(state.round) || state.round < 0) return;
  const sect = accountOf(p).sect;
  const last = sect?.arenaContributionRound;
  if (last !== undefined && (!Number.isSafeInteger(last) || (last as number) < 0 || (last as number) >= state.round)) return;
  const amount = [0,6,4,2][state.rank] ?? 0; // cap 6 per sect per seven-world-day round
  if (!amount) return;
  const paid = grant(beginContributionAction(p,events),'event_reward',amount,'arena:'+state.round);
  if (!paid.ok) return; // never repair an invalid contribution balance
  writableAccount(p).sect!.arenaContributionRound = state.round;
  events.push({t:'good',actor:p.id,audience:'self',text:'小比第'+state.rank+'名：本宗贡献+'+amount+'，每届最多6贡献。'});
}
