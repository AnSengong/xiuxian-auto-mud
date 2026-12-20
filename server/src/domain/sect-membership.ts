import {schoolInnerAccess} from './ch3-school-access.ts';
import type { Player } from './types.ts';
import { DEFAULT_SECT_ID, sectConfig, sectAtLocation, type SectConfig } from './data/sects.ts';
import { selectedSectId, accountOf, writableAccount } from './sect-account.ts';
import { meetsQiRequirement } from './cultivation/stage-access.ts';
import { LGE_SECT_EXPANSION_ENABLED } from '../shared/config.ts';
/**
 * EXP-SECT-01 / SC-22：新增宗门（`SectConfig.expansion`）的开关，默认随 `LGE_SECT_EXPANSION`（关）。
 * 关闭只禁**新入宗与新办理**（`sectClosedRefusal`）：宗籍、账目、地点、往来路径、`isSectMember` / `sectEntryRefusal` 一律不看它，
 * 所以关掉之后已入宗的人照样走得出来，不会被困在宗门里。青云与没标 `expansion` 的宗永远不受影响。
 */
let expansionOpen = LGE_SECT_EXPANSION_ENABLED;
export function configureSectExpansion(enabled: boolean): void { expansionOpen = enabled; }
export const sectExpansionOpen = (): boolean => expansionOpen;
export const SECT_CLOSED_TEXT = '本宗暂未开放新的入宗与办理；已有的宗籍、账目和往来路径保持不变。';
/** '' = 可以办；否则是不能办的原因（只对标了 expansion 且开关关着的宗非空） */
export function sectClosedRefusal(c: SectConfig | undefined): string {
  return c && c.expansion === true && c.id !== DEFAULT_SECT_ID && !expansionOpen ? SECT_CLOSED_TEXT : '';
}
/** The persisted first-chapter fact is authoritative, never an input rank. */
export function sectAdmission(p: Player, id: string): boolean {
  const c = sectConfig(id); return !!c && meetsQiRequirement(p, c.admission.minRealm) && (p.quests[c.admission.questLine] ?? 0) >= c.admission.minStage;
}
export function isSectMember(p: Player): boolean {
  const id = selectedSectId(p), a = accountOf(p, id);
  return sectAdmission(p, id) && (id === DEFAULT_SECT_ID || !!a.sect?.rank);
}
export function sectBaseRankOf(p: Player): 'registered' | 'outer' | undefined {
  if (!isSectMember(p)) return undefined;
  return accountOf(p).sect?.rank === 'outer' ? 'outer' : 'registered';
}
export function sectRankOf(p:Player):'registered'|'outer'|'inner'|undefined {return schoolInnerAccess(p,selectedSectId(p))?'inner':sectBaseRankOf(p);}
export function ensureSectMembership(p: Player): void {
  const rank = sectBaseRankOf(p); if (!rank) return;
  p.flags.chapter2 ??= {}; p.flags.chapter2.sectId ??= DEFAULT_SECT_ID;
  (writableAccount(p).sect ??= {}).rank = rank;
}
export function sectEntryRefusal(p: Player, to: string): string {
  const c = sectAtLocation(to); if (!c) return '';
  /* 本宗的人永远走得进走得出（SC-22：开关不管走路） */
  if (selectedSectId(p) === c.id && isSectMember(p)) return '';
  /* 新增宗门的开关关着（OFF）：直说暂未开放，不去列一串此刻没人能办的条件 */
  const closed = sectClosedRefusal(c);
  if (closed) return closed;
  /* 已是别宗弟子：直说，不再说什么"须完成本宗手续"（无多宗会员、无隐式转宗，SC-15） */
  if (isSectMember(p)) return '你已是' + (sectConfig(selectedSectId(p))?.name ?? '他宗') + '弟子，不能再入他宗。';
  /* 够格而未登记：事务堂开着，去办入宗 */
  if (to === c.departments.office && sectAdmission(p, c.id)) return '';
  /* 入宗条件的说法由各宗配置给（admission.text）；没配（青云）措辞不变 */
  return '须完成本宗入宗手续，才能进入宗门内部。' + (c.admission.text && !sectAdmission(p, c.id) ? '入宗条件：' + c.admission.text : '');
}
