import type {GameState,GameEvent,Player,WorldState,Action} from './types.ts';
import type {Chapter5View,Chapter5Control} from '../shared/chapter5-view.ts';
import {CHAPTER5 as C,CHAPTER5_CHOICES,CHAPTER5_FOES,type Chapter5Choice} from './data/chapter5.ts';
import {chapter5Book,chapter5Basis,chapter5Enabled,chapter5TrialCost,chapter5Quota,chapter5SupplyLevel,parseChapter5,type Chapter5Record} from './chapter5-state.ts';
import {deityStageRefusal} from './deity-access.ts';
import {realmExpansionOpen} from './data/realm-expansion.ts';
import {isAsleep} from './npc-schedule.ts';
import {npcDefOf} from './npc-registry.ts';
import {canChangeStones,changeStones} from './stone-wallet.ts';
import {addItem,itemCount} from './store.ts';
import {setStoredFact,evaluateFact} from './facts.ts';
import {SECTS} from './data/sects.ts';
import {startBattle,registerBattleKind,type BattleRecord} from './battle/session.ts';
import {playerUnit} from './battle/attributes.ts';
import {enemyUnit} from './battle/enemy.ts';
import type {BattleEnd} from './battle/types.ts';
import {visitedRoute} from './travel.ts';
import {LOCATIONS} from './world-data.ts';
import {chapter3PersonalStoryFact} from './chapter3-personal-facts.ts';
function clinicEcho(w:WorldState,p:Player):string{return chapter5Enabled()&&chapter3PersonalStoryFact(w,p,'clinic_help_fulfilled')?'你提起曾亲手交回公共接待的核对结果。纪蘅点头：“那回协助做完了；这次药额也按你本人的案卷来。”':'';}

