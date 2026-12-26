/**
 * TEAM-01-A · 可组队 NPC 名单（配置）。**只有数据**：谁、什么职能、为什么是他。没有在这里登记的 NPC 一律不能入队。
 *
 * 选人的规则（用户 2026-10-23 "按推荐"）：只取**非固定岗位**（不是 `anchored`）、在场时愿意随行的同门；每人挂一个队伍职能。
 *   · 固定岗位的宗门职责人（青云 7 位、苍灵剑宗 7 位、丹霞谷 7 位，全部 `anchored: true`）永远不能被抽走去打副本（契约 `anchored_post`）；
 *   · 剧情绑定的人物、职责岗位上的人（守山、执法、膳堂）也不取。
 *
 * ⚠ 已知缺口（需要用户另行决定）：苍灵剑宗和丹霞谷现在**一个非固定岗位的 NPC 都没有**（各只有 7 位 `anchored` 的职责人），
 * 所以"每宗 1–2 位"在这两宗做不到——目前只有青云宗有可选的人。给这两宗补可组队的同门属于新增内容（配置即可，但要走宗门登记与 tier2 上限的核对），
 * 不在 TEAM-01-A 的范围里。名单是纯配置：补人只加一行，规则一个字不用改。
 */
import type { PartyNpcRole } from '../party/contracts.ts';

export interface PartyNpcCandidateDef {
  readonly anchored?: boolean;
  readonly tier?: number;
  readonly persistence?: string;
  readonly name?: string;
  readonly desc?: string;
}

export interface PartyNpcKit {
  readonly abilities: readonly string[];
  readonly items: Readonly<Record<string, number>>;
}

/** 按队伍职能提供的通用随队配置（供奇遇落户动态故人使用；补给仅限副本实例，绝不入玩家背包）。 */
export const PARTY_ROLE_DEFAULT_KITS: Readonly<Record<PartyNpcRole, PartyNpcKit>> = Object.freeze({
  vanguard: Object.freeze({ abilities: Object.freeze(['art_edge']), items: Object.freeze({ '疗伤丹': 1 }) }),
  scout: Object.freeze({ abilities: Object.freeze(['art_step', 'art_edge']), items: Object.freeze({ '疗伤丹': 1 }) }),
  support: Object.freeze({ abilities: Object.freeze(['art_vital', 'spell_aegis']), items: Object.freeze({ '疗伤丹': 2, '聚气散': 1 }) }),
  formation: Object.freeze({ abilities: Object.freeze(['spell_aegis', 'art_edge']), items: Object.freeze({ '疗伤丹': 1, '聚气散': 1 }) })
});

/** Instance supplies are finite and never granted to a player's inventory. */
export const PARTY_NPC_KITS: Readonly<Record<string, PartyNpcKit>> = Object.freeze({
  luyuanzhou: { abilities: ['art_edge'], items: { '疗伤丹': 1 } },
  yezhiqiu: { abilities: ['art_step', 'art_edge'], items: { '疗伤丹': 1 } },
  duheng: { abilities: ['art_vital', 'spell_aegis'], items: { '疗伤丹': 2, '聚气散': 1 } },
  zhoudatyan: { abilities: ['art_step', 'art_edge'], items: { '疗伤丹': 1 } },
  xuanqingzi: { abilities: ['spell_aegis', 'art_edge'], items: { '疗伤丹': 1, '聚气散': 1 } },
  zhaotieshan: { abilities: ['art_edge'], items: { '疗伤丹': 2 } },
  chenyaoshi: { abilities: ['art_vital', 'spell_aegis'], items: { '疗伤丹': 2, '聚气散': 1 } },
  luchi: { abilities: ['art_step', 'art_edge'], items: { '疗伤丹': 1 } },
  shenbo: { abilities: ['art_edge', 'spell_aegis'], items: { '疗伤丹': 1 } },
  laoge: { abilities: ['spell_aegis', 'art_step'], items: { '疗伤丹': 1, '聚气散': 1 } }
});

export interface PartyNpcEntry { readonly role: PartyNpcRole; readonly sectId: string; readonly why: string }

