/** C4：当事人确知的章节事实，只读投影，不写Knowledge、不传播私人经历。 */
import type { Player } from '../domain/types.ts';
import { hasMortalArt } from '../domain/chapter1.ts';
import { WENXIN_WISHES } from '../domain/data/chapter1.ts';
import { stageOf } from '../domain/questline.ts';
import { chapterPolicy, type ChapterPolicy } from './chapter-guard.ts';

export const CHAPTER_CUE_MAX_ITEMS = 2;
export const CHAPTER_CUE_MAX_CHARS = 60;
export interface ChapterCue { source: 'martial' | 'case_report' | 'heart' | 'bridge' | 'story' | 'town_gazette' | 'sect_affair' | 'global_pulse'; text: string }

export function chapterCueOf(player: Player, npcId: string, policy: ChapterPolicy = chapterPolicy(player, npcId, '')): ChapterCue[] {
  const c = player.flags.chapter1;
  const result: ChapterCue[] = [];
  // martial只能经在场赵铁山授业写入；caseReported只能经掌柜现场回报写入。
  if (npcId === 'zhaotieshan' && hasMortalArt(player)) {
    result.push({ source: 'martial', text: '你亲自教过这名玩家《守身三式》，可回应授业；不由此推断他的仙法师承。' });
  }
  if (npcId === 'wangzhanggui' && c?.caseReported) {
    result.push({ source: 'case_report', text: '这名玩家已当面回报：黑风寨受雇拦车，箱封未动却空了；未查深前不说封材，未知的事不编。' });
  }
  if (npcId === 'wangzhanggui' && c?.caseReported && c.caseDeep) {
    result[0] = { source: 'case_report', text: '你当面告知：那是山上订的封材，未开箱却空了，不像凡人所为，山上没人来问；不谈签收单。' };
  }
  if (npcId === 'zhoudatyan' && c?.mainBeasts) result.push({ source: 'case_report', text: '你认识山林的箱角拖痕与兽尸。只说自己见过的，不知道雇主、封材与山上隐情。' });
  if (npcId === 'xuanqingzi' && c?.seal && c.caseDeep) result.push({ source: 'case_report', text: '你知道山上靠封压着东西。只劝别追问，不谈雇主、封材、签收与李慕白下山原因。' });
  if (npcId === 'limubai' && player.flags.taught === true && c?.oralSource === 'limubai' && stageOf(player) < 6) {
    result.push({ source: 'martial', text: player.arts.includes('yin_qi_jue')
      ? '你亲自教过眼前这人口述口诀，也已向他报过名：李慕白。他已参悟口诀，可以自行修炼。'
      : '你亲自教过眼前这人口述口诀，也已向他报过名：李慕白。口诀须先参悟，再自行修炼。' });
  }
  if (npcId === 'limubai' && c?.mainBox && c.caseReported) result.push({ source: 'case_report', text: '你在那夜斩绳救过人，追匪入林。仅可说自己所做；不解释下山缘由，不说签收与封材。' });
  /* ★ T-226：M7-05「往北去」那句桥 —— 打字问话走 AI 时不再另推一行白描（它会排在回答之前），改由他顺口说 */
  if (npcId === 'limubai' && player.flags.taught === true && stageOf(player) >= 6) result.push({ source: 'bridge', text: c?.oralSource === 'limubai'
    ? '你教过这人口诀、报过名李慕白；他已入炼气。可指一句：往北去，山上有收人的地方。'
    : '这人已入炼气。可顺口指一句：往北去，山上有收人的地方。' });
  if (npcId === 'kaohe_zhanglao' && c?.wish) {
    result.push({ source: 'heart', text: '这名玩家在你当面问心时回答：' + WENXIN_WISHES[c.wish].answer + '这只代表当时回答。' });
  }
  const story: ChapterCue[] = (policy.disclosures ?? []).map(d => ({ source: 'story', text: d.text + '只可原样复述此事实，不推断人物身份或冒认亲历。' }));
  return [...story, ...result].slice(0, CHAPTER_CUE_MAX_ITEMS).map((cue) => ({ ...cue, text: Array.from(cue.text).slice(0, CHAPTER_CUE_MAX_CHARS).join('') }));
}
