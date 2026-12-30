import { settleWorldChoice } from './world-event-settlement.ts';
import { enrichDynamicNpcDossier, type EncounterMaterializeResult } from './encounter-npc-materializer.ts';
import { enrichTraitWithAi, listActiveTraits, traitCheckBonusOf } from './player-traits-service.ts';
import { townGazetteForLocation } from './town-gazette-service.ts';
import { dynamicSectAtLocation, ensureDynamicSectsSync, sectAffairForLocation } from './dynamic-sects-service.ts';
import { allHiddenClanPersonNames, visibleHiddenClanAtLocation } from './hidden-clans-service.ts';
import { activeGlobalPulseOf, hasGlobalPulse } from './world-pulse.ts';
import { beastPool, itemPool, limitsFor, WORLD_EFFECTS } from './world-event-options.ts';
import {
  perceivedBattleEnemySummaryForPrompt,
  perceivedBeastForPrompt,
  perceivedNpcAuraForPrompt
} from './info-fog.ts';
import { enemyRankOf } from '../domain/data/enemy-ranks.ts';
import { ASPIRATION_LENSES, aspirationChoiceOf, type AspirationChoice } from '../domain/aspiration-lens.ts';
import { ALLOWED_EVENT_STATUS_IDS, EVENT_ARCHETYPES, eventCast } from '../domain/data/event-archetypes.ts';
import { activeStatuses } from '../domain/status.ts';
import { relationOf, relationBand } from '../domain/relations.ts';
import { isNpcAliveAt } from '../domain/personality.ts';
import { hiddenAsleep } from '../domain/npc-schedule.ts';
import { dossierOf } from '../domain/npc-identity.ts';
import { chainView, knowsChain } from './llm-world-engine.ts';
import { randomUUID } from 'node:crypto';
import { ASPIRATIONS, progressOf, recentDecisions, rememberEntryOnce } from '../db/repositories/llm-world-state-repo.ts';
import { otherBreakpoint, publicSource, selectSource, spendSlot, stillValid, type EventSource } from './llm-world-engine.ts';
/**
 * 大模型主力随机奇遇（独立项目新增）。
 *
 * 顺序纪律：
 *   1. LLM 只提出受限 JSON 提案（free_encounter_proposal），Validator 过注册表白名单；
 *   2. 提案挂起，等玩家点击选择（不自动结算、不由 LLM 决定结果）；
 *   3. 玩家拍板后，规则层先执行 check(attr,dc) 与真实结算并写库；
 *   4. 再把“已结算事实”交给 LLM 做简短结果演绎（free_encounter_result），
 *      审核不过或任何失败都回退已落库的规则事实文本；
 *   5. 提案失败/关闭/超限 ⇒ 返回 fallback 标记，由托管层走原有 21 条固定奇遇池。
 */
import { getDb, transaction } from '../db/driver.ts';
import { loadPlayerById, savePlayer } from '../db/repositories/player-repo.ts';
import { appendEventsWithIds } from '../db/repositories/event-repo.ts';
import { publishWorldEncounterEvents, world } from './runtime.ts';
import { ITEMS, LOCATIONS, NPCS } from '../domain/world-data.ts';
import { displayNameOf } from '../domain/acquaintance.ts';
import { npcDefOf } from '../domain/npc-registry.ts';
import { playerStageName } from '../domain/cultivation/player-stage.ts';
import { activeWorldStyle } from '../domain/world-style-guards.ts';
import { isAllowedWorldShiftTarget, qualitativeBandOfVar } from '../domain/world-shift.ts';
import { DYNAMIC_MAP_THEMES, isDynamicMapTheme } from '../domain/dynamic-map.ts';
import {
  prepareDynamicPlaceForge,
  resolveFrontierContext,
  type PreparedDynamicPlaceForge
} from './dynamic-map-service.ts';
import { isWorldModuleAiEnabled } from '../shared/world-modules.ts';
import { honorificGuidanceOf, npcAgeProfileOf, playerAgeViewOf } from '../domain/age-lifespan.ts';
import { gainCult } from '../domain/store.ts';
import { addToBag } from './reward-service.ts';
import { checkAttr, CHECK_ATTRS, type CheckAttr, type CheckResult } from '../domain/check.ts';
import { requestAi, takeStructured } from './ai-gateway.ts';
import { aiBudget, isAiEnabled } from './ai-gateway.ts';
import { guardPolishedTextReason, chineseNumbersIn } from './presenter.ts';
import { domainLog } from './domain-log.ts';
import { structuredOfResult } from './cognition-runner.ts';
import { AI_TIMEOUT_MS, LLM_WORLD_ENGINE_ENABLED as engine } from '../shared/config.ts';
import type { GameEvent, Player, WorldVarKey } from '../domain/types.ts';

export const FREE_CATEGORIES = ['env_hazard', 'ruin', 'npc_meet', 'opportunity', 'loot', 'ambush'] as const;
export type FreeCategory = (typeof FREE_CATEGORIES)[number];
export const FREE_OUTCOMES = ['cult_gain', 'stones_gain', 'mp_cost', 'hp_damage', 'item_roll', 'rumor_add', 'retreat'] as const;
export type FreeOutcomeType = (typeof FREE_OUTCOMES)[number];
export const FREE_RISKS = ['low', 'medium', 'high'] as const;
export type FreeRisk = (typeof FREE_RISKS)[number];
export const FREE_INTENTS = ['observe', 'gather', 'talk', 'avoid', 'risk', 'rest', 'trade'] as const;
export const FREE_MAGNITUDES = ['small', 'medium', 'large'] as const;
export type FreeMagnitude = (typeof FREE_MAGNITUDES)[number];

export interface FreeEncounterChoice {
  id: 'A' | 'B' | 'C' | 'D';
  label: string;
  intent_tag: (typeof FREE_INTENTS)[number];
  risk_level: FreeRisk;
  cost_hint: string;
  check_req: { attr: CheckAttr; dc: number } | null;
  outcome: { type: FreeOutcomeType; magnitude: FreeMagnitude };
}
export interface FreeEncounterProposal {
  title: string;
  narrative: string;
  category: FreeCategory;
  involved_npc_ids: string[];
  involved_location_id: string;
  choices: FreeEncounterChoice[];
}
export interface PendingFreeEncounter {
  proposal: Proposal;
  event_id?: string;
  source?: ReturnType<typeof publicSource>;
  createdTick: number;
}
export interface FreeResolveResult {
  ok: boolean;
  error?: string;
  /** 规则事实（已落库） */
  ruleText?: string;
  /** 规则事实或审核通过的 AI 演绎 */
  narration?: string;
  factEventId?: number;
  check?: CheckResult | null;
  choiceId?: string;
  event_id?: string;
  applied?: {
    stones?: number; cult?: number; mp?: number; hp?: number; item?: string; pending?: boolean;
    retreat?: boolean; rumor?: boolean; lifespanDelta?: number;
    worldShift?: { key: WorldVarKey; name: string; delta: number; beforeBand: string; afterBand: string };
    discoveredPlace?: {
      branchId: string;
      branchTitle: string;
      anchorName: string;
      entryId: string;
      entryName: string;
      deepId: string;
      deepName: string;
      nodes: number;
      reused?: boolean;
    };
  };
  aiUsed?: boolean;
}

const INVENTED_ITEM_RE = /(?:太古|鸿蒙|混沌|上古|远古|绝世|极品|仙品|神品|无敌|至尊)[\u4e00-\u9fff]{0,5}(?:剑|刀|枪|甲|袍|鼎|珠|玉|符|丹|石|草|果|诀|功|法|经)/;
const FAKE_ATTR_RE = /[\u4e00-\u9fff]{1,6}(?:值|属性)\s*(?:增加|[+＋])?\s*\d+/;

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}
function exactKeys(o: Record<string, unknown>, keys: readonly string[]): boolean {
  const a = Object.keys(o).sort().join(',');
  const b = [...keys].sort().join(',');
  return a === b;
}
function noDigits(s: string): boolean {
  return !/[0-9]/.test(s);
}
function plainNameRisk(s: string): boolean {
  return !INVENTED_ITEM_RE.test(s) && !FAKE_ATTR_RE.test(s);
}

export type FreeProposalInspect =
  | { ok: true; proposal: FreeEncounterProposal }
  | { ok: false; error: string };

function bad(error: string): FreeProposalInspect { return { ok: false, error }; }

