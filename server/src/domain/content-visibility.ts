import {memoInReadOnlyProjection} from './projection-scope.ts';
const visibilityFactsMemo=Symbol('visibility-facts-read-only');
/** PGX-MAP-RULE-01. Pure disclosure/admission queries; consumers wire them separately. */
import type { Player, ExitDir, StageReq } from './types.ts';
import { parseCultivationStage, readCultivationStage } from './cultivation/stage.ts';
import { meetsStageRequirement } from './cultivation/stage-access.ts';
import { resolvePgxAccess, type PgxAccessContext } from './sect-permissions.ts';
import type { GrantScope } from './sect-affiliation.ts';

const KINDS = ['region','institution','location','npc','enemy','item','art','recipe','task','dungeon','competition','incident','chapter'] as const;
const DISCOVERIES = ['public_at_stage','place_known','story_receipt','owned_only'] as const;
const CAPABILITIES = ['enter','study','commission','exchange','craft','dungeon','compete'] as const;
const CAUSES = ['arrive','explore','directions','quest','map'];
const DIRECTIONS: readonly ExitDir[] = ['n','e','s','w'];
type Read<T> = {ok:true;value:T}|{ok:false;reason:string};
type Obj = Record<string, unknown>;
function object(raw:unknown, keys:readonly string[]):raw is Obj {
  if (!raw || typeof raw!=='object' || Array.isArray(raw)) return false;
  if(Object.getPrototypeOf(raw)!==Object.prototype&&Object.getPrototypeOf(raw)!==null)return false;
  const desc=Object.getOwnPropertyDescriptors(raw);
  return Reflect.ownKeys(raw).length===keys.length && keys.every(k=>Object.hasOwn(desc,k)&&'value' in desc[k]!&&desc[k]!.enumerable);
}
const id=(x:unknown):x is string=>typeof x==='string'&&x.length>0&&x.length<=192&&!/[\u0000-\u001f]/.test(x);
const nullableId=(x:unknown)=>x===null||id(x);
const safe=(x:unknown):x is number=>Number.isSafeInteger(x)&&Number(x)>=0;

export interface PgxContentVisibilityDef {
  version:1; contentId:string; kind:typeof KINDS[number]; minStage:StageReq;
  discovery:typeof DISCOVERIES[number]; sourceKey:string|null; institutionId:string|null;
  permission:GrantScope|null; parentContentId:string|null; recoveryAnchorId:string|null;
}
export type PgxVisibilityDecision = {
  disclosure:'hidden'|'known'|'route'|'arrived'; access:'deny'|'allow'|'recovery_only';
  reason:'unavailable'|'route_unknown'|'permission_required'|'feature_closed'|'busy'|'recovery_only'|null;
};
export type PgxVisibilityTopology = Readonly<Record<string,Readonly<Partial<Record<ExitDir,string>>>>>;
export interface PgxVisibilityCatalog {
  readonly definitions:readonly PgxContentVisibilityDef[];
  readonly topology:PgxVisibilityTopology;
  readonly recoveryAnchors:readonly string[];
}
const trustedDefinitions=new WeakSet<object>();
// Only constructor-owned frozen catalogs are indexed. Foreign catalogs keep full lookup/decoding.
const catalogIndexes=new WeakMap<PgxVisibilityCatalog,{byId:Map<string,PgxContentVisibilityDef>;children:Map<string,readonly PgxContentVisibilityDef[]>}>();
const NO_CHILDREN:readonly PgxContentVisibilityDef[]=Object.freeze([]);
export function pgxVisibilityDefinitionFor(catalog:PgxVisibilityCatalog|undefined,id:string):PgxContentVisibilityDef|undefined {
  if(catalog===undefined||catalog===null)return undefined;
  const index=catalogIndexes.get(catalog);
  return index?index.byId.get(id):catalog.definitions.find(d=>d.contentId===id);
}

