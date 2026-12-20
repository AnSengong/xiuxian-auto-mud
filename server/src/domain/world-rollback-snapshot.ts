import {serialize, deserialize} from 'node:v8';
import type {WorldState} from './types.ts';

// Published knowledge versions are immutable: replace arrays/entries on every write.
// capture certifies and freezes versions; unknown shapes retain the full V8 fallback.
// Never mutate knowledge in place, including nested origin/sourceRef/heardFrom values.
const immutable = new WeakSet<object>();
function plain(value: object): boolean {
  const proto=Object.getPrototypeOf(value);
  return Array.isArray(value) ? proto===Array.prototype : proto===Object.prototype;
}
function certify(value: unknown): boolean {
  const seen=new Set<object>();
  function inspect(v: any): boolean {
    if(!v || typeof v!=='object')return typeof v!=='function' && typeof v!=='symbol';
    if(immutable.has(v)||seen.has(v))return true;
    if(!plain(v)||Object.getOwnPropertySymbols(v).length)return false;
    seen.add(v);
    for(const d of Object.values(Object.getOwnPropertyDescriptors(v))) {
      if(!('value' in d)||!inspect(d.value))return false;
    }
    return true;
  }
  if(!inspect(value))return false;
  for(const v of seen){Object.freeze(v);immutable.add(v);}
  return true;
}
export class ReusableKnowledgeSnapshot {
  data: Buffer;
  values: object[];
  constructor(data: Buffer, values: object[]) {this.data=data;this.values=values;}
}
export function captureKnowledgeSnapshot(world: WorldState): Buffer | ReusableKnowledgeSnapshot {
  for(const st of Object.values(world.npc)) {
    if(st.knowledge!==undefined && !certify(st.knowledge))return serialize(world);
  }
  const seen=new Map<object,any>(), external=new Map<object,object>();
  const tokens: object[]=[], values: object[]=[];
  let unsupported=false;
  function project(v: any): any {
    if(!v||typeof v!=='object')return v;
    if(immutable.has(v)) {
      let token=external.get(v);
      if(!token){token={};external.set(v,token);tokens.push(token);values.push(v);}
      return token;
    }
    if(seen.has(v))return seen.get(v);
    const proto=Object.getPrototypeOf(v);
    if(!plain(v)&&proto!==null){unsupported=true;return undefined;}
    // Only serialized bytes escape: null prototypes bypass inherited setters;
    // V8 restores the same ordinary object/array shapes as the prior projection.
    const array=Array.isArray(v),copy:any=array?new Array(v.length):Object.create(null);if(array)Object.setPrototypeOf(copy,null);
    seen.set(v,copy);
    for(const key of Object.keys(v)) {
      const d=Object.getOwnPropertyDescriptor(v,key)!;
      if(!('value' in d)){unsupported=true;return undefined;}
      copy[key]=project(d.value);
    }
    return copy;
  }
  const projected=project(world);
  return unsupported?serialize(world):new ReusableKnowledgeSnapshot(serialize([projected,tokens]),values);
}
export function restoreKnowledgeSnapshot(snapshot: ReusableKnowledgeSnapshot): WorldState {
  const [root,tokens]=deserialize(snapshot.data);
  const external=new Map<object,object>(tokens.map((v:object,i:number)=>[v,snapshot.values[i]!]));
  const seen=new Set<object>();
  function restore(v:any):any {
    if(!v||typeof v!=='object')return v;
    if(external.has(v))return external.get(v);
    if(seen.has(v))return v;
    seen.add(v);
    for(const key of Object.keys(v))v[key]=restore(v[key]);
    return v;
  }
  return restore(root) as WorldState;
}
