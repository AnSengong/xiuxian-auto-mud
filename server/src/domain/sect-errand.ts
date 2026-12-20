/**
 * ★ AIQ-13 / D-AIQ-SECT-FAVOR：**宗门差事** —— 同门与职事低概率托事，办成加深交情。
 *
 * ## 它是什么
 * 玩家与宗门里的委托人（`SectConfig.errands`）当面交谈时，按「每个世界日、每位委托人掷一次」的确定性概率
 * （熟人 15% / 好友 30%），同步发布一件**纯规则**的小差事，四类之一：带话（找本宗另一人说一声）、会合（去本宗某公开地点）、
 * 送物 / 取物（把受托保管的任务物交给本宗某人 / 从某人处取来），办完都回来回报。
 * 送物 / 取物复用宗门外已有的家族与任务物机制（`item_delivery` / `item_fetch`，托付物见 `SECT_ERRAND_ITEMS`）。
 *
 * ## 它不是什么
 *   · 不是外部那条 AI 委托链路：`sideQuestCovers` / `questSelectionPermission` 只认宗门外三位发布者，
 *     且宗门职责 NPC 不授权 AI 选结构（D-263）；这里从候选到发布全是规则，AI 只润色措辞（另一层，见 `sect-errand-voice`）。
 *   · 不是同门「核对当值」（`sect-peer-commission`）：那条是唯一配方、终身一次、带完整性指纹；
 *     差事用独立的配方 ID（`SECT_ERRAND_RECIPES`），`isPeerQuest` 对它返回 false，于是走普通委托的进度 / 结算 / 互动模板。
 *   · 不依赖世界「机会」：差事没有 `opportunitiesOf` 里的机会，接取时的机会校验对它豁免（`acceptQuest`），
 *     其余闸门（发布者在场、可完成、时限、选择卡）一个不少。
 *
 * ## 闸门（全部通过才发；任何一道不过都**零写入**）
 *   发布者在本宗配置里且是本宗的人 · 玩家是该宗成员 · 发布者在场且醒着 · 玩家无赶路 / 战斗 / 遭遇 / 待决选择卡且气血 > 0 ·
 *   熟悉度 ≥ 3 且不提防（`issuerWillEntrust`）· 近来没放过他鸽子 · 他手上没有未了结的事 · 他 12 刻内没托过 ·
 *   **全宗**每个世界日至多一件 · 任务簿没满 · 今日的概率掷点过 · 配置里至少有一个当下去得了的目标。
 *
 * ## 结算
 * 走标准互动模板（`message_return` / `escort_meet` / `item_errand` / `item_fetch_errand`，由 `NPC_TASK_PROFILES` 给委托人绑定）：按约收酬 +2、不取回报 +3；
 * 本模块不新增任何奖励数值，奖励只用既有标签 `stones_minor`。
 */
import type { GameEvent, Player, PlayerQuest, WorldState } from './types.ts';
import { SECTS, type SectConfig } from './data/sects.ts';
import {
  SECT_ERRAND_CHANCE, SECT_ERRAND_DAILY_CAP, SECT_ERRAND_EXPIRY_TICKS, SECT_ERRAND_ITEMS,
  SECT_ERRAND_TITLES, isSectErrandRecipe, sectErrandOpeners, sectErrandClosers, sectErrandRecipeId,
  type SectErrandIssuer, type SectErrandKind, type SectErrandItemCode
} from './data/sect-errands.ts';
import {
  applyQuestProposal, canonicalQuest, MAX_QUEST_LOG, entrustedRecently, recentLetDownFrom, locationReachable,
  questStateOf, rewardTextOf, type QuestProposal
} from './quest-proposal.ts';
import { issuerWillEntrust, hasUnfinishedQuestFrom } from './quest-entrust.ts';
import { familiarityOf } from './social.ts';
import { relationOf } from './relations.ts';
import { isSectMember } from './sect-membership.ts';
import { selectedSectId } from './sect-account.ts';
import { isAsleep } from './npc-schedule.ts';
import { npcDefOf } from './npc-registry.ts';
import { peerPublicGraph } from './sect-peer-lock.ts';
import { hashSeed, worldSeedOf } from './store.ts';
import { TICKS_PER_DAY } from './npc-memory.ts';
import { interactionForQuest } from './task-interaction.ts';

