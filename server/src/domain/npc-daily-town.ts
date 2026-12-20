/** P2: town rules only. No IO, model calls, movement writes or inventory settlement. */
import type {Player,WorldState} from './types.ts';
import {dailyActivityFor,dailyLifeProfiles} from './npc-daily-life.ts';
import {dailyActorBlock,dailyReceiptsFor,dailyReservations,dailyHour} from './npc-daily-rules.ts';
import {dailyLedger,type DailyCandidate} from './npc-daily-ledger.ts';
import {herbLessonSource} from './npc-daily-sources.ts';
import {isAsleep,headingHome} from './npc-schedule.ts';
import {dutyOf,npcHasActiveSocialSession} from './social.ts';
import {socialGoalOwnsNpc} from './living-world/social-reservation.ts';
import {lifeTracesFor} from './npc-life.ts';
import {isEscorted} from './escort.ts';
import {partyNpcReserved} from './party/reservation.ts';

export function townDailyEnabled(w:WorldState,id:string):boolean {
  return w.npcDailyLifeEnabled===true&&w.npcSchedule===true&&!(w.npcDailyLife&&'blocked'in w.npcDailyLife)
    &&dailyLifeProfiles().some(p=>p.scope==='town'&&p.npcId===id);
}
/** A destination proposal only. npc-move owns every actual position write and one-hop validation. */
export function townDailyDestination(w:WorldState,id:string,owners:ReadonlySet<string>=new Set()):string|undefined {
  if(!townDailyEnabled(w,id)||isAsleep(w,id)||headingHome(w,id))return;
  const p=dailyLifeProfiles().find(p=>p.npcId===id)!,n=w.npc[id];
  if(!n||n.departed||!p.allowedLocations.includes(n.loc))return;
  if(socialGoalOwnsNpc(w,id))return; // The existing wine goal remains the only movement owner.
  if(owners.has(id)||dailyActorBlock(w,id,owners)||dailyReservations(w).has(id))return n.loc;
  if(p.template==='wanderer')return w.hour>=5&&w.hour<8?p.allowedLocations.find(l=>l!==p.home):p.home;
  // Existing shop locations remain available while enabled; do not bring an absent shopkeeper back by teleport.
  if(p.template==='innkeeper'||p.template==='herbalist')return n.loc;
  return;
}

/** No peer or future sect content is enabled by this town rollout. */
export function townDailyActivity(w:WorldState,p:Player,id:string,owners:ReadonlySet<string>=new Set()):string|undefined {
  if(!townDailyEnabled(w,id)||owners.has(id)||w.npc[id]?.loc!==p.loc||w.npc[id]?.departed||isAsleep(w,id)||headingHome(w,id)
    ||isEscorted(w,id)||partyNpcReserved(w,id))return;
  const old=w.npcSocialExchange?.goal;
  if(socialGoalOwnsNpc(w,id)&&old){
    if(dutyOf(w,id).busy>=2||npcHasActiveSocialSession(w,id))return '正顾着眼前的事，暂且放下闲谈。';
    if(id==='zhaotieshan')return old.stage==='travel'?'惦记着酒货的消息，正等空当去打听。':old.stage==='return'?'已结束打听，正准备回铁铺。':'停在酒肆，等着把酒货的事问清楚。';
    if(w.npc.zhaotieshan?.loc===p.loc)return '守着柜台，正与铁山说酒货的事。';
    return;
  }
  const base=dailyActivityFor(w,p,id,true,owners);if(!base)return;
  if(base.kind==='busy')return base.text;
  const active=dailyLedger(w.npcDailyLife)?.active.find(e=>e.circle==='town'&&e.actors.includes(id)&&e.loc===p.loc);
  if(active&&dailyReservations(w).has(id))return id==='qier'?'留在药案边，等着陈药师接话。':'在药案边接着孩子的话，手里的药材仍放在原处。';
  const learned=herbLessonSource(w);
  if(p.loc==='yaopu'&&['qier','chenyaoshi'].includes(id)&&w.npc.qier?.loc===p.loc&&w.npc.chenyaoshi?.loc===p.loc){
    if(learned)return id==='qier'?'看着药案，默念上回学过的草名。':'理着药材，留意孩子辨认旧日学过的草。';
    return id==='qier'?'站在药案旁看着，手收在身前，并不乱碰。':'理药时偶尔看看旁边的孩子，没有停下手里的活。';
  }
  if(id==='wangzhanggui'&&lifeTracesFor(w,p.loc,p).some(t=>/酒坛/.test(t)))return '理账间隙，抬眼看看酒坛留下的地方。';
  return base.text;
}

