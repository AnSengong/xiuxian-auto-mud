/** Proposed storage adapter. Pure preflight only; no DB access or Player mutation. */
import { readCultivationStage, stageFromLegacyRealm, type CultivationStage, type StageRead } from './stage.ts';

export type CultivationMigrationFailure =
  | 'invalid_record' | 'invalid_storage_version' | 'unsupported_storage_version'
  | 'partial_migration' | 'invalid_progress' | Extract<StageRead, { ok: false }>['reason'];
export interface CultivationStoragePatch {
  readonly cultivation_version: 1;
  readonly cultivation_json: string;
}
export type CultivationPreflight =
  | { ok: false; reason: CultivationMigrationFailure }
  | { ok: true; status: 'needs_migration'; stage: CultivationStage; patch: CultivationStoragePatch }
  | { ok: true; status: 'current'; stage: CultivationStage };

/** Do not coerce SQL values: an invalid old save needs repair, not a guessed realm. */
export function preflightPlayerCultivation(raw: unknown): CultivationPreflight {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, reason: 'invalid_record' };
  const descriptors = Object.getOwnPropertyDescriptors(raw);
  const keys = ['realm', 'cult', 'cult_need', 'cultivation_version', 'cultivation_json'];
  if (keys.some(key => descriptors[key] && !('value' in descriptors[key]))) return { ok: false, reason: 'invalid_record' };
  const realm = descriptors.realm?.value, cult = descriptors.cult?.value, need = descriptors.cult_need?.value;
  const legacy = stageFromLegacyRealm(realm);
  if (!legacy) return { ok: false, reason: 'invalid_legacy_realm' };
  if (!Number.isSafeInteger(cult) || cult < 0 || !Number.isSafeInteger(need) || need <= 0 || cult > need) {
    return { ok: false, reason: 'invalid_progress' };
  }
  const version = descriptors.cultivation_version?.value ?? 0;
  if (!Number.isSafeInteger(version) || version < 0) return { ok: false, reason: 'invalid_storage_version' };
  if (version > 1) return { ok: false, reason: 'unsupported_storage_version' };
  const json = descriptors.cultivation_json?.value;
  if (version === 0) {
    if (json !== undefined && json !== null) return { ok: false, reason: 'partial_migration' };
    return {
      ok: true, status: 'needs_migration', stage: legacy,
      patch: Object.freeze({ cultivation_version: 1, cultivation_json: JSON.stringify(legacy) })
    };
  }
  if (json === undefined || json === null) return { ok: false, reason: 'partial_migration' };
  if (typeof json !== 'string') return { ok: false, reason: 'invalid_cultivation_stage' };
  let stage: unknown;
  try { stage = JSON.parse(json); } catch { return { ok: false, reason: 'invalid_cultivation_stage' }; }
  // A present JSON null must never be interpreted as an old save awaiting migration.
  if (stage === null) return { ok: false, reason: 'invalid_cultivation_stage' };
  const read = readCultivationStage(stage, realm);
  if (!read.ok) return read;
  return { ok: true, status: 'current', stage: read.stage };
}

/** Summary contains row indices, never raw rows or identities. Caller owns transaction policy. */
export function preflightCultivationBatch(rows: readonly unknown[]) {
  const results = rows.map(preflightPlayerCultivation);
  const blocked = results.flatMap((r, index) => r.ok ? [] : [{ index, reason: r.reason }]);
  return {
    total: rows.length,
    needsMigration: results.filter(r => r.ok && r.status === 'needs_migration').length,
    current: results.filter(r => r.ok && r.status === 'current').length,
    blocked,
    safeToMigrate: rows.length > 0 && blocked.length === 0
  };
}
