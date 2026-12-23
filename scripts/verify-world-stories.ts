/** 复用 verify-world-engine 的临时库、规则世界与本地模拟模型。 */
import {checkAttr} from '../server/src/domain/check.ts';
import {normalizeRelationVec} from '../server/src/domain/relations.ts';

export async function verifyStories({call,guest,novice,check,free,host,w,players,repo,sample,requests,
  sourceFor,driver,setProposal,setResult,appendEventsWithIds}) {
  const db=driver.getDb();
  const load=g=>players.loadPlayerById(g.id);
  const state=g=>repo.progressOf(g.id,w.tick);
  function change(g,patch){const p=load(g);Object.assign(p,patch);players.savePlayer(p);}
  const talk=g=>call('action',g.token,{type:'talk',id:'wangzhanggui'});
  const letter=repo.chronicleOf(novice.id)[0];
  await call('host/letter/open',novice.token,{id:letter.id});
  change(novice,{loc:'jiushi'});
  await talk(novice);await talk(novice);
  const returns=repo.chronicleOf(novice.id).filter(x=>x.event_type==='reunion');
  check(returns.length===1 && returns[0].body.includes('远路') && !returns[0].body.includes('拜师'),
    '重逢只记一次，改志向后仍引用原信');

  const agent=await guest();
  const effect=(type,target,magnitude='small')=>({type,magnitude,...(target?{target}:{})});
  const onward={chain_title:'药篓的来处',hint:'回镇查问',ttl_ticks:60};
  const cast=[{kind:'archetype',archetype_id:'herb_gatherer',role:'source',name:'阿芩'}];
  const build=(loc,effects,extra={},people=[])=>{
    const json=sample(loc);
    json.involved_npcs=people;
    json.choices[0]={...json.choices[0],effects,...extra};
    return json;
  };
  const rescue=loc=>build(loc,[effect('mp_cost'),effect('start_chain')],
    {intent_tag:'help',label:'扶起采药客',chain_next:onward},cast);
  const inspect=x=>free.inspectFreeEncounterProposal(x,{loc:'guandao',aliveNpcIds:new Set()});
  const invalid=[
    x=>x.involved_npcs[0].archetype_id='fake',x=>x.involved_npcs[0].name='不存在的人',
    x=>x.choices[0].effects[0].type='arbitrary',x=>x.choices[0].effects[0]=effect('relation_delta','herb_gatherer'),
    x=>x.choices[0].effects[0]=effect('status_add','永生'),x=>x.choices[0].effects[0]=effect('trigger_battle','dragon'),
    x=>x.choices[0].effects[0]=effect('retreat'),x=>x.choices[0].effects.push(effect('mp_cost')),
    x=>x.choices[0].chain_next.ttl_ticks=201,x=>x.choices[0].chain_next.hidden=true,x=>delete x.choices[0].chain_next,
    x=>x.narrative='云'.repeat(221),x=>x.choices[0].chain_next.hint='灵石两枚，另有7人',
    x=>x.choices[0].effects[0].success=true,x=>x.choices[0].label='获得三块灵石'
  ];
  check(inspect(rescue('guandao')).ok && invalid.every(fn=>{
    const json=structuredClone(rescue('guandao'));fn(json);const r=inspect(json);return !r.ok && !!r.error;
  }),'原型、身份、效果目标、组合、链期限、文本和未知键严格校验');
  const roll=async(g,builder)=>{
    setProposal(v=>builder(v.player.loc,v));
    const r=await free.requestFreeProposal(g.id);
    if(!r.ok) throw Error('story roll '+r.error);
    return r.event_id;
  };
  const resolve=(g,event,choiceId='A')=>free.resolveFreeEncounter(g.id,choiceId,event);
  const ids=new Set();
  for(const event_type of free.EVENT_TYPES) {
    const key=await roll(agent,loc=>({...sample(loc),event_type}));
    const r=await resolve(agent,key);
    if(!r.ok)throw Error('type '+event_type+' '+r.error);
    ids.add(r.factEventId);
  }
  check(ids.size===10,'十类事件均经提案、挂起、结算产生独立事实');
  const a=await guest(), b=await guest(), c=await guest();
  change(a,{mp:16});change(c,{mp:16});
  const initial=await roll(a,rescue);
  const pendingView=host.hostStatus(a.id);
  check(Array.isArray(pendingView.pendingFree?.involvedPeople) &&
    pendingView.pendingFree.involvedPeople.includes('采药客 · 阿芩') &&
    typeof pendingView.worldEngine.legacyFallbackAvailable==='boolean',
    '状态视图提供涉事人物展示名与旧池可用标记');
  const first=await resolve(a,initial);
  const start=state(a).chain;
  check(first.ok && first.ruleText.includes('已出手相助') && start?.last_fact_id===first.factEventId &&
    start.step===1 && start.name==='阿芩' && !w.npc.herb_gatherer && load(a).mp===12,
    '成功援手留下本人可追溯的线索，临时人物不注册进世界');
  const detour=await resolve(b,await roll(b,rescue),'B');
  check(detour.ok && !state(b).chain && !detour.ruleText.includes('已出手相助'),'绕行不留下救人事实');
  let failed;
  for(let i=0;i<25;i++){
    const key=await roll(c,loc=>{
      const x=rescue(loc);
      x.choices[0].check_req={attr:'resolve',dc:25};
      x.choices[0].effects.push(effect('stones_gain'));
      return x;
    });
    const result=checkAttr(load(c),'resolve',25,c.id+':'+key+':A');
    if(result.outcome.endsWith('fail')) {failed=await resolve(c,key);break;}
    free.discardFreeEncounter(c.id,key);
  }
  check(failed?.ok && load(c).mp===12 && !state(c).chain && !failed.ruleText.includes('已出手相助') &&
    !failed.applied.stones,'真实检定失败仅付尝试成本，不开链或发奖');
  const stray=await roll(a,loc=>sample(loc));
  check(requests.at(-1).active_chain===null && !requests.at(-1).allowed_effects.includes('start_chain') &&
    state(a).chain.chain_id===start.chain_id,'异地保留原链，禁止覆盖');
  free.discardFreeEncounter(a.id,stray);
  change(a,{loc:'yaopu'});
  const healer=w.npc.chenyaoshi;
  healer.loc='yaopu';
  const oldKnowledge=healer.knowledge;
  healer.knowledge=[];
  const inquire=await roll(a,loc=>sample(loc));
  const ask=requests.at(-1);
  check(ask.source.mode==='chain' && ask.active_chain.step===1 && !ask.active_chain.last_fact_id &&
    !ask.present_npcs.some(n=>n.id==='chenyaoshi') && ask.active_chain.name==='阿芩','回药铺续查时不知情的药师不能替采药客报恩');
  free.discardFreeEncounter(a.id,inquire);
  function knowledge(id,origin) {
    return {ref:{kind:'event',id},sourceType:'observed',sourceRef:{kind:'self'},sourceEventId:id,
      learnedAt:w.tick,confidence:1,importance:0.9,perceived:'不可直接透传的私有记忆',origin};
  }
  healer.knowledge=[knowledge(first.factEventId,{source:'world_incident',aboutPlayer:a.id})];
  const link=await roll(a,loc=>build(loc,[effect('clue_add'),effect('start_chain')],{
    chain_next:{chain_title:'再访药铺',hint:'留意柜台边的药篓'}},[{kind:'npc',id:'chenyaoshi',role:'witness'}]));
  const cur=requests.at(-1);
  check(cur.present_npcs.some(n=>n.id==='chenyaoshi') && !JSON.stringify(cur).includes('私有记忆'),
    '知情证据属于本人时允许在场药师回应，不传原始记忆');
  const second=await resolve(a,link);
  check(second.ok && state(a).chain.step===2 && state(a).chain.chain_id===start.chain_id &&
    state(a).clues[0].factId===second.factEventId,'续接沿用原链编号并绑定新事实');
  const final=await roll(a,loc=>sample(loc));
  check(!requests.at(-1).allowed_effects.includes('start_chain') && (await resolve(a,final)).ok &&
    !state(a).chain && state(a).clues.length===1,'第三步强制收束，个人线索仍可查询');
  healer.knowledge=oldKnowledge;
  const expired=await guest();
  await resolve(expired,await roll(expired,rescue));
  change(expired,{loc:'zhenzhong'});
  const late=await roll(expired,loc=>sample(loc));
  const startStones=load(expired).stones;
  w.tick=state(expired).chain.expire_tick;
  const missed=await resolve(expired,late);
  check(missed.error==='stale_context' && !state(expired).chain && !state(a).clues.length &&
    !free.getPendingFreeEncounter(expired.id) && load(expired).stones===startStones,'到期当刻旧卡失效且不发奖，线索自动过期');

  const rich=await guest('jiushi');
  change(rich,{items:[{name:'蛇胆',n:1},{name:'鹰羽',n:1}]});
  const target=[{kind:'npc',id:'wangzhanggui',role:'target'}];
  const clerk=w.npc.wangzhanggui;
  clerk.loc='jiushi';
  clerk.relation??={};
  clerk.relation[rich.id]=normalizeRelationVec({score:2});
  const grant=await roll(rich,loc=>build(loc,[effect('relation_delta','wangzhanggui','large'),
    effect('stones_gain'),effect('item_roll')],{intent_tag:'help'},target));
  const coins=load(rich).stones;
  const receipts=()=>db.prepare('SELECT idempotency_key FROM reward_receipts WHERE player_id=? ORDER BY idempotency_key').all(rich.id);
  const pending=()=>db.prepare('SELECT * FROM pending_rewards WHERE player_id=?').all(rich.id);
  const stored=()=>db.prepare("SELECT relation FROM world_npcs WHERE id='wangzhanggui'").get().relation;
  const old=stored();
  db.exec("CREATE TEMP TRIGGER fail_story BEFORE INSERT ON player_chronicle BEGIN SELECT RAISE(ABORT,'fixture_abort'); END");
  const broken=await resolve(rich,grant);
  db.exec('DROP TRIGGER fail_story');
  check(!broken.ok && !pending().length && !receipts().length && load(rich).stones===coins &&
    old===stored() && clerk.relation[rich.id].score===2 && free.getPendingFreeEncounter(rich.id)?.event_id===grant,
    '末尾写入失败回滚交情、物品、灵石、待领和回执，原卡可重试');
  const issued=await resolve(rich,grant),replay=await resolve(rich,grant);
  check(issued.ok && !replay.ok && clerk.relation[rich.id].score===12 && load(rich).stones===coins+6 &&
    pending().length===1 && receipts().length===2 && receipts()[1].idempotency_key==='world_event:'+grant+':A:2:item_roll',
    '交情单步限幅、满包转待领、逐效果幂等且不重复发奖',issued.error);
  const enemy=await guest('jiushi');
  await resolve(enemy,await roll(enemy,loc=>build(loc,[effect('relation_delta','wangzhanggui','large'),
    effect('status_add','虚弱'),effect('hp_damage')],{intent_tag:'threaten'},target)));
  check(clerk.relation[enemy.id]?.score===-10 && load(enemy).flags.statuses?.some(x=>x.id==='虚弱' && x.expireTick===w.tick+6) &&
    load(enemy).hp>=1,'威胁导致交恶，限时状态可读档，伤害不直接致死');
  const duel=await guest();
  const fight=await roll(duel,loc=>build(loc,[effect('trigger_battle','wild_dog')]));
  const engaged=await resolve(duel,fight);
  check(engaged.ok && load(duel).flags.battle && (await host.hostStep(duel.id)).pauseReason==='battle' &&
    !engaged.applied.stones && engaged.ruleText.includes('胜负未分'),'注册野物开启真实手动战斗并暂停托管',engaged.error);
  const lost=await guest('jiushi');
  const promised=await roll(lost,loc=>build(loc,[effect('relation_delta','wangzhanggui')],{},target));
  clerk.loc='zhenzhong';
  check((await resolve(lost,promised)).error==='stale_context' && !free.getPendingFreeEncounter(lost.id),
    '真实 NPC 离场后不能结算交情');
  clerk.loc='jiushi';
  const bereaved=await roll(lost,loc=>build(loc,[effect('relation_delta','wangzhanggui')],{},target));
  const life=clerk.lifeStatus;
  clerk.lifeStatus='dead';
  check((await resolve(lost,bereaved)).error==='stale_context','死亡后旧提案立即失效');
  clerk.lifeStatus=life;
  const signal=(event)=>appendEventsWithIds(w,[event]).ids[0];
  const opportunity=(kind,id,loc,fields={})=>({kind,key:kind+'-'+id,location:loc,createdAt:w.tick,
    relatedEventId:id,importance:0.7,expiresAt:w.tick+24,...fields});
  const known=await guest('jiushi');
  const stranger=await guest('jiushi');
  const eventId=signal({t:'sys',actor:known.id,audience:'self',loc:'jiushi',text:'私事'});
  clerk.relation[known.id]=normalizeRelationVec({score:5});
  const who=load(known);who.flags.talked.wangzhanggui=2;players.savePlayer(who);
  const relation=opportunity('relation_band',eventId,undefined,{sourceNpcId:'wangzhanggui'});
  w.questOpportunities=[relation];
  check(sourceFor(known.id).kind==='relation_band' && sourceFor(stranger.id).mode==='ambient',
    '无地点关系机会只对本人及在场熟人有效');
  const newsId=signal({t:'sys',loc:'jiushi',audience:'scene',text:'公开变化'});
  const news=opportunity('knowledge_changed',newsId,'jiushi',{sourceNpcId:'wangzhanggui',relatedFact:{kind:'event',id:newsId}});
  w.questOpportunities=[news];
  clerk.knowledge=[knowledge(newsId,{source:'world_incident',aboutPlayer:known.id})];
  const denied=sourceFor(stranger.id);
  clerk.knowledge=[knowledge(newsId,{source:'world_incident'})];
  check(denied.mode==='ambient' && sourceFor(stranger.id).kind==='knowledge_changed' &&
    !JSON.stringify(sourceFor(stranger.id)).includes('私有记忆'),'知识机会必须匹配可披露来源，禁止传递他人私事');
  w.questOpportunities=[relation,{...news,importance:0.9}];
  check(sourceFor(known.id).kind==='knowledge_changed','多个候选只取重要度最高的一条');
  const role=load(known);
  role.flags.questLog=[{combination:{opportunityKey:news.key}}];
  const {selectSource}=await import('../server/src/game/llm-world-engine.ts');
  check(selectSource(role,state(known)).kind==='relation_band','在办委托占用的机会不二次提案');
  const factionId=signal({t:'sys',loc:'guandao',audience:'scene',text:'公开变化',knowledgeSource:'world_evolution',
    worldEvolution:{ruleId:'blackwind.supply',region:'blackwind',cycle:1,reason:'cycle_trade',delta:{bandit_supply:1}}});
  w.questOpportunities=[opportunity('faction_changed',factionId,'guandao')];
  check(sourceFor(agent.id).kind==='faction_changed','只对公开且有规则回执的本地势力变化提案');
  const scout=await guest('shanlin');
  const incidentId=signal({t:'epic',text:'山林有变',loc:'shanlin',audience:'scene'});
  w.incidents={shanlin_beast:{kind:'shanlin_beast',id:'shanlin_beast:1',state:'active',seq:1,startTick:w.tick,startEventId:incidentId}};
  w.questOpportunities=[opportunity('incident',incidentId,'shanlin',{sourceNpcId:'zhoudatyan'})];
  const incident=await roll(scout,loc=>sample(loc));
  w.incidents.shanlin_beast.state='resolved';
  check(requests.at(-1).source.kind==='incident' && (await resolve(scout,incident)).error==='stale_context' &&
    sourceFor(scout.id).mode==='ambient','冲突结束后不能重开或领取旧卡奖励');

  // 迟到结果演绎不串卡：旧卡结算后演绎在途时生成新卡，迟到回复不得覆盖新卡。
  const racer=await guest('guandao');
  const firstEvent=await roll(racer,loc=>sample(loc));
  let releaseResult, startedResult;
  const resultEntered=new Promise(r=>{startedResult=r;});
  setResult(async()=>{
    startedResult();
    await new Promise(r=>{releaseResult=r;});
    return '石上水痕渐淡。';
  });
  const pendingResolve=resolve(racer,firstEvent);
  await Promise.race([resultEntered,new Promise((_,reject)=>{const t=setTimeout(()=>reject(Error('late result not started')),3000);t.unref();})]);
  const secondEvent='evt_race_new';
  db.prepare(`UPDATE free_encounters SET body=?,status='pending',result_json=NULL,resolved_tick=NULL WHERE player_id=?`)
    .run(JSON.stringify({event_id:secondEvent,proposal:{...sample('guandao'),title:'新起风声'},source:{mode:'ambient'}}),racer.id);
  releaseResult();
  const lateRes=await pendingResolve;
  setResult(null);
  const currentRow=db.prepare('SELECT status,result_json,body FROM free_encounters WHERE player_id=?').get(racer.id);
  const currentBody=JSON.parse(String(currentRow.body));
  check(lateRes.ok && firstEvent!==secondEvent && currentRow.status==='pending' &&
    currentRow.result_json===null && currentBody.event_id===secondEvent,
    '迟到结果演绎不覆盖或污染已挂起的新卡');

  // 过期卡在托管 hostStep 中自动释放、写入 expired 留档且不阻塞后续推进。
  const skipper=await guest('guandao');
  const skipCard=await roll(skipper,rescue);
  await resolve(skipper,skipCard);
  change(skipper,{loc:'zhenzhong'});
  const expiringCard=await roll(skipper,loc=>sample(loc));
  w.tick=state(skipper).chain.expire_tick;
  const stepAfterExpire=await host.hostStep(skipper.id);
  const expEntry=repo.queryChronicle(skipper.id,{kind:'missed'}).entries.find(e=>e.event_type==='expired');
  check(!stepAfterExpire.paused && stepAfterExpire.pauseReason!=='free_encounter' &&
    !free.getPendingFreeEncounter(skipper.id) && expEntry?.id==='exp_'+expiringCard,
    '过期卡在托管单步中自动释放、留档散去且不阻塞继续推进');
}
