/**
 * ★ **T-187：NPC 之间的交情**（`NpcState.ties`）—— 唯一读写口。
 *
 * 依据：`TASKS.yaml` 的 T-187 · alignment 2026-10-02 · D-209（可信度口径）·
 * D-211（全镇只有货郎嘴碎）· D-208（人格词表 v2）。
 *
 * ============================================================================
 * 一、一句话
 * ============================================================================
 *
 * > 镇上的人彼此有亲疏；同一句话，从信得过的人嘴里听来和从嘴碎的人那儿听来，
 * > NPC 的反应不一样，**玩家听得出来**。
 *
 * ============================================================================
 * 二、与 `relations.ts`（NPC 对玩家）是**两套**，互不读写
 * ============================================================================
 *
 * | | `relations.ts` | 本文件 |
 * |---|---|---|
 * | 对象 | NPC ↔ **玩家** | NPC ↔ **NPC** |
 * | 轴 | familiarity / trust / affinity / score | **fam**（熟不熟）/ **trust**（信不信） |
 * | 驱动 | 玩家的行为 | **真实事件**（传成了话 / 一起经历过 / 起了冲突） |
 *
 * ============================================================================
 * 三、三条硬纪律（每条都有定向断言）
 * ============================================================================
 *
 * ① **只由真实事件形成** —— 没有事件就没有交情（"看着像该认识"不算）。
 *    唯一写入口就是本文件的 `recordTie()`；读侧一律 `famOf()` / `trustOf()`。
 * ② **可信度永不超过来源** —— 信任只**折减**（`TONE_FACTOR ≤ 1`），永不放大（D-209）。
 * ③ **零 AI · 零随机** —— 不调 LLM、不 `Math.random`、不读在线玩家；
 *    同输入同输出（选听者、口吻档、折减系数全部确定性）。
 *
 * ============================================================================
 * 四、为什么"同镇初始相识"是**底子**而不是一条记录
 * ============================================================================
 *
 * `newWorld()` **不预置**任何 `ties`（与 relation / memory / knowledge 同一条惰性纪律）：
 * 预置会让世界快照的字节变化，`tools/parity-check.ts` 的哈希**无谓漂移**。
 * 所以"同镇的人本来就认得"由 `baseTieOf()` **纯函数现算**（零存储、零漂移），
 * 动态记录只记"后来真的发生了什么"。
 *
 * ⇒ **parity 预期 SAME**：parity 轨迹里没有传播、也没有同场事件 ⇒ 本模块结构性空操作。
 *
 * ============================================================================
 * 五、落库：新列 `world_npcs.ties`（TEXT / JSON）
 * ============================================================================
 *
 * 与 relation / memory / knowledge 同一条"**唯一序列化口径**"纪律：
 * 解析与序列化**只在**本文件（`parseTiesColumn` / `serializeTies`），
 * 库里的值**不可信**，一律过 `asTie()` 逐项校验，坏项丢弃。
 */
import type { NpcState, NpcTie, NpcTies, WorldState } from './types.ts';
/* ★ PERF-P1：交情是 `world_npcs` 的一列 ⇒ 改了必须记账，否则重启就丢 */
import { markNpcChanged } from './persistence-change.ts';
/* 固定卡司（静态表里有他）⇒ 才有「同镇初始相识」的底子 */
import { staticNpcDef } from './npc-registry.ts';
/* 说者的人格：嘴碎 / 爱传话 / 老实 —— 口吻档看它（D-208 词表 v2） */
import { personalityOf } from './npc-identity.ts';
import {
  SAME_TOWN_FAM, TIE_SEEDS, type TieTone
} from './data/npc-ties.ts';

/* ============================================================================
 * 一、常量 —— **只写在这里一处**（别处不许再抄一个 8 / 2 / 0.8）
 * ========================================================================== */

/** 一个人最多记几个人的交情（超出按「最久未动」淘汰） */
export const TIE_MAX = 8;

/** `fam` 的取值区间（0 = 只是认得） */
export const TIE_FAM_MIN = 0;
export const TIE_FAM_MAX = 20;
/** `trust` 的取值区间（**可为负** = 信不过） */
export const TIE_TRUST_MIN = -10;
export const TIE_TRUST_MAX = 10;

/** 信得过的门槛：`trust ≥ 它` ⇒ 口吻 `trusted` */
export const TIE_TRUST_HIGH = 2;
/** 信不过的门槛：`trust ≤ 它` ⇒ 口吻 `gossip`（说者老实 ⇒ 只降回 `plain`） */
export const TIE_TRUST_LOW = -2;

