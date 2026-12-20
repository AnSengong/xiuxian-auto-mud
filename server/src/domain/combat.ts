/**
 * 战斗结算 —— **纯函数层**：命中 / 伤害 / 防御。
 *
 * 本文件是整个战斗系统的**唯一权威口径**：
 *   hunt（撞上就打）与 fight（认准一头打）两个入口都必须经这里结算，
 *   不准任何一方另写一份循环 —— 那正是"两处实现迟早漂移"的来源。
 *
 * 三条纪律：
 *  1. **无 IO、无副作用**：不碰数据库、不发网络请求、不改调用方的对象
 *     （`simulateFight` 先复制一份再打）。因此可以完全脱开世界数据单测。
 *  2. **随机源可注入**（`opts.rng`）：固定种子即可复现整场战斗，
 *     伤害上下界因此能被断言，而不是靠"跑一遍看看"。
 *  3. **只结算，不叙述**：本文件产出的是一条条「谁打了谁、成没成、掉多少血」，
 *     文字由上层（actions/fight.ts）渲染。数值与文案分离，
 *     才能既测准数值、又随便改文案。
 *
 * 与 legacy 的口径关系（重要）：
 *   伤害浮动公式刻意**一字未改**，连两边的浮动区间不同都保留了 ——
 *   玩家 `floor(rng*4) - 1`、野物 `floor(rng*3) - 2`，下限分别是 1 与 0。
 *   这两个 profile 写在 `playerCombatant` / `beastCombatant` 里（数据，不是分支），
 *   所以「换一套数值」不需要改引擎代码。
 *
 * 关于 PRD §28 的 Speed：**本轮不实现**。
 *   先手判定/回合序只有在「多回合交互」（玩家逐回合点攻击/逃）下才有意义，
 *   而那需要把战斗态持久化到玩家身上 —— 产品决策已排除该形态（见 DECISIONS D-025）。
 *   单动作多步的形态下，"谁先手"是一个常量，写进引擎反而会误导读者。
 */
import { equippedEnhancementOf } from './enhancement-bonus.ts';
import { statusModsOf } from './status.ts';
import type { Player } from './types.ts';
import { atkOf } from './store.ts';
import { ITEMS } from './world-data.ts';
/* T-029：护具减伤的唯一口径。combat 只把它转出去，不自己算 —— 见 defenseOf */
import { wornArmorDef } from './data/armor.ts';
import { accessoryDefOf } from './data/accessories.ts';

/* ================= 口径常量 ================= */

/**
 * ★ **停机保证** —— 这不是战斗规则，是**循环出口**（2026-09-26 用户口径：「暂时回合数不限制」）。
 *
 * 一场架现在**没有回合上限**：打到分出结果为止 —— 打死对方 / 撑不住抽身走脱 /
 * 没走成被打死（三种结局各自的判据都在 `simulateFight` 的循环里）。
 * **"打满几回合就散"那一档不存在了**（旧口径 `MAX_ROUNDS = 6` 已删）。
 *
 * ## 为什么还必须留一个数
 *
 * `simulateFight` 是**纯函数**，也被"合成参战者"直接调用（单测里那种双方都打不动的局面）。
 * 没有这个天花板，那就是一个可能**永不返回**的 `while`；而它在服务端是被 HTTP 请求
 * **同步**调用的 —— 一个不返回的循环就是**整个进程挂死**，不是"某一场架打久一点"。
 *
 * 1000 远高于真实对局的上界：气血上限 ÷ 最小单次伤害（玩家 1）≈ 一两百回合，
 * 而且"伤重即撤"通常更早收场（见 `FLEE_RATIO`）⇒ 它**只在合成参战者下才可能被碰到**。
 * 真被碰到 ⇒ `FightLog.capped = true`（渲染层仍留着"缠了半晌"那一句，不当死代码删）。
 */
export const SAFETY_ROUND_CAP = 1000;

/**
 * **宗门考核的及格线**：台上**六个照面**内分不出胜负，长老就叫停（＝没过，可以重来）。
 *
 * ⚠️ 这是**试炼入口自己的规则**，不是全局限定 —— 野物遭遇是生死事，打到分出结果为止
 * （见 `SAFETY_ROUND_CAP`）；试炼是考核，得有一条明确的及格线。
 * 两者的差别只有 `actions/fight.runEncounter` 里那**一处传参**，判据不写在两个地方。
 *
 * ⚠️ 改这个数 = 改 `M7-CHAPTER1-SPEC` §4.3 那张试炼胜率表（它是按六个照面算出来的）
 * 与 §9 的三条不等式（`tools/m7-chapter1-sim.mts`）—— 那是**验收**，不是手感。
 */
