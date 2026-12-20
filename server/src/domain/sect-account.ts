import type { Player } from './types.ts';
import type { Chapter2Flags } from './chapter2.ts';
import { DEFAULT_SECT_ID, sectConfig } from './data/sects.ts';
export interface SectAccount {
  sect?: Chapter2Flags['sect']; economy?: Chapter2Flags['economy'];
  /** One score per owner/sect. Invalid raw values survive saves and seal only this new service. */
  reputation?: unknown;
}
export function selectedSectId(p: Player): string { return p.flags.chapter2?.sectId ?? DEFAULT_SECT_ID; }
export function accountOf(p: Player, id = selectedSectId(p)): SectAccount {
  if (!sectConfig(id)) return {};
  const c = p.flags.chapter2;
  return c?.accounts?.[id] ?? (id === DEFAULT_SECT_ID ? { sect: c?.sect, economy: c?.economy } : {});
}
export function writableAccount(p: Player, id = selectedSectId(p)): SectAccount {
  if (!sectConfig(id)) throw new Error('Unknown sect account');
  const c = p.flags.chapter2 ??= {}, accounts = c.accounts ??= {};
  const a = accounts[id] ??= id === DEFAULT_SECT_ID ? { ...(c.sect ? { sect: c.sect } : {}), ...(c.economy ? { economy: c.economy } : {}) } : {};
  if (id === DEFAULT_SECT_ID) { c.sect = a.sect ??= {}; c.economy = a.economy ??= {}; }
  return a;
}
