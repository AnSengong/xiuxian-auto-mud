/**
 * STORY-THREAD-B7：单独触发的**支线**（三拍）。方案见 docs/story-overview-20261104/09 §六。
 *
 * 一条支线 = 开启条件 + 三拍（每拍一位 NPC 开口）+ 完结后的一句回响。
 * 机制刻意做小：不给数值奖励、不推进主线、不改任何既有任务；只让"一个人的故事"在三次相遇里讲完，
 * 最后一拍必须把玩家引回一个主线人物或地点（"回头收钩"）。
 *
 * 纪律：
 * · 拍与拍之间至少隔一个世界日（一轮一事，不扎堆）；
 * · 每拍的 `pointer` 点名下一位 NPC（任务页"下一步"据此生成，缺人时回退到 `fallback`）；
 * · 台词只写"看见了什么 / 他想要什么"，不揭 canon 底牌（母题词汇表；幕后雇主、封印本体、半招详情不碰）。
 */

export interface ThreadCond {
  /** 第一章旧案已报 */
  caseReported?: true;
  /** 第一章旧案已讲透（王掌柜主线那一拍说完）或主线已走到出镇：支线不抢主线对话 */
  caseSettled?: true;
  /** 与某人的关系分 ≥ n（同话题表的"熟人"口径） */
  relationMin?: { npcId: string; score: number };
  /** 开启那一拍必须发生在夜里（亥子丑寅） */
  night?: true;
  /** 玩家境界段（筑基起；炼气不填） */
  stage?: 'foundation' | 'golden' | 'nascent' | 'spirit';
  /** 第二章进度（`p.quests.ch2`）至少到第 n 级 */
  chapter2Min?: number;
  /** 持有主线线头（见 `data/story-bridges.ts`） */
  bridge?: string;
  /** 持有线头且点名的人已经对他说过 */
  bridgeSaid?: string;
}

export interface ThreadBeat {
  /** 这一拍由谁开口 */
  npcId: string;
  /** 他说的话（已含引号；可带一句动作白描） */
  line: string;
  /** 说完后，任务页"下一步"显示什么（点名下一位）；最后一拍写收钩句，作手记 */
  pointer: string;
  /** 下一位找不到时的补救一句 */
  fallback: string;
}

export interface SideThreadDef {
  id: string;
  title: string;
  cond: ThreadCond;
  beats: readonly [ThreadBeat, ThreadBeat, ThreadBeat];
  echo: { npcId: string; line: string };
  /** 没有随机也能走通的入口说明（文字） */
  stablePath: string;
  /** 呼应哪个母题 / 伏笔（文字，作者自检用） */
  mainTie: string;
}

