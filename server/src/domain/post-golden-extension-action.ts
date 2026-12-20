/** Closed extensions to the existing single Action Gateway. No IO or client result fields. */
import {consumableAbilityId} from './battle/command-id.ts';
import type {Action,ActionResult,GameState} from './types.ts';
import {parseFortuneRequest,parseFortuneAction} from './hidden-fortune.ts';
import {parseCompetitionRequest} from './sect-competition/policy.ts';
import type {PgxCompetitionRequest} from './sect-competition/types.ts';
import type {Command} from './battle/types.ts';
export type {DungeonRequest,PgxExtensionRequest,CompetitionAccessRequest} from '../shared/post-golden-extension-request.ts';
import type {DungeonRequest,PgxExtensionRequest,CompetitionAccessRequest} from '../shared/post-golden-extension-request.ts';
const id=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,191}$/.test(x)&&!['__proto__','constructor','prototype'].includes(x);
export function parsePgxExtensionRequest(raw:unknown):PgxExtensionRequest|null{
  if(!raw||typeof raw!=='object'||Array.isArray(raw))return null;
  if(![Object.prototype,null].includes(Object.getPrototypeOf(raw)))return null;
  const descriptors=Object.getOwnPropertyDescriptors(raw);
  if(Reflect.ownKeys(raw).some(k=>typeof k!=='string'||!('value'in descriptors[k]!)||!descriptors[k]!.enumerable))return null;
  const r=raw as Record<string,unknown>;
  if(typeof r.requestId!=='string'||!/^[A-Za-z0-9_-]{16,80}$/.test(r.requestId))return null;
  if(r.kind==='forging'||r.kind==='forge_competition'){
    const keys=['version','kind','op','requestId','expectedRevision','institutionId','runId'];
    if(r.version!==1||!id(r.institutionId)||!Number.isSafeInteger(r.expectedRevision)||Number(r.expectedRevision)<0)return null;
    if(r.kind==='forging'&&r.op==='start'){if(r.runId!==null||!id(r.recipeId))return null;keys.push('recipeId');}
    else if(r.kind==='forge_competition'&&r.op==='admit'){if(r.runId!==null||!id(r.sourceReceiptId))return null;keys.push('sourceReceiptId');}
    else if(r.kind==='forge_competition'&&r.op==='register'){if(r.runId!==null)return null;}
    else {if(!id(r.runId))return null;
      if(r.op==='work'){if(typeof r.choiceId!=='string'||!['warm','blast','align','force','settle','rush'].includes(r.choiceId))return null;keys.push('choiceId');}
      else if(!(r.kind==='forging'?['abandon']:['begin','finish','claim']).includes(String(r.op)))return null;
    }
    return Reflect.ownKeys(r).length===keys.length&&Reflect.ownKeys(r).every(k=>typeof k==='string'&&keys.includes(k))?r as unknown as PgxExtensionRequest:null;
  }
  if(r.kind==='chapter_support'){const keys=['version','kind','requestId','expectedRevision','institutionId','sourceReceiptId','supportKind'];return r.version===1&&[r.requestId,r.institutionId,r.sourceReceiptId].every(id)&&Number.isSafeInteger(r.expectedRevision)&&Number(r.expectedRevision)>=0&&['ch4_origin','ch4_escort','ch4_supply','ch4_hidden','ch5_origin','ch5_world','ch5_hidden'].includes(String(r.supportKind))&&Reflect.ownKeys(r).length===keys.length&&Reflect.ownKeys(r).every(k=>typeof k==='string'&&keys.includes(k))?r as unknown as PgxExtensionRequest:null;}
  if(r.kind==='craft_competition'||r.kind==='team_competition'){
    const keys=['version','kind','op','requestId','expectedRevision','institutionId','runId'];
    if(r.version!==1||![r.requestId,r.institutionId].every(id)||!Number.isSafeInteger(r.expectedRevision)||Number(r.expectedRevision)<0)return null;
    if(r.op==='admit'){if(r.runId!==null||!id(r.sourceReceiptId))return null;keys.push('sourceReceiptId');}
    else if(r.op==='register'){if(r.runId!==null)return null;}
    else {if(!id(r.runId))return null;if(r.op==='command'){
      if(r.kind!=='team_competition'||!Number.isSafeInteger(r.roundRevision)||Number(r.roundRevision)<0||!Number.isSafeInteger(r.round)||Number(r.round)<1)return null;
      const c=r.command as Record<string,unknown>;if(!c||!id(c.unitId)||!validCommand(c.cmd)||c.targetId!==undefined&&!id(c.targetId)||Object.keys(c).some(k=>!['unitId','cmd','targetId'].includes(k)))return null;keys.push('roundRevision','round','command');
    }else if(!(r.kind==='craft_competition'?['batch','finish','claim']:['start','stop','claim']).includes(String(r.op)))return null;}
    return Reflect.ownKeys(r).length===keys.length&&Reflect.ownKeys(r).every(k=>typeof k==='string'&&keys.includes(k))?r as unknown as PgxExtensionRequest:null;
  }
  if(r.kind==='fortune'){const parsed=parseFortuneRequest(raw);return parsed.ok?parsed.value:null;}
  if(r.kind==='hidden_service'){const keys=['version','kind','op','requestId','expectedRevision','institutionId','resourceId'];return r.version===1&&['investigate','visit','result_visit','followup','study','craft'].includes(String(r.op))&&[r.requestId,r.institutionId,r.resourceId].every(id)&&Number.isSafeInteger(r.expectedRevision)&&Number(r.expectedRevision)>=0&&Reflect.ownKeys(r).length===keys.length&&Reflect.ownKeys(r).every(k=>typeof k==='string'&&keys.includes(k))?r as unknown as PgxExtensionRequest:null;}
  if(r.kind==='incident'){
    const keys=['version','kind','op','requestId','expectedRevision','templateId','incidentId','sourceReceiptId','contributionKind','institutionId'];
    if(r.version!==1||!['report','authorize','contribute','aftermath','claim'].includes(String(r.op))||![r.requestId,r.templateId].every(id)||!Number.isSafeInteger(r.expectedRevision)||Number(r.expectedRevision)<0||Reflect.ownKeys(r).length!==keys.length||Reflect.ownKeys(r).some(k=>typeof k!=='string'||!keys.includes(k)))return null;
    if(![r.incidentId,r.sourceReceiptId,r.institutionId].every(x=>x===null||id(x))||['report','authorize'].includes(String(r.op))&&(r.incidentId!==null||!id(r.sourceReceiptId))||!['report','authorize'].includes(String(r.op))&&!id(r.incidentId)||(r.op==='contribute'?!['investigate','confirm','clear','donate','repair','quota','combat','relief'].includes(String(r.contributionKind)):r.contributionKind!==null))return null;
    return r as unknown as PgxExtensionRequest;
  }
  if(r.kind==='competition_access'){const keys=['version','kind','op','requestId','expectedRevision','institutionId','competitionId','sourceReceiptId'];return r.version===1&&r.op==='admit'&&[r.requestId,r.institutionId,r.competitionId,r.sourceReceiptId].every(id)&&Number.isSafeInteger(r.expectedRevision)&&Number(r.expectedRevision)>=0&&Reflect.ownKeys(r).length===keys.length&&Reflect.ownKeys(r).every(k=>typeof k==='string'&&keys.includes(k))?r as unknown as CompetitionAccessRequest:null;}
  if(r.kind==='competition')return parseCompetitionRequest(raw)??null;
  if(r.version!==1||r.kind!=='dungeon'||!id(r.requestId)||!id(r.definitionId)||!Number.isSafeInteger(r.expectedRevision)||Number(r.expectedRevision)<0)return null;
  const keys=['version','kind','requestId','expectedRevision','definitionId','runId','op'];
  if(r.op==='enter'){if(r.runId!==null)return null;}
  else{
    if(!id(r.runId))return null;
    if(r.op==='step'){if(!id(r.nodeId)||r.choiceId!==undefined&&!id(r.choiceId))return null;keys.push('nodeId');if(r.choiceId!==undefined)keys.push('choiceId');}
    else if(r.op==='battle_cmd'){
      if(!id(r.nodeId)||!id(r.battleId)||!Number.isSafeInteger(r.round)||Number(r.round)<1||!validCommand(r.command))return null;
      keys.push('nodeId','battleId','round','command');
    }else if(r.op==='use'){if(typeof r.itemKey!=='string'||r.itemKey.length>100)return null;keys.push('itemKey');}
    else if(r.op!=='leave')return null;
  }
  return Reflect.ownKeys(r).length===keys.length&&Reflect.ownKeys(r).every(k=>typeof k==='string'&&keys.includes(k))?r as unknown as DungeonRequest:null;
}
export function validCommand(x:unknown):x is Command{
  if(!x||typeof x!=='object'||Array.isArray(x))return false;const c=x as Record<string,unknown>;
  return ['attack','defend','flee','auto'].includes(String(c.t))&&Object.keys(c).length===1||
    c.t==='ability'&&(id(c.id)||consumableAbilityId(c.id))&&Object.keys(c).sort().join() ==='id,t';
}
export function pgxExtensionAction(s:GameState,a:Action):ActionResult{
  const request=parsePgxExtensionRequest(a.pgx);
  if(!request||(request.kind==='fortune'?!parseFortuneAction(a).ok:a.type!=='pgx'||Reflect.ownKeys(a).some(k=>k!=='type'&&k!=='pgx')))return{ok:false,error:'invalid_request',events:[]};
  if(!s.pgxExtension||s.pgxExtension.ownerId!==s.player.id)return{ok:false,error:'pgx_unavailable',events:[]};
  return s.pgxExtension.execute(request);
}
