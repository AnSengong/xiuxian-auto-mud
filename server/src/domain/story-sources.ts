/** Private story evidence projection. No Knowledge/world authority or IO. */
import { parseStoryRecord } from './story-record.ts';
import { parseSealLedger } from './seal/state.ts';
import type { WorldState } from './types.ts';
import type { Player } from './types.ts';
import type { SectConfig } from './data/sects.ts';
import type { StoryPack, StoryContext } from './story-pack.ts';
import { CHAPTER2_STORY_PACK as currentPack } from './data/chapter2-story-pack.ts';
import { STORY_INVESTIGATIONS } from './data/story-investigations.ts';
import { sectConfig } from './data/sects.ts';
import { selectedSectId, accountOf } from './sect-account.ts';
import { isSectMember } from './sect-membership.ts';
import type { GameState } from './types.ts';
import type { RealmRun, RealmNode } from './secret-realm/types.ts';
import { parseRealmRecords } from './realm-records.ts';
import { storyConditionMet } from './story-pack.ts';

// Reviewed producer/consumer boundary. Adding a pack event alone grants no capability.
export const STORY_SOURCES: Readonly<Record<string, readonly string[]>> = {
 leaking_roof:[],handover_bundle:[],saved_meal:[],
 garden_samples:['garden_decline'],mine_samples:['mine_decline'],slow_training:['pool_decline'],
 old_map:['supply_link'],waybill_question:[],town_ledger:['supply_link'],
 mixed_cargo:['market_link'],family_letter:['market_link'],blue_shoe_sighting:['blue_shoes'],
 night_patrol:['ning_support'],ning_truth:['ning_support'],discipline_check:['ning_support'],
 repair_bundle:['repair_trace'],late_light:['repair_failure'],failed_material:['repair_trace','repair_failure'],
 han_cleanup:[],han_confession:['han_admission'],respectful_question:[],
 emergency_handover:[],two_sides:['two_views'],li_purpose:['borrowed_power'],power_records:['borrowed_power'],
 shared_support:[],later_maintenance:[],nine_layer_letter:[],reader_return:[],rival_return:[],
 maintenance_notice:['shared_resolution','maintenance_public'],han_aftercare:['han_accountability'],south_silhouette:['south_hint']
};
export function storyFacts(pack:StoryPack,enabled:readonly string[],history:Readonly<Record<string,string>>):string[]{
 const facts=new Set<string>();
 for(const [id,choice]of Object.entries(history)){
  if(!enabled.includes(id)||!Object.hasOwn(STORY_SOURCES,id))continue;
  const c=pack.events.find(e=>e.id===id)?.choices.find(c=>c.id===choice);
  for(const fact of c?.grants??[])if(STORY_SOURCES[id]!.includes(fact))facts.add(fact);
 }
 return [...facts];
}
/** Legacy migration/realmEvents booleans are qualification, not proof of personal investigation. */
export function storyRealmSources(p:Player,c:SectConfig):(3|6|9)[]{
 const records=parseRealmRecords(p.flags.chapter2?.records);
 return ([3,6,9] as const).filter(gate=>records?.experiences.some(e=>e.gate===gate&&e.completed&&!e.legacy&&
  e.step===(gate===3?3:gate===6?6:4)&&e.choices.length===1&&(e.eventId===`experience:${gate}:completed`||/^[1-9]\d*$/.test(e.eventId))&&
  e.npcId===c.roles[gate===3?'lecturer':'officer']&&e.loc===c.departments[gate===3?'teaching':'office']));
}
/** A validated legacy passage avoids forcing an impossible replay at a lower realm.
 * It grants eligibility only, never a personal experience or a story fact. */
export function storyRealmQualification(p:Player,c:SectConfig):(3|6|9)[]{
 const actual=storyRealmSources(p,c),records=parseRealmRecords(p.flags.chapter2?.records);
 return ([3,6,9] as const).filter(gate=>actual.includes(gate)||gate!==9&&records?.experiences.some(e=>e.gate===gate&&e.legacy&&
  p.realm>gate&&e.completed&&e.step===(gate===3?3:6)&&e.choices.length===0&&e.eventId===`legacy:${gate}`));
}
export function storyStage(pack:StoryPack,ctx:StoryContext,maxStage:number):number{
 let stage=1;
 for(const s of pack.stages){
  if(s.id>maxStage||ctx.realm<s.minRealm)break;
  stage=s.id;
  // Previous completion authorizes the next stage, never mere realm or world phase.
  if(!storyComplete(pack,s.id,ctx))break;
 }
 return stage;
}
const storyComplete=(pack:StoryPack,id:number,ctx:StoryContext)=>storyConditionMet(pack.stages.find(s=>s.id===id)!.complete,ctx);

/** A real winning cleanup is the only producer; never a story choice or a reader. */
export function recordStoryMaintenance(p:Player,c:SectConfig,ruleInstanceId:string,at:number):void {
 const record=parseStoryRecord(p.flags.chapter2?.story);if(record?.blocked||record&&record.ownerId!==p.id)return;
 if(!Number.isSafeInteger(at)||at<0||!ruleInstanceId.startsWith('seal:'+c.id+':cleanup:')||p.loc!==c.departments.backhill)return;
 const r=record??{version:1 as const,ownerId:p.id,accounts:{}};
 const old=r.accounts[c.id];if(old?.maintenance)return;
 r.accounts[c.id]={...old,packId:currentPack.id,packVersion:currentPack.version,history:old?.history??{},maintenance:{ruleInstanceId,loc:p.loc,at}};
 (p.flags.chapter2??={}).story=r;
}
export function storyParticipation(w:WorldState,p:Player,c:SectConfig):boolean {
 const seal=parseSealLedger(w.seal)?.sects[c.id];if((seal?.contrib[p.id]??0)>0)return true;
 const r=parseStoryRecord(p.flags.chapter2?.story),m=r&&!r.blocked&&r.ownerId===p.id?r.accounts[c.id]?.maintenance:undefined;
 return !!m&&m.loc===c.departments.backhill&&m.ruleInstanceId.startsWith('seal:'+c.id+':cleanup:');
}

/** Called only after a validated real secret_step has granted its node harvest.
 * Samples have no fact grants, stage completion, rewards, or AI/Knowledge authority. */
export function recordStoryInvestigation(s:GameState,run:RealmRun,node:RealmNode):string|undefined {
 const p=s.player,c=sectConfig(selectedSectId(p));
 if(!c?.story||!isSectMember(p)||accountOf(p,c.id).economy?.settlement?.stage!==3)return;
 if(p.flags.secretRealm?.run!==run||run.nodes[run.at]!==node||!node.loot.length)return;
 const entry=Object.entries(STORY_INVESTIGATIONS).find(([,v])=>v.realm===run.realm&&(v.nodes as readonly string[]).includes(node.kind));if(!entry)return;
 const record=parseStoryRecord(p.flags.chapter2?.story);if(record?.blocked||record&&record.ownerId!==p.id)return;
 const [key,definition]=entry,r=record??{version:1 as const,ownerId:p.id,accounts:{}},old=r.accounts[c.id];
 if(old?.investigations?.[key])return;
 r.accounts[c.id]={...old,packId:currentPack.id,packVersion:currentPack.version,history:old?.history??{},investigations:{...old?.investigations,[key]:{realmId:run.realm,runId:run.id,node:run.at,loc:p.loc,at:s.now??0}}};
 (p.flags.chapter2??={}).story=r;return definition.text;
}
