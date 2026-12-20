/** Single Action Gateway handlers. Context and persistence are supplied by the original Runtime. */
import { registerAction,getActionHandler } from '../action-kernel.ts';
import { registerSectAction } from './sect-gate.ts';
import {planMentorReturn,MENTOR_RETURN_REPLY} from '../ch3-mentor-return.ts';
import type { GameState,GameEvent,Action } from '../types.ts';
import { planInnerApply,planInnerWithdraw,planInnerPromote } from '../ch3-inner.ts';
import { planMentorApply,planMentorConfirm,planMentorWithdraw,planMentorEnd } from '../ch3-mentor-contract.ts';
import { planLessonAccept } from '../ch3-mentor-lessons.ts';
import { planMentorAid } from '../ch3-mentor-aid.ts';
import { buildMentorGuidance } from '../ch3-mentor-guidance.ts';
import { arenaRoundOf } from '../sect-arena.ts';
import { schoolMutation,innerContext,masterContext,lessonContext,aidContext,activeSchoolLesson,stageLesson,stageLessonSource } from '../ch3-school-runtime.ts';
import { INNER_SKILL_KIND,INNER_SKILL_OPPONENT,innerSkillRules,schoolProvider } from '../data/ch3-school.ts';
import { studyRowOf } from '../data/sect-lessons.ts';
import { playerUnit } from '../battle/attributes.ts';
import { enemyUnit } from '../battle/enemy.ts';
import { startBattle,registerBattleKind,registerBattleYield } from '../battle/session.ts';
import { hashSeed,worldSeedOf } from '../store.ts';
import { record,exact,natural,type Plan } from '../ch3-school-types.ts';
const reasons:Record<string,string>={arena_unavailable:'本宗没有排外门小比，不能走这条考察。',arena_not_passed:'须在登记后的一届小比里胜过名单上全部对手。',own_inner_required:'先取得本宗正式内门资格，再申请拜师。',foundation_required:'达到筑基一层后再申请内门。',own_outer_required:'需要本宗外门身份。',
 mentor_unavailable:'请到这位师傅所在处，当面办理。',provider_unavailable:'请到本宗对应职事面前办理。',effective_contract_exists:'你已有一位有效师傅，改拜前须明确结束旧师承。',
 mentor_profile_changed:'师傅档案或选择已变化，请刷新后重新了解。',stale:'记录已更新，请刷新后操作。',invitation_expired_or_withdrawn:'邀请已过期或撤回，可重新申请。',
 assessment_in_progress:'先完成或撤回当前考察。',already_inner:'你已取得本宗内门资格。',assessment_not_passed:'先完成技艺或守诺考察，再确认内门。',
 practice_required:'先在实际行动中完成当前课题的练习。',course_completion_required:'先完成当前课程的练习与本宗新日常履约。',complete_previous_course:'先完成上一门课程，再领取后续传功。',
 aid_already_claimed:'这一阶段的扶持已经领过，换师或重拜也不会重复发放。',book_support_exhausted:'本宗三次授艺扶持已用完，可继续原研习服务。',
 already_learned:'你已学会这门能力，无须重复领取讲义。',handout_already_owned:'讲义已经在你手中，去静修处参悟即可。',course_not_taught:'这位师傅不会传授该课题。',
 player_unavailable:'先结束当前行程或交手，再办理。',effective_own_contract_required:'需要本宗内门资格和这位师傅的有效师承。'};
