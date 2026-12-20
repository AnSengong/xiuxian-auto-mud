import { parsePlayerDemographics, playerDemographicsFromSeed } from './data/player-demographics.ts';
import {isWorldNpcFacade} from './npc-world-facades.ts';
import { playerStageName } from './cultivation/player-stage.ts';
/**
 * 状态原语层 —— 唯一的权威状态操作入口。
 *
 * 迁移自 legacy/src/core/store.js，两处改造：
 *  1. 去掉所有持久化（localStorage）与全局命名空间 —— 落库交给 Repository。
 *  2. 玩家只存 root/body/origin 的 **key**，属性用查表派生，避免整对象塞进数据库。
 *
 * 铁律：只有 Action Gateway 允许调用这里的写操作；UI 绝不直接改状态。
 */
import { equippedEnhancementOf } from './enhancement-bonus.ts';
import { statusModsOf } from './status.ts';
import type { Player, WorldState, ItemStack, PlayerFlags } from './types.ts';
import { EQUIP_SLOTS } from './types.ts';
import {
  REALMS, REALM_COST, SHICHEN, ROOTS, BODIES, ORIGINS,
  ITEMS, NPCS, LOCATIONS, rootDef, bodyDef, originDef
} from './world-data.ts';
/* M4（T-024）：世界变量的初值来自数据文件，规则不在这里（规则归 T-025） */
import { initialVars } from './data/world-vars.ts';
/* ★ T-165：入世小传 / 外貌 / 口头禅（纯展示）。生成函数注入本文件的 `pick` ——
   数据文件不反向 import，环在结构上不存在。 */
import { rollBirthFlavor } from './data/birth-flavor.ts';
/* ★ UX-NAME-POOL-01：玩家姓名池（按性别分名；随机 NPC 仍用 world-data 的旧池） */
import { PLAYER_SURNAMES, givenPoolOf, type PlayerGender } from './data/player-names.ts';
/* ★ ROLL-EXPANSION-01：灵根 / 体质 / 出身按权重抽（每项仍只用一个随机数） */
import { ROOT_WEIGHTS, BODY_WEIGHTS, ORIGIN_WEIGHTS, pickWeightedAt } from './data/roll-weights.ts';
/* ★ T-166：命格（隐藏属性 · 影子模式）—— 生成在数据文件里（随机源默认 `Math.random`），
   本文件只调用；**不接任何规则**。 */
import { rollFate } from './data/fate.ts';
import { BREAKTHROUGH } from './data/breakthrough.ts';
import { learnedArtBenefits } from './data/gongfa.ts';
import { captureFoundation, foundationOf, mpNameOf } from './data/foundation.ts';
/* ★ PERF-P1：时间的三个标量（hour / tick / day）是 `world_meta` 里的独立键，
   在**真正改它们的那一行**记账 —— 增量落库据此只写变了的键（不再每次重写全部 meta）。 */
import { markMetaChanged } from './persistence-change.ts';
import { deferredChapter2CastId, configuredSectPeer } from './data/sects.ts';
import { TIER2_CAP, tier2Count } from './npc-tier-promotion.ts';
import { markNpcChanged } from './persistence-change.ts';
import { adoptNpcRealmBaselines } from './npc-realm-baseline.ts';

/**
 * 从列表里**等概率**取一个 —— `r` 是调用方**先掷好**的随机值（`[0,1)`）。
 *
 * 为什么要有这个「纯」版本（T-032）：世界演化那条链上的掷骰顺序与玩家上下文必须无关
 * （D-033 决策二）。只要有一处让"掷不掷骰"取决于 `player` 在不在、站在哪，
 * 同一份存档就会走出两条世界轨迹。所以凡是**需要在判空之前**先掷掉的抽样，
 * 都要用这个版本 —— 把随机值当参数传进来，指针到自己头上（`Math.random` 只在
 * `pick` 里调用一次），"抽样函数自己调 random" 这条坑就在结构上写不出来了。
 *
 * 与 `npc-action.ts` 的 `pickByWeight(list, r)` 是同一条纪律（那把是按权重，这把是等概率）。
 */
export function pickAt<T>(arr: readonly T[], r: number): T {
  return arr[Math.floor(r * arr.length)]!;
}