function freezeTree<T>(value:T):T {
  if(value&&typeof value==='object'){for(const child of Object.values(value))freezeTree(child);Object.freeze(value);}
  return value;
}
export function parsePgxVisibilityDef(raw:unknown):Read<PgxContentVisibilityDef> {
  if (!object(raw,['version','contentId','kind','minStage','discovery','sourceKey','institutionId','permission','parentContentId','recoveryAnchorId'])) return {ok:false,reason:'definition_shape'};
  if (raw.version!==1||!id(raw.contentId)||!KINDS.includes(raw.kind as never)||!DISCOVERIES.includes(raw.discovery as never)) return {ok:false,reason:'definition_value'};
  if (!object(raw.minStage,['realm','layer'])) return {ok:false,reason:'stage_shape'};
  const stage=parseCultivationStage({version:1,realmId:raw.minStage.realm,layer:raw.minStage.layer});
  if (!stage||stage.realmId==='mortal') return {ok:false,reason:'stage_invalid'};
  if (![raw.sourceKey,raw.institutionId,raw.parentContentId,raw.recoveryAnchorId].every(nullableId)) return {ok:false,reason:'definition_id'};
  if (['place_known','story_receipt'].includes(String(raw.discovery)) ? !id(raw.sourceKey) : raw.sourceKey!==null) return {ok:false,reason:'discovery_source'};
  if (raw.permission!==null && (!object(raw.permission,['capability','resourceId'])||!CAPABILITIES.includes(raw.permission.capability as never)||!id(raw.permission.resourceId)||!id(raw.institutionId))) return {ok:false,reason:'permission_invalid'};
  if (['location','dungeon'].includes(String(raw.kind)) && !id(raw.recoveryAnchorId)) return {ok:false,reason:'recovery_anchor_required'};
  return {ok:true,value:structuredClone(raw) as unknown as PgxContentVisibilityDef};
}
/** Explicit topology supports test/second institutions without registering production content. */
export function createPgxVisibilityCatalog(raw:readonly unknown[], topology:PgxVisibilityTopology, recoveryAnchors:readonly string[]):Read<PgxVisibilityCatalog> {
  if (!Array.isArray(raw)||raw.length>4096||!topology||typeof topology!=='object'||Array.isArray(topology)||!Array.isArray(recoveryAnchors)) return {ok:false,reason:'catalog_shape'};
  const definitions:PgxContentVisibilityDef[]=[];
  for (const item of raw) {const read=parsePgxVisibilityDef(item);if(!read.ok)return read;definitions.push(read.value);}
  const by=new Map(definitions.map(d=>[d.contentId,d]));
  if(by.size!==definitions.length) return {ok:false,reason:'duplicate_content'};
  if (new Set(recoveryAnchors).size!==recoveryAnchors.length||recoveryAnchors.some(a=>!id(a)||!Object.hasOwn(topology,a)||by.get(a)?.kind==='location')) return {ok:false,reason:'invalid_old_anchor'};
  for(const [loc,exits] of Object.entries(topology)) {
    if(!id(loc)||!exits||typeof exits!=='object'||Array.isArray(exits)) return {ok:false,reason:'topology_invalid'};
    if(Object.entries(exits).some(([dir,to])=>!DIRECTIONS.includes(dir as ExitDir)||!id(to)||!Object.hasOwn(topology,to))) return {ok:false,reason:'topology_target'};
  }
  for(const d of definitions) {
    if(d.kind==='location'&&!Object.hasOwn(topology,d.contentId)) return {ok:false,reason:'location_missing'};
    if(d.discovery==='place_known'&&!Object.hasOwn(topology,d.sourceKey!)) return {ok:false,reason:'source_place_missing'};
    if(d.recoveryAnchorId!==null&&!recoveryAnchors.includes(d.recoveryAnchorId)) return {ok:false,reason:'recovery_anchor_missing'};
    if(d.kind==='location'&&recoveryRoute(topology,d.contentId,d.recoveryAnchorId!)===null)return {ok:false,reason:'recovery_anchor_unreachable'};
    const seen=new Set<string>([d.contentId]); let parent=d.parentContentId;
    while(parent!==null) {if(seen.has(parent)||!by.has(parent))return {ok:false,reason:'parent_cycle_or_missing'};seen.add(parent);parent=by.get(parent)!.parentContentId;}
  }
  const value=freezeTree({definitions:structuredClone(definitions),topology:structuredClone(topology),recoveryAnchors:[...recoveryAnchors]});
  for(const definition of value.definitions)trustedDefinitions.add(definition);
  const children=new Map<string,PgxContentVisibilityDef[]>();
  for(const definition of value.definitions)if(definition.parentContentId!==null){const list=children.get(definition.parentContentId)??[];list.push(definition);children.set(definition.parentContentId,list);}
  catalogIndexes.set(value,{byId:new Map(value.definitions.map(d=>[d.contentId,d])),children:new Map([...children].map(([id,rows])=>[id,Object.freeze(rows)]))});

  return {ok:true,value};
}
/** These are server projections of committed Repository rows, never request fields. */
export interface PgxVisibilitySource {worldId:string;ownerId:string;id:string;sealed:boolean}
export interface PgxVisibilityFact {
  worldId:string;ownerId:string;contentId:string;sourceKey:string;
  phase:'hint'|'route'|'arrived';sourceReceiptId:string;
}
export interface PgxVisibilityRecovery {
  worldId:string;ownerId:string;contentId:string;sourceReceiptId:string;
  kind:'identity'|'fortune'|'competition';state:'active'|'awaiting_settlement';paid:boolean;
}
export interface PgxVisibilityInput {
  player:Player; worldId:string; contentId:string; catalog:PgxVisibilityCatalog;
  enabled:boolean; featureEnabled:boolean; permissions:PgxAccessContext|null;
  sources:readonly PgxVisibilitySource[]; facts:readonly PgxVisibilityFact[];
  /** Ownership is resolved from inventory/learned records by the server, not from client claims. */
  ownedContentIds:readonly string[]; recovery:readonly PgxVisibilityRecovery[];
  conditions:{present:boolean;busy:boolean;allowed:boolean};
}
const HIDDEN:PgxVisibilityDecision=Object.freeze({disclosure:'hidden',access:'deny',reason:'unavailable'});
function readFactsIndex(input:PgxVisibilityInput){
  const cache=memoInReadOnlyProjection(input.player,visibilityFactsMemo,()=>new WeakMap<object,Map<string,{facts:PgxVisibilityInput['facts'];byContent:Map<string,PgxVisibilityFact[]>;sources:Set<string>}>>());
  if(!cache)return undefined;let worlds=cache.get(input.sources);if(!worlds){worlds=new Map();cache.set(input.sources,worlds);}
  const old=worlds.get(input.worldId);if(old?.facts===input.facts)return old;
  const sources=new Set(input.sources.filter(s=>s.ownerId===input.player.id&&s.worldId===input.worldId&&s.sealed===false).map(s=>s.id));
  const byContent=new Map<string,PgxVisibilityFact[]>();for(const f of input.facts)if(f.ownerId===input.player.id&&f.worldId===input.worldId&&['hint','route','arrived'].includes(f.phase)&&id(f.sourceReceiptId)&&sources.has(f.sourceReceiptId)){const list=byContent.get(f.contentId)??[];list.push(f);byContent.set(f.contentId,list);}
  const value={facts:input.facts,byContent,sources};worlds.set(input.worldId,value);return value;
}
function ownsSource(input:PgxVisibilityInput,sourceId:string):boolean {
  if(!id(sourceId))return false;const index=readFactsIndex(input);return index?index.sources.has(sourceId):input.sources.some(s=>s.id===sourceId&&s.ownerId===input.player.id&&s.worldId===input.worldId&&s.sealed===false);
}
function factsFor(input:PgxVisibilityInput,d:PgxContentVisibilityDef):readonly PgxVisibilityFact[] {
  const index=readFactsIndex(input);if(index)return (index.byContent.get(d.contentId)??[]).filter(f=>f.sourceKey===d.sourceKey);
  return input.facts.filter(f=>f.ownerId===input.player.id&&f.worldId===input.worldId&&f.contentId===d.contentId&&f.sourceKey===d.sourceKey&&['hint','route','arrived'].includes(f.phase)&&ownsSource(input,f.sourceReceiptId));
}
function placeKnown(input:PgxVisibilityInput,loc:string):boolean {
  const p=input.player;
  return Object.hasOwn(input.catalog.topology,loc)&&(p.loc===loc||(safe(p.visited?.[loc])&&p.visited[loc]!>0)||CAUSES.includes(p.flags.mapKnowledge?.places?.[loc]??''));
}
function arrived(input:PgxVisibilityInput,d:PgxContentVisibilityDef):boolean {
  return d.kind==='location'?(input.player.loc===d.contentId||(safe(input.player.visited?.[d.contentId])&&input.player.visited[d.contentId]!>0)):
    factsFor(input,d).some(f=>f.phase==='arrived');
}
function hasRoute(input:PgxVisibilityInput,d:PgxContentVisibilityDef):boolean {
  if(arrived(input,d)||factsFor(input,d).some(f=>f.phase==='route'))return true;
  if(d.kind!=='location')return false;
  return Object.entries(input.catalog.topology).some(([from,exits])=>DIRECTIONS.some(dir=>exits[dir]===d.contentId&&CAUSES.includes(input.player.flags.mapKnowledge?.routes?.[from+'>'+dir]??'')));
}
function passesStage(input:PgxVisibilityInput,d:PgxContentVisibilityDef):boolean {
  return readCultivationStage(input.player.cultivation,input.player.realm).ok&&meetsStageRequirement(input.player,d.minStage);
}
function intrinsicallyKnown(input:PgxVisibilityInput,d:PgxContentVisibilityDef):boolean {
  if(d.kind==='location'&&input.player.loc===d.contentId)return true;
  if(d.discovery==='public_at_stage')return true;
  if(d.discovery==='place_known')return placeKnown(input,d.sourceKey!);
  if(d.discovery==='story_receipt')return factsFor(input,d).length>0;
  return input.ownedContentIds.includes(d.contentId);
}
function nodeKnown(input:PgxVisibilityInput,d:PgxContentVisibilityDef,seen=new Set<string>()):boolean {
  if(seen.has(d.contentId)||!passesStage(input,d))return false;
  seen.add(d.contentId);
  if(intrinsicallyKnown(input,d)&&(!['region','institution'].includes(d.kind)||d.discovery!=='public_at_stage'))return true;
  if(!['region','institution'].includes(d.kind))return false;
  const index=catalogIndexes.get(input.catalog);
  return index?(index.children.get(d.contentId)??NO_CHILDREN).some(c=>nodeKnown(input,c,new Set(seen))):input.catalog.definitions.some(c=>c.parentContentId===d.contentId&&nodeKnown(input,c,new Set(seen)));
}
/** No ID/name escapes a hidden decision. Recovery never authorizes a new operation. */
export function contentVisibilityFor(input:PgxVisibilityInput):PgxVisibilityDecision {
  if(!input||!id(input.worldId)||!id(input.player?.id)||!input.player.flags||!Array.isArray(input.facts)||!Array.isArray(input.sources)||!Array.isArray(input.recovery)||!Array.isArray(input.ownedContentIds))return HIDDEN;
  const found=pgxVisibilityDefinitionFor(input.catalog,input.contentId);
  if(!found)return HIDDEN;
  const parsed=trustedDefinitions.has(found)?{ok:true as const,value:found}:parsePgxVisibilityDef(found);if(!parsed.ok)return HIDDEN;
  const d=parsed.value;
  const current=d.kind==='location'&&input.player.loc===d.contentId&&Object.hasOwn(input.catalog.topology,d.contentId);
  const ongoing=input.recovery.some(r=>r.worldId===input.worldId&&r.ownerId===input.player.id&&r.contentId===d.contentId&&['identity','fortune','competition'].includes(r.kind)&&['active','awaiting_settlement'].includes(r.state)&&typeof r.paid==='boolean'&&(r.kind!=='identity'||r.paid)&&ownsSource(input,r.sourceReceiptId));
  const recoverable=current||ongoing;
  const recovery:PgxVisibilityDecision={disclosure:current?'arrived':'known',access:'recovery_only',reason:'recovery_only'};
  const owned=['item','art'].includes(d.kind)&&input.ownedContentIds.includes(d.contentId);
  const denied=()=>recoverable?recovery:owned?{disclosure:'known',access:'deny',reason:'unavailable'} as PgxVisibilityDecision:HIDDEN;
  if(input.enabled!==true||input.featureEnabled!==true)return denied();
  if(!readCultivationStage(input.player.cultivation,input.player.realm).ok)return denied();
  // nodeKnown starts with the canonical stage guard; do not run that guard twice.
  if(!nodeKnown(input,d))return denied();
  let parent=d.parentContentId;const seen=new Set<string>([d.contentId]);
  while(parent!==null) {
    if(seen.has(parent))return denied();seen.add(parent);
    const p=pgxVisibilityDefinitionFor(input.catalog,parent);
    if(!p||(!trustedDefinitions.has(p)&&!parsePgxVisibilityDef(p).ok)||!nodeKnown(input,p))return denied();parent=p.parentContentId;
  }
  const disclosure=arrived(input,d)?'arrived':hasRoute(input,d)?'route':'known';
  if(d.permission) {
    if(!input.permissions||input.permissions.ownerId!==input.player.id||input.permissions.worldId!==input.worldId)return recoverable?recovery:{disclosure,access:'deny',reason:'permission_required'};
    const access=resolvePgxAccess(input.permissions,d.institutionId!,d.permission.capability,d.permission.resourceId);
    if(!access.allowed)return recoverable?recovery:{disclosure,access:'deny',reason:'permission_required'};
  }
  if(d.kind==='location'&&disclosure==='known')return {disclosure,access:'deny',reason:'route_unknown'};
  if(input.conditions?.busy===true)return {disclosure,access:'deny',reason:'busy'};
  if(input.conditions?.present!==true||input.conditions?.allowed!==true||input.conditions?.busy!==false)return {disclosure,access:'deny',reason:'unavailable'};
  return {disclosure,access:'allow',reason:null};
}
export interface PgxDisclosureStamp {version:1;contentIds:readonly string[];ownerId:string|null;scope:'self'|'scene'|'world'}
export function parsePgxDisclosureStamp(raw:unknown):PgxDisclosureStamp|null {
  if(!object(raw,['version','contentIds','ownerId','scope'])||raw.version!==1||!Array.isArray(raw.contentIds)||raw.contentIds.length<1||raw.contentIds.length>64||!raw.contentIds.every(id)||new Set(raw.contentIds).size!==raw.contentIds.length||!nullableId(raw.ownerId)||!['self','scene','world'].includes(String(raw.scope)))return null;
  return structuredClone(raw) as unknown as PgxDisclosureStamp;
}
function recoveryRoute(topology:PgxVisibilityTopology,from:string,to:string):ExitDir[]|null {
  if(!Object.hasOwn(topology,from)||!Object.hasOwn(topology,to))return null;
  const queue:{id:string;route:ExitDir[]}[]=[{id:from,route:[]}],seen=new Set([from]);
  for(let i=0;i<queue.length;i++) {
    const node=queue[i]!;if(node.id===to)return node.route;
    for(const dir of DIRECTIONS){const next=topology[node.id]?.[dir];if(next&&!seen.has(next)){seen.add(next);queue.push({id:next,route:[...node.route,dir]});}}
  }
  return null;
}
/** The caller still executes ordinary move via the Gateway, restricted to this checked return path. */
export function pgxRecoveryRoute(input:PgxVisibilityInput):readonly ExitDir[]|null {
  if(input.player.loc!==input.contentId||contentVisibilityFor(input).access!=='recovery_only')return null;
  const def=pgxVisibilityDefinitionFor(input.catalog,input.contentId);
  return def?.kind==='location'&&def.recoveryAnchorId?recoveryRoute(input.catalog.topology,def.contentId,def.recoveryAnchorId):null;
}
/** Existing audience/scene filtering must pass first; hidden source data is never a fallback. */
export function pgxDisclosureAllowed(input:Omit<PgxVisibilityInput,'contentId'>,stamp:unknown,audienceAllowed:boolean):boolean {
  if(!audienceAllowed||!object(stamp,['version','contentIds','ownerId','scope'])||stamp.version!==1||!Array.isArray(stamp.contentIds)||stamp.contentIds.length<1||stamp.contentIds.length>64||!stamp.contentIds.every(id)||new Set(stamp.contentIds).size!==stamp.contentIds.length||!nullableId(stamp.ownerId)||!['self','scene','world'].includes(String(stamp.scope)))return false;
  if(stamp.scope==='self'&&(stamp.ownerId!==input.player.id))return false;
  if(stamp.ownerId!==null&&stamp.ownerId!==input.player.id)return false;
  return stamp.contentIds.every(contentId=>contentVisibilityFor({...input,contentId}).disclosure!=='hidden');
}
