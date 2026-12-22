/** T-143 / C2：五条固定支线，5+4+4+4+3阶段。
 * 回访只认本批章内交谈凭据，材料由 talk 规则当面扣除；阶段与报酬仍由 advanceQuests 唯一落账。
 * 奖励总量不变：70灵石、引气丹、软甲、抱元诀、干粮、疗伤丹各一份。
 * 不用累计交谈冒充未来回访，不增加历史击杀账或通用条件语言。
 */
import type { QuestLineDef } from '../questline.ts';
import { discoverLocation, killEnemyKey, sideAccepted } from '../quest-judges.ts';
/*
 * ★ T-169（AnSen 2026-10-01：「不是聊着聊着才出来任务么」—— 改成第二次聊天才发）：
 * 五条支线的第 1 级一律 `talkNpc(…, 2)`。第一次搭话只给一句**心事**（`mention`，T-130 的提及通道：
 * 一个会话至多一句、同一人一天至多一次、不写任务簿），第二次才正式托付。
 * ★ T-196 / D-216（AnSen 2026-10-02：「像奇遇一样让玩家做选择」）：第二次搭话不再直接开线 ——
 * 弹一张选择卡（`domain/offer.ts`），玩家点「应下」才进第 1 级（判据 `sideAccepted`）。
 */
import { chapterBeat } from '../chapter1.ts';

/** 接下前已由人物正文交代的办理摘要；只做展示，不新增条件或提前讲后续故事。 */
export const SIDEQUEST_ACCEPTANCE: Readonly<Record<string, readonly string[]>> = {
  sq_huichun: ['先到青云山脚，向石阶青蛇「出手」，带蛇胆回来。', '当面找陈药师「交付蛇胆」；鹰羽随后再办，不必一趟带齐。'],
  sq_tiepu: ['到镇后山林，先向独眼山狼「出手」，再对付成精的野猪。', '两件办妥后找赵铁山「回报山路旧账」。'],
  sq_zhangben: ['亲自去青云山脚、青云山门走一遭。', '回来找周大眼「讲述山门见闻」。'],
  sq_hewan: ['到河湾村，当面找孟禾「询问河灯缘由」。', '回来找沈泊「转告河灯心意」。'],
  sq_daoshi: ['到镇后山林，向独眼山狼「出手」。', '办妥后找玄清子「回来说山狼的事」，回来陪他坐一会儿。']
};

