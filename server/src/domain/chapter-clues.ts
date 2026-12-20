import type { Action, GameEvent, GameState, Player, WorldState } from './types.ts';
import { CHAPTER_CLUE_SOURCES, parseChapterClues, type ChapterClueId } from './chapter-clue-record.ts';
import { FACTS } from './data/facts.ts';
import { wishlineNodeDef } from './data/wishline.ts';
import { playerSectConfig } from './sect-economy.ts';
import { npcDefOf } from './npc-registry.ts';
import { isAsleep } from './npc-schedule.ts';

type Source = typeof CHAPTER_CLUE_SOURCES[number];
const sourceOf = (factId: string) => CHAPTER_CLUE_SOURCES.find(s => s.factId === factId);
const chosen = (p: Player, s: Source) => p.flags.chapter2?.wishline?.[s.line]?.[s.step - 1] === s.choice;
function ledgerFor(p: Player, sid: string) {
  const r = parseChapterClues(p.flags.chapter2?.clues);
  return r && !r.blocked && r.ownerId === p.id && r.sectId === sid ? r : undefined;
}
/** New scoped read contract. Old unscoped playerKnowsFact/24-slot semantics are unchanged. */
export function playerKnowsChapterClue(p: Player, sectId: string, factId: string, minConfidence = 0.9): boolean {
  const cfg = playerSectConfig(p), s = sourceOf(factId);
  return !!cfg && cfg.id === sectId && !!s && Number.isFinite(minConfidence) && minConfidence <= 0.9 && minConfidence >= 0 && chosen(p,s) && !!ledgerFor(p,sectId)?.receipts[s.factId];
}
/** Whitelisted personal projection: never sends owner, source event IDs or unearned facts. */
export function chapterClueView(p: Player): Array<{ title: string; text: string }> {
  const cfg = playerSectConfig(p); if (!cfg) return [];
  return CHAPTER_CLUE_SOURCES.filter(s => playerKnowsChapterClue(p,cfg.id,s.factId)).map(s => ({ title: wishlineNodeDef(s.node)!.title, text: FACTS[s.factId]!.desc }));
}
/** Checked BEFORE an irreversible choice/cost. A sealed or transplanted record cannot be silently reset. */
export function chapterClueRefusal(p: Player, factId: string): string {
  const cfg = playerSectConfig(p), s = sourceOf(factId);
  if (!cfg || !s) return '这条线索暂不能核实。';
  const r = parseChapterClues(p.flags.chapter2?.clues);
  if (r && (r.blocked || r.ownerId !== p.id || r.sectId !== cfg.id)) return '旧线索的归属尚待核实，暂不能改记。';
  if (!r && Object.keys(p.flags.chapter2?.accounts??{}).some(id=>id!==cfg.id)) return '旧线索的归属尚待核实，暂不能改记。';
  return '';
}
/** Bind only unambiguous new/single-sect progress; never migrate a receipt on read or change its owner. */
export function bindChapterClueOrigin(p:Player):void {
  const cfg=playerSectConfig(p);if (!cfg || p.flags.chapter2?.clues || Object.keys(p.flags.chapter2?.accounts??{}).some(id=>id!==cfg.id)) return;
  (p.flags.chapter2??={}).clues={version:1,ownerId:p.id,sectId:cfg.id,receipts:{}};
}
const signature = (e: GameEvent) => JSON.stringify([e.t,e.text,e.actor,e.npcId,e.loc,e.audience,e.memo]);
type Proof = { world: WorldState; playerId: string; sectId: string; source: Source; npcId: string; loc: string; tick: number; mode: 'choice'|'review'; signature: string };
const proofs = new WeakMap<GameEvent, Proof>();
export function rememberChapterClue(s: GameState, e: GameEvent, factId: string, mode: Proof['mode']): void {
  const cfg = playerSectConfig(s.player), source = sourceOf(factId);
  if (!cfg || !source || chapterClueRefusal(s.player,factId) || !chosen(s.player,source) || cfg.wishline?.[source.line] !== e.npcId || e.actor !== s.player.id || e.loc !== s.player.loc || e.audience !== 'self' || e.presentation) throw Error('chapter_clue_invalid_source');
  proofs.set(e,{ world:s.world, playerId:s.player.id, sectId:cfg.id, source, npcId:e.npcId!, loc:s.player.loc, tick:s.world.tick, mode, signature:signature(e) });
}
/** Only committed original rule events authorize receipts; runtime calls this inside the existing transaction. */
export function materializeChapterClues(w: WorldState,p: Player,action: Action,events: readonly GameEvent[],ids: readonly number[]): boolean {
  if (events.length !== ids.length) throw Error('chapter_clue_event_ids_mismatch');
  let changed = false;
  events.forEach((event,i) => {
    const proof=proofs.get(event); if (!proof) return;
    const expected=proof.mode==='choice'?`wishline:${proof.source.node}:${proof.source.choice}`:`wishline_review:${proof.source.node}`;
    if (proof.world!==w || proof.signature!==signature(event) || event.presentation || action.type!=='talk' || action.id!==proof.npcId || action.name!==expected || p.id!==proof.playerId || playerSectConfig(p)?.id!==proof.sectId || !chosen(p,proof.source) || chapterClueRefusal(p,proof.source.factId) || !Number.isSafeInteger(ids[i]) || ids[i]!<1) throw Error('chapter_clue_invalid_source');
    const r=ledgerFor(p,proof.sectId)??{version:1 as const,ownerId:p.id,sectId:proof.sectId,receipts:{}};
    if (r.receipts[proof.source.factId]) return;
    r.receipts[proof.source.factId]={eventId:ids[i]!,npcId:proof.npcId,loc:proof.loc,tick:proof.tick,mode:proof.mode};
    p.flags.chapter2!.clues=parseChapterClues(r)!;changed=true;
  });
  return changed;
}
function reviewable(s: GameState, source: Source): boolean {
  const p=s.player,cfg=playerSectConfig(p),id=cfg?.wishline?.[source.line],st=id&&s.world.npc[id];
  if (!cfg || !id || !st || st.departed || st.loc!==p.loc || !npcDefOf(s.world,id) || isAsleep(s.world,id) || p.hp<=0 || p.realm<source.step || p.flags.battle || p.flags.journey || p.flags.encounter || p.flags.secretRealm?.run || !chosen(p,source) || chapterClueRefusal(p,source.factId) || ledgerFor(p,cfg.id)?.receipts[source.factId]) return false;
  // Legacy wishline has no historical sect binding. Only an unambiguous single account can be reverified.
  if (!p.flags.chapter2?.clues) {
    const accounts=Object.keys(p.flags.chapter2?.accounts??{});
    if (p.flags.chapter2?.sectId!==cfg.id || accounts.length!==1 || accounts[0]!==cfg.id) return false;
  }
  return true;
}
export function chapterClueReviewRows(p:Player,w:WorldState) {
  const cfg=playerSectConfig(p);if (!cfg) return [];
  return CHAPTER_CLUE_SOURCES.filter(source=>reviewable({player:p,world:w},source)).map(source=>({
    npcId:cfg.wishline![source.line],name:'wishline_review:'+source.node,label:'复核旧线索：'+wishlineNodeDef(source.node)!.title,
    line:'旧事复核',submission:false,canTalk:true,reason:'',costLabel:'不重选、不重复领取所得',detail:'与同门当面核对已做过的选择，留存这条线索。'
  }));
}
export function handleChapterClueReview(s:GameState,events:GameEvent[],npcId:string,name?:string):boolean|undefined {
  if (!name?.startsWith('wishline_review:')) return undefined;
  const source=CHAPTER_CLUE_SOURCES.find(row=>name==='wishline_review:'+row.node),cfg=playerSectConfig(s.player);
  if (!source || cfg?.wishline?.[source.line]!==npcId || !reviewable(s,source)) {
    events.push({t:'sys',text:'这件旧事此刻无法当面核实。',actor:s.player.id,loc:s.player.loc,audience:'self'});return false;
  }
  const event:GameEvent={t:'say',text:'核对过旧事：'+FACTS[source.factId]!.desc+' 这条线索已单独记下；不补记当年的出力，也不重发所得。',speaker:npcDefOf(s.world,npcId)!.name,npcId,actor:s.player.id,loc:s.player.loc,audience:'self'};
  rememberChapterClue(s,event,source.factId,'review');events.push(event);return true;
}