/** 严格校验并给出拒绝原因（不写库、不调用模型）。 */
function inspectV1(raw: unknown, env: { loc: string; aliveNpcIds: ReadonlySet<string> }): FreeProposalInspect {
  if (!isRecord(raw)) return bad('not_object');
  if (!exactKeys(raw, ['title', 'narrative', 'category', 'involved_npc_ids', 'involved_location_id', 'choices'])) return bad('shape_keys');
  const title = raw['title'], narrative = raw['narrative'], cat = raw['category'];
  const npcIds = raw['involved_npc_ids'], loc = raw['involved_location_id'], choicesRaw = raw['choices'];
  if (typeof title !== 'string' || title.trim().length < 2 || title.length > 40 || !noDigits(title) || !plainNameRisk(title)) return bad('title_invalid');
  if (typeof narrative !== 'string' || narrative.trim().length < 10 || narrative.length > 260) return bad('narrative_length');
  if (!noDigits(narrative)) return bad('narrative_has_digits');
  if (!plainNameRisk(narrative)) return bad('narrative_invented_item_or_attr');
  if (typeof cat !== 'string' || !(FREE_CATEGORIES as readonly string[]).includes(cat)) return bad('category_invalid');
  if (typeof loc !== 'string' || loc !== env.loc || !(loc in LOCATIONS)) return bad('location_not_current');
  if (!Array.isArray(npcIds) || npcIds.length > 4) return bad('npc_list_invalid');
  if (!npcIds.every(x => typeof x === 'string' && env.aliveNpcIds.has(x))) return bad('npc_not_present_or_dead');
  if (new Set(npcIds).size !== npcIds.length) return bad('npc_duplicate');
  if (!Array.isArray(choicesRaw) || choicesRaw.length < 2 || choicesRaw.length > 4) return bad('choices_count');
  const choices: FreeEncounterChoice[] = [];
  const ids = new Set<string>();
  for (const c of choicesRaw) {
    if (!isRecord(c)) return bad('choice_shape');
    if (!exactKeys(c, ['id', 'label', 'intent_tag', 'risk_level', 'cost_hint', 'check_req', 'outcome'])) return bad('choice_keys');
    const id = c['id'], label = c['label'], intent = c['intent_tag'], risk = c['risk_level'], cost = c['cost_hint'];
    const req = c['check_req'], out = c['outcome'];
    if (typeof id !== 'string' || !['A', 'B', 'C', 'D'].includes(id) || ids.has(id)) return bad('choice_id');
    if (typeof label !== 'string' || label.trim().length < 1 || label.length > 30 || !noDigits(label) || !plainNameRisk(label)) return bad('label_invalid');
    if (typeof intent !== 'string' || !(FREE_INTENTS as readonly string[]).includes(intent)) return bad('intent_invalid');
    if (typeof risk !== 'string' || !(FREE_RISKS as readonly string[]).includes(risk)) return bad('risk_invalid');
    if (typeof cost !== 'string' || cost.length > 40 || cost.trim().length < 1 || !noDigits(cost) || !plainNameRisk(cost)) return bad('cost_hint_invalid');
    let checkReq: FreeEncounterChoice['check_req'] = null;
    if (req !== null) {
      if (!isRecord(req) || !exactKeys(req, ['attr', 'dc'])) return bad('check_req_shape');
      const attr = req['attr'], dc = req['dc'];
      if (typeof attr !== 'string' || !(CHECK_ATTRS as readonly string[]).includes(attr)) return bad('check_attr_invalid');
      if (typeof dc !== 'number' || !Number.isInteger(dc) || dc < 5 || dc > 25) return bad('check_dc_invalid');
      checkReq = { attr: attr as CheckAttr, dc };
    }
    if (!isRecord(out) || !exactKeys(out, ['type', 'magnitude'])) return bad('outcome_shape');
    const type = out['type'], mag = out['magnitude'];
    if (typeof type !== 'string' || !(FREE_OUTCOMES as readonly string[]).includes(type)) return bad('outcome_type_invalid');
    if (typeof mag !== 'string' || !(FREE_MAGNITUDES as readonly string[]).includes(mag)) return bad('magnitude_invalid');
    ids.add(id);
    choices.push({
      id: id as FreeEncounterChoice['id'], label, intent_tag: intent as FreeEncounterChoice['intent_tag'],
      risk_level: risk as FreeRisk, cost_hint: cost, check_req: checkReq,
      outcome: { type: type as FreeOutcomeType, magnitude: mag as FreeMagnitude }
    });
  }
  return {
    ok: true,
    proposal: {
      title, narrative, category: cat as FreeCategory,
      involved_npc_ids: [...(npcIds as string[])], involved_location_id: loc, choices
    }
  };
}

export const EVENT_TYPES = ['ambush','discovery','social','trade','trial','hazard','mystery','bounty','omen','chance'] as const;
const EVENT_INTENTS = [...FREE_INTENTS, 'help','threaten','track','bargain'] as const;
const ROLES = ['witness','target','companion','rival','source'] as const;
const TONES = ['cold','eerie','warm','tense','strange','grand'] as const;

export type WorldEffect={type:typeof WORLD_EFFECTS[number]; magnitude:FreeMagnitude; target?:string};
export interface WorldProposal {
  category?:FreeCategory;
  schema_version: 2;
  event_type: typeof EVENT_TYPES[number];
  title: string;
  narrative: string;
  tone: typeof TONES[number];
  involved_location_id: string;
  involved_npcs: Array<({kind:'npc';id:string}|{kind:'archetype';archetype_id:string;name?:string;persona_hint?:string}) & {role:typeof ROLES[number]}>;
  choices: Array<Omit<FreeEncounterChoice,'intent_tag'|'outcome'> & {
    intent_tag: typeof EVENT_INTENTS[number];
    effects: WorldEffect[];
    chain_next?:{chain_title:string; hint:string; ttl_ticks?:number};
  }>;
}
type Proposal = FreeEncounterProposal | WorldProposal;
type InspectEnv = {
  loc:string; aliveNpcIds:ReadonlySet<string>; limits?:ReturnType<typeof limitsFor>; names?:string[];
  takenDynamicNames?: ReadonlySet<string>;
  worldDynamicNpcs?: ReadonlyArray<{ id: string; name: string }>;
  offsiteSectLeaderNames?: ReadonlySet<string>;
};
const invalidProse = (s:string) => {
  const g = activeWorldStyle().guards;
  return g.digitRe.test(s) || g.metaBannedRe.test(s) || g.genreOverpowerRe.test(s)
    || /奖励|刷新|必定成功|必然成功|已经击杀|已获赠|当场斩杀|心理创伤/.test(s)
    || g.numericClaimRe.test(s) || !plainNameRisk(s);
};

const STATIC_NPC_NAME_SET: ReadonlySet<string> = new Set(
  Object.values(NPCS).flatMap(n => {
    const raw = n.name.trim();
    const parts = raw.split(/[·・]/).map(s => s.trim()).filter(Boolean);
    return parts.length > 1 ? [raw, parts[parts.length - 1]!] : [raw];
  })
);

/**
 * 校验奇遇临时/动态人物姓名：
 * - 若延续既有事件链且已有锁定的旧名（lockedName），必须沿用旧名；
 * - 否则允许原型的预设候选名，或任意符合当前题材 `nameRules.npcNameRe` 的合法姓名（不命中违禁/泛称词，不与静态 NPC 或其他已落户活人重名）。
 */
export function isValidDynamicNpcName(
  name: unknown,
  opts: { allowNames?: readonly string[]; lockedName?: string; takenNames?: ReadonlySet<string> } = {}
): name is string {
  if (typeof name !== 'string') return false;
  const trimmed = name.trim();
  if (trimmed !== name || trimmed.length === 0) return false;
  if (opts.lockedName !== undefined) return trimmed === opts.lockedName;
  if (opts.allowNames?.includes(trimmed)) return true;
  const { npcNameRe, bannedDynamicNpcNameRe } = activeWorldStyle().guards.nameRules;
  if (!npcNameRe.test(trimmed)) return false;
  if (bannedDynamicNpcNameRe.test(trimmed)) return false;
  if (STATIC_NPC_NAME_SET.has(trimmed)) return false;
  if (opts.takenNames?.has(trimmed)) return false;
  if (chineseNumbersIn(trimmed).size > 0 || !plainNameRisk(trimmed)) return false;
  return true;
}

