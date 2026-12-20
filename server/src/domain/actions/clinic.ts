import { getActionHandler, registerAction } from '../action-kernel.ts';
import { applyWork, parseWorkRequest } from '../ch3-clinic.ts';
import { clinicOpeningPlan } from '../ch3-clinic-sources.ts';
import { CLINIC_REASONS } from '../ch3-clinic-runtime.ts';
import type { GameState, GameEvent } from '../types.ts';
function say(s:GameState,e:GameEvent[],text:string){e.push({t:'sys',text,audience:'self',actor:s.player.id,loc:s.player.loc});}
registerAction('clinic_service',(s,e,a)=>{
 s.clinicHandled=true;const x=s.clinicContext;
 if(!x?.enabled){say(s,e,CLINIC_REASONS.disabled!);return;}
 const request=parseWorkRequest(a.clinic);
 if(!request){say(s,e,CLINIC_REASONS.invalid_request!);return;}
 if(!x.bundle){say(s,e,'请先在'+x.config.staff.medical.name+'面前了解当日接待准备。');return;}
 const outcome=applyWork(x.config,x.bundle,request,x.actor);
 if(outcome.rejected){say(s,e,CLINIC_REASONS[outcome.rejected]!);return;}
 s.clinicMutation={kind:'work',request};
 if(outcome.replay)say(s,e,'这次操作已有本人回执，未重复办理。');
});
const previousTalk=getActionHandler('talk');
registerAction('talk',(s,e,a)=>{
 const x=s.clinicContext,c=x?.config,duty=c&&Object.entries(c.staff).find(([,n])=>n.id===a.id)?.[0];
 if(!x||!c||!duty){previousTalk?.(s,e,a);return;}
 s.clinicHandled=true;
 if(!x.enabled){say(s,e,CLINIC_REASONS.disabled!);return;}
 const expected=duty==='reception'?c.outer.id:c.service.id;
 if(s.player.loc!==expected||s.world.npc[a.id!]?.loc!==expected||s.world.npc[a.id!]?.departed){say(s,e,CLINIC_REASONS.wrong_provider!);return;}
 if(x.actor.busy){say(s,e,CLINIC_REASONS.busy!);return;}
 const who=c.staff[duty as keyof typeof c.staff];s.player.flags.talked[who.id]=1;say(s,e,who.lines[0]!);
 if(duty==='medical'){
  if(!clinicOpeningPlan(c,x.opening)){say(s,e,'现在不在接待时段（卯时至亥时），可稍后来了解。');return;}
  s.clinicMutation={kind:'open'};
  say(s,e,'请从协助面板选择一份准备工作；了解说明不会自动领取，也没有修为或物品奖励。');
 }
});
