/**
 * 活世界 NPC 三期交互服务（纯规则 + SQLite 单事务原子提交，事务后可选异步 AI 润色）：
 * 1. **赴节令聚会 / 雅集 / 义诊**（`attendNpcGathering`）：
 *    - 校验同地、聚会开放、每人每场幂等不重复；
 *    - `market_fair`：逛集结交在场活人 + 经 `grantInTransaction` 获小额市集差价利得（+15 灵石）；
 *    - `tea_salon`：悟性检定论道获修为（+14..+22）+ 在场众活人交情与心绪双升；
 *    - `medicine_clinic`：调养气血（+30% 气血上限）并助陈药师疗愈同地受伤 NPC（伤势归零、交情 +3）。
 * 2. **名师当面请益**（`seekNpcGuidance`）：
 *    - 校验在场清醒名师（`mentorProfileFor`）、交情门槛、香火费（挚交免礼、其余享熟客/心绪微折）、
 *      每日每名玩家限请益 1 次；
 *    - 依名师科目做真实属性检定，授予修为（+15..+24）、推进交情/信任、留档 `npc_guidance`；
 *      同一名师累计受教 ≥ 3 次自动授以「门下记名受业」称号。
 * 3. **向镇民打听市井风闻**（`inquireNpcRumor`）：
 *    - 校验在场清醒、每日每 NPC 限打听 2 次；
 *    - 只透出该 NPC 真实知晓的公开活世界风闻（纠纷/悬赏/雅集/衣钵/师承/破境）+ 至多 1 条**玩家已相识故人**的现处动向，
 *      严守防剧透与零玩家隐私红线。
 */
import { getDb, transaction } from '../../db/driver.ts';
import { appendEventsWithIds } from '../../db/repositories/event-repo.ts';
import { rememberEntryOnce } from '../../db/repositories/llm-world-state-repo.ts';
import { loadPlayerById, savePlayer } from '../../db/repositories/player-repo.ts';
import { saveWorldDelta } from '../../db/repositories/world-repo.ts';
import { displayNameOf } from '../../domain/acquaintance.ts';
import { playerAgeViewOf } from '../../domain/age-lifespan.ts';
import { checkAttr } from '../../domain/check.ts';
import { LOCATIONS } from '../../domain/world-data.ts';
import { npcDefOf } from '../../domain/npc-registry.ts';
import { isNpcAliveAt } from '../../domain/personality.ts';
import { hiddenAsleep } from '../../domain/npc-schedule.ts';
import { normalizeRelationVec, relationOf, serializeRelation } from '../../domain/relations.ts';
import {
  DISCIPLINE_LABELS,
  activeLineagesOf,
  activeRumorsOf,
  apprenticesOfMaster,
  isLivingNpcPluginEnabled,
  masterOfApprentice,
  mentorProfileFor,
  moodPriceOffsetPercent,
  mutateNpcEntity,
  npcEntityOf,
  openGatheringsOf,
  rumorsKnownByNpc,
  shiftNpcMood,
  stage3StateOf,
  touchStage3State,
  type MentorProfile,
  type NpcGatheringRecord,
  type NpcLineageRecord
} from '../../domain/living-npc/index.ts';
import type { Player, WorldState } from '../../domain/types.ts';
import { recordBondLedgerInTx } from '../npc-bonds.ts';
import { grantInTransaction } from '../reward-service.ts';
import { world } from '../runtime.ts';
import { polishLivingNpcCopy, schedulePolishChronicleAndEvent } from './plugins/living-npc-voice.ts';

export const DAILY_GUIDANCE_LIMIT = 1;
export const DAILY_RUMOR_LIMIT_PER_NPC = 2;

const GOSSIP_HUB_NPCS = new Set(['huolang', 'wangzhanggui', 'chaposhi', 'qier']);