export function inspectFreeEncounterProposal(raw: unknown, env: InspectEnv):
  {ok:true; proposal:Proposal} | {ok:false; error:string} {
  if (!isRecord(raw) || !Object.hasOwn(raw,'schema_version')) return inspectV1(raw,env);
  const reject = (error:string) => ({ok:false as const,error});
  if (raw.schema_version !== 2) return reject('schema_version');
  const optionalCategory=Object.hasOwn(raw,'category');
  if(optionalCategory && !FREE_CATEGORIES.some(x=>x===raw.category)) return reject('category_invalid');
  if (!exactKeys(raw,[...(optionalCategory?['category']:[]),'schema_version','event_type','title','narrative','tone','involved_location_id','involved_npcs','choices']))
    return reject('shape_keys');
  if (!EVENT_TYPES.some(x=>x===raw.event_type)) return reject('event_type');
  if (!TONES.some(x=>x===raw.tone)) return reject('tone');
  if (typeof raw.title!=='string' || invalidProse(raw.title)) return reject('title_invalid');
  if (typeof raw.narrative!=='string' || raw.narrative.trim().length<60 || raw.narrative.length>220 ||
    invalidProse(raw.narrative)) return reject('narrative_invalid');
  if (!Array.isArray(raw.involved_npcs) || raw.involved_npcs.length>4) return reject('npc_list_invalid');
  if(!Object.hasOwn(LOCATIONS,env.loc) || raw.involved_location_id!==env.loc) return reject('location_not_current');
  const ids:string[]=[], cast=new Set<string>(), names=new Set<string>();
  const prose=[raw.title,raw.narrative];
  const allowedCast=env.limits?.cast??eventCast(env.loc,LOCATIONS[env.loc]!.tag,0);
  for(const n of raw.involved_npcs) {
    if(!isRecord(n) || !ROLES.some(x=>x===n.role)) return reject('npc_shape');
    if(n.kind==='npc' && exactKeys(n,['kind','id','role']) && typeof n.id==='string') {
      ids.push(n.id);
    } else if(n.kind==='archetype' && exactKeys(n,['kind','archetype_id','role',
      ...(Object.hasOwn(n,'name')?['name']:[]),
      ...(Object.hasOwn(n,'persona_hint')?['persona_hint']:[])])) {
      const a=allowedCast.find(a=>a.id===n.archetype_id);
      if(!a || cast.has(a.id)) return reject('archetype_invalid');
      const pool:readonly string[]=env.limits?.names[a.id]??a.names;
      if(n.name!==undefined && !isValidDynamicNpcName(n.name, {
        allowNames: pool,
        lockedName: env.limits?.lockedArchetypeName,
        takenNames: env.takenDynamicNames
      })) return reject('archetype_name');
      if(n.persona_hint!==undefined) {
        if(typeof n.persona_hint!=='string' || n.persona_hint.trim().length<4 || n.persona_hint.length>36 || invalidProse(n.persona_hint))
          return reject('archetype_hint_invalid');
        prose.push(n.persona_hint);
      }
      if(typeof n.name==='string') names.add(n.name);
      cast.add(a.id);
    } else return reject('npc_shape');
  }
  if(!Array.isArray(raw.choices) || raw.choices.length<2 || raw.choices.length>4) return reject('choices_count');
  const choices=[], signatures=new Set<string>();
  for(const c of raw.choices) {
    if(!isRecord(c) || !exactKeys(c,['id','label','intent_tag','risk_level','cost_hint','check_req','effects',
      ...(Object.hasOwn(c,'chain_next')?['chain_next']:[])])) return reject('choice_keys');
    if(!EVENT_INTENTS.some(x=>x===c.intent_tag)) return reject('intent_invalid');
    if(typeof c.label!=='string' || c.label.length>24 || typeof c.cost_hint!=='string') return reject('choice_text');
    prose.push(c.label,c.cost_hint);
    if(isRecord(c.check_req) && c.check_req.attr==='soul_strength') return reject('check_attr_invalid');
    if(!Array.isArray(c.effects) || c.effects.length<1 || c.effects.length>3) return reject('effect_count');
    const types=new Set<string>();
    for(const e of c.effects) {
      if(!isRecord(e) || typeof e.type!=='string' || !(env.limits?.effects??WORLD_EFFECTS).some(t=>t===e.type))
        return reject('effect_type');
      if(types.has(e.type)) return reject('duplicate_effect');
      types.add(e.type);
      const targeted=['status_add','relation_delta','trigger_battle','world_shift'].includes(e.type);
      const optionalTarget = e.type === 'discover_place';
      const allowedEffectKeys = targeted
        ? ['type','magnitude','target']
        : optionalTarget && Object.hasOwn(e, 'target')
          ? ['type','magnitude','target']
          : ['type','magnitude'];
      if(!exactKeys(e,allowedEffectKeys)) return reject('effect_keys');
      if(!FREE_MAGNITUDES.some(m=>m===e.magnitude)) return reject('magnitude_invalid');
      if(targeted && typeof e.target!=='string') return reject('target_invalid');
      if(e.type==='status_add' && !ALLOWED_EVENT_STATUS_IDS.some(x=>x===e.target)) return reject('status_invalid');
      if(e.type==='relation_delta' && !ids.some(x=>x===e.target)) return reject('relation_target');
      if(e.type==='trigger_battle' && !env.limits?.beasts.some(x=>x===e.target)) return reject('battle_target');
      if(e.type==='world_shift' && !(env.limits?.worldShifts.some(x=>x.target===e.target) ?? isAllowedWorldShiftTarget(env.loc, e.target)))
        return reject('world_shift_target');
      if(e.type==='discover_place' && Object.hasOwn(e, 'target') && !isDynamicMapTheme(e.target))
        return reject('discover_theme_invalid');
    }
    if(types.has('retreat') && types.size!==1) return reject('retreat_exclusive');
    if(types.has('trigger_battle') && [...types].some(t=>!['mp_cost','hp_damage','trigger_battle'].includes(t))) return reject('battle_unsettled');
    if(types.has('start_chain')!==Object.hasOwn(c,'chain_next')) return reject('chain_required');
    if(types.has('start_chain')) {
      const next=c.chain_next;
      if(!isRecord(next) || !exactKeys(next,['chain_title','hint',...(Object.hasOwn(next,'ttl_ticks')?['ttl_ticks']:[])]))
        return reject('chain_keys');
      if(typeof next.chain_title!=='string' || !next.chain_title.trim() || next.chain_title.length>30 ||
         typeof next.hint!=='string' || !next.hint.trim() || next.hint.length>40) return reject('chain_text');
      if(Object.hasOwn(next,'ttl_ticks') && (typeof next.ttl_ticks!=='number' || !Number.isInteger(next.ttl_ticks) ||
        next.ttl_ticks<30 || next.ttl_ticks>200)) return reject('chain_ttl');
      prose.push(next.chain_title,next.hint);
    }
    signatures.add([...types].sort().join('|'));
    // 仅复用 V1 对地点、真实角色、选项编号与检定的校验。效果已逐项按 V2 验过。
    choices.push({id:c.id,label:c.label,cost_hint:c.cost_hint,risk_level:c.risk_level,check_req:c.check_req,
      intent_tag:'observe',outcome:{type:'retreat',magnitude:'small'}});
  }
  if(prose.some(invalidProse)) return reject('prose_invalid');
  const text=prose.join('\n');
  if(EVENT_ARCHETYPES.some(a=>a.names.some(n=>!names.has(n) && text.includes(n))) ||
    Object.entries(NPCS).some(([id,n])=>n.name.length>1 && text.includes(n.name) && (!ids.includes(id) ||
      (env.names && !env.names.includes(n.name)))) ||
    (env.worldDynamicNpcs?.some(d => d.name.length > 1 && text.includes(d.name) && !ids.includes(d.id) && !names.has(d.name)) ?? false) ||
    (env.offsiteSectLeaderNames && [...env.offsiteSectLeaderNames].some(n => n.length > 1 && !names.has(n) && text.includes(n)))) return reject('unlisted_name');
  const checked=inspectV1({title:raw.title,narrative:raw.narrative,category:'opportunity',
    involved_location_id:raw.involved_location_id,involved_npc_ids:ids,choices},env);
  if(!checked.ok) return checked;
  if(signatures.size<2) return reject('choices_too_similar');
  return {ok:true,proposal:raw as unknown as WorldProposal};
}

function peopleOf(proposal:Proposal):string[] {
  return 'schema_version' in proposal ? proposal.involved_npcs.flatMap(n=>n.kind==='npc'?[n.id]:[]) : proposal.involved_npc_ids;
}

/** 严格校验模型提案；任何未注册 id/属性/效果或形状不合法都返回 null（调用方回退固定池）。 */
export function validateFreeEncounterProposal(raw: unknown, env: { loc: string; aliveNpcIds: ReadonlySet<string> }): Proposal | null {
  const r = inspectFreeEncounterProposal(raw, env);
  return r.ok ? r.proposal : null;
}

function aliveNpcsAt(p: Player): Array<{ id: string; name: string }> {
  const w = world();
  const out: Array<{ id: string; name: string }> = [];
  for (const [id, st] of Object.entries(w.npc)) {
    if (st.loc !== p.loc || st.departed === true || !isNpcAliveAt(w,id,p.loc) || hiddenAsleep(w, p, id)) continue;
    const def = npcDefOf(w, id);
    if (def) out.push({ id, name: displayNameOf(w,p,id) });
  }
  return out.slice(0, 12);
}

function promptSnapshot(p: Player, npcs: Array<{ id: string; name: string }>): string {
  const w = world();
  const loc = LOCATIONS[p.loc];
  const realmName = p.cultivation ? playerStageName(p) : (['凡人', '炼气一层', '炼气二层'][p.realm] ?? '凡人');
  const foggedNpcs = npcs.map(n => {
    const def = npcDefOf(w, n.id);
    return {
      ...n,
      ...perceivedNpcAuraForPrompt(p, { id: n.id, name: n.name, realm: def?.realm ?? 0 })
    };
  });
  return JSON.stringify({
    loc: p.loc,
    location_name: loc?.name ?? p.loc,
    location_desc: loc?.desc ?? '',
    realm: realmName,
    note: '这是裁剪后的事实快照；只能使用这里出现的地点与在场存活 NPC，敌我修为感知已按神识信息迷雾裁剪。',
    present_npcs: foggedNpcs,
    allowed_categories: FREE_CATEGORIES,
    allowed_outcomes: FREE_OUTCOMES,
    allowed_attrs: CHECK_ATTRS,
    allowed_risk: FREE_RISKS,
    registered_items: Object.keys(ITEMS).slice(0, 80)
  });
}

type StoredProposal = { event_id?: string; proposal: Proposal; source: EventSource };
function pendingRowOf(row: Record<string,unknown>) {
  try {
    const raw = JSON.parse(String(row.body));
    const value: StoredProposal = raw.event_id ? raw : {proposal:raw,source:{mode:'ambient'}};
    return {...value, createdTick:Number(row.created_tick),status:String(row.status)};
  } catch { return null; }
}

