/**
 * ★ T-178 / D-197：**关键词接话**的话题表（纯数据；取句规则在 `keyword-talk.ts`）。
 *
 * AnSen 2026-10-01：「关键词接话：玩家问到「破庙」「青衣」之类的词，NPC 就说对应的话。…该改。」
 * 审查 P1-3：AI 关着或兜底时，问王掌柜「破庙那位是什么人？」，他回「住店五十文，酒另算」。
 *
 * 三条写法纪律（每条都是从既有剧情文本里**取**，不是另编世界）：
 *   ① **只说他知道的**：旧案细节取自王掌柜交代时的证词（`data/chapter1.CASE_REPORT_LINES`）、
 *      黑风寨探子取自开局世界事实（`rumor.SEED_FACTS`）、修炼要人亲口传取自 `learn` 的拒绝句；
 *   ② **不说会被当场推翻的事**（T-173 的教训）：不报青衣客此刻在哪（那是引导条读世界真值的事），
 *      价钱一律 `{价:物品}` 占位读 `ITEMS`，
 *      旧案交代前后、学没学过武艺，各有一句（`before` / `after`）；
 *   ③ **谁的事问谁**：不知道的人给一句通用的「去问谁」（`fallback`），把人指到对的 NPC 那里。
 *
 * 匹配：玩家的话里**包含**某个词就算命中（中文不分词，按子串）；命中词数最多的话题胜，平手按表序。
 */
export interface KeywordTopic {
  key: string;
  /** ★ STORY-THREAD-B7：不进「打听」菜单——只在玩家自己问到这些词时才开口（人物旧事类） */
  hidden?: true;
  words: readonly string[];
  /** Optional lexical boundary for ambiguous short words; substring overlap alone is insufficient. */
  context?: RegExp;
  /** 点名的人怎么答。`before` / `after` 由 `keyword-talk.ts` 按该话题的状态判据取 */
  lines: Readonly<Record<string, string | { before: string; after: string }>>;
  /** 没被点名的人怎么答（不知道就指路） */
  fallback: string;
}

