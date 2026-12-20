/**
 * C2-90 回合引擎的契约（D-282）。**只有类型与闭集常量**，没有规则。
 *
 * 一场战斗 = 一个可序列化的 `BattleState`（含 RNG 状态）；每回合玩家给一个 `Command`，
 * `resolveRound` 纯函数结算出新状态与一串结构化 `BattleEvent`（文案由上层渲染）。
 *
 * 能力来源（功法招式 / 法术 / 法宝 / 符箓 / 丹药 / 敌人招式）只是 `AbilityDef.source`，
 * 效果一律走 `Effect` 闭集 —— 新法术 = 加配置；新**机制**才动引擎。
 */

/** 五行（D-282 第 6 条）：只做灵根亲和，不做相生相克；敌人标签只配不生效 */
export type Element = 'metal' | 'wood' | 'water' | 'fire' | 'earth';
export const ELEMENTS: readonly Element[] = ['metal', 'wood', 'water', 'fire', 'earth'];

export type Side = 'player' | 'enemy';

/** 伤害种类：body 吃攻伐减防御；spell 吃法力减法抗；fixed 不看攻防（D-282 第 5 / 7 条） */
export type DamageKind = 'body' | 'spell' | 'fixed';

export interface DamageProfile {
  /** 浮动：`floor(rng * variance)` */
  variance: number;
  bias: number;
  /** 单次下限（玩家 1、野物 0 —— 与 combat.ts 的 legacy 口径一致） */
  min: number;
}

/** 状态带来的数值修正（同一单位身上多个状态相加） */
export interface StatusMods {
  /** 攻伐百分比（负 = 削弱）；以开战面板为基数，合计夹在 [-0.5, +∞) */
  atkPct?: number;
  /** 法力百分比，口径同上 */
  magicPct?: number;
  defFlat?: number;
  resFlat?: number;
  /** 闪避修正（加在 eva 上） */
  eva?: number;
  /** 抽身成功率加成 */
  flee?: number;
  /** 承伤倍率（防御指令 = 0.5）；多个相乘 */
  dmgTaken?: number;
}

export type StatusCategory = 'buff' | 'debuff' | 'control' | 'dot';

export interface StatusDef {
  id: string;
  name: string;
  category: StatusCategory;
  mods?: StatusMods;
  /** 回合开始掉血（先扣护盾） */
  dot?: { flat?: number; pctMax?: number };
  /** 控制：挡下一次行动，挡完即消耗 */
  skipAction?: boolean;
  /** 控制解除后这么多回合内不能再被同一状态命中（定身不能连续锁死） */
  immuneAfter?: number;
  /** ★ D-COMBAT-DEPTH-01：已带着它时再被命中 ⇒ 不续期、不叠（按免疫挡下）；不给 = 旧口径「同类后覆盖先、只刷新」 */
  noRefresh?: boolean;
}

/** 效果闭集。`on` 缺省：施放者打敌人的效果落在对手身上，治疗 / 回灵 / 护盾落在自己身上 */
export type Effect =
  | { t: 'damage'; kind: DamageKind; power?: number; value?: number; on?: 'self' | 'target' }
  | { t: 'heal'; flat?: number; pctMax?: number; magicScale?: number; on?: 'self' | 'target' }
  | { t: 'restore_mp'; flat?: number; pctMax?: number; on?: 'self' | 'target' }
  | { t: 'shield'; kind: string; flat?: number; pctMax?: number; magicScale?: number; rounds: number; on?: 'self' | 'target' }
  | { t: 'status'; id: string; rounds: number; chance?: number; on?: 'self' | 'target'; whenFoeGuarded?: true }
  | { t: 'dispel'; category: StatusCategory; count?: number; on?: 'self' | 'target' };

export type AbilitySource = 'art' | 'spell' | 'treasure' | 'talisman' | 'pill' | 'enemy';

