/**
 * ★ SITUATION-v2：势力初始关系（19 对）与档位口径。依据 PLAN §2.1、决策 D-SITUATION-01。
 *
 * 取值 −100..100。只登记有意义的对；未登记的对一律视为 0（中立），读侧不报错。
 * 取值按现有剧情设定拟定（不是随机），改某一对只改这一格。
 *
 *   · `fixed`：三宗与各自上级总宗的上下级，**不随日级结算漂移，事件也不改**；
 *   · 其余为可变对：日级结算向**自己的初始值（基准）**回拉、受世界状态轻推；推移有界（见 `situation.ts`）。
 *
 * 与 PLAN v2 的一处差异（v2.2 已改文档）：PLAN 写"向 0 漂移"。实测设定里"官府—黑风寨 −60"
 * 是剧情前提，向 0 漂移会让它在两个月内变成中立，所以改为**回拉各自的初始值**，仍然防止永久失衡。
 */
export const RELATION_MIN = -100;
export const RELATION_MAX = 100;

export const RELATION_BANDS = ['hostile', 'wary', 'neutral', 'cordial', 'allied'] as const;
export type RelationBand = (typeof RELATION_BANDS)[number];

/** 档位分界（单一来源，前端不另抄）：< -40 敌对；< -15 提防；< 20 中立；< 50 友好；其余结盟 */
export const RELATION_THRESHOLDS: readonly [number, number, number, number] = Object.freeze([-40, -15, 20, 50] as const) as readonly [number, number, number, number];
/** 迟滞：离开一个档位要越过分界再多走这么多，免得在分界上抖动刷事件 */
export const RELATION_HYSTERESIS = 3;

export interface RelationSeed {
  readonly a: string;
  readonly b: string;
  readonly value: number;
  readonly fixed?: true;
  /** 依据（给人看的，不参与规则） */
  readonly why: string;
}

export const RELATION_SEEDS: readonly RelationSeed[] = Object.freeze([
  { a: 'qingyun', b: 'pgx_qingxuan', value: 60, fixed: true, why: '上下级：青云宗—青玄道宗' },
  { a: 'cangling_sword', b: 'pgx_taixuan', value: 60, fixed: true, why: '上下级：苍灵剑宗—太玄剑宗' },
  { a: 'danxia', b: 'pgx_danxia', value: 60, fixed: true, why: '上下级：丹霞谷—丹霞仙宗' },
  { a: 'qingyun', b: 'danxia', value: 25, why: '丹药往来；黑水泽妖患互有援手' },
  { a: 'cangling_sword', b: 'danxia', value: 15, why: '剑修常受伤求医，交情一般' },
  { a: 'qingyun', b: 'cangling_sword', value: 5, why: '三宗共存、比试较劲，不至于交恶' },
  { a: 'pgx_qingxuan', b: 'pgx_taixuan', value: -20, why: '两总宗争话语权；联合封印是缓和机会' },
  { a: 'pgx_danxia', b: 'pgx_qingxuan', value: 10, why: '' },
  { a: 'pgx_danxia', b: 'pgx_taixuan', value: 0, why: '登记出来，供总宗决策事件改写' },
  { a: 'pgx_wuxiang', b: 'qingyun', value: 5, why: '同出镇灵灯法一脉，互不相认' },
  { a: 'pgx_guicang', b: 'danxia', value: 20, why: '药脉同源' },
  { a: 'blackwind', b: 'qinglan_yamen', value: -60, why: '剿匪对象' },
  { a: 'qinglan_yamen', b: 'yunji_market', value: 30, why: '坊市纳税，府衙保治安' },
  { a: 'qinglan_yamen', b: 'qingyun', value: 15, why: '青石镇在山下，妖患多请青云出手' },
  { a: 'danxia', b: 'qinglan_yamen', value: 10, why: '济人棚救治凡人' },
  { a: 'cangling_sword', b: 'qinglan_yamen', value: 0, why: '登记出来，供请仙门援手事件改写' },
  { a: 'blackwind', b: 'yunji_market', value: -45, why: '劫商路' },
  { a: 'blackwind', b: 'sanxiu', value: -15, why: '散修走官道常被盯上' },
  { a: 'sanxiu', b: 'yunji_market', value: 20, why: '散修靠坊市买卖' }
].map(s => Object.freeze(s)) as RelationSeed[]);

/** 无序对的规范键：两端按字典序，`a|b` */
export function pairKey(x: string, y: string): string {
  return x < y ? x + '|' + y : y + '|' + x;
}

export const SEED_BY_KEY: ReadonlyMap<string, RelationSeed> = new Map(RELATION_SEEDS.map(s => [pairKey(s.a, s.b), s]));

/** 可变对的键（排序后，确定性） */
export const VARIABLE_PAIR_KEYS: readonly string[] = Object.freeze(
  RELATION_SEEDS.filter(s => !s.fixed).map(s => pairKey(s.a, s.b)).sort()
);

/**
 * 档位状态机（带迟滞）。纯函数：只依赖 `(value, prev)`。
 * `prev` 缺省时按裸分界判；否则离开 `prev` 需越过分界 + `RELATION_HYSTERESIS`。
 */
export function relationBandOf(value: number, prev?: RelationBand): RelationBand {
  const T = RELATION_THRESHOLDS;
  const raw = (v: number): number => (v < T[0] ? 0 : v < T[1] ? 1 : v < T[2] ? 2 : v < T[3] ? 3 : 4);
  const target = raw(value);
  if (prev === undefined) return RELATION_BANDS[target]!;
  let idx = RELATION_BANDS.indexOf(prev);
  if (idx < 0) return RELATION_BANDS[target]!;
  while (target > idx && value >= T[idx]! + RELATION_HYSTERESIS) idx++;
  while (target < idx && value < T[idx - 1]! - RELATION_HYSTERESIS) idx--;
  return RELATION_BANDS[idx]!;
}
