import {loadIncidentLedgerView} from '../db/repositories/world-incident-repo.ts';
import {schedulePgxIncidents} from './post-golden-extensions/world.ts';
import { aftermathText } from '../domain/world-incident/consequences.ts';
import { incidentDutyView, type IncidentPublicContext } from '../domain/world-incident/visibility.ts';
/**
 * WORLD-01-C · 世界事件的运行层：开关、"哪些事务堂收宗门事件"、以及调用持久账本的几个入口。
 *
 * WORLD-01-D 已接 Runtime 的 tick / 读取 / 启动与真实动作分发；仓储拥有独立事务，不在世界事务中嵌套，F 在结算事务提交后同步后果变量和事实到 WorldState。
 *
 * 开关 `LGE_WORLD_INCIDENT`（默认关）：关闭只禁**新事件**与**新贡献**；进行中的事照常评估、收场（W11，否则关闭会让它永远悬着），
 * 已有记录、回执与回声照常可读。
 */
import { LGE_WORLD_INCIDENT_ENABLED, WORLD_INCIDENT_WINDOW_SCALE } from '../shared/config.ts';
import { evaluateFact, factVisibilityOf } from '../domain/facts.ts';
import {incidentTemplateForLedger} from '../db/repositories/world-incident-repo.ts';
import { HEISHUI_SURGE, incidentTemplateOf } from '../domain/data/world-incidents.ts';
import { regionalRootCause, regionalTemplates } from '../domain/situation-rules.ts';
import { regionalCanRead } from '../domain/world-incident/participants.ts';
import { advanceIncident, tallyPhase, settlementShares } from '../domain/world-incident/rules.ts';
import { loadIncidentBook, loadIncidentLedger, contributionsOf } from '../db/repositories/world-incident-repo.ts';
import { lastEventId, recentRegionalSource, recentUnsafeRouteSource } from '../db/repositories/event-repo.ts';
import { INCIDENT_CHALLENGES } from '../domain/actions/world-incident.ts';
import type { Player, WorldState } from '../domain/types.ts';
import { SECTS } from '../domain/data/sects.ts';
import { sectClosedRefusal } from '../domain/sect-membership.ts';
import { parseContributionRequest, CONTRIBUTION_MESSAGES } from '../domain/actions/world-incident.ts';
import type { ContributeResult, EvalResult, OpenResult } from '../db/repositories/world-incident-repo.ts';
import { contributeToIncident, evaluateAllIncidents, evaluateIncident, openIncident } from '../db/repositories/world-incident-repo.ts';

let enabled = LGE_WORLD_INCIDENT_ENABLED;
/** 地区型事件的开局源锚点：每次启动 / 开关打开时记下当时最后一条事件 id，只认它之后的新源（旧跨档不重开故事） */
let regionalSourceFloor = new WeakMap<WorldState, number>();
export const worldIncidentEnabled = (): boolean => enabled;
/** D 把它并进 `shared/config.ts` 的开关表之前，测试与宿主用它切换 */
export function configureWorldIncident(on: boolean): void {
  if (on !== enabled) regionalSourceFloor = new WeakMap();
  enabled = on;
}

/** scene 受众的事件发往这些地点：每个**当前开放**宗门的事务堂（新宗开关关着的宗不收新事件，和其它"新办理"同一口径） */
export function openSectOffices(): string[] {
  return Object.values(SECTS).filter((c) => !sectClosedRefusal(c)).map((c) => c.departments.office);
}

export interface RuntimeClock { readonly world: WorldState; readonly nowUtc: number; readonly worldFrozen: boolean }
const evalCtx = (c: RuntimeClock) => ({ world: c.world, nowUtc: c.nowUtc, worldFrozen: c.worldFrozen, offices: openSectOffices() });

export interface OpenWorldIncidentInput {
  readonly templateId: string; readonly causeEventIds: readonly number[]; readonly rootCauseId: string; readonly hop: number; readonly triggerFactTrue: boolean;
}
/** 开一件世界事件（开关、防环、单实例、同根因、每日配额都在规则里判）。事务内写账与正式事件；失败整笔回滚 */
export function openWorldIncident(clock: RuntimeClock, input: OpenWorldIncidentInput): OpenResult {
  return openIncident({ ...input, world: clock.world, nowUtc: clock.nowUtc, switchOn: enabled, offices: openSectOffices(),
    ...(incidentTemplateOf(input.templateId)?.regional&&!clock.worldFrozen?{regionalAfterEventId:regionalSourceFloor.get(clock.world)}:{}) });
}

