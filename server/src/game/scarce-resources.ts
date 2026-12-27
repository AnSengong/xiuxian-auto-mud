/**
 * 多人稀缺资源竞争裁定（纯规则、SQLite 事务原子结算、零 LLM 调用）。
 *
 * 设计口径（对应 docs/player-life-design.md）：
 * - 同一份稀缺资源至多产生一名胜者；奖励走 grantInTransaction（幂等键 + 满包入 pending_rewards）。
 * - instant：先到先得，首名在场合法角色原子夺取；后至者收到明确归属、裁定说明与替代去处。
 * - contested：报名期内允许多名在场角色提交竞夺，到期或显式裁定时按确定性全序裁决：
 *     score DESC → bid_tick ASC → 报名顺序（rowid ASC，同 tick 下先报名者胜出）
 *   （score 只使用既有境界与转正 Fate 命格，绝不激活 Phase 2 休眠属性）。
 * - 对外视图严格裁剪：绝不暴露他人 player_id、原始 Fate 数值或私有记忆。
 */
import { getDb, transaction } from '../db/driver.ts';
import { appendEventsWithIds } from '../db/repositories/event-repo.ts';
import { rememberEntry } from '../db/repositories/llm-world-state-repo.ts';
import { playerAgeViewOf } from '../domain/age-lifespan.ts';
import { loadPlayerById, savePlayer } from '../db/repositories/player-repo.ts';
import { ITEMS, LOCATIONS } from '../domain/world-data.ts';
import { hashSeed, worldSeedOf } from '../domain/store.ts';
import type { GameEvent, Player } from '../domain/types.ts';
import { grantInTransaction, type RewardRequest } from './reward-service.ts';
import { world } from './runtime.ts';

export type ScarceResourceKind = 'herb' | 'relic' | 'cache';
export type ScarceResourceMode = 'instant' | 'contested';
export type ScarceResourceStatus = 'open' | 'claimed' | 'expired';
export type ScarceClaimStatus = 'pending' | 'won' | 'lost' | 'missed';

export interface ScarceResourceSpec {
  resourceId: string;
  title: string;
  kind: ScarceResourceKind;
  mode: ScarceResourceMode;
  loc: string;
  reward: RewardRequest;
  fallbackLoc: string;
  fallbackHint: string;
  ttlTicks: number;
}

export interface ScarceResourcePublicView {
  resourceId: string;
  title: string;
  kind: ScarceResourceKind;
  mode: ScarceResourceMode;
  loc: string;
  locName: string;
  isAtLocation: boolean;
  rewardSummary: string;
  fallbackLoc: string;
  fallbackLocName: string;
  fallbackHint: string;
  status: ScarceResourceStatus;
  bidCount: number;
  winnerName: string | null;
  isWinner: boolean;
  resolutionReason: string | null;
  expiresTick: number;
  resolvedTick: number | null;
  myClaim: { status: ScarceClaimStatus; reason: string; bidTick: number } | null;
}

export interface ScarceBidResult {
  ok: boolean;
  error?: string;
  status?: ScarceClaimStatus;
  message?: string;
  winnerName?: string | null;
  resolutionReason?: string | null;
  fallbackLoc?: string;
  fallbackLocName?: string;
  fallbackHint?: string;
  rewardApplied?: { stones?: number; cult?: number; item?: string; pending?: boolean };
  resource?: ScarceResourcePublicView;
}

export interface ScarceResolveResult {
  ok: boolean;
  error?: string;
  status?: ScarceResourceStatus;
  winnerName?: string | null;
  resolutionReason?: string | null;
  bidCount?: number;
  fallbackLoc?: string;
  fallbackLocName?: string;
  fallbackHint?: string;
}

interface ResourceRow {
  resource_id: string;
  title: string;
  kind: ScarceResourceKind;
  mode: ScarceResourceMode;
  loc: string;
  reward_json: string;
  fallback_loc: string;
  fallback_hint: string;
  status: ScarceResourceStatus;
  winner_id: string | null;
  winner_name: string | null;
  winner_score: number | null;
  resolution_reason: string | null;
  created_tick: number;
  expires_tick: number;
  resolved_tick: number | null;
  fact_event_id: number | null;
}

