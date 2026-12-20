/**
 * AIQ-03 / D-301: optional model selection and wording for rule-built quest candidates.
 *
 * Boundaries (spec docs/AI-QUEST-COMBINATION-SPEC.md section 4):
 *  - The rule layer already produced every legal candidate; the model may only pick one of the
 *    opaque aliases it was shown and write text. It never sees playerId, snapshotRef or candidateId.
 *  - Permission is a closed table: private commissions keep the SIDEQUEST_ISSUERS whitelist;
 *    sect family candidates never ask the model to choose structure (tier1 duty NPCs only get the
 *    D-263 duty wording capability, whose registry is built by C2-33b, not here).
 *  - Calls reuse AIGateway kind `quest_proposal` (same personal budget and Usage), never event_polish.
 *  - Off, timeout, budget denial, bad JSON, unknown alias, step mismatch, altered rewards, foreign
 *    names or missing protected facts all fall back to the rule template. No candidate, no quest.
 * This module writes no state; publication and instance locking stay in the Action layer.
 */
import type { AIQuestSelectionV1, QuestCombinationCode, QuestResult } from '../shared/quest-combination.ts';
import type { CandidateBundle } from '../domain/quest-combination.ts';
import { commissionTemplate, type NpcCommissionBundle } from './npc-commission.ts';
import { structuredOfResult } from './cognition-runner.ts';
import { sectDailyTemplate, selectRuleCandidate } from '../domain/quest-combination.ts';
import type { WorldState } from '../domain/types.ts';
import { ITEMS, LOCATIONS, NPCS } from '../domain/world-data.ts';
import { SECTS, sectConfig } from '../domain/data/sects.ts';
import { SECT_DAILIES } from '../domain/data/sect-economy.ts';
import { npcDefOf, staticNpcDef } from '../domain/npc-registry.ts';
import { npcViewOf, type QuestProposalView } from '../domain/ai-view.ts';
import { aiBudget, isAiEnabled, requestAi, takeStructured, type AiRequest, type AiResult } from './ai-gateway.ts';
import { AI_SIDEQUEST } from '../shared/config.ts';
import { isSideQuestIssuerId, SIDEQUEST_ISSUER_TIER_MIN, sideQuestForbiddenWordIn } from './sidequest-context.ts';
/* ★ C2-52c：私人委托形态的标准化表（族闭集）—— 本模块的族判据都由它来，不再逐个族名写 */
import { PRIVATE_QUEST_FAMILIES } from '../domain/data/quest-forms.ts';

export const QUEST_SELECTION_KEYS = ['schemaVersion', 'candidateId', 'title', 'premise', 'stepTexts'] as const;
export const QUEST_TEXT_LIMITS = Object.freeze({ title: 24, premise: 120, step: 60, aliases: 6 });
export const QUEST_SELECTION_TIMEOUT_MS = 6000;
export type QuestChoiceBundle = CandidateBundle | NpcCommissionBundle;
/*
 * ★ C2-52c：**由标准化表判**（`data/quest-forms.ts`）—— 加一族时这里不再各写一遍族名。
 * 委托类 bundle 的 `plan.kind` 就是族名（`npcCommissionBundle.plan.kind`），宗门日常则不是。
 */
const isCommission = (b: QuestChoiceBundle): b is NpcCommissionBundle =>
  'kind' in b.plan && PRIVATE_QUEST_FAMILIES.includes(b.plan.kind as string);

export type QuestAiPermission =
  | { allowed: true }
  | { allowed: false; reason: 'sect_structure_forbidden' | 'issuer_not_whitelisted' | 'unsupported_family' };

/** Closed permission table. A sect duty NPC never becomes a structure chooser through this module. */
export function questSelectionPermission(bundle: QuestChoiceBundle, world: WorldState): QuestAiPermission {
  const c = bundle.candidate;
  if (c.family === 'sect_daily') return { allowed: false, reason: 'sect_structure_forbidden' };
  /*
   * ★ C2-52c：私人委托的族由**标准化表**给（`sect_daily` 上面已单独拒）—— 不再逐个族名写一遍。
   * ⚠️ 这里判的是 `candidate.family`（合同字段），**不是** `isCommission(bundle)`（那个看 `plan` 形状，
   * 只该用在"文案要与 plan 字段对齐"的那条路上）—— 早先写成 `isCommission` 会把只带 family 的
   * 最小 bundle 一并拒掉，把既有用例判红（改回按族名，行为与改动前一致）。
   */
  if (!PRIVATE_QUEST_FAMILIES.includes(c.family)) return { allowed: false, reason: 'unsupported_family' };
  const def = npcDefOf(world, c.binding.issuerId);
  if (!isSideQuestIssuerId(c.binding.issuerId) || !def || def.tier < SIDEQUEST_ISSUER_TIER_MIN)
    return { allowed: false, reason: 'issuer_not_whitelisted' };
  return { allowed: true };
}

