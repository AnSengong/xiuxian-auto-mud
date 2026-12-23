/** 第三章 · 师长指引 AI Runner：调用 ai-gateway 生成指引，失败或校验不过时回退规则文本。 */
import type { MentorGuidanceView } from '../domain/ai-view.ts';
import { validateMentorGuidance,renderMentorGuidance,type MentorGuidance } from '../domain/ch3-mentor-guidance.ts';
import { requestAi,aiBudget,type AiResult,type AiRequest } from './ai-gateway.ts';
export async function generateMentorGuidance(g:MentorGuidance,playerId:string,loc:string,question='',
 transport:(r:AiRequest)=>Promise<AiResult>=requestAi):Promise<{text:string;mode:'model'|'rule';adviceId?:string}> {
 const payload={task:'只从当前合法候选选一项建议，并选择教法语气。不得输出自由事实、奖励、权限或其他字段。',
  teacher:g.mentorName,player:g.playerName,facts:g.facts,question:question.slice(0,240),
  candidates:g.advice.map(a=>({id:a.id,text:a.text})),schema:{adviceId:g.advice.map(a=>a.id),tone:['direct','patient','question']}};
 const view:MentorGuidanceView=Object.freeze({kind:'npc_mentor_guidance',ruleText:JSON.stringify(payload),loc,
  npc:Object.freeze({id:g.mentorId,name:g.mentorName,tier:2})});
 try{const r=await transport({kind:'npc_mentor_guidance',view,accounting:{playerId,npcId:g.mentorId,scope:'personal'},
  budget:{...aiBudget('light',6000,'off'),maxRetries:0,maxOutputTokens:200}});
  let raw:unknown=r.json;if(!raw&&r.text){try{raw=JSON.parse(r.text.replace(/^```(?:json)?\s*/,'').replace(/\s*```$/,''));}catch{}}
  const choice=r.ok&&validateMentorGuidance(raw,g);return {text:renderMentorGuidance(g,choice||null),mode:choice?'model':'rule',...(choice?{adviceId:choice.id}:{})};
 }catch{return {text:g.fallback,mode:'rule'};}
}
