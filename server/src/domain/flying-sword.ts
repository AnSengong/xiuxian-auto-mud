/**
 * FLYING-SWORD-01 御剑飞行（D-FLYING-SWORD-01）—— 规则层（纯函数 + 少量对玩家数据的写入）。
 *
 * 一句话：赶路的第三种模式。筑基起；御剑术分三层，依次驾驭凡铁 / 灵铁 / 精钢剑；仍逐格走 `doMove`
 * （门禁 / 危险提示 / 主线推进都不绕过）；出发时一次性付清灵力 + 精力，并按趟扣一点耐久；
 * 只限跨区域、宗门内部禁飞、没走熟的路飞不到（沿用 `visitedRoute`）。
 *
 * 数值全部在 `data/flying-sword.ts`；报价与提交共用 `swordQuoteOf`，与车马同一条口径。
 * 开关 `FLYING_SWORD_ENABLED` 默认开（=0 才关）：关闭时不报价、不兑换、不炼器；已有存档与行程照常读写。
 */
import type { GameEvent, GameState, Player } from './types.ts';
import { FLYING_SWORD_ENABLED } from '../shared/config.ts';
import { visitedRoute } from './travel.ts';
import { zoneGate } from './carriage.ts';
import { JOURNEY_STEP_MS, playerTimeScaled, spendStamina, staminaOf } from './stamina.ts';
import { meetsStageRequirement, cultivationAccessRefusal, stageRequirementRefusal } from './cultivation/stage-access.ts';
import { addItem, itemCount, removeItem } from './store.ts';
import { mpNameOf } from './data/foundation.ts';
import { playerSectConfig } from './sect-economy.ts';
import { sectRankOf, ensureSectMembership } from './sect-membership.ts';
import { beginContributionAction, contributionBalances, spend } from './sect-contribution.ts';
import { npcDefOf } from './npc-registry.ts';
import {
  LOAN_SWORD_NAME, SWORD_MIN_REALM, SWORD_MIN_STEPS, SWORD_STEP_FLOOR_MS, SWORD_TIERS, swordTierDef, swordTierOfArt, swordTierOfItem,
  type SwordTier, type SwordTierDef
} from './data/flying-sword.ts';

/* ================= 开关（可在测试里显式配置，同 chapterCouplingEnabled 的做法） ================= */

let enabled = FLYING_SWORD_ENABLED;
export const flyingSwordEnabled = (): boolean => enabled;
export function configureFlyingSword(value: boolean): void { enabled = value; }

/* ================= 存档形状（库里的值不可信：读档一律过 parseFlyingSword） ================= */

/** 第一层任务线「钓剑·寻鞘」的进度（规则在 `flying-sword-quest.ts`；没有 ⇒ 还没开始） */
export interface SwordQuestRecord {
  /** found＝接下了送剑的事；drawn＝在外院唤醒了无鞘、习得第一层；done＝复命领了奖 */
  stage: 'found' | 'drawn' | 'done';
  /** 接下事情时，访客试剑已结算的流水号；之后流水号超过它 ⇒ 完成了一次试剑 */
  trialBase?: number;
  /** 首飞借剑还没用 */
  loan?: boolean;
}

export interface FlyingSwordRecord {
  /** 已习得的最高一层御剑术；没有 ⇒ 没学过 */
  art?: SwordTier;
  /** 每把飞剑剩余的耐久（趟）；没有记录 ⇒ 满耐久。耐久记在玩家数据里，不随物品转手 */
  wear?: Record<string, number>;
  quest?: SwordQuestRecord;
}

function parseQuest(raw: unknown): SwordQuestRecord | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  if (r['stage'] !== 'found' && r['stage'] !== 'drawn' && r['stage'] !== 'done') return undefined;
  const base = r['trialBase'];
  /* 坏的流水号 ⇒ 视为 0（只会让「完成一次试剑」的判断更宽，不会卡死玩家） */
  const trialBase = typeof base === 'number' && Number.isSafeInteger(base) && base >= 0 ? base : 0;
  return { stage: r['stage'], trialBase, ...(r['loan'] === true ? { loan: true } : {}) };
}

