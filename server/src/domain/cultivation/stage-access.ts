/** Realm eligibility is independent of teaching, inventory, sect rank and private knowledge. */
import type { StageReq } from '../types.ts';
import { playerStage, type PlayerStageInput } from './player-stage.ts';
import { EXPANDED_REALM_NAMES } from '../data/realm-expansion.ts';
import { compareCultivation, explainCanonicalStage, stageFromLegacyRealm, type CanonicalStage, type StageRefusal } from './stage.ts';
export function cultivationAccessRefusal(p: PlayerStageInput): string {
  if (!p.cultivation) return '';
  try { playerStage(p); return ''; }
  catch { return '当前境界记录尚不支持此操作，未进行结算。'; }
}
/** Existing numeric requirements describe Qi layers, never encoded Foundation/Golden levels. */
export function meetsQiRequirement(p: PlayerStageInput, requirement: number): boolean {
  if (!p.cultivation) return p.realm >= requirement;
  if (cultivationAccessRefusal(p)) return false;
  const needed = stageFromLegacyRealm(requirement);
  return !!needed && compareCultivation(playerStage(p), needed) >= 0;
}
/** Stage requirements share storage parsing; new high-realm admission has its own switch. */
export type AnyStageReq = StageReq;
const REALM_NAMES: Readonly<Record<string, string>> = {
  qi: '炼气', foundation: '筑基', golden: '金丹', ...EXPANDED_REALM_NAMES
};
const LAYER_NAMES = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'];

/** ★ C2-98：结构化的「至少某境界某层」。旧档没有 `cultivation` 时只能按炼气层判断（fail closed）。 */
export function meetsStageRequirement(p: PlayerStageInput, req: AnyStageReq): boolean {
  // 门槛先过统一解析：形状 / 未知名 / 保留名 / 开关 / 层数任何一项不对 ⇒ 不满足（fail closed），不抛。
  // 旧实现里"不认识的境界名"会被当成排在最前面而误判为满足；只防字符串名还不够——数组 / 对象名会被隐式转成 'qi'，
  // 所以比较用的是解析出来的干净副本，不是调用方传进来的原对象。
  const read = parseStageReq(req);
  if (!read.ok) return false;
  const needed = read.req;
  let stage;
  try { stage = p.cultivation ? playerStage(p) : stageFromLegacyRealm(p.realm); } catch { return false; }
  if (!stage) return false;
  return compareCultivation(stage, { version: 1, realmId: needed.realm, layer: needed.layer } as CanonicalStage) >= 0;
}

/** 服务端统一拼好的境界门槛文案（前端不自己映射）。 */
export function stageRequirementText(req: AnyStageReq): string {
  return (REALM_NAMES[req.realm] ?? '未知') + (LAYER_NAMES[req.layer] ?? String(req.layer)) + '层';
}

export type StageReqRead = { ok: true; req: AnyStageReq } | { ok: false; reason: StageRefusal };
const frozenRequirements=new WeakMap<object,{stage:CanonicalStage;req:AnyStageReq}>();
/**
 * ★ EXP-REALM-01：境界门槛的**统一解析**。内容表 / 配置 / 测试要写"至少某境界某层"时都从这里过：
 * 形状必须恰好是 { realm, layer }；未知境界、保留名、关闭中的高阶门槛及非法层数，一律明确拒绝。
 * 这是新准入门槛；已有高阶存档通过不受开关影响的 parseCultivationStage 读取。
 */
export function parseStageReq(raw: unknown): StageReqRead {
  if(raw&&typeof raw==='object'){
    const prior=frozenRequirements.get(raw);if(prior){const live=explainCanonicalStage(prior.stage);return live.ok?{ok:true,req:prior.req}:live;}
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, reason: 'invalid_shape' };
  const fields = Object.getOwnPropertyDescriptors(raw);
  if (Reflect.ownKeys(raw).length !== 2 || !fields.realm || !fields.layer || Object.values(fields).some(f => !('value' in f))) return { ok: false, reason: 'invalid_shape' };
  const read = explainCanonicalStage({ version: 1, realmId: fields.realm.value, layer: fields.layer.value });
  if (!read.ok) return read;
  if (read.stage.realmId === 'mortal') return { ok: false, reason: 'unknown_realm' };
  const req=Object.freeze({ realm: read.stage.realmId, layer: read.stage.layer }),entry={stage:read.stage,req};
  frozenRequirements.set(req,entry);try{if(Object.isFrozen(raw))frozenRequirements.set(raw as object,entry);}catch{/* Mutable/hostile wrappers keep the ordinary full-decoding path. */}
  return { ok: true, req };
}

/** 不满足时的统一拒绝语；满足返回空串。 */
export function stageRequirementRefusal(p: PlayerStageInput, req: AnyStageReq, what: string): string {
  return meetsStageRequirement(p, req) ? '' : what + '须' + stageRequirementText(req) + '以上才能使用。';
}

/** Old content tables retain their Qi-sized pools and loot scale at Foundation one. */
export function legacyContentRealmOf(p: PlayerStageInput): number {
  if (!p.cultivation) return p.realm;
  const stage = playerStage(p);
  return stage.realmId === 'mortal' || stage.realmId === 'qi' ? stage.layer : 9;
}
