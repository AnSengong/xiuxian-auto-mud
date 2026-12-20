/**
 * World Evolution v1 —— 「世界状态按**周期规则**演化」（M5-D / T-056）。
 *
 * 依据：`docs/DYNAMIC_WORLD_NPC_INTELLIGENCE_ARCHITECTURE.md` **§13**（World Evolution）·
 * 用户 2026-09-22 的 T-056 施工口径 · TASKS.yaml 的 T-056 · DECISIONS **D-070**。
 *
 * ============================================================================
 * 一、它要建立的**最小闭环**（这是本 TASK 唯一的验收标准）
 * ============================================================================
 *
 * ```
 * World State → 周期性规则演化 → 真实结构化变化 → 影响后续世界规则
 *            → 必要时经 Authoritative Event → Observation → Interpretation
 *              → Knowledge → Propagation
 * ```
 *
 * 一句话：**状态 → 规则 → 后果 → 新状态**。所以本模块的每一条规则都必须写清
 * 「Trigger/Cause → State Transition → Consequence」，而且**后果必须被别的规则读**。
 *
 * | ruleId | Trigger / Cause | State Transition | Consequence（谁读它） |
 * |---|---|---|---|
 * | `blackwind.supply` | 世界日到期 + 周期开始快照 | 物资净变化（+补给 −消耗） | 物资档位 ⇒ 士气规则、招募门槛 |
 * | `blackwind.morale` | 物资档位 | 士气 ±1 / 回归 | 士气 ⇒ 招募门槛 |
 * | `blackwind.strength` | 物资 + 士气 | 人马 ±1、实力趋近、**成势投射** | **实力 ≥ 60 ⇒ 官道与镇上受损**（跨档才开的分支） |
 * | `blackwind.routeRecovery` | 官道连续七日无袭扰 | 安全度回升至 55 | 行商补给与粮价 |
 * | `zhen.supplyDemand` | 商路安全 + 繁荣度 | 粮价压力 ±1 / 回归 | **压力 ≥ 70 ⇒ 抑制下一次补给** |
 *
 * ⇒ 闭环是**真的**：把任意一个输入推离稳定点，四个变量会沿着上表里的箭头
 * 互相驱动（见 `tests/world-evolution.test.ts` 的"推一把商路"与"跨档开分支"两条用例）。
 *
 * ============================================================================
 * 二、绝不做「无因状态漂移」（用户 §四）
 * ============================================================================
 *
 * ```
 * ❌ 每 10 tick：prosperity -= random()
 * ✅ 每一个变化都指得回：哪条 ruleId、第几个周期实例、在哪个地区、从多少到多少
 * ```
 *
 * 于是本模块：
 *   · **不掷骰子**（没有 `Math.random`，也没有 `lod.draw`）—— 演化 v1 是**纯确定性规则**。
 *     需要随机性时（v2）请复用 T-057 的 `lod.draw(..., 'world-evolution', ...)` 并在此登记，
 *     绝不退回 `Math.random`；
 *   · 关掉开关时是**纯 no-op**（不改世界、不产事件、连状态对象都不建）；
 *   · 每一条规则事件都带 `WorldEvolutionTrace{ruleId, cycle, region, reason, delta}`。
 *
 * ## 为什么"静止区"是一件要写进注释的事
 *
 * 初值（物资 / 士气 / 人马 / 实力 / 粮价压力 = 40~50）恰好是**稳定点**：
 * `consume = 1`（人马 < 60）与 `trade = 1`（商路 ≥ 55 且粮价压力 < 70）在初值处抵消，
 * 于是太平岁月里**世界停在原地**（架构 §13.2 要求的"具有静止区/恢复区"）。
 * 只有玩家行为（买卖抬繁荣 / 杀生压低商路）把输入推离初值，演化才会动起来 ——
 * 这正是"Cause 来自真实存在的东西"（用户 §四）。
 *
 * ============================================================================
 * 三、时间单位**只有一种**：`world.tick`（用户 §八）
 * ============================================================================
 *
 * | 量 | 谁推进 | 本模块用不用 |
 * |---|---|---|
 * | `world.tick` | `advanceTime`（每 tick +1；`rest(3)` 就是 +3） | ✅ **唯一**时间单位（规则是**日级**周期） |
 * | `world.evolutionSeq` | `worldTick` 入口（每次演化 +1；`rest(3)` 也只 +1） | ❌ **不用** —— 那是 movement/action 的随机槽位 |
 *
 * 判据（T-057 §14.4）：**tick 级周期规则用 tick，随机槽位用 evolutionSeq**。
 * 本模块的规则是"世界日到期"这一**绝对**周期，所以必须用 tick ——
 * 用 `evolutionSeq` 会让 `rest(3)` 的三刻只算一次（D-031 那一类口径错误）。
 * 有一条定向断言钉着这件事（"混用就会被抓住"）。
 *
 * ## 周期实例只消费一次（用户 §十一 / §十二）
 *
 * `evolutionState.through` = **已消费到的周期边界**（tick 上 12 的倍数），随存档持久化
 * （`world_meta` 的 `world_evolution` 键）。于是：
 *   · 同一个边界**不会被重复消费**（`through + 12 > boundary` 就什么都不做）；
 *   · 重启后**不会重放**已消费的周期，也**不会跳过**未消费的周期（逐个补上，不合并末值）。
 *
 * ============================================================================
 * 四、与 M5-C 的边界（用户 §七 / §十四 / §十五）—— 三条禁令
 * ============================================================================
 *
 * ```
 * ⛔ 本模块不 import / 不写：NpcKnowledge · NpcMemory · NpcRelation（那是 knowledge 系统的事）
 * ⛔ 本模块不调 promoteNpcPersistence()（升格只走 T-074 的 evaluatePromotionReasons）
 * ⛔ 本模块不产出 presentation 事件（"因为有人在看才存在"的东西不能是世界事实）
 * ```
 *
 * 它**只做两件事**：改 World State + 产 Authoritative Domain Event。知识系统自己
 * 经 `Observation → Interpretation → Knowledge → Propagation` 消费（`runtime.persistBatch`）。
 *
 * ⚠️ 事件的**公开范围逐条声明**（架构 §13.3）：本模块产出的都是 `scene` 事件，
 * loc 取该地区的关联地点（`REGIONS`）—— **绝不**为了方便可见就标 `audience:'world'`。
 * 于是"寨里的账本"不会变成天下皆知；同地点的 NPC 至多听到一句**表面现象**。
 * 结构化的 `ruleId / delta / 数值` 只在批内有效（不落库、不进 Observation）。
 *
 * ============================================================================
 * 五、复杂度（用户 §十七）
 * ============================================================================
 *
 * | 路径 | 量级 |
 * |---|---|
 * | `tickWorldEvolution` 的开关判定 | **O(1)**（关着时到此为止） |
 * | 跨档检测（每次演化） | **O(带档位的变量数)** = 7（常量，与人口无关） |
 * | 周期规则（每次到期周期） | **O(规则数)** = 5 |
 * | 本模块对 NPC 的遍历 | **0 次** —— 全程不读 `world.npc` |
 *
 * ⇒ **普通周期演化不是 O(总 NPC)**。sleeping 的 NPC / 地区照旧演化，因为这里
 * 根本不看 NPC 集合（用户 §九）。
 */
