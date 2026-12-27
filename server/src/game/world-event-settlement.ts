import { randomUUID } from 'node:crypto';
import { getDb } from '../db/driver.ts';
import { appendEventsWithIds } from '../db/repositories/event-repo.ts';
import { progressOf, saveProgress, rememberEntry } from '../db/repositories/llm-world-state-repo.ts';
import { savePlayer } from '../db/repositories/player-repo.ts';
import { grantInTransaction, type RewardRequest } from './reward-service.ts';
import { recordBondLedgerInTx, type BondEventKind } from './npc-bonds.ts';
import { materializeEncounterNpcInTx, type EncounterMaterializeResult } from './encounter-npc-materializer.ts';
import { grantOrdealTraitInTx } from './player-traits-service.ts';
import { townGazetteForLocation } from './town-gazette-service.ts';
import { sectAffairForLocation } from './dynamic-sects-service.ts';
import { world } from './runtime.ts';
import { beastPool, itemPool } from './world-event-options.ts';
import { beginEncounter } from '../domain/actions/fight.ts';
import { addStatus } from '../domain/status.ts';
import { EVENT_ARCHETYPES, EVENT_STATUS_MODS } from '../domain/data/event-archetypes.ts';
import { normalizeRelationVec, relationOf, serializeRelation } from '../domain/relations.ts';
import { displayNameOf } from '../domain/acquaintance.ts';
import { adjustPlayerLifespan, playerAgeViewOf } from '../domain/age-lifespan.ts';
import { WORLD_VAR_META } from '../domain/data/world-vars.ts';
import { markVarChanged } from '../domain/persistence-change.ts';
import { bandOf } from '../domain/world-evolution.ts';
import {
  computeWorldShiftDelta,
  isAllowedWorldShiftTarget,
  parseWorldShiftTarget,
  worldShiftEvolutionEvent,
  worldShiftPublicNarrative,
  worldShiftTargetLabel
} from '../domain/world-shift.ts';
import { LOCATIONS } from '../domain/world-data.ts';
import {
  materializeDynamicPlaceInTx,
  revealReusableFrontierInTx,
  type MaterializeDynamicPlaceResult,
  type PreparedDynamicPlaceForge
} from './dynamic-map-service.ts';
import type { GameEvent, Player, WorldVarKey } from '../domain/types.ts';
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
  preparedDynamicPlace?: PreparedDynamicPlaceForge | null;
  reusableFrontierBranchId?: string;
  onMaterialized?:(m:EncounterMaterializeResult)=>void;
  onTraitGranted?:(t:{traitId:string;themeHint:string})=>void;
  onCascadeEvents?:(events:GameEvent[])=>void;
};

function readWorldShiftUsedToday(playerId: string, day: number): number {
  const row = getDb().prepare('SELECT value FROM world_meta WHERE key = ?').get('world_shift_day:' + playerId) as { value?: unknown } | undefined;
  if (!row || typeof row.value !== 'string') return 0;
  try {
    const parsed = JSON.parse(row.value) as { day?: unknown; used?: unknown };
    return parsed.day === day && typeof parsed.used === 'number' && Number.isFinite(parsed.used) && parsed.used > 0
      ? Math.trunc(parsed.used) : 0;
  } catch {
    return 0;
  }
}

