/**
 * 打通「奇遇偶遇 → 世界活人」：将玩家在随机奇遇中真正结缘/结怨的原型人物，
 * 落户为世界里持久存活、可对话、会游走、能写信重逢并记入「故人与宿敌」的动态 NPC。
 *
 * 纪律：
 * 1. 绝不用 archetype_id（如 herb_gatherer）直接当世界 NPC ID，一律使用确定性动态 ID `enc_<archetype>_<hash>`；
 * 2. 仅在单步有效人际互动或事件链收束时落户，多步链进行中不提前分身；
 * 3. 严格受 `MAX_PERSISTENT_DYNAMIC`（32）上限约束，遵守 `NpcPersistentDef` 唯一序列化口径；
 * 4. 全部 DB 写入在当前事务内完成，内存世界仅在 `afterCommit` 提交成功后更新，失败完全回滚。
 */
import { createHash } from 'node:crypto';
import { getDb, transaction } from '../db/driver.ts';
import { EVENT_ARCHETYPES } from '../domain/data/event-archetypes.ts';
import { generatePersonality } from '../domain/data/persona.ts';
import { IDENTITY_VERSION, parsePersistentDef, serializePersistentDef } from '../domain/npc-identity.ts';
import { canPromoteToPersistent } from '../domain/npc-lifecycle.ts';
import { isNpcAliveAt } from '../domain/personality.ts';
import { normalizeRelationVec, relationOf, serializeRelation } from '../domain/relations.ts';
import { hashSeed, pickSeeded, worldSeedOf } from '../domain/store.ts';
import { LOCATIONS } from '../domain/world-data.ts';
import { isCleanWorldFlavorText, stripTextWrappers } from '../domain/world-style-guards.ts';
import { AI_TIMEOUT_MS } from '../shared/config.ts';
import { isWorldModuleAiEnabled } from '../shared/world-modules.ts';
import type { NpcPersonaDossier, NpcPersistentDef, NpcState, Player, WorldState } from '../domain/types.ts';
import { aiBudget, isAiEnabled, requestAi, takeStructured } from './ai-gateway.ts';
import { structuredOfResult } from './cognition-runner.ts';
import { domainLog } from './domain-log.ts';
import { recordBondLedgerInTx, type BondEventKind } from './npc-bonds.ts';
import { world } from './runtime.ts';

const MATERIALIZABLE_INTENTS = new Set(['help', 'talk', 'trade', 'bargain', 'threaten']);
const NON_HUMANOID_ARCHETYPES = new Set(['beast_cub']);

const ARCHETYPE_FACTION: Readonly<Record<string, string>> = {
  wandering_cultivator: '散修',
  traveling_merchant: '行商',
  herb_gatherer: '山野采药人',
  wounded_cultivator: '散修',
  rogue_cultivator: '邪修',
  mountain_bandit: '绿林',
  sect_envoy: '名门使者'
};

const ARCHETYPE_ACTIVITY: Readonly<Record<string, string>> = {
  wandering_cultivator: '刚在附近落脚调息，似还不急着离开',
  traveling_merchant: '正整理行囊里的货色，顺道打听前路行情',
  herb_gatherer: '正分拣背篓里的药草，神色还带着几分余韵',
  wounded_cultivator: '靠在一旁缓气疗伤，不时留神四周动静',
  rogue_cultivator: '隐在街角冷眼旁观，随时准备抽身离去',
  mountain_bandit: '压低眉眼观察着路口，手始终没离腰间',
  sect_envoy: '整理着袖中玉简，似在等候同道消息'
};

export interface EncounterNpcCandidate {
  archetypeId: string;
  name?: string;
  personaHint?: string;
  intentTag: string;
  success: boolean;
  isChainActiveNext: boolean;
  isChainClosing: boolean;
  proposalTitle: string;
  choiceLabel: string;
  eventId: string;
  factEventId: number;
}

export interface EncounterMaterializeResult {
  npcId: string;
  name: string;
  label: string;
  archetypeId: string;
  loc: string;
  created: boolean;
  delta: number;
  scoreAfter: number;
  proposalTitle: string;
  choiceLabel: string;
  intentTag: string;
  personaHint?: string;
}

