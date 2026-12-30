/**
 * 托管日常「规则引擎 + 大模型」随机性模块（自主念头 + 途中手记）。
 *
 * 设计边界：
 * 1. 规则先过滤出当前合法、无硬红线的日常候选动作池（赶路/绕道/探索/搭话/静修/歇息）；
 *    绝不包含开战、买卖、拜师、损寿等高风险动作，也不打扰夜里睡下的 NPC。
 * 2. 游历模式下，平时按角色五维性情与「此生所求」加权随机选择，打破机械死循环；
 *    每隔 N 步（或踏入新地点且有熟人/变故时）经 fast 槽位调 `host_daily_intent`，
 *    由模型在候选池内拍小板并附一句简短「起心动念」；任何失败/越界无缝回退规则。
 * 3. 攒够数步已落库的真实日常事实后，经 fast 槽位调 `host_travel_note` 织写「途中手记」，
 *    必须通过 `guardPolishedTextReason` 防幻觉闸门，不通过即静默保留原规则日志。
 */
import { LOCATIONS, SHICHEN } from '../domain/world-data.ts';
import { playerWeights, isNpcAliveAt } from '../domain/personality.ts';
import { isAsleep } from '../domain/npc-schedule.ts';
import { displayNameOf, knowsNpc } from '../domain/acquaintance.ts';
import { relationBand, relationOf } from '../domain/relations.ts';
import { staminaCostOf, staminaOf } from '../domain/stamina.ts';
import { playerStageName } from '../domain/cultivation/player-stage.ts';
import { playerAgeViewOf } from '../domain/age-lifespan.ts';
import { ASPIRATION_LENSES, type AspirationKey } from '../domain/aspiration-lens.ts';
import { activeIncident } from '../domain/incident.ts';
import { INCIDENTS } from '../domain/data/incidents.ts';
import { INCIDENT_KINDS, type Action, type ActionType, type ExitDir, type Player, type WorldState } from '../domain/types.ts';
import { ASPIRATIONS, progressOf } from '../db/repositories/llm-world-state-repo.ts';
import { listActiveTraits, traitHostBiasOf } from './player-traits-service.ts';
import { townGazetteForLocation } from './town-gazette-service.ts';
import { activeGlobalPulseOf, hasGlobalPulse } from './world-pulse.ts';
import { openConflictsOf, openGatheringsOf } from '../domain/living-npc/index.ts';
import { aiBudget, isAiEnabled, requestAi, takeStructured } from './ai-gateway.ts';
import { chineseNumbersIn, guardPolishedTextReason } from './presenter.ts';
import { domainLog } from './domain-log.ts';
import {
  HOST_DAILY_AI_TIMEOUT_MS,
  HOST_DAILY_INTENT_EVERY_STEPS,
  HOST_TRAVEL_NOTE_EVERY_STEPS
} from '../shared/config.ts';
import { activeWorldStyle, stripTextWrappers } from '../domain/world-style-guards.ts';
import { isWorldModuleAiEnabled } from '../shared/world-modules.ts';

export type DailyCandidateTag = 'rest' | 'route' | 'detour' | 'explore' | 'search' | 'talk' | 'cultivate';

export interface DailyCandidate {
  id: string;
  tag: DailyCandidateTag;
  label: string;
  action: Action;
  weight: number;
  detail?: string;
}

export interface DailyStepFact {
  tick: number;
  loc: string;
  locName: string;
  action: string;
  text: string;
}

export interface DailyAiMemory {
  stepsSinceIntent: number;
  lastLoc?: string;
  prevLoc?: string;
  lastTalkStep: number;
  npcTalkStep: Record<string, number>;
  lastCultivateStep: number;
  recentSteps: DailyStepFact[];
  noteBuffer: DailyStepFact[];
}

export function createDailyAiMemory(): DailyAiMemory {
  return {
    stepsSinceIntent: 0,
    lastTalkStep: -10,
    npcTalkStep: {},
    lastCultivateStep: -10,
    recentSteps: [],
    noteBuffer: []
  };
}