/** 已在 BEGIN IMMEDIATE 内。角色由本次事务单独加载，世界里的 NPC 与世界变量只在提交成功后更新内存。 */
export function settleWorldChoice({p,proposal,choice,eventId,source,check,note,afterCommit,preparedDynamicPlace,reusableFrontierBranchId,onMaterialized,onTraitGranted,onCascadeEvents}:Input) {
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
  const personaHint=prior?.persona_hint??temporary?.persona_hint;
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
  let discoveredPlace: Extract<MaterializeDynamicPlaceResult, { created: true }> | null = null;
  const createdLocNames = new Map<string, string>();
  let shiftedWorld: { varKey: WorldVarKey; dir: 'up' | 'down'; before: number; after: number; actualDelta: number } | null = null;
  const pendingBonds:Array<{npcId:string;eventKind:BondEventKind;delta:number;scoreBefore:number;scoreAfter:number;reason:string;key:string}>=[];
  for(const [index,e] of choice.effects.entries()) {
    const mag={small:1,medium:2,large:3}[e.magnitude];
    const key=['world_event',eventId,choice.id,index,e.type].join(':');
    const cost=e.type==='mp_cost'||e.type==='hp_damage'||e.type==='lifespan_cost';
    const reward=e.type==='cult_gain'||e.type==='stones_gain';
    if(!cost && !success && !(partial && reward)) continue;
    switch(e.type) {
      case 'stones_gain':
      case 'cult_gain':
      case 'item_roll': {
        const req:RewardRequest={reason:'奇遇「'+proposal.title+'」所得'};
        const factor=partial?0.5:1;
        const gz = townGazetteForLocation(p.loc);
        const affair = sectAffairForLocation(p.loc);
        let stonesBoosted = false;
        let cultBoosted = false;
        if(e.type==='stones_gain') {
          const base = Math.max(1, Math.floor(6*mag*factor));
          const pct = (gz?.mods.stonesBonusPct ?? 0) + (affair?.mods.stonesBonusPct ?? 0);
          const boosted = pct > 0 ? Math.floor(base * (1 + pct / 100)) : base;
          stonesBoosted = boosted > base;
          req.stones = Math.max(base, boosted);
        }
        if(e.type==='cult_gain') {
          const base = Math.max(1, Math.floor(15*mag*factor*(1+Math.min(p.realm,10)/10)));
          const pct = (gz?.mods.cultBonusPct ?? 0) + (affair?.mods.cultBonusPct ?? 0);
          const boosted = pct > 0 ? Math.floor(base * (1 + pct / 100)) : base;
          cultBoosted = boosted > base;
          req.cult = Math.max(base, boosted);
        }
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
          const noteSuffix = stonesBoosted
            ? (gz?.mods.stonesBonusPct ? '（趁'+gz.townName+gz.seedLabel+'）'
              : affair?.mods.stonesBonusPct ? '（借'+affair.sectName+affair.affairLabel+'）' : '')
            : '';
          facts.push('获得灵石 '+applied.stones+' 块'+noteSuffix);
        } else if(req.cult) {
          applied.cult=grant.applied.cult;
          const noteSuffix = cultBoosted
            ? (gz?.mods.cultBonusPct ? '（借'+gz.townName+gz.seedLabel+'）'
              : affair?.mods.cultBonusPct ? '（借'+affair.sectName+affair.affairLabel+'）' : '')
            : '';
          facts.push(applied.cult?('获得修为 '+applied.cult+' 点'+noteSuffix):'修为已满');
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
      case 'lifespan_cost': {
        const years=[0,1,3,5][mag]!;
        const res=adjustPlayerLifespan(p,w.day,-years);
        applied.lifespanDelta=(applied.lifespanDelta??0)-years;
        facts.push(`折损寿元 ${years} 年（现寿元上限 ${res.after.lifespanMax} 岁）`);
        break;
      }
      case 'lifespan_gain': {
        const years=[0,2,5,10][mag]!;
        const res=adjustPlayerLifespan(p,w.day,years);
        applied.lifespanDelta=(applied.lifespanDelta??0)+years;
        facts.push(`延寿 ${years} 年（现寿元上限 ${res.after.lifespanMax} 岁）`);
        break;
      }
      case 'world_shift': {
        if (!isAllowedWorldShiftTarget(p.loc, e.target)) throw Error('invalid_world_shift');
        const parsed = parseWorldShiftTarget(e.target);
        if (!parsed) throw Error('invalid_world_shift');
        const { varKey, dir } = parsed;
        const usedToday = readWorldShiftUsedToday(p.id, w.day);
        const before = w.vars[varKey];
        const calc = computeWorldShiftDelta({ before, dir, magnitude: e.magnitude, usedToday });
        if (calc.actualDelta !== 0) {
          const fromBand = bandOf(varKey, before, undefined);
          const toBand = bandOf(varKey, calc.after, fromBand);
          db.prepare('INSERT INTO world_meta (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
            .run('var:' + varKey, String(calc.after));
          db.prepare('INSERT INTO world_meta (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
            .run('world_shift_day:' + p.id, JSON.stringify({ day: w.day, used: usedToday + Math.abs(calc.actualDelta) }));
          afterCommit.push(() => {
            w.vars[varKey] = calc.after;
            markVarChanged(w, varKey);
          });
          shiftedWorld = { varKey, dir, before, after: calc.after, actualDelta: calc.actualDelta };
          applied.worldShift = {
            key: varKey,
            name: WORLD_VAR_META[varKey].name,
            delta: calc.actualDelta,
            beforeBand: fromBand,
            afterBand: toBand
          };
          facts.push(`牵动世局：${worldShiftTargetLabel(e.target!)}`);
        } else {
          facts.push(calc.capped ? '今日已多次牵动世局，此事余波暂未扩开' : `${WORLD_VAR_META[varKey].name}已至极境，暂未再生波澜`);
        }
        break;
      }
      case 'discover_place': {
        const hasChain = choice.effects.some(ef => ef.type === 'start_chain');
        const built = materializeDynamicPlaceInTx({
          world: w,
          player: p,
          eventId,
          originTitle: proposal.title,
          hasChain,
          magnitude: e.magnitude,
          requestedTheme: e.target,
          prepared: preparedDynamicPlace,
          afterCommit
        });
        if (built.created) {
          discoveredPlace = built;
          for (const node of built.nodes) createdLocNames.set(node.locationId, node.name);
          const dirCn = ({ n: '北', s: '南', e: '东', w: '西' } as const)[built.anchorDir];
          applied.discoveredPlace = {
            branchId: built.branch.branchId,
            branchTitle: built.branch.title,
            anchorName: built.anchorName,
            entryId: built.entryId,
            entryName: built.entryName,
            deepId: built.deepId,
            deepName: built.deepName,
            nodes: built.nodes.length
          };
          const tail = built.nodes.length > 1
            ? `（由此可深入「${built.deepName}」，共新辟 ${built.nodes.length} 处地界）`
            : '（已记入你的地界简图）';
          facts.push(`循线索在${built.anchorName}${dirCn}侧探出新地界「${built.entryName}」${tail}`);
        } else {
          clue = true;
          facts.push('顺着暗痕细辨片刻，未另辟新径，只记下几处边地旧迹');
        }
        break;
      }
      case 'clue_add':clue=true;facts.push('记下此地的线索');break;
      case 'rumor_add':rumor=true;applied.rumor=true;facts.push('在当地放出打听消息的口信');break;
      case 'retreat':applied.retreat=true;facts.push('你选择抽身退开');break;
      case 'start_chain':break;
    }
  }
  // 复用优先：同区已有未探动态支线时，非退避且成功探索/线索选项可直接揭示该已有新地界入口
  if (!discoveredPlace && reusableFrontierBranchId && success && !applied.retreat && (clue || ['observe','gather','talk','track','risk','help'].includes(choice.intent_tag))) {
    const reused = revealReusableFrontierInTx(p, reusableFrontierBranchId);
    if (reused.revealed && reused.entryName && reused.anchorName) {
      facts.push(`顺着风声得知${reused.anchorName}外围隐径通往「${reused.entryName}」（已记入地界简图）`);
      applied.discoveredPlace = {
        branchId: reusableFrontierBranchId,
        branchTitle: reused.entryName,
        anchorName: reused.anchorName,
        entryId: '',
        entryName: reused.entryName,
        deepId: '',
        deepName: reused.entryName,
        nodes: 1,
        reused: true
      };
    }
  }
  if(!success && !partial) facts.push('此行未能如愿');
  const next=success?choice.chain_next:undefined;
  const incidentStart=prior?.incidentStart??(source.mode==='opportunity' && source.kind==='incident'?source.id:undefined);
  const locations=discoveredPlace
    ? [discoveredPlace.deepId]
    : (!incidentStart && archetype==='herb_gatherer' && p.loc==='guandao'?['zhenzhong','yaopu']:[p.loc]);
  const lastResult=facts.join('；');
  const locNameOf = (id: string) => createdLocNames.get(id) ?? LOCATIONS[id]?.name ?? id;
  if(next) {
    if(state.chain && !prior || (prior?.step??0)>=2) throw Error('chain_conflict');
    facts.push('留下线索「'+next.chain_title+'」：'+next.hint+'（'+locations.map(locNameOf).join('或')+'）');
  } else if(prior) facts.push('「'+prior.title+'」到此为止');
  const ruleText='地点：'+loc+'；奇遇「'+proposal.title+'」；选择「'+choice.label+'」；'+facts.join('；')+'。';
  const factEventId=appendEventsWithIds(w,[{t:'epic',actor:p.id,loc:p.loc,audience:'self',text:ruleText,
    ...(source.mode==='ambient'?{}:{causeEventId:source.id})}]).ids[0]!;
  if(events.length) appendEventsWithIds(w,events);
  const cascadeEvents: GameEvent[] = [];
  if (rumor) {
    cascadeEvents.push({
      t: 'sys',
      loc: p.loc,
      audience: 'scene',
      knowledgeSource: 'world_vars',
      causeEventId: factEventId,
      text: loc + '有人在打听近来的消息。'
    });
  }
  if (shiftedWorld) {
    const evo = worldShiftEvolutionEvent(w, shiftedWorld.varKey, shiftedWorld.before, shiftedWorld.after, factEventId);
    if (evo) {
      cascadeEvents.push({
        t: 'sys',
        loc: evo.loc,
        audience: 'scene',
        knowledgeSource: 'world_evolution',
        causeEventId: evo.causeEventId,
        worldEvolution: evo.trace,
        text: evo.text
      });
    }
    if (!evo || evo.loc !== p.loc) {
      cascadeEvents.push({
        t: 'sys',
        loc: p.loc,
        audience: 'scene',
        knowledgeSource: 'world_vars',
        causeEventId: factEventId,
        text: worldShiftPublicNarrative(loc, shiftedWorld.varKey, shiftedWorld.dir)
      });
    }
  }
  if (cascadeEvents.length && onCascadeEvents) {
    afterCommit.push(() => onCascadeEvents(cascadeEvents));
  } else if (cascadeEvents.length) {
    appendEventsWithIds(w, cascadeEvents);
  }
  if(clue) state.clues.push({title:proposal.title,hint:loc+' · '+choice.label,expiresAt:tick+60,factId:factEventId});
  if(next) {
    state.chain={chain_id:prior?.chain_id??'ch_'+randomUUID(),step:(prior?.step??0)+1,
      title:next.chain_title,hint:next.hint,locations,expire_tick:tick+(next.ttl_ticks??60),
      last_event_id:eventId,last_fact_id:factEventId,last_choice_id:choice.id,last_result:lastResult,
      witnesses:witnessIds,archetype_id:archetype,name,
      ...(personaHint?{persona_hint:personaHint}:{}),incidentStart,
      ...(prior?.informed?.length?{informed:[...prior.informed]}:{})};
  } else if(prior) state.chain=null;
  saveProgress(p.id,tick,state);
  const materialized = archetype
    ? materializeEncounterNpcInTx(w, p, {
      archetypeId: archetype,
      name,
      ...(personaHint ? { personaHint } : {}),
      intentTag: choice.intent_tag,
      success,
      isChainActiveNext: !!next,
      isChainClosing: !!prior && !next,
      proposalTitle: proposal.title,
      choiceLabel: choice.label,
      eventId,
      factEventId
    }, afterCommit)
    : null;
  if (materialized?.created) {
    if (onMaterialized) afterCommit.push(() => onMaterialized(materialized));
    appendEventsWithIds(w, [{
      t: 'sys',
      actor: p.id,
      loc: p.loc,
      audience: 'self',
      memo: true,
      causeEventId: factEventId,
      text: `${materialized.label}${materialized.name}暂留在了${loc}一带，今后仍会在世间游历，或可再逢。`
    }]);
  }
  rememberEntry(p.id,{id:eventId,tick,day:w.day,title:proposal.title,body:ruleText,factId:factEventId,
    subjectId:witnessIds[0] ?? materialized?.npcId,eventType:proposal.event_type,playerAge:playerAgeViewOf(p,w.day).ageYears});
  for(const b of pendingBonds) {
    recordBondLedgerInTx(w,{playerId:p.id,npcId:b.npcId,eventKind:b.eventKind,delta:b.delta,
      scoreBefore:b.scoreBefore,scoreAfter:b.scoreAfter,reason:b.reason,factEventId,idempotencyKey:b.key},afterCommit);
  }
  const ordealReason: 'crit_success' | 'near_death' | null =
    check?.outcome === 'crit_success'
      ? 'crit_success'
      : (applied.hp !== undefined && p.hpMax > 0 && p.hp <= Math.ceil(p.hpMax * 0.25))
        ? 'near_death'
        : null;
  if (ordealReason) {
    const granted = grantOrdealTraitInTx(w, p, ordealReason, eventId, proposal.title, factEventId);
    if (granted.granted && granted.traitId && onTraitGranted) {
      const traitId = granted.traitId;
      const themeHint = granted.draft?.themeHint ?? proposal.title;
      afterCommit.push(() => onTraitGranted({ traitId, themeHint }));
    }
  }
  savePlayer(p);
  const result={ok:true,ruleText,narration:ruleText,factEventId,choiceId:choice.id,check,event_id:eventId,aiUsed:false,applied};
  const changed=db.prepare(`UPDATE free_encounters SET status='resolved',result_json=?,resolved_tick=?
    WHERE player_id=? AND status='pending' AND json_extract(body,'$.event_id')=?`)
    .run(JSON.stringify(result),tick,p.id,eventId);
  if(!changed.changes) throw Error('stale_event');
  return result;
}