const say=(es:GameEvent[],p:Player,text:string)=>es.push({t:'sys',text,actor:p.id,loc:p.loc,audience:'self',chapterScene:true});
const busy=(p:Player)=>p.hp<=0||p.flags.battle||p.flags.journey||p.flags.encounter||p.flags.secretRealm?.run?'请先结束眼前的战斗或行程。':'';
function basic(p:Player,w:WorldState){const b=chapter5Book(p);return b?.sealed?'分野记录无法核实，保留原档，不扣费或补奖。':deityStageRefusal(p,C.envoy.locationId)||busy(p)||(!Number.isSafeInteger(w.day)||w.day<0||b&&w.day<b.startedDay?'日期无法核实。':'');}
function at(p:Player,w:WorldState,d:{npcId:string;locationId:string},id=d.npcId){return id!==d.npcId||p.loc!==d.locationId||w.npc[id]?.loc!==p.loc||w.npc[id]?.departed||!npcDefOf(w,id)?'请到对应经办人面前办理，不能远程代办。':isAsleep(w,id)?'经办人已经歇下，白日再来。':'';}
function save(p:Player,b:Chapter5Record){const checked=parseChapter5(b);if(!checked||checked.sealed||checked.ownerId!==p.id)throw Error('chapter5_invalid_transition');p.flags.chapter5=checked;}
function relation(es:GameEvent[],p:Player,w:WorldState,id:string,score:number,what:string,publicEvent=false){if(!w.npc[id]||!npcDefOf(w,id))throw Error('chapter5_missing_relation_recipient');es.push({t:'sys',text:what,actor:p.id,npcId:id,loc:w.npc[id]!.loc,audience:publicEvent?'world':'self',chapterScene:true,relationNote:{score,dims:{trust:score},what,layer:'episodic'}});}
function startReason(p:Player,w:WorldState){return basic(p,w)||at(p,w,C.envoy)||(!chapter5Enabled()||!realmExpansionOpen()?'云阙分野暂未开放，已有记录可继续收尾。':'')||(!chapter5Basis(p)?'须先了结第四章追索；可回照夜渡口找闻桥，调查、战斗、交涉任一解法均可。':'');}
function claimReason(p:Player,name:string,n:number){const count=itemCount(p,name);return !Number.isSafeInteger(count)||count<0||!Number.isSafeInteger(count+n)?'行囊数量无法接收，配额仍保留。':'';}
export function chapter5PublicNotice(w:WorldState){const active=CHAPTER5_CHOICES.filter(c=>evaluateFact(w,C.choices[c].fact).truth===true).map(c=>C.choices[c].label);return active.length?'云阙已收到援助：'+active.join('、')+'。灵药供给档：'+chapter5SupplyLevel(w)+'。':'云阙三方仍在等候各自的支援。';}
export function handleChapter5Talk(s:GameState,es:GameEvent[],id:string,name?:string):boolean|undefined{
 if(!name?.startsWith('chapter5:'))return;
 const p=s.player,w=s.world,b=chapter5Book(p),fail=(why:string)=>{say(es,p,why);return false;};
 const m=/^chapter5:(start|choose|settle|quota|pact|revisit):(0|[1-9]\d{0,5})(?::(route|supply|pact|[1-4]))?$/.exec(name);
 if(!m||Number(m[2])!==(b?.revision??0))return fail('分野请求已过期或格式无法核实，请刷新；本次不扣费。');
 const op=m[1]!,choice=m[3] as Chapter5Choice;
 if(op==='choose'?!CHAPTER5_CHOICES.includes(choice):op==='quota'?!/^[1-4]$/.test(m[3]??''):!!m[3])return fail('分野请求参数无法核实。');
 const why=basic(p,w);if(why)return fail(why);
 if(op==='start'){
  if(b)return fail('已登记过来意，请按现有记录继续。');const reason=startReason(p,w)||at(p,w,C.envoy,id);if(reason)return fail(reason);
  const basis=chapter5Basis(p)!;save(p,{version:1,ownerId:p.id,revision:1,stage:'started',choice:null,attempts:0,battleId:null,basis,startedDay:w.day,quotaClaimed:0,pactConsumed:false,reward:null});
  for(const c of CHAPTER5_CHOICES)if(basis[C.choices[c].basis])relation(es,p,w,C.choices[c].duty.npcId,1,'你向云阙'+C.choices[c].label+'的经办人递交了已办妥的南路履历，取得初步信任。');
  say(es,p,'尹照将三方的请求分别放到你面前：商路要护货，药庐要保供，互助盟要有人援手。先当面选择，试炼开始前可以改选；开始后不能撤换。他又低声补了一句：“这三家的账上，都压着一笔南路旧账。东家的货走过谁的手，谁就得替它收个尾——收哪一头，你自己选。”');return true;
 }
 if(!b||b.sealed)return fail('须先在云阙关向尹照登记。');
 if(op==='choose'){
  if(b.attempts||!['started','chosen'].includes(b.stage))return fail('试炼已经开始，选择已锁定；败退可以恢复后再试。');
  const d=C.choices[choice],reason=at(p,w,d.duty,id);if(reason)return fail(reason);if(b.choice===choice)return fail('已经选择此方，无需重复办理。');
  save(p,{...b,revision:b.revision+1,stage:'chosen',choice});say(es,p,'你暂定'+d.label+'。'+d.detail+(choice==='supply'?clinicEcho(w,p):'')+' 到回光浅滩开始试炼后，选择才锁定。');return true;
 }
 if(op==='settle'){
  const reason=at(p,w,C.envoy,id);if(reason)return fail(reason);if(b.stage!=='won'||!b.choice)return fail('须先完成真实试炼，再回云阙关结案。');
  if(!canChangeStones(p,{low:C.rewardLow}))return fail('余额无法接收结算，胜利回执仍保留。');
  const d=C.choices[b.choice];save(p,{...b,revision:b.revision+1,stage:'resolved',reward:{key:'chapter5:'+p.id,amount:C.rewardLow}});
  if(!changeStones(p,{low:C.rewardLow})||!setStoredFact(w,d.fact,true,w.tick))throw Error('chapter5_settlement_failed');
  if(b.choice==='route'){relation(es,p,w,C.choices.route.duty.npcId,2,'云阙商路收到你护商试炼的正式回执。',true);relation(es,p,w,C.choices.supply.duty.npcId,-1,'你将本次援助投向商路，药庐对这次取舍有所保留。',true);}
  else if(b.choice==='supply')relation(es,p,w,d.duty.npcId,2,'云阙药庐收到你保供试炼的正式回执。',true);
  else for(const sect of Object.values(SECTS))relation(es,p,w,sect.roles.officer,1,sect.name+'收到了你完成云阙互助试炼的公开印信。',true);
  es.push({t:'sys',text:p.name+'完成了云阙试炼，选择'+d.label+'。'+d.detail,actor:p.id,loc:C.envoy.locationId,audience:'world',chapterScene:true});
  say(es,p,'分野结案，整章奖励120下品灵石已结清。'+(b.choice==='route'?'商路信物留在本人案卷，坐车时自动核验。':b.choice==='supply'?'灵药配额留在本人案卷，可去纪蘅处领取归元露。':'互助印信留在本人案卷，可去程屿处兑换归元露。'));return true;
 }
 if(b.stage!=='resolved'||!b.choice)return fail('须先结案，再领取配额或回访。');
 if(op==='quota'){
  const n=chapter5Quota(b,w)-b.quotaClaimed,why=at(p,w,C.choices.supply.duty,id)||claimReason(p,'归元露',n);if(why)return fail(why);if(n<=0||Number(m[3])!==n)return fail('配额已经领取或供给档已变化，请刷新，不会重复发放。');
  save(p,{...b,revision:b.revision+1,quotaClaimed:b.quotaClaimed+n});addItem(p,'归元露',n);say(es,p,clinicEcho(w,p)+'纪蘅按本人案卷核销'+n+'份灵药配额，交给你归元露×'+n+'，可在行囊或战斗中使用。');return true;
 }
 if(op==='pact'){
  const why=at(p,w,C.choices.pact.duty,id)||claimReason(p,'归元露',1);if(why)return fail(why);if(b.choice!=='pact'||b.pactConsumed)return fail('没有可兑换的本人互助印信。');
  save(p,{...b,revision:b.revision+1,pactConsumed:true});addItem(p,'归元露',1);say(es,p,'程屿收讫互助印信，交给你归元露×1作为返程援助。此印信已核销。');return true;
 }
 const revisitWhy=at(p,w,C.choices[b.choice].duty,id);if(revisitWhy)return fail(revisitWhy);
 say(es,p,(b.choice==='supply'?clinicEcho(w,p):'')+'你回访'+C.choices[b.choice].label+'的经办人：'+C.choices[b.choice].detail+' 你的整章奖励已经结清，回访不会再次结算。');return true;
}
export function handleChapter5Fight(s:GameState,es:GameEvent[],a:Action):boolean{
 if(!CHAPTER5_CHOICES.some(c=>a.name===C.choices[c].foeName))return false;
 const p=s.player,b=chapter5Book(p),why=basic(p,s.world);
 if(why||!b||b.sealed||!b.choice||!['chosen','defeated'].includes(b.stage)||p.loc!==C.trialLoc||a.name!==C.choices[b.choice].foeName||a.text!==String(b.revision)||b.attempts>=C.maxAttempts){say(es,p,why||'请按本人当前选择到回光浅滩试炼，不能提交旧请求或改换试炼。');return true;}
 const cost=chapter5TrialCost(b);if(!canChangeStones(p,{low:-cost})){say(es,p,'试炼物资需'+cost+'下品；可先到旧地区办差、出售多余材料后再来。');return true;}
 const rec=startBattle(s,{kind:C.kind,meta:{ownerId:p.id,choice:b.choice,attempt:b.attempts+1},player:playerUnit(p,.65),enemy:enemyUnit(CHAPTER5_FOES[b.choice]),rules:{lethal:false,allowFlee:true,maxRounds:40},seed:(s.world.tick+p.id.length*1009+b.attempts+1)>>>0});
 rec.id='ch5:'+p.id+':'+(b.attempts+1);save(p,{...b,revision:b.revision+1,stage:'active',attempts:b.attempts+1,battleId:rec.id});if(!changeStones(p,{low:-cost}))throw Error('chapter5_trial_cost_changed');
 say(es,p,'你付出'+cost+'下品备齐试炼物资，开始'+C.choices[b.choice].label+'的试炼。选择已锁定；伤势保留，败退可歇息后再试。');return true;
}
function settleBattle(s:GameState,es:GameEvent[],rec:BattleRecord,end:BattleEnd){const p=s.player,b=chapter5Book(p);if(!b||b.sealed||b.stage!=='active'||b.battleId!==rec.id||rec.meta.ownerId!==p.id||rec.meta.choice!==b.choice||rec.meta.attempt!==b.attempts)throw Error('chapter5_battle_receipt_mismatch');save(p,{...b,revision:b.revision+1,stage:end==='player_won'?'won':'defeated'});say(es,p,end==='player_won'?'试炼已胜，带着回执回云阙关找尹照结案。':'试炼未成，选择仍锁定。先歇息或用药恢复，再备齐物资重试；本次没有奖励。');}
registerBattleKind(C.kind,settleBattle);
export function chapter5View(p:Player,w:WorldState,partyBusy=false):Chapter5View|undefined{
 const b=chapter5Book(p);if(!b&&(!chapter5Enabled()||!realmExpansionOpen()||deityStageRefusal(p,C.envoy.locationId)))return;
 const v:Chapter5View={title:C.title,status:b?.sealed?'待核查':({started:'待选择',chosen:'待试炼',active:'试炼中',defeated:'败退待恢复',won:'待结案',resolved:'已结案'} as const)[b?.stage??'started'],notice:'选择可在试炼开始前更改，开始后锁定；整章奖励120下品，每人只领一次。',result:'',publicNotice:chapter5PublicNotice(w),next:'',controls:[],choices:[]};
 if(b?.sealed){v.notice='分野记录无法核实，保留原档，不扣费或补奖。';return v;}
 const lock=partyBusy?'请先结束或退出同行试炼。':basic(p,w),basis=b?.basis??chapter5Basis(p);
 for(const c of CHAPTER5_CHOICES){const d=C.choices[c],supported=!!basis?.[d.basis];v.choices.push({id:c,label:d.label,detail:d.detail+(supported?' 你已有对应南路履历，取得初步信任并享物资减费。':'')+(c==='supply'?clinicEcho(w,p):''),cost:'每次试炼'+(supported?C.backedTrialLow:C.trialLow)+'下品，败退不退物资费。',selected:b?.choice===c});}
 const put=(key:string,label:string,id:string,name:string,reason='',confirm?:string)=>v.controls.push({key,label,enabled:!lock&&!reason,reason:lock||reason||undefined,confirm,action:{type:'talk',id,name}});
 let destination:string=C.envoy.locationId;
 if(!b){v.status='未开始';v.next='在云阙关向尹照登记；未了结第四章可先回照夜渡口补做。';put('start','登记分野来意',C.envoy.npcId,'chapter5:start:0',startReason(p,w),'递交本人已办妥的南路履历，取得对应经办人的初步信任；不披露经手人身份。');}
 else if(b.stage==='started'||b.stage==='chosen'){
  v.next=b.choice?'可去回光浅滩试炼，开始前也可找另两方改选。':'当面找到方砚、纪蘅或程屿选择一方。';destination=b.choice?C.trialLoc:C.choices.route.duty.locationId;
  for(const c of CHAPTER5_CHOICES){const d=C.choices[c];put('choose:'+c,d.label,d.duty.npcId,'chapter5:choose:'+b.revision+':'+c,b.choice===c?'已选择此方。':at(p,w,d.duty),d.detail+' 每次试炼物资费'+(b.basis[d.basis]?C.backedTrialLow:C.trialLow)+'下品。');}
 }else if(b.stage==='active'){v.next='在原战斗面板继续当前回合；重启后仍是同一场试炼。';destination=C.trialLoc;}
 else if(b.stage==='defeated'){v.next='歇息或用药恢复后，回回光浅滩重试；选择不变。';destination=C.trialLoc;}
 else if(b.stage==='won'){v.next='试炼回执已记下，回云阙关向尹照结案。';put('settle','提交试炼回执',C.envoy.npcId,'chapter5:settle:'+b.revision,at(p,w,C.envoy),'领取120下品整章奖励，公开所选一方，并落实相应后果。');}
 else{
  const d=C.choices[b.choice!],q=chapter5Quota(b,w)-b.quotaClaimed;destination=d.duty.locationId;v.result=d.detail+' 本人药庐配额已领'+b.quotaClaimed+'份、待领'+q+'份。'+(b.choice==='pact'?(b.pactConsumed?'互助印信已兑换。':'互助印信待兑换。'):'');v.next='可回访所选一方；药庐配额与互助印信须本人当面领取。';
  put('revisit','回访本次选择',d.duty.npcId,'chapter5:revisit:'+b.revision,at(p,w,d.duty));
  if(q>0)put('quota','领取归元露×'+q,C.choices.supply.duty.npcId,'chapter5:quota:'+b.revision+':'+q,at(p,w,C.choices.supply.duty)||claimReason(p,'归元露',q),'核销'+q+'份本人灵药配额。');
  if(b.choice==='pact'&&!b.pactConsumed)put('pact','兑换互助印信',C.choices.pact.duty.npcId,'chapter5:pact:'+b.revision,at(p,w,C.choices.pact.duty)||claimReason(p,'归元露',1),'核销本人印信，获得归元露×1。');
 }
 if(b?.choice&&['chosen','defeated'].includes(b.stage)){const cost=chapter5TrialCost(b),reason=lock||(p.loc!==C.trialLoc?'先到回光浅滩。':!canChangeStones(p,{low:-cost})?'试炼物资费不足。':b.attempts>=C.maxAttempts?'试炼次数需要人工核查。':'');v.controls.push({key:'trial',label:'开始'+C.choices[b.choice].label+'试炼',enabled:!reason,reason:reason||undefined,confirm:'消耗'+cost+'下品，进入真实战斗；选择锁定，败退不退物资费。',action:{type:'fight',name:C.choices[b.choice].foeName,text:String(b.revision)}});}
 v.destination=LOCATIONS[destination]!.name;if(destination!==p.loc&&visitedRoute(p,destination))v.controls.push({key:'travel',label:'赶往'+v.destination,enabled:!lock,reason:lock||undefined,action:{type:'travel',id:destination}});
 return v;
}