export function parseFlyingSword(raw: unknown): FlyingSwordRecord | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const art = r['art'] === 1 || r['art'] === 2 || r['art'] === 3 ? r['art'] : undefined;
  const quest = parseQuest(r['quest']);
  const wear: Record<string, number> = {};
  const wearRaw = r['wear'];
  if (wearRaw && typeof wearRaw === 'object' && !Array.isArray(wearRaw)) {
    for (const [item, v] of Object.entries(wearRaw as Record<string, unknown>)) {
      const def = swordTierOfItem(item);
      /* 坏值只丢这一把的记录（⇒ 视为满耐久），不废掉整条；未知物品名丢弃 */
      if (def && typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= def.durability) wear[item] = v;
    }
  }
  if (art === undefined && !quest && Object.keys(wear).length === 0) return null;
  return { ...(art ? { art } : {}), ...(Object.keys(wear).length ? { wear } : {}), ...(quest ? { quest } : {}) };
}

/* ================= 读取 ================= */

export const swordArtTier = (p: Player): 0 | SwordTier => p.flags.flyingSword?.art ?? 0;

/** 这把剑还剩几趟（没有记录 ⇒ 满） */
export const swordWear = (p: Player, def: SwordTierDef): number => p.flags.flyingSword?.wear?.[def.item] ?? def.durability;

const swordHeld = (p: Player, def: SwordTierDef): boolean => itemCount(p, def.item) > 0;

/** 此刻能驾驭、没坏的飞剑（按档位从低到高） */
export function usableSwords(p: Player): SwordTierDef[] {
  const art = swordArtTier(p);
  return SWORD_TIERS.filter(t => t.tier <= art && swordHeld(p, t) && swordWear(p, t) > 0);
}

/* ================= 授予（任务线 / 兑换 / 炼器共用） ================= */

/** 只升不降：已会更高一层则不动 */
export function grantSwordArt(p: Player, tier: SwordTier): void {
  const rec = (p.flags.flyingSword ??= {});
  if ((rec.art ?? 0) < tier) rec.art = tier;
}

/** 入手一把新剑：耐久记录清掉（⇒ 满耐久），避免转手后沿用上一把的损耗 */
export function grantSword(p: Player, def: SwordTierDef): void {
  addItem(p, def.item, 1);
  const wear = p.flags.flyingSword?.wear;
  if (wear) delete wear[def.item];
}

/* ================= 报价（与提交共用） ================= */

export interface SwordQuote {
  /** 这条路适不适合御剑（跨区域、不在宗门内部）—— false 时前端不显示 */
  applicable: boolean;
  ok: boolean;
  /** 不能飞的原因（服务端下发，前端原样显示） */
  reason?: string;
  steps: number;
  /** 用的是哪一把 / 哪一档；没有可用的剑时为空 */
  item?: string;
  tier?: SwordTier;
  seconds?: number;
  stamina?: number;
  mp?: number;
  stepMs?: number;
  /** 出发前这把剑剩几趟；=1 即这是它最后一趟 */
  durability?: number;
  lastTrip?: boolean;
  /** 出发前的耐久消耗提示；地图原样显示，不在客户端计算余量或崩散条件。 */
  durabilityNote?: string;
  /** 用的是任务线首飞借来的无鞘：按凡铁档飞，不占背包、不扣耐久，用掉即无 */
  loan?: boolean;
}

/** 每格用时：步行每格 × 千分比，且不低于下限（测试加速环境按同倍数缩放） */
export const swordStepMs = (def: SwordTierDef): number =>
  Math.max(playerTimeScaled(SWORD_STEP_FLOOR_MS), Math.round((JOURNEY_STEP_MS * def.stepPerMille) / 1000));

export const swordStaminaCost = (def: SwordTierDef, steps: number): number => Math.ceil((steps * def.staminaPer100) / 100);
export const swordMpCost = (def: SwordTierDef, steps: number, mpMax: number): number =>
  Math.max(1, Math.ceil((steps * def.mpPerMille * Math.max(0, mpMax)) / 1000));

/**
 * 关闭 / 境界不够 / 没学过御剑术 / 路没走熟 / 路程不足 2 格 ⇒ null（前端不显示，也不提示）。
 * `choice` = 玩家指定的飞剑物品名；缺省用能驾驭的最高档。
 */