function applyRelationDeltaInTx(
  w: WorldState,
  p: Player,
  npcId: string,
  delta: number,
  trustDelta: number,
  eventKind: 'coop' | 'gift',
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

function dailyGuidanceCount(playerId: string, day: number): number {
  const row = getDb().prepare(
    "SELECT COUNT(*) AS c FROM player_chronicle WHERE player_id=? AND day=? AND event_type='npc_guidance'"
  ).get(playerId, day) as { c?: number } | undefined;
  return Number(row?.c ?? 0);
}

export function guidanceSessionsWith(playerId: string, npcId: string): number {
  const row = getDb().prepare(
    "SELECT COUNT(*) AS c FROM player_chronicle WHERE player_id=? AND subject_id=? AND event_type='npc_guidance'"
  ).get(playerId, npcId) as { c?: number } | undefined;
  return Number(row?.c ?? 0);
}

function dailyRumorInquiryCount(playerId: string, npcId: string, day: number): number {
  const row = getDb().prepare(
    'SELECT COUNT(*) AS c FROM reward_receipts WHERE player_id=? AND idempotency_key LIKE ?'
  ).get(playerId, `rumor:${playerId}:${npcId}:d${day}:%`) as { c?: number } | undefined;
  return Number(row?.c ?? 0);
}

export function guidanceFeeFor(w: WorldState, p: Player, npcId: string, profile: MentorProfile): number {
  if (profile.baseFee <= 0) return 0;
  const st = w.npc[npcId];
  if (!st) return profile.baseFee;
  const score = relationOf(st, p.id).score;
  if (score >= 12) return 0; // 挚交知己免香火礼
  const relPct = score >= 8 ? 80 : 100;
  const moodOffset = isLivingNpcPluginEnabled(w, 'mood_and_goals') ? moodPriceOffsetPercent(st.mood) : 0;
  const pct = Math.max(70, Math.min(110, relPct + moodOffset));
  return Math.max(1, Math.ceil(profile.baseFee * pct / 100));
}

/* ============================================================================
 * 一、赴节令聚会 / 雅集 / 义诊
 * ========================================================================== */

export function attendNpcGathering(
  playerId: string,
  gatheringId: string
): { ok: boolean; error?: string; text?: string; cultGain?: number; stonesGain?: number; healedHp?: number; healedNpcs?: string[] } {
  const w = world();
  if (!isLivingNpcPluginEnabled(w, 'npc_gathering')) {
    return { ok: false, error: 'plugin_disabled', text: '节令雅集插件当前未开启。' };
  }
  const afterCommit: Array<() => void> = [];
  const res = transaction(() => {
    const p = loadPlayerById(playerId);
    if (!p) return { ok: false as const, error: 'player_not_found', text: '角色不存在。' };
    const g = stage3StateOf(w).gatherings.find(x => x.id === gatheringId);
    if (!g || g.status !== 'open') {
      return { ok: false as const, error: 'gathering_not_open', text: '这场聚会已然散场。' };
    }
    if (p.loc !== g.loc) {
      const locName = LOCATIONS[g.loc]?.name ?? g.loc;
      return { ok: false as const, error: 'wrong_location', text: `须亲至「${locName}」方可赴此盛会。` };
    }
    if (g.attendedPlayerIds.includes(p.id)) {
      return { ok: false as const, error: 'already_attended', text: `你已经参加过本次「${g.title}」了。` };
    }

    const locName = LOCATIONS[g.loc]?.name ?? '此间';
    const hostName = displayNameOf(w, p, g.hostNpcId);
    const localAwake = Object.keys(w.npc)
      .sort()
      .filter(id => isNpcAliveAt(w, id, g.loc) && !hiddenAsleep(w, p, id) && npcDefOf(w, id)?.tier !== 3)
      .slice(0, 3);
    if (!localAwake.includes(g.hostNpcId) && isNpcAliveAt(w, g.hostNpcId, g.loc)) {
      localAwake.unshift(g.hostNpcId);
    }

    let text = '';
    let cultGain = 0;
    let stonesGain = 0;
    let healedHp = 0;
    const healedNpcs: string[] = [];

    if (g.kind === 'market_fair') {
      stonesGain = 15;
      grantInTransaction(p, `gath:${g.id}:${p.id}`, { stones: stonesGain, reason: `赴【${g.title}】所得` }, w.tick);
      text = `你在${locName}细细逛了【${g.title}】，与${hostName}及往来商客寒暄换货，顺手赚得一笔小利（灵石 +${stonesGain}）。`;
    } else if (g.kind === 'tea_salon') {
      const chk = checkAttr(p, 'insight', 11, `gath:${g.id}:${p.id}`);
      const okCheck = chk.outcome === 'success' || chk.outcome === 'crit_success';
      cultGain = okCheck ? 22 : 14;
      grantInTransaction(p, `gath:${g.id}:${p.id}`, { reason: `赴【${g.title}】论道`, cult: cultGain }, w.tick);
      text = okCheck
        ? `你在${locName}出席【${g.title}】，听${hostName}剖析灵机豁然开朗（修为 +${cultGain}，悟性 ${chk.total}/${chk.dc}）。`
        : `你在${locName}列席【${g.title}】，随众温茶听道颇有所感（修为 +${cultGain}，悟性 ${chk.total}/${chk.dc}）。`;
    } else {
      const beforeHp = p.hp;
      const healAmt = Math.max(10, Math.ceil(p.hpMax * 0.3));
      p.hp = Math.min(p.hpMax, p.hp + healAmt);
      healedHp = p.hp - beforeHp;
      for (const id of Object.keys(w.npc).sort()) {
        if (!isNpcAliveAt(w, id, g.loc)) continue;
        if (npcEntityOf(w, id).injury >= 1) {
          healedNpcs.push(id);
        }
      }
      const healNote = healedNpcs.length
        ? `并协助替${healedNpcs.map(id => displayNameOf(w, p, id)).join('、')}敷药除伤`
        : '顺带调理了一番自身气血';
      text = `你在${locName}相助${hostName}操持【${g.title}】，${healNote}${healedHp > 0 ? `（气血 +${healedHp}）` : ''}。`;
    }

    savePlayer(p);
    const factId = appendEventsWithIds(w, [{
      t: 'good', actor: p.id, loc: p.loc, audience: 'scene', npcId: g.hostNpcId, memo: true, text
    }]).ids[0]!;
    const entryId = `gath_${g.id}_${p.id}`;

    const bondTargets = Array.from(new Set([...localAwake, ...healedNpcs])).slice(0, 4);
    for (const tid of bondTargets) {
      const gain = healedNpcs.includes(tid) || tid === g.hostNpcId ? 3 : 2;
      applyRelationDeltaInTx(
        w, p, tid, gain, 1, 'coop',
        `同赴【${g.title}】结交`,
        factId,
        `gath:${g.id}:${p.id}:${tid}`,
        afterCommit
      );
    }

    rememberEntryOnce(p.id, {
      id: entryId,
      tick: w.tick, day: w.day,
      title: `赴会 · ${g.title}`,
      body: text, factId, subjectId: g.hostNpcId, eventType: 'npc_gathering',
      playerAge: playerAgeViewOf(p, w.day).ageYears
    });

    afterCommit.push(() => {
      if (!g.attendedPlayerIds.includes(p.id)) g.attendedPlayerIds.push(p.id);
      for (const hid of healedNpcs) {
        mutateNpcEntity(w, hid, (rec) => { rec.injury = 0; });
        shiftNpcMood(w, hid, 2);
      }
      for (const tid of bondTargets) shiftNpcMood(w, tid, 1);
      touchStage3State(w);
    });

    saveWorldDelta(w);
    return {
      ok: true as const,
      text,
      cultGain,
      stonesGain,
      healedHp,
      healedNpcs,
      polishInfo: { entryId, factId, loc: p.loc, hostName, title: g.title }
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
        scene: 'gathering',
        loc: res.polishInfo.loc,
        npcName: res.polishInfo.hostName,
        ruleText: res.text,
        mustMention: res.polishInfo.hostName
      });
    }
    return {
      ok: true,
      text: res.text,
      cultGain: res.cultGain,
      stonesGain: res.stonesGain,
      healedHp: res.healedHp,
      healedNpcs: res.healedNpcs
    };
  }
  return { ok: false, error: res.error, text: res.text };
}

