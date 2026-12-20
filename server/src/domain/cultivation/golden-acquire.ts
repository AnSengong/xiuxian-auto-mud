/**
 * CH3-GOLDEN-CORE-01 · 结丹丹药与渡劫物品的两条来源（用户 2026-10-15）：
 *   ① 回春药铺陈药师炼制（`golden_craft`）：耗材料，有成丹率，成败都耗料；
 *   ② 本宗丹房以宗门贡献兑换（`golden_exchange`）：首兑原价，再兑 ×1.5；手里还有未用的同种则不能再兑。
 * 商店不卖。所有校验在服务端，玩家只发意图；随机数由「玩家 + 开炉序号」派生，序号随存档保存。
 */
import { registerAction } from '../action-kernel.ts';
import type { GameEvent, GameState, Player } from '../types.ts';
import { CH3_GOLDEN, type GoldenGrade, type GoldenMaterial } from '../data/ch3-golden.ts';
import { craftGoldenPill, craftTribulationPill, exchangeGoldenPill, exchangeTribulationPill } from '../ch3-golden-core.ts';
import { TRIBULATION } from '../ch3-golden-tribulation.ts';
import { addItem, itemCount, removeItem } from '../store.ts';
import { npcPresent, playerSectConfig } from '../sect-economy.ts';
import { sectRankOf } from '../sect-membership.ts';
import { beginContributionAction, contributionBalances, spend } from '../sect-contribution.ts';
import { ruleSeed } from '../realm-records.ts';
import { worldDayOf } from '../cognition.ts';
import { hasAdvancedStage, playerStage } from './player-stage.ts';
import { goldenCoreEnabled } from './golden-gate.ts';
import { parseGoldenRecord, type GoldenCoreRecord } from './golden-record.ts';
import type { AcquisitionEntryView } from '../../shared/foundation-view.ts';

const PILL_NAMES = Object.values(CH3_GOLDEN.pill.itemIds) as string[];
const TRIB_PILLS = Object.keys(TRIBULATION.pills);
const AIDS = Object.keys(CH3_GOLDEN.tribulationAidExchange);
const gradeOfPill = (name: string): GoldenGrade | undefined =>
  (Object.entries(CH3_GOLDEN.pill.itemIds) as [GoldenGrade, string][]).find(([, n]) => n === name)?.[0];
const matText = (ms: readonly GoldenMaterial[]): string => ms.map(m => m.itemId + '×' + m.quantity).join('、');
const recordOf = (p: Player): GoldenCoreRecord => parseGoldenRecord(p.flags.goldenCore) ?? { v: 1, at: 0 };
const dayOf = (s: Pick<GameState, 'world'>): number => worldDayOf(s.world?.tick ?? 0);

/** 需要这些物品的人：筑基七层起（提前攒料）或已是金丹；金丹开关关闭时一律不可 */
function stageRefusal(p: Player): string {
  if (!goldenCoreEnabled()) return '此事尚未开放。';
  try {
    if (!hasAdvancedStage(p)) return '修为尚浅，用不上这些。';
    const st = playerStage(p);
    if (st.realmId === 'golden' || (st.realmId === 'foundation' && st.layer >= 7)) return '';
    return '筑基七层起才用得上，先把根基修稳。';
  } catch { return '当前境界记录尚不支持此操作。'; }
}

/** 炼制拒绝原因（空串 = 可以炼）。world 只用来看陈药师是否在场。 */
export function goldenCraftRefusal(state: Pick<GameState, 'player' | 'world'>, name: string): string {
  const p = state.player, stage = stageRefusal(p);
  if (stage) return stage;
  const isCore = PILL_NAMES.includes(name), isTrib = TRIB_PILLS.includes(name);
  if (!isCore && !isTrib) return '陈药师只炼凝金丹与渡劫丹。';
  const v = CH3_GOLDEN.craftVenue;
  if (p.loc !== v.loc) return '先到回春药铺，当面请陈药师开炉。';
  if (!npcPresent(state as GameState, v.npcId)) return '陈药师此刻不在铺里，换个时辰再来。';
  const need = isCore ? CH3_GOLDEN.pill.craftMaterials[gradeOfPill(name)!] : CH3_GOLDEN.tribulationPillCraft[name]!.materials;
  const short = need.filter(m => itemCount(p, m.itemId) < m.quantity);
  return short.length ? '材料不足：' + short.map(m => m.itemId + '还差' + (m.quantity - itemCount(p, m.itemId))).join('、') + '。' : '';
}