export const TRIAL_ROUNDS = 6;

/** 基准命中率：双方都没有 acc/eva 修正时必然命中 */
export const BASE_HIT = 1;
/** 命中率下限 —— 再悬殊也不该变成"永远打不中" */
export const MIN_HIT = 0.05;
export const MAX_HIT = 1;

/** 气血低于上限的这个比例 = 伤重，出手发飘 */
export const WOUNDED_RATIO = 0.3;
/** 伤重时的命中修正（负值 = 会失手） */
export const WOUNDED_ACC = -0.15;

/**
 * ★ **伤重即撤**（2026-09-26 用户口径：「最多血量低的时候自动逃跑，随机损失修为或者物品」）。
 *
 * 玩家气血跌破上限这个比例**以下**时**主动抽身**，本场立即结束 —— 不是硬撑到底。
 *
 * ⚠️ 它**就是 `WOUNDED_RATIO`**（同一个数、不是巧合）：那一条说"伤重会让出手发飘"，
 * 这一条说"伤重就该走"—— 同一个生理事实的两种后果，**不该有两个阈值**
 * （本仓最忌讳的形状就是"两处各写一份口径，改一处忘另一处"）。
 *
 * ⚠️ **它是可选启用**（见 `FightOptions.fleeRatio`）：不给 = 不抽身。
 * 启用与否由**入口**决定 —— 野物遭遇启用，宗门的试炼**不启用**
 * （试炼是考核：站在石台上，抽身＝弃权；且 `M7-CHAPTER1-SPEC` §4 的胜率区间是按
 * **`TRIAL_ROUNDS` 个照面**算出来的，改它要重算那份验收）。理由见 `actions/fight.ts` 的 `runEncounter`。
 */
export const FLEE_RATIO = WOUNDED_RATIO;

/**
 * ★ **抽身的成功率**（2026-09-26 用户追加口径：「**还是要有概率被打死的呢**」）。
 *
 * 为什么必须有这个数：`FLEE_RATIO` 一旦无条件生效，"**被野物打死**"就几乎不可能发生了
 * （死亡要求"单次伤害 ≥ 当前气血"，而抽身线在上限三成 —— 常规气血下两者不能同时成立，
 * 见 D-140 §2 的登记）。加回失败率之后：**没跑掉就继续挨打**，血本来就在三成以下，
 * 再挨一两下就归零 —— 死亡风险因此回来了，而且**越硬的东西越危险**。
 *
 * ## 取 0.5 的理由（**实测，不是拍脑袋**）
 *
 * 血线以下**每回合**掷一次，失败就再挨一下；要死就得**连续失败到血归零**。实测
 * （`simulateFight` 每档 20000 次 · 见 D-140 §7）：
 *
 * | 场景 | 抽身 | **被打死** |
 * |---|---|---|
 * | 满血 85 / 攻伐 3 vs 独眼山狼 | — | 0%（6 回合最多挨 30 点，**够不到血线**） |
 * | 带伤 40/85 / 攻伐 3 vs 独眼山狼 | 91.0% | **0.00%** |
 * | 带伤 30/85 / 攻伐 3 vs 独眼山狼 | 96.9% | **2.21%** |
 * | 带伤 30/85 / 攻伐 3 vs 成精野猪 | 87.5% | **12.46%** |
 * | 带伤 40/85 / 攻伐 7（+粗铁剑）vs 成精野猪 | 89.1% | **10.87%** |
 * | 带伤 50/120 / 攻伐 9 vs 守山石猿 | 85.2% | **14.81%** |
 *
 * 读法：**满血进场根本够不到血线**（这条规则只在"带伤还去惹"时生效）；
 * 带伤惹弱兽约 0~2%、惹硬点子约 **11~15%** 被咬死 —— 越硬的东西越危险。
 *
 * ⚠️ 它是**产品旋钮**（全仓只有这一处）：调它就等于调"生死风险"。
 * 它也是唯一会让探针轨迹**多消耗随机数**的地方（血线以下每回合多掷一次）。
 */
export const FLEE_SUCCESS_RATE = 0.5;

/* ================= 契约 ================= */

