/**
 * 活世界 NPC 五期交互服务（NPC 结伴出行护持 + 帮派势力互动介入，纯规则 + SQLite 单事务原子提交）：
 * 1. **结伴出行沿途护持**（`assistNpcTroupe`）：
 *    - 校验同地、小队仍活跃、每人每队幂等不重复；
 *    - 按小队类型做真实属性检定（商旅/巡防看体魄、采药看神识、访道看悟性），
 *      经 `grantInTransaction` 发灵石/灵芝草/修为，轻推商路安全，并提升全队成员交情与心绪。
 * 2. **帮派势力互动介入**（`interveneFactionOp`）：
 *    - 支持 `support`（助主方成事）、`broker`（居中说合两造）、`oppose`（暗中拆台反制）；
 *    - 真实撬动 `world.vars`（严格 `[0,100]` 夹取）与 `world.situation.relations`（若已建局势账），
 *      同步调整派驻使者交情与心绪，写入 `player_chronicle` (`npc_faction`)。
 * 3. **全服/同地只读视图**（`livingNpcStage5WorldViewOf`）：
 *    - 严守 `displayNameOf` 与 `maskNarration` 认人脱敏纪律。
 */
import { getDb, transaction } from '../../db/driver.ts';
import { appendEventsWithIds } from '../../db/repositories/event-repo.ts';
import { rememberEntryOnce } from '../../db/repositories/llm-world-state-repo.ts';
import { loadPlayerById, savePlayer } from '../../db/repositories/player-repo.ts';
import { saveWorldDelta } from '../../db/repositories/world-repo.ts';
import { displayNameOf, maskNarration, unknownNamePairs } from '../../domain/acquaintance.ts';
import { playerAgeViewOf } from '../../domain/age-lifespan.ts';
import { checkAttr } from '../../domain/check.ts';
import { clampVar } from '../../domain/data/world-vars.ts';
import { pairKey, RELATION_MAX, RELATION_MIN, relationBandOf } from '../../domain/data/faction-relations.ts';
import { markMetaChanged, markVarChanged } from '../../domain/persistence-change.ts';
import { LOCATIONS } from '../../domain/world-data.ts';
import { isNpcAliveAt } from '../../domain/personality.ts';
import { normalizeRelationVec, serializeRelation } from '../../domain/relations.ts';
import { recordTie } from '../../domain/npc-ties.ts';
import {
  activeTroupesOf,
  isLivingNpcPluginEnabled,
  openFactionOpsOf,
  shiftNpcMood,
  stage3StateOf,
  touchStage3State,
  type NpcFactionOpRecord,
  type NpcTroupeRecord
} from '../../domain/living-npc/index.ts';
import type { Player, WorldState, WorldVarKey } from '../../domain/types.ts';
import { recordBondLedgerInTx } from '../npc-bonds.ts';
import { grantInTransaction } from '../reward-service.ts';
import { world } from '../runtime.ts';
import { schedulePolishChronicleAndEvent } from './plugins/living-npc-voice.ts';

export type FactionOpChoice = 'support' | 'broker' | 'oppose';