/** 兑换拒绝原因（空串 = 可以兑）。贡献由丹房丹药执事办理。 */
export function goldenExchangeRefusal(state: Pick<GameState, 'player' | 'world'>, id: string, name: string): string {
  const p = state.player, stage = stageRefusal(p);
  if (stage) return stage;
  const known = PILL_NAMES.includes(name) || TRIB_PILLS.includes(name) || AIDS.includes(name);
  if (!known) return '此物不在兑换单上。';
  const cfg = playerSectConfig(p);
  if (!cfg || !sectRankOf(p)) return '须是本宗弟子才能用贡献兑换。';
  if (id !== cfg.roles.pillVendor) return '须由本宗丹房的执事办理。';
  if (p.loc !== cfg.departments.pills) return '先到本宗丹房当面兑换。';
  if (!npcPresent(state as GameState, id)) return '丹房执事不在此处，暂不能兑换。';
  const aid = Object.hasOwn(CH3_GOLDEN.tribulationAidExchange, name) ? CH3_GOLDEN.tribulationAidExchange[name]! : undefined;
  if (aid) {
    if (itemCount(p, name) >= aid.max) return '手里已有' + name + '，用掉再换。';
    const short = aid.materials.filter(m => itemCount(p, m.itemId) < m.quantity);
    if (short.length) return '兑换' + name + '还需' + matText(aid.materials) + '。';
    const avail = contributionBalances(p)?.available ?? 0;
    return avail >= aid.contribution ? '' : '可用贡献不足（需 ' + aid.contribution + '，现有 ' + avail + '）；可到事务堂领取日常差事。';
  }
  if (itemCount(p, name) > 0) return '手里已有一份' + name + '，用掉之后才能再兑。';
  const prior = recordOf(p).exchanged?.[name] ?? 0;
  const r = PILL_NAMES.includes(name)
    ? exchangeGoldenPill({ grade: gradeOfPill(name)!, contribution: contributionBalances(p)?.available ?? 0, priorCount: prior })
    : exchangeTribulationPill({ name, contribution: contributionBalances(p)?.available ?? 0, priorCount: prior });
  if (r.ok) return '';
  return r.reason === 'contribution_short' ? '可用贡献不足；可到事务堂领取日常差事。' : '兑换请求有误。';
}
/** 兑换价（供视图显示）；未知物品 undefined */
export function goldenExchangePriceOf(p: Player, name: string): number | undefined {
  if (Object.hasOwn(CH3_GOLDEN.tribulationAidExchange, name)) return CH3_GOLDEN.tribulationAidExchange[name]!.contribution;
  const prior = recordOf(p).exchanged?.[name] ?? 0;
  const base = PILL_NAMES.includes(name) ? CH3_GOLDEN.pill.exchangeContribution[gradeOfPill(name)!]
    : Object.hasOwn(CH3_GOLDEN.tribulationPillExchange, name) ? CH3_GOLDEN.tribulationPillExchange[name] : undefined;
  return base === undefined ? undefined : prior > 0 ? Math.round(base * CH3_GOLDEN.pill.reExchangeMul) : base;
}

const say = (events: GameEvent[], p: Player, t: GameEvent['t'], text: string): void => { events.push({ t, text, actor: p.id, loc: p.loc, audience: 'self', memo: t !== 'sys' }); };

registerAction('golden_craft', (state, events, action) => {
  const p = state.player, name = action.name ?? '';
  const refusal = goldenCraftRefusal(state, name);
  if (refusal) { say(events, p, 'sys', refusal); return; }
  const rec = recordOf(p), n = rec.crafts ?? 0;
  let x = ruleSeed(`${p.id}:craft:${n}:${CH3_GOLDEN.revision}`) | 0;
  x = x + 0x6D2B79F5 | 0; let t = Math.imul(x ^ x >>> 15, 1 | x); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
  const u = ((t ^ t >>> 14) >>> 0) / 4294967296;
  const inv: Record<string, number> = {};
  for (const m of [...Object.values(CH3_GOLDEN.pill.craftMaterials).flat(), ...Object.values(CH3_GOLDEN.tribulationPillCraft).flatMap(r => r.materials)]) inv[m.itemId] = itemCount(p, m.itemId);
  const r = PILL_NAMES.includes(name) ? craftGoldenPill(gradeOfPill(name)!, inv, u) : craftTribulationPill(name, inv, u);
  if (!r.ok) { say(events, p, 'sys', '材料不足，未开炉。'); return; }
  for (const m of r.consumed) if (!removeItem(p, m.itemId, m.quantity)) throw new Error('golden_craft_inventory_changed');
  if (r.success) addItem(p, name, 1);
  p.flags.goldenCore = { ...rec, crafts: n + 1, at: rec.at || dayOf(state) };
  say(events, p, r.success ? 'good' : 'sys', r.success
    ? '陈药师守了一炉火，揭盖时一股药香散开——' + name + '成了一枚，已入背包。耗去' + matText(r.consumed) + '。'
    : '炉里的火色不对，陈药师叹了口气：「这炉没成。」耗去' + matText(r.consumed) + '，材料不退。');
  state.acted = true;
});

