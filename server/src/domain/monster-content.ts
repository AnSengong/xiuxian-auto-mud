import type { BEASTS } from './world-data.ts';
import type { ItemDef } from './types.ts';
import type { EnemyTemplate } from './data/enemy-battle.ts';
import { contentObject, exactContentKeys } from './item-content.ts';

export type ContentMonster = (typeof BEASTS)[number];
export interface MonsterContentEntry { monster: ContentMonster; template: EnemyTemplate; description: string; enabled: boolean; }
export interface MonsterContentDraft { id: string; version: number; baseRevision: number; originalKey: string | null; entry: MonsterContentEntry; updatedAt: number; }
export type MonsterContentSnapshot = Record<string, MonsterContentEntry>;
export interface MonsterContentContext { monsters: readonly ContentMonster[]; builtinKeys: readonly string[]; items: Readonly<Record<string, ItemDef>>; locationIds: readonly string[]; reservedKeys: readonly string[]; }
export class MonsterContentError extends Error {
  code: string; status: number; details: string[];
  constructor(code: string, status = 400, details: string[] = []) { super(code); this.code = code; this.status = status; this.details = details; }
}
const monsterFields = ['key', 'name', 'hp', 'atk', 'drop', 'cult', 'locs', 'tier', 'guard'];
const templateFields = ['def', 'res', 'element', 'styles', 'magic', 'grindMove', 'fleeMalus'];
const integer = (v: unknown, min: number, max: number) => typeof v === 'number' && Number.isSafeInteger(v) && v >= min && v <= max;
const styles = ['brute', 'grind', 'regen', 'swift'];
export function validateMonsterContent(raw: unknown, originalKey: unknown, ctx: MonsterContentContext): MonsterContentEntry {
  if (!contentObject(raw) || !exactContentKeys(raw, ['monster', 'template', 'description', 'enabled']) || !contentObject(raw.monster) || !contentObject(raw.template)) throw new MonsterContentError('invalid_content', 400, ['怪物结构错误或含未知字段。']);
  const m = raw.monster, t = raw.template, errors: string[] = [];
  if (!exactContentKeys(m, monsterFields) || !exactContentKeys(t, templateFields)) errors.push('只允许本批开放的野物与打法字段。');
  if (typeof m.key !== 'string' || !/^custom_monster_[a-z0-9_]{1,49}$/.test(m.key)) errors.push('自建怪物标识须为custom_monster_加1–49位小写字母、数字或下划线。');
  if (typeof m.name !== 'string' || !m.name.trim() || m.name.trim() !== m.name || m.name.length > 40 || /[\u0000-\u001f]/.test(m.name)) errors.push('名字须为1–40字有效文字。');
  if (typeof raw.description !== 'string' || !raw.description.trim() || raw.description.length > 2000 || /[\u0000-\u0008\u000b-\u001f]/.test(raw.description)) errors.push('创作说明须为1–2000字有效文字。');
  if (!integer(m.hp, 1, 1_000_000) || !integer(m.atk, 0, 100_000) || !integer(m.cult, 0, 100_000)) errors.push('气血须为1–1000000整数，攻伐/修为奖励须为0–100000整数。');
  if (m.drop !== null && (typeof m.drop !== 'string' || !Object.hasOwn(ctx.items, m.drop))) errors.push('掉落须引用已发布物品，或选择不掉落。');
  if (!Array.isArray(m.locs) || m.locs.length < 1 || m.locs.length > 20 || m.locs.some(x => typeof x !== 'string' || !ctx.locationIds.includes(x)) || new Set(m.locs).size !== m.locs.length) errors.push('请选择1–20个不重复的已有公共猎场，专用地点不可直接投放。');
  if (!['normal', 'elite', 'boss'].includes(m.tier as string) || typeof m.guard !== 'boolean' || m.guard && m.tier !== 'elite') errors.push('档位无效；只有精英可设为守点。');
  if (!integer(t.def, 0, 100_000) || !integer(t.res, 0, 100_000) || t.magic !== undefined && !integer(t.magic, 0, 100_000)) errors.push('防御/法抗/法力须为0–100000整数。');
  if (!['metal', 'wood', 'water', 'fire', 'earth'].includes(t.element as string)) errors.push('五行无效。');
  if (!Array.isArray(t.styles) || t.styles.length > 4 || t.styles.some(s => typeof s !== 'string' || !styles.includes(s)) || new Set(t.styles).size !== t.styles.length) errors.push('请选择不重复的既有打法；不选则只普攻。');
  if (t.grindMove !== undefined && !['venom', 'mist', 'sting'].includes(t.grindMove as string)) errors.push('缠斗招式无效。');
  if (Array.isArray(t.styles) && t.styles.includes('grind') && !['venom', 'mist', 'sting'].includes(t.grindMove as string)) errors.push('缠斗必须选择既有招式。');
  if (t.fleeMalus !== undefined && (typeof t.fleeMalus !== 'number' || !Number.isFinite(t.fleeMalus) || t.fleeMalus < 0 || t.fleeMalus > 1)) errors.push('抽身惩罚须为0–1。');
  if (typeof raw.enabled !== 'boolean') errors.push('出没状态无效。');
  const exists = ctx.monsters.some(b => b.key === m.key);
  if (ctx.builtinKeys.includes(m.key as string)) errors.push('内置怪物只读，请复制为自建怪物。');
  if (originalKey === null ? exists || ctx.reservedKeys.includes(m.key as string) : typeof originalKey !== 'string' || originalKey !== m.key || !exists) errors.push('标识已占用或不匹配；编辑已有怪物不能改标识。');
  if (ctx.monsters.some(b => b.key !== m.key && b.name === m.name)) errors.push('怪物名字已存在；正常战斗入口按名字选择，请使用不同名字。');
  if (errors.length) throw new MonsterContentError('invalid_content', 400, errors);
  return structuredClone(raw) as unknown as MonsterContentEntry;
}
export function monsterContentPreview(entry: MonsterContentEntry, before?: MonsterContentEntry) {
  const fields: [string, string, unknown, unknown][] = [];
  for (const [key, label] of Object.entries({ key: '怪物标识', name: '名字', hp: '气血', atk: '攻伐', drop: '掉落物品', cult: '基础修为奖励', locs: '出没地点', tier: '档位', guard: '守点精英' })) fields.push(['monster.' + key, label, before?.monster[key as keyof ContentMonster], entry.monster[key as keyof ContentMonster]]);
  for (const [key, label] of Object.entries({ def: '防御', res: '法抗', element: '五行', styles: '打法', magic: '法力', grindMove: '缠斗招式', fleeMalus: '抽身惩罚' })) fields.push(['template.' + key, label, before?.template[key as keyof EnemyTemplate], entry.template[key as keyof EnemyTemplate]]);
  fields.push(['description', '创作说明', before?.description, entry.description], ['enabled', '启用出没', before?.enabled, entry.enabled]);
  const labels: Record<string, string> = { normal: '普通', elite: '精英', boss: '首领', brute: '莽撞', grind: '缠斗', regen: '回复', swift: '迅捷', metal: '金', wood: '木', water: '水', fire: '火', earth: '土', venom: '毒噬', mist: '妖雾', sting: '旧式毒噬' };
  const format = (value: unknown, field: string): string => value == null ? '无' : typeof value === 'boolean' ? value ? '是' : '否' : Array.isArray(value) ? value.map(v => field === 'template.styles' ? labels[String(v)] : v).join('、') || '无' : ['monster.tier', 'template.element', 'template.grindMove'].includes(field) ? labels[String(value)] ?? String(value) : String(value);
  return { changes: fields.filter(([, , a, b]) => JSON.stringify(a) !== JSON.stringify(b)).map(([field, label, a, b]) => ({ field, label, before: format(a, field), after: format(b, field) })), effect: entry.monster.name + ' · 气血 ' + entry.monster.hp + ' · 攻伐 ' + entry.monster.atk, notices: ['属性和奖励由原战斗规则结算；基础修为仍按玩家境界加成。', '掉落沿用原规则：所选物品70%概率掉1件，灵石另按原规则结算。', '普通/首领进普通池，游荡精英须狩猎时遇见，守点精英只能定向打。', '停用/回退只撤销出没，不删除旧战斗；已开战斗沿用开场奖励快照。', '创作说明仅保留在后台；打法调整可能改变进行中战斗下一回合的决策。'] };
}
