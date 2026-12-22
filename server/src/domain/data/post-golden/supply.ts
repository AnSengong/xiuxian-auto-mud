/** Versioned acquisition dependencies; this catalogue does not grant access or register world content. */
import {PGX_MATERIALS,PGX_GEAR,PGX_BOOKS,freezePgxData,pgxItemByKey} from './gear.ts';
import {PGX_ARTS} from './arts.ts';
import {PGX_ENEMIES,PGX_ENEMY_PROFILES} from './enemies.ts';
import {PGX_CRAFT_RECIPES} from './recipes.ts';
import {PGX_HEAD_PACKETS} from './index.ts';
import type {PgxHeadPacket} from '../../sect-referral.ts';
import type {PgxStageReq,Capability} from '../../sect-affiliation.ts';
import {parseCultivationStage,compareCultivation} from '../../cultivation/stage.ts';

export interface PgxSupplyWiring {
  version:1; sourceIds:readonly string[]; craftIds:readonly string[]; learnedArtIds:readonly string[];
  /** Exact templateId@profileSource, never just a shared boss template ID. */
  enemyProfileKeys:readonly string[];
}
export interface PgxSupplyResource {id:string;kind:'material'|'gear'|'book'|'art'|'existing';institutionId:string|null;itemKey:string|null;minStage:PgxStageReq;listPrice:number;transfer:'ordinary'|'earned_manual'|'not_item'}
export interface PgxSupplyProcess {
  id:string;sourceId:string;kind:'supply'|'course'|'craft'|'learn'|'drop'|'hidden_return'|'recognition'|'hidden_study';
  institutionId:string;minStage:PgxStageReq;availability:'wired'|'configured';stable:boolean;hidden:boolean;
  inputs:readonly {resourceId:string;count:number;consume:boolean}[];
  outputs:readonly {resourceId:string;count:number}[];
  permission:{capability:Capability;resourceId:string}|null;
  prerequisiteReceipt:'none'|'recognition'|'real_battle'|'course_objectives'|'return_objectives';
  objectives:readonly {action:string;locationId:string;enemyId:string|null;profileSource:string|null}[];
  cost:{lowStones:number;contribution:number;stamina:number};
  contributionReward:number;quota:{key:string;perWorldDay:number}|null;once:boolean;
}
export interface PgxSupplyGraph {version:1;wiring:PgxSupplyWiring;resources:readonly PgxSupplyResource[];processes:readonly PgxSupplyProcess[];publicInstitutions:readonly string[]}
const stage=(realm:PgxStageReq['realm'],layer:PgxStageReq['layer']):PgxStageReq=>({realm,layer});
const input=(resourceId:string,count:number,consume=true)=>({resourceId,count,consume});
const output=(resourceId:string,count:number)=>({resourceId,count});
const before=(a:PgxStageReq,b:PgxStageReq):boolean=>compareCultivation({version:1,realmId:a.realm,layer:a.layer},{version:1,realmId:b.realm,layer:b.layer})<=0;
const process=(id:string,sourceId:string,kind:PgxSupplyProcess['kind'],institutionId:string,minStage:PgxStageReq,hidden=false):PgxSupplyProcess=>({id,sourceId,kind,institutionId,minStage,availability:'configured',stable:false,hidden,inputs:[],outputs:[],permission:null,prerequisiteReceipt:'none',objectives:[],cost:{lowStones:0,contribution:0,stamina:0},contributionReward:0,quota:null,once:false});
/** Baseline services have no battle dependency. The host declares live profiles and source IDs together. */
export function pgxSupplyBaselineWiring(heads:readonly PgxHeadPacket[]=PGX_HEAD_PACKETS):PgxSupplyWiring{return{version:1,sourceIds:heads.flatMap(h=>[...h.commissions.filter(d=>d.id!==h.firstCommissionId),...h.courses].filter(d=>d.available&&!d.objectives.some(o=>o.action==='battle_win')).map(d=>d.id)),craftIds:[],learnedArtIds:[],enemyProfileKeys:[]};}

