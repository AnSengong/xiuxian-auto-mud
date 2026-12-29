/**
 * 破隐出世 · 跨势力大型战役服务（隐世家族 × 宗门 × 全服玩家）。
 *
 * 设计纪律：
 * 1. 规则与 SQLite 事务掌管全部真值、进度、上限、结算与奖励发放；
 * 2. 开启战役时在事务内自动将对应隐世家族标记为「破隐出世（revealed_globally=1）」；
 * 3. 四阶段递进：rumor（风声初起）→ investigation（阵眼勘察）→ preparation（灵材筹备）→ confrontation（破隐决战）→ settled；
 * 4. 每阶段单人上限严格小于阶段目标（target > perActorCap），禁止单人独刷提前结案；
 *    玩家首次有效贡献后，由对应隐世家族长老与关联宗门执事各补一次有上限（≤50%）的规则 NPC 支援，
 *    支持多人接力提前推进或单人配合时限结算；
 * 5. 时限窗口统一受 `WORLD_INCIDENT_WINDOW_SCALE` 缩放，便于好友服节奏与快速自动化验收；
 * 6. 结算联动：写入 `world.vars`（灵脉异动/匪势）、`w.situation`（关联与竞争宗门关系）、
 *    参与玩家的隐世家族声望、公开 `world_events` 与 `player_chronicle`，奖励幂等领取。
 */
import { randomUUID } from 'node:crypto';
import { getDb, transaction } from '../db/driver.ts';
import { appendEventsWithIds } from '../db/repositories/event-repo.ts';
import { rememberEntryOnce } from '../db/repositories/llm-world-state-repo.ts';
import { loadPlayerById, savePlayer } from '../db/repositories/player-repo.ts';
import { playerAgeViewOf } from '../domain/age-lifespan.ts';
import { pairKey, RELATION_MAX, RELATION_MIN, relationBandOf, VARIABLE_PAIR_KEYS } from '../domain/data/faction-relations.ts';
import { SECTS } from '../domain/data/sects.ts';
import { clampVar } from '../domain/data/world-vars.ts';
import { HIDDEN_CLAN_STANDING_MAX, HIDDEN_CLAN_STANDING_MIN, type HiddenClanRecord } from '../domain/hidden-clans.ts';
import { markMetaChanged, markVarChanged } from '../domain/persistence-change.ts';
import { SITUATION_META_KEY } from '../domain/situation.ts';
import type { WorldVarKey } from '../domain/types.ts';
import { WORLD_INCIDENT_WINDOW_SCALE } from '../shared/config.ts';
import { ensureHiddenClansSync, revealHiddenClanGloballyInTx } from './hidden-clans-service.ts';
import { grantInTransaction } from './reward-service.ts';
import { world } from './runtime.ts';

export type ClanCampaignPhase = 'rumor' | 'investigation' | 'preparation' | 'confrontation' | 'settled';
export type ClanCampaignStatus = 'active' | 'settled';
export type ClanCampaignOutcome = 'success' | 'partial' | 'failure';
export type ClanCampaignSide = 'sect' | 'clan' | 'neutral';
export type ClanCampaignContribKind = 'scout' | 'investigate' | 'confirm' | 'donate' | 'repair' | 'combat' | 'relief';

export interface ClanCampaignPhaseTarget {
  target: number;
  perActorCap: number;
  npcAssist: number;
  baseWindowMs: number;
}

export interface ClanCampaignTemplate {
  readonly id: 'hidden_clan_vein_aid_v1' | 'hidden_clan_bandit_truce_v1';
  readonly label: string;
  readonly varKey: WorldVarKey;
  readonly triggerThreshold: number;
  readonly successVarDelta: number;
  readonly partialVarDelta: number;
  readonly failureVarDelta: number;
  readonly targets: Readonly<Record<'rumor' | 'investigation' | 'preparation' | 'confrontation', ClanCampaignPhaseTarget>>;
}

const HOUR = 3600_000;

export const CLAN_CAMPAIGN_TEMPLATES: readonly ClanCampaignTemplate[] = Object.freeze([
  Object.freeze({
    id: 'hidden_clan_vein_aid_v1',
    label: '破隐护脉',
    varKey: 'qingyun_anomaly',
    triggerThreshold: 55,
    successVarDelta: -22,
    partialVarDelta: -10,
    failureVarDelta: 10,
    targets: Object.freeze({
      rumor: { target: 20, perActorCap: 12, npcAssist: 8, baseWindowMs: 6 * HOUR },
      investigation: { target: 40, perActorCap: 20, npcAssist: 16, baseWindowMs: 48 * HOUR },
      preparation: { target: 50, perActorCap: 24, npcAssist: 20, baseWindowMs: 48 * HOUR },
      confrontation: { target: 60, perActorCap: 28, npcAssist: 24, baseWindowMs: 36 * HOUR }
    })
  }),
  Object.freeze({
    id: 'hidden_clan_bandit_truce_v1',
    label: '古族荡寇',
    varKey: 'bandit_power',
    triggerThreshold: 65,
    successVarDelta: -24,
    partialVarDelta: -12,
    failureVarDelta: 10,
    targets: Object.freeze({
      rumor: { target: 20, perActorCap: 12, npcAssist: 8, baseWindowMs: 6 * HOUR },
      investigation: { target: 40, perActorCap: 20, npcAssist: 16, baseWindowMs: 48 * HOUR },
      preparation: { target: 50, perActorCap: 24, npcAssist: 20, baseWindowMs: 48 * HOUR },
      confrontation: { target: 60, perActorCap: 28, npcAssist: 24, baseWindowMs: 36 * HOUR }
    })
  })
]);

