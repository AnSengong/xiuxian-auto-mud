/** All mutations are invoked by performAction plans inside Runtime's world transaction. */
import { randomUUID } from 'node:crypto';
import { getDb } from '../driver.ts';
import { loadPlayerById,isPlayerOnline,savePlayerPreservingPresence } from './player-repo.ts';
import { loadParty,partyOfMember,partyOccupancies,replayPartyRequest,savePartyReceipt,type PartyOutcome,type PartyReceipt } from './party-repo.ts';
import { loadPartySession,startPartySession,savePartySession,latestPartySession } from './party-session-repo.ts';
import { appendEventsWithIds } from './event-repo.ts';
import { saveWorldDelta } from './world-repo.ts';
import { PARTY_DUNGEONS,partyDungeon } from '../../domain/data/party-dungeons.ts';
import { createDungeonSession,friendlyPartyNpcs,nextDungeonStage,dungeonReward } from '../../domain/party/instance.ts';
import { npcPartyRefusal } from '../../domain/party/contracts.ts';
import { npcPartyFactsOf } from '../../domain/party/npc-availability.ts';
import { partyEnterRefusal,consumePartyEntry,partyEntryLoc,partyCostNote } from '../../domain/party/entry.ts';
import { addItem,itemCount } from '../../domain/store.ts';
import { LOCATIONS } from '../../domain/world-data.ts';
import { markNpcChanged } from '../../domain/persistence-change.ts';
import { deriveRelations } from '../../domain/relations.ts';
import { PARTY_CLEAR_BOND } from '../../domain/data/party-npcs.ts';
import { npcDefOf } from '../../domain/npc-registry.ts';
import { bondOf } from '../../domain/party/bond-band.ts';
import type { Player,WorldState,GameEvent } from '../../domain/types.ts';
import type { PartyBattlePlan } from '../../domain/actions/party-battle.ts';

