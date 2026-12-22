/** G7-SOURCES author data only. No NPC registration, sect identity, movement or executable capability. */
import { DANXIA_VISITOR } from './ch3-danxia-visitor.ts';
import { SWORD_VISITOR } from './ch3-visitor.ts';
import { CH3_REGIONS, type RegionId } from './ch3-regions.ts';

export const CAUSAL_SOURCE_VERSION = 'ch3-causal-source-v1' as const;
export const CAUSAL_FACT_KEYS = ['clinic_open', 'clinic_sign_completed', 'clinic_register_completed',
  'relay_delivered', 'public_notice_checked', 'public_notice_unconfirmed'] as const;
export type CausalFactKey = typeof CAUSAL_FACT_KEYS[number];
export interface CausalStation { id:string; regionId:RegionId; actorId:string; locationId:string; duty:'public_notice'; }
export interface CausalSeedConfig {
  version:1; id:string; clinicId:string; hostSectId:string; policyVersion:string;
  root:{factKey:'clinic_open'; ownerId:string; locationId:string; consumer:'G5 clinic_open'};
  stations:readonly CausalStation[];
  /** Public authored corridors; not an NPC movement permit or elapsed-time claim. */
  legs:readonly {from:string;to:string;locationIds:readonly string[]}[];
  help:{id:string;work:'check_sign';locationId:string;providerId:string;consumer:'G5 clinic_service report';reward:'none'};
  leads:readonly {id:string;locationId:string;requiredFact:CausalFactKey;consumer:'G7-INVESTIGATE';condition:'original_completed_receipt'|'current_public_notice';absence:'no_finding'}[];
  templates:readonly {id:string;action:'relay_message'|'ask_help'|'investigate_lead';consumer:'G7-RELAY'|'G7-HELP'|'G7-INVESTIGATE';executable:false}[];
  branches:readonly {id:'participate'|'withhold'|'absent';rootFact:'clinic_open';playerRequired:boolean;
    sourceFacts:readonly CausalFactKey[];templateIds:readonly string[];result:'receipt_verified'|'public_only_unconfirmed'|'public_duty_recheck'}[];
}

const data:CausalSeedConfig={
  version:1,id:'public_clinic_sign_relay',clinicId:DANXIA_VISITOR.id,hostSectId:DANXIA_VISITOR.hostSectId,policyVersion:'g7-public-notice-v1',
  root:{factKey:'clinic_open',ownerId:DANXIA_VISITOR.staff.medical.id,locationId:DANXIA_VISITOR.service.id,consumer:'G5 clinic_open'},
  stations:[
    {id:'marsh',regionId:'qinglan_marsh',actorId:DANXIA_VISITOR.staff.reception.id,locationId:DANXIA_VISITOR.outer.id,duty:'public_notice'},
    {id:'trade',regionId:'qinglan_trade',actorId:'huzhanggui',locationId:'yj_jie',duty:'public_notice'},
    {id:'foothills',regionId:'qinglan_foothills',actorId:'wangzhanggui',locationId:'jiushi',duty:'public_notice'},
    {id:'peaks',regionId:'qinglan_peaks',actorId:SWORD_VISITOR.attendant.id,locationId:SWORD_VISITOR.outer.id,duty:'public_notice'}
  ],
  legs:[
    {from:'marsh',to:'trade',locationIds:[DANXIA_VISITOR.outer.id,'ch3_marsh_ferry','ch3_trade_post','yj_shangdao','yj_kou','yj_jie']},
    {from:'trade',to:'foothills',locationIds:['yj_jie','yj_kou','dongyi','guandao','zhenzhong','jiushi']},
    {from:'foothills',to:'peaks',locationIds:['jiushi','zhenzhong','beimen','shanxia','qy_zhulin','qy_qiaojing','qy_songlin','cl_kou','cl_gudao',SWORD_VISITOR.outer.id]}
  ],
  help:{id:'clinic_check_sign',work:'check_sign',locationId:DANXIA_VISITOR.outer.id,providerId:DANXIA_VISITOR.staff.medical.id,consumer:'G5 clinic_service report',reward:'none'},
  leads:[
    {id:'original_sign_receipt',locationId:DANXIA_VISITOR.outer.id,requiredFact:'clinic_sign_completed',consumer:'G7-INVESTIGATE',condition:'original_completed_receipt',absence:'no_finding'},
    {id:'public_board_recheck',locationId:DANXIA_VISITOR.service.id,requiredFact:'clinic_open',consumer:'G7-INVESTIGATE',condition:'current_public_notice',absence:'no_finding'}
  ],
  templates:[
    {id:'relay_public_notice',action:'relay_message',consumer:'G7-RELAY',executable:false},
    {id:'help_original_sign_work',action:'ask_help',consumer:'G7-HELP',executable:false},
    {id:'inspect_original_receipt',action:'investigate_lead',consumer:'G7-INVESTIGATE',executable:false},
    {id:'recheck_public_board',action:'investigate_lead',consumer:'G7-INVESTIGATE',executable:false}
  ],
  branches:[
    {id:'participate',rootFact:'clinic_open',playerRequired:true,sourceFacts:['clinic_open','clinic_sign_completed'],templateIds:['relay_public_notice','help_original_sign_work','inspect_original_receipt'],result:'receipt_verified'},
    {id:'withhold',rootFact:'clinic_open',playerRequired:false,sourceFacts:['clinic_open'],templateIds:['relay_public_notice','recheck_public_board'],result:'public_only_unconfirmed'},
    {id:'absent',rootFact:'clinic_open',playerRequired:false,sourceFacts:['clinic_open'],templateIds:['relay_public_notice','recheck_public_board'],result:'public_duty_recheck'}
  ]
};
function freeze<T>(x:T):T {if(x&&typeof x==='object'){for(const v of Object.values(x))freeze(v);Object.freeze(x);}return x;}
export const PUBLIC_CLINIC_CAUSAL_SEED:Readonly<CausalSeedConfig>=freeze(data);