export function pick<T>(arr: readonly T[]): T {
  return pickAt(arr, Math.random());
}

/* ================= 确定性随机（M5-B / T-044） ================= */

/**
 * 世界的**默认种子**。
 *
 * ⚠️ 为什么必须是一个**常量**而不是 `Math.random()`：
 * `tools/parity-check.ts` 把整轮随机行动串起来取哈希，而它在 `withSeed` 里调 `newWorld()`。
 * 若 `newWorld()` 自己消耗一个随机数，**整条随机序列会整体后移**，
 * 于是"本次改动行为零变化"立刻失效（parity 会 DIFF，而且那是**真的**变了）。
 * ⇒ 缺省种子写死；**只有 `bootstrap()` 造新世界时**才由 game 层传一个真随机种子进来。
 */
export const DEFAULT_WORLD_SEED = 1;

/** 取世界种子（旧档没有这个字段时回落到默认值，不抛） */
export function worldSeedOf(w: WorldState): number {
  return typeof w.seed === 'number' && Number.isFinite(w.seed) ? w.seed : DEFAULT_WORLD_SEED;
}

/**
 * 确定性哈希（FNV-1a 32 位）—— **纯函数**：同输入必同输出，不碰 `Math.random`。
 *
 * 用途：把 `(worldSeed, ...parts)` 压成一个种子，供 `pickSeeded` 派生 NPC 身份 / 性格。
 * 这是「随机 NPC 重启后还是同一个人」的地基（§5.6 / D-049）。
 *
 * 为什么不能靠 `Math.random`：那样每次重启都会重造一个人的身份与性格，
 * 而玩家可能已经跟他建立过关系。
 *
 * ⚠️ **权威边界**：由 seed 现算只对 **transient（随机路人）** 是权威。
 * 一旦该 NPC 被 promote 成持久 NPC，权威就交给 DB 快照（`npcdef:<id>`，架构 §5.6）——
 * 此后**不得**再用本函数重新生成他的人格。否则改一次 trait 词表 / 调一次权重，
 * 重启后所有"被记住的路人"会集体换性格，而玩家与他们的关系、记忆还在。
 * 快照与升级由 T-049 落地。
 */
export function hashSeed(worldSeed: number, ...parts: Array<string | number>): number {
  let h = 0x811c9dc5;                       /* FNV-1a 32 位偏移基数 */
  const feed = (s: string): void => {
    for (let i = 0; i < s.length; i++) {
      h = (h ^ s.charCodeAt(i)) >>> 0;
      /* ×16777619 —— 用 `Math.imul` 而不是 `h * 16777619`：
         后者会超出 32 位精度、丢掉低位（这是真踩过的坑：算出来的哈希呈阶梯状）。 */
      h = Math.imul(h, 16777619) >>> 0;
    }
  };
  feed(String(worldSeed | 0));
  for (const p of parts) {
    feed('\u0000');                         /* 分隔符：防 ('a','bc') 与 ('ab','c') 撞同一个种子 */
    feed(String(p));
  }

  /*
   * ★ 收尾混合（murmur3 的 fmix32）。**这一步不是装饰，是修过 bug 的**：
   *
   * 裸 FNV-1a 对"只差最后一个字符"的输入，**高位几乎不动** ——
   * 实测 `hashSeed(123,'k0')` 与 `hashSeed(123,'k1')` 恰好相差 16777619（就是那个质数），
   * 于是 20 个连续 salt 的哈希挤在同一个窄带里，映射到 5 档时**只覆盖到 2 档**。
   * （当时的实现还额外 `>>> 8` 取高位，把变化最大的低 8 位直接扔了 —— 错上加错。）
   *
   * 而 `pickSeeded` 恰恰高度依赖"**不同 salt 要散开**"（同一个 NPC 的多个 trait 全靠它）。
   * 加上这段雪崩后，相邻输入的输出才真正互相独立。
   */
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  return h >>> 0;
}

/**
 * 按种子从列表里取一个 —— **纯函数，不碰 `Math.random`**（与 `pickAt` 同一条纪律）。
 *
 * `salt` 用于在**同一个 NPC** 上派生出多个互相独立的取值
 * （姓名 / 职业 / 第 1 个 trait / 第 2 个 trait 各用各的 salt）。
 */
