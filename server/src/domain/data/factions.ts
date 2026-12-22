/**
 * ★ SITUATION-v2：势力登记表（12 个）。依据 `docs/world-situation/PLAN.md` §2、决策 D-SITUATION-01。
 *
 * 这里只登记「有哪些势力、是什么类型」。**不存任何数值**：
 *   · 有现成数值的势力（三宗灵气/声势、黑风寨 4 变量、坊市繁荣与灵材价）由别处自己的账管着，不复制；
 *   · 三总宗、两支隐世、官府、散修按 D5 不给数值，只靠势力关系（`faction-relations.ts`）与所涉事件表达。
 *
 * 宗门 id 只出现在数据文件里，规则代码按 `kind` 与关系表查，不写死宗门名（AGENTS 宗门规则配置驱动）。
 * 一致性由 `tests/situation.test.ts` 守卫：宗门 id 必须存在于 `SECTS`，总宗必须存在于 `PGX_HEAD_PACKETS`。
 */
import { DEFAULT_SECT_ID } from './sects.ts';

export const FACTION_KINDS = ['sect', 'head_sect', 'hidden', 'government', 'bandit', 'market', 'loose'] as const;
export type FactionKind = (typeof FACTION_KINDS)[number];

export interface FactionDef {
  readonly id: string;
  readonly name: string;
  readonly kind: FactionKind;
}

/** 配置宗门的 id 与 `data/sects/*.ts` 里的常量一致；此处用字面量避免数据文件互相 import 成环 */
const CANGLING = 'cangling_sword';
const DANXIA = 'danxia';

export const FACTIONS: readonly FactionDef[] = Object.freeze(([
  { id: DEFAULT_SECT_ID, name: '青云宗', kind: 'sect' },
  { id: CANGLING, name: '苍灵剑宗', kind: 'sect' },
  { id: DANXIA, name: '丹霞谷', kind: 'sect' },
  { id: 'pgx_qingxuan', name: '青玄道宗', kind: 'head_sect' },
  { id: 'pgx_taixuan', name: '太玄剑宗', kind: 'head_sect' },
  { id: 'pgx_danxia', name: '丹霞仙宗', kind: 'head_sect' },
  { id: 'pgx_wuxiang', name: '无相山门', kind: 'hidden' },
  { id: 'pgx_guicang', name: '归藏药庐', kind: 'hidden' },
  { id: 'qinglan_yamen', name: '青岚郡府', kind: 'government' },
  { id: 'blackwind', name: '黑风寨', kind: 'bandit' },
  { id: 'yunji_market', name: '云集坊市', kind: 'market' },
  { id: 'sanxiu', name: '散修', kind: 'loose' }
] as FactionDef[]).map(f => Object.freeze(f)));

export const FACTION_IDS: readonly string[] = Object.freeze(FACTIONS.map(f => f.id));

export function factionOf(id: string): FactionDef | undefined {
  return FACTIONS.find(f => f.id === id);
}
