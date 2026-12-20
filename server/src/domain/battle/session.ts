import {observeSchoolRound} from '../ch3-school-runtime.ts';
/**
 * C2-91 战斗会话（D-282 / D-285）—— 一人同时一场，存在 `player.flags.battle`。
 *
 * ## 为什么挂在玩家存档上，而不是另建一张表
 *
 * runtime 把「玩家行 + 事件 + 世界」放在**同一个事务**里落盘，失败整体回滚（审计 P1-03）。
 * 战斗记录放在玩家身上 ⇒ 天然与「扣符箓 / 扣灵力 / 发奖励 / 掉血」同成同败：
 *   · 出招 → 结算 → 存档：一次 `battle_cmd` 就是一次 runAction，一个事务；
 *   · 奖励只发一次：结算与删除记录在同一次变更里，落盘失败就一起回滚，重试也只会再结算一次；
 *   · 刷新 / 掉线 / 服务端重启：记录随玩家行读回（`parseBattleRecord` 闭集校验），从当前回合续。
 *
 * ## 防重复出招
 *
 * 每次出招必须带 `battleId` + `turn`（= 当前回合号）。重复点击 / 网络重发的那一次回合号已经过时 ⇒
 * 拒绝且什么都不动；旧战斗残留的请求因为 `battleId` 不符也不会落到新战斗上。
 *
 * ## 30 分钟无指令 ⇒ 自动打完（D-282 第 3 条）
 *
 * 不跑后台定时器：玩家下一次任何请求进 Gateway 时，先看 `lastAt` 是否超时，超时就按「自动」把这场打完并结算，
 * 然后再处理他这次的动作。没注入 `now`（parity / 规则测试）⇒ 不判超时。
 */
import type { Action, GameEvent, GameState, Player, WorldState } from '../types.ts';
import { removeItem } from '../store.ts';
/* ★ C2-64：小比的对手是本宗 NPC —— 战斗面板与人物列表共用 T-198 的出口名（称呼或真名） */
import { displayNameOf } from '../acquaintance.ts';
import type {
  BattleEnd, BattleEvent, BattleRules, BattleState, Command, CommandBlock, CommandOption, Unit
} from './types.ts';
import { ELEMENTS } from './types.ts';
import { commandOptions, createBattle, effectiveStats, hitChance, planEnemyIntent, resolveRound, SAFETY_ROUND_CAP } from './engine.ts';
import { ELEMENT_EDGE, ELEMENT_NAME, elementEdge, weakAgainst } from './elements.ts';
import { battleContent } from './content.ts';
import { narrate } from './narrate.ts';
import { intentView } from './enemy.ts';

export const BATTLE_IDLE_AUTO_MS = 30 * 60 * 1000;

export type BattleMeta = Record<string, string | number | boolean>;

export interface BattleRecord {
  v: 1;
  id: string;
  /** 入口种类（结算函数的登记键）：hunt / fight / trial / duel / realm … */
  kind: string;
  /** 入口自己的结算参数（野物 key、事件 id 之类）——会话层不读 */
  meta: BattleMeta;
  startedAt: number;
  /** 最近一次出招时刻（超时判据） */
  lastAt: number;
  /** 打完恢复到开打前（小比之类）；不给 = 不恢复 */
  restore?: { hp: number; mp: number };
  state: BattleState;
  /** Public narration already emitted by this session; display-only, never read by rules. */
  roundHistory?: BattleRoundRecord[];
}
export interface BattleRoundRecord { turn: number; lines: { t: string; text: string }[] }

/** 入口的结算：打完（任何结局）时**恰好调用一次**，记录已从玩家身上摘下 */
export type BattleSettler = (state: GameState, events: GameEvent[], rec: BattleRecord, end: BattleEnd, rand: () => number) => void;
/** 入口的普攻文风（野物文案池之类）；返回 undefined = 用事实句 */
export type BattleFlavor = (rec: BattleRecord, side: 'player' | 'enemy', hit: boolean) => string | undefined;

