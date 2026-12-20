import {registerAction} from '../action-kernel.ts';
import {parseCausalRequest} from '../ch3-causal-runtime.ts';
registerAction('causal',(s,e,a)=>{
 const q=parseCausalRequest(a.causal);
 if(!s.causalContext?.enabled||!q){e.push({t:'sys',text:'线索往来暂未开放，或选项已变化；请刷新。',audience:'self',actor:s.player.id,loc:s.player.loc});return;}
 // This is an intention only. Runtime revalidates it inside the original transaction.
 s.causalMutation=q;
});