const DIR_CN: Record<ExitDir, string> = { n: '北', s: '南', e: '东', w: '西' };

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function awakeNpcsAt(p: Player, w: WorldState): Array<{ id: string; name: string; known: boolean; score: number; band: string }> {
  const out: Array<{ id: string; name: string; known: boolean; score: number; band: string }> = [];
  for (const id of Object.keys(w.npc)) {
    if (!isNpcAliveAt(w, id, p.loc) || w.npc[id]?.departed) continue;
    if (isAsleep(w, id)) continue;
    const score = relationOf(w.npc[id]!, p.id).score;
    out.push({
      id,
      name: displayNameOf(w, p, id),
      known: knowsNpc(p, id),
      score,
      band: relationBand(score)
    });
  }
  out.sort((a, b) => Number(b.known) - Number(a.known) || b.score - a.score || a.id.localeCompare(b.id));
  return out;
}

function localIncidentLabel(w: WorldState, loc: string): string | null {
  for (const k of INCIDENT_KINDS) {
    const def = INCIDENTS[k];
    if (def.loc === loc && activeIncident(w, k)) return '此地近来传出异动';
  }
  return null;
}

function canAffordStamina(p: Player, action: Action, now: number): boolean {
  try {
    return staminaOf(p, now) >= staminaCostOf(action);
  } catch {
    return true;
  }
}

/**
 * 规则构造本步安全合法的日常候选池。
 * - 气血/精力不足优先收束为单候选举动 `rest`。
 * - `explore` / `cultivate` 尊重玩家显式定点指令，保持单焦点与既有节奏稳定。
 * - `travel`（默认游历）在开启 `dailyAi` 时给出 2~5 项安全候选并按性情与志向赋权。
 */
