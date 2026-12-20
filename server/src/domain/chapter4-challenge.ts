/** EXP-02-C: a real, independently playable single-player battle, settled by the original engine. */
import type {GameState,GameEvent,Player,WorldState,Action} from './types.ts';
import {CHAPTER4_CHALLENGE as C} from './data/chapter4-challenge.ts';
import {CHAPTER4_INVESTIGATION as I} from './data/chapter4-investigation.ts';
import {parseChapter4Record,chapter4BookForStart,chapter4Facts,chapter4Enabled,chapter4StageRefusal,planChapter4RewardOnce,type Chapter4Record,type Chapter4TalkRow} from './chapter4-investigation.ts';
import {realmExpansionOpen} from './data/realm-expansion.ts';
import {canChangeStones,changeStones} from './stone-wallet.ts';
import {itemCount,removeItem} from './store.ts';
import {isAsleep} from './npc-schedule.ts';
import {startBattle,registerBattleKind,type BattleRecord} from './battle/session.ts';
import {playerUnit} from './battle/attributes.ts';
import {enemyUnit} from './battle/enemy.ts';
import type {BattleEnd} from './battle/types.ts';

const say=(events:GameEvent[],p:Player,text:string)=>events.push({t:'sys',text,actor:p.id,loc:p.loc,audience:'self',chapterScene:true});
const book=(p:Player)=>parseChapter4Record(p.flags.chapter4);
/** OFF recovery is limited to the accepted guard challenge's actual medicine, not the whole shop. */
export function chapter4SupplyPending(p:Player,a:Action):boolean {
 const b=book(p),c=b?.combat;
 return !!b&&!b.sealed&&b.ownerId===p.id&&!!c&&['ready','defeated'].includes(c.stage)&&p.loc===C.clinic.locationId&&a.type==='buy'&&a.id===C.clinic.npcId&&a.name===C.supply&&itemCount(p,C.supply)<1;
}
function available(p:Player,w:WorldState):string{
 const b=book(p);
 if(b?.sealed||b&&b.ownerId!==p.id)return '南去案卷暂不能核实，请保留原存档，不会重发奖励。';
 if(chapter4StageRefusal(p))return chapter4StageRefusal(p);
 if(p.hp<=0||p.flags.battle||p.flags.journey||p.flags.encounter||p.flags.secretRealm?.run)return '先结束眼前的战斗或行程。';
 if(!Number.isSafeInteger(w.day)||w.day<0)return '当前日期无法核实。';
 return '';
}
function intelReason(p:Player,w:WorldState):string{
 if(p.loc!==C.intel.locationId||w.npc[C.intel.npcId]?.loc!==p.loc||w.npc[C.intel.npcId]?.departed)return '请到渡口与经办人当面接洽。';
 return isAsleep(w,C.intel.npcId)?'经办人已经歇下，白日再来。':'';
}
export function chapter4CombatTalkView(p:Player,w:WorldState):Chapter4TalkRow[]{
 const b=book(p);if(chapter4StageRefusal(p)||b?.sealed||b&&b.ownerId!==p.id||b?.combat||intelReason(p,w))return [];
 const candidate=b??chapter4BookForStart(w,p),cost=b?0:candidate.leadSource==='paid'?I.entryLow:0;
 const reason=available(p,w)||(!b&&(!chapter4Enabled()||!realmExpansionOpen())?'南去追索暂未开放。':'')||(!canChangeStones(p,{low:-cost})?'情报费不足。':'');
 return[{npcId:C.intel.npcId,name:'chapter4:combat:'+(b?.revision??0),label:'南去：夺回封材',line:'南去·战斗',submission:false,canTalk:!reason,reason,costLabel:cost?cost+'下品情报费':'已有线索，不再收费',detail:C.entry}];
}
export function handleChapter4CombatTalk(s:GameState,events:GameEvent[],id:string,name?:string):boolean|undefined{
 if(!name?.startsWith('chapter4:combat:'))return;
 const p=s.player,b=book(p),match=/^chapter4:combat:(0|[1-9]\d?)$/.exec(name);
 const fail=(text:string):false=>{say(events,p,text);return false;};
 if(!match||id!==C.intel.npcId)return fail('这条追索请求无法核实。');
 const why=available(p,s.world)||intelReason(p,s.world);if(why)return fail(why);
 if(b?.combat||Number(match[1])!==(b?.revision??0))return fail('请求已过期或已记入案卷，请刷新当前线索。');
 if(!b&&(!chapter4Enabled()||!realmExpansionOpen()))return fail('南去追索暂未开放，已接线索仍可收尾。');
 const original=b??chapter4BookForStart(s.world,p),cost=b?0:original.leadSource==='paid'?I.entryLow:0;
 const next:Chapter4Record={...original,version:original.version===4?4:original.negotiation?3:2,combat:{sequence:1,stage:'ready',attempts:0,battleId:null,leadFirst:!b,startedDay:s.world.day,entryLow:cost}};
 next.facts=chapter4Facts(next.revision,next.originSectId,next.combat,next.negotiation);
 const checked=parseChapter4Record(next);
 if(!checked||checked.sealed||!canChangeStones(p,{low:-cost})||cost&&!changeStones(p,{low:-cost}))return fail('情报费或案卷无法结算，尚未接下追索。');
 p.flags.chapter4=checked;say(events,p,C.entry);return true;
}
export function chapter4ChallengeQuick(p:Player){
 const b=book(p),c=b?.combat;
 if(!b||b.sealed||b.ownerId!==p.id||!c||!['ready','defeated'].includes(c.stage)||p.loc!==C.locationId||p.flags.battle||chapter4StageRefusal(p))return;
 return{key:'chapter4:challenge',label:'出手 · '+C.name,hint:'护货消耗'+C.supply+'×1 · 伤势保留 · 可独自完成',tone:'danger' as const,action:{type:'fight',name:C.name,text:String(c.sequence)}};
}
export function handleChapter4Challenge(s:GameState,events:GameEvent[],a:Action):boolean{
 if(a.name!==C.name)return false;
 const p=s.player,b=book(p),c=b?.combat;
 const why=available(p,s.world);
 if(why||!b||b.sealed||b.ownerId!==p.id||!c||!['ready','defeated'].includes(c.stage)||p.loc!==C.locationId||a.text!==String(c.sequence)||c.attempts>=1000000){say(events,p,why||'请先接下追索，并在芦滩使用当前的出手选项；已夺回的封材不会重复结算。');return true;}
 if(itemCount(p,C.supply)<C.supplyCount){say(events,p,'先到渡口药庐备'+C.supply+'×1封住货匣潮气；疗伤丹药另备。');return true;}
 const fighter=playerUnit(p,.65),enemy=enemyUnit(C.foe);
 const rec=startBattle(s,{kind:C.kind,meta:{ownerId:p.id,attempt:c.attempts+1},player:fighter,enemy,rules:{lethal:false,allowFlee:true,maxRounds:C.maxRounds},seed:(s.world.tick+p.id.length*1009+c.attempts+1)>>>0});
 rec.id='ch4:'+p.id+':'+(c.attempts+1);
 const next:Chapter4Record={...b,combat:{...c,sequence:c.sequence+1,stage:'active',attempts:c.attempts+1,battleId:rec.id}};
 const checked=parseChapter4Record(next);if(!checked||checked.sealed)throw Error('chapter4_start_receipt_invalid');
 removeItem(p,C.supply,C.supplyCount);p.flags.chapter4=checked;say(events,p,'你以一份潮息散封住货匣潮气，向藏货处守卫出手。');return true;
}
function settle(s:GameState,events:GameEvent[],rec:BattleRecord,end:BattleEnd):void{
 const p=s.player,b=book(p),c=b?.combat;
 if(!b||b.sealed||b.ownerId!==p.id||c?.stage!=='active'||c.battleId!==rec.id||rec.meta.ownerId!==p.id||rec.meta.attempt!==c.attempts)throw Error('chapter4_battle_receipt_mismatch');
 const won=end==='player_won',reward=won?planChapter4RewardOnce(p.id,b.reward,'combat'):undefined;
 if(won&&(!reward||!canChangeStones(p,{low:reward.deltaLow})))throw Error('chapter4_reward_unavailable');
 const next:Chapter4Record={...b,combat:{...c,sequence:c.sequence+1,stage:won?'won':'defeated'},reward:reward?.receipt??b.reward};
 next.facts=chapter4Facts(next.revision,next.originSectId,next.combat,next.negotiation);
 const checked=parseChapter4Record(next);if(!checked||checked.sealed)throw Error('chapter4_end_receipt_invalid');
 if(reward?.deltaLow&&!changeStones(p,{low:reward.deltaLow}))throw Error('chapter4_reward_overflow');
 p.flags.chapter4=checked;say(events,p,won?C.victory+(reward?.deltaLow?'整章奖励80下品已结清。':'整章奖励先前已结清，本次不再发放。'):C.defeat);
}
registerBattleKind(C.kind,settle);
export function chapter4CombatRevisit(w:WorldState,p:Player,id:string,text=''):string|null{
 if(text&&!/南去|南路|封材|调查|回访|旧账|线索|结案|守卫|败退/.test(text))return null;
 const b=book(p);if(!b||b.sealed||b.ownerId!==p.id||!b.combat||id!==C.clinic.npcId||p.loc!==C.clinic.locationId||w.npc[id]?.loc!==p.loc||w.npc[id]?.departed||isAsleep(w,id))return null;
 return b.combat.stage==='won'?'苏荫核过你夺回封材后的伤势：“货物追回来了，人却已脱身。这次交手没留下身份线索，伤口也得慢慢养好。”':b.combat.stage==='defeated'?'苏荫指向药柜：“先买潮息散疗伤，养好再去。护货那份已经耗去，重返芦滩还得另备一份。”':null;
}