const SETTLERS = new Map<string, BattleSettler>();
const FLAVORS = new Map<string, BattleFlavor>();
const YIELDS = new Map<string, (state: GameState, rec: BattleRecord) => boolean>();
/** Explicit entry-owned yield permission; other kinds retain engine flee probability. */
export function registerBattleYield(kind: string, guard: (state: GameState, rec: BattleRecord) => boolean): void { YIELDS.set(kind, guard); }

export function registerBattleKind(kind: string, settle: BattleSettler, flavor?: BattleFlavor): void {
  SETTLERS.set(kind, settle);
  if (flavor) FLAVORS.set(kind, flavor); else FLAVORS.delete(kind);
}

export function activeBattle(p: Player): BattleRecord | undefined {
  return p.flags.battle;
}

/* ================= 开打 ================= */

export interface BattleSpec {
  kind: string;
  meta?: BattleMeta;
  player: Unit;
  enemy: Unit;
  rules: BattleRules;
  seed: number;
  /** 打完把气血 / 灵力恢复到开打前（只许配合非致死） */
  restoreAfter?: boolean;
  /** 注入的随机源（一键打完的入口才给；只影响开打时定第一回合意图） */
  rand?: () => number;
}

/** 开一场。已有一场在打 ⇒ 抛错（入口应先被 Gateway 拦下，走到这里就是 bug） */
export function startBattle(state: GameState, spec: BattleSpec): BattleRecord {
  const p = state.player;
  if (p.flags.battle) throw new Error('startBattle: already in battle');
  if (spec.restoreAfter && spec.rules.lethal) throw new Error('startBattle: restoreAfter requires non-lethal rules');
  if (spec.rules.tournamentInitiative && spec.kind !== 'ch3_tournament') throw new Error('startBattle: tournament initiative requires tournament kind');
  if (spec.rules.tournamentInitiative && (!rulesOk(spec.rules) || spec.rules.lethal)) throw new Error('startBattle: invalid tournament rules');
  const at = state.now ?? 0;
  const rec: BattleRecord = {
    v: 1,
    id: 'b' + (spec.seed >>> 0).toString(36) + '-' + at.toString(36) + '-' + state.world.tick.toString(36),
    kind: spec.kind,
    meta: { ...(spec.meta ?? {}) },
    startedAt: at,
    lastAt: at,
    ...(spec.restoreAfter ? { restore: { hp: p.hp, mp: p.mp } } : {}),
    state: planEnemyIntent(createBattle(spec.player, spec.enemy, spec.rules, spec.seed), battleContent(), spec.rand)
  };
  p.flags.battle = rec;
  return rec;
}

/* ================= 出招 ================= */

const COMMANDS = new Set(['attack', 'defend', 'flee', 'auto', 'ability']);

/** Action → 引擎指令。格式不对 ⇒ undefined */
export function commandOfAction(a: Action): Command | undefined {
  const n = a.name;
  if (!n || !COMMANDS.has(n)) return undefined;
  if (n === 'ability') return a.id ? { t: 'ability', id: a.id } : undefined;
  return { t: n as 'attack' | 'defend' | 'flee' | 'auto' };
}

export type SubmitResult =
  | { ok: true; ended?: BattleEnd }
  | { ok: false; reason: 'no_battle' | 'stale' | 'bad_command' | CommandBlock };

/** G6 opt-in lifecycle; ordinary battle kinds keep their original session path. */
interface TournamentDriver {
  submit(state:GameState,events:GameEvent[],input:{cmd?:Command}):SubmitResult;
  idle(state:GameState,events:GameEvent[],rec:BattleRecord):boolean;
}
let TOURNAMENT_DRIVER:TournamentDriver|undefined;
export function tournamentDriver(driver:TournamentDriver):void { TOURNAMENT_DRIVER=driver; }

