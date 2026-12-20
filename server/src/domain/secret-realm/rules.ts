/**
 * C2-80 / 81 / 82 秘境规则 —— **唯一写入口**（入境 · 深入 · 离开 · 守护兽战斗结算 · 境内拦截）。
 *
 * 存档：一次进入挂在 `player.flags.secretRealm.run`；守护兽战斗复用回合会话（`flags.battle`，kind = secret_realm）。
 * 两者都在玩家行里 ⇒ 与扣令牌 / 发收获 / 掉血同一个事务，失败整体回滚，重试只结算一次（同 battle/session 文件头）。
 *
 * 防重复：每次「深入」必须带 `id = run.id`、`name = 当前节点下标`；过时的请求一律拒绝且零写入。
 * 收获：入境时已掷定（instance.ts），这里只把掷定的东西按节点交到玩家手里 —— 当场入背包，所以「被击退不追回已得」天然成立。
 */
import type { Action, GameEvent, GameState, Player } from '../types.ts';
import { cultivationAccessRefusal, legacyContentRealmOf, meetsQiRequirement } from '../cultivation/stage-access.ts';
import { afterAction } from '../action-kernel.ts';
import { addItem, hashSeed, itemCount, removeItem } from '../store.ts';
import { startBattle, runAuto, registerBattleKind, type BattleRecord } from '../battle/session.ts';
import { playerUnit, battleModeOf } from '../battle/attributes.ts';
import { enemyUnit, fleeMalusOf } from '../battle/enemy.ts';
import type { BattleEnd, BattleRules } from '../battle/types.ts';
import { FLEE_RATIO, FLEE_SUCCESS_RATE } from '../combat.ts';
import { foundationFleeRateOf } from '../foundation-effects.ts';
import { REALM_TOKEN } from '../data/secret-realms.ts';
import { realmDef, realmEnemy } from './registry.ts';
import { fillText, rollRun, RIDDLE_WRONG_HP } from './instance.ts';
import { realmOpenState } from './open.ts';
import { entryLocOf } from './entry.ts';
import { recordStoryInvestigation } from '../story-sources.ts';
import { rememberRealmDeedSource } from './deed-source.ts';
/* 副作用登记：封印裂隙的开放钩子（读本宗封印档位） */
import './seal-rift.ts';
import { pickOne, seededRand } from './rng.ts';
import type { RealmDef, RealmLoot, RealmNode, RealmRun, SecretRealmFlags } from './types.ts';

export const REALM_BATTLE_KIND = 'secret_realm';

/**
 * 境内只许这几种动作（C2-82 锁构筑：换装 / 换主修 / 强化 / 带招 / 移动 / 赶路一律拦下）。
 * `use`（服丹药）放行：宝箱本就会掉疗伤丹，锁的是构筑，不是补给。
 */
const ALLOWED = new Set<string>(['secret_step', 'secret_leave', 'look', 'say', 'use', 'battle_cmd', 'battle_mode']);

export function activeRun(p: Player): RealmRun | undefined {
  return p.flags.secretRealm?.run;
}

export function secretRealmAllows(a: Action): boolean {
  return ALLOWED.has(a.type);
}

export function secretRealmBlockText(p: Player): string {
  const def = realmDef(activeRun(p)?.realm ?? '');
  return '你身在' + (def?.name ?? '秘境') + '之中，此时做不了这件事。要走，先「带着所得离开」。';
}

const flags = (p: Player): SecretRealmFlags => (p.flags.secretRealm ??= {});

function at(p: Player) {
  return { loc: p.loc, actor: p.id };
}

/** 今天已经进了几次（世界日换了就归零） */
export function runsToday(p: Player, realm: string, day: number): number {
  const d = p.flags.secretRealm?.daily;
  return d && d.day === day ? (d.runs[realm] ?? 0) : 0;
}

/** Shared admission debit for solo and party runs; caller owns the transaction. */
export function consumeRealmEntry(p:Player,def:RealmDef,day:number):void {
  const count=runsToday(p,def.key,day);
  if(count>=def.daily||itemCount(p,REALM_TOKEN)<1)throw Error('realm_entry_changed');
  removeItem(p,REALM_TOKEN,1);
  const f=flags(p);f.daily={day,runs:{...(f.daily?.day===day?f.daily.runs:{}),[def.key]:count+1}};
}

