/** Original breakthrough Gateway only; Runtime owns fresh-read, transaction and rollback. */
import type { Player, GameState, GameEvent } from '../types.ts';
import type { FoundationPreparationView } from '../../shared/foundation-view.ts';
import { NASCENT, NASCENT_REFUSAL_TEXT } from '../data/nascent.ts';
import { SPIRIT, SPIRIT_REFUSAL_TEXT } from '../data/deity.ts';
import { expandedCultNeedOf, expandedGrowthOf } from '../data/expanded-growth.ts';
import { realmExpansionOpen, isExpandedRealm } from '../data/realm-expansion.ts';
import { nascentReadiness, planNascentBreakthrough, type NascentSnapshot } from './nascent.ts';
import { spiritReadiness, planSpiritBreakthrough, type SpiritSnapshot } from './deity.ts';
import { parseExpandedRecord, expandedRecordMatches, type ExpandedRecord } from './expanded-record.ts';
import { playerStage } from './player-stage.ts';
import { cultivationName } from './stage.ts';
import { parseGoldenRecord } from './golden-record.ts';
import { CH3_GOLDEN } from '../data/ch3-golden.ts';
import { worldDayOf } from '../cognition.ts';
import { trainingRefusal } from '../training-place.ts';
import { changeStones } from '../stone-wallet.ts';
import { itemCount, removeItem } from '../store.ts';
import { LOCATIONS } from '../world-data.ts';
import { advancePlayerEventMonths, lifespanBreakthroughNote, playerAgeViewOf } from '../age-lifespan.ts';

