import { RED_EDGE_FIX_ENABLED } from '../shared/config.ts';
import { incidentBoardSupply, recoverIncidentAftermath } from './world-incident/consequences.ts';
import { DEITY_NPCS } from './data/deity-npcs.ts';
import { NASCENT_NPCS } from './data/nascent-npcs.ts';
/**
 * 委托告示栏 —— 规则（配置在 `data/commission-board.ts`；动作壳在 `actions/board.ts`）。
 *
 * ```
 * 站在告示栏所在地点 ── boardViewOf ── 每个槽位当前挂着一张告示（按玩家强度阶 + 现有怪物出没地确定性生成）
 *   领取 board_accept   ── 校验凭据（过时即拒、零写入）── 写入 flags.board[板].slots[槽].active
 *   讨伐进度            ── recordBoardKills：每次动作之后数批内击杀事件（与 quest-judges.killEnemyKey 同一判据）
 *   交付 board_submit   ── 讨伐：击杀数够；交付：扣材料 ── 发下品灵石、槽位换新（epoch+1）
 *   放弃 board_abandon  ── 清掉在办的、换新（不罚）
 * ```
 *
 * 纪律：纯规则、**不调 AI**；生成只用世界无关的哈希（玩家 × 板 × 槽 × 期次），同一状态下同一张告示；
 * 没有写死的怪物名单（`enemy-catalog` 按玩家阶与现有出没地挑）；报酬只给下品灵石，系数见配置；暂不限量，领完立刻换新。
 */
import type { GameEvent, GameState, Player, WorldState } from './types.ts';
import type { BoardActionBody, BoardSlotView, CommissionBoardView } from '../shared/board-view.ts';
import { BOARD_DELIVER_NEED, BOARD_HUNT_NEED, BOARD_REWARD, BOARD_REWARD_MID, COMMISSION_BOARDS, type BoardDef, type BoardSlotKind } from './data/commission-board.ts';
import { enemiesForPlayer, npcRankOf, playerRankOf, type CatalogEnemy } from './enemy-catalog.ts';
import { npcDefOf } from './npc-registry.ts';
import { npcRealmName } from './data/npc-realm-baselines.ts';
import { playerSectConfig } from './sect-economy.ts';
import { sectRankOf } from './sect-membership.ts';
import { ITEMS, LOCATIONS, NPCS } from './world-data.ts';
import { BASE_MAP_PLACEMENTS } from './data/map-groups.ts';
import { hashSeed, itemCount, removeItem } from './store.ts';
import { canChangeStones, changeStones } from './stone-wallet.ts';

/* ---------------- 状态（flags.board，读取时一律校验、不信任存档形状） ---------------- */

export interface BoardCommission {
  kind: 'hunt' | 'deliver';
  /** 讨伐 = 怪 key；交付 = 物品名 */
  key: string;
  name: string;
  need: number;
  got: number;
  stones: number;
  /** 酬谢币种；缺省 = 下品灵石，'mid' = 中品灵石（金丹档告示） */
  unit?: 'mid';
  /** 出没地提示（地点名，展示用） */
  where: string;
  /** 发布者（展示用；怎么定的见 `publisherFor`） */
  by: string;
  /** Frozen at acceptance; old records without an ID never invent a relationship target. */
  publisherId?: string;
}
export interface BoardSlotState { epoch: number; active?: BoardCommission }
export interface BoardRecord { slots: BoardSlotState[]; done: number }
export type BoardFlags = Record<string, BoardRecord>;

const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

function parseCommission(raw: unknown): BoardCommission | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  if ((r.kind !== 'hunt' && r.kind !== 'deliver') || typeof r.key !== 'string' || !r.key || typeof r.name !== 'string' ||
      !isCount(r.need) || r.need < 1 || !isCount(r.got) || !isCount(r.stones) || typeof r.where !== 'string') return undefined;
  return { kind: r.kind, key: r.key, name: r.name, need: r.need, got: Math.min(r.got, r.need), stones: r.stones, ...(r.unit === 'mid' ? { unit: 'mid' as const } : {}), where: r.where, by: typeof r.by === 'string' ? r.by : '', ...(typeof r.publisherId === 'string' && /^[a-z][a-z0-9_]{0,63}$/.test(r.publisherId) ? {publisherId:r.publisherId} : {}) };
}