/**
 * **三档口吻 ⇒ 可信度系数**（D-209：只折减，永不放大 ⇒ 全部 ≤ 1）。
 *
 * 一层一层的算术：`observed 0.9 → 听他说 0.9×0.6×1.0 = 0.54 → 听嘴碎的说 0.9×0.6×0.8 = 0.432`。
 */
export const TONE_FACTOR: Readonly<Record<TieTone, number>> = {
  trusted: 1,
  plain: 0.9,
  gossip: 0.8
};

/** 「同场经历」一次最多给几个人互相记一笔（防 world 级事件炸成 O(N²)） */
export const TIE_WITNESS_MAX = 6;

/*
 * ---- 三条事件的增量（**规则表**：每一条都指着一个真实的结构化事件） ----
 *
 * ⚠️ 表里**只有今天真的存在**的那些事件。将来若出现新的结构化事件
 * （救助 / 欺骗 / 合伙做买卖……），在这里加一行即可 —— **不许**去匹配文案
 * （改一次旁白就静默失效，relations.ts 的注释里已经踩过这一条）。
 */
/** 成功传话（真写进了对方的知识）⇒ 更熟一点 */
export const TIE_FAM_PER_TALK = 1;
/** 同场经历一件事（都在现场、都知道了）⇒ 更熟一点 */
export const TIE_FAM_PER_WITNESS = 1;
/** 起了利益冲突（结构化 `CONFLICT` 场景）⇒ 更不信一点 */
export const TIE_TRUST_PER_CONFLICT = -1;

/* ============================================================================
 * 二、读口
 * ========================================================================== */