/** 评估一件 / 全部进行中的事（开关关着也评估）。读取、提交、tick、启动都可以调；没有阶段到期时只读、不写 */
export function evaluateWorldIncident(clock: RuntimeClock, incidentId: string): EvalResult { return evaluateIncident(incidentId, evalCtx(clock)); }
export function evaluateWorldIncidents(clock: RuntimeClock): ReturnType<typeof evaluateAllIncidents> { return evaluateAllIncidents(evalCtx(clock)); }

export type ContributeOutcome =
  | { readonly ok: true; readonly replayed: boolean; readonly text: string; readonly points: number }
  | { readonly ok: false; readonly code: string; readonly message: string };

/**
 * 玩家提交一份贡献（action.text 里的 JSON 凭据）。成功时才把提交后的玩家状态写回传入的玩家对象（内存永远不先于磁盘）；
 * 任何拒绝都不改传入的对象。重放返回原回执，不动玩家。
 */
export function contributeWorldIncident(player: Player, text: string | undefined, clock: RuntimeClock): ContributeOutcome {
  const parsed = parseContributionRequest(player.id, text);
  if (!parsed.ok) return { ok: false, code: parsed.reason, message: CONTRIBUTION_MESSAGES[parsed.reason] ?? parsed.reason };
  const r: ContributeResult = contributeToIncident(parsed.plan, { ...evalCtx(clock), switchOn: enabled });
  if (!r.ok) return { ok: false, code: r.code, message: r.message };
  if (r.player) Object.assign(player, r.player);
  return { ok: true, replayed: r.replayed, text: r.receipt.text, points: r.receipt.points };
}