/** 逐项校验一块告示栏的存档记录；缺失 / 形状不对 ⇒ 当作全新（不抛错） */
export function sanitizeBoardRecord(rawIn: unknown, board: BoardDef): BoardRecord {
  const raw = (rawIn && typeof rawIn === 'object' && !Array.isArray(rawIn) ? rawIn : undefined) as { slots?: unknown; done?: unknown } | undefined;
  const slots: BoardSlotState[] = board.slots.map((_, i) => {
    const s = Array.isArray(raw?.slots) ? (raw!.slots as unknown[])[i] as { epoch?: unknown; active?: unknown } | undefined : undefined;
    const active = parseCommission(s?.active);
    return { epoch: isCount(s?.epoch) ? s!.epoch as number : 0, ...(active ? { active } : {}) };
  });
  return { slots, done: isCount(raw?.done) ? raw!.done as number : 0 };
}
/** 读某块告示栏的记录（不改玩家） */
export function boardRecordOf(p: Player, board: BoardDef): BoardRecord {
  return sanitizeBoardRecord((p.flags.board as Record<string, unknown> | undefined)?.[board.id], board);
}
/** 读档白名单：只留已登记告示栏的、逐项校验过的记录；一条都不剩 ⇒ undefined（不写这个键） */
export function parseBoardFlags(raw: unknown): BoardFlags | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out: BoardFlags = {};
  for (const board of COMMISSION_BOARDS) {
    const r = (raw as Record<string, unknown>)[board.id];
    if (r !== undefined) out[board.id] = sanitizeBoardRecord(r, board);
  }
  return Object.keys(out).length ? out : undefined;
}
function writeRecord(p: Player, board: BoardDef, rec: BoardRecord): void {
  (p.flags.board ??= {})[board.id] = rec;
}

export function boardAt(loc: string): BoardDef | undefined { return COMMISSION_BOARDS.find((b) => b.locationId === loc); }

/* ---------------- 生成（确定性） ---------------- */

/**
 * 谁发布这张告示：
 *   ① 已入宗的玩家 ⇒ 本宗事务堂的事务执事（宗门里发布，不看境界）；
 *   ② 否则 ⇒ 修为**不低于玩家强度阶 − 2**（同阶或更高）的有名 NPC（tier ≥ 1，按玩家 × 板 × 槽 × 期次确定性挑一位）；
 *   ③ 一位都没有 ⇒ 无署名的告示。
 * 这条规则就是"高阶的活不能让凡人发"：发布者的修为与玩家的阶是对得上的。
 */
export function publisherFor(world: WorldState, p: Player, seed: number, board?: BoardDef): { id: string; label: string } {
  /* 告示栏指定了发布人（烬灯原告示由守灯人署名）：在世界里就用他，不在 / 不存在就回到通用规则，不虚构署名 */
  const fixed = board?.issuerNpcId ? npcDefOf(world, board.issuerNpcId) : undefined;
  if (fixed) return { id: fixed.id, label: `${fixed.name}（${npcRealmName(fixed.realm)}）` };
  const cfg = sectRankOf(p) ? playerSectConfig(p) : undefined;
  if (cfg) {
    const officer = npcDefOf(world, cfg.roles.officer);
    if (officer) return { id: officer.id, label: `${cfg.name}事务堂 · ${officer.name}` };
  }
  const need = Math.max(1, playerRankOf(p) - 2);
  const fits = Object.keys(NPCS).sort().flatMap((id) => {
    // New duty cast publish on their own board only; old deterministic publisher pools stay intact.
    if (id.startsWith('pgx_') || Object.hasOwn(NASCENT_NPCS, id) || Object.hasOwn(DEITY_NPCS, id)) return [];
    const d = npcDefOf(world, id);
    return d && d.tier >= 1 && npcRankOf(d.realm) >= need ? [{ id, name: d.name, realm: d.realm }] : [];
  });
  if (fits.length) { const f = fits[(seed >>> 0) % fits.length]!; return { id: f.id, label: `${f.name}（${npcRealmName(f.realm)}）` }; }
  return { id: '-', label: '无署名的告示' };
}

export interface BoardOffer {
  /** 凭据：领取时必须原样带回，对不上 ⇒ 告示已换（玩家境界变了 / 别处刚换过） */
  proof: string;
  commission: BoardCommission;
}

const pick = <T>(list: readonly T[], seed: number): T => list[(seed >>> 0) % list.length]!;
const between = (range: readonly [number, number], seed: number): number => range[0] + ((seed >>> 0) % (range[1] - range[0] + 1));
const whereOf = (e: CatalogEnemy): string => e.locs.slice(0, 2).map((l) => LOCATIONS[l]?.name ?? l).join('、');

/** 这位怪在不在这块告示栏管的分区里（没配 zones ⇒ 不限） */
function inBoardZones(board: BoardDef, e: CatalogEnemy): boolean {
  if (!board.zones) return true;
  const zones = board.zones;
  return e.locs.some((l) => { const z = BASE_MAP_PLACEMENTS.find((x) => x.locationId === l)?.zone; return !!z && zones.includes(z); });
}

