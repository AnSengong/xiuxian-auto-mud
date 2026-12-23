import { randomUUID } from 'node:crypto';
import { getDb } from '../db/driver.ts';
import { appendEventsWithIds } from '../db/repositories/event-repo.ts';
import { progressOf, saveProgress, rememberEntry } from '../db/repositories/llm-world-state-repo.ts';
import { savePlayer } from '../db/repositories/player-repo.ts';
import { grantInTransaction, type RewardRequest } from './reward-service.ts';
import { recordBondLedgerInTx, type BondEventKind } from './npc-bonds.ts';
import { world } from './runtime.ts';
import { beastPool, itemPool } from './world-event-options.ts';
import { beginEncounter } from '../domain/actions/fight.ts';
import { addStatus } from '../domain/status.ts';
import { EVENT_ARCHETYPES, EVENT_STATUS_MODS } from '../domain/data/event-archetypes.ts';
import { normalizeRelationVec, relationOf, serializeRelation } from '../domain/relations.ts';
import { displayNameOf } from '../domain/acquaintance.ts';
import { LOCATIONS } from '../domain/world-data.ts';
import type { GameEvent, Player } from '../domain/types.ts';
import type { EventSource } from './llm-world-engine.ts';
import type { FreeResolveResult, WorldProposal } from './free-encounter.ts';

type Choice={id:string;label:string;intent_tag:WorldProposal['choices'][number]['intent_tag'];
  risk_level:WorldProposal['choices'][number]['risk_level'];cost_hint:string;
  check_req:WorldProposal['choices'][number]['check_req'];
  effects:WorldProposal['choices'][number]['effects'];
  chain_next?:WorldProposal['choices'][number]['chain_next']};
type Input={
  p:Player; proposal:WorldProposal; choice:Choice; eventId:string; source:EventSource;
  check:FreeResolveResult['check']; note?:string; afterCommit:Array<()=>void>;
};

