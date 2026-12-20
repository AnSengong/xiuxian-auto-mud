/** Server assembly for original v3, original world transaction and original BO3 engine. */
import {pgxBattleOptions} from './battle-view.ts';
import {randomInt} from 'node:crypto';
import type {Player,WorldState,GameState,Action} from '../../domain/types.ts';
import type {TransactionContext} from '../../db/driver.ts';
import {competitionEntrants,competitionEntrantUnit} from '../../domain/data/competitions/roster.ts';
import {bindBranchCompetition,type BranchCompetitionAuthor} from '../../domain/data/competitions/branch.ts';
import {bindHeadCompetition} from '../../domain/data/competitions/head.ts';
import {bindCrossCompetition,crossHostForSeason} from '../../domain/data/competitions/cross.ts';
import {pgxWorldId,pgxPackets,pgxCompetitionsEnabled,pgxReceiptId} from '../post-golden-runtime.ts';
import {pgxPermissionContext} from '../post-golden-visibility.ts';
import {hiddenAsleep,headingHome,isAsleep} from '../../domain/npc-schedule.ts';
import {isEscorted} from '../../domain/escort.ts';
import {dutyOf} from '../../domain/social.ts';
import {npcDefOf} from '../../domain/npc-registry.ts';
import {isSectMember} from '../../domain/sect-membership.ts';
import {selectedSectId} from '../../domain/sect-account.ts';
import {playerStage} from '../../domain/cultivation/player-stage.ts';
import {meetsStageRequirement} from '../../domain/cultivation/stage-access.ts';
import {playerUnit} from '../../domain/battle/attributes.ts';
import {battleContent} from '../../domain/battle/content.ts';
import {addItem,removeItem} from '../../domain/store.ts';
import {resolvePgxAccess} from '../../domain/sect-permissions.ts';
import {resolveInstitution,type PgxReceipt,type PgxGrant,type PgxAccountEntry} from '../../domain/sect-affiliation.ts';
import {competitionHour,competitionEpoch,divisionForStage,competitionDivisionName,competitionPhaseAt,AWARD_KINDS} from '../../domain/sect-competition/policy.ts';
import {createCompetitionSeason,advanceCompetitionSeason,registerCompetition,withdrawCompetition,lockCompetition,startCompetitionPair,playCompetitionPair,recoverCompetitionPair,closeCompetition,settleCompetition,competitionStandings} from '../../domain/sect-competition/rules.ts';
import {competitionBattleId,competitionBattleContent} from '../../domain/sect-competition/match.ts';
import type {CompetitionNpc,CompetitionActor,CompetitionSeason,CompetitionMatch,PgxCompetitionConfig,CompetitionRewardPolicy,PgxCompetitionRequest,CompetitionEffect} from '../../domain/sect-competition/types.ts';
import {listCompetitionSeasons,competitionSeasonsForView,competitionEpochOf,ensureCompetitionEpoch,findCompetitionSeason,saveCompetitionSeason,loadCompetitionSeason,loadCompetitionMatch,saveCompetitionMatch,commitCompetitionMutation,commitCompetitionClaim} from '../../db/repositories/sect-competition-repo.ts';
import {listStoryFacts,loadReceipt,loadIdentity,loadAccount,commitPgxPlan,pgxRequestDigest,type PgxStoryFact} from '../../db/repositories/sect-affiliation-repo.ts';
import {loadExtension,saveExtension} from '../../db/repositories/post-golden-extension-repo.ts';
import {loadPlayerById,savePlayer} from '../../db/repositories/player-repo.ts';
import type {CompetitionAccessRequest} from '../../domain/post-golden-extension-action.ts';
import type {PgxActionView,PgxSectionView} from '../../shared/post-golden-view.ts';
import type {ExtensionTemplate} from '../../shared/post-golden-extension-view.ts';
import {commitExtensionReceipt,extensionFact} from './common.ts';
const flags=()=>({pgxEnabled:pgxCompetitionsEnabled(),competitionsEnabled:pgxCompetitionsEnabled()});
const clock=(w:WorldState)=>({day:w.day,hour:w.hour,tick:w.tick});
function present(w:WorldState,id:string,loc:string,p?:Player){const n=w.npc[id];return !!n&&n.loc===loc&&!n.departed&&!isEscorted(w,id)&&!headingHome(w,id)&&dutyOf(w,id).busy<2&&(p?!hiddenAsleep(w,p,id):!isAsleep(w,id));}
function roster(w:WorldState,org?:string):CompetitionNpc[]{return pgxPackets().filter(p=>!org||p.institution.id===org).flatMap(packet=>competitionEntrants(packet).map(e=>({npcId:e.npc.key,stage:e.stage,unit:competitionEntrantUnit(e),available:present(w,e.npc.key,e.npc.home!)&&npcDefOf(w,e.npc.key)?.realm===e.npc.realm0})));}
function author(packet:ReturnType<typeof pgxPackets>[number],kind:PgxCompetitionConfig['kind']):BranchCompetitionAuthor{
  const org=packet.institution.id,d=packet.institution.departments,r=packet.institution.roles;
  return {hostInstitutionId:org,name:packet.name+(kind==='branch_meet'?'诸分宗会武':kind==='head_tournament'?'总宗大比':'跨宗论道'),originSectIds:[packet.originSectId],venueId:d.library!,returnAnchorId:packet.gateId,
    cohostInstitutionIds:pgxPackets().filter(p=>p.institution.id!==org).map(p=>p.institution.id),officials:{registration:{npcId:r.officer!,locationId:d.office!},referee:{npcId:r.librarian!,locationId:d.library!},medical:{npcId:r.pillVendor!,locationId:d.pills!},records:{npcId:r.librarian!,locationId:d.library!}},
    qualificationRoutes:(kind==='cross_forum'?pgxPackets():[packet]).map(p=>({id:p.institution.id+'_source',sourceInstitutionId:p.institution.id,allowIndependent:kind!=='branch_meet',representingSectIds:kind==='cross_forum'?pgxPackets().map(p=>p.originSectId):[packet.originSectId]}))};
}
function configs(w:WorldState):{config:PgxCompetitionConfig;policy:CompetitionRewardPolicy}[]{
  const result=[];
  for(const p of pgxPackets())for(const kind of ['branch_meet','head_tournament'] as const){try{result.push((kind==='branch_meet'?bindBranchCompetition:bindHeadCompetition)(author(p,kind),roster(w,p.institution.id)));}catch(e){if(!(e instanceof Error)||!e.message.startsWith('missing_opponents:'))throw e;}}
  const epoch=competitionEpochOf(pgxWorldId(),'pgx_cross_sect_forum'),no=epoch===undefined?0:Math.max(0,Math.floor((competitionHour(clock(w))-epoch)/336)),host=pgxPackets()[no%pgxPackets().length]?.institution.id;
  const p=pgxPackets().find(p=>p.institution.id===host)??pgxPackets()[no%pgxPackets().length];
  if(p)try{result.push(bindCrossCompetition(author(p,'cross_forum'),roster(w,p.institution.id)));}catch(e){if(!(e instanceof Error)||!e.message.startsWith('missing_opponents:'))throw e;}return result;
}
/** Only bootstrap/tick/action scheduling calls this; snapshots never open or advance seasons. */
export function maintainPgxCompetitions(tx:TransactionContext,w:WorldState):void{
  // A malformed legacy/engineering clock cannot start a new v3 season or break unrelated bootstrap.
  // Never normalize it into a different valid hour: no schedule/epoch is written in that state.
  if(!Number.isSafeInteger(w.hour)||w.hour<0||w.hour>=12||!Number.isSafeInteger(w.day)||w.day<0||!Number.isSafeInteger(w.tick)||w.tick<0)return;
  if(pgxCompetitionsEnabled())for(const id of [...pgxPackets().flatMap(p=>[p.institution.id+'_branch_meet',p.institution.id+'_head_tournament']),'pgx_cross_sect_forum'])ensureCompetitionEpoch(tx,pgxWorldId(),id,competitionEpoch(clock(w)));
  if(pgxCompetitionsEnabled())for(const {config,policy}of configs(w)){
    const epoch=ensureCompetitionEpoch(tx,pgxWorldId(),config.competitionId,competitionEpoch(clock(w))),h=competitionHour(clock(w));if(h<epoch)continue;
    const no=Math.floor((h-epoch)/336);if(findCompetitionSeason(pgxWorldId(),config.competitionId,no))continue;
    // Finish a previous season before inserting the next unique active row.
    const prior=listCompetitionSeasons(pgxWorldId()).filter(s=>s.competitionId===config.competitionId&&!s.awardsPrepared);
    if(prior.length)continue;
    const id='s_'+pgxReceiptId({id:'scheduler'} as Player,config.competitionId+'_'+no).slice(5,43),plan=createCompetitionSeason({config,rewardPolicy:policy,worldId:pgxWorldId(),seasonId:id,epochWorldHour:epoch,clock:clock(w),seed:randomInt(0x100000000),flags:flags()});if(!plan.ok)throw Error(plan.reason);saveCompetitionSeason(tx,plan);
  }
  for(let season of listCompetitionSeasons(pgxWorldId())){
    if(season.awardsPrepared)continue;const c=clock(w),phase=competitionPhaseAt(season.startWorldHour,c);
    if(!pgxCompetitionsEnabled()||['settled','archived'].includes(phase)){
      const matches=season.entries.flatMap(e=>e.schedule.filter(m=>m.started&&!m.result).map(m=>loadCompetitionMatch(season,e.ownerId,m.matchId)!));
      const maxima=new Map(matches.map(m=>{const p=loadPlayerById(m.ownerId);return [m.ownerId,{hp:p?.hpMax??m.restore.hp,mp:p?.mpMax??m.restore.mp}] as const;}));
      const closed=closeCompetition(season,c,matches,maxima,pgxCompetitionsEnabled()?'expired':'feature_off');if(!closed.ok)throw Error(closed.reason);
      saveCompetitionSeason(tx,closed);season=closed.season;
      for(const step of closed.value.recoveries){saveCompetitionMatch(tx,season,step.match,step.expectedRevision);const p=loadPlayerById(step.match.ownerId);if(p&&step.restore){p.hp=step.restore.hp;p.mp=step.restore.mp;savePlayer(p);}}
      const settled=settleCompetition(season,c,new Set());if(!settled.ok)throw Error(settled.reason);saveCompetitionSeason(tx,settled);continue;
    }
    if(!season.rosterLocked&&['locked','playing'].includes(phase)){
      const officials=new Set(Object.values(season.configSnapshot.officials).filter(o=>present(w,o.npcId,o.locationId)).map(o=>o.npcId));
      const locked=lockCompetition(season,c,new Map(roster(w).map(n=>[n.npcId,n])),officials,battleContent(),flags());if(locked.ok){saveCompetitionSeason(tx,locked);season=locked.season;}
    }
    if(season.phase!==phase){const advanced=advanceCompetitionSeason(season,c);if(!advanced.ok)throw Error(advanced.reason);saveCompetitionSeason(tx,advanced);}
  }
}
function facts(p:Player,org:string):PgxStoryFact[]{let cursor:string|null=null;const result:PgxStoryFact[]=[];do{const page=listStoryFacts(pgxWorldId(),p.id,org,cursor);result.push(...page.items);cursor=page.nextCursor;}while(cursor);return result.filter(f=>loadReceipt(pgxWorldId(),p.id,f.sourceReceiptId)?.effectRefs.some(e=>e.kind==='story_fact'&&e.id===f.id));}
function sources(p:Player,c:PgxCompetitionConfig){return c.qualificationRoutes.flatMap(route=>facts(p,route.sourceInstitutionId).filter(f=>c.kind==='branch_meet'?['referral_earned','branch_returned'].includes(f.kind):c.kind==='head_tournament'?['study_admitted','competition_result'].includes(f.kind):f.kind==='study_admitted').map(f=>({routeId:route.id,sourceReceiptId:f.sourceReceiptId,institutionId:route.sourceInstitutionId})));}
function actor(p:Player,w:WorldState,s:CompetitionSeason,projection?:{proofs:ReturnType<typeof sources>;otherActiveCompetition:boolean}):CompetitionActor{
  const access=pgxPermissionContext(p);if(!access)throw Error('unavailable');const proofs=projection?.proofs??sources(p,s.configSnapshot);
  access.sourceReceiptRefs=[...new Map([...access.sourceReceiptRefs,...proofs.map(src=>({id:src.sourceReceiptId,worldId:pgxWorldId(),ownerId:p.id,institutionId:src.institutionId,sealed:false}))].map(r=>[r.id,r])).values()];
  return {access,stage:playerStage(p),formalSectId:isSectMember(p)?selectedSectId(p):null,qualificationReceipts:proofs,known:proofs.length>0,locationId:p.loc,registrationAvailable:present(w,s.configSnapshot.officials.registration.npcId,s.configSnapshot.officials.registration.locationId,p),refereeAvailable:present(w,s.configSnapshot.officials.referee.npcId,s.configSnapshot.officials.referee.locationId,p),busy:!!p.flags.battle||!!p.flags.secretRealm?.run||!!p.flags.journey,otherActiveCompetition:projection?.otherActiveCompetition??!!activeCompetition(p)?.match};
}
function activeInSeasons(p:Player,seasons:readonly CompetitionSeason[]):{season:CompetitionSeason;match:CompetitionMatch}|null{
  for(const season of seasons)for(const pair of season.entries.find(e=>e.ownerId===p.id)?.schedule??[])if(pair.started&&!pair.result){const match=loadCompetitionMatch(season,p.id,pair.matchId);if(!match||match.finished)throw Error('competition_match_missing');return {season,match};}return null;
}
export function activeCompetition(p:Player):{season:CompetitionSeason;match:CompetitionMatch}|null{return activeInSeasons(p,competitionSeasonsForView(pgxWorldId(),p.id));}
export function executeCompetitionAccess(tx:TransactionContext,s:GameState,q:CompetitionAccessRequest,a:Action,emit:(text:string)=>readonly number[]){
  if(!pgxCompetitionsEnabled())throw Error('feature_off');const p=s.player,access=pgxPermissionContext(p),org=access&&resolveInstitution(access.registry,q.institutionId),now=s.now??Date.now();
  if(!access||!org)throw Error('unavailable');if((loadIdentity(pgxWorldId(),p.id,org.id)?.revision??0)!==q.expectedRevision)throw Error('stale');
  const season=listCompetitionSeasons(pgxWorldId()).find(x=>x.competitionId===q.competitionId&&x.configSnapshot.hostInstitutionId===org.id&&!x.awardsPrepared);
  if(!season||season.phase!=='registration')throw Error('registration_closed');const c=season.configSnapshot,proof=sources(p,c).find(x=>x.sourceReceiptId===q.sourceReceiptId);
  if(!proof||c.kind==='branch_meet'&&(!isSectMember(p)||!c.qualificationRoutes.some(r=>r.representingSectIds.includes(selectedSectId(p)))))throw Error('qualification_required');
  if(p.flags.battle||p.flags.journey||p.flags.secretRealm?.run||activeCompetition(p))throw Error('busy');
  if(p.loc!==c.officials.registration.locationId||!present(s.world,c.officials.registration.npcId,p.loc,p))throw Error('not_present');
  const program=org.programs.find(program=>program.scopes.some(scope=>scope.capability==='compete'&&scope.resourceId===q.competitionId));if(!program||!meetsStageRequirement(p,program.requirement)||!c.divisions.includes(divisionForStage(playerStage(p))!))throw Error('stage_denied');
  const grant:PgxGrant={version:1,id:'g_'+pgxReceiptId(p,q.requestId),worldId:pgxWorldId(),ownerId:p.id,institutionId:org.id,programId:program.id,kind:program.kind,status:'active',revision:1,sourceReceiptId:pgxReceiptId(p,q.requestId),issuedAtUtc:now,endedAtUtc:null,primaryStudy:false,scopes:program.scopes};
  if(resolvePgxAccess(access,org.id,'compete',q.competitionId).allowed)throw Error('already_admitted');
  return commitExtensionReceipt(tx,p,org.id,a,now,emit('参赛资格已按本人实际履历核验；报名仍须在本届窗口内办理。'),[],{grants:[{grant,expectedRevision:null}]});
}
export function executeCompetition(tx:TransactionContext,s:GameState,q:PgxCompetitionRequest,a:Action,emit:(text:string)=>readonly number[]):PgxReceipt{
  const season=loadCompetitionSeason({worldId:pgxWorldId(),competitionId:q.competitionId,seasonId:q.seasonId});if(!season)throw Error('unavailable');const p=s.player,c=clock(s.world),who=actor(p,s.world,season),now=s.now??Date.now(),id=pgxReceiptId(p,q.requestId);
  if(q.op==='claim')return commitCompetitionClaim(tx,{scope:season,actor:who,request:q,clock:c,nowUtc:now,receiptId:id,participants:(token,effects,receipt)=>applyAwards(token,p,season,a,now,emit,effects,receipt)}).receipt;
  let plan,match:CompetitionMatch|undefined,expected:number|null=null,proof:import('../../domain/sect-competition/types.ts').CompetitionMatchProof|undefined,consumed:Record<string,number>={},restore:{hp:number;mp:number}|undefined;
  if(q.op==='register')plan=registerCompetition(season,c,who,q,flags());
  else if(q.op==='withdraw')plan=withdrawCompetition(season,c,who,q);
  else if(q.op==='start_pair'){
    if(activeCompetition(p))throw Error('match_busy');const npc=roster(s.world).find(n=>n.npcId===q.npcId);if(!npc)throw Error('opponent_unavailable');
    plan=startCompetitionPair(season,c,who,q,playerUnit(p,.5),npc,battleContent(),flags());if(plan.ok&&plan.value.kind==='started')match=plan.value.match;
  }else{
    const old=loadCompetitionMatch(season,p.id,q.matchId);if(!old)throw Error('unknown_match');
    plan=q.op==='battle_cmd'?playCompetitionPair(season,c,who,old,q,battleContent(),flags(),{hp:p.hpMax,mp:p.mpMax}):recoverCompetitionPair(season,c,who,old,q,flags(),{hp:p.hpMax,mp:p.mpMax});
    if(plan.ok){match=plan.value.match;expected=plan.value.expectedRevision;proof=plan.value.proof;consumed=plan.value.consumed;restore=plan.value.restore;}
  }
  if(!plan.ok)throw Error(plan.reason);
  const committed=commitCompetitionMutation(tx,{ownerId:p.id,request:q,receiptId:id,nowUtc:now,plan,...(match?{match:{value:match,expectedRevision:expected}}:{}),...(proof?{proof}:{}),participants:()=>{for(const [item,n]of Object.entries(consumed))if(!removeItem(p,item,n))throw Error('item_missing');if(restore){p.hp=restore.hp;p.mp=restore.mp;}}});
  emit(q.op==='register'?'本届报名已登记，正式宗籍和本届境界档保持。':q.op==='withdraw'?'本届已退赛，已打成绩与消耗保留。':match?.finished?'本组实际赛果已保存，原气血法力已恢复。':'赛事进度已保存。');return committed.receipt;
}
function applyAwards(tx:TransactionContext,p:Player,s:CompetitionSeason,a:Action,now:number,emit:(text:string)=>readonly number[],effects:readonly CompetitionEffect[],receipt:PgxReceipt):PgxReceipt{
  const org=s.configSnapshot.hostInstitutionId,identity=loadIdentity(pgxWorldId(),p.id,org),account=loadAccount(pgxWorldId(),p.id,org),access=pgxPermissionContext(p)!,entries:PgxAccountEntry[]=[],grants:{grant:PgxGrant;expectedRevision:null}[]=[];
  let amount=0;
  for(const effect of effects){
    if('ownerId'in effect&&effect.ownerId!==p.id)throw Error('effect_owner');
    if(effect.kind==='currency')p.stones+=effect.amount;else if(effect.kind==='cultivation')p.cult+=effect.amount;else if(effect.kind==='item')addItem(p,effect.itemKey,effect.count);
    else if(effect.kind==='institution_contribution'){if(effect.institutionId!==org)throw Error('effect_institution');amount+=effect.amount;}
    else if(effect.kind==='sect_honor'){const old=loadExtension<{total:number}>(pgxWorldId(),p.id,'sect_honor',effect.sectId);saveExtension(tx,{worldId:pgxWorldId(),ownerId:p.id,kind:'sect_honor',id:effect.sectId},old?.revision??null,{total:(old?.value.total??0)+effect.amount});}
    else if(effect.kind==='qualification'){
      const q=effect.qualification,program=resolveInstitution(access.registry,q.institutionId)?.programs.find(pr=>pr.id===q.programId);if(!program||program.kind!=='guest')throw Error('qualification_program_missing');
      if(resolvePgxAccess(access,q.institutionId,q.scopes[0]!.capability,q.scopes[0]!.resourceId).allowed)continue;
      grants.push({expectedRevision:null,grant:{version:1,id:'g_'+receipt.id,worldId:pgxWorldId(),ownerId:p.id,institutionId:q.institutionId,programId:q.programId,kind:program.kind,status:'active',revision:1,sourceReceiptId:receipt.id,issuedAtUtc:now,endedAtUtc:null,primaryStudy:false,scopes:q.scopes}});
    }
  }
  if(amount)entries.push({version:1,id:'a_'+receipt.id,worldId:pgxWorldId(),ownerId:p.id,institutionId:org,operation:'grant',source:'competition',sourceReceiptId:receipt.id,businessKey:receipt.businessKey,amount,beforeAvailable:account?.available??0,afterAvailable:(account?.available??0)+amount,beforeTotal:account?.total??0,afterTotal:(account?.total??0)+amount});
  const row=competitionStandings(s).find(r=>r.ownerId===p.id),fact=extensionFact(p,org,'competition_result',s.seasonId,a.pgx!.requestId,now,{competitionId:s.competitionId,representingSectId:s.entries.find(e=>e.ownerId===p.id)?.representative.kind==='sect'?(s.entries.find(e=>e.ownerId===p.id)!.representative as {sectId:string}).sectId:null,result:row?.wins===3?'winner':row?.wins?'advanced':'participant'});
  // Each independent entitlement has a distinct receipt/fact. It does not rewrite an earlier claim.
  const committed={...receipt,worldEventIds:emit('本届该项权益已领取，个人所得、主办贡献与原宗荣誉分别登记。'),effectRefs:[{kind:'story_fact' as const,id:fact.id},...entries.map(e=>({kind:'account' as const,id:e.id})),...grants.map(g=>({kind:'grant' as const,id:g.grant.id}))]};
  return commitPgxPlan(tx,[{institutionId:org,identity:identity?.revision??null,...(amount?{account:account?.revision??null}:{})}],{version:1,worldId:pgxWorldId(),ownerId:p.id,requestId:a.pgx!.requestId,digest:pgxRequestDigest(a),aggregateInstitutionId:null},committed,{grants,entries,storyRuns:[],facts:[fact]}).receipt;
}
export function competitionSections(p:Player,w:WorldState):PgxSectionView[]{
  const sections:PgxSectionView[]=[],division=divisionForStage(playerStage(p));if(!division)return sections;
  const seasons=competitionSeasonsForView(pgxWorldId(),p.id),otherActiveCompetition=!!activeInSeasons(p,seasons);seasons.sort((a,b)=>b.seasonNo-a.seasonNo);const seen=new Set<string>();
  for(const s of seasons){const entry=s.entries.find(e=>e.ownerId===p.id),c=s.configSnapshot;
    if(seen.has(c.competitionId)&&!entry?.schedule.some(m=>m.started&&!m.result)&&!s.awardEntitlements.some(a=>a.ownerId===p.id&&!a.claimed))continue;seen.add(c.competitionId);
    const ownSources=sources(p,c);if(!ownSources.length&&!entry||!c.divisions.includes(division)&&!entry)continue;
    const actions:PgxActionView[]=[],base={version:1 as const,kind:'competition' as const,competitionId:s.competitionId,seasonId:s.seasonId};
    const add=(key:string,label:string,body:ExtensionTemplate,confirmation:PgxActionView['confirmation']='none')=>actions.push({key,label,enabled:true,reason:null,bodyTemplate:{type:'pgx',pgx:body},confirmation,costLines:confirmation==='cost'?['对战实际消耗自备药品；每组结束恢复入场前气血法力。']:[],consequenceLines:confirmation==='leave'?['未完成的交战按弃权处理，已付消耗不退。']:[]});
    const active=entry?.schedule.find(pair=>pair.started&&!pair.result),match=active?loadCompetitionMatch(s,p.id,active.matchId):undefined;
    if(match){
      if(pgxCompetitionsEnabled()&&match.contentSnapshot){for(const option of pgxBattleOptions(match.battle,competitionBattleContent(match,battleContent()))){add(option.command.t==='attack'?'攻击':option.key,option.command.t==='flee'?'结束本组对战':option.label,{...base,op:'battle_cmd',expectedRevision:match.revision,matchId:match.matchId,battleId:competitionBattleId(match),bout:match.bout,round:match.battle.round,command:option.command},option.command.t==='flee'?'leave':'none');const added=actions.at(-1)!;added.enabled=option.enabled;added.reason=option.reason;}}
      else add('recover','结束本组对战',{...base,op:'recover_exit',expectedRevision:match.revision,matchId:match.matchId},'leave');
    }else if(entry){
      if(pgxCompetitionsEnabled()&&s.phase==='playing'&&entry.status==='registered'&&p.loc===c.venueId)for(const pair of entry.schedule.filter(pair=>!pair.started&&!pair.result))add(pair.matchId,'对阵 '+s.rosterSnapshot.find(n=>n.npcId===pair.npcId)?.unit.name,{...base,op:'start_pair',expectedRevision:entry.revision,npcId:pair.npcId},'cost');
      if(!s.awardsPrepared&&entry.status==='registered')add('withdraw','退出本届',{...base,op:'withdraw',expectedRevision:entry.revision},'leave');
      for(const kind of AWARD_KINDS)if(s.awardEntitlements.some(a=>a.ownerId===p.id&&a.awardKind===kind&&!a.claimed))add('claim_'+kind,'领取'+({participation:'参与奖励',performance:'实战奖励',first_clear:'首次完整参赛奖励',honor:'原宗荣誉',qualification:'研习资格'}[kind]),{...base,op:'claim',awardKind:kind,expectedRevision:entry.revision});
    }else if(pgxCompetitionsEnabled()&&s.phase==='registration'&&p.loc===c.officials.registration.locationId&&present(w,c.officials.registration.npcId,c.officials.registration.locationId,p)){
      const who=actor(p,w,s,{proofs:ownSources,otherActiveCompetition});
      if(resolvePgxAccess(who.access,c.hostInstitutionId,'compete',c.competitionId).allowed)add('register','报名本届',{...base,op:'register',divisionId:division,expectedRevision:s.revision});
      else if(ownSources.length)add('admit','核验本人参赛资格',{version:1,kind:'competition_access',op:'admit',institutionId:c.hostInstitutionId,competitionId:c.competitionId,sourceReceiptId:ownSources[0]!.sourceReceiptId,expectedRevision:loadIdentity(pgxWorldId(),p.id,c.hostInstitutionId)?.revision??0});
    }
    sections.push({key:s.seasonId,kind:'competition',title:(pgxPackets().find(p=>p.institution.id===c.hostInstitutionId)?.name??'本宗')+(c.kind==='branch_meet'?'诸分宗会武':c.kind==='head_tournament'?'总宗大比':'跨宗论道'),summary:'第 '+(s.seasonNo+1)+' 届 · '+competitionDivisionName(division),state:match?'in_progress':s.awardsPrepared?'completed':entry?'in_progress':'known',stateText:({announced:'预告',registration:'报名中',locked:'锁定对阵',playing:'对战期',settled:'已结算',archived:'已归档'})[s.phase],detailLines:[entry?'参赛身份与本届档位已锁定。':'到主办事务处核验本人履历并报名。','对战地点：'+(pgxPackets().find(p=>p.institution.id===c.hostInstitutionId)?.locations[c.venueId]?.name??'传承阁'),...(match?[`第 ${match.bout} 局，第 ${match.battle.round} 回合；气血 ${match.battle.player.hp}/${match.battle.player.hpMax}；对手 ${match.battle.enemy.hp}/${match.battle.enemy.hpMax}`]:[])],actions,clock:{basis:'world',label:'世界时辰',remainingText:'结算时辰 '+(s.startWorldHour+252),frozen:false},sourceReceiptId:entry?.sourceReceiptId??null});
  }return sections;
}