export function huntReward(rank: number, need: number, elite: boolean, mid = false): number {
  if (mid) {
    const R = BOARD_REWARD_MID;
    return Math.max(1, Math.round(need * (R.huntBase + R.huntPerRank * Math.max(0, rank - R.rankBase)) * (elite ? R.eliteMul : 1)));
  }
  return Math.round(need * (BOARD_REWARD.huntBase + BOARD_REWARD.huntPerRank * rank) * (elite ? BOARD_REWARD.eliteMul : 1));
}

/** 这一槽此刻的告示；玩家够得着的怪 / 材料一个都没有 ⇒ undefined（告示栏上就是空的） */
export function offerFor(world: WorldState, p: Player, board: BoardDef, slot: number, rec: BoardRecord = boardRecordOf(p, board)): BoardOffer | undefined {
  const kind: BoardSlotKind | undefined = board.slots[slot];
  if (!kind) return undefined;
  const epoch = rec.slots[slot]!.epoch;
  const seed = hashSeed(0, 'board', p.id, board.id, slot, epoch);
  const rank = playerRankOf(p);
  const by = publisherFor(world, p, seed >>> 3, board);
  const publisher = RED_EDGE_FIX_ENABLED && by.id !== '-' ? {publisherId:by.id} : {};
  const mid = board.currency === 'mid';
  if (kind === 'deliver') {
    const supply = incidentBoardSupply(world,board.id);
    if (supply && !mid && ITEMS[supply.item]?.type === 'mat') {
      const stones=Math.round((ITEMS[supply.item]!.price??0)*supply.need*BOARD_REWARD.deliverMul);
      return {proof:[board.id,slot,epoch,kind,supply.tag,supply.item,supply.need,by.id].join(':'),
        commission:{kind:'deliver',key:supply.item,name:supply.item,need:supply.need,got:0,stones,...publisher,where:supply.where,by:by.label+' · '+supply.tag}};
    }
    const scoped = enemiesForPlayer(p).filter((e) => inBoardZones(board, e));
    const items = [...new Set(scoped.flatMap((e) => (e.drop ? [e.drop] : [])))]
      .filter((n) => { const d = ITEMS[n]; return !!d && d.type === 'mat' && (d.price ?? 0) > 0; }).sort();
    if (!items.length) return undefined;
    const item = pick(items, seed), need = between(BOARD_DELIVER_NEED, seed >>> 7);
    const from = scoped.find((e) => e.drop === item);
    const stones = mid ? Math.max(1, Math.round((ITEMS[item]!.price ?? 0) * need * BOARD_REWARD_MID.deliverMul / BOARD_REWARD_MID.perMid))
      : Math.round((ITEMS[item]!.price ?? 0) * need * BOARD_REWARD.deliverMul);
    return { proof: [board.id, slot, epoch, kind, item, need, by.id].join(':'),
      commission: { kind: 'deliver', key: item, name: item, need, got: 0, stones, ...(mid ? { unit: 'mid' as const } : {}), ...publisher, where: from ? whereOf(from) : '', by: by.label } };
  }
  const elite = kind === 'hunt_elite';
  /* 精英只挑阶不高于玩家的（窗口上沿 +1 的精英多半打不过，推演里这类告示凑不够，见 board.json） */
  let pool = enemiesForPlayer(p, elite ? { tier: 'elite', above: 0 } : { tier: 'normal' }).filter((e) => inBoardZones(board, e));
  if (!pool.length && elite) pool = enemiesForPlayer(p, { tier: 'normal' }).filter((e) => inBoardZones(board, e));
  if (!pool.length) return undefined;
  const foe = pick(pool, seed);
  const isElite = foe.tier === 'elite';
  const need = isElite ? 1 : between(BOARD_HUNT_NEED, seed >>> 7);
  return { proof: [board.id, slot, epoch, kind, foe.key, need, by.id].join(':'),
    commission: { kind: 'hunt', key: foe.key, name: foe.name, need, got: 0, stones: huntReward(rank, need, isElite, mid), ...(mid ? { unit: 'mid' as const } : {}), ...publisher, where: whereOf(foe), by: by.label } };
}

/* ---------------- 动作 ---------------- */

const say = (s: GameState, events: GameEvent[], text: string, good = false): void => {
  events.push({ t: good ? 'good' : 'sys', text, loc: s.player.loc, actor: s.player.id, audience: 'self', memo: good });
};