function applyRelationDeltaInTx(
  w: WorldState,
  p: Player,
  npcId: string,
  delta: number,
  trustDelta: number,
  eventKind: 'coop' | 'rival_clash',
  reason: string,
  factEventId: number,
  idempotencyKey: string,
  afterCommit: Array<() => void>
): void {
  const st = w.npc[npcId];
  if (!st) return;
  const db = getDb();
  const row = db.prepare('SELECT relation FROM world_npcs WHERE id=?').get(npcId) as { relation?: string } | undefined;
  const relMap: Record<string, unknown> = row?.relation ? JSON.parse(String(row.relation)) : { ...(st.relation ?? {}) };
  const cur = normalizeRelationVec(relMap[p.id] ?? st.relation?.[p.id]);
  const nextVec = {
    ...cur,
    score: Math.max(-100, Math.min(100, cur.score + delta)),
    familiarity: Math.max(0, Math.min(100, cur.familiarity + 1)),
    trust: Math.max(-100, Math.min(100, cur.trust + trustDelta)),
    affinity: Math.max(-100, Math.min(100, cur.affinity + Math.trunc(delta / 2)))
  };
  relMap[p.id] = nextVec;
  db.prepare('UPDATE world_npcs SET relation=? WHERE id=?').run(serializeRelation(relMap as never), npcId);
  recordBondLedgerInTx(w, {
    playerId: p.id,
    npcId,
    eventKind,
    delta,
    scoreBefore: cur.score,
    scoreAfter: nextVec.score,
    reason,
    factEventId,
    idempotencyKey
  }, afterCommit);
  afterCommit.push(() => {
    if (w.npc[npcId]) {
      w.npc[npcId]!.relation = { ...(w.npc[npcId]!.relation ?? {}), [p.id]: nextVec };
    }
  });
}

function nudgeVar(w: WorldState, key: WorldVarKey, delta: number): void {
  w.vars[key] = clampVar((w.vars[key] ?? 50) + delta);
  markVarChanged(w, key);
}

function nudgeSituationPair(w: WorldState, factionA: string, factionB: string, delta: number): void {
  if (!w.situation) return;
  const key = pairKey(factionA, factionB);
  const cur = w.situation.relations[key];
  if (typeof cur !== 'number') return;
  const next = Math.max(RELATION_MIN, Math.min(RELATION_MAX, cur + delta));
  if (next === cur) return;
  w.situation.relations[key] = next;
  w.situation.bands[key] = relationBandOf(next);
  markMetaChanged(w, 'situation');
}

/* ============================================================================
 * 一、NPC 结伴出行沿途护持
 * ========================================================================== */