export function pickSeeded<T>(list: readonly T[], seed: number, salt: string | number): T {
  if (!list.length) throw new Error('pickSeeded: 空列表');
  /* `hashSeed` 已做雪崩混合，**整个 32 位**都是均匀的 —— 不需要再挑高位或低位
     （曾经 `>>> 8` 取"高位"，结果把变化最大的低 8 位扔掉、分布塌成两三档）。 */
  const r = (hashSeed(seed, salt) >>> 0) / 0x100000000;
  return pickAt(list, r);
}

/**
 * `pickSeeded` 的「**不重复**取 n 个」版本（traits 这类"要 2~3 个且互不相同"的场合）。
 * 递增 salt 重试，并设上界防死循环；仍是纯函数。
 */
export function pickSeededUnique<T>(list: readonly T[], seed: number, n: number, saltPrefix: string): T[] {
  const out: T[] = [];
  if (!list.length || n <= 0) return out;
  const want = Math.min(n, list.length);
  let salt = 0;
  let guard = 0;
  while (out.length < want && guard++ < want * 16) {
    const cand = pickSeeded(list, seed, saltPrefix + ':' + salt);
    salt++;
    if (!out.includes(cand)) out.push(cand);
  }
  return out;
}

/* ================= 建号 ================= */

/** 固定 NPC 的全名：玩家掷到同名会被当成那个人，掷命时避开 */
const NPC_FULL_NAMES = new Set(Object.values(NPCS).map((n) => n.name));

/** 按性别取名（姓 + 本性别名或中性名）；撞到固定 NPC 全名就重抽，最多 8 次 */
function randomName(gender: PlayerGender): string {
  const given = givenPoolOf(gender);
  let name = pick(PLAYER_SURNAMES) + pick(given);
  for (let i = 0; i < 8 && NPC_FULL_NAMES.has(name); i++) name = pick(PLAYER_SURNAMES) + pick(given);
  return name;
}

/**
 * 生成一个角色。
 * 属性派生规则（与 legacy 一致，勿随意改，会破坏数值手感）：
 *   hpMax = (60 + body.hp) * root.hp
 *   mpMax = (30 + body.mp) * root.mp
 *   atk   = 3 + (剑骨 ? 2 : 0)
 */
/** 缺失/损坏的旧档按 ID 稳定补齐；不消费随机数、不补小传/命格。 */
export function ensurePlayerDemographics(p: Player): boolean {
  if (parsePlayerDemographics(p.flags.demographics)) return false;
  p.flags.demographics = playerDemographicsFromSeed(hashSeed(DEFAULT_WORLD_SEED, 'player-demographics-legacy', p.id));
  return true;
}

export function rollCharacter(id: string, token: string): Player {
  const root = pickWeightedAt(ROOTS, ROOT_WEIGHTS, Math.random());
  const body = pickWeightedAt(BODIES, BODY_WEIGHTS, Math.random());
  const origin = pickWeightedAt(ORIGINS, ORIGIN_WEIGHTS, Math.random());

  const hpMax = Math.round((60 + body.hp) * root.hp);
  const mpMax = Math.round((30 + body.mp) * root.mp);

  const items: ItemStack[] = [];
  for (const spec of origin.items) {
    const parts = spec.split('@');
    items.push({ name: parts[0]!, n: parseInt(parts[1] ?? '1', 10) });
  }

  /* ★ T-165 / T-166：入世三件套（纯展示）+ 命格（影子模式）——
     与名字 / 灵根 / 体质 / 出身**同一次掷命**生成 */
  const flags: PlayerFlags = {
    met: {}, talked: {},
    birth: rollBirthFlavor(origin.key, pick),
    fate: rollFate()
  };
  /* ★ UX-NAME-POOL-01：名字要按性别取，所以先定性别、再取名。性别 / 年龄由已掷出的资料哈希派生（不含名字），
     **不额外消费随机数** —— 掷命的随机调用次数与原来一致（姓 + 名各一次），按固定种子写的测试与回放不受影响。
     已建角色的资料存档在案，不受影响。 */
  flags.demographics = playerDemographicsFromSeed(hashSeed(DEFAULT_WORLD_SEED, 'player-demographics-v2', id, root.key, body.key, origin.key, flags.birth!.bio, flags.birth!.appearance, flags.birth!.catchphrase));
  const name = randomName(flags.demographics.gender);

  return {
    id, token,
    name,
    root: root.key,
    body: body.key,
    origin: origin.key,
    realm: 0,
    cult: 0,
    cultNeed: REALM_COST[0]!,
    hp: hpMax, hpMax,
    mp: mpMax, mpMax,
    atk: 3 + (body.key === 'sword_bone' ? 2 : 0),
    stones: origin.stone,
    items,
    flags,
    /* PRD §M1 验收要求「出生酒肆」；§31「第一分钟体验」也从悦来酒肆开始 */
    loc: 'jiushi',
    online: true,
    /* 「我去过哪」是玩家私有状态（组 A 修正：之前误读全局 WORLD.visited） */
    visited: { jiushi: 1 },
    /* M3 字段（T-014 预置）：尚未得功法、装备槽全空、主线未开始。
       建号时一次给齐默认值，避免 T-015 / T-016 / T-019 各自在读取处兜底 undefined。 */
    arts: [],
    equip: { weapon: null, armor: null, accessory: null, treasure: null },
    quests: {}
  };
}

