import { COMPANION_PROFILE, INTENT_POLICY } from './catalog.ts';
import { chineseClauses } from './clauses.ts';
import { normalizeChinese } from './recognize.ts';

/** Server-owned, already visible scene candidates. Text never supplies an ID. */
export interface CompanionCandidate {
  actorNpcId: string;
  actorAliases: readonly string[];
  recipientNpcId: string;
  recipientAliases: readonly string[];
  destinationId: string;
  destinationAliases: readonly string[];
}
export interface CompanionContext {
  playerId: string;
  npcId: string;
  loc: string;
  policyVersion: string;
  revision: string;
  createdAtMs: number;
  createdTick: number;
  actorNpcId: string;
  recipientNpcId: string;
  destinationId: string;
}
export interface CompanionScope {
  profile?: 'companion';
  enabled?: boolean;
  authorized?: boolean;
  playerId: string;
  npcId: string;
  loc: string;
  policyVersion: string;
  revision: string;
  nowMs: number;
  worldTick: number;
  candidates: readonly CompanionCandidate[];
  context?: CompanionContext;
}
export type CompanionRecognition =
  | { kind: 'proposal'; intent: 'accompany'; actorNpcId: string; recipientNpcId: string;
      destinationId: string; confidenceBand: 'explicit' }
  | { kind: 'clarify'; reason: 'missing_destination' | 'ambiguous_target' | 'compound_request' }
  | { kind: 'decline'; reason: 'negated' | 'non_action' | 'out_of_scope' }
  | { kind: 'none' };

