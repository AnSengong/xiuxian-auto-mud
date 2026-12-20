import { compileFoundationPolicy, type FoundationCatalogue } from './foundation-policy.ts';
import { foundationReadiness, type FoundationPreparation } from './foundation-preparation.ts';
import { cultivationName, parseCultivationStage } from './stage.ts';
import type { FoundationPreparationView, FoundationSubmitAction } from '../../shared/foundation-view.ts';

const BLOCKERS = { busy: '当前正忙，请先结束手头事务。', not_alive: '当前状态无法突破。', wrong_location: '请到可闭关的地点准备突破。' } as const;

/** All numbers and qualification come from server rules. Merely opening the view writes nothing. */
export function foundationPreparationView(state: FoundationPreparation, recipe: unknown, cultivationRequired: unknown,
  catalogue: FoundationCatalogue, submit?: FoundationSubmitAction): FoundationPreparationView {
  const stage = parseCultivationStage(state.stage);
  const base: FoundationPreparationView = { title: '筑基准备', stageLabel: stage ? cultivationName(stage) : '境界资料待核对', status: 'unavailable', message: '', conditions: [] };
  const compiled = compileFoundationPolicy(recipe, cultivationRequired, catalogue);
  if (!compiled.ok) return { ...base, message: '突破准备配置尚不可用，请稍后再来。' };
  const result = foundationReadiness(state, compiled.policy);
  if (!result.ready && result.reason === 'invalid_state') return { ...base, message: '修炼资料待核对，未进行突破或消耗。' };
  if (!result.ready && result.reason === 'invalid_policy') return { ...base, message: '突破准备配置尚不可用，请稍后再来。' };
  if (!result.ready && result.reason === 'requires_qi_nine') return { ...base, message: '炼气九层才可准备首次筑基。' };
  const conditions = [
    { key: 'realm', label: '境界', detail: cultivationName(stage!), satisfied: true },
    { key: 'cultivation', label: '修为', detail: `${state.cultivation} / ${compiled.policy.cultivationRequired}`, satisfied: state.cultivation >= compiled.policy.cultivationRequired },
    ...compiled.policy.materials.map(m => {
      const held = Object.hasOwn(state.inventory, m.itemId) ? state.inventory[m.itemId] : 0;
      // A blocked state may not have passed inventory validation in the evaluator.
      const valid = Number.isSafeInteger(held) && held >= 0;
      return { key: 'material:' + m.itemId, item: m.itemId, label: catalogue[m.itemId].name, detail: valid ? `${held} / ${m.quantity}` : '库存待核对', satisfied: valid && held >= m.quantity };
    })
  ];
  if (!result.ready) {
    return { ...base, conditions, status: 'blocked', message: result.reason === 'blocked'
      ? result.blockers.map(b => BLOCKERS[b]).join(' ')
      : '准备尚未齐全，补足所列修为与材料后再来。未消耗资源。' };
  }
  const actionValid = submit?.type === 'breakthrough' && typeof submit.id === 'string' && /^(0|[1-9]\d{0,15})$/.test(submit.id) && Number.isSafeInteger(Number(submit.id));
  return { ...base, conditions, status: 'ready', message: actionValid
    ? '准备已齐全。本次突破确定成功；确认后才消耗所列材料。'
    : '准备已齐全，突破入口尚未开放。',
    ...(actionValid ? { action: { label: '确认筑基', value: { type: 'breakthrough' as const, id: submit!.id } } } : {}) };
}