/* ================= 世界 ================= */

/**
 * 造一个新世界。
 *
 * ⚠️ **`seed` 的缺省值是常量，不是 `Math.random()`** —— 理由见 `DEFAULT_WORLD_SEED`。
 * `bootstrap()` 造新世界时会显式传一个真随机种子（那一步在 parity 路径之外）；
 * 而测试与 parity 探针调 `newWorld()` 时拿到的是**确定**的种子，
 * 于是"行为零变化"仍然可字节级验证。
 */
export function newWorld(seed: number = DEFAULT_WORLD_SEED): WorldState {
  const npc: WorldState['npc'] = {};
  /*
   * ★ 这里遍历的是**静态固定卡司**（作者手写的那十个），不是"按 id 解析某个 NPC"——
   * 所以它直连数据，而不走 `npc-registry`：注册表要用本模块的 `hashSeed` / `pickSeeded`，
   * 反向 import 会成环。判据很清楚：**按 id 解析**归注册表，**浇初始骨架**归这里。
   */
  // Preserve established static slots; admit configured additions up to the same global cap.
  let newTier2Slots = TIER2_CAP;
  for (const [id, def] of Object.entries(NPCS)) {
    if(isWorldNpcFacade(id))continue;
    if (def.tier === 2) {
      if (newTier2Slots === 0) continue;
      newTier2Slots--;
    }
    const st: WorldState['npc'][string] = { loc: def.loc, mood: 50, last: -1, moved: 0 };
    /* 核心因果 NPC 的耐心从静态定义初始化，运行时只改世界状态里的副本 */
    if (def.causal) st.patience = def.causal.patience;
    npc[id] = st;
  }
  /* PRD §31「第一分钟体验」：开场的青衣人坐在酒肆角落。
     世界跑满 3 个时辰后他会自行离开回破庙（见 world-tick 的因果线）。
     他坐在哪儿是**世界状态**，对所有玩家一致 —— 不是给谁单独演的。 */
  if (npc['limubai']) npc['limubai'].loc = 'jiushi';
  const world: WorldState = {
    /*
     * M5-B（T-044）：世界种子。随机 NPC 的身份 / 性格由它确定性派生。
     *
     * ⚠️ `tools/parity-check.ts` 的 `snapshot()` **不含这个字段**
     * （它只喂 tick / day / hour / npc / rumors / seeded），
     * 所以加它**不会**漂移 parity 哈希 —— 这一点是逐行读过探针源码确认的，不是推测。
     */
    seed,
    tick: 0,
    day: 1,
    hour: 5,          /* SHICHEN[5] = 巳时（此前注释错写成「午时」，见组 B5） */
    npc,
    rumors: [],
    seeded: false,
    /*
     * M4（T-024）：5 个世界变量，取自 `data/world-vars.ts` 的初值。
     *
     * 刻意**不**给每个 NPC 预置 `relation` / `memory`：那两个字段是"学到了才有"的
     * （语义上 undefined 才对），而且一旦预置，世界快照的字节就变了，
     * `tools/parity-check.ts` 的哈希会无谓漂移 —— 那会让「本次重构行为零变化」
     * 这句话从"可字节级验证"退化成"我说了算"。见 types.ts 的 NpcState。
     */
    vars: initialVars()
  };
  adoptNpcRealmBaselines(world, NPCS, new Set(), false);
  return world;
}

