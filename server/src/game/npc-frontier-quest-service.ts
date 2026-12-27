/**
 * 阶段六·二期：NPC 支线探秘委托联动动态长图服务。
 *
 * 玩法闭环：
 * 1. 玩家在人物快捷交互卡点击「探秘委托」（`POST /api/host/npc/:npcId/frontier-quest`）；
 * 2. 复用优先：若当前大区已有本玩家未探过的动态地界，NPC 直接托付前往该地深处细搜查探；
 *    否则按配额与同区 0..3 跳合法锚点，经 `dynamic_place_forge` 长出 1~2 格永久新地界；
 * 3. 在玩家 `questLog` 落下一条原生 `field_inquiry` 正式委托（到新地界深处细搜 → 返回向该 NPC 交谈回报），
 *    无缝复用 `explore.ts#search`、`settleCompletedQuests()` 与左栏委托簿全部原生结算与奖励体系。
 */
import { randomUUID } from 'node:crypto';
import { transaction } from '../db/driver.ts';
import { appendEventsWithIds } from '../db/repositories/event-repo.ts';
import { rememberEntry } from '../db/repositories/llm-world-state-repo.ts';
import { loadPlayerById, savePlayer } from '../db/repositories/player-repo.ts';
import { displayNameOf } from '../domain/acquaintance.ts';
import { playerAgeViewOf } from '../domain/age-lifespan.ts';
import { tableOf } from '../domain/data/explore-tables.ts';
import {
  DYNAMIC_FRONTIER_QUEST_RECIPE,
  dynamicBranchOf,
  dynamicNodesOfBranch
} from '../domain/dynamic-map-registry.ts';
import { revealPlace, revealRoute } from '../domain/map-cognition.ts';
import { npcDefOf } from '../domain/npc-registry.ts';
import { hiddenAsleep } from '../domain/npc-schedule.ts';
import { isNpcAliveAt } from '../domain/personality.ts';
import { hasUnfinishedQuestFrom } from '../domain/quest-entrust.ts';
import {
  acceptQuest,
  applyQuestProposal,
  canonicalQuest,
  MAX_QUEST_LOG,
  questStateOf,
  recentLetDownFrom,
  rewardTextOf,
  type QuestProposal
} from '../domain/quest-proposal.ts';
import { interactionForQuest } from '../domain/task-interaction.ts';
import type { GameEvent, Player, WorldState } from '../domain/types.ts';
import { LOCATIONS } from '../domain/world-data.ts';
import { isDynamicMapEnabled } from '../shared/world-modules.ts';
import {
  materializeDynamicPlaceInTx,
  prepareDynamicPlaceForge,
  resolveFrontierContext
} from './dynamic-map-service.ts';
import { world } from './runtime.ts';

export interface NpcFrontierQuestView {
  readonly canRequest: boolean;
  readonly mode: 'reuse' | 'grow' | 'none';
  readonly hint?: string;
  readonly reason?: string;
}

