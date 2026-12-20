import {worldEpoch,worldScope,setWorldScope,scopedPath} from '../private-world-session.ts';
/**
 * 统一请求封装 —— 前端唯一允许发请求的地方。
 *
 * 铁律：
 *  - 前端不实现任何游戏规则，只发 Action 与取快照。
 *  - 身份用 X-Token 头（游客令牌）。**不持有任何 AI Key。**
 */
import type {
  GuestResult, AccountResult, ActionOutcome, Snapshot, ChatMessage, RumorsResult, ActionBody, EventPage,
  EventsResult
} from './types.ts';

const TOKEN_KEY = 'daowu.token';
/* 与项目现有网络等待量级一致；覆盖 fetch 和响应体读取，不依赖浏览器 TCP 超时。 */
export const REQUEST_TIMEOUT_MS = 8000;

export function getToken(): string {
  try { return localStorage.getItem(TOKEN_KEY) ?? ''; } catch { return ''; }
}
export function setToken(t: string): void {
  try { localStorage.setItem(TOKEN_KEY, t); } catch { /* 隐私模式忽略 */ }
}
export function clearToken(): void {
  setWorldScope(null);
  try { localStorage.removeItem(TOKEN_KEY); } catch { /* 忽略 */ }
}

export interface ApiResult<T> {
  ok: boolean;
  /**
   * 成功时是完整响应体。
   * **失败时也尽量带上** —— 服务端拒绝（400）时会一起返回 `events` 与 `snapshot`，
   * 那些是玩家该看到的东西（例如"灵石不够"），不能因为 HTTP 码不是 2xx 就丢掉。
   * 此前这里只取 `error` 字段就 return 了，注释还写着"会展示 events"——注释在说谎。
   */
  data?: T;
  error?: string;
  status: number;
}

async function request<T>(method: string, path: string, body?: unknown): Promise<ApiResult<T>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const token = getToken();
  if (token) headers['X-Token'] = token;

  const epoch=worldEpoch();const route=scopedPath(path,body);
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error('request_timeout'));
      controller.abort();
    }, REQUEST_TIMEOUT_MS);
  });
  try {
    return await Promise.race([deadline, (async (): Promise<ApiResult<T>> => {
    const res = await fetch('/api' + route, {
      method,
      headers,
      signal: controller.signal,
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const text = await res.text();
    if(worldEpoch()!==epoch||getToken()!==token)return {ok:false,status:0,error:'stale_world_response'};
    let json: unknown = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* 非 JSON */ }

    if (!res.ok) {
      const err = (json as { error?: string } | null)?.error;
      const out: ApiResult<T> = {
        ok: false,
        error: err ?? ('HTTP ' + res.status),
        status: res.status
      };
      /* 关键：把响应体带出去，让调用方能展示服务端附带的 events */
      if (json !== null && typeof json === 'object') out.data = json as T;
      return out;
    }
    return { ok: true, data: json as T, status: res.status };
    })()]);
  } catch (e) {
    return { ok: false, error: (e as Error).message, status: 0 };
  } finally { if (timer !== undefined) clearTimeout(timer); }
}

export const api = {
  get: <T>(p: string) => request<T>('GET', p),
  post: <T>(p: string, b?: unknown) => request<T>('POST', p, b),

  /* ---------------- 具体接口 ---------------- */

  health: () => request<Record<string, unknown>>('GET', '/health'),
  guest: () => request<GuestResult>('POST', '/auth/guest', {}),
  me: () => request<{ ok: boolean; player: unknown }>('GET', '/me'),
  roll: () => request<GuestResult>('POST', '/character/roll', {}),
  /* ★ T-159：邮箱账号 —— 注册 / 登录 / 绑定（失败时服务端在响应体里带 hint，由 store 翻成提示） */
  register: (email: string, password: string) =>
    request<AccountResult>('POST', '/auth/register', { email, password }),
  login: (email: string, password: string) =>
    request<AccountResult>('POST', '/auth/login', { email, password }),
  bindEmail: (email: string, password: string) =>
    request<AccountResult>('POST', '/auth/bind-email', { email, password }),
  /* ★ T-167：掷命页自己取名（服务端校验 + 查重；失败在响应体里带 hint） */
  rename: (name: string) => request<AccountResult>('POST', '/character/name', { name }),
  world: () => request<{ ok: boolean; snapshot: Snapshot }>('GET', '/world'),
  action: (b: ActionBody) => request<ActionOutcome>('POST', '/action', b),
  /**
   * 事件流增量。
   *
   * ★ T-057：多带一个**展示游标** `psince`（缺省 0）。服务端会同时回
   * `presentation`（展示增量）与 `presentationCursor`（该地点最新 pid）——
   * 两条流的游标互相独立，权威游标**绝不**由展示 pid 推进。
   * `scope=self`/`memo` 时不回展示（展示不承诺刷新回放）。
   */
  events: (since: number, scope: 'here' | 'self' | 'memo' = 'here', psince = 0) =>
    request<EventsResult>('GET', `/events?since=${since}&scope=${scope}&psince=${psince}`),
  /**
   * 定区间增量补拉：`after`（不含）到 `before`（含）。
   *
   * 用途（审计 P1-02）：一次动作的响应只带本次动作自己的事件，中间可能夹着
   * 别人产生、客户端尚未轮询到的事件。**已经拿到手**的 id 与旧游标之间若有空隙，
   * 就用这个接口把 [旧游标, 全局lastEventId] 补齐，而不是把游标直接跳过去。
   */
  eventsRange: (after: number, before: number) =>
    request<EventPage>('GET', `/events?since=${after}&before=${before}`),
  chatList: (since: number) =>
    request<{ ok: boolean; messages: ChatMessage[]; loc: string }>('GET', `/chat?since=${since}`),
  /**
   * 刚进入一个地点时拉最近一小段（时间窗 + 条数双限）。
   * `cursor` = 该地点当前最新聊天 id（不受时间窗限制）—— 前端必须无条件
   * 用它对齐增量游标（P1/F：否则"最近没人说话"时游标留在 0，变成全量扫描）。
   */
  chatRecent: () =>
    request<{ ok: boolean; messages: ChatMessage[]; cursor: number; loc: string }>('GET', '/chat/recent'),

  /**
   * 发下线。
   * 用 `keepalive` 而不是普通 fetch —— 这个调用发生在页面卸载时，
   * 普通请求会被浏览器直接掐掉（审计指出前端从不发下线，这是成因之一）。
   */
  presenceOffline: (): void => {
    const token = getToken();
    if (!token || worldScope()) return;
    try {
      void fetch('/api/presence', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Token': token },
        body: JSON.stringify({ online: false }),
        keepalive: true
      });
    } catch { /* 卸载阶段失败无所谓，服务端还有心跳超时兜底 */ }
  },
  /** 附近聊天。target 可选（P2「对谁说」）：对 NPC 交谈请走 action('talk') */
  say: (text: string, target?: { id: string; type: 'player' | 'npc' }) =>
    request<ActionOutcome>('POST', '/chat', {
      text,
      ...(target ? { targetId: target.id, targetType: target.type } : {})
    }),
  rumors: () => request<RumorsResult>('GET', '/rumors')
};