/** Outside Runtime's world transaction. Settlement patches reach WorldState only after repository COMMIT. */
export function maintainWorldIncidents(clock: RuntimeClock, allowStart = false): void {
  try {
    for (const {id,result} of evaluateWorldIncidents(clock)) if (!result.ok) console.warn('[world-incident]',id,result.code);
    if (!allowStart) return;
    const w = clock.world;
    const regionalEnabled = enabled && w.situationOn === true && w.worldEvolution === true;
    if (!regionalEnabled) regionalSourceFloor.delete(w);
    // Every enable or boot anchors to the committed stream. Old thresholds never reopen a story.
    else if (!regionalSourceFloor.has(w)) regionalSourceFloor.set(w, lastEventId());
    if (schedulePgxIncidents(w,clock.nowUtc,clock.worldFrozen)) return;
    if (!enabled || clock.worldFrozen) return;
    const surgeReady = factVisibilityOf(HEISHUI_SURGE.triggerFact) === 'public' && evaluateFact(w,HEISHUI_SURGE.triggerFact).truth === true;
    const regionalReady = regionalEnabled ? regionalTemplates().filter(t => evaluateFact(w,t.triggerFact).truth === true) : [];
    if (!surgeReady && !regionalReady.length) return;
    const book = loadIncidentBook();
    if (book.ids.some(id => loadIncidentLedger(id)?.record.incident.status === 'active')) return;
    if (surgeReady) {
      const source = recentUnsafeRouteSource();
      if (source !== undefined && !book.rootCausesUsed.includes('route_unsafe:' + source)) {
        const result = openWorldIncident(clock,{templateId:HEISHUI_SURGE.id,causeEventIds:[source],rootCauseId:'route_unsafe:'+source,hop:0,triggerFactTrue:true});
        if (!result.ok && result.reason === 'ledger_invalid') console.warn('[world-incident]',result.reason);
        return;
      }
    }
    // 地区型事件：按模板 id 排序逐个尝试，开成一件即止（全局同时只能有一件进行中）
    for (const t of regionalReady) {
      const source = recentRegionalSource(w, t.regional!);
      const root = source === undefined ? '' : regionalRootCause(t.regional!, source);
      if (source === undefined || source <= regionalSourceFloor.get(w)! || book.rootCausesUsed.includes(root)) continue;
      const result = openWorldIncident(clock,{templateId:t.id,causeEventIds:[source],rootCauseId:root,hop:0,triggerFactTrue:true});
      if (!result.ok && result.reason === 'ledger_invalid') console.warn('[world-incident]',result.reason);
      return;
    }
  } catch (e) { console.warn('[world-incident] maintenance failed:',e instanceof Error ? e.message : String(e)); }
}
/** Public progress + the authenticated viewer's own totals only. Full panel belongs to WORLD-01-G. */
export function worldIncidentView(actorId: string, clock?: RuntimeClock, viewer?: Player) {
  try {
    const book = loadIncidentBook(), out = [];
    for (const id of book.ids.slice(-8)) {
      let l = loadIncidentLedgerView(id); if (!l) throw new Error('world_incident_ledger_missing:' + id);
      const access=incidentTemplateOf(l.record.incident.templateId)?.regional;
      // 多宗私密事件：可读者看全貌；离开会勘范围（离区或换宗）的原参与者只看本人功勋收据
      const privateAccess=!!access?.participants, self=viewer?.id===actorId;
      const canReadPrivate=privateAccess&&self&&regionalCanRead(access!,viewer!);
      const receiptOnly=privateAccess&&!canReadPrivate;
      if(receiptOnly&&!(self&&l.record.incident.status==='settled'&&Object.hasOwn(l.settlement?.rewards??{},actorId)))continue;
      // New incidents append only after all predecessors settle. The sole active record is last.
      // Reuse this loaded ledger for the read and acquire a transaction only when advancement is due.
      if (clock && l.record.incident.status === 'active') {
        const t = incidentTemplateForLedger(l);
        if (t && advanceIncident(t,l.record,{nowUtc:clock.nowUtc,worldTick:clock.world.tick,worldFrozen:clock.worldFrozen,rumorAgeTicks:Math.max(0,clock.world.tick-l.openedTick),advancesSoFar:0,contributions:l.contributions,windowScale:WORLD_INCIDENT_WINDOW_SCALE}).plan.advance) {
          const r = evaluateWorldIncident(clock,id);
          if (!r.ok) throw new Error('world_incident_' + r.code);
          l = loadIncidentLedgerView(id)!;
        }
      }
      if(l.pgxPolicy)continue;
      const i = l.record.incident, t = incidentTemplateOf(i.templateId); if (!t) continue;
      // 地区型事件：只有身在该地区的本人看得到；已领功勋的人在别处也能看到自己的结算
      if (t.regional && (viewer?.id!==actorId
        || !regionalCanRead(t.regional,viewer)&&!Object.hasOwn(l.settlement?.rewards??{},actorId))) continue;
      const phase = i.phase, window = l.record.windows[phase];
      const progress = phase !== 'rumor' && phase !== 'settlement' && window && i.phaseDeadlineUtc !== undefined
        ? {points:tallyPhase(t,i.id,phase,window.openedAt,i.phaseDeadlineUtc,l.contributions).points,target:t.phases[phase].target} : undefined;
      const settled = i.status === 'settled' ? settlementShares(t,l.record,l.contributions) : undefined;
      const entitlement = l.settlement && Object.hasOwn(l.settlement.rewards,actorId) ? l.settlement.rewards[actorId] : undefined;
      const claimed = !!l.settlement && Object.hasOwn(l.settlement.claims,actorId);
      const ownMerit = settled?.ok ? settled.shares.find(s=>s.actorId === actorId) : undefined;
      out.push({id:i.id,templateId:t.id,title:receiptOnly?'我的事件功勋':t.title,phase,status:i.status,revision:i.revision,deadlineUtc:i.phaseDeadlineUtc,outcome:receiptOnly?undefined:i.outcome,
        ...(viewer?.id === actorId && clock && !receiptOnly ? {participation:incidentDutyView(viewer,clock.world,t.id,phase,enabled)} : {}),
        ...(settled?.ok ? {ownMerit:ownMerit ? {merit:ownMerit.merit,sectId:ownMerit.sectId} : {merit:0}} : {}),
        ...(entitlement ? {reward:{merit:entitlement.merit,stones:entitlement.stones,claimed,...(!claimed ? {action:{type:'world_incident_claim' as const,text:JSON.stringify({owner:actorId,incidentId:i.id,revision:i.revision,requestId:'claim:'+i.id})}} : {})}} : {}),
        progress,own:receiptOnly?[]:contributionsOf(l,actorId).map(c=>({phase:c.phase,kind:c.kind,amount:c.amount})),
        challengeIds:phase === 'confrontation' ? [...(INCIDENT_CHALLENGES[i.templateId] ?? [])] : []});
    }
    return {enabled,incidents:out};
  } catch (e) { console.warn('[world-incident] read failed:',e instanceof Error ? e.message : String(e));return {enabled,incidents:[],unavailable:true}; }
}

/** A targeted NPC query gets committed public facts only; no other player's contribution data. */
export function worldIncidentTalkContext(playerId:string,clock:RuntimeClock): IncidentPublicContext {
  const view = worldIncidentView(playerId,clock), i = view.incidents.at(-1);
  return {enabled:view.enabled,unavailable:view.unavailable,aftermath:aftermathText(clock.world),...(i ? {incident:{templateId:i.templateId,title:i.title,phase:i.phase,status:i.status,progress:i.progress}} : {})};
}
