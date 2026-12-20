import {isReadProjection,withReadProjection} from '../db/driver.ts';
import {withProjectionScope} from '../domain/projection-scope.ts';
const recoveryViewMemo=Symbol('pgx-recovery-read-only');
import {memoInReadOnlyProjection} from '../domain/projection-scope.ts';
const permissionViewMemo=Symbol('pgx-permission-read-only');
import {publicVisitPaths,worldIncidentEnabled,type PublicVisitPaths} from './post-golden-extensions/public-visits.ts';
﻿import {HIDDEN_CONTENTS} from './post-golden-extensions/hidden-host.ts';


import {PGX_WORLD_EVENTS} from '../domain/data/post-golden/world-events.ts';


import {readFortuneSnapshot} from '../db/repositories/hidden-fortune-repo.ts';


/** Request-scoped disclosure context. No projection writes player knowledge or advances the world. */


import type {Player,WorldState,ExitDir} from '../domain/types.ts';


import {LOCATIONS,NPCS} from '../domain/world-data.ts';


import {advancedDisclosureAllowed,advancedLocationStage,registerPgxDisclosureOracle,pgxNpcVisible} from '../domain/post-golden-disclosure.ts';


import {pgxVisibilityDefinitionFor,contentVisibilityFor,createPgxVisibilityCatalog,pgxRecoveryRoute,pgxDisclosureAllowed,type PgxVisibilityInput,type PgxVisibilityCatalog,type PgxVisibilityDecision} from '../domain/content-visibility.ts';


import {meetsStageRequirement} from '../domain/cultivation/stage-access.ts';


import {parsePgxSourceReceiptRef,type PgxInstitutionRegistry} from '../domain/sect-affiliation.ts';


import type {PgxAccessContext} from '../domain/sect-permissions.ts';


import type {PgxHeadPacket} from '../domain/sect-referral.ts';


import type {PgxContentPacket} from '../domain/post-golden-content.ts';


import type {PgxContentVisibilityDef} from '../domain/content-visibility.ts';


import {parsePgxWorkflows} from '../domain/sect-referral.ts';


import {resolvePgxAccess} from '../domain/sect-permissions.ts';

import {memoInProjection,inProjectionScope} from '../domain/projection-scope.ts';


import {loadIdentity,listOwnerGrants,loadReceipt,listStoryFacts} from '../db/repositories/sect-affiliation-repo.ts';





let configuration:{enabled:()=>boolean;competitionsEnabled?:()=>boolean;worldId:()=>string;registry:PgxInstitutionRegistry;packets:readonly PgxHeadPacket[];contentPackets:readonly PgxContentPacket[];extraDefinitions?:readonly PgxContentVisibilityDef[];catalog:PgxVisibilityCatalog}|undefined;


const contexts=new WeakMap<Player,PgxVisibilityInput>();

const decisionMemo=Symbol('pgx-visibility-decisions');
const matcherMemo=Symbol('pgx-hidden-matchers');
const publicVisits=new WeakMap<PgxVisibilityInput,PublicVisitPaths>();


export function resetPgxVisibility():void{configuration=undefined;}


/** Content IDs stay server-side; only physically owned manuals/equipment and learned arts are disclosed. */


export function pgxContentVisibility(heads:readonly PgxHeadPacket[],contents:readonly PgxContentPacket[]):PgxContentVisibilityDef[]{


  const result:PgxContentVisibilityDef[]=[],seen=new Set(heads.flatMap(h=>h.visibility.map(d=>d.contentId)));


  for(const head of [...heads,...HIDDEN_CONTENTS.map(h=>({institution:h.institution}))])for(const packet of contents.filter(c=>c.institutionId===head.institution.id)){


    const add=(contentId:string,kind:PgxContentVisibilityDef['kind'],minStage:PgxContentVisibilityDef['minStage'],owned:boolean)=>{


      if(seen.has(contentId))return;seen.add(contentId);result.push({version:1,contentId,kind,minStage,discovery:owned?'owned_only':'story_receipt',sourceKey:owned?null:HIDDEN_CONTENTS.some(h=>h.institution.id===head.institution.id)?'fortune_recognized':'study_admitted',institutionId:head.institution.id,permission:null,parentContentId:owned?null:head.institution.id,recoveryAnchorId:null});


    };


    for(const item of packet.items)add(item.id,'item',item.minStage,true);


    for(const art of packet.arts)add(art.id,'art',art.minStage,true);


    for(const recipe of packet.recipes)add(recipe.id,'recipe',recipe.minStage,false);


  }


  return result;


}


