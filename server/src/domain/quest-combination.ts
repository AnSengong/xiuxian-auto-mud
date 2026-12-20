import type { BoundCandidateV1, QuestRecipeV1, QuestResult, RecipeDiagnostic, SectDailyPlanV1 } from '../shared/quest-combination.ts';
import type { GameState } from './types.ts';
import { QUEST_RECIPES, sectDailyRecipe } from './data/quest-recipes.ts';
import { taskDepartment, taskMaterials, taskQuota } from './sect-task-policy.ts';
import { SECT_DAILIES, type SectDailyKey } from './data/sect-economy.ts';
import { sectConfig, type SectConfig } from './data/sects.ts';
import { selectedSectId } from './sect-account.ts';
import { sectRankOf } from './sect-membership.ts';
import { economyOf, officeReady, realDayOf } from './sect-economy.ts';
import { admitDualWindow, CH2_DUAL_WINDOWS } from './chapter2-quota.ts';
import type { QuestInstanceLock } from './sect-economy-record.ts';
import type { QuestTaskViewV1 } from '../shared/quest-combination.ts';
import { LOCATIONS } from './world-data.ts';
import { staticNpcDef } from './npc-registry.ts';

const FIELDS = ['schemaVersion', 'recipeId', 'revision', 'family', 'capabilityId', 'bindingProfileId',
  'eligibilityPolicyId', 'stepPoolId', 'compositionPolicyId', 'rewardPolicyId', 'quotaPolicyId', 'expiryPolicyId', 'fallbackTextPoolId'];
const identifier = (v: unknown): v is string => typeof v === 'string' && /^[a-z][a-z0-9_]{0,63}$/.test(v);
const positive = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0;
function dailyKey(r: QuestRecipeV1): SectDailyKey { return r.stepPoolId.slice('sect_daily:'.length) as SectDailyKey; }

/** Reject ambiguous duplicates in their entirety; never publish the first or last by accident. */
export function validateRecipeBatch(raw: readonly unknown[], config?: SectConfig): { recipes: QuestRecipeV1[]; diagnostics: RecipeDiagnostic[] } {
  const counts = new Map<string, number>();
  for (const value of raw) {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const id = (value as Record<string, unknown>).recipeId;
      if (typeof id === 'string') counts.set(id, (counts.get(id) ?? 0) + 1);
    }
  }
  const recipes: QuestRecipeV1[] = [], diagnostics: RecipeDiagnostic[] = [];
  raw.forEach((value, index) => {
    const reject = (code: RecipeDiagnostic['code'], recipeId?: string) => diagnostics.push({ index, recipeId, code });
    if (!value || typeof value !== 'object' || Array.isArray(value)) { reject('INVALID_RECIPE'); return; }
    const v = value as Record<string, unknown>, id = typeof v.recipeId === 'string' ? v.recipeId : undefined;
    if (id && counts.get(id)! > 1) { reject('DUPLICATE_RECIPE', id); return; }
    if (Object.keys(v).length !== FIELDS.length || !FIELDS.every(k => Object.hasOwn(v, k)) ||
        v.schemaVersion !== 1 || !identifier(id) || !positive(v.revision)) { reject('INVALID_RECIPE', id); return; }
    if (v.family !== 'sect_daily' || !['sect_daily_v1', 'sect_joint_work_v1'].includes(v.capabilityId as string)) { reject('UNSUPPORTED_CAPABILITY', id); return; }
    const key = typeof v.stepPoolId === 'string' ? v.stepPoolId.slice('sect_daily:'.length) : '';
    if (!Object.hasOwn(SECT_DAILIES, key) || v.stepPoolId !== `sect_daily:${key}` ||
        v.bindingProfileId !== `sect_department:${key}` || v.rewardPolicyId !== `sect_daily:${key}` ||
        v.fallbackTextPoolId !== `sect_daily:${key}` || v.eligibilityPolicyId !== 'sect_daily_existing' ||
        v.quotaPolicyId !== (key === 'garden_forge' ? 'sect_joint_two_dailies_v1' : 'sect_daily_existing') || v.compositionPolicyId !== (key === 'garden_forge' ? 'sect_joint_sequential_v1' : 'sect_daily_sequential_v1') ||
        v.expiryPolicyId !== 'candidate_60s') { reject('INVALID_RECIPE', id); return; }
    const recipe = { ...v } as unknown as QuestRecipeV1;
    if (recipe.capabilityId !== sectDailyRecipe(id!, key as SectDailyKey).capabilityId) { reject('INVALID_RECIPE', id); return; }
    if (config && !validBinding(config, dailyKey(recipe))) { reject('INVALID_BINDING', id); return; }
    recipes.push(recipe);
  });
  return { recipes, diagnostics };
}

