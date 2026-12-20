/**
 * CH3-SPAR-01 纯规则（F 设计稿 §1）：跨境界切磋、压境、分档、收益、先手、三局两胜。无 IO；随机数由调用方注入。
 *
 * 范围（波次 1）：只做**不碰共享文件**的规则层。S-A（打 NPC / 同门 / 访客）与 S-B（异步镜像）共用本模块；
 * 镜像单位的构建（从存档快照到 Unit）、对手 NPC 的功法清单落地、与 G6 赛季的九档对接都在波次 2 接线。
 * 数值全是候选（ASSUMED）；压境的装备截断表待会话引擎推演（tools/ch3-spar/pressure-balance.mts）后再定稿。
 */
import { parseCultivationStage, rankOf } from './cultivation/stage.ts';
import { TOURNAMENT_DIVISIONS } from './data/ch3-tournament.ts';
import { layerBaseline, BASELINE_WEAPON_ATK } from './data/enemy-tiers.ts';
import { foundationBaseline } from './data/ch3-foundation-region.ts';
import { goldenBaseline } from './data/ch3-golden.ts';
import type { Unit } from './battle/types.ts';

/* ---------------- 分档（设计稿 §1.4：大境界 × 段） ---------------- */
export type SparDivisionId = (typeof TOURNAMENT_DIVISIONS)[number]['id'] | 'golden_early' | 'golden_middle' | 'golden_late';
export interface SparDivision { readonly id: SparDivisionId; readonly title: string; readonly minRank: number; readonly maxRank: number }
/** 炼气 / 筑基六档沿用 G6，金丹三档 28~30 / 31~33 / 34~36（金丹开放后才有人落入） */
export const SPAR_DIVISIONS: readonly SparDivision[] = Object.freeze([
  ...TOURNAMENT_DIVISIONS,
  Object.freeze({ id: 'golden_early' as const, title: '金丹初期', minRank: 28, maxRank: 30 }),
  Object.freeze({ id: 'golden_middle' as const, title: '金丹中期', minRank: 31, maxRank: 33 }),
  Object.freeze({ id: 'golden_late' as const, title: '金丹后期', minRank: 34, maxRank: 36 })
]);
export function sparDivisionOf(raw: unknown): SparDivision | undefined {
  const stage = parseCultivationStage(raw);
  if (!stage || stage.realmId === 'mortal') return undefined;
  const rank = rankOf(stage);
  return SPAR_DIVISIONS.find(d => rank >= d.minRank && rank <= d.maxRank);
}
const divisionIndex = (id: SparDivisionId): number => SPAR_DIVISIONS.findIndex(d => d.id === id);
/** 可越档向上报名，不能向下报；同档可 */
export function canRegisterDivision(own: SparDivisionId, target: SparDivisionId): boolean {
  const a = divisionIndex(own), b = divisionIndex(target);
  return a >= 0 && b >= 0 && b >= a;
}

/* ---------------- 对局模式与资格 ---------------- */
/** same = 同阶；up = 低打高（向上挑战）；down = 高打低（不压境不开放，压境后按 pressed 算） */
export type SparMode = 'same' | 'up' | 'down';
export function sparModeOf(challengerRank: number, targetRank: number): SparMode {
  return challengerRank === targetRank ? 'same' : challengerRank < targetRank ? 'up' : 'down';
}
export type SparScope = 'sect' | 'cross';
export type SparRefusal = 'self' | 'target_opted_out' | 'scope_forbidden' | 'down_without_pressure' | 'invalid_stage';
/**
 * 能不能打。S-A 只限本宗同门与来访客人（scope 'sect'），S-B 才开放跨宗（'cross'）；
 * 对方可在设置里关闭「被挑战」（默认开）；高打低必须压境，否则拒绝（防止欺负新人）。
 */
export function canSpar(input: {
  challengerId: string; targetId: string; challenger: unknown; target: unknown;
  sameSectOrVisitor: boolean; allowCross: boolean; targetOptedOut: boolean; pressure: boolean;
}): { ok: true; mode: SparMode; pressed: boolean } | { ok: false; reason: SparRefusal } {
  if (input.challengerId === input.targetId) return { ok: false, reason: 'self' };
  const a = parseCultivationStage(input.challenger), b = parseCultivationStage(input.target);
  if (!a || !b) return { ok: false, reason: 'invalid_stage' };
  if (input.targetOptedOut) return { ok: false, reason: 'target_opted_out' };
  if (!input.sameSectOrVisitor && !input.allowCross) return { ok: false, reason: 'scope_forbidden' };
  const mode = sparModeOf(rankOf(a), rankOf(b));
  if (mode === 'down' && !input.pressure) return { ok: false, reason: 'down_without_pressure' };
  return { ok: true, mode, pressed: mode === 'down' && input.pressure };
}

