/**
 * ★ C2-11d / D-310：破境资料 / 经历的 AI 改写 Runner（玩家自己的资料，不是 NPC 能力）。
 *
 * 与 `fortune-tale-runner` 同一条模式：**不 await** · **排在事务之外**（COMMIT 之后由 runtime 派发）·
 * **异常不外溢** · AI 文本只进展示缓存（`realm_ai_text`），由快照只读叠加。
 *
 * ```
 * 规则先定事实 + 固定原文已落库（玩家存档）           → 按钮立即可用，0 等待
 * 同批事件带 realmRecord.noteId（新资料）           → realm_note 改写，每实例至多一次
 * 同批事件带 realmRecord.experienceId 且经历已完成   → realm_experience 改写，每实例至多一次
 * 先 claim（「机会用掉了」落库）再发；重启 / 刷新只读缓存，不重新生成
 * AI 关闭 / 超额 / 失败 / 超时 / 审核不过            → 缓存记 failed / rejected，快照照旧显示固定原文
 * ```
 * 预算：AIGateway `event_polish` 个人子模板 `realm_note`（4 / 现实日）· `realm_experience`（2 / 现实日），
 * 计入既有 event_polish 与个人 144 次总预算；成功失败都由 Gateway 记 Usage。不新开 kind、不新开预算。
 *
 * 它**不做**：写玩家存档 · 进 Knowledge · 改 factId / 数值 / 来源 / 入口 · 写世界 · 推送展示事件。
 */
import type { GameEvent, Player } from '../domain/types.ts';
import { aiBudget, requestAi, type AiRequest, type AiResult } from './ai-gateway.ts';
import {
  auditRealmAiText, experienceAnchorOf, experienceTargetOf, noteAnchorOf, noteTargetOf, realmAiPrompt,
  REALM_AI_MAX_CHARS, type RealmAiTarget
} from './realm-ai-context.ts';
import { domainLog } from './domain-log.ts';
import {
  claimRealmAiText, listRealmAiText, settleRealmAiText,
  type RealmAiStatus, type RealmAiSubtemplate, type RealmAiTextRow
} from '../db/repositories/realm-ai-text-repo.ts';

/** 缺省超时（毫秒）：改写一小段，比单句润色宽一点；等不到就保留固定版本（玩家本来就已经看到它） */
export const REALM_AI_DEFAULT_TIMEOUT_MS = 8000;

export type RealmAiTransport = (req: AiRequest) => Promise<AiResult>;

/** 展示缓存的读写（生产 = `realm-ai-text-repo`；测试可注入） */
export interface RealmAiStore {
  claim(playerId: string, instanceId: string, subtemplate: RealmAiSubtemplate, anchor: string, now: number): boolean;
  settle(playerId: string, instanceId: string, anchor: string, status: Exclude<RealmAiStatus, 'pending'>, text: string | null, now: number): boolean;
  list(playerId: string): RealmAiTextRow[];
}
export const REALM_AI_REPO_STORE: RealmAiStore = {
  claim: claimRealmAiText, settle: settleRealmAiText, list: listRealmAiText
};

export interface RealmAiRunnerOptions {
  /** 总开关（生产 = AI 可用）。关 ⇒ dispatch 什么都不做（不 claim、不记账） */
  enabled: boolean;
  reason?: string;
  transport?: RealmAiTransport;
  store?: RealmAiStore;
  timeoutMs?: number;
  /** 服务端毫秒钟（只写诊断时间戳） */
  now?: () => number;
}

export interface RealmAiRunnerStatus {
  enabled: boolean;
  reason: string;
  inFlight: number;
  dispatched: number;
  /** 同实例已用过机会（重启 / 重读 / 同批重复）⇒ 不再调用 */
  duplicate: number;
  accepted: number;
  rejected: number;
  failed: number;
  /** settle 没写进去（迟到回调 / 新实例已经接管） */
  stale: number;
}

export interface RealmAiRunner {
  /** COMMIT 之后调用。返回本次真正发出的请求数 */
  dispatch(p: Player, events: readonly GameEvent[]): number;
  status(): RealmAiRunnerStatus;
  stop(): void;
}

/** 从本批事件里收集该派发的目标（只认这名玩家自己的规则事件；同批去重） */
export function realmAiTargetsOf(p: Player, events: readonly GameEvent[]): RealmAiTarget[] {
  const records = p.flags.chapter2?.records;
  if (!records) return [];
  const out = new Map<string, RealmAiTarget>();
  for (const e of events) {
    const tag = e.realmRecord;
    if (!tag || e.actor !== p.id) continue;
    if (tag.noteId) {
      const note = records.notes.find(n => n.noteId === tag.noteId);
      if (note && !out.has(note.noteId)) out.set(note.noteId, noteTargetOf(p, note));
    }
    if (tag.experienceId) {
      const x = records.experiences.find(r => r.instanceId === tag.experienceId);
      const t = x ? experienceTargetOf(p, x) : null;
      if (t && !out.has(t.instanceId)) out.set(t.instanceId, t);
    }
  }
  return [...out.values()];
}

