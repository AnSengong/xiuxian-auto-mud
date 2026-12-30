/**
 * 统一中文展示词典：彻底收口所有内部英文枚举与地点/属性/状态映射，避免前端任何位置泄漏内部字段。
 */

export const LOC_NAMES: Record<string, string> = {
  jiushi: '悦来酒肆',
  zhenzhong: '镇中心',
  yaopu: '回春药铺',
  tiepu: '赵记铁匠铺',
  beimen: '镇北门',
  guandao: '南去官道',
  shanlin: '镇后山林',
  pomeao: '山间破庙',
  shanxia: '青云山脚',
  qingyun_men: '青云山门',
  qingyun_yantai: '演武台',
  qingyun_shilian: '试炼台',
  qingyun_dian: '问心殿'
};

export const DEFAULT_ROUTE_LOCS = ['zhenzhong', 'guandao', 'shanlin'] as const;

export const ROUTE_CANDIDATE_LOCS = [
  'jiushi', 'zhenzhong', 'yaopu', 'tiepu', 'beimen', 'guandao', 'shanlin', 'pomeao'
] as const;

export const CHECK_ATTR_LABELS: Record<string, string> = {
  insight: '悟性',
  resolve: '道心',
  sense: '神识',
  luck: '气运',
  constitution: '体魄',
  body: '体魄',
  mind: '心智',
  spirit: '灵识',
  charm: '魅力',
  agility: '身法',
  speed: '身法',
  atk: '攻伐',
  def: '防御',
  defense: '防御',
  magic: '法力',
  res: '法抗',
  realm: '境界',
  hp: '气血',
  mp: '灵力'
};

export const PAUSE_REASON_LABELS: Record<string, string> = {
  free_encounter: '世界奇遇待拍板',
  encounter: '途遇抉择待处理',
  battle: '交手回合待出招',
  secret_realm: '正在秘境探索中',
  pending_reward: '战利品待领取',
  quest_offer: '委托待决定',
  npc_offer: '人物邀约待回应',
  lifespan_low: '寿元将尽须处置',
  no_cultivation_art: '尚未习得引气功法',
  cult_full: '修为已满可尝试破境',
  circuit_breaker: '连续异常自动暂停',
  player_not_found: '角色状态异常',
  manual: '手动暂停'
};

export const STRATEGY_LABELS: Record<string, string> = {
  travel: '沿路线游历',
  explore: '原地探索',
  cultivate: '闭关修炼'
};

export const VERBOSITY_LABELS: Record<string, string> = {
  verbose: '详写',
  brief: '简略',
  terse: '极速'
};

export const EVENT_TYPE_LABELS: Record<string, string> = {
  ambush: '伏击',
  discovery: '发现',
  social: '人情',
  trade: '交易',
  trial: '试炼',
  hazard: '险境',
  mystery: '隐秘',
  bounty: '悬赏',
  omen: '异象',
  chance: '机缘',
  reunion: '重逢',
  bond_ally: '结交知己',
  bond_rival: '结怨交恶',
  ally_visit: '故人来访',
  ally_aid: '故人解围',
  rival_act: '宿敌风波',
  letter_departed: '辞行书信',
  npc_mediate: '江湖调停',
  npc_bounty: '解囊交料',
  npc_craft: '带料定制',
  npc_legacy: '衣钵传承',
  npc_gathering: '节令雅集',
  npc_guidance: '名师指点',
  npc_troupe: '结伴护持',
  npc_faction: '帮派交涉',
  scarce_win: '争锋夺得',
  scarce_loss: '争锋错过',
  discarded: '放弃',
  expired: '散去',
  lifespan: '寿元',
  trait_innate: '先天命格',
  trait_breakthrough: '破境历练',
  trait_bond: '故人印记',
  trait_ordeal: '劫难淬炼',
  dynamic_sect_visit: '拜访宗门',
  hidden_clan_discover: '隐世察微',
  hidden_clan_interact: '拜会世家',
  hidden_clan_referral: '世家引荐',
  clan_campaign: '跨势力战役'
};

export const TONE_LABELS: Record<string, string> = {
  cold: '清冷',
  eerie: '诡谲',
  warm: '温煦',
  tense: '紧绷',
  strange: '奇异',
  grand: '阔大'
};