export function npcFrontierQuestAvailability(w: WorldState, p: Player, npcId: string): NpcFrontierQuestView {
  if (!isDynamicMapEnabled()) {
    return { canRequest: false, mode: 'none', reason: '动态长图功能当前未开启。' };
  }
  const st = w.npc[npcId];
  const def = npcDefOf(w, npcId);
  if (!st || !def || st.departed === true || !isNpcAliveAt(w, npcId, p.loc)) {
    return { canRequest: false, mode: 'none', reason: '对方此刻不在此处。' };
  }
  if (hiddenAsleep(w, p, npcId)) {
    return { canRequest: false, mode: 'none', reason: '对方已经歇下，明日再来相问。' };
  }
  if (p.flags.battle) {
    return { canRequest: false, mode: 'none', reason: '正在交手中，暂不可接取委托。' };
  }
  if (hasUnfinishedQuestFrom(p, npcId, w)) {
    return { canRequest: false, mode: 'none', reason: '对方托付给你的委托尚未了结，办妥后再来。' };
  }
  if (recentLetDownFrom(w, p, npcId)) {
    return { canRequest: false, mode: 'none', reason: '近来曾失约于对方，暂不便开口讨要委托。' };
  }
  const activeCount = (p.flags.questLog ?? []).filter(q => ['offered', 'active'].includes(questStateOf(w, p, q))).length;
  if (activeCount >= MAX_QUEST_LOG) {
    return { canRequest: false, mode: 'none', reason: '委托簿已满，先了结几桩再来。' };
  }

  const frontier = resolveFrontierContext(p, w);
  if (frontier.mode === 'reuse_existing' && frontier.reusableBranch) {
    return {
      canRequest: true,
      mode: 'reuse',
      hint: `此人似知晓${frontier.reusableBranch.anchorName}外围一处秘地传闻，可请缨前去细搜探查。`
    };
  }
  if (frontier.mode === 'can_grow' && frontier.growthHint) {
    return {
      canRequest: true,
      mode: 'grow',
      hint: `向对方打听${frontier.growthHint.zoneTitle}边地异动，接一桩新辟秘地探查委托（长出 1~2 处新地界）。`
    };
  }
  if (frontier.mode === 'inside_dynamic') {
    return { canRequest: false, mode: 'none', reason: '你正身处新辟秘地之中，先回城镇或主干再讨探秘委托。' };
  }
  return { canRequest: false, mode: 'none', reason: '本大区今日暂无可新辟的边地秘径（已达上限或今日已辟地）。' };
}

export interface RequestNpcFrontierQuestResult {
  readonly ok: boolean;
  readonly error?: string;
  readonly questId?: string;
  readonly title?: string;
  readonly branchId?: string;
  readonly branchTitle?: string;
  readonly entryId?: string;
  readonly targetId?: string;
  readonly targetName?: string;
  readonly anchorName?: string;
  readonly nodes?: number;
  readonly reused?: boolean;
  readonly source?: 'ai' | 'rule';
  readonly artUrl?: string;
  readonly message?: string;
}

/**
 * 玩家向在场清醒 NPC 请缨接取一桩「秘地探查委托」：
 * - 若同区有未探旧动态地界则优先复用引流；否则先锻造并永久长出 1~2 格动态秘地；
 * - 随后在玩家任务簿正式写入并接受一条 `field_inquiry` 委托，去目标处细搜并回来回报即可自动结算拿奖。
 */
