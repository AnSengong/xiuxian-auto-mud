/** Profile-derived definitions are lookup facades for an existing world, never author birth slots.
 * Free of registry/store dependencies so world construction cannot create an import cycle. */
const ids=new Set<string>();
export const isWorldNpcFacade=(id:string):boolean=>ids.has(id);
export function markWorldNpcFacade(id:string):void {ids.add(id);}
/** Registry transaction rollback only; restore whether the ID was a facade before installation. */
export function restoreWorldNpcFacade(id:string,wasFacade:boolean):void {if(wasFacade)ids.add(id);else ids.delete(id);}