/** 伤害浮动 profile —— 数据而非分支，换数值不必改引擎 */
export interface DamageProfile {
  /** 浮动上界参数：`floor(rng() * variance)` */
  variance: number;
  /** 浮动偏移（legacy 口径：玩家 -1、野物 -2） */
  bias: number;
  /** 单次伤害下限（玩家 1、野物 0 —— 野物可能扑空只擦破皮） */
  min: number;
}

export interface Combatant {
  id: string;
  name: string;
  hp: number;
  hpMax: number;
  atk: number;
  /** 防御：直接减免对方每一次的伤害。见下面 `defenseOf` 的说明 */
  def: number;
  /** 命中修正：0 = 不失手；负值 = 会失手 */
  acc: number;
  /** 闪避修正：正值 = 更难被打中 */
  eva: number;
  dmg: DamageProfile;
}

/** 一次交手（某一方出了一手） */
export interface Swing {
  round: number;
  /** 'a' = 攻击方（玩家），'b' = 防守方（野物）。与 `simulateFight(a, b)` 的形参对应 */
  side: 'a' | 'b';
  hit: boolean;
  dmg: number;
  /** 挨打方挨完这一下之后的气血（不会为负） */
  hpLeft: number;
}

export interface FightLog {
  swings: Swing[];
  /** 打完之后双方气血 */
  aHp: number;
  bHp: number;
  /** 'none' = 没有胜负（撑不住自己抽身；或撞上停机天花板 —— 真实对局到不了） */
  winner: 'a' | 'b' | 'none';
  rounds: number;
  /**
   * 是否撞上 `SAFETY_ROUND_CAP`。
   *
   * ⚠️ 2026-09-26 起它**不再是战斗规则**（回合数无上限）：真实对局（真野物 / 真玩家）到不了，
   * 只有合成参战者下"双方都打不动"才可能。渲染层仍留着那一句，不当死代码删。
   */
  capped: boolean;
  /**
   * ★ 2026-09-26：**是因为伤重而自己抽身**（`a.hp` 跌破 `FightOptions.fleeRatio`）。
   *
   * 与 `capped` 是**两种不同的结局**，必须分开（`capped` 已相应收窄为"不含逃跑的打满"）：
   *   · `capped` ⇒ 谁也奈何不了谁，退出去 —— 没有代价；
   *   · `fled`   ⇒ 撑不住了、扔下东西就跑 —— **有代价**（见 `actions/fight.applyFleeCost`）。
   */
  fled: boolean;
  /**
   * ★ 2026-09-26：**"没走成"的次数**（血线以下每回合掷一次，失败就继续挨打）。
   *
   * 它与 `fled` 可以同时为正（第一次没走脱、第二次走脱了）—— 那是叙事上最真实的形状。
   * 之所以要把次数带出来：渲染层据此说一句"没走成"，而**死亡**那条路也因此重新可达
   * （连续失败到血归零 ⇒ `winner = 'b'`）。
   */
  fleeMisses: number;
}

export interface FightOptions {
  /** C2-06：规则调用方启用的非致死战斗，玩家被击退时保留 1 点气血。 */
  nonlethal?: boolean;
  /**
   * 回合上限。**不给 ⇒ `SAFETY_ROUND_CAP`（＝实质上无上限，打到分出结果为止）**。
   *
   * 只有两类调用方会给它：① 定向单测（拿合成参战者逼出 `capped` 那一支）；
   * ② **试炼入口**（`TRIAL_ROUNDS`：考核的及格线，见 `actions/fight.runEncounter`）。
   */
  maxRounds?: number;
  rng?: () => number;
  /**
   * ★ 2026-09-26：**伤重即撤的阈值**（占 `a.hpMax` 的比例）。
   *
   * **不给 / ≤ 0 ⇒ 不抽身**（"永不抽身"这条老口径原样成立：会一直打到倒下）——
   * 启用与否只在**入口**那一处决定（`actions/fight.runEncounter`）。
   */
  fleeRatio?: number;
  /**
   * ★ T-176：**抽身成功率**（不给 ⇒ `FLEE_SUCCESS_RATE`）。只有入口按玩家状态改它
   * （守身三式第三式「退步」，见 `chapter1.martialFleeRateOf`）；引擎不读玩家。
   */
  fleeSuccess?: number;
}

/* ================= 纯函数结算 ================= */

