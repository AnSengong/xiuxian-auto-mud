import { EXPANDED_REALMS, EXPANDED_REALM_NAMES, isExpandedRealm, isReservedRealm, realmExpansionOpen, type ExpandedRealm } from '../data/realm-expansion.ts';
/** CH3-G2 canonical cultivation value. NPC realm and secret-realm IDs are unrelated. */
export type CultivationRealm = 'mortal' | 'qi' | 'foundation' | 'golden' | ExpandedRealm;
export type CultivationStage = Readonly<
  { version: 1; realmId: 'mortal'; layer: 0 } |
  { version: 1; realmId: 'qi' | 'foundation' | 'golden' | ExpandedRealm; layer: number }
>;
const ORDER: readonly CultivationRealm[] = ['mortal', 'qi', 'foundation', 'golden', ...EXPANDED_REALMS];
const NAMES: Readonly<Record<CultivationRealm, string>> = { mortal: '凡人', qi: '炼气', foundation: '筑基', golden: '金丹', ...EXPANDED_REALM_NAMES };
const LAYERS = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
const parsedStages=new WeakSet<object>();
function frozenStage<T extends CultivationStage>(stage:T):T{const value=Object.freeze(stage);if(ORDER.includes(stage.realmId))parsedStages.add(value);return value;}

/** Invalid/mixed versions fail closed. No guessing from realm=10 or silently clamping a layer. */
export function parseCultivationStage(raw: unknown): CultivationStage | undefined {
  if(raw&&typeof raw==='object'&&parsedStages.has(raw))return raw as CultivationStage;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const fields = Object.getOwnPropertyDescriptors(raw);
  if (Reflect.ownKeys(raw).length !== 3 || Object.values(fields).some(f => !('value' in f))) return undefined;
  const version = fields.version?.value, realmId = fields.realmId?.value, layer = fields.layer?.value;
  if (version !== 1 || !ORDER.includes(realmId) || !Number.isInteger(layer)) return undefined;
  if (realmId === 'mortal') return layer === 0 ? frozenStage({ version: 1, realmId, layer: 0 }) : undefined;
  if (layer < 1 || layer > 9) return undefined;
  return frozenStage({ version: 1, realmId, layer });
}

export function stageFromLegacyRealm(realm: unknown): CultivationStage | undefined {
  if (typeof realm !== 'number' || !Number.isInteger(realm) || realm < 0 || realm > 9) return undefined;
  return realm === 0 ? frozenStage({ version: 1, realmId: 'mortal', layer: 0 })
    : frozenStage({ version: 1, realmId: 'qi', layer: realm });
}

/** A legacy compatibility projection exists only for the old domain. Never encode new stages as 10..27. */
export function legacyRealmOf(stage: CultivationStage): number | undefined {
  return stage.realmId === 'mortal' ? 0 : stage.realmId === 'qi' ? stage.layer : undefined;
}
/** Persisted stages remain readable while admission is OFF; old ordering is unchanged. */
const CANONICAL_ORDER: readonly string[] = ORDER;
export function compareCultivation(a: CanonicalStage, b: CanonicalStage): number {
  return Math.sign(CANONICAL_ORDER.indexOf(a.realmId) - CANONICAL_ORDER.indexOf(b.realmId) || a.layer - b.layer);
}
/**
 * 强度阶（动态生成委托 / 告示 / 奇遇按玩家境界挑怪用）：凡人 0；炼气 1~9；筑基 10~18；
 * 金丹 28~36（门槛 27 = 雷劫强度，不是一个境界层）；与 `data/enemy-ranks` 同一把尺。
 * 金丹直接跳一个大等级（F 设计稿 §0，用户 2026-10-15 已定）：19~26 整段空出来不用。
 */