/** 站位 / 状态把关；空串 = 可以办 */
export function boardRefusal(s: GameState, boardId: string): string {
  const p = s.player, board = COMMISSION_BOARDS.find((b) => b.id === boardId);
  if (!board) return '没有这块告示栏。';
  if (p.loc !== board.locationId) return '得走到告示栏跟前才能办。';
  if (p.flags.battle || p.flags.journey || p.flags.secretRealm?.run) return '手头的事还没办完，先结束再来。';
  return '';
}

const slotOf = (board: BoardDef, raw: string | undefined): number | undefined => {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 && n < board.slots.length && String(n) === raw ? n : undefined;
};

export function acceptBoard(s: GameState, events: GameEvent[], boardId: string, slotText: string | undefined, proof: string | undefined): void {
  const refusal = boardRefusal(s, boardId);
  if (refusal) { say(s, events, refusal); return; }
  const p = s.player, board = COMMISSION_BOARDS.find((b) => b.id === boardId)!;
  const slot = slotOf(board, slotText);
  if (slot === undefined) { say(s, events, '那一格没有告示。'); return; }
  const rec = boardRecordOf(p, board);
  if (rec.slots[slot]!.active) { say(s, events, '这一张已经揭下了，先办完或放弃。'); return; }
  const offer = offerFor(s.world, p, board, slot, rec);
  if (!offer || offer.proof !== proof) { say(s, events, '告示已经换过了，请重新看一眼。'); return; }
  rec.slots[slot] = { epoch: rec.slots[slot]!.epoch, active: offer.commission };
  writeRecord(p, board, rec);
  const c = offer.commission;
  say(s, events, c.kind === 'hunt'
    ? `你揭下告示：讨伐${c.name}×${c.need}（出没：${c.where}）。办成后回此处领赏。`
    : `你揭下告示：交付${c.name}×${c.need}。备齐后回此处交付。`, true);
}

export function submitBoard(s: GameState, events: GameEvent[], boardId: string, slotText: string | undefined): void {
  const refusal = boardRefusal(s, boardId);
  if (refusal) { say(s, events, refusal); return; }
  const p = s.player, board = COMMISSION_BOARDS.find((b) => b.id === boardId)!;
  const slot = slotOf(board, slotText);
  if (slot === undefined) { say(s, events, '那一格没有告示。'); return; }
  const rec = boardRecordOf(p, board), c = rec.slots[slot]!.active;
  if (!c) { say(s, events, '你没有揭下这一张。'); return; }
  if (c.kind === 'hunt' && c.got < c.need) { say(s, events, `还差${c.name}×${c.need - c.got}，办成再来。`); return; }
  if (c.kind === 'deliver' && itemCount(p, c.key) < c.need) { say(s, events, `还差${c.key}×${c.need - itemCount(p, c.key)}。`); return; }
  const wallet = c.unit === 'mid' ? { mid: c.stones } : { low: c.stones };
  if (!canChangeStones(p, wallet)) { say(s, events, '酬谢无法结算，未收材料。'); return; }
  if (c.kind === 'deliver' && !removeItem(p, c.key, c.need)) { say(s, events, '材料数量变了，未结算。'); return; }
  changeStones(p, wallet);
  rec.slots[slot] = { epoch: rec.slots[slot]!.epoch + 1 };
  rec.done += 1;
  writeRecord(p, board, rec);
  say(s, events, `告示办成：${c.kind === 'hunt' ? '讨伐' + c.name + '×' + c.need : '交付' + c.name + '×' + c.need}。得${c.stones}${c.unit === 'mid' ? '中品' : '下品'}灵石。告示栏上换了新的。`, true);
  if (RED_EDGE_FIX_ENABLED && c.publisherId && npcDefOf(s.world,c.publisherId)) {
    const receipt = events[events.length-1]!;
    receipt.npcId=c.publisherId; receipt.outcome='quest_settled';
    receipt.questWeight=c.kind === 'hunt' ? 'major' : 'minor';
  }
  if (c.kind === 'deliver') recoverIncidentAftermath(s.world,board.id,p.loc,events);
}

export function abandonBoard(s: GameState, events: GameEvent[], boardId: string, slotText: string | undefined): void {
  const refusal = boardRefusal(s, boardId);
  if (refusal) { say(s, events, refusal); return; }
  const p = s.player, board = COMMISSION_BOARDS.find((b) => b.id === boardId)!;
  const slot = slotOf(board, slotText);
  if (slot === undefined) { say(s, events, '那一格没有告示。'); return; }
  const rec = boardRecordOf(p, board);
  if (!rec.slots[slot]!.active) { say(s, events, '你没有揭下这一张。'); return; }
  rec.slots[slot] = { epoch: rec.slots[slot]!.epoch + 1 };
  writeRecord(p, board, rec);
  say(s, events, '你把那张告示放回了木牌上，换了一张新的。');
}

