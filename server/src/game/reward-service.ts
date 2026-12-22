/**
 * 统一奖励薄服务（独立项目新增）。
 * 规则层仍掌握唯一真相：本服务只包住 store 的 gainCult/addItem 等入口，
 * 提供：幂等键、背包容量 -> 待领收据、唯一关键道具实例 id 与来源履历。
 * LLM 无权调用或绕过本服务改玩家数值/物品。
 */
import { getDb, transaction } from '../db/driver.ts';
import { loadPlayerById, savePlayer } from '../db/repositories/player-repo.ts';
import { addItem, gainCult } from '../domain/store.ts';
import { ITEMS } from '../domain/world-data.ts';
import type { ItemStack, Player } from '../domain/types.ts';
import { BAG_CAPACITY } from '../shared/config.ts';

export interface RewardItem {
  name: string;
  n?: number;
  instanceId?: string;
  chronicle?: Array<{ tick: number; reason: string; from?: string; loc?: string }>;
}
export interface RewardRequest {
  stones?: number;
  cult?: number;
  items?: RewardItem[];
  reason: string;
}
export interface PendingDraft {
  name: string;
  n: number;
  reason: string;
  instanceId?: string;
  chronicle?: Array<{ tick: number; reason: string; from?: string; loc?: string }>;
}
interface AppliedItem { name: string; n: number; instanceId?: string }
interface AppliedReward {
  stones: number;
  cult: number;
  items: AppliedItem[];
}
export interface PendingRewardRow {
  id: number;
  playerId: string;
  kind: 'item';
  itemName: string;
  quantity: number;
  reason: string;
  idempotencyKey: string;
  instanceId?: string;
  chronicle?: Array<{ tick: number; reason: string; from?: string; loc?: string }>;
  status: 'pending' | 'claimed' | 'discarded';
  createdAtTick: number;
}
export interface GrantResult {
  ok: boolean;
  error?: string;
  replayed?: boolean;
  idempotencyKey?: string;
  applied?: AppliedReward;
  pending?: PendingRewardRow[];
}

function worldTick(): number {
  const row = getDb().prepare("SELECT value FROM world_meta WHERE key = 'tick'").get() as { value?: string } | undefined;
  const n = Number(row?.value);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
}

function isPlainInt(n: unknown): n is number {
  return typeof n === 'number' && Number.isInteger(n) && n > 0;
}

function pendingRowOf(row: Record<string, unknown>): PendingRewardRow {
  let chronicle: PendingRewardRow['chronicle'];
  if (typeof row['chronicle_json'] === 'string') {
    try {
      const v = JSON.parse(row['chronicle_json']) as unknown;
      if (Array.isArray(v)) chronicle = v as NonNullable<PendingRewardRow['chronicle']>;
    } catch { /* ignore */ }
  }
  return {
    id: Number(row['id']),
    playerId: String(row['player_id']),
    kind: 'item',
    itemName: String(row['item_name']),
    quantity: Number(row['quantity']),
    reason: String(row['reason']),
    idempotencyKey: String(row['idempotency_key']),
    ...(typeof row['instance_id'] === 'string' ? { instanceId: row['instance_id'] } : {}),
    ...(chronicle ? { chronicle } : {}),
    status: row['status'] as PendingRewardRow['status'],
    createdAtTick: Number(row['created_tick'])
  };
}

/**
 * 在已加载的 Player 副本上应用背包容量规则；纯修改（不落库）。
 * 返回已入包结果，满格物品以 PendingDraft 形式返回由调用方落待领表。
 */
