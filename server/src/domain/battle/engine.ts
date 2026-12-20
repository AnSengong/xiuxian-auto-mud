/**
 * C2-90 回合引擎（D-282）—— **纯函数**：无 IO、不改入参、随机源可复现。
 *
 * 一回合的结算顺序（COMBAT-COMPARE §3，本文件即契约）：
 *   0. 校验玩家指令（自动 ⇒ 先具体化）；不合法 ⇒ 返回 `ok:false`，**状态一字不动、不扣任何资源**；
 *   1. 敌人行动 = 上回合末已定的意图（`enemyIntent`，C2-94 意图预告）；没有就现定（`content.enemyPolicy`，不给 = 普攻）；
 *      届时不合法（比如灵力不够了）⇒ 普攻；
 *   2. 防御指令先生效（不论谁先手，这一回合承伤减半）；
 *   3. 持续伤害结算；
 *   4. **掷骰定先手**：默认每回合 50/50（D-282）；G6显式赛事配置才用轮换/身法；
 *   5. 先手方行动、后手方行动；被控制的一方这次行动被挡下（控制随即消耗）；任何一方倒下 / 抽身成功即结束；
 *   6. 回合末：自动模式伤重即撤（挨完这一下才判，不占出手、不排先手）；状态 / 护盾时长 −1（施加当回合不扣）、
 *      冷却 −1（当回合刚设的不扣）、到期移除；判回合上限；
 *   7. 没结束 ⇒ 定下敌人下一回合的意图（看的是回合末的局面：比如身上带着「蓄势」就该出重击了）。
 *
 * 伤害（D-282 第 5 / 7 条）：
 *   body  = round(攻伐 × 倍率 × (1+亲和)) + floor(rng×variance) + bias − 防御，夹到 profile 下限
 *   spell = round(法力 × 倍率 × (1+亲和)) + floor(rng×variance) + bias − 法抗，最少 1
 *   fixed = floor(value × (1+亲和))，不看攻防
 * 倍率 1、无亲和、无状态时 body 与 `combat.rollDamage` 逐字同式（命中判定也同式、同顺序消耗随机数）。
 * 然后乘承伤倍率（防御 0.5），先扣护盾再扣气血。
 *
 * 随机数消耗顺序（契约，定向测试按它构造）：[无意图时现定敌人行动] → 先手 → 每次行动（命中 → 伤害浮动 → 各状态几率 / 抽身）
 * → 回合末定下一回合意图。
 */
import type {
  AbilityDef, BattleContent, BattleEnd, BattleEvent, BattleRules, BattleState, Command, CommandBlock,
  CommandOption, Effect, Side, StatusDef, StatusMods, Unit, TeamBattleState, TeamBattleEvent, TeamCommand, TeamCommandBlock
} from './types.ts';
import { elementEdge } from './elements.ts';

/** 停机保证（不是战斗规则）：与 combat.SAFETY_ROUND_CAP 同义 */
export const SAFETY_ROUND_CAP = 1000;
export const MIN_HIT = 0.05;
export const MAX_HIT = 1;
/** 削弱合计下限：以开战面板为基数最多削去一半（借 Xiantu：防长战崩盘） */
export const MAX_WEAKEN = -0.5;
export const FLEE_MIN = 0.05;
export const FLEE_MAX = 0.95;
/** 防御指令：这一回合承伤 ×0.5，并回灵力上限的 5% */
export const DEFEND_TAKEN = 0.5;
export const DEFEND_MP_PCT = 0.05;
/** 普攻（内置，不进内容表） */
export const ATTACK: AbilityDef = {
  id: 'attack', name: '普攻', source: 'art', target: 'enemy', effects: [{ t: 'damage', kind: 'body', power: 1 }]
};
const GUARD_ID = 'guard';
const GUARD: StatusDef = { id: GUARD_ID, name: '防御', category: 'buff', mods: { dmgTaken: DEFEND_TAKEN } };

/* ================= 随机源（mulberry32，状态存进 BattleState） ================= */

/** 由任意整数种子得到初始 RNG 状态 */
export function seedRng(seed: number): number {
  return (Math.floor(seed) ^ 0x9e3779b9) >>> 0;
}

