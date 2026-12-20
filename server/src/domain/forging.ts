/** Pure player production. Only Gateway commit may apply cost/output or turn this into a score. */
import {FORGING_RULE} from './data/forging.ts';
import {parsePgxCraftRecipe,type PgxCraftRecipe} from './sect-crafting.ts';
import {freezePgxData} from './data/post-golden/gear.ts';
export interface ForgeWork {
 version:1;ruleId:string;id:string;worldId:string;ownerId:string;institutionId:string;
 competitionId:string|null;seasonNo:number|null;recipe:PgxCraftRecipe;
 startedReceiptId:string;startedEventId:string;
 steps:readonly {phase:string;choiceId:string;receiptId:string;eventId:string}[];
 endedReceiptId:string|null;endedEventId:string|null;abandoned:boolean;
}
const id=(s:unknown):s is string=>typeof s==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,191}$/.test(s)&&!['__proto__','constructor','prototype'].includes(s);
function demand(v:unknown,code:string):asserts v {if(!v)throw Error(code);}
function validate(w:ForgeWork):void {
 demand(w&&w.version===1&&w.ruleId===FORGING_RULE.id&&[w.id,w.worldId,w.ownerId,w.institutionId,w.startedReceiptId,w.startedEventId].every(id),'forge_corrupt');
 demand(w.competitionId===null?w.seasonNo===null:id(w.competitionId)&&Number.isSafeInteger(w.seasonNo)&&w.seasonNo!>=0,'forge_scope_corrupt');
 const recipe=parsePgxCraftRecipe(w.recipe);demand(recipe.ok&&recipe.value.kind==='gear'&&recipe.value.institutionId===w.institutionId&&recipe.value.minStage.realm==='golden'&&recipe.value.minStage.layer===1,'forge_recipe_corrupt');
 demand(Array.isArray(w.steps)&&w.steps.length<=3&&typeof w.abandoned==='boolean','forge_steps_corrupt');
 const receipts=new Set([w.startedReceiptId]),events=new Set([w.startedEventId]);
 for(const [i,s]of w.steps.entries()){
  const phase=FORGING_RULE.phases[i]!;
  demand(s&&s.phase===phase.id&&phase.choices.some(c=>c.id===s.choiceId)&&id(s.receiptId)&&id(s.eventId)&&!receipts.has(s.receiptId)&&!events.has(s.eventId),'forge_step_corrupt');
  receipts.add(s.receiptId);events.add(s.eventId);
 }
 if(w.abandoned)demand(w.steps.length<3&&id(w.endedReceiptId)&&id(w.endedEventId)&&!receipts.has(w.endedReceiptId)&&!events.has(w.endedEventId),'forge_end_corrupt');
 else if(w.steps.length===3)demand(w.endedReceiptId===w.steps[2]!.receiptId&&w.endedEventId===w.steps[2]!.eventId,'forge_end_corrupt');
 else demand(w.endedReceiptId===null&&w.endedEventId===null,'forge_end_corrupt');
}
export function readForgeWork(raw:unknown):ForgeWork {const w=structuredClone(raw) as ForgeWork;validate(w);return freezePgxData(w);}
export function beginForge(input:Omit<ForgeWork,'version'|'ruleId'|'steps'|'endedReceiptId'|'endedEventId'|'abandoned'>):ForgeWork {
 return readForgeWork({...input,version:1,ruleId:FORGING_RULE.id,steps:[],endedReceiptId:null,endedEventId:null,abandoned:false});
}
export function forgeResult(w:ForgeWork){
 validate(w);const closed=w.abandoned||w.steps.length===3,correct=w.steps.filter((s,i)=>s.choiceId===FORGING_RULE.phases[i]!.correct).length;
 const score=closed&&!w.abandoned?(correct===3?2:correct===2?1:0):0;
 return {closed,correct,score,outcome:!closed?'working' as const:score===2?'finished' as const:score===1?'formed' as const:'failed' as const,
  produced:closed&&score>0?{itemKey:w.recipe.output.itemKey,count:1 as const}:null};
}
export function workForge(w:ForgeWork,choiceId:string,receiptId:string,eventId:string):ForgeWork {
 validate(w);demand(!forgeResult(w).closed,'forge_closed');const phase=FORGING_RULE.phases[w.steps.length]!;
 demand(phase.choices.some(c=>c.id===choiceId),'forge_wrong_phase');
 const steps=[...w.steps,{phase:phase.id,choiceId,receiptId,eventId}];
 return readForgeWork({...w,steps,...(steps.length===3?{endedReceiptId:receiptId,endedEventId:eventId}:{})});
}
export function abandonForge(w:ForgeWork,receiptId:string,eventId:string):ForgeWork {
 validate(w);demand(!forgeResult(w).closed,'forge_closed');return readForgeWork({...w,abandoned:true,endedReceiptId:receiptId,endedEventId:eventId});
}
export function forgeStandings(rows:readonly {ownerId:string;works:readonly ForgeWork[]}[]){
 demand(new Set(rows.map(r=>r.ownerId)).size===rows.length,'duplicate_forge_owner');
 const works=rows.flatMap(r=>r.works),first=works[0];
 for(const r of rows){demand(r.works.length<=3,'too_many_forge_works');for(const w of r.works){validate(w);demand(w.ownerId===r.ownerId&&forgeResult(w).closed&&w.competitionId!==null&&(!first||w.worldId===first.worldId&&w.competitionId===first.competitionId&&w.seasonNo===first.seasonNo&&JSON.stringify(w.recipe)===JSON.stringify(first.recipe)),'mixed_forge_standings');}}
 const seen=new Set<string>();for(const w of works){demand(!seen.has(w.id),'duplicate_forge_work');seen.add(w.id);}
 const scores=rows.map(r=>({ownerId:r.ownerId,participated:r.works.length>0,score:r.works.reduce((n,w)=>n+forgeResult(w).score,0)}));
 return scores.map(r=>({...r,rank:r.participated?1+scores.filter(x=>x.participated&&x.score>r.score).length:null})).sort((a,b)=>(b.score-a.score)||a.ownerId.localeCompare(b.ownerId));
}