export function swordQuoteOf(p: Player, to: string, now?: number, choice?: string): SwordQuote | null {
  if (!enabled) return null;
  if (!meetsStageRequirement(p, SWORD_MIN_REALM) || swordArtTier(p) === 0) return null;
  const route = visitedRoute(p, to);
  if (!route || route.length < SWORD_MIN_STEPS) return null;
  const steps = route.length;
  const no = (reason: string, applicable = true): SwordQuote => ({ applicable, ok: false, reason, steps });
  const gate = zoneGate(p.loc, to);
  if (gate === 'inside') return no('宗门之内不可御剑。', false);
  if (gate === 'unplaced') return no('这里御不了剑。', false);
  if (gate === 'same_zone') return no('同一片地方，走着去就行。', false);

  const usable = usableSwords(p);
  /* 任务线首飞借剑：手里没有可用的剑时自动用；有剑时要用它就显式指定「无鞘」。借剑按凡铁档飞 */
  const loanLeft = p.flags.flyingSword?.quest?.loan === true;
  const lent = loanLeft && (choice === LOAN_SWORD_NAME || (!choice && usable.length === 0));
  const def = lent ? swordTierDef(1)! : choice ? usable.find(t => t.item === choice) : usable[usable.length - 1];
  if (!def) {
    return no(choice ? '你手里没有这把飞剑，或还驾驭不了它。' : '你手里没有能驾驭的飞剑。可到铁匠铺炼一把，或在宗门器房以贡献兑换。');
  }
  const stepMs = swordStepMs(def);
  const stamina = swordStaminaCost(def, steps), mp = swordMpCost(def, steps, p.mpMax);
  const durability = swordWear(p, def);
  const q: SwordQuote = {
    applicable: true, ok: true, steps, item: lent ? LOAN_SWORD_NAME : def.item, tier: def.tier, stepMs, stamina, mp,
    ...(lent ? { loan: true } : { durability, lastTrip: durability <= 1 }),
    durabilityNote: lent
      ? '首飞借剑，不扣耐久；借剑仅可使用这一趟。'
      : durability <= 1
        ? '这是最后一趟：出发即扣最后 1 趟耐久，飞剑崩散；本趟仍可飞完，中途停下不返还。'
        : '本次出发扣 1 趟耐久；当前剩余 ' + durability + ' 趟，飞行后剩余 ' + (durability - 1) + ' 趟。',
    seconds: Math.round((steps * stepMs) / 1000)
  };
  if (p.mp < mp) return { ...q, ok: false, reason: '御剑要耗 ' + mp + ' 点' + mpNameOf(p) + '，你眼下只有 ' + p.mp + ' 点；歇息调匀一口气再飞。' };
  if (now !== undefined && staminaOf(p, now) < stamina) return { ...q, ok: false, reason: '御剑也要 ' + stamina + ' 点精力。' };
  return q;
}

/**
 * 出发时一次付清：灵力、精力、一趟耐久。**调用前必须已经用同一份 quote 验过 ok**。
 * 耐久归零 ⇒ 剑当场崩散（这一趟照常飞完：速度已冻结在行程里）。返回这把剑是否在这一趟崩散。
 */
export function commitSwordTrip(p: Player, q: SwordQuote, now: number | undefined): boolean {
  p.mp = Math.max(0, p.mp - q.mp!);
  if (now !== undefined) spendStamina(p, q.stamina!, now);
  if (q.loan) {
    /* 借剑：用掉即无，不扣任何耐久 */
    const quest = p.flags.flyingSword?.quest;
    if (quest) delete quest.loan;
    return false;
  }
  const def = swordTierOfItem(q.item!)!;
  const rec = (p.flags.flyingSword ??= {});
  const wear = (rec.wear ??= {});
  const left = (wear[def.item] ?? def.durability) - 1;
  if (left <= 0) {
    removeItem(p, def.item, 1);
    delete wear[def.item];
    return true;
  }
  wear[def.item] = left;
  return false;
}

/* ================= 宗门器房：贡献兑换御剑术 / 飞剑 ================= */

export interface SwordExchangeRow {
  kind: 'art' | 'item';
  def: SwordTierDef;
  cost: number;
  materials: readonly (readonly [string, number])[];
}

