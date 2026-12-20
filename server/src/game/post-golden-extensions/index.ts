import {executeChapter,chapterSections} from './chapter.ts';
import {executeM5,m5Sections,activeM5Team} from './m5.ts';
import {maintainM5 as maintainOriginalM5} from './m5.ts';
import {executeForge,forgeSections,maintainForge} from './forge.ts';
export function maintainM5(tx:TransactionContext,w:WorldState,now:number){maintainOriginalM5(tx,w,now);maintainForge(tx,w);}
export {activeM5Team} from './m5.ts';
import type {Player,WorldState,GameState,Action,GameEvent} from '../../domain/types.ts';
import {createHash} from 'node:crypto';
import type {TransactionContext} from '../../db/driver.ts';
import type {PgxExtensionRequest} from '../../domain/post-golden-extension-action.ts';
import type {PgxView} from '../../shared/post-golden-view.ts';
import {executeHiddenService,hiddenServiceSections} from './hidden-services.ts';
import {executeFortune,fortuneSections,fortuneBusy} from './fortune.ts';
import {meetsStageRequirement} from '../../domain/cultivation/stage-access.ts';
import {executeDungeon,dungeonSections,activeDungeon} from './dungeons.ts';
import {incidentSections,executePgxIncident} from './world.ts';
import {executeCompetition,executeCompetitionAccess,competitionSections,activeCompetition} from './competitions.ts';
export {maintainPgxCompetitions} from './competitions.ts';
export function pgxExtensionBusy(p:Player):boolean{try{if(!meetsStageRequirement(p,{realm:'golden',layer:1})&&!p.loc.startsWith('pgx_')&&!p.flags.pgxWorkflows)return false;return !!activeM5Team(p)||!!activeDungeon(p)||!!activeCompetition(p)||fortuneBusy(p);}catch{return true;}}
export function executePgxExtension(tx:TransactionContext,s:GameState,q:PgxExtensionRequest,a:Action,emit:(text:string|readonly GameEvent[])=>readonly number[]){
  if(q.kind==='forging'||q.kind==='forge_competition'){if(activeM5Team(s.player)||activeDungeon(s.player)||activeCompetition(s.player)||fortuneBusy(s.player))throw Error('pgx_instance_busy');return executeForge(tx,s,q,a,emit);}
  if(q.kind==='craft_competition'||q.kind==='team_competition'){if(activeDungeon(s.player)||activeCompetition(s.player)||fortuneBusy(s.player))throw Error('pgx_instance_busy');return executeM5(tx,s,q,a,emit);}
  if(q.kind==='chapter_support')return executeChapter(tx,s,q,a,emit);
  if(q.kind==='incident')throw Error('incident_requires_original_transaction');
  if(q.kind==='fortune'){if(activeDungeon(s.player)||activeCompetition(s.player))throw Error('pgx_instance_busy');return executeFortune(tx,s,q,a,emit);}
  if(fortuneBusy(s.player)||activeDungeon(s.player)&&q.kind!=='dungeon')throw Error('pgx_instance_busy');
  if(q.kind==='hidden_service'){if(fortuneBusy(s.player)||activeCompetition(s.player))throw Error('pgx_instance_busy');return executeHiddenService(tx,s,q,a,emit);}
  if(q.kind==='dungeon')return executeDungeon(tx,s,q,a,emit);
  if(activeDungeon(s.player))throw Error('pgx_instance_busy');
  if(q.kind==='competition_access')return executeCompetitionAccess(tx,s,q,a,emit);
  if(q.kind==='competition')return executeCompetition(tx,s,q,a,emit);throw Error('invalid_request');
}
export function extendPgxView(p:Player,w:WorldState,view:PgxView|undefined):PgxView|undefined{
  // A character with no higher-stage career must not enumerate other people's archives.
  // Existing PGX careers and return locations continue through the recovery projections.
  if(!meetsStageRequirement(p,{realm:'golden',layer:1})&&!p.loc.startsWith('pgx_')&&!p.flags.pgxWorkflows)return view;
  const sections:import('../../shared/post-golden-view.ts').PgxSectionView[]=[];
  for(const [index,collect]of [dungeonSections,competitionSections,m5Sections,chapterSections,incidentSections,fortuneSections,hiddenServiceSections,forgeSections].entries())try{sections.push(...collect(p,w));}catch(error){
    console.warn('[pgx-view]',index,error instanceof Error?error.message:String(error));sections.push({key:'pgx_sealed_'+index,kind:'receipt',title:'既有记录待核对',summary:'记录版本或凭据暂时无法核验，原记录已保留。',state:'recovery_only',stateText:'暂不能继续办理',detailLines:[],actions:[],clock:null,sourceReceiptId:null});
  }if(!sections.length)return view;
  const priority=(s:import('../../shared/post-golden-view.ts').PgxSectionView)=>s.state==='in_progress'?0:s.actions.some(a=>a.enabled)?1:s.state==='recovery_only'?2:3;sections.sort((a,b)=>priority(a)-priority(b));
  return {version:1,viewRevision:'pgx_view_'+createHash('sha256').update(JSON.stringify([view?.viewRevision,sections])).digest('hex'),sections:[...(view?.sections??[]),...sections]};
}
