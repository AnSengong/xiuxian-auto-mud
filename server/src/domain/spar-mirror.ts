/**
 * CH3-SPAR-01 · S-B：异步镜像切磋（玩家对玩家，设计稿 §1.3），挂在 CH3_SPAR_ENABLED 之下。
 *
 * 取对方**存档快照**（属性 / 装备 / 已学功法法术）构建对手，由与玩家「自动」同一套打法代打（`battle/npc-policy`）：
 *  · 对方不必在线，也不会被通知、不产生任何损失（快照只读，不写对方存档）；
 *  · 对方可随时关闭「被挑战」（`flags.sparMirrorOff`，默认开）；
 *  · S-B 开放跨宗；高打低仍须压境；收益沿用 S-A 的规则与每日上限（不新增奖励口径）。
 * 对手档案来源由 game 层注入（domain 不碰 Repository），没注入 ⇒ 没有镜像对手。
 */
import type { GameState, Player } from './types.ts';
import { playerUnit } from './battle/attributes.ts';
import type { Unit } from './battle/types.ts';
import { MIRROR_ID_PREFIX } from './battle/npc-policy.ts';
import { playerStage } from './cultivation/player-stage.ts';
import { rankOf } from './cultivation/stage.ts';
import { cultivationName } from './cultivation/stage.ts';
import { canSpar, sparModeOf, rankBaseline, type SparMode } from './ch3-spar.ts';
import { sparEnabled } from './spar-gate.ts';
import { sectRankOf } from './sect-membership.ts';
import type { SparMirrorView } from '../shared/spar-view.ts';

export const MIRROR_TARGET_PREFIX = 'p:';
/** 视图里最多列几位（按与自己强度阶的接近程度挑），避免把全服玩家铺开 */
export const MIRROR_LIST_LIMIT = 8;

export interface MirrorSource {
  /** 候选玩家档案（近期活跃优先；不含自己也行，这里会再排除） */
  candidates(self: Player): Player[];
  load(id: string): Player | null;
}
let source: MirrorSource | undefined;
export function registerMirrorSource(s: MirrorSource | undefined): void { source = s; }

const rankSafe = (p: Player): number | undefined => { try { const r = rankOf(playerStage(p)); return r >= 1 ? r : undefined; } catch { return undefined; } };
export const mirrorOptedOut = (p: Pick<Player, 'flags'>): boolean => p.flags.sparMirrorOff === true;

/** 对 target 发起镜像切磋的拒绝原因（空串 = 可以）。不检查自己的体力 / 忙闲，那些由调用方的通用判定负责。 */
export function mirrorRefusal(self: Player, target: Player | null | undefined, press: boolean): string {
  if (!sparEnabled()) return '此事尚未开放。';
  if (!sectRankOf(self)) return '切磋须先入宗。';
  if (!target || target.id === self.id) return '找不到这位对手。';
  const own = rankSafe(self), theirs = rankSafe(target);
  if (own === undefined || theirs === undefined) return '对方还没有可比的修为。';
  const v = canSpar({ challengerId: self.id, targetId: target.id, challenger: playerStage(self), target: playerStage(target),
    sameSectOrVisitor: false, allowCross: true, targetOptedOut: mirrorOptedOut(target), pressure: press });
  if (!v.ok) {
    if (v.reason === 'target_opted_out') return '对方暂不接受挑战。';
    if (v.reason === 'down_without_pressure') return '对方修为低过你，要切磋须压住自己的境界（选「压境」）。';
    return '这一场比不了。';
  }
  if (v.pressed && (rankBaseline(own) === undefined || rankBaseline(theirs) === undefined)) return '这一档的境界还不能压境。';
  return '';
}

/** 镜像对手：由对方存档构建的参战者（满状态上场）；不改动、不持有对方档案的引用。 */
export function mirrorOpponentUnit(target: Player): Unit {
  const u = playerUnit(structuredClone(target), 0);
  return { ...u, id: MIRROR_ID_PREFIX + target.id, side: 'enemy', hp: u.hpMax, mp: u.mpMax, cooldowns: {}, statuses: [], shields: [], immuneUntil: {}, auto: false, flee: 0 };   /* items 沿用快照里的丹药数量：只是这一场单位上的副本，用掉不扣对方真实库存（设计稿方案 A） */
}

/** 快照里的镜像视图：关闭 / 非弟子 / 没有来源 ⇒ null。只给名字与境界名，不泄露属性 / 装备。 */
export function mirrorViewOf(state: Pick<GameState, 'player' | 'world'>): SparMirrorView | null {
  const p = state.player;
  if (!sparEnabled() || !sectRankOf(p) || !source) return null;
  const own = rankSafe(p);
  const targets: SparMirrorView['targets'] = [];
  if (own !== undefined) {
    let candidates: Player[] = [];
    try { candidates = source.candidates(p); } catch { /* 档案来源出错 ⇒ 这一次没有镜像名单，不影响切磋的其余部分 */ }
    const pool = candidates.filter((t) => t.id !== p.id && !mirrorOptedOut(t) && rankSafe(t) !== undefined)
      .sort((a, b) => Math.abs(rankSafe(a)! - own) - Math.abs(rankSafe(b)! - own)).slice(0, MIRROR_LIST_LIMIT);
    for (const t of pool) {
      const mode: SparMode = sparModeOf(own, rankSafe(t)!);
      const reason = mirrorRefusal(p, t, mode === 'down');
      targets.push({ id: MIRROR_TARGET_PREFIX + t.id, name: t.name, stage: cultivationName(playerStage(t)), mode, status: reason ? 'blocked' : 'available',
        ...(reason ? { reason } : {}), rewarded: mode === 'up' ? 'up' : mode === 'down' ? 'pressed' : 'none',
        actions: mode === 'down' ? [{ label: '压境切磋', press: true }] : [{ label: mode === 'up' ? '向上挑战' : '切磋', press: false }] });
    }
  }
  return { optedOut: mirrorOptedOut(p), targets };
}
export function mirrorTarget(id: string): Player | null {
  if (!id.startsWith(MIRROR_TARGET_PREFIX) || !source) return null;
  try { return source.load(id.slice(MIRROR_TARGET_PREFIX.length)); } catch { return null; }
}