export function assistNpcTroupe(
  playerId: string,
  troupeId: string
): { ok: boolean; error?: string; text?: string; stonesGain?: number; cultGain?: number; itemGain?: string } {
  const w = world();
  if (!isLivingNpcPluginEnabled(w, 'npc_companion_travel')) {
    return { ok: false, error: 'plugin_disabled', text: 'NPC 结伴出行插件当前未开启。' };
  }
  const afterCommit: Array<() => void> = [];
  const res = transaction(() => {
    const p = loadPlayerById(playerId);
    if (!p) return { ok: false as const, error: 'player_not_found', text: '角色不存在。' };
    const t = (stage3StateOf(w).troupes ?? []).find(x => x.id === troupeId);
    if (!t || t.status !== 'active') {
      return { ok: false as const, error: 'troupe_not_active', text: '这支结伴队伍已经散去或抵达终点了。' };
    }
    const leaderLoc = w.npc[t.leaderNpcId]?.loc ?? t.currentLoc;
    if (p.loc !== leaderLoc) {
      const locName = LOCATIONS[leaderLoc]?.name ?? leaderLoc;
      return { ok: false as const, error: 'wrong_location', text: `须亲至「${locName}」方可与该队同行护持。` };
    }
    if (t.assistedPlayerIds.includes(p.id)) {
      return { ok: false as const, error: 'already_assisted', text: `你已经护持过本次【${t.title}】了。` };
    }

    const attr = t.kind === 'herb_hunt' ? 'sense' : t.kind === 'pilgrimage' ? 'insight' : 'constitution';
    const chk = checkAttr(p, attr, 11, `trp:${t.id}:${p.id}`);
    const okCheck = chk.outcome === 'success' || chk.outcome === 'crit_success';
    const locName = LOCATIONS[leaderLoc]?.name ?? '沿途';
    const leaderName = displayNameOf(w, p, t.leaderNpcId);
    const memberNames = t.memberNpcIds.map(id => displayNameOf(w, p, id)).join('、');

    let stonesGain = 0;
    let cultGain = 0;
    let itemGain = '';
    const idemKey = `trp:${t.id}:${p.id}`;

    if (t.kind === 'herb_hunt') {
      stonesGain = 10;
      itemGain = okCheck ? '灵芝草' : '';
      grantInTransaction(p, idemKey, {
        reason: `随【${t.title}】进山采药分润`,
        stones: stonesGain,
        ...(itemGain ? { items: [{ name: itemGain, n: 1 }] } : {})
      }, w.tick);
    } else if (t.kind === 'pilgrimage') {
      cultGain = okCheck ? 20 : 12;
      grantInTransaction(p, idemKey, {
        reason: `随【${t.title}】沿途论道感悟`,
        cult: cultGain
      }, w.tick);
    } else {
      stonesGain = okCheck ? 22 : 14;
      grantInTransaction(p, idemKey, {
        reason: `护持【${t.title}】酬谢`,
        stones: stonesGain
      }, w.tick);
    }
    savePlayer(p);

    const rewardSummary = [
      stonesGain > 0 ? `灵石 +${stonesGain}` : '',
      cultGain > 0 ? `修为 +${cultGain}` : '',
      itemGain ? `获「${itemGain}」×1` : ''
    ].filter(Boolean).join('，');
    const text = `你在${locName}主动相助【${t.title}】的${memberNames}打点前路，众人拱手致谢（${rewardSummary}）。`;

    const factId = appendEventsWithIds(w, [{
      t: 'good', actor: p.id, loc: p.loc, audience: 'scene', npcId: t.leaderNpcId, memo: true, text
    }]).ids[0]!;
    const entryId = `trp_${t.id}_${p.id}`;

    for (const mid of t.memberNpcIds) {
      if (!isNpcAliveAt(w, mid)) continue;
      applyRelationDeltaInTx(
        w, p, mid, okCheck ? 3 : 2, 1, 'coop',
        `沿途护持【${t.title}】`,
        factId,
        `trp:${t.id}:${p.id}:${mid}`,
        afterCommit
      );
    }
    rememberEntryOnce(p.id, {
      id: entryId,
      tick: w.tick, day: w.day,
      title: `结伴护持 · ${t.title}`,
      body: text, factId, subjectId: t.leaderNpcId, eventType: 'npc_troupe',
      playerAge: playerAgeViewOf(p, w.day).ageYears
    });

    afterCommit.push(() => {
      if (!t.assistedPlayerIds.includes(p.id)) t.assistedPlayerIds.push(p.id);
      if (t.kind === 'caravan' || t.kind === 'patrol') {
        nudgeVar(w, 'route_safety', 2);
      }
      for (let i = 0; i < t.memberNpcIds.length; i++) {
        shiftNpcMood(w, t.memberNpcIds[i]!, 1);
        for (let j = i + 1; j < t.memberNpcIds.length; j++) {
          recordTie(w, t.memberNpcIds[i]!, t.memberNpcIds[j]!, { fam: 1, trust: 1 }, w.tick);
        }
      }
      touchStage3State(w);
    });

    return {
      ok: true as const,
      text,
      stonesGain,
      cultGain,
      itemGain,
      polishInfo: { entryId, factId, loc: p.loc, npcName: leaderName }
    };
  });

  if (res.ok) {
    for (const fn of afterCommit) fn();
    transaction(() => { saveWorldDelta(w); });
    if (res.polishInfo) {
      void schedulePolishChronicleAndEvent({
        playerId,
        entryId: res.polishInfo.entryId,
        factId: res.polishInfo.factId,
        scene: 'troupe',
        loc: res.polishInfo.loc,
        npcName: res.polishInfo.npcName,
        ruleText: res.text,
        mustMention: res.polishInfo.npcName
      });
    }
    return {
      ok: true,
      text: res.text,
      stonesGain: res.stonesGain,
      cultGain: res.cultGain,
      ...(res.itemGain ? { itemGain: res.itemGain } : {})
    };
  }
  return { ok: false, error: res.error, text: res.text };
}

