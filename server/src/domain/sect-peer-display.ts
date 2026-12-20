import type { Player,WorldState } from './types.ts';
import { isPeerQuest } from './sect-peer-lock.ts';
import { unfinishedMattersOf,DONE_WINDOW_TICKS,type UnfinishedStatus } from './unfinished-matters.ts';
import { npcDefOf } from './npc-registry.ts';
import { peerRuleWording } from './data/sect-peer-voice.ts';
import { hashSeed,worldSeedOf } from './store.ts';
/* ★ C2-63：愿望线的回响（轻量只读；与委托回响共用同一个展示账与"同一世界日只说一次"口径） */
import { wishlineEchoFor } from './wishline-echo.ts';
export interface PeerResultLine { line:string; coreLine:string; resultKey:string; npcId:string; questId:string; status:UnfinishedStatus }
/** Cursor values are display days, not a parallel promise or task state. */
export function parsePeerResultSaid(raw:unknown):Record<string,number>|undefined {
  if(!raw||typeof raw!=='object'||Array.isArray(raw))return undefined;
  const out:Record<string,number>={};
  for(const [key,day] of Object.entries(raw)){
    /* ★ C2-63：键空间加一支 —— 愿望线的回响（`wishline_result:<line>:<node>:<choice>`） */
    if(/^(peer_result:qp_[0-9a-f]{8}:(open|done|declined|abandoned|lapsed):[012]:\d+|wishline_result:(guard|see|path):[123]:[123])$/.test(key)&&key.length<100&&Number.isSafeInteger(day)&&Number(day)>=1)out[key]=Number(day);
    if(Object.keys(out).length>=24)break;
  }
  return Object.keys(out).length?out:undefined;
}
/** Pure result projection. Task3 marks only after the line actually enters its committed private event batch. */
export function peerResultLine(w:WorldState,p:Player,id:string,ignoreSaid=false):PeerResultLine|null {
  const matters=unfinishedMattersOf(w,p,id);
  for(const m of matters){
    const q=p.flags.questLog?.find(v=>m.key==='quest:'+v.id&&isPeerQuest(v));if(!q)continue;
    const stage=q.combination!.stage,at=m.status==='done'?q.settledTick:m.status==='declined'||m.status==='abandoned'?q.closedTick:m.status==='lapsed'?q.expiredTick??q.expiresAt:q.acceptedTick;
    if(at===undefined||w.tick<at||(m.status!=='open'&&w.tick-at>=DONE_WINDOW_TICKS))continue;
    const key='peer_result:'+q.id+':'+m.status+':'+stage+':'+at;
    if(!ignoreSaid&&(p.flags.peerResultSaid?.[key]??0)>=w.day)continue;
    const target=npcDefOf(w,q.combination!.targetId)?.name??'药园管事';
    const line=m.status==='open'?(stage===0?'“还请向'+target+'确认公开当值安排，再回来告诉我。”':'“药园那边问过了？当面把安排告诉我便好。”'):
      m.status==='done'?'“药园那边的安排问清了，多谢你跑这一趟。”':m.status==='declined'?'“上次你说不得闲，那件事就先不劳烦你。”':
      m.status==='abandoned'?'“你说这趟不办了，我记下了。”':'“应下的当值问询没办成，这一趟已经过去了。”';
    return {line:peerRuleWording(line,hashSeed(worldSeedOf(w),p.id,id,key,w.day)),coreLine:line,resultKey:key,npcId:id,questId:q.id,status:m.status};
  }
  /* ★ C2-63：愿望线的回响排在委托事项之后（委托优先）；同一世界日只说一次（账同在 peerResultSaid） */
  const wish=wishlineEchoFor(w,p,id);
  if(wish)return {line:peerRuleWording(wish.line,hashSeed(worldSeedOf(w),p.id,id,wish.key,w.day)),coreLine:wish.line,resultKey:wish.key,npcId:id,questId:'',status:'done'};
  return null;
}
export function markPeerResultSaid(w:WorldState,p:Player,said:PeerResultLine):void {
  // Revalidate actual state and key; an obsolete or forged UI result cannot consume a current display.
  const current=peerResultLine(w,p,said.npcId);if(!current||current.resultKey!==said.resultKey)return;
  p.flags.peerResultSaid={...(p.flags.peerResultSaid??{}),[said.resultKey]:w.day};
}