import type {
  GameEvent, TickState, WorldEvolutionReason, WorldEvolutionRuleId, WorldEvolutionState,
  WorldVarKey, WorldVarMap, WorldState
} from './types.ts';
import { WORLD_VAR_KEYS } from './types.ts';
import { clampVar } from './data/world-vars.ts';
/* ★ 唯一的规则版本来源（T-057）。演化状态按它版本化：
   版本一变就**重锚**（不回溯补算），与 `sim_clock` 的升级口径一致。 */
import { RULES_VERSION, type SimulationStats } from './lod.ts';

/* ============================================================================
 * 一、周期与地区配置
 * ========================================================================== */

/**
 * 一个演化周期 = **一个世界日**（12 个时辰）。
 *
 * ⚠️ 这个数与 `npc-action.FACT_PERIOD`（世界级事实按天结算）**必须一致** ——
 * 但**刻意不 import 它**：两个周期各自的语义独立（一个是"世界事实"，一个是"势力/地区状态"），
 * 绑成一个常量会让"调其中一个"顺手改掉另一个。有一条定向断言钉住两者相等，
 * 漂移会当场变红（而不是静默地让两套"一天"错开）。
 */
export const EVOLUTION_PERIOD = 12;

const ROUTE_CALM_TICKS = 7 * EVOLUTION_PERIOD;

/** 一次调用最多补几个未消费周期（防坏游标把一次演化变成几万轮；**不跳过**，只延后） */
export const MAX_CYCLES_PER_CALL = 64;

/** 每个变量**单个周期**的净变化上限（架构 §13.2："每周期每量净变化绝对值至多 4"） */
export const MAX_CYCLE_DELTA = 4;

/**
 * **势力 / 地区的固定配置**（架构 §13.1）。
 *
 * 刻意**不新增地图 / 空间分区系统**：一个地区只是"一组世界变量 + 一个已有 Location"。
 * `loc` 是事件的发生地，也是观察者的判据（`observation.witnessRoleOf`）——
 * 所以它必须是一个**真实存在的地点**，"在哪儿发生"这件事才不是编的。
 *
 * ⚠️ 关于"寨内私密账目"：本模块的事件文案写的是**该地点看得见的现象**
 * （官道上来往的多寡、镇上的粮价），而不是寨子里的账本。
 * 结构化数值不进Knowledge；LW-4证据开关启用时仅附于原事件内部收据落库—— 所以"当地 NPC 都目击了账本"
 * 这件事在结构上不会发生。
 */
