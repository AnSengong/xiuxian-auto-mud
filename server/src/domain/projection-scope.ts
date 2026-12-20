import type {Player} from './types.ts';

interface ProjectionScope { player: Player; readOnly:boolean; values: Map<symbol, unknown> }
let current: ProjectionScope | undefined;

/** One synchronous read projection only. Nothing survives its return, throw, or a nested projection. */
export function withProjectionScope<T>(player: Player, read: () => T, readOnly=false): T {
  const previous = current;
  current = {player, readOnly, values: new Map()};
  try {
    const result = read();
    if (result instanceof Promise) throw new TypeError('projection_scope_must_be_synchronous');
    return result;
  } finally { current = previous; }
}

/** Outside buildSnapshot the original checks always run; no player state is cached across requests. */
export function memoInProjection<T>(player: object, key: symbol, read: () => T): T | undefined {
  if (!current || current.player !== player) return undefined;
  if (!current.values.has(key)) current.values.set(key, read());
  return current.values.get(key) as T;
}

/** Repository reads may share only the authenticated owner of this synchronous projection. */
export function memoForProjectionOwner<T>(ownerId:string,key:symbol,read:()=>T):T|undefined {
  if(!current||current.player.id!==ownerId)return undefined;
  return memoInProjection(current.player,key,read);
}

/** A synchronous batch of reads can use its existing owner's scope. */
export function inProjectionScope<T>(player:Player,read:()=>T):T {
  return current?.player===player?read():withProjectionScope(player,read);
}

/** Only Runtime's write-barred assembly may reuse mutable player inputs for this call. */
export function memoInReadOnlyProjection<T>(player:object,key:symbol,read:()=>T):T|undefined {
  return current?.readOnly?memoInProjection(player,key,read):undefined;
}
export function memoForReadOnlyProjectionOwner<T>(ownerId:string,key:symbol,read:()=>T):T|undefined {
  return current?.readOnly?memoForProjectionOwner(ownerId,key,read):undefined;
}
