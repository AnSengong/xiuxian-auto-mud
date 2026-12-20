import { registerAction } from '../action-kernel.ts';
import { startBattle,runAuto } from '../battle/session.ts';
import { battleModeOf } from '../battle/attributes.ts';
import { planVisitorStart } from '../visitor-spar.ts';
import { visitorConfig,visitorLedgerOf,storeVisitorLedger,visitorContext,visitorInfo } from '../visitor-activity.ts';
registerAction('visitor_spar',(s,e,a)=>{
 const p=s.player,c=visitorConfig(a.id??''),at={loc:p.loc,actor:p.id,audience:'self' as const};
 if(!c||(p.loc!==c.outer.id&&p.loc!==c.ring.id)){e.push({t:'sys',text:'请先到公共外院了解试剑规则。',...at});return;}
 if(a.name==='info'){e.push({t:'sys',text:visitorInfo(c),...at});return;}
 if(a.name==='return'&&p.loc===c.ring.id&&!p.flags.battle){p.loc=c.outer.id;p.visited[c.outer.id]=1;e.push({t:'sys',text:'试剑未在进行，已返回'+c.outer.name+'；没有补发资源或恢复气血灵力。',...at,loc:c.outer.id});s.acted=true;return;}
 const ledger=visitorLedgerOf(p,c);
 if(a.name!=='confirm'||!ledger||a.text!==String(ledger.sequence)||a.dir!==undefined){e.push({t:'sys',text:'试剑记录或确认已变化，请刷新后查看。没有开场或扣费。',...at});return;}
 const plan=planVisitorStart(p,c,ledger,visitorContext(s,c,ledger));
 if(!plan.ok){const reasons:Record<string,string>={attendant_unavailable:'试剑执事眼下不便陪练，稍后再来。',player_unavailable:'先结束当前行程或事务再试剑。',defeated:'请先恢复气血。',cultivator_required:'入炼气后再来试剑；仍可参观外院。',invalid_ledger:'试剑记录不完整，不能重新开场。'};e.push({t:'sys',text:reasons[plan.reason]??'眼下不能试剑，请检查当前位置、境界与记录。',...at});return;}
 storeVisitorLedger(p,c,plan.nextLedger);p.loc=plan.location;p.visited[p.loc]=1;
 const rec=startBattle(s,plan.spec);rec.id=plan.battleId;
 e.push({t:'sys',text:'你确认规则，走上'+c.ring.name+'。分出胜负便收手，认输可立即返回。',loc:p.loc,actor:p.id,audience:'self'});
 s.acted=true;
 if(battleModeOf(p)==='auto')runAuto(s,e);
});
