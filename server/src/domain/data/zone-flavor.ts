/**
 * ★ D-295：每区专属的狩猎开场句（可选配置）—— 填了就用本区的，不填走通用句（hunt.ts）。
 * 随机池规矩（D-208）：一旦开始填，每池 ≥30 句、只追加不改序（定向测试会查）。此刻全空 ⇒ 行为与随机流不变。
 */
import type { MapZone } from './map-groups.ts';

export const ZONE_HUNT_LINES: Readonly<Partial<Record<MapZone, readonly string[]>>> = {};