const readyFor=(partyId:string,playerId:string,templateId:string,revision:number)=>!!getDb().prepare('SELECT 1 FROM party_readiness WHERE party_id=? AND player_id=? AND template_id=? AND roster_revision=? AND ready=1').get(partyId,playerId,templateId,revision);
export function partyRewardReceipt(instanceId:string,playerId:string):ReturnType<typeof dungeonReward>|undefined {
  const r=getDb().prepare('SELECT receipt_json FROM party_rewards WHERE instance_id=? AND player_id=?').get(instanceId,playerId) as {receipt_json:string}|undefined;
  return r?JSON.parse(r.receipt_json):undefined;
}
/** Keep older unclaimed victories reachable even after joining another instance. */
export function partyRewardViews(playerId:string){
  const rows=getDb().prepare("SELECT i.id FROM party_instances i JOIN party_instance_members m ON m.instance_id=i.id LEFT JOIN party_rewards r ON r.instance_id=i.id AND r.player_id=? WHERE m.member_key=? AND i.phase='settled' AND r.instance_id IS NULL ORDER BY i.rowid").all(playerId,'player:'+playerId) as {id:string}[];
  return rows.flatMap(row=>{const s=loadPartySession(row.id)!,value=dungeonReward(s,playerId);return value?[{instanceId:s.id,partyId:s.partyId,revision:s.revision,value}]:[];});
}
export function applyPartyDungeonPlan(world:WorldState,plan:PartyBattlePlan,now:number):PartyOutcome {
  const fingerprint=JSON.stringify(plan),prior=replayPartyRequest(plan.actorId,plan.requestId,fingerprint);if(prior)return prior;
  const fail=(error:string):PartyOutcome=>({ok:false,error});
  const book=loadParty(plan.partyId);if(!book)return fail('party_not_found');
  let revision=book.party.revision,instanceId=plan.instanceId;
  let receiptEvents:{events:GameEvent[];eventIds:number[]}|undefined;
  if(plan.kind==='party_reward'){
    const s=instanceId&&loadPartySession(instanceId);if(!s||s.partyId!==plan.partyId)return fail('party_instance_not_found');
    const reward=dungeonReward(s,plan.actorId);if(!reward)return fail('reward_ineligible');
    if(plan.expectedRevision!==s.revision)return fail('stale_revision');
    if(!partyRewardReceipt(s.id,plan.actorId)){
      const p=loadPlayerById(plan.actorId);if(!p)return fail('not_found');
      if(!Number.isSafeInteger(p.stones+reward.stones)||reward.items.some(i=>!Number.isSafeInteger(itemCount(p,i.name)+i.n)))return fail('reward_overflow');
      p.stones+=reward.stones;for(const i of reward.items)addItem(p,i.name,i.n);
      savePlayerPreservingPresence(p);
      const dname=partyDungeon(s.templateId)?.name??'同行试炼',goods=`灵石 ${reward.stones}、${reward.items.map(i=>i.name+'×'+i.n).join('、')}`;
      const npcs=s.roster.filter(m=>m.kind==='npc'&&world.npc[m.id]).map(m=>{const b=bondOf(world,m.id,p.id);return {id:m.id,name:npcDefOf(world,m.id)?.name??'同伴',before:b?.band,beforePerk:!!b?.perk};});
      /* UX-B7c: the reward and per-companion relation lines go to 行迹 only (journalOnly + memo, D-196); one merged line below goes to the log. */
      const rewardEvents:GameEvent[]=[{t:'sys',actor:p.id,audience:'self',text:`同行试炼奖励：${goods}。`,memo:true,journalOnly:true}];
      /* TEAM-BOND-01: clearing the dungeon together deepens this player's bond with each NPC companion (once per player per instance, the reward receipt is the guard). */
      for(const m of npcs){
        rewardEvents.push({t:'sys',actor:p.id,npcId:m.id,loc:p.loc,audience:'self',text:`你与${m.name}并肩通关了${dname}。`,memo:true,journalOnly:true,
          relationNote:{score:PARTY_CLEAR_BOND.score,dims:{...PARTY_CLEAR_BOND.dims},what:'他与我并肩通关了一场同行试炼。'}});
      }
      const appended=appendEventsWithIds(world,rewardEvents);deriveRelations(world,rewardEvents,appended.ids);saveWorldDelta(world);
      const bond=npcs.map(m=>{const after=bondOf(world,m.id,p.id);return {npcId:m.id,name:m.name,before:m.before,after:after?.band,perkGained:!m.beforePerk&&!!after?.perk};});
      getDb().prepare('INSERT INTO party_rewards(instance_id,player_id,receipt_json) VALUES(?,?,?)').run(s.id,p.id,JSON.stringify({...reward,bond}));
      const ups=bond.filter(b=>b.before!==b.after||b.perkGained).map(b=>b.name);
      const summary:GameEvent[]=[{t:'good',actor:p.id,loc:p.loc,audience:'self',text:`${dname}通关 · 奖励已领：${goods}${ups.length?' · 与'+ups.join('、')+'交情渐深':''}。`}];
      const merged=appendEventsWithIds(world,summary);
      receiptEvents={events:[...rewardEvents,...summary],eventIds:[...appended.ids,...merged.ids]};
    }
    revision=s.revision;
  }else{
    if(!book.party.members.some(m=>m.kind==='player'&&m.id===plan.actorId))return fail('not_member');
    if(plan.kind==='party_next'){
      const s=instanceId&&loadPartySession(instanceId);
      if(!s||s.partyId!==plan.partyId||book.party.instanceId!==s.id)return fail('party_instance_not_found');
      if(book.party.leaderPlayerId!==plan.actorId)return fail('not_leader');
      if(s.revision!==plan.expectedRevision)return fail('stale_revision');
      if(s.phase!=='stage_clear'||s.paused)return fail('party_stage_not_ready');
      const next=nextDungeonStage(s,now);savePartySession(next,s.revision);revision=next.revision;
    }else if(plan.kind==='party_ready'||plan.kind==='party_enter'){
      if(book.party.revision!==plan.expectedRevision)return fail('stale_revision');
      if(!['forming','ready'].includes(book.party.status))return fail('roster_locked');
      const d=plan.templateId&&partyDungeon(plan.templateId);if(!d)return fail('party_template_not_found');
      if(plan.kind==='party_ready')getDb().prepare('INSERT INTO party_readiness(party_id,player_id,template_id,roster_revision,ready) VALUES(?,?,?,?,?) ON CONFLICT(party_id,player_id) DO UPDATE SET template_id=excluded.template_id,roster_revision=excluded.roster_revision,ready=excluded.ready').run(plan.partyId,plan.actorId,d.id,book.party.revision,plan.ready?1:0);
      else{
        if(book.party.leaderPlayerId!==plan.actorId)return fail('not_leader');
        if(book.party.status!=='ready')return fail('not_ready');
        const humans=book.party.members.filter(m=>m.kind==='player');
        if(humans.some(m=>!readyFor(plan.partyId,m.id,d.id,book.party.revision)))return fail('party_waiting_ready');
        const players:Player[]=[];
        for(const m of humans){
          const p=loadPlayerById(m.id);if(!p||!isPlayerOnline(m.id))return fail('party_player_offline');
          if(p.hp<=1||p.flags.journey)return fail('party_actor_busy');
          const reason=partyEnterRefusal({player:p,world},d);if(reason)return fail(reason);players.push(p);
        }
        const leader=players.find(p=>p.id===plan.actorId)!;
        for(const m of book.party.members.filter(m=>m.kind==='npc')){
          const reason=npcPartyRefusal(npcPartyFactsOf(world,m.id,{inviterLoc:leader.loc,occupancy:partyOccupancies(),partyId:plan.partyId}));
          if(reason)return fail('npc_'+reason);
        }
        instanceId=randomUUID();
        const s=createDungeonSession(instanceId,plan.partyId,d.id,book.party.members,players,world,now);
        for(const p of players){consumePartyEntry(p,d,world.day);savePlayerPreservingPresence(p);}
        startPartySession(world,s,plan.actorId,book.party.revision,now);revision=s.revision;
        getDb().prepare('DELETE FROM party_readiness WHERE party_id=?').run(plan.partyId);
        appendEventsWithIds(world,[
          ...players.map(p=>({t:'sys' as const,actor:p.id,audience:'self' as const,text:`你与队友进入${d.name}。${d.trial?'今日入场次数已记一次。':'每人消耗一枚秘境令。'}`})),
          ...friendlyPartyNpcs(book.party.members,players,world).flatMap(f=>f.playerIds.map(id=>({t:'sys' as const,actor:id,audience:'self' as const,
            text:`${npcDefOf(world,f.npcId)?.name??'同伴'}与你相熟，为这一程多备了一颗疗伤丹。`})))
        ]);
      }
    }else return fail('bad_request');
  }
  const receipt:PartyReceipt={actorId:plan.actorId,requestId:plan.requestId,kind:plan.kind,partyId:plan.partyId,revision,...(instanceId?{instanceId}:{})};
  savePartyReceipt(receipt,fingerprint);return {ok:true,receipt,replay:false,...(receiptEvents??{})};
}