export function buildPgxSupplyGraph(heads:readonly PgxHeadPacket[]=PGX_HEAD_PACKETS,wiring:PgxSupplyWiring=pgxSupplyBaselineWiring(heads)):PgxSupplyGraph{
  const publicInstitutions=heads.map(h=>h.institution.id),resources:PgxSupplyResource[]=[...PGX_MATERIALS,...PGX_GEAR,...PGX_BOOKS].map(m=>({id:m.id,kind:m.kind,institutionId:m.institutionId,itemKey:m.itemKey,minStage:m.minStage,listPrice:m.item.price??0,transfer:m.kind==='book'?'earned_manual':'ordinary'}));
  resources.push(...PGX_ARTS.map(a=>({id:a.id,kind:'art' as const,institutionId:a.institutionId,itemKey:null,minStage:a.minStage,listPrice:0,transfer:'not_item' as const})));
  resources.push({id:'existing:item:潮息散',kind:'existing',institutionId:null,itemKey:'潮息散',minStage:stage('nascent',1),listPrice:140,transfer:'ordinary'});
  const processes:PgxSupplyProcess[]=[];
  for(const h of heads)for(const d of [...h.commissions.filter(d=>d.id!==h.firstCommissionId),...h.courses]){
    const course=d.kind==='course',choices=course?[{id:'manual',items:d.rewards,contribution:d.contributionReward}]:d.rewardChoices;
    for(const choice of choices){const p=process(d.id+':'+choice.id,d.id,course?'course':'supply',h.institution.id,d.minStage);
      const battlesWired=d.objectives.filter(o=>o.action==='battle_win').every(o=>!!o.enemyId&&!!o.profileSource&&o.profileSource===o.locationId&&wiring.enemyProfileKeys.includes(o.enemyId+'@'+o.profileSource));
      p.availability=d.available&&wiring.sourceIds.includes(d.id)&&battlesWired?'wired':'configured';p.stable=true;
      p.inputs=d.cost.items.map(i=>input(pgxItemByKey(i.itemKey)?.id??'unresolved:'+i.itemKey,i.count));
      p.outputs=choice.items.map(i=>output(pgxItemByKey(i.itemKey)?.id??'unresolved:'+i.itemKey,i.count));
      p.permission={capability:course?'study':'commission',resourceId:d.id};p.prerequisiteReceipt='course_objectives';
      p.objectives=d.objectives.map(o=>({action:o.action,locationId:o.locationId,enemyId:o.enemyId,profileSource:o.profileSource}));
      // Base search cost is an existing action cost, not a second deduction by this catalogue.
      p.cost={lowStones:d.cost.stones,contribution:d.cost.contribution,stamina:d.cost.stamina+d.baseActivityStamina};p.contributionReward=choice.contribution;
      p.quota=d.dailyLimit===null?null:{key:d.id,perWorldDay:d.dailyLimit};p.once=!d.repeatable;processes.push(p);
    }
  }
  for(const m of PGX_MATERIALS.filter(m=>!publicInstitutions.includes(m.institutionId)))for(const sourceId of m.sources){
    const n=m.minStage.realm==='nascent',p=process(sourceId,sourceId,'hidden_return',m.institutionId,m.minStage,true);p.stable=true;
    p.availability=wiring.sourceIds.includes(sourceId)?'wired':'configured';p.outputs=[output(m.id,2)];p.permission={capability:'commission',resourceId:sourceId};p.prerequisiteReceipt='recognition';
    p.cost.stamina=n?10:8;p.contributionReward=n?24:12;p.quota={key:sourceId,perWorldDay:1};processes.push(p);
  }
  for(const b of PGX_BOOKS.filter(b=>!publicInstitutions.includes(b.institutionId))){
    const recognition=b.minStage.realm==='golden',sourceId=b.sources[0]!,p=process(sourceId+(recognition?':recognition':':book_award'),sourceId,recognition?'recognition':'hidden_study',b.institutionId,b.minStage,true);
    p.outputs=[output(b.id,1)];p.once=true;p.prerequisiteReceipt=recognition?'real_battle':'return_objectives';p.availability=wiring.sourceIds.includes(p.id)?'wired':'configured';
    if(!recognition){const mat=PGX_MATERIALS.find(m=>m.institutionId===b.institutionId&&m.minStage.realm==='nascent')!;p.inputs=[input(mat.id,2)];p.cost={lowStones:120,contribution:144,stamina:10};p.permission={capability:'study',resourceId:b.artId!};}
    processes.push(p);
  }
  for(const r of PGX_CRAFT_RECIPES){const p=process('craft:'+r.id,r.id,'craft',r.institutionId,r.minStage,!publicInstitutions.includes(r.institutionId));p.stable=true;
    p.availability=wiring.craftIds.includes(r.id)?'wired':'configured';p.inputs=r.cost.items.map((i,index)=>input(r.materialIds[index]!,i.count));p.outputs=[output(r.output.contentId??'existing:item:'+r.output.itemKey,r.output.count)];
    p.permission={capability:'craft',resourceId:r.id};p.cost={lowStones:r.cost.stones,contribution:r.cost.contribution,stamina:r.cost.stamina};processes.push(p);
  }
  for(const a of PGX_ARTS){const p=process('learn:'+a.id,a.id,'learn',a.institutionId,a.minStage,!publicInstitutions.includes(a.institutionId));p.stable=true;p.once=true;
    p.availability=wiring.learnedArtIds.includes(a.id)?'wired':'configured';p.inputs=[input(a.bookId,1,false)];p.outputs=[output(a.id,1)];p.permission={capability:'study',resourceId:a.id};processes.push(p);
  }
  for(const e of PGX_ENEMIES.filter(e=>e.materialIds.length))for(const profile of PGX_ENEMY_PROFILES.filter(p=>p.templateId===e.id)){
    const profileKey=e.id+'@'+profile.profileSource,p=process('drop:'+profileKey,e.id,'drop',e.institutionId,profile.stage);p.outputs=e.materialIds.map(id=>output(id,e.dropQuantity));
    p.availability=wiring.enemyProfileKeys.includes(profileKey)?'wired':'configured';p.prerequisiteReceipt='real_battle';p.objectives=[{action:'battle_win',locationId:profile.profileSource,enemyId:e.id,profileSource:profile.profileSource}];processes.push(p);
  }
  return freezePgxData({version:1,wiring:structuredClone(wiring),resources,processes,publicInstitutions});
}