export interface RegionDef {
  key: string;
  /** 关联的**已有** Location（不新增地图） */
  loc: string;
  name: string;
}

export const REGIONS: Record<string, RegionDef> = {
  blackwind: { key: 'blackwind', loc: 'guandao', name: '黑风寨' },
  zhen: { key: 'zhen', loc: 'zhenzhong', name: '青石镇' }
};

/** 每个带档位的变量属于哪个地区（跨档事件的发生地） */
const REGION_OF_VAR: Record<string, string> = {
  bandit_supply: 'blackwind',
  bandit_morale: 'blackwind',
  bandit_men: 'blackwind',
  bandit_power: 'blackwind',
  route_safety: 'blackwind',
  zhen_food_pressure: 'zhen',
  zhen_prosperity: 'zhen'
};

/**
 * 本模块可能写入的世界变量（**契约**：演化只许碰这些）。
 *
 * 有一条源码守卫钉着"规则表里不出现这个集合之外的键" ——
 * 免得演化悄悄改写 `qingyun_anomaly` / `zhen_safety` 而没人注意到。
 */
export const EVOLUTION_VARS: readonly WorldVarKey[] = [
  'bandit_supply', 'bandit_morale', 'bandit_men', 'bandit_power',
  'route_safety', 'zhen_prosperity', 'zhen_food_pressure'
];

/** 周期边界：把任意刻数向下取整到一个世界日边界（`<= 0` 一律 0） */
export function cycleBoundaryOf(tick: number): number {
  const t = typeof tick === 'number' && Number.isFinite(tick) ? Math.trunc(tick) : 0;
  if (t <= 0) return 0;
  return Math.floor(t / EVOLUTION_PERIOD) * EVOLUTION_PERIOD;
}

/* ============================================================================
 * 二、迟滞档位（「数值变化」与「状态变化」分开的落点，用户 §五）
 * ========================================================================== */

interface BandSpec {
  /** 低档：`value < low.enter` 进入；`value >= low.exit` 离开（迟滞区间 `[enter, exit)`） */
  low?: { enter: number; exit: number; name: string };
  /** 高档：`value >= high.enter` 进入；`value < high.exit` 离开 */
  high?: { enter: number; exit: number; name: string };
  /** 中间档（静止区） */
  base: string;
}

/**
 * 带档位的变量与它们的**迟滞边界**。
 *
 * 判据全是**结构化数值**（不解析 `text`）—— 与 T-025 / T-028 / T-051 同一条纪律。
 *
 * 迟滞的用法（例：物资）：
 * ```
 * 50 → 29：进入 shortage（< 30）
 * 29 → 35：仍在 shortage（**没有**回到中间档 —— 这就是迟滞）
 * 35 → 40：离开 shortage（>= 40）⇒ 才产生一次"跨档"
 * ```
 * 于是"在边界上抖"不会每周期刷一条转换事件。
 */
const BAND_SPECS: Partial<Record<WorldVarKey, BandSpec>> = {
  /* ---- 黑风寨 ---- */
  bandit_supply: { low: { enter: 30, exit: 40, name: 'shortage' }, high: { enter: 60, exit: 50, name: 'ample' }, base: 'steady' },
  bandit_morale: { low: { enter: 30, exit: 40, name: 'low' }, high: { enter: 60, exit: 50, name: 'high' }, base: 'steady' },
  bandit_men: { low: { enter: 30, exit: 40, name: 'thin' }, high: { enter: 60, exit: 50, name: 'strong' }, base: 'steady' },
  bandit_power: { low: { enter: 30, exit: 40, name: 'weak' }, high: { enter: 60, exit: 50, name: 'strong' }, base: 'steady' },
  /* ---- 已有变量：跨档也是"世界状态转换"，所以一并带上（用户 §五 的例子就是繁荣度） ---- */
  route_safety: { low: { enter: 30, exit: 40, name: 'unsafe' }, high: { enter: 55, exit: 50, name: 'safe' }, base: 'steady' },
  zhen_prosperity: { low: { enter: 30, exit: 40, name: 'poor' }, high: { enter: 55, exit: 50, name: 'thriving' }, base: 'steady' },
  /* ---- 青石镇 ---- */
  zhen_food_pressure: { low: { enter: 31, exit: 40, name: 'low' }, high: { enter: 70, exit: 60, name: 'high' }, base: 'steady' }
};

/** 带档位的变量清单（**排序后**：与 `Object.keys` 的插入顺序无关 —— T-073 的确定性纪律） */
export const BANDED_VARS: readonly WorldVarKey[] =
  (Object.keys(BAND_SPECS) as WorldVarKey[]).sort();

