/**
 * 动态奇遇：按**怪物**与**玩家强度阶**现拟（规则在 `encounter.ts`，这里只管"拟出一条 `EncounterDef`"）。
 *
 * 与手写奇遇（`data/encounters.ts`）并存、走同一套引擎：待选状态里只存 id，id = `gen:<模板>:<怪 key>`，
 * 每次由 id 重新拟出同一条定义（数值只取决于怪的强度阶 ⇒ 纯函数，存档里不存内容）。
 *
 *   · 候选：玩家强度阶 ≥ `GENERATED_ENCOUNTER_MIN_RANK`（筑基及以上；炼气阶段保持手写奇遇的节奏）、
 *     此地可探索、且此地是某只"够得着的怪"（`enemy-catalog`，阶在 [玩家阶-3, 玩家阶+1]）的现有出没地；
 *   · 模板（`TEMPLATES`，加一种 = 加一行 + 一个拟定函数）：拦路 · 对峙（explore）· 夜袭（explore、仅夜里）· 踪迹 · 遗物（仅细搜）；
 *     每种都至少有一个"不打也能了结"的选项，不拿主意按被动选项了结，永不自动开打；
 *   · 效果沿用奇遇效果闭集（灵石 / 物品 / 气血 / 修为），数值按怪的阶折算，不高于同阶狩猎的零头；
 *   · 将来的金丹及更高的怪：登记了强度阶与出没地就自动进入，不用改这里。
 */
import type { Player, WorldState } from './types.ts';
import { ENCOUNTER_REPEAT_DAYS, LOCAL_SOURCE_REPO, type EncounterDef, type EncounterEffect, type EncounterOutcome } from './data/encounters.ts';
import { tableOf } from './data/explore-tables.ts';
import { enemiesForPlayer, enemyCatalog, playerRankOf, type CatalogEnemy } from './enemy-catalog.ts';
import { ITEMS, LOCATIONS } from './world-data.ts';

export const GENERATED_ENCOUNTER_MIN_RANK = 10;
export type GeneratedTemplate = 'ambush' | 'standoff' | 'nightfall' | 'trace' | 'relic';
const ID = /^gen:(ambush|standoff|nightfall|trace|relic):(.+)$/;
/** 夜里（亥 / 子 / 丑 / 寅）—— 与 `encounter.ENCOUNTER_NIGHT_HOURS` 同值（有定向断言对齐；这里不 import 它以免成环） */
const NIGHT_HOURS: readonly number[] = [11, 0, 1, 2];

const range = (r: number, lo: number, hi: number): { min: number; max: number } => ({ min: Math.max(1, Math.round(lo)), max: Math.max(1, Math.round(hi)) });
const stones = (r: number, mul: number): EncounterEffect => ({ kind: 'stones', ...range(r, (1 + 0.5 * r) * mul, (3 + r) * mul) });
const cult = (r: number, mul: number): EncounterEffect => ({ kind: 'cult', ...range(r, r * mul, 2 * r * mul) });
const hurt = (r: number): EncounterEffect => { const q = range(r, r, 1.5 * r); return { kind: 'hp', min: -q.max, max: -q.min }; };
const out = (weight: number, log: string, effects: EncounterEffect[]): EncounterOutcome => ({ weight, log, effects });

const BASE_WEIGHT: Record<GeneratedTemplate, number> = { ambush: 1, standoff: 0.7, nightfall: 1.2, trace: 1, relic: 0.8 };
const TRIGGER: Record<GeneratedTemplate, 'explore' | 'search'> = { ambush: 'explore', standoff: 'explore', nightfall: 'explore', trace: 'search', relic: 'search' };