function validBinding(cfg: SectConfig, key: SectDailyKey): boolean {
  const office = cfg.departments.office;
  const departments = Array.from({ length: SECT_DAILIES[key].steps }, (_, i) => taskDepartment(key, i));
  if (!cfg.locations[office] || !cfg.npcs[cfg.roles.officer] || departments.some(d => !cfg.locations[cfg.departments[d]] || !cfg.npcs[cfg.roles[d === 'garden' ? 'gardener' : d === 'mine' ? 'miner' : 'forger']])) return false;
  const canReach = (from: string, to: string) => {
    const reachable = new Set([from]), pending = [from];
    for (let i = 0; i < pending.length; i++) for (const next of Object.values(cfg.locations[pending[i]]?.exits ?? {})) {
      if (cfg.locations[next] && !reachable.has(next)) { reachable.add(next); pending.push(next); }
    }
    return reachable.has(to);
  };
  return departments.every(d => canReach(office, cfg.departments[d]) && canReach(cfg.departments[d], office));
}

export interface CandidateContext { state: GameState; sectId: string }
export interface CandidateBundle { candidate: BoundCandidateV1; plan: SectDailyPlanV1; recipe: QuestRecipeV1 }
/** Pure read-only preview; no quota reservation, AI call, persistence or publication. */
export function listBoundCandidates(context: CandidateContext, raw: readonly unknown[] = QUEST_RECIPES): QuestResult<CandidateBundle[]> {
  const { state: s, sectId } = context;
  if (!Number.isSafeInteger(s.now) || s.now! < 0 || !Number.isSafeInteger(s.now! + 60000) ||
      !Number.isSafeInteger(s.world.day) || s.world.day < 0) return { ok: false, code: 'INVALID_CONTEXT' };
  if (sectId !== selectedSectId(s.player)) return { ok: false, code: 'WRONG_SECT' };
  const cfg = sectConfig(sectId), rank = sectRankOf(s.player), day = realDayOf(s);
  if (!cfg || !rank || !officeReady(s) || day === undefined) return { ok: false, code: 'INELIGIBLE' };
  const record = economyOf(s.player);
  if (record.task) return { ok: false, code: 'TASK_ACTIVE' };
  if (!admitDualWindow(record.quota, { worldDay: s.world.day, realDay: day }, CH2_DUAL_WINDOWS.dailyTask).ok)
    return { ok: false, code: 'QUOTA_EXCEEDED' };
  const out: CandidateBundle[] = [];
  for (const recipe of validateRecipeBatch(raw, cfg).recipes) {
    const key = dailyKey(recipe), row = SECT_DAILIES[key];
    if (row.outer && rank !== 'outer' && rank !== 'inner') continue;
    if (!taskQuota(record.quota, s.world.day, day, key).ok) continue;
    const work = cfg.departments[row.department], office = cfg.departments.office;
    const worker = cfg.roles[key === 'garden' ? 'gardener' : key === 'mine' ? 'miner' : 'forger'];
    const steps = Array.from({ length: row.steps }, (_, ordinal) => ({ kind: 'sect_work' as const, locationId: cfg.departments[taskDepartment(key, ordinal)], ordinal }));
    const snapshotRef = JSON.stringify([s.player.id, sectId, s.world.day, day, record.seq ?? 0,
      rank, s.now, cfg.roles.officer, worker, office, work]);
    const candidateId = JSON.stringify([recipe.recipeId, recipe.revision, snapshotRef]);
    out.push({ recipe, plan: { dailyKey: key, steps, submit: { kind: 'sect_task', issuerId: cfg.roles.officer, locationId: office } },
      candidate: { candidateId, recipeId: recipe.recipeId, revision: recipe.revision, family: 'sect_daily',
        scope: { playerId: s.player.id, sectId }, binding: { issuerId: cfg.roles.officer, targetIds: [...new Set(steps.map(x => cfg.roles[x.locationId === cfg.departments.garden ? 'gardener' : x.locationId === cfg.departments.mine ? 'miner' : 'forger']))], locationIds: [...new Set([office, ...steps.map(x => x.locationId)])] },
        stepPlanId: `sect_daily:${key}:${row.steps}`, rewardQuoteId: recipe.rewardPolicyId,
        protectedFacts: [row.name, `${row.steps}次工作`, `${row.stones}下品灵石`, `${row.contribution}贡献`, ...taskMaterials(key).map(m => `${m}×1`)],
        expiresAt: s.now! + 60000, snapshotRef } });
  }
  return { ok: true, value: out };
}

/** Deterministic rule selection. Caller owns the seed; refreshes must not create a new roll. */
export function selectRuleCandidate<T extends { candidate: BoundCandidateV1 }>(bundles: readonly T[], seed: number): QuestResult<T> {
  if (!Number.isSafeInteger(seed) || seed < 0) return { ok: false, code: 'INVALID_CONTEXT' };
  if (!bundles.length) return { ok: false, code: 'UNKNOWN_CANDIDATE' };
  return { ok: true, value: bundles[seed % bundles.length] };
}

