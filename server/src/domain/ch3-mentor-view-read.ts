import type {WorldState} from './types.ts';

// This scope is used only by the synchronous, read-only school panel projection.
// Execution/planning outside that projection always re-read and revalidate state.
let scope: {world:WorldState; values:Map<string,unknown>; pairs:Map<unknown,Map<unknown,unknown>>} | undefined;
export function withMentorViewRead<T>(world:WorldState,read:()=>T):T {
 const previous=scope;
 if(previous?.world===world)return read();
 scope={world,values:new Map(),pairs:new Map()};
 try{return read();}finally{scope=previous;}
}
/** Identity-keyed validation reuse, restricted to the same synchronous read scope. */
export function mentorViewReadPair<T>(left:unknown,right:unknown,read:()=>T):T {
 if(!scope)return read();
 let values=scope.pairs.get(left);
 if(values?.has(right))return values.get(right) as T;
 const value=read();
 if(!values){values=new Map();scope.pairs.set(left,values);}
 values.set(right,value);return value;
}
export function mentorViewRead<T>(world:WorldState,key:string,read:()=>T):T {
 const current=scope?.world===world?scope:undefined;
 if(!current)return read();
 if(current.values.has(key))return current.values.get(key) as T;
 const value=read();current.values.set(key,value);return value;
}