/** 命中率。`acc` / `eva` 是双方各自的修正，最终夹在 [MIN_HIT, MAX_HIT] 内 */
export function hitChance(a: Combatant, d: Combatant): number {
  return Math.max(MIN_HIT, Math.min(MAX_HIT, BASE_HIT + a.acc - d.eva));
}

/**
 * 单次伤害 = atk + floor(rng*variance) + bias - def，再夹到该 profile 的下限。
 * `rng` 可注入 —— 这是「伤害落在上下界内」这条验收能被精确断言的原因。
 */
export function rollDamage(a: Combatant, d: Combatant, rng: () => number = Math.random): number {
  const raw = a.atk + Math.floor(rng() * a.dmg.variance) + a.dmg.bias - d.def;
  return Math.max(a.dmg.min, raw);
}

/** 出一手：先判命中，中了才结算伤害。气血夹在 0 —— 不产生负血这种中间态 */
function strike(
  atk: Combatant,
  def: Combatant,
  side: 'a' | 'b',
  round: number,
  rng: () => number,
  out: Swing[],
  hpFloor = 0
): void {
  if (rng() > hitChance(atk, def)) {
    out.push({ round, side, hit: false, dmg: 0, hpLeft: def.hp });
    return;
  }
  const rolled = rollDamage(atk, def, rng);
  const dmg = hpFloor > 0 ? Math.min(rolled, Math.max(0, def.hp - hpFloor)) : rolled;
  def.hp = Math.max(0, def.hp - dmg);
  out.push({ round, side, hit: true, dmg, hpLeft: def.hp });
}

/**
 * 打一场。**不改调用方传进来的对象** —— 先复制再打，因此同一组 Combatant
 * 可以被反复模拟而不互相污染（定向测试依赖这一点）。
 *
 * 回合结构：a 先手 -> b 若还活着则反击。a 先手是**常量口径**，
 * 不是随机量（理由见文件头关于 Speed 的说明）。
 */
export function simulateFight(a0: Combatant, b0: Combatant, opts: FightOptions = {}): FightLog {
  /* ★ 2026-09-26：缺省**不再是 6** —— 没给就是"打到分出结果为止"（见 `SAFETY_ROUND_CAP`） */
  const maxRounds = opts.maxRounds ?? SAFETY_ROUND_CAP;
  const rng = opts.rng ?? Math.random;
  /*
   * ★ 伤重即撤的**血线**（未启用 ⇒ `-Infinity`：`a.hp < -Infinity` 恒假 ⇒ 老行为逐字节保留）。
   * 取 `a0.hpMax`（不是 `a.hpMax`）—— 循环里 `a` 是副本，两者此刻相同，但用入参更醒目：
   * 这条线是**按上限算的比例**，不随掉血漂移。
   */
  const fleeLine = typeof opts.fleeRatio === 'number' && opts.fleeRatio > 0
    ? a0.hpMax * opts.fleeRatio
    : -Infinity;

  const a: Combatant = { ...a0 };
  const b: Combatant = { ...b0 };
  const swings: Swing[] = [];
  let rounds = 0;
  let winner: 'a' | 'b' | 'none' = 'none';
  let fled = false;
  let fleeMisses = 0;

  while (a.hp > 0 && b.hp > 0 && rounds < maxRounds) {
    rounds++;
    strike(a, b, 'a', rounds, rng, swings);
    if (b.hp <= 0) { winner = 'a'; break; }
    strike(b, a, 'b', rounds, rng, swings, opts.nonlethal ? 1 : 0);
    if (a.hp <= (opts.nonlethal ? 1 : 0)) { winner = 'b'; break; }
    /*
     * ★ 2026-09-26：**挨完这一下之后判**"还撑不撑得住"——顺序有讲究：
     *   · 排在 `a.hp <= 0` 之后 ⇒ **被打死就是被打死**，不会把"倒下"改写成"逃走"；
     *   · 排在**本回合结束处** ⇒ 逃跑那一刻起**不再挨打**（这是这条规则唯一的手感收益：
     *     打不过的人不必把剩下几回合的血全挨完）。
     * 判据是**严格小于**（与 `isWounded` 同一个不等式口径）：恰好等于血线仍算撑得住。
     *
     * ★ 血线以下**每回合掷一次成功率**（`FLEE_SUCCESS_RATE`）：
     *   · 成功 ⇒ `fled`，当场结束（**有代价**，见 `actions/fight.applyFleeCost`）；
     *   · 失败 ⇒ `fleeMisses++`，**继续缠斗** —— 于是"没跑掉"就还会挨打，
     *     血本来就在三成以下，连续几下就归零 ⇒ **死亡风险重新可达**
     *     （这正是用户 2026-09-26 追加的「还是要有概率被打死的呢」）。
     * ⚠️ 这一掷是**本规则唯一新增的随机数消耗**（探针轨迹会因此位移，已按两树对照归因重录）。
     */
    if (a.hp < fleeLine) {
      if (rng() < (opts.fleeSuccess ?? FLEE_SUCCESS_RATE)) { fled = true; break; }
      fleeMisses++;
    }
  }

  return {
    swings, aHp: a.hp, bHp: b.hp, winner, rounds,
    /* `capped` 收窄成"**不含**逃跑的打满"：两者是不同结局、代价也不同（见 `FightLog.fled`） */
    capped: winner === 'none' && !fled,
    fled,
    fleeMisses
  };
}

