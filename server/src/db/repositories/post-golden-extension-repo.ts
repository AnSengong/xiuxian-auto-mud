import {isReadProjection} from '../driver.ts';
const decodedExtensions=new WeakMap<object,Map<string,{raw:string;doc:ExtensionDocument<unknown>}>>();
function freezeDocument<T>(v:T):T {if(v&&typeof v==='object'){for(const child of Object.values(v))freezeDocument(child);Object.freeze(v);}return v;}
import {readProjectionGet,readProjectionAll} from '../driver.ts';
/** Versioned, checked world_meta documents. All writes join the caller's original transaction. */
import {createHash} from 'node:crypto';
import {getDb,assertTransactionContext,type TransactionContext} from '../driver.ts';
import {factDef} from '../../domain/data/facts.ts';
import {serializeStoredFact,parseStoredFact} from '../../domain/facts.ts';
const digest=(s:string)=>createHash('sha256').update(s).digest('hex');
function key(world:string,owner:string,kind:string,id:string):string{
  if(![world,owner,kind,id].every(x=>typeof x==='string'&&x.length>0&&x.length<=192))throw Error('invalid_extension_scope');
  return 'pgx_extension:v1:'+digest(JSON.stringify([world,owner,kind,id]));
}
export interface ExtensionDocument<T>{version:1;worldId:string;ownerId:string;kind:string;id:string;revision:number;value:T}
export function loadExtension<T>(world:string,owner:string,kind:string,id:string):ExtensionDocument<T>|undefined{
  const row=readProjectionGet('SELECT value FROM world_meta WHERE key=?',key(world,owner,kind,id)) as {value:string}|undefined;if(!row)return;
  let cache:Map<string,{raw:string;doc:ExtensionDocument<unknown>}>|undefined;const idKey=key(world,owner,kind,id);
  if(isReadProjection()){cache=decodedExtensions.get(getDb());if(!cache){cache=new Map();decodedExtensions.set(getDb(),cache);}const prior=cache.get(idKey);if(prior?.raw===row.value)return prior.doc as ExtensionDocument<T>;}
  try{const saved=JSON.parse(row.value),doc=saved.document as ExtensionDocument<T>;
    if(saved.version!==1||digest(JSON.stringify(doc))!==saved.sha256||doc.version!==1||doc.worldId!==world||doc.ownerId!==owner||doc.kind!==kind||doc.id!==id||!Number.isSafeInteger(doc.revision)||doc.revision<0)throw Error();
    if(cache&&row.value.length<=65536){if(cache.size>=256)cache.delete(cache.keys().next().value!);freezeDocument(doc);cache.set(idKey,{raw:row.value,doc});}return doc;
  }catch{throw Error('extension_sealed');}
}
export function saveExtension<T>(tx:TransactionContext,scope:{worldId:string;ownerId:string;kind:string;id:string},expected:number|null,value:T):ExtensionDocument<T>{
  assertTransactionContext(tx);const old=loadExtension<T>(scope.worldId,scope.ownerId,scope.kind,scope.id);
  if((old?.revision??null)!==expected)throw Error('stale');
  const document:ExtensionDocument<T>={version:1,...scope,revision:(old?.revision??-1)+1,value},payload=JSON.stringify({version:1,document,sha256:digest(JSON.stringify(document))}),k=key(scope.worldId,scope.ownerId,scope.kind,scope.id);
  if(old){const prior=readProjectionGet('SELECT value FROM world_meta WHERE key=?',k) as {value:string};
    if(Number(getDb().prepare('UPDATE world_meta SET value=? WHERE key=? AND value=?').run(payload,k,prior.value).changes)!==1)throw Error('stale');
  }else getDb().prepare('INSERT INTO world_meta(key,value) VALUES(?,?)').run(k,payload);
  return document;
}

/** Background scheduling includes offline eligible owners; it never fabricates a witness. */
export function pgxPlayerIds():string[]{return (readProjectionAll('SELECT id FROM players ORDER BY id') as {id:string}[]).map(r=>r.id);}
export function recordPgxPublicFact(tx:TransactionContext,id:string,tick:number):void{
  assertTransactionContext(tx);const def=factDef(id);if(!def||def.kind!=='stored'||def.visibility!=='public'||!Number.isSafeInteger(tick)||tick<0)throw Error('invalid_public_fact');
  getDb().prepare('INSERT INTO world_meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run('fact:'+id,serializeStoredFact({truth:true,since:tick}));
}

export function pgxPublicFactTruth(id:string):boolean{return parseStoredFact((readProjectionGet('SELECT value FROM world_meta WHERE key=?','fact:'+id) as {value:string}|undefined)?.value)?.truth===true;}
