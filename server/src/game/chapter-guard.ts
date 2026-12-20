/** T-216：派发时冻结的剧情边界。AI 文本只可被丢弃，不可写故事标记。 */
import type { Player } from '../domain/types.ts';
import { storyDisclosuresFor, STORY_DISCLOSURE_TOPICS, type StoryDisclosure } from '../domain/story-disclosure.ts';
export interface ChapterPolicy { npcId: string; reported: boolean; deep: boolean; plotQuestion: boolean; disclosures?: readonly StoryDisclosure[] }
const PLOT = /商队|旧案|药箱|封条|封材|封印|雇主|签收|下山.*为什么|为什么.*下山/;
export function chapterPolicy(p: Player, npcId: string, question: string): ChapterPolicy {
  return Object.freeze({ npcId, reported: p.flags.chapter1?.caseReported === true, deep: p.flags.chapter1?.caseDeep === true, plotQuestion: PLOT.test(question), disclosures: storyDisclosuresFor(p, npcId) });
}
export function chapterEvasion(npcId: string): string {
  return ({ zhoudatyan: '“我认得的是脚印，别的不认得。”', xuanqingzi: '“山上的事……莫问。”', kaohe_zhanglao: '“入门之后，再说。”', limubai: '“人救下了。剩下的，不归我管。”', wangzhanggui: '“账还没对明白。你亲自去看，回来再说。”' } as Record<string, string>)[npcId] ?? '“那是王掌柜的货，你问他。”';
}
export function chapterSpoiler(policy: ChapterPolicy, raw: unknown): boolean {
  if (typeof raw !== 'string') return false;
  const normalize = (s: string) => s.normalize('NFKC').replace(/[\s\p{P}\p{S}\p{Cf}\p{Mn}\p{Cc}]/gu, '');
  let t = normalize(raw);
  // 二章谜底始终封住；宁守拙的全知不能成为闲聊中的剧情旁路。
  if (/签收单|签收的单|我签收|宁守拙.*签收|李慕白.*为了.*下山|下山是为了|封着的(?:是|乃)/.test(t)) return true;
  if (/食灵之物|开山祖师.*封|宗主.*闭关.*(?:封印|压封)|雇主(?:叫|姓|名叫)/.test(t)) return true;
  if (/青(?:布)?鞋.*(?:就是|名叫|姓)|(?:那人|雇主).*(?:韩照|宁守拙)|宁守拙.*(?:独自|修为|维持封印)|韩照.*(?:坦白|截货|领材)/.test(t)) return true;
  // Only complete, rule-owned statements may bypass old keyword gates. Never mask the whole topic.
  const original = t;
  for (const d of policy.disclosures ?? []) t = t.split(normalize(d.text)).join('');
  for (const pattern of Object.values(STORY_DISCLOSURE_TOPICS)) if (pattern.test(t)) return true;
  if (Object.values(STORY_DISCLOSURE_TOPICS).some(p => p.test(original)) && /(?:你|我).*(?:上次|上回|一起|亲眼|亲自|记得你)/.test(original)) return true;
  if (policy.npcId === 'kaohe_zhanglao' && /封材|封印|雇主|受雇|药性.*空|不是凡人/.test(t)) return true;
  // ★ T-226：李慕白接 AI 后，当年比剑的对手是谁仍是第一章悬念（CHAPTER1-NARRATIVE-DESIGN §5）；模型编出来的一律丢弃。
  if (policy.npcId === 'limubai' && /(?:输给|败给|败于|输与)(?!半招)|与我比剑的(?:是|乃)|和我比剑的(?:是|乃)|那人(?:叫|姓|名叫|是我)/.test(t)) return true;
  if (!policy.deep && /封材|封印|封压|不是凡人|非凡人|不会是凡人|山上(?:订|知情|没人|没有人|无人)|替山上(?:代订|运)/.test(t)) return true;
  if (!policy.reported && /雇主|受雇|雇他们|雇了|空了|抽空|抽走灵|灵性.*(?:尽失|失去)|封条.*(?:未动|没动).*空/.test(t)) return true;
  // 私人佐证只有原当事人可谈。别的 NPC 不因玩家拿到某线索而凭空知道。
  if (!['wangzhanggui', 'limubai'].includes(policy.npcId) && /雇主|受雇|雇他们/.test(t)) return true;
  if (!['wangzhanggui', 'chenyaoshi'].includes(policy.npcId) && /封材|山上订/.test(t)) return true;
  if (!['wangzhanggui', 'zhoudatyan', 'qiaofu'].includes(policy.npcId) && /干瘪.*兽尸|兽尸.*干瘪/.test(t)) return true;
  if (/你(?:救过|背过).*猎户|你拿过.*弓|你.*(?:讨水|喝过.*水)|你.*封灵石匣/.test(t)) return true;
  return false;
}
/** Persisted summaries/self-facts cannot inherit one listener's temporary disclosure rights. */
export function strictChapterPolicy(policy: ChapterPolicy): ChapterPolicy {
  return Object.freeze({ ...policy, reported: false, deep: false, disclosures: Object.freeze([]) });
}

/** Remove unauthorized contextual strings before relevance/limits/rendering; never mutate inputs. */
export function filterChapterContext<T>(value: T, policy: ChapterPolicy): T {
  const visit = (x: unknown): unknown => {
    if (typeof x === 'string') return chapterSpoiler(policy, x) ? '' : x;
    if (Array.isArray(x)) return x.map(visit).filter(v => v !== undefined && v !== '');
    if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k,v]) => [k,visit(v)]).filter(([,v]) => v !== undefined));
    return x;
  };
  return visit(value) as T;
}
export function guardChapterReply(policy: ChapterPolicy, raw: unknown, fallback: string): string {
  if (chapterSpoiler(policy, raw)) return chapterEvasion(policy.npcId);
  return typeof raw === 'string' && raw.trim() ? raw : policy.plotQuestion ? chapterEvasion(policy.npcId) : fallback;
}