export function herbStageLine(c:DailyCandidate,stage:1|2):string {
  const review=c.binding.includes('|lesson:');
  return review?(stage===1?'“上回那三样，我还记着：车前草、马齿苋、蒲公英。”':'“记着就好。先在旁边看，我把手里的药理完。”')
    :(stage===1?'“我站这儿看看，不碰你的东西。”':'“看吧。手收着，别把案上的药碰乱了。”');
}
export function townDailyQuestion(w:WorldState,p:Player,id:string,raw:string):'current'|'recent'|undefined {
  if(!townDailyEnabled(w,id)||w.npc[id]?.loc!==p.loc||w.npc[id]?.departed)return;
  const t=raw.trim().replace(/[？?。！!]+$/,'');
  // Whole questions only: mixed requests and quoted words retain the original intent routing.
  if(/^(?:你|您)?(?:现在|眼下|这会儿|此刻)(?:在)?(?:忙什么|做什么|干什么|忙啥|干啥)(?:呢|呀|啊)?$/.test(t))return 'current';
  if(['qier','chenyaoshi'].includes(id)&&/^(?:你|你们)?(?:刚才|方才)(?:在药铺|和(?:陈药师|药师|乞儿|那孩子))?(?:聊了什么|说了什么|做了什么|说什么|聊什么|在(?:聊|说|做)什么)(?:呢|呀|啊)?$/.test(t))return 'recent';
}
export function townDailyReply(w:WorldState,p:Player,id:string,raw:string):string|undefined {
  const question=townDailyQuestion(w,p,id,raw);if(!question)return;
  if(question==='current'){
    if(isAsleep(w,id))return '“这会儿本在歇息。有正事，你说。”';
    const activity=townDailyActivity(w,p,id);
    return activity?'（'+activity+'）':'“先顾眼前的事，这会儿不便细说。”';
  }
  const receipt=dailyReceiptsFor(w,p,id).filter(r=>r.circle==='town').at(-1);
  if(!receipt){
    const active=dailyLedger(w.npcDailyLife)?.active.find(e=>e.circle==='town'&&e.actors.includes(id)&&e.eventIds.length);
    return active?'“才说了个开头，还没说完。”':'“哪一回？眼下我说不准。”';
  }
  const review=receipt.binding.includes('|lesson:');
  const reply=id==='qier'?(review?'“我把以前记住的三个草名念了一遍。药师让我先在旁边看。”':'“我说站旁边看看，不乱碰。药师答应了。”')
    :(review?'“那孩子把上回学过的三个草名念了一遍。我让他先在旁边看。”':'“那孩子说只看看。我叫他收着手，别碰乱案上的药。”');
  return Math.floor(receipt.at/12)===Math.floor(dailyHour(w)!/12)?reply:'“那是上回的事了。'+reply.slice(1);
}
/** Current-action claims from an existing async chat cannot contradict the rule state. No new model input. */
export function guardTownDailyReply(w:WorldState,p:Player|undefined,id:string,question:string,text:string):string {
  if(!p||!townDailyEnabled(w,id))return text;
  const direct=townDailyReply(w,p,id,question);if(direct)return direct;
  if(!/(?:我|咱|老夫|小的)(?:现在|眼下|这会儿|正在)|刚才(?:我|和|跟)|(?:我|咱)正(?:在|要)/.test(text))return text;
  const activity=townDailyActivity(w,p,id);
  return activity?'（'+activity+'）':'“眼下的事，等见面时再说吧。”';
}
