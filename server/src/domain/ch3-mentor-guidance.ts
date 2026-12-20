/** Rule facts and finite advice. A model selects emphasis/tone; it cannot create claims or rewards. */
import type { Player } from './types.ts';
import type { SectConfig } from './data/sects.ts';
import { schoolCourse,type SchoolConfig } from './data/ch3-school.ts';
import { parseMentorContract } from './ch3-mentor-contract.ts';
import { hasInnerProof } from './ch3-inner.ts';
import { playerStageName } from './cultivation/player-stage.ts';
import { studyRowOf,isStudyKey } from './data/sect-lessons.ts';
import { itemCount } from './store.ts';
import { planMentorAid,type MentorAidContext } from './ch3-mentor-aid.ts';
import { parseLesson,type LessonRecord } from './ch3-mentor-lessons.ts';
export type AdviceTone='direct'|'patient'|'question';
export interface MentorAdvice {id:string;label:string;text:string;}
export interface MentorGuidance {mentorId:string;mentorName:string;playerName:string;facts:readonly string[];advice:readonly MentorAdvice[];fallback:string;}
export function buildMentorGuidance(p:Player,c:SectConfig,k:SchoolConfig,raw:unknown,ctx:MentorAidContext):MentorGuidance {
 const q=parseMentorContract(ctx.contract,p.id,c.id),m=k.mentors.find(m=>m.key===q?.mentorKey),l=parseLesson(raw,p.id,c.id);
 if(!q||q.endedTick!==undefined||!m||m.kind!=='independent'||q.profileRef!==m.profileRef||ctx.mentorId!==q.mentorId||
  !hasInnerProof(p,c,k,ctx.inner,ctx.innerSource)||p.loc!==m.profile.home||ctx.mentorLoc!==p.loc||!ctx.mentorAvailable||!ctx.playerAvailable||
  !l||l.contractId!==q.id||!schoolCourse(m,l.lessonKey))throw Error('guidance_contract_required');
 const facts=[`你当前是${playerStageName(p)}。`,`我的主修是${studyRowOf(m.profile.primary).name}。`,
  `我可以传授${m.profile.teachable.map(key=>studyRowOf(key).name).join('、')}。`,
  `当前课题是${isStudyKey(l.lessonKey)?studyRowOf(l.lessonKey).name:l.lessonKey}。`,
  p.arts.includes(l.lessonKey)?'你已学会当前课题。':'你尚未学会当前课题。',
  l.practiceId?'当前课题的实际练习已有记录。':'当前课题还需要实际练习。',
  l.completedTick!==undefined?'当前课程已完成。':'当前课程尚未完成。',
  `我的教法是${({demonstrate:'当面示范',question:'先问后教',review:'复盘得失'})[m.profile.teaching.style]}。`];
 const advice:MentorAdvice[]=[];
 if(p.hp<p.hpMax*.5||p.mp<20)advice.push({id:'recover',label:'先休整',text:'你先歇息，把气息调匀，再继续这门课。'});
 if(planMentorAid(p,c,k,l,'book',ctx).ok)advice.push({id:'book',label:'请求传授讲义',text:'你可以先向我请求这门课的讲义，再到静修处参悟。'});
 if(isStudyKey(l.lessonKey)&&!p.arts.includes(l.lessonKey)&&itemCount(p,studyRowOf(l.lessonKey).book)>0)
  advice.push({id:'learn',label:'参悟当前讲义',text:'讲义已在你手中。去可静修的地方参悟，学会后再回来练习。'});
 if(p.arts.includes(l.lessonKey)&&!l.practiceId)advice.push({id:'practice',label:'实际运用功法',text:schoolCourse(m,l.lessonKey)?.practice==='cultivation'?'把这门功法选为主修，正常修炼一次。':'把这门能力用在实际交手中，完成课程所要求的练习。'});
 if(l.practiceId&&!l.fulfillId)advice.push({id:'fulfill',label:'完成本宗新日常',text:'功法练过了。再接一份本宗的新日常，认真完成并交付。'});
 for(const kind of ['medicine','treasure'] as const)if(planMentorAid(p,c,k,l,kind,ctx).ok)
  advice.push({id:kind,label:kind==='medicine'?'领取练习丹药':'领取课程法宝',text:kind==='medicine'?'实际练习已达要求，你可以领取本阶段的丹药扶持。':'课程已完成，你可以领取本阶段的法宝扶持。'});
 if(l.completedTick!==undefined)advice.push({id:'next',label:'了解下一门课程',text:'这一课已完成。你可以再了解我会传的其他功法，自己选择下一课。'});
 if(!advice.length)advice.push({id:'review',label:'查看课程条件',text:'先查看当前课题的条件，准备齐全后按指引继续。'});
 return {mentorId:q.mentorId,mentorName:m.profile.binding.name,playerName:p.name,facts,advice,fallback:advice[0]!.text};
}
export function validateMentorGuidance(raw:unknown,g:MentorGuidance):{id:string;tone:AdviceTone}|null {
 if(!raw||typeof raw!=='object'||Array.isArray(raw))return null;const x=raw as Record<string,unknown>;
 if(Object.keys(x).sort().join('|')!=='adviceId|tone'||typeof x.adviceId!=='string'||!g.advice.some(a=>a.id===x.adviceId)||!['direct','patient','question'].includes(String(x.tone)))return null;
 return {id:x.adviceId,tone:x.tone as AdviceTone};
}
export function renderMentorGuidance(g:MentorGuidance,choice:{id:string;tone:AdviceTone}|null):string {
 const line=choice&&g.advice.find(a=>a.id===choice.id)?.text||g.fallback;
 return (choice?.tone==='patient'?'莫急，我们一步一步来。':choice?.tone==='question'?'你愿意先把这一处做稳吗？':'')+line;
}