/* ================= 从世界数据构造参战者 ================= */

/** 野物的结构下限 —— 只要求这三个字段，`BEASTS` 原样满足，无需改 world-data */
export interface BeastLike {
  name: string;
  hp: number;
  atk: number;
}

/** 玩家气血低于上限这个比例时算伤重 */
export function isWounded(p: Player): boolean {
  return p.hpMax > 0 && p.hp < p.hpMax * WOUNDED_RATIO;
}

/**
 * 玩家的防御值 = 已佩护具与饰品的减伤之和（T-029 / C2-16）。
 *
 * 这条从 T-018 起恒返回 0，当时的理由是「`ItemDef` 里根本没有 `def` 字段，
 * 凭空调一个系数会让防御变成没人认领的口径」—— 那个理由现在不成立了：
 * T-024 预置了 `ItemDef.def`，T-029 补上了护具数值与口径（`data/armor.ts`）。
 *
 * 判据与 `store.atkOf` 完全对称：只读已佩护具与饰品槽，不读背包。
 * 绝不累加背包里的装备 —— T-016 那个 P0（背 3 把剑 = atk+12）不许以第二种形态复活。
 *
 * 引擎这一侧本来就完备（`rollDamage` 里的 `- d.def` 有合成参战者的定向测试），
 * 所以本次只改这一个函数，战斗循环一行没动。
 */
export function defenseOf(p: Player): number {
  const base = wornArmorDef(p, p.equip?.armor ? ITEMS[p.equip.armor] : undefined) + equippedEnhancementOf(p, 'armor') + accessoryDefOf(p.equip?.accessory);
  return Math.max(0, base + (statusModsOf(p).defFlat ?? 0));
}

/**
 * 玩家 -> 参战者。
 * `atk` 走 `store.atkOf`（**唯一攻击力口径**，已含 T-016 的"只算已装备槽"修正）——
 * 战斗层绝不自己累加背包，否则 T-016 那个 P0 会以第二种形态复活。
 */
export function playerCombatant(p: Player): Combatant {
  return {
    id: p.id,
    name: p.name,
    hp: p.hp,
    hpMax: p.hpMax,
    atk: atkOf(p),
    def: defenseOf(p),
    /* 伤重的修正**只在开打时取一次**，不随回合重新计算 ——
       免得"打到一半突然变飘"这种看不见的规则活在循环里。 */
    acc: isWounded(p) ? WOUNDED_ACC : 0,
    eva: 0,
    /* legacy 口径：玩家浮动 0~3 再 -1，下限 1（必见血） */
    dmg: { variance: 4, bias: -1, min: 1 }
  };
}

/**
 * 野物 -> 参战者。
 * `acc = 0` 表示**野物从不失手** —— 这是刻意保留的 legacy 手感：
 * 野物反击必定落到玩家身上，否则战斗会退化成拼运气。
 */
export function beastCombatant(b: BeastLike): Combatant {
  return {
    id: 'beast:' + b.name,
    name: b.name,
    hp: b.hp,
    hpMax: b.hp,
    atk: b.atk,
    def: 0,
    acc: 0,
    eva: 0,
    /* legacy 口径：野物浮动 0~2 再 -2，下限 0（可能只是擦破皮） */
    dmg: { variance: 3, bias: -2, min: 0 }
  };
}

/* ================= 威胁评估（服务端算，前端只渲染） ================= */

export type Threat = '可欺' | '相当' | '凶险';

