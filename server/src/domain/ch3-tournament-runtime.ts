/** Gateway-owned tournament plans. No database access and no client supplied state/results. */
import type { Action, GameEvent, GameState } from './types.ts';
import type { BattleEvent, Unit, Command } from './battle/types.ts';
import {observeSchoolRound} from './ch3-school-runtime.ts';
import { battleContent } from './battle/content.ts';
import { startBattle, tournamentDriver, type BattleRecord } from './battle/session.ts';
import { narrate } from './battle/narrate.ts';
import { removeItem } from './store.ts';
import { playerStage } from './cultivation/player-stage.ts';
import { isSectMember } from './sect-membership.ts';
import { selectedSectId } from './sect-account.ts';
import { beginContributionAction, grant } from './sect-contribution.ts';
import { TOURNAMENT_DIVISIONS, type TournamentDivisionId,type TournamentNpcSnapshot } from './data/ch3-tournament.ts';
import {GOLDEN_TOURNAMENT_DIVISIONS} from './data/ch3-golden-tournament.ts';
import { clockHour, tournamentIdOk } from './ch3-tournament-policy.ts';
import { registerTournament, withdrawTournament, startTournamentPair, recordTournamentPair, claimTournamentReward,
 type TournamentSeason, type TournamentPlan, type TournamentRewardEffects } from './ch3-tournament.ts';
import { stepTournamentMatch, expireTournamentMatch, tournamentBattleId, tournamentBattleSpec,
 type TournamentMatch } from './ch3-tournament-match.ts';
export interface TournamentRequest { tournamentId:string;seasonNo:number;op:'register'|'withdraw'|'start'|'claim';requestId:string;
 divisionId?:TournamentDivisionId;npcId?:string;kind?:'public'|'contribution' }
export function parseTournamentRequest(raw:unknown,includeGolden=false):TournamentRequest|undefined {
 if(!raw||typeof raw!=='object'||Array.isArray(raw))return;
 const r=raw as Record<string,unknown>;
 if(!tournamentIdOk(r.tournamentId)||!tournamentIdOk(r.requestId)||!Number.isSafeInteger(r.seasonNo)||Number(r.seasonNo)<0)return;
 const keys=['tournamentId','seasonNo','op','requestId'];
 if(r.op==='register'){keys.push('divisionId');if(![...TOURNAMENT_DIVISIONS,...(includeGolden?GOLDEN_TOURNAMENT_DIVISIONS:[])].some(d=>d.id===r.divisionId))return;}
 else if(r.op==='start'){keys.push('npcId');if(!tournamentIdOk(r.npcId))return;}
 else if(r.op==='claim'){keys.push('kind');if(r.kind!=='public'&&r.kind!=='contribution')return;}
 else if(r.op!=='withdraw')return;
 if(Object.keys(r).some(k=>!keys.includes(k)))return;
 return structuredClone(r) as unknown as TournamentRequest;
}
export interface TournamentContext {
 enabled:boolean;season:TournamentSeason;expectedRevision:number|null;match?:TournamentMatch;matchRevision?:number;
 npcs:ReadonlyMap<string,TournamentNpcSnapshot>;units:ReadonlyMap<string,Unit>;player:Unit;
 atVenue:boolean;registrationAvailable:boolean;registrationLocation:string;opponentLocations:ReadonlyMap<string,string>;historyText?:string;mentorReviewText?:string;
 refereeAvailable?:boolean;
}
export interface TournamentMutation { season:TournamentSeason;expectedRevision:number|null;match?:TournamentMatch;
 matchRevision?:number;reward?:TournamentRewardEffects;deedEvent?:GameEvent;result?:{match:TournamentMatch;event:GameEvent} }