export function stablePgxSourcesFor(resourceId:string,stageReq:PgxStageReq,graph:PgxSupplyGraph=PGX_SUPPLY_GRAPH):readonly PgxSupplyProcess[]{return graph.processes.filter(p=>p.availability==='wired'&&p.stable&&!p.hidden&&p.inputs.length===0&&before(p.minStage,stageReq)&&p.outputs.some(o=>o.resourceId===resourceId));}
/** These are acquisition edges only. Selling and currency circulation are audited separately, never treated as world-unlock prerequisites. */
export function auditPgxSupplyGraph(graph:PgxSupplyGraph):readonly string[]{
  const errors:string[]=[],resources=new Map(graph.resources.map(r=>[r.id,r])),edges=new Map<string,Set<string>>();
  if(resources.size!==graph.resources.length)errors.push('duplicate_resource');if(new Set(graph.processes.map(p=>p.id)).size!==graph.processes.length)errors.push('duplicate_process');
  const validStage=(s:PgxStageReq)=>!!parseCultivationStage({version:1,realmId:s.realm,layer:s.layer});
  for(const r of graph.resources)if(!validStage(r.minStage))errors.push('invalid_stage:'+r.id);
  for(const p of graph.processes){if(!validStage(p.minStage)||![p.cost.lowStones,p.cost.contribution,p.cost.stamina,p.contributionReward].every(n=>Number.isSafeInteger(n)&&n>=0))errors.push('invalid_cost_or_stage:'+p.id);
    for(const ref of [...p.inputs,...p.outputs])if(!resources.has(ref.resourceId)||!Number.isSafeInteger(ref.count)||ref.count<=0)errors.push('invalid_ref:'+p.id+':'+ref.resourceId);
    for(const i of p.inputs)for(const o of p.outputs){if(!edges.has(i.resourceId))edges.set(i.resourceId,new Set());edges.get(i.resourceId)!.add(o.resourceId);}
    if(!p.hidden&&p.kind==='craft')for(const i of p.inputs)if(!stablePgxSourcesFor(i.resourceId,p.minStage,graph).some(s=>s.institutionId===p.institutionId))errors.push('unstable_public_input:'+p.id+':'+i.resourceId);
    if(!p.hidden&&p.kind==='learn')for(const i of p.inputs)if(!stablePgxSourcesFor(i.resourceId,p.minStage,graph).some(s=>s.institutionId===p.institutionId&&s.kind==='course'))errors.push('unstable_public_manual:'+p.id);
  }
  for(const r of graph.resources.filter(r=>r.kind==='material'&&r.institutionId&&graph.publicInstitutions.includes(r.institutionId)))if(!stablePgxSourcesFor(r.id,r.minStage,graph).length)errors.push('unreachable_public_material:'+r.id);
  const visiting=new Set<string>(),done=new Set<string>();function visit(id:string){if(visiting.has(id)){errors.push('resource_cycle:'+id);return;}if(done.has(id))return;visiting.add(id);for(const next of edges.get(id)??[])visit(next);visiting.delete(id);done.add(id);}for(const id of resources.keys())visit(id);
  return [...new Set(errors)];
}
export const PGX_SUPPLY_ECONOMY=freezePgxData({currency:'low_stone',ordinarySale:'existing_sell_half_list_price',materialOrigin:'committed_objective_or_winning_battle_receipt',contributionOrigin:'same_institution_objective_reward',contributionSpend:'available_only_total_never_decreases',craftSink:'all_materials_and_low_stones_and_available_contribution',manualTransfer:'13_new_manuals_cannot_sell_give_trade',replay:'same_business_receipt_never_mints_twice'} as const);
export const PGX_SUPPLY_GRAPH:PgxSupplyGraph=buildPgxSupplyGraph();