export async function requestNpcFrontierQuest(playerId: string, npcId: string): Promise<RequestNpcFrontierQuestResult> {
  const w = world();
  const initialP = loadPlayerById(playerId);
  if (!initialP) return { ok: false, error: 'player_not_found' };
  const avail = npcFrontierQuestAvailability(w, initialP, npcId);
  if (!avail.canRequest) {
    return { ok: false, error: 'frontier_quest_unavailable', message: avail.reason ?? '暂不可接取探秘委托。' };
  }

  const npcName = displayNameOf(w, initialP, npcId);
  const frontier = resolveFrontierContext(initialP, w);

  let branchId = '';
  let entryId = '';
  let deepId = '';
  let deepName = '';
  let anchorLoc = '';
  let anchorDir: 'n' | 's' | 'e' | 'w' = 'n';
  let anchorName = '';
  let branchTitle = '';
  let nodeCount = 1;
  let reused = false;
  let source: 'ai' | 'rule' = 'rule';

  if (frontier.mode === 'reuse_existing' && frontier.reusableBranch) {
    const rb = frontier.reusableBranch;
    const nodes = dynamicNodesOfBranch(rb.branchId);
    const deep = nodes[nodes.length - 1];
    if (!deep) return { ok: false, error: 'reusable_branch_empty' };
    branchId = rb.branchId;
    entryId = rb.entryId;
    deepId = deep.locationId;
    deepName = deep.name;
    anchorLoc = rb.anchorLoc;
    anchorDir = rb.anchorDir;
    anchorName = rb.anchorName;
    branchTitle = rb.title;
    nodeCount = nodes.length;
    reused = true;
  } else if (frontier.mode === 'can_grow' && frontier.growthHint) {
    const originEventId = `npc_fq_${randomUUID()}`;
    const originTitle = `${npcName}所托秘地探查`;
    const prepared = await prepareDynamicPlaceForge({
      player: initialP,
      world: w,
      eventId: originEventId,
      originTitle,
      originNarrative: `${npcName}提及${frontier.growthHint.anchorName}外围近来似有异动，托相熟道友循迹前去细搜查探。`,
      hasChain: true,
      magnitude: 'medium'
    });

    const afterCommit: Array<() => void> = [];
    const grown = transaction(() => {
      const fresh = loadPlayerById(playerId);
      if (!fresh) return { created: false as const, reason: 'player_not_found' };
      const recheck = npcFrontierQuestAvailability(w, fresh, npcId);
      if (!recheck.canRequest) return { created: false as const, reason: 'unavailable_on_commit' };
      const built = materializeDynamicPlaceInTx({
        world: w,
        player: fresh,
        eventId: originEventId,
        originTitle,
        hasChain: true,
        magnitude: 'medium',
        prepared,
        afterCommit
      });
      if (built.created) savePlayer(fresh);
      return built;
    });
    if (!grown.created) {
      return { ok: false, error: grown.reason, message: '未能开辟新地界，请稍后再试。' };
    }
    for (const fn of afterCommit) fn();

    branchId = grown.branch.branchId;
    entryId = grown.entryId;
    deepId = grown.deepId;
    deepName = grown.deepName;
    anchorLoc = grown.branch.anchorLoc;
    anchorDir = grown.anchorDir;
    anchorName = grown.anchorName;
    branchTitle = grown.branch.title;
    nodeCount = grown.nodes.length;
    reused = false;
    source = prepared?.source === 'ai' ? 'ai' : 'rule';
  } else {
    return { ok: false, error: 'frontier_quest_unavailable', message: '本大区眼下暂无可探秘地。' };
  }

  // 在第二笔原子事务里写入并接下原生 `field_inquiry` 委托（此时新地点已 100% 挂载进 LOCATIONS 与 tableOf）
  return transaction<RequestNpcFrontierQuestResult>(() => {
    const p = loadPlayerById(playerId);
    if (!p) return { ok: false, error: 'player_not_found' };
    if (!LOCATIONS[deepId] || !tableOf(deepId)) {
      return { ok: false, error: 'target_not_explorable', message: '目标地界尚未就绪，请稍后再试。' };
    }

    // 点亮入口名、目标深处名与锚点入口方向
    revealPlace(p, entryId, 'quest');
    if (deepId !== entryId) revealPlace(p, deepId, 'quest');
    revealRoute(p, anchorLoc, anchorDir, 'quest');

    const rewardTags = ['stones_minor', 'item_common', 'relation_warmth'];
    const title = `秘地探查 · ${deepName}`;
    const premise = `听说${anchorName}外围隐着一处「${deepName}」，劳你前往细搜查明虚实，再回来向${npcName}回报；酬谢：${rewardTextOf(rewardTags)}。`;
    const proposal: QuestProposal = {
      questType: 'investigate',
      issuerNpcId: npcId,
      premise,
      motivation: `${npcName}听闻${branchTitle}异动，托道友前去实地细搜。`,
      requiredKnownFacts: [],
      objectives: [{ kind: 'go', locId: deepId }],
      involvedNpcIds: [npcId],
      involvedLocations: [p.loc, deepId],
      possibleConsequences: ['knowledge_gain', 'relation_shift'],
      allowedRewardTags: rewardTags,
      mainlineHooks: [],
      worldVarEffects: [],
      expiryCondition: { ticks: 144 },
      threatTier: 'NORMAL',
      progressionBudget: { power: 1, narrative: 1 }
    };

    const applied = applyQuestProposal(w, p, proposal);
    if (!applied.ok || !applied.quest) {
      savePlayer(p);
      return {
        ok: false,
        error: applied.rejected[0] ? String(applied.rejected[0]) : 'quest_apply_failed',
        message: '未能登记委托，但秘地路引已记入你的地界简图。'
      };
    }

    const log = p.flags.questLog!;
    const idx = log.findIndex(q => q.id === applied.quest!.id);
    const lockedBase = canonicalQuest({
      ...applied.quest,
      combination: {
        recipeId: DYNAMIC_FRONTIER_QUEST_RECIPE,
        revision: 1,
        family: 'field_inquiry',
        opportunityKey: `dynamic_frontier:${branchId}`,
        targetId: deepId,
        title,
        stepTexts: [
          `前往${anchorName}外围的「${deepName}」，在${deepName}细搜查探`,
          `返回向${npcName}回报所见`
        ],
        stage: 0,
        targetTalks: 0,
        issuerTalks: p.flags.talked[npcId] ?? 0
      }
    });
    const locked = canonicalQuest({
      ...lockedBase,
      interaction: interactionForQuest(lockedBase) ?? lockedBase.interaction
    });
    if (idx >= 0) log[idx] = locked;

    const events: GameEvent[] = [];
    const dirCn = ({ n: '北', s: '南', e: '东', w: '西' } as const)[anchorDir];
    const introText = reused
      ? `⟨${npcName}⟩ 压低声音道：「听说${anchorName}${dirCn}侧有一处隐径通往『${deepName}』，劳你前去细搜一番，回来告知于我。」`
      : `⟨${npcName}⟩ 取出一页旧纸指点道：「${anchorName}${dirCn}侧近日露出一处新径『${LOCATIONS[entryId]?.name ?? deepName}』${nodeCount > 1 ? `（深处通向『${deepName}』）` : ''}，劳你代我前去细搜查明虚实，回来必有酬谢。」`;
    events.push({
      t: 'say',
      text: introText,
      loc: p.loc,
      speaker: npcName,
      actor: p.id,
      audience: 'self',
      npcId,
      memo: true
    });

    const acc = acceptQuest(w, p, locked.id, events);
    if (!acc.ok) {
      savePlayer(p);
      return {
        ok: false,
        error: acc.rejected[0] ?? 'quest_accept_failed',
        message: '未能承接该探秘委托，但秘地路引已记入你的简图。'
      };
    }
    const factIds = appendEventsWithIds(w, events).ids;
    const factId = factIds[0] ?? 0;

    if (acc.ok) {
      rememberEntry(p.id, {
        id: `npc_fq_${locked.id.slice(0, 12)}_${w.tick}`,
        tick: w.tick,
        day: w.day,
        title,
        body: `受${npcName}所托，前往${anchorName}${dirCn}侧的「${deepName}」细搜查探${reused ? '（循旧传闻）' : `（新辟 ${nodeCount} 处地界）`}。`,
        factId,
        subjectId: npcId,
        eventType: 'discovery',
        playerAge: playerAgeViewOf(p, w.day).ageYears
      });
    }

    savePlayer(p);
    const branch = dynamicBranchOf(branchId);
    const msg = reused
      ? `已接下${npcName}的探秘委托「${title}」，地界简图已标出${anchorName}外围入口。`
      : `已接下${npcName}的探秘委托「${title}」，${anchorName}${dirCn}侧新长出 ${nodeCount} 处地界并记入你的简图！`;

    return {
      ok: true,
      questId: locked.id,
      title,
      branchId,
      branchTitle,
      entryId,
      targetId: deepId,
      targetName: deepName,
      anchorName,
      nodes: nodeCount,
      reused,
      source,
      artUrl: branch ? `/api/dynamic-map/art/${branch.branchId}` : undefined,
      message: msg
    };
  });
}
