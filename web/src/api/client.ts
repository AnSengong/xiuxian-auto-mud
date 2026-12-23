/** 单页前端 API 封装（同源 /api；身份只放 X-Token，不持有任何 AI Key）。 */
const TOKEN_KEY = 'xiuxian-auto-mud.token';

export function getToken(): string {
  try { return localStorage.getItem(TOKEN_KEY) ?? ''; } catch { return ''; }
}
export function setToken(token: string): void {
  try { localStorage.setItem(TOKEN_KEY, token); } catch { /* ignore */ }
}
export function clearToken(): void {
  try { localStorage.removeItem(TOKEN_KEY); } catch { /* ignore */ }
}

export interface ApiResult<T> {
  ok: boolean;
  status: number;
  data?: T;
  error?: string;
}

async function request<T>(method: string, path: string, body?: unknown, useToken = true): Promise<ApiResult<T>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const token = getToken();
  if (useToken && token) headers['X-Token'] = token;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch('/api' + path, {
      method,
      headers,
      signal: controller.signal,
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
    let json: unknown = null;
    const text = await res.text();
    try { json = text ? JSON.parse(text) : null; } catch { /* non-json */ }
    if (!res.ok) {
      const err = (json && typeof json === 'object' ? (json as { error?: unknown }).error : undefined);
      return { ok: false, status: res.status, error: typeof err === 'string' ? err : 'HTTP ' + res.status, ...(json ? { data: json as T } : {}) };
    }
    return { ok: true, status: res.status, data: json as T };
  } catch (e) {
    return { ok: false, status: 0, error: e instanceof Error ? e.message : 'request_failed' };
  } finally {
    clearTimeout(timer);
  }
}

export const api = {
  guest: () => request<Record<string, unknown>>('POST', '/auth/guest', {}, false),
  world: () => request<Record<string, unknown>>('GET', '/world'),
  action: (action: Record<string, unknown>) => request<Record<string, unknown>>('POST', '/action', action),
  eventsSelf: () => request<Record<string, unknown>>('GET', '/events?scope=self'),
  hostStatus: () => request<Record<string, unknown>>('GET', '/host/status'),
  hostStart: (patch: Record<string, unknown> = {}) => request<Record<string, unknown>>('POST', '/host/start', patch),
  hostPause: () => request<Record<string, unknown>>('POST', '/host/pause', {}),
  hostStep: () => request<Record<string, unknown>>('POST', '/host/step', {}),
  hostConfig: (patch: Record<string, unknown>) => request<Record<string, unknown>>('PATCH', '/host/config', patch),
  freeRoll: () => request<Record<string, unknown>>('POST', '/free-encounter/roll', {}),
  freeResolve: (choiceId: string, event_id?: string) => request<Record<string, unknown>>('POST', '/free-encounter/resolve', { choiceId, event_id }),
  openLetter: (id:string) => request<Record<string, unknown>>('POST', '/host/letter/open', { id }),
  chronicle: (params: { kind?: string; person?: string; fromDay?: string; toDay?: string; limit?: number } = {}) => {
    const qs = new URLSearchParams();
    if (params.kind) qs.set('kind', params.kind);
    if (params.person) qs.set('person', params.person);
    if (params.fromDay) qs.set('fromDay', params.fromDay);
    if (params.toDay) qs.set('toDay', params.toDay);
    if (params.limit) qs.set('limit', String(params.limit));
    const q = qs.toString();
    return request<Record<string, unknown>>('GET', '/host/chronicle' + (q ? '?' + q : ''));
  },
  chronicleFact: (entryId: string) => request<Record<string, unknown>>('GET', `/host/chronicle/${encodeURIComponent(entryId)}/fact`),
  returnSummary: () => request<Record<string, unknown>>('GET', '/host/return-summary'),
  returnSummaryAck: () => request<Record<string, unknown>>('POST', '/host/return-summary/ack', {}),
  bonds: () => request<Record<string, unknown>>('GET', '/host/bonds'),
  freeDiscard: (event_id?: string) => request<Record<string, unknown>>('POST', '/host/free-encounter/discard', { event_id }),
  pendingClaim: (id: number) => request<Record<string, unknown>>('POST', '/pending-rewards/claim', { id }),
  pendingDiscard: (id: number) => request<Record<string, unknown>>('POST', '/pending-rewards/discard', { id }),
  scarceList: () => request<Record<string, unknown>>('GET', '/scarce-resources'),
  scarceBid: (resource_id: string) => request<Record<string, unknown>>('POST', '/scarce-resources/bid', { resource_id }),
  aiStatus: () => request<Record<string, unknown>>('GET', '/ai/status'),
  aiConfig: (patch: Record<string, unknown>) => request<Record<string, unknown>>('POST', '/ai/config', patch)
};