/**
 * 动作之后记讨伐进度：数批内击杀事件（判据与 `quest-judges.killEnemyKey` 相同：事件带怪 key 且发起者是本人）。
 * 只改在办的讨伐、只增不减、封顶 need；够了提示一句回去领赏。纯读事件，不碰别的状态。
 */
export function recordBoardKills(state: GameState, events: GameEvent[]): void {
  const p = state.player;
  if (!p.flags.board) return;
  const kills = new Map<string, number>();
  for (const e of events) if (e.beastKey && e.actor === p.id) kills.set(e.beastKey, (kills.get(e.beastKey) ?? 0) + 1);
  if (!kills.size) return;
  const notes: string[] = [];
  for (const board of COMMISSION_BOARDS) {
    const rec = boardRecordOf(p, board);
    let changed = false;
    rec.slots.forEach((slot) => {
      const c = slot.active;
      const n = c && c.kind === 'hunt' ? kills.get(c.key) : undefined;
      if (!c || !n || c.got >= c.need) return;
      c.got = Math.min(c.need, c.got + n); changed = true;
      notes.push(c.got >= c.need ? `【${board.title}】讨伐${c.name}已办成，回告示栏领赏。` : `【${board.title}】讨伐${c.name} ${c.got}/${c.need}。`);
    });
    if (changed) writeRecord(p, board, rec);
  }
  for (const text of notes) events.push({ t: 'good', text, loc: p.loc, actor: p.id, audience: 'self', memo: true });
}

/* ---------------- 投影 ---------------- */

const act = (type: BoardActionBody['type'], board: BoardDef, slot: number, text?: string): BoardActionBody =>
  ({ type, id: board.id, name: String(slot), ...(text ? { text } : {}) });

export function boardViewOf(state: GameState): CommissionBoardView | null {
  const p = state.player, board = boardAt(p.loc);
  if (!board) return null;
  const rec = boardRecordOf(p, board), refusal = boardRefusal(state, board.id);
  const slots: BoardSlotView[] = board.slots.map((_, i): BoardSlotView => {
    const active = rec.slots[i]!.active;
    if (active) {
      const ready = active.kind === 'hunt' ? active.got >= active.need : itemCount(p, active.key) >= active.need;
      const lines = active.kind === 'hunt'
        ? [`讨伐${active.name}×${active.need}（已 ${active.got}/${active.need}）`, `出没：${active.where}`, ...(active.by ? [`发布：${active.by}`] : [])]
        : [`交付${active.name}×${active.need}（现有 ${itemCount(p, active.key)}）`, ...(active.where ? [`多见于：${active.where}一带的野物`] : []), ...(active.by ? [`发布：${active.by}`] : [])];
      return { slot: i, status: ready ? 'ready' : 'active', title: ready ? '可以领赏' : '在办', lines, reward: `酬谢 ${active.stones} ${active.unit === 'mid' ? '中品' : '下品'}灵石`,
        actions: [
          { label: ready ? '领赏' : '尚未办成', ...(ready && !refusal ? {} : { disabled: refusal || (active.kind === 'hunt' ? '击杀数还不够' : '材料还不够') }), action: act('board_submit', board, i) },
          { label: '放弃', ...(refusal ? { disabled: refusal } : {}), action: act('board_abandon', board, i) }
        ] };
    }
    const offer = offerFor(state.world, p, board, i, rec);
    if (!offer) return { slot: i, status: 'open', title: '暂无', lines: ['眼下没有你够得着的差事，修为涨了再来看。'], reward: '', actions: [] };
    const c = offer.commission;
    return { slot: i, status: 'open', title: c.kind === 'hunt' ? '讨伐告示' : '交付告示',
      lines: [...(c.kind === 'hunt' ? [`讨伐${c.name}×${c.need}`, `出没：${c.where}`] : [`交付${c.name}×${c.need}（现有 ${itemCount(p, c.key)}）`, ...(c.where ? [`多见于：${c.where}一带的野物`] : [])]), `发布：${c.by}`],
      reward: `酬谢 ${c.stones} ${c.unit === 'mid' ? '中品' : '下品'}灵石`,
      actions: [{ label: '揭下', ...(refusal ? { disabled: refusal } : {}), action: act('board_accept', board, i, offer.proof) }] };
  });
  return { id: board.id, title: board.title, intro: board.intro, note: '告示按你的修为与眼下各处的野物现拟，办成立刻换新，不限次数。', slots };
}
