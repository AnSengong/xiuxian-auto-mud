/** V3 BO3 lifecycle only. Damage, abilities, inventory consumption and RNG use the existing engine. */
import {createBattle,planEnemyIntent,resolveRound,validateContent} from '../battle/engine.ts';
import {tournamentAgility} from '../ch3-tournament-policy.ts';
import type {BattleContent,Unit,Side} from '../battle/types.ts';
import type {CompetitionMatch,CompetitionMatchIdentity,CompetitionMatchProof,CompetitionMatchResult,CompetitionMatchStep,CompetitionRequestFor} from './types.ts';
import {parseCompetitionRequest,requireThat,uint} from './policy.ts';

const proofs=new WeakMap<CompetitionMatchProof,CompetitionMatchResult>();
export function competitionMatchResult(proof:CompetitionMatchProof):CompetitionMatchResult|undefined {
  const r=proofs.get(proof);return r?structuredClone(r):undefined;
}
function proofOf(m:CompetitionMatch,outcome:CompetitionMatchResult['outcome']):CompetitionMatchProof {
  const p=Object.freeze({kind:'pgx_competition_match_proof' as const});
  const {worldId,competitionId,seasonId,seasonNo,ownerId,npcId,divisionId,matchId,seed,policyVersion}=m;
  proofs.set(p,{worldId,competitionId,seasonId,seasonNo,ownerId,npcId,divisionId,matchId,seed,policyVersion,
    outcome,ends:[...m.ends],realWin:outcome==='player_won'&&m.ends.filter(e=>e==='player_won').length===2,
    playedBouts:m.ends.filter(e=>e!=='enemy_fled'&&e!=='player_fled').length,finishReason:m.finishReason!});
  return p;
}
export function validateCompetitionUnit(u:Unit,side:'player'|'enemy',id:string,content:BattleContent):void {
  requireThat(u&&u.id===id&&u.side===side&&[u.hp,u.hpMax,u.mp,u.mpMax,u.atk,u.magic,u.def,u.res,u.acc,u.eva,u.flee,u.dmg?.variance,u.dmg?.bias,u.dmg?.min].every(Number.isFinite)
    &&u.hpMax>0&&u.mpMax>=0&&u.hp>0&&u.hp<=u.hpMax&&u.mp>=0&&u.mp<=u.mpMax&&u.dmg.variance>=0,'invalid_unit');
  requireThat(u.items&&Object.values(u.items).every(uint)&&Array.isArray(u.abilities)&&u.abilities.every(id=>content.abilities.has(id)),'invalid_unit_content');
}
function freshBattle(m:CompetitionMatch,content:BattleContent){
  const p=structuredClone(m.player),e=structuredClone(m.enemy);
  for(const u of [p,e]){u.hp=u.hpMax;u.mp=u.mpMax;u.statuses=[];u.shields=[];u.cooldowns={};u.immuneUntil={};u.auto=false;delete u.lastCommand;}
  const pa=tournamentAgility(p),ea=tournamentAgility(e),first0:Side=m.seed&1?'enemy':'player';
  const first:Side=m.bout===1?first0:m.bout===2?(first0==='enemy'?'player':'enemy'):pa===ea?(m.seed&2?'enemy':'player'):pa>ea?'player':'enemy';
  return planEnemyIntent(createBattle(p,e,{lethal:false,allowFlee:true,maxRounds:30,tournamentInitiative:{first,playerAgility:pa,enemyAgility:ea}},(m.seed+m.bout)>>>0),content);
}
export function createCompetitionMatch(identity:CompetitionMatchIdentity,player:Unit,enemy:Unit,restore:{hp:number;mp:number},deadlineHour:number,content:BattleContent):CompetitionMatch {
  requireThat(identity.policyVersion==='pgx-tournament-v3'&&uint(identity.seed)&&identity.seed<=0xffffffff&&uint(deadlineHour),'invalid_match');
  validateCompetitionUnit(player,'player',identity.ownerId,content);validateCompetitionUnit(enemy,'enemy',identity.npcId,content);
  requireThat(Number.isFinite(restore.hp)&&restore.hp>0&&restore.hp<=player.hpMax&&Number.isFinite(restore.mp)&&restore.mp>=0&&restore.mp<=player.mpMax,'invalid_restore');
  const m={...identity,version:1 as const,revision:0,bout:1,deadlineHour,contentSnapshot:{version:1,abilities:[...content.abilities.values()].map(a=>structuredClone(a)),statuses:[...content.statuses.values()].map(s=>structuredClone(s))},player:structuredClone(player),enemy:structuredClone(enemy),restore:{...restore},ends:[],finished:false,finishReason:null} as unknown as CompetitionMatch;
  m.battle=freshBattle(m,content);return m;
}
export const competitionBattleId=(m:CompetitionMatch):string=>`${m.seasonId}:${m.ownerId}:${m.matchId}:${m.bout}`;
const no=(reason:string):CompetitionMatchStep=>({ok:false,reason});
/** Persisted matches may resume by executing the next legal command. There is no JSON-winner/proof deserializer. */
export function stepCompetitionMatch(m:CompetitionMatch,raw:CompetitionRequestFor<'battle_cmd'>,nowHour:number,content:BattleContent):CompetitionMatchStep {
  try{
    const r=parseCompetitionRequest(raw);if(!r||r.op!=='battle_cmd')return no('invalid_request');
    content=competitionBattleContent(m,content);
    if(m.version!==1||m.policyVersion!=='pgx-tournament-v3'||!uint(m.revision))return no('unknown_policy');
    if(r.competitionId!==m.competitionId||r.seasonId!==m.seasonId||r.matchId!==m.matchId)return no('scope_mismatch');
    if(r.expectedRevision!==m.revision||r.battleId!==competitionBattleId(m)||r.bout!==m.bout||r.round!==m.battle.round)return no('stale');
    if(m.finished||m.battle.ended)return no('already_finished');
    if(!uint(nowHour))return no('invalid_clock');if(nowHour>=m.deadlineHour)return no('expired');
    const next=structuredClone(m),consumed:Record<string,number>={},events:Extract<CompetitionMatchStep,{ok:true}>['events']=[];
    next.revision++;requireThat(uint(next.revision),'revision_overflow');
    if(r.command.t==='flee'){
      next.ends.push('player_fled');next.finished=true;next.finishReason='withdrawn';
      return {ok:true,match:next,expectedRevision:m.revision,consumed,events,proof:proofOf(next,'forfeited'),restore:{...next.restore}};
    }
    for(let n=0;n<(r.command.t==='auto'?90:1);n++){
      const step=resolveRound(next.battle,r.command,content);if(!step.ok)return no(step.reason);
      next.battle=step.state;events.push(...step.events);
      for(const e of step.events)if(e.t==='item_used'&&e.unit==='player')consumed[e.item]=(consumed[e.item]??0)+1;
      if(!step.state.ended)continue;
      next.ends.push(step.state.ended);next.player.items={...step.state.player.items};next.enemy.items={...step.state.enemy.items};
      const wins=next.ends.filter(x=>x==='player_won').length,losses=next.ends.filter(x=>x==='player_lost').length;
      if(wins>=2||losses>=2||next.ends.length>=3){
        next.finished=true;next.finishReason='played';
        return {ok:true,match:next,expectedRevision:m.revision,consumed,events,proof:proofOf(next,wins>=2?'player_won':losses>=2?'player_lost':'draw'),restore:{...next.restore}};
      }
      next.bout++;next.battle=freshBattle(next,content);
    }
    return {ok:true,match:next,expectedRevision:m.revision,consumed,events};
  }catch(e){return no(e instanceof Error?e.message:'invalid_match');}
}
/** System recovery is distinct from player surrender; it cannot manufacture a win or refund items. */
export function recoverCompetitionMatch(m:CompetitionMatch,expectedRevision:number,reason:'expired'|'feature_off'|'incompatible',nowHour:number,max:{hp:number;mp:number}):CompetitionMatchStep {
  if(m.version!==1||m.policyVersion!=='pgx-tournament-v3'||!uint(m.revision))return no('unknown_policy');
  if(expectedRevision!==m.revision)return no('stale');if(m.finished)return no('already_finished');
  if(!uint(nowHour)||reason==='expired'&&nowHour<m.deadlineHour)return no('not_expired');
  if(!Number.isFinite(max.hp)||max.hp<=0||!Number.isFinite(max.mp)||max.mp<0)return no('invalid_restore');
  const next=structuredClone(m);next.revision++;if(!uint(next.revision))return no('revision_overflow');
  next.finished=true;next.finishReason=reason;
  return {ok:true,match:next,expectedRevision:m.revision,consumed:{},events:[],proof:proofOf(next,'forfeited'),restore:{hp:Math.min(next.restore.hp,max.hp),mp:Math.min(next.restore.mp,max.mp)}};
}

export function competitionBattleContent(m:CompetitionMatch,base:BattleContent):BattleContent{const saved=m.contentSnapshot;if(saved?.version!==1||!Array.isArray(saved.abilities)||!Array.isArray(saved.statuses))throw Error('match_content_unavailable');const content={...base,abilities:new Map(saved.abilities.map(a=>[a.id,a])),statuses:new Map(saved.statuses.map(s=>[s.id,s]))};requireThat(content.abilities.size===saved.abilities.length&&content.statuses.size===saved.statuses.length&&!validateContent(content).length,'invalid_match_content');return content;}
