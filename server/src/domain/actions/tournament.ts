import {registerAction,getActionHandler} from '../action-kernel.ts';
import {performTournament} from '../ch3-tournament-runtime.ts';
registerAction('tournament',performTournament);
const previousTalk=getActionHandler('talk');
registerAction('talk',(s,e,a)=>{
 previousTalk?.(s,e,a);
 const x=s.tournamentContext;
 if(x?.historyText&&a.id&&s.world.npc[a.id]?.loc===s.player.loc&&!s.world.npc[a.id]?.departed){
  e.push({t:'sys',text:x.historyText,actor:s.player.id,loc:s.player.loc,audience:'self'});
 }
 if(x?.mentorReviewText&&a.id&&s.world.npc[a.id]?.loc===s.player.loc&&!s.world.npc[a.id]?.departed){
  e.push({t:'sys',text:x.mentorReviewText,actor:s.player.id,loc:s.player.loc,audience:'self'});
 }
});