export function configurePgxVisibility(input:Omit<NonNullable<typeof configuration>,'catalog'|'contentPackets'>&{contentPackets?:readonly PgxContentPacket[]}):void{


  const topology=Object.fromEntries(Object.entries(LOCATIONS).map(([id,l])=>[id,l.exits]));


  const catalog=createPgxVisibilityCatalog([...input.packets.flatMap(p=>p.visibility),...(input.extraDefinitions??[]),...pgxContentVisibility(input.packets,input.contentPackets??[])],topology,[...new Set([...input.packets.map(p=>p.recoveryAnchorId),...(input.extraDefinitions??[]).flatMap(d=>d.recoveryAnchorId?[d.recoveryAnchorId]:[])])]);


  if(!catalog.ok)throw Error('pgx_visibility_'+catalog.reason);


  configuration={...input,contentPackets:input.contentPackets??[],catalog:catalog.value};


}


export function pgxPermissionContext(p:Player,nowUtc=Date.now()):PgxAccessContext|null{
  const read=()=>permissionContextNow(p,nowUtc),ctx=memoInReadOnlyProjection(p,permissionViewMemo,read);
  if(ctx===undefined)return read();if(ctx===null)return null;
  return {...ctx,nowUtc,identities:[...ctx.identities],grants:[...ctx.grants],sourceReceiptRefs:[...ctx.sourceReceiptRefs]};
}
function permissionContextNow(p:Player,nowUtc:number):PgxAccessContext|null{


  const c=configuration;if(!c)return null;


  const worldId=c.worldId(),grants=[] as import('../domain/sect-affiliation.ts').PgxGrant[];let cursor:string|null=null;


  do{const page=listOwnerGrants(worldId,p.id,cursor);grants.push(...page.items);cursor=page.nextCursor;}while(cursor);


  const institutions=[...new Set([...c.packets.map(p=>p.institution.id),...grants.map(g=>g.institutionId)])];


  const identities=institutions.map(id=>loadIdentity(worldId,p.id,id)).filter(x=>x!==undefined);


  const sourceIds=new Set(grants.map(g=>g.sourceReceiptId));


  const sourceReceiptRefs=[...sourceIds].map(id=>loadReceipt(worldId,p.id,id)).filter(r=>r!==undefined).map(r=>({id:r.id,worldId:r.worldId,ownerId:r.ownerId,institutionId:grants.find(g=>g.sourceReceiptId===r.id&&r.effectRefs.some(e=>e.kind==='grant'&&e.id===g.id))?.institutionId??r.targetId,sealed:false})).map(raw=>{const parsed=parsePgxSourceReceiptRef(raw);return parsed.ok?parsed.value:raw;});


  return {worldId,ownerId:p.id,nowUtc,registry:c.registry,identities,grants,sourceReceiptRefs};


}


