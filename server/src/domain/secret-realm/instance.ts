/**
 * 掷定一次进入（纯函数）：节点排布、每个节点的对手 / 收获 / 叙述，全在入境这一刻定好。
 * 之后刷新、断线、重复提交都只是**读**这份结果 —— 不重掷、不重发（DAOYOU-COMPARE §6「显示前已掷定」）。
 *
 * 排布口径：末节点 = 首领；倒数第二 = 精英；其余里普通守护兽至少一半，剩下的是采集 / 宝箱 / 灵泉（灵泉至多两处、不打头）。
 */
import type { EnemyDef } from '../data/enemy-tiers.ts';
import { pickOne, randInt, shuffle, type Rand } from './rng.ts';
import type { RealmDef, RealmLoot, RealmNode, RealmNodeKind, RealmRun } from './types.ts';

/** 灵泉回复上限的比例 */
export const SPRING_HEAL = 0.35;
/** 普通守护兽胜后掉落的几率（精英 / 首领必掉） */
export const NORMAL_DROP_CHANCE = 0.7;

export function fillText(line: string, vars: { realm: string; foe?: string; item?: string }): string {
  return line.replace(/\{realm\}/g, vars.realm).replace(/\{foe\}/g, vars.foe ?? '').replace(/\{item\}/g, vars.item ?? '');
}

function guardianNode(def: RealmDef, e: EnemyDef, rand: Rand): RealmNode {
  const tier = e.tier;
  const loot: RealmLoot[] = [];
  if (e.drop && (tier !== 'normal' || rand() < NORMAL_DROP_CHANCE)) loot.push({ item: e.drop, n: 1 });
  if (tier === 'boss') loot.push({ item: pickOne(rand, def.loot.chest), n: 1 });
  const d = def.danger;
  const stones = tier === 'boss' ? randInt(rand, 6, 8 + d * 4) : tier === 'elite' ? randInt(rand, 3, 4 + d * 3) : randInt(rand, 1, 2 + d * 2);
  const pool = tier === 'boss' ? def.text.boss : tier === 'elite' ? def.text.elite : def.text.guardian;
  return { kind: 'guardian', tier, enemyKey: e.key, loot, stones, text: fillText(pickOne(rand, pool), { realm: def.name, foe: e.name }) };
}

/** ★ C2-89：一次进入里出解谜节点的几率（中段三处以上、且有采集 / 宝箱可替换时；至多一处） */
export const RIDDLE_CHANCE = 0.6;
/** ★ C2-89：答错的反震（气血上限的这一比例，至少留 1 点 —— 答错不致死） */
export const RIDDLE_WRONG_HP = 0.1;

/**
 * ★ C2-89 解谜节点：从本秘境题库掷一题，选项洗牌、答案随之换算；奖励入境即定 ——
 * 身上还没有本秘境的筑基线索 ⇒ 给线索；已有 ⇒ 给本秘境的采集物两份。外加少许灵石。
 */
function riddleNode(def: RealmDef, rand: Rand, playerRealm: number, has?: (item: string) => boolean): RealmNode {
  const base = pickOne(rand, def.riddles);
  const order = shuffle(rand, base.options.map((_, i) => i));
  /* 线索若同时是宝箱稀有掉落（如兽穴的残破兽皮卷只给九层），解谜也守同一道层数门槛 */
  const rare = def.loot.rare;
  const gated = !!def.clue && rare?.item === def.clue && playerRealm < rare.minRealm;
  const clue = def.clue && !gated && !has?.(def.clue) ? def.clue : undefined;
  return {
    kind: 'riddle', loot: [clue ? { item: clue, n: 1 } : { item: pickOne(rand, def.loot.gather), n: 2 }],
    stones: randInt(rand, 2, 3 + def.danger * 2),
    text: '前方一面石壁拦住了去路，壁上刻着字。答对了，石壁后面另有东西；答错了，会被机关反震。',
    riddle: { q: base.q, options: order.map((i) => base.options[i]!), answer: order.indexOf(base.answer) }
  };
}

