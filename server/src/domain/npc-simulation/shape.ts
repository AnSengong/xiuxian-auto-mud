/** Closed data checks shared only by NPC simulation contracts. Never coerce untrusted objects. */
export function record(value: unknown, keys: readonly string[], optional: readonly string[] = []): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return false;
  const own = Reflect.ownKeys(value);
  return keys.every(k => Object.hasOwn(value, k)) && own.every(k => {
    if (typeof k !== 'string' || ![...keys, ...optional].includes(k)) return false;
    const d = Object.getOwnPropertyDescriptor(value, k);
    return !!d && 'value' in d && d.enumerable === true;
  });
}
export function array(value: unknown, max: number): value is unknown[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype || value.length > max
    || Reflect.ownKeys(value).length !== value.length + 1) return false;
  for (let i = 0; i < value.length; i++) {
    const d = Object.getOwnPropertyDescriptor(value, String(i));
    if (!d || !('value' in d) || d.enumerable !== true) return false;
  }
  return true;
}
export const uint = (v: unknown, max = Number.MAX_SAFE_INTEGER): v is number => Number.isSafeInteger(v) && Number(v) >= 0 && Number(v) <= max;
export const positive = (v: unknown): v is number => uint(v) && v > 0;
export const id = (v: unknown): v is string => typeof v === 'string' && /^[a-z][a-z0-9_:-]{0,127}$/.test(v)
  && !['constructor', 'prototype', '__proto__'].includes(v);
export const text = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max
  && v.trim() === v && !/[\u0000-\u001f]/.test(v);
export function strings(v: unknown, max: number, accepts: (v: unknown) => v is string = id): v is string[] {
  return array(v, max) && v.every(accepts) && new Set(v).size === v.length;
}
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + canonical((v as Record<string, unknown>)[k])).join(',') + '}';
  return JSON.stringify(v);
}
export function frozen<T>(value: T): T {
  const copy: T = structuredClone(value);
  const freeze = (v: unknown): void => {
    if (v && typeof v === 'object') { for (const item of Object.values(v)) freeze(item); Object.freeze(v); }
  };
  freeze(copy); return copy;
}