export function buildDailyCandidates(
  p: Player,
  w: WorldState,
  cfg: { strategy: string; path: string[]; dailyAi: boolean },
  routeIndex: number,
  stepNo: number,
  mem: DailyAiMemory,
  firstStepFn: (from: string, to: string) => ExitDir | null
): DailyCandidate[] {
  const weights = playerWeights(p);
  const now = Date.now();
  const hpRatio = p.hpMax > 0 ? p.hp / p.hpMax : 0;
  const restThreshold = 0.22 + weights.caution / 1000;
  if (hpRatio <= restThreshold) {
    return [{ id: 'C1', tag: 'rest', label: '气血偏低，先停步歇息调息', action: { type: 'rest' as ActionType }, weight: 100 }];
  }

  const locDef = LOCATIONS[p.loc];
  const isTown = locDef?.tag === '镇';

  if (cfg.strategy === 'cultivate') {
    const act: Action = { type: 'cultivate' as ActionType };
    if (!canAffordStamina(p, act, now)) {
      return [{ id: 'C1', tag: 'rest', label: '精力不足，先歇息片刻', action: { type: 'rest' as ActionType }, weight: 100 }];
    }
    return [{ id: 'C1', tag: 'cultivate', label: '静心打坐修炼', action: act, weight: 100 }];
  }

  if (cfg.strategy === 'explore') {
    const act: Action = weights.greed >= 70 && isTown
      ? { type: 'search' as ActionType }
      : { type: 'explore' as ActionType };
    if (!canAffordStamina(p, act, now)) {
      return [{ id: 'C1', tag: 'rest', label: '精力不足，先歇息片刻', action: { type: 'rest' as ActionType }, weight: 100 }];
    }
    return [{
      id: 'C1',
      tag: act.type === 'search' ? 'search' : 'explore',
      label: act.type === 'search' ? '在镇中仔细搜寻一番' : '探查四周动静',
      action: act,
      weight: 100
    }];
  }

  // travel 模式：计算主路线动作
  const route = cfg.path.length ? cfg.path : ['zhenzhong', 'guandao', 'shanlin'];
  const target = route[routeIndex % route.length]!;
  let primaryAction: Action;
  let primaryTag: DailyCandidateTag;
  let primaryLabel: string;
  let primaryDir: ExitDir | null = null;

  if (p.loc === target) {
    const preferSearch = weights.greed >= 70 && weights.caution < 60 && isTown;
    primaryAction = { type: (preferSearch ? 'search' : 'explore') as ActionType };
    primaryTag = preferSearch ? 'search' : 'explore';
    primaryLabel = preferSearch ? `在${locDef?.name ?? '此处'}细搜一番` : `探查${locDef?.name ?? '此处'}四周`;
  } else {
    const dir = firstStepFn(p.loc, target);
    if (dir) {
      const nextLoc = locDef?.exits[dir];
      primaryDir = dir;
      primaryAction = { type: 'move' as ActionType, dir };
      primaryTag = 'route';
      primaryLabel = `沿路线往${DIR_CN[dir]}去往${LOCATIONS[nextLoc ?? '']?.name ?? '下一处'}`;
    } else {
      primaryAction = { type: 'explore' as ActionType };
      primaryTag = 'explore';
      primaryLabel = `就地探查${locDef?.name ?? '此处'}`;
    }
  }

  if (!canAffordStamina(p, primaryAction, now)) {
    return [{ id: 'C1', tag: 'rest', label: '精力不足，先歇息回神', action: { type: 'rest' as ActionType }, weight: 100 }];
  }

  if (!cfg.dailyAi) {
    return [{ id: 'C1', tag: primaryTag, label: primaryLabel, action: primaryAction, weight: 100 }];
  }

  const asp: AspirationKey = progressOf(p.id, w.tick).aspiration;
  const incident = localIncidentLabel(w, p.loc);
  const rawList: Array<Omit<DailyCandidate, 'id'>> = [];

  // 1) 主路线选项（高基础权重，保游历推进不迷失）
  const routeWeight = 46 + Math.round((weights.orderliness - 50) * 0.35) + (asp === 'wander' ? 4 : 0);
  rawList.push({ tag: primaryTag, label: primaryLabel, action: primaryAction, weight: Math.max(22, routeWeight) });

  // 2) 当地探查/细搜（若主选项是赶路，允许顺手驻足看看）
  if (primaryTag === 'route') {
    const useSearch = isTown && weights.greed >= 65;
    const act: Action = { type: (useSearch ? 'search' : 'explore') as ActionType };
    if (canAffordStamina(p, act, now)) {
      const wExp = 20
        + Math.round((weights.greed - 50) * 0.25)
        + (asp === 'alchemy' || asp === 'wander' || asp === 'outlaw' ? 10 : 0)
        + (incident ? 12 : 0);
      rawList.push({
        tag: useSearch ? 'search' : 'explore',
        label: incident ? `留步探看「${incident}」动静` : useSearch ? `顺手在${locDef?.name ?? '此地'}细搜一番` : `放慢脚步探查${locDef?.name ?? '此地'}`,
        action: act,
        weight: Math.max(10, wExp)
      });
    }
  }

  // 3) 随性绕道（若相邻出口正好有公开节令雅集，优先推荐顺道去凑热闹；否则挑一个未刚离开的合法出口）
  if (locDef) {
    const altExits = (Object.entries(locDef.exits) as Array<[ExitDir, string | undefined]>)
      .filter(([dir, dest]) => !!dest && !!LOCATIONS[dest] && dir !== primaryDir && dest !== mem.prevLoc);
    if (altExits.length > 0) {
      const openGaths = w.livingNpcEcosystem === true ? openGatheringsOf(w) : [];
      const gathMatch = openGaths.length
        ? altExits.find(([, dest]) => openGaths.some(g => g.loc === dest))
        : undefined;
      const [detourDir, detourDest] = gathMatch ?? altExits[stepNo % altExits.length]!;
      const gathAtDest = gathMatch ? openGaths.find(g => g.loc === detourDest) : undefined;
      const act: Action = { type: 'move' as ActionType, dir: detourDir };
      if (canAffordStamina(p, act, now)) {
        const wDetour = 14
          + Math.round((50 - weights.orderliness) * 0.3)
          + (asp === 'wander' || asp === 'outlaw' ? 10 : 0)
          + (gathAtDest ? 10 : 0);
        rawList.push({
          tag: 'detour',
          label: gathAtDest
            ? `顺道往${DIR_CN[detourDir]}去${LOCATIONS[detourDest!]!.name}看看「${gathAtDest.title}」`
            : `临时起意往${DIR_CN[detourDir]}绕去${LOCATIONS[detourDest!]!.name}`,
          action: act,
          weight: Math.max(6, wDetour)
        });
      }
    }
  }

  // 4) 与在场清醒 NPC 搭话（带全局冷却与单人冷却，绝不刷屏、绝不吵醒睡者）
  if (stepNo - mem.lastTalkStep >= 3) {
    const npcs = awakeNpcsAt(p, w).filter(n => stepNo - (mem.npcTalkStep[n.id] ?? -10) >= 6);
    if (npcs.length > 0) {
      const targetNpc = npcs[0]!;
      const act: Action = { type: 'talk' as ActionType, id: targetNpc.id };
      if (canAffordStamina(p, act, now)) {
        const localGath = w.livingNpcEcosystem === true ? openGatheringsOf(w, p.loc)[0] : undefined;
        const hasLocalConflict = w.livingNpcEcosystem === true && openConflictsOf(w, p.loc).length > 0;
        const wTalk = 12
          + Math.round((weights.loyalty - 50) * 0.25)
          + (targetNpc.known ? 8 : 0)
          + (asp === 'sect' || asp === 'trade' || asp === 'alchemy' ? 8 : 0)
          + (localGath || hasLocalConflict ? 8 : 0);
        rawList.push({
          tag: 'talk',
          label: localGath
            ? `趁「${localGath.title}」与${targetNpc.name}寒暄几句`
            : hasLocalConflict
              ? `上前向${targetNpc.name}问起此地风声`
              : `上前与${targetNpc.name}寒暄几句`,
          action: act,
          weight: Math.max(6, wTalk),
          detail: `${targetNpc.name}（${targetNpc.band}）`
        });
      }
    }
  }

  // 5) 顺道静坐吐纳（已有功法且距上次吐纳 >= 3 步）
  if ((p.arts?.length ?? 0) > 0 && stepNo - mem.lastCultivateStep >= 3) {
    const act: Action = { type: 'cultivate' as ActionType };
    if (canAffordStamina(p, act, now)) {
      const wCult = 10
        + Math.round((weights.caution - 50) * 0.2)
        + (asp === 'cultivate' || asp === 'sword' ? 12 : 0);
      rawList.push({
        tag: 'cultivate',
        label: `借${locDef?.name ?? '此处'}稍作吐纳静修`,
        action: act,
        weight: Math.max(6, wCult)
      });
    }
  }

  let gzMods: ReturnType<typeof townGazetteForLocation> = null;
  try { gzMods = townGazetteForLocation(p.loc); } catch { gzMods = null; }
  return rawList.slice(0, 5).map((item, idx) => {
    let bias = 0;
    if (item.tag !== 'rest') {
      try { bias = traitHostBiasOf(p.id, item.tag); } catch { bias = 0; }
      if (gzMods) {
        if (item.tag === 'talk') bias += gzMods.mods.talkWeightMod ?? 0;
        else if (item.tag === 'cultivate') bias += gzMods.mods.cultivateWeightMod ?? 0;
        else if (item.tag === 'explore' || item.tag === 'search') bias += gzMods.mods.exploreWeightMod ?? 0;
      }
    }
    return { id: `C${idx + 1}`, ...item, weight: Math.max(4, item.weight + bias) };
  });
}