/* ---------------- 压境（设计稿 §1.3） ---------------- */
/** 某强度阶的基准玩家（凡人/炼气按 layerBaseline，筑基 foundationBaseline，金丹 goldenBaseline 中品） */
export function rankBaseline(rank: number): { hp: number; atk: number; mp: number } | undefined {
  if (!Number.isInteger(rank) || rank < 1 || rank > 36) return undefined;
  if (rank <= 9) { const b = layerBaseline(rank); return { hp: b.hp, atk: b.atk, mp: 0 }; }
  if (rank <= 18) { const b = foundationBaseline(rank - 9); return { hp: b.hp, atk: b.atk, mp: 0 }; }
  if (rank >= 28) { const b = goldenBaseline(rank - 27); return { hp: b.hp, atk: b.atk, mp: b.mp }; }
  return undefined;   /* 19~27 是空出来的阶 */
}
/**
 * 压境时装备攻伐加成的封顶（按**对方所在大境界**的装备档位，超出不计）。下限 = 基准兵器 BASELINE_WEAPON_ATK(6)：
 * 装备恰好是该阶「常见兵器」的人压境后攻伐不变（不能因为压境连普通兵器都被削）。
 * 2026-10-16 会话引擎推演定稿（tools/ch3-spar/press-cap-sweep.mts，每格 300 局，熟练手动打法，结果 artifacts/ch3-f-design-20261015/press-cap-sweep.txt）：
 *  · 炼气 6 / 筑基 6：压境后基准兵器以外的装备不计（压境 = 只凭那一层的本事比）；此时熟练手动打法的胜率已有 73% / 79%（来自对规则代打对手的出招优势，不是装备），不再加额度；
 *  · 金丹 12：金丹档的对手按基准加了更多灵力与招式，同样基准兵器只有 35% 左右，放 +6 额度（满装备约 65%）；再高（16）会到 88%。
 * 数值是候选：对手是规则代打，真人对局后再复核。
 */
export const PRESSURE_EQUIP_ATK_CAP: Readonly<Record<'qi' | 'foundation' | 'golden', number>> = Object.freeze({ qi: 6, foundation: 6, golden: 12 });
const tierOfRank = (rank: number): 'qi' | 'foundation' | 'golden' => rank <= 9 ? 'qi' : rank <= 18 ? 'foundation' : 'golden';

/**
 * 压境：高阶一方的气血 / 灵力 / 攻伐按**自己的成长路线**重算到对方的境界层——保持自己相对本阶基准的比例，
 * 套到对方阶的基准上（不是直接抄对方数值）；装备加成按对方大境界的装备档位封顶。法术、功法、技巧（abilities）不动。
 * 不修改入参；ownRank 不高于 targetRank 时原样复制。
 */
export function pressUnit(unit: Unit, ownRank: number, targetRank: number, equipCap?: number): Unit {   /* equipCap 仅供推演工具扫描封顶值；游戏里一律用 PRESSURE_EQUIP_ATK_CAP */
  const copy: Unit = structuredClone(unit);
  if (targetRank >= ownRank) return copy;
  const own = rankBaseline(ownRank), tgt = rankBaseline(targetRank);
  if (!own || !tgt) throw new Error('invalid_pressure_rank');
  const hpRatio = unit.hpMax / own.hp;
  copy.hpMax = Math.max(1, Math.round(tgt.hp * hpRatio));
  copy.hp = Math.min(copy.hpMax, Math.max(1, Math.round(unit.hp / unit.hpMax * copy.hpMax)));
  if (tgt.mp > 0 && own.mp > 0) {
    copy.mpMax = Math.round(tgt.mp * (unit.mpMax / own.mp));
    copy.mp = Math.min(copy.mpMax, Math.round(unit.mp / Math.max(1, unit.mpMax) * copy.mpMax));
  } else if (unit.mpMax > 0) {
    /* 对方阶没有灵力基准（炼气 / 筑基档）：按气血同比例缩，但至少留 60（不超过原有）——压缩后连两次功法都放不起，对手却有 60，这一场就不是切磋了（会话推演发现） */
    const ratio = copy.hpMax / unit.hpMax;
    copy.mpMax = Math.min(unit.mpMax, Math.max(60, Math.round(unit.mpMax * ratio)));
    copy.mp = Math.min(copy.mpMax, Math.max(copy.mpMax === unit.mpMax ? unit.mp : 0, Math.round(unit.mp * ratio)));
  }
  const bonus = Math.max(0, unit.atk - own.atk + BASELINE_WEAPON_ATK);   /* 基准已含常见兵器，超出部分才是额外装备/加成 */
  const cap = equipCap ?? PRESSURE_EQUIP_ATK_CAP[tierOfRank(targetRank)];
  copy.atk = Math.max(1, tgt.atk - BASELINE_WEAPON_ATK + Math.min(bonus, cap));
  return copy;
}

