import type {WorldState} from '../types.ts';
/** Explicit Runtime assembly owns only authored pilot actors. Default preserves original movement. */
let owns:(world:WorldState,id:string)=>boolean=()=>false;
export function setSimulationMovementOwner(owner:((world:WorldState,id:string)=>boolean)|null):void{owns=owner??(()=>false);}
export function simulationOwnsMovement(world:WorldState,id:string):boolean{return owns(world,id);}
