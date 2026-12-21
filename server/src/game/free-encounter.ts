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
import { world } from './runtime.ts';
import { ITEMS, LOCATIONS } from '../domain/world-data.ts';
import { npcDefOf } from '../domain/npc-registry.ts';
import { playerStageName } from '../domain/cultivation/player-stage.ts';
import { gainCult } from '../domain/store.ts';
import { addToBag } from './reward-service.ts';
import { checkAttr, CHECK_ATTRS, type CheckAttr, type CheckResult } from '../domain/check.ts';
import { requestAi, takeStructured } from './ai-gateway.ts';
import { aiBudget } from './ai-gateway.ts';
import { guardPolishedText } from './presenter.ts';
import { structuredOfResult } from './cognition-runner.ts';
import { AI_TIMEOUT_MS } from '../shared/config.ts';
import type { Player } from '../domain/types.ts';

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
  proposal: FreeEncounterProposal;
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
  applied?: { stones?: number; cult?: number; mp?: number; hp?: number; item?: string; pending?: boolean; retreat?: boolean; rumor?: boolean };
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
export function inspectFreeEncounterProposal(raw: unknown, env: { loc: string; aliveNpcIds: ReadonlySet<string> }): FreeProposalInspect {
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

/** 严格校验模型提案；任何未注册 id/属性/效果或形状不合法都返回 null（调用方回退固定池）。 */
export function validateFreeEncounterProposal(raw: unknown, env: { loc: string; aliveNpcIds: ReadonlySet<string> }): FreeEncounterProposal | null {
  const r = inspectFreeEncounterProposal(raw, env);
  return r.ok ? r.proposal : null;
}

function aliveNpcsAt(p: Player): Array<{ id: string; name: string }> {
  const w = world();
  const out: Array<{ id: string; name: string }> = [];
  for (const [id, st] of Object.entries(w.npc)) {
    if (st.loc !== p.loc || st.departed === true || st.lifeStatus === 'dead' || st.lifeStatus === 'missing') continue;
    const def = npcDefOf(w, id);
    out.push({ id, name: def?.name ?? id });
  }
  return out.slice(0, 12);
}

function promptSnapshot(p: Player, npcs: Array<{ id: string; name: string }>): string {
  const loc = LOCATIONS[p.loc];
  const realmName = p.cultivation ? playerStageName(p) : (['凡人', '炼气一层', '炼气二层'][p.realm] ?? '凡人');
  return JSON.stringify({
    loc: p.loc,
    location_name: loc?.name ?? p.loc,
    location_desc: loc?.desc ?? '',
    realm: realmName,
    note: '这是裁剪后的事实快照；只能使用这里出现的地点与在场存活 NPC。',
    present_npcs: npcs,
    allowed_categories: FREE_CATEGORIES,
    allowed_outcomes: FREE_OUTCOMES,
    allowed_attrs: CHECK_ATTRS,
    allowed_risk: FREE_RISKS,
    registered_items: Object.keys(ITEMS).slice(0, 80)
  });
}

function pendingRowOf(row: Record<string, unknown>): { proposal: FreeEncounterProposal; createdTick: number; status: string; resultJson?: string } | null {
  try {
    const proposal = JSON.parse(String(row['body'])) as FreeEncounterProposal;
    return {
      proposal,
      createdTick: Number(row['created_tick']),
      status: String(row['status'] ?? 'pending'),
      ...(typeof row['result_json'] === 'string' ? { resultJson: row['result_json'] } : {})
    };
  } catch {
    return null;
  }
}

/** 请求大模型生成受限随机奇遇提案；失败/关闭/非法一律返回 ok:false，由调用方回退固定 21 条奇遇池。 */
export async function requestFreeProposal(playerId: string): Promise<{ ok: boolean; error?: string; proposal?: FreeEncounterProposal; fallback: 'fixed_pool' }> {
  const p = loadPlayerById(playerId);
  if (!p) return { ok: false, error: 'player_not_found', fallback: 'fixed_pool' };
  if (!(p.loc in LOCATIONS)) return { ok: false, error: 'bad_location', fallback: 'fixed_pool' };
  const npcs = aliveNpcsAt(p);
  const snapshot = promptSnapshot(p, npcs);
  const r = await requestAi({
    kind: 'free_encounter_proposal',
    view: { kind: 'free_encounter_proposal', ruleText: snapshot, loc: p.loc },
    accounting: { playerId: p.id, scope: 'personal' },
    budget: { ...aiBudget('light', Math.max(12000, AI_TIMEOUT_MS), 'off'), maxOutputTokens: 500 }
  });
  let rejectReason = '';
  const proposal = takeStructured({ ...r, json: structuredOfResult(r) }, (u) => {
    const inspected = inspectFreeEncounterProposal(u, { loc: p.loc, aliveNpcIds: new Set(npcs.map(n => n.id)) });
    if (!inspected.ok) { rejectReason = inspected.error; return null; }
    return inspected.proposal;
  });
  if (!proposal) return { ok: false, error: r.ok ? `schema:${rejectReason || 'validator_reject'}` : (r.error ?? 'invalid_json'), fallback: 'fixed_pool' };
  const tick = world().tick;
  transaction(() => {
    getDb().prepare(`INSERT INTO free_encounters (player_id, body, created_tick, status, result_json, resolved_tick)
      VALUES (?, ?, ?, 'pending', NULL, NULL)
      ON CONFLICT(player_id) DO UPDATE SET body = excluded.body, created_tick = excluded.created_tick,
        status = 'pending', result_json = NULL, resolved_tick = NULL`).run(p.id, JSON.stringify(proposal), tick);
  });
  return { ok: true, proposal, fallback: 'fixed_pool' };
}

export function getPendingFreeEncounter(playerId: string): PendingFreeEncounter | null {
  const row = getDb().prepare('SELECT * FROM free_encounters WHERE player_id = ?').get(playerId) as Record<string, unknown> | undefined;
  if (!row || row['status'] !== 'pending') return null;
  const parsed = pendingRowOf(row);
  return parsed ? { proposal: parsed.proposal, createdTick: parsed.createdTick } : null;
}

export function discardFreeEncounter(playerId: string): boolean {
  return transaction(() => {
    const info = getDb().prepare("UPDATE free_encounters SET status = 'discarded', resolved_tick = ? WHERE player_id = ? AND status = 'pending'")
      .run(world().tick, playerId) as { changes?: number };
    return Number(info.changes ?? 0) > 0;
  });
}

const MAG_INDEX: Record<FreeMagnitude, 1 | 2 | 3> = { small: 1, medium: 2, large: 3 };

/** 玩家拍板：先规则检定与落账（同步事务），再让 LLM 做结果演绎（失败回退事实原文）。 */
export async function resolveFreeEncounter(playerId: string, choiceId: string): Promise<FreeResolveResult> {
  let outcome: FreeResolveResult | null = null;
  try {
    outcome = transaction<FreeResolveResult>(() => {
      const db = getDb();
      const row = db.prepare('SELECT * FROM free_encounters WHERE player_id = ?').get(playerId) as Record<string, unknown> | undefined;
      if (!row) return { ok: false, error: 'no_pending' };
      const parsed = pendingRowOf(row);
      if (!parsed) return { ok: false, error: 'pending_corrupt' };
      if (parsed.status !== 'pending') return { ok: false, error: 'already_resolved' };
      const choice = parsed.proposal.choices.find(c => c.id === choiceId);
      if (!choice) return { ok: false, error: 'unknown_choice' };
      const p = loadPlayerById(playerId);
      if (!p) return { ok: false, error: 'player_not_found' };
      const tick = world().tick;
      const seed = `${playerId}:${parsed.createdTick}:${choiceId}`;
      const check = choice.check_req ? checkAttr(p, choice.check_req.attr, choice.check_req.dc, seed) : null;
      const passed = !check || check.outcome === 'success' || check.outcome === 'crit_success' || check.outcome === 'partial';
      const factor = !check ? 1 : check.outcome === 'partial' ? 0.5 : passed ? 1 : 0;
      const mag = MAG_INDEX[choice.outcome.magnitude];
      const applied: NonNullable<FreeResolveResult['applied']> = {};
      const facts: string[] = [];
      const locName = LOCATIONS[p.loc]?.name ?? p.loc;
      if (check) {
        const label: Record<string, string> = { crit_fail: '检定大失败', fail: '检定失败', partial: '检定勉强', success: '检定成功', crit_success: '检定大成功' };
        facts.push(`${label[check.outcome] ?? check.outcome}`);
      }
      switch (choice.outcome.type) {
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
          const dmg = Math.max(1, Math.min(p.hp - 1, Math.floor(p.hpMax * rates[mag - 1]!)));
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
                .run(playerId, name, qty, `奇遇「${parsed.proposal.title}」所得`, `free:${playerId}:${parsed.createdTick}:${choiceId}`, tick);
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
      const ev = appendEventsWithIds(world(), [{ t: 'epic', text: factText, audience: 'self', actor: p.id, loc: p.loc }]);
      if (choice.outcome.type === 'rumor_add' && passed) {
        appendEventsWithIds(world(), [{ t: 'sys', text: `坊间传闻：${locName}一带近日有异事。`, audience: 'world', loc: p.loc }]);
      }
      const factEventId = ev.ids[0] ?? 0;
      db.prepare("UPDATE free_encounters SET status = 'resolved', result_json = ?, resolved_tick = ? WHERE player_id = ?")
        .run(JSON.stringify({ ruleText: factText, narration: factText, factEventId, choiceId, aiUsed: false }), tick, playerId);
      return {
        ok: true, ruleText: factText, narration: factText, factEventId,
        check, choiceId, applied, aiUsed: false as const
      };
    });
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message.slice(0, 120) : 'resolve_failed' };
  }
  if (!outcome) return { ok: false, error: 'resolve_failed' };
  if (!outcome.ok) return outcome;
  if (outcome.ruleText === undefined || outcome.narration === undefined) return { ok: false, error: 'resolve_failed' };
  let settled: FreeResolveResult & { ruleText: string; narration: string } = { ...outcome, ruleText: outcome.ruleText, narration: outcome.narration };

  /* 结果演绎：仅在事实已落库之后调用；失败/审核不过保留规则事实原文。 */
  const p = loadPlayerById(playerId);
  if (!p) return settled;
  try {
    const r = await requestAi({
      kind: 'free_encounter_result',
      view: {
        kind: 'free_encounter_result',
        ruleText: JSON.stringify({ facts: settled.ruleText, location: LOCATIONS[p.loc]?.name ?? p.loc, choice: settled.choiceId }),
        loc: p.loc
      },
      accounting: { playerId: p.id, scope: 'personal' },
      budget: aiBudget('light', Math.max(8000, AI_TIMEOUT_MS), 'off')
    });
    if (r.ok && r.text) {
      const safe = guardPolishedText(settled.ruleText, r.text, settled.ruleText);
      if (safe) {
        const factEventId = settled.factEventId;
        const choiceId = settled.choiceId;
        const ruleText = settled.ruleText;
        const next: FreeResolveResult & { ruleText: string; narration: string } = { ...settled, narration: safe, aiUsed: true };
        try {
          transaction(() => {
            getDb().prepare('UPDATE free_encounters SET result_json = ? WHERE player_id = ?')
              .run(JSON.stringify({ ruleText, narration: safe, factEventId, choiceId, aiUsed: true }), playerId);
          });
        } catch { /* 展示缓存失败不影响已落库事实 */ }
        settled = next;
      }
    }
  } catch { /* AI 失败不影响已落库结算 */ }
  return settled;
}