function worldContext(p:Player,source:EventSource,focusNpcId?:string) {
  const w=world(), state=progressOf(p.id,w.tick);
  const chain=source.mode==='chain'?state.chain:null;
  const pAge=playerAgeViewOf(p,w.day);
  // 追问旧事时，只授权在场且亲历过、或经规则渠道获知此事的人作答。
  const npcs=aliveNpcsAt(p).filter(n=>!chain || knowsChain(p,n.id,chain)).map(n=>{
    const def=npcDefOf(w,n.id);
    const nAge=npcAgeProfileOf(w,n.id,def?.realm??0);
    const dossier=dossierOf(w,n.id);
    const honor=honorificGuidanceOf({
      npcAge:nAge.ageYears, npcRealm:def?.realm??0,
      playerAge:pAge.ageYears, playerRealm:p.realm,
      playerGender:p.flags.demographics?.gender
    });
    const aura = perceivedNpcAuraForPrompt(p, { id: n.id, name: n.name, realm: def?.realm ?? 0 });
    return {
      ...n,...(chain?{evidence:chain.informed?.includes(n.id)?'本人转述，未曾目击':'有知情记录'}:{}),
      relation:relationBand(relationOf(w.npc[n.id]!,p.id).score),
      age_years:nAge.ageYears, life_stage:nAge.lifeStageLabel, aging_note:nAge.agingNote,
      address_hint:honor.npcCallsPlayer,
      ...aura,
      ...(dossier?{appearance:dossier.appearance,speech_style:dossier.speechStyle,obsession:dossier.obsession}:{})
    };
  });
  if (focusNpcId) {
    npcs.sort((a, b) => (a.id === focusNpcId ? -1 : b.id === focusNpcId ? 1 : 0));
  }
  const focusNpc = focusNpcId ? npcs.find(n => n.id === focusNpcId) : undefined;
  const focusSt = focusNpcId ? w.npc[focusNpcId] : undefined;
  const focusDef = focusNpcId ? npcDefOf(w, focusNpcId) : null;
  const frontier = resolveFrontierContext(p, w);
  const limits=limitsFor(p,state.chain,!!chain,npcs.length,state.clues.length,frontier);
  const perceivedBeasts = beastPool(p).map(b =>
    perceivedBeastForPrompt(p, { key: b.key, name: b.name, hp: b.hp, atk: b.atk, rank: enemyRankOf(b.key) })
  );
  const worldDynamicNpcs = Object.entries(w.npcDefs ?? {})
    .map(([id, d]) => ({ id, name: d.identity?.name ?? '' }))
    .filter(x => x.name.length > 0);
  const localClan = visibleHiddenClanAtLocation(p.loc, p.id);
  const takenDynamicNames = new Set<string>(worldDynamicNpcs.map(x => x.name));
  const offsiteSectLeaderNames = new Set<string>();
  try {
    for (const s of ensureDynamicSectsSync()) {
      if (s.leaderName) {
        takenDynamicNames.add(s.leaderName);
        if (s.anchorLoc !== p.loc) offsiteSectLeaderNames.add(s.leaderName);
      }
    }
    for (const h of allHiddenClanPersonNames()) {
      takenDynamicNames.add(h.name);
      if (!localClan || localClan.clanId !== h.clanId) {
        offsiteSectLeaderNames.add(h.name);
      }
    }
  } catch { /* 非库环境静默跳过 */ }
  const env:InspectEnv={
    loc:p.loc,aliveNpcIds:new Set(npcs.map(n=>n.id)),names:npcs.map(n=>n.name),limits,takenDynamicNames,worldDynamicNpcs,offsiteSectLeaderNames
  };
  const recent=recentDecisions(p.id);
  const playerTraits = listActiveTraits(p.id).slice(0, 5).map(t => ({
    kind: t.kindLabel, name: t.name, summary: t.summary, foreshadow: t.foreshadow
  }));
  const gazette = townGazetteForLocation(p.loc);
  const sectAffair = sectAffairForLocation(p.loc);
  const localSect = dynamicSectAtLocation(p.loc, p.id);
  const pulse = activeGlobalPulseOf(w, { loc: p.loc, player: p });
  const view={
    schema_version:2,player:{loc:p.loc,location_name:LOCATIONS[p.loc]!.name,location_tags:[LOCATIONS[p.loc]!.tag],
      realm_name:playerStageName(p),aspiration:ASPIRATIONS[state.aspiration],time:{day:w.day,hour:w.hour},
      age_years:pAge.ageYears,age_label:pAge.ageLabel,lifespan_max:pAge.lifespanMax,
      remaining_lifespan:pAge.remainingYears,life_stage:pAge.lifeStageLabel,
      recent_statuses:activeStatuses(p,w.tick).map(s=>s.name).slice(-5),
      recent_event_titles:recent.map(x=>x.title),recent_event_types:recent.map(x=>x.event_type),
      ...(playerTraits.length ? { traits: playerTraits } : {})},
    ...(gazette ? { town_gazette: { town_name: gazette.townName, theme: gazette.seedLabel, title: gazette.title, sketch: gazette.sketch, rumors: gazette.rumors } } : {}),
    ...(sectAffair ? { sect_affair: { sect_name: sectAffair.sectName, kind: sectAffair.affairLabel, title: sectAffair.title, notice: sectAffair.notice, rumors: sectAffair.rumors } } : {}),
    ...(localSect ? { dynamic_sect: { name: localSect.name, style: localSect.styleLabel, alignment: localSect.alignmentLabel, creed: localSect.creed, leader: `${localSect.leaderTitle}${localSect.leaderName}`, signature_art: localSect.signatureArt, standing: localSect.relation?.band ?? '萍水初识' } } : {}),
    ...(localClan ? { hidden_clan: { name: localClan.name, lineage: localClan.lineageLabel, stance: localClan.stanceLabel, creed: localClan.creed, patriarch: localClan.patriarchName, elder: localClan.elderName, heirloom_art: localClan.heirloomArt, rank: localClan.relation.rankLabel } } : {}),
    ...(hasGlobalPulse(pulse) ? {
      global_pulse: {
        ...(pulse.activeIncidents.length ? { active_incidents: pulse.activeIncidents.map(i => i.summary) } : {}),
        ...(pulse.majorWorldIncidents.length ? { major_world_incidents: pulse.majorWorldIncidents.map(i => `${i.title}（${i.phase}）`) } : {}),
        ...(pulse.situationHighlights.length ? { situation_highlights: pulse.situationHighlights } : {}),
        ...(pulse.localScarce.length ? { local_scarce_resources: pulse.localScarce.map(s => s.title) } : {}),
        ...(pulse.livingHighlights.length ? { living_world_highlights: pulse.livingHighlights } : {})
      }
    } : {}),
    aspiration_lens:ASPIRATION_LENSES[state.aspiration],
    ...(focusNpc ? {
      interaction_focus: {
        npc_id: focusNpc.id,
        npc_name: focusNpc.name,
        relation_band: focusNpc.relation,
        life_stage: focusNpc.life_stage,
        ...(focusSt?.activity ? { current_activity: focusSt.activity } : {}),
        ...(focusDef?.desc ? { npc_desc: focusDef.desc } : {}),
        instruction: '本次为围绕该在场人物展开的专属随机互动事件：involved_npcs 必须包含该 npc_id，且至少给出一个可增进交情（relation_delta 指向该 npc_id）的积极互动选项与一个稳妥/退开选项。'
      }
    } : {}),
    source:publicSource(source),present_npcs:npcs,active_chain:chain?chainView(chain):null,
    clues:state.clues.map(({title,hint})=>({title,hint})),
    available_archetypes:limits.cast.map(a=>a.id),archetype_labels:Object.fromEntries(limits.cast.map(a=>[a.id,a.label])),
    name_candidates:limits.names,
    name_policy:limits.lockedArchetypeName
      ? `延续既有事件链，必须沿用旧人姓名「${limits.lockedArchetypeName}」`
      : '新偶遇可自由拟定 2~4 字古风中文姓名（勿用数字或与已知熟人重名），name_candidates 仅作风格参考；可附 persona_hint（≤36字外貌/执念白描）',
    existing_dynamic_names:[...takenDynamicNames].slice(0,24),
    ...(frontier.mode === 'inside_dynamic' && frontier.currentDynamic ? {
      dynamic_place_context: {
        branch_title: frontier.currentDynamic.branchTitle,
        node_name: frontier.currentDynamic.nodeName,
        lore: frontier.currentDynamic.lore,
        discoverer: frontier.currentDynamic.discovererName,
        origin_title: frontier.currentDynamic.originTitle,
        ...(frontier.currentDynamic.featureName ? {
          feature_name: frontier.currentDynamic.featureName,
          feature_claimed: !!frontier.currentDynamic.featureClaimed
        } : {}),
        instruction: '玩家当前身处这片由过往奇遇开辟的新地界，场景与冲突宜紧扣此地风貌与来历展开。'
      }
    } : {}),
    ...(frontier.mode === 'reuse_existing' && frontier.reusableBranch ? {
      existing_frontier_rumor: {
        title: frontier.reusableBranch.title,
        lore: frontier.reusableBranch.lore,
        near_anchor: frontier.reusableBranch.anchorName,
        discoverer: frontier.reusableBranch.discovererName,
        instruction: '本大区已有一处前人开辟但玩家尚未发现的隐秘地界；可在合适选项中借传闻、痕迹或 clue_add 引出此地线索，不必另辟新地。'
      }
    } : {}),
    ...(frontier.mode === 'can_grow' && frontier.growthHint ? {
      frontier_growth_hint: {
        zone_name: frontier.growthHint.zoneTitle,
        near_anchor: frontier.growthHint.anchorName,
        terrain: frontier.growthHint.anchorTerrain,
        max_new_nodes: Math.min(3, frontier.growthHint.remainingZoneNodes, frontier.growthHint.remainingGlobalNodes),
        preferred_themes: frontier.growthHint.preferredThemes,
        instruction: '本次快照允许在合适探索/查探选项中使用 discover_place（可选 target 取自 allowed_discover_themes）；若与 start_chain 搭配可延伸 2~3 格秘径并让后续事件链落在新地界深处。'
      },
      allowed_discover_themes: DYNAMIC_MAP_THEMES
    } : {}),
    allowed_event_types:EVENT_TYPES,allowed_effects:limits.effects,
    allowed_status_ids:ALLOWED_EVENT_STATUS_IDS,beasts_by_region:limits.beasts,
    ...(perceivedBeasts.length ? { perceived_beasts: perceivedBeasts } : {}),
    items_by_tag:{materials:limits.items},
    allowed_world_shifts:limits.worldShifts.map(s=>({target:s.target,label:s.label,current_band:qualitativeBandOfVar(w,s.varKey)})),
    allowed_intents:EVENT_INTENTS,allowed_check_attrs:CHECK_ATTRS.filter(x=>x!=='soul_strength'),
    allowed_roles:ROLES,allowed_tones:TONES
  };
  return {env,view};
}
const requesting = new Set<string>();
export function proposing(id:string):boolean { return requesting.has(id); }
type Roll = {ok:true;proposal:Proposal;event_id?:string;fallback:'fixed_pool'} |
  {ok:false;error:string;fallback:'fixed_pool';stale?:boolean};

