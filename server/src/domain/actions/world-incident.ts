/**
 * WORLD-01-C · 世界事件贡献的**请求、折算与事件描述**（纯函数，无 IO、不读世界、不掷随机、不碰时钟）。
 *
 * 这里回答三件事：
 *   1. 玩家能用什么换成贡献：`SUBMISSION_RULES`——灵石、背包里的物料、本人已落库的探索回执，每种贡献种类各自接受什么、一份折多少；
 *      模板（`data/world-incidents.ts`）只规定"单次计入上限 / 每人上限 / 目标"，`amount` 的单位在这里按回执种类折算（B 留给 C 的口子）。
 *   2. 客户端的请求长什么样、怎么校验：`parseContributionRequest`。请求带本人 id、事件 id、事件当时的 revision、幂等的 requestId、
 *      要换的种类与来源；旧 revision 一律作废，跨人 / 跨事件 / 改了内容的重放由仓储按 requestId 与指纹拒绝。
 *   3. 规则产出的事件描述（`IncidentEventSpec`）怎么变成正式事件（`incidentGameEvents`）：world 受众一条；scene 受众发往各个**开放中**宗门的事务堂。
 *
 * 这一叶只做到"持久账本 + 同事务扣除"。真实入口（`types.ts` 的动作类型、`actions.ts` 的白名单、`runtime.ts` 的分发）归 WORLD-01-D，
 * WORLD-01-D 已接真实团队回执（combat）；三宗职责 confirm / clear 已由 E 接入，核对本宗职责与真实回执。
 */
import type { GameEvent } from '../types.ts';
import type { ContributionKind } from '../world-incident/contracts.ts';
import type { IncidentEventSpec } from '../world-incident/rules.ts';
import {incidentDelivery} from '../event-delivery.ts';
import {participantNotices} from '../world-incident/participants.ts';
import type {IncidentScope} from '../world-incident/contracts.ts';

/** D 接线时登记的动作类型名；本叶不登记任何动作，也不改 `types.ts` */
export const WORLD_INCIDENT_CONTRIBUTE = 'world_incident_contribute';
export const WORLD_INCIDENT_CLAIM = 'world_incident_claim';
export const MAX_REQUEST_TEXT = 1024;
export const MAX_REQUEST_ID = 64;
export const MAX_ITEM_NAME = 32;

export type SubmissionVia = 'stones' | 'items' | 'event' | 'party';
/** Existing cooperative trial supplies trained reinforcements, not a second marsh battle engine. */
export const INCIDENT_CHALLENGES: Readonly<Record<string, readonly string[]>> = Object.freeze({heishui_surge: Object.freeze(['yaogu_party'])});
export interface SubmissionRule {
  readonly via: SubmissionVia;
  /** items：背包里的物品名 */
  readonly item?: string;
  /** 一份 amount 折多少：stones = 下品灵石；items = 件数；event = 固定 1（一条回执一份） */
  readonly per: number;
  /** 必须是已入宗、且宗门当前开放的弟子（宗门配额走本宗物料） */
  readonly requiresSect?: boolean;
  /** event：回执事件的种类（`world_events.kind`） */
  readonly eventKind?: string;
}

/**
 * 每种贡献接受什么：
 *   · combat 只认受许可团队试炼的已持久胜利、本人参与与本阶段窗口（WORLD-01-D）；
 *   · confirm / clear 需要本宗配置的职责路径及真实探索 / 团队回执（WORLD-01-E）；
 *   · 没有意义的口子比没有口子更糟——一个种类若能随便凭同一类回执提交，选哪个种类就只剩"哪个权重高"。
 */