/* ============================================================================
 * 二、名师当面请益指点
 * ========================================================================== */

export function seekNpcGuidance(
  playerId: string,
  npcId: string
): { ok: boolean; error?: string; text?: string; cultGain?: number; feePaid?: number; sessions?: number; recognized?: boolean } {
  const w = world();
  if (!isLivingNpcPluginEnabled(w, 'npc_mentorship')) {
    return { ok: false, error: 'plugin_disabled', text: '名师指点插件当前未开启。' };
  }
  const afterCommit: Array<() => void> = [];
  const res = transaction(() => {
    const p = loadPlayerById(playerId);
    if (!p) return { ok: false as const, error: 'player_not_found', text: '角色不存在。' };
    const st = w.npc[npcId];
    const def = npcDefOf(w, npcId);
    if (!st || !def || st.loc !== p.loc || !isNpcAliveAt(w, npcId, p.loc) || hiddenAsleep(w, p, npcId)) {
      return { ok: false as const, error: 'npc_unavailable', text: '对方此刻不在此地或正在歇息。' };
    }
    const profile = mentorProfileFor(w, npcId);
    if (!profile) {
      return { ok: false as const, error: 'not_a_mentor', text: '对方并非授业传艺之人。' };
    }
    if (dailyGuidanceCount(p.id, w.day) >= DAILY_GUIDANCE_LIMIT) {
      return { ok: false as const, error: 'guidance_limit_today', text: '今日已得前辈指点，贪多嚼不烂，待明日消化再请益。' };
    }
    const rel = relationOf(st, p.id);
    if (rel.score < profile.minRelation) {
      return { ok: false as const, error: 'relation_too_low', text: `交情尚浅（需 ≥ ${profile.minRelation}，现 ${rel.score}），对方还不愿倾囊相授。` };
    }
    const fee = guidanceFeeFor(w, p, npcId, profile);
    if (p.stones < fee) {
      return { ok: false as const, error: 'insufficient_stones', text: `备礼灵石不足（需 ${fee} 灵石，当前 ${p.stones}）。` };
    }

    if (fee > 0) p.stones -= fee;
    const chk = checkAttr(p, profile.checkAttr, 11, `guide:${p.id}:${npcId}:d${w.day}`);
    const okCheck = chk.outcome === 'success' || chk.outcome === 'crit_success';
    const priorSessions = guidanceSessionsWith(p.id, npcId);
    const sessions = priorSessions + 1;
    const recognized = sessions >= 3;
    const cultGain = (okCheck ? 24 : 15) + (recognized ? 4 : 0);
    grantInTransaction(p, `guide:${p.id}:${npcId}:d${w.day}`, {
      reason: `向${def.name}请益${profile.disciplineLabel}`,
      cult: cultGain
    }, w.tick);
    savePlayer(p);

    const npcName = displayNameOf(w, p, npcId);
    const attrLabel = profile.checkAttr === 'insight'
      ? '悟性'
      : profile.checkAttr === 'constitution'
        ? '体魄'
        : profile.checkAttr === 'sense'
          ? '神识'
          : '道心';
    const feeNote = fee > 0 ? `奉上 ${fee} 灵石茶仪，` : '对方念旧免了茶仪，';
    const recNote = sessions === 3 ? '三度受业后，对方颔首许你作记名受业之礼。' : '';
    const text = `你向${npcName}诚心请益「${profile.teachingTitle}」，${feeNote}一番点拨下茅塞顿开（修为 +${cultGain}，${attrLabel} ${chk.total}/${chk.dc}）。${recNote}`;

    const factId = appendEventsWithIds(w, [{
      t: 'good', actor: p.id, loc: p.loc, audience: 'self', npcId, memo: true, text
    }]).ids[0]!;
    const entryId = `guide_${p.id}_${npcId}_d${w.day}`;

    applyRelationDeltaInTx(
      w, p, npcId, 2, 1, 'coop',
      `向${npcName}请益${profile.disciplineLabel}`,
      factId,
      `guide:${p.id}:${npcId}:d${w.day}`,
      afterCommit
    );
    rememberEntryOnce(p.id, {
      id: entryId,
      tick: w.tick, day: w.day,
      title: `请益 · ${npcName}（${profile.disciplineLabel}）`,
      body: text, factId, subjectId: npcId, eventType: 'npc_guidance',
      playerAge: playerAgeViewOf(p, w.day).ageYears
    });

    afterCommit.push(() => {
      if (fee > 0) mutateNpcEntity(w, npcId, (rec) => { rec.stones += fee; });
      shiftNpcMood(w, npcId, 1);
    });

    return {
      ok: true as const,
      text,
      cultGain,
      feePaid: fee,
      sessions,
      recognized,
      polishInfo: { entryId, factId, loc: p.loc, npcName }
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
        scene: 'guidance',
        loc: res.polishInfo.loc,
        npcName: res.polishInfo.npcName,
        ruleText: res.text,
        mustMention: res.polishInfo.npcName
      });
    }
    return {
      ok: true,
      text: res.text,
      cultGain: res.cultGain,
      feePaid: res.feePaid,
      sessions: res.sessions,
      recognized: res.recognized
    };
  }
  return { ok: false, error: res.error, text: res.text };
}

