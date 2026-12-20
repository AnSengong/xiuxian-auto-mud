/** Pure adapters for genuine existing producer transitions. No source can come from dialogue text. */
import type { Action,GameState,GameEvent,Player } from './types.ts';
import type { SectConfig } from './data/sects.ts';
import type { InnerAssessment } from './ch3-inner.ts';
import type { LessonRecord } from './ch3-mentor-lessons.ts';
import { INNER_SKILL_KIND } from './data/ch3-school.ts';
import { studyRowOf,isStudyKey,type StudyKey } from './data/sect-lessons.ts';
import { ENEMY_MOVES } from './data/enemy-battle.ts';
import { SECT_DAILIES } from './data/sect-economy.ts';
import { accountOf,selectedSectId } from './sect-account.ts';
import { economyOf,officeReady } from './sect-economy.ts';
import { studyRefusal } from './sect-study.ts';
import { itemCount,atkOf } from './store.ts';
import { trainingRefusal } from './training-place.ts';
import { mainArtOf } from './data/gongfa.ts';
import type { BattleRecord } from './battle/session.ts';
import type { BattleEvent,BattleState,Command } from './battle/types.ts';
import { parseSchoolSource,natural,type SchoolSource } from './ch3-school-types.ts';
export function sourceFact(actor:string,sectId:string,bindingId:string,kind:SchoolSource['kind'],operation:string,tick:number,detail:SchoolSource['detail']):SchoolSource {
 const s=parseSchoolSource({version:1,id:`src:${kind}:${operation}`,actor,sectId,bindingId,kind,tick,detail});if(!s)throw Error('invalid_server_source');return s;
}
export function guardedHeavyRound(before:BattleState,command:Command,events:readonly BattleEvent[]):boolean {
 return command.t==='defend'&&before.enemyIntent?.t==='ability'&&before.enemyIntent.id===ENEMY_MOVES.smash&&events.some(e=>e.t==='act'&&e.unit==='player'&&e.cmd==='defend')&&events.some(e=>e.t==='act'&&e.unit==='enemy'&&e.ability===ENEMY_MOVES.smash)&&events.some(e=>e.t==='damage'&&e.unit==='enemy'&&e.target==='player'&&(e.dmg>0||e.absorbed>0));
}
export function captureSkill(p:Player,c:SectConfig,a:InnerAssessment,b:BattleRecord,guardedHeavy:number,tick:number):SchoolSource|null {
 if(a.path!=='skill'||b.kind!==INNER_SKILL_KIND||b.id!==`skill:${a.id}`||b.state.player.id!==p.id||b.meta.actor!==p.id||b.meta.sectId!==c.id||b.meta.assessmentId!==a.id||b.meta.attendantId!==a.providerId||b.state.ended!=='player_won'||b.state.enemy.hp>0||!natural(guardedHeavy)||guardedHeavy<1||b.state.rules.lethal||b.state.rules.maxRounds!==10||tick<a.startTick)return null;
 const end=b.state.round;return sourceFact(p.id,c.id,a.id,'inner_skill',a.id,tick,{battleId:b.id,attendantId:a.providerId,outcome:'player_won',rounds:end,guardedHeavy});
}
/** E99: the original arena round closes as a clean sweep inside this action, in a round that counts for the assessment. */
export function captureArenaChampion(before:Player,after:Player,c:SectConfig,a:InnerAssessment,roster:readonly string[],tick:number):SchoolSource|null {
 if(a.path!=='arena'||a.status!=='pending'||!natural(a.arenaRound)||!roster.length||before.id!==after.id||!natural(tick)||tick<a.startTick)return null;
 const r=accountOf(after,c.id).sect?.arena,old=accountOf(before,c.id).sect?.arena;
 if(!r||!natural(r.round)||r.round<a.arenaRound||!roster.every(id=>r.wins.includes(id)))return null;
 if(old&&old.round===r.round&&roster.every(id=>old.wins.includes(id)||old.losses.includes(id)))return null;
 return sourceFact(after.id,c.id,a.id,'inner_arena',a.id+':'+r.round,tick,{round:r.round,wins:roster.length,total:roster.length});
}
export interface TaskBinding {actor:string;sectId:string;bindingId:string;taskSeq:number;recipeId:string;recipeRevision:string;dailyKey:'garden'|'mine'|'forge';acceptedTick:number;}
export function captureTaskAcceptance(before:GameState,after:GameState,c:SectConfig,bindingId:string,action:Action,tick:number):TaskBinding|null {
 const old=economyOf(before.player),t=economyOf(after.player).task;
 if(action.type!=='sect_task'||action.name!=='accept'||!officeReady(before)||old.task||!t||!t.recipe||t.recipe.sect!==c.id||after.player.id!==before.player.id||selectedSectId(before.player)!==c.id||selectedSectId(after.player)!==c.id||t.seq!==(old.seq??0)+1||t.progress!==0||!['garden','mine','forge'].includes(t.key)||!natural(tick))return null;
 return {actor:before.player.id,sectId:c.id,bindingId,taskSeq:t.seq,recipeId:t.recipe.id,recipeRevision:String(t.recipe.rev),dailyKey:t.key as TaskBinding['dailyKey'],acceptedTick:tick};
}
export function captureTaskDelivery(before:GameState,after:GameState,c:SectConfig,b:TaskBinding,action:Action,tick:number,kind:'inner_promise'|'fulfill'):SchoolSource|null {
 const old=economyOf(before.player),next=economyOf(after.player),t=old.task,row=SECT_DAILIES[b.dailyKey];
 if(action.type!=='sect_task'||action.name!=='submit'||action.id!==String(b.taskSeq)||!officeReady(before)||!t?.recipe||t.key!==b.dailyKey||t.seq!==b.taskSeq||t.recipe.sect!==c.id||t.recipe.id!==b.recipeId||String(t.recipe.rev)!==b.recipeRevision||t.progress!==t.recipe.steps||next.task||next.completed!==(old.completed??0)+1||before.player.id!==b.actor||after.player.id!==b.actor||b.sectId!==c.id||selectedSectId(after.player)!==c.id||after.player.stones-before.player.stones!==row.stones||tick<b.acceptedTick)return null;
 const a=accountOf(before.player,c.id).sect,z=accountOf(after.player,c.id).sect;if((z?.contribAvail??0)-(a?.contribAvail??0)!==row.contribution||(z?.contribTotal??0)-(a?.contribTotal??0)!==row.contribution)return null;
 return sourceFact(b.actor,c.id,b.bindingId,kind,`${b.bindingId}:${b.taskSeq}`,tick,{taskSeq:b.taskSeq,recipeId:b.recipeId,recipeRevision:b.recipeRevision,dailyKey:b.dailyKey,done:t.progress,required:t.recipe.steps,acceptedTick:b.acceptedTick,delivered:true});
}
export function captureLessonStudy(before:GameState,after:GameState,c:SectConfig,l:LessonRecord,action:Action,tick:number):SchoolSource|null {
 if(!isStudyKey(l.lessonKey))return null;
 const key=l.lessonKey as StudyKey,row=studyRowOf(key),seq=economyOf(before.player).lessonSeq??0,free=action.id===c.roles.librarian&&before.player.loc===c.departments.library,provider=free?c.roles.librarian:c.roles.lecturer,cost=free?0:row.cost;
 if(action.type!=='sect_study'||action.id!==provider||action.name!==key||action.text!==String(seq)||studyRefusal(before,provider,key,free)||before.player.id!==l.actor||after.player.id!==l.actor||selectedSectId(before.player)!==c.id||selectedSectId(after.player)!==c.id||l.sectId!==c.id||tick<l.acceptedTick||after.player.stones-before.player.stones!==-cost||itemCount(before.player,row.book)!==0||itemCount(after.player,row.book)!==1||economyOf(after.player).lessonSeq!==seq+1||free&&economyOf(after.player).freeLesson!==key)return null;
 return sourceFact(l.actor,c.id,l.id,'study',`${l.id}:${seq+1}`,tick,{lessonKey:key,providerId:provider,paidLow:cost,book:row.book,lessonSeq:seq+1,handoutAdded:true,free});
}
export function captureLessonLearn(before:GameState,after:GameState,c:SectConfig,l:LessonRecord,events:readonly GameEvent[],eventId:string,tick:number):SchoolSource|null {
 if(!isStudyKey(l.lessonKey))return null;
 const row=studyRowOf(l.lessonKey as StudyKey);
 if(before.player.id!==l.actor||after.player.id!==l.actor||selectedSectId(before.player)!==c.id||selectedSectId(after.player)!==c.id||l.sectId!==c.id||tick<l.acceptedTick||trainingRefusal(before.player,'quiet')||before.player.arts.includes(l.lessonKey)||!after.player.arts.includes(l.lessonKey)||itemCount(before.player,row.book)<1||itemCount(after.player,row.book)!==itemCount(before.player,row.book)||!events.some(e=>e.actor===l.actor&&e.semantic?.kind==='cultivation_learn'&&e.semantic.name?.id===l.lessonKey))return null;
 return sourceFact(l.actor,c.id,l.id,'learn',eventId,tick,{lessonKey:l.lessonKey,eventId,heldHandout:true,newlyLearned:true,bookRetained:true});
}
export function captureLessonPractice(p:Player,c:SectConfig,l:LessonRecord,b:BattleRecord,events:readonly BattleEvent[],tick:number):SchoolSource|null {
 const battleId=b.id;
 if(p.id!==l.actor||b.state.player.id!==l.actor||b.meta.lessonId!==l.id||selectedSectId(p)!==c.id||l.sectId!==c.id||!p.arts.includes(l.lessonKey)||tick<l.acceptedTick)return null;
 if(l.lessonKey==='spell_aegis'){
  if(events.some(e=>e.t==='shield'&&e.target==='player'&&e.kind!=='aegis'))return null;
  let cast=false,armed=false,absorbed=0;for(const e of events){if(e.t==='act'&&e.unit==='player'&&e.ability==='spell_aegis')cast=true;if(cast&&e.t==='shield'&&e.target==='player'&&e.kind==='aegis'&&e.amount>0)armed=true;if(armed&&e.t==='damage'&&e.target==='player'&&e.absorbed>0)absorbed+=e.absorbed;}
  if(!absorbed)return null;return sourceFact(l.actor,c.id,l.id,'practice',`${l.id}:${battleId}`,tick,{lessonKey:l.lessonKey,battleId,usedAbility:'spell_aegis',shieldAbsorbed:absorbed,atkDelta:0});
 }
 if(l.lessonKey==='sect_edge'&&events.some(e=>e.t==='damage'&&e.unit==='player'&&e.target==='enemy'&&e.dmg>0)){const without={...p,arts:p.arts.filter(a=>a!==l.lessonKey)},delta=atkOf(p)-atkOf(without);if(delta!==2)return null;return sourceFact(l.actor,c.id,l.id,'practice',`${l.id}:${battleId}`,tick,{lessonKey:l.lessonKey,battleId,usedAbility:'passive:sect_edge',shieldAbsorbed:0,atkDelta:delta});}return null;
}
/** New course exercises are producer projections, never assertions from player or model text. */
export function captureLessonCultivation(before:GameState,after:GameState,c:SectConfig,l:LessonRecord,action:Action,operationId:string,tick:number):SchoolSource|null {
 const p=before.player,z=after.player,gain=z.cult-p.cult;
 if(action.type!=='cultivate'||!['sect_breathing','sect_vitality'].includes(l.lessonKey)||p.id!==l.actor||z.id!==p.id||
  selectedSectId(p)!==c.id||selectedSectId(z)!==c.id||l.sectId!==c.id||!p.arts.includes(l.lessonKey)||
  mainArtOf(p)?.key!==l.lessonKey||mainArtOf(z)?.key!==l.lessonKey||trainingRefusal(p,'quiet')||
  p.hp<p.hpMax*.25||p.flags.battle||tick<l.acceptedTick||!natural(gain)||gain<1||p.realm!==z.realm||p.loc!==z.loc)return null;
 return sourceFact(p.id,c.id,l.id,'exercise',`${l.id}:${operationId}`,tick,{lessonKey:l.lessonKey,operationId,mode:'cultivation',value:gain});
}
export function captureLessonBattleExercise(p:Player,c:SectConfig,l:LessonRecord,b:BattleRecord,events:readonly BattleEvent[],tick:number):SchoolSource|null {
 if(p.id!==l.actor||b.state.player.id!==p.id||b.meta.actor!==p.id||b.meta.sectId!==c.id||b.meta.lessonId!==l.id||
  selectedSectId(p)!==c.id||l.sectId!==c.id||!p.arts.includes(l.lessonKey)||tick<l.acceptedTick)return null;
 if(l.lessonKey==='sect_light_step'&&b.state.ended==='player_fled'&&events.some(e=>e.t==='act'&&e.unit==='player'&&e.cmd==='flee')&&
  events.some(e=>e.t==='battle_end'&&e.result==='player_fled'))return sourceFact(p.id,c.id,l.id,'exercise',`${l.id}:${b.id}`,tick,{lessonKey:l.lessonKey,operationId:b.id,mode:'step',value:1});
 if(l.lessonKey==='spell_firebolt'){
  let cast=false,paid=false,damage=0;
  for(const e of events){if(e.t==='act'&&e.unit==='player'){cast=e.ability==='spell_firebolt';paid=false;}
   if(cast&&e.t==='mp_cost'&&e.unit==='player'&&e.amount>0)paid=true;
   if(cast&&paid&&e.t==='damage'&&e.unit==='player'&&e.target==='enemy'&&e.kind==='spell'&&e.dmg>0)damage+=e.dmg;}
  if(damage)return sourceFact(p.id,c.id,l.id,'exercise',`${l.id}:${b.id}`,tick,{lessonKey:l.lessonKey,operationId:b.id,mode:'fire',value:damage});
 }return null;
}
