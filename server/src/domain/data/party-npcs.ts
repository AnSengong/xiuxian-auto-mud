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

/** Instance supplies are finite and never granted to a player's inventory. */
export const PARTY_NPC_KITS:Readonly<Record<string,{abilities:readonly string[];items:Readonly<Record<string,number>>}>>={
  luyuanzhou:{abilities:['art_edge'],items:{'疗伤丹':1}},
  yezhiqiu:{abilities:['art_step','art_edge'],items:{'疗伤丹':1}},
  duheng:{abilities:['art_vital','spell_aegis'],items:{'疗伤丹':2,'聚气散':1}}
};

export interface PartyNpcEntry { readonly role: PartyNpcRole; readonly sectId: string; readonly why: string }

export const PARTY_COMPANIONS: Readonly<Record<string, PartyNpcEntry>> = Object.freeze({
  luyuanzhou: Object.freeze({ role: 'vanguard' as const, sectId: 'qingyun', why: '外门同门，用功而少言；在演武场出没，适合当前锋' }),
  yezhiqiu: Object.freeze({ role: 'scout' as const, sectId: 'qingyun', why: '外门同门，说话骄傲嘴硬、眼尖手快；适合侦查' }),
  duheng: Object.freeze({ role: 'support' as const, sectId: 'qingyun', why: '内门师兄，嘴硬心软；适合治疗补给' })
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

export const partyNpcRoleOf = (npcId: string): PartyNpcRole | undefined => (Object.hasOwn(PARTY_COMPANIONS, npcId) ? PARTY_COMPANIONS[npcId].role : undefined);
