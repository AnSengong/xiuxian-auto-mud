/** Closed PGX intent branch. Runtime supplies authenticated state; this never performs IO. */
import type {Action,ActionResult,GameState} from '../types.ts';
import {pgxExtensionAction} from '../post-golden-extension-action.ts';
import {parsePgxIdentityRequest} from '../sect-affiliation.ts';
export function pgxIdentityAction(state:GameState,action:Action):ActionResult{
  if(Reflect.ownKeys(action).some(k=>k!=='type'&&k!=='pgx')||action.type!=='pgx')return {ok:false,error:'invalid_request',events:[]};
  if(action.pgx?.kind!=='identity')return pgxExtensionAction(state,action);
  const r=parsePgxIdentityRequest(action.pgx);if(!r.ok)return {ok:false,error:'invalid_request',events:[]};
  if(!state.pgxIdentity||state.pgxIdentity.ownerId!==state.player.id)return {ok:false,error:'pgx_unavailable',events:[]};
  return state.pgxIdentity.execute(r.value);
}