const id = (value: unknown): value is string => typeof value === 'string' && /^[a-zA-Z0-9_:-]{1,128}$/.test(value);
const label = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= 128;
const aliasesValid = (values: readonly string[]) => Array.isArray(values) && values.length > 0 && values.length <= 16
  && values.every(v => label(v) && !/[,，;；。!?？！"'“”‘’<>[\]{}\\]/.test(v));
const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const names = (values: readonly string[]) => '(?:' + [...new Set(values.map(normalizeChinese))]
  .sort((a, b) => b.length - a.length).map(escape).join('|') + ')';
const sameCandidate = (a: Pick<CompanionCandidate, 'actorNpcId' | 'recipientNpcId' | 'destinationId'>,
  b: Pick<CompanionCandidate, 'actorNpcId' | 'recipientNpcId' | 'destinationId'>) =>
  a.actorNpcId === b.actorNpcId && a.recipientNpcId === b.recipientNpcId && a.destinationId === b.destinationId;

function candidatesFor(scope?: CompanionScope): readonly CompanionCandidate[] {
  if (!scope || scope.profile !== COMPANION_PROFILE.id || scope.enabled !== true || scope.authorized !== true
    || !id(scope.playerId) || !id(scope.npcId) || !id(scope.loc) || !label(scope.policyVersion) || !label(scope.revision)
    || !Number.isFinite(scope.nowMs) || scope.nowMs < 0 || !Number.isSafeInteger(scope.worldTick) || scope.worldTick < 0
    || !Array.isArray(scope.candidates) || scope.candidates.length > 16) return [];
  // Invalid configuration fails closed; filtering it could turn ambiguity into a false unique match.
  if (scope.candidates.some(c => !c || !id(c.actorNpcId) || !id(c.recipientNpcId) || !id(c.destinationId)
    || c.actorNpcId !== scope.npcId || c.actorNpcId === c.recipientNpcId
    || !aliasesValid(c.actorAliases) || !aliasesValid(c.recipientAliases) || !aliasesValid(c.destinationAliases))) return [];
  return scope.candidates.filter((c, i, all) => all.findIndex(other => sameCandidate(c, other)) === i);
}

function contextCandidate(scope: CompanionScope, candidates: readonly CompanionCandidate[]): CompanionCandidate | undefined {
  const c = scope.context;
  if (!c || c.playerId !== scope.playerId || c.npcId !== scope.npcId || c.loc !== scope.loc
    || c.policyVersion !== scope.policyVersion || c.revision !== scope.revision
    || !Number.isFinite(c.createdAtMs) || c.createdAtMs < 0 || !Number.isSafeInteger(c.createdTick) || c.createdTick < 0
    || scope.nowMs < c.createdAtMs || scope.nowMs - c.createdAtMs > INTENT_POLICY.contextMs
    || scope.worldTick < c.createdTick || scope.worldTick - c.createdTick > INTENT_POLICY.contextTicks) return;
  const matches = candidates.filter(candidate => sameCandidate(candidate, c));
  return matches.length === 1 ? matches[0] : undefined;
}

/** Only direct invitations qualify. Statements about a third party never get implicit player slots. */
function invitationTail(clause: string, actors: readonly string[]): string | undefined {
  const actor = names(actors);
  const t = clause.replace(new RegExp('^' + actor + '(?:啊|呀)?'), '你')
    .replace(/^(?:请|麻烦|劳驾|不如|要不(?!要)|那么|那)/, '');
  const prefix = /^(?:(?:我|在下)?(?:愿意|愿|想|打算|可以|来)?陪(?:你|您)(?:一起|一道|一同)?|(?:你|您)?(?:愿意|愿不愿意|要不要|能不能|可不可以|能否|可否|可愿|可以|愿|能)?(?:陪|跟|随)我(?:一起|一道|一同)?|(?:我们|咱们|你我|你和我|我和你)?(?:现在|就|不如|要不要)?(?:一起|一道|一同|结伴)(?:同行)?|(?:我们|咱们|你我)(?:现在|就)?同行)/;
  const match = t.match(prefix);
  return match ? t.slice(match[0].length).replace(/(?:好吗|行吗|可好|可以吗|吧|吗|么|呀|啊)$/, '') : undefined;
}

function explicitDestination(tail: string, candidate: CompanionCandidate): boolean {
  const recipient = names(candidate.recipientAliases), destination = names(candidate.destinationAliases);
  const suffix = '(?:一趟|一面|见个面|见一面|聊聊|说说|说说话)?';
  return new RegExp('^(?:去|前去|过去)?(?:找|见|拜访)' + recipient + suffix + '$').test(tail)
    || new RegExp('^(?:去|到|前往|走一趟)' + destination
      + '(?:(?:去|再)?(?:找|见|拜访)' + recipient + ')?' + suffix + '$').test(tail);
}
const deicticDestination = (tail: string) =>
  /^(?:(?:过去|去|走|出发|走一趟)(?:说说|聊聊|见个面)?|(?:去|过去)?(?:找|见)(?:他|她)|(?:去|到)(?:那里|那儿|那边)(?:(?:找|见)(?:他|她))?)$/.test(tail);

function proposal(candidate: CompanionCandidate): CompanionRecognition {
  return { kind: 'proposal', intent: COMPANION_PROFILE.intent, actorNpcId: candidate.actorNpcId,
    recipientNpcId: candidate.recipientNpcId, destinationId: candidate.destinationId, confidenceBand: 'explicit' };
}

/**
 * P0 explicit companion profile. Pure recognition, not willingness, an Offer, or an Action.
 * It has no semantic/LLM fallback and is not wired into any live NPC profile.
 */
export function recognizeCompanion(text: string, scope?: CompanionScope): CompanionRecognition {
  const candidates = candidatesFor(scope);
  if (!candidates.length || !scope || !text.trim()) return { kind: 'none' };
  if (Array.from(text).length > INTENT_POLICY.maxChars) return { kind: 'clarify', reason: 'compound_request' };
  const t = normalizeChinese(text);
  const companionMention = /陪|同行|一道|一起|一同|结伴|跟我|随我|跟你|随你/.test(t);
  if (!companionMention) {
    return /捎话|传话|传信|借.{0,8}灵石|帮我/.test(t) ? { kind: 'decline', reason: 'out_of_scope' } : { kind: 'none' };
  }
  // These are exclusions, not intent classifiers for violence, transactions, relay, or help.
  if (/杀|害死|打死|揍|报复|抢|偷|绑架|下毒|威胁|勒索|灵石|银两|报酬|交易|借钱|买|卖|捎话|传话|传信|带话|递信|送信|帮我|替我/.test(t))
    return { kind: 'decline', reason: 'out_of_scope' };
  const polarity = t.replace(/能不能|可不可以|愿不愿意|要不要/g, '');
  if (/不是不|并非不/.test(polarity)) return { kind: 'clarify', reason: 'compound_request' };
  if (/不想|不愿|不打算|不准备|不要|不用|别|取消|不陪|不去|不跟|不一起|不再|不会|拒绝|算了|没想|没打算/.test(polarity))
    return { kind: 'decline', reason: 'negated' };
  if (/昨天|昨日|前天|上回|上次|曾经|已经|去了|去过|当时|听说|听闻|据说|有人|他说|她说|他们|她们|说过|说了|建议|转述|["“”‘’]|是不是|是否|难道|岂|怎么可能|凭什么|才怪|呵呵|做梦/.test(t)
    || /(?:如果|假如|假设|要是|倘若|除非|若是)|等.{0,30}再|以后|改天|明天|有空|到时候|之后|之前|再说|的话|才能|才陪/.test(t)
    || /在哪|哪里|哪儿|怎么去|如何去|为什么|多久|多远|需要什么|条件|一个人|自己去|独自/.test(t))
    return { kind: 'decline', reason: 'non_action' };

  const actors = candidates.flatMap(c => [...c.actorAliases]);
  const clauses = chineseClauses(t).map(c => c.trim()).filter(Boolean);
  const invitations = clauses.map(c => ({ clause: c, tail: invitationTail(c, actors) }))
    .filter((c): c is { clause: string; tail: string } => c.tail !== undefined);
  if (!invitations.length) return { kind: 'decline', reason: 'non_action' };
  if (invitations.length > 1) return { kind: 'clarify', reason: 'compound_request' };
  const invite = invitations[0]!;
  // Allow a vocative and the specification's non-executable conversational purpose only.
  const safeAside = /^(?:把)?(?:那件事|这件事|旧事)(?:说清楚|说说清楚|聊清楚)$|^(?:说说话|聊聊|说说|见个面)$/;
  for (const clause of clauses) {
    if (clause === invite.clause || actors.some(a => normalizeChinese(a) === clause) || safeAside.test(clause)) continue;
    return { kind: 'clarify', reason: 'compound_request' };
  }
  const matches = candidates.filter(c => explicitDestination(invite.tail, c));
  if (matches.length === 1) return proposal(matches[0]!);
  if (matches.length > 1) return { kind: 'clarify', reason: 'ambiguous_target' };
  if (deicticDestination(invite.tail) || !invite.tail) {
    const contextual = contextCandidate(scope, candidates);
    return contextual ? proposal(contextual) : { kind: 'clarify', reason: 'missing_destination' };
  }
  return { kind: 'clarify', reason: 'ambiguous_target' };
}

/**
 * Caller replaces its short context with this result after EVERY utterance.
 * Refusal, an unrelated turn, and clarification clear it. This contains no raw text,
 * has no authority, and must never be used as an Offer or persisted promise.
 */
export function nextCompanionContext(result: CompanionRecognition, scope: CompanionScope): CompanionContext | undefined {
  if (result.kind !== 'proposal') return;
  const candidate = candidatesFor(scope).find(c => sameCandidate(c, result));
  if (!candidate) return;
  return { playerId: scope.playerId, npcId: scope.npcId, loc: scope.loc, policyVersion: scope.policyVersion,
    revision: scope.revision, createdAtMs: scope.nowMs, createdTick: scope.worldTick,
    actorNpcId: candidate.actorNpcId, recipientNpcId: candidate.recipientNpcId, destinationId: candidate.destinationId };
}
