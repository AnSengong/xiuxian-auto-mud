import { randomUUID } from 'node:crypto';
import { getDb, currentTransactionContext, type TransactionContext } from '../driver.ts';
import type { SimulationLedger } from '../../domain/npc-simulation/lifecycle.ts';
import { emptyLedger, parseLedger } from '../../domain/npc-simulation/state.ts';
import { frozen, positive, record } from '../../domain/npc-simulation/shape.ts';
import { assertCompletionRetention } from '../../domain/npc-simulation/compaction.ts';

export const NPC_SIMULATION_META_KEY='npc_simulation:v1';
export interface SimulationSave {readonly version:1;readonly epoch:string;readonly sequence:number;readonly ledger:SimulationLedger}
export interface SimulationWriteTicket {readonly kind:'npc_simulation_write'}
const tickets=new WeakMap<SimulationWriteTicket,{tx:TransactionContext;raw:string;save:SimulationSave;epoch:string;sequence:number;used:boolean}>();
// One exact-byte decoded entry. Every read still reads SQLite, including after rollback/reset.
let decoded:{raw:string;save:SimulationSave}|undefined;
function rawSave():string|null {
  const row=getDb().prepare('SELECT value FROM world_meta WHERE key = ?').get(NPC_SIMULATION_META_KEY) as {value:string}|undefined;
  return row?.value??null;
}
function decode(raw:string):SimulationSave {
  if(decoded?.raw===raw)return decoded.save;
  const v:unknown=JSON.parse(raw);
  if(!record(v,['version','epoch','sequence','ledger'])||v.version!==1||typeof v.epoch!=='string'
    ||!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(v.epoch)||!positive(v.sequence))throw Error('invalid_simulation_save');
  const l=parseLedger(v.ledger);if(!l.ok)throw Error('invalid_simulation_ledger:'+l.reason);
  const save:SimulationSave=Object.freeze({version:1,epoch:v.epoch,sequence:v.sequence,ledger:l.value});
  decoded={raw,save};return save;
}
/** Read is inert; unknown/corrupt bytes throw and are never repaired by overwriting. */
export function readSimulationSave():SimulationSave|null {const raw=rawSave();return raw===null?null:decode(raw);}
/** Called only by the original explicit world reset, in its world-save transaction. */
export function clearSimulationForWorldReset():void {
  currentTransactionContext();
  if(readSimulationSave()===null)return;
  getDb().prepare('DELETE FROM world_meta WHERE key = ?').run(NPC_SIMULATION_META_KEY);
}
/** Explicit bootstrap operation inside the original world transaction. Never called by load. */
export function initializeSimulationSave():SimulationSave {
  currentTransactionContext();const old=readSimulationSave();if(old)return old;
  const value:SimulationSave={version:1,epoch:randomUUID(),sequence:1,ledger:emptyLedger()};
  getDb().prepare('INSERT INTO world_meta(key,value) VALUES (?,?)').run(NPC_SIMULATION_META_KEY,JSON.stringify(value));
  return frozen(value);
}
export function acquireSimulationWrite(epoch:string):{save:SimulationSave;ticket:SimulationWriteTicket} {
  const tx=currentTransactionContext(),raw=rawSave();if(raw===null)throw Error('simulation_not_initialized');
  const save=decode(raw);if(save.epoch!==epoch)throw Error('simulation_world_changed');
  const ticket=Object.freeze({kind:'npc_simulation_write' as const});
  tickets.set(ticket,{tx,raw,save,epoch,sequence:save.sequence,used:false});return {save,ticket};
}
export function saveSimulationLedger(ticket:SimulationWriteTicket,ledger:SimulationLedger):void {
  const t=tickets.get(ticket);
  if(!t||t.used||t.tx!==currentTransactionContext())throw Error('invalid_simulation_ticket');
  t.used=true;
  const parsed=parseLedger(ledger);if(!parsed.ok)throw Error('invalid_simulation_ledger');
  const previous=t.save;
  if(parsed.value.lastTick<previous.ledger.lastTick||parsed.value.serial<previous.ledger.serial
    ||(parsed.value.lastPulseTick??-1)<(previous.ledger.lastPulseTick??-1)
    ||parsed.value.ruleRevision!==previous.ledger.ruleRevision||t.sequence>=Number.MAX_SAFE_INTEGER)throw Error('simulation_regression');
  assertCompletionRetention(previous.ledger,parsed.value);
  const next:SimulationSave=Object.freeze({version:1,epoch:t.epoch,sequence:t.sequence+1,ledger:parsed.value});
  const raw=JSON.stringify(next);
  const updated=getDb().prepare('UPDATE world_meta SET value = ? WHERE key = ? AND value = ?')
    .run(raw,NPC_SIMULATION_META_KEY,t.raw);
  if(Number(updated.changes)!==1)throw Error('simulation_write_conflict');
  // If the outer transaction later rolls back, the next SQLite read has different bytes and misses.
  decoded={raw,save:next};
}