/**
 * 求**下一个档位**（迟滞状态机）。`prev === undefined`（还没判过）时按裸阈值判。
 *
 * 纯函数：只依赖 `(spec, value, prev)` —— 于是"同一份状态重跑必得同一档位"。
 */
export function bandOf(key: WorldVarKey, value: number, prev: string | undefined): string {
  const spec = BAND_SPECS[key];
  if (!spec) return 'steady';
  const low = spec.low;
  const high = spec.high;

  if (low && prev === low.name) {
    if (value < low.exit) return low.name;
    return high && value >= high.enter ? high.name : spec.base;
  }
  if (high && prev === high.name) {
    if (value >= high.exit) return high.name;
    return low && value < low.enter ? low.name : spec.base;
  }
  if (low && value < low.enter) return low.name;
  if (high && value >= high.enter) return high.name;
  return spec.base;
}

/** 档位 -> 事件文案（**只描述该地点看得见的现象**，不给任何数字） */
const BAND_TEXT: Record<string, string> = {
  'bandit_supply:shortage': '上黑风寨的那条路，近来没人下去了 —— 像是断了粮。',
  'bandit_supply:ample': '官道边上有人说，山里的粮仓又堆满了。',
  'bandit_supply:steady': '山里粮够吃，官道上照旧。',
  'bandit_morale:low': '山里的动静比先前小了很多。',
  'bandit_morale:high': '有人夜里听见山里唱歌。',
  'bandit_morale:steady': '山里没什么动静。',
  'bandit_men:thin': '黑风寨的人手散了大半，官道上清静了。',
  'bandit_men:strong': '山里的人手多了起来，有人在山下见过成队的脚印。',
  'bandit_men:steady': '黑风寨的人手不快不慢。',
  'bandit_power:weak': '黑风寨这阵子不成气候。',
  'bandit_power:strong': '黑风寨成了气候。官道上的人都在说这件事。',
  'bandit_power:steady': '黑风寨还算安分。',
  'route_safety:unsafe': '官道上不太平了。',
  'route_safety:safe': '官道上太平了下来。',
  'route_safety:steady': '官道上来往照旧。',
  'zhen_prosperity:poor': '镇上关了几家铺子。',
  'zhen_prosperity:thriving': '镇上的生意红火起来了。',
  'zhen_prosperity:steady': '镇上的生意不咸不淡。',
  'zhen_food_pressure:low': '粮铺把价牌往下压了压。',
  'zhen_food_pressure:high': '镇上的粮价高得离谱，排队的人从铺子排到了街口。',
  'zhen_food_pressure:steady': '镇上粮价不咸不淡。'
};

/* ============================================================================
 * 三、规则表（**只读周期开始快照**，所以与规则书写顺序无关）
 * ========================================================================== */

/** 一条周期规则的产出 */
export interface CycleRuleEffect {
  ruleId: WorldEvolutionRuleId;
  region: string;
  /** 结构化原因（闭集） */
  reason: WorldEvolutionReason;
  /** 这条规则**自己要造成**的净变化（还没夹取；数值键一律取自 `EVOLUTION_VARS`） */
  delta: Partial<Record<WorldVarKey, number>>;
  /** 文案的取向：`up` / `down` / 什么都不说（见 `ruleText`） */
  tone: 'up' | 'down' | 'neutral';
}

/**
 * ★★ **周期规则的唯一实现** —— 由**周期开始快照**算出这一周期的全部规则产出。
 *
 * 纯函数（不读世界、不写世界、不掷骰子）⇒ 于是：
 *   · 同一份状态必得同一份产出（确定性可单测）；
 *   · 所有规则读的都是**同一份快照** ⇒ 规则表顺序不会自激（架构 §13.2 的那条要求）；
 *   · 想验"状态改变了后续规则"只需对着它喂两组不同的输入（`tests/world-evolution.test.ts`）。
 *
 * 日级规则沿用架构 §13.2 的快照口径。
 */
