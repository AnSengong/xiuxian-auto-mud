/** CH3-G3-V-RULE: pure plans. All mutations belong to the original Action/Runtime transaction. */
import type { Player, GameEvent } from './types.ts';
import type { BattleRecord, BattleSpec } from './battle/session.ts';
import { parseBattleRecord } from './battle/session.ts';
import type { BattleEnd, Unit } from './battle/types.ts';
import { playerUnit } from './battle/attributes.ts';
import { playerStage } from './cultivation/player-stage.ts';
import { ENEMY_ID_PREFIX } from './battle/enemy.ts';
import { ENEMY_MOVES } from './data/enemy-battle.ts';
import { VISITOR_BATTLE_KIND, VISITOR_HISTORY_LIMIT, VISITOR_MAX_ROUNDS, validateVisitorConfig, visitorBattleRules, type VisitorActivityConfig } from './data/ch3-visitor.ts';

export type VisitorOutcome = BattleEnd|'withdrawn';
export interface VisitorReceipt {
  battleId:string; actor:string; activityId:string; configVersion:1; sequence:number; npcId:string;
  outcome:VisitorOutcome; at:number; returnTo:string; rounds:number;
}
export interface VisitorLedger {version:1;activityId:string;configVersion:1;sequence:number;receipts:VisitorReceipt[];}
export interface VisitorContext { npcId:string; npcLoc:string; npcAvailable:boolean; playerAvailable:boolean; seed:number; }
export type VisitorRefusal = 'wrong_location'|'battle_busy'|'player_unavailable'|'attendant_unavailable'|'defeated'|'invalid_player'|'cultivator_required'|'invalid_ledger'|'sequence_exhausted'|'invalid_seed'|'invalid_battle'|'stale'|'already_settled'|'invalid_outcome'|'invalid_time';
const OUTCOMES: readonly VisitorOutcome[]=['player_won','player_lost','player_fled','enemy_fled','round_limit','withdrawn'];
const KEYS=['battleId','actor','activityId','configVersion','sequence','npcId','outcome','at','returnTo','rounds'];
const obj=(x:unknown):x is Record<string,unknown>=>!!x && typeof x==='object' && !Array.isArray(x);
const exact=(x:Record<string,unknown>,keys:readonly string[])=>Object.keys(x).length===keys.length && keys.every(k=>Object.hasOwn(x,k));
const integer=(x:unknown,min=0):x is number=>typeof x==='number' && Number.isSafeInteger(x) && x>=min;
const actorId=(x:unknown):x is string=>typeof x==='string' && /^[A-Za-z0-9_-]{1,96}$/.test(x);