registerAction('golden_exchange', (state, events, action) => {
  const p = state.player, name = action.name ?? '', id = action.id ?? '';
  const refusal = goldenExchangeRefusal(state, id, name);
  if (refusal) { say(events, p, 'sys', refusal); return; }
  const aid = Object.hasOwn(CH3_GOLDEN.tribulationAidExchange, name) ? CH3_GOLDEN.tribulationAidExchange[name]! : undefined;
  const price = goldenExchangePriceOf(p, name)!;
  const paid = spend(beginContributionAction(p, events), 'sect_exchange', price, 'exchange:golden:' + Buffer.from(name).toString('hex'));   /* 操作键只允许 ASCII */
  if (!paid.ok) { say(events, p, 'sys', '贡献账目无法结算，未进行兑换。'); return; }
  for (const m of aid?.materials ?? []) if (!removeItem(p, m.itemId, m.quantity)) throw new Error('golden_exchange_inventory_changed');
  addItem(p, name, 1);
  const rec = recordOf(p);
  if (!aid) p.flags.goldenCore = { ...rec, at: rec.at || dayOf(state), exchanged: { ...(rec.exchanged ?? {}), [name]: (rec.exchanged?.[name] ?? 0) + 1 } };
  say(events, p, 'good', '丹房执事验过你的贡献，兑给你' + name + '一份，扣去' + price + '点贡献' + (aid?.materials.length ? '与' + matText(aid.materials) : '') + '。');
  state.acted = true;
});

/** 准备面板里的「怎么获取」条目（服务端算好可用性与理由，前端只显示与回传） */
export function acquisitionEntriesOf(state: Pick<GameState, 'player' | 'world'>): AcquisitionEntryView[] {
  const p = state.player, cfg = playerSectConfig(p), out: AcquisitionEntryView[] = [];
  const pills = [...PILL_NAMES, ...TRIB_PILLS];
  for (const name of pills) {
    const need = PILL_NAMES.includes(name) ? CH3_GOLDEN.pill.craftMaterials[gradeOfPill(name)!] : CH3_GOLDEN.tribulationPillCraft[name]!.materials;
    const rate = PILL_NAMES.includes(name) ? CH3_GOLDEN.pill.craftRate[gradeOfPill(name)!] : CH3_GOLDEN.tribulationPillCraft[name]!.rate;
    const reason = goldenCraftRefusal(state, name);
    out.push({ key: 'craft:' + name, via: 'craft', item: name, owned: itemCount(p, name), place: '回春药铺 · 陈药师', cost: matText(need) + ' · 成丹率约 ' + Math.round(rate * 100) + '%',
      status: reason ? 'blocked' : 'available', ...(reason ? { reason } : {}), action: { type: 'golden_craft', id: CH3_GOLDEN.craftVenue.npcId, name } });
  }
  for (const name of [...pills, ...AIDS]) {
    const price = goldenExchangePriceOf(p, name)!;
    const id = cfg?.roles.pillVendor ?? '';
    const reason = goldenExchangeRefusal(state, id, name);
    const aid = Object.hasOwn(CH3_GOLDEN.tribulationAidExchange, name) ? CH3_GOLDEN.tribulationAidExchange[name]! : undefined;
    out.push({ key: 'exchange:' + name, via: 'exchange', item: name, owned: itemCount(p, name), place: '本宗丹房 · 丹药执事', cost: price + ' 贡献' + (aid?.materials.length ? ' + ' + matText(aid.materials) : ''),
      status: reason ? 'blocked' : 'available', ...(reason ? { reason } : {}), action: { type: 'golden_exchange', id, name } });
  }
  return out;
}