function makeRand(s: BattleState): () => number {
  return () => {
    s.rng = (s.rng + 0x6d2b79f5) >>> 0;
    let t = s.rng;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ================= 拷贝（热路径：每回合一次；推演一场几十回合 × 几十万场） ================= */

/** 按字段深拷贝一个参战者（与 structuredClone 结果一致，快一个量级） */
function cloneUnit(u: Unit): Unit {
  return {
    ...u, dmg: { ...u.dmg }, affinity: { ...u.affinity }, abilities: [...u.abilities], items: { ...u.items },
    cooldowns: { ...u.cooldowns }, statuses: u.statuses.map((x) => ({ ...x })), shields: u.shields.map((x) => ({ ...x })),
    immuneUntil: { ...u.immuneUntil }, ...(u.lastCommand ? { lastCommand: { ...u.lastCommand } } : {})
  };
}

/** 按字段深拷贝整场局面（结构闭集，见 types.BattleState；新增字段必须同步这里 —— 定向测试有逐字节对照） */
export function cloneBattle(s: BattleState): BattleState {
  return {
    ...s, rules: { ...s.rules, ...(s.rules.bannedSources ? { bannedSources: [...s.rules.bannedSources] } : {}),
      ...(s.rules.tournamentInitiative ? { tournamentInitiative: { ...s.rules.tournamentInitiative } } : {}) },
    player: cloneUnit(s.player), enemy: cloneUnit(s.enemy), ...(s.enemyIntent ? { enemyIntent: { ...s.enemyIntent } } : {}),
    ...(s.allies ? { allies: s.allies.map(cloneUnit) } : {})
  };
}

/* ================= 建场 ================= */

export function createBattle(player: Unit, enemy: Unit, rules: BattleRules, seed: number): BattleState {
  if (player.side !== 'player' || enemy.side !== 'enemy') throw new Error('createBattle: side mismatch');
  return {
    v: 1, round: 1, rng: seedRng(seed), rules: { ...rules,
      ...(rules.tournamentInitiative ? { tournamentInitiative: { ...rules.tournamentInitiative } } : {}) },
    player: structuredClone(player), enemy: structuredClone(enemy)
  };
}

/* ================= 查询 ================= */

function statusDefOf(content: BattleContent, id: string): StatusDef | undefined {
  return id === GUARD_ID ? GUARD : content.statuses.get(id);
}

function abilityOf(content: BattleContent, id: string): AbilityDef | undefined {
  return id === ATTACK.id ? ATTACK : content.abilities.get(id);
}

function modsOf(u: Unit, content: BattleContent): Required<StatusMods> {
  const m = { atkPct: 0, magicPct: 0, defFlat: 0, resFlat: 0, eva: 0, flee: 0, dmgTaken: 1 };
  for (const s of u.statuses) {
    const d = statusDefOf(content, s.id)?.mods;
    if (!d) continue;
    m.atkPct += d.atkPct ?? 0;
    m.magicPct += d.magicPct ?? 0;
    m.defFlat += d.defFlat ?? 0;
    m.resFlat += d.resFlat ?? 0;
    m.eva += d.eva ?? 0;
    m.flee += d.flee ?? 0;
    m.dmgTaken *= d.dmgTaken ?? 1;
  }
  return m;
}

const pct = (base: number, p: number): number => Math.round(base * (1 + Math.max(MAX_WEAKEN, p)));

/** 状态修正后的面板（只读视图；前端展示也走它，不自己算） */
export function effectiveStats(u: Unit, content: BattleContent) {
  const m = modsOf(u, content);
  return {
    atk: pct(u.atk, m.atkPct), magic: pct(u.magic, m.magicPct),
    def: Math.max(0, u.def + m.defFlat), res: Math.max(0, u.res + m.resFlat),
    eva: u.eva + m.eva, dmgTaken: m.dmgTaken,
    flee: Math.max(FLEE_MIN, Math.min(FLEE_MAX, u.flee + m.flee))
  };
}

/** 命中率：与 combat.hitChance 同式 */
export function hitChance(a: Unit, d: Unit, content: BattleContent): number {
  return Math.max(MIN_HIT, Math.min(MAX_HIT, 1 + a.acc - effectiveStats(d, content).eva));
}

/** 某指令此刻能不能下（不能 ⇒ 原因）。自动指令永远可下 */
export function commandBlock(s: BattleState, side: Side, cmd: Command, content: BattleContent): CommandBlock | undefined {
  if (s.ended) return 'ended';
  const u = s[side];
  if (cmd.t === 'flee') return s.rules.allowFlee ? undefined : 'no_flee';
  if (cmd.t !== 'ability') return undefined;
  const a = abilityOf(content, cmd.id);
  if (!a) return 'unknown';
  if (s.rules.bannedSources?.includes(a.source)) return 'banned';
  const item = a.cost?.item;
  if (item) {
    if ((u.items[item] ?? 0) <= 0) return 'no_item';
  } else if (a.id !== ATTACK.id && !u.abilities.includes(a.id)) {
    return 'not_carried';
  }
  if ((u.cooldowns[a.id] ?? 0) > 0) return 'cooldown';
  if ((a.cost?.mp ?? 0) > u.mp) return 'mp';
  return undefined;
}

/** 玩家本回合的全部指令及可用性 —— 服务端下发、前端原样渲染（铁律 6） */
export function commandOptions(s: BattleState, content: BattleContent): CommandOption[] {
  const u = s.player;
  const opt = (cmd: Command, name: string, a?: AbilityDef): CommandOption => {
    const reason = commandBlock(s, 'player', cmd, content);
    const o: CommandOption = { cmd, name, ok: !reason };
    if (reason) o.reason = reason;
    if (a) {
      o.source = a.source;
      if (a.cost?.mp) o.mp = a.cost.mp;
      if ((u.cooldowns[a.id] ?? 0) > 0) o.cooldownLeft = u.cooldowns[a.id];
      if (a.cost?.item) o.itemLeft = u.items[a.cost.item] ?? 0;
    }
    return o;
  };
  const out: CommandOption[] = [opt({ t: 'attack' }, ATTACK.name)];
  for (const id of u.abilities) {
    const a = abilityOf(content, id);
    out.push(opt({ t: 'ability', id }, a?.name ?? id, a));
  }
  /* 物品类：背包里有、内容表里登记了"用它"的能力 */
  for (const a of content.abilities.values()) {
    if (a.cost?.item && (u.items[a.cost.item] ?? 0) > 0) out.push(opt({ t: 'ability', id: a.id }, a.name, a));
  }
  out.push(opt({ t: 'defend' }, '防御'), opt({ t: 'flee' }, '逃跑'), opt({ t: 'auto' }, '自动'));
  return out;
}

/**
 * 自动指令 ⇒ 具体指令：对手明牌要下重手（意图带 `brace` 标记）⇒ 防御 > 沿用上一指令 > 普攻。
 * 伤重抽身**不在这里**：它是回合末的本能反应（见 resolveRound 第 6 步），不占出手、不排先手。
 */
function materialize(s: BattleState, side: Side, content: BattleContent): Command {
  const u = s[side];
  /* ★ C2-96 / D-288：自动 = 交给本能；蓄势是明牌，本能看到「要下重手了」就沉身守住（只认内容表里标了 brace 的招） */
  const it = side === 'player' ? s.enemyIntent : undefined;
  if (it?.t === 'ability' && content.abilities.get(it.id)?.brace) return { t: 'defend' };
  const last = u.lastCommand;
  /* 只沿用「出手」类（普攻 / 招式）：防御是看情况的一次性应对，沿用下去就成了一直挨着不还手（C2-96 推演抓到） */
  if (last && (last.t === 'attack' || last.t === 'ability') && !commandBlock(s, side, last, content)) return last;
  return { t: 'attack' };
}

/* ================= 结算原语 ================= */

/** `cdSet`：本回合刚设的冷却（回合末不扣，保证"冷却 N = 接下来 N 回合不能用"） */
type Ctx = {
  s: BattleState; content: BattleContent; rand: () => number; ev: BattleEvent[]; cdSet: Set<string>; friendlyTarget?: Unit;
  /** ★ D-COMBAT-DEPTH-01：本次出手里最近一次伤害的实际结果（护盾整个吃掉 ⇒ 附带状态沾不上，见 AbilityDef.blockedBy） */
  last?: { hpLost: number; absorbed: number };
};

const other = (side: Side): Side => (side === 'player' ? 'enemy' : 'player');

/** 掉血：先扣护盾（先来先扣），非致死入口玩家最少留 1 */
function takeDamage(c: Ctx, target: Side, dmg: number, u = c.s[target]): { absorbed: number } {
  let left = dmg, absorbed = 0;
  for (const sh of u.shields) {
    if (left <= 0) break;
    const a = Math.min(sh.amount, left);
    sh.amount -= a; left -= a; absorbed += a;
  }
  u.shields = u.shields.filter((sh) => sh.amount > 0);
  const floor = target === 'player' && !c.s.rules.lethal ? 1 : 0;
  u.hp = Math.max(floor, u.hp - Math.max(0, Math.min(left, u.hp - floor)));
  return { absorbed };
}

function isDown(s: BattleState, side: Side): boolean {
  const u = s[side];
  return side === 'player' && !s.rules.lethal ? u.hp <= 1 : u.hp <= 0;
}

function applyStatus(c: Ctx, src: Side, target: Side, id: string, rounds: number, chance: number | undefined, u = c.s[target]): void {
  if ((u.immuneUntil[id] ?? 0) >= c.s.round) {
    c.ev.push({ t: 'status_resisted', unit: src, target, status: id, reason: 'immune' });
    return;
  }
  /* ★ D-COMBAT-DEPTH-01：noRefresh 的状态（毒）带着时不续期 —— 判在掷几率之前，不耗随机数；没配的状态逐字不变 */
  if (statusDefOf(c.content, id)?.noRefresh && u.statuses.some((x) => x.id === id)) {
    c.ev.push({ t: 'status_resisted', unit: src, target, status: id, reason: 'immune' });
    return;
  }
  if (chance !== undefined && c.rand() >= chance) {
    c.ev.push({ t: 'status_resisted', unit: src, target, status: id, reason: 'chance' });
    return;
  }
  const i = u.statuses.findIndex((x) => x.id === id);
  const inst = { id, left: rounds, appliedRound: c.s.round };
  /* 同类后覆盖先（借 Daoyou）：不叠层，只刷新 */
  if (i >= 0) u.statuses[i] = inst; else u.statuses.push(inst);
  c.ev.push({ t: 'status_applied', unit: src, target, status: id, rounds, replaced: i >= 0 });
}

function removeStatus(c: Ctx, side: Side, idx: number, reason: 'expired' | 'dispel' | 'consumed', u = c.s[side]): void {
  const [st] = u.statuses.splice(idx, 1);
  if (!st) return;
  const imm = statusDefOf(c.content, st.id)?.immuneAfter;
  if (imm && imm > 0) u.immuneUntil[st.id] = c.s.round + imm;
  c.ev.push({ t: 'status_removed', unit: side, status: st.id, reason });
}

function scaled(base: number, a: AbilityDef, u: Unit): number {
  const pill = a.source === 'pill' ? (u.pillBonus ?? 0) : 0;
  return base * (1 + (a.element ? (u.affinity[a.element] ?? 0) : 0)) * (1 + pill);
}

function effectAmount(e: { flat?: number; pctMax?: number; magicScale?: number }, caster: Unit, a: AbilityDef, c: Ctx, maxOf: number): number {
  const m = effectiveStats(caster, c.content).magic;
  /* 四舍五入：与战斗外服药（actions/use.ts）同一取整口径 */
  return Math.round(scaled((e.flat ?? 0) + (e.pctMax ?? 0) * maxOf + (e.magicScale ?? 0) * m, a, caster));
}

function runEffect(c: Ctx, side: Side, a: AbilityDef, e: Effect): void {
  const caster = c.s[side];
  const defaultOn = e.t === 'damage' || e.t === 'status' || e.t === 'dispel' ? (a.target === 'enemy' ? 'target' : 'self') : 'self';
  const tSide = (e.on ?? defaultOn) === 'self' ? side : other(side);
  const t = a.target === 'self' && tSide === side && c.friendlyTarget ? c.friendlyTarget : c.s[tSide];
  switch (e.t) {
    case 'damage': {
      const cs = effectiveStats(caster, c.content), ts = effectiveStats(t, c.content);
      /* ★ D-COMBAT-DEPTH-01：五行克制 —— 招式带五行、对手带五行标签、且前者克后者才有（否则恒为 0，乘 1 与旧式逐字相同） */
      const edge = elementEdge(a.element, t.element);
      let dmg: number;
      if (e.kind === 'fixed') {
        dmg = Math.floor(scaled(e.value ?? 0, a, caster) * (1 + edge));
      } else {
        const stat = e.kind === 'body' ? cs.atk : cs.magic;
        const roll = Math.floor(c.rand() * caster.dmg.variance) + caster.dmg.bias;
        const raw = Math.round(scaled(stat * (e.power ?? 1), a, caster) * (1 + edge)) + roll - (e.kind === 'body' ? ts.def : ts.res);
        dmg = Math.max(e.kind === 'body' ? caster.dmg.min : 1, raw);
      }
      if (ts.dmgTaken !== 1 && dmg > 0) dmg = Math.max(1, Math.floor(dmg * ts.dmgTaken));
      const before = t.hp;
      const { absorbed } = takeDamage(c, tSide, dmg, t);
      c.last = { hpLost: before - t.hp, absorbed };
      c.ev.push({ t: 'damage', unit: side, target: tSide, kind: e.kind, dmg: before - t.hp, absorbed, hpLeft: t.hp, ...(edge > 0 ? { edge: true as const } : {}) });
      return;
    }
    case 'heal': {
      const amt = Math.min(t.hpMax - t.hp, effectAmount(e, caster, a, c, t.hpMax));
      t.hp += Math.max(0, amt);
      c.ev.push({ t: 'heal', unit: side, target: tSide, amount: Math.max(0, amt), hpLeft: t.hp });
      return;
    }
    case 'restore_mp': {
      const amt = Math.max(0, Math.min(t.mpMax - t.mp, Math.round(scaled((e.flat ?? 0) + (e.pctMax ?? 0) * t.mpMax, a, caster))));
      t.mp += amt;
      c.ev.push({ t: 'mp_restore', unit: side, target: tSide, amount: amt, mpLeft: t.mp });
      return;
    }
    case 'shield': {
      const amt = effectAmount(e, caster, a, c, t.hpMax);
      if (amt <= 0) return;
      const ex = t.shields.find((x) => x.kind === e.kind);
      /* 同类护盾取大并刷新时长（借 Daoyou） */
      if (ex) { ex.amount = Math.max(ex.amount, amt); ex.left = e.rounds; ex.appliedRound = c.s.round; }
      else t.shields.push({ kind: e.kind, amount: amt, left: e.rounds, appliedRound: c.s.round });
      c.ev.push({ t: 'shield', unit: side, target: tSide, kind: e.kind, amount: ex ? ex.amount : amt, refreshed: !!ex });
      return;
    }
    case 'status': {
      /* ★ D-COMBAT-DEPTH-01：`whenFoeGuarded` —— 对手这回合正在防御才生效（格挡反击式：防御住连击，攻方收势不及）。
         不看命中、不耗随机数；没配的状态逐字不变。 */
      if (e.whenFoeGuarded && !c.s[other(side)].statuses.some((x) => x.id === GUARD_ID)) return;
      /* ★ D-COMBAT-DEPTH-01：附带状态靠护盾挡（AbilityDef.blockedBy，只有显式配了的敌人招式）：
         这一击被护盾整个吃掉 ⇒ 挡下。不消耗随机数；没配 blockedBy 的招逐字不变。 */
      if (a.blockedBy?.includes('shield') && tSide !== side && c.last && c.last.absorbed > 0 && c.last.hpLost === 0) {
        c.ev.push({ t: 'status_resisted', unit: side, target: tSide, status: e.id, reason: 'shield' });
        return;
      }
      applyStatus(c, side, tSide, e.id, e.rounds, e.chance, t);
      return;
    }
    case 'dispel': {
      let n = e.count ?? 1;
      for (let i = t.statuses.length - 1; i >= 0 && n > 0; i--) {
        const st = t.statuses[i];
        if (st && statusDefOf(c.content, st.id)?.category === e.category) { removeStatus(c, tSide, i, 'dispel', t); n--; }
      }
      return;
    }
  }
}

/** 一方出手。返回值：本场是否就此结束 */
function act(c: Ctx, side: Side, cmd: Command): BattleEnd | undefined {
  const u = c.s[side];
  const skip = u.statuses.findIndex((x) => statusDefOf(c.content, x.id)?.skipAction);
  if (skip >= 0) {
    c.ev.push({ t: 'skip', unit: side, status: u.statuses[skip]!.id });
    removeStatus(c, side, skip, 'consumed');
    return undefined;
  }
  if (cmd.t === 'defend') { c.ev.push({ t: 'act', unit: side, cmd: 'defend' }); return undefined; }
  if (cmd.t === 'flee') {
    c.ev.push({ t: 'act', unit: side, cmd: 'flee' });
    if (c.rand() < effectiveStats(u, c.content).flee) return side === 'player' ? 'player_fled' : 'enemy_fled';
    c.ev.push({ t: 'flee_failed', unit: side });
    return undefined;
  }
  const a = cmd.t === 'ability' ? abilityOf(c.content, cmd.id)! : ATTACK;
  c.ev.push(cmd.t === 'ability' ? { t: 'act', unit: side, cmd: 'ability', ability: a.id } : { t: 'act', unit: side, cmd: 'attack' });
  /* 付代价（校验已在回合开头做过；敌人不合法的指令已降为普攻） */
  if (a.cost?.mp) { u.mp -= a.cost.mp; c.ev.push({ t: 'mp_cost', unit: side, amount: a.cost.mp, mpLeft: u.mp }); }
  if (a.cost?.item) {
    u.items[a.cost.item] = (u.items[a.cost.item] ?? 0) - 1;
    c.ev.push({ t: 'item_used', unit: side, item: a.cost.item, left: u.items[a.cost.item]! });
  }
  if (a.cooldown && a.cooldown > 0) { u.cooldowns[a.id] = a.cooldown; c.cdSet.add(side + ':' + a.id); }
  const foe = other(side);
  c.last = undefined;
  const hit = a.target !== 'enemy' || a.sure || c.rand() <= hitChance(u, c.s[foe], c.content);
  if (!hit) c.ev.push({ t: 'miss', unit: side, target: foe });
  for (const e of a.effects) {
    const onFoe = (e.on ?? (a.target === 'enemy' && (e.t === 'damage' || e.t === 'status' || e.t === 'dispel') ? 'target' : 'self')) === 'target';
    if (onFoe && !hit) continue;
    runEffect(c, side, a, e);
    if (isDown(c.s, foe)) { c.ev.push({ t: 'down', unit: foe }); return foe === 'enemy' ? 'player_won' : 'player_lost'; }
    if (isDown(c.s, side)) { c.ev.push({ t: 'down', unit: side }); return side === 'enemy' ? 'player_won' : 'player_lost'; }
  }
  return undefined;
}

function tickRoundStart(c: Ctx, only?: Side): BattleEnd | undefined {
  for (const side of (only ? [only] : ['player', 'enemy']) as Side[]) {
    const u = c.s[side];
    for (const st of [...u.statuses]) {
      const d = statusDefOf(c.content, st.id)?.dot;
      if (!d || st.appliedRound >= c.s.round) continue;
      const dmg = Math.max(1, Math.floor((d.flat ?? 0) + (d.pctMax ?? 0) * u.hpMax));
      const before = u.hp;
      const { absorbed } = takeDamage(c, side, dmg);
      c.ev.push({ t: 'dot', unit: side, status: st.id, dmg: before - u.hp, absorbed, hpLeft: u.hp });
      if (isDown(c.s, side)) { c.ev.push({ t: 'down', unit: side }); return side === 'enemy' ? 'player_won' : 'player_lost'; }
    }
  }
  return undefined;
}

function tickRoundEnd(c: Ctx, only?: Side): void {
  const r = c.s.round;
  for (const side of (only ? [only] : ['player', 'enemy']) as Side[]) {
    const u = c.s[side];
    for (let i = u.statuses.length - 1; i >= 0; i--) {
      const st = u.statuses[i]!;
      if (st.appliedRound < r) st.left--;
      if (st.left <= 0) removeStatus(c, side, i, 'expired');
    }
    for (const sh of u.shields) if (sh.appliedRound < r) sh.left--;
    u.shields = u.shields.filter((sh) => sh.left > 0 && sh.amount > 0);
    for (const [id, left] of Object.entries(u.cooldowns)) {
      if (c.cdSet.has(side + ':' + id)) continue;
      if (left <= 1) delete u.cooldowns[id]; else u.cooldowns[id] = left - 1;
    }
  }
}

/* ================= 一回合 ================= */

function prepareDefend(c: Ctx, side: Side): void {
  const u = c.s[side];
  const i = u.statuses.findIndex((x) => x.id === GUARD_ID);
  const inst = { id: GUARD_ID, left: 0, appliedRound: c.s.round };
  if (i >= 0) u.statuses[i] = inst; else u.statuses.push(inst);
  const mp = Math.min(u.mpMax - u.mp, Math.floor(u.mpMax * DEFEND_MP_PCT));
  if (mp > 0) { u.mp += mp; c.ev.push({ t: 'mp_restore', unit: side, target: side, amount: mp, mpLeft: u.mp }); }
}

export type RoundResult =
  | { ok: true; state: BattleState; events: BattleEvent[] }
  | { ok: false; reason: CommandBlock };

/**
 * 结算一回合。**不改入参**（先深拷贝）；指令不合法 ⇒ `ok:false`，什么都不扣。
 *
 * `rand`：注入的随机源（一键打完的入口把调用方的 rng 传进来 —— 与旧 combat.simulateFight 同一条
 * 「随机源可注入」纪律，定向测试靠它精确构造场面）。不给 ⇒ 用存档里的 mulberry32（会话续战走这条）。
 */
export function resolveRound(prev: BattleState, playerCmd: Command, content: BattleContent, rand?: () => number): RoundResult {
  if (prev.allies !== undefined) return { ok: false, reason: 'unknown' };
  if (prev.ended) return { ok: false, reason: 'ended' };
  const s: BattleState = cloneBattle(prev);
  if (playerCmd.t === 'auto') s.player.auto = true;
  else s.player.auto = false;
  const pCmd = s.player.auto ? materialize(s, 'player', content) : playerCmd;
  const block = commandBlock(s, 'player', pCmd, content);
  if (block) return { ok: false, reason: block };

  const c: Ctx = { s, content, rand: rand ?? makeRand(s), ev: [], cdSet: new Set() };
  let eCmd: Command = s.enemyIntent ?? decideEnemy(s, content, c.rand);
  if (eCmd.t === 'auto' || commandBlock(s, 'enemy', eCmd, content)) eCmd = { t: 'attack' };
  delete s.enemyIntent;

  for (const [side, cmd] of [['player', pCmd], ['enemy', eCmd]] as const) {
    if (cmd.t === 'defend') {
      prepareDefend(c, side);
    }
  }

  let end = tickRoundStart(c);
  // Consume the original draw even for an opt-in policy; other RNG uses keep their order.
  const randomFirst: Side = c.rand() < 0.5 ? 'player' : 'enemy';
  const initiative = s.rules.tournamentInitiative;
  const first: Side = !initiative ? randomFirst : s.round === 1 ? initiative.first
    : initiative.playerAgility === initiative.enemyAgility ? randomFirst
    : initiative.playerAgility > initiative.enemyAgility ? 'player' : 'enemy';
  c.ev.splice(0, 0, { t: 'round_start', round: s.round, first });
  if (!end) {
    for (const side of first === 'player' ? (['player', 'enemy'] as const) : (['enemy', 'player'] as const)) {
      end = act(c, side, side === 'player' ? pCmd : eCmd);
      if (end) break;
    }
  }
  s.player.lastCommand = pCmd;
  s.enemy.lastCommand = eCmd;
  /*
   * ★ C2-96 / D-288：**伤重即撤**（自动模式；入口配了 autoFleeRatio 才有）—— 与旧 combat.simulateFight 同一时机：
   * 双方这一回合都出完手、**挨完这一下**之后判；严格小于血线才掷；掷中当场走（不再挨打），掷不中下回合照常出手。
   * 它是本能，不是一个"指令"：不占出手、不排进掷骰先手（先手只管回合内谁先出招，D-282 第 1 条不变）。
   * 手动模式下逃跑仍是一个指令，照常排先手。
   */
  const fr = s.rules.autoFleeRatio;
  if (!end && (s.player.auto || s.rules.instinct) && fr && fr > 0 && s.rules.allowFlee && s.player.hp < s.player.hpMax * fr) {
    c.ev.push({ t: 'act', unit: 'player', cmd: 'flee' });
    if (c.rand() < effectiveStats(s.player, content).flee) end = 'player_fled';
    else c.ev.push({ t: 'flee_failed', unit: 'player' });
  }
  if (!end) {
    tickRoundEnd(c);
    const cap = Math.min(s.rules.maxRounds ?? SAFETY_ROUND_CAP, SAFETY_ROUND_CAP);
    if (s.round >= cap) end = 'round_limit';
    else s.round++;
  }
  if (end) { s.ended = end; c.ev.push({ t: 'battle_end', result: end, round: s.round }); }
  else s.enemyIntent = decideEnemy(s, content, c.rand);
  return { ok: true, state: s, events: c.ev };
}

function decideEnemy(s: BattleState, content: BattleContent, rand: () => number): Command {
  const cmd = content.enemyPolicy ? content.enemyPolicy(s, rand) : { t: 'attack' as const };
  return cmd.t === 'auto' || commandBlock(s, 'enemy', cmd, content) ? { t: 'attack' } : cmd;
}

/** 开打时先定第一回合的意图（会话层建场后调一次；不改入参） */
export function planEnemyIntent(prev: BattleState, content: BattleContent, rand?: () => number): BattleState {
  const s = cloneBattle(prev);
  if (!s.ended && !s.enemyIntent) s.enemyIntent = decideEnemy(s, content, rand ?? makeRand(s));
  return s;
}

/* TEAM-01-D: same act/effect/status primitives, one enemy action per team round.
 * RNG: enemy intent if missing -> initiative -> primary/enemy in initiative order
 * -> remaining members in roster order -> next enemy intent. No team state enters
 * resolveRound; absent allies, its state/events/random consumption stay identical.
 * The enemy targets the first standing roster member; a fallen member never acts.
 */
export function teamStanding(s: TeamBattleState, u: Unit): boolean { return u.hp > (s.rules.lethal ? 0 : 1); }
export function teamCommandBlock(s: TeamBattleState, input: TeamCommand, content: BattleContent): TeamCommandBlock | undefined {
  if (s.ended) return 'ended';
  const members = [s.player, ...s.allies], u = members.find(x => x.id === input.unitId);
  if (!u || !teamStanding(s, u)) return 'actor';
  // Auto submission is not authority to choose another human's action.
  if (input.cmd.t === 'auto') return 'unknown';
  const a = input.cmd.t === 'ability' ? abilityOf(content, input.cmd.id) : undefined;
  if (a?.target === 'self') {
    if (!input.targetId || !members.some(x => x.id === input.targetId && teamStanding(s, x))) return 'target';
    // A friendly target cannot turn mixed self/foe abilities into friendly damage.
    if (a.effects.some(e => e.t === 'damage' || e.on === 'target')) return 'target';
  } else if (input.targetId !== undefined && input.targetId !== s.enemy.id) return 'target';
  return commandBlock({ ...s, player: u }, 'player', input.cmd, content);
}

export type TeamRoundResult = { ok: true; state: TeamBattleState; events: TeamBattleEvent[] } | { ok: false; reason: TeamCommandBlock };
export function resolveTeamRound(prev: TeamBattleState, inputs: readonly TeamCommand[], content: BattleContent, rand?: () => number): TeamRoundResult {
  if (prev.ended) return { ok: false, reason: 'ended' };
  const prior = [prev.player, ...prev.allies];
  if (prior.length < 2 || prior.length > 4 || new Set([...prior, prev.enemy].map(u => u.id)).size !== prior.length + 1
    || prior.some(u => u.side !== 'player') || prev.enemy.side !== 'enemy') return { ok: false, reason: 'actor' };
  const live = prior.filter(u => teamStanding(prev, u));
  if (inputs.length !== live.length || new Set(inputs.map(i => i.unitId)).size !== inputs.length) return { ok: false, reason: 'commands' };
  for (const input of inputs) { const block = teamCommandBlock(prev, input, content); if (block) return { ok: false, reason: block }; }
  const s = cloneBattle(prev) as TeamBattleState, members = [s.player, ...s.allies];
  const random = rand ?? makeRand(s), events: TeamBattleEvent[] = [];
  const commands = new Map(inputs.map(i => [i.unitId, i]));
  const contexts = new Map<string, Ctx>();
  const ctx = (u: Unit): Ctx => {
    let c = contexts.get(u.id);
    if (!c) { c = { s: { ...s, player: u }, content, rand: random, ev: [], cdSet: new Set() }; contexts.set(u.id, c); }
    return c;
  };
  const drain = (c: Ctx, effectTarget?: Unit): void => {
    for (const event of c.ev.splice(0)) {
      const own = 'unit' in event ? (event.unit === 'enemy' ? s.enemy.id : c.s.player.id) : undefined;
      const target = 'target' in event ? (event.target === 'enemy' ? s.enemy.id : effectTarget?.id ?? c.s.player.id) : undefined;
      events.push({ event, ...(own ? { unitId: event.t === 'status_removed' && event.reason === 'dispel' && effectTarget ? effectTarget.id : own } : {}), ...(target ? { targetId: target } : {}) });
    }
  };
  const enemyCtx: Ctx = { s: { ...s, player: members.find(u => teamStanding(s, u)) ?? s.player }, content, rand: random, ev: [], cdSet: new Set() };
  let eCmd = s.enemyIntent ?? decideEnemy(enemyCtx.s, content, random);
  if (eCmd.t === 'auto' || commandBlock(enemyCtx.s, 'enemy', eCmd, content)) eCmd = { t: 'attack' };
  delete s.enemyIntent;
  for (const u of members) if (teamStanding(s, u) && commands.get(u.id)?.cmd.t === 'defend') { const c = ctx(u); prepareDefend(c, 'player'); drain(c); }
  if (eCmd.t === 'defend') { prepareDefend(enemyCtx, 'enemy'); drain(enemyCtx); }
  for (const u of members) if (teamStanding(s, u)) { const c = ctx(u); tickRoundStart(c, 'player'); drain(c); }
  tickRoundStart(enemyCtx, 'enemy'); drain(enemyCtx);
  const first: Side = random() < 0.5 ? 'player' : 'enemy';
  events.unshift({ event: { t: 'round_start', round: s.round, first } });
  const outcome = (): BattleEnd | undefined => s.enemy.hp <= 0 ? 'player_won' : members.every(u => !teamStanding(s, u)) ? 'player_lost' : undefined;
  let end = outcome();
  const primary = members[0]!;
  const order = first === 'player' ? [primary, s.enemy, ...members.slice(1)] : [s.enemy, ...members];
  for (const u of order) {
    if (end) break;
    if (u === s.enemy) {
      enemyCtx.s.player = members.find(x => teamStanding(s, x))!;
      const r = act(enemyCtx, 'enemy', eCmd); drain(enemyCtx);
      if (r === 'enemy_fled') end = r;
      s.enemy.lastCommand = eCmd;
    } else if (teamStanding(s, u)) {
      const input = commands.get(u.id)!, c = ctx(u);
      const target = input.targetId ? members.find(x => x.id === input.targetId) : undefined;
      // A target that fell earlier this round does not consume the actor's resources.
      if (target && !teamStanding(s, target)) continue;
      c.friendlyTarget = target;
      const r = act(c, 'player', input.cmd); drain(c, target);
      if (r === 'player_fled') end = r;
      u.lastCommand = { ...input.cmd }; u.auto = false;
    }
    end ??= outcome();
  }
  if (!end) {
    for (const u of members) { const c = ctx(u); tickRoundEnd(c, 'player'); drain(c); }
    tickRoundEnd(enemyCtx, 'enemy'); drain(enemyCtx);
    if (s.round >= Math.min(s.rules.maxRounds ?? SAFETY_ROUND_CAP, SAFETY_ROUND_CAP)) end = 'round_limit';
    else s.round++;
  }
  if (end) { s.ended = end; events.push({ event: { t: 'battle_end', result: end, round: s.round } }); }
  else s.enemyIntent = decideEnemy({ ...s, player: members.find(u => teamStanding(s, u))! }, content, random);
  return { ok: true, state: s, events };
}

/* ================= 内容自检（配置驱动：坏配置在加载时就报，不等开打） ================= */

export function validateContent(content: BattleContent): string[] {
  const errs: string[] = [];
  for (const [key, a] of content.abilities) {
    if (key !== a.id) errs.push(a.id + ': 注册键与 id 不一致');
    if (a.id === ATTACK.id) errs.push(a.id + ': 与内置普攻重名');
    if ((a.cost?.mp ?? 0) < 0 || (a.cooldown ?? 0) < 0) errs.push(a.id + ': 消耗 / 冷却为负');
    if ((a.source === 'talisman' || a.source === 'pill') && !a.cost?.item) errs.push(a.id + ': 符箓 / 丹药必须登记消耗的物品');
    if (!a.effects.length) errs.push(a.id + ': 没有效果');
    for (const e of a.effects) {
      if (e.t === 'status' && !statusDefOf(content, e.id)) errs.push(a.id + ': 引用了不存在的状态 ' + e.id);
      if (e.t === 'status' && e.chance !== undefined && (e.chance <= 0 || e.chance > 1)) errs.push(a.id + ': 几率越界');
      if (e.t === 'damage' && e.kind === 'fixed' && !(e.value && e.value > 0)) errs.push(a.id + ': 固定伤害缺 value');
    }
  }
  for (const [key, st] of content.statuses) {
    if (key !== st.id) errs.push(st.id + ': 注册键与 id 不一致');
    if (st.id === GUARD_ID) errs.push(st.id + ': 与内置防御重名');
  }
  return errs;
}