export function visitorBattleId(c:VisitorActivityConfig,actor:string,sequence:number):string {
  validateVisitorConfig(c);
  if(!actorId(actor)||!integer(sequence,1))throw Error('invalid_visitor_battle_identity');
  return 'visitor:'+c.id+':'+actor+':'+sequence;
}
export function emptyVisitorLedger(c:VisitorActivityConfig):VisitorLedger {
  validateVisitorConfig(c);
  return {version:1,activityId:c.id,configVersion:1,sequence:0,receipts:[]};
}
/** null refuses corrupt/foreign records; never replace null with an empty privileged record. */
export function parseVisitorLedger(raw:unknown,c:VisitorActivityConfig,actor:string):VisitorLedger|null {
  validateVisitorConfig(c);
  if(!actorId(actor)||!obj(raw)||!exact(raw,['version','activityId','configVersion','sequence','receipts'])||raw.version!==1||raw.activityId!==c.id||raw.configVersion!==c.version||!integer(raw.sequence)||!Array.isArray(raw.receipts)||raw.receipts.length>VISITOR_HISTORY_LIMIT)return null;
  const receipts:VisitorReceipt[]=[];
  let previous=0;
  for(const r of raw.receipts) {
    if(!obj(r)||!exact(r,KEYS)||r.actor!==actor||r.activityId!==c.id||r.configVersion!==c.version||r.npcId!==c.attendant.id||!integer(r.sequence,1)||r.sequence<=previous||r.sequence>raw.sequence||r.battleId!==visitorBattleId(c,actor,r.sequence)||!OUTCOMES.includes(r.outcome as VisitorOutcome)||!integer(r.at)||r.returnTo!==c.outer.id||!integer(r.rounds,1)||r.rounds>VISITOR_MAX_ROUNDS)return null;
    receipts.push({...r} as unknown as VisitorReceipt);previous=r.sequence;
  }
  return {version:1,activityId:c.id,configVersion:1,sequence:raw.sequence,receipts};
}
export function visitorEnemyUnit(c:VisitorActivityConfig):Unit {
  validateVisitorConfig(c);
  return {id:ENEMY_ID_PREFIX+c.opponent.key,side:'enemy',name:c.attendant.name,hp:c.opponent.hp,hpMax:c.opponent.hp,mp:0,mpMax:0,atk:c.opponent.atk,magic:0,def:c.opponent.def,res:c.opponent.res,acc:0,eva:0,
    dmg:{variance:3,bias:-1,min:1},flee:0,affinity:{},element:'metal',abilities:[ENEMY_MOVES.charge,ENEMY_MOVES.smash],items:{},cooldowns:{},statuses:[],shields:[],immuneUntil:{},auto:false};
}
export type VisitorStartPlan={ok:false;reason:VisitorRefusal}|{ok:true;spec:BattleSpec;battleId:string;nextLedger:VisitorLedger;location:string;};
export function planVisitorStart(p:Player,c:VisitorActivityConfig,rawLedger:unknown,ctx:VisitorContext):VisitorStartPlan {
  validateVisitorConfig(c);
  const no=(reason:VisitorRefusal):VisitorStartPlan=>({ok:false,reason});
  if(p.flags.battle)return no('battle_busy');
  if(p.loc!==c.outer.id)return no('wrong_location');
  if(!ctx.playerAvailable)return no('player_unavailable');
  if(ctx.npcId!==c.attendant.id||ctx.npcLoc!==c.outer.id||!ctx.npcAvailable)return no('attendant_unavailable');
  if(![p.hp,p.hpMax,p.mp,p.mpMax].every(x=>integer(x))||p.hp>p.hpMax||p.mp>p.mpMax||p.hpMax<=0)return no('invalid_player');
  if(p.hp<=0)return no('defeated');
  try{if(playerStage(p).realmId==='mortal')return no('cultivator_required');}catch{return no('invalid_player');}
  const ledger=parseVisitorLedger(rawLedger,c,p.id);
  if(!ledger)return no('invalid_ledger');
  if(ledger.sequence!==0 && ledger.receipts[ledger.receipts.length-1]?.sequence!==ledger.sequence)return no('invalid_ledger');
  if(ledger.sequence===Number.MAX_SAFE_INTEGER)return no('sequence_exhausted');
  if(!integer(ctx.seed)||ctx.seed>0xffffffff)return no('invalid_seed');
  const nextLedger={...ledger,sequence:ledger.sequence+1},battleId=visitorBattleId(c,p.id,nextLedger.sequence);
  return {ok:true,battleId,nextLedger,location:c.ring.id,spec:{kind:VISITOR_BATTLE_KIND,meta:{activityId:c.id,configVersion:c.version,sequence:nextLedger.sequence,returnTo:c.outer.id,npcId:c.attendant.id},
    player:playerUnit(p,0.5),enemy:visitorEnemyUnit(c),rules:visitorBattleRules(),seed:ctx.seed,restoreAfter:true}};
}

