/** Per-object, server-authenticated projection. Raw rank or save flags cannot create this permission. */
import type { Player } from './types.ts';
const permissions=new WeakMap<Player,string>();
export function cacheSchoolInnerAccess(p:Player,sectId:string,verified:boolean):void {if(verified)permissions.set(p,sectId);else permissions.delete(p);}
export function schoolInnerAccess(p:Player,sectId:string):boolean {return permissions.get(p)===sectId;}
