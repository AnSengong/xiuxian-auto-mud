/** Pure BO3 adapter around the original engine; no second combat implementation. */
import { createBattle, planEnemyIntent, resolveRound } from './battle/engine.ts';
import type { BattleContent, BattleEnd, BattleState, BattleEvent, Command, Side, Unit } from './battle/types.ts';
import type { BattleSpec } from './battle/session.ts';
import type { TournamentDivisionId } from './data/ch3-tournament.ts';
import { tournamentPolicy, tournamentPolicyDivisions, tournamentAgility, uint } from './ch3-tournament-policy.ts';

export interface TournamentMatchIdentity {
  worldId: string; tournamentId: string; seasonNo: number; playerId: string; npcId: string;
  divisionId: TournamentDivisionId; matchId: string; seed: number; policyVersion: string;
}
export interface TournamentMatch extends TournamentMatchIdentity {
  version: 1; bout: number; firstSide: Side; deadlineHour: number;
  player: Unit; enemy: Unit; restore: { hp: number; mp: number };
  battle: BattleState; ends: BattleEnd[]; finished: boolean;
}
export interface TournamentMatchResult extends TournamentMatchIdentity {
  outcome: 'player_won' | 'player_lost' | 'draw' | 'forfeited';
  ends: readonly BattleEnd[]; realWin: boolean; playedBouts: number;
}
/** Transient result certificate; never accepted from serialized model/client data. */
export interface TournamentMatchProof { readonly kind: 'tournament_match_proof' }
const proofs = new WeakMap<TournamentMatchProof, TournamentMatchResult>();
export function tournamentMatchResult(proof: TournamentMatchProof): TournamentMatchResult | undefined {
  const r = proofs.get(proof); return r ? structuredClone(r) : undefined;
}
function certificate(m: TournamentMatch, outcome: TournamentMatchResult['outcome']): TournamentMatchProof {
  const proof = Object.freeze({ kind: 'tournament_match_proof' as const });
  const { worldId,tournamentId,seasonNo,playerId,npcId,divisionId,matchId,seed,policyVersion } = m;
  proofs.set(proof, { worldId,tournamentId,seasonNo,playerId,npcId,divisionId,matchId,seed,policyVersion,
    outcome, ends: [...m.ends], realWin: outcome === 'player_won' && m.ends.filter(e => e === 'player_won').length === 2,
    playedBouts: m.ends.length });
  return proof;
}
const wins = (m: TournamentMatch) => m.ends.filter(e => e === 'player_won' || e === 'enemy_fled').length;
const losses = (m: TournamentMatch) => m.ends.filter(e => e === 'player_lost').length;
function freshBattle(m: TournamentMatch, content: BattleContent): BattleState {
  const p = structuredClone(m.player), e = structuredClone(m.enemy);
  p.hp = p.hpMax; p.mp = p.mpMax; e.hp = e.hpMax; e.mp = e.mpMax;
  for (const u of [p,e]) { u.statuses=[];u.shields=[];u.cooldowns={};u.immuneUntil={};u.auto=false;delete u.lastCommand; }
  const pa = tournamentAgility(p), ea = tournamentAgility(e);
  const first: Side = m.bout === 1 ? m.firstSide : m.bout === 2 ? (m.firstSide === 'player' ? 'enemy' : 'player')
    : pa === ea ? ((m.seed & 2) ? 'enemy' : 'player') : pa > ea ? 'player' : 'enemy';
  return planEnemyIntent(createBattle(p,e,{lethal:false,allowFlee:true,maxRounds:tournamentPolicy(m.policyVersion).maxRounds,
    tournamentInitiative:{first,playerAgility:pa,enemyAgility:ea}}, (m.seed + m.bout) >>> 0),content);
}
export function createTournamentMatch(identity: TournamentMatchIdentity, player: Unit, enemy: Unit,
  restore: {hp:number;mp:number}, deadlineHour: number, content: BattleContent): TournamentMatch {
  tournamentPolicy(identity.policyVersion);
  if (!tournamentPolicyDivisions(identity.policyVersion).some(d=>d.id===identity.divisionId)||!uint(identity.seed) || identity.seed > 0xffffffff
    || player.side !== 'player' || enemy.side !== 'enemy' || player.id !== identity.playerId || enemy.id !== identity.npcId
    || !uint(deadlineHour) || !Number.isFinite(restore.hp) || restore.hp <= 0 || restore.hp > player.hpMax
    || !Number.isFinite(restore.mp) || restore.mp < 0 || restore.mp > player.mpMax) throw Error('invalid_tournament_match');
  for(const unit of [player,enemy])if(![unit.hpMax,unit.mpMax,unit.atk,unit.magic,unit.def,unit.res,unit.acc,unit.eva].every(Number.isFinite)
    ||unit.hpMax<=0||unit.mpMax<0||Object.values(unit.items).some(n=>!uint(n)))throw Error('invalid_tournament_unit');
  const m = { ...identity, version:1 as const,bout:1,firstSide:(identity.seed & 1 ? 'enemy':'player') as Side,deadlineHour,
    player:structuredClone(player),enemy:structuredClone(enemy),restore:{...restore},ends:[],finished:false } as unknown as TournamentMatch;
  m.battle=freshBattle(m,content);return m;
}
export function tournamentBattleId(m: TournamentMatch): string { return [m.worldId,m.tournamentId,m.playerId,m.matchId,'bout',m.bout].join('_'); }
export function tournamentBattleSpec(m: TournamentMatch): BattleSpec {
  return {kind:'ch3_tournament',meta:{worldId:m.worldId,tournamentId:m.tournamentId,seasonNo:m.seasonNo,
    playerId:m.playerId,npcId:m.npcId,matchId:m.matchId,bout:m.bout},player:structuredClone(m.battle.player),enemy:structuredClone(m.battle.enemy),
    rules:structuredClone(m.battle.rules),seed:(m.seed+m.bout)>>>0,restoreAfter:true};
}
export type MatchStep = {ok:false;reason:string} | {ok:true;match:TournamentMatch;proof?:TournamentMatchProof;
  restore?:{hp:number;mp:number};consumed:Record<string,number>;events?:BattleEvent[];resolvedBattle?:BattleState};
