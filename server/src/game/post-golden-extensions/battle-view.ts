/** Display only. Eligibility, amounts and effects come directly from the original engine. */
import {commandOptions,teamCommandBlock} from '../../domain/battle/engine.ts';
import type {BattleContent,BattleState,TeamBattleState,TeamCommand} from '../../domain/battle/types.ts';
export function pgxBattleOptions(state:BattleState,content:BattleContent){return commandOptions(state,content).filter(o=>o.cmd.t!=='auto').map(o=>({command:o.cmd,key:o.cmd.t==='ability'?o.cmd.id:o.cmd.t,label:o.cmd.t==='attack'?'攻击':o.name,enabled:o.ok,reason:o.ok?null:({unknown:'此招暂不可用',not_carried:'尚未掌握此招',mp:'灵力不足',cooldown:'尚在回气',no_item:'自备药品不足',banned:'本场不能使用',no_flee:'本场不能撤离',ended:'本场已结束'})[o.reason??'unknown']}));}
export function pgxTeamBattleOptions(state:TeamBattleState,unitId:string,content:BattleContent){
 const own=[state.player,...state.allies].find(u=>u.id===unitId);if(!own)return [];
 return pgxBattleOptions({...state,player:own},content).flatMap(option=>{
  const variants:TeamCommand[]=[{unitId,cmd:option.command},...([own.id,state.enemy.id].map(targetId=>({unitId,cmd:option.command,targetId})))];
  const command=variants.find(c=>!teamCommandBlock(state,c,content))??variants[0]!,enabled=option.enabled&&!teamCommandBlock(state,command,content);
  const result=[{...option,command,enabled,reason:enabled?null:option.reason??'当前不能使用此指令'}];
  if(option.command.t==='ability'&&option.enabled)for(const target of [state.player,...state.allies].filter(u=>u.id!==own.id)){const targeted={unitId,cmd:option.command,targetId:target.id};if(!teamCommandBlock(state,targeted,content))result.push({...option,key:option.key+'_'+target.id,label:option.label+' · '+target.name,command:targeted,enabled:true,reason:null});}
  return result;
 });
}