/* ============================================================================
 * 二、帮派势力互动介入（助阵 / 居中说合 / 暗中反制）
 * ========================================================================== */

export function interveneFactionOp(
  playerId: string,
  opId: string,
  choice: FactionOpChoice
): { ok: boolean; error?: string; text?: string; status?: NpcFactionOpRecord['status']; varSummary?: string } {
  const w = world();
  if (!isLivingNpcPluginEnabled(w, 'npc_faction_dynamics')) {
    return { ok: false, error: 'plugin_disabled', text: '帮派势力互动插件当前未开启。' };
  }
  const afterCommit: Array<() => void> = [];
  const res = transaction(() => {
    const p = loadPlayerById(playerId);
    if (!p) return { ok: false as const, error: 'player_not_found', text: '角色不存在。' };
    const op = (stage3StateOf(w).factionOps ?? []).find(x => x.id === opId);
    if (!op || op.status !== 'open') {
      return { ok: false as const, error: 'faction_op_not_open', text: '这桩帮派交涉已经尘埃落定了。' };
    }
    if (p.loc !== op.loc) {
      const locName = LOCATIONS[op.loc]?.name ?? op.loc;
      return { ok: false as const, error: 'wrong_location', text: `须亲至「${locName}」当面介入此事。` };
    }

    const locName = LOCATIONS[op.loc]?.name ?? '此间';
    const envoyName = displayNameOf(w, p, op.envoyNpcId);
    const idemKey = `fop:${op.id}:${p.id}`;
    let nextStatus: NpcFactionOpRecord['status'] = 'supported';
    let text = '';
    let varSummary = '';
    let relDelta = 3;
    let trustDelta = 2;
    let bondKind: 'coop' | 'rival_clash' = 'coop';

    if (choice === 'support') {
      nextStatus = 'supported';
      if (op.kind === 'bandit_raid') {
        grantInTransaction(p, idemKey, { reason: `助${op.factionName}护商退匪`, stones: 24 }, w.tick);
        varSummary = '商路安全 +4，黑风寨势力 -4';
        afterCommit.push(() => {
          nudgeVar(w, 'route_safety', 4);
          nudgeVar(w, 'bandit_power', -4);
          nudgeSituationPair(w, op.factionId, op.targetFactionId, -3);
        });
      } else if (op.kind === 'sect_patrol') {
        grantInTransaction(p, idemKey, { reason: `助${op.factionName}协查山门`, stones: 12, cult: 18 }, w.tick);
        varSummary = '青云山异动 -4，商路安全 +2';
        afterCommit.push(() => {
          nudgeVar(w, 'qingyun_anomaly', -4);
          nudgeVar(w, 'route_safety', 2);
          nudgeSituationPair(w, op.factionId, op.targetFactionId, 4);
        });
      } else if (op.kind === 'market_accord') {
        grantInTransaction(p, idemKey, { reason: `助${op.factionName}促成共市`, stones: 20 }, w.tick);
        varSummary = '青石镇繁荣 +4，坊市灵材价回稳';
        afterCommit.push(() => {
          nudgeVar(w, 'zhen_prosperity', 4);
          nudgeVar(w, 'market_material_price', -3);
          nudgeSituationPair(w, op.factionId, op.targetFactionId, 4);
        });
      } else {
        grantInTransaction(p, idemKey, { reason: `助${op.factionName}促成联防保商`, stones: 22 }, w.tick);
        varSummary = '商路安全 +3，青石镇繁荣 +3';
        afterCommit.push(() => {
          nudgeVar(w, 'route_safety', 3);
          nudgeVar(w, 'zhen_prosperity', 3);
          nudgeSituationPair(w, op.factionId, op.targetFactionId, 4);
        });
      }
      text = `你在${locName}出面力挺${op.factionName}办成【${op.title}】，${envoyName}拱手称谢（${varSummary}）。`;
    } else if (choice === 'broker') {
      nextStatus = 'brokered';
      relDelta = 2;
      trustDelta = 1;
      const chk = checkAttr(p, 'insight', 12, `fop-broker:${op.id}:${p.id}`);
      const okCheck = chk.outcome === 'success' || chk.outcome === 'crit_success' || chk.outcome === 'partial';
      grantInTransaction(p, idemKey, {
        reason: `居中说合【${op.title}】`,
        stones: okCheck ? 16 : 10,
        cult: okCheck ? 12 : 8
      }, w.tick);
      varSummary = '商路安全 +2，青石镇繁荣 +2';
      afterCommit.push(() => {
        nudgeVar(w, 'route_safety', 2);
        nudgeVar(w, 'zhen_prosperity', 2);
        nudgeSituationPair(w, op.factionId, op.targetFactionId, okCheck ? 3 : 1);
      });
      text = `你在${locName}替${op.factionName}与${op.targetFactionName}折中说合【${op.title}】，${envoyName}颔首记下你的圆融手腕（${varSummary}）。`;
    } else {
      nextStatus = 'opposed';
      relDelta = -3;
      trustDelta = -2;
      bondKind = 'rival_clash';
      grantInTransaction(p, idemKey, { reason: `暗中反制【${op.title}】所得`, stones: 30 }, w.tick);
      if (op.kind === 'bandit_raid') {
        varSummary = '商路安全 -3，黑风寨势力 +3';
        afterCommit.push(() => { nudgeVar(w, 'route_safety', -3); nudgeVar(w, 'bandit_power', 3); });
      } else if (op.kind === 'market_accord') {
        varSummary = '坊市灵材价 +4，青石镇繁荣 -2';
        afterCommit.push(() => { nudgeVar(w, 'market_material_price', 4); nudgeVar(w, 'zhen_prosperity', -2); });
      } else if (op.kind === 'sect_patrol') {
        varSummary = '青云山异动 +3';
        afterCommit.push(() => { nudgeVar(w, 'qingyun_anomaly', 3); });
      } else {
        varSummary = '青石镇繁荣 -3，商路安全 -2';
        afterCommit.push(() => { nudgeVar(w, 'zhen_prosperity', -3); nudgeVar(w, 'route_safety', -2); });
      }
      afterCommit.push(() => { nudgeSituationPair(w, op.factionId, op.targetFactionId, -4); });
      text = `你在${locName}暗中掣肘${op.factionName}的【${op.title}】，顺手捞走一笔厚利，却令${envoyName}面色一沉（${varSummary}）。`;
    }

    savePlayer(p);
    const factId = appendEventsWithIds(w, [{
      t: choice === 'oppose' ? 'sys' : 'good',
      actor: p.id, loc: p.loc, audience: 'world', npcId: op.envoyNpcId, memo: true, text
    }]).ids[0]!;
    const entryId = `fop_${op.id}_${p.id}`;

    if (isNpcAliveAt(w, op.envoyNpcId)) {
      applyRelationDeltaInTx(
        w, p, op.envoyNpcId, relDelta, trustDelta, bondKind,
        `介入【${op.title}】（${choice === 'support' ? '助阵' : choice === 'broker' ? '说合' : '反制'}）`,
        factId,
        `fop:${op.id}:${p.id}:envoy`,
        afterCommit
      );
    }
    rememberEntryOnce(p.id, {
      id: entryId,
      tick: w.tick, day: w.day,
      title: `帮派交涉 · ${op.title}`,
      body: text, factId, subjectId: op.envoyNpcId, eventType: 'npc_faction',
      playerAge: playerAgeViewOf(p, w.day).ageYears
    });

    afterCommit.push(() => {
      op.status = nextStatus;
      op.resolvedByPlayerId = p.id;
      op.resolvedDay = w.day;
      shiftNpcMood(w, op.envoyNpcId, choice === 'oppose' ? -2 : 2);
      touchStage3State(w);
    });

    return {
      ok: true as const,
      text,
      status: nextStatus,
      varSummary,
      polishInfo: { entryId, factId, loc: p.loc, npcName: envoyName }
    };
  });

  if (res.ok) {
    for (const fn of afterCommit) fn();
    transaction(() => { saveWorldDelta(w); });
    if (res.polishInfo) {
      void schedulePolishChronicleAndEvent({
        playerId,
        entryId: res.polishInfo.entryId,
        factId: res.polishInfo.factId,
        scene: 'faction',
        loc: res.polishInfo.loc,
        npcName: res.polishInfo.npcName,
        ruleText: res.text,
        mustMention: res.polishInfo.npcName
      });
    }
    return { ok: true, text: res.text, status: res.status, varSummary: res.varSummary };
  }
  return { ok: false, error: res.error, text: res.text };
}