/** No API accepts a reported winner: only the engine command can produce a bout result. */
export function stepTournamentMatch(m: TournamentMatch, request:{battleId:string;bout:number;turn:number;cmd:Command;nowHour:number}, content:BattleContent):MatchStep {
  if(m.finished||m.battle.ended)return {ok:false,reason:'already_finished'};
  if(request.battleId!==tournamentBattleId(m)||request.bout!==m.bout||request.turn!==m.battle.round)return {ok:false,reason:'stale'};
  if(!uint(request.nowHour))return {ok:false,reason:'invalid_clock'};
  if(request.nowHour>=m.deadlineHour)return {ok:false,reason:'expired'};
  const next=structuredClone(m),consumed:Record<string,number>={};
  // A tournament surrender is guaranteed and ends the whole pair, not a probabilistic flee roll.
  if(request.cmd.t==='flee') {
    next.ends.push('player_fled');next.finished=true;
    return {ok:true,match:next,proof:certificate(next,'forfeited'),restore:{...next.restore},consumed};
  }
  const r=resolveRound(next.battle,request.cmd,content);
  if(!r.ok)return {ok:false,reason:r.reason};
  next.battle=r.state;
  for(const e of r.events)if(e.t==='item_used'&&e.unit==='player')consumed[e.item]=(consumed[e.item]??0)+1;
  const end=r.state.ended;
  if(!end)return {ok:true,match:next,consumed,events:r.events,resolvedBattle:r.state};
  next.ends.push(end);
  // Full HP/MP per bout; the remaining match inventory, not the original inventory, is carried over.
  next.player.items={...r.state.player.items};next.enemy.items={...r.state.enemy.items};
  if(wins(next)>=2||losses(next)>=2||next.ends.length>=3) {
    next.finished=true;
    const outcome=wins(next)>=2?'player_won':losses(next)>=2?'player_lost':'draw';
    return {ok:true,match:next,proof:certificate(next,outcome),restore:{...next.restore},consumed,events:r.events,resolvedBattle:r.state};
  }
  next.bout++;next.battle=freshBattle(next,content);
  return {ok:true,match:next,consumed,events:r.events,resolvedBattle:r.state};
}
export function expireTournamentMatch(m:TournamentMatch,nowHour:number):MatchStep {
  if(m.finished)return {ok:false,reason:'already_finished'};
  if(!uint(nowHour)||nowHour<m.deadlineHour)return {ok:false,reason:'not_expired'};
  const next=structuredClone(m);next.finished=true;
  return {ok:true,match:next,proof:certificate(next,'forfeited'),restore:{...next.restore},consumed:{}};
}
