import type { GameState, GameEvent, Player } from '../types.ts';
import { CH3_FOUNDATION, CH3_FOUNDATION_LAYERS, foundationAdvanceCostOf, foundationCultNeedOf } from '../data/ch3-foundation.ts';
import { canChangeStones, changeStones } from '../stone-wallet.ts';
import { latestBreakthroughReceipt } from './receipt.ts';
import { ITEMS, LOCATIONS } from '../world-data.ts';
import { CH3_FOUNDATION_ENEMY_DEFS } from '../data/ch3-foundation-region.ts';
import { itemCount, removeItem } from '../store.ts';
import { trainingRefusal } from '../training-place.ts';
import { foundationPreparationView } from './foundation-view.ts';
import { compileFoundationPolicy } from './foundation-policy.ts';
import { foundationReadiness, type FoundationPreparation } from './foundation-preparation.ts';
import { hasAdvancedStage, playerStage } from './player-stage.ts';
import { goldenCoreEnabled } from './golden-gate.ts';
import { advanceGoldenLayer, attemptGoldenCore, goldenViewOf, type GoldenSelection } from './golden-action.ts';
import { cultivationName } from './stage.ts';
import type { FoundationPreparationView } from '../../shared/foundation-view.ts';
import { expandedViewOf } from './expanded-action.ts';
import { advancePlayerEventMonths, lifespanBreakthroughNote, playerAgeViewOf } from '../age-lifespan.ts';