interface ClaimRow {
  resource_id: string;
  player_id: string;
  player_name: string;
  loc_at_bid: string;
  bid_tick: number;
  score: number;
  status: ScarceClaimStatus;
  reason: string;
  receipt_key: string | null;
}

function locNameOf(loc: string): string {
  return LOCATIONS[loc]?.name ?? loc;
}

function sanitizeReward(raw: RewardRequest): RewardRequest {
  const out: RewardRequest = { reason: raw.reason };
  if (typeof raw.stones === 'number' && Number.isInteger(raw.stones) && raw.stones > 0) out.stones = raw.stones;
  if (typeof raw.cult === 'number' && Number.isInteger(raw.cult) && raw.cult > 0) out.cult = raw.cult;
  if (Array.isArray(raw.items) && raw.items.length > 0) {
    // 逐项校验并收窄类型（RewardItem.n 为可选字段，缺失或非正整数一律拒绝）。
    const items: Array<{ name: string; n: number }> = [];
    for (const it of raw.items) {
      if (!it || typeof it.name !== 'string' || !(it.name in ITEMS)) throw new Error('invalid_scarce_item');
      if (typeof it.n !== 'number' || !Number.isInteger(it.n) || it.n <= 0) throw new Error('invalid_scarce_item');
      items.push({ name: it.name, n: it.n });
    }
    out.items = items;
  }
  if (!out.stones && !out.cult && !out.items?.length) throw new Error('empty_scarce_reward');
  return out;
}

function summarizeReward(reward: RewardRequest): string {
  const parts: string[] = [];
  if (reward.stones) parts.push(`灵石 ×${reward.stones}`);
  if (reward.cult) parts.push(`修为 +${reward.cult}`);
  if (reward.items?.length) {
    for (const it of reward.items) parts.push(`${it.name} ×${it.n}`);
  }
  return parts.join('、') || '稀缺机缘';
}

function parseReward(json: string): RewardRequest {
  return JSON.parse(json) as RewardRequest;
}

/** 确定性竞夺评分：只读既有境界与转正 Fate 四维，不激活任何休眠属性。 */
export function computeContentionScore(p: Player, earlyBonus = 0): number {
  const fate = p.flags.fate;
  const luck = Math.max(0, Math.min(20, Number(fate?.luck ?? 10)));
  const sense = Math.max(0, Math.min(20, Number(fate?.sense ?? 10)));
  const resolve = Math.max(0, Math.min(20, Number(fate?.resolve ?? 10)));
  return Math.min(10, Math.max(0, p.realm)) * 12 + luck + sense + Math.floor(resolve / 2) + earlyBonus;
}

/** 幂等创建一条稀缺资源（校验地点、替代地点和奖励物品注册表）。 */
export function openScarceResource(spec: ScarceResourceSpec): { ok: true; created: boolean } | { ok: false; error: string } {
  if (!spec.resourceId.trim()) return { ok: false, error: 'bad_resource_id' };
  if (!(spec.loc in LOCATIONS) || !(spec.fallbackLoc in LOCATIONS)) return { ok: false, error: 'bad_location' };
  if (!Number.isInteger(spec.ttlTicks) || spec.ttlTicks < 1 || spec.ttlTicks > 500) return { ok: false, error: 'bad_ttl' };
  let reward: RewardRequest;
  try { reward = sanitizeReward(spec.reward); }
  catch (e) { return { ok: false, error: e instanceof Error ? e.message : 'bad_reward' }; }
  const tick = world().tick;
  const info = getDb().prepare(`INSERT OR IGNORE INTO scarce_resources
    (resource_id,title,kind,mode,loc,reward_json,fallback_loc,fallback_hint,status,created_tick,expires_tick)
    VALUES (?,?,?,?,?,?,?,?,'open',?,?)`)
    .run(spec.resourceId, spec.title, spec.kind, spec.mode, spec.loc, JSON.stringify(reward),
      spec.fallbackLoc, spec.fallbackHint, tick, tick + spec.ttlTicks);
  return { ok: true, created: info.changes === 1 };
}