/** 仅剥离模型常见无害空字段（如非目标效果上的 target:null、无 start_chain 时的 chain_next:null），不放宽任何安全白名单。 */
function normalizeLiveWorldProposal(raw: unknown): unknown {
  if (!isRecord(raw) || raw.schema_version !== 2) return raw;
  const out: Record<string, unknown> = { ...raw };
  if (typeof out.title === 'string') out.title = out.title.trim();
  if (typeof out.narrative === 'string') out.narrative = out.narrative.trim();
  if (out.category === null || out.category === '') delete out.category;
  if (Array.isArray(out.involved_npcs)) {
    out.involved_npcs = out.involved_npcs.map(n => {
      if (!isRecord(n)) return n;
      if (n.kind === 'archetype') {
        const copy = { ...n };
        if (typeof copy.name === 'string') copy.name = copy.name.trim();
        if (typeof copy.persona_hint === 'string') copy.persona_hint = copy.persona_hint.trim();
        if (copy.name === null || copy.name === '') delete copy.name;
        if (copy.persona_hint === null || copy.persona_hint === '') delete copy.persona_hint;
        return copy;
      }
      return n;
    });
  }
  if (Array.isArray(out.choices)) {
    out.choices = out.choices.map(c => {
      if (!isRecord(c)) return c;
      const copy: Record<string, unknown> = { ...c };
      if (typeof copy.label === 'string') copy.label = copy.label.trim();
      if (typeof copy.cost_hint === 'string') copy.cost_hint = copy.cost_hint.trim();
      if (Array.isArray(copy.effects)) {
        copy.effects = copy.effects.map(e => {
          if (!isRecord(e)) return e;
          const targeted = typeof e.type === 'string' && ['status_add', 'relation_delta', 'trigger_battle', 'world_shift'].includes(e.type);
          if (!targeted && (e.target === null || e.target === '')) {
            const ec = { ...e }; delete ec.target; return ec;
          }
          if (e.type === 'discover_place' && typeof e.target === 'string' && !isDynamicMapTheme(e.target)) {
            const ec = { ...e }; delete ec.target; return ec;
          }
          return e;
        });
      }
      const hasChain = Array.isArray(copy.effects) && copy.effects.some(e => isRecord(e) && e.type === 'start_chain');
      if (!hasChain && (copy.chain_next === null || copy.chain_next === '')) delete copy.chain_next;
      if (isRecord(copy.chain_next)) {
        const cn = { ...copy.chain_next };
        if (typeof cn.chain_title === 'string') cn.chain_title = cn.chain_title.trim();
        if (typeof cn.hint === 'string') cn.hint = cn.hint.trim();
        copy.chain_next = cn;
      }
      return copy;
    });
  }
  return out;
}

export async function requestFreeProposal(playerId:string): Promise<Roll> {
  const fail = (error:string, stale=false):Roll => ({ok:false,error,stale,fallback:'fixed_pool'});
  if (requesting.has(playerId)) return fail('inflight',true);
  const p = loadPlayerById(playerId);
  if (!p || !(p.loc in LOCATIONS)) return fail('bad_location',true);
  const blocked = () => getPendingFreeEncounter(playerId) !== null;
  if (blocked() || (engine && otherBreakpoint(p))) return fail('pending',true);
  if (!isAiEnabled() || !isWorldModuleAiEnabled('free_encounter')) {
    return fail(!isAiEnabled() ? 'ai_disabled' : 'module_disabled');
  }
  const npcs = aliveNpcsAt(p);
  const w = world();
  const state = progressOf(playerId,w.tick);
  const source: EventSource = engine ? selectSource(p,state) : {mode:'ambient'};
  const event_id = engine ? 'evt_'+randomUUID() : undefined;
  const context=engine?worldContext(p,source):null;
  const snapshot=context?JSON.stringify(context.view):promptSnapshot(p,npcs);
  requesting.add(playerId);
  try {
    const r = await requestAi({
      kind:'free_encounter_proposal',view:{kind:'free_encounter_proposal',ruleText:snapshot,loc:p.loc},
      accounting:{playerId:p.id,scope:'personal'},
      budget:{...aiBudget('light',Math.max(10000,Math.min(12000,AI_TIMEOUT_MS)),'off'),maxRetries:0,maxOutputTokens:engine ? 1024 : 500}
    });
    const fresh = loadPlayerById(playerId);
    if (!fresh || blocked() || otherBreakpoint(fresh) || !stillValid(fresh,p.loc,[],source))
      return fail('stale_context',true);
    let reason = '';
    const proposal = takeStructured({...r,json:structuredOfResult(r)}, raw => {
      const cleaned = engine ? normalizeLiveWorldProposal(raw) : raw;
      const result = inspectFreeEncounterProposal(cleaned,context?.env??{loc:p.loc,aliveNpcIds:new Set(npcs.map(n=>n.id))});
      if (!result.ok) {reason=result.error;return null;}
      if (engine !== ('schema_version' in result.proposal)) {reason='schema_version';return null;}
      return result.proposal;
    });
    if (!proposal) {
      const errCode = r.ok ? 'schema:'+(reason||'validator_reject') : r.error ?? 'invalid_json';
      domainLog('FREE_PROPOSAL_REJECTED', { loc: p.loc, reason: errCode, aiOk: r.ok, model: r.model, fallbackUsed: !!r.fallbackUsed, chars: r.text?.length ?? 0 });
      return fail(errCode);
    }
    if ((engine && !inspectFreeEncounterProposal(proposal,worldContext(fresh,source).env).ok) ||
        !stillValid(fresh,p.loc,peopleOf(proposal),source)) {
      domainLog('FREE_PROPOSAL_REJECTED', { loc: p.loc, reason: 'stale_context', aiOk: r.ok, model: r.model, fallbackUsed: !!r.fallbackUsed });
      return fail('stale_context',true);
    }
    const tick = world().tick;
    transaction(()=>{
      const body = event_id ? {event_id,proposal,source} : proposal;
      getDb().prepare(`INSERT INTO free_encounters (player_id,body,created_tick,status,result_json,resolved_tick)
        VALUES (?,?,?,'pending',NULL,NULL) ON CONFLICT(player_id) DO UPDATE SET body=excluded.body,
        created_tick=excluded.created_tick,status='pending',result_json=NULL,resolved_tick=NULL`)
        .run(playerId,JSON.stringify(body),tick);
      if (engine) spendSlot(playerId,source);
    });
    return {ok:true,proposal,event_id,fallback:'fixed_pool'};
  } catch { return fail('proposal_failed'); }
  finally { requesting.delete(playerId); }
}

const NPC_INTERACT_EVENT_COOLDOWN_TICKS = 6;
const npcInteractEventLastTick = new Map<string, number>();

export function resetNpcInteractEventCooldownForTests(): void {
  npcInteractEventLastTick.clear();
}

export function npcInteractEventCooldownLeft(playerId: string): number {
  const last = npcInteractEventLastTick.get(playerId);
  if (last === undefined) return 0;
  return Math.max(0, NPC_INTERACT_EVENT_COOLDOWN_TICKS - (world().tick - last));
}

