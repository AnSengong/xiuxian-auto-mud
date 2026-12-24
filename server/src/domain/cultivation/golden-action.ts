/**
 * CH3-GOLDEN-CORE-01 · 结丹（雷劫）与金丹层间晋升的服务端动作。
 * 只经原 `breakthrough` 动作 / Runtime 世界事务进入；金丹开关关闭时这里的入口根本不会被路由到（见 foundation-action）。
 * 随机数从「玩家 + 尝试序号」派生，同一请求重放得到同一结果；规则本体在 ch3-golden-core / ch3-golden-tribulation（纯函数）。
 */
import type { GameState, GameEvent, Player } from '../types.ts';
import { CH3_GOLDEN, goldenAdvanceCostOf, goldenCultNeedOf, type GoldenGrade } from '../data/ch3-golden.ts';
import { drawGoldenGrade, goldenAdvanceReadiness, goldenReadiness, gradeOddsOf, type Inventory } from '../ch3-golden-core.ts';
import { TRIBULATION, resolveTribulation, tribulationFailureOf, type TribulationPrep } from '../ch3-golden-tribulation.ts';
import { canChangeStones, changeStones } from '../stone-wallet.ts';
import { tribulationWaveText } from './tribulation-presentation.ts';
import { addItem, itemCount, removeItem } from '../store.ts';
import { ruleSeed } from '../realm-records.ts';
import { worldDayOf } from '../cognition.ts';
import { blockersOf } from './foundation-action.ts';
import { acquisitionEntriesOf } from './golden-acquire.ts';
import { goldenWeakDaysLeft } from './golden-weak.ts';
import { goldenGuardianOf, guardianEntriesOf, hasPermit, isTribulationSite, onTribulationPlatform } from './golden-guardian.ts';
export { goldenGuardianOf, onTribulationPlatform };
import { playerStage } from './player-stage.ts';
import { cultivationName } from './stage.ts';
import { parseGoldenRecord, type GoldenCoreRecord } from './golden-record.ts';
import type { FoundationPreparationView, TribulationOptionsView } from '../../shared/foundation-view.ts';
import { advancePlayerEventMonths, lifespanBreakthroughNote, playerAgeViewOf } from '../age-lifespan.ts';

export interface GoldenSelection { pills?: string; talismans?: string; treasure?: string; array?: string }
const BLOCKER_TEXT = { busy: '当前正忙，请先结束手头事务。', not_alive: '当前状态无法突破。', wrong_location: '请到可闭关的地点准备突破。' } as const;

/** 渡劫的阻碍：与突破面板一致，但渡劫台与借雷坡本身就是渡劫的地方，不要求是静修处 */
function tribulationBlockers(p: Player): ReturnType<typeof blockersOf> {
  return blockersOf(p).filter((b) => b !== 'wrong_location' || !isTribulationSite(p));
}

function inventoryOf(p: Player): Inventory {
  const names = new Set<string>([...Object.values(CH3_GOLDEN.pill.itemIds), ...CH3_GOLDEN.breakthrough.materials.map(m => m.itemId),
    ...Object.keys(TRIBULATION.pills), ...Object.values(CH3_GOLDEN.tribulationItems)]);
  for (const g of Object.values(CH3_GOLDEN.advanceMaterials)) for (const m of g) names.add(m.itemId);
  return Object.fromEntries([...names].map(n => [n, itemCount(p, n)]));
}
const recordOf = (p: Player): GoldenCoreRecord | undefined => parseGoldenRecord(p.flags.goldenCore);
const dayOf = (state: GameState): number => worldDayOf(state.world?.tick ?? 0);