const PHASE_ORDER: readonly ClanCampaignPhase[] = ['rumor', 'investigation', 'preparation', 'confrontation', 'settled'];

export const CLAN_CAMPAIGN_PHASE_LABELS: Readonly<Record<ClanCampaignPhase, string>> = Object.freeze({
  rumor: '风声初起',
  investigation: '阵眼勘察',
  preparation: '灵材筹备',
  confrontation: '破隐决战',
  settled: '余波已定'
});

export const CLAN_CAMPAIGN_OUTCOME_LABELS: Readonly<Record<ClanCampaignOutcome, string>> = Object.freeze({
  success: '协力平息',
  partial: '险胜缓势',
  failure: '阵势受损'
});

interface ContribSpec {
  phase: 'rumor' | 'investigation' | 'preparation' | 'confrontation';
  label: string;
  points: number;
  stoneCost?: number;
  hint: string;
}

const CONTRIB_SPECS: Readonly<Record<ClanCampaignContribKind, ContribSpec>> = Object.freeze({
  scout: { phase: 'rumor', label: '查探破隐风声', points: 12, hint: '核实古族异动并通传各处（+12进度）' },
  investigate: { phase: 'investigation', label: '勘察灵脉阵眼', points: 12, hint: '实地探查失衡节点（+12进度）' },
  confirm: { phase: 'investigation', label: '核验典籍脉象', points: 10, hint: '与世家长老对勘古录（+10进度）' },
  donate: { phase: 'preparation', label: '筹捐灵石阵材', points: 14, stoneCost: 5, hint: '耗 5 灵石支援阵材（+14进度）' },
  repair: { phase: 'preparation', label: '修补外围阵纹', points: 12, hint: '助工匠稳固阵基（+12进度）' },
  combat: { phase: 'confrontation', label: '正面迎战压阵', points: 15, hint: '亲赴阵前抵御反噬（+15进度）' },
  relief: { phase: 'confrontation', label: '护民救伤策应', points: 12, hint: '转运伤员稳住后方（+12进度）' }
});

const SIDE_LABELS: Readonly<Record<ClanCampaignSide, string>> = Object.freeze({
  sect: '助宗门主持',
  clan: '助隐世家族',
  neutral: '居中斡旋'
});

interface ClanCampaignRow {
  campaign_id: string;
  template_id: string;
  clan_id: string;
  sect_id: string;
  title: string;
  summary: string;
  phase: ClanCampaignPhase;
  status: ClanCampaignStatus;
  outcome: ClanCampaignOutcome | null;
  started_tick: number;
  started_at_utc: number;
  phase_opened_utc: number;
  phase_deadline_utc: number;
  phase_targets_json: string;
  phase_results_json: string;
  npc_assisted_json: string;
  rewards_claimed_json: string;
  revision: number;
  settled_tick: number | null;
  root_fact_event_id: number;
}

export interface ClanCampaignPhaseProgress {
  phase: 'rumor' | 'investigation' | 'preparation' | 'confrontation';
  label: string;
  points: number;
  target: number;
  perActorCap: number;
  myPoints: number;
  met: boolean;
}

export interface ClanCampaignActionControl {
  contribKind: ClanCampaignContribKind;
  label: string;
  hint: string;
  stoneCost: number;
  enabled: boolean;
  reason?: string;
}

export interface ClanCampaignView {
  campaignId: string;
  templateId: string;
  clanId: string;
  clanName: string;
  clanAnchorLocName: string;
  sectId: string;
  sectName: string;
  title: string;
  summary: string;
  phase: ClanCampaignPhase;
  phaseLabel: string;
  status: ClanCampaignStatus;
  outcome: ClanCampaignOutcome | null;
  outcomeLabel: string | null;
  phaseDeadlineUtc: number;
  remainingMs: number;
  currentProgress: { points: number; target: number; myPoints: number; perActorCap: number };
  phases: ClanCampaignPhaseProgress[];
  participantCount: number;
  myTotalPoints: number;
  canClaimReward: boolean;
  rewardClaimed: boolean;
  controls: ClanCampaignActionControl[];
  recentHighlights: Array<{ actorName: string; actorKind: 'player' | 'npc'; side: ClanCampaignSide; note: string }>;
}

function scaledWindowMs(baseMs: number, scale = WORLD_INCIDENT_WINDOW_SCALE): number {
  const s = Number.isFinite(scale) && scale > 0 ? Math.min(1, Math.max(0.0005, scale)) : 1;
  return Math.max(10_000, Math.round(baseMs * s));
}

function templateById(id: string): ClanCampaignTemplate {
  return CLAN_CAMPAIGN_TEMPLATES.find(t => t.id === id) ?? CLAN_CAMPAIGN_TEMPLATES[0]!;
}

function parseJsonObj<T>(raw: string, fallback: T): T {
  try { return JSON.parse(raw) as T; } catch { return fallback; }
}

function phasePointsInDb(campaignId: string, phase: string): number {
  const row = getDb().prepare(
    'SELECT COALESCE(SUM(points), 0) AS total FROM clan_campaign_contribs WHERE campaign_id=? AND phase=?'
  ).get(campaignId, phase) as { total?: number } | undefined;
  return Number(row?.total ?? 0);
}

function actorPhasePointsInDb(campaignId: string, phase: string, actorId: string): number {
  const row = getDb().prepare(
    "SELECT COALESCE(SUM(points), 0) AS total FROM clan_campaign_contribs WHERE campaign_id=? AND phase=? AND actor_kind='player' AND actor_id=?"
  ).get(campaignId, phase, actorId) as { total?: number } | undefined;
  return Number(row?.total ?? 0);
}