export { isSectErrandRecipe } from './data/sect-errands.ts';
export const isSectErrandQuest = (q: Pick<PlayerQuest, 'combination'>): boolean => isSectErrandRecipe(q.combination?.recipeId);

/** 这位 NPC 是不是某宗配置里的差事委托人（必须同时是该宗的人：第二宗复制配置时不会误认原宗的人） */
export function configuredSectErrand(npcId: string): { sect: SectConfig; issuer: SectErrandIssuer } | undefined {
  for (const sect of Object.values(SECTS)) {
    const issuer = sect.errands?.find(e => e.npcId === npcId);
    if (issuer && Object.hasOwn(sect.npcs, npcId)) return { sect, issuer };
  }
  return undefined;
}

const dayOf = (world: WorldState): number => (typeof world.day === 'number' && Number.isFinite(world.day) ? Math.trunc(world.day) : 0);
const unit = (...parts: Array<string | number>): number => (hashSeed(0, ...parts.map(String)) >>> 0) / 0x100000000;

/** 今天他开口的概率（熟人 / 好友两档；提防或生人不在这里判，由 `issuerWillEntrust` 拦） */
export function sectErrandChance(world: WorldState, player: Player, issuerId: string): number {
  const st = world.npc[issuerId];
  if (!st) return 0;
  return familiarityOf(relationOf(st, player.id)) === 'friend' ? SECT_ERRAND_CHANCE.friend : SECT_ERRAND_CHANCE.acquaintance;
}

/**
 * 今天他想不想开口：**按世界日掷一次**的确定性哈希（种子含玩家 / 委托人 / 世界日）。
 * 同一个人同一天结果恒定 ⇒ 连点交谈刷不出来；不碰 `Math.random`，不消耗世界随机数。
 */
export function sectErrandRollPasses(world: WorldState, player: Player, issuerId: string): boolean {
  return (hashSeed(worldSeedOf(world), 'sect-errand', player.id, issuerId, dayOf(world)) >>> 0) / 0x100000000
    < sectErrandChance(world, player, issuerId);
}

/** 全宗日限：近一个世界日内，这名玩家已收到的本宗差事数是否已到上限（只读任务簿，零新状态） */
export function sectErrandCapReached(world: WorldState, player: Player, sect: SectConfig): boolean {
  const tick = world.tick;
  if (!Number.isFinite(tick)) return true;
  const n = (player.flags.questLog ?? []).filter(q => isSectErrandQuest(q) && Object.hasOwn(sect.npcs, q.issuerNpcId)
    && typeof q.createdAtTick === 'number' && tick >= q.createdAtTick && tick - q.createdAtTick < TICKS_PER_DAY).length;
  return n >= SECT_ERRAND_DAILY_CAP;
}

export interface SectErrandPlan {
  kind: SectErrandKind; targetId: string; targetLoc: string; targetName: string; locName: string;
  /** 送物 / 取物才有：托付物码与物品名 */
  item?: SectErrandItemCode; itemName?: string;
}

/**
 * 选一个当下**真去得了**的目标（纯读）。候选来自配置：talk 按职责找人、meet 按部门找地点；
 * 只取本宗公开地点（`peerPublicGraph`：无门禁、危险度 0、玩家进得去）、人要在世醒着在场、且与玩家当前位置不同并可达。
 * 多个候选时按「玩家 / 委托人 / 世界日」哈希确定性取一个。
 */
