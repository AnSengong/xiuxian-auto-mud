/**
 * 秘境开放规则（纯函数）：常驻 / 周期 / 事件。
 *
 * 事件型（如封印裂隙随封印档位开放）由那个模块**登记钩子**：`registerRealmOpenHook('seal_rift', (w, p) => …)`。
 * 钩子拿得到玩家（按他本宗的状态判）。没登记的钩子一律视为未开放 —— 不会因为忘了接线就把剧情秘境放出来。
 */
import type { Player, WorldState } from '../types.ts';
import type { RealmOpen } from './types.ts';

export type RealmOpenHook = (w: WorldState, p?: Player) => { open: boolean; text: string };
const HOOKS = new Map<string, RealmOpenHook>();

export function registerRealmOpenHook(name: string, fn: RealmOpenHook): void {
  HOOKS.set(name, fn);
}

export interface RealmOpenState { open: boolean; text: string }

export function realmOpenState(open: RealmOpen, w: WorldState, p?: Player): RealmOpenState {
  if (open.kind === 'always') return { open: true, text: '常开' };
  if (open.kind === 'periodic') {
    const phase = ((w.day % open.everyDays) + open.everyDays) % open.everyDays;
    if (phase < open.openDays) return { open: true, text: '开放中（还剩 ' + (open.openDays - phase) + ' 个世界日）' };
    return { open: false, text: '尚未开放，' + (open.everyDays - phase) + ' 个世界日后开启' };
  }
  const fn = HOOKS.get(open.hook);
  return fn ? fn(w, p) : { open: false, text: '界口紧闭，时机未到' };
}