/** 无开放资源且当前表为空时，投放默认可体验的两处稀缺资源（纯规则、零随机漂移）。 */
export function ensureDefaultScarceResources(): void {
  const count = Number((getDb().prepare('SELECT COUNT(*) AS n FROM scarce_resources').get() as { n: number } | undefined)?.n ?? 0);
  if (count > 0) return;
  openScarceResource({
    resourceId: 'sc_shanlin_herb_1',
    title: '山林 · 百年青灵草',
    kind: 'herb',
    mode: 'contested',
    loc: 'shanlin',
    reward: { reason: '山林稀缺灵草竞夺所得', items: [{ name: '灵芝草', n: 2 }], stones: 8 },
    fallbackLoc: 'yaopu',
    fallbackHint: '若错过这株灵草，可改往药铺向陈药师打听近况或采收普通药材。',
    ttlTicks: 16
  });
  openScarceResource({
    resourceId: 'sc_guandao_cache_1',
    title: '官道 · 遗落灵石匣',
    kind: 'cache',
    mode: 'instant',
    loc: 'guandao',
    reward: { reason: '官道遗落灵石匣所得', stones: 15, cult: 12 },
    fallbackLoc: 'zhenzhong',
    fallbackHint: '若被旁人先手取走，可回镇中心打探行商近况或接取日常差事。',
    ttlTicks: 14
  });
}

function viewOfRow(row: ResourceRow, player: Player): ScarceResourcePublicView {
  const db = getDb();
  const bidCount = Number((db.prepare('SELECT COUNT(*) AS n FROM scarce_claims WHERE resource_id = ?').get(row.resource_id) as { n: number } | undefined)?.n ?? 0);
  const mine = db.prepare('SELECT status, reason, bid_tick FROM scarce_claims WHERE resource_id = ? AND player_id = ?')
    .get(row.resource_id, player.id) as { status: ScarceClaimStatus; reason: string; bid_tick: number } | undefined;
  return {
    resourceId: row.resource_id,
    title: row.title,
    kind: row.kind,
    mode: row.mode,
    loc: row.loc,
    locName: locNameOf(row.loc),
    isAtLocation: player.loc === row.loc,
    rewardSummary: summarizeReward(parseReward(row.reward_json)),
    fallbackLoc: row.fallback_loc,
    fallbackLocName: locNameOf(row.fallback_loc),
    fallbackHint: row.fallback_hint,
    status: row.status,
    bidCount,
    winnerName: row.winner_name,
    isWinner: row.winner_id === player.id,
    resolutionReason: row.resolution_reason,
    expiresTick: row.expires_tick,
    resolvedTick: row.resolved_tick,
    myClaim: mine ? { status: mine.status, reason: mine.reason, bidTick: mine.bid_tick } : null
  };
}

