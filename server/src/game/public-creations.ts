/**
 * 公开创作编排：发布/撤回输入校验、指纹去重、上下文构建与「我的发布」视图。
 * 默认受 LIVING_WORLD_PUBLIC_CREATIONS_ENABLED 门控（见 routes/public-creations.ts）。
 */
import {createHash,randomUUID} from 'node:crypto';
import type {Player} from '../domain/types.ts';
import {LOCATIONS} from '../domain/world-data.ts';
import {parsePublish,parseWithdraw,publicationFingerprintSource,PUBLICATION_LOCATION_IDS,PUBLICATION_RULES_VERSION,PUBLICATION_COST,type PublicationInput,type PublicationContext} from '../domain/public-creations.ts';
import {loadVersion} from '../db/repositories/private-creation-repo.ts';
import * as Publications from '../db/repositories/public-creation-repo.ts';
import {LIVING_WORLD_PUBLIC_CREATIONS_ENABLED} from '../shared/config.ts';
export function publicationInput(type:string,raw:unknown):PublicationInput|undefined {
  const p=type==='creation_publish'?parsePublish(raw):type==='creation_withdraw'?parseWithdraw(raw):undefined;
  return p?.ok?{kind:type==='creation_publish'?'publish':'withdraw',...p.value} as PublicationInput:undefined;
}
export function publicationContextFor(p:Player,input:PublicationInput,now:number):PublicationContext {
  return {ownerId:p.id,now,enabled:LIVING_WORLD_PUBLIC_CREATIONS_ENABLED,requestFingerprint:createHash('sha256').update(publicationFingerprintSource(input)).digest('hex'),publicationId:randomUUID(),authorDisplayName:p.name,
    player:{locationId:p.loc,stones:p.stones,dead:p.hp<=0,inBattle:!!p.flags.battle,traveling:!!p.flags.journey,inSecretRealm:!!p.flags.secretRealm?.run},allowedLocationIds:PUBLICATION_LOCATION_IDS,
    version:input.kind==='publish'?loadVersion(p.id,input.creationId,input.revision)??undefined:undefined,
    publication:input.kind==='withdraw'?Publications.loadOwned(p.id,input.publicationId)??undefined:undefined,
    activeOwnerCount:Publications.hasActiveOwned(p.id)?1:0,activeLocationCount:Publications.countActiveAt(p.loc),publishedCount:Publications.countPublished(p.id),priorOperation:Publications.findOperation(p.id,input.requestId)??undefined};
}
export function ownedPublicationView(p:Player){
  const enabled=LIVING_WORLD_PUBLIC_CREATIONS_ENABLED;
  const reason=!enabled?'publications_disabled':p.hp<=0?'dead':p.flags.battle?'in_battle':p.flags.journey?'traveling':p.flags.secretRealm?.run?'in_secret_realm':!PUBLICATION_LOCATION_IDS.includes(p.loc)?'invalid_reference':!Number.isSafeInteger(p.stones)||p.stones<0?'invalid_balance':p.stones<PUBLICATION_COST?'insufficient_stones':Publications.hasActiveOwned(p.id)?'owner_limit':Publications.countActiveAt(p.loc)>=8?'location_full':Publications.countPublished(p.id)>=20?'publication_limit':undefined;
  return {enabled,canPublish:!reason,publishBlockedReason:reason,publishCostStones:PUBLICATION_COST,consentVersion:PUBLICATION_RULES_VERSION,publicationLocationName:PUBLICATION_LOCATION_IDS.map(id=>LOCATIONS[id]?.name??id).join('、'),items:Publications.listOwned(p.id).map(x=>({...x,withdrawnAt:x.withdrawnAt??undefined}))};
}
