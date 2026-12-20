/** Pure M5 rehearsal/host adapter. Runtime must admit via a published BALANCE policy,
 * then atomically persist the returned player, events, proof and run. Never a new Action endpoint. */
import {performAction} from '../actions.ts';
import {alchemyRecord} from '../alchemy.ts';
import {ALCHEMY,ALCHEMY_MASTERY,type AlchemyRecipeDef} from '../data/alchemy.ts';
import {itemCount} from '../store.ts';
import {freezePgxData} from '../data/post-golden/gear.ts';
import {CRAFT_GRADING,type CraftCompetitionPolicy} from '../data/competitions/craft.ts';
import {idOk,uint,requireThat} from './policy.ts';
import type {Action,GameState} from '../types.ts';
export interface CraftProof {
  ownerId:string;competitionId:string;seasonNo:number;entryId:string;batchIndex:number;alchemySeq:number;
  recipeId:string;recipeRevision:string;outcome:'failed'|'ordinary'|'fine';
  consumed:{stones:number;items:readonly {name:string;n:number}[]};producedItem:string|null;sourceEventId:string;
}
export interface CraftCompetitionRun {
  version:1;worldId:string;ownerId:string;competitionId:string;seasonNo:number;entryId:string;revision:number;
  policy:CraftCompetitionPolicy;proofs:readonly CraftProof[];closed:boolean;
}
function recipeFor(policy:CraftCompetitionPolicy):AlchemyRecipeDef {
  const recipe=policy.recipeSnapshot??ALCHEMY.recipes.find(r=>r.id===policy.recipeId);
  requireThat(policy.version===1&&policy.kind==='alchemy_three_batches'&&[policy.id,policy.rewardPolicyId].every(idOk)&&
    (policy.recipeSnapshot?policy.recipeSnapshot.id===policy.recipeId:idOk(policy.recipeRevision)&&policy.recipeRevision===ALCHEMY.revision),'unknown_craft_policy');
  requireThat(recipe&&['heal','qi'].includes(recipe.use)&&(!recipe.dailyCap||recipe.dailyCap>=3),'unsupported_craft_topic');return recipe;
}
/** Explicit host-supplied policy is for assembly/rehearsal; production catalogue separately publishes reviewed topics. */
export function prepareCraftRun(input:Omit<CraftCompetitionRun,'version'|'revision'|'proofs'|'closed'>):CraftCompetitionRun {
  const recipe=recipeFor(input.policy);requireThat(input.policy.recipeRevision===ALCHEMY.revision&&JSON.stringify(recipe)===JSON.stringify(ALCHEMY.recipes.find(r=>r.id===input.policy.recipeId)),'unknown_craft_policy');requireThat([input.worldId,input.ownerId,input.competitionId,input.entryId].every(idOk)&&uint(input.seasonNo),'invalid_craft_identity');
  return freezePgxData({...structuredClone(input),policy:{...structuredClone(input.policy),recipeSnapshot:structuredClone(recipe)},version:1,revision:0,proofs:[],closed:false});
}
function validateRun(r:CraftCompetitionRun):void {
  recipeFor(r.policy);requireThat(r.version===1&&[r.worldId,r.ownerId,r.competitionId,r.entryId].every(idOk)&&uint(r.seasonNo)&&uint(r.revision)&&typeof r.closed==='boolean'&&Array.isArray(r.proofs)&&r.proofs.length<=3,'craft_run_corrupt');
  requireThat(r.revision===r.proofs.length+Number(r.closed),'craft_revision_corrupt');
  const seq=new Set<number>(),events=new Set<string>();
  for(const [i,p] of r.proofs.entries()){
    requireThat(p.ownerId===r.ownerId&&p.competitionId===r.competitionId&&p.seasonNo===r.seasonNo&&p.entryId===r.entryId&&p.batchIndex===i+1&&
      uint(p.alchemySeq)&&(i===0||p.alchemySeq>r.proofs[i-1]!.alchemySeq)&&p.recipeId===r.policy.recipeId&&p.recipeRevision===r.policy.recipeRevision&&Object.hasOwn(CRAFT_GRADING.scores,p.outcome)&&
      idOk(p.sourceEventId)&&!seq.has(p.alchemySeq)&&!events.has(p.sourceEventId),'craft_proof_corrupt');seq.add(p.alchemySeq);events.add(p.sourceEventId);
    const recipe=recipeFor(r.policy);requireThat(JSON.stringify(p.consumed)==JSON.stringify({stones:recipe.fee??0,items:recipe.materials})&&
      p.producedItem===(p.outcome==='failed'?null:p.outcome==='fine'?ALCHEMY_MASTERY.finePrefix+recipe.name:recipe.name),'craft_proof_corrupt');
  }
}
/** Re-open only a trusted Repository row. Digest/CAS and the transaction are the host's responsibilities. */
export function parseCraftRun(raw:string):CraftCompetitionRun {const r=JSON.parse(raw) as CraftCompetitionRun;validateRun(r);return freezePgxData(r);}
export function craftScore(r:CraftCompetitionRun){validateRun(r);return {actualBatches:r.proofs.length,participated:r.proofs.length>0,
  score:r.proofs.reduce((n,p)=>n+CRAFT_GRADING.scores[p.outcome],0),unmade:3-r.proofs.length};}
