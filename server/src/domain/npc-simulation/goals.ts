import type { PerceptionSnapshot, SimulationResult } from './contracts.ts';
import type { ActivityReceipt, RuleGoal } from './lifecycle.ts';
import { frozen } from './shape.ts';
import { isCompiled, type CompiledConfiguration } from './validation.ts';

/** A bounded plan, not the original currentGoals writer and never a task/reward. */
export function planGoals(config: CompiledConfiguration, s: PerceptionSnapshot, previous: readonly RuleGoal[]): SimulationResult<readonly RuleGoal[]> {
  if (!isCompiled(config) || previous.length > 3 || s.npcId !== config.binding.id || s.configRevision !== config.revision)
    return { ok: false, reason: 'invalid_config' };
  const dayStart = s.worldTick - s.hour;
  const goals = config.profession.goals.map((t,index) => {
    const old = previous.find(g => g.templateId === t.id && g.npcId === s.npcId && g.configRevision === config.revision
      && (t.horizon === 'long' || (g.source.kind === 'schedule' && g.source.worldDay === s.worldDay)));
    if (old) return old.status==='blocked' && old.retryAfterTick!==null && old.retryAfterTick<=s.worldTick && old.failures<2
      ? {...old,status:'active' as const,retryAfterTick:null} : old;
    return { id: 'goal_' + s.npcId + '_' + index + '_' + config.revision + '_' + (t.horizon === 'long' ? 0 : s.worldDay),
      npcId: s.npcId, templateId: t.id, configRevision: config.revision, parentId: null, horizon: t.horizon,
      source: { kind: 'schedule' as const, profileId: s.npcId, configRevision: config.revision, worldDay: s.worldDay, hour: s.hour },
      status: 'active' as const, stepId: 'step_0', startedTick: s.worldTick,
      expiresAtTick: t.horizon === 'long' ? null : dayStart + 11, retryAfterTick: null, failures: 0, progressReceiptIds: [] };
  });
  return { ok: true, value: frozen(goals) };
}

/** Called only by the transactional host after its source bridge attests the receipt. */
export function progressGoal(goal: RuleGoal, receipt: ActivityReceipt, attested: (r: ActivityReceipt) => boolean): RuleGoal {
  if (!attested(receipt) || goal.status !== 'active' || !receipt.npcIds.includes(goal.npcId)
    || receipt.worldTick < goal.startedTick || (goal.expiresAtTick !== null && receipt.worldTick > goal.expiresAtTick)
    || goal.progressReceiptIds.includes(receipt.completionKey)) return goal;
  if (receipt.outcome === 'cancelled') {
    const failures = Math.min(2, goal.failures + 1);
    return frozen({ ...goal, failures, status: failures >= 2 ? 'cancelled' : 'blocked', retryAfterTick: receipt.worldTick + 1 });
  }
  const ids = [...goal.progressReceiptIds, receipt.completionKey].slice(0, 4);
  return frozen({ ...goal, progressReceiptIds: ids, stepId: 'step_' + ids.length, status: goal.horizon==='medium'||ids.length===4 ? 'completed' : 'active', retryAfterTick: null });
}