/* ============================================================================
 * 三、向在场活人打听市井风闻与故人动向（零剧透、零玩家隐私）
 * ========================================================================== */

export interface LivingRumorItemView {
  id: string;
  kind: string;
  loc: string;
  locName: string;
  text: string;
  day: number;
}

export interface AcquaintanceWhereaboutView {
  npcId: string;
  name: string;
  loc: string;
  locName: string;
}

export async function inquireNpcRumor(
  playerId: string,
  npcId: string
): Promise<{
  ok: boolean;
  error?: string;
  text?: string;
  rumors?: LivingRumorItemView[];
  whereabouts?: AcquaintanceWhereaboutView[];
  usedToday?: number;
  limitToday?: number;
}> {
  const w = world();
  if (!isLivingNpcPluginEnabled(w, 'npc_rumor_network')) {
    return { ok: false, error: 'plugin_disabled', text: '市井风闻插件当前未开启。' };
  }

  const res = transaction(() => {
    const p = loadPlayerById(playerId);
    if (!p) return { ok: false as const, error: 'player_not_found', text: '角色不存在。' };
    const st = w.npc[npcId];
    const def = npcDefOf(w, npcId);
    if (!st || !def || st.loc !== p.loc || !isNpcAliveAt(w, npcId, p.loc) || hiddenAsleep(w, p, npcId)) {
      return { ok: false as const, error: 'npc_unavailable', text: '对方此刻不在此地或正在歇息。' };
    }
    const used = dailyRumorInquiryCount(p.id, npcId, w.day);
    if (used >= DAILY_RUMOR_LIMIT_PER_NPC) {
      return { ok: false as const, error: 'rumor_limit_today', text: '今日已向对方打听过两回了，明日再听新鲜消息。' };
    }

    const known = rumorsKnownByNpc(w, npcId);
    let chosen = known.slice(-2).reverse();
    if (chosen.length < 2 && GOSSIP_HUB_NPCS.has(npcId)) {
      const seenIds = new Set(chosen.map(r => r.id));
      for (const r of activeRumorsOf(w).slice().reverse()) {
        if (seenIds.has(r.id)) continue;
        chosen.push(r);
        seenIds.add(r.id);
        if (chosen.length >= 2) break;
      }
    }

    const rumors: LivingRumorItemView[] = chosen.map(r => ({
      id: r.id,
      kind: r.kind,
      loc: r.loc,
      locName: LOCATIONS[r.loc]?.name ?? r.loc,
      text: r.text,
      day: r.day
    }));

    // 仅透露玩家已结识（familiarity >= 1 或 score !== 0）的异地存活故人动向，绝不泄密陌生人或隐世家族
    const whereabouts: AcquaintanceWhereaboutView[] = [];
    for (const oid of Object.keys(w.npc).sort()) {
      if (oid === npcId || !isNpcAliveAt(w, oid)) continue;
      const ost = w.npc[oid]!;
      if (ost.loc === p.loc || !LOCATIONS[ost.loc]) continue;
      const orel = relationOf(ost, p.id);
      if (orel.familiarity < 1 && orel.score === 0) continue;
      whereabouts.push({
        npcId: oid,
        name: displayNameOf(w, p, oid),
        loc: ost.loc,
        locName: LOCATIONS[ost.loc]!.name
      });
      if (whereabouts.length >= 1) break;
    }

    const npcName = displayNameOf(w, p, npcId);
    const parts: string[] = [];
    if (rumors.length) {
      parts.push(rumors.map(r => r.text).join(' '));
    }
    if (whereabouts.length) {
      const wb = whereabouts[0]!;
      parts.push(`顺带听人提过，你的旧识${wb.name}近来似乎在${wb.locName}一带落脚。`);
    }
    const text = parts.length
      ? `${npcName}压低声音同你絮叨起近来风闻：${parts.join(' ')}`
      : `${npcName}摇了摇头：“这两日街面上风平浪静，倒没什么新鲜风闻。”`;

    getDb().prepare(
      'INSERT OR IGNORE INTO reward_receipts (idempotency_key, player_id, created_at, result_json) VALUES (?,?,?,?)'
    ).run(`rumor:${p.id}:${npcId}:d${w.day}:${used + 1}`, p.id, Date.now(), JSON.stringify({ kind: 'npc_rumor', npcId, day: w.day }));

    appendEventsWithIds(w, [{
      t: 'say', actor: p.id, loc: p.loc, audience: 'self', npcId, text
    }]);

    return {
      ok: true as const,
      text,
      rumors,
      whereabouts,
      usedToday: used + 1,
      limitToday: DAILY_RUMOR_LIMIT_PER_NPC,
      npcName,
      loc: p.loc
    };
  });

  if (!res.ok) return { ok: false, error: res.error, text: res.text };

  // 可选快模型润色口述风味（仅在有真实风闻且开关开启时；超时或拒收直接保留规则原文）
  let finalText = res.text;
  if (res.rumors.length > 0) {
    const polished = await polishLivingNpcCopy({
      scene: 'rumor',
      loc: res.loc,
      npcName: res.npcName,
      ruleFacts: res.text,
      mustMention: res.npcName
    });
    if (polished.upgraded) finalText = polished.text;
  }

  return {
    ok: true,
    text: finalText,
    rumors: res.rumors,
    whereabouts: res.whereabouts,
    usedToday: res.usedToday,
    limitToday: res.limitToday
  };
}