export const SUBMISSION_RULES: Readonly<Partial<Record<ContributionKind, readonly SubmissionRule[]>>> = Object.freeze({
  donate: Object.freeze([
    Object.freeze({ via: 'stones' as const, per: 20 }),
    Object.freeze({ via: 'items' as const, item: '泽灵苔', per: 1 }),
    Object.freeze({ via: 'items' as const, item: '灵芝草', per: 2 })
  ]),
  repair: Object.freeze([
    Object.freeze({ via: 'items' as const, item: '炼器材料', per: 1 }),
    Object.freeze({ via: 'items' as const, item: '灵矿砂', per: 1 })
  ]),
  quota: Object.freeze([Object.freeze({ via: 'items' as const, item: '基础灵草', per: 2, requiresSect: true })]),
  relief: Object.freeze([
    Object.freeze({ via: 'items' as const, item: '疗伤丹', per: 1 }),
    Object.freeze({ via: 'items' as const, item: '金疮散', per: 1 })
  ]),
  investigate: Object.freeze([Object.freeze({ via: 'event' as const, per: 1, eventKind: 'good' })]),
  combat: Object.freeze([Object.freeze({ via: 'party' as const, per: 1 })]),
  confirm: Object.freeze([Object.freeze({ via:'event' as const, per:1, eventKind:'good', requiresSect:true })]),
  clear: Object.freeze([Object.freeze({ via:'party' as const, per:1, requiresSect:true })])
});

/**
 * 回执事件算"这片地域里的探索成果"的地点。探索的收获事件（`explore.ts` 写的 `good` + 行迹标记）落在玩家所在的地点上，
 * 所以事件所在地点必须是这片地域里能探索的野外。模板只记地域 id，地域到地点的对应写在这里（接入新地域时在这里加一行）。
 */
export const INCIDENT_REGION_LOCATIONS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  qingshi: Object.freeze(['guandao']),
  qinglan_marsh: Object.freeze(['hs_ludang', 'hs_waiyan', 'hs_wulin', 'hs_chenchuan'])
});

export interface ContributionRequest {
  readonly owner: string;
  readonly incidentId: string;
  /** 玩家看到事件时的 revision；事件变了它就作废 */
  readonly revision: number;
  /** 幂等键：同一个 requestId 重放同样内容 = 回放回执，内容变了 = 冲突 */
  readonly requestId: string;
  readonly kind: ContributionKind;
  readonly via: SubmissionVia;
  readonly item?: string;
  readonly amount: number;
  /** via = event 时：本人的回执事件 id */
  readonly receiptEventId?: number;
  /** Server-persisted party instance; client battle facts are never accepted. */
  readonly instanceId?: string;
  /** 本宗职责路径；宗门、地点与职责人只由服务端配置和存档决定。 */
  readonly duty?: true;
}
export interface ContributionPlan extends ContributionRequest {
  readonly rule: SubmissionRule;
  /** 请求内容的指纹（不含 requestId）：同 requestId 不同指纹 = 冲突 */
  readonly fingerprint: string;
}
export type RequestRefusal = 'bad_json' | 'bad_request' | 'owner_mismatch' | 'kind_not_submittable' | 'rule_not_found' | 'bad_amount';
export type ParseResult = { readonly ok: true; readonly plan: ContributionPlan } | { readonly ok: false; readonly reason: RequestRefusal };

const isId = (x: unknown): x is string => typeof x === 'string' && /^[a-z][a-z0-9_]{0,63}$/.test(x);
const isInt = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x);
const KINDS = Object.freeze(['investigate', 'confirm', 'clear', 'donate', 'repair', 'quota', 'combat', 'relief'] as const);
const isKind = (x: unknown): x is ContributionKind => typeof x === 'string' && (KINDS as readonly string[]).includes(x);

/** 规范化指纹：键序固定，不含 requestId，所以"换个 requestId 重发同样内容"仍是新请求，"同 requestId 改内容"才是冲突 */
export function requestFingerprint(r: Pick<ContributionRequest, 'incidentId' | 'revision' | 'kind' | 'via' | 'item' | 'amount' | 'receiptEventId' | 'instanceId' | 'duty'>): string {
  return JSON.stringify([r.incidentId, r.revision, r.kind, r.via, r.item ?? null, r.amount, r.receiptEventId ?? null, ...(r.instanceId === undefined ? [] : [r.instanceId]), ...(r.duty ? [true] : [])]);
}