/** Closed standings only: equal scores share rank; no speed or text quality tiebreak. */
export function craftStandings(runs:readonly CraftCompetitionRun[]){
  requireThat(new Set(runs.map(r=>r.ownerId)).size===runs.length,'duplicate_craft_owner');
  const first=runs[0];requireThat(runs.every(r=>r.closed&&(!first||r.worldId===first.worldId&&r.competitionId===first.competitionId&&r.seasonNo===first.seasonNo&&JSON.stringify(r.policy)===JSON.stringify(first.policy))),'mixed_craft_seasons');
  const rows=runs.map(r=>({ownerId:r.ownerId,...craftScore(r)})).sort((a,b)=>b.score-a.score||a.ownerId.localeCompare(b.ownerId));
  return rows.map(r=>({...r,rank:r.participated?1+rows.filter(x=>x.participated&&x.score>r.score).length:null}));
}
export function planCraftBatch(r:CraftCompetitionRun,input:{worldId:string;state:GameState;action:Action;sourceEventId:string;expectedRevision:number;
  flags:{pgxEnabled:boolean;competitionsEnabled:boolean;craftEnabled:boolean}}){
  validateRun(r);requireThat(input.worldId===r.worldId&&input.state.player.id===r.ownerId,'craft_wrong_owner');
  const before=alchemyRecord(input.state.player);requireThat(before,'alchemy_corrupt');
  requireThat(input.action.type==='alchemy_craft'&&input.action.name===r.policy.recipeId&&idOk(input.sourceEventId),'craft_wrong_action');
  let payload:unknown;try{payload=JSON.parse(input.action.text??'');}catch{throw Error('craft_invalid_action');}
  requireThat(payload&&typeof payload==='object'&&!Array.isArray(payload),'craft_invalid_action');
  const a=payload as Record<string,unknown>;
  requireThat(a.owner===r.ownerId&&uint(a.seq)&&a.revision===r.policy.recipeRevision,'craft_invalid_action');
  const old=r.proofs.find(p=>p.alchemySeq===a.seq||p.sourceEventId===input.sourceEventId);
  if(old){requireThat(old.alchemySeq===a.seq,'craft_source_conflict');return {replay:true as const,run:r,state:input.state,events:[],proof:old};}
  requireThat(input.expectedRevision===r.revision,'stale_craft_revision');
  requireThat(!r.closed&&r.proofs.length<3,'craft_closed');
  requireThat(input.flags.pgxEnabled&&input.flags.competitionsEnabled&&input.flags.craftEnabled,'craft_off');
  requireThat(a.seq===before.seq,'craft_stale_alchemy');
  const recipe=recipeFor(r.policy);requireThat(r.policy.recipeRevision===ALCHEMY.revision&&JSON.stringify(recipe)===JSON.stringify(ALCHEMY.recipes.find(x=>x.id===r.policy.recipeId)),'craft_topic_changed');const state=structuredClone(input.state);
  state.acted=false;
  const result=performAction(state,structuredClone(input.action));
  const after=alchemyRecord(state.player);
  requireThat(after&&after.seq===before.seq+1&&after.receipts.at(-1)?.type==='alchemy_craft'&&after.receipts.at(-1)?.recipe===recipe.id,'craft_not_executed');
  requireThat(input.state.player.stones-state.player.stones===(recipe.fee??0)&&recipe.materials.every(m=>itemCount(input.state.player,m.name)-itemCount(state.player,m.name)===m.n),'craft_cost_mismatch');
  const fine=ALCHEMY_MASTERY.finePrefix+recipe.name,normalDelta=itemCount(state.player,recipe.name)-itemCount(input.state.player,recipe.name),
    fineDelta=itemCount(state.player,fine)-itemCount(input.state.player,fine);
  requireThat([normalDelta,fineDelta].every(n=>n===0||n===1)&&normalDelta+fineDelta<=1,'craft_product_mismatch');
  const outcome=fineDelta?'fine':normalDelta?'ordinary':'failed';
  const proof:CraftProof={ownerId:r.ownerId,competitionId:r.competitionId,seasonNo:r.seasonNo,entryId:r.entryId,batchIndex:r.proofs.length+1,
    alchemySeq:before.seq,recipeId:recipe.id,recipeRevision:r.policy.recipeRevision,outcome,consumed:{stones:recipe.fee??0,items:structuredClone(recipe.materials)},producedItem:fineDelta?fine:normalDelta?recipe.name:null,sourceEventId:input.sourceEventId};
  const run=freezePgxData({...r,revision:r.revision+1,proofs:[...r.proofs,proof]});
  return {replay:false as const,run,state,events:result.events,proof};
}
export function closeCraftRun(r:CraftCompetitionRun){validateRun(r);return r.closed?r:freezePgxData({...r,closed:true,revision:r.revision+1});}
