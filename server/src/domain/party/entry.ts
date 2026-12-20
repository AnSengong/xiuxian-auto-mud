/**
 * Party dungeon admission. A dungeon is either secret-realm backed (token, daily and open state come from the realm registry)
 * or region backed (TEAM-ALL-REALM-01: no token, one daily ledger entry per template). One place decides refusal and debit.
 */
import type { GameState, Player } from '../types.ts';
import type { PartyDungeonDef } from '../data/party-dungeons.ts';
import { realmDef } from '../secret-realm/registry.ts';
import { consumeRealmEntry, enterRefusal, runsToday } from '../secret-realm/rules.ts';
import { cultivationAccessRefusal, meetsStageRequirement, meetsQiRequirement, stageRequirementText } from '../cultivation/stage-access.ts';
import { itemCount } from '../store.ts';
import { REALM_TOKEN } from '../data/secret-realms.ts';
import { goldenCoreEnabled } from '../cultivation/golden-gate.ts';

export const partyEntryLoc = (d: PartyDungeonDef): string | undefined => d.trial ? d.trial.entryLoc : realmDef(d.realmKey ?? '')?.entryLoc;

/** One line for the preparation panel: what entering costs. */
export function partyCostNote(d: PartyDungeonDef): string {
  return d.trial ? `每名真人今日限入${d.trial.daily}次，不消耗秘境令。` : '每名真人消耗一枚秘境令，与独自入境共用今日次数。';
}

export function partyEnterRefusal(state: GameState, d: PartyDungeonDef): string {
  const t = d.trial;
  if (!t) { const def = d.realmKey ? realmDef(d.realmKey) : undefined; return def ? enterRefusal(state, def) : '这里没有通往' + d.name + '的界口。'; }
  const p = state.player, stage = cultivationAccessRefusal(p);
  if (stage) return stage;
  if (p.loc !== t.entryLoc) return '这里没有通往' + d.name + '的入口。';
  if (p.flags.secretRealm?.run) return '你已身在秘境之中。';
  if (p.flags.battle) return '先把眼前这一架打完。';
  if (t.minStage.realmId === 'golden' && !goldenCoreEnabled()) return d.name + '尚未开放。';
  if (!meetsStageRequirement(p, { realm: t.minStage.realmId, layer: t.minStage.layer })) return d.name + '凶险，境界不足。';
  if (runsToday(p, d.id, state.world.day) >= t.daily) return `今日已入${d.name}${t.daily}次，要等明日才能再入。`;
  return '';
}

/** UX-B7b: read-only facts for the trial card and the pre-departure checks (same rules as partyEnterRefusal, split per item). */
export interface PartyTrialFacts { readonly realmText: string; readonly realmOk: boolean; readonly open: boolean; readonly dailyMax: number; readonly dailyUsed: number; readonly token: boolean; readonly hasToken: boolean }
export function partyTrialFacts(state: GameState, d: PartyDungeonDef): PartyTrialFacts {
  const p = state.player, t = d.trial;
  if (t) return { realmText: stageRequirementText({ realm: t.minStage.realmId, layer: t.minStage.layer }), realmOk: meetsStageRequirement(p, { realm: t.minStage.realmId, layer: t.minStage.layer }),
    open: t.minStage.realmId !== 'golden' || goldenCoreEnabled(), dailyMax: t.daily, dailyUsed: runsToday(p, d.id, state.world.day), token: false, hasToken: false };
  const def = d.realmKey ? realmDef(d.realmKey) : undefined, min = def?.levels[0] ?? 1;
  return { realmText: '炼气' + '一二三四五六七八九'[min - 1] + '层以上', realmOk: meetsQiRequirement(p, min), open: !!def, dailyMax: def?.daily ?? 0, dailyUsed: def ? runsToday(p, def.key, state.world.day) : 0,
    token: true, hasToken: itemCount(p, REALM_TOKEN) > 0 };
}

/** Debit one admission; the caller owns the transaction and has just passed partyEnterRefusal. */
export function consumePartyEntry(p: Player, d: PartyDungeonDef, day: number): void {
  const def = d.realmKey ? realmDef(d.realmKey) : undefined;
  if (!d.trial) { if (!def) throw Error('party_template_not_found'); consumeRealmEntry(p, def, day); return; }
  const count = runsToday(p, d.id, day);
  if (count >= d.trial.daily) throw Error('realm_entry_changed');
  const f = (p.flags.secretRealm ??= {});
  f.daily = { day, runs: { ...(f.daily?.day === day ? f.daily.runs : {}), [d.id]: count + 1 } };
}
