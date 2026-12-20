import type { GongfaDef } from './data/gongfa.ts';
import type { AbilityDef, BattleContent } from './battle/types.ts';
import type { ItemDef } from './types.ts';
import { validateContent } from './battle/engine.ts';
import { contentObject, exactContentKeys } from './item-content.ts';

export class SpellContentError extends Error {
  code: string; status: number; details: string[];
  constructor(code: string, status = 400, details: string[] = []) { super(code); this.code = code; this.status = status; this.details = details; }
}
export interface SpellContentEntry { art: GongfaDef; ability: AbilityDef; enabled: boolean; }
export interface SpellContentDraft { id: string; version: number; baseRevision: number; originalKey: string | null; entry: SpellContentEntry; updatedAt: number; }
export type SpellContentSnapshot = Record<string, SpellContentEntry>;
export interface SpellContentContext {
  arts: Readonly<Record<string, GongfaDef>>;
  baseArts: Readonly<Record<string, GongfaDef>>;
  items: Readonly<Record<string, ItemDef>>;
  content: BattleContent;
  roots: readonly string[];
}
const artFields = ['key', 'name', 'grade', 'desc', 'cult', 'spell', 'source', 'book', 'unlocks', 'element', 'roots', 'realmReq'];
const abilityFields = ['id', 'name', 'source', 'target', 'cost', 'cooldown', 'element', 'effects'];
const elements = ['metal', 'wood', 'water', 'fire', 'earth'];
const shape: Record<string, readonly string[]> = {
  damage: ['t', 'kind', 'power'], heal: ['t', 'flat', 'pctMax', 'magicScale'],
  restore_mp: ['t', 'flat', 'pctMax'], shield: ['t', 'kind', 'flat', 'pctMax', 'magicScale', 'rounds'],
  status: ['t', 'id', 'rounds', 'chance'], dispel: ['t', 'category', 'count']
};
const integer = (v: unknown, min: number, max: number) => typeof v === 'number' && Number.isSafeInteger(v) && v >= min && v <= max;
const number = (v: unknown, min: number, max: number) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
const text = (v: unknown, max: number) => typeof v === 'string' && v.trim().length > 0 && v.trim() === v && v.length <= max && !/[\u0000-\u001f]/.test(v);

