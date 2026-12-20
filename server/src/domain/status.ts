/**
 * 最小持久状态层（独立项目新增）。
 * 存于 PlayerFlags.statuses；复用 battle StatusMods 的修正字段形状。
 * domain 层无 IO；到期裁剪由调用方传入世界刻完成。
 */
import type { Player, PlayerStatus, PlayerStatusMods } from './types.ts';

const FLAG_STATUS_IDS = new Set(['暗伤', '虚弱', '禁制', '灵气追踪', '调息']);

function finiteNum(v: unknown, min: number, max: number): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : undefined;
}
function modsOf(v: unknown): PlayerStatusMods | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const out: PlayerStatusMods = {};
  for (const k of ['atkPct', 'magicPct', 'defFlat', 'resFlat', 'eva', 'flee', 'dmgTaken'] as const) {
    const x = finiteNum(o[k], k === 'dmgTaken' ? 0.1 : k === 'atkPct' || k === 'magicPct' ? -1 : -100, k === 'dmgTaken' ? 5 : k === 'atkPct' || k === 'magicPct' ? 5 : 100);
    if (x !== undefined) out[k] = x;
  }
  return out;
}

/** 读档校验：坏项丢弃，不升级成脏状态。 */
export function parsePlayerStatuses(raw: unknown): PlayerStatus[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: PlayerStatus[] = [];
  for (const x of raw) {
    if (!x || typeof x !== 'object' || Array.isArray(x)) continue;
    const o = x as Record<string, unknown>;
    if (typeof o['id'] !== 'string' || !o['id'] || o['id'].length > 40) continue;
    if (typeof o['name'] !== 'string' || !o['name'] || o['name'].length > 40) continue;
    if (typeof o['source'] !== 'string' || !o['source'] || o['source'].length > 80) continue;
    const mods = modsOf(o['mods']);
    if (!mods) continue;
    const status: PlayerStatus = { id: o['id'], name: o['name'], source: o['source'], mods };
    if (typeof o['expireTick'] === 'number' && Number.isSafeInteger(o['expireTick']) && o['expireTick'] >= 0) status.expireTick = o['expireTick'];
    if (typeof o['clearCondition'] === 'string' && o['clearCondition']) status.clearCondition = o['clearCondition'];
    if (typeof o['appliedTick'] === 'number' && Number.isSafeInteger(o['appliedTick']) && o['appliedTick'] >= 0) status.appliedTick = o['appliedTick'];
    if (!out.some(y => y.id === status.id)) out.push(status);
  }
  return out.length ? out : undefined;
}

export function activeStatuses(p: Pick<Player, 'flags'>, tick: number): PlayerStatus[] {
  const list = p.flags.statuses ?? [];
  return list.filter(s => s.expireTick === undefined || s.expireTick > tick);
}

/** 删除已到期的持久状态；返回是否改动。 */
export function pruneStatuses(p: Pick<Player, 'flags'>, tick: number): boolean {
  const list = p.flags.statuses;
  if (!list?.length) return false;
  const keep = list.filter(s => s.expireTick === undefined || s.expireTick > tick);
  if (keep.length === list.length) return false;
  if (keep.length) p.flags.statuses = keep; else delete p.flags.statuses;
  return true;
}

/** 合并所有有效状态的修正（同类相加，随后由调用方夹取）。 */
export function statusModsOf(p: Pick<Player, 'flags'>, tick?: number): PlayerStatusMods {
  const list = tick === undefined ? (p.flags.statuses ?? []) : activeStatuses(p, tick);
  const sum: PlayerStatusMods = {};
  for (const s of list) {
    for (const k of ['atkPct', 'magicPct', 'defFlat', 'resFlat', 'eva', 'flee', 'dmgTaken'] as const) {
      const v = s.mods[k];
      if (v !== undefined) (sum[k] as number | undefined) = (sum[k] ?? 0) + v;
    }
  }
  return sum;
}

export function addStatus(p: Pick<Player, 'flags'>, status: PlayerStatus): void {
  if (!FLAG_STATUS_IDS.has(status.id) && !/^[a-z][a-z0-9_]{1,39}$/.test(status.id)) {
    throw new Error('unknown_status_id');
  }
  const list = p.flags.statuses ?? [];
  const i = list.findIndex(x => x.id === status.id);
  if (i >= 0) list[i] = status; else list.push(status);
  p.flags.statuses = list;
}
export function clearStatus(p: Pick<Player, 'flags'>, id: string): boolean {
  const list = p.flags.statuses;
  if (!list?.length) return false;
  const keep = list.filter(x => x.id !== id);
  if (keep.length === list.length) return false;
  if (keep.length) p.flags.statuses = keep; else delete p.flags.statuses;
  return true;
}
