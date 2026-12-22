/** EXP-REALM-02 candidate costs. No registration, item mutation or player activation. */
import { goldenCultNeedOf } from './ch3-golden.ts';

export const NASCENT = Object.freeze({
  version: 'nascent-v1' as const,
  from: Object.freeze({ version: 1 as const, realmId: 'golden' as const, layer: 9 }),
  to: Object.freeze({ version: 1 as const, realmId: 'nascent' as const, layer: 1 }),
  cultRequired: goldenCultNeedOf(9),
  cultNeedAfter: 12000,
  midStones: 45,
  successRate: 0.65,
  failureLossRate: 0.2,
  recoveryDays: 1,
  materials: Object.freeze([
    Object.freeze({ itemId: '天门石屑', quantity: 1 }),
    Object.freeze({ itemId: '地脉乳', quantity: 2 }),
    Object.freeze({ itemId: '蛟脊骨', quantity: 3 })
  ]),
  /** Reuse the player's private, already implemented ninth-layer verification. */
  experience: Object.freeze({ gate: 9, instanceId: 'experience:9', step: 4 }),
  qualifyingBoard: 'plateau',
  taskHint: '在烬灯原告示交付至少一份委托；已有本人的九层维护核验完成记录也可沿用。',
  sources: Object.freeze([
    Object.freeze({ itemId: '天门石屑', enemyKey: 'gd_gate_guard', locationId: 'gd_ridge_gate' }),
    Object.freeze({ itemId: '地脉乳', enemyKey: 'gd_vein_wyrm', locationId: 'gd_ridge_vein' }),
    Object.freeze({ itemId: '蛟脊骨', enemyKey: 'gd_ridge_serpent', locationId: 'gd_dragon_ridge' })
  ]),
  recoveryHint: '恢复一个世界日后，在原金丹区域补齐材料与中品灵石，并重新蓄满修为再试。'
});

export type NascentRefusal = 'invalid_snapshot' | 'invalid_request' | 'invalid_context' | 'wrong_owner'
  | 'invalid_receipt' | 'stale_request' | 'future_request' | 'sequence_exhausted'
  | 'expansion_off' | 'wrong_stage' | 'invalid_grade' | 'not_alive' | 'busy' | 'weak' | 'recovering'
  | 'cultivation_not_full' | 'task_required' | 'stones_required' | 'materials_required';

export const NASCENT_REFUSAL_TEXT: Readonly<Record<NascentRefusal, string>> = Object.freeze({
  invalid_snapshot: '突破记录不完整，未进行结算。', invalid_request: '突破请求格式无效，未进行结算。',
  invalid_context: '突破时间或开关无效，未进行结算。', wrong_owner: '不能使用别人的突破凭据。',
  invalid_receipt: '突破回执不完整，未进行结算。', stale_request: '这次请求已过期，请刷新突破准备。',
  future_request: '尝试序号尚未到达，请刷新突破准备。', sequence_exhausted: '突破序号已达上限，未进行结算。',
  expansion_off: '元婴突破尚未开放。', wrong_stage: '只有金丹九层圆满才可准备元婴突破。',
  invalid_grade: '金丹品质记录无效，未进行结算。', not_alive: '当前身体状态不能突破。', busy: '请先结束当前事务。',
  weak: '请先恢复金丹虚弱状态。', recovering: '上次突破的气机尚未平复，请恢复后再试。',
  cultivation_not_full: '请按原金丹修炼方式重新蓄满修为。', task_required: NASCENT.taskHint,
  stones_required: '请补齐 45 块中品灵石；不自动兑换或消耗其他品级。',
  materials_required: '请在原金丹后期区域补齐天门石屑、地脉乳与蛟脊骨。'
});
