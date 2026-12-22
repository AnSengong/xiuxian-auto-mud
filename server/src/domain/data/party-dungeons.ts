/** TEAM-01-F: reuse the registered realm, entry, enemies and daily allowance.
 *  TEAM-ALL-REALM-01: golden / nascent / spirit party trials reuse the region's own registered enemies instead of a secret realm.
 *  Stat ramps and rewards below are CANDIDATES from tools/team-all-realm (relative difficulty only, baseline unequipped party). */
export interface PartyTrial {
  /** Where the party must stand to enter; the region's own map gate already decides who can be there. */
  readonly entryLoc: string;
  readonly minStage: { readonly realmId: 'golden' | 'nascent' | 'spirit'; readonly layer: number };
  /** BEASTS keys for stages 1..3. */
  readonly enemyKeys: readonly [string, string, string];
  /** Hp multiplier per stage on top of the roster-size scale (attack follows the square root). */
  readonly stageScale: readonly [number, number, number];
  /** Entries per player per world day; shares the secret-realm daily ledger under the template id. */
  readonly daily: number;
}
export interface PartyDungeonDef {
  readonly id: string; readonly name: string; readonly stages: readonly string[];
  readonly reward: { readonly stones: number; readonly contributionStep: number; readonly bonusCap: number; readonly item: string; readonly count: number };
  /** Secret-realm backed (entry, token, daily and enemies come from the realm registry). */
  readonly realmKey?: string;
  /** Region backed (no token). Exactly one of realmKey / trial is set. */
  readonly trial?: PartyTrial;
}
export const PARTY_DUNGEONS: readonly PartyDungeonDef[] = [
  { id: 'yaogu_party', realmKey: 'yaogu', name: '药谷同行试炼', stages: ['探路', '破阵', '首领'], reward: { stones: 10, contributionStep: 20, bonusCap: 20, item: '雾隐草', count: 1 } },
  { id: 'jindeng_party', name: '烬灯原同行试炼', stages: ['探路', '破阵', '首领'], reward: { stones: 20, contributionStep: 20, bonusCap: 20, item: '灯芯灰', count: 1 },
    trial: { entryLoc: 'gd_lamp_plain', minStage: { realmId: 'golden', layer: 1 }, enemyKeys: ['gd_lamp_fox', 'gd_lamp_keeper', 'gd_ash_warden'], stageScale: [0.65, 0.75, 0.91], daily: 1 } },
  { id: 'chaowen_party', name: '潮纹芦滩同行试炼', stages: ['探路', '破阵', '首领'], reward: { stones: 40, contributionStep: 20, bonusCap: 40, item: '潮纹砂', count: 1 },
    trial: { entryLoc: 'ns_reed', minStage: { realmId: 'nascent', layer: 1 }, enemyKeys: ['ns_tide_crab', 'ns_reed_eel', 'ns_tide_warden'], stageScale: [0.75, 0.86, 1.05], daily: 1 } },
  { id: 'huiguang_party', name: '回光浅滩同行试炼', stages: ['探路', '破阵', '首领'], reward: { stones: 60, contributionStep: 20, bonusCap: 60, item: '回光砂', count: 1 },
    trial: { entryLoc: 'dy_marsh', minStage: { realmId: 'spirit', layer: 1 }, enemyKeys: ['dy_glint_crab', 'dy_sand_gull', 'dy_marsh_warden'], stageScale: [0.75, 0.86, 1.05], daily: 1 } }
];
export const partyDungeon = (id: string): PartyDungeonDef | undefined => PARTY_DUNGEONS.find(d => d.id === id);