/** 入境资格（只读报价与提交时校验共用这一份判据）。空串 = 可以进 */
export function enterRefusal(state: GameState, def: RealmDef): string {
  const stageReason = cultivationAccessRefusal(state.player);
  if (stageReason) return stageReason;
  const p = state.player, entry = entryLocOf(def, p);
  /* 没有入口（宗门秘境而非本宗弟子）与站错地方，一律拒；不拿 undefined 去比地点 */
  if (!entry || p.loc !== entry) return '这里没有通往' + def.name + '的界口。';
  if (activeRun(p)) return '你已身在秘境之中。';
  if (p.flags.battle) return '先把眼前这一架打完。';
  if (!meetsQiRequirement(p, def.levels[0])) return def.name + '凶险，须炼气' + '一二三四五六七八九'[def.levels[0] - 1] + '层以上方可入内。';
  const open = realmOpenState(def.open, state.world, p);
  /* 事件钩子的说明本身就是一整句（「封印沉寂，裂隙紧闭」）；常驻 / 周期才在前面冠秘境名 */
  if (!open.open) return (def.open.kind === 'event' ? '' : def.name) + open.text + '。';
  if (runsToday(p, def.key, state.world.day) >= def.daily) return '今日已入' + def.name + def.daily + '次，界口要等明日才肯再开。';
  if (itemCount(p, REALM_TOKEN) < 1) return '入境须持' + REALM_TOKEN + '一枚；本宗器房可按贡献兑换。';
  return '';
}

function lootText(loot: readonly RealmLoot[], stones: number): string {
  const parts = loot.map((l) => l.item + (l.n > 1 ? '×' + l.n : ''));
  if (stones > 0) parts.push('灵石 ' + stones);
  return parts.join('、');
}

function summaryText(run: RealmRun): string {
  const s = lootText(run.got, run.stones);
  return s ? '此行所得：' + s + '。' : '此行空手而归。';
}

/** 把一个节点掷定的收获交到玩家手里（当场入背包，回执合并进本次所得） */
function grant(p: Player, run: RealmRun, node: RealmNode, events: GameEvent[]): void {
  for (const l of node.loot) {
    addItem(p, l.item, l.n);
    const had = run.got.find((g) => g.item === l.item);
    if (had) had.n += l.n; else run.got.push({ ...l });
  }
  if (node.stones > 0) { p.stones += node.stones; run.stones += node.stones; }
  const s = lootText(node.loot, node.stones);
  if (s) events.push({ t: 'good', text: '所得：' + s + '。', ...at(p), memo: true });
}

function close(p: Player): void {
  if (p.flags.secretRealm) delete p.flags.secretRealm.run;
}

function nextPrompt(p: Player, run: RealmRun, events: GameEvent[]): void {
  events.push({ t: 'sys', text: '可以继续深入（' + (run.at + 1) + ' / ' + run.nodes.length + '），也可以带着所得离开。', ...at(p) });
}

/* ================= 入境 ================= */

export function enterRealm(state: GameState, events: GameEvent[], key: string): void {
  const p = state.player;
  const def = realmDef(key);
  if (!def) { events.push({ t: 'sys', text: '不识此地。', ...at(p) }); return; }
  const refusal = enterRefusal(state, def);
  if (refusal) { events.push({ t: 'sys', text: refusal, ...at(p) }); return; }

  const day = state.world.day;
  const count = runsToday(p, def.key, day);
  const parts = [state.world.seed ?? 0, p.id, def.key, day, count] as const;
  const run = rollRun(def, {
    id: 'sr' + (hashSeed(0, 'run', ...parts) >>> 0).toString(36) + count.toString(36),
    day, playerRealm: legacyContentRealmOf(p), rand: seededRand('roll', ...parts),
    /* ★ C2-89：解谜奖励入境即定 —— 身上已有本秘境的筑基线索就改给材料 */
    has: (item) => itemCount(p, item) > 0
  });
  consumeRealmEntry(p,def,day);
  const f = flags(p);
  f.run = run;
  afterAction(state, events);
  /* 入境一句是重头戏（epic）：AI 开着时走现有事件润色改写措辞，关着 / 失败 ⇒ 这句原文 */
  events.push({ t: 'epic', text: fillText(pickOne(seededRand('enter', ...parts), def.text.enter), { realm: def.name }), ...at(p), memo: true });
  events.push({ t: 'sys', text: '秘境令已化。此行共 ' + run.nodes.length + ' 处险地，越往深处越凶；每深入一处耗精力，随时可以带着所得离开。被击退不会丢掉已得之物。', ...at(p) });
}

