/** PGX-DUNGEON-RULE-01. v2 is opt-in; v1 registry, formulas and flags are untouched.
 * Pure reducer returns a state + effect plan. Repository caller commits BOTH atomically.
 * Battle winners are generated here by resolveRound; no winner/proof is accepted in an operation.
 */
import {consumableAbilityId} from '../battle/command-id.ts';
import {createHash} from 'node:crypto';
import {createBattle,resolveRound,planEnemyIntent,validateContent} from '../battle/engine.ts';
import type {BattleContent,BattleState,Command,Unit} from '../battle/types.ts';
import {ENEMY_MOVES,BRUTE_EVERY,REGEN_BELOW,GRIND_CHANCE,SWIFT_CHANCE} from '../data/enemy-battle.ts';
import {parseCultivationStage} from '../cultivation/stage.ts';
import {meetsStageRequirement} from '../cultivation/stage-access.ts';
import type {PlayerStageInput} from '../cultivation/player-stage.ts';
import {resolvePgxAccess,type PgxAccessContext} from '../sect-permissions.ts';
import type {AdvancedCost,AdvancedDelta,AdvancedEnemyProfile,AdvancedEntrySeal,AdvancedEntrySnapshot,AdvancedNode,AdvancedOperation,AdvancedRealmDefinition,AdvancedRealmRun,AdvancedResult,AdvancedReward} from './advanced-types.ts';
export type * from './advanced-types.ts';
const emptyCost=():AdvancedCost=>({stones:0,stamina:0,items:[]});
const emptyReward=():AdvancedReward=>({stones:0,items:[]});
const emptyDelta=():AdvancedDelta=>({cost:emptyCost(),reward:emptyReward(),factId:null,terminal:null});
const int=(n:unknown,min=0):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=min;
const id=(s:unknown):s is string=>typeof s==='string'&&/^[A-Za-z0-9][A-Za-z0-9_:/.-]{0,191}$/.test(s);
const plain=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x)&&[Object.prototype,null].includes(Object.getPrototypeOf(x));
function jsonSafe(x:unknown,depth=0):boolean{
  if(depth>32)return false;
  if(x===null||typeof x==='string'||typeof x==='boolean')return true;
  if(typeof x==='number')return Number.isFinite(x);
  if(!Array.isArray(x)&&!plain(x))return false;
  const fields=Object.getOwnPropertyDescriptors(x);
  return Reflect.ownKeys(x).every(k=>typeof k==='string'&&'value'in fields[k]!&&(k==='length'||jsonSafe(fields[k]!.value,depth+1)));
}
function stageValid(raw:unknown):boolean{
  if(!plain(raw)||Object.keys(raw).sort().join()!=='layer,realm')return false;
  return ['golden','nascent','spirit'].includes(raw.realm as string)&&!!parseCultivationStage({version:1,realmId:raw.realm,layer:raw.layer});
}
function itemsValid(items:unknown):items is AdvancedCost['items']{
  return Array.isArray(items)&&items.length<=64&&items.every(x=>plain(x)&&typeof x.itemKey==='string'&&x.itemKey.length>0&&x.itemKey.length<=100&&int(x.n,1))&&new Set(items.map(x=>x.itemKey)).size===items.length;
}
function costValid(x:unknown):x is AdvancedCost{return plain(x)&&int(x.stones)&&int(x.stamina)&&itemsValid(x.items);}
function rewardValid(x:unknown):x is AdvancedReward{return plain(x)&&int(x.stones)&&itemsValid(x.items);}
function unitValid(u:unknown,side:'player'|'enemy'):u is Unit{
  if(!plain(u)||u.side!==side||!id(u.id)||typeof u.name!=='string')return false;
  for(const k of ['hp','hpMax','mp','mpMax','atk','magic','def','res'])if(!int(u[k],k==='hpMax'?1:0))return false;
  if((u.hp as number)>(u.hpMax as number)||(u.mp as number)>(u.mpMax as number))return false;
  return ['acc','eva','flee'].every(k=>typeof u[k]==='number'&&Number.isFinite(u[k]))&&plain(u.dmg)&&int(u.dmg.variance)&&typeof u.dmg.bias==='number'&&int(u.dmg.min)
    &&plain(u.affinity)&&Array.isArray(u.abilities)&&u.abilities.every(id)&&plain(u.items)&&Object.values(u.items).every(n=>int(n))
    &&plain(u.cooldowns)&&Object.values(u.cooldowns).every(n=>int(n))&&Array.isArray(u.statuses)&&Array.isArray(u.shields)&&plain(u.immuneUntil)&&typeof u.auto==='boolean';
}
function cleanUnit(u:Unit):boolean{return !u.statuses.length&&!u.shields.length&&!Object.keys(u.cooldowns).length&&!Object.keys(u.immuneUntil).length&&!u.auto&&u.lastCommand===undefined;}
function contentOf(d:AdvancedRealmDefinition,profile?:AdvancedEnemyProfile):BattleContent{
  return{abilities:new Map(d.abilities.map(a=>[a.id,a])),statuses:new Map(d.statuses.map(s=>[s.id,s])),
    enemyPolicy:(s,rand)=>{
      if(!profile)return{t:'attack'};
      const e=s.enemy,has=(mv:string)=>e.abilities.includes(mv)&&!(e.cooldowns[mv]>0),styles=profile.styles;
      if(e.statuses.some(x=>x.id==='charging')&&has(ENEMY_MOVES.smash))return{t:'ability',id:ENEMY_MOVES.smash};
      if(styles.includes('regen')&&e.hp<e.hpMax*REGEN_BELOW&&has(ENEMY_MOVES.lick))return{t:'ability',id:ENEMY_MOVES.lick};
      if(styles.includes('brute')&&s.round%BRUTE_EVERY===0&&has(ENEMY_MOVES.charge))return{t:'ability',id:ENEMY_MOVES.charge};
      const move=profile.grindMove==='mist'?ENEMY_MOVES.mist:ENEMY_MOVES.venom;
      if(styles.includes('grind')&&rand()<GRIND_CHANCE&&has(move))return{t:'ability',id:move};
      if(styles.includes('swift')&&rand()<SWIFT_CHANCE&&has(ENEMY_MOVES.flurry))return{t:'ability',id:ENEMY_MOVES.flurry};
      return{t:'attack'};
    }};
}
export function validateAdvancedRealm(d:AdvancedRealmDefinition):string[]{
  try{return validateDefinition(d);}catch{return['invalid_definition'];}
}
function validateDefinition(d:AdvancedRealmDefinition):string[]{
  if(!jsonSafe(d)||!plain(d))return['invalid_definition'];
  const out:string[]=[];
  if(d.version!==2||!id(d.contentVersion)||!id(d.id)||!id(d.institutionId)||!id(d.entryLoc))out.push('invalid_identity');
  if(!stageValid(d.minStage)||!['daily','story','hidden'].includes(d.kind))out.push('invalid_stage_or_kind');
  if(!int(d.dailyLimit,1)||d.dailyLimit>10||!costValid(d.entryCost)||d.entryCost.stones<1||d.entryCost.stamina<1||!int(d.stepStamina,1)||!int(d.maxRounds,1)||d.maxRounds>60)out.push('invalid_cost_or_limit');
  if(!Array.isArray(d.nodes)||d.nodes.length<4||d.nodes.length>8)return[...out,'invalid_nodes'];
  if(new Set(d.nodes.map(n=>n.id)).size!==d.nodes.length)out.push('duplicate_node');
  if(!Array.isArray(d.abilities)||!Array.isArray(d.statuses))return[...out,'missing_battle_content'];
  if(!plain(d.consumables)||Object.values(d.consumables).some(e=>!plain(e)||!int(e.heal)||!int(e.mp)||(e.heal===0&&e.mp===0)))out.push('invalid_consumables');
  if(new Set(d.abilities.map(a=>a.id)).size!==d.abilities.length||new Set(d.statuses.map(s=>s.id)).size!==d.statuses.length)out.push('duplicate_battle_content');
  try{out.push(...validateContent(contentOf(d)));}catch{out.push('invalid_battle_content');}
  for(const n of d.nodes as readonly AdvancedNode[]){
    if(!id(n.id)||!rewardValid(n.reward)){out.push('invalid_node');continue;}
    if(d.kind==='hidden'&&(n.reward.stones>0||n.reward.items.length))out.push('hidden_node_reward_forbidden');
    if(n.kind==='battle'){
      const e=n.enemy;
      if(!e||!id(e.templateId)||e.profileSource!==d.id||!stageValid(e.stage)||!unitValid(e.unit,'enemy')||!cleanUnit(e.unit))out.push('invalid_enemy_profile');
      else if(e.unit.abilities.some((a:string)=>!d.abilities.some(k=>k.id===a)))out.push('unknown_enemy_ability');
      if(!Array.isArray(e?.styles)||e.styles.some((s:string)=>!['brute','grind','regen','swift'].includes(s))||e.styles.includes('grind')&&!['venom','mist'].includes(e.grindMove!))out.push('invalid_enemy_style');
    }else if(n.kind==='spring'){
      if(typeof n.ratio!=='number'||n.ratio<=0||n.ratio>.5)out.push('invalid_spring');
    }else if(n.kind==='evidence'){
      if(!id(n.factId))out.push('invalid_fact');
    }else if(n.kind==='choice'){
      if(!Array.isArray(n.choices)||n.choices.length<2||n.choices.length>4||new Set(n.choices.map((c:Extract<AdvancedNode,{kind:'choice'}>['choices'][number])=>c.id)).size!==n.choices.length)out.push('invalid_choices');
      else for(const c of n.choices)if(!id(c.id)||!costValid(c.cost)||!['advance','fail'].includes(c.outcome)||c.factId!==null&&!id(c.factId))out.push('invalid_choice');
    }else out.push('unknown_node_kind');
  }
  if(d.nodes.at(-1)?.kind!=='battle')out.push('final_battle_required');
  return [...new Set(out)];
}
export function advancedSnapshotHash(s:AdvancedEntrySnapshot):string{
  if(!jsonSafe(s))throw Error('invalid_snapshot');return createHash('sha256').update(JSON.stringify(s)).digest('hex');
}
function init(s:AdvancedEntrySnapshot):AdvancedRealmRun{
  const player=structuredClone(s.player);
  for(const m of s.definition.entryCost.items)if(Object.hasOwn(player.items,m.itemKey))player.items[m.itemKey]=Math.max(0,player.items[m.itemKey]!-m.n);
  return{v:2,snapshot:structuredClone(s),revision:0,at:0,status:'active',player,battle:null,battleId:null,operations:[],receipts:[],spent:structuredClone(s.definition.entryCost),earned:emptyReward()};
}
export function createAdvancedRealmRun(input:{snapshot:AdvancedEntrySnapshot;access:PgxAccessContext;player:PlayerStageInput;
  enabled:boolean;busy:boolean;locationId:string;runsToday:number;alreadyCleared:boolean;available:AdvancedCost}):
  {ok:true;run:AdvancedRealmRun;seal:AdvancedEntrySeal;delta:AdvancedDelta}|{ok:false;code:string}{
  const {snapshot:s,access:a}=input;const d=s?.definition;
  if(validateAdvancedRealm(d).length||!jsonSafe(s))return{ok:false,code:'invalid_definition'};
  if(![s.worldId,s.ownerId,s.entryReceiptId,s.id,s.entryAnchor,s.grantId].every(id)||!int(s.seed)||s.seed>0xffffffff||!int(s.day)||!int(s.grantRevision)||!unitValid(s.player,'player')||!cleanUnit(s.player)||s.player.id!==s.ownerId||s.player.hp<=1)return{ok:false,code:'invalid_snapshot'};
  if(a.ownerId!==s.ownerId||a.worldId!==s.worldId)return{ok:false,code:'owner_mismatch'};
  if(!input.enabled)return{ok:false,code:'feature_off'};
  if(input.busy||input.locationId!==d.entryLoc||s.entryAnchor!==input.locationId)return{ok:false,code:'entry_unavailable'};
  if(!meetsStageRequirement(input.player,d.minStage))return{ok:false,code:'stage_denied'};
  if(!int(input.runsToday)||input.runsToday>=d.dailyLimit||d.kind==='story'&&input.alreadyCleared)return{ok:false,code:'entry_limit'};
  const grant=resolvePgxAccess(a,d.institutionId,'dungeon',d.id,{grantId:s.grantId,grantRevision:s.grantRevision});
  if(!grant.allowed)return{ok:false,code:grant.code};
  if(!affords(input.available,d.entryCost))return{ok:false,code:'insufficient_resources'};
  const run=init(s);return{ok:true,run,seal:{worldId:s.worldId,ownerId:s.ownerId,entryReceiptId:s.entryReceiptId,snapshotHash:advancedSnapshotHash(s)},delta:{...emptyDelta(),cost:structuredClone(d.entryCost)}};
}
function sumItems(a:AdvancedCost['items'],b:AdvancedCost['items']){const m=new Map(a.map(x=>[x.itemKey,x.n]));for(const x of b)m.set(x.itemKey,(m.get(x.itemKey)??0)+x.n);return [...m].map(([itemKey,n])=>({itemKey,n}));}
function addCost(a:AdvancedCost,b:AdvancedCost):AdvancedCost{return{stones:a.stones+b.stones,stamina:a.stamina+b.stamina,items:sumItems(a.items,b.items)};}
function addReward(a:AdvancedReward,b:AdvancedReward):AdvancedReward{return{stones:a.stones+b.stones,items:sumItems(a.items,b.items)};}
function affords(b:AdvancedCost,c:AdvancedCost):boolean{return costValid(b)&&b.stones>=c.stones&&b.stamina>=c.stamina&&c.items.every(x=>(b.items.find(y=>y.itemKey===x.itemKey)?.n??0)>=x.n);}
function recordNode(run:AdvancedRealmRun,node:AdvancedNode,passed:boolean,delta:AdvancedDelta,factId:string|null){
  const reward=passed?structuredClone(node.reward):emptyReward();delta.reward=reward;delta.factId=passed?factId:null;
  run.receipts=[...run.receipts,{nodeId:node.id,revision:run.revision+1,result:passed?'passed':'failed',reward,factId:delta.factId}];
  run.earned=addReward(run.earned,reward);
  if(passed){run.at++;if(run.at===run.snapshot.definition.nodes.length)run.status='cleared';}else run.status='failed';
}
function operationValid(o:AdvancedOperation):boolean{
  if(!jsonSafe(o)||!plain(o)||!int(o.revision))return false;
  const allowed:Record<string,string[]>={step:['kind','revision','nodeId','choiceId'],battle:['kind','revision','nodeId','battleId','round','command'],use:['kind','revision','itemKey'],leave:['kind','revision','reason']};
  if(!allowed[o.kind]||Object.keys(o).some(k=>!allowed[o.kind]!.includes(k)))return false;
  if(o.kind==='step')return id(o.nodeId)&&(o.choiceId===undefined||id(o.choiceId));
  if(o.kind==='leave')return ['player','feature_off'].includes(o.reason);
  if(o.kind==='use')return typeof o.itemKey==='string'&&!!o.itemKey;
  if(!id(o.nodeId)||!id(o.battleId)||!int(o.round,1)||!plain(o.command))return false;
  return o.command.t==='ability'?Object.keys(o.command).sort().join()==='id,t'&&(id(o.command.id)||consumableAbilityId(o.command.id)):['attack','defend','flee','auto'].includes(o.command.t)&&Object.keys(o.command).join()==='t';
}
/** Internal replay excludes caller resource checks; effects were committed alongside each recorded operation. */
function reduce(previous:AdvancedRealmRun,operation:AdvancedOperation):AdvancedResult{
  if(!operationValid(operation))return{ok:false,code:'invalid_operation'};
  if(previous.status!=='active')return{ok:false,code:'terminal'};
  if(operation.revision!==previous.revision)return{ok:false,code:'revision_conflict'};
  const run=structuredClone(previous),d=run.snapshot.definition,node=d.nodes[run.at],delta=emptyDelta();
  if(!node)return{ok:false,code:'invalid_node'};
  if(operation.kind==='leave'){
    if(run.battle&&operation.reason==='player')return{ok:false,code:'battle_active'};
    if(run.battle)run.player=structuredClone(run.battle.player);
    run.battle=null;run.battleId=null;run.status='left';
  }else if(operation.kind==='use'){
    if(run.battle)return{ok:false,code:'battle_active'};
    if((run.player.items[operation.itemKey]??0)<1)return{ok:false,code:'item_missing'};
    const effect=d.consumables[operation.itemKey];if(!effect)return{ok:false,code:'item_effect_missing'};
    run.player.items[operation.itemKey]!--;
    run.player.hp=Math.min(run.player.hpMax,run.player.hp+effect.heal);run.player.mp=Math.min(run.player.mpMax,run.player.mp+effect.mp);
    delta.cost.items=[{itemKey:operation.itemKey,n:1}];
  }else if(operation.nodeId!==node.id)return{ok:false,code:'node_conflict'};
  else if(operation.kind==='step'){
    if(run.battle)return{ok:false,code:'battle_active'};
    delta.cost.stamina=d.stepStamina;
    if(node.kind!=='choice'&&operation.choiceId!==undefined)return{ok:false,code:'unexpected_choice'};
    if(node.kind==='battle'){
      const unit=structuredClone(node.enemy.unit);unit.id=`pgx:${run.snapshot.id}:${run.at}:${node.enemy.templateId}`;
      run.battleId=`pgx:${run.snapshot.id}:${run.at}`;
      run.battle=planEnemyIntent(createBattle(run.player,unit,{lethal:false,allowFlee:true,maxRounds:d.maxRounds},(run.snapshot.seed+run.at*100003)>>>0),contentOf(d,node.enemy));
    }else if(node.kind==='spring'){
      run.player.hp=Math.min(run.player.hpMax,run.player.hp+Math.ceil(run.player.hpMax*node.ratio));run.player.mp=Math.min(run.player.mpMax,run.player.mp+Math.ceil(run.player.mpMax*node.ratio));recordNode(run,node,true,delta,null);
    }else if(node.kind==='evidence')recordNode(run,node,true,delta,node.factId);
    else{
      const choice=node.choices.find(c=>c.id===operation.choiceId);if(!choice)return{ok:false,code:'choice_required'};
      for(const m of choice.cost.items)if(Object.hasOwn(run.player.items,m.itemKey)){
        if(run.player.items[m.itemKey]!<m.n)return{ok:false,code:'item_missing'};
        run.player.items[m.itemKey]!-=(m.n);
      }
      delta.cost=addCost(delta.cost,choice.cost);recordNode(run,node,choice.outcome==='advance',delta,choice.factId);
    }
  }else{
    if(node.kind!=='battle'||!run.battle||run.battleId!==operation.battleId||run.battle.round!==operation.round)return{ok:false,code:'battle_binding_conflict'};
    const result=resolveRound(run.battle,operation.command,contentOf(d,node.enemy));if(!result.ok)return{ok:false,code:'command_'+result.reason};
    run.battle=result.state;run.player=structuredClone(result.state.player);
    for(const e of result.events)if(e.t==='item_used'&&e.unit==='player')delta.cost.items=sumItems(delta.cost.items,[{itemKey:e.item,n:1}]);
    if(result.state.ended){recordNode(run,node,result.state.ended==='player_won',delta,null);run.battle=null;run.battleId=null;run.player={...run.player,cooldowns:{},statuses:[],shields:[],immuneUntil:{},auto:false};delete run.player.lastCommand;}
  }
  run.spent=addCost(run.spent,delta.cost);run.revision++;run.operations=[...run.operations,structuredClone(operation)];
  if(run.status!=='active')delta.terminal=run.status;
  return{ok:true,run,delta};
}
/** Raw snapshots are validated against an independent, committed entry receipt and replayed operations. */
export function parseAdvancedRealmRun(raw:unknown,seal:AdvancedEntrySeal):
  {ok:true;run:AdvancedRealmRun}|{ok:false;code:string;recoveryOnly:true;raw:unknown}{
  const no=(code:string)=>({ok:false as const,code,recoveryOnly:true as const,raw});
  if(!jsonSafe(raw)||!plain(raw)||raw.v!==2)return no('unsupported_or_invalid_version');
  const r=raw as unknown as AdvancedRealmRun,s=r.snapshot;
  if(!s||!jsonSafe(s)||s.ownerId!==seal.ownerId||s.worldId!==seal.worldId||s.entryReceiptId!==seal.entryReceiptId||advancedSnapshotHash(s)!==seal.snapshotHash)return no('entry_binding_conflict');
  if(validateAdvancedRealm(s.definition).length||!unitValid(s.player,'player')||s.player.id!==s.ownerId||!cleanUnit(s.player))return no('invalid_snapshot');
  if(!Array.isArray(r.operations)||r.operations.length>2048)return no('invalid_operations');
  let current=init(s);
  for(const operation of r.operations){const next=reduce(current,operation);if(!next.ok)return no('invalid_replay_'+next.code);current=next.run;}
  if(JSON.stringify(current)!==JSON.stringify(r))return no('state_replay_mismatch');
  return{ok:true,run:current};
}
export function advanceAdvancedRealm(input:{raw:unknown;seal:AdvancedEntrySeal;operation:AdvancedOperation;enabled:boolean;available:AdvancedCost}):AdvancedResult{
  const parsed=parseAdvancedRealmRun(input.raw,input.seal);if(!parsed.ok)return{ok:false,code:parsed.code};
  const op=input.operation;
  if(!operationValid(op))return{ok:false,code:'invalid_operation'};
  if(input.enabled&&op.kind==='leave'&&op.reason==='feature_off')return{ok:false,code:'feature_still_enabled'};
  if(!input.enabled&&!(op.kind==='leave'&&op.reason==='feature_off'))return{ok:false,code:'feature_off'};
  const result=reduce(parsed.run,op);if(!result.ok)return result;
  if(!affords(input.available,result.delta.cost))return{ok:false,code:'insufficient_resources'};
  return result;
}

export {contentOf as advancedRealmBattleContent};
