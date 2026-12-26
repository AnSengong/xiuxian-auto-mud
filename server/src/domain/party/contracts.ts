/**
 * TEAM-00 · 混编小队（真人玩家 + 同门 NPC）的契约。**只有类型、闭集常量与纯校验函数**：没有规则、没有 IO、不读世界、不接任何入口，
 * 所以它本身不让游戏里多出任何东西——它是 TEAM-01-A..H 的共同语言，也是审计结论（`PLAN/TEAM-CONTRACT.md`）里"冻结的边界"的可校验形态。
 *
 * 审计查实的三件事（证据见 `EVIDENCE/TEAM-00/`）：
 *   1. 战斗引擎是封闭的 1v1（`Side = 'player' | 'enemy'`，`BattleState` 恰好一个 player 和一个 enemy）；战斗记录挂在**一个玩家**的 `flags.battle` 上。
 *      朴素地把 N 个成员轮流当 player 打同一个首领，首领一个队伍回合会出手 N 次（运行探针 F3：3 次 vs 想要 1 次）。
 *   2. 仓库里没有任何 Party / Instance 模型（同行 / 约定 / 护送都是「一个玩家 ↔ 一个 NPC」）；私有世界实例按 owner 归属，不是多人参与。
 *   3. 同行（P0）与护送（escort）不是队伍同意：它们不授予战斗参与，也不占用 NPC 去打副本。
 */

export const PARTY_MIN_MEMBERS = 2;
export const PARTY_MAX_MEMBERS = 4;
/** 至少要有一名真人玩家（队长）——纯 NPC 队伍没有人能下指令、领奖、掉线暂停 */
export const PARTY_MAX_NPC_MEMBERS = PARTY_MAX_MEMBERS - 1;

export type PartyMemberKind = 'player' | 'npc';
/** 前锋 / 治疗补给 / 侦查 / 阵法——NPC 按规则行为权重行动，不在每一步调模型 */
export type PartyNpcRole = 'vanguard' | 'support' | 'scout' | 'formation';
export const PARTY_NPC_ROLES: readonly PartyNpcRole[] = Object.freeze(['vanguard', 'support', 'scout', 'formation']);
export type PartyStatus = 'forming' | 'ready' | 'in_instance' | 'paused' | 'disbanded';

export interface PartyMember {
  readonly kind: PartyMemberKind;
  readonly id: string;
  /** 只有 NPC 有队伍职能；真人玩家自己出招 */
  readonly role?: PartyNpcRole;
  readonly joinedAt: number;
}
export const memberKey = (m: Pick<PartyMember, 'kind' | 'id'>): string => m.kind + ':' + m.id;

export interface Party {
  readonly id: string;
  readonly leaderPlayerId: string;
  readonly members: readonly PartyMember[];
  readonly status: PartyStatus;
  /** 每次变更 +1；旧请求带旧 revision 一律作废（防重复点击 / 并发） */
  readonly revision: number;
  readonly createdAt: number;
  /** 只在 in_instance / paused 时有 */
  readonly instanceId?: string;
}

/** 同意的范围只有一种：为这个队伍打副本。P0 的约定 / 同行 / 护送、自由聊天里的一句「好」都不是它（见 PARTY_CONSENT_NEVER_FROM） */
export type InviteConsent = 'pending' | 'accepted' | 'declined' | 'expired' | 'revoked';
export interface PartyInvite {
  readonly inviteId: string;
  readonly issuerPlayerId: string;
  readonly partyId: string;
  readonly targetKind: PartyMemberKind;
  readonly targetId: string;
  readonly role?: PartyNpcRole;
  readonly expiresAt: number;
  readonly consent: InviteConsent;
  readonly consentScope: 'party_combat';
}
/** 真人：本人点击接受；NPC：规则表（`npcPartyEligibility`）通过后由规则代为表态，不能被说服、不能被强拉 */
export type InviteConsentSource = 'player_accept' | 'npc_rule_accept';
export const PARTY_CONSENT_NEVER_FROM: readonly string[] = Object.freeze(['p0_pledge', 'p0_escort', 'dialogue_text', 'ai_reply']);

export type InstancePhase = 'recon' | 'formation' | 'boss' | 'settled' | 'expired' | 'aborted';
export interface PartyInstance {
  readonly id: string;
  readonly templateId: string;
  /** 开场时的成员快照；之后成员变动走明确的离队 / 替补规则，不改快照 */
  readonly partySnapshot: readonly PartyMember[];
  readonly phase: InstancePhase;
  readonly stageIndex: number;
  readonly revision: number;
  readonly createdAt: number;
  readonly expiresAt: number;
  /** 副本里发生的事实（正式世界事件 id）——回声与回访都读这些，不读台词 */
  readonly worldFactRefs: readonly number[];
}