/* ================= 深入 ================= */

export function stepRealm(state: GameState, events: GameEvent[], action: Action): void {
  const p = state.player;
  const stageReason = cultivationAccessRefusal(p);
  if (stageReason) { events.push({ t: 'sys', text: stageReason, ...at(p) }); return; }
  const run = activeRun(p);
  if (!run) { events.push({ t: 'sys', text: '你不在秘境之中。', ...at(p) }); return; }
  if (action.id !== run.id || action.name !== String(run.at)) {
    events.push({ t: 'sys', text: '这一步已经走过了（页面可能没刷新）。', ...at(p) });
    return;
  }
  if (p.flags.battle) { events.push({ t: 'sys', text: '先把眼前这一架打完。', ...at(p) }); return; }
  const def = realmDef(run.realm);
  const node = run.nodes[run.at];
  if (!def || !node) { close(p); events.push({ t: 'sys', text: '秘境的灵流一阵紊乱，你被推回了界口。', ...at(p) }); return; }
  /* ★ C2-89：解谜节点须带作答（选项下标或 skip）；没带 ⇒ 拒绝且零写入（不扣精力、不前进） */
  const answer = node.kind === 'riddle' ? riddleAnswerOf(action.text, node) : undefined;
  if (node.kind === 'riddle' && answer === undefined) {
    events.push({ t: 'sys', text: '石壁上的题还没作答：选一个答案，或者绕过去。', ...at(p) });
    return;
  }
  afterAction(state, events);

  if (node.kind === 'guardian') { beginGuardian(state, events, def, run, node); return; }
  if (node.kind === 'riddle') { answerRiddle(p, run, node, answer!, events); return; }

  events.push({ t: node.kind === 'spring' ? 'sys' : 'good', text: node.text, ...at(p) });
  if (node.kind === 'spring' && node.heal) {
    const hp = Math.min(p.hpMax - p.hp, Math.ceil(p.hpMax * node.heal));
    const mp = Math.min(p.mpMax - p.mp, Math.ceil(p.mpMax * node.heal));
    p.hp += hp; p.mp += mp;
    events.push({ t: 'good', text: '气血 +' + hp + '，灵力 +' + mp + '。', ...at(p) });
  }
  grant(p, run, node, events);
  const investigation=recordStoryInvestigation(state,run,node);
  if(investigation)events.push({t:'good',text:investigation,...at(p),memo:true});
  run.at++;
  nextPrompt(p, run, events);
}

/** 作答的解析：'0'~'n-1' ⇒ 选项下标；'skip' ⇒ 绕过；其余 ⇒ undefined（视为没作答） */
function riddleAnswerOf(text: string | undefined, node: RealmNode): number | 'skip' | undefined {
  if (text === 'skip') return 'skip';
  if (typeof text !== 'string' || !/^\d$/.test(text)) return undefined;
  const i = Number(text);
  return node.riddle && i < node.riddle.options.length ? i : undefined;
}

/** ★ C2-89：作答一次 —— 答对给掷定的奖励；答错反震气血（至少留 1 点，不致死）；绕过无得无失。都前进一处 */
function answerRiddle(p: Player, run: RealmRun, node: RealmNode, answer: number | 'skip', events: GameEvent[]): void {
  const r = node.riddle!;
  if (answer === 'skip') {
    events.push({ t: 'sys', text: '你没有作答，贴着石壁绕了过去。', ...at(p) });
  } else if (answer === r.answer) {
    events.push({ t: 'good', text: '你答「' + r.options[answer] + '」。石壁上的字亮了一亮，机关松动，壁后露出一处暗格。', ...at(p), memo: true });
    grant(p, run, node, events);
  } else {
    const loss = Math.min(Math.max(0, p.hp - 1), Math.ceil(p.hpMax * RIDDLE_WRONG_HP));
    p.hp -= loss;
    events.push({ t: 'bad', text: '你答「' + r.options[answer] + '」。石壁上的字暗了下去，一股反震的力道撞在你胸口' + (loss > 0 ? '，气血 −' + loss : '') + '。正解是「' + r.options[r.answer] + '」。', ...at(p), memo: true });
  }
  run.at++;
  nextPrompt(p, run, events);
}

