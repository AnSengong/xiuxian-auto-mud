import { LEGACY_STORY_TEXT_ENABLED as storyEnabled } from '../shared/config.ts';
/** T-216：封材旧案的私人叙事。只写故事标记，不改任务、结算或随机流。 */
import type { Player, GameState, GameEvent } from './types.ts';
import { rootOf } from './store.ts';
import { bridgeCommissionNote } from './story-bridge.ts';

export const STORY_TRUE_FLAGS = ['mainBeasts', 'mainBox', 'hired', 'seal', 'withered', 'caseDeep', 'savedHunter', 'tookBow', 'drankWater', 'firstCultivated'] as const;
export const FAREWELL_SENDERS = ['menghe', 'chenyaoshi', 'hunter', 'herbalist', 'zhaotieshan', 'wangzhanggui'] as const;
export type FarewellSender = typeof FAREWELL_SENDERS[number];
export const FAREWELL_PEOPLE = ['wangzhanggui', 'zhaotieshan', 'chenyaoshi', 'xuanqingzi'] as const;
export function supportCount(p: Player): number {
  const c = p.flags.chapter1;
  return Number(c?.hired === true) + Number(c?.seal === true) + Number(c?.withered === true);
}
export const CASE_DEEP_TEXT = '“够了，你查到的比我敢想的多。那几箱不是药，是封材，山上订的，我替他们运。箱子没开，里头却空了——能做这种事的，不会是凡人。”掌柜看了一眼门外。“出了这么大的事，山上一个人都没下来问过。你上山，替我问一句：为什么没有人下来。”';
const ORIGIN_TRACE: Readonly<Record<string, string>> = {
  escort: '车辕下有一道镖局暗记，只刻了一半——“勿战，快退”。刻它的人当时就知道，这不是寻常劫道。',
  apprentice: '你捻起一撮枯药。这是师父订的那批货的样子，药性却空得像被什么吸干了。再好的药材，也不会自己枯成这样。',
  castout: '箱缝里夹着一撮符灰，灰里留着半个“封”字的笔锋。破观的老道士曾在最角落的经卷里给你看过一眼，叫你别学。',
  orphan: '沟里躺着一只车铃，和老车夫留给你的那只是一对。铃舌被布条缠死了——有人不想让它响。',
  hunter: '你蹲下看那几只野兽。脖颈上没有齿痕，爪子也是干净的——不是被别的野物咬死的。你爹说过，林子静得不对的时候，就是有比野兽更凶的东西来过。',
  scholar: '药箱封条上的字，你认得。这一车的药单是你誊的，箱上每一味药名都对得上，可箱里的药，连一味的样子都认不出了。',
  fisher: '车辙往南拐进了一条小路，那是去你家渡口的旧路。路边泥里有一枚铜板，和那人塞给你的那两枚是同一年的钱。',
  peddler: '车辙旁有一道窄窄的担子印，和你爹挑货走的那条小路是同一条。你爹那天绕开的，就是这里。'
};
export function mainProofText(p: Player, which: 'beasts' | 'box', strengthened = false): string {
  if (which === 'beasts') return '一截断枝落在草里，切面平得像尺量过；泥里两道箱角拖痕往深处去。拖痕尽头，几只野兽躺在那儿，皮毛完好，却干瘪得像被抽走了什么。没有血，连苍蝇都不落。' + (strengthened ? '附近又多了几具，周大眼说比前几天还多。' : '') + '\n【线索】林中断枝、箱角拖痕与干瘪的兽尸。';
  return '旧车辕边，捆人的绳子是从中间齐齐斩断的——有人在这里救过人。槐树上钉着两枚新断的铜钱。草里翻出一只蓝线封口的药箱，封条完好，里头的药材却枯成了灰。车辕下的泥里压着半个布鞋印，青布面子，底上没沾多少泥——不像走过这段烂路的人。\n' + (ORIGIN_TRACE[p.origin] ?? '') + '\n【线索】绳断，人获救；箱封未动，药性却尽失。';
}