export function sectErrandPlanOf(world: WorldState, player: Player, sect: SectConfig, issuer: SectErrandIssuer): SectErrandPlan | null {
  const graph = peerPublicGraph(player, sect);
  const out: SectErrandPlan[] = [];
  const reachable = (loc: string): boolean => !!graph[loc] && loc !== player.loc && locationReachable(player.loc, loc, graph);
  /* 带话对象 = 按职责找的人 ∪ 配置里点名的本宗同门 / 卡司（去重；必须是本宗的人） */
  const talkIds = [...new Set([...issuer.talk.map(role => sect.roles[role]), ...(issuer.talkNpcs ?? [])])];
  for (const id of talkIds) {
    const st = id ? world.npc[id] : undefined, def = id ? npcDefOf(world, id) : undefined;
    if (!id || !Object.hasOwn(sect.npcs, id) || id === issuer.npcId || !st || st.departed || !def || isAsleep(world, id) || !reachable(st.loc)) continue;
    const base = { targetId: id, targetLoc: st.loc, targetName: def.name, locName: sect.locations[st.loc]!.name };
    out.push({ kind: 'talk', ...base });
    /* 送物 / 取物：同一个人，托付物按（玩家 / 委托人 / 目标 / 世界日 / 方向）确定性取一样 */
    const items = issuer.items ?? [];
    if (items.length) for (const kind of ['deliver', 'fetch'] as const) {
      const item = items[Math.floor(unit(worldSeedOf(world), 'sect-errand-item', player.id, issuer.npcId, id, kind, dayOf(world)) * items.length) % items.length]!;
      out.push({ kind, ...base, item, itemName: SECT_ERRAND_ITEMS[item] });
    }
  }
  for (const dept of issuer.meet) {
    const loc = sect.departments[dept];
    if (!loc || !reachable(loc)) continue;
    const name = sect.locations[loc]!.name;
    out.push({ kind: 'meet', targetId: loc, targetLoc: loc, targetName: name, locName: name });
  }
  if (!out.length) return null;
  return out[Math.floor(unit(worldSeedOf(world), 'sect-errand-pick', player.id, issuer.npcId, dayOf(world)) * out.length) % out.length]!;
}

/** 规则措辞（固定回退句：开场 6 × 收束 5 = 每类 30 种，按世界日确定性取） */
export function sectErrandRuleText(world: WorldState, player: Player, issuerId: string, plan: SectErrandPlan): { premise: string; title: string; stepTexts: [string, string] } {
  const issuer = configuredSectErrand(issuerId)?.issuer;
  const openers = issuer ? sectErrandOpeners(plan.kind, issuer) : sectErrandOpeners(plan.kind, { npcId: issuerId, talk: [], meet: [] });
  const closers = issuer ? sectErrandClosers(plan.kind, issuer) : sectErrandClosers(plan.kind, { npcId: issuerId, talk: [], meet: [] });
  const n = (hashSeed(worldSeedOf(world), 'sect-errand-text', player.id, issuerId, dayOf(world)) >>> 0);
  const opener = openers[n % openers.length]!, closer = closers[Math.floor(n / openers.length) % closers.length]!;
  const issuerName = npcDefOf(world, issuerId)?.name ?? issuerId;
  const item = plan.itemName ?? '';
  const body = plan.kind === 'talk' ? `去${plan.locName}与${plan.targetName}交谈，再回来向我回报`
    : plan.kind === 'meet' ? `去${plan.locName}会合，再回来向我回报`
    : plan.kind === 'deliver' ? `把这件${item}交给${plan.locName}的${plan.targetName}，再回来向我回报`
    : `去${plan.locName}向${plan.targetName}取来${item}，再回来向我回报`;
  const first = plan.kind === 'talk' ? `到${plan.locName}，与${plan.targetName}交谈`
    : plan.kind === 'meet' ? `到${plan.locName}会合`
    : plan.kind === 'deliver' ? `到${plan.locName}，把${item}交给${plan.targetName}`
    : `到${plan.locName}，向${plan.targetName}取来${item}`;
  return {
    title: SECT_ERRAND_TITLES[plan.kind],
    /* 酬谢不写进句子：接取卡片会自己追加「（酬谢：…）」，写两遍就重复了；聊天记录那一行单独补上 */
    premise: `${opener}${body}。${closer}`,
    stepTexts: [first, `向${issuerName}回报`]
  };
}

function proposalOf(world: WorldState, player: Player, issuerId: string, plan: SectErrandPlan, premise: string): QuestProposal {
  const talk = plan.kind !== 'meet';           /* 带话 / 送物 / 取物的玩家一步都是「与人交接」，objective 仍是 talk */
  return {
    questType: plan.kind === 'talk' || plan.kind === 'deliver' ? 'persuade' : 'find', issuerNpcId: issuerId, premise,
    /* 带上世界日：指纹是整份提案的哈希，同一位委托人隔天的差事不能被当成「重复」吞掉 */
    motivation: `同门托事·第${dayOf(world)}日`, requiredKnownFacts: [],
    objectives: [talk ? { kind: 'talk', targetId: plan.targetId, locId: plan.targetLoc } : { kind: 'go', locId: plan.targetLoc }],
    involvedNpcIds: talk ? [issuerId, plan.targetId] : [issuerId],
    involvedLocations: [...new Set([player.loc, plan.targetLoc])],
    possibleConsequences: [], allowedRewardTags: ['stones_minor'], mainlineHooks: [], worldVarEffects: [],
    expiryCondition: { ticks: SECT_ERRAND_EXPIRY_TICKS }, threatTier: 'TRIVIAL', progressionBudget: { power: 1, narrative: 0 }
  };
}