/** 客户端凭据（action.text 里的 JSON）→ 一份已冻结的贡献计划；不碰世界、不碰库 */
export function parseContributionRequest(actorId: string, text: string | undefined): ParseResult {
  if (typeof text !== 'string' || text.length === 0 || text.length > MAX_REQUEST_TEXT) return { ok: false, reason: 'bad_json' };
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return { ok: false, reason: 'bad_json' }; }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, reason: 'bad_request' };
  const r = raw as Record<string, unknown>;
  if (Object.keys(r).some(k => !['owner','incidentId','revision','requestId','kind','via','item','amount','receiptEventId','instanceId','duty'].includes(k))) return {ok:false,reason:'bad_request'};
  if (r['duty'] !== undefined && r['duty'] !== true) return {ok:false,reason:'bad_request'};
  if (r['owner'] !== actorId) return { ok: false, reason: 'owner_mismatch' };
  if (!isId(r['incidentId']) || !isInt(r['revision']) || (r['revision'] as number) < 0) return { ok: false, reason: 'bad_request' };
  if (typeof r['requestId'] !== 'string' || !/^[A-Za-z0-9_.:-]{1,64}$/.test(r['requestId'])) return { ok: false, reason: 'bad_request' };
  if (!isKind(r['kind'])) return { ok: false, reason: 'bad_request' };
  if (r['via'] !== 'stones' && r['via'] !== 'items' && r['via'] !== 'event' && r['via'] !== 'party') return { ok: false, reason: 'bad_request' };
  const via = r['via'] as SubmissionVia;
  const item = r['item'];
  if (item !== undefined && (typeof item !== 'string' || item.length === 0 || item.length > MAX_ITEM_NAME)) return { ok: false, reason: 'bad_request' };
  if (via === 'items' && item === undefined) return { ok: false, reason: 'bad_request' };
  if (via !== 'items' && item !== undefined) return { ok: false, reason: 'bad_request' };
  const receipt = r['receiptEventId'];
  if (receipt !== undefined && (!isInt(receipt) || (receipt as number) <= 0)) return { ok: false, reason: 'bad_request' };
  if (via === 'event' && receipt === undefined) return { ok: false, reason: 'bad_request' };
  if (via !== 'event' && receipt !== undefined) return { ok: false, reason: 'bad_request' };
  const instanceId = r['instanceId'];
  if (via === 'party' ? typeof instanceId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(instanceId) : instanceId !== undefined) return {ok:false,reason:'bad_request'};
  if (!isInt(r['amount']) || (r['amount'] as number) < 1) return { ok: false, reason: 'bad_amount' };
  const kind = r['kind'] as ContributionKind;
  const rules = SUBMISSION_RULES[kind];
  if (!rules) return { ok: false, reason: 'kind_not_submittable' };
  const rule = rules.find((x) => x.via === via && (x.item ?? undefined) === (item as string | undefined));
  if (!rule) return { ok: false, reason: 'rule_not_found' };
  if ((rule.via === 'event' || rule.via === 'party') && r['amount'] !== 1) return { ok: false, reason: 'bad_amount' };
  const req: ContributionRequest = {
    ...(r['duty'] === true ? {duty:true as const} : {}),
    owner: actorId, incidentId: r['incidentId'] as string, revision: r['revision'] as number, requestId: r['requestId'] as string, kind, via,
    ...(item === undefined ? {} : { item: item as string }), amount: r['amount'] as number, ...(receipt === undefined ? {} : { receiptEventId: receipt as number }), ...(instanceId === undefined ? {} : {instanceId: instanceId as string})
  };
  return { ok: true, plan: Object.freeze({ ...req, rule, fingerprint: requestFingerprint(req) }) };
}

/** 这份计划要付出什么（只有 stones / items 有成本；event 回执不扣东西） */
export function planCost(p: Pick<ContributionPlan, 'rule' | 'amount'>): { readonly stones: number; readonly item?: string; readonly count: number } {
  if (p.rule.via === 'stones') return { stones: p.rule.per * p.amount, count: 0 };
  if (p.rule.via === 'items') return { stones: 0, item: p.rule.item!, count: p.rule.per * p.amount };
  return { stones: 0, count: 0 };
}

/* ───────────── 规则产出的事件描述 → 正式事件 ───────────── */

/**
 * `world` 受众一条（天下皆知，不指名任何人）；`scene` 受众发往每一个**开放中**宗门的事务堂（`offices` 由调用方按宗门开关挑好）。
 * 只用既有字段：不新增受众、不带 knowledgeSource（知识只能经观察 / 传播到达，不能由事件直接灌，W7）。
 */