/** 把一回合的结果落到玩家身上：气血 / 灵力同步，用掉的物品**真实**扣背包 */
export function applyToPlayer(p: Player, s: BattleState, evs: readonly BattleEvent[]): void {
  p.hp = s.player.hp;
  /* 法宝蓄的灵力只在交手时多出来；回到身上不超过自己的上限 */
  p.mp = Math.min(p.mpMax, s.player.mp);
  for (const e of evs) if (e.t === 'item_used' && e.unit === 'player') removeItem(p, e.item, 1);
}

function finish(state: GameState, events: GameEvent[], rec: BattleRecord, end: BattleEnd, rand: () => number = Math.random): void {
  const p = state.player;
  delete p.flags.battle;
  SETTLERS.get(rec.kind)?.(state, events, rec, end, rand);
  if (rec.restore) { p.hp = rec.restore.hp; p.mp = rec.restore.mp; }
}

function oneRound(state: GameState, events: GameEvent[], rec: BattleRecord, cmd: Command, collect?: BattleEvent[], rand?: () => number): SubmitResult {
  const content = battleContent();
  const beforeSchoolRound=rec.state;
  const r = resolveRound(rec.state, cmd, content, rand);
  if (!r.ok) return { ok: false, reason: r.reason };
  const p = state.player;
  const fl = FLAVORS.get(rec.kind);
  const narrated = narrate({
    state: r.state, content, loc: p.loc, actor: p.id, headers: !r.state.player.auto,
    ...(fl ? { flavor: (side, hit) => fl(rec, side, hit) } : {})
  }, r.events);
  events.push(...narrated);
  // Persist the same public text so refreshing never fabricates or loses a recent round.
  if (!rec.state.player.auto) (rec.roundHistory ??= []).push({ turn: beforeSchoolRound.round, lines: narrated.map(({ t, text }) => ({ t, text })) });
  collect?.push(...r.events);
  rec.state = r.state;
  observeSchoolRound(state,rec,beforeSchoolRound,cmd,r.events);
  rec.lastAt = state.now ?? rec.lastAt;
  applyToPlayer(p, r.state, r.events);
  if (r.state.ended) { finish(state, events, rec, r.state.ended, rand); return { ok: true, ended: r.state.ended }; }
  return { ok: true };
}

/**
 * 玩家出一招。`battleId` / `turn` 不符 ⇒ `stale`（重复点击、旧页面），什么都不动；
 * 指令不合法 ⇒ 原因原样返回，什么都不扣。
 */
export function submitCommand(state: GameState, events: GameEvent[], input: { battleId?: string; turn?: number; cmd?: Command }): SubmitResult {
  const rec = state.player.flags.battle;
  if (!rec) return { ok: false, reason: 'no_battle' };
  if (input.battleId !== rec.id || input.turn !== rec.state.round) return { ok: false, reason: 'stale' };
  if (!input.cmd) return { ok: false, reason: 'bad_command' };
  if(rec.kind==='ch3_tournament'&&rec.meta.g6Lifecycle===true)return TOURNAMENT_DRIVER?.submit(state,events,input)??{ok:false,reason:'bad_command'};
  const yieldGuard = YIELDS.get(rec.kind);
  if (input.cmd.t === 'flee' && yieldGuard) {
    if (!yieldGuard(state, rec)) return { ok: false, reason: 'bad_command' };
    finish(state, events, rec, 'player_fled');
    return { ok: true, ended: 'player_fled' };
  }
  // 玩家主动托管与一键交手共用整场结算；先校验场次/回合，旧请求不能接管新战斗。
  if (input.cmd.t === 'auto') return { ok: true, ended: runAuto(state, events) };
  return oneRound(state, events, rec, input.cmd);
}

/**
 * 按「自动」把眼前这一场一路打完并结算（一键打完的入口、30 分钟超时共用）。
 * `collect` 收引擎的原始事件（入口要据此给旧接口拼摘要）。返回结局。
 */