export function cycleRuleEffects(
  vars: Readonly<WorldVarMap>,
  situation?: { readonly routeCalm: boolean }
): CycleRuleEffect[] {
  const s = vars;
  const out: CycleRuleEffect[] = [];

  /* ==== R1 黑风寨·补给 / 消耗（含"最小补给反馈"，合并成一次净变化）======== */
  {
    /* 人马分三档吃用：成队（≥60）翻倍、散得差不多了（<30）几乎不耗。
       ★ 这一档**必须有** —— 否则"彻底崩掉"是一个**棘轮**：`consume` 恒 ≥ 1 时
       `trade(+1) − consume(1) = 0`，物资永远爬不回 60，也就永远没有"恢复区"
       （架构 §13.2 明确要求"具有静止区/恢复区"）。 */
    const consume = s.bandit_men >= 60 ? 2 : (s.bandit_men >= 30 ? 1 : 0);
    /* 青石镇供需的**后果**：商路通 + 粮价压力不高 ⇒ 行商往来，寨子分到一杯羹 */
    const trade = (s.route_safety >= 55 && s.zhen_food_pressure < 70) ? 1 : 0;
    /* 成势的**后果**：劫道所得（与 R3 的"成势投射"用的是同一条判据 —— 一个取，一个放） */
    const plunder = s.bandit_power >= 60 ? 2 : 0;
    const mountain = situation && !trade && !plunder && s.bandit_men < 30 && s.bandit_supply < 40 ? 1 : 0;
    const net = trade + plunder + mountain - consume;
    if (net !== 0) {
      out.push({
        ruleId: 'blackwind.supply',
        region: 'blackwind',
        reason: plunder > 0 ? 'cycle_plunder' : trade > 0 ? 'cycle_trade' : mountain ? 'cycle_mountain_supply' : 'cycle_consume',
        delta: { bandit_supply: net },
        tone: net > 0 ? 'up' : 'down'
      });
    }
  }

  /* ==== R2 黑风寨·士气 ==================================================== */
  {
    const sup = s.bandit_supply;
    let dm = 0;
    let tone: 'up' | 'down' | 'neutral' = 'neutral';
    let reason: WorldEvolutionReason = 'morale_regress';
    if (sup < 30) {
      dm = -1; tone = 'down'; reason = 'morale_shortage';
    } else if (sup >= 60) {
      dm = s.bandit_morale >= 100 ? 0 : 1; tone = dm > 0 ? 'up' : 'neutral'; reason = 'morale_supplied';
    } else if (sup >= 40) {
      /* 供需平稳 ⇒ 朝常态（50）回归 1。已经在 50 就什么都不做（静止区） */
      dm = s.bandit_morale === 50 ? 0 : (s.bandit_morale > 50 ? -1 : 1);
      tone = s.bandit_morale > 50 ? 'down' : (dm > 0 ? 'up' : 'neutral');
      reason = 'morale_regress';
    }
    if (dm !== 0) {
      out.push({ ruleId: 'blackwind.morale', region: 'blackwind', reason, delta: { bandit_morale: dm }, tone });
    }
  }

  /* ==== R3 黑风寨·人马招募与离散 + 实力趋近 + 成势投射 ==================== */
  {
    const dp: Partial<Record<WorldVarKey, number>> = {};
    let tone: 'up' | 'down' | 'neutral' = 'neutral';
    let reason: WorldEvolutionReason = 'power_approach';

    /* ① 招募：物资与士气俱足，且还没到"人满"档（80）—— 这是 R1/R2 的**后果** */
    if (s.bandit_supply >= 60 && s.bandit_morale >= 60 && s.bandit_men < 80) {
      dp.bandit_men = 1; dp.bandit_supply = -1;
      tone = 'up'; reason = 'recruit_open';
    } else if (s.bandit_supply < 30 && s.bandit_morale < 30) {
      /* ② 离散：既缺粮又没士气 */
      dp.bandit_men = -1;
      tone = 'down'; reason = 'disband';
    }

    /* ③ 实力趋近 `floor((人马 + 士气) / 2)`，每周期**至多靠近 1**。
          实力**仍是 `bandit_power` 这个既有权威变量** —— 绝不另存一个"实力"（架构 §13.1）。 */
    const target = Math.floor((s.bandit_men + s.bandit_morale) / 2);
    if (s.bandit_power !== target) {
      const dp2 = s.bandit_power < target ? 1 : -1;
      dp.bandit_power = dp2;
      if (reason === 'power_approach') tone = dp2 > 0 ? 'up' : 'down';
    }

    /* ④ 成势投射：**跨档才开的分支**（用户 §十三 的核心验收）。
          `bandit_power >= 60` 时，官道与镇上开始承压 —— 这一条在实力 60 以下**根本不存在**。 */
    if (s.bandit_power >= 60) {
      dp.route_safety = (dp.route_safety ?? 0) - 1;
      dp.zhen_prosperity = (dp.zhen_prosperity ?? 0) - 1;
    }

    if (Object.keys(dp).length) {
      out.push({ ruleId: 'blackwind.strength', region: 'blackwind', reason, delta: dp, tone });
    }
  }

  /* ==== R4 青石镇·供需（粮价压力）======================================== */
  {
    let d = 0;
    let tone: 'up' | 'down' | 'neutral' = 'neutral';
    let reason: WorldEvolutionReason = 'pressure_ease';
    if (s.route_safety <= 30 || s.zhen_prosperity < 30) {
      d = 1; tone = 'up'; reason = 'pressure_rise';
    } else if (s.route_safety >= 55 && s.zhen_prosperity >= 55) {
      if (s.zhen_food_pressure !== 50) {
        d = s.zhen_food_pressure > 50 ? -1 : 1;
        tone = d > 0 ? 'up' : 'down';
      }
    }
    if (d !== 0) {
      out.push({ ruleId: 'zhen.supplyDemand', region: 'zhen', reason, delta: { zhen_food_pressure: d }, tone });
    }
  }

  if (situation?.routeCalm && s.bandit_power < 60 && s.route_safety < 55) {
    out.push({ ruleId: 'blackwind.routeRecovery', region: 'blackwind', reason: 'route_calm', delta: { route_safety: 1 }, tone: 'up' });
  }

  return out;
}