export const SIDE_THREADS: readonly SideThreadDef[] = Object.freeze([
  {
    id: 'thread_wang_empty_ledger', title: '王掌柜的空账',
    cond: { caseReported: true, caseSettled: true, relationMin: { npcId: 'wangzhanggui', score: 4 }, night: true },
    beats: [
      { npcId: 'wangzhanggui',
        line: '“你还没睡？”他没抬头，手里的账翻过去一页，又翻回来，“有一笔数，我对了三遍，三遍都不一样。……你要是顺路过药铺，替我问问陈药师，去年秋天他订的那批药，到底是多少斤。”',
        pointer: '王掌柜的账对不上。他想知道去年秋天陈药师订的那批药到底是多少斤——去药铺问陈药师。',
        fallback: '陈药师不在铺里时，去酒肆问王掌柜他的去向。' },
      { npcId: 'chenyaoshi',
        line: '“掌柜问你的？”他停下药碾子，“订的八十斤。到的时候箱子是满的，称出来七十一。我当时没吭声，人救回来就好，货……算了。”他低头把药末拢了拢，“你回去告诉他，我不是怕他算，是怕算清楚了，睡不着。”',
        pointer: '陈药师说订了八十斤，称出来只有七十一。回酒肆告诉王掌柜。',
        fallback: '王掌柜夜里总在酒肆对账，晚些再去。' },
      { npcId: 'wangzhanggui',
        line: '“七十一。”他把这个数写在账页边上，笔尖顿了顿，“差九斤。九斤药不值几个钱，可我这一页上，差的也是九。”他合上账，“有些账，对不上，才说明有人在该动手的地方动了手。……你往后上了山，哪家的封条印跟我这页边上画的这个对得上，回来告诉我一声。”',
        pointer: '王掌柜的账差了九，陈药师的药也差了九。他托你：往后在山上见到和他账页边上相同的封条印，回来告诉他。',
        fallback: '' }
    ],
    echo: { npcId: 'wangzhanggui', line: '“那页账我一直没撕。”他没看你，“路上见着那个印，别声张。”' },
    stablePath: '第一章旧案回报与第二章阶段 3 的封材线索本就给出"封材被截"，本支线只是同一件事的另一个人的账。',
    mainTie: '封材被截（货账缺口）；封条印（08 母题词汇表）'
  },
  {
    id: 'thread_hesi_stone_box', title: '何四搬过的石匣',
    cond: { chapter2Min: 3, bridge: 'bridge_sealed_box' },
    beats: [
      { npcId: 'hesi',
        line: '“你上回说的那只匣子，封纹描给我听听。”他挠了挠后脑勺，“我好像搬过一只——当杂役那年，往后山搬的。沉得很，没人敢问里头是什么。……藏经阁的沈青禾管搬运旧册，你问她，后山那年的搬运记还在不在。”',
        pointer: '何四说他当杂役那年往后山搬过一只沉匣。去藏经阁问沈青禾，那年的搬运记还在不在。',
        fallback: '沈青禾不在时，藏经阁外间的值守也能翻旧册。' },
      { npcId: 'shenqinghe',
        line: '“搬运记？”她翻了很久，指给你看一页，“这页被裁了。裁得很齐，像是拿尺子比着裁的。”她把册子合上，声音很低，“旁边页上，还记着那天一共搬了几样。……你去告诉何四，我没问他别的。”',
        pointer: '沈青禾翻出了搬运记，其中一页被人裁走了。回去告诉何四。',
        fallback: '何四平日在药园附近，晚些再去。' },
      { npcId: 'hesi',
        line: '“裁了。”他沉默了一会儿，“我搬的那只，后来没人再提过。你别往上报，我还想在这儿待着。”他抬眼看你，“但那种封纹，器房的鲁铁认得。你要真想弄清，去问他——别说是我说的。”',
        pointer: '何四认下了那只石匣，求你别往上报。他说器房的鲁铁认得那种封纹，要问就去问他。',
        fallback: '' }
    ],
    echo: { npcId: 'hesi', line: '“你没往上报。”他把木板靠在墙边，没多说，“谢了。”' },
    stablePath: '第二章阶段 3「残图上的旧地名」与阶段 6「器房留样」已给出封材用途与器房线。',
    mainTie: '石匣接线（盘点 A-13）；封纹'
  },
  {
    id: 'thread_laoge_prints', title: '谷口的脚印',
    cond: { stage: 'foundation', bridgeSaid: 'bridge_eye_valley' },
    beats: [
      { npcId: 'laoge',
        line: '“我后来又去谷口看了一回。”他搓着手，“脚印隔三天换一拨新的，从不踩在老印子上。山里人没这规矩，踩着踩着就叠了。……你要是路过林子，问问周大眼，他夜里在林子边上走，兴许见过人往哪儿拐。”',
        pointer: '老葛说谷口的脚印隔几天换一拨，从不叠在旧印上。去林子里问猎户周大眼，他夜里在林边走。',
        fallback: '周大眼常在山林一带走动，找不到就去酒肆问王掌柜。' },
      { npcId: 'zhoudatyan',
        line: '“菱格鞋？”他眯起那双大眼睛，“见过。夜里在林边折回去的那个，鞋跟往左磨偏，走路不出声。不是山里人，也不像是宗门的人——宗门的人走路带风。”他啐了一口，“你回去告诉老葛，我没看清脸。”',
        pointer: '周大眼见过那个穿菱格鞋的人，夜里在林边折回，没看清脸。回苍岭山脚告诉老葛。',
        fallback: '老葛白天多在山脚采药。' },
      { npcId: 'laoge',
        line: '“没看清脸，好。”他点点头，“看清了反而是麻烦。……往后你在谷里碰上穿菱格鞋的，别问他是谁，看他往哪边使劲。”他想了想，“山上藏经阁的严老收着些旧手札，筑基以后他肯多给你看几页。”',
        pointer: '老葛叫你以后别追问穿菱格鞋的人是谁，只看他往哪边使劲；真想弄清，去山上藏经阁找严老看旧手札。',
        fallback: '' }
    ],
    echo: { npcId: 'laoge', line: '“谷口那串印子，又换新的了。”他望着山口，“我还是照旧去看。”' },
    stablePath: '筑基后藏经阁严老处的旧手札（固定入口）。',
    mainTie: '灵眼被人动过（寻四眼 · 谷心）'
  },
  {
    id: 'thread_lamp_ledger', title: '借灯簿上的名字',
    cond: { stage: 'golden', bridgeSaid: 'bridge_lamp_stranger' },
    beats: [
      { npcId: 'shoudeng',
        line: '“你问过那盏灯。”他剪了剪灯芯，头也不抬，“渡劫台的褚叔夜有本《借灯簿》，渡过的、没回来的，名字都在上头。你去翻翻，有一页，我这辈子翻不开。”',
        pointer: '守灯人说，渡劫台褚叔夜的《借灯簿》里有一页他翻不开。去渡劫台找褚叔夜。',
        fallback: '褚叔夜平日在渡劫台，不在时守灯人也肯再说一句。' },
      { npcId: 'chushuye',
        line: '“借灯簿？”他用右手托着左手翻开，“你要看哪一页……有一页，名字旁边没画空灯，画的是一盏亮着的。”他指给你看，“不是渡劫的人，是当年替宗门守后山的人。没渡过劫，也没‘没回来’。……这页我不让别人看，你例外。回去告诉守灯人，他等的就是这一句。”',
        pointer: '褚叔夜翻出《借灯簿》里一页：名字旁边画着一盏亮着的灯，那是当年替宗门守后山的人。回借雷坡告诉守灯人。',
        fallback: '守灯人守在借雷坡，晚些再去。' },
      { npcId: 'shoudeng',
        line: '“亮着的。”他把灯芯放回去，很久没说话，“亮着的灯，说明人还在。……这事我只知道到这儿。主峰大殿里那位，比我知道得多——可他肯不肯说，是另一回事。”他看了你一眼，“你自己的灯，别点得太急。”',
        pointer: '守灯人听完，只说"亮着的灯，说明人还在"。关于那个守后山的人，他让你去主峰大殿问宗主——肯不肯说，要看宗主。',
        fallback: '' }
    ],
    echo: { npcId: 'shoudeng', line: '“那盏灯，我又剪了一回。”他没转身，“不是为你，是为那个人。”' },
    stablePath: '渡劫台褚叔夜的《借灯簿》（固定入口）。',
    mainTie: '灯法（祖师镇灵灯法，canon 不揭）；后山夜灯'
  },
  {
    id: 'thread_wenqiao_unchecked', title: '闻桥没核过的那条',
    cond: { stage: 'nascent', bridgeSaid: 'bridge_seal_post' },
    beats: [
      { npcId: 'ns_wenqiao',
        line: '“守望坡的灯，我记过三回，都是别人说的，没有一回我亲眼核过。”他把笔搁下，“渡口药庐的苏荫治过从坡上下来的人。她见到的，比我写在簿子上的实在。”',
        pointer: '闻桥说守望坡的灯他只听人提过，没亲眼核过。去渡口药庐问苏荫，她治过从坡上下来的人。',
        fallback: '苏荫不在药庐时，补给棚的江砾也常听来往的人说起。' },
      { npcId: 'ns_suyin',
        line: '“从坡上下来的，我治过两个。”她把药瓶推正，“伤在手掌，烫得很匀，像握过很久的什么。问他们看见了什么，两个都说没看见。……不是不肯说，是真的不记得。你转告闻桥，别往簿子上写‘看见’，写‘不记得’。”',
        pointer: '苏荫治过两个从坡上下来的人，掌心烫伤很匀，都说什么也没看见。回渡口告诉闻桥：别写“看见”，写“不记得”。',
        fallback: '闻桥守在照夜渡口的告示灯下。' },
      { npcId: 'ns_wenqiao',
        line: '“不记得。”他在簿子上空出一行，没有落笔，“这行我留着。……云阙关的尹照也只记亲眼核过的，他那边收货回执多。你要是往那头走，替我带句话：渡口这边，有一行是空的。”',
        pointer: '闻桥在簿子上为“不记得”空出一行，托你往云阙关走时给尹照带句话：渡口这边，有一行是空的。',
        fallback: '' }
    ],
    echo: { npcId: 'ns_wenqiao', line: '“那一行我还空着。”他没抬头，“空着，也是一种记。”' },
    stablePath: '联修封印的世界事件与第四章结案文字（固定入口）。',
    mainTie: '联修封印的旧哨位；只记亲眼核过的（人物癖）→ 通向云阙关'
  },
  {
    id: 'thread_fangyan_three_shares', title: '方砚的三份货',
    cond: { stage: 'spirit', bridgeSaid: 'bridge_split_goods' },
    beats: [
      { npcId: 'dy_fangyan',
        line: '“三份。”他把筛砂的细网挂回钉子上，“每份封法不同，里头一模一样。拆的人懂行，拆得很匀。……关口的尹照案上有收货回执，你去看看，三张回执的收货人是怎么写的。”',
        pointer: '方砚说浅滩那批货被拆成三份，封法不同、货却一样。去云阙关问尹照，看三张收货回执上的收货人怎么写。',
        fallback: '尹照不在案前时，货栈旁的程屿也认得回执的格式。' },
      { npcId: 'dy_yinzhao',
        line: '“回执三张。”他用镇纸压住一角被风掀起的纸，“收货人的名字写法不同，落笔的手却是同一只。……渡口那头的闻桥托人带过话，说那边有一行是空的。我这边的三张，一张都不空——空的是该写发货人的那一栏。”',
        pointer: '尹照的三张回执，收货人的名字写法各异，落笔却是同一只手；发货人那一栏是空的。回货栈告诉方砚。',
        fallback: '方砚多在云阙货栈柜前验货。' },
      { npcId: 'dy_fangyan',
        line: '“发货人空着。”他慢慢点头，“拆成三份，卖给三家，每家只拿到一块，拼不回去。借来的力最后去了哪，我只知道拆开卖的这一头。……你往后要替哪一方结账，先弄清你手里拿的是哪一份。”',
        pointer: '方砚说这批货被拆成三份卖给三家，借来的力最后去哪，他只知道拆开卖的这一头。往后替哪一方结账，先弄清手里拿的是哪一份。',
        fallback: '' }
    ],
    echo: { npcId: 'dy_fangyan', line: '“那三份，我又对了一遍。”他没抬头，“还是拼不回去。”' },
    stablePath: '第五章开场尹照的告示与三方各一句结语（固定入口）。',
    mainTie: '被拆散的货；三方分账；发货人（雇主）一栏永远空着'
  }
] as const);

export function sideThreadById(id: string): SideThreadDef | undefined {
  return SIDE_THREADS.find((t) => t.id === id);
}