/** 期望伤害：`floor(rng*variance)` 的期望是 `(variance-1)/2` */
function expectedDamage(c: Combatant, target: Combatant): number {
  const e = c.atk + (c.dmg.variance - 1) / 2 + c.dmg.bias - target.def;
  return Math.max(c.dmg.min, e);
}

/** 打死它的概率低于这个数 ⇒ 这一档就是「凶险」（**打不死**与**会被打死**同样是劝阻） */
export const THREAT_KILL_HOPELESS = 0.2;
/** 打死它的概率高过这个数 ⇒ 「可欺」（碾压） */
export const THREAT_KILL_SURE = 0.9;

/** 单次伤害的**上限**（浮动拉满那一下）—— 只用它判"会不会被一击打死" */
function maxDamage(c: Combatant, target: Combatant): number {
  return Math.max(c.dmg.min, c.atk + (c.dmg.variance - 1) + c.dmg.bias - target.def);
}

/**
 * ★ **在给定手数内打死对方的概率** —— `threatOf` 判"打不打得死"的唯一依据。
 *
 * ## 为什么必须是概率，而不是"气血 / 期望伤害"的比值（2026-09-26 真人试玩实测）
 *
 * 手数是**硬约束**，而"打死对方要几手"是**离散发散**的 —— 期望值给不出答案。
 * 实测（20000 次/档，独眼山狼 hp 34 / atk 6，手数取当时的 6）：
 *
 * | 玩家 atk | 期望回合数 | 6 手内胜率 |
 * |---|---|---|
 * | 3（凡人空手） | 9.71 | **0.00%** |
 * | 4 | 7.56 | 0.63% |
 * | 5 | 6.18 | 42.13% |
 * | 6 | 5.23 | 98.08% |
 *
 * 期望 6.18 与 7.56 在比值口径下几乎一样，真实胜率却差 **60 倍** —— 纯比值分不出来。
 *
 * ## 手数从哪来（★ 2026-09-26 改口径后）
 *
 * 以前是 `MAX_ROUNDS`（6，**已删**）。现在战斗没有回合上限 ⇒ "我最多有几手"由
 * **血线**决定：气血掉到 `hpMax × FLEE_RATIO` 之前还能挨几手，那就是我的预算
 * （由 `threatOf` 的 ③ 传进来）。
 *
 * ## 分布从哪来（与 `rollDamage` 逐字同源）
 *
 * 命中 ⇒ `max(min, atk + floor(rng*variance) + bias - def)`，在 `variance` 个取值上均匀；
 * 落空（概率 `1 - hitChance`）⇒ 0 伤害。逐回合对"累计伤害"做卷积，
 * 累计到对方气血即是击杀（吸收态，之后怎么打都不再变）。
 * 开销 O(手数 × 气血)：一两百手 × 几十点血 ⇒ 每次几千次浮点运算，可忽略。
 *
 * ⚠️ 它**只看"我能不能打死它"**；"它会不会打死我"由 `threatOf` 的另一条判据管
 * （两者是不同的坏消息，不该合成一个数）。
 */
function killChanceWithin(a: Combatant, d: Combatant, rounds: number): number {
  const hitP = hitChance(a, d);
  const dice: number[] = [];
  for (let i = 0; i < a.dmg.variance; i++) {
    dice.push(Math.max(a.dmg.min, a.atk + i + a.dmg.bias - d.def));
  }
  const need = Math.max(1, d.hp);
  let cur: number[] = new Array<number>(need + 1).fill(0);
  cur[0] = 1;
  for (let r = 0; r < rounds; r++) {
    const next: number[] = new Array<number>(need + 1).fill(0);
    for (let acc = 0; acc <= need; acc++) {
      const q = cur[acc]!;
      if (q === 0) continue;
      next[acc]! += q * (1 - hitP);
      const share = (q * hitP) / dice.length;
      for (const v of dice) next[Math.min(need, acc + v)]! += share;
    }
    cur = next;
  }
  return cur[need]!;
}