export function editableSpell(art: GongfaDef, ability?: AbilityDef): boolean {
  return art.spell === true && art.cult === 1 && art.source === 'manual' && !!art.book &&
    exactContentKeys(art as unknown as Record<string, unknown>, artFields) && art.unlocks?.length === 1 &&
    !!ability && ability.source === 'spell' && exactContentKeys(ability as unknown as Record<string, unknown>, abilityFields) &&
    ability.effects.every(e => !!shape[e.t] && exactContentKeys(e as unknown as Record<string, unknown>, shape[e.t]!));
}
export function validateSpellContent(raw: unknown, originalKey: unknown, ctx: SpellContentContext): SpellContentEntry {
  if (!contentObject(raw) || !exactContentKeys(raw, ['art', 'ability', 'enabled']) || !contentObject(raw.art) || !contentObject(raw.ability)) throw new SpellContentError('invalid_content', 400, ['法术结构不正确或含未知字段。']);
  const art = raw.art, ability = raw.ability, errors: string[] = [];
  if (!exactContentKeys(art, artFields) || !exactContentKeys(ability, abilityFields)) errors.push('只能填写本批开放的学习与战斗字段。');
  const key = art.key;
  if (typeof key !== 'string' || !/^[a-z][a-z0-9_]{0,63}$/.test(key) || ['constructor', 'prototype', '__proto__'].includes(key)) errors.push('标识须为小写字母开头的1–64位字母、数字或下划线。');
  if (!text(art.name, 40) || !text(art.grade, 20) || typeof art.desc !== 'string' || !art.desc.trim() || art.desc.length > 2000 || /[\u0000-\u0008\u000b-\u001f]/.test(art.desc)) errors.push('名称、品阶和说明须为有效文字（最多40/20/2000字）。');
  if (!['下品', '中品', '上品'].includes(String(art.grade))) errors.push('法术品阶无效。');
  if (art.spell !== true || art.cult !== 1 || art.source !== 'manual') errors.push('法术只能载本研习，修炼倍率固定为1且不能设为主修。');
  if (typeof art.book !== 'string' || !Object.hasOwn(ctx.items, art.book) || ctx.items[art.book]?.type !== 'mat' || ctx.items[art.book]?.slot) errors.push('请选择已发布的普通材料书册；可先用物品编辑器新增。');
  for (const a of Object.values(ctx.arts)) if (a.key !== key && a.book === art.book) errors.push('此书册已绑定其他功法或法术，请使用独立书册。');
  if (art.element !== undefined && !elements.includes(art.element as string) || ability.element !== undefined && !elements.includes(ability.element as string)) errors.push('五行属性无效。');
  if (art.roots !== undefined && (!Array.isArray(art.roots) || art.roots.length === 0 || art.roots.length > ctx.roots.length || art.roots.some(r => typeof r !== 'string' || !ctx.roots.includes(r)) || new Set(art.roots).size !== art.roots.length)) errors.push('灵根限制含无效或重复引用。');
  if (art.realmReq !== undefined) {
    const r = art.realmReq;
    if (!contentObject(r) || !exactContentKeys(r, ['realm', 'layer']) || !['qi', 'foundation', 'golden'].includes(r.realm as string) || !integer(r.layer, 1, 9)) errors.push('本批境界条件支持炼气、筑基、金丹1–9层。');
  }
  if (ability.source !== 'spell' || !text(ability.name, 40) || !['self', 'enemy'].includes(ability.target as string)) errors.push('战斗能力须为法术且目标有效。');
  if (!Array.isArray(art.unlocks) || art.unlocks.length !== 1 || art.unlocks[0] !== ability.id || typeof ability.id !== 'string') errors.push('学习定义必须且只能解锁本次发布的战斗能力。');
  if (!contentObject(ability.cost) || !exactContentKeys(ability.cost, ['mp']) || !integer(ability.cost.mp, 0, 10000) || !integer(ability.cooldown, 0, 100)) errors.push('灵力消耗须为0–10000整数，冷却须为0–100回合。');
  const old = typeof key === 'string' && Object.hasOwn(ctx.arts, key) ? ctx.arts[key] : undefined;
  if (originalKey === null) {
    if (old || typeof key !== 'string' || !key.startsWith('custom_spell_') || ability.id !== key || ctx.content.abilities.has(String(ability.id))) errors.push('新法术须使用未占用的custom_spell_标识，学习和战斗标识相同。');
  } else if (originalKey !== key || !old) errors.push('编辑已有法术时不能改标识。');
  if (old && originalKey === key) {
    if (!editableSpell(old, ctx.content.abilities.get(old.unlocks?.[0] ?? ''))) errors.push('含专用规则的法术本批只读。');
    if (old.book !== art.book || old.unlocks?.[0] !== ability.id) errors.push('已有法术的书册和战斗标识不能改变，以保护旧档。');
  }
  if (typeof raw.enabled !== 'boolean' || typeof key === 'string' && Object.hasOwn(ctx.baseArts, key) && raw.enabled !== true) errors.push('状态无效，内置法术不能停用。');
  const effects = ability.effects;
  if (!Array.isArray(effects) || effects.length < 1 || effects.length > 4) errors.push('请选择1–4项已有战斗效果。');
  else for (const effect of effects) {
    if (!contentObject(effect) || typeof effect.t !== 'string' || !shape[effect.t] || !exactContentKeys(effect, shape[effect.t]!)) { errors.push('效果含未知类型或字段。'); continue; }
    const e = effect;
    if (['damage', 'status'].includes(e.t as string) && ability.target !== 'enemy' || ['heal', 'restore_mp', 'shield', 'dispel'].includes(e.t as string) && ability.target !== 'self') errors.push('攻击/状态法术请选择对手；恢复/护盾/驱散请选择自身。');
    if (e.t === 'damage' && (e.kind !== 'spell' || !number(e.power, 0.01, 10))) errors.push('法术伤害系数须为0.01–10。');
    if (['heal', 'restore_mp', 'shield'].includes(e.t as string)) {
      if (!['flat', 'pctMax', 'magicScale'].some(k => typeof e[k] === 'number' && Number(e[k]) > 0)) errors.push('恢复或护盾至少有一项正数效果。');
      if (e.flat !== undefined && !integer(e.flat, 0, 10000) || e.pctMax !== undefined && !number(e.pctMax, 0, 1) || e.magicScale !== undefined && !number(e.magicScale, 0, 10)) errors.push('固定值须为0–10000整数，比例0–1，法力系数0–10。');
    }
    if (e.t === 'shield' && (typeof e.kind !== 'string' || !/^[a-z][a-z0-9_]{0,63}$/.test(e.kind))) errors.push('护盾标识无效。');
    if (['shield', 'status'].includes(e.t as string) && !integer(e.rounds, 1, 20)) errors.push('持续回合须为1–20整数。');
    if (e.t === 'status' && (typeof e.id !== 'string' || !ctx.content.statuses.has(e.id) || e.chance !== undefined && !number(e.chance, 0, 1))) errors.push('请选择已有状态，命中概率须为0–1。');
    if (e.t === 'dispel' && (!['buff', 'debuff', 'control', 'dot'].includes(e.category as string) || e.count !== undefined && !integer(e.count, 1, 20))) errors.push('驱散类型或数量无效。');
  }
  if (errors.length) throw new SpellContentError('invalid_content', 400, errors);
  const entry = structuredClone(raw) as unknown as SpellContentEntry;
  const abilities = new Map(ctx.content.abilities); abilities.set(entry.ability.id, entry.ability);
  const engineErrors = validateContent({ ...ctx.content, abilities });
  if (engineErrors.length) throw new SpellContentError('invalid_content', 400, engineErrors);
  return entry;
}
export function spellContentPreview(entry: SpellContentEntry, before?: SpellContentEntry) {
  const names: Record<string, string> = { metal: '金', wood: '木', water: '水', fire: '火', earth: '土', enemy: '对手', self: '自身', qi: '炼气', foundation: '筑基', golden: '金丹', damage: '法术伤害', heal: '恢复气血', restore_mp: '恢复灵力', shield: '护盾', status: '附加状态', dispel: '驱散', debuff: '削弱', buff: '增益', control: '控制', dot: '持续伤害' };
  const effectNames: Record<string, string> = { power: '伤害系数', flat: '固定值', pctMax: '最大值比例', magicScale: '法力系数', rounds: '持续回合', chance: '概率', count: '数量', id: '状态', kind: '类型', category: '类别' };
  const format = (v: unknown): string => {
    if (v === undefined) return '未配置';
    if (typeof v === 'boolean') return v ? '启用' : '停用';
    if (Array.isArray(v)) return v.map(x => {
      if (contentObject(x) && x.t) return (names[String(x.t)] ?? String(x.t)) + '（' + Object.entries(x).filter(([k]) => k !== 't').map(([k, value]) => (effectNames[k] ?? k) + ' ' + (names[String(value)] ?? String(value))).join('，') + '）';
      return names[String(x)] ?? String(x);
    }).join('；');
    if (contentObject(v) && v.realm) return (names[String(v.realm)] ?? String(v.realm)) + v.layer + '层';
    return names[String(v)] ?? String(v);
  };
  const fields: [string, string, unknown, unknown][] = [];
  for (const [key, label] of Object.entries({ key: '法术标识', name: '法术名称', grade: '品阶', desc: '说明', book: '学习书册', element: '学习五行', roots: '灵根名单', realmReq: '最低境界' })) fields.push(['art.' + key, label, before?.art[key as keyof GongfaDef], entry.art[key as keyof GongfaDef]]);
  for (const [key, label] of Object.entries({ id: '战斗标识', name: '出招名称', target: '目标', cooldown: '冷却回合', element: '施法五行', effects: '战斗效果' })) fields.push(['ability.' + key, label, before?.ability[key as keyof AbilityDef], entry.ability[key as keyof AbilityDef]]);
  fields.push(['mp', '灵力消耗', before?.ability.cost?.mp, entry.ability.cost?.mp], ['enabled', '允许新研习', before?.enabled, entry.enabled]);
  const formatField = (field: string, value: unknown) => typeof value === 'string' && !['art.element', 'ability.element', 'ability.target'].includes(field) ? value : format(value);
  const changes = fields.filter(([, , old, next]) => JSON.stringify(old) !== JSON.stringify(next)).map(([field, label, old, next]) => ({ field, label, before: formatField(field, old), after: formatField(field, next) }));
  return { changes, effect: entry.art.name + ' · 耗灵力 ' + entry.ability.cost!.mp + ' · 冷却 ' + entry.ability.cooldown + ' 回合', notices: ['须持有书册并在静修处参悟，灵根与境界由服务端判断。', '有学习五行时，沿用本系与相生邻系；无学习五行时才使用灵根名单。', '发布的战斗参数会用于下一次结算，包括进行中的战斗；不重置冷却与玩家数据。', '停用/回退自建法术禁止新学习，已学法术继续保留；内置法术回退恢复原定义。'] };
}
