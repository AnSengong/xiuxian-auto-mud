/**
 * Event Repository —— 世界事件流的落库与增量读取。
 *
 * 增量读取（since 游标）是轮询方案的基础：
 * 前端只取 id > since 的新事件，而不是每次全量拉取。
 */
import { backgroundKindOf, backgroundKey, BACKGROUND_EVENTS, type BackgroundAccount } from '../../domain/background-events.ts';
import { LLM_WORLD_ENGINE_ENABLED } from '../../shared/config.ts';
import { currentTransactionContext, getDb } from '../driver.ts';
import { SOCIAL_EXCHANGE_KEY,parseSocialLedger } from '../../domain/living-world/social-exchange.ts';
import { DAILY_LIFE_KEY,parseDailyLedger,dailyLedger } from '../../domain/npc-daily-ledger.ts';
import type { GameEvent, EventKind, EventAudience, WorldState } from '../../domain/types.ts';
import { EVENT_KINDS, EVENT_AUDIENCES, resolveAudience } from '../../domain/types.ts';
import { timeLabel } from '../../domain/store.ts';
import {parseEvolutionReceipt, serializeEvolutionReceipt, type EvolutionReceiptV1} from '../../domain/living-world/evolution-receipt.ts';
import {loadPlayerById} from './player-repo.ts';
import {isSectMember} from '../../domain/sect-membership.ts';
import {selectedSectId} from '../../domain/sect-account.ts';
import {REGIONS} from '../../domain/world-evolution.ts';
import {deliveryRecord,prepareEventDelivery} from '../../domain/event-delivery.ts';
import {parsePgxDisclosureStamp} from '../../domain/content-visibility.ts';
import { isRegionalSource, regionalTemplates } from '../../domain/situation-rules.ts';
import { ROUTE_BLOCKADE, type RegionalIncidentPolicy } from '../../domain/data/world-incidents.ts';

const KIND_SET = new Set<string>(EVENT_KINDS as readonly string[]);
const AUD_SET = new Set<string>(EVENT_AUDIENCES as readonly string[]);

export interface StoredEvent extends GameEvent {
  id: number;
  at: number;
  tick: number;
  /**
   * 这条事件的展示文本是否是 **AI 润色后的版本**（M5-A / T-040）。
   * 只用于样式与诊断 —— **不参与任何逻辑分支**（业务层不看它）。
   */
  polished?: boolean;
}
/** Actual persisted columns only: npcId/peer markers are NOT world_events columns. */
export interface PeerOpeningEventRow {
  id:number; tick:number; kind:string; text:string; audience:string;
  actor:string|null; speaker:string|null; loc:string|null; polishText:string|null;
  /** Complete row for immutable metadata verification. */
  raw:Readonly<Record<string,unknown>>;
}
/** LW-2: only metadata for ids already selected from viewer-visible NPC knowledge. */
export function newsSourceContexts(ids:readonly number[]):import('../../domain/living-world/news.ts').NewsSources {
 if(ids.length>3||ids.some(id=>!Number.isSafeInteger(id)||id<=0)||new Set(ids).size!==ids.length)return {};
 const out:Record<number,{id:number;tick:number;loc:string}>={};
 for(const id of ids){
  const row=getDb().prepare('SELECT id,tick,loc,audience,actor FROM world_events WHERE id = ?').get(id) as
   {id:number;tick:number;loc:string|null;audience:string;actor:string|null}|undefined;
  if(!row||!['world','scene'].includes(row.audience)||row.actor!==null||typeof row.loc!=='string'
   ||!Number.isSafeInteger(row.tick)||row.tick<0)continue;
  out[id]={id:Number(row.id),tick:Number(row.tick),loc:row.loc};
 }
 return out;
}
export function peerOpeningEventRow(id:number):PeerOpeningEventRow|null {
  if(!Number.isSafeInteger(id)||id<=0)return null;
  const row=getDb().prepare('SELECT * FROM world_events WHERE id = ?').get(id) as Record<string,unknown>|undefined;
  if(!row)return null;
  const nullable=(key:string)=>typeof row[key]==='string'?row[key] as string:null;
  const {polish_text:_,...raw}=row;
  return {id:Number(row.id),tick:Number(row.tick),kind:String(row.kind),text:String(row.text),audience:String(row.audience),
    actor:nullable('actor'),speaker:nullable('speaker'),loc:nullable('loc'),polishText:nullable('polish_text'),raw};
}
/** Compare owned original fields in the UPDATE too; never overwrite another display writer. */
export function applyPeerOpeningPresentation(row:PeerOpeningEventRow,text:string):boolean {
  if(!text.trim())return false;
  const r=getDb().prepare(`UPDATE world_events SET polish_text = ? WHERE id = ? AND kind = ? AND text = ?
    AND audience = ? AND actor IS ? AND speaker IS ? AND loc IS ? AND tick = ? AND polish_text IS NULL`)
    .run(text,row.id,row.kind,row.text,row.audience,row.actor,row.speaker,row.loc,row.tick);
  return Number(r.changes)===1;
}