const INVALID = '高阶突破记录不完整或与境界不符，未进行结算。';
const OFF = '元婴、化神成长尚未开放，已有境界与回执保留。';
const dayOf = (world?: GameState['world']) => worldDayOf(world?.tick ?? 0);
function recordOf(p: Player): ExpandedRecord | undefined {
  return p.flags.expandedCultivation === undefined ? { v: 1, ownerId: p.id } : parseExpandedRecord(p.flags.expandedCultivation, p.id);
}
function snapshotOf(p: Player, r: ExpandedRecord, kind: 'nascent' | 'spirit'): NascentSnapshot & SpiritSnapshot {
  const cfg = kind === 'nascent' ? NASCENT : SPIRIT, slot = r[kind], golden = parseGoldenRecord(p.flags.goldenCore);
  return { ownerId: p.id, attemptSeq: slot?.attemptSeq ?? 0, realm: p.realm, stage: playerStage(p), goldenGrade: golden?.grade,
    cult: p.cult, cultNeed: p.cultNeed, midStones: p.flags.chapter2?.wallet?.mid ?? 0,
    inventory: Object.fromEntries(cfg.materials.map(m => [m.itemId, itemCount(p, m.itemId)])),
    alive: p.hp >= p.hpMax * .25 && p.arts.length > 0,
    busy: !!(p.flags.battle || p.flags.journey || p.flags.secretRealm?.run),
    ...(golden?.weakSince === undefined ? {} : { weakUntilDay: golden.weakSince + CH3_GOLDEN.weak.days }),
    experienceOwnerId: p.id, experience: p.flags.chapter2?.records?.experiences.find(e => e.gate === 9),
    commission: { ownerId: p.id, boardId: NASCENT.qualifyingBoard, completed: p.flags.board?.plateau?.done ?? 0 },
    receipt: slot?.receipt, nascentReceipt: r.nascent?.receipt };
}
export function expandedCultivationRefusal(p: Player, world?: GameState['world']): string {
  const stage = playerStage(p);
  if (!isExpandedRealm(stage.realmId)) return '';
  const r = recordOf(p);
  if (!r || !expandedRecordMatches(r, stage, dayOf(world))) return INVALID;
  return realmExpansionOpen() ? '' : OFF;
}
function layerRefusal(p: Player, r: ExpandedRecord, world?: GameState['world']): string {
  const s = playerStage(p), day = dayOf(world);
  if (!expandedRecordMatches(r, s, day)) return INVALID;
  if (!realmExpansionOpen()) return OFF;
  if (!isExpandedRealm(s.realmId) || s.layer >= 9) return '当前境界已到九层，请查看大境界突破准备。';
  if (!parseGoldenRecord(p.flags.goldenCore)?.grade) return '原金丹品质记录无效，未进行结算。';
  if (p.flags.battle || p.flags.journey || p.flags.secretRealm?.run) return '请先结束当前事务。';
  if (p.hp < p.hpMax * .25 || !p.arts.length) return '当前身体状态不能突破。';
  const place = trainingRefusal(p, 'quiet'); if (place) return place;
  const weak = parseGoldenRecord(p.flags.goldenCore)?.weakSince;
  if (weak !== undefined && weak + CH3_GOLDEN.weak.days > day) return '请先恢复虚弱状态。';
  if (p.cultNeed !== expandedCultNeedOf(s.realmId, s.layer) || p.cult !== p.cultNeed) return '请重新蓄满本层所需修为。';
  return '';
}
export function expandedViewOf(p: Player, world?: GameState['world']): FoundationPreparationView | null {
  const stage = playerStage(p);
  if (!isExpandedRealm(stage.realmId) && !(stage.realmId === 'golden' && stage.layer === 9)) return null;
  const r = recordOf(p), day = dayOf(world);
  const base: FoundationPreparationView = { title: '高阶修行', stageLabel: cultivationName(stage), status: 'blocked', message: '', conditions: [] };
  if (!r || !expandedRecordMatches(r, stage, day)) return { ...base, message: INVALID };
  const receiptText = r.layer?.realmId === 'spirit' ? r.layer.text : r.spirit?.receipt.text ?? r.layer?.text ?? r.nascent?.receipt.text;
  if (receiptText) base.receiptText = receiptText;
  if (isExpandedRealm(stage.realmId) && stage.layer < 9) {
    const reason = layerRefusal(p, r, world), next = cultivationName({ version: 1, realmId: stage.realmId, layer: stage.layer + 1 });
    return { ...base, title: cultivationName(stage) + '晋升', status: reason ? 'blocked' : 'ready',
      message: reason || '修为已满，确认后晋升' + next + '。本次确定成功，不另耗灵石或材料。',
      conditions: [{ key: 'cultivation', label: '修为', detail: p.cult + ' / ' + expandedCultNeedOf(stage.realmId, stage.layer), satisfied: p.cult === expandedCultNeedOf(stage.realmId, stage.layer) }],
      ...(!reason ? { action: { label: '晋升' + next, value: { type: 'breakthrough' as const, id: stage.realmId + '-layer:' + stage.layer } } } : {}) };
  }
  if (stage.realmId === 'spirit') return { ...base, title: '化神九层', status: 'unavailable', message: realmExpansionOpen() ? '化神九层已成，炼虚尚未开放。' : OFF };
  const kind = stage.realmId === 'golden' ? 'nascent' : 'spirit', cfg = kind === 'nascent' ? NASCENT : SPIRIT;
  const snap = snapshotOf(p, r, kind), context = { enabled: realmExpansionOpen(), worldDay: day };
  const missing = kind === 'nascent' ? nascentReadiness(snap, context) : spiritReadiness(snap, context);
  const reasons = missing.map(code => kind === 'nascent' ? NASCENT_REFUSAL_TEXT[code as keyof typeof NASCENT_REFUSAL_TEXT] : SPIRIT_REFUSAL_TEXT[code as keyof typeof SPIRIT_REFUSAL_TEXT]);
  const place = trainingRefusal(p, 'quiet'); if (place) reasons.push(place);
  const chance = `成功率 ${Math.round(cfg.successRate * 100)}%；成败均耗用所列材料与中品灵石。失败损失 ${Math.round(cfg.failureLossRate * 100)}% 修为，恢复 ${cfg.recoveryDays} 个世界日后可重新准备。`;
  return { ...base, title: kind === 'nascent' ? '凝婴准备' : '化神准备', status: reasons.length ? 'blocked' : 'ready',
    message: [...reasons, chance].join(' '),
    conditions: [
      { key: 'cultivation', label: '修为', detail: `${p.cult} / ${cfg.cultRequired}`, satisfied: p.cult === cfg.cultRequired && p.cultNeed === cfg.cultRequired },
      { key: 'qualification', label: kind === 'nascent' ? '历练' : '本人元婴成功记录', detail: kind === 'nascent' ? NASCENT.taskHint : '沿用本人凝婴成功回执。', satisfied: !missing.some(c => c === 'task_required' || c === 'nascent_receipt_required') },
      { key: 'stones', label: '中品灵石', detail: `${snap.midStones} / ${cfg.midStones}`, satisfied: snap.midStones >= cfg.midStones },
      ...cfg.materials.map(m => ({ key: 'material:' + m.itemId, label: m.itemId, detail: `${itemCount(p, m.itemId)} / ${m.quantity}`, satisfied: itemCount(p, m.itemId) >= m.quantity }))
    ], sources: cfg.sources.map(s => s.itemId + '：' + (LOCATIONS[s.locationId]?.name ?? s.locationId) + '一带的野物。'),
    ...(!reasons.length ? { action: { label: kind === 'nascent' ? '尝试凝婴' : '尝试化神', value: { type: 'breakthrough' as const, id: kind + ':' + snap.attemptSeq } } } : {}) };
}
function grow(p: Player, realm: 'nascent' | 'spirit', entry: boolean): string {
  const g = expandedGrowthOf(realm), hp = p.hpMax, mp = p.mpMax, atk = p.atk;
  p.hpMax = Math.round(hp * (entry ? g.entryMul : g.layerMul)); p.mpMax = Math.round(mp * (entry ? g.entryMul : g.layerMul));
  p.atk += entry ? g.entryAtk : g.layerAtk; p.hp = p.hpMax; p.mp = p.mpMax;
  return `气血上限 ${hp}→${p.hpMax}，灵力上限 ${mp}→${p.mpMax}，攻伐 ${atk}→${p.atk}。`;
}
export function attemptExpanded(state: GameState, events: GameEvent[], id: string, selection: object): void {
  const p = state.player, stage = playerStage(p), r = recordOf(p), day = dayOf(state.world);
  const emit = (text: string, success = false) => events.push({ t: success ? 'epic' : 'sys', text, actor: p.id, loc: p.loc, audience: 'self', memo: success });
  const match = /^(nascent|spirit)(-layer)?:(0|[1-9]\d{0,15})$/.exec(id);
  if (!match || !Number.isSafeInteger(Number(match[3])) || Object.keys(selection).length) { emit('请从高阶准备面板确认本次突破，未消耗资源。'); return; }
  if (!r || !expandedRecordMatches(r, stage, day)) { emit(INVALID); return; }
  const kind = match[1] as 'nascent' | 'spirit', seq = Number(match[3]);
  if (match[2]) {
    if (r.layer?.realmId === kind && r.layer.fromLayer === seq) { emit('已结算：' + r.layer.text); return; }
    if (stage.realmId !== kind || stage.layer !== seq) { emit('境界进度已更新，请刷新修行页。'); return; }
    const reason = layerRefusal(p, r, state.world); if (reason) { emit(reason); return; }
    const beforeAge = playerAgeViewOf(p, state.world.day);
    const stats = grow(p, kind, false);
    p.cultivation = { version: 1, realmId: kind, layer: seq + 1 }; p.cult = 0; p.cultNeed = expandedCultNeedOf(kind, seq + 1);
    advancePlayerEventMonths(p, state.world.day, 12);
    const lifeNote = lifespanBreakthroughNote(beforeAge, p, state.world.day);
    const text = '晋升' + cultivationName(p.cultivation) + '。' + stats + (lifeNote ? lifeNote + '。' : '');
    r.layer = { realmId: kind, fromLayer: seq, text }; p.flags.expandedCultivation = r; emit(text, true);
  } else {
    const snap = snapshotOf(p, r, kind), context = { enabled: realmExpansionOpen(), worldDay: day }, request = { ownerId: p.id, seq };
    const result = kind === 'nascent' ? planNascentBreakthrough(snap, request, context) : planSpiritBreakthrough(snap, request, context);
    if (result.kind === 'refused') { emit(result.text); return; }
    if (result.kind === 'replay') { emit('已结算：' + result.receipt.text); return; }
    const place = trainingRefusal(p, 'quiet'); if (place) { emit(place); return; }
    const plan = result.plan;
    for (const m of plan.consume) if (!removeItem(p, m.itemId, m.quantity)) throw new Error('expanded_inventory_changed');
    if (!changeStones(p, { mid: -plan.spendMid })) throw new Error('expanded_wallet_changed');
    const beforeAge = playerAgeViewOf(p, state.world.day);
    p.cultivation = plan.stageAfter; p.realm = plan.realmAfter; p.cult = plan.cultAfter; p.cultNeed = plan.cultNeedAfter;
    advancePlayerEventMonths(p, state.world.day, 12);
    const lifeNote = plan.receipt.success ? lifespanBreakthroughNote(beforeAge, p, state.world.day) : '';
    if (plan.receipt.policy === 'nascent-v1') r.nascent = { attemptSeq: plan.nextSeq, receipt: plan.receipt };
    else r.spirit = { attemptSeq: plan.nextSeq, receipt: plan.receipt };
    const stats = plan.receipt.success ? grow(p, kind, true) : '';
    p.flags.expandedCultivation = r; emit(plan.receipt.text + stats + (lifeNote ? lifeNote + '。' : ''), plan.receipt.success);
  }
  state.acted = true;
  if (events.at(-1)?.t === 'epic') events.push({ t: 'epic', text: p.name + '气机一转，踏入' + cultivationName(playerStage(p)) + '。', actor: p.id, loc: p.loc, audience: 'scene', othersOnly: true, semantic: { kind: 'breakthrough' } });
}
