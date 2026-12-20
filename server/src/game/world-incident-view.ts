import type {Player,WorldState} from '../domain/types.ts';
import type {WorldIncidentUiView,WorldIncidentCard,WorldIncidentControl} from '../shared/world-incident-view.ts';
import {loadIncidentBook,loadIncidentLedger} from '../db/repositories/world-incident-repo.ts';
import {incidentSourcesFor} from '../db/repositories/world-incident-view-repo.ts';
import {sessionForMember} from '../db/repositories/party-session-repo.ts';
import {worldIncidentEnabled} from './world-incident-runtime.ts';
import {incidentTemplateOf} from '../domain/data/world-incidents.ts';
import {regionalAccepts} from '../domain/situation-rules.ts';
import {regionalCanContribute,regionalCanRead} from '../domain/world-incident/participants.ts';
import {INCIDENT_PHASE_NAMES,INCIDENT_PUBLIC_HELP} from '../domain/data/world-incident-lines.ts';
import {SUBMISSION_RULES,CONTRIBUTION_MESSAGES,INCIDENT_REGION_LOCATIONS} from '../domain/actions/world-incident.ts';
import {incidentDutyView,incidentDutyRefusal} from '../domain/world-incident/visibility.ts';
import {tallyPhase} from '../domain/world-incident/rules.ts';
import {aftermathText} from '../domain/world-incident/consequences.ts';
import { INCIDENT_CONTRIBUTION_NOTES } from '../domain/world-incident/consequences.ts';
import { RED_EDGE_INCIDENT_CONTRIBUTION_ENABLED } from '../shared/config.ts';
import type {ContributionKind} from '../domain/world-incident/contracts.ts';
import {itemCount} from '../domain/store.ts';
import {canChangeStones} from '../domain/stone-wallet.ts';
import {isSectMember,sectClosedRefusal} from '../domain/sect-membership.ts';
import {selectedSectId} from '../domain/sect-account.ts';
import {SECTS,sectConfig} from '../domain/data/sects.ts';
import {LOCATIONS} from '../domain/world-data.ts';
const labels:Record<ContributionKind,string>={investigate:'提交探索线索',confirm:'核实泽边线索',clear:'登记清障试炼',donate:'捐助设防',repair:'修备防具',quota:'交付宗门配额',combat:'登记援泽试炼',relief:'救治伤员'};
const resultNames={success:'妖潮已被击退',partial:'泽岸勉强守住',failure:'妖潮冲破泽岸'};