function playerTotalPointsInDb(campaignId: string, playerId: string): number {
  const row = getDb().prepare(
    "SELECT COALESCE(SUM(points), 0) AS total FROM clan_campaign_contribs WHERE campaign_id=? AND actor_kind='player' AND actor_id=?"
  ).get(campaignId, playerId) as { total?: number } | undefined;
  return Number(row?.total ?? 0);
}

function pickTemplateForWorld(): ClanCampaignTemplate | null {
  const w = world();
  if ((w.vars.qingyun_anomaly ?? 0) >= 55) return CLAN_CAMPAIGN_TEMPLATES[0]!;
  if ((w.vars.bandit_power ?? 0) >= 65) return CLAN_CAMPAIGN_TEMPLATES[1]!;
  return null;
}

/** 两场自然触发的跨势力战役之间至少间隔 12 世界刻（1 世界日），避免结算后下一拍立即连刷；force=true 不受此限。 */
export const CLAN_CAMPAIGN_COOLDOWN_TICKS = 12;

/**
 * 开启一场「破隐出世」跨势力大型战役（需当前无进行中战役；除非 force=true，否则仅在世界危机达阈值且过冷却期时触发）。
 * 事务内自动将该隐世家族置为 `revealed_globally = 1`，并发布全服公告。
 */
export function openClanCampaign(opts: {
  templateId?: ClanCampaignTemplate['id'];
  clanId?: string;
  force?: boolean;
  nowUtc?: number;
  windowScale?: number;
} = {}): { ok: true; campaignId: string; clanId: string; title: string } | { ok: false; error: string } {
  const clans = ensureHiddenClansSync();
  if (clans.length === 0) return { ok: false, error: 'no_hidden_clans' };
  const tpl = opts.templateId
    ? templateById(opts.templateId)
    : (pickTemplateForWorld() ?? (opts.force ? CLAN_CAMPAIGN_TEMPLATES[0]! : null));
  if (!tpl) return { ok: false, error: 'world_condition_not_met' };

  const chosenClan: HiddenClanRecord =
    (opts.clanId ? clans.find(c => c.clanId === opts.clanId) : undefined)
    ?? clans.find(c => !c.revealedGlobally)
    ?? clans[0]!;
  const sectName = SECTS[chosenClan.alliedSectId]?.name ?? chosenClan.alliedSectName;
  const nowUtc = opts.nowUtc ?? Date.now();
  const scale = opts.windowScale ?? WORLD_INCIDENT_WINDOW_SCALE;

  const title = tpl.id === 'hidden_clan_vein_aid_v1'
    ? `破隐护脉 · ${chosenClan.name}与${sectName}灵脉共守`
    : `古族出世 · ${chosenClan.name}与${sectName}荡寇同盟`;
  const summary = tpl.id === 'hidden_clan_vein_aid_v1'
    ? `青云地脉震荡波及隐世护族大阵，${chosenClan.name}（家主${chosenClan.patriarchName}）不得不现世，与${sectName}及各方修士共商护脉之策。`
    : `匪患蔓延至古族外围，${chosenClan.name}（家主${chosenClan.patriarchName}）破隐出世，与${sectName}及青云镇豪杰合议清剿之举。`;

  return transaction(() => {
    const db = getDb();
    const active = db.prepare("SELECT campaign_id FROM clan_campaigns WHERE status='active' LIMIT 1").get() as { campaign_id?: string } | undefined;
    if (active?.campaign_id) return { ok: false as const, error: 'campaign_already_active' };

    const w = world();
    if (!opts.force) {
      const latestSettled = db.prepare(
        "SELECT settled_tick FROM clan_campaigns WHERE status='settled' AND settled_tick IS NOT NULL ORDER BY settled_tick DESC LIMIT 1"
      ).get() as { settled_tick?: number } | undefined;
      if (latestSettled && Number.isFinite(Number(latestSettled.settled_tick))) {
        const elapsedTicks = w.tick - Number(latestSettled.settled_tick);
        if (elapsedTicks >= 0 && elapsedTicks < CLAN_CAMPAIGN_COOLDOWN_TICKS) {
          return { ok: false as const, error: 'campaign_cooldown' };
        }
      }
    }
    revealHiddenClanGloballyInTx(chosenClan.clanId);

    const campaignId = `cc_${randomUUID().slice(0, 12)}`;
    const firstDeadline = nowUtc + scaledWindowMs(tpl.targets.rumor.baseWindowMs, scale);
    const rootFactId = appendEventsWithIds(w, [{
      t: 'epic',
      actor: 'system',
      loc: chosenClan.anchorLoc,
      audience: 'world',
      memo: true,
      text: `【破隐出世】${title}！隐世${chosenClan.lineageLabel}「${chosenClan.name}」在${chosenClan.anchorLocName}现世，邀${sectName}与天下同道共赴四阶段协防。`
    }]).ids[0] ?? 0;

    db.prepare(
      `INSERT INTO clan_campaigns (
        campaign_id, template_id, clan_id, sect_id, title, summary, phase, status, outcome,
        started_tick, started_at_utc, phase_opened_utc, phase_deadline_utc,
        phase_targets_json, phase_results_json, npc_assisted_json, rewards_claimed_json,
        revision, settled_tick, root_fact_event_id
      ) VALUES (?, ?, ?, ?, ?, ?, 'rumor', 'active', NULL, ?, ?, ?, ?, ?, '{}', '{}', '{}', 1, NULL, ?)`
    ).run(
      campaignId, tpl.id, chosenClan.clanId, chosenClan.alliedSectId, title, summary,
      w.tick, nowUtc, nowUtc, firstDeadline,
      JSON.stringify(tpl.targets), rootFactId
    );
    return { ok: true as const, campaignId, clanId: chosenClan.clanId, title };
  }, true);
}

