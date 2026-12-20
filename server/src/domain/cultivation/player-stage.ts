import {memoInProjection} from '../projection-scope.ts';
import { cultivationName, parseCultivationStage, stageFromLegacyRealm, type CultivationStage } from './stage.ts';
/** Legacy consumers stay in the 0..9 domain. New realms have one structured authority. */
export interface PlayerStageInput { realm: number; cultivation?: CultivationStage }
const PLAYER_STAGE = Symbol('player-stage');
export function playerStage(p: PlayerStageInput): CultivationStage {
  return memoInProjection(p, PLAYER_STAGE, () => readPlayerStage(p)) ?? readPlayerStage(p);
}
function readPlayerStage(p: PlayerStageInput): CultivationStage {
  const stage = p.cultivation ? parseCultivationStage(p.cultivation) : stageFromLegacyRealm(p.realm);
  if (!stage) throw new Error('invalid_player_cultivation');
  // Persisted stages remain readable when new Golden Core entry points are disabled.
  // parseCultivationStage still rejects unknown versions/realms/layers; admission belongs to the action/map gates.
  const projection = stage.realmId === 'mortal' ? 0 : stage.realmId === 'qi' ? stage.layer : 9;
  if (p.realm !== projection) throw new Error('conflicting_player_cultivation');
  return stage;
}
export function playerStageName(p: PlayerStageInput): string { return cultivationName(playerStage(p)); }
export function hasAdvancedStage(p: PlayerStageInput): boolean { return !!p.cultivation && !['mortal', 'qi'].includes(playerStage(p).realmId); }