export const RISK_LABELS: Record<string, string> = {
  low: '低',
  medium: '中',
  high: '高'
};

export const MAGNITUDE_LABELS: Record<string, string> = {
  small: '小',
  medium: '中',
  large: '大'
};

export const DIR_LABELS: Record<string, string> = {
  n: '北',
  s: '南',
  e: '东',
  w: '西'
};

export function locNameOf(loc: string, fallback = '未知之地'): string {
  if (!loc) return fallback;
  return LOC_NAMES[loc] ?? loc;
}

export function checkAttrLabel(attr: string): string {
  return CHECK_ATTR_LABELS[attr] ?? attr;
}

export function pauseReasonLabel(reason: string): string {
  return PAUSE_REASON_LABELS[reason] ?? (reason || '等待玩家');
}

export function strategyLabel(strategy: string): string {
  return STRATEGY_LABELS[strategy] ?? strategy;
}

export function verbosityLabel(v: string): string {
  return VERBOSITY_LABELS[v] ?? v;
}

export function eventTypeLabel(t: string): string {
  return EVENT_TYPE_LABELS[t] ?? '';
}

export function toneLabel(t: string): string {
  return TONE_LABELS[t] ?? '';
}

export function riskLabel(r: string): string {
  return RISK_LABELS[r] ?? '未知';
}

export function dirLabel(d: string): string {
  return DIR_LABELS[d] ?? d;
}

const WORLD_SHIFT_LABELS: Record<string, string> = {
  'zhen_safety:up': '镇中治安转安',
  'zhen_safety:down': '镇中治安转紧',
  'zhen_prosperity:up': '镇市商贸转旺',
  'zhen_prosperity:down': '镇市商贸转淡',
  'zhen_food_pressure:up': '镇中粮价吃紧',
  'zhen_food_pressure:down': '镇中粮价趋缓',
  'market_material_price:up': '坊市灵材看涨',
  'market_material_price:down': '坊市灵材回落',
  'route_safety:up': '商路风声转安',
  'route_safety:down': '商路风声转紧',
  'bandit_power:up': '黑风寨势头见涨',
  'bandit_power:down': '黑风寨势头受挫',
  'bandit_morale:up': '山寨人心见振',
  'bandit_morale:down': '山寨人心动摇',
  'qingyun_anomaly:up': '山中异动渐浓',
  'qingyun_anomaly:down': '山中异动渐平',
  'qingyun_spirit:up': '青云灵气见盛',
  'qingyun_spirit:down': '青云灵气见薄',
  'sect_faction_balance:up': '宗门求变声势增',
  'sect_faction_balance:down': '宗门守成声势增'
};

export function effectLabel(type: string, intentTag = '', target = '', magnitude = ''): string {
  if (type === 'world_shift') {
    const label = WORLD_SHIFT_LABELS[target] ?? '牵动世局';
    return magnitude ? `世局：${label}（${MAGNITUDE_LABELS[magnitude] ?? magnitude}）` : `世局：${label}`;
  }
  const baseMap: Record<string, string> = {
    cult_gain: '修为',
    stones_gain: '灵石',
    mp_cost: '耗灵力',
    hp_damage: '受伤',
    item_roll: '寻物',
    rumor_add: '公开口信',
    retreat: '抽身退开',
    status_add: target || '状态',
    relation_delta: intentTag === 'threaten' ? '交恶' : '结交',
    trigger_battle: '交战',
    clue_add: '记下线索',
    start_chain: '追查后续',
    lifespan_cost: '损寿',
    lifespan_gain: '延寿'
  };
  const base = baseMap[type] ?? '异动';
  if (!magnitude || ['retreat', 'trigger_battle', 'start_chain', 'clue_add', 'rumor_add'].includes(type)) {
    return base;
  }
  return `${base}（${MAGNITUDE_LABELS[magnitude] ?? magnitude}）`;
}

export function mpLabelOf(player: Record<string, unknown>): string {
  if (typeof player.mpName === 'string' && player.mpName) return player.mpName;
  const realmName = typeof player.realmName === 'string' ? player.realmName : '凡人';
  return realmName === '凡人' ? '内力' : '灵力';
}

