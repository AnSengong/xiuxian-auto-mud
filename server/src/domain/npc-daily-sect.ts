/** P3: configured sect routines. Pure rules; original duty/peer owners perform all movement. */
import type {Player,WorldState} from './types.ts';
import type {DailyLifeProfile} from './npc-daily-life-schema.ts';
import {dailyLifeProfiles,dailyActivityFor} from './npc-daily-life.ts';
import {dailyLedger,type DailyCandidate} from './npc-daily-ledger.ts';
import {dailyReceiptsFor,dailyReservations,dailyVisibleTo,dailyHour} from './npc-daily-rules.ts';
import {SECTS} from './data/sects.ts';
import {dutyOf,npcHasActiveSocialSession} from './social.ts';
import {isEscorted} from './escort.ts';
import {partyNpcReserved} from './party/reservation.ts';
import {socialActorReserved,socialGoalOwnsNpc} from './living-world/social-reservation.ts';
import {lifeTracesFor} from './npc-life.ts';
import {npcDefOf} from './npc-registry.ts';

export function sectDailyProfile(w:WorldState,id:string):DailyLifeProfile|undefined {
  if(w.npcDailyLifeEnabled!==true||w.npcSchedule!==true||w.npcDailyLife&&'blocked'in w.npcDailyLife)return;
  return dailyLifeProfiles().find(p=>p.scope==='sect'&&p.npcId===id);
}
export function sectDailyTarget(w:WorldState,p:DailyLifeProfile):string {
  // Four map hops cannot fit after the old 9:00 teleport. Depart just early enough to arrive at 9,
  // leave at 11 for the existing home. Distance changes with copied configuration, not NPC IDs.
  if(p.template==='helper'){
    const locations=SECTS[p.sectId!]?.locations??{},seen=new Set([p.work]),queue=[{loc:p.work,d:0}];
    for(const next of queue){
      if(next.loc===p.closing){
        return w.hour>=Math.max(3,10-next.d)&&w.hour<11?p.closing:p.home;
      }
      if(next.d>=32)break;
      for(const loc of Object.values(locations[next.loc]?.exits??{}))if(locations[loc]&&!seen.has(loc)){
        seen.add(loc);queue.push({loc,d:next.d+1});
      }
    }
    return p.home;
  }
  return w.hour<3?p.home:w.hour<9?p.work:p.closing;
}
/** Reservations cannot prevent an expired episode from yielding to the next duty period. */
export function dailyPeerHeld(w:WorldState,id:string,owners:ReadonlySet<string>):boolean {
  const p=sectDailyProfile(w,id),n=w.npc[id];
  if(!p||!n||n.departed||owners.has(id)||isEscorted(w,id)||partyNpcReserved(w,id)
    ||socialActorReserved(w,id)||socialGoalOwnsNpc(w,id)||npcHasActiveSocialSession(w,id)||dutyOf(w,id).busy>=2)return true;
  return n.loc===sectDailyTarget(w,p)&&dailyReservations(w).has(id);
}
function visible(w:WorldState,p:Player,id:string):DailyLifeProfile|undefined {
  const cfg=sectDailyProfile(w,id),n=w.npc[id];
  return cfg&&n&&!n.departed&&n.loc===p.loc&&dailyVisibleTo(p,{circle:'sect:'+cfg.sectId})?cfg:undefined;
}
export function sectDailyActivity(w:WorldState,p:Player,id:string,owners:ReadonlySet<string>=new Set()):string|undefined {
  const cfg=visible(w,p,id);if(!cfg||owners.has(id)||isEscorted(w,id)||partyNpcReserved(w,id)
    ||socialActorReserved(w,id)||socialGoalOwnsNpc(w,id))return;
  if(npcHasActiveSocialSession(w,id)||dutyOf(w,id).busy>=2)return '正忙着眼前的事，闲话先放一放。';
  const loc=w.npc[id]!.loc,target=sectDailyTarget(w,cfg);
  if(cfg.template==='helper'||cfg.template==='reader'){
    if(loc!==target&&SECTS[cfg.sectId!]?.locations[loc])return '还在去'+SECTS[cfg.sectId!]!.locations[target]!.name+'的路上。';
    if(w.hour<3)return '已回到住处，歇下了。';
  }
  const base=dailyActivityFor(w,p,id,true,owners);if(!base)return;
  if(cfg.template==='reader'&&loc===cfg.work&&dailyReceiptsFor(w,p,id).some(r=>r.kind==='scroll_closing'
    &&Math.floor(r.at/12)===Math.floor(dailyHour(w)!/12)))return '已将案上卷册放回原处，正在阁中歇手。';
  const episode=dailyLedger(w.npcDailyLife)?.active.find(e=>e.kind==='canteen_exchange'&&e.actors.includes(id));
  if(episode&&dailyReservations(w).has(id))return cfg.template==='helper'?'停在膳堂，等着接上刚才那句话。':'一边照看膳堂，一边接着同门的话。';
  const traces=lifeTracesFor(w,loc,p);
  if(cfg.template==='gardener'){
    if(traces.some(t=>/瓦盆/.test(t)))return '在药田忙完手边的活，目光扫过檐下的瓦盆。';
    if(traces.some(t=>/叶|虫/.test(t)))return '照看药田时，又低头看了看有过动静的叶子。';
  }
  if(cfg.template==='cook'){
    if(traces.some(t=>/菜缸|酸菜|腌菜/.test(t)))return '照看膳堂，偶尔回头看一眼那口菜缸。';
    if(traces.some(t=>/碗/.test(t)))return '在膳堂忙着，目光掠过灶边放碗的地方。';
  }
  if(cfg.template==='reader'&&loc===cfg.closing){
    return dailyReceiptsFor(w,p,id).some(r=>r.kind==='scroll_closing'&&Math.floor(r.at/12)===Math.floor(dailyHour(w)!/12))
      ?'已把今日翻过的卷册收好，回到住处歇一歇。':'回到住处，暂歇片刻。';
  }
  return base.text;
}
export function sectDailyQuestion(w:WorldState,p:Player,id:string,raw:string):'current'|'recent'|undefined {
  const cfg=visible(w,p,id);if(!cfg)return;
  const t=raw.trim().replace(/[？?。！!]+$/,'');
  if(/^(?:你|您)?(?:现在|眼下|这会儿|此刻)?(?:在)?(?:忙什么|做什么|干什么|忙啥|干啥)(?:呢|呀|啊)?$/.test(t))return 'current';
  if(['cook','helper','reader'].includes(cfg.template)&&/^(?:你|你们)?(?:刚才|方才)(?:聊了什么|说了什么|做了什么|说什么|聊什么|在(?:聊|说|做)什么|在忙什么|收卷了吗)(?:呢|呀|啊)?$/.test(t))return 'recent';
}
export function sectDailyReply(w:WorldState,p:Player,id:string,raw:string):string|undefined {
  const q=sectDailyQuestion(w,p,id,raw);if(!q)return;
  if(q==='current'){
    const a=sectDailyActivity(w,p,id);return a?'（'+a+'）':'“先顾眼前的事，这会儿不便细说。”';
  }
  const cfg=sectDailyProfile(w,id)!,receipt=dailyReceiptsFor(w,p,id).at(-1);
  if(!receipt)return '“哪一回？眼下我说不准。”';
  const priorDay=Math.floor(receipt.at/12)!==Math.floor(dailyHour(w)!/12);
  if(receipt.kind==='scroll_closing')return priorDay?'“那是上回的事了。那回我把案上翻过的卷册合好，归回原处了。”':'“刚才把案上翻过的卷册合好，归回原处了。”';
  if(receipt.kind!=='canteen_exchange')return '“哪一回？眼下我说不准。”';
  const recall=receipt.binding.includes('|pickle:');
  const reply=cfg.template==='helper'?(recall?'“我提起上回压缸石没放稳的事。她让我这回先站稳，别抢着伸手。”':'“我说忙完过来站一会儿。她叫我留出过道，别挡着人。”')
    :(recall?'“那位同门又提起上回压缸石的事。我说先站稳，别急着抢活。”':'“那位同门忙完过来站了一会儿。我提醒了一句，别挡着过道。”');
  return priorDay?'“那是上回的事了。'+reply.slice(1):reply;
}
export function sectDailyStage(w:WorldState,c:DailyCandidate,stage:1|2):{text:string;id:string;t:'say'|'sys'} {
  const id=c.actors[stage-1]!;
  if(c.kind==='scroll_closing')return{id,t:'sys',text:npcDefOf(w,id)!.name+'将案上翻过的卷册合好，放回原处。'};
  const recall=c.binding.includes('|pickle:');
  return{id,t:'say',text:recall?(stage===1?'“上回那块压缸石，我总没放稳。这事可记住了。”':'“记住就好。这回先站稳，别抢着伸手。”')
    :(stage===1?'“手边忙完了，过来站一会儿。”':'“站这边吧，给过道留些地方。”')};
}