function clamp(lo: number, hi: number, v: number): number {
  if (!Number.isFinite(v)) return lo;
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * **静态底子**：这两人"本来就"有多熟、多信（纯函数，不落库）。
 *
 * | 情形 | fam | trust |
 * |---|---|---|
 * | 手写过往里写明的关系（`TIE_SEEDS`） | 种子值 | 种子值 |
 * | 两位都是固定卡司（同镇） | `SAME_TOWN_FAM` | 0 |
 * | 其余（含任何一位是随机路人） | 0 | 0 |
 *
 * ⚠️ 种子**优先于**同镇底子：半壶酒那种交情不是"住得近"能解释的。
 */
export function baseTieOf(world: WorldState, a: string, b: string): { fam: number; trust: number } {
  if (!a || !b || a === b) return { fam: 0, trust: 0 };
  for (const s of TIE_SEEDS) {
    if ((s.a === a && s.b === b) || (s.a === b && s.b === a)) {
      return { fam: s.fam, trust: s.trust };
    }
  }
  /* 同镇：两位都是静态卡司（随机的路人是"刚走进镇子的生人"，彼此没有底子） */
  if (staticNpcDef(a) && staticNpcDef(b)) return { fam: SAME_TOWN_FAM, trust: 0 };
  return { fam: 0, trust: 0 };
}

/** 动态记录（**不含**底子；没记过 ⇒ `null`）。返回拷贝，调用方改不到世界 */
export function tieRecordOf(world: WorldState, npcId: string, otherId: string): NpcTie | null {
  const t = world.npc[npcId]?.ties?.[otherId];
  if (!t) return null;
  return { fam: t.fam, trust: t.trust, lastTick: t.lastTick };
}

/** **他跟这个人有多熟**（底子 + 记录）—— 选听者、排序都读它，不要直接读 `ties` */
export function famOf(world: WorldState, npcId: string, otherId: string): number {
  const base = baseTieOf(world, npcId, otherId).fam;
  const rec = tieRecordOf(world, npcId, otherId);
  if (!rec) return base;
  return clamp(TIE_FAM_MIN, TIE_FAM_MAX, base + rec.fam);
}

/** **他有多信这个人**（底子 + 记录，**可为负**）—— 口吻档与折减系数读它 */
export function trustOf(world: WorldState, npcId: string, otherId: string): number {
  const base = baseTieOf(world, npcId, otherId).trust;
  const rec = tieRecordOf(world, npcId, otherId);
  if (!rec) return base;
  return clamp(TIE_TRUST_MIN, TIE_TRUST_MAX, base + rec.trust);
}

/**
 * 他**记着的**交情（按「熟 ↓ → id ↑」排；纯读，返回拷贝）。
 *
 * 供诊断 / 测试 / 将来的视图使用。排序与写入顺序无关 ⇒ 可断言。
 */
export function tiesOf(world: WorldState, npcId: string): Array<{ id: string } & NpcTie> {
  const t = world.npc[npcId]?.ties;
  if (!t) return [];
  const out = Object.keys(t).map((id) => ({ id, ...t[id]! }));
  out.sort((x, y) => (y.fam - x.fam) || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
  return out;
}

/* ============================================================================
 * 三、口吻与信任折减
 * ========================================================================== */

/** 这个人嘴不嘴碎（人格判据，D-208：全镇只有货郎嘴碎 / 爱传话） */
export function isGossipy(world: WorldState, npcId: string): boolean {
  const p = personalityOf(world, npcId);
  if (!p) return false;
  return p.traits.includes('gossipy') || p.tendencies.includes('talebearer');
}

/** 这个人实不实在（`honest`：他讲的话，听的人至少不会当场打折） */
export function isHonest(world: WorldState, npcId: string): boolean {
  const p = personalityOf(world, npcId);
  return p ? p.traits.includes('honest') : false;
}

/**
 * **他讲起"听某人说"这件事时是什么口吻**（三档，确定性）。
 *
 * ```
 * ① 说者嘴碎 / 爱传话          ⇒ gossip   （人格优先：这是全镇公认的，不看我信不信他）
 * ② 听者 trust ≥ HIGH          ⇒ trusted
 * ③ 听者 trust ≤ LOW           ⇒ gossip（说者老实 ⇒ 只降回 plain）
 * ④ 其余                       ⇒ plain
 * ```
 */
export function toneOf(world: WorldState, listenerId: string, speakerId: string): TieTone {
  if (!listenerId || !speakerId || listenerId === speakerId) return 'plain';
  if (isGossipy(world, speakerId)) return 'gossip';
  const trust = trustOf(world, listenerId, speakerId);
  if (trust >= TIE_TRUST_HIGH) return 'trusted';
  if (trust <= TIE_TRUST_LOW) return isHonest(world, speakerId) ? 'plain' : 'gossip';
  return 'plain';
}

/**
 * **听者拿到这条消息时，可信度要乘几**（D-209：只折减，**永不超过来源**）。
 *
 * 与 `propagation.PROPAGATION_DECAY` 是**两件**事：先按跳数衰减、再按信任打折，
 * 顺序写死在 `propagation.incomingConfidenceOf()` 一处。
 */
export function trustFactorOf(world: WorldState, listenerId: string, speakerId: string): number {
  return TONE_FACTOR[toneOf(world, listenerId, speakerId)];
}

/* ============================================================================
 * 四、唯一写入口
 * ========================================================================== */

/** 一次交情变动的增量（只写要动的那一个轴） */
export interface TieDelta {
  fam?: number;
  trust?: number;
}

/**
 * ★★ **交情的唯一写入口**（双向：他把这事记上，对方也记上）。
 *
 * 三条调用方（每一条都指着一个真实事件，没有"顺手记一笔"）：
 *
 * | 事件 | 增量 | 落点 |
 * |---|---|---|
 * | 成功传话（真写进了 receiver 的知识） | `fam +1` | `propagation.applyPropagation` |
 * | 同场经历一件事（都在现场、都知道了） | `fam +1` | `observation.deriveObservation` |
 * | 起了利益冲突（结构化 `CONFLICT` 场景） | `trust −1` | `social-scene.applySocialScenes` |
 *
 * - 上限 `TIE_MAX`：超了按「最久未动」淘汰（`lastTick` 升序 → id 升序），**不掷骰**；
 * - 越界夹回区间，**不自己 clamp 的调用方**不存在（同 relations 的纪律）；
 * - 自己对自己 / 人不存在 / 增量为空 ⇒ 不写，返回 `false`；
 * - 写完 `markNpcChanged`（PERF-P1：这一行脏了，增量落库才带得上）。
 */
export function recordTie(world: WorldState, a: string, b: string, delta: TieDelta, nowTick: number): boolean {
  if (!a || !b || a === b) return false;
  const dFam = Number.isFinite(delta.fam) ? Math.trunc(delta.fam as number) : 0;
  const dTrust = Number.isFinite(delta.trust) ? Math.trunc(delta.trust as number) : 0;
  if (dFam === 0 && dTrust === 0) return false;
  const tick = Number.isFinite(nowTick) ? Math.trunc(nowTick) : 0;

  const wa = writeOne(world, a, b, dFam, dTrust, tick);
  const wb = writeOne(world, b, a, dFam, dTrust, tick);
  return wa || wb;
}

function writeOne(world: WorldState, self: string, other: string, dFam: number, dTrust: number, nowTick: number): boolean {
  const st: NpcState | undefined = world.npc[self];
  if (!st) return false;
  const ties: NpcTies = st.ties ?? (st.ties = {});
  const cur = ties[other];
  const next: NpcTie = {
    fam: clamp(TIE_FAM_MIN, TIE_FAM_MAX, (cur?.fam ?? 0) + dFam),
    trust: clamp(TIE_TRUST_MIN, TIE_TRUST_MAX, (cur?.trust ?? 0) + dTrust),
    lastTick: nowTick
  };
  ties[other] = next;

  /* 上限：最久未动的先走（同 lastTick 按 id 升序 ⇒ 确定性，与遍历顺序无关） */
  let ids = Object.keys(ties);
  while (ids.length > TIE_MAX) {
    ids.sort((x, y) => (ties[x]!.lastTick - ties[y]!.lastTick) || (x < y ? -1 : x > y ? 1 : 0));
    delete ties[ids[0]!];
    ids = Object.keys(ties);
  }

  markNpcChanged(world, self);
  return true;
}

/* ============================================================================
 * 五、传播选听者（供 `propagation.ts`）
 * ========================================================================== */

/**
 * **他要把一句话说给谁听**：同地点的人里，先讲给**熟的**听（同熟按 id 升序）。
 *
 * ⚠️ 为什么是"熟的优先"而不是"谁先遍历到"：镇上的闲话本来就是挑熟人说的 ——
 * 这也是"信息不瞬移"之外，让消息**先在熟人圈里转**的第二条现实判据。
 *
 * 纯函数：不动世界、不掷骰、与入参数组顺序无关。
 */
export function receiverOrderOf(world: WorldState, sourceId: string, ids: readonly string[]): string[] {
  const out = ids.filter((id) => id !== sourceId);
  out.sort((x, y) => {
    const fx = famOf(world, sourceId, x);
    const fy = famOf(world, sourceId, y);
    return (fy - fx) || (x < y ? -1 : x > y ? 1 : 0);
  });
  return out;
}

/* ============================================================================
 * 六、序列化（`world_npcs.ties` 列的**唯一口径**）
 * ========================================================================== */

/** 一条交情的逐项校验（库里的值不可信；坏项丢弃，绝不拖垮载入） */
export function asTie(v: unknown): NpcTie | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const fam = o['fam'];
  const trust = o['trust'];
  const lastTick = o['lastTick'];
  if (typeof fam !== 'number' || !Number.isFinite(fam)) return null;
  if (typeof trust !== 'number' || !Number.isFinite(trust)) return null;
  if (typeof lastTick !== 'number' || !Number.isFinite(lastTick)) return null;
  return {
    fam: clamp(TIE_FAM_MIN, TIE_FAM_MAX, Math.trunc(fam)),
    trust: clamp(TIE_TRUST_MIN, TIE_TRUST_MAX, Math.trunc(trust)),
    lastTick: Math.trunc(lastTick)
  };
}

/** 库 → 世界。**一条都读不出来 ⇒ `null**（与 relation / memory 同一条"不预置"纪律） */
export function parseTiesColumn(raw: unknown): NpcTies | null {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw !== 'string') return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const out: NpcTies = {};
  for (const [id, v] of Object.entries(parsed as Record<string, unknown>)) {
    if (!id) continue;
    const tie = asTie(v);
    if (tie) out[id] = tie;
  }
  return Object.keys(out).length ? out : null;
}

/** 世界 → 库。空 ⇒ `NULL`（不是 `'{}'`：空账不该占一行字节） */
export function serializeTies(t: NpcTies | undefined): string | null {
  if (!t) return null;
  const keys = Object.keys(t);
  if (!keys.length) return null;
  const out: Record<string, NpcTie> = {};
  /* 按 id 升序 ⇒ 同一份交情永远序列化成同一个字符串（parity 与 diff 都靠它） */
  for (const id of [...keys].sort()) {
    const tie = asTie(t[id]);
    if (tie) out[id] = tie;
  }
  return Object.keys(out).length ? JSON.stringify(out) : null;
}