/** Admit only missing ordinary authors after old rows and persistent identities have recovered.
 * Cast/peer backfill keeps its existing Runtime ordering; world-profile facades never cause births.
 * Existing people (including departed and historical over-cap saves) are never changed here. */
export function syncMissingStaticNpcs(world: WorldState): string[] {
  const added: string[] = [];
  let remaining = Math.max(0, TIER2_CAP - tier2Count(world));
  for (const [id, def] of Object.entries(NPCS)) {
    if (world.npc[id] || isWorldNpcFacade(id) || deferredChapter2CastId(id) || configuredSectPeer(id)) continue;
    if (def.tier === 2 && remaining === 0) continue;
    if (def.tier === 2) remaining--;
    const st: WorldState['npc'][string] = { loc:def.loc, mood:50, last:-1, moved:0 };
    if (def.causal) st.patience = def.causal.patience;
    world.npc[id] = st; markNpcChanged(world,id); added.push(id);
  }
  return added;
}

/* ================= 时间 ================= */

export function timeLabel(w: WorldState): string {
  return '第 ' + w.day + ' 日 · ' + SHICHEN[w.hour] + '时';
}

/**
 * 推进世界时间。
 * `onTick` 用于**每个 tick 都要做**的事（周期判定），传进来避免调用方自己写循环 ——
 * 之前 actions.ts 里手抄了一份同样的循环，两份实现迟早会漂移。
 */
export function advanceTime(
  w: WorldState,
  n = 1,
  onTick?: (w: WorldState) => void
): void {
  for (let i = 0; i < n; i++) {
    w.hour++;
    w.tick++;
    if (w.hour >= 12) { w.hour = 0; w.day++; }
    /* ★ PERF-P1：三个标量都脏了（`tick` 每次都变；`day` 只在跨日那一刻变，
       但"多记一次"的代价只是多写一行、而"少记"的代价是重启后世界时间错位 ⇒ 宁可多记） */
    markMetaChanged(w, 'hour');
    markMetaChanged(w, 'tick');
    markMetaChanged(w, 'day');
    if (onTick) onTick(w);
  }
}

/* ================= 派生属性 ================= */

export function realmName(p: Player): string {
  return p.cultivation ? playerStageName(p) : REALMS[p.realm] ?? '凡人';
}

export function cultPercent(p: Player): number {
  return Math.max(0, Math.min(100, Math.round((p.cult / p.cultNeed) * 100)));
}

export function rootOf(p: Player) {
  return rootDef(p.root);
}

export function atkOf(p: Player): number {
  let a = p.atk + learnedArtBenefits(p).atk;
  /* P0 修正（T-016）：只算**已装备槽**，不再累加背包里所有物品。
     之前是「背包里有几把剑就加几把的 atk」—— 背 3 把粗铁剑 = atk +12，
     而背包里同时躺着 3 把剑本身就很荒诞（没有装备槽的概念，也就没有「持有」与「在用」之分）。
     现在的判据只有一个：`p.equip[slot]` 指向谁。 */
  const equip = p.equip;
  if (!equip) return a;                       /* 存量对象兜底：没有 equip 字段就当未装备 */
  for (const slot of EQUIP_SLOTS) {
    const nm = equip[slot];
    if (!nm) continue;
    const def = ITEMS[nm];
    if (def?.atk) a += def.atk;
    if (slot === 'weapon') a += equippedEnhancementOf(p, slot);
  }
  const atkPct = statusModsOf(p).atkPct ?? 0;
  return Math.max(0, Math.round(a * (1 + atkPct)));
}