export function runAuto(state: GameState, events: GameEvent[], collect?: BattleEvent[], rand?: () => number): BattleEnd | undefined {
  const p = state.player;
  const rec = p.flags.battle;
  if (!rec) return undefined;
  let end: BattleEnd | undefined;
  for (let i = 0; i < SAFETY_ROUND_CAP && p.flags.battle; i++) {
    let r = oneRound(state, events, rec, { t: 'auto' }, collect, rand);
    /* 自动指令总能具体化成普攻 / 抽身；万一被拒（内容配置坏了）就退防御，绝不死循环 */
    if (!r.ok) r = oneRound(state, events, rec, { t: 'defend' }, collect, rand);
    if (!r.ok) break;
    if (r.ended) end = r.ended;
  }
  if (p.flags.battle) { end = 'round_limit'; finish(state, events, rec, end, rand); }
  return end;
}

/** 超时 ⇒ 按「自动」打完并结算。返回是否发生了 */
export function autoFinishIfIdle(state: GameState, events: GameEvent[]): boolean {
  const rec = state.player.flags.battle;
  if(rec?.kind==='ch3_tournament'&&rec.meta.g6Lifecycle===true)return TOURNAMENT_DRIVER?.idle(state,events,rec)??false;
  const now = state.now;
  if (!rec || now === undefined || now - rec.lastAt < BATTLE_IDLE_AUTO_MS) return false;
  const p = state.player;
  events.push({ t: 'sys', text: '你迟迟没有出手，身体按着本能把这一架打完了。', loc: p.loc, actor: p.id, audience: 'self' });
  runAuto(state, events);
  return true;
}

/** 交手中只许：出招、看一眼 */
export function battleAllows(a: Action): boolean {
  return a.type === 'battle_cmd' || a.type === 'look';
}

/* ================= 展示视图（服务端算好，前端原样渲染 —— 铁律 6） ================= */

export const BLOCK_TEXT: Record<CommandBlock, string> = {
  unknown: '不认得这一招', not_carried: '没有带在身上', mp: '灵力不够', cooldown: '还在回气',
  no_item: '用完了', banned: '这里不许用', no_flee: '这一场不能退', ended: '已经分出结果'
};

export interface BattleOptionView {
  key: string;
  action: { name: string; id?: string };
  name: string;
  ok: boolean;
  reason?: string;
  mp?: number;
  cooldownLeft?: number;
  itemLeft?: number;
  source?: string;
  /** ★ D-COMBAT-DEPTH-01：这一招此刻的命中率（%）；必中的招给 `sure`（引擎同式，前端只显示不推算） */
  hit?: number;
  sure?: true;
  /** 逃跑此刻的成功率（%）：只在引擎真按几率判的入口给（认输 / 退场不给） */
  flee?: number;
  /** 五行克制对手：伤害加成（%） */
  edge?: number;
}

/** 首战教学提示：只在新号第一场（逐回合）的头几个回合显示；刷新不变（跟着战斗记录的 meta.teach） */
export const BATTLE_TEACH_TIP = '首战提示：留意「对手动向」——那是对手下一步的动静。看到蓄势、连击、毒或妖雾，就想想是守、是躲，还是把招式留到它露破绽的时候。首战有保护：气血见底时你会本能抽身（不一定走得掉）。';
const TEACH_TIP_ROUNDS = 3;

export interface BattleView {
  id: string;
  kind: string;
  turn: number;
  auto: boolean;
  /** 还有多少秒会被自动打完 */
  autoInSec: number;
  /** 同一件事的人话（前端原样显示，不自己换算分钟） */
  autoHint: string;
  /** `statusTurns`：同一批状态带剩余回合（`statuses` 只有名字，旧端照旧读它） */
  me: { hp: number; hpMax: number; mp: number; mpMax: number; shield: number; statuses: string[]; statusTurns?: { name: string; left: number }[] };
  foe: { name: string; hpPct: number; condition: string; shield: number; statuses: string[]; statusTurns?: { name: string; left: number }[]; elementText?: string; intent?: { text: string; hint?: string } };
  options: BattleOptionView[];
  /** 首战教学提示（见 BATTLE_TEACH_TIP） */
  tip?: string;
  roundHistory?: BattleRoundRecord[];
}