export type RewardEligibility = 'eligible' | 'ineligible' | 'forfeited';
export interface Participation {
  readonly memberKey: string;
  readonly actions: number;
  readonly contribution: number;
  readonly resourceConsumption: Readonly<Record<string, number>>;
  readonly rewardEligibility: RewardEligibility;
}

/** NPC / 玩家被某个副本占用的令牌：到期必须有回执，避免队伍 / 装备 / NPC 卡死 */
export interface OccupancyToken {
  readonly holderKey: string;
  readonly instanceId: string;
  readonly acquiredAt: number;
  readonly expiresAt: number;
}

/* ───────────── 纯校验：队伍结构 ───────────── */

export type PartyViolation =
  | 'size' | 'duplicate_member' | 'bad_member' | 'no_player' | 'too_many_npc' | 'leader_not_member' | 'leader_not_player'
  | 'npc_without_role' | 'player_with_role' | 'bad_revision' | 'instance_mismatch';
const isId = (x: unknown): x is string => typeof x === 'string' && x.length > 0 && x.length <= 64;

/** 一支队伍结构上合不合法；不判世界事实（人在不在场、NPC 空不空闲由 `npcPartyEligibility` 与运行时判） */
export function partyViolations(p: Party): PartyViolation[] {
  const out: PartyViolation[] = [];
  const members = Array.isArray(p.members) ? p.members : [];
  // 组建中的队伍可以只有队长一人（TEAM-01-A）；已散伙的队伍只是一份历史记录，下限不再约束；其余状态至少两人
  const minSize = p.status === 'forming' ? 1 : p.status === 'disbanded' ? 0 : PARTY_MIN_MEMBERS;
  if (members.length < minSize || members.length > PARTY_MAX_MEMBERS) out.push('size');
  if (members.some(m => !m || (m.kind !== 'player' && m.kind !== 'npc') || !isId(m.id))) out.push('bad_member');
  const keys = members.filter(m => m && isId(m.id)).map(memberKey);
  if (new Set(keys).size !== keys.length) out.push('duplicate_member');
  const players = members.filter(m => m?.kind === 'player'), npcs = members.filter(m => m?.kind === 'npc');
  if (!players.length) out.push('no_player');
  if (npcs.length > PARTY_MAX_NPC_MEMBERS) out.push('too_many_npc');
  const leader = members.find(m => m?.id === p.leaderPlayerId);
  if (!leader) out.push('leader_not_member'); else if (leader.kind !== 'player') out.push('leader_not_player');
  if (npcs.some(m => !m.role || !PARTY_NPC_ROLES.includes(m.role))) out.push('npc_without_role');
  if (players.some(m => m.role !== undefined)) out.push('player_with_role');
  if (!Number.isSafeInteger(p.revision) || p.revision < 0) out.push('bad_revision');
  const inInstance = p.status === 'in_instance' || p.status === 'paused';
  if (inInstance !== (p.instanceId !== undefined)) out.push('instance_mismatch');
  return out;
}

/* ───────────── 纯校验：同意 ───────────── */

export type ConsentRefusal = 'not_pending' | 'expired' | 'wrong_actor' | 'wrong_scope' | 'forbidden_source' | 'wrong_source';
/** 谁、凭什么、在什么时候能让一份邀请变成 accepted；返回空串表示可以。P0 约定 / 护送 / 聊天里的「好」一律不算。 */
export function consentRefusal(invite: PartyInvite, by: { id: string; source: string; at: number }): ConsentRefusal | '' {
  if (invite.consentScope !== 'party_combat') return 'wrong_scope';
  if (PARTY_CONSENT_NEVER_FROM.includes(by.source)) return 'forbidden_source';
  if (invite.consent !== 'pending') return 'not_pending';
  if (by.at >= invite.expiresAt) return 'expired';
  if (by.id !== invite.targetId) return 'wrong_actor';
  const want: InviteConsentSource = invite.targetKind === 'player' ? 'player_accept' : 'npc_rule_accept';
  return by.source === want ? '' : 'wrong_source';
}

/* ───────────── 纯校验：NPC 能不能被拉进队伍 ───────────── */

