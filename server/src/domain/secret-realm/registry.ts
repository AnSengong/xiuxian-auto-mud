/**
 * 秘境注册表：按 key / 入口地点查定义；按敌人 key 查生成后的参战数据。只读、无状态。
 */
import { REALM_DEFS, REALM_ENEMIES } from '../data/secret-realms.ts';
import type { RealmDef } from './types.ts';

const BY_KEY = new Map(REALM_DEFS.map((d) => [d.key, d]));
const BY_LOC = new Map(REALM_DEFS.filter((d) => d.entryLoc).map((d) => [d.entryLoc!, d]));
const ENEMY = new Map(REALM_ENEMIES.map((g) => [g.beast.key, g.beast]));

export function realmDef(key: string): RealmDef | undefined {
  return BY_KEY.get(key);
}

export function realmAtLoc(loc: string): RealmDef | undefined {
  return BY_LOC.get(loc);
}

export function allRealms(): readonly RealmDef[] {
  return REALM_DEFS;
}

/** 秘境敌人的参战数据（与 world-data.BEASTS 里那一份同一个对象来源） */
export function realmEnemy(key: string) {
  return ENEMY.get(key);
}
