/** 组队界面视图投影：把队伍、成员与在线状态裁剪为前端可读结构，并统一错误文案。 */
import type {Player,WorldState,GameState} from '../domain/types.ts';
import type {PartyControl,PartyUiView} from '../shared/party-view.ts';
import {partyEnabled} from './party-runtime.ts';
import {loadParty,partyViewFor,partyOccupancies,partyOfMember} from '../db/repositories/party-repo.ts';
import {loadPlayerById,listPlayersAt,isPlayerOnline} from '../db/repositories/player-repo.ts';
import {latestPartySession} from '../db/repositories/party-session-repo.ts';
import {partyDungeonView,partyRewardViews,partyRewardReceipt} from '../db/repositories/party-dungeon-repo.ts';
import {PARTY_COMPANIONS,partyNpcRoleFor} from '../domain/data/party-npcs.ts';
import {npcDefOf} from '../domain/npc-registry.ts';
import {partyDungeon,PARTY_DUNGEONS} from '../domain/data/party-dungeons.ts';
import {partyTrialFacts,partyEntryLoc} from '../domain/party/entry.ts';
import {bondOf} from '../domain/party/bond-band.ts';
import {npcInvitationFactsOf} from '../domain/party/invitation-relation.ts';
import {memberKey,npcPartyRefusal} from '../domain/party/contracts.ts';
import {refusalText,type PartyRefusal} from '../domain/party/rules.ts';
import {sessionOpen} from '../domain/party/session.ts';
import {displayNameOf} from '../domain/acquaintance.ts';
import {commandOptions,teamStanding,teamCommandBlock} from '../domain/battle/engine.ts';
import {battleContent} from '../domain/battle/content.ts';
import {LOCATIONS,BEASTS} from '../domain/world-data.ts';
const ROLE:Record<string,string>={vanguard:'前锋',scout:'侦查',support:'补给',formation:'阵法'};
const SIZE_LABEL:Record<number,string>={2:'标准',3:'对手更耐打',4:'对手最耐打'};
const commandReasons:Record<string,string>={mp:'灵力不足。',cooldown:'招式仍在调息。',no_item:'补给不足。',actor:'你当前不能行动。'};