export interface AbilityDef {
  id: string;
  name: string;
  source: AbilitySource;
  /** 主目标：enemy = 打对手（要判命中，除非 sure）；self = 只作用自己 */
  target: 'enemy' | 'self';
  cost?: { mp?: number; item?: string };
  /** 用后接下来这么多回合不能再用 */
  cooldown?: number;
  /** 必中（符箓、固定伤害之类） */
  sure?: boolean;
  /** 五行标签：施放者对该行有亲和则效果强度 × (1 + 亲和) */
  element?: Element;
  /** ★ C2-96：明牌重手 —— 对手的意图是这一招时，「自动」会先防御（敌人招式用） */
  brace?: boolean;
  /**
   * ★ D-COMBAT-DEPTH-01：本招附带的状态靠「护盾把这一击整个吃掉」来挡（`status_resisted` reason = shield）。
   * 不给 = 与旧口径相同（只看几率 / 免疫）。（「防御封状态」推演证明是陷阱：一回合成本压过毒量，已移除。）
   */
  blockedBy?: 'shield'[];
  effects: Effect[];
}

export interface StatusInstance {
  id: string;
  /** 剩余回合；回合末扣 1（施加当回合不扣），≤ 0 移除 */
  left: number;
  appliedRound: number;
}

export interface ShieldInstance {
  kind: string;
  amount: number;
  left: number;
  appliedRound: number;
}

export interface Unit {
  id: string;
  side: Side;
  name: string;
  hp: number;
  hpMax: number;
  mp: number;
  mpMax: number;
  /** 攻伐（开战面板，状态修正以它为基数） */
  atk: number;
  /** 法力（凡人 0） */
  magic: number;
  /** 防御：只减 body */
  def: number;
  /** 法抗：只减 spell */
  res: number;
  acc: number;
  eva: number;
  dmg: DamageProfile;
  /** 抽身成功率（入口按玩家状态算好传进来） */
  flee: number;
  /** 五行亲和（玩家由灵根给；见 elements.ts） */
  affinity: Partial<Record<Element, number>>;
  /** 敌人五行标签 —— **只配不生效**（D-282 第 6 条） */
  element?: Element;
  /** 携带的主动能力（招式 / 法术 / 法宝 / 敌人招式），不含物品类 */
  abilities: string[];
  /** 战斗内物品计数（真实扣减由会话层按 `item_used` 事件做） */
  items: Record<string, number>;
  cooldowns: Record<string, number>;
  statuses: StatusInstance[];
  shields: ShieldInstance[];
  /** 某状态（如定身）免疫到第几回合（含） */
  immuneUntil: Record<string, number>;
  /** 丹药效力加成（根基 pillHeal；与战斗外服药同一口径）——只乘 source=pill 的治疗 / 回灵 */
  pillBonus?: number;
  /** 自动模式：每回合沿用上一指令，不可用则普攻 */
  auto: boolean;
  lastCommand?: Command;
}

export type Command =
  | { t: 'attack' }
  | { t: 'ability'; id: string }
  | { t: 'defend' }
  | { t: 'flee' }
  | { t: 'auto' };

/** 入口规则（野外 / 试炼 / 小比 / 秘境各配一份，见 COMBAT-COMPARE §7） */
export interface BattleRules {
  /** G6 opt-in only. Legacy entries omit it and keep the original random initiative. */
  tournamentInitiative?: { first: Side; playerAgility: number; enemyAgility: number };
  /** false = 玩家不会被打死，气血留 1 即判负 */
  lethal: boolean;
  allowFlee: boolean;
  /** 回合上限；不给 = 无（引擎仍有 SAFETY_ROUND_CAP） */
  maxRounds?: number;
  /** 自动模式下气血低于上限此比例就抽身（野外 0.3）；不给 = 不自动抽身 */
  autoFleeRatio?: number;
  /**
   * ★ D-COMBAT-DEPTH-01：首战保护 —— 手动模式也按 `autoFleeRatio` 在回合末本能抽身（只有新号首战教学那一场开）。
   * 推演（S6）：新手逐回合只普攻时首战死亡率 22%～39%，一键模式 2%～6%；没有这条保护，首战教学等于送人去死。
   */
  instinct?: boolean;
  /** 本入口禁用的能力来源（小比禁丹药之类） */
  bannedSources?: AbilitySource[];
}