/* ============================================================================
 * 三、五期只读投影（严守陌生人认人脱敏）
 * ========================================================================== */

export interface LivingNpcTroupeView {
  id: string;
  kind: NpcTroupeRecord['kind'];
  title: string;
  leaderNpcId: string;
  leaderName: string;
  memberNames: string[];
  currentLoc: string;
  currentLocName: string;
  nextLoc: string;
  nextLocName: string;
  expiresDay: number;
  assisted: boolean;
  canAssist: boolean;
  isHere: boolean;
}

export interface LivingNpcFactionOpView {
  id: string;
  kind: NpcFactionOpRecord['kind'];
  factionId: string;
  factionName: string;
  targetFactionId: string;
  targetFactionName: string;
  envoyNpcId: string;
  envoyName: string;
  loc: string;
  locName: string;
  title: string;
  summary: string;
  expiresDay: number;
  isHere: boolean;
}

export function livingNpcStage5WorldViewOf(w: WorldState, p: Player): {
  activeTroupes: LivingNpcTroupeView[];
  localTroupes: LivingNpcTroupeView[];
  worldFactionOps: LivingNpcFactionOpView[];
  localFactionOps: LivingNpcFactionOpView[];
} {
  const strangerPairs = unknownNamePairs(w, p);
  const activeTroupes: LivingNpcTroupeView[] = activeTroupesOf(w).map(t => {
    const curLoc = w.npc[t.leaderNpcId]?.loc ?? t.currentLoc;
    const nextLoc = t.route[t.routeIdx] ?? curLoc;
    const isHere = curLoc === p.loc;
    const assisted = t.assistedPlayerIds.includes(p.id);
    return {
      id: t.id,
      kind: t.kind,
      title: t.title,
      leaderNpcId: t.leaderNpcId,
      leaderName: displayNameOf(w, p, t.leaderNpcId),
      memberNames: t.memberNpcIds.map(id => displayNameOf(w, p, id)),
      currentLoc: curLoc,
      currentLocName: LOCATIONS[curLoc]?.name ?? curLoc,
      nextLoc,
      nextLocName: LOCATIONS[nextLoc]?.name ?? nextLoc,
      expiresDay: t.expiresDay,
      assisted,
      canAssist: isHere && !assisted,
      isHere
    };
  });
  const localTroupes = activeTroupes.filter(t => t.isHere);

  const worldFactionOps: LivingNpcFactionOpView[] = openFactionOpsOf(w).map(op => ({
    id: op.id,
    kind: op.kind,
    factionId: op.factionId,
    factionName: op.factionName,
    targetFactionId: op.targetFactionId,
    targetFactionName: op.targetFactionName,
    envoyNpcId: op.envoyNpcId,
    envoyName: displayNameOf(w, p, op.envoyNpcId),
    loc: op.loc,
    locName: LOCATIONS[op.loc]?.name ?? op.loc,
    title: op.title,
    summary: maskNarration(op.summary, strangerPairs),
    expiresDay: op.expiresDay,
    isHere: op.loc === p.loc
  }));
  const localFactionOps = worldFactionOps.filter(o => o.isHere);

  return { activeTroupes, localTroupes, worldFactionOps, localFactionOps };
}
