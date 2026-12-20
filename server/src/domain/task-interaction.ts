import type { GameEvent, PlayerQuest, WorldState, Player } from './types.ts';
import { TASK_INTERACTION_TEMPLATES, NPC_TASK_PROFILES, type TaskChoice, type NpcTaskProfile } from './data/task-interactions.ts';
/* ★ C2-52c：私人委托形态的**标准化登记表**（白名单与映射由它派生 —— 见下面的 COMBINATION_FAMILIES） */
import { PRIVATE_QUEST_FAMILIES, combinationObjectiveOf, type PrivateQuestForm } from './data/quest-forms.ts';
import { clampVar } from './data/world-vars.ts';
import { isSectErrandRecipe, SECT_ERRAND_TEMPLATE_BY_FAMILY } from './data/sect-errands.ts';
import { markMetaChanged, markVarChanged } from './persistence-change.ts';
import { WORLD_VAR_KEYS } from './types.ts';

export interface TaskInteractionLock { templateId: string; revision: number; choiceId?: string; contract?: TaskChoice }
export function templateOf(lock: TaskInteractionLock) {
  return TASK_INTERACTION_TEMPLATES.find(t => t.id === lock.templateId && t.revision === lock.revision);
}
export function interactionForQuest(q: PlayerQuest, profiles: Readonly<Record<string, NpcTaskProfile>> = NPC_TASK_PROFILES): TaskInteractionLock | undefined {
  /* ★ AIQ-13：同门「核对当值」（带完整性锁）不绑互动模板——给同门配了差事模板后，它也不能被同一张模板吞掉 */
  if (q.combination?.peer !== undefined) return undefined;
  /* ★ AIQ-13：宗门差事的模板按家族定（见 SECT_ERRAND_TEMPLATE_BY_FAMILY），与委托人是谁、属于哪一宗无关 */
  if (q.combination && isSectErrandRecipe(q.combination.recipeId)) {
    const id = (SECT_ERRAND_TEMPLATE_BY_FAMILY as Record<string, string>)[q.combination.family];
    const t = TASK_INTERACTION_TEMPLATES.filter(t => t.id === id).sort((a, b) => b.revision - a.revision)[0];
    return t && q.objectives.some(o => o.kind === t.objective) ? { templateId: t.id, revision: t.revision } : undefined;
  }
  const profile = profiles[q.issuerNpcId];
  for (const id of [...(profile?.templates ?? []), ...(profile?.template ? [profile.template] : [])]) {
    const t = TASK_INTERACTION_TEMPLATES.filter(t => t.id === id).sort((a, b) => b.revision - a.revision)[0];
    if (t && (!t.combinationFamily || q.combination?.family === t.combinationFamily) && q.objectives.some(o => o.kind === t.objective && (!t.incidentBound || !!o.incidentId)))
      return { templateId: t.id, revision: t.revision };
  }
  return undefined;
}
/** Fail authoring checks for dangling or ambiguous references before integration. */
export function validateNpcTaskProfiles(profiles: Readonly<Record<string, NpcTaskProfile>> = NPC_TASK_PROFILES,
  templates = TASK_INTERACTION_TEMPLATES): string[] {
  const errors: string[] = [];
  for (const [npcId, p] of Object.entries(profiles)) {
    const objectives = new Set<string>();
    for (const id of [...(p.templates ?? []), ...(p.template ? [p.template] : [])]) {
      const t = templates.filter(t => t.id === id).sort((a,b) => b.revision-a.revision)[0];
      if (!t) { errors.push(npcId + ': unknown template ' + id); continue; }
      if (objectives.has(t.objective)) errors.push(npcId + ': duplicate objective ' + t.objective);
      objectives.add(t.objective);
    }
  }
  return errors;
}
/**
 * ★ **C2-52c：family 白名单与 family→objective 映射 —— 直接由标准化表派生**。
 *
 * 表在 `data/quest-forms.ts`（一处登记）；这里只把它翻成"查得到的映射"。
 * 于是"加了族却忘了白名单"这种漂移在**结构上写不出来**，加形态的人只需要改那一张表 + 类型 +
 * canonical builder + 发布者绑定（四处一起改，见该表的文件头）。
 */
export const COMBINATION_FAMILIES: Readonly<Record<string, PrivateQuestForm['objective']>> =
  Object.fromEntries(PRIVATE_QUEST_FAMILIES.map((f) => [f, combinationObjectiveOf(f)!]));

