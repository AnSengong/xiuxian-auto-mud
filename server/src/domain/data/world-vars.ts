/**
 * 世界变量的**数据**：中文名、含义、初值、上下界。
 *
 * ⚠️ 本文件只放数据，**不放任何演化规则** —— 规则归 `domain/world-vars.ts`（T-025）。
 * 分开不是因为洁癖，而是并行边界的一部分：
 *   · 键清单在 `types.ts`（契约，T-024 冻结）
 *   · 初值 / 元数据在本文件（T-024 冻结）
 *   · 演化规则在 `domain/world-vars.ts`（T-025 独占新增）
 * 否则 T-025 改规则时会顺手动契约文件，而契约文件是所有 M4 TASK 的公共交汇点。
 *
 * 上下界为什么也算「数据」：0~100 是这条契约的一部分（T-025 的规则必须在界内），
 * 所以夹取（clamp）与规整（normalize）放在这里，T-025 只负责「怎么变」，不负责「变到哪为止」。
 */
import type { WorldVarKey, WorldVarMap } from '../types.ts';
import { WORLD_VAR_KEYS } from '../types.ts';

/** 世界变量的合法区间，闭区间。规则层可以自由演化，但不许越出这里 */
export const WORLD_VAR_MIN = 0;
export const WORLD_VAR_MAX = 100;

export interface WorldVarMeta {
  key: WorldVarKey;
  /**
   * 展示名。**服务端拼好下发用**（铁律 6：前端不做任何计算，也不自己查表拼文案）。
   * 这也正是 M3 那条教训的延续：可用物品 / 功法展示都得由服务端给（RB-09 / T-020）。
   */
  name: string;
  /** 一句话含义。给运营与玩家看的解释，不承载规则 */
  desc: string;
  /** 开局初值。旧档缺这个键时也补它 */
  initial: number;
}

/**
 * 5 个世界变量的元数据与初值。
 *
 * 初值的取法（不是随手写的）：都落在区间中段，且**开局世界是「不好不坏」**——
 * 安全度偏高（青石镇还算太平）、黑风寨实力中等（还没打过来）、
 * 青云山异常度低（山里的事还没起来）。这样 M4 的演化规则往哪个方向推都有空间，
 * 也不会出现「开局就贴着边界」，把有界性守卫变成永远绿的空断言。
 */
export const WORLD_VAR_META: Record<WorldVarKey, WorldVarMeta> = {
  qingyun_spirit: { key: 'qingyun_spirit', name: '青云灵气', desc: '青云宗的灵气充盈程度。', initial: 70 },
  market_material_price: { key: 'market_material_price', name: '坊市灵材价', desc: '50为基准，灵材供需的变化。', initial: 50 },
  sect_faction_balance: { key: 'sect_faction_balance', name: '两派声势', desc: '0偏守成，100偏求变，50中性。', initial: 55 },
  zhen_safety: {
    key: 'zhen_safety',
    name: '青石镇·安全度',
    desc: '夜里敢不敢出门。镇上出命案、黑风寨得势都会压低它。',
    initial: 60
  },
  zhen_prosperity: {
    key: 'zhen_prosperity',
    name: '青石镇·繁荣度',
    desc: '铺子开不开得下去、货进不进得来。商路不通会压低它。',
    initial: 50
  },
  bandit_power: {
    key: 'bandit_power',
    name: '黑风寨·实力',
    desc: '山寨的兵与粮。它涨，官道上的事就多。',
    initial: 40
  },
  route_safety: {
    key: 'route_safety',
    name: '商路·安全度',
    desc: '走镖的胆气。遇袭一次降一次，太平久了才慢慢回来。',
    initial: 55
  },
  qingyun_anomaly: {
    key: 'qingyun_anomaly',
    name: '青云山·异常度',
    desc: '山里在闹什么。越高，上山越不太平。',
    initial: 20
  },
  /*
   * ---- M5-D（T-056）：黑风寨的三个 0~100 有界量与青石镇的粮价压力 ----
   *
   * 初值一律 **50**（架构 §13.2 的"初值人马/物资/士气/粮价压力均 50"）——
   * 它同时是**稳定点**：`bandit_supply` 的"每周期消耗 1 / 商路通补给 1"在初值处
   * 恰好抵消，于是太平岁月里世界**停在原地**（架构要求的"静止区"），
   * 只有玩家行为（买卖抬繁荣 / 杀生压低商路）把某个输入推离初值，演化才会动起来。
   */
  bandit_men: {
    key: 'bandit_men',
    name: '黑风寨·人马',
    desc: '寨子里有多少人。物资与士气俱足时才招得进新人；缺粮又没士气就会散。',
    initial: 50
  },
  bandit_supply: {
    key: 'bandit_supply',
    name: '黑风寨·物资',
    desc: '寨子里的粮与货。人马要吃用；商路通、粮价不高时才有进项。',
    initial: 50
  },
  bandit_morale: {
    key: 'bandit_morale',
    name: '黑风寨·士气',
    desc: '寨子里的人心。缺粮就散，补给充足才回升。',
    initial: 50
  },
  zhen_food_pressure: {
    key: 'zhen_food_pressure',
    name: '青石镇·粮价压力',
    desc: '镇上粮食紧不紧。商路不通、铺子没生意就会涨；涨到顶会压住下一次补给。',
    initial: 50
  }
};

/** 开局的世界变量（`newWorld()` 用它；旧档缺键时也用它补） */
export function initialVars(): WorldVarMap {
  const out = {} as WorldVarMap;
  for (const k of WORLD_VAR_KEYS) out[k] = WORLD_VAR_META[k].initial;
  return out;
}

/** 把任意数值夹进合法区间；NaN / 非有限数一律给下界（宁可给个有界的错值，也不要 NaN 顺着世界扩散） */
export function clampVar(v: unknown): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return WORLD_VAR_MIN;
  return Math.min(WORLD_VAR_MAX, Math.max(WORLD_VAR_MIN, Math.round(n)));
}

/**
 * 把**任意来源**的原始数据规整成一个合法的 `WorldVarMap`。
 *
 * 两个调用场景，都不是假想出来的：
 *  ① 旧档（M0~M3 存下的世界）里根本没有 `var:*` 键 → 每个变量都补初值。
 *     这就是「世界变量零迁移」这句话的落地处。
 *  ② 库里的值被人手改过 / 写坏过（越界、非数字）→ 夹回合法区间，而不是让 NaN 进世界。
 */
export function normalizeVars(raw: Partial<Record<string, unknown>> | null | undefined): WorldVarMap {
  const out = {} as WorldVarMap;
  for (const k of WORLD_VAR_KEYS) {
    const v = raw ? raw[k] : undefined;
    out[k] = v === undefined || v === null ? WORLD_VAR_META[k].initial : clampVar(v);
  }
  return out;
}
