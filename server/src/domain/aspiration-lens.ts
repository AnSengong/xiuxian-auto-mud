/**
 * 志向驱动的差异化解法（纯函数、零 IO、不激活休眠属性）。
 *
 * 目标（对应 docs/player-life-design.md）：
 * - 同一条线索或奇遇，剑修、丹修、商贾等不同志向拥有各自不同的可执行解法。
 * - 切换志向仅影响当前/后续可选解法，不改写 player_chronicle 中的旧经历。
 * - 志向选项严格复用既有白名单效果（mp_cost / clue_add / item_roll / cult_gain / stones_gain / relation_delta）。
 */
import type { CheckAttr } from './check.ts';

export type AspirationKey = 'wander' | 'cultivate' | 'sword' | 'alchemy' | 'sect' | 'trade' | 'outlaw';
export type LensEffect = { type: 'mp_cost' | 'clue_add' | 'item_roll' | 'cult_gain' | 'stones_gain' | 'relation_delta'; magnitude: 'small' | 'medium'; target?: string };
export type LensIntent = 'observe' | 'gather' | 'talk' | 'avoid' | 'risk' | 'rest' | 'trade' | 'help' | 'threaten' | 'track' | 'bargain';

export interface AspirationLensDef {
  label: string;
  preferredAttr: Exclude<CheckAttr, 'soul_strength'>;
  preferredIntents: readonly LensIntent[];
  hint: string;
  checkBonus: number;
}

export const ASPIRATION_LENSES: Readonly<Record<AspirationKey, AspirationLensDef>> = {
  wander: {
    label: '游历天下', preferredAttr: 'sense', preferredIntents: ['observe', 'track', 'avoid'],
    hint: '留心路途与风物，优先探查线索。', checkBonus: 2
  },
  cultivate: {
    label: '潜修破境', preferredAttr: 'resolve', preferredIntents: ['rest', 'observe'],
    hint: '凝神内观，借机缘稳固修为。', checkBonus: 2
  },
  sword: {
    label: '磨砺剑道', preferredAttr: 'constitution', preferredIntents: ['risk', 'threaten', 'help'],
    hint: '以体魄与剑理直面险情，试探虚实。', checkBonus: 2
  },
  alchemy: {
    label: '寻药炼丹', preferredAttr: 'insight', preferredIntents: ['gather', 'help'],
    hint: '辨识草木药性与伤势，化险为材。', checkBonus: 2
  },
  sect: {
    label: '求师入门', preferredAttr: 'resolve', preferredIntents: ['talk', 'help'],
    hint: '讲究礼法与分寸，善结同道善缘。', checkBonus: 2
  },
  trade: {
    label: '积攒资财', preferredAttr: 'luck', preferredIntents: ['bargain', 'trade'],
    hint: '权衡筹码与市井行情，取利避损。', checkBonus: 2
  },
  outlaw: {
    label: '险中求道', preferredAttr: 'luck', preferredIntents: ['risk', 'threaten', 'track'],
    hint: '敢于搏险，借乱局寻取遗落之物。', checkBonus: 2
  }
};

export interface AspirationChoice {
  id: 'ASP';
  aspiration: AspirationKey;
  aspirationLabel: string;
  label: string;
  intent_tag: LensIntent;
  risk_level: 'low' | 'medium' | 'high';
  cost_hint: string;
  check_req: { attr: Exclude<CheckAttr, 'soul_strength'>; dc: number };
  checkBonus: number;
  effects: LensEffect[];
}

export interface AspirationChoiceContext {
  realNpcId?: string;
  hasItemPool: boolean;
  hasClueRoom: boolean;
  eventType?: string;
}

/** 确定性生成当前志向对应的专属解法；所有效果均受限于当下真实条件（无 NPC 不加交情、无药材池不 roll 物品）。 */
export function aspirationChoiceOf(aspiration: AspirationKey, ctx: AspirationChoiceContext): AspirationChoice {
  const lens = ASPIRATION_LENSES[aspiration];
  const fallbackClue: LensEffect = ctx.hasClueRoom
    ? { type: 'clue_add', magnitude: 'small' }
    : { type: 'cult_gain', magnitude: 'small' };

  switch (aspiration) {
    case 'sword':
      return {
        id: 'ASP', aspiration, aspirationLabel: lens.label,
        label: '以剑理试探虚实',
        intent_tag: 'risk', risk_level: 'medium',
        cost_hint: '消耗少许灵力，以体魄迎难而上',
        check_req: { attr: 'constitution', dc: 12 }, checkBonus: lens.checkBonus,
        effects: [{ type: 'mp_cost', magnitude: 'small' }, fallbackClue]
      };
    case 'alchemy':
      return {
        id: 'ASP', aspiration, aspirationLabel: lens.label,
        label: ctx.hasItemPool ? '辨识药性采撷草木' : '依药理细查异象',
        intent_tag: 'gather', risk_level: 'low',
        cost_hint: '耗费少许灵力辨识药性',
        check_req: { attr: 'insight', dc: 12 }, checkBonus: lens.checkBonus,
        effects: ctx.hasItemPool
          ? [{ type: 'mp_cost', magnitude: 'small' }, { type: 'item_roll', magnitude: 'small' }]
          : [{ type: 'mp_cost', magnitude: 'small' }, fallbackClue]
      };
    case 'wander':
      return {
        id: 'ASP', aspiration, aspirationLabel: lens.label,
        label: '记下此地风物踪迹',
        intent_tag: 'track', risk_level: 'low',
        cost_hint: '留心四周动静，未必有所发现',
        check_req: { attr: 'sense', dc: 11 }, checkBonus: lens.checkBonus,
        effects: [fallbackClue]
      };
    case 'cultivate':
      return {
        id: 'ASP', aspiration, aspirationLabel: lens.label,
        label: '凝神内观借景悟道',
        intent_tag: 'rest', risk_level: 'low',
        cost_hint: '需定住心神，收益有限',
        check_req: { attr: 'resolve', dc: 12 }, checkBonus: lens.checkBonus,
        effects: [{ type: 'cult_gain', magnitude: 'small' }]
      };
    case 'sect':
      return {
        id: 'ASP', aspiration, aspirationLabel: lens.label,
        label: ctx.realNpcId ? '执礼结交探明来意' : '依礼录下此事原委',
        intent_tag: 'talk', risk_level: 'low',
        cost_hint: ctx.realNpcId ? '讲究分寸，成败看对方态度' : '稳妥处事，留待日后查证',
        check_req: { attr: 'resolve', dc: 11 }, checkBonus: lens.checkBonus,
        effects: ctx.realNpcId
          ? [{ type: 'relation_delta', magnitude: 'small', target: ctx.realNpcId }]
          : [fallbackClue]
      };
    case 'trade':
      return {
        id: 'ASP', aspiration, aspirationLabel: lens.label,
        label: '估价权衡筹码得失',
        intent_tag: 'bargain', risk_level: 'low',
        cost_hint: '看准时机出手，未必有利可图',
        check_req: { attr: 'luck', dc: 12 }, checkBonus: lens.checkBonus,
        effects: [{ type: 'stones_gain', magnitude: 'small' }]
      };
    case 'outlaw':
      return {
        id: 'ASP', aspiration, aspirationLabel: lens.label,
        label: '趁隙搜罗遗落之物',
        intent_tag: 'risk', risk_level: 'high',
        cost_hint: '耗费灵力搏险求财',
        check_req: { attr: 'luck', dc: 13 }, checkBonus: lens.checkBonus,
        effects: [{ type: 'mp_cost', magnitude: 'small' }, { type: 'stones_gain', magnitude: 'medium' }]
      };
  }
}
