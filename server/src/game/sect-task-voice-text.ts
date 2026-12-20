import { ITEMS, LOCATIONS, NPCS } from '../domain/world-data.ts';
import { SECTS } from '../domain/data/sects.ts';
/** Exact protected facts; invented amounts, objects and named entities are rejected. */
export function guardSectTaskVoice(original: string, text: string, facts: readonly string[]): string | null {
  const out = text.trim();
  if (!out || [...out].length > 240 || /[\r\n<>{}]/.test(out) || !facts.every(f => out.includes(f))) return null;
  const allowed = new Set(original.match(/[0-9０-９]+/g) ?? []);
  if ((out.match(/[0-9０-９]+/g) ?? []).some(n => !allowed.has(n))) return null;
  const names = [...Object.keys(ITEMS), ...Object.values(LOCATIONS).map(v => v.name), ...Object.values(NPCS).map(v => v.name),
    ...Object.values(SECTS).flatMap(s => [s.name, ...Object.values(s.locations).map(l => l.name), ...Object.values(s.npcs).map(n => n.name)])];
  if (names.some(n => n.length > 1 && out.includes(n) && !original.includes(n))) return null;
  let rest = out; for (const f of [...facts].sort((a, b) => b.length - a.length)) rest = rest.split(f).join('');
  if (/另赏|额外|双倍|加倍|功法|中品|上品|[零一二两三四五六七八九十百千万]+\s*(?:颗|块|枚|份|点|灵石|贡献)/.test(rest)) return null;
  return out;
}