/** enemy_fled：对手跑了（无胜负、无奖励）；round_limit：入口回合上限到了（试炼 = 没过） */
export type BattleEnd = 'player_won' | 'player_lost' | 'player_fled' | 'enemy_fled' | 'round_limit';

export interface BattleState {
  v: 1;
  round: number;
  /** mulberry32 状态：存档即可续战、同种子可复现 */
  rng: number;
  rules: BattleRules;
  player: Unit;
  enemy: Unit;
  /** TEAM: only instance-owned battles carry allies; legacy records never do. */
  allies?: Unit[];
  /** ★ C2-94：敌人**下一回合**已定的行动（意图预告的依据；存档里带着，刷新看到的预告不变） */
  enemyIntent?: Command;
  ended?: BattleEnd;
}

/** 结构化事件：只有事实，没有文案 */
export type BattleEvent =
  | { t: 'round_start'; round: number; first: Side }
  | { t: 'dot'; unit: Side; status: string; dmg: number; absorbed: number; hpLeft: number }
  | { t: 'skip'; unit: Side; status: string }
  | { t: 'act'; unit: Side; cmd: Command['t']; ability?: string }
  | { t: 'mp_cost'; unit: Side; amount: number; mpLeft: number }
  | { t: 'item_used'; unit: Side; item: string; left: number }
  | { t: 'miss'; unit: Side; target: Side }
  | { t: 'damage'; unit: Side; target: Side; kind: DamageKind; dmg: number; absorbed: number; hpLeft: number; edge?: true }
  | { t: 'heal'; unit: Side; target: Side; amount: number; hpLeft: number }
  | { t: 'mp_restore'; unit: Side; target: Side; amount: number; mpLeft: number }
  | { t: 'shield'; unit: Side; target: Side; kind: string; amount: number; refreshed: boolean }
  | { t: 'status_applied'; unit: Side; target: Side; status: string; rounds: number; replaced: boolean }
  | { t: 'status_resisted'; unit: Side; target: Side; status: string; reason: 'chance' | 'immune' | 'shield' }
  | { t: 'status_removed'; unit: Side; status: string; reason: 'expired' | 'dispel' | 'consumed' }
  | { t: 'flee_failed'; unit: Side }
  | { t: 'down'; unit: Side }
  | { t: 'battle_end'; result: BattleEnd; round: number };

/** 不可用原因（服务端下发给前端原样显示 —— 铁律 6） */
export type CommandBlock = 'unknown' | 'not_carried' | 'mp' | 'cooldown' | 'no_item' | 'banned' | 'no_flee' | 'ended';

export interface CommandOption {
  cmd: Command;
  name: string;
  source?: AbilitySource;
  ok: boolean;
  reason?: CommandBlock;
  mp?: number;
  cooldownLeft?: number;
  itemLeft?: number;
}

/** 引擎需要的内容注册表（数据由 C2-93 / C2-94 提供，测试用 fixture） */
export interface BattleContent {
  abilities: ReadonlyMap<string, AbilityDef>;
  statuses: ReadonlyMap<string, StatusDef>;
  /** 敌人这回合出什么；不给 = 普攻。C2-94 接招式表 / 意图 */
  enemyPolicy?: (state: Readonly<BattleState>, rand: () => number) => Command;
}

export interface TeamCommand { unitId: string; cmd: Command; targetId?: string }
export interface TeamBattleState extends BattleState { allies: Unit[] }
/** Pairwise engine events retain their legacy shape; identities are explicit in this envelope. */
export interface TeamBattleEvent { event: BattleEvent; unitId?: string; targetId?: string }
export type TeamCommandBlock = CommandBlock | 'actor' | 'target' | 'commands';
