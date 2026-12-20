/**
 * C2-13: contribution accounting, called only by server rules inside Action Gateway.
 * This module grants no task eligibility and exposes no Action/HTTP/AI entrypoint.
 * Future callers must first validate their actual task, reward table or exchange.
 */
import type { GameEvent, Player } from './types.ts';
import { accountOf, writableAccount, selectedSectId } from './sect-account.ts';
import { sectConfig } from './data/sects.ts';

const GRANT_LABELS = Object.freeze({
  sect_task: '宗门任务', duty_bonus: '勤务奖励', sect_construction: '宗门建设',
  material_delivery: '材料上交', realm_delivery: '秘境上交', event_reward: '规则事件奖励'
});
const SPEND_LABELS = Object.freeze({ sect_exchange: '贡献兑换', wish_choice: '愿望选择' });
export type ContributionGrantSource = keyof typeof GRANT_LABELS;
export type ContributionSpendSource = keyof typeof SPEND_LABELS;
export interface ContributionBalances { readonly available: number; readonly total: number }
export type ContributionRejection = 'invalid_context' | 'invalid_source' | 'invalid_amount' |
  'invalid_operation' | 'invalid_balance' | 'duplicate_operation' | 'insufficient_balance' | 'overflow';
export type ContributionResult =
  | { readonly ok: true; readonly before: ContributionBalances; readonly after: ContributionBalances }
  | { readonly ok: false; readonly reason: ContributionRejection };

declare const CONTRIBUTION_ACTION: unique symbol;
/** Opaque server capability. A JSON/AI lookalike cannot be used to modify balances. */
export interface ContributionAction { readonly [CONTRIBUTION_ACTION]: true }
interface ActionLedger { player: Player; events: GameEvent[]; applied: Set<string>; sectId: string }
const ACTIONS = new WeakMap<object, ActionLedger>();
// Recreating a context for the same action's event batch must not bypass duplicate checks.
const BATCHES = new WeakMap<GameEvent[], Map<Player, ActionLedger>>();

/** Binding only: creates no chapter state, rank, rewards or ledger event. */
export function beginContributionAction(player: Player, events: GameEvent[]): ContributionAction {
  let byPlayer = BATCHES.get(events);
  if (!byPlayer) { byPlayer = new Map(); BATCHES.set(events, byPlayer); }
  let ledger = byPlayer.get(player);
  if (!ledger) { ledger = { player, events, applied: new Set(), sectId: selectedSectId(player) }; byPlayer.set(player, ledger); }
  const context = Object.freeze({}) as ContributionAction;
  ACTIONS.set(context, ledger);
  return context;
}

/** Old saves read as zero; corrupt pairs fail closed and are never silently repaired. */
export function contributionBalances(player: Player): ContributionBalances | undefined {
  const chapter = player.flags.chapter2;
  if (chapter !== undefined && !plainRecord(chapter)) return undefined;
  if (!sectConfig(selectedSectId(player))) return undefined;
  const sect = accountOf(player).sect;
  if (sect !== undefined && !plainRecord(sect)) return undefined;
  const available = sect?.contribAvail === undefined ? 0 : sect.contribAvail;
  const total = sect?.contribTotal === undefined ? 0 : sect.contribTotal;
  if (!validCounter(available) || !validCounter(total) || available > total) return undefined;
  return { available, total };
}

export function grant(context: ContributionAction, source: ContributionGrantSource,
  amount: number, operationKey: string): ContributionResult {
  return apply(context, 'grant', source, amount, operationKey);
}
export function spend(context: ContributionAction, source: ContributionSpendSource,
  amount: number, operationKey: string): ContributionResult {
  return apply(context, 'spend', source, amount, operationKey);
}

function validCounter(n: unknown): n is number {
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
}
function plainRecord(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}
function reject(reason: ContributionRejection): ContributionResult { return { ok: false, reason }; }

function apply(context: ContributionAction, kind: 'grant' | 'spend', source: string,
  amount: number, operationKey: string): ContributionResult {
  const ledger = context && typeof context === 'object' ? ACTIONS.get(context) : undefined;
  if (!ledger || !Array.isArray(ledger.events) || !Object.isExtensible(ledger.events) ||
    !Object.getOwnPropertyDescriptor(ledger.events, 'length')?.writable) return reject('invalid_context');
  if (ledger.sectId !== selectedSectId(ledger.player)) return reject('invalid_context');
  const labels = kind === 'grant' ? GRANT_LABELS : SPEND_LABELS;
  if (typeof source !== 'string' || !Object.hasOwn(labels, source)) return reject('invalid_source');
  if (!validCounter(amount) || amount === 0) return reject('invalid_amount');
  if (typeof operationKey !== 'string' || !/^[a-zA-Z0-9:_-]{1,128}$/.test(operationKey)) return reject('invalid_operation');
  if (ledger.applied.has(operationKey)) return reject('duplicate_operation');
  const before = contributionBalances(ledger.player);
  if (!before) return reject('invalid_balance');
  if (kind === 'spend' && before.available < amount) return reject('insufficient_balance');
  if (kind === 'grant' && (before.available > Number.MAX_SAFE_INTEGER - amount ||
    before.total > Number.MAX_SAFE_INTEGER - amount)) return reject('overflow');
  const after = { available: before.available + (kind === 'grant' ? amount : -amount),
    total: before.total + (kind === 'grant' ? amount : 0) };
  const label = (labels as Readonly<Record<string, string>>)[source]!;
  const event: GameEvent = { t: 'sys', audience: 'self', actor: ledger.player.id, memo: true,
    text: `宗门贡献（${label}）：${kind === 'grant' ? '增加' : '支出'} ${amount}。可用 ${before.available} → ${after.available}，累计 ${before.total} → ${after.total}。` };
  // Mutation and its rule-written fact belong to the caller's same Action transaction.
  const sect = writableAccount(ledger.player).sect ??= {};
  sect.contribAvail = after.available; sect.contribTotal = after.total;
  ledger.events.push(event);
  ledger.applied.add(operationKey);
  return { ok: true, before, after };
}