function buildRuleNpcInteractionProposal(p: Player, npcId: string, context: ReturnType<typeof worldContext>): WorldProposal {
  const w = world();
  const npcName = displayNameOf(w, p, npcId);
  const locName = LOCATIONS[p.loc]?.name ?? '此地';
  const score = relationOf(w.npc[npcId]!, p.id).score;
  const variant = Math.abs((w.tick + npcId.length * 7 + p.loc.length * 13) % 3);
  const titlePool = [
    `${npcName}的片刻闲叙`,
    `与${npcName}论道问途`,
    `${locName}偶逢${npcName}`
  ];
  const narrativePool = [
    `你在${locName}驻足时，正巧撞见${npcName}神色微动，似在思量手头琐事。四周人声微远，风拂过檐角石阶，${npcName}抬眼望向你，微微颔首似有话欲言又止，神态间透着几分试探与期许。`,
    `${locName}清风徐来，${npcName}正借隙打理随身旧物，见你走近便顺势停手。两人寒暄片刻，${npcName}忽然提起眼下修行与世道风声，言辞克制却隐约留出话头，正等你接上此番机缘。`,
    `行经${locName}转角，你与${npcName}不期而遇。${npcName}见你气度沉静，便邀你在旁稍歇片刻，低声说起近日所见所闻与修行心得，举止间既有切磋之意，也带着几分结交之心。`
  ];
  const canClue = context.env.limits?.effects.includes('clue_add') ?? false;
  const choiceBEffects: WorldEffect[] = canClue
    ? [{ type: 'relation_delta', magnitude: 'small', target: npcId }, { type: 'clue_add', magnitude: 'small' }]
    : [{ type: 'relation_delta', magnitude: 'small', target: npcId }, { type: 'stones_gain', magnitude: 'small' }];
  const tone: WorldProposal['tone'] = score < 0 ? 'tense' : 'warm';
  return {
    schema_version: 2,
    event_type: 'social',
    tone,
    title: titlePool[variant]!,
    narrative: narrativePool[variant]!,
    involved_location_id: p.loc,
    involved_npcs: [{ kind: 'npc', id: npcId, role: 'source' }],
    choices: [
      {
        id: 'A',
        label: '倾心相谈，顺手相助',
        intent_tag: 'talk',
        risk_level: 'low',
        cost_hint: '稍费心神，有望深交与悟道',
        check_req: { attr: 'insight', dc: 9 },
        effects: [
          { type: 'relation_delta', magnitude: 'medium', target: npcId },
          { type: 'cult_gain', magnitude: 'small' }
        ]
      },
      {
        id: 'B',
        label: '留心察言，细问近况',
        intent_tag: 'observe',
        risk_level: 'low',
        cost_hint: '稳妥周全，略增印象',
        check_req: null,
        effects: choiceBEffects
      },
      {
        id: 'C',
        label: '拱手辞别，改日再叙',
        intent_tag: 'avoid',
        risk_level: 'low',
        cost_hint: '不作多留，安然离去',
        check_req: null,
        effects: [{ type: 'retreat', magnitude: 'small' }]
      }
    ]
  };
}

/**
 * 围绕当前在场且清醒的指定 NPC 生成一次专属随机互动事件（优先走大模型 V2 受限 JSON + 全量防幻觉校验；
 * AI 关闭/超时/校验拒收时自动无缝降级为确定性规则专属互动事件卡，挂起为标准待决奇遇卡供玩家拍板）。
 */
export async function requestNpcInteractionEvent(playerId: string, npcId: string): Promise<
  { ok: true; source: 'ai' | 'rule'; proposal: WorldProposal; event_id: string }
  | { ok: false; error: string; message: string }
> {
  if (requesting.has(playerId)) return { ok: false, error: 'inflight', message: '上一场机缘尚在推演中，请稍候。' };
  const p = loadPlayerById(playerId);
  if (!p || !(p.loc in LOCATIONS)) return { ok: false, error: 'bad_location', message: '当前地点无法触发互动。' };
  if (getPendingFreeEncounter(playerId) !== null || otherBreakpoint(p)) {
    return { ok: false, error: 'pending', message: '当前尚有待处理的奇遇、战斗或委托，请先处理完毕。' };
  }
  const cd = npcInteractEventCooldownLeft(playerId);
  if (cd > 0) {
    return { ok: false, error: 'cooldown', message: `与人深交须留余韵，还需 ${cd} 刻后方可再次触发随机互动事件。` };
  }
  const w = world();
  const st = w.npc[npcId];
  if (!st || st.loc !== p.loc || st.departed === true || !isNpcAliveAt(w, npcId, p.loc) || hiddenAsleep(w, p, npcId)) {
    return { ok: false, error: 'npc_unavailable', message: '对方此刻不在近旁或正在歇息。' };
  }

  const event_id = 'evt_' + randomUUID();
  const source: EventSource = { mode: 'ambient' };
  const context = worldContext(p, source, npcId);
  let chosen: WorldProposal | null = null;
  let usedAi = false;

  requesting.add(playerId);
  try {
    if (isAiEnabled() && isWorldModuleAiEnabled('free_encounter')) {
      const r = await requestAi({
        kind: 'free_encounter_proposal',
        view: { kind: 'free_encounter_proposal', ruleText: JSON.stringify(context.view), loc: p.loc },
        accounting: { playerId: p.id, scope: 'personal' },
        budget: { ...aiBudget('light', Math.max(8000, Math.min(12000, AI_TIMEOUT_MS)), 'off'), maxRetries: 0, maxOutputTokens: 1024 }
      });
      let reason = '';
      const aiProposal = takeStructured({ ...r, json: structuredOfResult(r) }, raw => {
        const cleaned = normalizeLiveWorldProposal(raw);
        const res = inspectFreeEncounterProposal(cleaned, context.env);
        if (!res.ok) { reason = res.error; return null; }
        if (!('schema_version' in res.proposal)) { reason = 'schema_version'; return null; }
        if (!res.proposal.involved_npcs.some(n => n.kind === 'npc' && n.id === npcId)) {
          reason = 'missing_focus_npc';
          return null;
        }
        return res.proposal;
      });
      if (aiProposal) {
        chosen = aiProposal;
        usedAi = true;
      } else {
        domainLog('NPC_INTERACT_EVENT_AI_FALLBACK', { npcId, loc: p.loc, reason: r.ok ? (reason || 'validator_reject') : (r.error ?? 'ai_failed') });
      }
    }

    const fresh = loadPlayerById(playerId);
    if (!fresh || fresh.loc !== p.loc || getPendingFreeEncounter(playerId) !== null || otherBreakpoint(fresh)) {
      return { ok: false, error: 'stale_context', message: '人事已变，这次互动未能成形。' };
    }
    const freshW = world();
    const freshSt = freshW.npc[npcId];
    if (!freshSt || freshSt.loc !== fresh.loc || freshSt.departed === true || !isNpcAliveAt(freshW, npcId, fresh.loc) || hiddenAsleep(freshW, fresh, npcId)) {
      return { ok: false, error: 'npc_unavailable', message: '对方已离去或歇息。' };
    }

    if (!chosen) {
      const freshCtx = worldContext(fresh, source, npcId);
      const fallback = buildRuleNpcInteractionProposal(fresh, npcId, freshCtx);
      const checked = inspectFreeEncounterProposal(fallback, freshCtx.env);
      if (!checked.ok || !('schema_version' in checked.proposal)) {
        return { ok: false, error: 'fallback_invalid', message: '此刻气氛平淡，暂未生出波澜。' };
      }
      chosen = checked.proposal;
      usedAi = false;
    }

    const tick = freshW.tick;
    transaction(() => {
      const body = { event_id, proposal: chosen, source };
      getDb().prepare(`INSERT INTO free_encounters (player_id,body,created_tick,status,result_json,resolved_tick)
        VALUES (?,?,?,'pending',NULL,NULL) ON CONFLICT(player_id) DO UPDATE SET body=excluded.body,
        created_tick=excluded.created_tick,status='pending',result_json=NULL,resolved_tick=NULL`)
        .run(playerId, JSON.stringify(body), tick);
    }, true);
    npcInteractEventLastTick.set(playerId, tick);
    return { ok: true, source: usedAi ? 'ai' : 'rule', proposal: chosen, event_id };
  } catch {
    return { ok: false, error: 'event_failed', message: '互动推演暂缓，请稍后再试。' };
  } finally {
    requesting.delete(playerId);
  }
}

export function getPendingFreeEncounter(playerId:string):PendingFreeEncounter|null {
  const row = getDb().prepare("SELECT * FROM free_encounters WHERE player_id=? AND status='pending'").get(playerId);
  const parsed = row && pendingRowOf(row);
  if (!parsed) return null;
  return {proposal:parsed.proposal,createdTick:parsed.createdTick,event_id:parsed.event_id,
    ...(parsed.event_id ? {source:publicSource(parsed.source)} : {})};
}

/** 根据角色当下志向、在场人物与当地资源池，为 V2 奇遇实时计算可选的志向专属解法（纯读）。 */
export function aspirationChoiceFor(p: Player, proposal: Proposal): AspirationChoice | null {
  if (!('schema_version' in proposal)) return null;
  const w = world();
  const state = progressOf(p.id, w.tick);
  const realNpcId = proposal.involved_npcs.flatMap(n =>
    n.kind === 'npc' && isNpcAliveAt(w, n.id, p.loc) && !w.npc[n.id]?.departed && !hiddenAsleep(w, p, n.id) ? [n.id] : [])[0];
  return aspirationChoiceOf(state.aspiration, {
    realNpcId,
    hasItemPool: itemPool(p).length > 0,
    hasClueRoom: state.clues.length < 12,
    eventType: proposal.event_type
  });
}

/** 仅在主动继续托管时清理过期卡，状态轮询无副作用。 */
export function releaseInvalidProposal(p:Player):boolean {
  const row=getDb().prepare("SELECT * FROM free_encounters WHERE player_id=? AND status='pending'").get(p.id);
  const parsed=row && pendingRowOf(row);
  if(!parsed?.event_id) return false;
  if(stillValid(p,parsed.proposal.involved_location_id,peopleOf(parsed.proposal),parsed.source) &&
    inspectFreeEncounterProposal(parsed.proposal,worldContext(p,parsed.source).env).ok) return false;
  return discardFreeEncounter(p.id,parsed.event_id,'expired');
}