/** 解析选择：全部可选；非法 / 超库存 ⇒ 返回错误文本，调用方拒绝且不扣任何东西。 */
function parseSelection(p: Player, s: GoldenSelection): { ok: true; pills: string[]; talismans: number; treasure: boolean; array: boolean } | { ok: false; text: string } {
  const pills = s.pills ? s.pills.split(',').filter(Boolean) : [];
  if (new Set(pills).size !== pills.length) return { ok: false, text: '同一种丹药一次雷劫只能服一次，请带不同种类的丹药。' };
  for (const n of pills) {
    if (!Object.hasOwn(TRIBULATION.pills, n)) return { ok: false, text: '所选丹药不是渡劫丹，未进行渡劫。' };
    if (itemCount(p, n) < 1) return { ok: false, text: '所选丹药库存不足，未进行渡劫。' };
  }
  const t = s.talismans === undefined ? 0 : Number(s.talismans);
  if (!Number.isInteger(t) || t < 0 || t > 9 || itemCount(p, CH3_GOLDEN.tribulationItems.talisman) < t) return { ok: false, text: '避雷符数量有误或库存不足，未进行渡劫。' };
  const treasure = s.treasure === '1', array = s.array === '1';
  if (treasure && itemCount(p, CH3_GOLDEN.tribulationItems.treasure) < 1) return { ok: false, text: '没有雷击木护符，未进行渡劫。' };
  if (array) {
    if (itemCount(p, CH3_GOLDEN.tribulationItems.array) < 1) return { ok: false, text: '没有渡劫阵盘，未进行渡劫。' };
    if (!onTribulationPlatform(p)) return { ok: false, text: '阵盘须在渡劫台使用；这里布不开阵。未进行渡劫。' };
    if (!hasPermit(p)) return { ok: false, text: '渡劫台须先向宗主报备才能使用阵盘。未进行渡劫。' };
  }
  return { ok: true, pills, talismans: t, treasure, array };
}

/** 渡劫可选项：只列背包里真有的，护法由服务端判定 */
function tribulationOptionsOf(p: Player, world?: GameState['world']): TribulationOptionsView {
  const t = CH3_GOLDEN.tribulationItems;
  return {
    bolts: 9,
    pills: Object.entries(TRIBULATION.pills).map(([name, heal]) => ({ name, owned: Math.min(1, itemCount(p, name)), healPct: Math.round(heal * 100) })),
    talismans: { owned: itemCount(p, t.talisman), max: 9 },
    treasure: { name: t.treasure, owned: itemCount(p, t.treasure) },
    array: { name: t.array, owned: itemCount(p, t.array), atPlatform: onTribulationPlatform(p) },
    guardian: world ? goldenGuardianOf({ player: p, world }) : 'none'
  };
}