export function incidentGameEvents(specs: readonly IncidentEventSpec[], offices: readonly string[], scope:IncidentScope={kind:'world'},
  participants?: import('../data/world-incidents.ts').RegionalParticipants): GameEvent[] {
  const out: GameEvent[] = [];
  for (const s of specs) {
    if (participants) {
      if (s.audience === 'world') out.push(...participantNotices(participants,s.text,out.length));
      continue;
    }
    if (s.audience === 'world') out.push({ t: 'sys', text: s.text, audience: 'world',delivery:incidentDelivery(scope) });
    else for (const loc of offices) out.push({ t: 'sys', text: s.text, audience: 'scene', loc });
  }
  return out;
}

/** 中文的拒绝说明（AI_OFF 下玩家看到的话） */
export const CONTRIBUTION_MESSAGES: Readonly<Record<string, string>> = Object.freeze({
  not_settled:'此役尚未结算。', legacy_settlement:'这是此前的历史结算，仅保留原记录，不补发新奖励。', no_reward:'此役没有你的可领取功勋。', wallet_full:'灵石账暂不能接收酬谢，未领取，请整理后重试。',
  duty_required:'这一类贡献须到本宗职责人处办理。',
  duty_not_offered:'本宗在这个阶段不办理这项职责。',
  duty_wrong_place:'请到本宗对应职责人所在的部门办理。',
  duty_absent:'职责人眼下不在这里，稍后再来。',
  commit_failed: '这次贡献暂未记入，请稍后用原请求重试。',
  feature_off: '世界事件暂未开放，不收贡献。',
  bad_json: '贡献凭据无效，请刷新后重试。', bad_request: '贡献凭据无效，请刷新后重试。', owner_mismatch: '贡献凭据不是你的，请刷新后重试。',
  kind_not_submittable: '这一类贡献现在还不能提交。', rule_not_found: '这件东西换不了这类贡献。', bad_amount: '份数不合规。',
  incident_wrong_region: '请到事件所在的地区再办理。',
  no_such_incident: '没有这件事。', ledger_invalid: '这件事的账目异常，已停收贡献；请联系管理员检查存档。', stale_revision: '这件事刚刚有了新进展，请刷新后再交。',
  settled: '这件事已经了结，不再收贡献。', no_contributions_in_phase: '眼下这个阶段不收贡献。', kind_not_allowed: '这个阶段不收这一类贡献。',
  window_closed: '这个阶段的期限已过，贡献迟到不入账。', window_not_open: '这个阶段还没开始收贡献。', insufficient: '你手里的东西不够。', sect_required: '这一类贡献要由入宗弟子来交。', sect_closed: '本宗暂未开放新的办理，配额先不收。',
  over_amount_cap: '一次交得太多了，超过单次上限。', actor_cap_reached: '你在这个阶段的贡献已经到顶，不必再交。', would_exceed_actor_cap: '再交这么多会超过你在这个阶段的上限，少交一些。',
  receipt_invalid: '这条回执不能算数。', receipt_used: '这条回执已经记过了。', request_conflict: '同一个请求号换了内容，已拒绝。', ledger_full: '这件事的账页已满，不再收贡献。', player_missing: '找不到你的存档。'
});

export interface IncidentClaimPlan {readonly owner:string;readonly incidentId:string;readonly revision:number;readonly requestId:string}
export function parseIncidentClaim(actorId:string,text:string|undefined):{ok:true;plan:IncidentClaimPlan}|{ok:false;reason:RequestRefusal}{
 if(typeof text!=='string'||!text||text.length>MAX_REQUEST_TEXT)return {ok:false,reason:'bad_json'};
 let r:Record<string,unknown>;try{r=JSON.parse(text);}catch{return {ok:false,reason:'bad_json'};}
 if(!r||typeof r!=='object'||Array.isArray(r)||Object.keys(r).sort().join('|')!=='incidentId|owner|requestId|revision')return {ok:false,reason:'bad_request'};
 if(r.owner!==actorId)return {ok:false,reason:'owner_mismatch'};
 if(!isId(r.incidentId)||!isInt(r.revision)||r.revision<0||typeof r.requestId!=='string'||!/^[A-Za-z0-9_.:-]{1,64}$/.test(r.requestId))return {ok:false,reason:'bad_request'};
 return {ok:true,plan:Object.freeze({owner:actorId,incidentId:r.incidentId,revision:r.revision,requestId:r.requestId})};
}