/** 自然巡检：若当前无活跃战役且世道危机达阈值（且过冷却期）则自动开启。 */
export function maybeTriggerClanCampaign(nowUtc = Date.now()): { triggered: boolean; campaignId?: string } {
  const res = openClanCampaign({ force: false, nowUtc });
  return res.ok ? { triggered: true, campaignId: res.campaignId } : { triggered: false };
}

/**
 * 供 runtime 世界主循环与启动恢复统一调用：
 * 1) 按 UTC 截止时间推进/结算已存在的活跃战役（即使空服冻结也如实推进时限）；
 * 2) 仅在世界未冻结时，按危机阈值与冷却期尝试自然触发「破隐出世」跨势力战役。
 * 内部兜底捕获异常，绝不阻塞世界时钟或服务启动。
 */
export function maintainClanCampaigns(
  nowUtc = Date.now(),
  worldFrozen = false,
  windowScale = WORLD_INCIDENT_WINDOW_SCALE
): { advanced: number; triggered: boolean; campaignId?: string } {
  try {
    const advanced = evaluateClanCampaigns(nowUtc, windowScale);
    if (worldFrozen) return { advanced, triggered: false };
    const res = maybeTriggerClanCampaign(nowUtc);
    return { advanced, ...res };
  } catch {
    return { advanced: 0, triggered: false };
  }
}

interface PendingWorldPatch {
  varKey: WorldVarKey;
  nextVar: number;
  nextSituation?: ReturnType<typeof world>['situation'];
}

function applyWorldPatches(patches: PendingWorldPatch[]): void {
  if (patches.length === 0) return;
  const w = world();
  for (const patch of patches) {
    w.vars[patch.varKey] = patch.nextVar;
    markVarChanged(w, patch.varKey);
    if (patch.nextSituation) {
      w.situation = patch.nextSituation;
      markMetaChanged(w, 'situation');
    }
  }
}