export function addToBag(
  p: Player,
  draft: PendingDraft,
  tick: number
): { applied: boolean; entry?: ItemStack; pending?: PendingDraft; error?: string } {
  const n = draft.n;
  if (!(draft.name in ITEMS)) return { applied: false, error: 'unknown_item' };
  if (!isPlainInt(n)) return { applied: false, error: 'bad_quantity' };
  const slots = p.items.filter(x => x.quest === undefined).length;
  const full = slots >= BAG_CAPACITY;

  if (draft.instanceId !== undefined) {
    if (p.items.some(x => x.instanceId === draft.instanceId)) return { applied: false, error: 'duplicate_instance' };
    if (full) return { applied: false, pending: { ...draft, reason: draft.reason } };
    const stack: ItemStack = {
      name: draft.name, n, instanceId: draft.instanceId,
      chronicle: [...(draft.chronicle ?? []), { tick, reason: draft.reason }]
    };
    p.items.push(stack);
    return { applied: true, entry: stack };
  }

  const existing = p.items.find(x => x.name === draft.name && x.quest === undefined && x.instanceId === undefined);
  if (existing) {
    existing.n += n;
    return { applied: true, entry: existing };
  }
  if (full) return { applied: false, pending: { ...draft, reason: draft.reason } };
  addItem(p, draft.name, n);
  const entry = p.items[p.items.length - 1];
  return { applied: true, ...(entry ? { entry } : {}) };
}

/** 校验并应用奖励到内存中的 Player（必须在事务内配合 savePlayer 使用）。 */
export function applyRewardToPlayer(
  p: Player,
  req: RewardRequest
): { applied: AppliedReward; pending: PendingDraft[]; error?: string } {
  if (req.stones !== undefined && (!Number.isInteger(req.stones) || req.stones < 0)) return { applied: { stones: 0, cult: 0, items: [] }, pending: [], error: 'bad_stones' };
  if (req.cult !== undefined && (!Number.isInteger(req.cult) || req.cult < 0)) return { applied: { stones: 0, cult: 0, items: [] }, pending: [], error: 'bad_cult' };
  const names = new Set<string>();
  for (const it of req.items ?? []) {
    if (!(it.name in ITEMS)) return { applied: { stones: 0, cult: 0, items: [] }, pending: [], error: 'unknown_item' };
    if (!isPlainInt(it.n ?? 1)) return { applied: { stones: 0, cult: 0, items: [] }, pending: [], error: 'bad_quantity' };
    if (names.has(it.name)) return { applied: { stones: 0, cult: 0, items: [] }, pending: [], error: 'duplicate_item_name' };
    names.add(it.name);
  }
  const applied: AppliedReward = { stones: 0, cult: 0, items: [] };
  const pending: PendingDraft[] = [];
  const tick = worldTick();
  if (req.stones) { p.stones += req.stones; applied.stones = req.stones; }
  if (req.cult) {
    const before = p.cult;
    gainCult(p, req.cult);
    applied.cult = Math.max(0, p.cult - before);
  }
  for (const it of req.items ?? []) {
    const r = addToBag(p, {
      name: it.name, n: it.n ?? 1, reason: req.reason,
      ...(it.instanceId ? { instanceId: it.instanceId } : {}),
      ...(it.chronicle ? { chronicle: it.chronicle } : {})
    }, tick);
    if (r.error) return { applied: { stones: 0, cult: 0, items: [] }, pending: [], error: r.error };
    if (r.applied) applied.items.push({ name: it.name, n: it.n ?? 1, ...(it.instanceId ? { instanceId: it.instanceId } : {}) });
    else if (r.pending) pending.push(r.pending);
  }
  return { applied, pending };
}

/** 上层持有事务及唯一结算权。共用一个角色副本，最后一次性保存。 */
export function grantInTransaction(p:Player,key:string,req:RewardRequest,tick:number):GrantResult {
  const db=getDb(), playerId=p.id;
  const applied = applyRewardToPlayer(p, req);
  if (applied.error) return { ok: false, error: applied.error };
  const pendingRows: PendingRewardRow[] = [];
  const stmt = db.prepare(`INSERT INTO pending_rewards
    (player_id, kind, item_name, quantity, reason, idempotency_key, instance_id, chronicle_json, status, created_tick)
    VALUES (?, 'item', ?, ?, ?, ?, ?, ?, 'pending', ?)`);
  for (const pd of applied.pending) {
    const chronicle = pd.chronicle ? JSON.stringify(pd.chronicle) : null;
    const info = stmt.run(playerId, pd.name, pd.n, pd.reason, key, pd.instanceId ?? null, chronicle, tick);
    pendingRows.push({
      id: Number(info.lastInsertRowid), playerId, kind: 'item', itemName: pd.name, quantity: pd.n,
      reason: pd.reason, idempotencyKey: key, ...(pd.instanceId ? { instanceId: pd.instanceId } : {}),
      ...(pd.chronicle ? { chronicle: pd.chronicle } : {}), status: 'pending', createdAtTick: tick
    });
  }
  const result: GrantResult = { ok: true, idempotencyKey: key, applied: applied.applied, pending: pendingRows };
  db.prepare('INSERT INTO reward_receipts (idempotency_key, player_id, created_at, result_json) VALUES (?,?,?,?)')
    .run(key, playerId, Date.now(), JSON.stringify(result));
  return result;
}