const say=(s:GameState,e:GameEvent[],text:string)=>e.push({t:'sys',text,actor:s.player.id,loc:s.player.loc,audience:'self'});
export function tournamentPlan(s:GameState,p:TournamentPlan<unknown>):boolean {
 const x=s.tournamentContext!;
 if(!p.ok)return false;
 s.tournamentMutation??={season:p.season,expectedRevision:x.expectedRevision};
 s.tournamentMutation.season=p.season;x.season=p.season;return true;
}
function projection(s:GameState,m:TournamentMatch):void {
 delete s.player.flags.battle;
 const rec=startBattle(s,tournamentBattleSpec(m));rec.meta.g6Lifecycle=true;rec.id=tournamentBattleId(m);rec.state=structuredClone(m.battle);rec.restore={...m.restore};
}
function storeStep(s:GameState,events:GameEvent[],r:ReturnType<typeof stepTournamentMatch>,command?:Command):boolean {
 const x=s.tournamentContext!;if(!r.ok){say(s,events,'本次出招未生效：'+r.reason);return false;}
 const m=r.match;
 if(r.events&&r.resolvedBattle&&command){const rec=s.player.flags.battle!;const before=rec.state;
  rec.state=r.resolvedBattle;observeSchoolRound(s,rec,before,command,r.events);
 }
 for(const [item,n]of Object.entries(r.consumed))if(n&&!removeItem(s.player,item,n))throw Error('tournament_inventory_changed');
 if(r.events?.length)events.push(...narrate({state:m.battle,content:battleContent(),loc:s.player.loc,actor:s.player.id,headers:true},r.events));
 if(r.proof){
  const p=recordTournamentPair(x.season,s.world,r.proof);if(!tournamentPlan(s,p))throw Error('tournament_result_rejected');
  delete s.player.flags.battle;s.player.hp=m.restore.hp;s.player.mp=m.restore.mp;
  const result=p.ok?p.season.entries.find(e=>e.playerId===s.player.id)!.schedule.find(row=>row.matchId===m.matchId)!.result!:undefined;
  const labels:Record<string,string>={player_won:'整对获胜',player_lost:'整对告负',draw:'未分胜负',forfeited:'弃权'};
  const event:GameEvent={t:'sys',actor:s.player.id,loc:s.player.loc,audience:'self',memo:true,
   text:`第${m.seasonNo}届地区试会，本人与${m.enemy.name}的三局两胜结果：${labels[result?.outcome??'']??'待核对'}。`};
  events.push(event);s.tournamentMutation!.result={match:m,event};
 }else{
  if(m.bout!==x.match!.bout)projection(s,m);else {const rec=s.player.flags.battle!;rec.state=structuredClone(m.battle);rec.lastAt=s.now??rec.lastAt;}
  s.player.hp=m.battle.player.hp;s.player.mp=Math.min(s.player.mpMax,m.battle.player.mp);
 }
 s.tournamentMutation??={season:x.season,expectedRevision:x.expectedRevision};
 s.tournamentMutation.match=m;s.tournamentMutation.matchRevision=x.matchRevision;x.match=m;s.acted=true;return true;
}
tournamentDriver({
 submit(s,e,input){const x=s.tournamentContext,m=x?.match;if(!x?.enabled||!m)return {ok:false,reason:'bad_command'};
  const cmd=input.cmd!;let success=false;
  for(let i=0;i<(cmd.t==='auto'?90:1);i++){
   const active=x.match!;if(active.finished)break;
   const r=stepTournamentMatch(active,{battleId:tournamentBattleId(active),bout:active.bout,turn:active.battle.round,cmd,nowHour:clockHour(s.world)},battleContent());
   if(!storeStep(s,e,r,cmd))return {ok:false,reason:'bad_command'};success=true;
  }
  return success?{ok:true}:{ok:false,reason:'bad_command'};
 },
 idle(s,e,rec){const x=s.tournamentContext,m=x?.match;
  if(!x?.enabled){
   // Turning this feature off must not strand a player behind the battle Gateway guard.
   // Keep the tournament ledger frozen, but remove its old projection through a real action transaction.
   if(s.tournamentDisabled&&rec.restore){delete s.player.flags.battle;s.player.hp=rec.restore.hp;s.player.mp=rec.restore.mp;say(s,e,'试会暂停，已退出交手并恢复参赛前气血与灵力。');return true;}
   return false;
  }
  if(!m)throw Error('missing_tournament_match');
  if(m.finished){delete s.player.flags.battle;s.player.hp=m.restore.hp;s.player.mp=m.restore.mp;say(s,e,'本届对阵已经截止，已恢复参赛前气血与灵力。');return true;}
  if(clockHour(s.world)>=m.deadlineHour)return storeStep(s,e,expireTournamentMatch(m,clockHour(s.world)));
  if(s.now!==undefined&&s.now-rec.lastAt>=30*60*1000){this.submit(s,e,{cmd:{t:'auto'}});return true;}return false;
 }
});
export function performTournament(s:GameState,e:GameEvent[],a:Action):void {
 const x=s.tournamentContext,r=parseTournamentRequest(a.tournament,x?.season.config.rules==='golden_v2');
 if(!x?.enabled){say(s,e,'地区试会暂未开放。');return;}
 if(!r||r.tournamentId!==x.season.config.id||r.seasonNo!==x.season.seasonNo){say(s,e,'试会届号已变化，请刷新后再试。');return;}
 const locationOk=r.op==='start'?s.player.loc===x.opponentLocations.get(r.npcId!):r.op==='register'?s.player.loc===x.registrationLocation:x.atVenue||s.player.loc===x.registrationLocation;
 if(!locationOk||s.player.flags.journey||s.player.flags.secretRealm?.run||s.player.flags.battle){say(s,e,'请到对应办理地点，且须结束当前行程或交手。');return;}
 let plan:TournamentPlan<unknown>;
 const common={worldId:x.season.worldId,playerId:s.player.id};
 if(r.op==='register'){
  if(!x.registrationAvailable){say(s,e,'登记职事当前无法受理，请稍后再来。');return;}
  plan=registerTournament(x.season,s.world,{...common,requestId:r.requestId,stage:playerStage(s.player),divisionId:r.divisionId!,
   ...(isSectMember(s.player)?{sectId:selectedSectId(s.player)}:{})});
 }else if(r.op==='withdraw')plan=withdrawTournament(x.season,s.world,common.worldId,common.playerId);
 else if(r.op==='start'){
  if(x.refereeAvailable===false){say(s,e,'本档裁判当前无法核对赛程，请稍后再来。');return;}
  const npc=x.npcs.get(r.npcId!),enemy=x.units.get(r.npcId!);if(!npc||!enemy){say(s,e,'该对手目前不能参会。');return;}
  const p=startTournamentPair(x.season,s.world,{...common,npcId:r.npcId!,player:x.player,enemy,npc,
   restore:{hp:s.player.hp,mp:s.player.mp},playerAvailable:s.player.hp>0},battleContent());plan=p;
  if(p.ok){projection(s,p.value);s.tournamentMutation={season:p.season,expectedRevision:x.expectedRevision,match:p.value};x.match=p.value;}
 }else{
  const p=claimTournamentReward(x.season,s.world,{...common,kind:r.kind!,currentSectId:isSectMember(s.player)?selectedSectId(s.player):undefined});plan=p;
  if(p.ok&&!p.value.replay){const reward=p.value;
   if(!Number.isSafeInteger(s.player.cult+reward.cult))throw Error('tournament_cult_overflow');
   if(reward.contribution&&!grant(beginContributionAction(s.player,e),'event_reward',reward.contribution,`g6_${r.seasonNo}_${r.kind}`).ok)throw Error('tournament_contribution_rejected');
   s.player.cult+=reward.cult;s.tournamentMutation={season:p.season,expectedRevision:x.expectedRevision,reward};
   if(reward.title==='champion'){
    const event:GameEvent={t:'good',actor:s.player.id,loc:s.player.loc,audience:'self',memo:true,text:`第${r.seasonNo}届${x.season.config.title}，本档规定对手全部实际取胜，记地区试会全胜。`};
    e.push(event);s.tournamentMutation.deedEvent=event;
   }
  }
 }
 if(!plan.ok){say(s,e,'本次试会操作未生效：'+plan.reason);return;}
 tournamentPlan(s,plan);s.acted=true;say(s,e,r.op==='claim'?'试会奖励已核对；已领项目不会重复发放。':r.op==='register'?'已报名，参赛分档在本届内固定。':r.op==='withdraw'?'已退出本届试会。':'三局两胜开始，可在原交手面板出招。');
}
