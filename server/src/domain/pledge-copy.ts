import {
  PLEDGE_FACT_LINES, PLEDGE_REASON_LINES, PLEDGE_REUNION_LINES,
  type PledgeCopyReasonCode,
} from './data/pledge-lines.ts';

export type PledgeCopyStage =
  | 'none' | 'offered' | 'en_route' | 'arrived_witnessed'
  | 'not_witnessed' | 'aborted' | 'failed' | 'expired';
type CommittedStage = Exclude<PledgeCopyStage, 'none' | 'offered'>;

export interface PledgeCopyIdentity {
  playerId: string;
  sourceNpcId: string;
  recipientNpcId: string;
  destinationId: string;
}

/**
 * Server adapter only: construct AFTER the original transaction has committed,
 * from the current persisted quest/result, never from a pending offer or AI text.
 * This module checks binding/consistency; it does not itself authenticate storage.
 */
export interface PledgeCommittedCopyProof extends PledgeCopyIdentity {
  questId: string;
  committed: true;
  journeyStarted: true;
  stage: CommittedStage;
  arrivalEventId?: number;
  destinationReached?: boolean;
}

/**
 * Server adapter only: use the current speaker's knowledgeVisibleTo result.
 * The observation must have captured this NPC as an actual on-site witness.
 * A recipient ID or another NPC's knowledge is never sufficient.
 */
export interface PledgeWitnessCopyProof extends PledgeCopyIdentity {
  eventId: number;
  sourceEventId: number;
  observerNpcId: string;
  witnessedOnSite: true;
  knowledgeVisible: true;
  visibleToPlayerId: string;
}

export interface PledgeCopyFacts extends PledgeCopyIdentity {
  stage: PledgeCopyStage;
  speakerNpcId: string;
  viewerPlayerId: string;
  /** Configuration-owned display names, not the player's original utterance. */
  names: { source: string; recipient: string; destination: string };
  reasonCode?: PledgeCopyReasonCode;
  committed?: PledgeCommittedCopyProof;
  witness?: PledgeWitnessCopyProof;
  mode?: 'current' | 'reunion';
  /** Stable caller-selected variation. No clock, mutable RNG, or IO. */
  variant?: number;
}

export interface PledgeCopyResult {
  text: string;
  stage: PledgeCopyStage;
  basis: 'unconfirmed' | 'committed_quest' | 'visible_observation' | 'unknown';
}

const BINDING_KEYS = ['playerId', 'sourceNpcId', 'recipientNpcId', 'destinationId'] as const;