export const KEYWORD_TOPICS: readonly KeywordTopic[] = [
  {
    key: 'qingyike',
    words: ['青衣', '破庙', '剑客', '李慕白', '那位客人', '角落那位'],
    lines: {
      wangzhanggui: '"他的事我只知道一样：酒不喝，账不赊。别的你去问老道士，他嘴比我松。"',
      xuanqingzi: '"那位？等人是听来的，劫货是发生过的。你真想知道他，先去官道上看看痕迹。"',
      zhoudatyan: '"我在山里见过他，一晚上没动过。剑横在膝上，不套鞘。"',
      qier: '"破庙那儿不干净……夜里有光，一闪一闪的，像是剑。"',
      chaposhi: '"那位客官啊，茶也不喝。听说四年没下过山，这回来，也不肯多说话。"',
      chenyaoshi: '"他没来抓过药。伤也好病也好，那种人都是自己扛。"',
      zhaotieshan: '"他那柄剑不是我打的。好剑 —— 好到我不想知道它砍过什么。"'
    },
    fallback: '"破庙那位？镇上谁都能说两句，谁也说不清。"'
  },
  {
    key: 'jiuan',
    words: ['旧案', '商队', '劫货', '货箱', '失货', '遇劫', '被劫', '货账'],
    lines: {
      wangzhanggui: {
        before: '"那批货是药材和铁料。人救回来了，账还没对清。你若在官道上查到什么，回来跟我对一对。"',
        after: '"黑风寨是受雇拦车的。人救下了；封条没动，药箱却空了。再多的，我也只是猜。"'
      },
      zhaotieshan: '"被劫的铁料里有我一份。那之后我的料都绕远路走。"',
      chenyaoshi: '"被劫的药材是我订的。人救回来就好，货……算了。"',
      xuanqingzi: '"要查便去看痕迹，莫把两句传言拼作天命。"',
      huolang: '"蓝线箱子，沉得不像药。官道出事以后，我天不黑就收摊。"'
    },
    fallback: '"商队那回的事？细的得问王掌柜，他在对账。"'
  },
  {
    key: 'yaoxiang', words: ['药箱', '封条', '枯药'],
    lines: { chenyaoshi: { before: '“药的事我识得，官道的事还得你亲自去看。”', after: '“封条没动，药就枯了？……这我治不了。”' } },
    fallback: '“药的事，问回春堂。”'
  },
  {
    key: 'fengfu', words: ['封', '符'],
    context: /(?:^|[“”"'‘’「」：:\s])(?:封|符)(?=$|[“”"'‘’「」？?！!。，,\s])|封符|封印|符箓|符纸|符咒|符文|(?:封|符)(?:这个)?字|(?:道|张)符/,
    lines: { xuanqingzi: '“小孩子别问这个字。”' }, fallback: '“这种事，只有那老道士懂。”'
  },
  {
    key: 'heifeng',
    words: ['黑风寨', '黑风', '劫匪', '山贼', '土匪'],
    lines: {
      zhaotieshan: '"黑风寨的探子前阵子在镇外露过面，被我一锤子赶回去了。再来，还是一锤子。"',
      wangzhanggui: '"那个名字，镇上不大声说。走官道，结伴走。"'
    },
    fallback: '"黑风寨？……别在街上提这个。"'
  },
  {
    key: 'qingyun',
    words: ['青云', '宗门', '收徒', '拜师', '仙门', '山门'],
    lines: {
      chaposhi: '"这两年上山的人多，回来的少。"',
      xuanqingzi: '"青云山上有收人的地方。可山门只认手上有气的人。"',
      wangzhanggui: '"往北去，青云山脚有人接引。没炼出气来，上去也只是看台阶。"'
    },
    fallback: '"青云山在北边。上山的事，我们凡人不懂。"'
  },
  {
    key: 'xiulian',
    words: ['修炼', '修仙', '功法', '引气', '仙法', '打坐', '炼气', '修行'],
    lines: {
      xuanqingzi: '"引气之法不在纸上，得有人亲口传你。找得到肯教你的人，比什么都要紧。"',
      chenyaoshi: '"修炼？先把身子养好。脉象虚的人，引不住气。"',
      wangzhanggui: '"仙家的事我不懂。镇上真懂的，只怕就破庙那一位。"'
    },
    fallback: '"仙家的事，我们凡人说不上话。"'
  },
  {
    key: 'wuyi',
    words: ['武艺', '护身', '拳脚', '功夫', '练武', '学武', '招式', '守身'],
    lines: {
      zhaotieshan: {
        before: '"想学几手护身的？我早年跑过运铁队，三式还教得了你。"',
        after: '"三式练熟了没有？沉肩、护面、退步，哪一样都偷不得懒。"'
      }
    },
    fallback: '"要学拳脚，去北边铁铺找赵铁山。"'
  },
  {
    key: 'yao',
    words: ['疗伤', '治伤', '受伤', '买药', '药铺'],
    lines: {
      /* 价钱读 `ITEMS`（`{价:物品}` 占位，见 keyword-talk.fillLine）—— 改价不会让他说错 */
      chenyaoshi: '"疗伤丹{价:疗伤丹}灵石，聚气散{价:聚气散}。伤得重就先歇着，药只是帮一把。"'
    },
    fallback: '"伤了就去回春药铺，陈药师手稳。"'
  },
  /*
   * ★ STORY-THREAD-B7：三位镇上老人的"身上的旧事"。只在玩家问到这些词时才开口（不进日常轮换台词）；
   * 只补人物细节，不碰旧案与封材的既有说法，不揭 canon 底牌。
   */
  {
    key: 'jiuhen', hidden: true,
    words: ['旧疤', '伤疤', '臂上的疤', '胳膊上的疤'],
    lines: {
      zhaotieshan: '"早年跟运铁队跑路落下的。……后来铁料出了事，料子绕着走，这疤我也就不爱提了。"'
    },
    fallback: '"谁身上没几道疤。铁匠铺的赵铁山那条最长，别当面问。"'
  },
  {
    key: 'suanpan', hidden: true,
    words: ['算盘', '对账', '翻账'],
    lines: {
      wangzhanggui: '"算盘拨了二十年，账平不平，珠子最清楚。……有一页，我夜里还是会翻出来对。"'
    },
    fallback: '"算账的事去问酒肆王掌柜，他的算盘比谁的都响。"'
  },
  {
    key: 'yaozi', hidden: true,
    words: ['药渍', '指甲缝', '手上的药'],
    lines: {
      chenyaoshi: '"洗不掉的，三十年的药渍了。年轻时嫌它脏，如今倒认它——哪味药碰过我的手，指甲缝里都记着。"'
    },
    fallback: '"想看药渍识药，回春药铺的陈药师指甲缝里就有。"'
  }
];

/**
 * 不拿镇上的闲话接茬的人（宗门里的人：他们只说自己职分里的话，走日常台词）。
 * 李慕白与考核长老在 `talk.ts` 里更早就走了自己的脚本分支，到不了这里。
 */
export const KEYWORD_SILENT: ReadonlySet<string> = new Set(['yinjie_dizi', 'kaohe_zhishi']);
