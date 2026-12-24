import { getDb } from '../db/driver.ts';
import { randomUUID } from 'node:crypto';
import { appendEventsWithIds } from '../db/repositories/event-repo.ts';
import { maySendLetter, progressOf, rememberEntry } from '../db/repositories/llm-world-state-repo.ts';
import { knowsNpc } from '../domain/acquaintance.ts';
import { npcDefOf } from '../domain/npc-registry.ts';
import { dossierOf } from '../domain/npc-identity.ts';
import { relationOf } from '../domain/relations.ts';
import { isNpcAliveAt } from '../domain/personality.ts';
import { honorificGuidanceOf, npcAgeProfileOf, playerAgeViewOf } from '../domain/age-lifespan.ts';
import { recordBondLedgerInTx } from './npc-bonds.ts';
import type { GameEvent, Player, WorldState } from '../domain/types.ts';

// 书信是规则生成的私人事件。只承认实际交谈和已有交情，不编造到访、临终或赠礼。
export function deliverLetter(p: Player, w: WorldState): void {
  if (!maySendLetter(p.id, w.day)) return;
  const known = Object.keys(p.flags.talked).filter(id => p.flags.talked[id]! > 0 && knowsNpc(p,id) && isNpcAliveAt(w,id) && !w.npc[id]!.departed
    && w.npc[id]!.loc !== p.loc && relationOf(w.npc[id]!,p.id).score >= 1)
    .sort((a,b) => relationOf(w.npc[b]!,p.id).score - relationOf(w.npc[a]!,p.id).score || a.localeCompare(b));
  for (const sender of known) {
    const npc = npcDefOf(w,sender);
    if (!npc || !maySendLetter(p.id,w.day,sender)) continue;
    const progress = progressOf(p.id,w.tick);
    const words = {
      wander:'远路上若见着有趣的事，留几件回来讲给我听。', cultivate:'修行要紧，也记得按时吃饭，天冷添衣。',
      sword:'练剑久了，手腕也该歇歇。回来让我看看你的剑。', alchemy:'采药别独自下险崖。天色一暗就回头吧。',
      sect:'拜师看缘分，也要看那人待门下弟子如何。', trade:'行商在外，账本收好，夜路结伴。',
      outlaw:'你向来胆大，遇事也留条退路。'
    };
    const title = npc.name + '的来信';
    const pAge = playerAgeViewOf(p, w.day);
    const nAge = npcAgeProfileOf(w, sender, npc.realm);
    const honor = honorificGuidanceOf({
      npcAge: nAge.ageYears,
      npcRealm: npc.realm,
      playerAge: pAge.ageYears,
      playerRealm: p.realm,
      playerGender: p.flags.demographics?.gender
    });
    const ageLine = !nAge.isCultivator && (nAge.lifeStage === 'elder' || nAge.lifeStage === 'twilight')
      ? `我这把年纪，经不起折腾，倒盼着${honor.npcCallsPlayer}顺遂安康。`
      : pAge.worldYearsElapsed >= 1
        ? `转眼又过数载光阴，不知${honor.npcCallsPlayer}近来可还安好。`
        : '';
    const dossier = dossierOf(w, sender);
    const obsessionLine = dossier?.obsession ? `近来我仍惦记着${dossier.obsession}，倒也算有个奔头。` : '';
    const body = `${honor.npcCallsPlayer}见字如晤。\n上回与你说话，临别时忘了嘱咐一句。` + words[progress.aspiration] +
      (obsessionLine ? '\n' + obsessionLine : '') +
      (ageLine ? '\n' + ageLine : '') +
      '\n下次若路过，进来坐坐。\n\n' + npc.name;
    const factId = appendEventsWithIds(w,[{t:'sys',actor:p.id,loc:p.loc,audience:'self',memo:true,
      text:'你收到一封旧识寄来的信，落款是' + npc.name + '。'}]).ids[0]!;
    rememberEntry(p.id,{id:'mail_'+randomUUID(),day:w.day,tick:w.tick,title,body,sender,factId,playerAge:pAge.ageYears});
    break;
  }
}

/** 只在本人拆信后与寄件人实际重逢时触发，信中的话取自当时的信，不使用当前志向重写。 */
export function reunionAfterLetter(p:Player,w:WorldState,id:string):GameEvent|undefined {
  if(!knowsNpc(p,id) || !isNpcAliveAt(w,id,p.loc) || w.npc[id]?.departed) return;
  const row=getDb().prepare(`SELECT entry_id,body,fact_id FROM player_chronicle AS m
    WHERE player_id=? AND sender_id=? AND kind='letter' AND opened=1
      AND NOT EXISTS (SELECT 1 FROM player_chronicle r WHERE r.player_id=m.player_id
        AND r.entry_id='reunion_'||m.entry_id) LIMIT 1`).get(p.id,id);
  const name=npcDefOf(w,id)?.name;
  if(!row || !name) return;
  const line=String(row.body).split('\n')[1]?.split('一句。')[1]?.split('。')[0];
  const text=relationOf(w.npc[id]!,p.id).score>0
    ? name+'看见你，搁下手里的活。「信收着了？'+(line?'我在信上说，'+line+'。':'')+'这一路可还好？」'
    : '你认出了写信给你的'+name+'。这回见面，你们谁也没提那封信。';
  return {t:'sys',text,actor:p.id,audience:'self',loc:p.loc,causeEventId:Number(row.fact_id),memo:true};
}

export function recordReunion(p:Player,w:WorldState,id:string,event:GameEvent,factId:number):void {
  const row=getDb().prepare("SELECT entry_id FROM player_chronicle WHERE player_id=? AND fact_id=? AND kind='letter'")
    .get(p.id,event.causeEventId!);
  if(!row || !factId) throw Error('missing_reunion_evidence');
  rememberEntry(p.id,{id:'reunion_'+row.entry_id,tick:w.tick,day:w.day,title:'重逢 · '+npcDefOf(w,id)!.name,
    body:event.text,eventType:'reunion',subjectId:id,factId,playerAge:playerAgeViewOf(p,w.day).ageYears});
  const score=relationOf(w.npc[id]!,p.id).score;
  recordBondLedgerInTx(w,{playerId:p.id,npcId:id,eventKind:'reunion',delta:0,scoreBefore:score,scoreAfter:score,
    reason:'拆信后重逢',factEventId:factId,idempotencyKey:'bond_reunion_'+row.entry_id});
}