/* ================= 修为增长（唯一入口） =================
   历史上这里踩过坑：某处直接写 `p.cult += amount` 绕过突破判定，
   导致玩家卡在「修为超过阈值却永不升级」的脏状态。
   **任何加修为的地方都必须调用本函数。**
   返回本次跨越的境界下标数组（可能一次跨多级）。
======================================================== */

export function gainCult(p: Player, amount: number): number[] {
  // All cultivation is accumulation only. Entry uses 引气丹, later layers use breakthrough.
  if (Number.isFinite(amount) && amount > 0) p.cult = Math.min(p.cultNeed, p.cult + amount);
  return [];
}

/**
 * ★ **扣修为的唯一入口**（2026-09-26：战斗里伤重抽身的代价之一，见 `actions/fight.applyFleeCost`）。
 *
 * 三条边界：
 *  ① **夹在 `[0, 当前值]`**：修为不为负；`amount` 里的 NaN / 负数一律按 0 处理；
 *  ② **不碰境界**：掉修为**不掉级**（`realm` / `cultNeed` / 属性一概不动）——
 *     掉级会掀翻主线判据（`reached: (c) => hasArt && realm >= 1` 那一条会被反向穿过）；
 *  ③ 返回**真实扣掉的数量**（调用方据此写文案：不能在"修为已经是 0"时还说"散了 3 点"）。
 *
 * ⚠️ 与 `gainCult` 是两条路、不是同一个函数的正负号：
 * `gainCult` 要**处理破境**（负号走它会把"扣到负数"变成一次晋升判定），
 * 所以加法仍只有 `gainCult` 一个入口，减法只有这里一个。
 */
export function loseCult(p: Player, amount: number): number {
  const want = Number.isFinite(amount) ? Math.trunc(amount) : 0;
  const lose = Math.max(0, Math.min(Math.max(0, Math.trunc(p.cult)), want));
  p.cult -= lose;
  return lose;
}

/**
 * 一次晋升的**属性口径** —— 唯一实现（`gainCult` 与引气丹冲关**共用同一段**）。
 *
 * 为什么必须抽出来：冲关的数值如果另写一份，"吃丹破境"与"自然破境"迟早会两套手感，
 * 而数值漂移正是本项目反复踩过的那类坑（`gainCult` 单一入口、`atkOf` 全背包累加）。
 *
 * ⚠️ **不导出**：它是一段"半个操作"（假定调用方已经判定过条件），
 * 交出去等于开放第二条改境界的路。对外只有 `gainCult` 与 `breakThroughWithPill` 两个口。
 */
function applyRealmUp(p: Player, at = 0): number {
  p.cult -= p.cultNeed;
  p.realm += 1;
  p.cultNeed = REALM_COST[p.realm] ?? 999999;
  if (p.realm === 1) {
    // Preserve every first-chapter number and capture mortal arts at this exact boundary.
    p.hpMax = Math.round(p.hpMax * 1.12);
    p.mpMax = Math.round(p.mpMax * 1.12);
    captureFoundation(p, at);
  } else {
    const f = foundationOf(p), root = rootOf(p);
    p.hpMax += Math.round(BREAKTHROUGH.hpGrowth * root.hp * (1 + f.hpGrow) + f.hpFlat);
    p.mpMax += Math.round(BREAKTHROUGH.mpGrowth * root.mp * (1 + f.mpGrow));
  }
  p.hp = p.hpMax;
  p.mp = p.mpMax;
  p.atk += 2 + (p.realm > 1 && foundationOf(p).atkAtLv.includes(p.realm) ? 1 : 0);
  return p.realm;
}

/**
 * ★ T-176 / D-195（AnSen：「突破的时候能增加一点能力」）：破境**本来就加**（攻伐 +2、气血 / 内力上限 ×(1+0.12×层)），
 * 只是从没告诉过玩家 —— 读起来就像「破了个境，什么都没变」。
 * 调用方在加修为**之前**取一份快照，破境之后用 `realmGainText` 说出变了多少（纯展示，不改任何数）。
 */