/* ============================================================================
 * 四、三期只读投影（供 NPC 交互卡与全局活世界视图消费）
 * ========================================================================== */

export interface LivingNpcGuidanceView {
  isMentor: boolean;
  discipline?: string;
  disciplineLabel?: string;
  teachingTitle?: string;
  fee?: number;
  minRelation?: number;
  sessions: number;
  recognized: boolean;
  usedToday: number;
  limitToday: number;
  canSeek: boolean;
  reason?: string;
}

export interface LivingNpcRumorView {
  enabled: boolean;
  usedToday: number;
  limitToday: number;
  knownCount: number;
  canInquire: boolean;
  reason?: string;
}

export interface LivingNpcGatheringView {
  id: string;
  kind: NpcGatheringRecord['kind'];
  title: string;
  loc: string;
  locName: string;
  hostNpcId: string;
  hostName: string;
  summary: string;
  endDay: number;
  attendeeCount: number;
  attended: boolean;
  canAttend: boolean;
  isHere: boolean;
}

export function npcStage3ViewFor(w: WorldState, p: Player, npcId: string): {
  guidance: LivingNpcGuidanceView;
  rumor: LivingNpcRumorView;
  lineageLabel?: string;
} {
  // 1) 名师指点视图
  const mentorOn = isLivingNpcPluginEnabled(w, 'npc_mentorship');
  const profile = mentorOn ? mentorProfileFor(w, npcId) : null;
  const usedGuide = dailyGuidanceCount(p.id, w.day);
  const sessions = guidanceSessionsWith(p.id, npcId);
  const recognized = sessions >= 3;
  let guidance: LivingNpcGuidanceView;
  if (!profile) {
    guidance = { isMentor: false, sessions, recognized, usedToday: usedGuide, limitToday: DAILY_GUIDANCE_LIMIT, canSeek: false };
  } else {
    const score = w.npc[npcId] ? relationOf(w.npc[npcId]!, p.id).score : 0;
    const fee = guidanceFeeFor(w, p, npcId, profile);
    let reason: string | undefined;
    if (usedGuide >= DAILY_GUIDANCE_LIMIT) reason = '今日已请益过，明日再来';
    else if (score < profile.minRelation) reason = `需交情 ≥ ${profile.minRelation}（现 ${score}）`;
    else if (p.stones < fee) reason = `备礼灵石不足（需 ${fee}）`;
    guidance = {
      isMentor: true,
      discipline: profile.discipline,
      disciplineLabel: profile.disciplineLabel,
      teachingTitle: profile.teachingTitle,
      fee,
      minRelation: profile.minRelation,
      sessions,
      recognized,
      usedToday: usedGuide,
      limitToday: DAILY_GUIDANCE_LIMIT,
      canSeek: !reason,
      ...(reason ? { reason } : {})
    };
  }

  // 2) 打听风闻视图
  const rumorOn = isLivingNpcPluginEnabled(w, 'npc_rumor_network');
  const usedRumor = dailyRumorInquiryCount(p.id, npcId, w.day);
  const knownCount = rumorOn
    ? Math.max(rumorsKnownByNpc(w, npcId).length, GOSSIP_HUB_NPCS.has(npcId) ? Math.min(2, activeRumorsOf(w).length) : 0)
    : 0;
  let rumorReason: string | undefined;
  if (!rumorOn) rumorReason = '市井风闻模块未开启';
  else if (usedRumor >= DAILY_RUMOR_LIMIT_PER_NPC) rumorReason = '今日已向对方打听满 2 次，明日再来';
  const rumor: LivingNpcRumorView = {
    enabled: rumorOn,
    usedToday: usedRumor,
    limitToday: DAILY_RUMOR_LIMIT_PER_NPC,
    knownCount,
    canInquire: !rumorReason,
    ...(rumorReason ? { reason: rumorReason } : {})
  };

  // 3) 师承摘要标签
  let lineageLabel: string | undefined;
  const apps = apprenticesOfMaster(w, npcId);
  const master = masterOfApprentice(w, npcId);
  if (apps.length) {
    lineageLabel = `门下弟子：${apps.map(a => a.apprenticeName).join('、')}`;
  } else if (master) {
    lineageLabel = `师从${master.masterName}（${DISCIPLINE_LABELS[master.discipline]}）`;
  }

  return { guidance, rumor, ...(lineageLabel ? { lineageLabel } : {}) };
}