function settleCampaignInTx(
  row: ClanCampaignRow,
  results: Record<string, { points: number; target: number; met: boolean }>,
  patches: PendingWorldPatch[]
): ClanCampaignOutcome {
  const db = getDb();
  const w = world();
  const tpl = templateById(row.template_id);
  const clans = ensureHiddenClansSync();
  const clan = clans.find(c => c.clanId === row.clan_id);
  const actionPhases: Array<'investigation' | 'preparation' | 'confrontation'> = ['investigation', 'preparation', 'confrontation'];
  const metCount = actionPhases.filter(ph => results[ph]?.met).length;
  const outcome: ClanCampaignOutcome = metCount === 3 ? 'success' : metCount >= 1 ? 'partial' : 'failure';

  const varDelta = outcome === 'success' ? tpl.successVarDelta
    : outcome === 'partial' ? tpl.partialVarDelta : tpl.failureVarDelta;
  const prevVar = Number(w.vars[tpl.varKey] ?? 0);
  const nextVar = clampVar(prevVar + varDelta);

  const putMeta = db.prepare('INSERT INTO world_meta (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
  putMeta.run('var:' + tpl.varKey, String(nextVar));

  let nextSituation: typeof w.situation | undefined;
  let sitDeltaNote = '';
  if (w.situation && clan) {
    const key = pairKey(clan.alliedSectId, clan.rivalSectId);
    if (VARIABLE_PAIR_KEYS.includes(key)) {
      const sitDelta = outcome === 'success' ? 8 : outcome === 'partial' ? 3 : -6;
      const curVal = w.situation.relations[key] ?? 0;
      const nextVal = Math.max(RELATION_MIN, Math.min(RELATION_MAX, curVal + sitDelta));
      const nextBand = relationBandOf(nextVal, w.situation.bands[key]);
      nextSituation = {
        ...w.situation,
        relations: { ...w.situation.relations, [key]: nextVal },
        bands: { ...w.situation.bands, [key]: nextBand }
      };
      putMeta.run(SITUATION_META_KEY, JSON.stringify(nextSituation));
      sitDeltaNote = `，${clan.alliedSectName}与${clan.rivalSectName}往来随之变动`;
    }
  }

  // 根据各参与玩家最终阵营与结局调整隐世家族声望
  const participants = db.prepare(
    `SELECT actor_id, side, SUM(points) AS pts FROM clan_campaign_contribs
     WHERE campaign_id=? AND actor_kind='player' GROUP BY actor_id, side`
  ).all(row.campaign_id) as Array<{ actor_id: string; side: ClanCampaignSide; pts: number }>;
  const bestSideByPlayer = new Map<string, { side: ClanCampaignSide; pts: number }>();
  for (const r of participants) {
    const prev = bestSideByPlayer.get(r.actor_id);
    if (!prev || r.pts > prev.pts) bestSideByPlayer.set(r.actor_id, { side: r.side, pts: r.pts });
  }
  for (const [playerId, info] of bestSideByPlayer) {
    const delta = outcome === 'failure'
      ? (info.side === 'clan' ? 0 : -1)
      : info.side === 'clan' ? (outcome === 'success' ? 5 : 3)
        : info.side === 'neutral' ? (outcome === 'success' ? 3 : 2)
          : (outcome === 'success' ? 2 : 1);
    const cur = db.prepare('SELECT standing FROM hidden_clan_relations WHERE player_id=? AND clan_id=?')
      .get(playerId, row.clan_id) as { standing?: number } | undefined;
    const nextStanding = Math.max(HIDDEN_CLAN_STANDING_MIN, Math.min(HIDDEN_CLAN_STANDING_MAX, Number(cur?.standing ?? 0) + delta));
    db.prepare(
      `INSERT INTO hidden_clan_relations (player_id, clan_id, discovered, discovered_via, standing)
       VALUES (?, ?, 1, '破隐战役结缘', ?)
       ON CONFLICT(player_id, clan_id) DO UPDATE SET discovered=1, standing=excluded.standing`
    ).run(playerId, row.clan_id, nextStanding);
  }

  const outcomeText = `【战役落幕】「${row.title}」以「${CLAN_CAMPAIGN_OUTCOME_LABELS[outcome]}」收官（三阶段达标 ${metCount}/3）${sitDeltaNote}。参战修士可前往「天下大势」领取功赏。`;
  appendEventsWithIds(w, [{
    t: outcome === 'failure' ? 'bad' : 'epic',
    actor: 'system',
    loc: clan?.anchorLoc ?? 'zhenzhong',
    audience: 'world',
    memo: true,
    text: outcomeText
  }]);

  db.prepare(
    `UPDATE clan_campaigns SET phase='settled', status='settled', outcome=?, phase_results_json=?,
      settled_tick=?, revision=revision+1 WHERE campaign_id=?`
  ).run(outcome, JSON.stringify(results), w.tick, row.campaign_id);

  patches.push({ varKey: tpl.varKey, nextVar, ...(nextSituation ? { nextSituation } : {}) });
  return outcome;
}

function advanceCampaignPhaseInTx(
  row: ClanCampaignRow,
  nowUtc: number,
  windowScale: number,
  patches: PendingWorldPatch[]
): ClanCampaignRow {
  const db = getDb();
  let cur = row;
  const targets = parseJsonObj<Record<string, ClanCampaignPhaseTarget>>(cur.phase_targets_json, {});
  const results = parseJsonObj<Record<string, { points: number; target: number; met: boolean }>>(cur.phase_results_json, {});

  while (cur.status === 'active' && cur.phase !== 'settled') {
    const ph = cur.phase;
    const spec = targets[ph];
    const pts = phasePointsInDb(cur.campaign_id, ph);
    const target = spec?.target ?? 40;
    const met = pts >= target;
    const expired = nowUtc >= cur.phase_deadline_utc;
    if (!met && !expired) break;

    results[ph] = { points: pts, target, met };
    const idx = PHASE_ORDER.indexOf(ph);
    const nextPhase = PHASE_ORDER[idx + 1] ?? 'settled';
    if (nextPhase === 'settled') {
      const outcome = settleCampaignInTx(cur, results, patches);
      cur = {
        ...cur, phase: 'settled', status: 'settled', outcome,
        phase_results_json: JSON.stringify(results), revision: cur.revision + 1
      };
      break;
    }
    const nextSpec = targets[nextPhase];
    const nextDeadline = nowUtc + scaledWindowMs(nextSpec?.baseWindowMs ?? 48 * HOUR, windowScale);
    db.prepare(
      `UPDATE clan_campaigns SET phase=?, phase_opened_utc=?, phase_deadline_utc=?,
        phase_results_json=?, revision=revision+1 WHERE campaign_id=?`
    ).run(nextPhase, nowUtc, nextDeadline, JSON.stringify(results), cur.campaign_id);

    const w = world();
    appendEventsWithIds(w, [{
      t: 'epic', actor: 'system', loc: 'zhenzhong', audience: 'world', memo: true,
      text: `【战役推进】「${cur.title}」完成「${CLAN_CAMPAIGN_PHASE_LABELS[ph]}」，转入「${CLAN_CAMPAIGN_PHASE_LABELS[nextPhase]}」阶段。`
    }]);

    cur = {
      ...cur,
      phase: nextPhase,
      phase_opened_utc: nowUtc,
      phase_deadline_utc: nextDeadline,
      phase_results_json: JSON.stringify(results),
      revision: cur.revision + 1
    };
  }
  return cur;
}

/** 惰性巡检推进到期战役（幂等）。 */
export function evaluateClanCampaigns(nowUtc = Date.now(), windowScale = WORLD_INCIDENT_WINDOW_SCALE): number {
  const patches: PendingWorldPatch[] = [];
  const count = transaction(() => {
    const rows = getDb().prepare("SELECT * FROM clan_campaigns WHERE status='active'").all() as unknown as ClanCampaignRow[];
    let advanced = 0;
    for (const row of rows) {
      const next = advanceCampaignPhaseInTx(row, nowUtc, windowScale, patches);
      if (next.phase !== row.phase || next.status !== row.status) advanced++;
    }
    return advanced;
  }, true);
  applyWorldPatches(patches);
  return count;
}

/** 玩家向当前活跃跨势力战役提交阶段贡献（含单人上限、幂等键、阵营选择、规则 NPC 有上限支援与自动阶段推进）。 */
export function contributeClanCampaign(
  playerId: string,
  input: {
    campaignId: string;
    contribKind: ClanCampaignContribKind;
    side?: ClanCampaignSide;
    idempotencyKey?: string;
    nowUtc?: number;
    windowScale?: number;
  }
): {
  ok: true;
  idempotentReplay?: boolean;
  pointsAdded: number;
  npcAssisted?: { actorName: string; points: number };
  phase: ClanCampaignPhase;
  status: ClanCampaignStatus;
  outcome: ClanCampaignOutcome | null;
  text: string;
} | { ok: false; error: string; message?: string } {
  const spec = CONTRIB_SPECS[input.contribKind];
  if (!spec) return { ok: false, error: 'bad_contrib_kind', message: '未知的战役行动。' };
  const side: ClanCampaignSide = input.side === 'sect' || input.side === 'clan' ? input.side : 'neutral';
  const nowUtc = input.nowUtc ?? Date.now();
  const windowScale = input.windowScale ?? WORLD_INCIDENT_WINDOW_SCALE;

  const patches: PendingWorldPatch[] = [];
  const res = transaction(() => {
    const db = getDb();
    const p = loadPlayerById(playerId);
    if (!p) return { ok: false as const, error: 'player_not_found' };

    if (input.idempotencyKey) {
      const dup = db.prepare('SELECT campaign_id, phase, points, note FROM clan_campaign_contribs WHERE idempotency_key=?')
        .get(input.idempotencyKey) as { campaign_id?: string; phase?: ClanCampaignPhase; points?: number; note?: string } | undefined;
      if (dup?.campaign_id) {
        const cur = db.prepare('SELECT phase, status, outcome FROM clan_campaigns WHERE campaign_id=?')
          .get(dup.campaign_id) as { phase: ClanCampaignPhase; status: ClanCampaignStatus; outcome: ClanCampaignOutcome | null } | undefined;
        return {
          ok: true as const,
          idempotentReplay: true,
          pointsAdded: Number(dup.points ?? 0),
          phase: cur?.phase ?? (dup.phase ?? 'rumor'),
          status: cur?.status ?? 'active',
          outcome: cur?.outcome ?? null,
          text: String(dup.note ?? '已记录该次战役贡献。')
        };
      }
    }

    const rawRow = db.prepare('SELECT * FROM clan_campaigns WHERE campaign_id=?').get(input.campaignId) as unknown as ClanCampaignRow | undefined;
    if (!rawRow) return { ok: false as const, error: 'campaign_not_found', message: '未找到该战役。' };
    const row = advanceCampaignPhaseInTx(rawRow, nowUtc, windowScale, patches);
    if (row.status !== 'active' || row.phase === 'settled') {
      return { ok: false as const, error: 'campaign_settled', message: '该战役已落幕。' };
    }
    if (spec.phase !== row.phase) {
      return {
        ok: false as const,
        error: 'wrong_phase',
        message: `当前处于「${CLAN_CAMPAIGN_PHASE_LABELS[row.phase]}」阶段，暂不可执行「${spec.label}」。`
      };
    }

    const targets = parseJsonObj<Record<string, ClanCampaignPhaseTarget>>(row.phase_targets_json, {});
    const phaseSpec = targets[row.phase];
    const cap = phaseSpec?.perActorCap ?? 20;
    const used = actorPhasePointsInDb(row.campaign_id, row.phase, p.id);
    const remainingCap = cap - used;
    if (remainingCap <= 0) {
      return {
        ok: false as const,
        error: 'phase_actor_cap',
        message: `你在「${CLAN_CAMPAIGN_PHASE_LABELS[row.phase]}」阶段已尽全力（${used}/${cap}），须待同道合力或进入下阶段。`
      };
    }

    const stoneCost = spec.stoneCost ?? 0;
    if (stoneCost > 0) {
      if (p.stones < stoneCost) {
        return { ok: false as const, error: 'not_enough_stones', message: `需至少 ${stoneCost} 枚灵石方可筹捐。` };
      }
      p.stones -= stoneCost;
      db.prepare('UPDATE players SET stones=? WHERE id=?').run(p.stones, p.id);
    }

    const pts = Math.min(spec.points, remainingCap);
    const w = world();
    const note = `${p.name}选择「${SIDE_LABELS[side]}」，完成「${spec.label}」（贡献 +${pts}）`;
    const factId = appendEventsWithIds(w, [{
      t: 'good', actor: p.id, loc: p.loc, audience: 'world', memo: true,
      text: `【${row.title}】${note}。`
    }]).ids[0] ?? 0;

    db.prepare(
      `INSERT INTO clan_campaign_contribs (
        campaign_id, phase, actor_kind, actor_id, actor_name, side, contrib_kind, points, note, fact_event_id, created_at_utc, idempotency_key
      ) VALUES (?, ?, 'player', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(row.campaign_id, row.phase, p.id, p.name, side, input.contribKind, pts, note, factId, nowUtc, input.idempotencyKey ?? null);

    // 玩家首次在该阶段有效贡献后，由对应隐世家族长老与宗门派驻的规则 NPC 补入一次有上限（≤50%）支援
    const npcAssisted = parseJsonObj<Record<string, boolean>>(row.npc_assisted_json, {});
    let npcAssistOut: { actorName: string; points: number } | undefined;
    if (!npcAssisted[row.phase] && phaseSpec && phaseSpec.npcAssist > 0) {
      const cappedNpcPts = Math.min(phaseSpec.npcAssist, Math.floor(phaseSpec.target * 0.5));
      if (cappedNpcPts > 0) {
        const clan = ensureHiddenClansSync().find(c => c.clanId === row.clan_id);
        const sectName = SECTS[row.sect_id]?.name ?? '青云宗';
        const npcName = clan ? `${clan.elderName}与${sectName}执事` : `${sectName}执事`;
        const npcNote = `${npcName}率队策应，补入「${CLAN_CAMPAIGN_PHASE_LABELS[row.phase]}」支援（+${cappedNpcPts}）`;
        const npcFactId = appendEventsWithIds(w, [{
          t: 'epic', actor: 'system', loc: clan?.anchorLoc ?? 'zhenzhong', audience: 'world', memo: false,
          text: `【${row.title}】${npcNote}。`
        }]).ids[0] ?? 0;
        db.prepare(
          `INSERT INTO clan_campaign_contribs (
            campaign_id, phase, actor_kind, actor_id, actor_name, side, contrib_kind, points, note, fact_event_id, created_at_utc, idempotency_key
          ) VALUES (?, ?, 'npc', ?, ?, 'neutral', ?, ?, ?, ?, ?, ?)`
        ).run(
          row.campaign_id, row.phase, `npc_support:${row.clan_id}`, npcName,
          input.contribKind, cappedNpcPts, npcNote, npcFactId, nowUtc,
          `npc_assist:${row.campaign_id}:${row.phase}`
        );
        npcAssisted[row.phase] = true;
        db.prepare('UPDATE clan_campaigns SET npc_assisted_json=? WHERE campaign_id=?')
          .run(JSON.stringify(npcAssisted), row.campaign_id);
        npcAssistOut = { actorName: npcName, points: cappedNpcPts };
      }
    }

    const afterRow = advanceCampaignPhaseInTx({ ...row, npc_assisted_json: JSON.stringify(npcAssisted) }, nowUtc, windowScale, patches);
    return {
      ok: true as const,
      pointsAdded: pts,
      ...(npcAssistOut ? { npcAssisted: npcAssistOut } : {}),
      phase: afterRow.phase,
      status: afterRow.status,
      outcome: afterRow.outcome,
      text: `已为「${row.title}」提交「${spec.label}」（+${pts}进度）${npcAssistOut ? `；${npcAssistOut.actorName}亦同步策应（+${npcAssistOut.points}）` : ''}。`
    };
  }, true);
  applyWorldPatches(patches);
  return res;
}

/** 战役落幕后，参战玩家幂等领取功赏并记入修仙纪。 */
export function claimClanCampaignReward(playerId: string, campaignId: string) {
  return transaction(() => {
    const db = getDb();
    const p = loadPlayerById(playerId);
    if (!p) return { ok: false as const, error: 'player_not_found' };
    const row = db.prepare('SELECT * FROM clan_campaigns WHERE campaign_id=?').get(campaignId) as unknown as ClanCampaignRow | undefined;
    if (!row) return { ok: false as const, error: 'campaign_not_found' };
    if (row.status !== 'settled' || !row.outcome) {
      return { ok: false as const, error: 'campaign_not_settled', message: '战役尚未落幕，暂不可领功赏。' };
    }
    const claimed = parseJsonObj<Record<string, { stones: number; cult: number; claimedTick: number }>>(row.rewards_claimed_json, {});
    if (claimed[p.id]) {
      return {
        ok: true as const,
        alreadyClaimed: true,
        stones: claimed[p.id]!.stones,
        cult: claimed[p.id]!.cult,
        text: '你已领过此番战役功赏。'
      };
    }

    const myPts = playerTotalPointsInDb(row.campaign_id, p.id);
    if (myPts <= 0) {
      return { ok: false as const, error: 'no_participation', message: '你未曾参与此番战役，无功赏可领。' };
    }

    const mult = row.outcome === 'success' ? 1.2 : row.outcome === 'partial' ? 0.85 : 0.45;
    const stones = Math.max(8, Math.min(80, Math.round((12 + myPts * 0.6) * mult)));
    const cult = Math.max(12, Math.min(120, Math.round((18 + myPts * 0.9) * mult)));
    const w = world();
    const grant = grantInTransaction(p, `clan_campaign_reward:${row.campaign_id}:${p.id}`, {
      reason: `战役功赏 · ${row.title}`,
      stones,
      cult
    }, w.tick);
    if (!grant.ok) throw new Error(grant.error ?? 'grant_failed');
    savePlayer(p);

    const text = `你在「${row.title}」（${CLAN_CAMPAIGN_OUTCOME_LABELS[row.outcome]}）累计贡献 ${myPts} 点，领得功赏：灵石 +${stones}、修为 +${cult}。`;
    const factId = appendEventsWithIds(w, [{
      t: 'epic', actor: p.id, loc: p.loc, audience: 'self', memo: true, text
    }]).ids[0] ?? 0;

    claimed[p.id] = { stones, cult, claimedTick: w.tick };
    db.prepare('UPDATE clan_campaigns SET rewards_claimed_json=? WHERE campaign_id=?')
      .run(JSON.stringify(claimed), row.campaign_id);

    rememberEntryOnce(p.id, {
      id: `clan_camp_${row.campaign_id}`,
      tick: w.tick, day: w.day,
      title: `破隐战役 · ${row.title}`,
      body: text, factId,
      eventType: 'clan_campaign',
      playerAge: playerAgeViewOf(p, w.day).ageYears
    });

    return { ok: true as const, alreadyClaimed: false, stones, cult, text };
  }, true);
}

/** 面向前端与状态接口的跨势力战役只读视图（绝不泄露他人私密账号或玩家 ID）。 */
export function listClanCampaignsForPlayer(playerId: string, nowUtc = Date.now()): ClanCampaignView[] {
  try {
    evaluateClanCampaigns(nowUtc);
  } catch { /* 非完整库静默跳过 */ }
  const db = getDb();
  const rows = db.prepare(
    `SELECT * FROM clan_campaigns ORDER BY CASE WHEN status='active' THEN 0 ELSE 1 END, started_tick DESC LIMIT 4`
  ).all() as unknown as ClanCampaignRow[];
  if (rows.length === 0) return [];

  const clans = ensureHiddenClansSync();
  const clanMap = new Map(clans.map(c => [c.clanId, c]));
  const player = loadPlayerById(playerId);

  return rows.map(row => {
    const clan = clanMap.get(row.clan_id);
    const targets = parseJsonObj<Record<string, ClanCampaignPhaseTarget>>(row.phase_targets_json, {});
    const results = parseJsonObj<Record<string, { points: number; target: number; met: boolean }>>(row.phase_results_json, {});
    const claimed = parseJsonObj<Record<string, unknown>>(row.rewards_claimed_json, {});

    const phaseKeys: Array<'rumor' | 'investigation' | 'preparation' | 'confrontation'> = ['rumor', 'investigation', 'preparation', 'confrontation'];
    const phases: ClanCampaignPhaseProgress[] = phaseKeys.map(ph => {
      const spec = targets[ph] ?? { target: 40, perActorCap: 20, npcAssist: 0, baseWindowMs: 48 * HOUR };
      const points = phasePointsInDb(row.campaign_id, ph);
      const myPoints = actorPhasePointsInDb(row.campaign_id, ph, playerId);
      const met = results[ph]?.met ?? (points >= spec.target);
      return {
        phase: ph,
        label: CLAN_CAMPAIGN_PHASE_LABELS[ph],
        points,
        target: spec.target,
        perActorCap: spec.perActorCap,
        myPoints,
        met
      };
    });

    const activePhaseObj = phases.find(p => p.phase === row.phase) ?? phases[phases.length - 1]!;
    const partRow = db.prepare(
      "SELECT COUNT(DISTINCT actor_id) AS n FROM clan_campaign_contribs WHERE campaign_id=? AND actor_kind='player'"
    ).get(row.campaign_id) as { n?: number } | undefined;
    const myTotalPoints = playerTotalPointsInDb(row.campaign_id, playerId);
    const rewardClaimed = Object.prototype.hasOwnProperty.call(claimed, playerId);
    const canClaimReward = row.status === 'settled' && myTotalPoints > 0 && !rewardClaimed;

    const controls: ClanCampaignActionControl[] = [];
    if (row.status === 'active' && row.phase !== 'settled') {
      const capLeft = Math.max(0, activePhaseObj.perActorCap - activePhaseObj.myPoints);
      for (const [kind, spec] of Object.entries(CONTRIB_SPECS) as Array<[ClanCampaignContribKind, ContribSpec]>) {
        if (spec.phase !== row.phase) continue;
        const stoneCost = spec.stoneCost ?? 0;
        let enabled = true;
        let reason: string | undefined;
        if (capLeft <= 0) {
          enabled = false;
          reason = '本阶段贡献已达上限';
        } else if (stoneCost > 0 && player && player.stones < stoneCost) {
          enabled = false;
          reason = `需 ${stoneCost} 灵石`;
        }
        controls.push({
          contribKind: kind,
          label: spec.label,
          hint: spec.hint,
          stoneCost,
          enabled,
          ...(reason ? { reason } : {})
        });
      }
    }

    const recentHighlights = (db.prepare(
      `SELECT actor_name, actor_kind, side, note FROM clan_campaign_contribs
       WHERE campaign_id=? ORDER BY id DESC LIMIT 5`
    ).all(row.campaign_id) as Array<{ actor_name: string; actor_kind: 'player' | 'npc'; side: ClanCampaignSide; note: string }>)
      .map(r => ({ actorName: r.actor_name, actorKind: r.actor_kind, side: r.side, note: r.note }));

    return {
      campaignId: row.campaign_id,
      templateId: row.template_id,
      clanId: row.clan_id,
      clanName: clan?.name ?? row.clan_id,
      clanAnchorLocName: clan?.anchorLocName ?? '外域',
      sectId: row.sect_id,
      sectName: SECTS[row.sect_id]?.name ?? row.sect_id,
      title: row.title,
      summary: row.summary,
      phase: row.phase,
      phaseLabel: CLAN_CAMPAIGN_PHASE_LABELS[row.phase],
      status: row.status,
      outcome: row.outcome,
      outcomeLabel: row.outcome ? CLAN_CAMPAIGN_OUTCOME_LABELS[row.outcome] : null,
      phaseDeadlineUtc: row.phase_deadline_utc,
      remainingMs: row.status === 'active' ? Math.max(0, row.phase_deadline_utc - nowUtc) : 0,
      currentProgress: {
        points: activePhaseObj.points,
        target: activePhaseObj.target,
        myPoints: activePhaseObj.myPoints,
        perActorCap: activePhaseObj.perActorCap
      },
      phases,
      participantCount: Number(partRow?.n ?? 0),
      myTotalPoints,
      canClaimReward,
      rewardClaimed,
      controls,
      recentHighlights
    };
  });
}

/** 供 world-pulse 只读读取活跃跨势力战役摘要。 */
export function activeClanCampaignSummaries(): Array<{ id: string; title: string; phase: string }> {
  try {
    const rows = getDb().prepare(
      "SELECT campaign_id, title, phase FROM clan_campaigns WHERE status='active' ORDER BY started_tick DESC LIMIT 2"
    ).all() as Array<{ campaign_id: string; title: string; phase: ClanCampaignPhase }>;
    return rows.map(r => ({
      id: r.campaign_id,
      title: r.title,
      phase: CLAN_CAMPAIGN_PHASE_LABELS[r.phase] ?? r.phase
    }));
  } catch {
    return [];
  }
}
