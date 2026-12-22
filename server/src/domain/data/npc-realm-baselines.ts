/** C2-44 approved author baselines. NPC ranks extend the player display range only here. */
export const NPC_REALM_NAMES = ['凡人','炼气一层','炼气二层','炼气三层','炼气四层','炼气五层',
  '炼气六层','炼气七层','炼气八层','炼气九层','筑基初期','筑基中期','筑基后期',
  '金丹初期','金丹中期','金丹后期'] as const;
/** Explicit high-stage display extension; preserve the original sixteen-entry public constant. */
const HIGH_NPC_REALM_NAMES = ['元婴初期','元婴中期','元婴后期','化神初期','化神中期','化神后期'] as const;
export type NpcGrowthPolicy = 'fixed_peer' | 'story_hold' | 'fortune' | 'mortal_hold';
export interface NpcRealmBaseline { version: 1; previousRealm0: number; growthPolicy: NpcGrowthPolicy }
export const npcRealmName = (rank: number): string => NPC_REALM_NAMES[rank] ?? HIGH_NPC_REALM_NAMES[rank-NPC_REALM_NAMES.length] ?? '境界未明';
type Profile = { realm0: number; realmBaseline: NpcRealmBaseline };
const profile = (realm0: number, growthPolicy: NpcGrowthPolicy = 'story_hold', previousRealm0 = 0): Profile =>
  ({ realm0, realmBaseline: { version: 1, previousRealm0, growthPolicy } });
/** Role / duty / cast template keys, never runtime NPC IDs in rule branches. */
export const NPC_REALM_BASELINES = {
  officer: profile(7), gardener: profile(4), miner: profile(5), forger: profile(8),
  pillVendor: profile(6), lecturer: profile(10), librarian: profile(12),
  duty_inquiry: profile(1, 'fixed_peer', 1), tidy_shared_tools: profile(1, 'fixed_peer', 1),
  sort_public_scrolls: profile(1, 'fixed_peer', 1),
  luyuanzhou: profile(3, 'fixed_peer'), yezhiqiu: profile(3, 'fixed_peer'),
  hanzhao: profile(10), duheng: profile(10), wenshuyao: profile(11), guisao: profile(2),
  qinsu: profile(9), linmu: profile(4), huzhanggui: profile(5, 'fortune'), laoge: profile(0, 'mortal_hold'),
  admission_elder: profile(12),
  /* CH3-GOLDEN-CORE-01：宗主（金丹后期）、渡劫台管事 / 赛事裁判（金丹初 / 中）、借雷坡守灯人（金丹初） */
  zongzhu: profile(15), chushuye: profile(13), qiaoyuntang: profile(14), shoudeng: profile(13),
  /* CH3-SPAR：剑阁来客（金丹中期，切磋对手） */
  jiange_guest: profile(14)
} satisfies Record<string, Profile>;
export function npcRealmBaselineFields(key: string): Profile {
  if (!Object.hasOwn(NPC_REALM_BASELINES, key)) throw Error('npc_realm_profile_unknown:' + key);
  const p = NPC_REALM_BASELINES[key as keyof typeof NPC_REALM_BASELINES];
  return { realm0: p.realm0, realmBaseline: { ...p.realmBaseline } };
}
