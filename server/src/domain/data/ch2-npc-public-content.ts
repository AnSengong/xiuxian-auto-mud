/** C2-40c1: source-backed public SUBJECTS, not replies, known facts or unlocks.
 * Blueprint keys are content identities, never automatically registered runtime NPC ids.
 * Exact people, occurrences, schedules and prices need a later rule-owned projection.
 * This catalogue must not be installed directly as AI known/Knowledge/summary data.
 */
import { CHAPTER2_REMAINING_CAST } from './ch2-npcs.ts';
import { ZONE_NAMES } from './zone-names.ts';

export type PublicSourceColumn = '身份' | '身份 · 地点' | '性格与口头禅' | '知道什么';
export interface Chapter2PublicSource {
  readonly file: 'docs/chapter2/design-v1.md';
  readonly section: 'NPC 总表';
  readonly rowName: string;
  readonly line: number;
  readonly column: PublicSourceColumn;
  /** Only this safe fragment is copied; never copy the complete design row. */
  readonly fragment: string;
}
export interface Chapter2PublicTopic {
  readonly key: string;
  readonly label: string;
  readonly words: readonly string[];
  readonly source: Chapter2PublicSource;
}
export interface Chapter2NpcPublicContent {
  readonly castKey: string;
  readonly scope: 'sect' | 'region';
  readonly kind: 'public-topic-catalogue';
  readonly knowledgeGrant: false;
  readonly topics: readonly Chapter2PublicTopic[];
}
type TopicSpec = readonly [key: string, label: string, words: readonly string[], column: PublicSourceColumn, fragment: string];
function content(castKey: string, line: number, specs: readonly TopicSpec[]): Chapter2NpcPublicContent {
  const blueprint = CHAPTER2_REMAINING_CAST.find(n => n.key === castKey);
  if (!blueprint) throw new Error('public_content_unknown_blueprint:' + castKey);
  const topics = specs.map(([key, label, words, column, fragment]) => Object.freeze({
    key, label, words: Object.freeze([...words]),
    source: Object.freeze({ file: 'docs/chapter2/design-v1.md' as const, section: 'NPC 总表' as const,
      rowName: blueprint.name, line, column, fragment })
  }));
  return Object.freeze({ castKey, scope: blueprint.scope, kind: 'public-topic-catalogue' as const,
    knowledgeGrant: false as const, topics: Object.freeze(topics) });
}

/** Safe source fragments only: absence of a topic is not authorization to infer its answer. */
export const CHAPTER2_NPC_PUBLIC_CONTENT: readonly Chapter2NpcPublicContent[] = Object.freeze([
  content('luyuanzhou', 43, [
    ['outer-contest', '外门小比门道', ['外门小比', '小比', '门道'], '知道什么', '外门小比的门道'],
    ['cultivation', '修炼', ['修炼', '用功', '请教'], '性格与口头禅', '闷头修炼']
  ]),
  content('yezhiqiu', 44, [
    ['town-market', ZONE_NAMES.neighbor + '与坊市门路', [ZONE_NAMES.neighbor, '坊市', '门路'], '知道什么', '和坊市的门路'],
    ['trade', '收货话题', ['收货', '货物', '买卖'], '知道什么', '哪家在收什么货']
  ]),
  content('hanzhao', 46, [
    ['schedule', '排班话题', ['排班', '当值', '安排'], '知道什么', '排班'],
    ['courtesy', '同门礼数', ['师兄', '师弟', '请教'], '性格与口头禅', '师弟有心了。']
  ]),
  content('duheng', 47, [
    ['inner-affairs', '内门人事话题', ['内门', '人事', '变动'], '知道什么', '内门近来的人事变动'],
    ['conversation', '与师兄交谈', ['师兄', '请教', '打听'], '性格与口头禅', '少打听。']
  ]),
  content('wenshuyao', 54, [
    ['main-peak', '主峰', ['主峰', '核心弟子', '见面'], '身份 · 地点', '主峰'],
    ['courtesy', '同门礼数', ['礼数', '多礼', '请教'], '性格与口头禅', '不必多礼。']
  ]),
  content('guisao', 61, [
    ['canteen', '膳堂用饭', ['膳堂', '吃饭', '用饭'], '身份 · 地点', '外门膳堂'],
    ['meal-visits', '用饭见闻话题', ['来客', '用饭时辰', '饭点'], '知道什么', '谁几时没来吃饭']
  ]),
  content('qinsu', 62, [
    ['discipline-affairs', '执法堂事务话题', ['执法堂', '查问', '查访'], '知道什么', '执法堂近来查过谁'],
    ['sect-rules', '门规', ['门规', '规矩', '守规'], '性格与口头禅', '门规']
  ]),
  content('linmu', 63, [
    ['mountain-watch', '守山职责', ['守山', '后山', '禁地边缘'], '身份 · 地点', '守山弟子 · 后山禁地边缘'],
    ['boundary', '边缘止步', ['止步', '往里走', '别往里'], '性格与口头禅', '别往里走了。']
  ]),
  content('huzhanggui', 64, [
    ['market', '坊市买卖', ['坊市', '好货', '买卖'], '性格与口头禅', '好货不等人。'],
    ['materials', '材料买卖话题', ['灵性材料', '材料', '收货'], '知道什么', '灵性材料']
  ]),
  content('laoge', 65, [
    ['herbs', '草药变化话题', ['草药', '枯草', '药材'], '知道什么', '最近哪些草枯了'],
    ['gathering', '采药', ['采药', '山里', '拿够'], '性格与口头禅', '山里的东西，拿够就行。']
  ])
]);

