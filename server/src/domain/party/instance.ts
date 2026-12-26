import type { Player, WorldState } from '../types.ts';
import type { PartyMember } from './contracts.ts';
import { memberKey } from './contracts.ts';
import { newTeamSession, PARTY_ROUND_MS, type TeamSession } from './session.ts';
import { createTeamBattle } from './combat-adapter.ts';
import { partyDungeon } from '../data/party-dungeons.ts';
import { partyNpcKitFor } from '../data/party-npcs.ts';
import { realmDef, realmEnemy } from '../secret-realm/registry.ts';
import { BEASTS } from '../world-data.ts';
import { playerUnit } from '../battle/attributes.ts';
import { enemyUnit } from '../battle/enemy.ts';
import { battleContent } from '../battle/content.ts';
import { npcDefOf } from '../npc-registry.ts';
import { npcRankOf } from '../enemy-catalog.ts';
import { sparOpponentUnit } from '../spar-action.ts';
import { NPC_ID_PREFIX } from '../battle/npc-policy.ts';
import { relationOf } from '../relations.ts';
import { familiarityOf } from '../social.ts';
import { followNpcUnit, scaleDungeonEnemy, stageStatsOf } from './follow.ts';
import { playerStage } from '../cultivation/player-stage.ts';
import type { CultivationStage } from '../cultivation/stage.ts';
import { hashSeed } from '../store.ts';

export function dungeonEnemy(templateId:string,index:number){
  const d=partyDungeon(templateId);
  if(d?.trial){
    /* Region backed: the region's own registered enemy, ramped per stage (hp x, attack x sqrt). */
    const key=d.trial.enemyKeys[index],beast=key&&BEASTS.find(b=>b.key===key);if(!beast||index<0||index>=d.stages.length)throw Error('party_enemy_missing');
    const u=enemyUnit(beast),m=d.trial.stageScale[index]!,hp=Math.round(u.hpMax*m);
    return m===1?u:{...u,hp,hpMax:hp,atk:Math.max(1,Math.round(u.atk*Math.sqrt(m)))};
  }
  const r=d&&d.realmKey?realmDef(d.realmKey):undefined;
  if(!r||index<0||index>=d!.stages.length)throw Error('party_bad_stage');
  const def=index===0?r.enemies.normal[0]:index===1?r.enemies.elite:r.enemies.boss;
  const beast=def&&realmEnemy(def.key);if(!beast)throw Error('party_enemy_missing');
  return enemyUnit(beast);
}
export function createDungeonSession(id:string,partyId:string,templateId:string,roster:readonly PartyMember[],players:Player[],world:WorldState,now:number):TeamSession {
  const units=partyRosterUnits(roster,players,world);
  /* TEAM-ALL-REALM-01: NPC companions follow the weakest human's stage (never weaker than their own baseline). */
  const weakest=weakestHumanStage(players);
  roster.forEach((m,i)=>{if(m.kind==='npc'&&units[i])units[i]=followNpcUnit(units[i]!,weakest);});
  /* A friend among the humans earns that NPC one extra instance-only 疗伤丹. Dungeon entry only: sect team trials share partyRosterUnits and must not change. */
  for(const f of friendlyPartyNpcs(roster,players,world)){const u=units.find(u=>u.id===NPC_ID_PREFIX+f.npcId);if(u)u.items['疗伤丹']=(u.items['疗伤丹']??0)+1;}
  const battle=createTeamBattle(units,scaleDungeonEnemy(dungeonEnemy(templateId,0),roster.length),{lethal:false,allowFlee:true,maxRounds:80},hashSeed(world.seed??0,id),battleContent());
  return newTeamSession(id,partyId,templateId,roster,battle,now);
}
export function nextDungeonStage(s:TeamSession,now:number):TeamSession {
  const n=structuredClone(s),index=s.stageIndex+1;
  // HP, MP and finite supplies carry across stages; round-based temporary effects end here.
  const units=[s.battle.player,...s.battle.allies].map(u=>({...structuredClone(u),statuses:[],shields:[],cooldowns:{},immuneUntil:{}}));
  n.battle=createTeamBattle(units,scaleDungeonEnemy(dungeonEnemy(s.templateId,index),s.roster.length),s.battle.rules,s.battle.rng,battleContent());
  n.stageIndex=index;n.phase='fighting';n.revision++;n.roundRevision=n.revision;n.roundDeadline=now+PARTY_ROUND_MS;n.updatedAt=now;
  return n;
}
export function finalDungeonStage(s:TeamSession):boolean {const d=partyDungeon(s.templateId);return !!d&&s.stageIndex===d.stages.length-1;}
export function dungeonReward(s:TeamSession,playerId:string){
  const p=s.participation['player:'+playerId],d=partyDungeon(s.templateId);
  if(!d||s.phase!=='settled'||!p||p.rewardEligibility!=='eligible'||p.actions<1)return undefined;
  return {stones:d.reward.stones+Math.min(d.reward.bonusCap,Math.floor(p.contribution/d.reward.contributionStep)),items:[{name:d.reward.item,n:d.reward.count}],contribution:p.contribution};
}

/** NPCs in the roster whom at least one human member knows well (familiarity band 'friend'); never a recruitment gate. */
export function friendlyPartyNpcs(roster:readonly PartyMember[],players:readonly Player[],world:WorldState):{npcId:string;playerIds:string[]}[] {
  const out:{npcId:string;playerIds:string[]}[]=[];
  for(const m of roster){
    if(m.kind!=='npc')continue;const st=world.npc[m.id];if(!st)continue;
    const playerIds=players.filter(p=>familiarityOf(relationOf(st,p.id))==='friend').map(p=>p.id);
    if(playerIds.length)out.push({npcId:m.id,playerIds});
  }
  return out;
}
/** Lowest-ranked stage among the human members; undefined when none can be read. */
export function weakestHumanStage(players:readonly Player[]):CultivationStage|undefined {
  let best:CultivationStage|undefined,rank=Infinity;
  for(const p of players){try{const s=playerStage(p),r=stageStatsOf(s)?.rank;if(r!==undefined&&r<rank){rank=r;best=s;}}catch{/* unreadable stage: ignored */}}
  return best;
}
export function partyRosterUnits(roster:readonly PartyMember[],players:Player[],world:WorldState){
  return roster.map(m=>{
    if(m.kind==='player'){const p=players.find(p=>p.id===m.id);if(!p)throw Error('party_player_missing');return {...playerUnit(p,.5),id:memberKey(m)};}
    const def=npcDefOf(world,m.id),kit=partyNpcKitFor(m.id,m.role);if(!def||!kit)throw Error('party_npc_missing');
    const u=sparOpponentUnit(players[0]!,{id:m.id,name:def.name,rank:Math.max(1,npcRankOf(def.realm)),loadout:{npcId:m.id,arts:[...kit.abilities],spells:[],treasures:[]}});
    return {...u,side:'player' as const,items:{...kit.items}};
  });
}
