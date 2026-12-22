/** EXP-REALM-03 candidate data only. The canonical realm ID is spirit, never deity. */
import { NASCENT } from './nascent.ts';

/** Preparation thresholds for REALM-04; no player growth or old effects are changed here. */
export const NASCENT_CULT_NEED = Object.freeze([
  0, NASCENT.cultNeedAfter, 13000, 14000, 15000, 16000, 17000, 18000, 19000, 20000
] as const);
export function nascentCultNeedOf(layer: number): number {
  if (!Number.isInteger(layer) || layer < 1 || layer > 9) throw new Error('invalid_nascent_layer');
  return NASCENT_CULT_NEED[layer]!;
}

export const SPIRIT = Object.freeze({
  version: 'spirit-v1' as const,
  from: Object.freeze({ version: 1 as const, realmId: 'nascent' as const, layer: 9 }),
  to: Object.freeze({ version: 1 as const, realmId: 'spirit' as const, layer: 1 }),
  cultRequired: nascentCultNeedOf(9),
  cultNeedAfter: 24000,
  midStones: 120,
  successRate: 0.55,
  failureLossRate: 0.2,
  recoveryDays: 2,
  materials: Object.freeze([
    Object.freeze({ itemId: '天门石屑', quantity: 3 }),
    Object.freeze({ itemId: '地脉乳', quantity: 6 }),
    Object.freeze({ itemId: '雷音石', quantity: 6 })
  ]),
  sources: Object.freeze([
    Object.freeze({ itemId: '天门石屑', enemyKey: 'gd_gate_guard', locationId: 'gd_ridge_gate' }),
    Object.freeze({ itemId: '地脉乳', enemyKey: 'gd_vein_wyrm', locationId: 'gd_ridge_vein' }),
    Object.freeze({ itemId: '雷音石', enemyKey: 'gd_echo_wraith', locationId: 'gd_bell_gorge' })
  ]),
  recoveryHint: '恢复两个世界日，补齐材料与中品灵石，并重新蓄满修为后再试。'
});

export type SpiritRefusal = 'invalid_snapshot' | 'invalid_request' | 'invalid_context' | 'wrong_owner'
  | 'invalid_receipt' | 'stale_request' | 'future_request' | 'sequence_exhausted' | 'already_completed'
  | 'expansion_off' | 'wrong_stage' | 'invalid_grade' | 'not_alive' | 'busy' | 'weak' | 'recovering'
  | 'cultivation_not_full' | 'nascent_receipt_required' | 'stones_required' | 'materials_required';

export const SPIRIT_REFUSAL_TEXT: Readonly<Record<SpiritRefusal, string>> = Object.freeze({
  invalid_snapshot: '突破记录不完整，未进行结算。', invalid_request: '突破请求格式无效，未进行结算。',
  invalid_context: '突破时间或开关无效，未进行结算。', wrong_owner: '不能使用别人的突破凭据。',
  invalid_receipt: '化神突破回执不完整，未进行结算。', stale_request: '这次请求已过期，请刷新突破准备。',
  future_request: '尝试序号尚未到达，请刷新突破准备。', sequence_exhausted: '突破序号已达上限，未进行结算。',
  already_completed: '本人的化神突破已经完成，请刷新境界记录。', expansion_off: '化神突破尚未开放。',
  wrong_stage: '只有元婴九层圆满才可准备化神突破。', invalid_grade: '原金丹品质记录无效，未进行结算。',
  not_alive: '当前身体状态不能突破。', busy: '请先结束当前事务。', weak: '请先恢复虚弱状态。',
  recovering: '上次化神突破的气机尚未平复，请恢复后再试。',
  cultivation_not_full: '请重新蓄满元婴九层所需修为。',
  nascent_receipt_required: '缺少本人有效的元婴突破成功记录，未进行结算。',
  stones_required: `请补齐 ${SPIRIT.midStones} 块中品灵石；不自动兑换或消耗其他品级。`,
  materials_required: '请补齐天门石屑、地脉乳与雷音石。'
});
