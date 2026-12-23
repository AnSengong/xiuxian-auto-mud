/**
 * 私人创作编排：校验玩家所在位置的创作权限、生成指纹与上下文，读写创作草稿/版本仓储。
 * 默认受 LIVING_WORLD_CREATIONS_ENABLED 门控（见 routes/private-creations.ts）。
 */
import {createHash,randomUUID} from 'node:crypto';
import type {Player} from '../domain/types.ts';
import {LOCATIONS} from '../domain/world-data.ts';
import {parseCreationSave,type CreationContext} from '../domain/private-creations.ts';
import {findRequest,loadHead,listHeads} from '../db/repositories/private-creation-repo.ts';

export function authorizedCreationLocations(p: Pick<Player,'loc'|'visited'>): string[] {
  return Object.keys(LOCATIONS).filter(id=>id===p.loc||(p.visited[id]??0)>0);
}
export function creationContextFor(p:Player,input:unknown,now:number):CreationContext|undefined {
  const parsed=parseCreationSave(input);if(!parsed.ok)return undefined;
  const value=parsed.value;
  const requestFingerprint=createHash('sha256').update(JSON.stringify(value)).digest('hex');
  return {ownerId:p.id,now,creationId:value.creationId??randomUUID(),enabled:true,
    authorizedLocationIds:authorizedCreationLocations(p),creationCount:listHeads(p.id).length,requestFingerprint,
    ...(value.creationId?{head:loadHead(p.id,value.creationId)??undefined}:{}),
    priorRequest:findRequest(p.id,value.requestId)??undefined};
}