function inputFor(p:Player):PgxVisibilityInput|undefined{


  const c=configuration;if(!c)return undefined;const worldId=c.worldId();


  const facts=[] as PgxVisibilityInput['facts'][number][],sources=[] as PgxVisibilityInput['sources'][number][];


  const owned:string[]=[];


  for(const packet of c.contentPackets){


    for(const item of packet.items)if(p.items.some(i=>i.quest===undefined&&i.name===item.itemKey&&i.n>0))owned.push(item.id);


    for(const art of packet.arts)if(p.arts?.includes(art.id)||p.items.some(i=>i.quest===undefined&&i.name===art.itemKey&&i.n>0))owned.push(art.id);


  }


  const recovery:PgxVisibilityInput['recovery'][number][]=[];


  let permissions:PgxAccessContext|null=null;


  const base=():PgxVisibilityInput=>{const input:PgxVisibilityInput={player:p,worldId,contentId:'',catalog:c.catalog,enabled:c.enabled(),featureEnabled:c.enabled(),permissions,sources,facts,ownedContentIds:owned,recovery,conditions:{present:true,busy:false,allowed:true}};if(c.enabled())publicVisits.set(input,publicVisitPaths(p,worldId,c.packets,c.competitionsEnabled?.()===true));return input;};


  if(!p.loc.startsWith('pgx_')&&(!meetsStageRequirement(p,{realm:'golden',layer:1})||!c.enabled()&&!p.flags.pgxWorkflows))return base();


  try{


    permissions=pgxPermissionContext(p);


    const workflow=parsePgxWorkflows(p.flags.pgxWorkflows,worldId,p.id);


    for(const packet of c.packets){


      if(workflow.ok){


        const definitions=[...packet.assessments,...packet.courses,...packet.commissions];


        for(const job of Object.values(workflow.value.institutions[packet.institution.id]?.jobs??{})){


          const def=definitions.find(d=>d.id===job.definitionId),source=loadReceipt(worldId,p.id,job.sourceReceiptId);


          if(!def||!source||source.targetId!==packet.institution.id||!['active','completed'].includes(job.status)||JSON.stringify(job.objectives)!==JSON.stringify(def.objectives)||JSON.stringify(job.cost)!==JSON.stringify(def.cost)


            ||!(job.cost.stones||job.cost.contribution||job.cost.stamina||job.cost.items.length||job.progress.length)||!permissions


            ||!resolvePgxAccess(permissions,packet.institution.id,job.kind==='course'?'study':job.kind==='commission'?'commission':'enter',job.kind==='assessment'?packet.institution.departments.office!:def.id).allowed)continue;


          sources.push({id:source.id,worldId,ownerId:p.id,sealed:false});


          const provider=packet.institution.departments[def.provider.department]!,next=job.objectives[job.progress.length]?.locationId;


          const ids=new Set<string>([packet.institution.id,def.id,packet.institution.roles[def.provider.role]!]);


          let from=p.loc;


          for(const target of [next,provider].filter((s):s is string=>!!s)){


            const queue=[[from]],seen=new Set([from]);let path:string[]|undefined;


            for(let i=0;i<queue.length;i++){const current=queue[i]!;if(current.at(-1)===target){path=current;break;}


              for(const to of Object.values(c.catalog.topology[current.at(-1)!]??{}))if(to&&!seen.has(to)&&(packet.locations[to]||to===packet.recoveryAnchorId)){seen.add(to);queue.push([...current,to]);}}


            for(const id of path??[])ids.add(id);from=target;


          }


          for(const contentId of ids)recovery.push({worldId,ownerId:p.id,contentId,sourceReceiptId:source.id,kind:'identity',state:job.status==='completed'?'awaiting_settlement':'active',paid:true});


        }


      }


      let cursor:string|null=null;


      do{


        const page=listStoryFacts(worldId,p.id,packet.institution.id,cursor);


        for(const f of page.items){


          const r=loadReceipt(worldId,p.id,f.sourceReceiptId);if(!r)continue;


          sources.push({id:r.id,worldId,ownerId:p.id,sealed:false});


          for(const d of c.catalog.definitions)if(d.institutionId===packet.institution.id&&d.sourceKey===f.kind)facts.push({worldId,ownerId:p.id,contentId:d.contentId,sourceKey:f.kind,phase:f.kind==='head_arrived'?'arrived':f.kind==='referral_earned'?'route':'hint',sourceReceiptId:r.id});


        }


        cursor=page.nextCursor;


      }while(cursor);


    }


    for(const content of HIDDEN_CONTENTS){let cursor:string|null=null;do{


      const page=listStoryFacts(worldId,p.id,content.institution.id,cursor);for(const f of page.items){const r=loadReceipt(worldId,p.id,f.sourceReceiptId);if(!r)continue;sources.push({id:r.id,worldId,ownerId:p.id,sealed:false});


        for(const d of c.catalog.definitions)if(d.institutionId===content.institution.id&&d.sourceKey===f.kind)facts.push({worldId,ownerId:p.id,contentId:d.contentId,sourceKey:f.kind,phase:'hint',sourceReceiptId:r.id});}


      cursor=page.nextCursor;}while(cursor);}


  }catch{permissions=null;facts.length=0;sources.length=0;}


  return base();


}