function conditionOf(pct: number): string {
  if (pct >= 80) return '气息尚稳';
  if (pct >= 50) return '带了伤';
  if (pct >= 20) return '伤得不轻';
  return '摇摇欲坠';
}

function optionView(o: CommandOption): BattleOptionView {
  const key = o.cmd.t === 'ability' ? 'ability:' + o.cmd.id : o.cmd.t;
  const v: BattleOptionView = {
    key, name: o.name, ok: o.ok,
    action: o.cmd.t === 'ability' ? { name: 'ability', id: o.cmd.id } : { name: o.cmd.t }
  };
  if (o.reason) v.reason = BLOCK_TEXT[o.reason];
  if (o.mp !== undefined) v.mp = o.mp;
  if (o.cooldownLeft !== undefined) v.cooldownLeft = o.cooldownLeft;
  if (o.itemLeft !== undefined) v.itemLeft = o.itemLeft;
  if (o.source) v.source = o.source;
  return v;
}

export function battleViewOf(p: Player, now: number, world?: WorldState): BattleView | null {
  const rec = p.flags.battle;
  if (!rec) return null;
  const content = battleContent();
  const s = rec.state;
  /* ★ C2-64：meta 带 npcId（小比）时对手按出口名显示 —— 不认识的人不该在面板里露真名 */
  /* 切磋里与另一位玩家的存档快照对阵时，meta.npcId 存的是对方玩家 id：它不是 NPC，查不到出口名，
     不能拿 id 当名字显示；只有真是本世界 NPC 的才按出口名显示，其余一律用对手单位自己的名字。 */
  const foeNpcId = rec.meta['npcId'];
  const shownName = typeof foeNpcId === 'string' && world && rec.meta['mirror'] !== true ? displayNameOf(world, p, foeNpcId) : undefined;
  const foeName = shownName && shownName !== foeNpcId ? shownName : s.enemy.name;
  const names = (u: Unit) => u.statuses.filter((x) => x.id !== 'guard').map((x) => content.statuses.get(x.id)?.name ?? x.id);
  const turns = (u: Unit) => u.statuses.filter((x) => x.id !== 'guard').map((x) => ({ name: content.statuses.get(x.id)?.name ?? x.id, left: x.left }));
  const shield = (u: Unit) => u.shields.reduce((n, x) => n + x.amount, 0);
  const pct = s.enemy.hpMax > 0 ? Math.round((s.enemy.hp / s.enemy.hpMax) * 100) : 0;
  /* ★ D-COMBAT-DEPTH-01：玩家做决定要的几个数 —— 命中 / 逃跑几率与五行克制，全部由服务端按引擎同式给（铁律 6） */
  const hitPct = Math.round(hitChance(s.player, s.enemy, content) * 100);
  const fleePct = Math.round(effectiveStats(s.player, content).flee * 100);
  const fleeRolled = s.rules.allowFlee && !YIELDS.has(rec.kind) && !(rec.kind === 'ch3_tournament' && rec.meta['g6Lifecycle'] === true);
  const decorate = (o: BattleOptionView, cmd: CommandOption['cmd']): BattleOptionView => {
    if (cmd.t === 'flee') return fleeRolled ? { ...o, flee: fleePct } : o;
    const a = cmd.t === 'ability' ? content.abilities.get(cmd.id) : undefined;
    if (cmd.t !== 'attack' && a?.target !== 'enemy') return o;
    const edge = a?.element && a.effects.some((e) => e.t === 'damage') && elementEdge(a.element, s.enemy.element) > 0 ? Math.round(ELEMENT_EDGE * 100) : 0;
    /* 命中 100% 不下发（每个按钮都写「命中 100%」只是噪音）；必中的招标 sure，失手有可能时才给几率 */
    return { ...o, ...(a?.sure ? { sure: true as const } : hitPct < 100 ? { hit: hitPct } : {}), ...(edge ? { edge } : {}) };
  };
  const foeElement = s.enemy.element;
  return {
    id: rec.id, kind: rec.kind, turn: s.round, auto: s.player.auto,
    autoInSec: Math.max(0, Math.ceil((rec.lastAt + BATTLE_IDLE_AUTO_MS - now) / 1000)),
    autoHint: s.player.auto ? '已交给自动：每回合沿用上一招，伤重会抽身。' : Math.max(1, Math.ceil((rec.lastAt + BATTLE_IDLE_AUTO_MS - now) / 60000)) + ' 分钟内不出招，将按自动打完。',
    me: { hp: s.player.hp, hpMax: s.player.hpMax, mp: s.player.mp, mpMax: s.player.mpMax, shield: shield(s.player), statuses: names(s.player), statusTurns: turns(s.player) },
    foe: { name: foeName, hpPct: pct, condition: conditionOf(pct), shield: shield(s.enemy), statuses: names(s.enemy), statusTurns: turns(s.enemy),
      ...(foeElement ? { elementText: '五行属' + ELEMENT_NAME[foeElement] + ' · 畏' + ELEMENT_NAME[weakAgainst(foeElement)] } : {}),
      ...(intentView(rec.id, s) ? { intent: intentView(rec.id, s)! } : {}) },
    options: commandOptions(s, content).map((o) => decorate(optionView(o), o.cmd)).map(o => rec.kind === 'ch3_visitor_spar' && o.key === 'flee' ? { ...o, name: '认输返回' } : o),
    ...(rec.meta['teach'] === true && s.round <= TEACH_TIP_ROUNDS ? { tip: BATTLE_TEACH_TIP } : {}),
    ...(rec.roundHistory ? { roundHistory: rec.roundHistory.map(({turn,lines}) => ({turn,lines:lines.map(({t,text}) => ({t,text}))})) } : {})
  };
}