export function partyErrorText(error:string):string {
  const text=refusalText(error as PartyRefusal);if(text)return text;
  const names:Record<string,string>={team_clock_recovering:'试炼正在等候计时恢复，进度与消耗已保留，请稍后重试。',party_unavailable:'队伍入口暂不可用。',party_instance_not_found:'这场试炼已经变化，请刷新后再试。',party_commit_failed:'本次操作未能落定，资源未扣除；请稍后重试。',party_waiting_ready:'还有队友尚未确认准备。',party_player_offline:'有队友离线，请等他回来。',party_actor_busy:'有队友气血不足或正在忙别的事。',party_paused:'队长离线，试炼暂停。',party_not_fighting:'当前不在交手阶段。',party_stage_not_ready:'当前还不能推进下一阶段。',already_submitted:'你已提交本回合行动，正在等队友。',stale_round:'回合已经推进，请按眼前战况重新选择。',round_deadline:'本回合已到时，请查看最新战况。',reward_ineligible:'尚未通关，或你没有本次领奖资格。',reward_overflow:'背包或灵石数量异常，本次没有发放奖励。',request_conflict:'这次请求与已处理的行动不一致，请刷新后重试。',in_party_instance:'请先结束或退出队伍试炼。'};
  if(names[error])return names[error]!;
  if(error.startsWith('command_'))return '这项行动当前不可用，请查看灵力、补给和目标。';
  return /[\u4e00-\u9fff]/.test(error)?error:'队伍情形已变化，请刷新后重试。';
}
export function partyUiView(p:Player,w:WorldState,now:number):PartyUiView|undefined {
  const publicView=partyViewFor(p.id,now),book=publicView?.party?loadParty(publicView.party.id):undefined,s=latestPartySession(p.id),enabled=partyEnabled();
  if(!enabled&&!book&&!publicView?.invites.length&&!s)return undefined;
  const party=book?.party,locked=!!party?.instanceId,leader=party?.leaderPlayerId===p.id;
  const name=(id:string)=>id.startsWith('npc:')?displayNameOf(w,p,id.slice(4)):loadPlayerById(id.replace(/^player:/,''))?.name??'队友';
  const control=(key:string,label:string,type:string,payload:Record<string,unknown>={},reason='',confirm?:string):PartyControl=>({key,label,type,payload:{owner:p.id,expectedRevision:party?.revision??0,...(party?{partyId:party.id}:{}),...payload},enabled:!reason,...(reason?{reason}:{}),...(confirm?{confirm}:{})});
  const v:PartyUiView={title:'同行小队',notice:'2–4 人同行，至少一名真人。每人亲自选择行动；同门按职能出手。',active:locked,members:[],invitations:[],candidates:[],controls:[],rewards:[]};
  const d=partyDungeonView(p.id,w),ready=new Map(d.readiness.map(r=>[r.playerId,r.ready]));
  if(party){
    v.members=party.members.map(m=>{const bond=m.kind==='npc'?bondOf(w,m.id,p.id):undefined;return {id:memberKey(m),name:name(memberKey(m)),role:m.kind==='npc'?(ROLE[m.role!]??'同门'):m.id===party.leaderPlayerId?'队长':'队员',status:m.kind==='npc'?'随队':!isPlayerOnline(m.id)?'离线':locked?'在线':ready.get(m.id)?'已准备':'未准备',...(bond?{bond}:{})};});
    if(!locked){v.controls.push(control('leave','离开队伍','party_leave',{},'','离队后需要重新接受邀请才能加入。'));if(leader)v.controls.push(control('disband','解散队伍','party_disband',{},'','解散后释放随队同门，所有队员离队。'));
      for(const m of party.members.filter(m=>m.kind==='npc'))if(leader)v.controls.push(control('dismiss-'+m.id,'请 '+name(memberKey(m))+' 离队','party_dismiss',{npcId:m.id}));
    }
  }else v.controls.push(control('create','创建队伍','party_create',{},enabled?'':'队伍玩法暂未开放。'));
  for(const i of publicView?.invites??[]){
    const own=i.targetKind==='player'&&i.targetId===p.id,payload={partyId:i.partyId,inviteId:i.inviteId,expectedRevision:i.revision};
    v.invitations.push({id:i.inviteId,text:own?name('player:'+i.issuerPlayerId)+' 邀你同行':'等待 '+name(i.targetKind+':'+i.targetId)+' 答复',controls:own?[control('accept-'+i.inviteId,'接受邀请','party_accept',payload,enabled?'':'队伍玩法暂未开放。'),control('decline-'+i.inviteId,'谢绝邀请','party_decline',payload)]:[control('revoke-'+i.inviteId,'收回邀请','party_revoke',payload)]});
  }
  if(party&&leader&&!locked&&enabled){
    const full=party.members.length>=4,occupancy=partyOccupancies();
    for(const peer of listPlayersAt(p.loc,p.id)){
      if(party.members.some(m=>m.kind==='player'&&m.id===peer.id))continue;
      const why=full?'队伍已满。':partyOfMember('player',peer.id)?'对方已在队伍中。':book!.invites.some(i=>i.targetId===peer.id&&i.consent==='pending'&&i.expiresAt>now)?'已发出邀请。':'';
      v.candidates.push({id:'player:'+peer.id,name:peer.name,control:control('invite-player-'+peer.id,'邀请 '+peer.name,'party_invite',{targetKind:'player',targetId:peer.id},why)});
    }
    const seenNpcIds = new Set<string>();
    const candidateNpcIds: string[] = [...Object.keys(PARTY_COMPANIONS)];
    for (const dynId of Object.keys(w.npcDefs ?? {})) {
      if (dynId.startsWith('enc_') && !candidateNpcIds.includes(dynId)) candidateNpcIds.push(dynId);
    }
    for (const id of candidateNpcIds) {
      if (seenNpcIds.has(id)) continue;
      seenNpcIds.add(id);
      const st = w.npc[id];
      if (!st || st.departed || st.loc !== p.loc || party.members.some(m => m.kind === 'npc' && m.id === id)) continue;
      const role = partyNpcRoleFor(id, npcDefOf(w, id));
      if (!role) continue;
      const r = npcPartyRefusal(npcInvitationFactsOf(w, id, { inviterId: p.id, inviterLoc: p.loc, occupancy, partyId: party.id }));
      const why = full ? '队伍已满。' : r ? partyErrorText('npc_' + r) : '';
      const bond = bondOf(w, id, p.id);
      v.candidates.push({
        id: 'npc:' + id,
        name: name('npc:' + id),
        control: control('invite-npc-' + id, '邀请 ' + name('npc:' + id), 'party_invite', { targetKind: 'npc', targetId: id }, why),
        role: ROLE[role] ?? '同行',
        ...(bond ? { bond } : {})
      });
    }
  }
  if(party&&!locked){
    const t=d.templates.find(x=>x.id===d.selected)??d.templates[0]!,isReady=!!ready.get(p.id),entryName=t.entry?LOCATIONS[t.entry]?.name:'';
    /* UX-B7b: the refusal is shown once (the ready/enter reason and the checks), no longer repeated in the notice. */
    v.preparation={title:t.name,notice:`在${entryName??'秘境入口'}集合。${t.costNote}`,controls:[control('ready',isReady?'取消准备':'确认准备','party_ready',{templateId:t.id,ready:!isReady},!enabled?'队伍玩法暂未开放。':!isReady?t.refusal:'')]};
    if(leader)v.preparation.controls.push(control('enter','进入试炼','party_enter',{templateId:t.id},!enabled?'队伍玩法暂未开放。':party.status!=='ready'?'至少两名成员才能出发。':d.readiness.some(r=>!r.ready)?'等每位真人确认准备。':t.refusal,t.costNote+'中途退出不返还。'));
  }
  /* UX-B7b: the four trials, pre-departure checks and size band — read-only facts from the same admission rules (entry.ts). */
  const gs:GameState={player:p,world:w};
  v.trials=PARTY_DUNGEONS.map(def=>{const f=partyTrialFacts(gs,def),entry=partyEntryLoc(def)??'';
    return {id:def.id,name:def.name,entry:LOCATIONS[entry]?.name??'秘境入口',here:!!entry&&p.loc===entry,realm:f.realmText,realmOk:f.realmOk,open:f.open,
      daily:(f.token?'每人一枚秘境令':'不耗秘境令')+' · 今日已入 '+f.dailyUsed+'/'+f.dailyMax,
      stages:def.stages.map((label,i)=>{const key=def.trial?.enemyKeys[i],foe=key?BEASTS.find(b=>b.key===key)?.name:undefined;return {label,...(foe&&key?{foe,key}:{})};}),
      reward:'灵石 '+def.reward.stones+' 起 · '+def.reward.item+' ×'+def.reward.count,selected:def.id===d.selected};});
  if(party&&!locked){
    const sel=partyDungeon(d.selected)!,f=partyTrialFacts(gs,sel),entry=partyEntryLoc(sel)??'',place=LOCATIONS[entry]?.name??'入口',n=party.members.length;
    const allReady=d.readiness.length>0&&d.readiness.every(r=>r.ready),me=!!ready.get(p.id);
    v.checks=[
      {key:'place',label:'地点',detail:p.loc===entry?'就在'+place:'需在'+place+'集合',ok:p.loc===entry},
      {key:'realm',label:'境界',detail:!f.open?sel.name+'尚未开放':f.realmOk?f.realmText+' · 已达':'需'+f.realmText,ok:f.open&&f.realmOk},
      {key:'daily',label:'今日次数',detail:f.dailyUsed<f.dailyMax?'今日可入 '+(f.dailyMax-f.dailyUsed)+' 次':'今日已用完，明日可再入',ok:f.dailyUsed<f.dailyMax},
      ...(f.token?[{key:'token',label:'秘境令',detail:f.hasToken?'已备':'每人需一枚秘境令',ok:f.hasToken}]:[]),
      {key:'size',label:'人数',detail:n>=2?n+' 人 · '+SIZE_LABEL[n]:'还差 1 人（可邀同门）',ok:n>=2},
      {key:'ready',label:'准备',detail:allReady?'全员已确认准备':me?'等待队友确认准备':'你尚未确认准备',ok:allReady}];
    v.size=[2,3,4].map(c=>({count:c,label:SIZE_LABEL[c]!,current:c===n}));
  }
  const settled=!!s&&s.phase==='settled'&&!!d.reward&&(!d.reward.claimed||!party||party.members.length<2);
  v.step=settled?4:locked?3:!party?1:party.members.length>=2?3:2;
  if(s){
    const template=partyDungeon(s.templateId),units=[s.battle.player,...s.battle.allies],unit=units.find(u=>u.id==='player:'+p.id)!,content=battleContent();
    const names=new Map([...units,s.battle.enemy].map(u=>[u.id,u.id.startsWith('npc:')?name(u.id):u.name]));
    const status=s.paused?'队长离线，试炼暂停；离线满十分钟后由最早加入的在线队员接任。':s.phase==='fighting'?(s.pending.some(c=>c.unitId===unit.id)?'已提交，等待队友；到时未提交者只防御。':'请选择本回合行动；到时未提交者只防御。'):({stage_clear:'本阶段已通过，等待队长推进。',settled:'试炼完成，同门已结束随行。',lost:'队伍败退，本次试炼结束。',aborted:'已退出或中止本次试炼。',expired:'试炼超时结束。'}[s.phase]??'');
    if(sessionOpen(s))v.members=units.map(u=>({id:u.id,name:names.get(u.id)!,role:u.id===('player:'+party?.leaderPlayerId)?'队长':u.id.startsWith('npc:')?'同门':'队员',status:!teamStanding(s.battle,u)?'倒下':s.pending.some(c=>c.unitId===u.id)?'已提交':u.id.startsWith('npc:')?'自行出手':isPlayerOnline(u.id.slice(7))?'等待行动':'离线',hp:u.hp,hpMax:u.hpMax}));
    const controls:PartyControl[]=[];
    if(s.phase==='fighting')for(const o of commandOptions({...s.battle,player:unit},content).filter(o=>o.cmd.t!=='auto')){
      const ability=o.cmd.t==='ability'?content.abilities.get(o.cmd.id):undefined,targets=ability?.target==='self'?units.filter(u=>teamStanding(s.battle,u)):[undefined];
      for(const target of targets){
        const block=teamCommandBlock(s.battle,{unitId:unit.id,cmd:o.cmd,...(target?{targetId:target.id}:{})},content);
        const reason=s.paused?'试炼暂停。':s.pending.some(c=>c.unitId===unit.id)?'本回合已提交。':!teamStanding(s.battle,unit)?'你已倒下，等待队友。':block?(commandReasons[block]??'当前不能使用。'):'';
        const cost=[o.mp?`灵力 ${o.mp}`:'',o.itemLeft!==undefined?`余 ${o.itemLeft}`:''].filter(Boolean).join('，');
        controls.push(control('cmd-'+o.cmd.t+(o.cmd.t==='ability'?o.cmd.id:'')+(target?.id??''),o.name+(target?' → '+names.get(target.id):'')+(cost?'（'+cost+'）':''),'party_round',{partyId:s.partyId,instanceId:s.id,expectedRevision:s.roundRevision,round:s.battle.round,cmd:o.cmd,...(target?{targetId:target.id}:{})},reason,o.cmd.t==='flee'?'逃离成功后本次试炼中止，不能领取通关奖励。':undefined));
      }
    }
    if(s.phase==='stage_clear'&&leader)controls.push(control('next','继续下一阶段','party_next',{partyId:s.partyId,instanceId:s.id,expectedRevision:s.revision},s.paused?'试炼暂停。':''));
    if(sessionOpen(s)&&locked)controls.push(control('exit','退出试炼','party_exit',{partyId:s.partyId,instanceId:s.id,expectedRevision:s.revision},'','退出放弃本次奖励；不足两名成员时试炼中止。'));
    /* UX-B7b: a finished trial collapses to one summary line (no stale round / 0-hp enemy). */
    const foes=template?(template.trial?template.trial.enemyKeys.map(k=>BEASTS.find(b=>b.key===k)?.name??k):template.stages):[];
    const summary=sessionOpen(s)?undefined:s.phase==='settled'?(template?.name??'同行试炼')+' · 通关　'+foes.join(' › '):(template?.name??'同行试炼')+' · '+status;
    v.battle={id:s.id,stage:(template?.stages[s.stageIndex]??'试炼')+' · '+(s.stageIndex+1)+' / '+(template?.stages.length??1),round:s.battle.round,status,phase:s.phase,...(summary?{summary}:{}),enemy:{name:s.battle.enemy.name,hp:s.battle.enemy.hp,hpMax:s.battle.enemy.hpMax},own:{mp:unit.mp,mpMax:unit.mpMax},...(s.phase==='fighting'&&!s.paused?{deadline:s.roundDeadline}:{}),controls,
      history:s.history.map(h=>({title:`第 ${h.stageIndex+1} 阶段 · 第 ${h.round} 回合`,lines:h.events.flatMap(e=>{const a=names.get(e.unitId??'')??'对手',b=names.get(e.targetId??'')??'对手',ev=e.event;
        if(ev.t==='damage')return [`${a} 对 ${b} 造成 ${ev.dmg} 伤害。`];if(ev.t==='heal')return [`${a} 为 ${b} 恢复 ${ev.amount} 气血。`];if(ev.t==='shield')return [`${a} 为 ${b} 施加 ${ev.amount} 护盾。`];if(ev.t==='down')return [a+' 倒下。'];if(ev.t==='act'&&ev.cmd==='defend')return [a+' 防御。'];return [];
      })}))};
    const reward=d.reward;if(reward?.eligible&&reward.claimed){const value=reward.value!;
      /* UX-B7c: the stored claim receipt records each companion's band before/after this claim (older receipts have none). */
      const stored=partyRewardReceipt(s.id,p.id) as {bond?:Array<{name:string;before?:string;after?:string;perkGained?:boolean}>}|undefined;
      const bond=(stored?.bond??[]).filter(b=>b.after).map(b=>{const moved=!!b.before&&b.before!==b.after,up=moved||!!b.perkGained;
        return {name:b.name,text:moved?'交情渐深：'+b.before+' → '+b.after:'交情又近了一分（'+b.after+'）',up,...(b.perkGained?{perk:'今后同行时，他会多备一颗疗伤丹'}:{})};});
      v.rewards.push({id:s.id,text:`你的贡献 ${value.contribution}：灵石 ${value.stones}、${value.items.map(i=>i.name+'×'+i.n).join('、')}。已领取。`,...(bond.length?{bond}:{})});}
    else if(s.phase==='settled'&&!reward?.eligible)v.rewards.push({id:s.id,text:'本次没有个人领奖资格：需要实际行动，且未中途放弃资格。'});
  }
  for(const r of partyRewardViews(p.id))v.rewards.push({id:r.instanceId,text:`通关待领奖：你的贡献 ${r.value.contribution}，灵石 ${r.value.stones}、${r.value.items.map(i=>i.name+'×'+i.n).join('、')}。`,control:control('reward-'+r.instanceId,'领取我的奖励','party_reward',{partyId:r.partyId,instanceId:r.instanceId,expectedRevision:r.revision})});
  return v;
}
