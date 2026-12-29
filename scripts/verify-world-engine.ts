/** 用独立进程和临时库验收新引擎，绝不读取 .env 或安装网络 Provider。 */
import fs from 'node:fs';
import path from 'node:path';
const root = path.resolve(import.meta.dirname, '..');
const file = 'data/verify-world-'+process.pid+'.db';
for (const key of Object.keys(process.env)) if (/^(AI_|LLM_WORLD_|LEGACY_STORY_)/.test(key)) delete process.env[key];
Object.assign(process.env,{AI_ENABLED:'1',AI_MODEL:'mock',BAG_CAPACITY:'2',DB_PATH:file,NODE_ENV:'test',
  WORLD_IDLE_FREEZE_ENABLED:'0',IDLE_KICK_ENABLED:'0',WORLD_EVOLUTION:'0',SITUATION:'0'});
const runtime=await import('../server/src/game/runtime.ts');
const gateway=await import('../server/src/game/ai-gateway.ts');
const {wireBodyOf}=await import('../server/src/game/ai-provider.ts');
const {buildApp}=await import('../server/src/app.ts');
const driver=await import('../server/src/db/driver.ts');
const players=await import('../server/src/db/repositories/player-repo.ts');
const repo=await import('../server/src/db/repositories/llm-world-state-repo.ts');
const {appendEventsWithIds}=await import('../server/src/db/repositories/event-repo.ts');
const host=await import('../server/src/game/host-runner.ts');
const free=await import('../server/src/game/free-encounter.ts');
const {setEncounterChanceForTest}=await import('../server/src/domain/encounter.ts');
const opp=await import('../server/src/domain/quest-opportunity.ts');
const {normalizeRelationVec}=await import('../server/src/domain/relations.ts');
const {selectSource}=await import('../server/src/game/llm-world-engine.ts');
const requests=[],results=[];
let mode='valid', release, started, custom, onResult;
function check(pass,name,detail='') {
  if(!pass) throw new Error(name+' '+detail);
  results.push({name,ok:true,detail});
}
const sample=loc=>({
  schema_version:2,event_type:'discovery',tone:'eerie',title:'雨痕',
  narrative:'雨刚停，路边积水还在微微晃动。几枝野草被压在泥里，叶尖却干得出奇。你俯下身，看见草根下有一处浅窝，边缘覆着细密的灰白粉末。风一过，粉末便顺着地上的纹路缓缓游走，绕过你的靴尖，在前方长满青苔的青石旁聚拢。青石底下传来轻响，石面上凝着的水珠纷纷滚了下来。',
  involved_location_id:loc,involved_npcs:[],choices:[
    {id:'A',label:'凝神细察',intent_tag:'observe',risk_level:'medium',cost_hint:'可能惊动暗处',check_req:null,effects:[{type:'stones_gain',magnitude:'small'}]},
    {id:'B',label:'绕开青石',intent_tag:'avoid',risk_level:'low',cost_hint:'放弃线索',check_req:null,effects:[{type:'retreat',magnitude:'small'}]}
  ]
});
const provider={id:'mock',model:'mock',async call(req){
  const reply={ok:true,provider:'mock',model:'mock',latencyMs:1};
  if(req.kind!=='free_encounter_proposal'){
    const text = onResult ? await onResult(req) : '石上水痕渐淡。';
    return {...reply,text};
  }
  const data=JSON.parse(req.view.ruleText);
  requests.push(data);
  if(mode==='slow'){started();await new Promise(r=>{release=r;});}
  if(mode==='timeout')return {...reply,ok:false,error:'timeout'};
  if(mode==='invalid')return {...reply,text:'{'};
  const json=custom?custom(data):sample(data.player.loc);
  return {...reply,json,text:JSON.stringify(json)};
}};
let app;
try {
  runtime.bootstrap();
  gateway.setAiProvider(provider);
  app=buildApp();await app.ready();
  const db=driver.getDb(),w=runtime.world();
  const call=async(url,token,payload={},method='POST')=>(await app.inject({method,url:'/api/'+url,
    headers:token?{'x-token':token}:{},payload})).json();
  async function guest(loc='guandao'){
    const g=await call('auth/guest');
    const p=players.loadPlayerById(g.player.id);
    p.loc=loc;players.savePlayer(p);
    host.hostConfigure(p.id,{strategy:'explore',aiEncounterChance:1});
    return {id:p.id,token:g.token};
  }
  function due(id){repo.saveProgress(id,w.tick,{...repo.progressOf(id,w.tick),gauge:4,cooldown:0});}
  const {id,token}=await guest();
  await call('host/config',token,{aspiration:'alchemy'},'PATCH');
  check(host.hostStatus(id).worldEngine.aspiration==='alchemy','志向按角色保存');
  setEncounterChanceForTest(1);
  const steps=[];
  for(let i=1;i<=20;i++){
    const p=players.loadPlayerById(id);
    delete p.flags.stamina;players.savePlayer(p);
    const result=await host.hostStep(id);
    if(!result.ok || (result.paused && result.pauseReason!=='free_encounter'))throw Error('step '+i+' '+result.error+' '+result.pauseReason+' '+host.hostStatus(id).lastError);
    if (!result.paused) continue;
    steps.push(i);
    const card=host.hostStatus(id).pendingFree;
    if(card.schema_version!==2 || !card.event_id || card.source.mode!=='ambient') throw Error('wrong source');
    const choose=()=>call('free-encounter/resolve',token,{event_id:card.event_id,choiceId:'A'});
    const before=p.stones, r=await choose(), duplicate=await choose();
    if(!r.ok || duplicate.ok || players.loadPlayerById(id).stones!==before+6)throw Error('reward replay');
  }
  check(steps.join(',')==='3,8,13,18' && requests.length===4,'事件槽与冷却，强制旧池概率为一时仍只挂起 V2',steps.join(','));
  check(requests[0].player.aspiration==='寻药炼丹' && !JSON.stringify(requests[0]).includes('soul_strength'),'志向进入裁剪快照，排除休眠属性');
  const wire=JSON.parse(wireBodyOf('mock','free_encounter_proposal',JSON.stringify(requests[0]),true,1024));
  check(wire.max_tokens===1024 && wire.messages[0].content.includes('schema_version'),'V2 专用提案预算和提示词');
  const fogSnap = requests.find(r => Array.isArray(r.present_npcs) && r.present_npcs.length > 0);
  check(!!fogSnap && fogSnap.present_npcs.every(n => typeof n.perceived_realm === 'string' && typeof n.aura_fogged === 'boolean'),
    'V2 提案快照接入信息迷雾：在场 NPC 带 perceived_realm / aura_fogged');
  /* 野外低神识 vs 高神识：perceived_beasts 按神识裁剪气血与境界 */
  {
    const wildLow = await guest();
    const wl = players.loadPlayerById(wildLow.id);
    wl.loc = 'shanlin'; wl.realm = 0;
    wl.flags.fate = { insight: 30, resolve: 30, sense: 8, luck: 30, grade: '平常' };
    players.savePlayer(wl);
    const beforeLow = requests.length;
    await call('free-encounter/roll', wildLow.token, {});
    const lowReq = requests.slice(beforeLow).at(-1);
    const lowBeasts = Array.isArray(lowReq?.perceived_beasts) ? lowReq.perceived_beasts : [];
    const lowOk = lowBeasts.length > 0 && lowBeasts.every(b => b.fogged === true && b.hpKnown === false && !('hp' in b) && !('hpMax' in b));

    const wildHigh = await guest();
    const wh = players.loadPlayerById(wildHigh.id);
    wh.loc = 'shanlin'; wh.realm = 5;
    wh.flags.fate = { insight: 30, resolve: 30, sense: 100, luck: 30, grade: '清贵' };
    players.savePlayer(wh);
    const beforeHigh = requests.length;
    await call('free-encounter/roll', wildHigh.token, {});
    const highReq = requests.slice(beforeHigh).at(-1);
    const highBeasts = Array.isArray(highReq?.perceived_beasts) ? highReq.perceived_beasts : [];
    const highOk = highBeasts.length > 0 && highBeasts.every(b => b.hpKnown === true && typeof b.hp === 'number' && b.realmKnown === true);
    check(lowOk && highOk, 'V2 野外提案快照接入信息迷雾：低神识隐藏野兽 HP/真境界，高神识可见', JSON.stringify({ lowBeasts: lowBeasts.slice(0, 1), highBeasts: highBeasts.slice(0, 1) }));
  }
  host.hostResetForTests();
  check(host.hostStatus(id).worldEngine.chronicle.length===4 && repo.progressOf(id,w.tick).cooldown===0,'四次结算不重放，重置调度器后修仙纪仍在');
  const inspect=json=>free.inspectFreeEncounterProposal(json,{loc:'guandao',aliveNpcIds:new Set()});
  const fake=sample('guandao');fake.choices[0].check_req={attr:'soul_strength',dc:8};
  check(!inspect(fake).ok && !inspect({...sample('guandao'),event_id:'evt_fake'}).ok && !inspect({...sample('guandao'),title:'三块灵石'}).ok,'拒绝休眠检定、伪造 ID 和资源数量');
  const visitor=await guest();
  w.worldEvolution=true;w.vars.route_safety=25;
  const ev={t:'sys',text:'不可透传的测试串',audience:'scene',loc:'guandao',knowledgeSource:'world_evolution',
    worldEvolution:{ruleId:'world.threshold',cycle:Math.floor(w.tick/12),region:'blackwind',reason:'band_crossed',delta:{},
      transition:{key:'route_safety',from:45,to:25,fromBand:'steady',toBand:'unsafe'}}};
  const batch={events:[ev],ids:appendEventsWithIds(w,[ev]).ids};
  const drafts=opp.detectQuestOpportunities(w,batch,{...opp.emptyOpportunityChanges(),thresholds:opp.thresholdChangesOf(batch)});
  opp.applyQuestOpportunities(w,drafts,w.tick);
  const sourceFor=pid=>selectSource(players.loadPlayerById(pid),repo.progressOf(pid,w.tick));
  check(sourceFor(visitor.id).mode==='opportunity','可见官道变化可作为真实前因');
  due(visitor.id);
  const hit=await host.hostStep(visitor.id);
  const card=host.hostStatus(visitor.id).pendingFree;
  check(hit.paused && card?.source.mode==='opportunity' && requests.at(-1).source.mode==='opportunity' &&
    !JSON.stringify([card,requests.at(-1)]).includes('不可透传') && !Object.hasOwn(card.source,'key'),'只交付裁剪后的来源摘要');
  check(sourceFor(visitor.id).mode==='ambient' && sourceFor(id).mode==='opportunity','按玩家去重，不删除共享机会');
  w.vars.route_safety=60;
  const invalid=await call('free-encounter/resolve',visitor.token,{event_id:card.event_id,choiceId:'A'});
  check(invalid.error==='stale_context' && !free.getPendingFreeEncounter(visitor.id),'来源失效释放断点，不发奖');
  w.vars.route_safety=25;
  const saved=w.questOpportunities;
  const privateId=appendEventsWithIds(w,[{t:'sys',actor:id,loc:'guandao',audience:'self',text:'私有记录'}]).ids[0];
  w.questOpportunities=[{...drafts[0],expiresAt:w.tick},{...drafts[0],location:'shanlin'},
    {...drafts[0],relatedEventId:9999999},{...drafts[0],relatedEventId:privateId}];
  check(sourceFor(id).mode==='ambient','过期、异地、私有与缺失证据均降为独立奇遇');
  w.questOpportunities=saved;
  mode='slow';due(id);
  const begin=new Promise(r=>{started=r;});
  const pending=host.hostStep(id);
  await Promise.race([begin,new Promise((_,reject)=>{const t=setTimeout(()=>reject(Error('slow proposal not started')),3000);t.unref();})]);
  const parallel=await call('free-encounter/roll',token);
  const waiting=await host.hostStep(id);
  const moved=players.loadPlayerById(id);moved.loc='shanlin';players.savePlayer(moved);
  release();await pending;
  check(!parallel.ok && waiting.waiting && !free.getPendingFreeEncounter(id),'慢提案期间手动与托管互斥，移动后丢弃响应');
  mode='valid';due(id);await host.hostStep(id);
  const current=host.hostStatus(id).pendingFree;
  const discard=await call('host/free-encounter/discard',token,{event_id:card.event_id});
  const wrong=await call('free-encounter/resolve',token,{choiceId:'A'});
  check(!discard.ok && !wrong.ok && current?.event_id && free.getPendingFreeEncounter(id)?.event_id===current.event_id,'旧卡或缺失 ID 不可操作新卡');
  await call('host/free-encounter/discard',token,{event_id:current.event_id});
  mode='invalid';due(id);
  const before=players.loadPlayerById(id);
  const fallback=await host.hostStep(id);
  const after=players.loadPlayerById(id);
  check(fallback.pauseReason==='encounter' && fallback.fallbackToFixedPool && JSON.stringify(before.flags.stamina)===JSON.stringify(after.flags.stamina),'失败显式回退作者池，不额外消耗精力');
  const nobody=await guest('jiushi');
  mode='timeout';due(nobody.id);
  const missed=await host.hostStep(nobody.id);
  check(!missed.paused && missed.fallbackToFixedPool===false && repo.progressOf(nobody.id,w.tick).cooldown===2,'超时且当地无候选，消耗槽并继续托管');
  gateway.setAiProvider(null);due(nobody.id);
  check(!(await host.hostStep(nobody.id)).paused && !repo.progressOf(nobody.id,w.tick).gauge,'无 Provider 不会卡在满槽');
  gateway.setAiProvider(provider);mode='valid';
  const friend=await guest('jiushi');
  host.hostConfigure(friend.id,{strategy:'cultivate',aspiration:'sword'});
  const reader=players.loadPlayerById(friend.id);
  reader.arts=['yin_qi_jue'];reader.flags.talked.wangzhanggui=2;
  players.savePlayer(reader);
  const npc=w.npc.wangzhanggui;
  npc.loc='zhenzhong';npc.relation??={};npc.relation[friend.id]=normalizeRelationVec({score:4});
  repo.saveProgress(friend.id,w.tick,{...repo.progressOf(friend.id,w.tick),gauge:0,cooldown:3});
  const act=await host.hostStep(friend.id);
  const mail=repo.chronicleOf(friend.id).find(e=>e.kind==='letter');
  check(mail && !mail.body && mail.opened===0,'有交情的旧识来信，拆信前不显示正文',act.action?.type);
  check(!(await call('host/letter/open',token,{id:mail.id})).ok,'他人不能拆信');
  await call('host/letter/open',friend.token,{id:mail.id});
  await host.hostStep(friend.id);
  check(repo.chronicleOf(friend.id).length===1 && repo.chronicleOf(friend.id)[0].body.includes('练剑'),'拆信后可回看，内容呼应志向，旧识不重复寄信');
  const novice=await guest('jiushi');
  const perform=(type,params={})=>call('action',novice.token,{type,...params});
  const stranger=await guest('jiushi');
  await call('action',stranger.token,{type:'rest'});
  check(!repo.chronicleOf(stranger.id).length,'陌生人不会给新角色寄信');
  w.npc.wangzhanggui.loc='jiushi';
  const {LOCATIONS}=await import('../server/src/domain/world-data.ts');
  const talked=await perform('talk',{id:'wangzhanggui'});
  const dir=Object.keys(LOCATIONS.jiushi.exits)[0];
  const movedAway=await perform('move',{dir});
  const rested=await perform('rest');
  const person=players.loadPlayerById(novice.id);
  check(talked.ok && movedAway.ok && rested.ok && person.loc!=='jiushi' &&
    repo.chronicleOf(novice.id).some(e=>e.title==='王掌柜的来信'),
    '新角色通过交谈、离开、歇息收到首封信',JSON.stringify([talked.ok,movedAway.ok,rested.ok,dir,person.loc,w.npc.wangzhanggui.loc,person.flags.talked.wangzhanggui,w.npc.wangzhanggui.relation?.[novice.id]?.score]));
  const kept=repo.progressOf(novice.id,w.tick);
  repo.saveProgress(novice.id,w.tick,{...kept,gauge:2,cooldown:0,aspiration:'sect'});
  driver.closeDb();
  const reloaded=repo.progressOf(novice.id,w.tick);
  check(reloaded.gauge===2 && reloaded.aspiration==='sect' && repo.chronicleOf(novice.id)[0].opened===0 &&
    repo.progressOf(friend.id,w.tick).cooldown===1,'重开临时库保留角色志向、进度、冷却和未拆信');
  const {verifyStories}=await import('./verify-world-stories.ts');
  await verifyStories({call,guest,novice,check,free,host,w,players,repo,sample,requests,sourceFor,driver,
    setProposal:build=>{custom=build;},setResult:fn=>{onResult=fn;},appendEventsWithIds});
  const config=await import('../server/src/shared/config.ts');
  process.env.LLM_WORLD_EVENT_COOLDOWN_STEPS='0';
  process.env.LEGACY_STORY_TEXT_ENABLED='1';
  const withText=await import('../server/src/shared/config.ts?text');
  process.env.LEGACY_STORY_TEXT_ENABLED='0';
  process.env.LLM_WORLD_ENGINE_ENABLED='0';
  const legacy=await import('../server/src/shared/config.ts?legacy');
  process.env.LLM_WORLD_ENGINE_ENABLED='1';
  process.env.AI_ENABLED='0';
  const offline=await import('../server/src/shared/config.ts?offline');
  check(!config.LEGACY_STORY_TEXT_ENABLED && withText.LLM_WORLD_EVENT_COOLDOWN_STEPS===0 &&
    withText.LLM_WORLD_ENGINE_ENABLED && withText.LEGACY_STORY_TEXT_ENABLED &&
    !legacy.LLM_WORLD_ENGINE_ENABLED && legacy.LEGACY_STORY_TEXT_ENABLED &&
    !offline.LLM_WORLD_ENGINE_ENABLED && offline.LEGACY_STORY_TEXT_ENABLED,'零冷却与旧文本、引擎、AI 总开关组合');
  console.log('WORLD_REPORT '+JSON.stringify(results));
} finally {
  host.hostResetForTests();
  await app?.close();await runtime.closePrivateWorlds?.();driver.closeDb();
  for(const suffix of ['','-wal','-shm'])fs.rmSync(path.join(root,file+suffix),{force:true});
}