/** Called after the original raw view has lazily advanced the current incident. No writes here. */
export function worldIncidentUiView(p:Player,w:WorldState,now:number,unavailable=false):WorldIncidentUiView|undefined{
 const enabled=worldIncidentEnabled(),empty:WorldIncidentUiView={title:'天下告示 · 援泽',notice:enabled?INCIDENT_PUBLIC_HELP:'新的援助登记暂未开放；已有记录和待领功勋仍可查看。',unavailable:false,cards:[]};
 if(unavailable)return {...empty,unavailable:true,notice:'妖潮告示暂时无法核对，请稍后刷新；已有记录保留。'};
 try{
  const ids=loadIncidentBook().ids;if(!enabled&&!ids.length)return;
  let hasOtherTemplates=false, hasVisibleRecord=false, hasNonPrivateRecord=false;
  const locked=!!sessionForMember(p.id),c=isSectMember(p)?sectConfig(selectedSectId(p)):undefined;
  for(const id of ids){
   const l=loadIncidentLedger(id);if(!l)throw Error('incident_missing');
   const i=l.record.incident,t=incidentTemplateOf(i.templateId);
   if(!t?.regional)hasOtherTemplates=true;
   if(!t?.regional?.participants)hasNonPrivateRecord=true;
   if(l.pgxPolicy||!t)continue;
   const reward=l.settlement&&Object.hasOwn(l.settlement.rewards,p.id)?l.settlement.rewards[p.id]:undefined,claimed=!!l.settlement&&Object.hasOwn(l.settlement.claims,p.id),pending=!!reward&&!claimed;
   const policy=t.regional,regional=!!policy;   // 地区型事件：文字与限制都读模板配置
   const canRead=!policy||regionalCanRead(policy,p);
   if(!canRead&&!reward)continue;
   if(policy?.participants&&!canRead&&reward){
    const personal:WorldIncidentCard={id,title:'我的事件功勋',phase:'功勋',status:'settled',revision:i.revision,
     notice:'查看本人的功勋收据。',own:[],controls:[],duties:[],
     reward:{text:'我的功勋 '+reward.merit+' · '+reward.stones+'下品灵石 · '+(claimed?'已领取':'待领取'),pending}};
    if(pending)personal.reward!.control={key:id+':claim',label:'领取我的功勋',enabled:!locked,reason:locked?'请先结束或退出同行试炼。':undefined,
     action:{type:'world_incident_claim'},request:{owner:p.id,incidentId:id,revision:i.revision}};
    empty.cards.push(personal);
    continue;
   }
   hasVisibleRecord=true;
   if(ids.indexOf(id)<ids.length-8&&!pending)continue;
   const labelFor=(kind:ContributionKind)=>policy?.ui.labels[kind]??labels[kind];
   const phaseName=(phase:typeof i.phase)=>policy?.ui.phaseNames[phase]??INCIDENT_PHASE_NAMES[phase];
   if(policy){empty.title=policy.ui.panelTitle;if(enabled)empty.notice=policy.ui.panelNotice;}
   const duty=incidentDutyView(p,w,t.id,i.phase,enabled),card:WorldIncidentCard={id,title:t.title,phase:phaseName(i.phase),status:i.status,revision:i.revision,deadlineUtc:i.phaseDeadlineUtc,
    notice:i.status==='settled'?(regional?t.lines.outcome[i.outcome!].public:resultNames[i.outcome!]):regional?t.lines.enter[i.phase as Exclude<typeof i.phase,'settlement'>].public:i.phase==='rumor'?'异兆正在传开，尚未开始登记。':'按当前阶段登记；窗口到期后以服务端结算为准。',
    own:l.contributions.filter(x=>x.actorKind==='player'&&x.actorId===p.id).map(x=>phaseName(x.phase)+' · '+labelFor(x.kind)+' '+x.amount+'份'),controls:[],
    duties:duty.sects.map(s=>({sect:s.name,mine:s.member,lines:s.duties.map(d=>d.label+' · '+(LOCATIONS[d.loc]?.name??'本宗职责处')+'：'+d.instruction)}))};
   if(i.status==='settled'){
    if(!regional&&id===ids.at(-1))card.aftermath=aftermathText(w);
    if(policy?.participants&&l.settlement){
     const witness=policy.participants.witness, result=l.settlement.witness;
     const change=c&&Object.hasOwn(l.settlement.sectChanges??{},c.id)?l.settlement.sectChanges?.[c.id]:undefined;
     const lines=[witness&&result&&(result.status==='witnessed'?witness.signedText:witness.pendingText),
      change&&'本宗灵气 '+change.before+' → '+change.after+'。'].filter(Boolean);
     if(lines.length)card.aftermath=lines.join(' ');
    }
    card.reward={text:reward?'我的功勋 '+reward.merit+' · '+reward.stones+'下品灵石 · '+(claimed?'已领取':'待领取'):l.settlement?'此役没有待领取功勋。':'这是此前的结算记录，保留原功劳，不补发新奖励。',pending};
    if(reward?.sectContribution!==undefined){
     const claim=l.settlement!.claims[p.id];
     if(claim?.contributionStatus)card.reward.text+=' · 本宗贡献+'+(claim.sectContribution??0)+' · '+INCIDENT_CONTRIBUTION_NOTES[claim.contributionStatus];
     else if(!claimed)card.reward.text+=!RED_EDGE_INCIDENT_CONTRIBUTION_ENABLED?' · 贡献奖励暂未开放，本次仅领灵石':!reward.sectId?' · 结算时无本宗资格，仅领灵石':!c||c.id!==reward.sectId?' · 宗门已变化，仅领灵石':sectClosedRefusal(c)?' · 本宗办理未开放，仅领灵石':' · 本宗贡献+'+reward.sectContribution+'（10功勋兑1，每事件最多10）';
    }
    if(pending)card.reward.control={key:id+':claim',label:'领取我的功勋',enabled:!locked,reason:locked?'请先结束或退出同行试炼。':undefined,action:{type:'world_incident_claim'},request:{owner:p.id,incidentId:id,revision:i.revision}};
    for(const sect of Object.values(SECTS).filter(s=>s.worldIncident?.templateId===t.id)){
     const npc=sect.roles.officer;if(w.npc[npc]?.loc!==p.loc||w.npc[npc]?.departed)continue;
     card.controls.push({key:id+':revisit:'+sect.id,label:'询问援泽余波',enabled:!locked,reason:locked?'请先结束或退出同行试炼。':undefined,action:{type:'talk',id:npc,text:'上回妖潮的余波如何了？'}});
    }
   }else if(i.phase!=='rumor'&&i.phase!=='settlement'){
    const phase=i.phase,window=l.record.windows[phase]!,rule=t.phases[phase],tally=tallyPhase(t,id,phase,window.openedAt,i.phaseDeadlineUtc!,l.contributions),sources=incidentSourcesFor(p.id,l,now);
    card.progress={points:tally.points,target:rule.target};
    const make=(kind:ContributionKind,dutyPath:boolean)=>{
     for(const r of SUBMISSION_RULES[kind]??[]){
      const weight=rule.weights[kind];if(weight===undefined)continue;
      const paid=r.via==='stones'?r.per+'下品灵石':r.via==='items'?r.item+'×'+r.per:r.via==='event'?'本人本阶段的探索收获回执':'本人本阶段实际参与的团队通关';
      const reason=!enabled?'新的援助登记暂未开放。':locked?'请先结束或退出同行试炼。':policy?.participants&&!regionalCanContribute(policy,p)?(sectClosedRefusal(c)||policy.wrongRegionText):now>=i.phaseDeadlineUtc!?'阶段已到期，请刷新最新告示。':now<window.openedAt?'本阶段尚未开始。':(tally.byActor['player:'+p.id]??0)+weight>rule.actorCap?'本阶段个人贡献已达上限。'
       :r.requiresSect&&!c?'此项须由本宗弟子办理。':r.requiresSect&&sectClosedRefusal(c)?'本宗暂未开放新的办理。':dutyPath?CONTRIBUTION_MESSAGES[incidentDutyRefusal(p,w,t.id,phase,{kind,duty:true})]??'':'';
      const missing=r.via==='event'&&!sources.event?(policy?policy.ui.missingEventHint:'尚无可登记的本人探索收获，请在黑水泽野外细搜取得收获。'):r.via==='party'&&!sources.party?'须在本阶段进入药谷同行试炼，实际出手并通关后登记。':r.via==='stones'&&!canChangeStones(p,{low:-r.per})?'下品灵石不足。':r.via==='items'&&itemCount(p,r.item!)<r.per?'材料不足，请备好'+paid+'。':'';
      card.controls.push({key:id+':'+(dutyPath?'duty:':'public:')+kind+':'+r.via+':'+(r.item??''),label:(dutyPath||policy?.participants?'本宗 · ':'公共 · ')+labelFor(kind),hint:paid+' · 记'+weight+'分',enabled:!(reason||missing),...(reason||missing?{reason:reason||missing}:{}),
       ...(r.via==='stones'||r.via==='items'?{confirm:'将交付'+paid+'，登记'+weight+'分贡献；提交后不退还。'}:{}),action:{type:'world_incident_contribute'},
       request:{owner:p.id,incidentId:id,revision:i.revision,kind,via:r.via,amount:1,...(r.item?{item:r.item}:{}),...(dutyPath?{duty:true}:{}),...(r.via==='event'&&sources.event?{receiptEventId:sources.event}:{}),...(r.via==='party'&&sources.party?{instanceId:sources.party}:{})}});
     }
    };
    for(const kind of Object.keys(rule.weights) as ContributionKind[])if(policy?regionalAccepts(policy,kind):!['confirm','clear','quota'].includes(kind))make(kind,false);
    for(const d of duty.own)make(d.kind as ContributionKind,true);
    if(phase==='investigation'&&(INCIDENT_REGION_LOCATIONS[i.scope.id??'']??[]).includes(p.loc))card.controls.push({key:id+':search',label:policy?policy.ui.searchLabel:'细搜泽边线索',enabled:!locked,reason:locked?'请先结束或退出同行试炼。':undefined,hint:'取得实际收获后，再登记本人回执。',action:{type:'search'}});
    if(!regional&&(phase==='confrontation'||duty.own.some(d=>d.kind==='clear')))card.trial='援泽复用药谷同行试炼：在药谷入口集合，每位真人确认准备后进入，实际出手并通关。原队伍面板负责准备、回合与试炼奖励；回到这里登记援泽功劳。';
   }
   empty.cards.push(card);
  }
  if(!enabled&&!empty.cards.length&&!hasOtherTemplates)return;
  if(!hasVisibleRecord&&!hasNonPrivateRecord)empty.notice='眼下没有新的妖潮告示。';return empty;
 }catch{return {...empty,unavailable:true,cards:[],notice:'妖潮告示暂时无法核对，请稍后刷新；已有记录保留。'};}
}
