/**
 * 端点规范化与代理策略（纯净函数，便于单测）。
 * - 接受完整 `/chat/completions`，也接受 `/v1`、`/v1beta/openai` 这类 base，自动补全一次，防止拼重 404。
 * - AI_NO_PROXY 按主机名/子域后缀跳过代理（默认 localhost,127.0.0.1）。
 * - AI_PROXY_SLOTS 非空时，仅指定槽位（fast/narrative/judge）使用代理。
 */
export function normalizeChatEndpoint(raw: string): string {
  let s = (raw ?? '').trim();
  if (!s) return '';
  /* 去掉末尾多个斜杠但不恢复根路径 */
  s = s.replace(/\/+$/, '');
  if (/\/(?:v1|v1beta\/openai)$/i.test(s)) s += '/chat/completions';
  return s;
}

export function endpointHost(raw: string): string {
  try {
    return new URL(normalizeChatEndpoint(raw)).hostname.toLowerCase();
  } catch {
    return '';
  }
}

export function isChatWireEndpoint(raw: string): boolean {
  return /\/chat\/completions\/?$/i.test(normalizeChatEndpoint(raw));
}

export function proxyHostBypassed(host: string, noProxy: string): boolean {
  const h = (host ?? '').trim().toLowerCase();
  if (!h) return false;
  const entries = (noProxy ?? '').split(',').map(x => x.trim().toLowerCase()).filter(Boolean);
  for (const entry of entries) {
    if (entry === '*') return true;
    /* 支持 "host:port" 与 ".suffix" 写法，只比较主机名部分 */
    let e = entry.replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    if (!e.startsWith('.') && e.includes(':')) e = e.split(':')[0]!;
    if (!e) continue;
    if (h === e) return true;
    const bare = e.startsWith('.') ? e.slice(1) : e;
    if (bare && (h.endsWith('.' + bare) || h === bare)) return true;
  }
  return false;
}

export function slotProxyAllowed(kind: string, proxySlots: string): boolean {
  const raw = (proxySlots ?? '').trim();
  if (!raw) return true;
  const list = raw.split(',').map(x => x.trim().toLowerCase()).filter(Boolean);
  if (list.includes('all') || list.includes('*')) return true;
  return list.includes(kind.toLowerCase());
}

export interface ProxyPolicyConfig {
  proxy: string;
  noProxy: string;
  proxySlots: string;
}

/** 该次请求是否真的附加代理 dispatcher。 */
export function proxyAllowedFor(endpoint: string, slot: string, cfg: ProxyPolicyConfig): boolean {
  if ((cfg.proxy ?? '').trim() === '') return false;
  if (!slotProxyAllowed(slot, cfg.proxySlots)) return false;
  const host = endpointHost(endpoint);
  if (!host) return false;
  if (proxyHostBypassed(host, cfg.noProxy)) return false;
  return true;
}