export type RuleEventRow=PeerOpeningEventRow;
export const ruleEventRow=peerOpeningEventRow;
export const applyRuleEventPresentation=applyPeerOpeningPresentation;
/** Row form of `authoredPublicFact`: world rows, or scene rows whose delivery was narrowed from world. */
export function publicFactRow(row:{id:number;audience:string}|null|undefined):boolean {
  if(!row)return false;
  if(row.audience==='world')return true;
  if(row.audience!=='scene')return false;
  const d=getDb().prepare('SELECT kind FROM event_delivery WHERE event_id = ?').get(row.id) as {kind?:string}|undefined;
  return d?.kind==='scene';
}

function rowToEvent(r: Record<string, unknown>): StoredEvent {
  const kind = String(r['kind'] ?? 'sys');
  const aud = String(r['read_audience'] ?? r['audience'] ?? 'self');
  /*
   * T-040：读侧取 `COALESCE(polish_text, text)`。
   *
   * 为什么在这一层做而不是改 SQL：三条读路径（eventsSince / eventsOfPlayer /
   * memosOfPlayer）都用 `SELECT *`，在这里收口就**一处生效、三处不改**，
   * 也就不会出现"某条路径忘了带 polish_text"这种最难查的漏。
   *
   * 规则原文始终留在 `text` 列 —— 它是权威事实，润色只是展示层的事。
   */
  const polish = typeof r['polish_text'] === 'string' ? r['polish_text'].trim() : '';
  const ev: StoredEvent = {
    id: Number(r['id'] ?? 0),
    at: Number(r['at'] ?? 0),
    tick: Number(r['tick'] ?? 0),
    t: (KIND_SET.has(kind) ? kind : 'sys') as EventKind,
    text: polish || String(r['text'] ?? ''),
    audience: (AUD_SET.has(aud) ? aud : 'self') as EventAudience
  };
  const backgroundKind = backgroundKindOf({ t: kind, audience: aud, loc: r['loc'] as string, actor: r['actor'] as string, speaker: r['speaker'] as string, text: String(r['text'] ?? ''), backgroundKind: r['background_kind'] as string });
  if (backgroundKind) ev.backgroundKind = backgroundKind;
  if (polish) ev.polished = true;
  if (r['loc'] !== null && r['loc'] !== undefined) ev.loc = String(r['loc']);
  if (r['actor'] !== null && r['actor'] !== undefined) ev.actor = String(r['actor']);
  if (r['speaker'] !== null && r['speaker'] !== undefined) ev.speaker = String(r['speaker']);
  // Authorized witness reads project the protected audit row as a scene, never a private NPC reply.
  if(ev.audience==='self'&&ev.actor?.startsWith('npc-daily-sect:'))ev.audience='scene';
  /* 因果链（M4 / T-024）：NULL 表示"没有因果上游"，此时**不写字段** ——
     读回来 `causeEventId === undefined`，与写进去时一致（往返对称，
     也让「指不回去就不写」这件事在数据里看得出来）。 */
  if (r['cause_event_id'] !== null && r['cause_event_id'] !== undefined) {
    ev.causeEventId = Number(r['cause_event_id']);
  }
  /* 「我的行迹」标记（P3 / 真人试玩第二轮）：同一条往返对称纪律。 */
  const memo = Number(r['memo'] ?? 0);
  if (memo === 1 || memo === 2) ev.memo = true;
  if (memo === 2) ev.journalOnly = true;   /* ★ T-177：只记行迹、不上日志 */
  if(r.pgx_disclosure!==null&&r.pgx_disclosure!==undefined){
    try{ev.pgxDisclosure=parsePgxDisclosureStamp(JSON.parse(String(r.pgx_disclosure)))??{version:1,contentIds:['pgx_invalid_stamp'],ownerId:null,scope:'world'};}
    catch{ev.pgxDisclosure={version:1,contentIds:['pgx_invalid_stamp'],ownerId:null,scope:'world'};}
  }
  /* 注意：`GameEvent.targetId/targetType/targetName`（P2「对谁说」）**不落本表** ——
     world_events 里的 chat 事件会被前端 pushEvents 跳过（聊天走 chat_messages 通道），
     所以交谈对象只存 `chat_messages.target_*` 三列，这里不读（读了也是死代码）。 */
  return ev;
}

const INSERT = `INSERT INTO world_events (at, tick, kind, text, audience, actor, loc, speaker, cause_event_id, memo, others_only, background_kind, evolution_trace, pgx_disclosure)
VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`;