export function blockersOf(p: Player): FoundationPreparation['blockers'] {
  return [
    ...(p.hp < p.hpMax * .25 || !p.arts.length ? ['not_alive' as const] : []),
    ...(p.flags.battle || p.flags.journey || p.flags.secretRealm?.run ? ['busy' as const] : []),
    ...(trainingRefusal(p, 'quiet') ? ['wrong_location' as const] : [])
  ];
}
function preparationOf(p: Player): FoundationPreparation {
  return {
    stage: playerStage(p), cultivation: p.cult,
    inventory: Object.fromEntries(CH3_FOUNDATION.materials.map(m => [m.itemId, itemCount(p, m.itemId)])),
    blockers: blockersOf(p)
  };
}
/** 一种晋升材料从哪里来：登记在筑基档敌人掉落里的地点（只写区域内来源；不暗示别处没有） */
function materialSourceLine(itemId: string): string {
  const where = [...new Set(CH3_FOUNDATION_ENEMY_DEFS.filter(d => d.drop === itemId).flatMap(d => d.locs))].map(l => LOCATIONS[l]?.name ?? l);
  return where.length ? itemId + '：' + where.join('、') + '一带的野物身上。' : itemId + '：见区域内的野物。';
}
const LAYER_BLOCKER_TEXT = { busy: '当前正忙，请先结束手头事务。', not_alive: '当前状态无法突破。', wrong_location: '请到可闭关的地点准备突破。' } as const;
/** 筑基二至九层：只看修为蓄满与当下状态，不耗材料、无概率；九层修满后停住（结丹未开放）。 */
function advancedLayerView(p: Player, submitId: string): FoundationPreparationView {
  const stage = playerStage(p), layer = stage.layer, full = p.cult >= p.cultNeed;
  const base: FoundationPreparationView = { title: '筑基晋升', stageLabel: cultivationName(stage), status: 'unavailable', message: '', conditions: [] };
  const cond = { key: 'cultivation', label: '修为', detail: p.cult + ' / ' + p.cultNeed, satisfied: full };
  if (layer >= CH3_FOUNDATION_LAYERS.maxLayer) {
    return { ...base, conditions: [cond], message: full ? '筑基九层修为已经圆满。结丹尚未开放，路在前头，眼下只能稳住根基。' : '筑基九层修为尚未圆满，继续修炼即可。结丹尚未开放。' };
  }
  const next = cultivationName({ version: 1, realmId: 'foundation', layer: layer + 1 });
  const cost = foundationAdvanceCostOf(layer)!;
  const conditions = [cond, { key: 'stones', label: '下品灵石', detail: p.stones + ' / ' + cost.stones, satisfied: p.stones >= cost.stones },
    ...cost.materials.map(m => ({ key: 'material:' + m.itemId, label: m.itemId, detail: itemCount(p, m.itemId) + ' / ' + m.quantity, satisfied: itemCount(p, m.itemId) >= m.quantity }))];
  const sources = cost.materials.map(m => materialSourceLine(m.itemId));
  if (!full) return { ...base, conditions, sources, status: 'blocked', message: '修为尚未蓄满，继续修炼；蓄满后补齐所列灵石与材料，可在此晋升' + next + '。' };
  if (conditions.some(c => !c.satisfied)) return { ...base, conditions, sources, status: 'blocked', message: '修为已满，还差所列灵石或材料；材料的来路见下方说明。未消耗资源。' };
  const blockers = blockersOf(p);
  if (blockers.length) return { ...base, conditions, status: 'blocked', message: blockers.map(b => LAYER_BLOCKER_TEXT[b]).join(' ') };
  return { ...base, conditions, sources, status: 'ready', message: '准备已齐全。晋升确定成功；确认后才消耗所列灵石与材料。',
    action: { label: '确认晋升' + next, value: { type: 'breakthrough', id: submitId } } };
}
const catalogue = () => Object.fromEntries(CH3_FOUNDATION.materials.map(m => [m.itemId, { name: Object.hasOwn(ITEMS, m.itemId) ? m.itemId : '' }]));
export function foundationViewOf(p: Player, world?: GameState['world']) {
  const stage = playerStage(p);
  const expanded = expandedViewOf(p, world);
  if (expanded) return expanded;
  if (stage.realmId === 'golden' && !goldenCoreEnabled()) return {
    title: '金丹晋升', stageLabel: cultivationName(stage), status: 'unavailable' as const,
    message: '金丹晋升尚未开放，已有境界与回执保持不变。', conditions: [],
    ...(p.flags.goldenCore?.receipt ? { receiptText: p.flags.goldenCore.receipt.text } : {})
  };
  /* 开关只控制新结算入口；已有金丹档在关闭态展示境界和原回执。 */
  if (goldenCoreEnabled() && (stage.realmId === 'golden' || (stage.realmId === 'foundation' && stage.layer === 9))) return goldenViewOf(p, world);
  if (!(stage.realmId === 'qi' && stage.layer === 9) && !hasAdvancedStage(p)) return null;
  const b = p.flags.chapter2?.breakthrough;
  if (hasAdvancedStage(p)) {
    return { ...advancedLayerView(p, String(b?.attemptSeq ?? 0)), ...(b?.receipt ? { receiptText: b.receipt.text } : {}) };
  }
  const view = foundationPreparationView(preparationOf(p), { revision: CH3_FOUNDATION.revision, materials: CH3_FOUNDATION.materials }, p.cultNeed, catalogue(),
    { type: 'breakthrough', id: String(b?.attemptSeq ?? 0) });
  return { ...view, conditions: view.conditions.map(c => c.item ? {...c, sources: [
      ...(p.visited.yaopu ? ['回春药铺 · 陈药师公开货单：'+c.item+'每份'+ITEMS[c.item].price+'下品灵石。'] : []),
      ...CH3_FOUNDATION_ENEMY_DEFS.filter(d=>d.drop===c.item).flatMap(d=>d.locs).filter(l=>p.visited[l]).map(l=>LOCATIONS[l].name+'一带的野物身上。')
    ].filter((s,i,a)=>a.indexOf(s)===i)} : c), ...(b?.receipt ? { receiptText: b.receipt.text } : {}),
    sources: ['公开购材：回春药铺陈药师，' + CH3_FOUNDATION.materials.map(m => m.itemId + '每份' + ITEMS[m.itemId].price + '下品灵石').join('、') + '。', '野外获取：黑水泽水蛭与毒瘴蟾产泽灵苔；苍岭妖化山魈与守穴蟒产下品妖丹。'] };
}