function nonempty(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function validIdentity(identity: PledgeCopyIdentity): boolean {
  return BINDING_KEYS.every(key => nonempty(identity[key]))
    && identity.sourceNpcId !== identity.recipientNpcId;
}

function bound(facts: PledgeCopyIdentity, proof: PledgeCopyIdentity): boolean {
  return validIdentity(facts) && BINDING_KEYS.every(key => facts[key] === proof[key]);
}

function positiveId(id: unknown): id is number {
  return typeof id === 'number' && Number.isSafeInteger(id) && id > 0;
}

function displayName(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() && value.length <= 48
    && !/[\r\n{}\u0000-\u001f]/u.test(value) ? value : fallback;
}

function line(facts: PledgeCopyFacts, lines: readonly string[]): string {
  const variant = Number.isSafeInteger(facts.variant) ? facts.variant! : 0;
  const index = ((variant % lines.length) + lines.length) % lines.length;
  const names = {
    source: displayName(facts.names?.source, '那位同行者'),
    recipient: displayName(facts.names?.recipient, '要见的人'),
    destination: displayName(facts.names?.destination, '目的地'),
  };
  return lines[index]!.replace(/\{(source|recipient|destination)\}/gu, (_, key: keyof typeof names) => names[key]);
}

function unknown(facts: PledgeCopyFacts): PledgeCopyResult {
  return { text: line(facts, PLEDGE_FACT_LINES.none), stage: 'none', basis: 'unknown' };
}

function hasWitness(facts: PledgeCopyFacts): boolean {
  const proof = facts.witness;
  return Boolean(proof && bound(facts, proof)
    && positiveId(proof.eventId) && proof.eventId === proof.sourceEventId
    && proof.observerNpcId === facts.speakerNpcId
    && proof.witnessedOnSite === true && proof.knowledgeVisible === true
    && proof.visibleToPlayerId === facts.viewerPlayerId
    && facts.viewerPlayerId === facts.playerId);
}

function hasCommit(facts: PledgeCopyFacts): boolean {
  const proof = facts.committed;
  return Boolean(proof && bound(facts, proof) && nonempty(proof.questId)
    && proof.committed === true && proof.journeyStarted === true
    && proof.stage === facts.stage
    && facts.speakerNpcId === facts.sourceNpcId
    && facts.viewerPlayerId === facts.playerId);
}

/**
 * Facts are read-only. A companion may recall their own committed result;
 * a third party never reads that proof and needs their own visible observation.
 * The result is presentation text, not an authoritative event payload.
 */
export function pledgeCopy(facts: PledgeCopyFacts): PledgeCopyResult {
  if (!validIdentity(facts) || !nonempty(facts.speakerNpcId)
    || facts.viewerPlayerId !== facts.playerId) return unknown(facts);
  if (!['none', 'offered', 'en_route', 'arrived_witnessed', 'not_witnessed', 'aborted', 'failed', 'expired'].includes(facts.stage)) {
    return unknown(facts);
  }

  if (facts.speakerNpcId !== facts.sourceNpcId) {
    if (facts.stage === 'arrived_witnessed' && hasWitness(facts)) {
      return {
        text: line(facts, PLEDGE_FACT_LINES.arrived_witness),
        stage: 'arrived_witnessed', basis: 'visible_observation',
      };
    }
    return unknown(facts);
  }

  if (facts.stage === 'none' || facts.stage === 'offered') {
    // A committed result and a pending candidate cannot describe the same turn.
    if (facts.committed) return unknown(facts);
    const reason = facts.reasonCode;
    if (facts.stage === 'offered' && reason === 'willing') {
      return { text: line(facts, PLEDGE_REASON_LINES.willing), stage: 'offered', basis: 'unconfirmed' };
    }
    if (facts.stage === 'none' && reason && reason !== 'willing' && Object.hasOwn(PLEDGE_REASON_LINES, reason)) {
      return { text: line(facts, PLEDGE_REASON_LINES[reason]), stage: 'none', basis: 'unconfirmed' };
    }
    return unknown(facts);
  }

  if (!hasCommit(facts)) return unknown(facts);
  const proof = facts.committed!;
  if (facts.stage === 'arrived_witnessed'
    && (!positiveId(proof.arrivalEventId) || proof.destinationReached !== true)) return unknown(facts);
  if (facts.stage === 'not_witnessed' && proof.destinationReached !== true) return unknown(facts);

  if (facts.mode === 'reunion' && facts.stage !== 'en_route') {
    return {
      text: line(facts, PLEDGE_REUNION_LINES[facts.stage]),
      stage: facts.stage, basis: 'committed_quest',
    };
  }
  const pool = facts.stage === 'arrived_witnessed'
    ? PLEDGE_FACT_LINES.arrived_companion : PLEDGE_FACT_LINES[facts.stage];
  return { text: line(facts, pool), stage: facts.stage, basis: 'committed_quest' };
}

/**
 * A narrow third-person fact sentence for an already ID-backed arrival.
 * This is NOT an event creator: the integration owner must emit and persist
 * the original scene event before constructing the witness proof.
 */
export function pledgeArrivalFact(facts: PledgeCopyFacts): string | null {
  if (facts.stage !== 'arrived_witnessed' || facts.speakerNpcId !== facts.recipientNpcId
    || !hasWitness(facts)) return null;
  return line(facts, PLEDGE_FACT_LINES.arrival_fact);
}

// P0 scope always uses rule copy. These extra checks protect explicitly ordinary
// replies/fallbacks from recognizable accidental promises outside that scope.
const PLEDGE_CLAIM = /同行|陪.{0,12}(?:去|走|到|见)|结伴|一道.{0,12}(?:去|走|到|来|见)|一起.{0,12}(?:去|走|到|来|见)|(?:随|跟)[^。！？!?；;]{0,10}(?:去|走|到|来|见)|约定|约好|答应|承诺|保证|说定|定下|动身|启程|出发|抵达|到场|亲眼|目睹|见证|见面|碰面|会面|谈妥|谈成|谈拢|说清楚了|说开了|商量好了|达成.{0,6}(?:一致|协议)|(?:已经|早就|刚才|刚刚|曾经|上回|那回).{0,12}(?:到|去|来|见|同意|和解|解决)|(?:我|咱|你我).{0,10}(?:这就|现在就|立刻|马上).{0,10}(?:去|走|赶|来|到)|往.{0,12}赶|包在我身上|交给我|一言为定|就这么定|不见不散|已.{0,6}(?:去了|到了|来了|见过|同意|解决)|握手言和|冰释前嫌|既往不咎|成交|和好了/isu;

/** A punctuality worry alone asserts no companion promise. Mask only this
 * phrase, never the remaining sentence (which may still contain a real claim). */
export function withoutPunctualityWorry(text: string): string {
  return text.replace(/(?:怕|担心|忧心|顾虑)(?:会)?(?:误了|耽误了|错过)约定/gu, '担心失时')
    .replace(/出发前(?=(?:我)?(?:总要|总会|会|要|先|反复|再|仔细|认真|都会|都要){0,3}(?:查看|检查|看看|收拾|清点)(?:行囊|包袱|书信|行李))/gu, '临行准备时');
}

function suspicious(text: string, facts: PledgeCopyFacts): boolean {
  const normalized = text.normalize('NFKC').replace(/[\s\u200b-\u200f\u202a-\u202e\u2060\ufeff]/gu, '');
  const names = [facts.names?.source, facts.names?.recipient, facts.names?.destination]
    .filter(nonempty).map(name => name.normalize('NFKC').replace(/\s/gu, ''));
  const screened = names.reduce((value, name) => value.replaceAll(name, '某人'), normalized);
  if (PLEDGE_CLAIM.test(withoutPunctualityWorry(screened))) return true;
  const namesParticipant = names.some(name => normalized.includes(name));
  return namesParticipant && /同意|点头|首肯|应允|去了|到了|来了|赶来|认下|谈过|答允/u.test(normalized);
}

export interface PledgeReplyGuardInput {
  facts: PledgeCopyFacts;
  reply?: string | null;
  fallback?: string | null;
  /**
   * Default is fail-closed P0 scope. Only server routing may select ordinary,
   * after excluding the current P0 proposal, progress, result and follow-up.
   * The ordinary lexical screen is supplemental, not a semantic truth checker.
   */
  topic?: 'pledge' | 'ordinary';
}

export interface PledgeReplyGuardResult extends PledgeCopyResult {
  disposition: 'kept' | 'replaced';
  reason: 'rule_fact' | 'unsupported_claim' | 'safe_ordinary' | 'empty_reply';
}

/**
 * No AI sentence is trusted as a P0 fact, even if it sounds plausible.
 * In P0 scope all model/fallback text is replaced; no semantic regex is relied
 * on to decide whether an oblique P0 assertion is true.
 * Call again with fresh facts after an async reply; never reuse a stale view.
 */
export function guardPledgeReply(input: PledgeReplyGuardInput): PledgeReplyGuardResult {
  const safe = pledgeCopy(input.facts);
  if (input.topic !== 'ordinary') {
    return { ...safe, disposition: 'replaced', reason: 'rule_fact' };
  }
  const candidate = nonempty(input.reply) ? input.reply : input.fallback;
  if (!nonempty(candidate)) return { ...safe, disposition: 'replaced', reason: 'empty_reply' };
  if (suspicious(candidate, input.facts)) {
    return { ...safe, disposition: 'replaced', reason: 'unsupported_claim' };
  }
  return {
    text: candidate, stage: safe.stage, basis: safe.basis,
    disposition: 'kept', reason: 'safe_ordinary',
  };
}