/** 必须在事务内调用。对 open 的资源按全序规则完成原子裁定（唯一胜者 + 败者记录 + 事实 + 修仙纪）。 */
function settleResourceInTx(row: ResourceRow, tick: number, explicitReason?: string): ScarceResolveResult {
  const db = getDb();
  const w = world();
  /* 全序确定性：分数 DESC → 报名 tick ASC → 报名顺序（rowid ASC，同 tick 内先报名者胜出）。
     player_id 为随机生成值，不能作为先后依据，否则同分同 tick 的胜负会随角色 ID 漂移。 */
  const claims = db.prepare(`SELECT * FROM scarce_claims WHERE resource_id = ? AND status = 'pending'
    ORDER BY score DESC, bid_tick ASC, rowid ASC`).all(row.resource_id) as unknown as ClaimRow[];
  const fallbackLocName = locNameOf(row.fallback_loc);

  if (claims.length === 0) {
    const reason = '期满无人到场竞夺，机缘已散。';
    const factId = appendEventsWithIds(w, [{
      t: 'sys', loc: row.loc, audience: 'scene',
      text: `「${row.title}」无人竞夺，已到期散去。错过者可前往${fallbackLocName}另寻出路。`
    }]).ids[0] ?? 0;
    const changed = db.prepare(`UPDATE scarce_resources SET status='expired', resolution_reason=?, resolved_tick=?, fact_event_id=?
      WHERE resource_id=? AND status='open'`).run(reason, tick, factId, row.resource_id);
    if (!changed.changes) return { ok: false, error: 'already_resolved' };
    return {
      ok: true, status: 'expired', winnerName: null, resolutionReason: reason, bidCount: 0,
      fallbackLoc: row.fallback_loc, fallbackLocName, fallbackHint: row.fallback_hint
    };
  }

  const winnerClaim = claims[0]!;
  const runnerUp = claims[1];
  const winner = loadPlayerById(winnerClaim.player_id);
  if (!winner) throw new Error('winner_not_found');

  const reason = explicitReason ?? (
    claims.length === 1
      ? (row.mode === 'instant' ? `${winnerClaim.player_name}先到一步，直接夺得。` : `${winnerClaim.player_name}独到场中，顺势取得。`)
      : winnerClaim.score > runnerUp!.score
        ? `${winnerClaim.player_name}在场竞夺中根基与机缘更胜一筹，夺得此物。`
        : `${winnerClaim.player_name}与众修士评分相持，凭先手占位夺得此物。`
  );

  const reward = parseReward(row.reward_json);
  const receiptKey = `scarce:${row.resource_id}:${winner.id}`;
  const grant = grantInTransaction(winner, receiptKey, reward, tick);
  if (!grant.ok || !grant.applied) throw new Error(grant.error ?? 'grant_failed');
  savePlayer(winner);

  const rewardDesc = summarizeReward(reward) + (grant.pending?.length ? '（背包已满，已转入待领）' : '');
  const publicText = `「${row.title}」竞争落定：${reason}（所得：${rewardDesc}）`;
  const factId = appendEventsWithIds(w, [{
    t: 'epic', loc: row.loc, audience: 'scene', text: publicText
  }]).ids[0] ?? 0;

  const changed = db.prepare(`UPDATE scarce_resources
    SET status='claimed', winner_id=?, winner_name=?, winner_score=?, resolution_reason=?, resolved_tick=?, fact_event_id=?
    WHERE resource_id=? AND status='open'`)
    .run(winner.id, winnerClaim.player_name, winnerClaim.score, reason, tick, factId, row.resource_id);
  if (!changed.changes) throw new Error('already_resolved');

  const winText = `你在${locNameOf(row.loc)}夺得「${row.title}」。${reason} 所得：${rewardDesc}。`;
  const winFactId = appendEventsWithIds(w, [{
    t: 'good', actor: winner.id, loc: row.loc, audience: 'self', text: winText, causeEventId: factId
  }]).ids[0] ?? factId;
  db.prepare(`UPDATE scarce_claims SET status='won', reason=?, receipt_key=? WHERE resource_id=? AND player_id=?`)
    .run(reason, receiptKey, row.resource_id, winner.id);
  rememberEntry(winner.id, {
    id: `sc_win_${row.resource_id}`, tick, day: w.day,
    title: `夺得 · ${row.title}`, body: winText, factId: winFactId, eventType: 'scarce_win',
    playerAge: playerAgeViewOf(winner, w.day).ageYears
  });

  for (const loser of claims.slice(1)) {
    const loseReason = `被「${winnerClaim.player_name}」夺得。${reason}`;
    const loseText = `你在${locNameOf(row.loc)}竞夺「${row.title}」失利，${loseReason} 可改往${fallbackLocName}：${row.fallback_hint}`;
    const loseFactId = appendEventsWithIds(w, [{
      t: 'sys', actor: loser.player_id, loc: row.loc, audience: 'self', text: loseText, causeEventId: factId
    }]).ids[0] ?? factId;
    db.prepare(`UPDATE scarce_claims SET status='lost', reason=? WHERE resource_id=? AND player_id=?`)
      .run(loseReason, row.resource_id, loser.player_id);
    const loserPlayer = loadPlayerById(loser.player_id);
    rememberEntry(loser.player_id, {
      id: `sc_loss_${row.resource_id}`, tick, day: w.day,
      title: `错过 · ${row.title}`, body: loseText, factId: loseFactId, eventType: 'scarce_loss',
      ...(loserPlayer ? { playerAge: playerAgeViewOf(loserPlayer, w.day).ageYears } : {})
    });
  }

  return {
    ok: true, status: 'claimed', winnerName: winnerClaim.player_name, resolutionReason: reason,
    bidCount: claims.length, fallbackLoc: row.fallback_loc, fallbackLocName, fallbackHint: row.fallback_hint
  };
}