/** Production switch: same posture as the private commission runner (AI available and AI_SIDEQUEST=1). */
export function questSelectionAiEnabled(): boolean { return isAiEnabled() && AI_SIDEQUEST; }

function locationName(id: string, sectId?: string): string {
  return (sectId ? sectConfig(sectId)?.locations[id]?.name : undefined) ?? LOCATIONS[id]?.name ?? id;
}
function personName(id: string, sectId?: string): string {
  /* ★ 2026-10-06 合流：名字走注册表读口（静态表的下标直读有源码守卫） */
  return (sectId ? sectConfig(sectId)?.npcs[id]?.name : undefined) ?? staticNpcDef(id)?.name ?? id;
}
const ORDINALS = ['一', '二', '三', '四', '五', '六', '七', '八', '九'];
const stepCount = (b: QuestChoiceBundle) => isCommission(b) ? 2 : b.plan.steps.length + 1;

/**
 * ★ **C2-52c：私人委托"第一步必须说什么"的判据**（与各族的规则模板同源）。
 *
 * 它防的是"模型把动作对象换掉"（把"击杀"改写成"看一眼"之类）——所以只认**动作 + 目标名**，
 * 不要求逐字复述（措辞本来就是要改的）。加一族时**在这里补一行**（族不多，一眼看得完）。
 */
function commissionFirstStepOk(b: NpcCommissionBundle, first: string): boolean {
  const { kind, targetName } = b.plan;
  if (kind === 'field_inquiry') return first.includes(`在${targetName}细搜`);
  /* ★ C2-52c：护送（会合弱化版）的第一步是"去到那里会合"（目标是地点名，动作词是"会合"） */
  if (kind === 'escort_meet') return first.includes('会合') && first.includes(targetName);
  if (kind === 'field_hunt') return first.includes(`击杀${targetName}`);
  if (kind === 'item_delivery') return first.includes('交给') && first.includes(targetName);
  if (kind === 'item_fetch') return first.includes('取来') && first.includes(targetName);
  return first.includes(`与${targetName}交谈`);
}

/** Fallback text pool `sect_daily:*`: one deterministic sentence per plan, built only from rule facts. */
export function ruleQuestText(bundle: QuestChoiceBundle): AIQuestSelectionV1 {
  if (isCommission(bundle)) return commissionTemplate(bundle);
  const c = bundle.candidate, sectId = c.scope.sectId, issuer = personName(c.binding.issuerId, sectId);
  const office = locationName(bundle.plan.submit.locationId, sectId);
  const work = locationName(bundle.plan.steps[0]?.locationId ?? bundle.plan.submit.locationId, sectId);
  const row = SECT_DAILIES[bundle.plan.dailyKey];
  /* Sect plans share the one domain template (same text the H5 task projection shows). */
  const sect = c.family === 'sect_daily' && sectId ? sectDailyTemplate(sectId, bundle.plan.dailyKey, bundle.plan.steps.length) : undefined;
  if (sect) return { schemaVersion: 1, candidateId: c.candidateId, ...sect };
  const premise = `${issuer}托付：${c.protectedFacts.join('，')}。`;
  return { schemaVersion: 1, candidateId: c.candidateId, title: c.protectedFacts[0] ?? row.name, premise,
    stepTexts: [...bundle.plan.steps.map(s => `在${locationName(s.locationId, sectId)}做第${ORDINALS[s.ordinal] ?? s.ordinal + 1}次工作`),
      `回${office}向${issuer}交付`] };
}

/** Model-facing offer: opaque aliases only; expired candidates are never offered. */
export interface QuestOfferSet<T extends QuestChoiceBundle = QuestChoiceBundle> { aliases: Map<string, T> }
export function questOfferSetOf<T extends QuestChoiceBundle>(bundles: readonly T[], now: number): QuestOfferSet<T> {
  const aliases = new Map<string, T>();
  for (const b of bundles) if (b.candidate.expiresAt > now && aliases.size < QUEST_TEXT_LIMITS.aliases) aliases.set('c' + (aliases.size + 1), b);
  return { aliases };
}

function allNames(): { places: string[]; people: string[]; items: string[] } {
  const places = new Set(Object.values(LOCATIONS).map(l => l.name)), people = new Set(Object.values(NPCS).map(n => n.name));
  for (const s of Object.values(SECTS)) {
    for (const l of Object.values(s.locations)) places.add(l.name);
    for (const n of Object.values(s.npcs)) people.add(n.name);
  }
  return { places: [...places], people: [...people], items: Object.keys(ITEMS) };
}
const REWARD_TAMPER = /[0-9０-９零一二两三四五六七八九十百千万]+\s*(?:颗|块|枚|份|点|倍|成|件|个|下品|中品|上品|灵石|贡献)|中品|上品|修为|双倍|加倍|额外|另赏|重赏|另有|功法/;
const longestFirst = (a: string, b: string) => b.length - a.length;