export function withPgxVisibility<T>(p:Player,fn:()=>T,fresh=false):T{


  const old=contexts.get(p);if(old&&!fresh)return fn();
  // Capture at the original entry time. Only context construction is read-only;
  // the caller's action runs afterwards with its original transaction semantics.
  const input=isReadProjection()?inputFor(p):withReadProjection(()=>withProjectionScope(p,()=>inputFor(p),true));if(input)contexts.set(p,input);


  try{return fn();}finally{if(old)contexts.set(p,old);else contexts.delete(p);}


}


function publicEnterFor(p:Player,input:PgxVisibilityInput,loc:string):boolean {
  const c=configuration,visits=publicVisits.get(input),d=pgxVisibilityDefinitionFor(input.catalog,loc);
  return !!c?.enabled()&&c.worldId()===input.worldId&&input.player.id===p.id&&!!visits&&d?.kind==='location'&&meetsStageRequirement(p,d.minStage)&&
    (worldIncidentEnabled()&&visits.world.has(loc)||c.competitionsEnabled?.()===true&&visits.competition.has(loc));
}
export function pgxDecision(p:Player,id:string):PgxVisibilityDecision|undefined{

  const input=contexts.get(p);if(!input||!pgxVisibilityDefinitionFor(input.catalog,id))return undefined;

  // The existing scope is one synchronous, read-only snapshot. A fresh visibility

  // context gets its own map; actions and later snapshots never reuse decisions.

  const scoped=memoInProjection(p,decisionMemo,()=>new WeakMap<PgxVisibilityInput,Map<string,PgxVisibilityDecision>>());

  let decisions=scoped?.get(input);

  if(scoped&&!decisions){decisions=new Map();scoped.set(input,decisions);}

  const cached=decisions?.get(id);if(cached)return Object.isFrozen(cached)?cached:{...cached};

  let decision=contentVisibilityFor({...input,contentId:id});
  const visits=publicVisits.get(input),definition=pgxVisibilityDefinitionFor(input.catalog,id);
  if(configuration?.enabled()&&visits&&definition){
    const open=(loc:string)=>worldIncidentEnabled()&&visits.world.has(loc)||configuration?.competitionsEnabled?.()===true&&visits.competition.has(loc);
    const institution=definition.kind==='institution'&&(worldIncidentEnabled()&&visits.worldHosts.has(id)||configuration.competitionsEnabled?.()===true&&visits.competitionHosts.has(id));
    const presentNpc=definition.kind==='npc'&&open(p.loc)&&configuration.packets.some(packet=>packet.npcs[id]?.loc===p.loc);
    // Check for a public route before decoding its stage; absent routes cannot grant access.
    if((definition.kind==='location'&&open(id)||institution||presentNpc)&&meetsStageRequirement(p,definition.minStage))decision={disclosure:p.loc===id?'arrived':'route',access:'allow',reason:null};
  }


  if(decision.disclosure==='hidden'){
    const cache=memoInReadOnlyProjection(p,recoveryViewMemo,()=>new WeakMap<PgxVisibilityInput,Set<string>>());
    let route=cache?.get(input);
    if(!route){route=new Set();const current=contentVisibilityFor({...input,contentId:p.loc});
      if(current.access==='recovery_only'){let loc=p.loc;for(const dir of pgxRecoveryRoute({...input,contentId:p.loc})??[]){loc=LOCATIONS[loc]?.exits[dir]??'';route.add(loc);}}
      cache?.set(input,route);
    }
    if(route.has(id))decision={disclosure:'known',access:'recovery_only',reason:'recovery_only'};
  }
  decisions?.set(id,Object.isFrozen(decision)?decision:{...decision});

  return decision;

}