/** 规则事件文案（**只写该地点看得见的现象**；一个数字都不给 —— 铁律 6 的同一条口径） */
function ruleText(e: CycleRuleEffect): string {
  switch (e.ruleId) {
    case 'blackwind.supply':
      if (e.reason === 'cycle_mountain_supply') return '山下有人看见小股寨民背着山货回去。';
      return e.tone === 'up' ? '官道那头，黑风寨的人这几日来回得勤。' : '上黑风寨的那条路，近来没什么人下去。';
    case 'blackwind.morale':
      return e.tone === 'up' ? '山里夜里有人唱歌，声音比前几天亮。' : '山里的动静比先前小了些。';
    case 'blackwind.strength':
      if (e.reason === 'recruit_open') return '黑风寨又添了新人手，官道上的货郎说得有鼻子有眼。';
      if (e.reason === 'disband') return '寨里走了些人，有的一路往南去了。';
      if (e.delta.route_safety !== undefined || e.delta.zhen_prosperity !== undefined) {
        return '官道上多了几拨生面孔，镇上的人开始绕着那段路走。';
      }
      return e.tone === 'down' ? '黑风寨的旗子收起来了。' : '有人在山下见过他们的旗。';
    case 'blackwind.routeRecovery':
      return '官道清静了些，巡役领着行人走过险段。';
    case 'zhen.supplyDemand':
      return e.tone === 'up' ? '粮铺的价牌换了新的，比上回高。' : '镇上粮价松了些。';
    default:
      return '世道有些变了。';
  }
}

/* ============================================================================
 * 四、持久化状态（周期游标 + 迟滞档位）
 * ========================================================================== */

/** 新的（重锚的）演化状态：`through` 锚在**当前**边界 ⇒ 不回溯补算历史周期 */
export function anchorEvolutionState(tick: number): WorldEvolutionState {
  return { rulesVersion: RULES_VERSION, through: cycleBoundaryOf(tick), bands: {}, lastValues: {} };
}

/**
 * 解析 `world_meta` 里的 `world_evolution` 原文。**坏值一律 null**（当没写过）——
 * 与 `num()`（空串不当 0）/ `parseRelationColumn` 等是同一类防御：
 * **坏数据不能让世界载不进来**。版本不匹配**不在这里处理**（那要当前 tick 才能重锚）。
 */
export function parseEvolutionState(raw: unknown): WorldEvolutionState | null {
  if (typeof raw !== 'string' || raw.trim() === '') return null;
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return null; }
  if (!parsed || typeof parsed !== 'object') return null;
  const v = (parsed as { rulesVersion?: unknown }).rulesVersion;
  const t = (parsed as { through?: unknown }).through;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) return null;
  if (typeof t !== 'number' || !Number.isInteger(t) || t < 0) return null;
  const bandsRaw = (parsed as { bands?: unknown }).bands;
  const bands: Record<string, string> = {};
  if (bandsRaw && typeof bandsRaw === 'object') {
    for (const [k, val] of Object.entries(bandsRaw as Record<string, unknown>)) {
      if (typeof val === 'string' && val !== '') bands[k] = val;
    }
  }
  const lastRaw = (parsed as { lastValues?: unknown }).lastValues;
  const lastValues: Record<string, number> = {};
  if (lastRaw && typeof lastRaw === 'object') {
    for (const [k, val] of Object.entries(lastRaw as Record<string, unknown>)) {
      const n = Number(val);
      if (Number.isFinite(n)) lastValues[k] = n;
    }
  }
  const calm = (parsed as { routeCalmSince?: unknown }).routeCalmSince;
  return {
    rulesVersion: v, through: t, bands, lastValues,
    ...(typeof calm === 'number' && Number.isSafeInteger(calm) && calm >= 0 ? { routeCalmSince: calm } : {})
  };
}

/** 序列化（**唯一口径**：`world-repo` 只负责搬运，不自己拼 JSON 形状） */
export function serializeEvolutionState(st: WorldEvolutionState): string {
  return JSON.stringify({
    rulesVersion: st.rulesVersion,
    through: st.through,
    bands: st.bands,
    lastValues: st.lastValues ?? {},
    routeCalmSince: st.routeCalmSince
  });
}

/* ============================================================================
 * 五、入口（由 `worldTick` 调用 —— 与 `tickWorldVars` 同一条编排线上）
 * ========================================================================== */