export const GOLDEN_RANK_BASE = 27;
export function rankOf(stage: CultivationStage): number {
  // Unknown stages fail closed rather than inheriting a lower realm's strength.
  if (!ORDER.includes(stage.realmId)) throw new Error('realm_rank_unconfigured:' + String(stage.realmId));
  if (stage.realmId === 'mortal') return 0;
  if (stage.realmId === 'golden') return GOLDEN_RANK_BASE + stage.layer;
  if (stage.realmId === 'nascent') return 36 + stage.layer;
  if (stage.realmId === 'spirit') return 45 + stage.layer;
  return (ORDER.indexOf(stage.realmId) - 1) * 9 + stage.layer;
}
const ALL_NAMES: Readonly<Record<string, string>> = { ...NAMES, ...EXPANDED_REALM_NAMES };
export function cultivationName(stage: CanonicalStage): string {
  return stage.realmId === 'mortal' ? NAMES.mortal : ALL_NAMES[stage.realmId] + LAYERS[stage.layer] + '层';
}

/** REALM-04: storage parsing is switch-independent; this configuration reader guards new admission. */
export type CanonicalStage = CultivationStage;
export type StageRefusal = 'invalid_shape' | 'invalid_version' | 'unknown_realm' | 'reserved_realm' | 'expansion_off' | 'invalid_layer';
export type CanonicalRead = { ok: true; stage: CanonicalStage; anchorOnly: boolean } | { ok: false; reason: StageRefusal };
/** 与 `parseCultivationStage` 同样的严格形状（恰好三个自有数据字段），但拒绝时说明原因；不猜、不夹取。 */
export function explainCanonicalStage(raw: unknown): CanonicalRead {
  if(raw&&typeof raw==='object'&&parsedStages.has(raw)){
    const stage=raw as CanonicalStage;
    if(isExpandedRealm(stage.realmId)&&!realmExpansionOpen())return {ok:false,reason:'expansion_off'};
    return {ok:true,stage,anchorOnly:false};
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, reason: 'invalid_shape' };
  const fields = Object.getOwnPropertyDescriptors(raw);
  if (Reflect.ownKeys(raw).length !== 3 || Object.values(fields).some(f => !('value' in f))) return { ok: false, reason: 'invalid_shape' };
  const version = fields.version?.value, realmId = fields.realmId?.value, layer = fields.layer?.value;
  if (!fields.version || !fields.realmId || !fields.layer) return { ok: false, reason: 'invalid_shape' };
  if (version !== 1) return { ok: false, reason: 'invalid_version' };
  const expanded = isExpandedRealm(realmId);
  if (!ORDER.includes(realmId) && !expanded) return { ok: false, reason: isReservedRealm(realmId) ? 'reserved_realm' : 'unknown_realm' };
  if (expanded && !realmExpansionOpen()) return { ok: false, reason: 'expansion_off' };
  if (!Number.isInteger(layer)) return { ok: false, reason: 'invalid_layer' };
  if (realmId === 'mortal') return layer === 0 ? { ok: true, stage: frozenStage({ version: 1, realmId, layer: 0 }), anchorOnly: false } : { ok: false, reason: 'invalid_layer' };
  if (layer < 1 || layer > 9) return { ok: false, reason: 'invalid_layer' };
  return { ok: true, stage: frozenStage({ version: 1, realmId, layer }) as CanonicalStage, anchorOnly: false };
}

export type StageRead = { ok: true; stage: CultivationStage; migrated: boolean } |
  { ok: false; reason: 'invalid_legacy_realm' | 'invalid_cultivation_stage' | 'conflicting_cultivation_stage' };
/** Repository migration adapter: present new data is authoritative; invalid data must not fall back. */
export function readCultivationStage(rawStage: unknown, oldRealm: unknown): StageRead {
  if (rawStage === undefined || rawStage === null) {
    const stage = stageFromLegacyRealm(oldRealm);
    return stage ? { ok: true, stage, migrated: true } : { ok: false, reason: 'invalid_legacy_realm' };
  }
  const stage = parseCultivationStage(rawStage);
  if (!stage) return { ok: false, reason: 'invalid_cultivation_stage' };
  const legacy = legacyRealmOf(stage);
  if (legacy !== undefined && legacy !== oldRealm) return { ok: false, reason: 'conflicting_cultivation_stage' };
  return { ok: true, stage, migrated: false };
}