/* ---------------- 收益（设计稿 §1.3）：不给灵石 ---------------- */
export const SPAR_REWARD = Object.freeze({
  dailyRewardedLimit: 3,
  /** 向上挑战获胜 / 压境对局：贡献与修为（候选；修为远低于同时长打坐） */
  contribution: Object.freeze({ up: 2, pressed: 1 }),
  cultivation: Object.freeze({ up: 3, pressed: 2 })
});
export interface SparReward { rewarded: boolean; contribution: number; cultivation: number; reason?: 'daily_limit' | 'no_reward_mode' | 'lost' }
/** 收益：只给**向上挑战获胜**或**压境对局获胜**；同阶切磋只练手；每世界日最多 3 次有收益 */
export function sparRewardOf(input: { mode: SparMode; pressed: boolean; won: boolean; rewardedToday: number }): SparReward {
  const none = (reason: SparReward['reason']): SparReward => ({ rewarded: false, contribution: 0, cultivation: 0, reason });
  if (!input.won) return none('lost');
  const kind = input.mode === 'up' ? 'up' : input.pressed ? 'pressed' : undefined;
  if (!kind) return none('no_reward_mode');
  if (!Number.isInteger(input.rewardedToday) || input.rewardedToday < 0 || input.rewardedToday >= SPAR_REWARD.dailyRewardedLimit) return none('daily_limit');
  return { rewarded: true, contribution: SPAR_REWARD.contribution[kind], cultivation: SPAR_REWARD.cultivation[kind] };
}

/* ---------------- 先手与三局两胜（设计稿 §1.3） ---------------- */
export type FirstMover = 'a' | 'b';
/** 日常切磋：身法高者先手，相同则随机（u ∈ [0,1)） */
export function dailyFirstMover(agilityA: number, agilityB: number, u: number): FirstMover {
  if (agilityA !== agilityB) return agilityA > agilityB ? 'a' : 'b';
  return u < 0.5 ? 'a' : 'b';
}
/** 赛事每对三局两胜：第 1、2 局轮换（第 1 局由 firstA 决定），第 3 局按身法（相同随机） */
export function bestOfThreeFirstMover(round: 1 | 2 | 3, firstOfRound1: FirstMover, agilityA: number, agilityB: number, u: number): FirstMover {
  if (round === 1) return firstOfRound1;
  if (round === 2) return firstOfRound1 === 'a' ? 'b' : 'a';
  return dailyFirstMover(agilityA, agilityB, u);
}
export interface BestOfThree { winner?: 'a' | 'b'; aWins: number; bWins: number; done: boolean; nextRound?: 1 | 2 | 3 }
/** 每局 'a' | 'b'（平局 / 无结果不记入，须重赛，调用方不要塞进来）；两胜即止，多余的局视为非法 */
export function bestOfThreeState(results: readonly ('a' | 'b')[]): BestOfThree {
  if (results.length > 3) throw new Error('too_many_rounds');
  let a = 0, b = 0;
  for (const r of results) {
    if (a === 2 || b === 2) throw new Error('rounds_after_decided');
    if (r !== 'a' && r !== 'b') throw new Error('invalid_round_result');
    if (r === 'a') a++; else b++;
  }
  const done = a === 2 || b === 2;
  return { aWins: a, bWins: b, done, ...(done ? { winner: a === 2 ? 'a' as const : 'b' as const } : { nextRound: (results.length + 1) as 1 | 2 | 3 }) };
}

/* ---------------- 对手清单（S-A：同门 / 长老 / 访客用功法 法术 法宝） ---------------- */
export interface SparLoadout {
  readonly npcId: string;
  /** 功法 / 法术 / 法宝 / 装备的闭集 id，必须全部是已登记能力，由宿主传入 known */
  readonly arts: readonly string[]; readonly spells: readonly string[]; readonly treasures: readonly string[];
  readonly armor?: string; readonly weapon?: string;
}
export interface SparKnownIds { readonly abilities: ReadonlySet<string>; readonly equipment: ReadonlySet<string> }
/** 配置自检：未知 id、重复、空 npcId 报错；第二宗只改配置，不改规则 */
export function validateSparLoadouts(loadouts: readonly SparLoadout[], known: SparKnownIds): string[] {
  const errs: string[] = [];
  const seen = new Set<string>();
  for (const l of loadouts) {
    if (!l.npcId) errs.push('npcId 为空');
    if (seen.has(l.npcId)) errs.push(l.npcId + ': 重复');
    seen.add(l.npcId);
    for (const id of [...l.arts, ...l.spells, ...l.treasures]) if (!known.abilities.has(id)) errs.push(l.npcId + ': 未知能力 ' + id);
    for (const id of [l.armor, l.weapon]) if (id !== undefined && !known.equipment.has(id)) errs.push(l.npcId + ': 未知装备 ' + id);
    if (new Set([...l.arts, ...l.spells, ...l.treasures]).size !== l.arts.length + l.spells.length + l.treasures.length) errs.push(l.npcId + ': 能力重复');
  }
  return errs;
}
