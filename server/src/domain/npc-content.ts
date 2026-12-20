import type { NpcDef, NpcPersonality } from './types.ts';
import { asPersonality, PERSONA_VERSION } from './data/persona.ts';
import { isContentNpc } from './data/content-npc-access.ts';
import { contentObject, exactContentKeys } from './item-content.ts';

export interface NpcContentEntry { npc: NpcDef; enabled: boolean; }
export interface NpcContentDraft { id: string; version: number; baseRevision: number; originalKey: string | null; entry: NpcContentEntry; updatedAt: number; }
export type NpcContentSnapshot = Record<string, NpcContentEntry>;
export interface NpcContentContext { npcs: readonly NpcDef[]; builtinKeys: readonly string[]; locationIds: readonly string[]; }
export class NpcContentError extends Error {
  code: string; status: number; details: string[];
  constructor(code: string, status = 400, details: string[] = []) { super(code); this.code = code; this.status = status; this.details = details; }
}
/** Only original public village locations. No sect departments, instance or gated maps. */
export const NPC_CONTENT_LOCATIONS = ['zhenzhong', 'jiushi', 'yaopu', 'tiepu', 'beimen', 'guandao'];
export const NPC_CONTENT_PERSONAS: { id: string; name: string; personality: NpcPersonality }[] = [
  { id: 'warm', name: '热心乡邻', personality: { traits: ['generous', 'pragmatic'], values: ['friendship'], tendencies: ['helpful'], temperament: 'calm', speechStyle: 'rustic', coreDrives: ['live_quietly'], coreFears: ['losing_family'], generatorVersion: PERSONA_VERSION } },
  { id: 'craft', name: '寡言匠人', personality: { traits: ['taciturn', 'pragmatic'], values: ['craft'], tendencies: ['meticulous'], temperament: 'calm', speechStyle: 'concise', coreDrives: ['master_craft'], coreFears: ['poverty'], generatorVersion: PERSONA_VERSION } },
  { id: 'traveler', name: '随性行客', personality: { traits: ['carefree', 'chivalrous'], values: ['freedom'], tendencies: ['helpful'], temperament: 'calm', speechStyle: 'polite', coreDrives: ['see_the_world'], coreFears: ['solitude'], generatorVersion: PERSONA_VERSION } },
];
const fields = ['key', 'name', 'tier', 'loc', 'home', 'roam', 'anchored', 'lines', 'desc', 'gender', 'age0', 'origin', 'occupation0', 'faction0', 'realm0', 'personality'];
const identityFields = ['key', 'name', 'tier', 'loc', 'home', 'gender', 'age0', 'origin', 'occupation0', 'faction0', 'realm0', 'personality'] as const;
const validText = (v: unknown, max: number): v is string => typeof v === 'string' && !!v.trim() && v.trim() === v && v.length <= max && !/[\u0000-\u001f]/.test(v);
export function validateNpcContent(raw: unknown, originalKey: unknown, ctx: NpcContentContext, prior?: NpcContentEntry): NpcContentEntry {
  if (!contentObject(raw) || !exactContentKeys(raw, ['npc', 'enabled']) || !contentObject(raw.npc)) throw new NpcContentError('invalid_content');
  const n = raw.npc, errors: string[] = [];
  if (!exactContentKeys(n, fields)) errors.push('只允许本批开放的普通人物字段；不接受职责、AI许可或运行状态。');
  if (typeof n.key !== 'string' || !isContentNpc(n.key)) errors.push('标识须为custom_npc_加1–53位小写字母、数字或下划线。');
  if (!validText(n.name, 40) || !validText(n.desc, 2000)) errors.push('名字1–40字、描述1–2000字，不含控制字符。');
  if (n.tier !== 1 || n.realm0 !== 0 || n.faction0 !== '无门无派') errors.push('本批仅创建无门派的普通凡人（tier1）。');
  if (!ctx.locationIds.includes(n.loc as string) || !ctx.locationIds.includes(n.home as string) || n.home !== n.loc) errors.push('初始地点与归属地须为同一处已有公共村镇地点。');
  if (typeof n.roam !== 'boolean' || typeof n.anchored !== 'boolean' || n.roam && n.anchored) errors.push('移动方式须为坐镇、近家闲逛或漫游。');
  if (!['男', '女', '不明'].includes(n.gender as string) || typeof n.age0 !== 'number' || !Number.isSafeInteger(n.age0) || n.age0 < 1 || n.age0 > 120 || !validText(n.origin, 100) || !validText(n.occupation0, 40)) errors.push('性别、年龄（1–120整数）、来历或职业无效。');
  if (!Array.isArray(n.lines) || n.lines.length < 1 || n.lines.length > 30 || n.lines.some(l => !validText(l, 400))) errors.push('规则台词须为1–30条，每条1–400字。');
  if (!contentObject(n.personality) || !exactContentKeys(n.personality, ['traits', 'values', 'tendencies', 'temperament', 'speechStyle', 'coreDrives', 'coreFears', 'generatorVersion']) || n.personality.generatorVersion !== PERSONA_VERSION || !asPersonality(n.personality)) errors.push('初始性格须符合既有性格词池。');
  if (typeof raw.enabled !== 'boolean') errors.push('启用状态无效。');
  const exists = ctx.npcs.some(p => p.key === n.key);
  if (ctx.builtinKeys.includes(n.key as string)) errors.push('内置人物只读，请复制成新人物。');
  if (originalKey === null ? exists : typeof originalKey !== 'string' || originalKey !== n.key || !exists) errors.push('人物标识已占用或不匹配。');
  if (ctx.npcs.some(p => p.key !== n.key && p.name === n.name)) errors.push('人物名字已存在，请使用不同名字。');
  if (prior && identityFields.some(k => JSON.stringify(prior.npc[k]) !== JSON.stringify(n[k]))) errors.push('人物发布后身份、初始地点与性格定稿；请复制创建新人物。');
  if (errors.length) throw new NpcContentError('invalid_content', 400, errors);
  return structuredClone(raw) as unknown as NpcContentEntry;
}
export function npcContentPreview(entry: NpcContentEntry, prior?: NpcContentEntry) {
  const format = (value: unknown, field: string): string => value == null ? '无' : typeof value === 'boolean' ? value ? '是' : '否' : field === 'personality' ? NPC_CONTENT_PERSONAS.find(p => JSON.stringify(p.personality) === JSON.stringify(value))?.name ?? '自定义性格（既有词池）' : Array.isArray(value) ? value.join('；') : String(value);
  const changes = Object.entries({ name: '名字', desc: '人物描述', loc: '初始地点', home: '归属地', anchored: '坐镇', roam: '漫游', lines: '规则台词', gender: '性别', age0: '出身年龄', origin: '来历', occupation0: '出身职业', personality: '初始性格' }).filter(([k]) => JSON.stringify(prior?.npc[k as keyof NpcDef]) !== JSON.stringify(entry.npc[k as keyof NpcDef])).map(([field, label]) => ({ field, label, before: format(prior?.npc[field as keyof NpcDef], field), after: format(entry.npc[field as keyof NpcDef], field) }));
  if (prior?.enabled !== entry.enabled) changes.push({ field: 'enabled', label: '启用', before: format(prior?.enabled ?? false, 'enabled'), after: format(entry.enabled, 'enabled') });
  return { changes, effect: entry.npc.name + ' · 普通人物 · ' + (entry.enabled ? '启用' : '停用'), notices: ['身份与初始性格首次发布后定稿；可继续修改描述、台词与移动方式。', '作息遵循现有世界昼夜规则，移动仍由规则驱动。', '现有位置、关系、记忆与经历保留；启用不会复活已离场人物。', '复制只保留描述与台词；宗门职责、任务与AI许可不继承。'] };
}