/* ---------------- 视图（准备面板） ---------------- */
/** 面板：在原视图的提示前补一句虚弱状态（有世界状态才知道剩几日） */
export function goldenViewOf(p: Player, world?: GameState['world']): FoundationPreparationView | null {
  const view = goldenViewCore(p, world);
  const left = world ? goldenWeakDaysLeft(p, world) : 0;
  return view && left > 0 ? { ...view, message: `你仍在虚弱之中（还剩 ${left} 个世界日）：修炼收益与战斗属性各 −20%。` + view.message } : view;
}
function goldenViewCore(p: Player, world?: GameState['world']): FoundationPreparationView | null {
  const stage = playerStage(p);
  const base: FoundationPreparationView = { title: '结丹', stageLabel: cultivationName(stage), status: 'unavailable', message: '', conditions: [] };
  const rec = recordOf(p), receipt = rec?.receipt ? { receiptText: rec.receipt.text } : {};
  if (stage.realmId === 'golden') return { ...goldenLayerView(p, base, String(p.flags.chapter2?.breakthrough?.attemptSeq ?? 0)), ...receipt };
  if (stage.realmId !== 'foundation' || stage.layer !== 9) return null;
  const seq = String(p.flags.chapter2?.breakthrough?.attemptSeq ?? 0);
  const inv = inventoryOf(p);
  const full = p.cult >= CH3_GOLDEN.breakthrough.cultRequired;
  const hasPill = Object.values(CH3_GOLDEN.pill.itemIds).some(n => (inv[n] ?? 0) > 0);
  const conditions = [
    { key: 'cultivation', label: '修为', detail: p.cult + ' / ' + CH3_GOLDEN.breakthrough.cultRequired, satisfied: full },
    { key: 'pill', label: '凝金丹', detail: hasPill ? '已备' : '未备', satisfied: hasPill },
    ...CH3_GOLDEN.breakthrough.materials.map(m => ({ key: 'material:' + m.itemId, label: m.itemId, detail: (inv[m.itemId] ?? 0) + ' / ' + m.quantity, satisfied: (inv[m.itemId] ?? 0) >= m.quantity }))
  ];
  const tribulation = tribulationOptionsOf(p, world);
  const acquisition = world ? acquisitionEntriesOf({ player: p, world }) : undefined;
  const extras = world ? (() => { const g = guardianEntriesOf({ player: p, world }); return { ...(acquisition ? { acquisition } : {}), permit: g.permit, guardians: g.guardians }; })() : {};
  const sources = ['凝金丹：只能请回春药铺陈药师炼制，或用宗门贡献兑换，商店不卖。', '渡劫丹（回元/养元/固脉/护心/还阳）：同样由陈药师炼制或宗门贡献兑换；一次雷劫每种只能服一次，带得越多样越稳。'];
  if (!full) return { ...base, ...receipt, conditions, sources, tribulation, ...extras, status: 'blocked', message: '筑基九层修为尚未蓄满，继续修炼。' };
  if (conditions.some(c => !c.satisfied)) return { ...base, ...receipt, conditions, sources, tribulation, ...extras, status: 'blocked', message: '修为已满，还差凝金丹或区域主材；未消耗资源。' };
  const blockers = tribulationBlockers(p);
  if (blockers.length) return { ...base, ...receipt, conditions, ...extras, status: 'blocked', message: blockers.map(b => BLOCKER_TEXT[b]).join(' ') };
  return { ...base, ...receipt, conditions, sources, tribulation, ...extras, status: 'ready',
    message: '准备已齐。雷劫共九道，分三波越来越重；不带任何手段基本扛不过。失败不会丧命，但会重伤虚弱七日、损失修为与丹药。',
    action: { label: '开始渡劫', value: { type: 'breakthrough', id: seq } } };
}
function goldenLayerView(p: Player, base: FoundationPreparationView, submitId: string): FoundationPreparationView {
  const stage = playerStage(p);
  const full = p.cult >= p.cultNeed;
  const cond = { key: 'cultivation', label: '修为', detail: p.cult + ' / ' + p.cultNeed, satisfied: full };
  const cost = goldenAdvanceCostOf(stage.layer);
  if (!cost) return { ...base, title: '金丹晋升', conditions: [cond], message: full ? '金丹九层修为已经圆满。' : '金丹九层修为尚未圆满，继续修炼即可。' };
  const mid = p.flags.chapter2?.wallet?.mid ?? 0;
  const conditions = [cond, { key: 'stones', label: '中品灵石', detail: mid + ' / ' + cost.stones, satisfied: mid >= cost.stones },
    ...cost.materials.map(m => ({ key: 'material:' + m.itemId, label: m.itemId, detail: itemCount(p, m.itemId) + ' / ' + m.quantity, satisfied: itemCount(p, m.itemId) >= m.quantity }))];
  const next = cultivationName({ version: 1, realmId: 'golden', layer: stage.layer + 1 });
  const head = { ...base, title: '金丹晋升', conditions };
  if (!full) return { ...head, status: 'blocked', message: '修为尚未蓄满，继续修炼。' };
  if (conditions.some(c => !c.satisfied)) return { ...head, status: 'blocked', message: '修为已满，还差所列中品灵石或材料；未消耗资源。' };
  const blockers = blockersOf(p);
  if (blockers.length) return { ...head, status: 'blocked', message: blockers.map(b => BLOCKER_TEXT[b]).join(' ') };
  return { ...head, status: 'ready', message: '准备已齐全。晋升确定成功；确认后才消耗所列中品灵石与材料。', action: { label: '确认晋升' + next, value: { type: 'breakthrough', id: submitId } } };
}

