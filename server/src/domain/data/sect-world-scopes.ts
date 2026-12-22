/** C2-47a pure scope configuration. Existing C2-07 numbers remain authoritative. */
import { CHAPTER2_THRESHOLDS, type Chapter2VarKey } from './chapter2-world.ts';
import { WORLD_VAR_META } from './world-vars.ts';
import { DEFAULT_SECT_ID, SECTS, type SectConfig } from './sects.ts';

export type WorldScopeKey = `sect:${string}` | `region:${string}`;
export type ScopeValues = Partial<Record<Chapter2VarKey, number>>;
export interface ScopeThreshold {
  key: Chapter2VarKey; at: number; side: 'below' | 'above';
  kind: 'world_threshold' | 'faction_changed'; text: string; loc: string;
  /** Original table position preserves the legacy authoritative event order. */
  sourceIndex: number;
}
export interface WorldScopeDefinition {
  key: WorldScopeKey; kind: 'sect' | 'region'; id: string;
  variableKeys: readonly Chapter2VarKey[]; initial: Readonly<ScopeValues>;
  thresholds: readonly ScopeThreshold[];
  labels: Readonly<Partial<Record<Chapter2VarKey, string>>>;
  /** Only these definitions may import the original flat values/clock. */
  legacyOwner: boolean;
  /** The market's existing seal-driven buying follows an explicitly configured sect. */
  sealSource?: WorldScopeKey;
}
export type WorldScopeDefinitions = Readonly<Record<WorldScopeKey, WorldScopeDefinition>>;
export interface RegionWorldScopeConfig { id: string; name: string; loc: string; sealSectId: string }

const marketRows = CHAPTER2_THRESHOLDS.filter(t => t.key === 'market_material_price');
export const LEGACY_MARKET_SCOPE = marketRows[0]!.scope;
export const REGION_WORLD_SCOPES: readonly RegionWorldScopeConfig[] = Object.freeze([
  Object.freeze({ id: LEGACY_MARKET_SCOPE, name: '坊市', loc: marketRows[0]!.loc, sealSectId: DEFAULT_SECT_ID })
]);
const idOk = (id: string) => /^[a-z][a-z0-9_-]{0,79}$/i.test(id);

/** A second sect is added by supplying a SectConfig; no rule or number is copied into it. */
export function worldScopeDefinitions(sects: Readonly<Record<string, SectConfig>> = SECTS,
  regions: readonly RegionWorldScopeConfig[] = REGION_WORLD_SCOPES): WorldScopeDefinitions {
  const out: Record<string, WorldScopeDefinition> = Object.create(null);
  for (const [registeredId, cfg] of Object.entries(sects)) {
    if (!idOk(cfg.id) || registeredId !== cfg.id || !cfg.name || !cfg.departments.office) throw Error('scope_sect_config_invalid');
    const key: WorldScopeKey = `sect:${cfg.id}`;
    const keys = ['qingyun_spirit', 'sect_faction_balance'] as const;
    const thresholds = CHAPTER2_THRESHOLDS.flatMap((t, sourceIndex) => keys.some(k => k === t.key)
      ? [Object.freeze({ key: t.key, at: t.at, side: t.side, kind: t.kind, sourceIndex,
        loc: cfg.id === t.scope ? t.loc : cfg.departments.office,
        text: cfg.id === t.scope ? t.text : t.text.replaceAll('青云宗', cfg.name).replaceAll('青云山', cfg.name) })] : []);
    out[key] = Object.freeze({ key, kind: 'sect', id: cfg.id, variableKeys: Object.freeze([...keys]),
      initial: Object.freeze(Object.fromEntries(keys.map(k => [k, WORLD_VAR_META[k].initial]))),
      labels: Object.freeze({ qingyun_spirit: cfg.id === DEFAULT_SECT_ID ? WORLD_VAR_META.qingyun_spirit.name : `${cfg.name}灵气`, sect_faction_balance: WORLD_VAR_META.sect_faction_balance.name }),
      thresholds: Object.freeze(thresholds), legacyOwner: cfg.id === DEFAULT_SECT_ID });
  }
  for (const region of regions) {
    const key: WorldScopeKey = `region:${region.id}`, sealSource: WorldScopeKey = `sect:${region.sealSectId}`;
    if (!idOk(region.id) || !region.name || !region.loc || !out[sealSource] || out[key]) throw Error('scope_region_config_invalid');
    const thresholds = CHAPTER2_THRESHOLDS.flatMap((t, sourceIndex) => t.key === 'market_material_price'
      ? [Object.freeze({ key: t.key, at: t.at, side: t.side, kind: t.kind, sourceIndex,
        loc: region.id === t.scope ? t.loc : region.loc,
        text: region.id === t.scope ? t.text : t.text.replaceAll('坊市', region.name) })] : []);
    out[key] = Object.freeze({ key, kind: 'region', id: region.id, sealSource,
      variableKeys: Object.freeze(['market_material_price'] as const),
      initial: Object.freeze({ market_material_price: WORLD_VAR_META.market_material_price.initial }),
      labels: Object.freeze({ market_material_price: `${region.name}灵材价` }),
      thresholds: Object.freeze(thresholds), legacyOwner: region.id === LEGACY_MARKET_SCOPE });
  }
  return Object.freeze(out) as WorldScopeDefinitions;
}