/** 运行时把世界事实抄成这张快照再问；本模块不读世界 */
export interface NpcPartyFacts {
  /** Present only for new invitations under E72; never a stored roster requirement. */
  readonly invitationRelation?: { readonly score: number; readonly trust: number };
  /** 配置里明确登记为「可组队」（静态名单或奇遇落户动态故人）；没登记一律不行 */
  readonly listed: boolean;
  /** 动态可邀 NPC 在运行时解析出的合法职能（静态 NPC 仍以 PARTY_COMPANIONS 为准） */
  readonly resolvedRole?: PartyNpcRole;
  /** 与邀请人在同一地点 */
  readonly present: boolean;
  /** 宗门职责人等有固定岗位（`anchored`）——岗位不能被抽走去打副本 */
  readonly anchored: boolean;
  readonly tier: 0 | 1 | 2 | 3;
  readonly transient: boolean;
  readonly departed: boolean;
  readonly asleep: boolean;
  readonly headingHome: boolean;
  /** 正被某个玩家护送带着走 */
  readonly escorted: boolean;
  /** 当前职务忙碌度；与世界因果线用同一条口径（>= 2 即不可用） */
  readonly dutyBusy: number;
  /** 已被哪个副本占用 */
  readonly occupiedBy?: string;
  readonly alreadyInThisParty: boolean;
}
export type NpcPartyRefusal =
  | 'not_listed' | 'anchored_post' | 'tier3_core' | 'transient' | 'departed' | 'absent' | 'asleep' | 'heading_home'
  | 'escorted' | 'on_duty' | 'occupied' | 'already_member' | 'relation_hostile' | 'relation_unfamiliar';
/** 拒绝原因的优先级就是这个数组的顺序（同时有多个原因时报最靠前的那个），定死以便测试与文案稳定 */
export const NPC_PARTY_REFUSAL_ORDER: readonly NpcPartyRefusal[] = Object.freeze([
  'already_member', 'not_listed', 'anchored_post', 'tier3_core', 'transient', 'departed', 'absent', 'asleep', 'heading_home', 'escorted', 'on_duty', 'occupied', 'relation_hostile', 'relation_unfamiliar'
]);
export function npcPartyRefusal(f: NpcPartyFacts): NpcPartyRefusal | '' {
  const blocked: Record<NpcPartyRefusal, boolean> = {
    already_member: f.alreadyInThisParty, not_listed: !f.listed, anchored_post: f.anchored, tier3_core: f.tier === 3, transient: f.transient,
    departed: f.departed, absent: !f.present, asleep: f.asleep, heading_home: f.headingHome, escorted: f.escorted, on_duty: f.dutyBusy >= 2, occupied: f.occupiedBy !== undefined,
    relation_hostile: f.invitationRelation !== undefined && f.invitationRelation.score < 0,
    relation_unfamiliar: f.invitationRelation !== undefined && !(f.invitationRelation.score >= 4 && f.invitationRelation.trust >= 2)
  };
  return NPC_PARTY_REFUSAL_ORDER.find(r => blocked[r]) ?? '';
}

/* ───────────── 冻结的战斗适配边界（文字版；TEAM-01-C 的每条测试对应其中一条） ───────────── */

export interface CombatInvariant { readonly id: string; readonly rule: string }
export const PARTY_COMBAT_INVARIANTS: readonly CombatInvariant[] = Object.freeze([
  { id: 'I1', rule: '没有队友时（BattleState 无 allies）引擎的全部行为——结算、随机数消耗顺序、存档形状、事件——与改动前逐字节相同；用「原版抄进测试」的差分测试钉死。' },
  { id: 'I2', rule: '命中、伤害、状态、护盾、冷却、物品消耗只有一份实现（引擎里现有的）；适配层只调用、不复写；不得出现第二套数值公式。' },
  { id: 'I3', rule: '只有存在队友时才多消耗随机数，并追加在既有顺序之后，顺序写进引擎文件头的契约；种子相同则整场可复现。' },
  { id: 'I4', rule: '首领（敌方）在一个队伍回合里恰好出手一次，不随成员数变多。' },
  { id: 'I5', rule: '每名成员每回合至多出手一次，按队伍顺序，排在「掷骰定先手」之后；被控制的成员这次被挡下。' },
  { id: 'I6', rule: '对己方单位的招式（治疗 / 护盾 / 回灵）必须显式写目标，且由 commandBlock 校验目标是队友；不存在「默认落在谁身上」的猜测。' },
  { id: 'I7', rule: '真人成员的气血 / 灵力 / 物品是他自己的玩家行，同一个 SQLite 事务里 fresh-load 并写回；NPC 成员的战斗内气血只属于实例，不写世界里的 NPC 状态（受伤的后续回响走正式事实）。' },
  { id: 'I8', rule: '队伍战斗的记录挂在 Instance 上而不是任何一个玩家的 flags.battle；成员只持有指向实例的指针，并在实例期间被 Gateway 挡下无关动作（与 battleAllows 同一口径）。' },
  { id: 'I9', rule: '结算每个实例只发生一次，在同一事务里按显式规则分发各成员的奖励；NPC 不拿真人的个人奖励；重复击杀首领、同时点领奖、背包已满都不重复发放。' },
  { id: 'I10', rule: '成员出招携带 instanceId 与回合（revision）；过期的请求只回「战况以眼前为准」，不改任何东西。' },
  { id: 'I11', rule: '存档读口对队友单位逐个严格校验（与现有 unitOk 同强度）；未知字段不得像今天的 state 那样被原样带过去。' }
]);