/** 按权重从安全候选池随机择一（支持注入 rng 以便确定性测试）。 */
export function pickRuleCandidate(candidates: readonly DailyCandidate[], rng: () => number = Math.random): DailyCandidate {
  if (candidates.length === 1) return candidates[0]!;
  const total = candidates.reduce((s, c) => s + Math.max(1, c.weight), 0);
  const r = Math.max(0, Math.min(0.999999, rng())) * total;
  let acc = 0;
  for (const c of candidates) {
    acc += Math.max(1, c.weight);
    if (r < acc) return c;
  }
  return candidates[candidates.length - 1]!;
}

/** 严格校验 `host_daily_intent` 返回 JSON：必须命中候选 ID，念头须短促无幻觉。 */
export function validateDailyIntent(
  raw: unknown,
  candidates: readonly DailyCandidate[]
): { ok: true; candidate: DailyCandidate; thought: string } | { ok: false; error: string } {
  if (!isRecord(raw)) return { ok: false, error: 'not_object' };
  const choice = raw['choice'];
  const thoughtRaw = raw['thought'];
  if (typeof choice !== 'string') return { ok: false, error: 'bad_choice_type' };
  const candidate = candidates.find(c => c.id === choice.trim());
  if (!candidate) return { ok: false, error: 'choice_out_of_range' };
  if (typeof thoughtRaw !== 'string') return { ok: false, error: 'bad_thought_type' };
  const thought = stripTextWrappers(thoughtRaw.replace(/\s+/g, ' '));
  const g = activeWorldStyle().guards;
  if (thought.length < 6 || thought.length > 48) return { ok: false, error: 'thought_length' };
  if (g.digitRe.test(thought)) return { ok: false, error: 'thought_digits' };
  if (chineseNumbersIn(thought).size > 0) return { ok: false, error: 'thought_cn_quantity' };
  if (g.metaBannedRe.test(thought)) return { ok: false, error: 'thought_banned_term' };
  if (g.claims.dailyIntent.test(thought)) return { ok: false, error: 'thought_unfounded_claim' };
  if (g.genreOverpowerRe.test(thought)) return { ok: false, error: 'thought_invented_item' };
  return { ok: true, candidate, thought };
}