export function livingNpcStage3WorldViewOf(w: WorldState, p: Player): {
  localGatherings: LivingNpcGatheringView[];
  worldGatherings: LivingNpcGatheringView[];
  recentLineages: NpcLineageRecord[];
  activeRumorCount: number;
} {
  const toView = (g: NpcGatheringRecord): LivingNpcGatheringView => {
    const isHere = g.loc === p.loc;
    const attended = g.attendedPlayerIds.includes(p.id);
    return {
      id: g.id,
      kind: g.kind,
      title: g.title,
      loc: g.loc,
      locName: LOCATIONS[g.loc]?.name ?? g.loc,
      hostNpcId: g.hostNpcId,
      hostName: displayNameOf(w, p, g.hostNpcId),
      summary: g.summary,
      endDay: g.endDay,
      attendeeCount: g.attendeeNpcIds.length,
      attended,
      canAttend: isHere && !attended,
      isHere
    };
  };
  const worldGatherings = openGatheringsOf(w).map(toView);
  const localGatherings = worldGatherings.filter(g => g.isHere);
  const recentLineages = activeLineagesOf(w).slice(-5).reverse();
  const activeRumorCount = activeRumorsOf(w).length;
  return { localGatherings, worldGatherings, recentLineages, activeRumorCount };
}