/** 名字对得上御剑术（《…》）或飞剑物品，且该层有贡献价 ⇒ 兑换行；第一层御剑术走任务线，没有行 */
export function swordExchangeRow(name: string): SwordExchangeRow | undefined {
  const byItem = swordTierOfItem(name);
  if (byItem) return { kind: 'item', def: byItem, cost: byItem.exchange.cost, materials: byItem.exchange.materials };
  const byArt = swordTierOfArt(name);
  if (byArt?.artExchange) return { kind: 'art', def: byArt, cost: byArt.artExchange.cost, materials: byArt.artExchange.materials };
  return undefined;
}

/** 器房货单上的全部名字（先功法后飞剑、由低到高）；宗门页按它摆兑换项，每项的资格仍由 swordExchangeRefusal 重判 */
export const swordExchangeNames = (): string[] => SWORD_TIERS.flatMap(t => [...(t.artExchange ? [t.art] : []), t.item]);

/** 与 `gearExchangeRefusal` 同一条路：按职责查人、本宗器房、可用贡献；只读报价与提交共用 */
export function swordExchangeRefusal(s: GameState, id: string, name: string): string {
  const row = swordExchangeRow(name);
  if (!enabled || !row) return '此物不在当前可兑换货单中。';
  const p = s.player;
  const stageReason = cultivationAccessRefusal(p);
  if (stageReason) return stageReason;
  const cfg = playerSectConfig(p), rank = sectRankOf(p);
  if (!cfg || !rank || id !== cfg.roles.forger) return '须由本宗器房师傅办理兑换。';
  if (p.loc !== cfg.departments.forge) return '先到本宗器房当面兑换。';
  const npc = npcDefOf(s.world, id);
  if (!npc || npc.tier !== 1 || s.world.npc[id]?.loc !== p.loc) return '器房师傅不在此处，暂不能兑换。';

  const art = swordArtTier(p);
  if (row.kind === 'art') {
    const realm = stageRequirementRefusal(p, row.def.artRealm, name);
    if (realm) return realm;
    if (art >= row.def.tier) return '这一层御剑术你已经会了。';
    if (art < row.def.tier - 1) return '须先习得' + swordTierDef(row.def.tier - 1)!.art + '。';
  } else {
    const realm = stageRequirementRefusal(p, SWORD_MIN_REALM, name);
    if (realm) return realm;
    if (art < row.def.tier) return '须先习得' + row.def.art + '，才驾驭得动' + name + '。';
    if (swordHeld(p, row.def)) return '你已经有一把' + name + '了。';
  }
  for (const [material, n] of row.materials) {
    const have = itemCount(p, material);
    if (have < n) return '还缺' + material + '×' + (n - have) + '。';
  }
  if ((contributionBalances(p)?.available ?? 0) < row.cost) return '可用贡献不足；可到事务堂领取日常差事。';
  return '';
}

/** 办理兑换：先扣材料，贡献结算失败则原样退回（同 ADVANCED_EXCHANGE 的做法） */
export function swordExchange(s: GameState, events: GameEvent[], id: string, name: string): void {
  const p = s.player;
  const say = (t: GameEvent['t'], text: string, memo = false): void => {
    events.push({ t, text, actor: p.id, loc: p.loc, ...(t === 'sys' ? {} : { audience: 'self' as const }), ...(memo ? { memo: true } : {}) });
  };
  const refusal = swordExchangeRefusal(s, id, name);
  if (refusal) { say('sys', refusal); return; }
  const row = swordExchangeRow(name)!;
  const taken: Array<[string, number]> = [];
  for (const [material, n] of row.materials) {
    if (!removeItem(p, material, n)) {
      for (const [back, n2] of taken) addItem(p, back, n2);
      say('sys', '材料已变化，未进行兑换。'); return;
    }
    taken.push([material, n]);
  }
  const paid = spend(beginContributionAction(p, events), 'sect_exchange', row.cost, row.kind === 'art' ? 'exchange:sword_art' : 'exchange:sword');
  if (!paid.ok) {
    for (const [back, n] of taken) addItem(p, back, n);
    say('sys', '贡献账目无法结算，未进行兑换。'); return;
  }
  ensureSectMembership(p);
  if (row.kind === 'art') {
    grantSwordArt(p, row.def.tier);
    say('good', `习得${name}：往后可驾驭${row.def.material}所铸的飞剑。`, true);
  } else {
    grantSword(p, row.def);
    say('good', `兑换${name}一把，已入背包。耐久${row.def.durability}趟。`, true);
  }
}
