/**
 * 秘境简报自检（纯函数，返回错误列表；空 = 合格）。
 *
 * 人写的、AI 写的简报都先过这一关（运行时注册表与离线工具 tools/realm-brief-check.mts 共用）。
 * 已知物品 / 地点由调用方注入 —— 本模块不 import 世界数据，于是离线工具与规则层都能用，且不成环。
 */
import { ELEMENTS } from '../battle/types.ts';
import type { RealmBrief, RealmEnemyBrief, RealmTextPools } from './types.ts';
import { riddleProblems } from './riddles.ts';

export interface BriefContext {
  /** 已有物品（ITEMS 里的名字）；本简报 materials 里的会自动算已知 */
  itemExists: (name: string) => boolean;
  /** 地点是否存在、它的 realmEntry 是什么（不给 ⇒ 不查地点） */
  locationEntry?: (id: string) => { exists: boolean; realmEntry?: string };
  /** 宗门职责名是否存在（entryDepartment 用；不给 ⇒ 不查） */
  departmentExists?: (department: string) => boolean;
}

const STYLES = new Set(['brute', 'grind', 'regen', 'swift']);
const USES = new Set(['forge', 'alchemy', 'spirit', 'clue']);
const TEXT_KEYS: readonly (keyof RealmTextPools)[] = ['enter', 'gather', 'chest', 'spring', 'guardian', 'elite', 'boss', 'clear', 'defeat', 'leave'];
const PLACEHOLDER = /\{([a-z]+)\}/g;
const ALLOWED_PLACEHOLDERS = new Set(['realm', 'foe', 'item']);

export const BRIEF_LIMITS = Object.freeze({
  nodesMin: 4, nodesMax: 8, normalMax: 6, dailyMax: 10, nameMax: 12, loreMax: 300, lineMax: 160
});

const isInt = (x: unknown, lo: number, hi: number): x is number => typeof x === 'number' && Number.isInteger(x) && x >= lo && x <= hi;
const nonEmpty = (x: unknown, max: number): x is string => typeof x === 'string' && x.trim().length > 0 && x.length <= max;

function enemyErrors(e: RealmEnemyBrief | undefined, label: string, known: (n: string) => boolean): string[] {
  if (!e || typeof e !== 'object') return [label + ': 缺少敌人定义'];
  const out: string[] = [];
  if (!nonEmpty(e.name, BRIEF_LIMITS.nameMax + 4)) out.push(label + ': 名字须为 1~16 字');
  if (!Array.isArray(e.styles) || e.styles.some((s) => !STYLES.has(s))) out.push(label + ': 打法只能取 brute / grind / regen / swift');
  if (Array.isArray(e.styles) && e.styles.includes('grind') && e.grindMove !== 'venom' && e.grindMove !== 'mist') out.push(label + ': 缠斗须指定 grindMove = venom 或 mist');
  if (!(ELEMENTS as readonly string[]).includes(e.element)) out.push(label + ': 五行须为 metal / wood / water / fire / earth');
  if (e.drop !== undefined && e.drop !== null && !known(e.drop)) out.push(label + ': 掉落「' + e.drop + '」不是已知物品');
  for (const k of ['defBonus', 'resBonus'] as const) if (e[k] !== undefined && !isInt(e[k], 0, 5)) out.push(label + ': ' + k + ' 须为 0~5 的整数');
  if (e.fleeMalus !== undefined && !(typeof e.fleeMalus === 'number' && e.fleeMalus >= 0 && e.fleeMalus <= 0.3)) out.push(label + ': fleeMalus 须在 0~0.3');
  return out;
}