/** 到期扫描：对所有 open 且 tick >= expires_tick 的稀缺资源执行原子裁定或过期清理（零模型调用）。 */
export function resolveDueScarceResources(tick: number = world().tick): number {
  const due = getDb().prepare("SELECT * FROM scarce_resources WHERE status='open' AND expires_tick <= ?")
    .all(tick) as unknown as ResourceRow[];
  let count = 0;
  for (const row of due) {
    try {
      const r = transaction(() => {
        const fresh = getDb().prepare("SELECT * FROM scarce_resources WHERE resource_id=? AND status='open'")
          .get(row.resource_id) as unknown as ResourceRow | undefined;
        if (!fresh) return { ok: false };
        return settleResourceInTx(fresh, tick);
      }, true);
      if (r.ok) count++;
    } catch { /* 单条异常不阻塞其它资源 */ }
  }
  return count;
}

/** 显式触发某份资源的裁定（支持竞赛到期结算或测试/活动即时开奖）。 */
export function resolveScarceContention(resourceId: string): ScarceResolveResult {
  try {
    return transaction<ScarceResolveResult>(() => {
      const row = getDb().prepare('SELECT * FROM scarce_resources WHERE resource_id=?')
        .get(resourceId) as unknown as ResourceRow | undefined;
      if (!row) return { ok: false, error: 'not_found' };
      if (row.status !== 'open') {
        return {
          ok: false, error: 'already_resolved', status: row.status,
          winnerName: row.winner_name, resolutionReason: row.resolution_reason,
          fallbackLoc: row.fallback_loc, fallbackLocName: locNameOf(row.fallback_loc), fallbackHint: row.fallback_hint
        };
      }
      return settleResourceInTx(row, world().tick);
    }, true);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'resolve_failed' };
  }
}