/** 所有「这一刻能不能托」的闸门（不含概率掷点）；返回 `null` = 全过，否则是闭集理由（诊断 / 测试用） */
export function sectErrandBlockedReason(world: WorldState, player: Player, issuerId: string): string | null {
  const cfg = configuredSectErrand(issuerId);
  if (!cfg) return 'not_errand_issuer';
  const { sect } = cfg, st = world.npc[issuerId];
  if (!st || st.departed || !npcDefOf(world, issuerId)) return 'issuer_missing';
  if (!isSectMember(player) || selectedSectId(player) !== sect.id) return 'not_member';
  if (st.loc !== player.loc) return 'issuer_elsewhere';
  if (isAsleep(world, issuerId)) return 'issuer_asleep';
  if (player.hp <= 0 || player.flags.journey || player.flags.battle || player.flags.encounter || player.flags.offer) return 'player_busy';
  if (!issuerWillEntrust(world, player, issuerId)) return 'issuer_stranger';
  if (recentLetDownFrom(world, player, issuerId)) return 'issuer_let_down';
  if (hasUnfinishedQuestFrom(player, issuerId, world)) return 'issuer_backlog';
  if (entrustedRecently(world, player, issuerId)) return 'issuer_recent';
  if (sectErrandCapReached(world, player, sect)) return 'sect_daily_cap';
  if ((player.flags.questLog ?? []).filter(q => ['offered', 'active'].includes(questStateOf(world, player, q))).length >= MAX_QUEST_LOG) return 'quest_log_full';
  return null;
}

export interface SectErrandOffer { quest: PlayerQuest }

/**
 * 当面交谈时尝试发布一件宗门差事。成功返回新任务（已写进任务簿、已追加私人 `say` 事件）；任何一道闸不过 ⇒ `null` 且零写入。
 * `ruleText` 可由 AI 润色层替换（只换说法；目标 / 奖励 / 步骤由规则定，润色层不能碰）。
 */
export function offerSectErrand(
  world: WorldState, player: Player, issuerId: string, out: GameEvent[],
  opts: { forceRoll?: boolean } = {}
): SectErrandOffer | null {
  if (sectErrandBlockedReason(world, player, issuerId) !== null) return null;
  const { sect, issuer } = configuredSectErrand(issuerId)!;
  if (opts.forceRoll !== true && !sectErrandRollPasses(world, player, issuerId)) return null;
  const plan = sectErrandPlanOf(world, player, sect, issuer);
  if (!plan) return null;
  const text = sectErrandRuleText(world, player, issuerId, plan);
  const applied = applyQuestProposal(world, player, proposalOf(world, player, issuerId, plan, text.premise), { powerCap: 1, allowedTags: ['stones_minor'] });
  if (!applied.applied || !applied.quest) return null;
  const family = ({ talk: 'npc_commission', meet: 'escort_meet', deliver: 'item_delivery', fetch: 'item_fetch' } as const)[plan.kind];
  const locked = canonicalQuest({
    ...applied.quest,
    combination: {
      recipeId: sectErrandRecipeId(plan.kind, plan.item), revision: 1, family,
      opportunityKey: `sect_errand:${sect.id}:${issuerId}:${dayOf(world)}`, targetId: plan.targetId,
      title: text.title, stepTexts: [...text.stepTexts], stage: 0,
      targetTalks: player.flags.talked[plan.targetId] ?? 0, issuerTalks: player.flags.talked[issuerId] ?? 0
    }
  });
  const withInteraction = canonicalQuest({ ...locked, interaction: interactionForQuest(locked) ?? locked.interaction });
  const log = player.flags.questLog!;
  log[log.findIndex(q => q.id === withInteraction.id)] = withInteraction;
  const name = npcDefOf(world, issuerId)!.name;
  out.push({
    t: 'say', text: '⟨' + name + '⟩ 有件事，想请你去办：' + withInteraction.premise + '（酬谢：' + rewardTextOf(withInteraction.rewardTags) + '）',
    loc: player.loc, speaker: name, actor: player.id, audience: 'self', npcId: issuerId, memo: true
  });
  return { quest: withInteraction };
}