export const SIDEQUEST_LINES: readonly QuestLineDef[] = [
  {
    line: 'sq_huichun', title: '回春堂的药单', stages: [
      { stage: 1, title: '药单', hint: '在「此地人物」找陈药师搭话，问问药单。',
        reached: c => sideAccepted(c.player, 'sq_huichun'),
        mention: { npcId: 'chenyaoshi', line: '"旧商队丢的那批货里，有两味药是补不回来的……"他翻着药单，轻叹一声，没再往下说。' },
        enter: (c) => [{ t: 'epic', text: '【药单·一】回春堂的药单' }, { t: 'sys', text: '陈药师指着失货的药单：“旧商队丢的草药尚可补买，唯独蛇胆与鹰羽须往山上去取。先去青云山脚，斩一条石阶青蛇，带一副蛇胆回来；鹰羽不急，不必一趟带齐。”' + (c?.player.origin === 'apprentice' ? '他认出你是药铺学徒，把旧药单推近了些：“你师父等的那车药，我也记着。这两味先补上，旧账慢慢查。”' : '') }] },
      { stage: 2, title: '取蛇胆', hint: '先到青云山脚，在游历页顶部跟踪本委托后，点当前线索里的按钮向石阶青蛇「出手」。买到蛇胆不能代替这一战。',
        reached: c => killEnemyKey(c.events, c.player.id, 'snake_stone'),
        enter: () => [{ t: 'epic', text: '【药单·二】石阶青蛇已伏诛。收好蛇胆，回去当面交给陈药师。' }] },
      { stage: 3, title: '交蛇胆', hint: '找到陈药师，在「此地人物」点「交付蛇胆」，需蛇胆 ×1。卖掉或丢失了，可找回或买回。先交这一份，再取鹰羽。',
        reached: c => chapterBeat(c.events, c.player, 'herb_snake'),
        reward: { items: ['引气丹'], tags: ['stones_minor'] },
        enter: () => [{ t: 'epic', text: '【药单·三】陈药师收下蛇胆，取出一颗蜡封的引气丹与酬金：“先拿着。再上青云山门，取崖畔灰鹰的一根翎羽来。”' }] },
      { stage: 4, title: '取鹰羽', hint: '到青云山门，在游历页顶部跟踪本委托后，点当前线索里的按钮向崖畔灰鹰「出手」。先前打过的不计这一段，须在交蛇胆后再去取。',
        reached: c => killEnemyKey(c.events, c.player.id, 'hawk_cliff'),
        enter: () => [{ t: 'epic', text: '【药单·四】鹰羽的来路你已摸清。带一根回去，让陈药师补齐药单。' }] },
      { stage: 5, title: '交鹰羽', hint: '找到陈药师，在「此地人物」点「交付鹰羽」，需鹰羽 ×1。缺了可找回或买回。',
        reached: c => chapterBeat(c.events, c.player, 'herb_hawk'), reward: { tags: ['stones_minor'] },
        enter: () => [{ t: 'epic', text: '【药单·五】陈药师收好翎羽，把余下的酬金推了过来：“药单总算补齐了。那车药……不是我们药铺的货，是替山上代订的。订金是我垫的。下回别等伤到站不住再来。”' }] }
    ]
  },
  {
    line: 'sq_tiepu', title: '赵铁山的旧账', stages: [
      { stage: 1, title: '旧账', hint: '在「此地人物」找赵铁山搭话，听他提起山路旧账。',
        reached: c => sideAccepted(c.player, 'sq_tiepu'),
        mention: { npcId: 'zhaotieshan', line: '"那批铁料要是早到半个月……罢了，同你说这些做什么。"他把锤子往铁砧上重重一搁。' },
        enter: () => [{ t: 'epic', text: '【旧账·一】赵铁山的旧账' }, { t: 'sys', text: '赵铁山搁下一柄断剑：“运铁料的伙计在山里被狼和野猪伤过。你若肯去，先收拾了独眼山狼，再寻那头成精的野猪。两件都办妥了，当面回来告诉我；伤重就先去治，别再给我送回一柄断剑。玄清子那老道也惦记那头狼，你一并办了。”' }] },
      /* ★ T-242：补上走法（出镇往南过官道，再往南）—— 与 `data/map-knowledge.QUEST_ROUTE_REVEALS` 逐段对应 */
      { stage: 2, title: '山狼', hint: '出镇往南过官道，再往南进镇后山林，在游历页顶部跟踪本委托后，点当前线索里的按钮向独眼山狼「出手」。',
        reached: c => killEnemyKey(c.events, c.player.id, 'wolf_eyed'),
        enter: () => [{ t: 'epic', text: '【旧账·二】独眼山狼已然倒地。赵铁山提过的另一头，是那只成精的野猪。' }] },
      { stage: 3, title: '野猪', hint: '仍在镇后山林，在游历页顶部跟踪本委托后，点当前线索里的按钮向成精的野猪「出手」。两件都办完再回报。',
        reached: c => killEnemyKey(c.events, c.player.id, 'boar_spirit'),
        enter: () => [{ t: 'epic', text: '【旧账·三】这回撞上的野猪也倒下了。你把经过一一记清，准备回去交代；至于山路往后太不太平，仍要看眼下的动静。' }] },
      { stage: 4, title: '回铁铺', hint: '找到赵铁山，在「此地人物」点「回报山路旧账」。不必交兽皮。',
        reached: c => chapterBeat(c.events, c.player, 'iron_return'),
        reward: { items: ['软甲'], tags: ['stones_minor', 'stones_minor'] },
        enter: () => [{ t: 'epic', text: '【旧账·四】赵铁山听完，从货架上取下一领软甲，连同两份酬金交到你手里：“甲是给你挡爪子的，不是让你觉得自己死不了。”' }] }
    ]
  },
  {
    line: 'sq_zhangben', title: '周大眼的账本', stages: [
      { stage: 1, title: '账本', hint: '在「此地人物」找周大眼搭话，听他说起那些上山的人。',
        reached: c => sideAccepted(c.player, 'sq_zhangben'),
        mention: { npcId: 'zhoudatyan', line: '"这两年往山上去的人，我都记着名字。回来的，没几个。"他拍了拍腰间那本卷了边的账本。' },
        enter: () => [{ t: 'epic', text: '【账本·一】周大眼摊开那本卷边的账本：“我记了几个上山之人的名字。你去山脚、山门走一遭，回来讲讲见闻。书上的道理我不识，那条山路我却认得。”' }] },
      { stage: 2, title: '山脚', hint: '去青云山脚看一眼。早先去过也算；接着要亲自到青云山门。',
        reached: c => discoverLocation(c.player, 'shanxia'),
        enter: () => [{ t: 'epic', text: '【账本·二】山脚石阶的缝隙里，塞着行人求平安的铜钱。那些上山之人后来有无音讯，还得去山门看看。' }] },
      { stage: 3, title: '山门手抄', hint: '亲自前往青云山门，在墙根寻找手抄。以前去过不等于此刻拿到；若正在山门，可在游历页顶部跟踪本委托，再点当前线索里的「四下打量」。',
        reached: c => c.player.loc === 'qingyun_men' && discoverLocation(c.player, 'qingyun_men'),
        reward: { items: ['《抱元诀》'] },
        enter: () => [{ t: 'epic', text: '【账本·三】牌坊内侧的墙根下，压着半册《抱元诀》。你亲手拾起，纸边早已磨毛，入门的几页尚可辨认。书已在手，到静修场所后点「参悟《抱元诀》」即可习得；周大眼还等着你回去讲见闻。' }] },
      { stage: 4, title: '回话', hint: '找到周大眼，在「此地人物」点「讲述山门见闻」。回访不妨碍提前参悟《抱元诀》。',
        reached: c => chapterBeat(c.events, c.player, 'ledger_return'), reward: { tags: ['stones_minor'] },
        enter: () => [{ t: 'epic', text: '【账本·四】周大眼听你说完，把酬金交到你手上：“没有消息，也算你真去看过了。书你留着 —— 我认得的，只是山路。上山的人，我都记在账上。商队出事前几天那一页，有人来撕过。”' }] }
    ]
  },
  {
    line: 'sq_hewan', title: '渡口的河灯', stages: [
      { stage: 1, title: '河灯', hint: '到青蒲渡，在「此地人物」找沈泊搭话。',
        reached: c => sideAccepted(c.player, 'sq_hewan'),
        mention: { npcId: 'shenbo', line: '"河湾村又要放灯了。"他望着水面，半晌没再言语。' },
        enter: () => [{ t: 'epic', text: '【河灯·一】沈泊望着水面：“河湾村又在备灯了。商队出事以后，孟禾就开始放灯。你若顺路，替我问问，那灯是为谁点的。”' }] },
      { stage: 2, title: '河湾村', hint: '沿木牌前往河湾村。早先去过也算，接着要当面询问孟禾。',
        reached: c => discoverLocation(c.player, 'hewan'),
        enter: () => [{ t: 'epic', text: '【河灯·二】河边有人在裁灯纸。这灯是为谁而放，还须向孟禾问个明白。' }] },
      { stage: 3, title: '问灯意', hint: '找到孟禾，在「此地人物」点「询问河灯缘由」。先前闲谈不能代替这次传话。',
        reached: c => chapterBeat(c.events, c.player, 'lamp_ask'), reward: { items: ['干粮', '疗伤丹'] },
        enter: c => [{ t: 'epic', text: '【河灯·三】孟禾说：“我男人是那趟商队的车把式。人是救回来了，可回来以后就不对了，夜里不睡，总盯着南边。我每月十五放一盏灯，让河把他的魂送回来。”' + (c?.player.origin === 'orphan' ? '“老车夫？他跟我男人是一辆车。他跑得快，我男人跑不了。”' : '') + '她递给你一份干粮和一颗疗伤丹：“路上带着，替我把话说清楚。”' }] },
      { stage: 4, title: '传心意', hint: '找到沈泊，在「此地人物」点「转告河灯心意」。',
        reached: c => chapterBeat(c.events, c.player, 'lamp_return'), reward: { tags: ['stones_minor'] },
        enter: () => [{ t: 'epic', text: '【河灯·四】沈泊把缆绳重新收好，付了托你跑腿的酬金：“……她还在放呀。那我这渡口，十五那夜就多等一会儿，等那盏灯过去。”河水照旧东流，这一回，话已带到。' }] }
    ]
  },
  {
    line: 'sq_daoshi', title: '老道士的酒', stages: [
      { stage: 1, title: '酒', hint: '在「此地人物」找玄清子搭话。',
        reached: c => sideAccepted(c.player, 'sq_daoshi'),
        mention: { npcId: 'xuanqingzi', line: '"山林那边，近来夜里总有狼嚎。"他晃了晃空酒壶，似在自言自语。' },
        enter: () => [{ t: 'epic', text: '【酒·一】玄清子把空酒壶倒过来抖了抖：“山林里那头独眼山狼，近来搅得人心不宁。你若顺路除了它，回来陪老道坐一会儿。老赵也在找它，一刀的事，算两份人情。”' }] },
      { stage: 2, title: '山狼', hint: '出镇往南过官道，再往南进镇后山林，在游历页顶部跟踪本委托后，点当前线索里的按钮向独眼山狼「出手」。可与赵铁山的山狼段一起办。',
        reached: c => killEnemyKey(c.events, c.player.id, 'wolf_eyed'),
        enter: () => [{ t: 'epic', text: '【酒·二】这回撞上的独眼山狼已被你打倒。回去同玄清子说一声便是，不必再另寻一头。' }] },
      { stage: 3, title: '回来喝酒', hint: '找到玄清子，在「此地人物」点「回来说山狼的事」。',
        reached: c => chapterBeat(c.events, c.player, 'wine_return'), reward: { tags: ['stones_minor', 'relation_warmth'] },
        enter: () => [{ t: 'epic', text: '【酒·三】玄清子温了一壶酒，给你留出一碗，又把酬金交到你手上：“你回来得比老道想的稳当。坐一会儿吧，山又不会跑。山上有些东西，是靠封压着的。封松了，山下先遭殃。”' }] }
    ]
  }
];