/** 玩家提交竞夺 / 抢夺请求（在场校验、幂等防重；instant 资源当场原子裁定）。 */
export function bidScarceResource(playerId: string, resourceId: string): ScarceBidResult {
  try {
    return transaction<ScarceBidResult>(() => {
      const db = getDb();
      const tick = world().tick;
      const p = loadPlayerById(playerId);
      if (!p) return { ok: false, error: 'player_not_found' };
      const row = db.prepare('SELECT * FROM scarce_resources WHERE resource_id=?')
        .get(resourceId) as unknown as ResourceRow | undefined;
      if (!row) return { ok: false, error: 'not_found' };

      const fallbackLocName = locNameOf(row.fallback_loc);
      if (row.status === 'open' && tick >= row.expires_tick) {
        settleResourceInTx(row, tick);
      }
      const latest = db.prepare('SELECT * FROM scarce_resources WHERE resource_id=?')
        .get(resourceId) as unknown as ResourceRow;

      const existing = db.prepare('SELECT * FROM scarce_claims WHERE resource_id=? AND player_id=?')
        .get(resourceId, playerId) as unknown as ClaimRow | undefined;
      if (existing) {
        return {
          ok: false,
          error: existing.status === 'won' ? 'already_won' : existing.status === 'lost' ? 'already_lost' : 'already_bid',
          status: existing.status,
          winnerName: latest.winner_name,
          resolutionReason: latest.resolution_reason ?? existing.reason,
          fallbackLoc: latest.fallback_loc, fallbackLocName, fallbackHint: latest.fallback_hint,
          resource: viewOfRow(latest, p)
        };
      }

      if (latest.status === 'claimed') {
        const missReason = `来迟一步，已被「${latest.winner_name}」夺得。`;
        db.prepare(`INSERT OR IGNORE INTO scarce_claims
          (resource_id,player_id,player_name,loc_at_bid,bid_tick,score,status,reason)
          VALUES (?,?,?,?,?,0,'missed',?)`)
          .run(resourceId, p.id, p.name, p.loc, tick, missReason);
        return {
          ok: false, error: 'already_claimed_by_other', status: 'missed',
          winnerName: latest.winner_name,
          resolutionReason: latest.resolution_reason ?? missReason,
          fallbackLoc: latest.fallback_loc, fallbackLocName, fallbackHint: latest.fallback_hint,
          message: `${missReason} 可改往${fallbackLocName}：${latest.fallback_hint}`,
          resource: viewOfRow(latest, p)
        };
      }

      if (latest.status === 'expired') {
        return {
          ok: false, error: 'expired', status: 'missed',
          winnerName: null,
          resolutionReason: latest.resolution_reason ?? '机缘已过期。',
          fallbackLoc: latest.fallback_loc, fallbackLocName, fallbackHint: latest.fallback_hint,
          message: `机缘已过期。可改往${fallbackLocName}：${latest.fallback_hint}`,
          resource: viewOfRow(latest, p)
        };
      }

      if (p.loc !== latest.loc) {
        return {
          ok: false, error: 'not_at_location',
          message: `需先前往【${locNameOf(latest.loc)}】方可竞夺「${latest.title}」。`,
          resource: viewOfRow(latest, p)
        };
      }

      const bidCount = Number((db.prepare('SELECT COUNT(*) AS n FROM scarce_claims WHERE resource_id=?')
        .get(resourceId) as { n: number } | undefined)?.n ?? 0);
      const score = computeContentionScore(p, bidCount === 0 ? 5 : 0);
      const pendingReason = latest.mode === 'instant' ? '先手夺取中…' : '已登记竞夺，待规则裁定。';
      db.prepare(`INSERT INTO scarce_claims
        (resource_id,player_id,player_name,loc_at_bid,bid_tick,score,status,reason)
        VALUES (?,?,?,?,?,?,'pending',?)`)
        .run(resourceId, p.id, p.name, p.loc, tick, score, pendingReason);

      if (latest.mode === 'instant') {
        const res = settleResourceInTx(latest, tick, `${p.name}在场先手一步，夺得此物。`);
        const afterRow = db.prepare('SELECT * FROM scarce_resources WHERE resource_id=?').get(resourceId) as unknown as ResourceRow;
        const freshPlayer = loadPlayerById(playerId) ?? p;
        const reward = parseReward(afterRow.reward_json);
        const pendingItem = db.prepare("SELECT 1 FROM pending_rewards WHERE player_id=? AND idempotency_key=? AND status='pending'")
          .get(playerId, `scarce:${resourceId}:${playerId}`);
        return {
          ok: true, status: 'won',
          message: `你先手夺得「${afterRow.title}」！${pendingItem ? '（背包已满，已转入待领）' : ''}`,
          winnerName: res.winnerName ?? p.name,
          resolutionReason: res.resolutionReason ?? null,
          fallbackLoc: afterRow.fallback_loc, fallbackLocName, fallbackHint: afterRow.fallback_hint,
          rewardApplied: {
            stones: reward.stones, cult: reward.cult,
            item: reward.items?.[0]?.name, pending: !!pendingItem
          },
          resource: viewOfRow(afterRow, freshPlayer)
        };
      }

      const afterRow = db.prepare('SELECT * FROM scarce_resources WHERE resource_id=?').get(resourceId) as unknown as ResourceRow;
      return {
        ok: true, status: 'pending',
        message: `已参与「${afterRow.title}」竞夺，将在第 ${afterRow.expires_tick} 刻（或裁定时）按规则决出归属。`,
        fallbackLoc: afterRow.fallback_loc, fallbackLocName, fallbackHint: afterRow.fallback_hint,
        resource: viewOfRow(afterRow, p)
      };
    }, true);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'bid_failed' };
  }
}

/** 周期稀缺资源补给池（每 4 世界日一轮，当全服无开放稀缺资源且世界日 >= 5 时按世界种子确定性投放 1 处）。 */
const PERIODIC_SCARCE_POOL: ReadonlyArray<{
  key: string; title: string; kind: ScarceResourceKind; mode: ScarceResourceMode;
  loc: string; reward: RewardRequest; fallbackLoc: string; fallbackHint: string; ttlTicks: number;
}> = [
  {
    key: 'shanlin_herb', title: '山林 · 晨露灵芝簇', kind: 'herb', mode: 'contested', loc: 'shanlin',
    reward: { reason: '山林灵芝竞夺所得', items: [{ name: '灵芝草', n: 2 }], stones: 8 },
    fallbackLoc: 'yaopu', fallbackHint: '可转往回春药铺打听近期收药行情。', ttlTicks: 16
  },
  {
    key: 'guandao_cache', title: '官道 · 商队散落玉匣', kind: 'cache', mode: 'instant', loc: 'guandao',
    reward: { reason: '官道散落玉匣所得', stones: 14, cult: 10 },
    fallbackLoc: 'zhenzhong', fallbackHint: '可回镇中心打探商旅风声。', ttlTicks: 14
  },
  {
    key: 'pomeao_relic', title: '破庙 · 残碑古简匣', kind: 'relic', mode: 'contested', loc: 'pomeao',
    reward: { reason: '破庙残碑机缘所得', cult: 18, stones: 6 },
    fallbackLoc: 'jiushi', fallbackHint: '可往悦来酒肆听过客闲谈旧事。', ttlTicks: 16
  },
  {
    key: 'shanxia_herb', title: '山脚 · 灵泉青草丛', kind: 'herb', mode: 'instant', loc: 'shanxia',
    reward: { reason: '青云山脚灵草所得', items: [{ name: '灵芝草', n: 1 }], cult: 12 },
    fallbackLoc: 'yaopu', fallbackHint: '可回镇上药铺另寻药材。', ttlTicks: 14
  }
];