/** One real adjacent leader move produces one follower move, inside the same world transaction. */
export function followPartyLeader(world:WorldState,player:Player,from:string,events:GameEvent[]):void {
  if(from===player.loc||!Object.values(LOCATIONS[from]?.exits??{}).includes(player.loc))return;
  const id=partyOfMember('player',player.id),b=id&&loadParty(id);
  if(!b||b.party.leaderPlayerId!==player.id||!['forming','ready'].includes(b.party.status))return;
  const occupancy=partyOccupancies();
  for(const m of b.party.members.filter(m=>m.kind==='npc')){
    if(npcPartyRefusal(npcPartyFactsOf(world,m.id,{inviterLoc:from,occupancy,partyId:b.party.id})))continue;
    const n=world.npc[m.id]!;n.loc=player.loc;n.moved++;markNpcChanged(world,m.id);
    events.push({t:'sys',actor:player.id,audience:'self',loc:player.loc,text:`${npcDefOf(world,m.id)?.name??'同门'}跟上了队伍。`});
  }
}
export function partyDungeonView(playerId:string,world:WorldState){
  const id=partyOfMember('player',playerId),b=id&&loadParty(id),p=loadPlayerById(playerId),s=latestPartySession(playerId);
  const templates=PARTY_DUNGEONS.map(d=>({id:d.id,name:d.name,stages:[...d.stages],entry:partyEntryLoc(d),costNote:partyCostNote(d),refusal:p?partyEnterRefusal({player:p,world},d):'not_found'}));
  /* The template for the place the player stands at; the first one elsewhere. */
  const here=templates.find(t=>t.entry&&p&&t.entry===p.loc)??templates[0]!;
  return {templates,selected:here.id,
    readiness:b?b.party.members.filter(m=>m.kind==='player').map(m=>({playerId:m.id,ready:readyFor(b.party.id,m.id,here.id,b.party.revision)})):[],
    reward:s?{instanceId:s.id,partyId:s.partyId,revision:s.revision,eligible:!!dungeonReward(s,playerId),claimed:!!partyRewardReceipt(s.id,playerId),value:dungeonReward(s,playerId)}:undefined};
}
