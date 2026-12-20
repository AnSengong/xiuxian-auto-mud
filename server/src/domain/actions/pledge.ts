import { registerAction } from '../action-kernel.ts';
for (const type of ['pledge_confirm','pledge_cancel'] as const) {
  registerAction(type,(state,events,action)=>{
    const error=state.pledgeAction?.(action,events) ?? (state.pledgeAction?undefined:'pledge_unavailable');
    if(error)throw new Error(error);
  });
}