/** Future sect/region config adapters supply bindings; no default Qingyun ids or locations. */
export interface Chapter2PublicContentConfig {
  readonly scope: 'sect' | 'region';
  readonly ownerId: string;
  readonly bindings: Readonly<Record<string, string>>;
}
export interface Chapter2PublicContentRequest {
  readonly scope: 'sect' | 'region';
  readonly ownerId: string;
  readonly npcId: string;
}
export interface Chapter2BoundPublicContent extends Chapter2NpcPublicContent {
  readonly ownerId: string;
  readonly npcId: string;
}
function plainRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}
function id(value: unknown): value is string { return typeof value === 'string' && value.length > 0 && value.trim() === value; }
export function validateChapter2PublicContentConfig(config: Chapter2PublicContentConfig): void {
  if (!plainRecord(config) || Reflect.ownKeys(config).some(k => !['scope', 'ownerId', 'bindings'].includes(String(k))) ||
      !['sect', 'region'].includes(config.scope) || !id(config.ownerId) || !plainRecord(config.bindings)) {
    throw new Error('public_content_config_invalid');
  }
  const used = new Set<string>();
  for (const key of Reflect.ownKeys(config.bindings)) {
    if (typeof key !== 'string') throw new Error('public_content_binding_invalid');
    const item = CHAPTER2_NPC_PUBLIC_CONTENT.find(n => n.castKey === key);
    if (!item) throw new Error('public_content_unknown_cast:' + key);
    if (item.scope !== config.scope) throw new Error('public_content_scope_mismatch:' + key);
    const npcId = config.bindings[key];
    if (!id(npcId) || used.has(npcId)) throw new Error('public_content_binding_invalid:' + key);
    used.add(npcId);
  }
}
/** Ownership is explicit. This is data resolution only, not a Gateway/Knowledge permission grant. */
export function chapter2PublicContentFor(config: Chapter2PublicContentConfig, request: Chapter2PublicContentRequest): Chapter2BoundPublicContent | undefined {
  validateChapter2PublicContentConfig(config);
  if (!plainRecord(request) || Reflect.ownKeys(request).some(k => !['scope', 'ownerId', 'npcId'].includes(String(k))) ||
      request.scope !== config.scope || request.ownerId !== config.ownerId || !id(request.npcId)) return undefined;
  const binding = Object.entries(config.bindings).find(([, npcId]) => npcId === request.npcId);
  if (!binding) return undefined;
  const item = CHAPTER2_NPC_PUBLIC_CONTENT.find(n => n.castKey === binding[0]);
  return item ? Object.freeze({ ...item, ownerId: config.ownerId, npcId: request.npcId }) : undefined;
}