/** 药铺学徒的称呼随玩家性别：男「小哥」、女「姑娘」；旧档没有性别时不带性别（「回春堂的人」）。只改称呼，不影响任何规则 */
export function apprenticeAddress(p: Player): string {
  const g = p.flags.demographics?.gender;
  return g === '男' ? '小哥' : g === '女' ? '姑娘' : '人';
}
const FIRST_WANG: Readonly<Record<string, (p: Player) => string>> = {
  escort: () => '“镖局的人？……他们不说，我也不好替他们说。你自己去看吧。”',
  apprentice: p => '“回春堂的' + apprenticeAddress(p) + '？你师父……还在等那车药吧。”',
  castout: () => '“破观来的？……那夜你走的是官道？坐，慢慢说。”',
  orphan: () => '“是老车夫家那孩子……他走得急。你想问什么，我知道的不多，都告诉你。”',
  hunter: () => '“老猎户家的？……你爹那几天也来过，坐在角落里一句话不说，喝完酒就走了。”',
  scholar: () => '“替回春堂抄账的那位？你那手字，陈药师夸过好几回。那车药的单子……是你写的吧。”',
  fisher: () => '“渡口来的？那趟商队就是在你们那儿上的岸。你见过他们，对不对？”',
  peddler: () => '“货郎家的？你爹那天运气好。可运气这东西，也不是白给的。坐，我给你下碗面。”'
};
const FAREWELL: Readonly<Record<string, string>> = {
  wangzhanggui: '“要走了？走之前再吃碗面。”', zhaotieshan: '“剑别老拔。能不拔，就是本事。”',
  chenyaoshi: '“山上的丹，比我这儿的好。可别忘了怎么认草。”', xuanqingzi: '“上去了，替贫道看看，那山门还是不是当年那个样。”'
};
export function firstChapterGreeting(p: Player, npc: string, seen: number): string | null {
  if (!storyEnabled) return null;
  if (npc === 'wangzhanggui' && seen === 1 && !p.flags.chapter1?.caseReported) return FIRST_WANG[p.origin]?.(p) ?? null;
  if (npc === 'zhaotieshan' && seen === 1 && p.origin === 'escort') return '“镖局那几个，都在我这儿打过刀。出了镇，先学会活着回来。”';
  return null;
}
/** 在计数之后、社交与 AI 之前调用。每句告别每个人只说一次。 */
export function chapterStoryTalk(p: Player, npc: string): string | null {
  const c = p.flags.chapter1;
  if (npc === 'wangzhanggui' && c?.caseReported && !c.caseDeep) {
    if (supportCount(p) >= 2) { p.flags.chapter1 = { ...c, caseDeep: true }; return CASE_DEEP_TEXT; }
    if ((p.quests.qiuxian ?? 0) < 6) return '“再多的，我也只是猜。你上山，自己去问。”';
  }
  if ((p.quests.qiuxian ?? 0) >= 6 && (p.quests.qiuxian ?? 0) < 7 && FAREWELL[npc] && !c?.farewellHeard?.includes(npc as typeof FAREWELL_PEOPLE[number])) {
    p.flags.chapter1 = { ...p.flags.chapter1, farewellHeard: [...(c?.farewellHeard ?? []), npc as typeof FAREWELL_PEOPLE[number]] };
    return FAREWELL[npc]!;
  }
  return null;
}
export function farewellText(p: Player): string {
  const c = p.flags.chapter1 ?? {};
  const deep = c.caseReported === true && supportCount(p) >= 2;
  const sender: typeof FAREWELL_SENDERS[number] = (p.quests.sq_hewan ?? 0) >= 4 ? 'menghe'
    : (p.quests.sq_huichun ?? 0) >= 5 ? 'chenyaoshi' : c.savedHunter ? 'hunter' : c.drankWater ? 'herbalist'
    : (p.quests.sq_daoshi ?? 0) >= 3 || (p.quests.sq_tiepu ?? 0) >= 4 ? 'zhaotieshan' : 'wangzhanggui';
  const tokens = {
    menghe: '孟禾托沈泊捎来一盏没点的河灯：“到了山上，若看得见南边，替我看一眼。”',
    chenyaoshi: '陈药师包了一小包药。' + (p.origin === 'apprentice' ? '“师父说，账划掉了，你也别记着。”' : '“那车药的账，我今天划掉了。”'),
    hunter: '那位猎户捎来一串风干的兽脯：“那天的三十里，我记着。”',
    herbalist: '望云坡的药农送来一包晒干的草药：“山路小心。”',
    zhaotieshan: '赵铁山捎来一根新打的缝甲针：“软甲破了自己缝，山上没人替你缝。”', wangzhanggui: ''
  };
  p.flags.chapter1 = { ...c, ...(deep ? { caseDeep: true as const } : {}), farewellSender: sender };
  return '“名我记下了。上去走一趟，成不成，台上见。”江砚写下你的名字。\n“山下有人托我带东西给你。规矩上不许带，我只当没看见。”\n包裹里是一件王掌柜缝补过的旧布衣和一张字条。' + (deep && !c.caseDeep ? '\n字条先写明：那几箱不是药，是山上订的封材。箱子没开，里面却空了，这不会是凡人能做的事。' : '')
    + '\n字条上写着：' + (deep ? '“出了这么大的事，山上为什么没有人下来——替我问。问到了，也不必回来告诉我。”' : '“山高路远，仙凡路隔。保重，不必再回。”') + (tokens[sender] ? '\n' + tokens[sender] : '');
}
export function heartEcho(p: Player): string {
  const c = p.flags.chapter1;
  return c?.caseDeep ? '“你路上看见的东西，入门之后，莫与旁人说。”'
    : c?.tookBow ? '“你拿过别人的弓。记住那道目光。”'
    : (p.quests.sq_hewan ?? 0) >= 4 ? '“你替人传过一句话。山上的话，比山下难传。”'
    : c?.savedHunter || c?.drankWater ? '“山下有人惦记你。这是好事，也是牵挂。”' : '“你身上还带着山下的风尘。慢慢洗。”';
}
export function pillScene(p: Player): string {
  const root = rootOf(p);
  const name = root.name;
  const reveal = root.cult >= 1.15 ? '你早知道自己是' + name + '。可直到此刻，那些光一齐朝你涌来，你才明白这个名字是什么意思。'
    : root.cult >= 1 ? '你早知道自己是' + name + '。有一种颜色的光向你靠得最近，在你指尖上转了一圈——原来它是这个颜色。'
    : '你早知道自己是' + name + '，也知道别人怎么说它。只有稀稀落落几点光肯靠近你。但它们来了。';
  const remembered = [p.flags.chapter1?.mainBeasts ? '林子里那些干瘪的兽尸' : '', p.flags.chapter1?.mainBox ? '官道上那只空了的药箱' : ''].filter(Boolean);
  return '丹药入腹，先是一线凉，继而是烧。\n那层纸破了。气沉进丹田的一瞬，你听见三丈外落叶触地的轻响，看见空气里浮着的、萤火一样的青光。\n它们一直都在。只是从前的你，看不见。\n' + reveal + (remembered.length ? '\n你忽然想起' + remembered.join('，和') + '——它们里面，是不是也曾有过这样的光？' : '') + '\n睁开眼，你已不是昨日那个你。\n【境界】炼气一层 · 从此能见天地灵气。';
}
export function noteEncounterStory(p: Player, id: string, choice: number, events: GameEvent[]): void {
  let key: typeof STORY_TRUE_FLAGS[number] | undefined;
  if (id === 'enc_bandit_ambush') key = 'hired';
  if (id === 'enc_sealed_box' && choice < 2) key = 'seal';
  if (id === 'enc_abandoned_cart' && choice === 0) key = 'withered';
  if (id === 'enc_old_hunter' && choice === 1) key = 'savedHunter';
  if (id === 'enc_old_hunter' && choice === 2) key = 'tookBow';
  if (id === 'enc_herb_patch' && choice === 0) key = 'drankWater';
  if (key) p.flags.chapter1 = { ...p.flags.chapter1, [key]: true };
  if (storyEnabled && id === 'enc_pomeao_elder' && choice === 0) {
    const line = events.findLast(e => e.actor === p.id && e.memo && e.t === 'sys');
    if (line) line.text += '老人敲膝的手停了一下：“这庙底下，压着东西。你别在这儿久留。”' + (p.origin === 'castout' ? '“你身上，有破观的香灰味。”' : '');
  }
}
export function shadowScene(state: GameState, events: GameEvent[], deep: boolean): void {
  const p = state.player;
  const count = p.flags.chapter1?.shadowSeen ?? 0;
  if (!deep || p.flags.encounter || (p.quests.qiuxian ?? 0) >= 11 || !['shanlin', 'pomeao', 'guandao'].includes(p.loc) || ![11, 0, 1, 2].includes(state.world.hour) || count >= 2 || (count === 1 && p.realm < 1)) return;
  const line = events.findLast(e => e.actor === p.id && e.audience === 'self' && e.t === 'sys');
  if (!line) return;
  p.flags.chapter1 = { ...p.flags.chapter1, shadowSeen: count + 1 };
  if (storyEnabled) line.text += '\n' + (count === 0 ? '你忽然觉得，林子里有什么在看你。回头，什么都没有。风停了。' : '这一回你看见了——不是影子，是一片没有光的地方。空气里那些青色的光点，都绕着它走。');
}

