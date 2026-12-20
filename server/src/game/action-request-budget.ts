/** Foreground semantic allowance, measured from request admission. The remaining
 * 400ms of the 1000ms target is reserved for rules/snapshot/serialization; actual
 * complete-response latency must still be measured, not inferred from this timer. */
export interface ActionRequestBudget { readonly semanticDeadline: number }
export function createActionRequestBudget(start=performance.now()):ActionRequestBudget {
  return Object.freeze({semanticDeadline:start+600});
}
export function canAwaitActionSemantic(budget?:ActionRequestBudget):boolean {
  return !budget||performance.now()<budget.semanticDeadline;
}
/** Only a value may cross this boundary, never an action callback. A detached
 * Gateway promise keeps its original Usage/settlement lifecycle. Both rejection
 * and late success are consumed, and cannot re-enter the foreground continuation. */
export function awaitActionSemantic<T>(budget:ActionRequestBudget|undefined,invoke:()=>Promise<T>):Promise<T|undefined>{
  if(!budget)return invoke();
  const remaining=budget.semanticDeadline-performance.now();
  if(!(remaining>0))return Promise.resolve(undefined);
  return new Promise(resolve=>{
    let done=false;
    const finish=(value:T|undefined)=>{if(done)return;done=true;clearTimeout(timer);resolve(canAwaitActionSemantic(budget)?value:undefined);};
    const timer=setTimeout(()=>finish(undefined),remaining);
    try{invoke().then(finish,()=>finish(undefined));}catch{finish(undefined);}
  });
}