/** 严格校验 `host_travel_note` 输出：基于最近数步真实事实过防幻觉闸门。 */
export function validateTravelNote(
  factsJoined: string,
  rawText: string
): { ok: true; text: string } | { ok: false; error: string } {
  const cleaned = stripTextWrappers(rawText.replace(/\r?\n+/g, ' ').replace(/\s+/g, ' '));
  const g = activeWorldStyle().guards;
  if (cleaned.length < 12 || cleaned.length > 110) return { ok: false, error: 'note_length' };
  if (/[{}\[\]]/.test(cleaned)) return { ok: false, error: 'note_json_like' };
  if (g.metaBannedRe.test(cleaned)) return { ok: false, error: 'note_banned_term' };
  if (g.genreOverpowerRe.test(cleaned)) return { ok: false, error: 'note_invented_item' };
  const guarded = guardPolishedTextReason(factsJoined, cleaned, factsJoined);
  if (!guarded.ok) return { ok: false, error: `guard:${guarded.reason}` };
  return { ok: true, text: guarded.text };
}

function clockLabel(w: WorldState): string {
  const sc = SHICHEN[w.hour % 12] ?? '子';
  return `第${w.day}日 ${sc}时`;
}

function buildIntentPayload(
  p: Player,
  w: WorldState,
  candidates: readonly DailyCandidate[],
  mem: DailyAiMemory
): string {
  const st = progressOf(p.id, w.tick);
  const lens = ASPIRATION_LENSES[st.aspiration];
  const age = playerAgeViewOf(p, w.day);
  const loc = LOCATIONS[p.loc];
  const npcs = awakeNpcsAt(p, w).slice(0, 4).map(n => ({
    name: n.name,
    known: n.known,
    relation: n.band
  }));
  const incident = localIncidentLabel(w, p.loc);
  let traitSummary: Array<{ name: string; foreshadow: string }> = [];
  let townFlavor: { title: string; theme: string; rumor: string } | null = null;
  try {
    traitSummary = listActiveTraits(p.id).slice(0, 5).map(t => ({ name: t.name, foreshadow: t.foreshadow }));
  } catch { traitSummary = []; }
  try {
    const gz = townGazetteForLocation(p.loc);
    if (gz) townFlavor = { title: gz.title, theme: gz.seedLabel, rumor: gz.rumors[0] };
  } catch { townFlavor = null; }
  let pulseObj: ReturnType<typeof activeGlobalPulseOf> | null = null;
  try {
    const pPulse = activeGlobalPulseOf(w, { loc: p.loc, player: p });
    if (hasGlobalPulse(pPulse)) pulseObj = pPulse;
  } catch { pulseObj = null; }
  return JSON.stringify({
    ...(townFlavor ? { town_gazette: townFlavor } : {}),
    ...(pulseObj ? {
      global_pulse: {
        ...(pulseObj.activeIncidents.length ? { active_incidents: pulseObj.activeIncidents.map(i => i.summary) } : {}),
        ...(pulseObj.majorWorldIncidents.length ? { major_world_incidents: pulseObj.majorWorldIncidents.map(i => `${i.title}（${i.phase}）`) } : {}),
        ...(pulseObj.situationHighlights.length ? { situation_highlights: pulseObj.situationHighlights } : {}),
        ...(pulseObj.localScarce.length ? { local_scarce_resources: pulseObj.localScarce.map(s => s.title) } : {}),
        ...(pulseObj.livingHighlights.length ? { living_world_highlights: pulseObj.livingHighlights } : {})
      }
    } : {}),
    player: {
      ...(traitSummary.length ? { traits: traitSummary } : {}),
      name: p.name,
      realm: playerStageName(p),
      life_stage: age.lifeStageLabel,
      aspiration: ASPIRATIONS[st.aspiration],
      aspiration_hint: lens.hint,
      weights: playerWeights(p)
    },
    here: {
      name: loc?.name ?? p.loc,
      tag: loc?.tag ?? '',
      clock: clockLabel(w),
      ...(incident ? { incident } : {})
    },
    present_npcs: npcs,
    recent_steps: mem.recentSteps.slice(-3).map(s => `${s.locName}：${s.text.slice(0, 36)}`),
    candidates: candidates.map(c => ({ id: c.id, kind: c.tag, label: c.label }))
  });
}