/** 一个场景一个屏幕段落。权威事件、凭据与奖励全部保留，只把其余行分流进手记。 */
export function collapseChapterScene(p: Player, events: GameEvent[]): void {
  const own = events.filter(e => e.actor === p.id && !e.presentation && !e.othersOnly && e.audience !== 'world' && e.audience !== 'scene' && !e.journalOnly);
  const anchor = own.find(e => e.chapterScene && (e.t === 'say' || e.t === 'epic')) ?? own.find(e => e.chapterScene);
  if (!anchor) return;
  const text = own.map(e => e.text).join('\n');
  for (const e of own) { e.journalOnly = true; e.memo = true; }
  events.push({ t: anchor.t, text, loc: p.loc, actor: p.id, audience: 'self', memo: true,
    chapterScene: true, ...(anchor.npcId ? { npcId: anchor.npcId } : {}), ...(anchor.speaker ? { speaker: anchor.speaker } : {}) });
}

export function commissionStoryPrefix(p: Player, location: string): string {
  if (!storyEnabled) return '';
  return commissionBaseText(p, location) + bridgeCommissionNote(p, location);
}
function commissionBaseText(p: Player, location: string): string {
  if (['guandao', 'dongyi'].includes(location)) return p.flags.chapter1?.caseReported ? '你敢查那件事，帮我跑这一趟想必也不怕。' : '白天走一趟就行，天黑前回来。';
  if (['shanlin', 'pomeao'].includes(location)) return p.flags.chapter1?.caseReported
    ? p.flags.chapter1.mainBeasts ? '查过旧案也别大意。小心些。' : '林子里最近不太平。小心些。'
    : '林子里最近不太平，有人探一趟就好。';
  return '';
}