export function chronicleTag(entry: Record<string, unknown>): string {
  if (entry.kind === 'letter') return entry.opened === 1 ? '来信' : '未拆来信';
  const et = typeof entry.event_type === 'string' ? entry.event_type : '';
  return eventTypeLabel(et) || '抉择';
}

export function sourceModeLabel(mode: string): string {
  if (mode === 'chain') return '旧事再起';
  if (mode === 'opportunity') return '当地变故';
  if (mode === 'ambient') return '偶然相遇';
  return '随机奇遇';
}

const ERROR_CODE_LABELS: Record<string, string> = {
  bad_trade_revision: '货单已更新，请重新点开商铺再试',
  bad_quoted_price: '货价已变动，请刷新后再试',
  insufficient_items: '行囊中该物品数量不足',
  insufficient_stones: '灵石不足',
  insufficient_funds: '灵石不足',
  stale_revision: '挂单状态刚刚变化，请刷新后再试',
  self_purchase: '不能购买自己的挂单',
  invalid_quantity: '数量须为有效正整数',
  invalid_price: '价格须为有效正整数',
  item_bound: '绑定或任务物品不可寄售',
  item_equipped: '请先卸下穿戴中的装备再寄售',
  item_missing: '行囊中没有该物品',
  listing_not_found: '挂单不存在或已结束',
  listing_closed: '该挂单已结束',
  listing_expired: '该挂单已到期',
  not_at_auction_hall: '请前往云集大街或收购行操作',
  fair_ceiling_too_low: '委托上限须不低于当前最低出价',
  fair_proxy_exists: '你已为该拍品设置过委托代拍',
  fair_proxy_closed: '当前拍品已不可提交委托代拍',
  fair_proxy_active: '已启用委托代拍，无需手动重复举牌',
  fair_not_entered: '请先步入专场拍卖会场再举牌',
  fair_not_owner: '仅本人可操作此项拍品',
  bag_full: '行囊已满，请先清理物品',
  rate_limited: '操作过于频繁，请稍候片刻',
  stale_context: '人事已变，请刷新后查看当前状态',
  unknown: '请稍后再试'
};

export function errorLabel(raw: string): string {
  if (!raw) return '请稍后再试';
  if (/[\u4e00-\u9fff]/.test(raw)) return raw;
  const key = raw.trim().toLowerCase();
  return ERROR_CODE_LABELS[key] ?? raw;
}

export const INCIDENT_PHASE_LABELS: Record<string, string> = {
  rumor: '异兆',
  investigation: '调查',
  preparation: '筹备',
  confrontation: '讨伐',
  settlement: '结算',
  settled: '已收场'
};

/** 将大势播报里可能出现的英文阶段枚举替换为中文（如「当前阶段：investigation」→「当前阶段：调查」）。 */
export function localizeIncidentText(text: string): string {
  if (!text) return '';
  return text.replace(/\b(rumor|investigation|preparation|confrontation|settlement|settled)\b/gi, (m) => {
    return INCIDENT_PHASE_LABELS[m.toLowerCase()] ?? m;
  });
}

/** 将服务端事件文案里偶发的 UTC ISO 时间戳转为易读本地时间（如 12月27日 10:48）。 */
export function humanizeIsoTimestamps(text: string): string {
  if (!text || !text.includes('T') || !text.includes('Z')) return text;
  return text.replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/g, (iso) => {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    const m = d.getMonth() + 1;
    const day = d.getDate();
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${m}月${day}日 ${hh}:${mm}`;
  });
}

/** 从规则结算分号串中提炼简明徽章列表（用于融合式奇遇卡片底部展示）。 */
export function extractRuleBadges(ruleText: string): string[] {
  const parts = ruleText.split(/[；;。]/).map(s => s.trim()).filter(Boolean);
  const badges: string[] = [];
  for (const p of parts) {
    if (p.startsWith('地点：') || p.startsWith('奇遇「') || p.startsWith('选择「') || p.startsWith('相遇者有')) continue;
    badges.push(p);
  }
  return badges.slice(0, 6);
}