/** Caller supplies its author catalog; no global registration or sect/member lookup here. */
export function validateCausalSeed(c:CausalSeedConfig,catalog:{locations:Readonly<Record<string,{exits:Readonly<Record<string,string|undefined>>}>>;npcs:Readonly<Record<string,{loc:string}>>}):void {
  const id=(v:unknown)=>typeof v==='string'&&/^[a-z][a-z0-9_]{0,63}$/.test(v);
  if(c.version!==1||![c.id,c.clinicId,c.hostSectId,c.root.ownerId,c.root.locationId].every(id)||!c.policyVersion
    ||c.root.factKey!=='clinic_open'||c.root.consumer!=='G5 clinic_open'||!catalog.locations[c.root.locationId]
    ||catalog.npcs[c.root.ownerId]?.loc!==c.root.locationId||c.stations.length!==4||new Set(c.stations.map(s=>s.id)).size!==4
    ||new Set(c.stations.map(s=>s.regionId)).size!==4||new Set(c.stations.map(s=>s.actorId)).size!==4
    ||c.stations.some(s=>!id(s.id)||!CH3_REGIONS.some(r=>r.id===s.regionId)||!catalog.locations[s.locationId]||catalog.npcs[s.actorId]?.loc!==s.locationId||s.duty!=='public_notice'))throw Error('invalid_causal_seed');
  if(c.legs.length!==3||c.legs.some((leg,i)=>{
    const a=c.stations[i]!,b=c.stations[i+1]!;
    return leg.from!==a.id||leg.to!==b.id||leg.locationIds[0]!==a.locationId||leg.locationIds.at(-1)!==b.locationId
      ||leg.locationIds.length<2||new Set(leg.locationIds).size!==leg.locationIds.length
      ||leg.locationIds.some((loc,j)=>!catalog.locations[loc]||(j>0&&(!Object.values(catalog.locations[leg.locationIds[j-1]!]!.exits).includes(loc)
        ||!Object.values(catalog.locations[loc]!.exits).includes(leg.locationIds[j-1]!))));
  }))throw Error('invalid_causal_route');
  if(c.help.work!=='check_sign'||c.help.reward!=='none'||c.help.consumer!=='G5 clinic_service report'||!catalog.locations[c.help.locationId]||!catalog.npcs[c.help.providerId]
    ||c.templates.length!==4||new Set(c.templates.map(t=>t.id)).size!==4
    ||c.templates.some(t=>t.executable!==false||({relay_message:'G7-RELAY',ask_help:'G7-HELP',investigate_lead:'G7-INVESTIGATE'}[t.action]!==t.consumer))
    ||c.leads.length!==2||new Set(c.leads.map(l=>l.id)).size!==2||c.leads.some(l=>!id(l.id)||!catalog.locations[l.locationId]||!CAUSAL_FACT_KEYS.includes(l.requiredFact)||l.consumer!=='G7-INVESTIGATE'||l.absence!=='no_finding'
      ||(l.condition==='original_completed_receipt'?l.requiredFact!=='clinic_sign_completed':l.condition!=='current_public_notice'||l.requiredFact!=='clinic_open'))
    ||c.branches.length!==3||new Set(c.branches.map(b=>b.id)).size!==3
    ||c.branches.some(b=>!['participate','withhold','absent'].includes(b.id)||b.rootFact!=='clinic_open'||!b.sourceFacts.includes('clinic_open')||b.templateIds.some(id=>!c.templates.some(t=>t.id===id))
      ||(b.id!=='participate'&&(b.playerRequired||b.sourceFacts.some(k=>k!=='clinic_open')))))throw Error('invalid_causal_template');
}
