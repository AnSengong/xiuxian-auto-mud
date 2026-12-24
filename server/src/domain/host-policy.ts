/**
 * 托管低风险授权边界（纯函数、默认全关、红线永不放行）。
 *
 * 原则（对应 docs/player-life-design.md）：
 * - 拜师/委托、战斗、结交/结仇、多步事件链、灵力气血消耗、状态变更、随机/稀缺物品、
 *   有检定的选项、中高风险选项、以及带 instanceId/chronicle 的唯一战利品，
 *   无论开关如何，一律强制停下由本人确认。
 * - 仅在玩家显式开启对应开关时，才允许自动执行完全无检定、低风险、无代价的指定操作。
 */

export interface HostAutoPolicy {
  allowSafeRetreat: boolean;
  allowSafeObserve: boolean;
  allowSafeClaim: boolean;
}

export const DEFAULT_AUTO_POLICY: Readonly<HostAutoPolicy> = {
  allowSafeRetreat: false,
  allowSafeObserve: false,
  allowSafeClaim: false
};

export function normalizeAutoPolicy(raw: unknown, base: HostAutoPolicy = { ...DEFAULT_AUTO_POLICY }): HostAutoPolicy | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const src = raw as Record<string, unknown>;
  const next: HostAutoPolicy = { ...base };
  for (const key of ['allowSafeRetreat', 'allowSafeObserve', 'allowSafeClaim'] as const) {
    if (src[key] === undefined) continue;
    if (typeof src[key] !== 'boolean') return null;
    next[key] = src[key];
  }
  return next;
}

const SAFE_OBSERVE_EFFECTS = new Set(['cult_gain', 'stones_gain', 'clue_add']);
const HARD_REDLINE_LABELS: Record<string, string> = {
  trigger_battle: '涉及战斗，须本人确认',
  relation_delta: '涉及交情与恩怨，须本人确认',
  start_chain: '涉及开启或推进因果链，须本人确认',
  status_add: '涉及持久状态变动，须本人确认',
  hp_damage: '涉及气血损耗，须本人确认',
  mp_cost: '涉及灵力消耗，须本人确认',
  item_roll: '涉及随机/稀缺物品，须本人确认',
  lifespan_cost: '涉及折损寿元，须本人确认',
  lifespan_gain: '涉及寿元机缘，须本人确认',
  world_shift: '涉及牵动当地世局变动，须本人确认'
};
const FORBIDDEN_INTENTS = new Set(['threaten', 'risk', 'help', 'bargain', 'trade']);

type PolicyChoice = {
  id: string;
  intent_tag: string;
  risk_level: string;
  check_req: unknown;
  effects?: Array<{ type: string; magnitude: string }>;
};

export type AutoDecision =
  | { choiceId: string; rule: 'safe_observe' | 'safe_retreat'; reason: string }
  | { choiceId: null; blockReason: string; blockText: string };

/** 评估待决 V2 奇遇是否允许按授权自动执行；任何一条红线命中均强制停下确认。 */
export function evaluateAutoChoice(
  choices: readonly PolicyChoice[],
  sourceMode: string | undefined,
  policy: HostAutoPolicy
): AutoDecision {
  if (sourceMode === 'chain') {
    return { choiceId: null, blockReason: 'chain_requires_confirm', blockText: '涉及事件链后续，须本人确认。' };
  }
  // 先排查是否存在高优先级红线，给出明确停下原因。
  let firstHardReason: { code: string; text: string } | null = null;
  for (const c of choices) {
    if (!Array.isArray(c.effects)) continue;
    for (const e of c.effects) {
      if (e.type in HARD_REDLINE_LABELS) {
        firstHardReason ??= { code: e.type + '_requires_confirm', text: HARD_REDLINE_LABELS[e.type]! };
      }
    }
  }
  if (!policy.allowSafeObserve && !policy.allowSafeRetreat) {
    return {
      choiceId: null,
      blockReason: firstHardReason?.code ?? 'not_authorized',
      blockText: firstHardReason?.text ?? '未开启低风险自动授权，等待本人拍板。'
    };
  }
  // 红线硬拦截：只要提案本身是战斗/交情/开链/损寿/世局变动类重大事件，哪怕另一项有退避也不替玩家逃走。
  if (firstHardReason && ['trigger_battle', 'relation_delta', 'start_chain', 'lifespan_cost', 'world_shift'].includes(firstHardReason.code.replace('_requires_confirm', ''))) {
    return { choiceId: null, blockReason: firstHardReason.code, blockText: firstHardReason.text };
  }

  if (policy.allowSafeObserve) {
    const safe = choices.find(c =>
      c.risk_level === 'low' &&
      c.check_req === null &&
      !FORBIDDEN_INTENTS.has(c.intent_tag) &&
      Array.isArray(c.effects) &&
      c.effects.length > 0 &&
      c.effects.every(e => SAFE_OBSERVE_EFFECTS.has(e.type) && e.magnitude === 'small')
    );
    if (safe) return { choiceId: safe.id, rule: 'safe_observe', reason: '低风险无检定收益/线索' };
  }

  if (policy.allowSafeRetreat) {
    const retreat = choices.find(c =>
      c.risk_level === 'low' &&
      c.check_req === null &&
      !FORBIDDEN_INTENTS.has(c.intent_tag) &&
      Array.isArray(c.effects) &&
      c.effects.length === 1 &&
      c.effects[0]!.type === 'retreat'
    );
    if (retreat) return { choiceId: retreat.id, rule: 'safe_retreat', reason: '低风险抽身退开' };
  }

  if (firstHardReason) return { choiceId: null, blockReason: firstHardReason.code, blockText: firstHardReason.text };
  if (choices.some(c => c.check_req !== null)) {
    return { choiceId: null, blockReason: 'check_requires_confirm', blockText: '含属性检定，须本人确认。' };
  }
  if (choices.some(c => c.risk_level !== 'low')) {
    return { choiceId: null, blockReason: 'risk_above_low', blockText: '存在中高风险选项，须本人确认。' };
  }
  return { choiceId: null, blockReason: 'not_authorized', blockText: '无符合授权范围的选项，等待本人拍板。' };
}

/** 待领战利品自动领取红线：唯一道具（含 instanceId 或 chronicle）必须由玩家亲自确认。 */
export function canAutoClaimReward(
  row: { instanceId?: string; chronicle?: unknown[] },
  policy: HostAutoPolicy
): boolean {
  return policy.allowSafeClaim === true && !row.instanceId && !(Array.isArray(row.chronicle) && row.chronicle.length > 0);
}