/** Internal diagnostic read only. Public event readers deliberately omit the receipt. */
export function evolutionReceiptByEventId(id: number): EvolutionReceiptV1 | null {
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  const row=getDb().prepare('SELECT tick,loc,audience,actor,evolution_trace FROM world_events WHERE id = ?').get(id) as
    {tick:number;loc:string|null;audience:string;actor:string|null;evolution_trace:string|null}|undefined;
  if (!row || row.audience !== 'scene' || row.actor !== null) return null;
  const receipt=parseEvolutionReceipt(row.evolution_trace);
  return receipt && receipt.eventTick === row.tick && REGIONS[receipt.trace.region]?.loc === row.loc ? receipt : null;
}

/** 一批事件落盘后的结果：最后一条的 id + **按序**的 id 表 */
export interface AppendResult {
  last: number;
  /**
   * `ids[i]` 是 `events[i]` 落库后拿到的真实 id。
   *
   * 为什么要把内部本来就有的这张表交出来（T-026）：传闻要记 `causeEventId`，
   * 而它和事件是同批产出的 —— 运行时需要**在同一个时间点**同时握着
   * 「事件」与「它们的 id」才能把因果链补上。这里交出去，比在外面重新查一遍
   * 更安全（外面查会踩并发写者的竞态，这张表是"本批自己插进去的"）。
   */
  ids: number[];
}

/**
 * 批量落盘一批事件，返回最后一条的 id 与按序 id 表。
 *
 * 这是 `GameEvent.causeIndex` 唯一的解析点：领域层在落库**之前**产出事件，
 * 那时自增 id 还不存在，所以它只能说"我这条的因是**本批第 3 条**"。
 * 到了这里，前三条已经插完了，id 是已知的 —— 于是翻译成真实的 `cause_event_id`。
 *
 * 保留一份 map 而不是"插入后回查"，是为了避免并发写者（世界时钟与玩家行动
 * 都可能落库）之间的竞态：这里的 id 是**这一批自己**插进去的，不依赖"全表最大 id"。
 */