export const schoolReason=(reason:string):string=>reasons[reason]??'当前条件尚未满足，请查看师承与课程说明。';
function say(s:GameState,e:GameEvent[],text:string,sourceId?:string):void {e.push({t:'sys',text,loc:s.player.loc,actor:s.player.id,audience:'self',...(sourceId?{schoolSourceId:sourceId}:{})});}
function request(a:Action):Record<string,unknown>|undefined {try{const x=JSON.parse(a.text??'{}');return record(x)&&exact(x,[],['revision','profileRef','invitationId','contractId'])?x:undefined;}catch{return;}}
function checked<T>(s:GameState,e:GameEvent[],r:Plan<T>):T|undefined {if(r.ok)return r.value;say(s,e,schoolReason(r.reason));return;}
function introduce(s:GameState,e:GameEvent[],key:string):void {const x=s.schoolContext,m=x?.k.mentors.find(m=>m.key===key);if(m?.kind!=='independent')return;const id=m.profile.binding.npcId,q=x!.present[id];if(s.player.loc!==q?.loc||!q.available||s.player.flags.talked[id])return;s.player.flags.talked[id]=1;say(s,e,'这位导师自报姓名：'+m.profile.binding.name+'。');}
function handler(s:GameState,e:GameEvent[],a:Action):void {
 const x=s.schoolContext;if(!x){say(s,e,'师承当前尚未开放，或记录需要核对；没有改变资格或发放物品。');return;}
 s.schoolHandled=true;
 if(a.type==='sect_inner'){
  const path=a.id==='skill'?'skill':a.id==='arena'?'arena':'promise',ctx=innerContext(s,path),expected=Number(a.text);
  if(a.name==='info'){say(s,e,'筑基一层、本宗外门，完成技艺、守诺或小比夺魁其中一条考察，再确认内门。');return;}
  if(!natural(expected)){say(s,e,'请刷新考察记录。');return;}
  const before=x.inner;
  const r=a.name==='apply'?planInnerApply(s.player,x.c,x.k,before,path,expected,ctx):a.name==='withdraw'?planInnerWithdraw(s.player,x.c,x.k,before,expected,ctx):a.name==='confirm'?planInnerPromote(s.player,x.c,x.k,before,x.innerSource!,expected,innerContext(s,'promise')):undefined;
  if(!r){say(s,e,'请使用当前内门选项。');return;}const next=checked(s,e,r);if(!next)return;
  schoolMutation(s).inner.push({before,after:next});x.inner=next;s.acted=true;
  if(a.name==='apply'&&path==='skill'){
   const rec=startBattle(s,{kind:INNER_SKILL_KIND,meta:{actor:s.player.id,sectId:x.c.id,assessmentId:next.assessment!.id,attendantId:ctx.providerId,guardedHeavy:0},
    player:playerUnit(s.player,.5),enemy:enemyUnit({key:'ch3_sword_spar',name:'本宗监督试招',hp:INNER_SKILL_OPPONENT.hp,atk:INNER_SKILL_OPPONENT.atk}),
    rules:innerSkillRules(),seed:hashSeed(worldSeedOf(s.world),'inner',next.assessment!.id),restoreAfter:true});rec.id='skill:'+next.assessment!.id;
   say(s,e,'监督试招开始：十回合内取胜，并至少一次防御挡住蓄势重击。认输可立即结束并恢复开场气血灵力。');
  }else say(s,e,a.name==='confirm'?'本宗内门资格已确认。现在可以了解不同师傅，自行申请。':a.name==='withdraw'?'已撤回当前考察，可重新选择路径。':path==='arena'?(next.assessment!.arenaRound===arenaRoundOf(s.world.day)?'小比夺魁考察已登记。本届小比胜过名单上全部对手，即算考察完成。':'小比夺魁考察已登记。本届你已上过场，须在下一届小比胜过名单上全部对手。'):'守诺考察已登记。请在本宗事务堂领取一份新的日常，正常工作并交付。');return;
 }
 if(a.type==='sect_master'){
  const input=request(a),key=a.id??'',m=x.k.mentors.find(m=>m.key===key);
  if(['info','abilities','teaching','aid','later'].includes(a.name??'')){if(a.name!=='later')introduce(s,e,key);
   if(m?.kind==='independent'&&a.name==='teaching'){const t=m.profile.teaching;const style={demonstrate:'先示范，再由你练习',question:'以提问帮你判断修行问题',review:'回看实战，逐步改进'}[t.style];say(s,e,m.profile.binding.name+'的教法：'+style+'。讲解清晰度'+t.clarity+'，耐心'+t.patience+'，重视应用'+t.application+'；不会替你自动修炼。');return;}
   if(m?.kind==='independent'&&a.name==='aid'){say(s,e,'本师按进度提供三次未学课程讲义：首课可领，后两次分别须完成一门、两门不同课程。实际练习后可领'+m.profile.aidOptions.medicine[0]+'两份，完成课程练习与新日常履约后可领'+m.profile.aidOptions.treasures[0]+'一件；丹药与法宝本宗各限一次，换师重拜不补发。');return;}
say(s,e,a.name==='later'?'暂不决定，未扣费，也未建立师承。':m&&m.kind==='independent'?`${m.profile.binding.name}主修${studyRowOf(m.profile.primary).name}，可传${m.profile.teachable.map(k=>studyRowOf(k).name).join('、')}。先了解、比较，再自行申请。`:'请先了解一位师傅。');return;}
  if(!input||!natural(input.revision)){say(s,e,'请使用当前师傅选项。');return;}
  if(a.name==='return'){
   const plan=planMentorReturn(s,key,input);if(!plan){say(s,e,'眼下不能约课；请保持有效师承，与师傅当面商量，并稍后刷新。');return;}
   s.mentorReturn=plan;s.acted=true;say(s,e,MENTOR_RETURN_REPLY);return;
  }
  const ctx=masterContext(s,key,typeof input.profileRef==='string'?input.profileRef:undefined),before=x.mentor;
  const r=a.name==='apply'?planMentorApply(s.player,x.c,x.k,before,key,input.revision,ctx):a.name==='confirm'?planMentorConfirm(s.player,x.c,x.k,before,String(input.invitationId??''),input.revision,ctx):
   a.name==='withdraw'?planMentorWithdraw(s.player,x.c,x.k,before,String(input.invitationId??''),input.revision,ctx):a.name==='end'?planMentorEnd(s.player,x.c,x.k,before,String(input.contractId??''),input.revision,ctx):undefined;
  if(!r){say(s,e,'请使用当前师傅选项。');return;}const next=checked(s,e,r);if(!next)return;introduce(s,e,key);schoolMutation(s).mentor.push({before,after:next});x.mentor=next;s.acted=true;
  say(s,e,a.name==='apply'?'师傅已给出邀请。你可以再了解，也可暂不决定；只有明确确认才拜师。':a.name==='confirm'?'你明确确认了这份师承。请自行选择师傅会传的一门课。':a.name==='end'?'旧师承已结束；已学功法与合法所得保留，不补发扶持。':'已撤回邀请。');return;
 }
 if(a.type==='sect_lesson'){
  const before=x.lessons.find(l=>l.contractId===x.mentor.contract?.id&&l.lessonKey===a.id),next=checked(s,e,planLessonAccept(s.player,x.c,x.k,before,lessonContext(s,a.id??'')));
  if(next){stageLesson(s,before,next);schoolMutation(s).selectedLessonId=next.id;x.selectedLessonId=next.id;s.acted=true;say(s,e,'已选择课题：'+studyRowOf(next.lessonKey as any).name+'。可查看传功与练习要求。');}return;
 }
 const l=activeSchoolLesson(s);if(!l){say(s,e,'先在师傅面前选择一门课，再请求传功或修行指导。');return;}
 if(a.type==='sect_aid'){
  const plan=checked(s,e,planMentorAid(s.player,x.c,x.k,l,a.name as any,aidContext(s,l)));if(!plan)return;
  Object.assign(s.player,plan.player);schoolMutation(s).aid=plan;schoolMutation(s).sources.push(plan.source);x.sources.push(plan.source);x.aid.push(plan.receipt);
  if(plan.receipt.kind==='book')stageLessonSource(s,l,plan.source);s.acted=true;say(s,e,`师傅实际交给你${plan.receipt.item}×${plan.receipt.quantity}。${plan.receipt.kind==='book'?'请到可静修处参悟。':'这份阶段扶持不会重复领取。'}`,plan.source.id);return;
 }
 if(a.type==='sect_guidance'){
  try{const g=buildMentorGuidance(s.player,x.c,x.k,l,aidContext(s,l));introduce(s,e,x.mentor.contract!.mentorKey);say(s,e,g.fallback);s.schoolGuidance={guidance:g,question:(a.text??'').slice(0,240),contractId:x.mentor.contract!.id,profileRef:x.mentor.contract!.profileRef!,lessonId:l.id,loc:s.player.loc};}
  catch{say(s,e,'请回到自己的师傅面前，确认当前课程后再求教。');}return;
 }
}
for(const type of ['sect_inner','sect_master','sect_lesson','sect_aid','sect_guidance'] as const)registerSectAction(type,handler);
const originalTalk=getActionHandler('talk');
registerAction('talk',(s,e,a)=>{const x=s.schoolContext,m=x?.k.mentors.find(m=>m.kind==='independent'&&m.profile.binding.npcId===a.id);
 if(!x||!m){originalTalk?.(s,e,a);return;}s.schoolHandled=true;
 if(s.world.npc[a.id!]?.loc!==s.player.loc){say(s,e,'请先到这位师傅所在处会面。');return;}
 // A typed question is conversation, not a request to enter or advance a lesson.
 if(!a.name && a.text?.trim()){originalTalk?.(s,e,a);return;}
 if(x.mentor.contract?.mentorId===a.id&&activeSchoolLesson(s))handler(s,e,{...a,type:'sect_guidance'});
 else handler(s,e,{type:'sect_master',name:'info',id:m.key});
});
registerBattleKind(INNER_SKILL_KIND,(s,e,rec,end)=>{say(s,e,end==='player_won'&&Number(rec.meta.guardedHeavy??0)>0?'技艺考察已完成，请到本宗事务堂确认内门。':'这次未取得技艺凭证；开场气血灵力恢复，可撤回考察后重试。',s.schoolMutation?.sources.find(x=>x.kind==='inner_skill')?.id);});
registerBattleYield(INNER_SKILL_KIND,(s,rec)=>rec.meta.actor===s.player.id);
