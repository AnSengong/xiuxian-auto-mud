import type { LwError, LwModelResult, PlanOutcome, PlannerPorts, PlanningRequest, RulePolicy } from './contracts.ts';
import { validateProposal } from './proposal.ts';

// Local in-flight cap only. Durable root claims and the all-remote cap belong to I/C ports.
let planning = false;
const stay = (reason: LwError): PlanOutcome => ({ kind: 'stay', reason });
const failed = (reason: LwError): LwModelResult => ({ ok: false, reason, inputTokens: null, outputTokens: null });

export async function planRuleFirst(request: PlanningRequest, rulePolicy: RulePolicy,
  ports: PlannerPorts): Promise<PlanOutcome> {
  if (planning) return stay('planner_busy');
  planning = true;
  try {
    let live = ports.revalidate(request);
    if (!live.ok) return stay(live.reason);
    if (!request.allowedMoves.length) return stay('no_legal_action');
    const decision = rulePolicy(request);
    if (decision.kind === 'stay') return stay(decision.reason);
    if (decision.kind === 'move') {
      const choice = validateProposal({ intentType: 'move_to', targetLocation: decision.targetLocation }, request);
      if (!choice.ok) return stay(choice.reason);
      live = ports.revalidate(request);
      if (!live.ok) return stay(live.reason);
      return choice.value.kind === 'proposal' ? { kind: 'rule', proposal: choice.value.proposal } : stay('action_rejected');
    }
    if (decision.kind !== 'ambiguous') return stay('action_rejected');
    // Each legitimate move plus staying is a real choice; absence of moves never dispatches.
    live = ports.revalidate(request);
    if (!live.ok) return stay(live.reason);
    const admitted = await ports.reserve(request);
    if (!admitted.ok) return stay(admitted.reason);
    let result: LwModelResult;
    try {
      live = ports.revalidate(request);
      result = live.ok ? await ports.invoke(request, admitted.value) : failed(live.reason);
    } catch { result = failed('provider_failed'); }
    // Exactly one settlement invocation, including thrown provider calls and late/invalid output.
    try { await ports.settle(admitted.value, result); }
    catch { return stay('persistence_failed'); }
    live = ports.revalidate(request);
    if (!live.ok) return stay(live.reason);
    if (!result.ok) return stay(result.reason ?? 'provider_failed');
    if (result.inputTokens !== null && (!Number.isSafeInteger(result.inputTokens) || result.inputTokens < 0
      || result.inputTokens > 2000)) return stay('input_token_limit');
    if (result.outputTokens !== null && (!Number.isSafeInteger(result.outputTokens) || result.outputTokens < 0
      || result.outputTokens > 500)) return stay('output_token_limit');
    const choice = validateProposal(result.raw, request);
    if (!choice.ok) return stay(choice.reason);
    if (choice.value.kind === 'stay') return stay(choice.value.reason);
    return { kind: 'model', proposal: choice.value.proposal, reservationId: admitted.value.id };
  } catch { return stay('action_rejected'); }
  finally { planning = false; }
}