export interface StatSnap { hpMax: number; mpMax: number; atk: number; }
export function statSnap(p: Player): StatSnap {
  return { hpMax: p.hpMax, mpMax: p.mpMax, atk: p.atk };
}
/** 「（境界提升：炼气二层 · 气血上限 91→113 · 内力上限 36→44 · 攻伐 +2）」 */
export function realmGainText(before: StatSnap, p: Player): string {
  const parts = ['（境界提升：' + realmName(p)];
  if (p.hpMax !== before.hpMax) parts.push('气血上限 ' + before.hpMax + '→' + p.hpMax);
  if (p.mpMax !== before.mpMax) parts.push(mpNameOf(p) + '上限 ' + before.mpMax + '→' + p.mpMax);
  if (p.atk !== before.atk) parts.push('攻伐 +' + (p.atk - before.atk));
  return parts.join(' · ') + '）';
}

/**
 * 冲关被拒的**理由**（闭集）。
 *
 * ★ 为什么返回"理由"而不是 `boolean`：调用方（`actions/use.ts`）需要给玩家**不同的提示**
 * 而三条判据**只能有一处实现**。第一版把判据在 `use.ts` 里又抄了一遍
 * （于是"去掉功法判断"这个变异**打不红任何测试** —— 探针实测发现的），
 * 现在改成"条件在 store、文案在 use"，两边的职责一刀切开：
 * 中间任何一条判据被删掉，定向套件都会当场变红。
 */
export type BreakthroughRejection = 'not_mortal' | 'no_art' | 'not_full';

/**
 * ★ **M7-02：境界 0 → 1 的唯一冲关口**（由引气丹触发，见 `actions/use.ts`）。
 *
 * 三条判据**全在规则层**（任何一个不成立都**不写任何状态**，返回拒绝理由）：
 *
 * ```
 * ① p.realm === 0                    ← 凡人；已经在炼气的人服它没有意义
 * ② 已学至少一部功法（p.arts）        ← 「凡人不得其门」的那道门
 * ③ p.cult >= p.cultNeed             ← 气已蓄满（= 凡人修为上限）
 * ```
 *
 * ⚠️ **调用方必须在拿到 `null` 之后才扣道具** —— 于是"条件不满足时服丹不扣丹"
 * 不靠调用方自觉，而是由返回值的语义保证的（有定向断言）。
 *
 * ⚠️ 它是**唯一**允许在境界 0 破境的地方；`gainCult` 在境界 0 一律不破境。
 */
export function breakThroughWithPill(p: Player, at = 0): BreakthroughRejection | null {
  if (p.realm !== 0) return 'not_mortal';
  if (!Array.isArray(p.arts) || p.arts.length === 0) return 'no_art';
  if (p.cult < p.cultNeed) return 'not_full';
  applyRealmUp(p, at);
  return null;
}

/** Only the rule-owned breakthrough engine calls this after complete validation. */
export function advanceCultivator(p: Player): boolean {
  if (p.realm < 1 || p.realm >= BREAKTHROUGH.cap) return false;
  // Strong attempts may start below full cultivation; success consumes all this layer's progress.
  p.cult = p.cultNeed;
  applyRealmUp(p);
  return true;
}

/* ================= 物品 ================= */

export function itemCount(p: Player, name: string): number {
  return p.items.filter(x => x.name === name && x.quest === undefined).reduce((n, x) => n + Math.max(0, x.n), 0);
}

export function addItem(p: Player, name: string, n = 1): void {
  const it = p.items.find((x) => x.name === name && x.quest === undefined);
  if (it) it.n += n;
  else p.items.push({ name, n });
}

export function removeItem(p: Player, name: string, n = 1): boolean {
  if (!Number.isSafeInteger(n) || n <= 0 || itemCount(p, name) < n) return false;
  let remaining = n;
  for (let i = p.items.length - 1; i >= 0 && remaining > 0; i--) {
    const stack = p.items[i]!;
    if (stack.name !== name || stack.quest !== undefined || stack.n <= 0) continue;
    const taken = Math.min(remaining, stack.n);
    stack.n -= taken; remaining -= taken;
    if (stack.n === 0) p.items.splice(i, 1);
  }
  return true;
}

/* ================= 查询 ================= */

/** 某地点当前的 NPC id 列表（世界状态权威） */
export function npcsAt(w: WorldState, loc: string): string[] {
  return Object.keys(w.npc).filter((id) => w.npc[id]!.loc === loc);
}