export function validateTaskTemplates(templates = TASK_INTERACTION_TEMPLATES): string[] {
  const errors: string[] = [], seen = new Set<string>();
  for (const t of templates) {
    const key = t.id + '@' + t.revision;
    if (seen.has(key)) errors.push(key + ': duplicate revision'); seen.add(key);
    if (!/^[a-z0-9_]+$/.test(t.id) || !Number.isInteger(t.revision) || t.revision < 1) errors.push(key + ': invalid identity');
    if (!['defeat','talk','go','get','observe','discover'].includes(t.objective)) errors.push(key + ': invalid objective');
    if (t.combinationFamily !== undefined && !(t.combinationFamily in COMBINATION_FAMILIES)) errors.push(key + ': invalid combination family');
    if (t.combinationFamily && t.objective !== combinationObjectiveOf(t.combinationFamily)) errors.push(key + ': incompatible combination objective');
    if (!t.choices.length || t.choices.length > 8 || new Set(t.choices.map(c => c.id)).size !== t.choices.length || !t.choices.some(c => c.id === t.defaultChoice)) errors.push(key + ': invalid choices/default');
    for (const c of t.choices) {
      if (!parseTaskChoice(c)) errors.push(key + '/' + c.id + ': invalid contract');
      if (c.worldEffects.length && (t.objective !== 'defeat' || !t.incidentBound)) errors.push(key + '/' + c.id + ': world effects require incident-bound defeat');
      if (new Set(c.worldEffects.map(e => e.key)).size !== c.worldEffects.length) errors.push(key + '/' + c.id + ': duplicate effect');
    }
  }
  return errors;
}
export function parseInteraction(raw: unknown): TaskInteractionLock | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const r = raw as TaskInteractionLock, t = templateOf(r);
  const contract = parseTaskChoice(r.contract);
  if (r.contract !== undefined && (!contract || contract.id !== r.choiceId)) return undefined;
  if (!t && !contract) return undefined;
  if (typeof r.templateId !== 'string' || !/^[a-z0-9_]+$/.test(r.templateId) || !Number.isInteger(r.revision) || r.revision < 1) return undefined;
  if (!contract && r.choiceId !== undefined && !t?.choices.some(c => c.id === r.choiceId)) return undefined;
  return { templateId: r.templateId, revision: r.revision, ...(r.choiceId !== undefined ? { choiceId: r.choiceId } : {}), ...(contract ? { contract } : {}) };
}
/** Saved contracts are rule data, never client/AI input. Reject malformed or unbounded old saves. */
export function parseTaskChoice(raw: unknown): TaskChoice | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const c = raw as TaskChoice;
  if (typeof c.id !== 'string' || !/^[a-z0-9_]+$/.test(c.id) || typeof c.keepRewards !== 'boolean') return undefined;
  if (![c.label, c.explanation, c.memory, c.completed].every(x => typeof x === 'string' && x.length > 0 && x.length <= 1000)) return undefined;
  if (!c.relation || !['familiarity', 'trust', 'affinity', 'score'].every(k => Number.isInteger(c.relation[k as keyof typeof c.relation]) && Math.abs(c.relation[k as keyof typeof c.relation]) <= 5)) return undefined;
  if (!Array.isArray(c.worldEffects) || c.worldEffects.length > 8 || !c.worldEffects.every(e => e && typeof e.key === 'string' && /^[a-z0-9_]+$/.test(e.key) && WORLD_VAR_KEYS.includes(e.variable) && Number.isInteger(e.delta) && Math.abs(e.delta) <= 5 && typeof e.narration === 'string' && e.narration.length > 0 && e.narration.length <= 1000)) return undefined;
  return { id: c.id, label: c.label, explanation: c.explanation, keepRewards: c.keepRewards,
    relation: { familiarity: c.relation.familiarity, trust: c.relation.trust, affinity: c.relation.affinity, score: c.relation.score }, memory: c.memory, completed: c.completed,
    worldEffects: c.worldEffects.map(e => ({ key: e.key, variable: e.variable, delta: e.delta, narration: e.narration })) };
}
export function choiceOf(q: Pick<PlayerQuest, 'interaction'>): TaskChoice | undefined {
  const lock = q.interaction;
  return lock?.contract ?? (lock?.choiceId ? templateOf(lock)?.choices.find(c => c.id === lock.choiceId) : undefined);
}
/** Called only after the unique reward settlement succeeded; shared effects require the actual resolver. */
export function settleTaskWorldEffects(w: WorldState, p: Player, q: PlayerQuest, out: GameEvent[]): void {
  const c = choiceOf(q); if (!c) return;
  const id = q.objectives.find(o => o.kind === 'defeat')?.incidentId;
  const rec = Object.values(w.incidents ?? {}).find(r => r?.id === id);
  if (!rec || rec.state !== 'resolved' || rec.resolvedBy !== p.id) return;
  const causeIndex = out.length - 1;
  for (const effect of c.worldEffects) {
    if (rec.taskConsequences?.includes(effect.key)) continue;
    const before = w.vars[effect.variable], after = clampVar(before + effect.delta);
    w.vars[effect.variable] = after;
    rec.taskConsequences = [...(rec.taskConsequences ?? []), effect.key];
    rec.taskConsequenceTexts = [...(rec.taskConsequenceTexts ?? []), effect.narration];
    markMetaChanged(w, 'incidents'); if (after !== before) markVarChanged(w, effect.variable);
    out.push({ t: 'sys', text: effect.narration, loc: q.objectives.find(o => o.incidentId === id)?.locId,
      audience: 'world', knowledgeSource: 'world_incident', topic: 'beast_threat_cleared', incidentId: id, causeIndex });
  }
}