/** Every text field is checked against rule facts. Returns the exact closed code on rejection. */
export function validateQuestSelection(raw: unknown, offer: QuestOfferSet, now: number):
  QuestResult<{ bundle: QuestChoiceBundle; selection: AIQuestSelectionV1 }> {
  const bad = (code: QuestCombinationCode) => ({ ok: false as const, code });
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return bad('INVALID_TEXT');
  const v = raw as Record<string, unknown>;
  if (Object.keys(v).length !== QUEST_SELECTION_KEYS.length || !QUEST_SELECTION_KEYS.every(k => Object.hasOwn(v, k)) || v.schemaVersion !== 1)
    return bad('INVALID_TEXT');
  const bundle = typeof v.candidateId === 'string' ? offer.aliases.get(v.candidateId) : undefined;
  if (!bundle) return bad('UNKNOWN_CANDIDATE');
  if (!Number.isFinite(now) || bundle.candidate.expiresAt <= now) return bad('STALE_CONTEXT');
  const steps = v.stepTexts;
  const text = (s: unknown, max: number) => typeof s === 'string' && s.trim().length > 0 && [...s].length <= max && !/[\r\n<>{}]/.test(s);
  if (!text(v.title, QUEST_TEXT_LIMITS.title) || !text(v.premise, QUEST_TEXT_LIMITS.premise) || !Array.isArray(steps) ||
      steps.length !== stepCount(bundle) || !steps.every(s => text(s, QUEST_TEXT_LIMITS.step))) return bad('INVALID_TEXT');
  const c = bundle.candidate, sectId = c.scope.sectId, all = [v.title as string, v.premise as string, ...(steps as string[])].join('\n');
  if (!c.protectedFacts.every(f => all.includes(f)) || sideQuestForbiddenWordIn(all)) return bad('INVALID_TEXT');
  const issuer = personName(c.binding.issuerId, sectId);
  if (isCommission(bundle)) {
    if (!commissionFirstStepOk(bundle, steps[0] as string) || !(steps[1] as string).includes(`向${issuer}回报`)) return bad('INVALID_TEXT');
  } else {
    const work = locationName(bundle.plan.steps[0]?.locationId ?? '', sectId), office = locationName(bundle.plan.submit.locationId, sectId);
    if (!bundle.plan.steps.every((step, i) => (steps[i] as string).includes(locationName(step.locationId, sectId))) ||
        !((steps[steps.length - 1] as string).includes(office) || (steps[steps.length - 1] as string).includes(issuer))) return bad('INVALID_TEXT');
  }
  /* Remove what the rules authorised, then anything left that names a number, reward, place, person or item is invented. */
  const allowed = [...c.protectedFacts, ...c.binding.locationIds.map(id => locationName(id, sectId)),
    issuer, ...c.binding.targetIds.map(id => personName(id, sectId))].filter(Boolean).sort(longestFirst);
  let rest = all;
  for (const a of allowed) rest = rest.split(a).join('\u0000');
  if (REWARD_TAMPER.test(rest)) return bad('INVALID_TEXT');
  const digits = rest.match(/[0-9０-９]+/g) ?? [];
  if (digits.some(d => Number(d.replace(/[０-９]/g, ch => String(ch.charCodeAt(0) - 0xff10))) > stepCount(bundle))) return bad('INVALID_TEXT');
  const names = allNames();
  for (const n of [...names.places, ...names.people, ...names.items].filter(n => n.length > 1)) if (rest.includes(n)) return bad('INVALID_TEXT');
  return { ok: true, value: { bundle, selection: { schemaVersion: 1, candidateId: c.candidateId, title: (v.title as string).trim(),
    premise: (v.premise as string).trim(), stepTexts: (steps as string[]).map(s => s.trim()) } } };
}