export function appendEventsWithIds(w: WorldState, events: readonly GameEvent[], options: {evolutionEvidence?: boolean;situationIncidentEvidence?: boolean;nowUtc?:number} = {}): AppendResult {
  if (!events.length) return { last: lastEventId(), ids: [] };
  // Final authority for every writer, including direct repository producers.
  for(const e of events)prepareEventDelivery(e);
  const db = getDb();
  const stmt = db.prepare(INSERT);
  const now = options.nowUtc??Date.now();
  if(!Number.isSafeInteger(now)||now<0)throw Error('invalid_event_time');

  // Validate the whole batch before inserting any row. Runtime owns atomic world+event rollback.
  // 地区型世界事件的开局源：本批里最后一条命中的演化跨档回执（每个模板各记一条）。两个开关都开着才捕获。
  const regionalSources = options.situationIncidentEvidence && w.situationOn === true && w.worldEvolution === true
    ? regionalTemplates().map(t => ({ policy: t.regional!, index: events.findLastIndex(e => isRegionalSource(t.regional!, e.worldEvolution)) }))
      .filter(x => x.index >= 0) : [];
  const sourceIndexes = new Set(regionalSources.map(x => x.index));
  if (sourceIndexes.size) currentTransactionContext();
  const receipts=events.map((e,i)=>{
    const publicEvolution = LLM_WORLD_ENGINE_ENABLED && w.worldEvolution === true &&
      e.knowledgeSource==='world_evolution' && e.t==='sys' && e.actor===undefined && resolveAudience(e)==='scene' &&
      (e.worldEvolution?.ruleId==='world.threshold' || e.worldEvolution?.ruleId.startsWith('blackwind.'));
    if ((!options.evolutionEvidence && !sourceIndexes.has(i) && !publicEvolution) || e.worldEvolution === undefined) return null;
    if (w.worldEvolution !== true || e.knowledgeSource !== 'world_evolution' || resolveAudience(e) !== 'scene'
      || e.actor !== undefined || e.t !== 'sys' || e.loc !== REGIONS[e.worldEvolution?.region]?.loc) {
      throw new Error('LW-4 invalid authoritative evolution event');
    }
    return serializeEvolutionReceipt(w.tick,e.worldEvolution);
  });

  const idOfIndex: number[] = [];
  let last = 0;
  for (let i = 0; i < events.length; i++) {
    const e = events[i]!;
    const aud = resolveAudience(e);

    /*
     * 因必须**在本批里更早**（`causeIndex < i`）。指到自身或未来一律忽略 ——
     * 与其写一个不可能的因果，不如留空（"指不回去就不填"）。
     */
    const fromIndex =
      e.causeIndex !== undefined && e.causeIndex >= 0 && e.causeIndex < i
        ? idOfIndex[e.causeIndex] ?? null
        : null;
    const causeId = fromIndex ?? e.causeEventId ?? null;

    stmt.run(
      now, w.tick, e.t, e.text, aud,
      e.actor ?? null,
      e.loc ?? null,
      e.speaker ?? null,
      causeId,
      /* ★ T-177：2 = 只记行迹、不上日志（必与 memo 同在；单独出现也按行迹记，不丢） */
      e.journalOnly === true ? 2 : e.memo === true ? 1 : null,
      e.othersOnly === true ? 1 : null,      /* ★ T-173 */
      backgroundKindOf({ ...e, audience: aud }) ?? null,
      receipts[i] ?? null,
      e.pgxDisclosure===undefined?null:JSON.stringify(parsePgxDisclosureStamp(e.pgxDisclosure)??(()=>{throw Error('invalid_pgx_disclosure');})())
    );
    const row = db.prepare('SELECT last_insert_rowid() AS id').get() as { id?: number } | undefined;
    const id = Number(row?.id ?? 0);
    const delivery=deliveryRecord(e);
    if(delivery)db.prepare('INSERT INTO event_delivery(event_id,kind,locations,member_sect) VALUES(?,?,?,?)')
      .run(id,delivery.kind,JSON.stringify(delivery.locations),delivery.memberSect);
    idOfIndex.push(id);
    last = id;
  }
  for (const src of regionalSources) {
    db.prepare('INSERT INTO world_meta (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
      .run(src.policy.source.metaKey, JSON.stringify({eventId:idOfIndex[src.index],day:w.day}));
  }
  return { last, ids: idOfIndex };
}

/** 批量落盘一批事件，返回最后一条的 id（不需要 id 表的调用方用这个） */
export function appendEvents(w: WorldState, events: readonly GameEvent[]): number {
  return appendEventsWithIds(w, events).last;
}

/**
 * ★ T-251：清理聊天事件 —— 只动 `kind = 'chat'`（附近聊天在事件流里的那一份）：超过 `days` 天的删掉，
 * 每个地点只留最新 `perLoc` 行。其它事件（行迹 / 传闻 / 事迹来源 / 告示来源……）一概不碰。
 */
export function pruneChatEvents(nowMs: number, days: number, perLoc: number): number {
  const db = getDb();
  let n = Number(db.prepare("DELETE FROM world_events WHERE kind = 'chat' AND at < ?").run(nowMs - days * 86_400_000).changes);
  const locs = db.prepare("SELECT loc FROM world_events WHERE kind = 'chat' AND loc IS NOT NULL GROUP BY loc HAVING COUNT(*) > ?").all(perLoc) as Array<{ loc: string }>;
  for (const { loc } of locs) {
    n += Number(db.prepare(
      "DELETE FROM world_events WHERE kind = 'chat' AND loc = ? AND id <= (SELECT id FROM world_events WHERE kind = 'chat' AND loc = ? ORDER BY id DESC LIMIT 1 OFFSET ?)"
    ).run(loc, loc, perLoc).changes);
  }
  return n;
}

export function lastEventId(): number {
  const row = getDb().prepare('SELECT COALESCE(MAX(id), 0) AS id FROM world_events').get() as
    | { id?: number }
    | undefined;
  return Number(row?.id ?? 0);
}

/**
 * 把一次 AI 润色**写回同一条事件**（M5-A / T-040）。
 *
 * ## 这个函数守的那条硬约束
 *
 * D-044 决策三：**禁止为了润色新增第二条重复 Domain Event。**
 * 规则文本先落库（玩家立刻看到），AI 异步润色成功后**更新同一个 eventId 的展示**。
 * 所以本函数只做 `UPDATE`，**永远不会 `INSERT`** —— 事件行数在任何时候都不因润色而变化。
 *
 * ## 为什么规则原文不覆盖掉
 *
 * `text` 列保留规则原文（权威事实，可回查），润色写进 `polish_text`。
 * 读侧 `rowToEvent` 取 `COALESCE(polish_text, text)`。
 * 于是"AI 到底改了什么"永远是**可对照**的 —— 若直接覆盖 `text`，
 * 一旦 AI 写进了一条不存在的事实，事后就没有任何办法发现。
 *
 * ## 幂等与容错
 *
 * - 不存在的 `eventId` → **no-op**，返回 false，不抛异常（异步润色回来时事件可能已被清理）。
 * - 空 / 全空白文本 → no-op（宁可保留规则文本，也不要写一个空串进去）。
 * - 重复润色同一事件 → 以**最后一次**为准（后到的覆盖先到的），仍不新增行。
 *
 * 返回是否真的写入了。
 */
export function applyPresentation(eventId: number, polishedText: string): boolean {
  if (!Number.isInteger(eventId) || eventId <= 0) return false;
  const text = (polishedText ?? '').trim();
  if (!text) return false;
  const r = getDb()
    .prepare('UPDATE world_events SET polish_text = ? WHERE id = ?')
    .run(text, eventId);
  return Number(r.changes ?? 0) > 0;
}

/**
 * 增量拉取 —— 按 **audience** 三分类过滤，而不是靠「有没有 loc」隐式判断。
 *
 * 这是组 A 的核心修正：`since` 是 per-client 概念，但 id 是全局空间。
 * 所以游标必须**按地点分别持有**（前端 eventCursor 是 { [loc]: id }），
 * 否则一次移动之后，新地点里 id 小于游标的历史事件就永远取不回来了。
 *
 * ⚠️ 本查询与 `eventsOfPlayer` 都**排除「当事人自己的上下线播报」**（T-033）。
 * 理由：`join` / `leave` 是 scene，但它的读者是**同地点的其他人**（"别人进出"）——
 * 当事人自己收到的只是"你走了进来。"这种复述。
 * 它有两处会漏回来的路径，所以两处都要挡：
 *   · 增量拉取 —— 下线后再上线时游标可能落后于那条 leave；
 *   · 回放（`eventsOfPlayer`）—— 每次刷新页面都会把它的全部经历重放一遍。
 * 判据用 `kind IN ('join','leave') AND actor = 我`，**只挡自己的**：
 * 别人进出照旧看得见（那正是 scene 该有的样子）。
 *
 * ★ T-173：同一条规则扩到**旁观描写**（`others_only = 1`，见 `GameEvent.othersOnly`）——
 * 「某某静坐了片刻…」「某某周身鼓荡起一股气」是写给旁人看的，当事人已经有自己那句「你……」。
 * 用显式列而不是按 kind 推断：`learn` / `epic` / `unit_died` 里都有**该给当事人看**的句子。
 * `COALESCE(…, 0)`：存量行是 NULL，不包这一层的话 `NOT (NULL AND …)` 会把整行吞掉。
 */
interface EventQuery {
  since: number;
  limit?: number;
  /** 当前地点：用于 scene 事件 */
  loc?: string;
  /** 当前玩家：用于 self 事件 */
  actor?: string;
  /**
   * 区间上界（含）。省略 = 不设上界（沿用 `id > since` 的开放式增量）。
   *
   * 为什么要它（审计 P1-02 修复）：前端一次动作响应只带回**本次动作自己的事件**，
   * 若直接把游标推到全局 `lastEventId`，就会越过同地点里别人刚产生、尚未轮询到的事件。
   * 前端改用本参数做一次**定区间补拉** `[after, before]`：拿全了再推进游标。
   * 复用同一套 audience 过滤，不另起一套查询 —— 否则"可见性规则"迟早会分叉。
   */
  before?: number;
}

/**
 * ★ **玩家可见性的唯一规则**（SQL 片段）—— 权威事件的三档可见范围只在这里写成条件：
 *
 * | audience | 谁能读到 |
 * |---|---|
 * | `world` | 所有人（"天下皆知"） |
 * | `scene` | **同地点**的人；但排除「当事人自己的上下线播报」（T-033：那是给同地点别人看的） |
 * | `self`  | 只有 `actor` 本人 |
 *
 * ⚠️ **为什么必须是"一个片段常量"而不是各写各的**：
 * 同一批事件有**两条**读路径 —— `/api/events` 轮询（`readEvents`）与
 * `/api/action` 的动作响应（`visibleEventIdsAmong`）。两条路径对"这条我看不看得见"
 * 必须给出同一个答案；否则同一个玩家会因为"消息是轮询来的还是动作带回的"而看到两个世界。
 *
 * 这不是假想：2026-09-24 的浏览器巡检实测到过（S2-2）—— 一次移动会顺带跑世界演化，
 * 本批里夹着**别的地点的 scene 白描**（远方 NPC 的本职行为），而动作响应当时把整批原样
 * 交了出去 ⇒ 玩家人在河湾村，日志里却出现"王掌柜在酒肆打算盘"。
 */
/** Legacy signed mentor notices are local at read time; never rewrite provenance rows. */
const PLAYER_EVENT_AUDIENCE = `CASE
  WHEN id IN (SELECT event_id FROM event_delivery WHERE kind='internal') THEN 'self'
  WHEN id IN (SELECT event_id FROM event_delivery WHERE kind='world') THEN 'world'
  WHEN audience='world' AND id NOT IN (SELECT event_id FROM event_delivery)
    THEN CASE WHEN loc IS NOT NULL THEN 'scene' ELSE 'self' END
  WHEN audience='world' AND actor IS NULL AND kind='sys'
  AND id IN (SELECT event_id FROM ch3_mentor_life_sources WHERE world_id='shared'
    AND (source_key GLOB 'mentor_inspection:*' OR source_key GLOB 'task_notice:*'))
  THEN 'scene' ELSE audience END`;

const DELIVERY_LOCATION = `EXISTS (SELECT 1 FROM event_delivery d,json_each(d.locations) l
  WHERE d.event_id=world_events.id AND d.kind IN ('region','sect','nearby') AND l.value=?)`;
const DELIVERY_MEMBERSHIP = `NOT EXISTS (SELECT 1 FROM event_delivery d WHERE d.event_id=world_events.id
  AND (d.kind='internal' OR (d.member_sect IS NOT NULL AND d.member_sect<>COALESCE(?,''))))`;
function deliverySect(actor?:string):string|null {
 const p=actor?loadPlayerById(actor):null;return p&&isSectMember(p)?selectedSectId(p):null;
}

const VISIBILITY_WHERE = `( ${PLAYER_EVENT_AUDIENCE} = 'world'
          OR (${PLAYER_EVENT_AUDIENCE} = 'scene' AND (loc = ? OR ${DELIVERY_LOCATION})
              AND NOT ((kind IN ('join','leave') OR COALESCE(others_only, 0) = 1) AND actor = ?))
          /* ★ 本人当场做的事（打斗结算、现场动作）不因他随后走开而消失 —— 仍排除只给旁人的白描与他人进出。 */
          OR (${PLAYER_EVENT_AUDIENCE} = 'scene' AND actor = ? AND COALESCE(others_only, 0) = 0 AND kind NOT IN ('join','leave'))
          OR (audience = 'self'  AND actor = ?)
          OR (audience = 'self' AND actor = ? AND loc = ? AND id IN (SELECT value FROM json_each(?))) )
          AND (COALESCE(actor,'') <> 'npc-daily-town' OR id IN (SELECT value FROM json_each(?)))
          AND ${DELIVERY_MEMBERSHIP}`;

/** `VISIBILITY_WHERE` 的占位符实参（顺序与片段里的五个 `?` 一一对应） */
function visibilityParams(loc?: string, actor?: string): Array<string | null> {
  const ids=JSON.stringify(dailyWitnessIds(actor));
  return [loc ?? null, loc ?? null, actor ?? null, actor ?? null, actor ?? null, dailySectActor(actor), loc ?? null, ids, ids,deliverySect(actor)];
}

/**
 * ★ T-182：「你不在时」的原料 —— `atMs` 之后落库的**天下事**（玩家读取范围为 world），最近 `limit` 条、按发生先后。
 *
 * 只读 world 级：私事（self）与某处的现场（scene）一律不进来（LIVING-WORLD-SPEC 的「归来见闻不做上帝视角」）；
 * 进出（join / leave）与说话（say / chat：玩家原话）也不算「这段时间发生的事」。
 */
export function worldNewsSince(atMs: number, limit = 5): Array<{ id: number; text: string }> {
  const rows = getDb().prepare(
    `SELECT id, text FROM world_events
      WHERE ${PLAYER_EVENT_AUDIENCE} = 'world' AND at > ? AND kind NOT IN ('join', 'leave', 'say', 'chat') AND text <> ''
      ORDER BY id DESC LIMIT ?`
  ).all(atMs, Math.max(1, Math.min(20, Math.floor(limit)))) as Array<{ id: number; text: string }>;
  return rows.reverse().map((r) => ({ id: Number(r.id), text: String(r.text) }));
}

export function eventsSince(q: EventQuery): StoredEvent[] {
  return readEvents(q, eventPageLimit(q.limit));
}

/**
 * 一批 id 里，**哪些对这位读者可见** —— 与轮询路径共用同一条 `VISIBILITY_WHERE`。
 *
 * 用途（S2-2 修复）：`runAction` 的动作响应必须遵守和 `/api/events` **相同**的可见性契约。
 * 事件在响应里是内存对象（还带着 `npcId` / `semantic` 这类批内字段），所以这里只回答
 * "哪些 id 可见"，由调用方按 id 过滤——**不重新查一遍文本**，也就不可能读出两种答案。
 *
 * ⚠️ 只回答可见性，**不改事件、不改库**：它是一条纯读路径。
 */
export function visibleEventIdsAmong(
  ids: readonly number[],
  viewer: { loc?: string; actor?: string }
): Set<number> {
  const unique = [...new Set(ids)].filter((n) => Number.isSafeInteger(n) && n > 0);
  if (!unique.length) return new Set();
  const holes = unique.map(() => '?').join(',');
  const rows = getDb()
    .prepare(`SELECT id FROM world_events WHERE id IN (${holes}) AND ${VISIBILITY_WHERE}`)
    .all(...unique, ...visibilityParams(viewer.loc, viewer.actor)) as Array<{ id?: number }>;
  return new Set(rows.map((r) => Number(r.id ?? 0)));
}

/** 查询侧唯一的分页配置；前端通过 hasMore / nextAfter 续拉，不复制上限。 */
export function eventPageLimit(limit = 200): number {
  return Math.min(500, Math.max(1, Number.isFinite(limit) ? Math.trunc(limit) : 200));
}

export function eventsPageSince(q: EventQuery): {
  events: StoredEvent[]; hasMore: boolean; nextAfter: number; limit: number;
} {
  const limit = eventPageLimit(q.limit);
  const rows = readEvents(q, limit + 1);
  const events = rows.slice(0, limit);
  return { events, hasMore: rows.length > limit, nextAfter: events.at(-1)?.id ?? q.since, limit };
}

function readEvents(q: EventQuery, limit: number): StoredEvent[] {
  /* 上界只接受有限整数；非法 / 省略一律视为"不设上界"，绝不把坏值带进 SQL */
  const before = q.before !== undefined && Number.isFinite(q.before) && q.before > 0
    ? Math.trunc(q.before)
    : null;
  const beforeClause = before === null ? '' : ' AND id <= ?';
  /* 可见性条件来自 `VISIBILITY_WHERE`（唯一来源）—— 本函数只负责拼"哪一段 id 区间" */
  const sql =
    `SELECT *, ${PLAYER_EVENT_AUDIENCE} AS read_audience FROM world_events
      WHERE id > ?` + beforeClause + `
        AND ` + VISIBILITY_WHERE + `
      ORDER BY id ASC LIMIT ?`;
  const params: Array<number | string | null> = before === null
    ? [q.since, ...visibilityParams(q.loc, q.actor), limit]
    : [q.since, before, ...visibilityParams(q.loc, q.actor), limit];
  const rows = getDb().prepare(sql).all(...params) as Array<Record<string, unknown>>;
  return rows.map(rowToEvent);
}

/**
 * 玩家自己的完整经历（刷新页面后回放）。
 * 包含：自己触发的事件 + 天下皆知的世界事件。
 * 不含：别人在别处做的事、别人对我说的私密话。
 *
 * ⚠️ 也**不含自己的上下线播报**（T-033）—— 那两句是给同地点其他人看的
 * （`presence()` 的 scene 事件），回放进来只会变成每次刷新都多一句"你走了进来。"。
 * 判据与 `eventsSince` 一致：`kind IN ('join','leave') AND actor = 我`。
 */
export function eventsOfPlayer(actor: string, limit = 120): StoredEvent[] {
  const viewer=loadPlayerById(actor),location=viewer?.loc??null,sect=deliverySect(actor);
  const saved=getDb().prepare('SELECT value FROM world_meta WHERE key=?').get(SOCIAL_EXCHANGE_KEY)as {value:string}|undefined;
  const ledger=parseSocialLedger(saved?.value),witnesses=ledger?.witnesses;
  const ids=[...new Set([...(witnesses&&Object.hasOwn(witnesses,actor)?witnesses[actor]!:[]),...dailyWitnessIds(actor)])];
  if(ids.length){
    // IDs are validated positive integers; only placeholder count is constructed, never SQL values.
    const rows=getDb().prepare(`SELECT *, ${PLAYER_EVENT_AUDIENCE} AS read_audience FROM world_events
      WHERE ((actor = ? AND kind NOT IN ('join','leave') AND COALESCE(others_only,0)=0) OR ${PLAYER_EVENT_AUDIENCE}='world'
        OR ((actor IS NULL OR actor='npc-daily-town') AND ${PLAYER_EVENT_AUDIENCE}='scene' AND id IN (${ids.map(()=>'?').join(',')}))
        OR (audience='self' AND actor=? AND id IN (SELECT value FROM json_each(?))) OR ${DELIVERY_LOCATION}) AND ${DELIVERY_MEMBERSHIP}
      ORDER BY id DESC LIMIT ?`).all(actor,...ids,dailySectActor(actor),JSON.stringify(dailyWitnessIds(actor)),location,sect,limit)as Array<Record<string,unknown>>;
    return rows.map(rowToEvent).reverse();
  }
  const rows = getDb()
    .prepare(
      `SELECT *, ${PLAYER_EVENT_AUDIENCE} AS read_audience FROM world_events
        WHERE ((actor = ? AND kind NOT IN ('join','leave') AND COALESCE(others_only, 0) = 0) OR ${PLAYER_EVENT_AUDIENCE} = 'world' OR ${DELIVERY_LOCATION}) AND ${DELIVERY_MEMBERSHIP}
        ORDER BY id DESC LIMIT ?`
    )
    .all(actor,location,sect,limit) as Array<Record<string, unknown>>;
  return rows.map(rowToEvent).reverse();
}

/** 世界时间摘要，用于前端 HUD。实现只在 domain/store.timeLabel 一份，这里复用。 */
export const worldClock = timeLabel;

/** Stored witness IDs are the only authority for new daily scene replay, including incremental reads. */
function dailySectActor(actor?:string):string|null {
  const p=actor?loadPlayerById(actor):null;
  return p&&isSectMember(p)?'npc-daily-sect:'+selectedSectId(p):null;
}
function dailyWitnessIds(actor?:string):number[]{
  if(!actor)return [];
  const raw=getDb().prepare('SELECT value FROM world_meta WHERE key=?').get(DAILY_LIFE_KEY) as {value:string}|undefined;
  const ledger=dailyLedger(parseDailyLedger(raw?.value));
  return ledger?.witnesses.find(w=>w.playerId===actor)?.eventIds??[];
}

/**
 * 「我的行迹」（P3 / 真人试玩第二轮）—— 只取与本人直接相关、值得长期回看的事件。
 *
 * 这是**复用现有事件系统**的查询侧：写入侧是各动作在既有事件上打 `memo: true`
 * （见 `GameEvent.memo`），这里按 `memo IN (1, 2) AND actor = ?` 过滤（2 = ★ T-177 只记行迹），倒序取最近一段。
 *
 * 与 `eventsOfPlayer`（完整回放，上限 120 条滚动）的区别：
 * 那个是"我经历过的一切"（含日常叙述），这个是"值得回看的少数几件"。
 * 未来 NPC / AI 的长期记忆读「重要记忆 + 最近少量对话」时，读的就是这一档。
 */
export function memosOfPlayer(actor: string, limit = 60): StoredEvent[] {
  const rows = getDb()
    .prepare(
      `SELECT * FROM world_events
        WHERE memo IN (1, 2) AND actor = ?
        ORDER BY id DESC LIMIT ?`
    )
    .all(actor, Math.min(200, Math.max(1, limit))) as Array<Record<string, unknown>>;
  return rows.map(rowToEvent).reverse();
}

/** One-time legacy seed, raw text only; no event mutation. Bounded MAX queries per configured category. */
export function backgroundAccountFromEvents(tick: number): BackgroundAccount {
  const account: BackgroundAccount = { version: 1, last: {} };
  for (const c of BACKGROUND_EVENTS) {
    const rows = getDb().prepare(`SELECT loc, MAX(tick) AS last_tick FROM world_events WHERE kind='sys' AND audience='world' AND actor IS NULL AND speaker IS NULL AND loc IS NOT NULL AND (background_kind = ? OR (background_kind IS NULL AND text = ? AND loc = ?)) GROUP BY loc`).all(c.kind,c.text,c.loc) as Array<{loc:string;last_tick:number}>;
    for(const r of rows){if(!Number.isSafeInteger(r.last_tick)||r.last_tick<0||r.last_tick>tick)throw Error('background_history_tick_invalid');account.last[backgroundKey(c.kind,r.loc)]=r.last_tick;}
  }
  return account;
}

/** WORLD-01-D: bounded recovery from actual public threshold receipts, never event prose. */
export function recentUnsafeRouteSource(): number | undefined {
  const rows = getDb().prepare('SELECT id FROM world_events ORDER BY id DESC LIMIT 512').all() as {id:number}[];
  for (const row of rows) {
    const r = evolutionReceiptByEventId(row.id), a = r?.trace.transition;
    if (r?.trace.ruleId === 'world.threshold' && a?.key === 'route_safety') return a.toBand === 'unsafe' ? row.id : undefined;
  }
  return undefined;
}

/** 地区型事件最近一次已落库的开局源（两个开关都开着时捕获；超过 maxAgeDays 个世界日即失效） */
export function recentRegionalSource(w: WorldState, policy: RegionalIncidentPolicy): number | undefined {
  const row = getDb().prepare('SELECT value FROM world_meta WHERE key = ?').get(policy.source.metaKey) as {value:string}|undefined;
  if (!row) return;
  let source: {eventId:number;day:number};
  try { source = JSON.parse(row.value); } catch { return; }
  if (!source || !Number.isSafeInteger(source.eventId) || source.eventId <= 0 || !Number.isSafeInteger(source.day)
    || source.day < 0 || source.day > w.day || w.day - source.day > policy.source.maxAgeDays) return;
  const receipt = evolutionReceiptByEventId(source.eventId);
  if (!receipt || receipt.eventTick > w.tick || !isRegionalSource(policy, receipt.trace)) return;
  return source.eventId;
}
/** 商路封锁的开局源（薄包装） */
export const recentRouteBlockadeSource = (w: WorldState): number | undefined => recentRegionalSource(w, ROUTE_BLOCKADE.regional!);