export interface PickDailyActionArgs {
  player: Player;
  world: WorldState;
  config: { strategy: string; path: string[]; dailyAi: boolean };
  routeIndex: number;
  stepNo: number;
  memory: DailyAiMemory;
  firstStepFn: (from: string, to: string) => ExitDir | null;
  onAiStart?: () => void;
  onAiEnd?: () => void;
  rng?: () => number;
}

export interface PickDailyActionResult {
  action: Action;
  candidate: DailyCandidate;
  source: 'ai' | 'rule';
  thought?: string;
}

/**
 * 选出本步托管日常行动：
 * - 先由规则构造安全合法候选池；
 * - 满足节流条件且开启 AI 时，调 `host_daily_intent`（fast 槽位）择一并产出「起心动念」；
 * - 其余步或任何异常无缝回落规则加权随机，保证 0 阻塞、0 越权。
 */
export async function pickDailyHostAction(args: PickDailyActionArgs): Promise<PickDailyActionResult> {
  const { player: p, world: w, config, routeIndex, stepNo, memory: mem, firstStepFn, rng } = args;
  const candidates = buildDailyCandidates(p, w, config, routeIndex, stepNo, mem, firstStepFn);
  const arrivedNew = !!mem.lastLoc && mem.lastLoc !== p.loc;
  const hasInterestingScene = awakeNpcsAt(p, w).length > 0 || localIncidentLabel(w, p.loc) !== null;
  const intentDue = config.dailyAi
    && isWorldModuleAiEnabled('host_daily_ai')
    && isAiEnabled()
    && candidates.length >= 2
    && (mem.stepsSinceIntent >= HOST_DAILY_INTENT_EVERY_STEPS
      || (arrivedNew && hasInterestingScene && mem.stepsSinceIntent >= 1));

  if (intentDue) {
    mem.stepsSinceIntent = 0;
    const payload = buildIntentPayload(p, w, candidates, mem);
    args.onAiStart?.();
    try {
      const r = await requestAi({
        kind: 'host_daily_intent',
        view: Object.freeze({ kind: 'host_daily_intent' as const, ruleText: payload, loc: p.loc }),
        accounting: { playerId: p.id, scope: 'personal' },
        budget: { ...aiBudget('light', HOST_DAILY_AI_TIMEOUT_MS, 'off'), maxRetries: 0 }
      });
      if (r.ok) {
        const parsed = takeStructured(r, raw => {
          const checked = validateDailyIntent(raw, candidates);
          return checked.ok ? checked : null;
        });
        if (parsed) {
          return { action: parsed.candidate.action, candidate: parsed.candidate, source: 'ai', thought: parsed.thought };
        }
        domainLog('HOST_DAILY_INTENT_FALLBACK', { loc: p.loc, reason: 'invalid_schema' });
      } else {
        domainLog('HOST_DAILY_INTENT_FALLBACK', { loc: p.loc, reason: r.error ?? 'ai_error' });
      }
    } finally {
      args.onAiEnd?.();
    }
  } else {
    mem.stepsSinceIntent++;
  }

  const fallback = pickRuleCandidate(candidates, rng);
  return { action: fallback.action, candidate: fallback, source: 'rule' };
}