/**
 * 「这东西我打得过吗」—— 由**服务端**给出结论，前端只负责显示。
 *
 * 为什么要服务端算：铁律 6（前端不做任何数值计算）。
 * 若把野物的 hp/atk 原样下发让前端自己比大小，等于把一条规则搬到 UI 里，
 * 加一个属性就要改两处 —— 与 RB-09（可用物品由服务端下发）同一个教训。
 *
 * ## 口径（四条，按顺序短路）
 *
 * 1. **伤重 / 残血 ⇒ 凶险**：这是劝阻，不是数值比较（既有口径，未动）。
 * 2. **可能被一击打死 ⇒ 凶险**（`maxDamage(foe, me) >= 我的气血`）：血线以上直接被抹掉
 *    —— 连抽身那一掷都轮不到。
 * 3. **赶不到"赢"就先被逼抽身 ⇒ 凶险**（`killChanceWithin` 的手数取
 *    **气血掉到血线之前还能挨几手**，`< THREAT_KILL_HOPELESS`）：抽身要**付代价**、
 *    掷不中还可能被打死 —— 与"打不死"同样是劝阻。
 * 4. 否则按**血线之前打死它的概率**分档：`≥ THREAT_KILL_SURE` ⇒ 可欺，其余 ⇒ 相当。
 *
 * ## 为什么不再是"6 回合内打不死"（2026-09-26 改口径）
 *
 * 回合上限已取消（见 `SAFETY_ROUND_CAP`）⇒ 旧判据失去依据：凡人空手打独眼山狼
 * 从前是"6 手内 0% ⇒ 永远缠半晌"，改成打到分出结果后**那一架是能赢的**（只是慢）。
 * 真正决定"该不该打"的变成了**血线给的预算够不够** —— 赶不到就先得抽身。
 *
 * ## 与实测的对照（`simulateFight` 每档 20000 次 · 满血 85 / 无装备 / 野物口径）
 *
 * | 场景 | 这一档 | 实测：胜 / 抽身 / 死 |
 * |---|---|---|
 * | 凡人空手 atk 3 vs 独眼山狼（34 血） | 可欺 | **99.4%** / 0.6% / 0.0% |
 * | 凡人空手 atk 3 vs 成精的野猪（58 血） | 凶险 | 0.0% / **88.1%** / **11.9%** |
 * | 攻伐 7 vs 成精的野猪 | 凶险 | 87.5% / 12.5% / 0.0% |
 * | 攻伐 7 vs 云雾山魈（46 血） | 相当 | 99.6% / 0.4% / 0.0% |
 *
 * ⚠️ **边界那一档偏保守**（第 3 行：实测胜 87.5% 仍判「凶险」）：血线附近的胜负由两条
 * **离散**伤害的累积赛跑决定，而本函数为了"不掷随机数、同一个地方永远同一个答案"，
 * 用的是**期望手数**（均值）⇒ 临界点上会低估玩家。宁可劝退、不可误导 ——
 * 这个方向与 T-107 那条 P0（**打不死却标「可欺」**）正好相反。
 *
 * ⚠️ 四条判据都只读"这一场的双方数值 + 当前气血"，**不掷随机数** ——
 * 于是"同一个人站在同一个地方看到的档位"永远一致（前端只渲染，不现算）。
 * ⚠️ 它按**野物遭遇**的口径算（打不过会抽身）。试炼不抽身、且另有及格线
 * （`TRIAL_ROUNDS`）—— 但石傀 `locs: []`，永远不会出现在野物清单里（见 `beastsAt`），
 * 所以今天这个函数**只被野物用到**。
 */
export function threatOf(p: Player, b: BeastLike): Threat {
  const me = playerCombatant(p);
  const foe = beastCombatant(b);

  /* ① 伤重 / 残血：先说伤（顺带覆盖"此刻已在血线以下"） */
  if (isWounded(p) || p.hp < 12) return '凶险';

  /* ② 会被一击抹掉 —— 同样是"别去"，排在"打得过"之前 */
  if (maxDamage(foe, me) >= me.hp) return '凶险';

  /*
   * ③ ★ **回合数无上限之后，我的"手数"就是血线给的**：
   *   从当前气血掉到 `hpMax × FLEE_RATIO` 大约能挨几回合 ⇒ 那就是我打死它的预算。
   *   （期望值只用来定预算，判"打不打得死"仍走 `killChanceWithin` 的分布 —— 见它的说明。）
   */
  const line = me.hpMax * FLEE_RATIO;
  const budget = Math.floor((me.hp - line) / Math.max(0.5, expectedDamage(foe, me)));
  if (budget < 1) return '凶险';

  const kill = killChanceWithin(me, foe, budget);
  if (kill < THREAT_KILL_HOPELESS) return '凶险';

  return kill >= THREAT_KILL_SURE ? '可欺' : '相当';
}
