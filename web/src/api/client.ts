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

async function request<T>(method: string, path: string, body?: unknown, useToken = true, timeoutMs = 12000): Promise<ApiResult<T>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const token = getToken();
  if (useToken && token) headers['X-Token'] = token;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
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
  me: () => request<Record<string, unknown>>('GET', '/me'),
  register: (email: string, password: string, bindCurrent = true) =>
    request<Record<string, unknown>>('POST', '/auth/register', { email, password }, bindCurrent),
  login: (email: string, password: string) =>
    request<Record<string, unknown>>('POST', '/auth/login', { email, password }, false),
  bindEmail: (email: string, password: string) =>
    request<Record<string, unknown>>('POST', '/auth/bind-email', { email, password }),
  rename: (name: string) => request<Record<string, unknown>>('POST', '/character/name', { name }),
  world: () => request<Record<string, unknown>>('GET', '/world'),
  action: (action: Record<string, unknown>) => request<Record<string, unknown>>('POST', '/action', action),
  eventsSelf: () => request<Record<string, unknown>>('GET', '/events?scope=self'),
  eventsSince: (since: number) =>
    request<Record<string, unknown>>('GET', `/events?since=${Math.max(0, Math.trunc(since))}&limit=40`),
  worldChatList: (channel = 'world', since = 0) =>
    request<Record<string, unknown>>('GET', `/world-chat?channel=${encodeURIComponent(channel)}&since=${since}`),
  worldChatSend: (channel: string, text: string) =>
    request<Record<string, unknown>>('POST', '/world-chat', { channel, text }),
  hostStatus: () => request<Record<string, unknown>>('GET', '/host/status'),
  hostStart: (patch: Record<string, unknown> = {}) => request<Record<string, unknown>>('POST', '/host/start', patch),
  hostPause: () => request<Record<string, unknown>>('POST', '/host/pause', {}),
  hostStep: () => request<Record<string, unknown>>('POST', '/host/step', {}, true, 25000),
  hostConfig: (patch: Record<string, unknown>) => request<Record<string, unknown>>('PATCH', '/host/config', patch),
  freeRoll: () => request<Record<string, unknown>>('POST', '/free-encounter/roll', {}, true, 25000),
  freeResolve: (choiceId: string, event_id?: string) => request<Record<string, unknown>>('POST', '/free-encounter/resolve', { choiceId, event_id }, true, 25000),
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
  traits: () => request<Record<string, unknown>>('GET', '/host/traits'),
  traitForge: (traitId?: string) => request<Record<string, unknown>>('POST', '/host/traits/forge', traitId ? { traitId } : {}, true, 20000),
  traitDismiss: (traitId: string) => request<Record<string, unknown>>('POST', '/host/traits/dismiss', { traitId }),
  townGazette: () => request<Record<string, unknown>>('GET', '/host/town-gazette'),
  townGazetteRefresh: () => request<Record<string, unknown>>('POST', '/host/town-gazette/refresh', {}, true, 20000),
  sectAffair: () => request<Record<string, unknown>>('GET', '/host/sect-affair'),
  sectAffairRefresh: () => request<Record<string, unknown>>('POST', '/host/sect-affair/refresh', {}, true, 20000),
  dynamicSects: () => request<Record<string, unknown>>('GET', '/host/dynamic-sects'),
  dynamicSectForge: (sectId: string) => request<Record<string, unknown>>('POST', '/host/dynamic-sects/forge', { sectId }, true, 20000),
  dynamicSectVisit: (sectId: string, action: 'visit' | 'exchange' | 'challenge' = 'visit') =>
    request<Record<string, unknown>>('POST', '/host/dynamic-sects/visit', { sectId, action }),
  hiddenClans: () => request<Record<string, unknown>>('GET', '/host/hidden-clans'),
  hiddenClanProbe: () => request<Record<string, unknown>>('POST', '/host/hidden-clans/probe', {}),
  hiddenClanForge: (clanId: string) => request<Record<string, unknown>>('POST', '/host/hidden-clans/forge', { clanId }, true, 20000),
  hiddenClanInteract: (clanId: string, action: 'pay_respect' | 'secret_errand' | 'consult_lore' = 'pay_respect') =>
    request<Record<string, unknown>>('POST', '/host/hidden-clans/interact', { clanId, action }),
  hiddenClanRefer: (clanId: string, targetPlayerId: string) =>
    request<Record<string, unknown>>('POST', '/host/hidden-clans/refer', { clanId, targetPlayerId }),
  campaigns: () => request<Record<string, unknown>>('GET', '/host/campaigns'),
  campaignContribute: (payload: { campaignId: string; contribKind: string; side: 'sect' | 'clan' | 'neutral'; idempotencyKey?: string }) =>
    request<Record<string, unknown>>('POST', '/host/campaigns/contribute', payload),
  campaignClaim: (campaignId: string) =>
    request<Record<string, unknown>>('POST', '/host/campaigns/claim', { campaignId }),
  npcActions: (npcId: string) =>
    request<Record<string, unknown>>('GET', `/host/npc/${encodeURIComponent(npcId)}/actions`),
  npcGift: (npcId: string, itemName: string) =>
    request<Record<string, unknown>>('POST', `/host/npc/${encodeURIComponent(npcId)}/gift`, { itemName }),
  npcSpar: (npcId: string) =>
    request<Record<string, unknown>>('POST', `/host/npc/${encodeURIComponent(npcId)}/spar`, {}),
  npcAiEvent: (npcId: string) =>
    request<Record<string, unknown>>('POST', `/host/npc/${encodeURIComponent(npcId)}/event`, {}, true, 25000),
  npcFrontierQuest: (npcId: string) =>
    request<Record<string, unknown>>('POST', `/host/npc/${encodeURIComponent(npcId)}/frontier-quest`, {}, true, 25000),
  livingNpcWorld: () => request<Record<string, unknown>>('GET', '/host/living-npc/world'),
  livingNpcMediate: (conflictId: string, stance: 'mediate' | 'side_a' | 'side_b') =>
    request<Record<string, unknown>>('POST', '/host/living-npc/mediate', { conflictId, stance }),
  livingNpcBountyFulfill: (bountyId: string) =>
    request<Record<string, unknown>>('POST', '/host/living-npc/bounty/fulfill', { bountyId }),
  livingNpcCraft: (npcId: string, recipeId: string) =>
    request<Record<string, unknown>>('POST', '/host/living-npc/craft', { npcId, recipeId }),
  livingNpcAttendGathering: (gatheringId: string) =>
    request<Record<string, unknown>>('POST', '/host/living-npc/gathering/attend', { gatheringId }),
  livingNpcGuidance: (npcId: string) =>
    request<Record<string, unknown>>('POST', '/host/living-npc/guidance', { npcId }),
  livingNpcRumor: (npcId: string) =>
    request<Record<string, unknown>>('POST', '/host/living-npc/rumor', { npcId }, true, 12000),
  livingNpcAssistTroupe: (troupeId: string) =>
    request<Record<string, unknown>>('POST', '/host/living-npc/troupe/assist', { troupeId }),
  livingNpcFactionIntervene: (opId: string, choice: 'support' | 'broker' | 'oppose') =>
    request<Record<string, unknown>>('POST', '/host/living-npc/faction/intervene', { opId, choice }),
  dynamicMapGenerateArt: (branchId: string) =>
    request<Record<string, unknown>>('POST', `/dynamic-map/art/${encodeURIComponent(branchId)}/generate`, {}, true, 30000),
  freeDiscard: (event_id?: string) => request<Record<string, unknown>>('POST', '/host/free-encounter/discard', { event_id }),
  pendingClaim: (id: number) => request<Record<string, unknown>>('POST', '/pending-rewards/claim', { id }),
  pendingDiscard: (id: number) => request<Record<string, unknown>>('POST', '/pending-rewards/discard', { id }),
  scarceList: () => request<Record<string, unknown>>('GET', '/scarce-resources'),
  scarceBid: (resource_id: string) => request<Record<string, unknown>>('POST', '/scarce-resources/bid', { resource_id }),
  dynamicFeatureInteract: () => request<Record<string, unknown>>('POST', '/dynamic-place/interact', {}),
  aiStatus: () => request<Record<string, unknown>>('GET', '/ai/status'),
  aiConfig: (patch: Record<string, unknown>) => request<Record<string, unknown>>('POST', '/ai/config', patch)
};