registerPgxDisclosureOracle({decision:pgxDecision,publicEnter(p,loc){const input=contexts.get(p);return !!input&&publicEnterFor(p,input,loc);},npc(p,id){


  const input=contexts.get(p);if(!input)return false;


  return pgxVisibilityDefinitionFor(input.catalog,id)?pgxDecision(p,id)?.disclosure!=='hidden':configuration?.enabled()===true&&meetsStageRequirement(p,{realm:'golden',layer:1});


},move(p,to){


  const input=contexts.get(p);if(!input)return !to.startsWith('pgx_')&&!p.loc.startsWith('pgx_');


  const current=pgxDecision(p,p.loc);


  if(!input.enabled&&input.recovery.some(r=>r.contentId===p.loc)&&input.recovery.some(r=>r.contentId===to)&&Object.values(LOCATIONS[p.loc]?.exits??{}).includes(to))return true;


  if(current?.access==='recovery_only'){


    const route=pgxRecoveryRoute({...input,contentId:p.loc});return !!route?.length&&LOCATIONS[p.loc]?.exits[route[0]!]===to;


  }


  return !to.startsWith('pgx_')||pgxDecision(p,to)?.access==='allow';


}});





function hiddenTokens(p:Player):string[]{


  const out:string[]=[];


  for(const packet of PGX_WORLD_EVENTS)if(!meetsStageRequirement(p,packet.meta.minStage))out.push(packet.template.id,packet.template.triggerFact,packet.template.id+'_recovering',packet.template.title,...Object.values(packet.template.consequences).flatMap(c=>c.facts));


  for(const content of HIDDEN_CONTENTS)if(pgxDecision(p,content.institution.id)?.disclosure==='hidden')out.push(content.institution.id,content.institution.id==='pgx_wuxiang'?'无相门':'归藏世家');


  for(const d of configuration?.extraDefinitions??[])if(pgxDecision(p,d.contentId)?.disclosure==='hidden')out.push(d.contentId);


  for(const packet of configuration?.packets??[])for(const d of packet.visibility)if(pgxDecision(p,d.contentId)?.disclosure==='hidden')out.push(d.contentId,...(d.contentId===packet.institution.id?[packet.name]:[]));


  // One pure token assembly may visit the same location through many NPCs.
  // The local map dies before return; no permission survives a request or a player change.
  const places=new Map<string,{advanced:boolean;allowed:boolean}>();
  const place=(id:string)=>{
    let value=places.get(id);
    if(!value){value={advanced:!!advancedLocationStage(id),allowed:advancedDisclosureAllowed(p,id)};places.set(id,value);}
    return value;
  };
  for(const [id,l]of Object.entries(LOCATIONS))if((place(id).advanced||id.startsWith('pgx_'))&&!place(id).allowed){out.push(id,l.name);}


  const visibleNames=new Set<string>();
  for(const [id,n]of Object.entries(NPCS)){
    const visible=pgxNpcVisible(p,id),{allowed,advanced}=place(n.loc);
    if(!visible||((advanced||id.startsWith('pgx_'))&&!allowed))out.push(id,n.name);
    if(visible&&allowed)visibleNames.add(n.name);
  }
  return [...new Set(out)].filter(x=>x.length>1&&!visibleNames.has(x));


}


type HiddenToken={text:string;identifier:boolean};

type HiddenMatcher={pattern:RegExp|null;tokens:readonly HiddenToken[]};

const compiledMatchers=new Map<string,HiddenMatcher>();
/** Exact token-set compilation only; live visibility decisions are still computed each time. */
function compileHidden(tokens:readonly string[]):HiddenMatcher{
  const key=JSON.stringify(tokens);if(key.length>131072)return compileHiddenNow(tokens);
  const prior=compiledMatchers.get(key);if(prior)return prior;
  const result=compileHiddenNow(tokens);if(compiledMatchers.size>=16)compiledMatchers.delete(compiledMatchers.keys().next().value!);compiledMatchers.set(key,result);return result;
}
function compileHiddenNow(tokens:readonly string[]):HiddenMatcher{

  const compiled=tokens.map(text=>({text,identifier:/^[A-Za-z0-9_.:/-]+$/.test(text)}));

  const escape=(text:string)=>text.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');

  const ids=compiled.filter(t=>t.identifier).map(t=>escape(t.text));

  const names=compiled.filter(t=>!t.identifier).map(t=>escape(t.text));

  const alternatives:string[]=[];

  if(ids.length)alternatives.push('(?:^|[^A-Za-z0-9_])(?:'+ids.join('|')+')(?=$|[^A-Za-z0-9_])');

  if(names.length)alternatives.push('(?:'+names.join('|')+')');

  const source=alternatives.join('|');

  // Very large or unsupported patterns retain the original literal matching path.

  if(!source||source.length>65536)return {pattern:null,tokens:compiled};

  try{return {pattern:new RegExp(source),tokens:compiled};}catch{return {pattern:null,tokens:compiled};}

}

