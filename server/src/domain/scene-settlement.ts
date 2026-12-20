import type { Player, Action, GameEvent } from './types.ts';
import type { SceneSettlement } from '../shared/scene-settlement.ts';
import type { Ch1RewardReceipt } from '../shared/ch1-ux.ts';
import { slotOfItem, isEquipped } from './data/item-slots.ts';
import { cultivationName } from './cultivation/stage.ts';
import { playerStage } from './cultivation/player-stage.ts';
import { contributionBalances } from './sect-contribution.ts';
import { selectedSectId } from './sect-account.ts';
import { latestBreakthroughReceipt } from './cultivation/receipt.ts';

/** Public, validated tournament projection; this reader grants no eligibility. */
interface TournamentFacts {
  id: string; seasonNo: number; registered?: string; canWithdraw: boolean;
  awards: Array<{ seasonNo: number; publicClaimed: boolean; contributionClaimed: boolean }>;
}
export interface SettlementContext { tournamentBefore?: TournamentFacts; tournamentAfter?: TournamentFacts }

/** Real state immediately around Gateway settlement; never inferred from prose or HTTP ok alone. */
export function sceneSettlementOf(before: Player, after: Player, action: Action, events: readonly GameEvent[],
  ids: readonly number[], ok: boolean, reward?: Ch1RewardReceipt, context: SettlementContext = {}): SceneSettlement | undefined {
  const trade = ['buy', 'sell'].includes(action.type);
  const major = trade || action.type === 'breakthrough' || (action.type === 'tournament' && action.tournament?.op !== 'start') ||
    !!reward || ['quest_submit', 'quest_claim'].includes(action.type) || (action.type === 'sect_task' && action.name === 'submit');
  if (!major) return;
  const cost: SceneSettlement['cost'] = [], gain: SceneSettlement['gain'] = [], progress: string[] = [];
  function balance(label: string, previous: number, current: number): void {
    if (current < previous) cost.push({ text: label+' '+(previous-current)+' · 余 '+current });
    if (current > previous) gain.push({ text: label+' '+(current-previous)+' · 余 '+current });
  }
  const count = (p: Player) => {
    const out = new Map<string, number>();
    for (const i of p.items) if (!i.quest) out.set(i.name, (out.get(i.name) ?? 0) + i.n);
    return out;
  };
  const a = count(before), b = count(after);
  balance('灵石', before.stones, after.stones);
  balance('中品灵石', before.flags.chapter2?.wallet?.mid ?? 0, after.flags.chapter2?.wallet?.mid ?? 0);
  for (const name of new Set([...a.keys(), ...b.keys()])) {
    const n = (b.get(name) ?? 0) - (a.get(name) ?? 0);
    if (n < 0) cost.push({ item: name, text: name+' ×'+(-n) });
    if (n > 0) gain.push({ item: name, text: name+' ×'+n, ...(action.type === 'buy' ? {
      note: slotOfItem(name) ? '已入背包 · ' + (isEquipped(after, name) ? '同名物品已装备' : '未装备') : '已入背包'
    } : {}) });
  }
  if (!trade) {
    balance('修为', before.cult, after.cult);
    const ca = contributionBalances(before), cb = contributionBalances(after);
    if (ca && cb && selectedSectId(before) === selectedSectId(after)) balance('可用宗门贡献', ca.available, cb.available);
    const prev = cultivationName(playerStage(before)), next = cultivationName(playerStage(after));
    if (prev !== next) progress.push(prev+' → '+next);
    for (const [key, value] of Object.entries(after.quests)) if (value !== before.quests[key])
      progress.push((reward?.title ?? '任务记录')+' · '+(before.quests[key] ?? 0)+' → '+value);
  }
  const tb = context.tournamentBefore, ta = context.tournamentAfter, request = action.tournament;
  if (action.type === 'tournament' && request && tb && ta && tb.id === ta.id && tb.seasonNo === ta.seasonNo) {
    if (request.op === 'register' && !tb.registered && ta.registered) progress.push('已报名 · ' + ta.registered);
    if (request.op === 'withdraw' && tb.canWithdraw && !ta.canWithdraw) progress.push('本届退赛已记录');
    if (request.op === 'claim') {
      const x = tb.awards.find(a => a.seasonNo === request.seasonNo), y = ta.awards.find(a => a.seasonNo === request.seasonNo);
      const field = request.kind === 'contribution' ? 'contributionClaimed' : 'publicClaimed';
      if (x && y && !x[field] && y[field]) progress.push(request.kind === 'contribution' ? '本宗贡献奖励已领取' : '公开奖励已领取');
    }
  }
  const breakthrough = after.flags.chapter2?.breakthrough;
  const original = latestBreakthroughReceipt(after);
  const replay = action.type === 'breakthrough' && action.id === String((breakthrough?.attemptSeq ?? 0) - 1) &&
    before.flags.chapter2?.breakthrough?.attemptSeq === breakthrough?.attemptSeq && !!original;
  const originalKey = reward?.key ?? (action.type === 'breakthrough' && original &&
    (replay || breakthrough?.attemptSeq !== before.flags.chapter2?.breakthrough?.attemptSeq)
    ? 'breakthrough:'+after.id+':'+original.seq : undefined);
  const changed = cost.length > 0 || gain.length > 0 || progress.length > 0;
  const details = events.filter(e => e.audience === 'self' && !e.journalOnly).map(e => e.text);
  // Replays view original receipts; they are never a second successful payment.
  const state: SceneSettlement['state'] = replay ? 'recorded' : ok && (changed || !!reward) ? 'settled' : 'refused';
  const title = action.type === 'buy' ? '购买' : action.type === 'sell' ? '出售' : action.type === 'breakthrough' ? '破境' : action.type === 'tournament' ? '试会办理' : '交付';
  return {
    key: originalKey ?? ('action:'+action.type+':'+ids.join('-')), title: title + (state === 'settled' ? '已结算' : state === 'refused' ? '未办理' : '原回执'),
    state, eventIds: [...ids], ...(originalKey ? { originalKey } : {}), cost, gain, progress: trade ? [] : [...new Set(progress)], details,
    ...(action.type === 'buy' && gain.some(g => g.item === action.name) ? { inventoryItem: action.name } : {})
  };
}