export function validateRealmBrief(b: RealmBrief, ctx: BriefContext): string[] {
  const out: string[] = [];
  if (!b || typeof b !== 'object') return ['简报不是对象'];
  const tag = (b.key ?? '?') + ' · ';
  if (typeof b.key !== 'string' || !/^[a-z][a-z0-9_]{1,23}$/.test(b.key)) out.push(tag + 'key 须为 2~24 位小写英文 / 数字 / 下划线，字母开头');
  if (!nonEmpty(b.name, BRIEF_LIMITS.nameMax)) out.push(tag + 'name 须为 1~' + BRIEF_LIMITS.nameMax + ' 字');
  if (!nonEmpty(b.lore, BRIEF_LIMITS.loreMax)) out.push(tag + 'lore 须为 1~' + BRIEF_LIMITS.loreMax + ' 字');
  if (!Array.isArray(b.levels) || b.levels.length !== 2 || !isInt(b.levels[0], 1, 9) || !isInt(b.levels[1], 1, 9) || b.levels[0] > b.levels[1]) {
    out.push(tag + 'levels 须为 [下限, 上限]，炼气 1~9 层且下限不大于上限');
  }
  if (!isInt(b.danger, 1, 5)) out.push(tag + 'danger 须为 1~5 的整数');

  /* 入口：固定地点（entryLoc）或本宗职责地点（entryDepartment），二选一 */
  const hasLoc = typeof b.entryLoc === 'string' && !!b.entryLoc, hasDept = typeof b.entryDepartment === 'string' && !!b.entryDepartment;
  if (hasLoc === hasDept) out.push(tag + 'entryLoc 与 entryDepartment 须且只能给一个');
  else if (hasDept) {
    if (ctx.departmentExists && !ctx.departmentExists(b.entryDepartment!)) out.push(tag + '宗门职责「' + b.entryDepartment + '」不存在');
  } else if (ctx.locationEntry) {
    const at = ctx.locationEntry(b.entryLoc!);
    if (!at.exists) out.push(tag + '入口地点「' + b.entryLoc + '」不存在');
    else if (at.realmEntry !== b.key) out.push(tag + '入口地点的 realmEntry（' + (at.realmEntry ?? '无') + '）没有指向本秘境');
  }

  /* 材料：先登记，后面的掉落才认得 */
  const own = new Set<string>();
  for (const [i, m] of (b.materials ?? []).entries()) {
    const l = tag + 'materials[' + i + ']';
    if (!m || !nonEmpty(m.name, BRIEF_LIMITS.nameMax)) { out.push(l + ': 名字须为 1~' + BRIEF_LIMITS.nameMax + ' 字'); continue; }
    if (own.has(m.name)) out.push(l + ': 重名「' + m.name + '」');
    if (ctx.itemExists(m.name)) out.push(l + ': 「' + m.name + '」已是现有物品，不要重复定义（直接在 loot 里引用即可）');
    own.add(m.name);
    if (!USES.has(m.use)) out.push(l + ': use 须为 forge / alchemy / spirit / clue');
    if (!isInt(m.price, 0, 100000)) out.push(l + ': price 须为非负整数（下品灵石）');
    if (!nonEmpty(m.desc, 120)) out.push(l + ': desc 须为 1~120 字');
  }
  const known = (n: string) => own.has(n) || ctx.itemExists(n);

  /* 敌人 */
  const en = b.enemies;
  if (!en || !Array.isArray(en.normal) || en.normal.length < 1 || en.normal.length > BRIEF_LIMITS.normalMax) {
    out.push(tag + 'enemies.normal 须有 1~' + BRIEF_LIMITS.normalMax + ' 种');
  } else {
    en.normal.forEach((e, i) => out.push(...enemyErrors(e, tag + 'normal[' + i + ']', known)));
  }
  out.push(...enemyErrors(en?.elite, tag + 'elite', known), ...enemyErrors(en?.boss, tag + 'boss', known));
  const names = [...(en?.normal ?? []), en?.elite, en?.boss].filter(Boolean).map((e) => e!.name);
  if (new Set(names).size !== names.length) out.push(tag + '敌人名字有重复');

  /* 掉落 */
  const loot = b.loot;
  if (!loot || !Array.isArray(loot.gather) || !loot.gather.length) out.push(tag + 'loot.gather 至少一项');
  if (!loot || !Array.isArray(loot.chest) || !loot.chest.length) out.push(tag + 'loot.chest 至少一项');
  for (const n of [...(loot?.gather ?? []), ...(loot?.chest ?? [])]) if (!known(n)) out.push(tag + '掉落「' + n + '」不是已知物品');
  if (loot?.rare) {
    if (!known(loot.rare.item)) out.push(tag + '稀有掉落「' + loot.rare.item + '」不是已知物品');
    if (!isInt(loot.rare.minRealm, 1, 9)) out.push(tag + 'rare.minRealm 须为 1~9');
    if (!(typeof loot.rare.chance === 'number' && loot.rare.chance > 0 && loot.rare.chance <= 0.5)) out.push(tag + 'rare.chance 须在 (0, 0.5]');
  }

  /* 可选项 */
  if (b.nodes !== undefined && (!Array.isArray(b.nodes) || !isInt(b.nodes[0], BRIEF_LIMITS.nodesMin, BRIEF_LIMITS.nodesMax)
    || !isInt(b.nodes[1], BRIEF_LIMITS.nodesMin, BRIEF_LIMITS.nodesMax) || b.nodes[0] > b.nodes[1])) {
    out.push(tag + 'nodes 须为 [' + BRIEF_LIMITS.nodesMin + '~' + BRIEF_LIMITS.nodesMax + '] 内的区间');
  }
  if (b.daily !== undefined && !isInt(b.daily, 1, BRIEF_LIMITS.dailyMax)) out.push(tag + 'daily 须为 1~' + BRIEF_LIMITS.dailyMax);
  if (b.open !== undefined) {
    const o = b.open;
    const ok = o?.kind === 'always'
      || (o?.kind === 'periodic' && isInt(o.everyDays, 2, 60) && isInt(o.openDays, 1, 59) && o.openDays < o.everyDays)
      || (o?.kind === 'event' && nonEmpty(o.hook, 40));
    if (!ok) out.push(tag + 'open 须为 always / periodic(everyDays>openDays) / event(hook)');
  }
  for (const k of TEXT_KEYS) {
    const pool = b.text?.[k];
    if (pool === undefined) continue;
    if (!Array.isArray(pool) || !pool.length) { out.push(tag + 'text.' + k + ' 给了就不能是空数组'); continue; }
    for (const line of pool) {
      if (!nonEmpty(line, BRIEF_LIMITS.lineMax)) { out.push(tag + 'text.' + k + ' 有一句为空或超过 ' + BRIEF_LIMITS.lineMax + ' 字'); continue; }
      for (const m of line.matchAll(PLACEHOLDER)) if (!ALLOWED_PLACEHOLDERS.has(m[1]!)) out.push(tag + 'text.' + k + ' 用了未知占位 {' + m[1] + '}');
    }
  }
  /* ★ C2-89：筑基线索须是本简报自己的 clue 类材料（只给线索不给功法）；自带的题逐道自检 */
  if (b.clue !== undefined && !(b.materials ?? []).some((m) => m.name === b.clue && m.use === 'clue')) {
    out.push(tag + 'clue「' + b.clue + '」须是本简报 materials 里 use = clue 的一样');
  }
  if (b.riddles !== undefined) {
    if (!Array.isArray(b.riddles) || b.riddles.length > 60) out.push(tag + 'riddles 须是至多 60 道的数组');
    else b.riddles.forEach((r, i) => { for (const p of riddleProblems(r)) out.push(tag + 'riddles[' + i + '] ' + p); });
  }
  return out;
}