/** 可组队静态 NPC 名单（青云同门 3 位 + 江湖/城镇非固定岗位 7 位，共 10 位；另支持奇遇落户动态故人）。 */
export const PARTY_COMPANIONS: Readonly<Record<string, PartyNpcEntry>> = Object.freeze({
  luyuanzhou: Object.freeze({ role: 'vanguard' as const, sectId: 'qingyun', why: '外门同门，用功而少言；在演武场出没，适合当前锋' }),
  yezhiqiu: Object.freeze({ role: 'scout' as const, sectId: 'qingyun', why: '外门同门，说话骄傲嘴硬、眼尖手快；适合侦查' }),
  duheng: Object.freeze({ role: 'support' as const, sectId: 'qingyun', why: '内门师兄，嘴硬心软；适合治疗补给' }),
  zhoudatyan: Object.freeze({ role: 'scout' as const, sectId: 'jianghu', why: '山林老猎户，识兽踪与山径，适合探路侦查' }),
  xuanqingzi: Object.freeze({ role: 'formation' as const, sectId: 'jianghu', why: '酒肆老道士，精擅符阵护持，适合稳场阵法' }),
  zhaotieshan: Object.freeze({ role: 'vanguard' as const, sectId: 'jianghu', why: '镇中铁匠，筋骨沉实，适合前排硬抗' }),
  chenyaoshi: Object.freeze({ role: 'support' as const, sectId: 'jianghu', why: '药铺名医，通晓伤科丹药，适合随队疗伤补给' }),
  luchi: Object.freeze({ role: 'scout' as const, sectId: 'jianghu', why: '官道驿卒，脚程极快、耳目灵通，适合侦查策应' }),
  shenbo: Object.freeze({ role: 'vanguard' as const, sectId: 'jianghu', why: '清河渡老渡夫，水性沉稳、力道不俗，适合前锋' }),
  laoge: Object.freeze({ role: 'formation' as const, sectId: 'jianghu', why: '苍灵山口宿老，熟谙山势地脉，适合阵法护持' })
});

/** TEAM-BOND-01: relation granted to each human who claims a cleared dungeon reward, per NPC companion (4 clears reach the 'friend' band). */
export const PARTY_CLEAR_BOND = Object.freeze({ score: 1, dims: Object.freeze({ familiarity: 1, trust: 1, affinity: 1 }) });

/** 明确不取的人和原因（给审阅用；测试保证这些人不在名单里） */
export const PARTY_NPC_EXCLUDED: Readonly<Record<string, string>> = Object.freeze({
  hanzhao: '第二章责任处置线的当事人（留宗接受查问、参与加固），不能被抽走',
  wenshuyao: '主峰核心弟子，少露面，是高阶委托的发布者',
  qinsu: '执法堂弟子，当值岗位',
  linmu: '守山弟子，当值岗位',
  guisao: '膳堂厨娘，当值岗位'
});

export const partyNpcRoleOf = (npcId: string): PartyNpcRole | undefined =>
  (Object.hasOwn(PARTY_COMPANIONS, npcId) ? PARTY_COMPANIONS[npcId]!.role : undefined);

/** 奇遇落户的持久动态活人（`enc_*`、非固定岗位、tier<=2）按身份与原型自动映射队伍职能。 */
export function dynamicPartyNpcRoleOf(npcId: string, def: PartyNpcCandidateDef | null | undefined): PartyNpcRole | undefined {
  if (!def || !npcId.startsWith('enc_')) return undefined;
  if (def.anchored === true || def.persistence === 'transient' || def.tier === 3) return undefined;
  const hay = `${npcId} ${def.name ?? ''} ${def.desc ?? ''}`;
  if (/herb|pill|alchem|药|医|丹|郎中/.test(hay)) return 'support';
  if (/scholar|tao|array|talis|道士|阵|符|书生|先生|卜/.test(hay)) return 'formation';
  if (/hunter|merchant|scout|peddler|猎|商|行脚|樵|探|斥候/.test(hay)) return 'scout';
  return 'vanguard';
}

export function partyNpcRoleFor(npcId: string, def?: PartyNpcCandidateDef | null): PartyNpcRole | undefined {
  return partyNpcRoleOf(npcId) ?? dynamicPartyNpcRoleOf(npcId, def);
}

export function partyNpcKitFor(npcId: string, role?: PartyNpcRole): PartyNpcKit | undefined {
  if (Object.hasOwn(PARTY_NPC_KITS, npcId)) return PARTY_NPC_KITS[npcId];
  return role ? PARTY_ROLE_DEFAULT_KITS[role] : undefined;
}