/** Called only through the original breakthrough action, inside Runtime's original world transaction. */
export function attemptFoundation(state: GameState, events: GameEvent[], expected: number, selected: { breakPill?: string; protectPill?: string } & GoldenSelection): void {
  const p = state.player, b = p.flags.chapter2?.breakthrough, seq = b?.attemptSeq ?? 0;
  const emit = (text: string, success = false) => events.push({ t: success ? 'epic' : 'sys', text, actor: p.id, loc: p.loc, audience: 'self', memo: success });
  if (!Number.isSafeInteger(expected) || expected < 0) { emit('冲关请求已失效，请刷新准备面板。'); return; }
  if (expected !== seq) {
    const receipt = latestBreakthroughReceipt(p);
    if (expected === seq - 1 && receipt) emit('冲关进度已更新；上次冲关回执：' + receipt.text, receipt.success);
    else emit('冲关进度已更新，请先查看最近回执。');
    return;
  }
  if (!goldenCoreEnabled() && playerStage(p).realmId === 'golden') { emit('金丹晋升尚未开放，已有境界与回执保持不变。'); return; }
  if (goldenCoreEnabled() && hasAdvancedStage(p)) {
    const st = playerStage(p);
    if (selected.breakPill !== undefined || selected.protectPill !== undefined) { emit('结丹与金丹晋升不选择炼气冲关丹药。'); return; }
    if (st.realmId === 'golden') { advanceGoldenLayer(state, seq, emit, events); return; }
    if (st.layer === 9) { attemptGoldenCore(state, events, seq, selected, emit); return; }
  }
  if (hasAdvancedStage(p)) { advanceFoundationLayer(state, events, seq, selected, emit); return; }
  if (selected.breakPill !== undefined || selected.protectPill !== undefined) { emit('筑基使用准备面板所列材料，不选择炼气冲关丹药。'); return; }
  if (seq >= Number.MAX_SAFE_INTEGER) { emit('尝试记录已达上限，请联系管理员。'); return; }
  const compiled = compileFoundationPolicy({ revision: CH3_FOUNDATION.revision, materials: CH3_FOUNDATION.materials }, p.cultNeed, catalogue());
  const ready = compiled.ok && foundationReadiness(preparationOf(p), compiled.policy);
  if (!ready || !ready.ready) { emit(foundationViewOf(p)?.message ?? '筑基准备尚未齐全，未消耗资源。'); return; }
  const stageBefore = playerStage(p);
  if (stageBefore.realmId !== 'qi' || stageBefore.layer !== 9) { emit('炼气九层才可首次筑基。'); return; }
  // No random roll. Every required quantity was checked against real, non-quest inventory.
  for (const cost of ready.costs) if (!removeItem(p, cost.itemId, cost.quantity)) throw new Error('foundation_inventory_changed');
  const hpBefore = p.hpMax, mpBefore = p.mpMax, atkBefore = p.atk;
  const beforeAge = playerAgeViewOf(p, state.world.day);
  p.cultivation = ready.target; // realm=9 remains a bounded legacy projection, never 10..27.
  p.cult = 0; p.cultNeed = CH3_FOUNDATION.nextCultivationRequired;
  p.hpMax += CH3_FOUNDATION.hpGrowth; p.mpMax += CH3_FOUNDATION.mpGrowth; p.atk += CH3_FOUNDATION.atkGrowth;
  p.hp = p.hpMax; p.mp = p.mpMax;
  advancePlayerEventMonths(p, state.world.day, 6);
  const lifeNote = lifespanBreakthroughNote(beforeAge, p, state.world.day);
  const record = ((p.flags.chapter2 ??= {}).breakthrough ??= {});
  const text = `筑基成功，踏入筑基一层。气血上限 ${hpBefore}→${p.hpMax}，灵力上限 ${mpBefore}→${p.mpMax}，攻伐 ${atkBefore}→${p.atk}。${lifeNote ? lifeNote + '。' : ''}已消耗${ready.costs.map(c => c.itemId + '×' + c.quantity).join('、')}。`;
  record.attemptSeq = seq + 1;
  record.receipt = { seq: seq + 1, realm: 9, at: state.now ?? 0, success: true, mode: 'perfect', loss: 0,
    ganwuBefore: record.ganwu ?? 0, ganwuAfter: record.ganwu ?? 0, pills: [], text, cultivationKind: 'foundation', policyVersion: CH3_FOUNDATION.revision };
  record.demon = false; record.streak = 0; delete record.cooldownUntilMs;
  emit(text, true); events[events.length - 1].realmRecord = { attemptSeq: seq + 1 };
  events.push({ t: 'epic', text: p.name + '气机凝成，踏入筑基境。', actor: p.id, loc: p.loc, audience: 'scene', othersOnly: true, semantic: { kind: 'breakthrough' } });
  state.acted = true;
}

