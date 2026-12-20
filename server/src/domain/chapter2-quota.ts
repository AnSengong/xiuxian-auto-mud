/**
 * C2-04b / D-265：第二章「次数类」的双闸计数（日常、秘境每日次数、九层委托、NPC 主动找人）。
 *
 * 两道闸都要过：每世界日 N 次（30 分钟一档，保住"分几次上线都有新额度"的节奏）
 * + 每现实日封顶 M 次（北京时间 0 点换日，挡住长时间连刷）。M 初值 = 4N，推演 C2-70 再调。
 *
 * 纯函数：不读时钟、不写存档；世界日由调用方传 `w.day`，现实日传 `lifeDayOf(now)`。
 * 本文件只提供规则，接玩法归 C2-33 / C2-81 等调用方。
 */

/** 现实日封顶 = 每世界日额度 × 此倍数（D-265 初值） */
export const REAL_DAY_CAP_MULTIPLIER = 4;

export interface DualWindowLimit { perWorldDay: number; perRealDay: number }

export function dualWindowLimit(perWorldDay: number): DualWindowLimit {
  return { perWorldDay, perRealDay: perWorldDay * REAL_DAY_CAP_MULTIPLIER };
}

/** D-265 已定的 N（秘境的 N 由 C2-81 定，届时在这里补一行） */
export const CH2_DUAL_WINDOWS = Object.freeze({
  dailyTask: dualWindowLimit(3),
  realmCommission: dualWindowLimit(1),
  proactiveOpener: dualWindowLimit(3)
});

export interface DualWindowCounter { worldDay: number; worldCount: number; realDay: number; realCount: number }
export interface DualWindowNow { worldDay: number; realDay: number }
export type DualWindowVerdict =
  | { ok: true; next: DualWindowCounter }
  | { ok: false; reason: 'real_day_full' | 'world_day_full'; next: DualWindowCounter };

const count = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

/** 存档读回：闭集四个非负整数，任何一项坏就整条丢弃（按"今天还没做过"处理）。 */
export function parseDualWindowCounter(raw: unknown): DualWindowCounter | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const v = raw as Record<string, unknown>;
  if (!count(v.worldDay) || !count(v.worldCount) || !count(v.realDay) || !count(v.realCount)) return undefined;
  return { worldDay: v.worldDay, worldCount: v.worldCount, realDay: v.realDay, realCount: v.realCount };
}

/**
 * 换日才清零；时钟倒退（存的日子比现在新）按"还在那一天"处理 —— 不退额度。
 * 拒绝时先报现实日满（玩家更需要知道"今天到头了"），`next` 是归一化后的原计数、不加一。
 */
export function admitDualWindow(
  prev: DualWindowCounter | undefined, now: DualWindowNow, limit: DualWindowLimit
): DualWindowVerdict {
  const sameWorld = prev !== undefined && now.worldDay <= prev.worldDay;
  const sameReal = prev !== undefined && now.realDay <= prev.realDay;
  const cur: DualWindowCounter = {
    worldDay: sameWorld ? prev!.worldDay : now.worldDay, worldCount: sameWorld ? prev!.worldCount : 0,
    realDay: sameReal ? prev!.realDay : now.realDay, realCount: sameReal ? prev!.realCount : 0
  };
  if (cur.realCount >= limit.perRealDay) return { ok: false, reason: 'real_day_full', next: cur };
  if (cur.worldCount >= limit.perWorldDay) return { ok: false, reason: 'world_day_full', next: cur };
  return { ok: true, next: { ...cur, worldCount: cur.worldCount + 1, realCount: cur.realCount + 1 } };
}