/* ---------------- 动作 ---------------- */
type Emit = (text: string, success?: boolean) => void;
const bump = (state: GameState, p: Player, seq: number, rec: GoldenCoreRecord, ok: boolean, text: string): void => {
  const b = ((p.flags.chapter2 ??= {}).breakthrough ??= {});
  b.attemptSeq = seq + 1;
  rec.receipt = { seq: seq + 1, text, success: ok, at: state.now ?? 0 };
  p.flags.goldenCore = rec;
};
function rngOf(p: Player, seq: number): () => number {
  let x = ruleSeed(`${p.id}:golden:${seq}:${CH3_GOLDEN.revision}`) | 0;
  return () => { x = x + 0x6D2B79F5 | 0; let t = Math.imul(x ^ x >>> 15, 1 | x); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}

/** 筑基九层 → 金丹一层：雷劫。成功抽品质；失败不死（气血 1、虚弱、扣修为、丹药与一半主材耗尽）。 */
export function attemptGoldenCore(state: GameState, events: GameEvent[], seq: number, selected: GoldenSelection, emit: Emit): void {
  const p = state.player, stage = playerStage(p);
  if (stage.realmId !== 'foundation' || stage.layer !== 9) { emit('只有筑基九层才可结丹。'); return; }
  if (seq >= Number.MAX_SAFE_INTEGER) { emit('尝试记录已达上限，请联系管理员。'); return; }
  const inv = inventoryOf(p);
  const ready = goldenReadiness({ stage, cultivation: p.cult, inventory: inv });
  if (!ready.ok) { emit(goldenViewOf(p)?.message || '结丹准备尚未齐全，未消耗资源。'); return; }
  const blockers = tribulationBlockers(p);
  if (blockers.length) { emit(blockers.map(b => BLOCKER_TEXT[b]).join(' ')); return; }
  if (p.hp < p.hpMax * 0.9) { emit('气血未复，先歇息再渡劫；未消耗资源。'); return; }
  const sel = parseSelection(p, selected);
  if (!sel.ok) { emit(sel.text); return; }
  const prep: TribulationPrep = { hp: p.hp, hpMax: p.hpMax, pills: sel.pills, talismans: sel.talismans, treasure: sel.treasure, array: sel.array, guardian: goldenGuardianOf(state) };
  const rng = rngOf(p, seq);
  const result = resolveTribulation(prep, rng);
  /* 先扣：主材（失败会退一半）、所选辅助物（符只扣实际用到的；护符 / 阵盘一次性）、实际服下的渡劫丹、凝金丹（取资格判定里最高品阶） */
  const pillName = CH3_GOLDEN.pill.itemIds[ready.pill];
  const spend: [string, number][] = [...CH3_GOLDEN.breakthrough.materials.map(m => [m.itemId, m.quantity] as [string, number]), [pillName, 1],
    ...result.pillsUsed.map(n => [n, 1] as [string, number]), [CH3_GOLDEN.tribulationItems.talisman, result.talismansUsed],
    ...(sel.treasure ? [[CH3_GOLDEN.tribulationItems.treasure, 1] as [string, number]] : []), ...(sel.array ? [[CH3_GOLDEN.tribulationItems.array, 1] as [string, number]] : [])];
  for (const [name, n] of spend) if (n > 0 && !removeItem(p, name, n)) throw new Error('golden_inventory_changed');
  const day = dayOf(state), rec: GoldenCoreRecord = { ...(recordOf(p) ?? { v: 1 as const, at: day }) };
  delete rec.guardian;   /* 护法预约只管这一次渡劫 */
  const used = (result.pillsUsed.length ? '服下' + result.pillsUsed.join('、') + '；' : '') + (result.talismansUsed ? '用了避雷符×' + result.talismansUsed + '；' : '');
  if (!result.success) {
    const f = tribulationFailureOf(p.cult);
    p.hp = f.hp; p.cult = f.cultivation;
    advancePlayerEventMonths(p, state.world.day, 12);
    for (const m of f.materialsKept) addItem(p, m.itemId, m.quantity);   /* 失败留下一半主材 */
    rec.weakSince = day; rec.failures = (rec.failures ?? 0) + 1;
    const text = `雷劫第${result.boltsSurvived + 1}道没能扛住。${used}你被劈得气血只剩一线，虚弱七日，修为折损，凝金丹已耗尽；留下的主材${f.materialsKept.map(m => m.itemId + '×' + m.quantity).join('、') || '无'}。人没事，可以再准备。`;
    const presentation = tribulationWaveText(result) + '\n' + text;
    bump(state, p, seq, rec, false, presentation);
    emit(presentation);
    state.acted = true;
    return;
  }
  const odds = gradeOddsOf(ready.pill, p.root, result.hardBolts);
  const grade: GoldenGrade = drawGoldenGrade(odds, rng());
  const g = CH3_GOLDEN.grades[grade];
  const hpBefore = p.hpMax, mpBefore = p.mpMax, atkBefore = p.atk;
  const beforeAge = playerAgeViewOf(p, state.world.day);
  p.hpMax = Math.round(p.hpMax * 1.08 ** 9 * g.layer1Mul); p.mpMax = Math.round(p.mpMax * 1.08 ** 9 * g.layer1Mul); p.atk += 18;
  p.hp = p.hpMax; p.mp = p.mpMax;
  p.cultivation = { version: 1, realmId: 'golden', layer: 1 };
  p.cult = 0; p.cultNeed = goldenCultNeedOf(1);
  advancePlayerEventMonths(p, state.world.day, 12);
  const lifeNote = lifespanBreakthroughNote(beforeAge, p, state.world.day);
  rec.grade = grade; rec.at = day; delete rec.weakSince;
  const text = `九道天雷尽数扛下。${used}金丹凝成，品质：${g.label}。气血上限 ${hpBefore}→${p.hpMax}，灵力上限 ${mpBefore}→${p.mpMax}，攻伐 ${atkBefore}→${p.atk}。${lifeNote ? lifeNote + '。' : ''}踏入金丹一层。`;
  const presentation = tribulationWaveText(result) + '\n' + text;
  bump(state, p, seq, rec, true, presentation);
  emit(presentation, true);
  events.push({ t: 'epic', text: p.name + '渡过九道天雷，金丹成了。', actor: p.id, loc: p.loc, audience: 'scene', othersOnly: true, semantic: { kind: 'breakthrough' } });
  state.acted = true;
}

/** 金丹一至八层：确定成功，耗中品灵石与区域材料；成长按金丹品质。 */
export function advanceGoldenLayer(state: GameState, seq: number, emit: Emit, events: GameEvent[]): void {
  const p = state.player, stage = playerStage(p), rec = recordOf(p);
  if (stage.realmId !== 'golden') { emit('当前境界记录不支持此操作，未进行结算。'); return; }
  if (!rec?.grade) { emit('金丹记录缺失，未进行结算。'); return; }
  if (seq >= Number.MAX_SAFE_INTEGER) { emit('尝试记录已达上限，请联系管理员。'); return; }
  const cost = goldenAdvanceCostOf(stage.layer);
  if (!cost) { emit('金丹九层已经圆满，不会重复结算。'); return; }
  const ready = goldenAdvanceReadiness({ layer: stage.layer, cultivation: p.cult >= p.cultNeed ? goldenCultNeedOf(stage.layer) : p.cult, midStones: p.flags.chapter2?.wallet?.mid ?? 0, inventory: inventoryOf(p) });
  if (!ready.ok) { emit(goldenViewOf(p)?.message || '条件未齐，未消耗资源。'); return; }
  const blockers = blockersOf(p);
  if (blockers.length) { emit(blockers.map(b => BLOCKER_TEXT[b]).join(' ')); return; }
  if (!canChangeStones(p, { mid: -cost.stones })) { emit('中品灵石不足，未消耗资源。'); return; }
  for (const m of cost.materials) if (!removeItem(p, m.itemId, m.quantity)) throw new Error('golden_inventory_changed');
  if (!changeStones(p, { mid: -cost.stones })) throw new Error('golden_stones_changed');
  const g = CH3_GOLDEN.grades[rec.grade], next = stage.layer + 1;
  const hpBefore = p.hpMax, mpBefore = p.mpMax, atkBefore = p.atk;
  const beforeAge = playerAgeViewOf(p, state.world.day);
  p.hpMax = Math.round(p.hpMax * g.hpGrow); p.mpMax = Math.round(p.mpMax * g.hpGrow); p.atk += g.atkStep;
  p.hp = p.hpMax; p.mp = p.mpMax;
  p.cultivation = { version: 1, realmId: 'golden', layer: next };
  p.cult = Math.max(0, p.cult - p.cultNeed); p.cultNeed = goldenCultNeedOf(next);
  if (p.cult > p.cultNeed) p.cult = p.cultNeed;
  advancePlayerEventMonths(p, state.world.day, 12);
  const lifeNote = lifespanBreakthroughNote(beforeAge, p, state.world.day);
  const name = cultivationName(p.cultivation);
  const text = `晋升${name}。已消耗${cost.materials.map(m => m.itemId + '×' + m.quantity).join('、')}与${cost.stones}中品灵石。气血上限 ${hpBefore}→${p.hpMax}，灵力上限 ${mpBefore}→${p.mpMax}，攻伐 ${atkBefore}→${p.atk}。${lifeNote ? lifeNote + '。' : ''}`;
  bump(state, p, seq, { ...rec }, true, text);
  emit(text, true);
  events.push({ t: 'epic', text: p.name + '气机一转，' + name + '。', actor: p.id, loc: p.loc, audience: 'scene', othersOnly: true, semantic: { kind: 'breakthrough' } });
  state.acted = true;
}