/** 记录一步已落库的普通日常事实，供后续念头上下文与途中手记使用。 */
export function recordDailyStepFact(mem: DailyAiMemory, stepNo: number, fact: DailyStepFact, action: Action): void {
  if (mem.lastLoc && mem.lastLoc !== fact.loc) mem.prevLoc = mem.lastLoc;
  mem.lastLoc = fact.loc;
  if (action.type === 'talk') {
    mem.lastTalkStep = stepNo;
    if (typeof action.id === 'string' && action.id) mem.npcTalkStep[action.id] = stepNo;
  }
  if (action.type === 'cultivate') mem.lastCultivateStep = stepNo;
  mem.recentSteps.push(fact);
  if (mem.recentSteps.length > 6) mem.recentSteps.splice(0, mem.recentSteps.length - 6);
  mem.noteBuffer.push(fact);
  if (mem.noteBuffer.length > 8) mem.noteBuffer.splice(0, mem.noteBuffer.length - 8);
}

/**
 * 攒够数步真实日常事实时，通过 fast 槽位织写一段「途中手记」。
 * 必须过 `guardPolishedTextReason` 防幻觉闸门；关闭/未满步/失败静默跳过，绝不改事实。
 */
export async function maybeGenerateTravelNote(args: {
  player: Player;
  world: WorldState;
  dailyAi: boolean;
  memory: DailyAiMemory;
  onAiStart?: () => void;
  onAiEnd?: () => void;
}): Promise<{ ok: true; text: string; ruleFact: string } | { ok: false; reason: string }> {
  const { player: p, world: w, dailyAi, memory: mem } = args;
  if (!dailyAi || !isWorldModuleAiEnabled('host_daily_ai') || !isAiEnabled()) return { ok: false, reason: 'disabled' };
  if (mem.noteBuffer.length < HOST_TRAVEL_NOTE_EVERY_STEPS) return { ok: false, reason: 'below_threshold' };

  const batch = mem.noteBuffer.splice(0, mem.noteBuffer.length).slice(-5);
  const factsLines = batch.map(f => `${f.locName}：${f.text}`);
  const factsJoined = factsLines.join('；');
  const st = progressOf(p.id, w.tick);
  const payload = JSON.stringify({
    player: p.name,
    realm: playerStageName(p),
    aspiration: ASPIRATIONS[st.aspiration],
    loc: LOCATIONS[p.loc]?.name ?? p.loc,
    clock: clockLabel(w),
    facts: factsLines
  });

  args.onAiStart?.();
  try {
    const r = await requestAi({
      kind: 'host_travel_note',
      view: Object.freeze({ kind: 'host_travel_note' as const, ruleText: payload, loc: p.loc }),
      accounting: { playerId: p.id, scope: 'personal' },
      budget: { ...aiBudget('light', HOST_DAILY_AI_TIMEOUT_MS, 'off'), maxRetries: 0 }
    });
    if (!r.ok || !r.text) {
      domainLog('HOST_TRAVEL_NOTE_SKIP', { loc: p.loc, reason: r.error ?? 'empty' });
      return { ok: false, reason: r.error ?? 'empty' };
    }
    const checked = validateTravelNote(factsJoined, r.text);
    if (!checked.ok) {
      domainLog('HOST_TRAVEL_NOTE_SKIP', { loc: p.loc, reason: checked.error });
      return { ok: false, reason: checked.error };
    }
    return { ok: true, text: checked.text, ruleFact: factsJoined };
  } finally {
    args.onAiEnd?.();
  }
}