/* ================= 读档白名单（库里的值不可信：闭集校验，坏值整条丢弃） ================= */

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const isInt = (x: unknown): x is number => isNum(x) && Number.isInteger(x);
const isStr = (x: unknown): x is string => typeof x === 'string';
const numMap = (x: unknown): x is Record<string, number> => isObj(x) && Object.values(x).every(isNum);
const SOURCES = new Set(['art', 'spell', 'treasure', 'talisman', 'pill', 'enemy']);

function cmdOk(x: unknown): boolean {
  if (!isObj(x) || !isStr(x['t'])) return false;
  if (x['t'] === 'ability') return isStr(x['id']);
  return ['attack', 'defend', 'flee', 'auto'].includes(x['t']);
}

function unitOk(x: unknown, side: 'player' | 'enemy'): boolean {
  if (!isObj(x) || x['side'] !== side || !isStr(x['id']) || !isStr(x['name'])) return false;
  for (const k of ['hp', 'hpMax', 'mp', 'mpMax', 'atk', 'magic', 'def', 'res', 'acc', 'eva', 'flee']) if (!isNum(x[k])) return false;
  const d = x['dmg'];
  if (!isObj(d) || !isNum(d['variance']) || !isNum(d['bias']) || !isNum(d['min'])) return false;
  const aff = x['affinity'];
  if (!isObj(aff) || !Object.entries(aff).every(([k, v]) => (ELEMENTS as readonly string[]).includes(k) && isNum(v))) return false;
  if (x['element'] !== undefined && !(ELEMENTS as readonly string[]).includes(x['element'] as string)) return false;
  if (!Array.isArray(x['abilities']) || !x['abilities'].every(isStr)) return false;
  if (!numMap(x['items']) || !numMap(x['cooldowns']) || !numMap(x['immuneUntil'])) return false;
  if (!Array.isArray(x['statuses']) || !x['statuses'].every((s) => isObj(s) && isStr(s['id']) && isInt(s['left']) && isInt(s['appliedRound']))) return false;
  if (!Array.isArray(x['shields']) || !x['shields'].every((s) => isObj(s) && isStr(s['kind']) && isNum(s['amount']) && isInt(s['left']) && isInt(s['appliedRound']))) return false;
  if (typeof x['auto'] !== 'boolean') return false;
  if (x['lastCommand'] !== undefined && !cmdOk(x['lastCommand'])) return false;
  return true;
}