const RULE_APPEARANCE_POOL: Readonly<Record<string, readonly string[]>> = {
  wandering_cultivator: ['一袭洗得发白的青布道袍，袖口沾着山露', '背负旧剑囊，眉目间带着长途风霜'],
  traveling_merchant: ['穿灰褐短褐，腰间算盘和货袋收拾得极利落', '头戴旧斗笠，眼角细纹里藏着走南闯北的精明'],
  herb_gatherer: ['肩背竹编药篓，裤脚沾满山泥与青草汁', '手掌粗糙带药渍，发间别着一根削尖的木簪'],
  wounded_cultivator: ['衣襟留着暗色伤痕，神色虽倦却难掩凌厉', '外袍半旧，左肩微沉，走路步子稳而不急'],
  rogue_cultivator: ['黑衣窄袖，眼神冷冽，总爱站在阴影边缘', '面容消瘦，指节修长，周身隐有寒意'],
  mountain_bandit: ['短打粗布衣，虎口厚茧，站姿如盯梢的野狼', '眉骨一道旧疤，说话时手常按在腰带旁'],
  sect_envoy: ['素色法袍纤尘不染，袖口隐约绣着云纹', '气质清峻，举止有度，腰悬宗门玉牌']
};

const RULE_SPEECH_POOL: readonly string[] = [
  '言辞简短直爽，不爱绕弯子',
  '说话不紧不慢，常留三分余地',
  '开口前习惯先打量四周，语声偏低',
  '客气中带着分寸，熟络后才肯多聊几句'
];

const RULE_OBSESSION_POOL: Readonly<Record<string, readonly string[]>> = {
  wandering_cultivator: ['寻一处清静灵地闭关破境', '游历四方收集前人留下的散佚心得'],
  traveling_merchant: ['摸清周边各镇行情，攒够改换门庭的本钱', '打听稀有灵材的稳定出货门路'],
  herb_gatherer: ['采齐几味难寻的深山老药贴补生计', '弄清近来山林地气异动的缘由'],
  wounded_cultivator: ['寻齐疗伤灵药，早日拔除旧患', '追查当年暗算自己的仇家下落'],
  rogue_cultivator: ['暗中积蓄资粮，摆脱各方追索', '盯紧坊间流出的机缘，伺机浑水摸鱼'],
  mountain_bandit: ['拉拢可靠弟兄，在山道间站稳脚跟', '打探过路肥羊与官道虚实'],
  sect_envoy: ['办妥师门交代的巡查差事，顺道物色良才', '核实近来各处传闻是否危及山门']
};

export function buildRuleDossier(
  seed: number,
  archetypeId: string,
  label: string,
  originLoc: string,
  tick: number,
  personaHint?: string
): NpcPersonaDossier {
  const hint = typeof personaHint === 'string' ? personaHint.trim().slice(0, 36) : '';
  const appearancePool = RULE_APPEARANCE_POOL[archetypeId] ?? ['衣着朴素，眉眼间带着风尘气'];
  const obsessionPool = RULE_OBSESSION_POOL[archetypeId] ?? ['在这片地界寻一份安身立命的机缘'];
  const appearance = hint.length >= 6 ? hint : pickSeeded(appearancePool, seed, 'dossier:app');
  const speechStyle = pickSeeded(RULE_SPEECH_POOL, seed, 'dossier:speech');
  const obsession = pickSeeded(obsessionPool, seed, 'dossier:obs');
  const backstory = `本是游走四方的${label}，近日行经${originLoc}一带，因一番机缘暂且落脚。`;
  return {
    appearance,
    speechStyle,
    backstory,
    obsession,
    source: 'rule',
    seededAtTick: Math.max(0, Math.trunc(tick))
  };
}

function isCleanDossierField(v: unknown, minLen: number, maxLen: number): v is string {
  if (typeof v !== 'string') return false;
  const s = stripTextWrappers(v);
  if (s.length < minLen || s.length > maxLen) return false;
  return isCleanWorldFlavorText(s, { claimScope: 'npcDossier' });
}

/** 严格校验大模型产出的动态 NPC 冻结档案（接入共享题材风格闸门）；任何字段越界或含幻觉词一律拒收。 */
export function validateNpcPersonaDossier(raw: unknown, tick: number): NpcPersonaDossier | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const keys = Object.keys(o).sort().join(',');
  if (keys !== 'appearance,backstory,obsession,speechStyle') return null;
  if (!isCleanDossierField(o['appearance'], 6, 48)) return null;
  if (!isCleanDossierField(o['speechStyle'], 4, 36)) return null;
  if (!isCleanDossierField(o['backstory'], 10, 72)) return null;
  if (!isCleanDossierField(o['obsession'], 6, 48)) return null;
  return {
    appearance: stripTextWrappers(o['appearance']),
    speechStyle: stripTextWrappers(o['speechStyle']),
    backstory: stripTextWrappers(o['backstory']),
    obsession: stripTextWrappers(o['obsession']),
    source: 'ai',
    seededAtTick: Math.max(0, Math.trunc(tick))
  };
}