function plainNode(def: RealmDef, kind: Exclude<RealmNodeKind, 'guardian' | 'riddle'>, rand: Rand, playerRealm: number): RealmNode {
  if (kind === 'spring') {
    return { kind, loot: [], stones: 0, heal: SPRING_HEAL, text: fillText(pickOne(rand, def.text.spring), { realm: def.name }) };
  }
  if (kind === 'gather') {
    const item = pickOne(rand, def.loot.gather);
    return { kind, loot: [{ item, n: randInt(rand, 1, def.danger >= 3 ? 3 : 2) }], stones: 0,
      text: fillText(pickOne(rand, def.text.gather), { realm: def.name, item }) };
  }
  const item = pickOne(rand, def.loot.chest);
  const loot: RealmLoot[] = [{ item, n: 1 }];
  const rare = def.loot.rare;
  if (rare && playerRealm >= rare.minRealm && rand() < rare.chance) loot.push({ item: rare.item, n: 1 });
  return { kind, loot, stones: randInt(rand, 2, 3 + def.danger * 2),
    text: fillText(pickOne(rand, def.text.chest), { realm: def.name, item }) };
}

/**
 * ★ C2-88：中段战斗占比（向下取整、至少一场）。tools/realm-sim.mts 推演定：节点 6~8 时 0.5 让药谷二层 / 矿坑五层
 * 通关率掉 14~17 个百分点，0.4 回到第一批基线附近（±8）—— 改它只改这一处再跑推演。
 */
export const MIDDLE_FIGHT_SHARE = 0.4;

/**
 * 中段的节点种类（不含末尾精英 + 首领）。
 * 战斗占中段的 MIDDLE_FIGHT_SHARE（向下取整，至少一场）；中段有两处以上时**必有一处灵泉** ——
 * 气血逐场延续，没有灵泉的话「普通 → 精英 → 首领」连打对同层玩家几乎不可能（C2-80 模拟实测，见测试 F 组）。
 */
export function layoutMiddle(count: number, rand: Rand, allowRiddle = false): RealmNodeKind[] {
  const middle = Math.max(0, count - 2);
  const fights = Math.max(1, Math.floor(middle * MIDDLE_FIGHT_SHARE));
  const kinds: RealmNodeKind[] = Array.from({ length: Math.min(fights, middle) }, () => 'guardian');
  let springs = 0;
  if (middle >= 2 && kinds.length < middle) { kinds.push('spring'); springs++; }
  while (kinds.length < middle) {
    const r = rand();
    if (r < 0.2 && middle >= 5 && springs < 2) { kinds.push('spring'); springs++; }
    else kinds.push(r < 0.6 ? 'gather' : 'chest');
  }
  /* ★ C2-89：至多一处解谜，先替换采集、没有采集才替换宝箱（宝箱出疗伤丹，推演：顶掉宝箱会拉低连战通关率）；
     战斗与灵泉的不变量不动 */
  if (allowRiddle && middle >= 3 && rand() < RIDDLE_CHANCE) {
    const g = kinds.indexOf('gather'), j = g >= 0 ? g : kinds.indexOf('chest');
    if (j >= 0) kinds[j] = 'riddle';
  }
  shuffle(rand, kinds);
  /* 灵泉不打头（一进门就回血没有意义）：与第一个非灵泉对调 */
  if (kinds[0] === 'spring') {
    const j = kinds.findIndex((k) => k !== 'spring');
    if (j > 0) [kinds[0], kinds[j]] = [kinds[j]!, kinds[0]!];
  }
  return kinds;
}

export function rollRun(def: RealmDef, input: { id: string; day: number; playerRealm: number; rand: Rand; has?: (item: string) => boolean }): RealmRun {
  const { rand } = input;
  const count = randInt(rand, def.nodes[0], def.nodes[1]);
  const nodes: RealmNode[] = layoutMiddle(count, rand, def.riddles.length > 0).map((k) =>
    k === 'guardian' ? guardianNode(def, pickOne(rand, def.enemies.normal), rand)
      : k === 'riddle' ? riddleNode(def, rand, input.playerRealm, input.has)
        : plainNode(def, k, rand, input.playerRealm));
  nodes.push(guardianNode(def, def.enemies.elite, rand), guardianNode(def, def.enemies.boss, rand));
  return { v: 1, id: input.id, realm: def.key, day: input.day, at: 0, nodes, got: [], stones: 0 };
}