export function visitorMoveRefusal(to:string,c:VisitorActivityConfig):'confirm_first'|undefined {
  return to===c.ring.id?'confirm_first':undefined;
}
/** Verify only a configured visitor battle; generic/foreign battle kinds get no restore/yield rights. */
function parseVisitorRecord(raw:unknown,p:Player,c:VisitorActivityConfig,rawLedger:unknown,terminal:boolean):BattleRecord|null {
  validateVisitorConfig(c);
  // The original persistence parser correctly refuses ended battles. A settler receives an
  // in-memory terminal record instead; validate its envelope separately, retaining its end fact.
  let activeRaw=raw,end:BattleEnd|undefined;
  if(terminal && obj(raw) && obj(raw.state)) {
    if(raw.state.ended!==undefined && !OUTCOMES.slice(0,5).includes(raw.state.ended as BattleEnd))return null;
    end=raw.state.ended as BattleEnd|undefined;
    const {ended:_ended,...activeState}=raw.state;
    activeRaw={...raw,state:activeState};
  }
  const ledger=parseVisitorLedger(rawLedger,c,p.id),rec=parseBattleRecord(activeRaw);
  if(!ledger||ledger.sequence<1||!rec||!integer(p.hpMax,1)||!integer(p.mpMax)||rec.kind!==VISITOR_BATTLE_KIND||p.loc!==c.ring.id||rec.id!==visitorBattleId(c,p.id,ledger.sequence)||!exact(rec.meta,['activityId','configVersion','sequence','returnTo','npcId'])
    ||rec.meta.activityId!==c.id||rec.meta.configVersion!==c.version||rec.meta.sequence!==ledger.sequence||rec.meta.returnTo!==c.outer.id||rec.meta.npcId!==c.attendant.id
    ||!rec.restore||!integer(rec.restore.hp,1)||rec.restore.hp>p.hpMax||!integer(rec.restore.mp)||rec.restore.mp>p.mpMax
    ||!exact(rec.state.rules as unknown as Record<string,unknown>,['lethal','allowFlee','maxRounds','bannedSources'])||rec.state.rules.lethal||!rec.state.rules.allowFlee||rec.state.rules.maxRounds!==VISITOR_MAX_ROUNDS||JSON.stringify(rec.state.rules.bannedSources)!==JSON.stringify(['pill','talisman'])
    ||rec.state.round>VISITOR_MAX_ROUNDS||rec.state.player.id!==p.id||rec.state.enemy.id!==ENEMY_ID_PREFIX+c.opponent.key||rec.state.enemy.hpMax!==c.opponent.hp||rec.state.enemy.atk!==c.opponent.atk||rec.state.enemy.def!==c.opponent.def||rec.state.enemy.res!==c.opponent.res
    ||JSON.stringify(rec.state.enemy.abilities)!==JSON.stringify([ENEMY_MOVES.charge,ENEMY_MOVES.smash]))return null;
  if(!terminal && (rec.state.player.hp<1||rec.state.enemy.hp<=0))return null;
  if(end!==undefined)rec.state.ended=end;
  return rec;
}
export function parseVisitorBattle(raw:unknown,p:Player,c:VisitorActivityConfig,rawLedger:unknown):BattleRecord|null {
  return parseVisitorRecord(raw,p,c,rawLedger,false);
}
export function visitorWithdrawRefusal(raw:unknown,p:Player,c:VisitorActivityConfig,ledger:unknown,battleId:string,turn:number):VisitorRefusal|undefined {
  const rec=parseVisitorBattle(raw,p,c,ledger);
  if(!rec||rec.state.ended)return 'invalid_battle';
  if(rec.id!==battleId||rec.state.round!==turn)return 'stale';
  return undefined;
}
export type VisitorFinishPlan={ok:false;reason:VisitorRefusal}|{ok:true;nextLedger:VisitorLedger;hp:number;mp:number;location:string;event:GameEvent;};
export function planVisitorFinish(raw:unknown,p:Player,c:VisitorActivityConfig,rawLedger:unknown,outcome:VisitorOutcome,at:number):VisitorFinishPlan {
  const no=(reason:VisitorRefusal):VisitorFinishPlan=>({ok:false,reason});
  const ledger=parseVisitorLedger(rawLedger,c,p.id);
  if(!ledger)return no('invalid_ledger');
  // Duplicate settlement refuses before checking the already-returned player's location.
  if(obj(raw)&&ledger.receipts.some(r=>r.battleId===raw.id))return no('already_settled');
  const rec=parseVisitorRecord(raw,p,c,ledger,true);
  if(!rec)return no('invalid_battle');
  if(!OUTCOMES.includes(outcome)|| (outcome==='withdrawn'?rec.state.ended!==undefined:rec.state.ended!==outcome))return no('invalid_outcome');
  if((outcome==='player_won' && rec.state.enemy.hp>0)||(outcome==='player_lost' && rec.state.player.hp>1)||(outcome==='round_limit' && rec.state.round!==VISITOR_MAX_ROUNDS))return no('invalid_outcome');
  if(!integer(at)||at<rec.startedAt)return no('invalid_time');
  const receipt:VisitorReceipt={battleId:rec.id,actor:p.id,activityId:c.id,configVersion:1,sequence:ledger.sequence,npcId:c.attendant.id,outcome,at,returnTo:c.outer.id,rounds:rec.state.round};
  const nextLedger={...ledger,receipts:[...ledger.receipts.slice(-(VISITOR_HISTORY_LIMIT-1)),receipt]};
  const text=outcome==='player_won'?'你赢下了这一场试剑。':outcome==='withdrawn'||outcome==='player_fled'?'你认输收手。':outcome==='round_limit'?'十个照面已过，这一场尚未取胜。':outcome==='enemy_fled'?'对方收手，这一场未计胜负。':'这一场你未能取胜。';
  return {ok:true,nextLedger,hp:rec.restore!.hp,mp:rec.restore!.mp,location:c.outer.id,event:{t:outcome==='player_won'?'good':'sys',text:text+' 气血与灵力恢复到开场前，返回'+c.outer.name+'。',loc:c.outer.id,actor:p.id,audience:'self'}};
}