/** Entity IDs have token boundaries: a hidden parent ID cannot erase a visible current child. */


function containsHidden(matcher:HiddenMatcher,value:string):boolean{

  if(matcher.pattern)return matcher.pattern.test(value);

  return matcher.tokens.some(({text:token,identifier})=>{

    if(!identifier)return value.includes(token);

    let from=0;for(;;){const at=value.indexOf(token,from);if(at<0)return false;

      if(!/[A-Za-z0-9_]/.test(value[at-1]??'')&&!/[A-Za-z0-9_]/.test(value[at+token.length]??''))return true;

      from=at+token.length;

    }

  });

}

/** Existing audience pagination has already selected/scanned rows; removing rows must not rewind its cursor. */


function hiddenMatcher(p:Player):HiddenMatcher{
  const input=contexts.get(p),scoped=memoInProjection(p,matcherMemo,()=>new WeakMap<PgxVisibilityInput,HiddenMatcher>());
  if(input&&scoped?.has(input))return scoped.get(input)!;
  const matcher=compileHidden(hiddenTokens(p));if(input)scoped?.set(input,matcher);return matcher;
}
export function pgxEventVisible(p:Player,event:{text:string;loc?:string;pgxDisclosure?:unknown}):boolean{

  return inProjectionScope(p,()=>{

    if(event.pgxDisclosure!==undefined){const input=contexts.get(p);if(!input||!pgxDisclosureAllowed(input,event.pgxDisclosure,true))return false;}

    if(event.loc&&!advancedDisclosureAllowed(p,event.loc))return false;

    return !containsHidden(hiddenMatcher(p),event.text);

  });

}

export function pgxProjectedSnapshot<T>(p:Player,value:T):T{


  const tokens=hiddenMatcher(p),seen=new Map<string,boolean>(),bad=(s:string)=>{let found=seen.get(s);if(found===undefined){found=containsHidden(tokens,s);seen.set(s,found);}return found;};


  // A trial node is an opaque instance reference even if its spelling matches a hidden NPC.


  // This exemption is limited to the authenticated current trial's nodeId field.


  const currentNodeIds=new Set<string>();


  if(HIDDEN_CONTENTS.some(c=>c.trial.entryLoc===p.loc)&&configuration)try{


    const trial=readFortuneSnapshot(configuration.worldId(),p.id,Date.now()).trial,node=trial?.run.snapshot.definition.nodes[trial.run.at];if(trial?.status==='active'&&node)currentNodeIds.add(node.id);


  }catch{/* Sealed records get no action exemption. */}


  const preserve=new Set(['items','inventoryView','arts','artsView','pendingView','equip','slots','equipables']);


  function visit(v:unknown,key=''):unknown{


    if(preserve.has(key))return v;


    if(typeof v==='string')return key==='nodeId'&&currentNodeIds.has(v)?v:bad(v)?undefined:v;


    if(Array.isArray(v)){const result:unknown[]=[];for(const x of v){const y=visit(x);if(y!==undefined)result.push(y);}return result;}


    if(!v||typeof v!=='object')return v;


    for(const k of ['id','key','locationId','npcId','factId'])if(typeof (v as Record<string,unknown>)[k]==='string'&&bad((v as Record<string,string>)[k]!))return undefined;


    const out:Record<string,unknown>={};for(const k of Object.keys(v)){if(bad(k)||key==='visited'&&!advancedDisclosureAllowed(p,k))continue;const y=visit((v as Record<string,unknown>)[k],k);if(y!==undefined)out[k]=y;}


    return out;


  }


  return visit(value) as T;


}