export function discardFreeEncounter(playerId:string,eventId?:string,recordReason?:'discarded'|'expired'):boolean {
  const db = getDb();
  const prev = recordReason && eventId
    ? db.prepare("SELECT * FROM free_encounters WHERE player_id=? AND status='pending' AND json_extract(body,'$.event_id') IS ?")
        .get(playerId, eventId) as Record<string, unknown> | undefined
    : undefined;
  const w = world();
  const changed = db.prepare(`UPDATE free_encounters SET status='discarded',resolved_tick=?
    WHERE player_id=? AND status='pending' AND json_extract(body,'$.event_id') IS ?`)
    .run(w.tick,playerId,eventId ?? null).changes===1;
  if (changed && recordReason && eventId && prev) {
    const parsed = pendingRowOf(prev);
    if (parsed?.event_id) {
      const locId = parsed.proposal.involved_location_id;
      const locName = LOCATIONS[locId]?.name ?? locId;
      const title = recordReason === 'expired' ? `散去 · ${parsed.proposal.title}` : `放弃 · ${parsed.proposal.title}`;
      const body = recordReason === 'expired'
        ? `地点：${locName}；人事已变，奇遇「${parsed.proposal.title}」已散，未能成行。`
        : `地点：${locName}；你选择先不理会奇遇「${parsed.proposal.title}」。`;
      const factId = appendEventsWithIds(w, [{
        t: 'sys', actor: playerId, loc: locId, audience: 'self', memo: true, text: body
      }]).ids[0] ?? 0;
      const pForAge = loadPlayerById(playerId);
      rememberEntryOnce(playerId, {
        id: `${recordReason === 'expired' ? 'exp' : 'disc'}_${eventId}`,
        tick: w.tick, day: w.day, title, body, factId,
        subjectId: peopleOf(parsed.proposal)[0],
        eventType: recordReason,
        ...(pForAge ? { playerAge: playerAgeViewOf(pForAge, w.day).ageYears } : {})
      });
    }
  }
  return changed;
}

const MAG_INDEX: Record<FreeMagnitude, 1 | 2 | 3> = { small: 1, medium: 2, large: 3 };