/** 周期性补给：当世界日进入第 5 日及以后且当前无任何开放稀缺资源时，按 (worldSeed, cycle) 幂等投放一处新机缘。 */
export function replenishPeriodicScarceResource(): boolean {
  const w = world();
  if (w.day < 5) return false;
  const openCount = Number((getDb().prepare("SELECT COUNT(*) AS n FROM scarce_resources WHERE status='open'").get() as { n: number } | undefined)?.n ?? 0);
  if (openCount > 0) return false;
  const cycle = Math.floor((w.day - 1) / 4);
  const idx = hashSeed(worldSeedOf(w), 'scarce-cycle', cycle) % PERIODIC_SCARCE_POOL.length;
  const spec = PERIODIC_SCARCE_POOL[idx]!;
  const res = openScarceResource({
    resourceId: `sc_c${cycle}_${spec.key}`,
    title: spec.title,
    kind: spec.kind,
    mode: spec.mode,
    loc: spec.loc,
    reward: spec.reward,
    fallbackLoc: spec.fallbackLoc,
    fallbackHint: spec.fallbackHint,
    ttlTicks: spec.ttlTicks
  });
  return res.ok && res.created;
}

/** 供世界脉搏与奇遇上下文只读查询当地开放的稀缺资源（绝不含胜者 ID 或评分）。 */
export function listOpenScarceAtLocation(loc: string): Array<{ resourceId: string; title: string; mode: ScarceResourceMode }> {
  try {
    const tick = world().tick;
    const rows = getDb().prepare(`SELECT resource_id, title, mode FROM scarce_resources
      WHERE status = 'open' AND loc = ? AND expires_tick > ?
      ORDER BY created_tick DESC, resource_id ASC LIMIT 3`).all(loc, tick) as Array<{
        resource_id: string; title: string; mode: ScarceResourceMode;
      }>;
    return rows.map(r => ({ resourceId: String(r.resource_id), title: String(r.title), mode: r.mode }));
  } catch {
    return [];
  }
}

/** 列表查询：自动处理到期项与空表默认示例投放，对多周期重复标题的已归属历史条目去重后返回严格裁剪视图。 */
export function listScarceResources(playerId: string, options?: { seedDefaults?: boolean }): ScarceResourcePublicView[] {
  if (options?.seedDefaults) ensureDefaultScarceResources();
  resolveDueScarceResources(world().tick);
  if (options?.seedDefaults) replenishPeriodicScarceResource();
  const p = loadPlayerById(playerId);
  if (!p) return [];
  const rows = getDb().prepare(`SELECT * FROM scarce_resources
    ORDER BY CASE status WHEN 'open' THEN 0 WHEN 'claimed' THEN 1 ELSE 2 END,
             created_tick DESC, resource_id ASC LIMIT 24`).all() as unknown as ResourceRow[];
  const views: ScarceResourcePublicView[] = [];
  const seenHistorical = new Set<string>();
  for (const r of rows) {
    const view = viewOfRow(r, p);
    if (r.status !== 'open' && !view.myClaim) {
      const dedupKey = `${r.title}|${r.status}|${r.winner_name ?? ''}`;
      if (seenHistorical.has(dedupKey)) continue;
      seenHistorical.add(dedupKey);
    }
    views.push(view);
    if (views.length >= 12) break;
  }
  return views;
}