function beginGuardian(state: GameState, events: GameEvent[], def: RealmDef, run: RealmRun, node: RealmNode): void {
  const p = state.player;
  const beast = realmEnemy(node.enemyKey ?? '');
  if (!beast) { close(p); events.push({ t: 'sys', text: '前路忽然塌了，你只得退出' + def.name + '。' + summaryText(run), ...at(p) }); return; }
  /* 精英 / 首领现身是重头戏（epic → 事件润色）；普通守护兽只是一句叙述 */
  events.push({ t: node.tier === 'normal' ? 'sys' : 'epic', text: node.text, ...at(p), ...(node.tier !== 'normal' ? { memo: true } : {}), foeKind: 'beast' });
  const rules: BattleRules = { lethal: false, allowFlee: true, autoFleeRatio: FLEE_RATIO };
  const flee = Math.max(0.05, (foundationFleeRateOf(p) ?? FLEE_SUCCESS_RATE) - fleeMalusOf(beast.key));
  const rand = seededRand('fight', run.id, run.at);
  startBattle(state, {
    kind: REALM_BATTLE_KIND, rules, player: playerUnit(p, flee), enemy: enemyUnit(beast),
    meta: { runId: run.id, at: run.at, name: beast.name },
    seed: Math.floor(rand() * 0x7fffffff), rand
  });
  if (battleModeOf(p) === 'auto') { runAuto(state, events, undefined, rand); return; }
  events.push({ t: 'sys', text: '交手开始。每回合选一招；打不过可以「逃跑」——逃了便出秘境，已得之物不丢。', ...at(p) });
}

/** 守护兽战斗的结算（会话层在结局时恰好调用一次；记录已从玩家身上摘下） */
function settleGuardian(state: GameState, events: GameEvent[], rec: BattleRecord, end: BattleEnd): void {
  const p = state.player;
  const run = activeRun(p);
  const name = String(rec.meta['name'] ?? rec.state.enemy.name);
  /* 过时的战斗（实例已经结束或换了一次进入）：只报胜负，不发任何东西 */
  if (!run || rec.meta['runId'] !== run.id || rec.meta['at'] !== run.at) {
    events.push({ t: 'sys', text: '这一场与' + name + '的交手已了。', ...at(p) });
    return;
  }
  const def = realmDef(run.realm);
  const node = run.nodes[run.at]!;
  if (end !== 'player_won') {
    const line = def ? fillText(pickOne(seededRand('defeat', run.id, run.at), def.text.defeat), { realm: def.name, foe: name }) : '你被逼出了秘境。';
    events.push({ t: 'bad', text: (end === 'player_fled' ? '你抽身而退。' : '') + line, ...at(p), memo: true });
    events.push({ t: 'sys', text: summaryText(run), ...at(p) });
    close(p);
    return;
  }
  events.push({ t: 'good', text: '你击退了' + name + '。', ...at(p) });
  grant(p, run, node, events);
  run.at++;
  if (run.at >= run.nodes.length) {
    const line = def ? fillText(pickOne(seededRand('clear', run.id), def.text.clear), { realm: def.name, foe: name }) : '秘境之主已伏。';
    events.push({ t: 'epic', text: line, ...at(p), memo: true });
    events.push({ t: 'sys', text: summaryText(run), ...at(p) });
    /* ★ C2-48a：本宗首通这处秘境 ⇒ 私有回执 + 事迹来源（提交时记账，默认匿名） */
    if (def) rememberRealmDeedSource(state.world, p, def, events);
    close(p);
    return;
  }
  nextPrompt(p, run, events);
}

registerBattleKind(REALM_BATTLE_KIND, settleGuardian);

/* ================= 离开 ================= */

export function leaveRealm(state: GameState, events: GameEvent[]): void {
  const p = state.player;
  const run = activeRun(p);
  if (!run) { events.push({ t: 'sys', text: '你不在秘境之中。', ...at(p) }); return; }
  if (p.flags.battle) { events.push({ t: 'sys', text: '正在交手，走不脱；打不过可以「逃跑」。', ...at(p) }); return; }
  const def = realmDef(run.realm);
  const line = def ? fillText(pickOne(seededRand('leave', run.id, run.at), def.text.leave), { realm: def.name }) : '你退出了秘境。';
  events.push({ t: 'sys', text: line + summaryText(run), ...at(p), memo: true });
  close(p);
}