/** 已在 BEGIN IMMEDIATE 内。角色由本次事务单独加载，世界里的 NPC 只在提交成功后更新。 */
export function settleWorldChoice({p,proposal,choice,eventId,source,check,note,afterCommit}:Input) {
  const w=world(), tick=w.tick, db=getDb(), state=progressOf(p.id,tick);
  const prior=source.mode==='chain'?state.chain:null;
  const success=!check || check.outcome==='success' || check.outcome==='crit_success';
  const partial=check?.outcome==='partial';
  const facts:string[]=[], events:GameEvent[]=[];
  const applied:NonNullable<FreeResolveResult['applied']>={};
  const loc=LOCATIONS[p.loc]!.name;
  if(note) facts.push(note);
  if(check) facts.push(({crit_fail:'检定大失败',fail:'检定失败',partial:'检定勉强',success:'检定成功',crit_success:'检定大成功'})[check.outcome]);
  const temporary=proposal.involved_npcs.find(n=>n.kind==='archetype');
  const archetype=prior?.archetype_id??temporary?.archetype_id;
  const name=prior?.name??temporary?.name;
  const label=EVENT_ARCHETYPES.find(a=>a.id===archetype)?.label;
  const stranger=label ? label+(name??'') : '';
  const witnessIds=proposal.involved_npcs.flatMap(n=>n.kind==='npc'?[n.id]:[]);
  const people=[...witnessIds.map(id=>displayNameOf(w,p,id)),...(temporary && stranger?[stranger]:[])];
  if(people.length) facts.push('相遇者有'+people.join('、'));
  const intro=prior?'续查「'+prior.title+'」':'';
  if(intro) facts.push(intro);
  const willFight=choice.effects.some(e=>e.type==='trigger_battle');
  if(success && choice.intent_tag==='help' && !willFight && !choice.effects.some(e=>e.type==='retreat'))
    facts.push('已出手相助'+(people[0]??''));
  let clue=false, rumor=false;
  const pendingBonds:Array<{npcId:string;eventKind:BondEventKind;delta:number;scoreBefore:number;scoreAfter:number;reason:string;key:string}>=[];
  for(const [index,e] of choice.effects.entries()) {
    const mag={small:1,medium:2,large:3}[e.magnitude];
    const key=['world_event',eventId,choice.id,index,e.type].join(':');
    const cost=e.type==='mp_cost'||e.type==='hp_damage';
    const reward=e.type==='cult_gain'||e.type==='stones_gain';
    if(!cost && !success && !(partial && reward)) continue;
    switch(e.type) {
      case 'stones_gain':
      case 'cult_gain':
      case 'item_roll': {
        const req:RewardRequest={reason:'奇遇「'+proposal.title+'」所得'};
        const factor=partial?0.5:1;
        if(e.type==='stones_gain') req.stones=Math.max(1,Math.floor(6*mag*factor));
        if(e.type==='cult_gain') req.cult=Math.max(1,Math.floor(15*mag*factor*(1+Math.min(p.realm,10)/10)));
        if(e.type==='item_roll') {
          const pool=itemPool(p);
          const hash=Array.from(key).reduce((h,c)=>(Math.imul(h,31)+c.charCodeAt(0))>>>0,0);
          if(!pool.length) throw Error('empty_item_pool');
          req.items=[{name:pool[hash%pool.length]!,n:mag===3?2:1}];
        }
        const grant=grantInTransaction(p,key,req,tick);
        if(!grant.ok || !grant.applied) throw Error(grant.error??'grant_failed');
        if(req.stones) {
          applied.stones=grant.applied.stones;
          facts.push('获得灵石 '+applied.stones+' 块');
        } else if(req.cult) {
          applied.cult=grant.applied.cult;
          facts.push(applied.cult?'获得修为 '+applied.cult+' 点':'修为已满');
        } else if(req.items) {
          const item=req.items[0]!;
          applied.item=item.name;
          applied.pending=!!grant.pending?.length;
          facts.push(item.name+' '+item.n+' 个'+(applied.pending?'转入待领':'已入包'));
        }
        break;
      }
      case 'mp_cost': {
        const cost=Math.min(p.mp,mag*4);
        p.mp-=cost;
        applied.mp=p.mp;
        facts.push('灵力消耗 '+cost+' 点');
        break;
      }
      case 'hp_damage': {
        const damage=Math.max(0,Math.min(p.hp-1,Math.floor(p.hpMax*[0,0.03,0.06,0.1][mag]!)));
        p.hp-=damage;
        applied.hp=p.hp;
        facts.push('气血受损 '+damage+' 点');
        break;
      }
      case 'status_add': {
        const id=e.target as keyof typeof EVENT_STATUS_MODS;
        const ttl=mag*6;
        addStatus(p,{id,name:id,source:'奇遇「'+proposal.title+'」',mods:{...EVENT_STATUS_MODS[id]},appliedTick:tick,expireTick:tick+ttl});
        facts.push('添了「'+id+'」，持续 '+ttl+' 刻');
        break;
      }
      case 'relation_delta': {
        const id=e.target!, npc=w.npc[id]!, old=relationOf(npc,p.id);
        const delta=(choice.intent_tag==='threaten'?-1:1)*[0,2,5,10][mag]!;
        const next=normalizeRelationVec({...old,score:old.score+delta,affinity:old.affinity+delta});
        const relation={...npc.relation,[p.id]:next};
        if(!db.prepare('UPDATE world_npcs SET relation=? WHERE id=?').run(serializeRelation(relation),id).changes)
          throw Error('missing_npc');
        afterCommit.push(()=>{npc.relation=relation;});
        const diff=next.score-old.score;
        if(diff!==0) {
          pendingBonds.push({
            npcId:id, eventKind:choice.intent_tag==='threaten'?'threat':'coop',
            delta:diff, scoreBefore:old.score, scoreAfter:next.score,
            reason:'奇遇「'+proposal.title+'」· '+choice.label,
            key:['bond',eventId,choice.id,index].join(':')
          });
        }
        facts.push('与'+displayNameOf(w,p,id)+'的交情'+(diff>0?'加深':diff<0?'转淡':'未变'));
        break;
      }
      case 'trigger_battle': {
        const beast=beastPool(p).find(b=>b.key===e.target);
        if(!beast) throw Error('stale_beast');
        beginEncounter({player:p,world:w,now:Date.now()},events,beast,'fight',Math.random,{},'manual');
        if(!p.flags.battle) throw Error('battle_not_started');
        facts.push('与'+beast.name+'交手，胜负未分');
        break;
      }
      case 'clue_add':clue=true;facts.push('记下此地的线索');break;
      case 'rumor_add':rumor=true;applied.rumor=true;facts.push('在当地放出打听消息的口信');break;
      case 'retreat':applied.retreat=true;facts.push('你选择抽身退开');break;
      case 'start_chain':break;
    }
  }
  if(!success && !partial) facts.push('此行未能如愿');
  const next=success?choice.chain_next:undefined;
  const incidentStart=prior?.incidentStart??(source.mode==='opportunity' && source.kind==='incident'?source.id:undefined);
  const locations=!incidentStart && archetype==='herb_gatherer' && p.loc==='guandao'?['zhenzhong','yaopu']:[p.loc];
  const lastResult=facts.join('；');
  if(next) {
    if(state.chain && !prior || (prior?.step??0)>=2) throw Error('chain_conflict');
    facts.push('留下线索「'+next.chain_title+'」：'+next.hint+'（'+locations.map(id=>LOCATIONS[id]!.name).join('或')+'）');
  } else if(prior) facts.push('「'+prior.title+'」到此为止');
  const ruleText='地点：'+loc+'；奇遇「'+proposal.title+'」；选择「'+choice.label+'」；'+facts.join('；')+'。';
  const factEventId=appendEventsWithIds(w,[{t:'epic',actor:p.id,loc:p.loc,audience:'self',text:ruleText,
    ...(source.mode==='ambient'?{}:{causeEventId:source.id})}]).ids[0]!;
  if(events.length) appendEventsWithIds(w,events);
  if(rumor) appendEventsWithIds(w,[{t:'sys',loc:p.loc,audience:'scene',text:loc+'有人在打听近来的消息。'}]);
  if(clue) state.clues.push({title:proposal.title,hint:loc+' · '+choice.label,expiresAt:tick+60,factId:factEventId});
  if(next) {
    state.chain={chain_id:prior?.chain_id??'ch_'+randomUUID(),step:(prior?.step??0)+1,
      title:next.chain_title,hint:next.hint,locations,expire_tick:tick+(next.ttl_ticks??60),
      last_event_id:eventId,last_fact_id:factEventId,last_choice_id:choice.id,last_result:lastResult,
      witnesses:witnessIds,archetype_id:archetype,name,incidentStart,
      ...(prior?.informed?.length?{informed:[...prior.informed]}:{})};
  } else if(prior) state.chain=null;
  saveProgress(p.id,tick,state);
  rememberEntry(p.id,{id:eventId,tick,day:w.day,title:proposal.title,body:ruleText,factId:factEventId,
    subjectId:witnessIds[0],eventType:proposal.event_type});
  for(const b of pendingBonds) {
    recordBondLedgerInTx(w,{playerId:p.id,npcId:b.npcId,eventKind:b.eventKind,delta:b.delta,
      scoreBefore:b.scoreBefore,scoreAfter:b.scoreAfter,reason:b.reason,factEventId,idempotencyKey:b.key});
  }
  savePlayer(p);
  const result={ok:true,ruleText,narration:ruleText,factEventId,choiceId:choice.id,check,event_id:eventId,aiUsed:false,applied};
  const changed=db.prepare(`UPDATE free_encounters SET status='resolved',result_json=?,resolved_tick=?
    WHERE player_id=? AND status='pending' AND json_extract(body,'$.event_id')=?`)
    .run(JSON.stringify(result),tick,p.id,eventId);
  if(!changed.changes) throw Error('stale_event');
  return result;
}