function defOf(tpl: GeneratedTemplate, foe: CatalogEnemy, loc: string): EncounterDef {
  const r = foe.rank, mul = foe.tier === 'elite' ? 2 : 1, where = LOCATIONS[loc]?.name ?? loc;
  const dropEffect: EncounterEffect[] = foe.drop && ITEMS[foe.drop] ? [{ kind: 'item', name: foe.drop, min: 1, max: 1 }] : [stones(r, mul)];
  const id = `gen:${tpl}:${foe.key}`;
  const source = { repo: LOCAL_SOURCE_REPO, commit: '-', path: '-', id, license: 'own', note: '规则按怪物与玩家强度阶现拟（encounter-generated），非手写内容。' };
  const head = { id, loc, trigger: TRIGGER[tpl], minRealm: 0, maxRealm: 9, weight: BASE_WEIGHT[tpl] * (foe.tier === 'elite' ? 0.5 : 1), source, ...(tpl === 'nightfall' ? { night: true as const } : {}) };
  switch (tpl) {
    case 'ambush': return {
      ...head, title: foe.name + '拦路',
      desc: `在${where}一带，${foe.name}从暗处现身，挡住了去路。`,
      choices: [
        { text: '迎战', hint: '真打一场；打赢有所得', fight: { foe: foe.key,
          win: out(1, `你放倒了${foe.name}，在它身边翻出些东西。`, [...dropEffect, cult(r, mul)]),
          lose: out(1, `${foe.name}的凶性压过了你，你只得撤出这一带。`, []) } },
        { text: '绕道', hint: '不动手；多半能避开，偶尔被惊一下', outcomes: [
          out(4, `你屏住呼吸，沿着另一条路绕开了${foe.name}。`, []),
          out(1, `绕路时被它的动静惊了一下，脚下一滑，磕了一下。`, [hurt(r)])] }
      ],
      ignore: { choice: 1 }
    };
    case 'standoff': return {
      ...head, title: '与' + foe.name + '对峙',
      desc: `${foe.name}伏在${where}不远处，没有扑上来，只是盯着你。谁先动，谁就落了下风。`,
      choices: [
        { text: '抢先出手', hint: '真打一场；占了先手，打赢有所得', fight: { foe: foe.key,
          win: out(1, `你抢在它前面出了手，放倒了${foe.name}。`, [...dropEffect, cult(r, mul)]),
          lose: out(1, `它比你想的更沉得住气，你吃了亏，只得抽身。`, []) } },
        { text: '以气势压它', hint: '不动手；压得住它就退，压不住会被反扑', outcomes: [
          out(3, `你的气息沉下去，一寸一寸压过去。${foe.name}喉咙里滚了一声，退进了暗处。`, [cult(r, 0.5 * mul)]),
          out(2, `它没吃这一套，猛地反扑了一下，你拿肩膀硬接了，退出两步。`, [hurt(r)])] },
        { text: '缓缓退开', hint: '不惹它；多半能全身而退', outcomes: [out(1, `你一步一步退出了它的视线，背后全是汗。`, [])] }
      ],
      ignore: { choice: 2 }
    };
    case 'nightfall': return {
      ...head, title: '夜里' + foe.name + '摸来',
      desc: `夜深了，${foe.name}循着气味，摸到了你在${where}歇脚的地方。`,
      choices: [
        { text: '迎战', hint: '黑里动手；打赢有所得', fight: { foe: foe.key,
          win: out(1, `你在黑里把${foe.name}放倒了，天亮才看清它留下了什么。`, [...dropEffect, cult(r, mul)]),
          lose: out(1, `黑里吃了亏，你退到了有亮的地方。`, []) } },
        { text: '点起火堆驱赶', hint: '不动手；多半能把它吓走', outcomes: [
          out(4, `火光一起，${foe.name}在外圈转了两圈，退走了。`, []),
          out(1, `火堆没拢好，溅了几点火星在你手上。`, [hurt(r)])] }
      ],
      ignore: { choice: 1 }
    };
    case 'trace': return {
      ...head, title: foe.name + '的踪迹',
      desc: `在${where}，地上留着${foe.name}新鲜的踪迹，旁边散落着它蜕下或叼来的东西。`,
      choices: [
        { text: '顺着踪迹探查', hint: '多半有所得；偶尔会惊动它', outcomes: [
          out(3, `你循着踪迹摸到它的窝边，捡到了些东西，没惊动它。`, [...dropEffect, cult(r, mul)]),
          out(2, `踪迹到半路就断了，只在泥里留下一道爪印。`, []),
          out(1, `你靠得太近，被它的动静吓退，退得急，摔了一跤。`, [hurt(r)])] },
        { text: '不去惹它', hint: '记下它的出没，悄悄退开', outcomes: [out(1, `你记下了${foe.name}的出没，悄悄退开。`, [])] }
      ],
      ignore: { choice: 1 }
    };
    case 'relic': return {
      ...head, title: foe.name + '留下的遗物',
      desc: `${where}一角，有人（或是什么东西）与${foe.name}缠斗过，地上散着断掉的家什和一只被撕开的行囊。`,
      choices: [
        { text: '仔细翻找', hint: '多半有所得；偶尔碰到残留的机关', outcomes: [
          out(3, `你把行囊里外翻了一遍，找到了些还能用的东西。`, dropEffect),
          out(2, `值钱的早被拿走了，行囊底压着几块散碎的灵石。`, [stones(r, mul)]),
          out(1, `翻到一半，行囊口弹出一道残留的禁制，擦着你的手背过去。`, [hurt(r)])] },
        { text: '捡个现成就走', hint: '不细翻；稳妥，所得少些', outcomes: [out(1, `你只拣了摊在外面的几块碎石，没去碰那只行囊。`, [stones(Math.max(1, r / 2), 1)])] }
      ],
      ignore: { choice: 1 }
    };
  }
}

/** 由 id 取回同一条定义（待选状态里存的是 id）；怪已不在目录里 ⇒ undefined（引擎会当作"那件事已经过去"） */
export function generatedEncounterById(id: string): EncounterDef | undefined {
  const m = ID.exec(id);
  if (!m) return undefined;
  const foe = enemyCatalog().find((e) => e.key === m[2]);
  return foe ? defOf(m[1] as GeneratedTemplate, foe, foe.locs[0]!) : undefined;
}

/** 此刻此地可能遇上的动态奇遇（不含时间 / 概率判定，那是引擎的事） */
export function generatedEncounterCandidates(world: WorldState, p: Player, trigger: 'explore' | 'search'): EncounterDef[] {
  if (playerRankOf(p) < GENERATED_ENCOUNTER_MIN_RANK || tableOf(p.loc) === null) return [];
  const seen = p.flags.encounterSeen ?? {};
  const list: EncounterDef[] = [];
  for (const foe of enemiesForPlayer(p)) {
    if (!foe.locs.includes(p.loc)) continue;
    for (const tpl of Object.keys(TRIGGER) as GeneratedTemplate[]) {
      const def = defOf(tpl, foe, p.loc);
      if (def.trigger === 'search' && trigger !== 'search') continue;
      if (def.night && !NIGHT_HOURS.includes(world.hour)) continue;
      if (typeof seen[def.id] === 'number' && world.day - seen[def.id]! < ENCOUNTER_REPEAT_DAYS) continue;
      list.push(def);
    }
  }
  return list;
}
