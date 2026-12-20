/** Durable extensions to the original private quest log. No world writes or IO. */
import type { CompanionContext } from './npc-cn-intent/companion.ts';
import type { PlayerQuest } from './types.ts';
export type PledgeStage = 'en_route' | 'arrived_witnessed' | 'not_witnessed' | 'aborted' | 'failed' | 'expired';
export interface PledgeIdentity {
  playerId: string; sourceNpcId: string; recipientNpcId: string; destinationId: string;
}
export interface CompanionOffer extends PledgeIdentity {
  offerId: string; recipeId: string; recipeVersion: string; loc: string;
  createdAtMs: number; expiresAtMs: number;
}
export interface PledgeRecord extends PledgeIdentity {
  offerId: string; recipeId: string; recipeVersion: string;
  confirmedDay: number; stage: PledgeStage; arrivalEventId?: number;
}
export interface PledgeArrival {
  sourceNpcId: string; recipientNpcId: string; destinationId: string;
}
const id = (v: unknown): v is string => typeof v === 'string' && /^[a-zA-Z0-9_:-]{1,128}$/.test(v);
const uint = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const object = (v: unknown): Record<string, unknown> | undefined =>
  v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : undefined;
export function parsePledgeArrival(raw: unknown): PledgeArrival | undefined {
  const r = object(raw);
  if (!r || !id(r.sourceNpcId) || !id(r.recipientNpcId) || !id(r.destinationId) || r.sourceNpcId === r.recipientNpcId) return;
  return {sourceNpcId:r.sourceNpcId, recipientNpcId:r.recipientNpcId, destinationId:r.destinationId};
}
export function parseCompanionOffer(raw: unknown): CompanionOffer | undefined {
  const r = object(raw), identity = parsePledgeArrival(r);
  if (!r || !identity || !id(r.playerId) || !id(r.offerId) || !id(r.recipeId) || !id(r.recipeVersion)
    || !id(r.loc) || !uint(r.createdAtMs) || !uint(r.expiresAtMs) || r.expiresAtMs - r.createdAtMs !== 300_000) return;
  return {offerId:r.offerId, recipeId:r.recipeId, recipeVersion:r.recipeVersion, playerId:r.playerId,
    ...identity, loc:r.loc, createdAtMs:r.createdAtMs, expiresAtMs:r.expiresAtMs};
}
export function parsePledgeRecord(raw: unknown): PledgeRecord | undefined {
  const r = object(raw), identity = parsePledgeArrival(r);
  if (!r || !identity || !id(r.playerId) || !id(r.offerId) || !id(r.recipeId) || !id(r.recipeVersion)
    || !uint(r.confirmedDay) || !['en_route','arrived_witnessed','not_witnessed','aborted','failed','expired'].includes(String(r.stage))
    || (r.arrivalEventId !== undefined && (!uint(r.arrivalEventId) || r.arrivalEventId === 0))
    || (r.stage === 'arrived_witnessed' && r.arrivalEventId === undefined)) return;
  return {offerId:r.offerId, recipeId:r.recipeId, recipeVersion:r.recipeVersion, playerId:r.playerId,
    ...identity, confirmedDay:r.confirmedDay, stage:r.stage as PledgeStage,
    ...(r.arrivalEventId !== undefined ? {arrivalEventId:r.arrivalEventId as number} : {})};
}
export function parseCompanionContext(raw: unknown): CompanionContext | undefined {
  const r=object(raw);
  if (!r || !['playerId','npcId','loc','policyVersion','revision','actorNpcId','recipientNpcId','destinationId'].every(k=>id(r[k]))
    || !uint(r.createdAtMs) || !uint(r.createdTick)) return;
  return {playerId:r.playerId as string,npcId:r.npcId as string,loc:r.loc as string,
    policyVersion:r.policyVersion as string,revision:r.revision as string,
    actorNpcId:r.actorNpcId as string,recipientNpcId:r.recipientNpcId as string,destinationId:r.destinationId as string,
    createdAtMs:r.createdAtMs,createdTick:r.createdTick};
}
/** Existing questArchive retains idempotency receipts, even after full history compacts. */
export function pledgeArchiveReceipt(q: PlayerQuest): string[] {
  if (!q.pledge || q.pledge.stage === 'en_route') return [];
  const r = `p0r1|${q.pledge.offerId}|${q.pledge.stage}|${q.pledge.arrivalEventId ?? 0}|${q.pledge.confirmedDay}|${q.pledge.sourceNpcId}`;
  return r.length <= 200 ? [r] : [];
}
export function archivedPledgeCount(archive:readonly string[]|undefined,sourceNpcId:string,day:number):number {
  return new Set((archive??[]).filter(r=>{
    const v=r.split('|');return v.length===6&&v[0]==='p0r1'&&v[4]===String(day)&&v[5]===sourceNpcId;
  }).map(r=>r.split('|')[1])).size;
}
export function archivedPledgeStage(archive: readonly string[] | undefined, offerId: string): string | undefined {
  return archive?.find(r=>r.startsWith(`p0r1|${offerId}|`))?.split('|')[2];
}
export function consistentPledgeQuest(q:PlayerQuest):boolean {
  const m=q.pledge,c=q.combination;
  if(!m)return true;
  if(!parsePledgeRecord(m)||m.sourceNpcId!==q.issuerNpcId||c?.family!=='escort_meet'
    ||c.recipeId!==m.recipeId||c.targetId!==m.destinationId||q.acceptedTick===undefined
    ||q.expiresAt===undefined||q.rewardTags.length||q.mainlineHooks?.length||q.interaction
    ||!q.fingerprint.endsWith(':p0:'+m.offerId)||q.id!==q.fingerprint||c.escort?.npcId!==m.sourceNpcId)return false;
  if(m.stage==='en_route')return q.settledTick===undefined&&q.expiredTick===undefined&&q.closedTick===undefined
    &&c.stage===0&&c.escort.status==='travelling';
  if(m.stage==='arrived_witnessed')return q.settledTick!==undefined&&q.expiredTick===undefined
    &&q.closedTick===undefined&&c.stage===2&&c.escort.status==='arrived'&&!!m.arrivalEventId;
  if(m.stage==='expired')return q.expiredTick!==undefined&&q.settledTick===undefined;
  return q.closedTick!==undefined&&q.terminalReason==='abandoned'&&q.settledTick===undefined&&q.expiredTick===undefined;
}