/** 筑基二至九层晋升：确定成功，只改属性与阶段；故障回滚由 Runtime 的世界事务保证。 */
function advanceFoundationLayer(state: GameState, events: GameEvent[], seq: number, selected: { breakPill?: string; protectPill?: string },
  emit: (text: string, success?: boolean) => void): void {
  const p = state.player;
  if (selected.breakPill !== undefined || selected.protectPill !== undefined) { emit('筑基晋升不选择丹药。'); return; }
  const stage = playerStage(p);
  if (stage.realmId !== 'foundation') { emit('当前境界记录不支持此操作，未进行结算。'); return; }
  if (stage.layer >= CH3_FOUNDATION_LAYERS.maxLayer) { emit('筑基九层已经圆满。结丹尚未开放，不会重复结算。'); return; }
  if (seq >= Number.MAX_SAFE_INTEGER) { emit('尝试记录已达上限，请联系管理员。'); return; }
  if (p.cult < p.cultNeed) { emit('修为尚未蓄满，未消耗资源。'); return; }
  const blockers = blockersOf(p);
  if (blockers.length) { emit(blockers.map(b => LAYER_BLOCKER_TEXT[b]).join(' ')); return; }
  const cost = foundationAdvanceCostOf(stage.layer)!;
  if (!canChangeStones(p, { low: -cost.stones }) || cost.materials.some(m => itemCount(p, m.itemId) < m.quantity)) { emit('修为虽满，灵石或材料还不够，未消耗资源。'); return; }
  for (const m of cost.materials) if (!removeItem(p, m.itemId, m.quantity)) throw new Error('foundation_inventory_changed');
  if (!changeStones(p, { low: -cost.stones })) throw new Error('foundation_stones_changed');
  const next = stage.layer + 1;
  const hpBefore = p.hpMax, mpBefore = p.mpMax, atkBefore = p.atk;
  const beforeAge = playerAgeViewOf(p, state.world.day);
  p.hpMax = Math.round(p.hpMax * (1 + CH3_FOUNDATION_LAYERS.hpPct));
  p.mpMax = Math.round(p.mpMax * (1 + CH3_FOUNDATION_LAYERS.mpPct));
  p.atk += CH3_FOUNDATION_LAYERS.atkStep;
  p.hp = p.hpMax; p.mp = p.mpMax;
  p.cultivation = { version: 1, realmId: 'foundation', layer: next };
  p.cult = Math.max(0, p.cult - p.cultNeed);
  p.cultNeed = foundationCultNeedOf(next);
  if (p.cult > p.cultNeed) p.cult = p.cultNeed;
  advancePlayerEventMonths(p, state.world.day, 6);
  const lifeNote = lifespanBreakthroughNote(beforeAge, p, state.world.day);
  const name = cultivationName(p.cultivation);
  const record = ((p.flags.chapter2 ??= {}).breakthrough ??= {});
  const spent = '已消耗' + cost.materials.map(m => m.itemId + '×' + m.quantity).join('、') + '与' + cost.stones + '下品灵石。';
  const text = `晋升${name}。${spent}气血上限 ${hpBefore}→${p.hpMax}，灵力上限 ${mpBefore}→${p.mpMax}，攻伐 ${atkBefore}→${p.atk}。${lifeNote ? lifeNote + '。' : ''}${next >= CH3_FOUNDATION_LAYERS.maxLayer ? '筑基九层已成，结丹尚未开放。' : ''}`;
  record.attemptSeq = seq + 1;
  record.receipt = { seq: seq + 1, realm: 9, at: state.now ?? 0, success: true, mode: 'perfect', loss: 0,
    ganwuBefore: record.ganwu ?? 0, ganwuAfter: record.ganwu ?? 0, pills: [], text, cultivationKind: 'foundation', policyVersion: CH3_FOUNDATION.revision };
  record.demon = false; record.streak = 0; delete record.cooldownUntilMs;
  emit(text, true); events[events.length - 1]!.realmRecord = { attemptSeq: seq + 1 };
  events.push({ t: 'epic', text: p.name + '气机一转，' + name + '。', actor: p.id, loc: p.loc, audience: 'scene', othersOnly: true, semantic: { kind: 'breakthrough' } });
  state.acted = true;
}