export function encounterNpcIdOf(archetypeId: string, displayName: string): string {
  const digest = createHash('sha256').update(`${archetypeId}|${displayName}`).digest('hex').slice(0, 8);
  return `enc_${archetypeId}_${digest}`;
}

export function isMaterializableArchetype(archetypeId: string | undefined): archetypeId is string {
  if (!archetypeId || NON_HUMANOID_ARCHETYPES.has(archetypeId)) return false;
  return EVENT_ARCHETYPES.some(a => a.id === archetypeId);
}

/**
 * 在已有 SQLite 事务内，将奇遇中深度结缘/结怨的原型人物落户（或更新既有活人关系）。
 * 不会写入内存 `w.npc` / `w.npcDefs`，统一推迟至 `afterCommit` 确保事务原子性。
 */
export function materializeEncounterNpcInTx(
  w: WorldState,
  p: Player,
  input: EncounterNpcCandidate,
  afterCommit: Array<() => void>
): EncounterMaterializeResult | null {
  if (!input.success) return null;
  if (input.isChainActiveNext) return null; // 多步链尚在进行中，待收束时再落户
  if (!isMaterializableArchetype(input.archetypeId)) return null;
  if (!input.isChainClosing && !MATERIALIZABLE_INTENTS.has(input.intentTag)) return null;

  const arch = EVENT_ARCHETYPES.find(a => a.id === input.archetypeId);
  if (!arch) return null;

  const explicitName = typeof input.name === 'string' && input.name.trim() ? input.name.trim() : '';
  let rawName = explicitName || arch.names[0]!;
  let npcId = encounterNpcIdOf(arch.id, rawName);

  // 若未显式指定姓名而默认名已被异地/已故/离场活人占用，则改选同原型未占用的候选名，避免串改他人关系
  if (!explicitName && w.npc[npcId]) {
    const existingAtDefault = w.npc[npcId]!;
    const sameAliveHere = existingAtDefault.departed !== true && isNpcAliveAt(w, npcId, p.loc);
    if (!sameAliveHere) {
      const freeName = arch.names.find(cand => !w.npc[encounterNpcIdOf(arch.id, cand)]);
      if (!freeName) return null;
      rawName = freeName;
      npcId = encounterNpcIdOf(arch.id, rawName);
    }
  }

  const hostile = input.intentTag === 'threaten';
  const delta = hostile ? -5 : 4;
  const eventKind: BondEventKind = hostile ? 'threat' : input.intentTag === 'trade' || input.intentTag === 'bargain' ? 'gift' : 'coop';

  const db = getDb();
  const existing = w.npc[npcId];

  // 1) 该活人已落户在世界里：必须确认其当下存活、未离场且身在本地，绝不跨地或对已故/离场 NPC 串改关系
  if (existing) {
    if (existing.departed === true || !isNpcAliveAt(w, npcId, p.loc)) return null;
    const old = relationOf(existing, p.id);
    const nextVec = normalizeRelationVec({ ...old, score: old.score + delta, affinity: old.affinity + delta });
    const nextRelation = { ...existing.relation, [p.id]: nextVec };
    const updated = db.prepare('UPDATE world_npcs SET relation=? WHERE id=?')
      .run(serializeRelation(nextRelation), npcId);
    if (!updated.changes) return null;

    afterCommit.push(() => { existing.relation = nextRelation; });
    p.flags.talked[npcId] = Math.max(1, p.flags.talked[npcId] ?? 0);

    recordBondLedgerInTx(w, {
      playerId: p.id,
      npcId,
      eventKind,
      delta: nextVec.score - old.score,
      scoreBefore: old.score,
      scoreAfter: nextVec.score,
      reason: `奇遇「${input.proposalTitle}」· ${input.choiceLabel}`,
      factEventId: input.factEventId,
      idempotencyKey: `enc_mat:${input.eventId}:${npcId}`,
      npcNameHint: rawName
    }, afterCommit);

    return {
      npcId,
      name: rawName,
      label: arch.label,
      archetypeId: arch.id,
      loc: existing.loc,
      created: false,
      delta: nextVec.score - old.score,
      scoreAfter: nextVec.score,
      proposalTitle: input.proposalTitle,
      choiceLabel: input.choiceLabel,
      intentTag: input.intentTag,
      ...(input.personaHint ? { personaHint: input.personaHint } : {})
    };
  }

  // 2) 新落户：检查持久动态 NPC 上限（MAX_PERSISTENT_DYNAMIC = 32）
  if (!canPromoteToPersistent(w)) return null;

  const seed = hashSeed(worldSeedOf(w), 'dynamic', npcId);
  const realm0 = Math.max(arch.realmBand[0], Math.min(arch.realmBand[1], Math.max(0, p.realm)));
  const age0 = 20 + (seed % 26);
  const originLoc = LOCATIONS[p.loc]?.name ?? '江湖';
  const ruleDossier = buildRuleDossier(seed, arch.id, arch.label, originLoc, w.tick, input.personaHint);
  const def: NpcPersistentDef = {
    identity: {
      npcId,
      seed,
      name: rawName,
      gender: '不明',
      age0,
      birthTick: w.tick,
      origin: originLoc,
      occupation0: arch.label,
      faction0: ARCHETYPE_FACTION[arch.id] ?? '江湖散人',
      realm0,
      tier0: 1,
      generatorVersion: IDENTITY_VERSION
    },
    personality: generatePersonality(seed),
    dossier: ruleDossier,
    promotedAt: w.tick,
    reason: 'important_event',
    sourceEventId: input.factEventId
  };

  // 自校验往返，确保 `world-repo.loadWorld` 100% 可恢复
  const serializedDef = serializePersistentDef(def);
  if (!parsePersistentDef(serializedDef)) return null;

  const initVec = normalizeRelationVec({ score: delta, affinity: delta, familiarity: 2 });
  const initRelation = { [p.id]: initVec };
  const activity = ARCHETYPE_ACTIVITY[arch.id] ?? '刚在这片地界落脚不久';
  const faction = ARCHETYPE_FACTION[arch.id] ?? '江湖散人';
  const npcState: NpcState = {
    loc: p.loc,
    mood: hostile ? -1 : 1,
    last: -1,
    moved: 0,
    relation: initRelation,
    tier: 1,
    persistence: 'persistent',
    realm: realm0,
    activity,
    currentOccupation: arch.label,
    currentFaction: faction,
    lifeStatus: 'active'
  };

  db.prepare('INSERT INTO world_meta (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
    .run('npcdef:' + npcId, serializedDef);

  db.prepare(
    `INSERT INTO world_npcs (id, loc, mood, last, moved, patience, departed, relation, memory,
      tier, persistence, realm, activity, knowledge, ties, current_occupation, current_goals,
      sect_peer_need, current_faction, random_npc_binding, life_status, weights_json)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET
      loc=excluded.loc, mood=excluded.mood, relation=excluded.relation,
      tier=excluded.tier, persistence=excluded.persistence, realm=excluded.realm,
      activity=excluded.activity, current_occupation=excluded.current_occupation,
      current_faction=excluded.current_faction`
  ).run(
    npcId, npcState.loc, npcState.mood, npcState.last, npcState.moved,
    null, 0, serializeRelation(initRelation), '[]',
    1, 'persistent', realm0, activity,
    '[]', '{}', arch.label, null,
    null, faction, null, 'active', null
  );

  // 事务内先登记玩家已认识（玩家数据随同事务 savePlayer 一并提交/回滚）
  p.flags.talked[npcId] = Math.max(1, p.flags.talked[npcId] ?? 0);

  // 仅在 SQLite COMMIT 成功后更新内存世界，避免回滚污染；先挂接 npcDefs/npc，再挂接记忆更新保证顺序一致
  afterCommit.push(() => {
    if (!w.npcDefs) w.npcDefs = {};
    w.npcDefs[npcId] = def;
    w.npc[npcId] = npcState;
  });

  // 写入羁绊台账并同步沉淀至新活人记忆（传入 npcNameHint 避免回退原始 ID）
  recordBondLedgerInTx(w, {
    playerId: p.id,
    npcId,
    eventKind,
    delta: initVec.score,
    scoreBefore: 0,
    scoreAfter: initVec.score,
    reason: `奇遇「${input.proposalTitle}」初识 · ${input.choiceLabel}`,
    factEventId: input.factEventId,
    idempotencyKey: `enc_mat:${input.eventId}:${npcId}`,
    npcNameHint: rawName
  }, afterCommit);

  return {
    npcId,
    name: rawName,
    label: arch.label,
    archetypeId: arch.id,
    loc: p.loc,
    created: true,
    delta: initVec.score,
    scoreAfter: initVec.score,
    proposalTitle: input.proposalTitle,
    choiceLabel: input.choiceLabel,
    intentTag: input.intentTag,
    ...(input.personaHint ? { personaHint: input.personaHint } : {})
  };
}

export interface EnrichDossierResult {
  ok: boolean;
  upgraded: boolean;
  dossier?: NpcPersonaDossier;
  reason?: string;
}

/**
 * 事务提交后调用：为刚新落户的动态 NPC 经 fast 槽位调用 `npc_persona_seed` 深化人设档案。
 * - 幂等：若该 NPC 已存在 `source === 'ai'` 档案，绝不重复调用；
 * - 冻结纪律：仅更新 `NpcPersistentDef.dossier`，绝不改动已冻结的 `identity` 与 `personality`；
 * - 失败/超时/关闭/校验不过时静默保留事务内落库的规则档案。
 */
export async function enrichDynamicNpcDossier(input: {
  npcId: string;
  loc: string;
  proposalTitle: string;
  choiceLabel: string;
  intentTag: string;
  personaHint?: string;
}): Promise<EnrichDossierResult> {
  const w = world();
  const db = getDb();
  const row = db.prepare('SELECT value FROM world_meta WHERE key=?').get('npcdef:' + input.npcId) as { value?: string } | undefined;
  const parsed = row ? parsePersistentDef(row.value) : null;
  if (!parsed) return { ok: false, upgraded: false, reason: 'missing_def' };
  if (parsed.dossier?.source === 'ai') {
    return { ok: true, upgraded: false, dossier: parsed.dossier, reason: 'already_ai' };
  }
  if (!isAiEnabled() || !isWorldModuleAiEnabled('dynamic_npc')) {
    return {
      ok: true, upgraded: false, ...(parsed.dossier ? { dossier: parsed.dossier } : {}),
      reason: !isAiEnabled() ? 'ai_disabled' : 'module_disabled'
    };
  }

  const payload = JSON.stringify({
    name: parsed.identity.name,
    occupation: parsed.identity.occupation0,
    faction: parsed.identity.faction0,
    age_years: parsed.identity.age0,
    realm_level: parsed.identity.realm0,
    origin_loc: parsed.identity.origin,
    temperament: parsed.personality.temperament,
    speech_style_base: parsed.personality.speechStyle,
    traits: parsed.personality.traits,
    meeting_title: input.proposalTitle,
    meeting_choice: input.choiceLabel,
    meeting_tone: input.intentTag === 'threaten' ? '结怨' : '结缘',
    ...(input.personaHint ? { initial_hint: input.personaHint } : {})
  });

  try {
    const r = await requestAi({
      kind: 'npc_persona_seed',
      view: { kind: 'npc_persona_seed', ruleText: payload, loc: input.loc },
      accounting: { scope: 'shared', npcId: input.npcId },
      budget: { ...aiBudget('light', Math.max(5000, Math.min(8000, AI_TIMEOUT_MS)), 'off'), maxRetries: 0, maxOutputTokens: 500 }
    });
    const tick = world().tick;
    const dossier = takeStructured({ ...r, json: structuredOfResult(r) }, raw => validateNpcPersonaDossier(raw, tick));
    if (!dossier) {
      domainLog('NPC_PERSONA_SEED_REJECTED', { npcId: input.npcId, aiOk: r.ok, error: r.error ?? 'validator_reject' });
      return { ok: true, upgraded: false, ...(parsed.dossier ? { dossier: parsed.dossier } : {}), reason: r.ok ? 'validator_reject' : (r.error ?? 'ai_failed') };
    }

    const saved = transaction<NpcPersistentDef | null>(() => {
      const freshRow = getDb().prepare('SELECT value FROM world_meta WHERE key=?').get('npcdef:' + input.npcId) as { value?: string } | undefined;
      const fresh = freshRow ? parsePersistentDef(freshRow.value) : null;
      if (!fresh) return null;
      if (fresh.dossier?.source === 'ai') return fresh;
      const updated: NpcPersistentDef = { ...fresh, dossier };
      const serialized = serializePersistentDef(updated);
      if (!parsePersistentDef(serialized)) return null;
      getDb().prepare('UPDATE world_meta SET value=? WHERE key=?').run(serialized, 'npcdef:' + input.npcId);
      return updated;
    }, true);

    if (saved) {
      if (!w.npcDefs) w.npcDefs = {};
      w.npcDefs[input.npcId] = saved;
      return { ok: true, upgraded: saved.dossier?.source === 'ai', ...(saved.dossier ? { dossier: saved.dossier } : {}) };
    }
    return { ok: false, upgraded: false, reason: 'persist_failed' };
  } catch {
    return { ok: true, upgraded: false, ...(parsed.dossier ? { dossier: parsed.dossier } : {}), reason: 'exception' };
  }
}