export function createRealmAiRunner(opts: RealmAiRunnerOptions): RealmAiRunner {
  const enabled = opts.enabled === true;
  const reason = opts.reason ?? (enabled ? 'enabled' : 'disabled');
  const transport = opts.transport ?? ((req: AiRequest) => requestAi(req));
  const store = opts.store ?? REALM_AI_REPO_STORE;
  const now = opts.now ?? Date.now;
  const timeoutMs = Math.max(200, Math.trunc(opts.timeoutMs ?? REALM_AI_DEFAULT_TIMEOUT_MS));
  const stats: RealmAiRunnerStatus = {
    enabled, reason, inFlight: 0, dispatched: 0, duplicate: 0, accepted: 0, rejected: 0, failed: 0, stale: 0
  };
  let stopped = !enabled;

  function settle(playerId: string, t: RealmAiTarget, status: Exclude<RealmAiStatus, 'pending'>, text: string | null, why: string): void {
    let wrote = false;
    try { wrote = store.settle(playerId, t.instanceId, t.anchor, status, text, now()); } catch { wrote = false; }
    if (!wrote) stats.stale++;
    else if (status === 'ok') stats.accepted++;
    else if (status === 'rejected') stats.rejected++;
    else stats.failed++;
    domainLog('REALM_AI_RESULT', { actor: playerId, instance: t.instanceId, sub: t.subtemplate, status, why, wrote });
  }

  async function runOne(playerId: string, t: RealmAiTarget, req: AiRequest): Promise<void> {
    let result: AiResult;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      /* Gateway 自带硬超时；这里再兜一层，保证传输层挂住时这一行也会定稿（不留永久 pending） */
      const guard = new Promise<AiResult>((resolve) => {
        timer = setTimeout(() => resolve({ ok: false, provider: 'none', model: '', latencyMs: timeoutMs, error: 'timeout' }), timeoutMs + 1000);
        (timer as { unref?: () => void }).unref?.();
      });
      result = await Promise.race([transport(req), guard]);
    } catch (e) {
      settle(playerId, t, 'failed', null, e instanceof Error ? e.message : 'transport_threw');
      return;
    } finally {
      if (timer) clearTimeout(timer);
    }
    if (!result.ok) { settle(playerId, t, 'failed', null, result.error ?? 'provider_failed'); return; }
    const audit = auditRealmAiText(result.text, t);
    if (!audit.ok) { settle(playerId, t, 'rejected', null, audit.reason); return; }
    settle(playerId, t, 'ok', audit.text, 'accepted');
  }

  return {
    dispatch(p: Player, events: readonly GameEvent[]): number {
      if (stopped) return 0;
      let sent = 0;
      let targets: RealmAiTarget[];
      try { targets = realmAiTargetsOf(p, events); } catch { return 0; }
      for (const t of targets) {
        try {
          /* ★ 先记「机会用掉了」再发 —— 无论成败、无论之后重启几次，同实例同版本都只会有这一次 */
          if (!store.claim(p.id, t.instanceId, t.subtemplate, t.anchor, now())) { stats.duplicate++; continue; }
          const req: AiRequest = {
            kind: 'event_polish',
            view: { kind: 'event_polish', ruleText: realmAiPrompt(t), audience: 'self' },
            budget: aiBudget('light', timeoutMs, 'off'),
            accounting: { scope: 'personal', playerId: p.id, subtemplate: t.subtemplate, instanceId: t.ledgerInstanceId }
          };
          stats.dispatched++; stats.inFlight++; sent++;
          domainLog('REALM_AI_DISPATCH', { actor: p.id, instance: t.instanceId, sub: t.subtemplate });
          void runOne(p.id, t, req).catch(() => undefined).finally(() => { stats.inFlight--; });
        } catch (e) {
          domainLog('REALM_AI_RESULT', { actor: p.id, instance: t.instanceId, ok: false, why: e instanceof Error ? e.message : 'dispatch_threw' });
        }
      }
      return sent;
    },
    status(): RealmAiRunnerStatus {
      return { ...stats };
    },
    stop(): void {
      stopped = true;
    }
  };
}

interface NoteLike { noteId: string; text: string }
interface ExperienceLike { instanceId: string; text: string }
type RealmViewLike = { notes?: NoteLike[]; experiences?: ExperienceLike[] } | null | undefined;

/**
 * 快照的**只读叠加**：`notes[i].text` / `experiences[i].text` 若缓存里有**同实例、同 anchor、已通过审核**的文本就替换，
 * 否则原样（固定版本）。返回浅拷贝，不改入参，不碰玩家存档。任何异常 ⇒ 原样返回。
 */
export function overlayRealmAiText<T extends RealmViewLike>(view: T, p: Player, store: RealmAiStore = REALM_AI_REPO_STORE): T {
  try {
    const records = p.flags.chapter2?.records;
    if (!view || !records || (!records.notes.length && !records.experiences.some(x => x.completed && !x.legacy))) return view;
    const rows = store.list(p.id).filter(r => r.status === 'ok' && r.text && [...r.text].length <= REALM_AI_MAX_CHARS);
    if (!rows.length) return view;
    const byId = new Map(rows.map(r => [r.instanceId, r]));
    const textFor = (instanceId: string, anchor: string | null): string | undefined => {
      const r = byId.get(instanceId);
      return r && anchor !== null && r.anchor === anchor ? r.text : undefined;
    };
    const out = { ...view } as NonNullable<T> & { notes?: NoteLike[]; experiences?: ExperienceLike[] };
    if (Array.isArray(view.notes)) {
      out.notes = view.notes.map(n => {
        const rec = records.notes.find(r => r.noteId === n.noteId);
        const text = rec ? textFor(n.noteId, noteAnchorOf(rec)) : undefined;
        return text ? { ...n, text } : n;
      });
    }
    if (Array.isArray(view.experiences)) {
      out.experiences = view.experiences.map(x => {
        const rec = records.experiences.find(r => r.instanceId === x.instanceId);
        const text = rec && rec.completed && !rec.legacy ? textFor(x.instanceId, experienceAnchorOf(rec)) : undefined;
        return text ? { ...x, text } : x;
      });
    }
    return out as T;
  } catch {
    return view;
  }
}
