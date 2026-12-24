/** C2-11/a/b: the only rule reader of hidden birth attributes. Pure, synchronous, no AI/IO. */
import type { Player, GameState, GameEvent } from './types.ts';
import type { BreakthroughReceipt } from './chapter2.ts';
import { BREAKTHROUGH as T, type BreakthroughMode } from './data/breakthrough.ts';
import { foundationOf } from './data/foundation.ts';
import { realmPill } from './data/realm-pills.ts';
import { hasRealmMethod, ruleSeed } from './realm-records.ts';
import { advanceCultivator, itemCount, loseCult, removeItem, statSnap, realmGainText } from './store.ts';
import { trainingRefusal } from './training-place.ts';
import { rollFate } from './data/fate.ts';
import { attemptFoundation } from './cultivation/foundation-action.ts';
import { cultivationAccessRefusal } from './cultivation/stage-access.ts';
import { advancePlayerEventMonths, lifespanBreakthroughNote, playerAgeViewOf } from './age-lifespan.ts';

export const breakthroughState = (p: Player) => ((p.flags.chapter2 ??= {}).breakthrough ??= {});
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
function legacyBirth(p: Player) {
  let seed = ruleSeed(`legacy-birth:${p.id}`);
  return rollFate(() => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) / 4294967296; });
}
/** Deterministic legacy migration; never replaces an existing birth record. */
export function ensureCultivationBirth(p: Player): void {
  if (p.realm >= 1 && !p.flags.fate) p.flags.fate = legacyBirth(p);
}
/** Reads remain pure; repository migration persists a missing legacy record on the next save. */
function birthValue(p: Player, key: 'insight' | 'resolve' | 'sense' | 'luck'): number {
  const n = p.flags.fate?.[key];
  return typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 100 ? n : legacyBirth(p)[key];
}
export function gainGanwu(p: Player, amount?: number): number {
  if (p.cultivation) return 0;
  if (p.realm < 1 || p.realm > T.cap) return 0;
  ensureCultivationBirth(p);
  const b = breakthroughState(p), before = b.ganwu ?? 0;
  const gain = amount ?? (.5 + (birthValue(p, 'insight') - 1) / 99) * (1 + foundationOf(p).insightMul);
  b.ganwu = Math.round(clamp(before + gain, 0, 100) * 100) / 100;
  return b.ganwu - before;
}
export interface BreakthroughSelection { breakPill?: string; protectPill?: string; pills?: string; talismans?: string; treasure?: string; array?: string }
/** Presentation only: retain rule/storage precision, suppress binary floating-point tails. */
export const displayGanwu = (value: number): number => Number(value.toFixed(2));
export function breakthroughMode(p: Player): BreakthroughMode {
  const ratio = p.cult / p.cultNeed;
  return ratio >= 1 && (p.flags.chapter2?.breakthrough?.ganwu ?? 0) >= 50 ? 'perfect' : ratio >= .8 ? 'normal' : 'forced';
}
/** Advice uses the preparation before settlement; random failure never invents a cause. */
export function breakthroughPreparationHint(p: Player): string {
  if (p.flags.chapter2?.breakthrough?.demon) return '心魔未清，可先问心静坐或服清心丹。';
  if (p.cult < p.cultNeed * .8) return '积累尚浅，建议先继续修炼，再考虑强行冲关。';
  if ((p.flags.chapter2?.breakthrough?.ganwu ?? 0) < 50) return p.cult >= p.cultNeed
    ? '修为已满；感悟尚可补足，可通过本层首次阅读、请教师长或服明悟丹。重复阅读同层资料不再增加感悟。'
    : '感悟尚可补足，可阅读功法、修炼或服明悟丹。';
  if (p.cult < p.cultNeed) return '修为尚未蓄满，继续修炼能让准备更稳。';
  return '';
}
const bottleneck = (p: Player) => p.realm === 3 || p.realm === 6;
export function experienceComplete(p: Player): boolean {
  return !bottleneck(p) || (p.flags.chapter2?.records?.experiences.some(x => x.gate === p.realm && x.completed) ?? false);
}
export function breakthroughRefusal(p: Player, now: number, selection: BreakthroughSelection): string {
  if (p.realm === 0) return '凡人入道仍需学会功法、蓄满修为并服引气丹。';
  if (p.realm >= T.cap) return '第二章炼气九层封顶，筑基留待后续篇章。';
  if (!p.arts?.length) return '先学会一部引气功法。';
  if (!hasRealmMethod(p, 'accumulation')) return '先在静处阅读已学功法，记下冲关方法。';
  const place = trainingRefusal(p, 'quiet'); if (place) return place;
  if (p.hp < p.hpMax * .25) return '气息太虚，先歇息恢复再冲关。';
  if (p.cult < p.cultNeed * .6) return '火候未到可尝试冲关的阶段，先继续修炼。';
  if (!experienceComplete(p)) return p.realm === 3 ? '三升四须先完成心关经历；已经完成的经历不会因失败丢失。' : '六升七须先完成药园夜巡；已经完成的经历不会因失败丢失。';
  if ((p.flags.chapter2?.breakthrough?.cooldownUntilMs ?? 0) > now) return '气机尚未平复，可先修炼、阅读或交易，稍后再冲关。';
  for (const [name, kind] of [[selection.breakPill, 'breakthrough'], [selection.protectPill, 'protect']] as const) {
    if (name === undefined) continue;
    const def = realmPill(name);
    if (!def || def.realmPill?.kind !== kind || p.realm < def.realmPill.minRealm || itemCount(p, name) < 1)
      return '所选丹药不适用或库存不足；此次没有消耗丹药。';
  }
  return '';
}
export function breakthroughChance(p: Player, selection: BreakthroughSelection = {}): number {
  const b = p.flags.chapter2?.breakthrough, mode = breakthroughMode(p), bottle = bottleneck(p);
  const progress = p.cult / p.cultNeed * 100;
  const mult = T.progressBands.find(([min]) => progress >= min)?.[1] ?? 0;
  const pill = selection.breakPill ? realmPill(selection.breakPill)?.realmPill?.value ?? 0 : 0;
  const exp = bottle && experienceComplete(p) ? T.eventBonus : 0;
  return clamp((bottle ? T.baseBottleneck : T.baseMinor)[mode] * (T.roots[p.root] ?? 1) * mult *
    (1 + (b?.ganwu ?? 0) / 400) * (b?.demon ? bottle ? .90 : .95 : 1) +
    (birthValue(p, 'luck') - 50) * .001 + pill + exp, .05, .95);
}
/** Replayable PRNG derived only from persisted player, layer and attempt sequence. */
export function attemptRoll(p: Player, seq: number, channel: 'success' | 'demon'): number {
  let x = ruleSeed(`${p.id}:${p.realm}:${seq}:${T.version}:${channel}`);
  x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
  return (x >>> 0) / 4294967296;
}
export function attemptBreakthrough(state: GameState, events: GameEvent[], expected: number, selection: BreakthroughSelection): void {
  if (state.player.realm === 9 || state.player.cultivation) { attemptFoundation(state, events, expected, selection); return; }
  const p = state.player, current = p.flags.chapter2?.breakthrough;
  const emit = (text: string, success = false) => events.push({ t: success ? 'epic' : 'sys', text,
    actor: p.id, loc: p.loc, audience: 'self', memo: true });
  if (!Number.isSafeInteger(expected) || expected < 0) { emit('冲关请求已失效，请刷新准备面板。'); return; }
  const seq = current?.attemptSeq ?? 0;
  if (expected !== seq) {
    if (expected === seq - 1 && current?.receipt) emit('上次冲关回执：' + current.receipt.text, current.receipt.success);
    else emit('冲关进度已更新，请先查看最近回执。');
    return;
  }
  const now = state.now ?? 0;
  const reason = breakthroughRefusal(p, now, selection);
  if (reason) { emit(reason); return; }
  if (seq >= Number.MAX_SAFE_INTEGER) { emit('尝试记录已达上限，请联系管理员。'); return; }
  const b = breakthroughState(p), mode = breakthroughMode(p), realm = p.realm, before = statSnap(p);
  const beforeAge = playerAgeViewOf(p, state.world.day);
  const ganwuBefore = b.ganwu ?? 0, bottle = bottleneck(p), f = foundationOf(p);
  const preparationHint = breakthroughPreparationHint(p);
  const success = attemptRoll(p, seq + 1, 'success') < breakthroughChance(p, selection);
  const pills = [selection.breakPill, selection.protectPill].filter((n): n is string => n !== undefined);
  // All guards precede any mutation. Runtime transaction persists inventory, effect, stats and receipt together.
  for (const name of pills) removeItem(p, name, 1);
  let loss = 0;
  const protectedAttempt = (b.clear?.remaining ?? 0) > 0;
  if (b.clear && --b.clear.remaining <= 0) delete b.clear;
  if (success) {
    advanceCultivator(p);
    b.ganwu = clamp(ganwuBefore + (mode === 'perfect' ? 15 : mode === 'normal' ? 5 : -10), 0, 100);
    b.demon = false; b.streak = 0; b.eventBonus = 0; delete b.cooldownUntilMs;
  } else {
    const protect = selection.protectPill ? realmPill(selection.protectPill)?.realmPill?.value ?? 0 : 0;
    loss = loseCult(p, Math.floor(p.cultNeed * T.lossRates[mode] * (1 - ganwuBefore / 300) * (1 - protect) * (1 + f.lossMul)));
    b.ganwu = Math.max(0, ganwuBefore - T.insightLoss[mode]); b.streak = (b.streak ?? 0) + 1;
    const demonChance = b.streak < 3 ? 0 : clamp(.20 + (b.streak - 3) * .10 + (bottle ? .10 : 0)
      - Math.max(0, birthValue(p, 'resolve') - 50) * .002 + f.demonPct / 100, 0, .50);
    if (!protectedAttempt && attemptRoll(p, seq + 1, 'demon') < demonChance) b.demon = true;
    b.cooldownUntilMs = now + T.cooldownSeconds[bottle ? 1 : 0] * (mode === 'forced' ? T.forcedCooldownMul : 1) * 1000;
  }
  advancePlayerEventMonths(p, state.world.day, 4);
  const lifeNote = success ? lifespanBreakthroughNote(beforeAge, p, state.world.day) : '';
  const diagnosis = preparationHint ? '此次未成；' + preparationHint : '准备仍在，此次未成。';
  const text = success ? '冲关成功。' + realmGainText(before, p) + (lifeNote ? ' ' + lifeNote + '。' : '') : `${diagnosis}修为散去 ${loss}，感悟 ${displayGanwu(ganwuBefore)}→${displayGanwu(b.ganwu)}。已学资料与完成经历保留。${b.demon ? '心魔未平，可问心静坐或服清心丹。' : ''}`;
  const receipt: BreakthroughReceipt = { seq: seq + 1, realm, at: now, success, mode, loss,
    ganwuBefore, ganwuAfter: b.ganwu, pills, text };
  b.attemptSeq = seq + 1; b.receipt = receipt; delete b.cooldownUntil; delete b.pill;
  emit(text, success);
  events[events.length - 1]!.realmRecord = { attemptSeq: receipt.seq };
  state.acted = true;
  if (success) events.push({ t: 'epic', text: p.name + '周身气机一振，境界又进了一层。', actor: p.id,
    loc: p.loc, audience: 'scene', othersOnly: true, semantic: { kind: 'breakthrough' } });
}
export function applyRealmPill(p: Player, name: string, replace: boolean): string {
  const stageReason = cultivationAccessRefusal(p);
  if (stageReason) return stageReason;
  if (p.cultivation) return '筑基后不再用炼气冲关药，未消耗。';
  const def = realmPill(name), effect = def?.realmPill;
  if (!effect || p.realm < effect.minRealm || p.realm > T.cap) return '此药目前不适用，未消耗。';
  if (effect.kind === 'breakthrough' || effect.kind === 'protect') return '在冲关面板选择此药，正式冲关时才会消耗。';
  const existing = p.flags.chapter2?.breakthrough;
  if (effect.kind === 'insight' && (existing?.ganwu ?? 0) >= 100) return '感悟已满，未消耗丹药。';
  if (effect.kind === 'clear' || effect.kind === 'cultivation') {
    const old = existing?.[effect.kind], oldEffect = old && realmPill(old.name)?.realmPill;
    const stronger = oldEffect && (effect.kind === 'clear' ? effect.uses > oldEffect.uses : effect.value > oldEffect.value);
    if (old && !stronger && !(effect.kind === 'clear' && existing?.demon)) return '已有同等或更强药力，未消耗丹药。';
    if (old && stronger && !replace) return '更高品阶将替换剩余药力；请确认替换后再服用，当前未消耗。';
  }
  if (itemCount(p, name) < 1) return '丹药库存不足，未消耗。';
  removeItem(p, name, 1);
  const b = breakthroughState(p);
  if (effect.kind === 'insight') {
    const gain = gainGanwu(p, effect.value); return `服下${name}，感悟实际增加 ${gain}。`;
  }
  if (effect.kind === 'clear') {
    // Clearing an existing demon with a weaker pill does not downgrade stronger protection.
    b.demon = false;
    const old = b.clear, oldEffect = old && realmPill(old.name)?.realmPill;
    if (!oldEffect || effect.uses > oldEffect.uses) b.clear = { name, remaining: effect.uses };
    return `服下${name}，心魔已清；清心保护剩余 ${b.clear?.remaining ?? 0} 次。`;
  }
  b.cultivation = { name, remaining: effect.uses };
  return `服下${name}，聚灵药力可用于接下来 ${effect.uses} 遍有效周天。`;
}