/**
 * ★ **PERF-P1：一次世界演化"改了什么"** —— 由本模块**交回编排层**，而不是自己写持久化账本。
 *
 * 理由见 `tickWorldEvolution` 里那段（本文件的依赖面有一条结构守卫）。
 * 这不是"通用事件溯源"：它只是两个极端朴素的字段（用户 §五 明令不做通用机制）。
 */
export interface WorldEvolutionResult {
  /** 本次**真的改了取值**的世界变量（夹取 / 取整之后仍然变了的那些） */
  changedVars: WorldVarKey[];
  /** `world_evolution` 那个键有没有被动过（周期游标 / 迟滞档位 / 上次取值） */
  stateChanged: boolean;
}

/**
 * **世界演化 —— 每次世界演化调用一次**（`worldTick` 的最后一格扩展位）。
 *
 * 两件事，顺序写死：
 *
 * ```
 * ① 消费到期的周期（每个未消费的边界各跑一次 `cycleRuleEffects` 并落状态 + 产原因事件）
 * ② 跨档检测（数值变化 ⇒ 状态变化，只在真正跨档时产**一条**转换事件）
 * ```
 *
 * ⚠️ 顺序的理由：先跑规则、再判档，于是"本周期把物资打进了短缺档"这件事
 * 能在**同一次演化**里拿到 `causeIndex` 指向那条规则事件（用户 §六 的因果链）。
 * 玩家事件引起的跨档（例如野地命案压低商路）会在**它发生的那一次演化**里
 * 被第 ② 步抓到 —— 因为 `tickWorldVars` 排在本函数之前。
 *
 * ⚠️ **开关关着时是纯 no-op**：不改世界、不产事件、**连状态对象都不建**（O(1) 返回）。
 * 这是 parity 探针（`newWorld()` 直连 `performAction`）能继续报 SAME 的根据。
 */
export function tickWorldEvolution(
  state: TickState,
  events: GameEvent[],
  stats?: SimulationStats
): WorldEvolutionResult {
  const w = state.world;
  /* 关着时**连状态对象都不建**、也**什么都不脏**（parity 探针路径的根据，见文件头 §五） */
  if (w.worldEvolution !== true) return { changedVars: [], stateChanged: false };

  const st = ensureEvolutionState(w);
  const occupied = w.routeBlockadeActive === true;
  if (!w.situationOn) delete st.routeCalmSince;
  else if (occupied || w.vars.bandit_power >= 60 || w.vars.route_safety < (st.lastValues.route_safety ?? w.vars.route_safety)
    || st.routeCalmSince === undefined || st.routeCalmSince > w.tick) st.routeCalmSince = w.tick;
  const changed = new Set<WorldVarKey>();
  const causeIndex = runDueCycles(w, st, events, stats, changed, occupied);
  checkTransitions(w, st, events, stats, causeIndex);
  /*
   * ★ PERF-P1：把"本模块改了什么"**如实交回编排层**，而不是自己 import 持久化账本 ——
   * 本文件有一条"依赖面恰好三个模块"的结构守卫（`tests/world-evolution.test.ts`），
   * 而收口点 `world-tick.worldTick` 正是那个"唯一位置"（用户 §七）。
   *
   * `stateChanged` 恒真：`checkTransitions` 每轮都会给 7 个带档位变量盖 `bands` / `lastValues`
   * 的戳（那是"不可重建的状态"，必须落盘 —— 见 `WorldEvolutionState`）。
   */
  return { changedVars: [...changed], stateChanged: true };
}

/** 建/修状态（缺、坏、版本不符 ⇒ **重锚**：不回溯补算历史周期） */
function ensureEvolutionState(w: WorldState): WorldEvolutionState {
  let st = w.evolutionState;
  if (!st || st.rulesVersion !== RULES_VERSION || !Number.isFinite(st.through)) {
    st = anchorEvolutionState(w.tick);
    w.evolutionState = st;
  }
  if (!st.bands || typeof st.bands !== 'object') st.bands = {};
  if (!st.lastValues || typeof st.lastValues !== 'object') st.lastValues = {};
  return st;
}

/**
 * 把**到期且未消费**的周期逐个消费掉（不合并末值 ⇒ 中间因果不丢）。
 *
 * 返回：本次被本模块改写过的变量 → **那条规则事件的批内下标**（供跨档事件当 `causeIndex`）。
 */