/** Deterministic payload: aliases, rule facts and public names only. */
export function questSelectionViewOf(offer: QuestOfferSet, issuer: { id: string; name: string; tier: number }): QuestProposalView {
  const candidates = [...offer.aliases].map(([id, b]) => {
    const sectId = b.candidate.scope.sectId, rule = ruleQuestText(b);
    return { id, facts: b.candidate.protectedFacts, places: b.candidate.binding.locationIds.map(l => locationName(l, sectId)),
      people: [b.candidate.binding.issuerId, ...b.candidate.binding.targetIds].map(p => personName(p, sectId)),
      steps: rule.stepTexts, example: { title: rule.title, premise: rule.premise } };
  });
  const first = candidates[0];
  const ruleText = JSON.stringify({
    task: 'quest_selection', issuer: { name: issuer.name },
    opportunity: { rule: '规则层已确认本轮可以形成委托；候选均已通过资格与机会校验。本轮必须选择一个候选，不输出decline。' },
    instruction: '只从candidates里选一个id。facts每一项必须原样出现在文字里；不得新增数字、奖励、地点、人物、物品或事实。stepTexts条数与所选候选steps相同且逐条对应。在保留事实的前提下，把措辞写得自然，不必照抄example。',
    candidates, limits: { title: QUEST_TEXT_LIMITS.title, premise: QUEST_TEXT_LIMITS.premise, step: QUEST_TEXT_LIMITS.step },
    output_keys: QUEST_SELECTION_KEYS,
    output_example: first ? { schemaVersion: 1, candidateId: first.id, title: first.example.title, premise: first.example.premise, stepTexts: first.steps } : {}
  });
  return { kind: 'quest_proposal', ruleText, npc: npcViewOf({ key: issuer.id, name: issuer.name, tier: issuer.tier }),
    candidates: { issuerNpcId: issuer.id, objectiveKinds: [], locations: [...new Set(candidates.flatMap(c => c.places))], enemyKeys: [],
      itemKeys: [], rewardTags: [], threatTiers: [], maxObjectives: Math.max(0, ...candidates.map(c => c.steps.length)), maxTextLen: QUEST_TEXT_LIMITS.premise },
    outputKeys: QUEST_SELECTION_KEYS };
}

export type QuestTransport = (req: AiRequest) => Promise<AiResult>;
export interface QuestChoiceInput {
  world: WorldState;
  /** Legal pool from listBoundCandidates; seed is server-owned (no Math.random). */
  bundles: readonly QuestChoiceBundle[];
  seed: number;
  playerId: string;
  now: number;
}
export interface QuestChoiceOptions { enabled?: boolean; transport?: QuestTransport; timeoutMs?: number; clock?: () => number }
export type QuestChoice = { source: 'rule' | 'ai'; bundle: QuestChoiceBundle; text: AIQuestSelectionV1; fallback?: string };

/** Never throws. Without a legal rule candidate nothing is issued and nothing is invented. */
export async function chooseQuestOffer(input: QuestChoiceInput, opts: QuestChoiceOptions = {}): Promise<QuestResult<QuestChoice>> {
  const ruled = selectRuleCandidate(input.bundles.filter(b => b.candidate.expiresAt > input.now), input.seed);
  if (!ruled.ok) return ruled;
  const rule = (fallback: string): QuestResult<QuestChoice> => ({ ok: true, value: { source: 'rule', bundle: ruled.value, text: ruleQuestText(ruled.value), fallback } });
  const permission = questSelectionPermission(ruled.value, input.world);
  if (!permission.allowed) return rule(permission.reason);
  if (!(opts.enabled ?? questSelectionAiEnabled())) return rule('ai_off');
  /* Only same-issuer candidates are offered; mixing issuers would let the model pick who asks. */
  const issuerId = ruled.value.candidate.binding.issuerId, def = npcDefOf(input.world, issuerId);
  let pool = input.bundles.filter(b => b.candidate.binding.issuerId === issuerId &&
    b.candidate.expiresAt > input.now && questSelectionPermission(b, input.world).allowed);
  if (pool.length > QUEST_TEXT_LIMITS.aliases) {
    /* Rotate whole recipe groups so later prose pools also reach the bounded model view. */
    const groups = new Map<string, QuestChoiceBundle[]>();
    for (const b of pool) {
      const key = JSON.stringify([b.recipe.recipeId, b.recipe.revision]);
      const group = groups.get(key) ?? []; group.push(b); groups.set(key, group);
    }
    const rows = [...groups.values()], offset = (input.seed >>> 0) % rows.length;
    pool = [...rows.slice(offset), ...rows.slice(0, offset)].flat();
  }
  const offer = questOfferSetOf(pool, input.now);
  if (!def || !offer.aliases.size) return rule('no_offer');
  let result: AiResult;
  try {
    result = await (opts.transport ?? requestAi)({ kind: 'quest_proposal', accounting: { scope: 'personal', playerId: input.playerId },
      view: questSelectionViewOf(offer, { id: issuerId, name: def.name, tier: def.tier }),
      budget: aiBudget('heavy', opts.timeoutMs ?? QUEST_SELECTION_TIMEOUT_MS, 'off') });
  } catch { return rule('transport_threw'); }
  if (!result.ok) return rule(result.error ?? 'provider_failed');
  const checked = takeStructured({ ...result, json: structuredOfResult(result) }, raw => {
    const r = validateQuestSelection(raw, offer, (opts.clock ?? Date.now)());
    return r.ok ? r.value : { rejected: r.code };
  });
  if (!checked) return rule('INVALID_TEXT');
  if ('rejected' in checked) return rule(checked.rejected);
  return { ok: true, value: { source: 'ai', bundle: checked.bundle, text: checked.selection } };
}