/** 幂等发奖：相同 idempotencyKey 再次提交返回原结果，不重复发奖。 */
export function grantReward(playerId: string, idempotencyKey: string, req: RewardRequest): GrantResult {
  const key = idempotencyKey.trim();
  if (!key || key.length > 160) return { ok: false, error: 'bad_idempotency_key' };
  if (!req.reason || !req.reason.trim()) return { ok: false, error: 'reason_required' };
  try {
    return transaction(() => {
      const db = getDb();
      const prior = db.prepare('SELECT result_json FROM reward_receipts WHERE idempotency_key = ?').get(key) as { result_json?: string } | undefined;
      if (prior?.result_json) {
        try {
          const prev = JSON.parse(prior.result_json) as GrantResult;
          return { ...prev, replayed: true };
        } catch {
          return { ok: false, error: 'receipt_corrupt' };
        }
      }
      const p = loadPlayerById(playerId);
      if (!p) return { ok: false, error: 'player_not_found' };
      const result=grantInTransaction(p,key,req,worldTick());
      if(result.ok) savePlayer(p);
      return result;
    });
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message.slice(0, 120) : 'grant_failed' };
  }
}

export function listPendingRewards(playerId: string): PendingRewardRow[] {
  const rows = getDb().prepare("SELECT * FROM pending_rewards WHERE player_id = ? AND status = 'pending' ORDER BY id ASC").all(playerId) as Array<Record<string, unknown>>;
  return rows.map(pendingRowOf);
}

export function claimPendingReward(playerId: string, pendingId: number): { ok: boolean; error?: string; replayed?: boolean; claimed?: PendingRewardRow } {
  try {
    return transaction(() => {
      const db = getDb();
      const raw = db.prepare('SELECT * FROM pending_rewards WHERE id = ? AND player_id = ?').get(pendingId, playerId) as Record<string, unknown> | undefined;
      if (!raw) return { ok: false, error: 'not_found' };
      const row = pendingRowOf(raw);
      if (row.status !== 'pending') return { ok: false, error: 'already_resolved', replayed: true };
      const p = loadPlayerById(playerId);
      if (!p) return { ok: false, error: 'player_not_found' };
      const r = addToBag(p, { name: row.itemName, n: row.quantity, reason: '领取：' + row.reason, ...(row.instanceId ? { instanceId: row.instanceId } : {}), ...(row.chronicle ? { chronicle: row.chronicle } : {}) }, worldTick());
      if (r.error) return { ok: false, error: r.error };
      if (!r.applied) return { ok: false, error: 'bag_full' };
      savePlayer(p);
      db.prepare("UPDATE pending_rewards SET status = 'claimed', resolved_tick = ? WHERE id = ?").run(worldTick(), pendingId);
      return { ok: true, claimed: { ...row, status: 'claimed' as const } };
    });
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message.slice(0, 120) : 'claim_failed' };
  }
}

export function discardPendingReward(playerId: string, pendingId: number): { ok: boolean; error?: string; replayed?: boolean } {
  return transaction(() => {
    const db = getDb();
    const raw = db.prepare('SELECT status FROM pending_rewards WHERE id = ? AND player_id = ?').get(pendingId, playerId) as { status?: string } | undefined;
    if (!raw) return { ok: false, error: 'not_found' };
    if (raw.status !== 'pending') return { ok: false, error: 'already_resolved', replayed: true };
    db.prepare("UPDATE pending_rewards SET status = 'discarded', resolved_tick = ? WHERE id = ?").run(worldTick(), pendingId);
    return { ok: true };
  });
}