function runDueCycles(
  w: WorldState,
  st: WorldEvolutionState,
  events: GameEvent[],
  stats: SimulationStats | undefined,
  /** ★ PERF-P1：本函数真正改过的变量键收集到这里（交回编排层记账） */
  changedOut: Set<WorldVarKey>,
  occupied: boolean
): Map<WorldVarKey, number> {
  const boundary = cycleBoundaryOf(w.tick);
  const causeOf = new Map<WorldVarKey, number>();
  let guard = 0;

  while (st.through + EVOLUTION_PERIOD <= boundary && guard++ < MAX_CYCLES_PER_CALL) {
    st.through += EVOLUTION_PERIOD;
    const cycle = st.through / EVOLUTION_PERIOD;

    /* 周期规则共用起始快照。 */
    const snapshot: WorldVarMap = { ...w.vars };
    if (w.situationOn && snapshot.bandit_power >= 60) {
      st.routeCalmSince = Math.max(st.routeCalmSince ?? 0, st.through);
    }
    const situation = w.situationOn && st.routeCalmSince !== undefined
      ? { routeCalm: !occupied && st.through - st.routeCalmSince >= ROUTE_CALM_TICKS }
      : undefined;
    for (const effect of cycleRuleEffects(snapshot, situation)) {
      const applied: Partial<Record<WorldVarKey, number>> = {};
      for (const k of WORLD_VAR_KEYS) {
        const d = effect.delta[k];
        if (typeof d !== 'number' || !Number.isFinite(d) || d === 0) continue;
        const before = w.vars[k];
        /* 单个周期单个变量的净变化上限（架构 §13.2）。夹取在**数据层**（`clampVar`） */
        const step = Math.max(-MAX_CYCLE_DELTA, Math.min(MAX_CYCLE_DELTA, Math.round(d)));
        const after = clampVar(before + step);
        if (after === before) continue;                 /* 贴在边界上推不动 ⇒ 算没变 */
        w.vars[k] = after;
        changedOut.add(k);                              /* ★ PERF-P1：交回编排层记账 */
        applied[k] = after - before;                    /* 真实位移（夹取 / 取整之后） */
      }
      if (!Object.keys(applied).length) continue;       /* 没真变 ⇒ 不产事件（不许"只有日志变化"） */

      const ev: GameEvent = {
        t: 'sys',
        text: ruleText(effect),
        loc: REGIONS[effect.region]!.loc,
        audience: 'scene', knowledgeSource: 'world_evolution',   /* ★ T-092 · 绝不为了可见就标 world（架构 §13.3） */
        worldEvolution: {
          ruleId: effect.ruleId,
          cycle,
          region: effect.region,
          reason: effect.reason,
          delta: applied
        }
      };
      const idx = events.length;
      events.push(ev);
      for (const k of Object.keys(applied) as WorldVarKey[]) {
        if (!causeOf.has(k)) causeOf.set(k, idx);
      }
      if (stats) stats.evolutionRuleEvents++;
    }

    if (stats) stats.evolutionCycles++;
  }

  return causeOf;
}

/**
 * **跨档检测**（每次演化都做，成本 O(带档位的变量数)）。
 *
 * 两条契约：
 *   ① **只报真正的跨档**（`prev !== next`）—— 留在同一档**不重复触发**（用户 §五）；
 *   ② **每个变量每个周期至多一条**（迟滞保证抖动不会刷屏）。
 *
 * `causeIndex` 指回**本批里那条改变它的规则事件**（若存在）—— 于是落库后
 * `cause_event_id` 能把"状态变了"直接连到"为什么变"（PRD §24）。
 */
function checkTransitions(
  w: WorldState,
  st: WorldEvolutionState,
  events: GameEvent[],
  stats: SimulationStats | undefined,
  causeOf: ReadonlyMap<WorldVarKey, number>
): void {
  for (const key of BANDED_VARS) {
    const value = w.vars[key];
    const prev = st.bands[key];
    const next = bandOf(key, value, prev);

    /* 首次判档（新世界 / 老存档补列 / 版本重锚）：**只登记，不产转换事件** ——
       否则一次重启会凭空冒出七条"跨档"，那不是世界发生的转换，是我们刚学会看它。 */
    if (prev === undefined) {
      st.bands[key] = next;
      st.lastValues[key] = value;
      continue;
    }

    if (next !== prev) {
      const last = st.lastValues[key];
      const ev: GameEvent = {
        t: 'sys',
        text: BAND_TEXT[key + ':' + next] ?? '世道有些变了。',
        loc: REGIONS[REGION_OF_VAR[key] ?? 'zhen']!.loc,
        audience: 'scene', knowledgeSource: 'world_evolution',   /* ★ T-092 */
        worldEvolution: {
          ruleId: 'world.threshold',
          cycle: Math.floor(w.tick / EVOLUTION_PERIOD),
          region: REGION_OF_VAR[key] ?? 'zhen',
          reason: 'band_crossed',
          delta: {},
          transition: {
            key,
            from: typeof last === 'number' ? last : value,
            to: value,
            fromBand: prev,
            toBand: next
          }
        }
      };
      const cause = causeOf.get(key);
      if (cause !== undefined) ev.causeIndex = cause;
      events.push(ev);
      if (stats) stats.evolutionTransitions++;
    }

    st.bands[key] = next;
    st.lastValues[key] = value;
  }
}