/** 玩家拍板：先规则检定与落账（同步事务），再让 LLM 做结果演绎（失败回退事实原文）。 */
export async function resolveFreeEncounter(playerId: string, choiceId: string, eventId?: string): Promise<FreeResolveResult> {
  // 若玩家所选选项包含 discover_place，在事务外先做短超时 AI 地界预锻造（零 DB/内存写入，失败退回规则草案）
  let preparedDynamicPlace: PreparedDynamicPlaceForge | null = null;
  let reusableFrontierBranchId: string | undefined;
  try {
    const db = getDb();
    const peekRow = db.prepare('SELECT * FROM free_encounters WHERE player_id = ?').get(playerId) as Record<string, unknown> | undefined;
    const peekParsed = peekRow ? pendingRowOf(peekRow) : null;
    if (peekParsed && peekParsed.status === 'pending' && peekParsed.event_id === eventId && 'schema_version' in peekParsed.proposal) {
      const peekPlayer = loadPlayerById(playerId);
      if (peekPlayer) {
        const w = world();
        const frontier = resolveFrontierContext(peekPlayer, w);
        if (frontier.mode === 'reuse_existing' && frontier.reusableBranch) {
          reusableFrontierBranchId = frontier.reusableBranch.branchId;
        }
        const isAsp = choiceId === 'ASP';
        const aspChoice = isAsp ? aspirationChoiceFor(peekPlayer, peekParsed.proposal) : null;
        const peekChoice = isAsp ? aspChoice : peekParsed.proposal.choices.find(c => c.id === choiceId);
        const discoverEff = peekChoice && 'effects' in peekChoice
          ? peekChoice.effects.find(e => e.type === 'discover_place')
          : undefined;
        if (discoverEff && peekChoice && frontier.mode === 'can_grow') {
          const seed = `${playerId}:${eventId ?? peekParsed.createdTick}:${choiceId}`;
          const aspBonus = aspChoice ? aspChoice.checkBonus : 0;
          const traitBonus = peekChoice.check_req ? traitCheckBonusOf(peekPlayer.id, peekChoice.check_req.attr) : 0;
          const townGz = peekChoice.check_req ? townGazetteForLocation(peekPlayer.loc) : null;
          const sectAf = peekChoice.check_req ? sectAffairForLocation(peekPlayer.loc) : null;
          const bonusMod = aspBonus + traitBonus + (townGz?.mods.exploreCheckMod ?? 0) + (sectAf?.mods.checkMod ?? 0);
          const preCheck = peekChoice.check_req ? checkAttr(peekPlayer, peekChoice.check_req.attr, peekChoice.check_req.dc, seed, bonusMod) : null;
          const willPass = !preCheck || preCheck.outcome === 'success' || preCheck.outcome === 'crit_success';
          if (willPass && eventId) {
            const hasChain = peekChoice.effects.some(e => e.type === 'start_chain');
            preparedDynamicPlace = await prepareDynamicPlaceForge({
              player: peekPlayer,
              world: w,
              eventId,
              originTitle: peekParsed.proposal.title,
              originNarrative: peekParsed.proposal.narrative,
              hasChain,
              magnitude: discoverEff.magnitude,
              requestedTheme: discoverEff.target
            });
          }
        }
      }
    }
  } catch { /* 预锻造异常静默跳过，事务内走确定性规则兜底 */ }

  const afterCommit:Array<()=>void>=[];
  let newlyMaterialized: EncounterMaterializeResult | null = null;
  let newlyGrantedTrait: { traitId: string; themeHint: string } | null = null;
  let cascadeEvents: GameEvent[] = [];
  let outcome: FreeResolveResult | null = null;
  try {
    outcome = transaction<FreeResolveResult>(() => {
      const db = getDb();
      const row = db.prepare('SELECT * FROM free_encounters WHERE player_id = ?').get(playerId) as Record<string, unknown> | undefined;
      if (!row) return { ok: false, error: 'no_pending' };
      const parsed = pendingRowOf(row);
      if (!parsed) return { ok: false, error: 'pending_corrupt' };
      if (parsed.event_id !== eventId) return {ok:false,error:'stale_event'};
      if (parsed.status !== 'pending') return { ok: false, error: 'already_resolved' };
      const p = loadPlayerById(playerId);
      if (!p) return { ok: false, error: 'player_not_found' };
      const tick = world().tick;
      const isAsp = choiceId === 'ASP';
      const aspChoice = isAsp && 'schema_version' in parsed.proposal ? aspirationChoiceFor(p, parsed.proposal) : null;
      const choice = isAsp ? aspChoice : parsed.proposal.choices.find(c => c.id === choiceId);
      if (!choice) return { ok: false, error: 'unknown_choice' };
      if (eventId && !stillValid(p,parsed.proposal.involved_location_id,peopleOf(parsed.proposal),parsed.source)) {
        discardFreeEncounter(playerId,eventId,'expired');
        return {ok:false,error:'stale_context'};
      }
      if (eventId && otherBreakpoint(p)) return {ok:false,error:'pending'};
      const seed = `${playerId}:${eventId ?? parsed.createdTick}:${choiceId}`;
      const aspBonus = aspChoice ? aspChoice.checkBonus : 0;
      const traitBonus = choice.check_req ? traitCheckBonusOf(p.id, choice.check_req.attr) : 0;
      const townGz = choice.check_req ? townGazetteForLocation(p.loc) : null;
      const sectAf = choice.check_req ? sectAffairForLocation(p.loc) : null;
      const townCheckBonus = townGz?.mods.exploreCheckMod ?? 0;
      const sectCheckBonus = sectAf?.mods.checkMod ?? 0;
      const bonusMod = aspBonus + traitBonus + townCheckBonus + sectCheckBonus;
      const check = choice.check_req ? checkAttr(p, choice.check_req.attr, choice.check_req.dc, seed, bonusMod) : null;
      if ('effects' in choice) {
        if (!eventId || !('schema_version' in parsed.proposal)) return {ok:false,error:'pending_corrupt'};
        if (!inspectFreeEncounterProposal(parsed.proposal,worldContext(p,parsed.source).env).ok) {
          discardFreeEncounter(playerId,eventId,'expired');
          return {ok:false,error:'stale_context'};
        }
        const notes: string[] = [];
        if (aspChoice) notes.push(`志向「${aspChoice.aspirationLabel}」契合（检定 +${aspChoice.checkBonus}）`);
        if (traitBonus !== 0) notes.push(`命格词条修正（检定 ${traitBonus > 0 ? '+' : ''}${traitBonus}）`);
        if (townCheckBonus > 0 && townGz) notes.push(`${townGz.townName}「${townGz.seedLabel}」时局助力（检定 +${townCheckBonus}）`);
        if (sectCheckBonus > 0 && sectAf) notes.push(`${sectAf.sectName}「${sectAf.affairLabel}」风波助力（检定 +${sectCheckBonus}）`);
        const note = notes.length ? notes.join('；') : undefined;
        return settleWorldChoice({
          p,proposal:parsed.proposal,choice,eventId,source:parsed.source,check,note,afterCommit,
          preparedDynamicPlace,
          reusableFrontierBranchId,
          onMaterialized: m => { newlyMaterialized = m; },
          onTraitGranted: t => { newlyGrantedTrait = t; },
          onCascadeEvents: evs => { cascadeEvents = evs; }
        });
      }
      const effect=choice.outcome;
      const passed = !check || check.outcome === 'success' || check.outcome === 'crit_success' || check.outcome === 'partial';
      const factor = !check ? 1 : check.outcome === 'partial' ? 0.5 : passed ? 1 : 0;
      const mag = MAG_INDEX[effect.magnitude];
      const applied: NonNullable<FreeResolveResult['applied']> = {};
      const facts: string[] = [];
      const locName = LOCATIONS[p.loc]?.name ?? p.loc;
      if (check) {
        const label: Record<string, string> = { crit_fail: '检定大失败', fail: '检定失败', partial: '检定勉强', success: '检定成功', crit_success: '检定大成功' };
        facts.push(`${label[check.outcome] ?? check.outcome}`);
      }
      switch (effect.type) {
        case 'cult_gain': {
          if (passed) {
            const amount = Math.max(1, Math.floor(15 * mag * factor));
            const before = p.cult;
            gainCult(p, amount);
            const got = Math.max(0, p.cult - before);
            applied.cult = got;
            facts.push(got > 0 ? `获得修为 ${got} 点` : '修为已满，未增加修为');
          } else facts.push('未能增加修为');
          break;
        }
        case 'stones_gain': {
          if (passed) {
            const amount = Math.max(1, Math.floor(6 * mag * factor));
            p.stones += amount; applied.stones = amount;
            facts.push(`获得灵石 ${amount} 块`);
          } else facts.push('未获得灵石');
          break;
        }
        case 'mp_cost': {
          const cost = Math.min(p.mp, 4 * mag);
          p.mp = Math.max(0, p.mp - cost); applied.mp = p.mp;
          facts.push(`灵力消耗 ${cost} 点`);
          break;
        }
        case 'hp_damage': {
          const rates = [0.03, 0.06, 0.10] as const;
          const dmg = Math.max(0, Math.min(p.hp - 1, Math.floor(p.hpMax * rates[mag - 1]!)));
          p.hp = Math.max(1, p.hp - dmg); applied.hp = p.hp;
          facts.push(`气血受损 ${dmg} 点`);
          break;
        }
        case 'item_roll': {
          if (passed) {
            const pool = ['灵芝草', '蛇胆', '鹰羽', '泽灵苔', '基础灵草', '炼器材料'].filter(x => x in ITEMS);
            const idx = Math.abs(seed.split('').reduce((n, ch) => ((n * 31 + ch.charCodeAt(0)) | 0), 0)) % Math.max(1, pool.length);
            const name = pool[idx]!;
            const qty = mag >= 3 ? 2 : 1;
            const r = addToBag(p, { name, n: qty, reason: `奇遇「${parsed.proposal.title}」所得` }, tick);
            if (r.error) {
              facts.push('所得物品未能入包');
            } else if (r.applied) {
              applied.item = name; facts.push(`获得${name} ${qty} 个`);
            } else if (r.pending) {
              applied.item = name; applied.pending = true;
              db.prepare(`INSERT INTO pending_rewards
                (player_id, kind, item_name, quantity, reason, idempotency_key, instance_id, chronicle_json, status, created_tick)
                VALUES (?, 'item', ?, ?, ?, ?, NULL, NULL, 'pending', ?)`)
                .run(playerId, name, qty, `奇遇「${parsed.proposal.title}」所得`, eventId ? `world_event:${eventId}:${choiceId}:0:item_roll` : `free:${playerId}:${parsed.createdTick}:${choiceId}`, tick);
              facts.push(`获得${name} ${qty} 个（背包已满，转入待领收据）`);
            }
          } else facts.push('未获得物品');
          break;
        }
        case 'rumor_add': {
          applied.rumor = true;
          facts.push('此事在附近传开');
          break;
        }
        case 'retreat': {
          applied.retreat = true;
          facts.push('你选择抽身退开');
          break;
        }
      }
      savePlayer(p);
      const factText = `地点：${locName}；奇遇「${parsed.proposal.title}」；选择「${choice.label}」；` + facts.join('；') + '。';
      const ev = appendEventsWithIds(world(), [{ t: 'epic', text: factText, audience: 'self', actor: p.id, loc: p.loc,
        ...(parsed.source.mode==='opportunity' ? {causeEventId:parsed.source.id} : {}) }]);
      if (effect.type === 'rumor_add' && passed) {
        appendEventsWithIds(world(), [{ t: 'sys', text: `坊间传闻：${locName}一带近日有异事。`, audience: eventId ? 'scene' : 'world', loc: p.loc }]);
      }
      const factEventId = ev.ids[0] ?? 0;
      const changed = db.prepare("UPDATE free_encounters SET status = 'resolved', result_json = ?, resolved_tick = ? WHERE player_id = ? AND status = 'pending'")
        .run(JSON.stringify({ ruleText: factText, narration: factText, factEventId, choiceId, aiUsed: false }), tick, playerId);
      if (changed.changes !== 1) return { ok: false, error: 'already_resolved' };
      return {
        ok: true, ruleText: factText, narration: factText, factEventId,
        check, choiceId, event_id:eventId, applied, aiUsed: false as const
      };
    },true);
    for(const publish of afterCommit) publish();
  } catch {
    return {ok:false,error:'resolve_failed'};
  }
  if (!outcome) return { ok: false, error: 'resolve_failed' };
  if (!outcome.ok) return outcome;
  if (outcome.ruleText === undefined || outcome.narration === undefined) return { ok: false, error: 'resolve_failed' };
  let settled: FreeResolveResult & { ruleText: string; narration: string } = { ...outcome, ruleText: outcome.ruleText, narration: outcome.narration };

  /* 公开/场景级后效（world_shift / rumor_add）经统一 persistBatch 管线沉淀 NPC 观察、传闻、机会队列与认知。 */
  if (cascadeEvents.length) {
    try {
      publishWorldEncounterEvents(cascadeEvents);
    } catch (e) {
      domainLog('FREE_CASCADE_FAILED', { error: e instanceof Error ? e.message.slice(0, 120) : 'cascade_failed' });
    }
  }

  /* 若本次结算刚落户新的动态活人，经 fast 槽位深化其冻结人设档案（失败/超时静默保留规则档案）。 */
  if (newlyMaterialized) {
    const mat: EncounterMaterializeResult = newlyMaterialized;
    try {
      await enrichDynamicNpcDossier({
        npcId: mat.npcId,
        loc: mat.loc,
        proposalTitle: mat.proposalTitle,
        choiceLabel: mat.choiceLabel,
        intentTag: mat.intentTag,
        ...(mat.personaHint ? { personaHint: mat.personaHint } : {})
      });
    } catch { /* 人设深化失败不影响已落库结算 */ }
  }

  /* 若本次结算触发了后天历劫词条，经 fast 槽位深化其文案（失败保留规则词条，不改数值）。 */
  if (newlyGrantedTrait) {
    const gt: { traitId: string; themeHint: string } = newlyGrantedTrait;
    try {
      await enrichTraitWithAi(playerId, gt.traitId, gt.themeHint);
    } catch { /* 词条深化失败不影响已落库结算 */ }
  }

  /* 结果演绎：仅在事实已落库之后调用；失败/审核不过保留规则事实原文。 */
  const p = loadPlayerById(playerId);
  if (!p) return settled;
  try {
    const battleIntel = p.flags.battle ? perceivedBattleEnemySummaryForPrompt(p, p.flags.battle) : undefined;
    const r = await requestAi({
      kind: 'free_encounter_result',
      view: {
        kind: 'free_encounter_result',
        ruleText: JSON.stringify({
          facts: settled.ruleText,
          location: LOCATIONS[p.loc]?.name ?? p.loc,
          choice: settled.choiceId,
          ...(battleIntel ? { perceived_enemy: battleIntel } : {})
        }),
        loc: p.loc
      },
      accounting: { playerId: p.id, scope: 'personal' },
      budget: { ...aiBudget('light', Math.max(8000, Math.min(10000, AI_TIMEOUT_MS)), 'off'), maxRetries: 0 }
    });
    if (r.ok && r.text) {
      const guarded = guardPolishedTextReason(settled.ruleText, r.text, settled.ruleText);
      if (guarded.ok) {
        const safe = guarded.text;
        const factEventId = settled.factEventId;
        const choiceId = settled.choiceId;
        const ruleText = settled.ruleText;
        const next: FreeResolveResult & { ruleText: string; narration: string } = { ...settled, narration: safe, aiUsed: true };
        try {
          transaction(() => {
            getDb().prepare(`UPDATE free_encounters SET result_json = ? WHERE player_id = ? AND status='resolved'
              AND json_extract(result_json,'$.factEventId')=? AND json_extract(body,'$.event_id') IS ?`)
              .run(JSON.stringify({...settled,ruleText,narration:safe,factEventId,choiceId,aiUsed:true}), playerId, factEventId ?? null, eventId ?? null);
          });
        } catch { /* 展示缓存失败不影响已落库事实 */ }
        settled = next;
      } else {
        domainLog('FREE_RESULT_POLISH_REJECTED', { loc: p.loc, reason: guarded.reason, detail: guarded.detail ?? '' });
      }
    }
  } catch { /* AI 失败不影响已落库结算 */ }
  return settled;
}
