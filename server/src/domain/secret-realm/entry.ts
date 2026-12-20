/**
 * 秘境入口的解析：固定地点（entryLoc）或玩家**本宗**的职责地点（entryDepartment，按 sectId 配置查 —— 铁律 9）。
 * 单独成文件：读档白名单（parse.ts）不必因此引入宗门模块。
 */
import type { Player } from '../types.ts';
import { sectConfig } from '../data/sects.ts';
import { selectedSectId } from '../sect-account.ts';
import { sectRankOf } from '../sect-membership.ts';
import { allRealms } from './registry.ts';
import type { RealmDef } from './types.ts';

/** 这一处秘境对这名玩家而言的入口地点（宗门秘境：不是本宗弟子 ⇒ 没有入口） */
export function entryLocOf(def: RealmDef, p: Player): string | undefined {
  if (def.entryLoc) return def.entryLoc;
  if (!def.entryDepartment || !sectRankOf(p)) return undefined;
  const cfg = sectConfig(selectedSectId(p));
  return (cfg?.departments as Record<string, string> | undefined)?.[def.entryDepartment];
}

/** 玩家此刻站着的这处地点，是哪一处秘境的入口 */
export function realmAtPlayer(p: Player): RealmDef | undefined {
  return allRealms().find((d) => entryLocOf(d, p) === p.loc);
}