/** AIQ-04: an accept request names a daily key (legacy buttons) or a registered recipe; nothing else resolves. */
export function acceptRecipeOf(id: string | undefined, raw: readonly unknown[] = QUEST_RECIPES): QuestRecipeV1 | undefined {
  if (!id) return undefined;
  const pool = validateRecipeBatch(raw).recipes;
  return Object.hasOwn(SECT_DAILIES, id) ? pool.find(r => r.stepPoolId === `sect_daily:${id}`) : pool.find(r => r.recipeId === id);
}
/** Instance lock taken from the commit-time revalidated candidate (sect, plan and reward policy). */
export function instanceLockOf(b: CandidateBundle): QuestInstanceLock {
  return { id: b.recipe.recipeId, rev: b.recipe.revision, sect: b.candidate.scope.sectId!, steps: b.plan.steps.length,
    plan: b.candidate.stepPlanId, reward: b.recipe.rewardPolicyId };
}

/** Config lookup retains old revisions; duplicate recipe IDs remain invalid in each loaded batch. */
export function resolveRecipeRevision(raw: readonly unknown[], id: string, revision: number): QuestResult<QuestRecipeV1> {
  const matches = raw.filter(v => v && typeof v === 'object' &&
    (v as QuestRecipeV1).recipeId === id && (v as QuestRecipeV1).revision === revision);
  const checked = validateRecipeBatch(matches);
  return checked.recipes.length === 1 ? { ok: true, value: checked.recipes[0] } : { ok: false, code: 'INVALID_RECIPE' };
}

const ORDINALS = ['一', '二', '三', '四', '五', '六', '七', '八', '九'];
function placeName(id: string, sectId: string): string { return sectConfig(sectId)?.locations[id]?.name ?? LOCATIONS[id]?.name ?? id; }
function personName(id: string, sectId: string): string { return sectConfig(sectId)?.npcs[id]?.name ?? staticNpcDef(id)?.name ?? id; }
/** Fallback text pool `sect_daily:*` (deterministic, rule facts only): issuer and places resolve by duty role. */
export function sectDailyTemplate(sectId: string, key: SectDailyKey, steps: number = SECT_DAILIES[key].steps):
  { title: string; premise: string; stepTexts: string[] } | undefined {
  const cfg = sectConfig(sectId); if (!cfg) return undefined;
  const row = SECT_DAILIES[key], issuer = personName(cfg.roles.officer, sectId);
  const office = placeName(cfg.departments.office, sectId), work = placeName(cfg.departments[row.department], sectId);
  return { title: row.name,
    premise: `${issuer}派下${row.name}：${key === 'garden_forge' ? `按顺序做${steps}次工作` : `到${work}做${steps}次工作`}，回${office}当面交付；酬谢${row.stones}下品灵石、${row.contribution}贡献、${taskMaterials(key).map(m => `${m}×1`).join('、')}。`,
    stepTexts: [...Array.from({ length: steps }, (_, i) => `在${placeName(cfg.departments[taskDepartment(key, i)], sectId)}做第${ORDINALS[i] ?? i + 1}次工作`), `回${office}向${issuer}交付`] };
}

/** AIQ-05: the only task projection. Progress, goal and refusal reason come from the locked instance. */
export function projectTaskView(s: GameState): QuestTaskViewV1 | undefined {
  const cfg = sectConfig(selectedSectId(s.player)), task = economyOf(s.player).task;
  if (!cfg || !task || (task.recipe && task.recipe.sect !== cfg.id)) return undefined;
  const row = SECT_DAILIES[task.key], total = task.recipe?.steps ?? row.steps, text = sectDailyTemplate(cfg.id, task.key, total);
  if (!text) return undefined;
  const done = Math.min(task.progress, total), work = cfg.departments[taskDepartment(task.key, done)];
  const blocked = done < total
    ? (s.player.loc === work ? '' : `先去${placeName(work, cfg.id)}。`)
    : s.player.loc !== cfg.departments.office ? `回${placeName(cfg.departments.office, cfg.id)}当面交付。`
      : officeReady(s) ? '' : `${personName(cfg.roles.officer, cfg.id)}此刻不在，稍后再来交付。`;
  const legacy = acceptRecipeOf(task.key);
  return { instance: { instanceId: `${cfg.id}:${task.seq}`, recipeId: task.recipe?.id ?? legacy?.recipeId ?? `sect_${task.key}`,
      revision: task.recipe?.rev ?? legacy?.revision ?? 1, family: 'sect_daily', sectId: cfg.id },
    title: text.title, premise: text.premise, progress: { done, total },
    steps: text.stepTexts.map((t, i) => ({ text: t, state: i < done ? 'done' as const : i === done ? 'current' as const : 'todo' as const })),
    ...(blocked ? { blocked } : {}) };
}