function rulesOk(x: unknown): boolean {
  if (!isObj(x) || typeof x['lethal'] !== 'boolean' || typeof x['allowFlee'] !== 'boolean') return false;
  if (x['maxRounds'] !== undefined && !(isInt(x['maxRounds']) && x['maxRounds'] > 0)) return false;
  if (x['autoFleeRatio'] !== undefined && !isNum(x['autoFleeRatio'])) return false;
  const initiative = x['tournamentInitiative'];
  if (initiative !== undefined && (!isObj(initiative) || Object.keys(initiative).length !== 3
    || !['player', 'enemy'].includes(String(initiative['first']))
    || !Number.isSafeInteger(initiative['playerAgility']) || Number(initiative['playerAgility']) < 0
    || !Number.isSafeInteger(initiative['enemyAgility']) || Number(initiative['enemyAgility']) < 0)) return false;
  const b = x['bannedSources'];
  return b === undefined || (Array.isArray(b) && b.every((s) => isStr(s) && SOURCES.has(s)));
}

export { unitOk as battleUnitOk, rulesOk as battleRulesOk, cmdOk as battleCommandOk };

export function parseBattleRecord(raw: unknown): BattleRecord | null {
  if (!isObj(raw) || raw['v'] !== 1 || !isStr(raw['id']) || !raw['id'] || !isStr(raw['kind']) || !raw['kind']) return null;
  if (!isNum(raw['startedAt']) || !isNum(raw['lastAt'])) return null;
  const meta = raw['meta'];
  if (!isObj(meta) || !Object.values(meta).every((v) => isStr(v) || isNum(v) || typeof v === 'boolean')) return null;
  const r = raw['restore'];
  if (r !== undefined && !(isObj(r) && isNum(r['hp']) && isNum(r['mp']))) return null;
  const s = raw['state'];
  if (!isObj(s) || s['v'] !== 1 || !isInt(s['round']) || (s['round'] as number) < 1 || !isInt(s['rng'])) return null;
  // Team battles belong only to an instance; never hydrate allies from a player's flags.
  if (Object.keys(s).some(k => !['v', 'round', 'rng', 'rules', 'player', 'enemy', 'enemyIntent', 'ended'].includes(k))) return null;
  if (s['ended'] !== undefined) return null;   /* 已结束的战斗不会留在存档里；留着就是坏档 */
  if (s['enemyIntent'] !== undefined && !cmdOk(s['enemyIntent'])) return null;
  if (!rulesOk(s['rules']) || !unitOk(s['player'], 'player') || !unitOk(s['enemy'], 'enemy')) return null;
  if (isObj(s['rules']) && s['rules']['tournamentInitiative'] !== undefined && raw['kind'] !== 'ch3_tournament') return null;
  const record = structuredClone(raw) as unknown as BattleRecord;
  // Legacy saves have no history. A malformed optional display cache must not erase a valid battle.
  const history = raw['roundHistory'];
  if (history !== undefined && !(Array.isArray(history) && history.length <= SAFETY_ROUND_CAP && history.every(h =>
    isObj(h) && isInt(h['turn']) && (h['turn'] as number) >= 1 && (h['turn'] as number) < (s['round'] as number) &&
    Array.isArray(h['lines']) && h['lines'].every(e => isObj(e) && ['combat','combat_hit','damage','good','bad','sys'].includes(String(e['t'])) && isStr(e['text']))))) delete record.roundHistory;
  return record;
}
