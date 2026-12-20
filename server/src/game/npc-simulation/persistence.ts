import { currentTransactionContext } from '../../db/driver.ts';
import { acquireSimulationWrite, readSimulationSave, saveSimulationLedger, type SimulationWriteTicket } from '../../db/repositories/npc-simulation-repo.ts';
import { ruleEventRow } from '../../db/repositories/event-repo.ts';
import type { SimulationHostPort } from './host.ts';

/** Runtime supplies its original world-snapshot atomic wrapper and persistBatch publisher.
 * This factory does not open a nested transaction, initialize a world or enable a clock.
 */
export function createPersistentSimulationPort(epoch:string, runtime:Pick<SimulationHostPort,'atomic'|'publish'|'actions'>):SimulationHostPort {
  let active=false,ticket:SimulationWriteTicket|undefined;
  return {
    atomic<T>(fn:()=>T):T {
      if(fn.constructor.name==='AsyncFunction')throw Error('async_simulation_transaction');
      if(active)throw Error('simulation_reentrant_transaction');
      return runtime.atomic(()=>{
        currentTransactionContext();active=true;ticket=undefined;
        try{return fn();}finally{active=false;ticket=undefined;}
      });
    },
    load(){
      if(active){const acquired=acquireSimulationWrite(epoch);ticket=acquired.ticket;return acquired.save.ledger;}
      const saved=readSimulationSave();
      if(!saved||saved.epoch!==epoch)throw Error('simulation_world_changed');
      return saved.ledger;
    },
    save(ledger){if(!active||!ticket)throw Error('simulation_load_required');saveSimulationLedger(ticket,ledger);ticket=undefined;},
    publish(events){if(!active||!ticket)throw Error('simulation_load_required');currentTransactionContext();return runtime.publish(events);},
    eventRow:ruleEventRow,
    ...(runtime.actions?{actions:{
      check(config,c,ledger){if(!active||!ticket)throw Error('simulation_load_required');currentTransactionContext();return runtime.actions!.check(config,c,ledger);},
      execute(config,c,ledger){if(!active||!ticket)throw Error('simulation_load_required');currentTransactionContext();return runtime.actions!.execute(config,c,ledger);},
    } satisfies NonNullable<SimulationHostPort['actions']>}:{}),
  };
}
