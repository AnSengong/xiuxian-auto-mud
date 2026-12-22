/**
 * STORY-THREAD-B2：后半段（筑基以后）的手写日常奇遇——与前期同构：一个场景、三个选项、有代价、有"不碰"的体面选项。
 *
 * 为什么另开一张表而不并入 `ENCOUNTERS`：既有定向测试把前 21 条钉死（总数、上游/自有来源、AI 白描地点名单……），
 * 并入会改动它们的前提；这里是独立登记，经 `encounter.ts` 的 `encounterCandidates / pendingEncounterOf` 并入同一套引擎。
 *
 * 与前期的差别只有一处：按**境界段**限定（`stage`），因为筑基以后 `legacyContentRealmOf` 一律是 9，下标区分不出段。
 * 因此 `minRealm/maxRealm` 固定为 9（只作兼容占位），真正的门槛是 `stage`。
 *
 * 纪律（docs/story-overview-20261104/07 §4.2a）：
 * · 本表**只放日常/氛围类**，不带线头、不碰母题（灯、封、枯、南、青鞋），以免每条奇遇都像在推剧情；
 * · 奖励只用本段已有的探索材料与小额修为/灵石/气血，数值是**候选**（见 `LATE_BANDS`），待试玩标定；
 * · 气血损失走既有"不致死，最低留 1 点"的结算；金丹段区域暂无探索表，等补了再加。
 */
import { LOCAL_SOURCE_REPO, type EncounterChoice, type EncounterDef, type EncounterEffect, type EncounterOutcome } from './encounters.ts';

export type LateRealmId = 'foundation' | 'golden' | 'nascent' | 'spirit';

/** 各段候选数值带（[min,max]）；与同段狩猎/探索收益比，只取零头 */
export const LATE_BANDS: Readonly<Record<LateRealmId, { cult: readonly [number, number]; stones: readonly [number, number]; hurt: readonly [number, number] }>> = Object.freeze({
  foundation: { cult: [10, 24], stones: [8, 24], hurt: [10, 30] },
  nascent: { cult: [20, 44], stones: [14, 40], hurt: [24, 60] },
  golden: { cult: [16, 36], stones: [11, 32], hurt: [18, 45] },
  spirit: { cult: [36, 80], stones: [24, 70], hurt: [40, 100] }
});

const src = (id: string) => ({ repo: LOCAL_SOURCE_REPO, commit: '-', path: '-', id, license: 'own', note: 'STORY-THREAD 后半段日常奇遇（候选数值，待试玩标定）' });

export function kit(r: LateRealmId) {
  const b = LATE_BANDS[r];
  const cult = (): EncounterEffect => ({ kind: 'cult', min: b.cult[0], max: b.cult[1] });
  const small = (): EncounterEffect => ({ kind: 'cult', min: Math.ceil(b.cult[0] / 2), max: Math.ceil(b.cult[1] / 2) });
  const stones = (): EncounterEffect => ({ kind: 'stones', min: b.stones[0], max: b.stones[1] });
  const pay = (): EncounterEffect => ({ kind: 'stones', min: -b.stones[1], max: -b.stones[0] });
  const hurt = (): EncounterEffect => ({ kind: 'hp', min: -b.hurt[1], max: -b.hurt[0] });
  const item = (name: string): EncounterEffect => ({ kind: 'item', name, min: 1, max: 1 });
  const out = (weight: number, log: string, ...effects: EncounterEffect[]): EncounterOutcome => ({ weight, log, effects });
  const pick = (text: string, hint: string, ...outcomes: EncounterOutcome[]): EncounterChoice => ({ text, hint, outcomes });
  return { cult, small, stones, pay, hurt, item, out, pick };
}

export interface Spec {
  id: string; title: string; desc: string; loc: string; trigger: 'explore' | 'search'; weight: number;
  realm: LateRealmId; night?: true; choices: EncounterChoice[];
}
export type LateEncounterDef = EncounterDef & { stage: { realmId: LateRealmId; minLayer: number; maxLayer: number } };

export const def = (s: Spec): LateEncounterDef => ({
  id: s.id, title: s.title, desc: s.desc, loc: s.loc, trigger: s.trigger, ...(s.night ? { night: true as const } : {}),
  minRealm: 9, maxRealm: 9, weight: s.weight, stage: { realmId: s.realm, minLayer: 1, maxLayer: 9 },
  choices: s.choices, ignore: { choice: s.choices.length - 1 }, source: src(s.id)
});

const F = kit('foundation'), G = kit('golden'), N = kit('nascent'), D = kit('spirit');

export const LATE_ENCOUNTERS: readonly LateEncounterDef[] = Object.freeze([
  /* ───────── 筑基 · 遗墟 ───────── */
  def({ id: 'late_f_broken_stele', title: '断碑上的字', loc: 'fd_stele', trigger: 'explore', weight: 10, realm: 'foundation',
    desc: '碑林里有一块倒了一半的石碑，断口新，碑面上的字却被人用指甲一笔笔重描过，描得很深。',
    choices: [
      F.pick('对着碑文推演', '赌一把：或有所悟，或头晕目眩',
        F.out(55, '你顺着那几笔重描的笔画走了一遍，像是有谁替你把一段拗口的口诀拆开了。收功时额角沁汗，却觉得通透。', F.cult()),
        F.out(45, '笔画刚走到一半，眼前的字忽然全活了过来，在石面上乱爬。你扶着碑才没倒下。', F.hurt())),
      F.pick('拓一份带走', '稳妥：不求甚解，只收物证',
        F.out(100, '你取薄纸蒙在碑面上拓下来。回头看，重描的地方在纸上留下一圈浅浅的灰，倒像是碑自己愿意给的。', F.item('碑灵砂'))),
      F.pick('不碰，走开', '来路不明的字，不必都读', F.out(100, '你绕开石碑。风过碑林，所有碑都轻轻响了一声，像在互相对账。'))
    ] }),
  def({ id: 'late_f_half_array', title: '坍了一半的阵台', loc: 'fd_court', trigger: 'explore', weight: 9, realm: 'foundation',
    desc: '洞府外院里立着半座阵台，另一半早塌进了土里。台面上的刻线断断续续，还有一点余温。',
    choices: [
      F.pick('踏上阵台', '豪赌：余阵未必认你',
        F.out(45, '脚下刻线亮了一瞬，一股温吞的灵气顺着脚心往上走，你站稳了才把它压进丹田。', F.cult()),
        F.out(55, '刚站定，台面忽地一震，残阵把你整个人弹了下来，落地时膝盖磕得生疼。', F.hurt())),
      F.pick('在台缘敲打试探', '稳妥：只取边角',
        F.out(100, '你用刀背沿台缘一寸寸敲过去，崩下一块带着铁腥的碎料，掂着比寻常的沉。', F.item('遗墟灵铁'))),
      F.pick('绕过去', '别人的阵，别人的账', F.out(100, '你从塌掉的那半边绕了过去，没回头。'))
    ] }),
  def({ id: 'late_f_scavenger', title: '拾荒的老修士', loc: 'fd_gate', trigger: 'explore', weight: 10, realm: 'foundation',
    desc: '遗墟外围蹲着个背竹筐的老修士，筐里叮当响，见你过来，也不起身，只把筐往你这边推了推。',
    choices: [
      F.pick('买他的筐', '花点灵石，里头多半是废铜烂铁，也许有例外',
        F.out(60, '你付了钱，倒出来一堆锈物，拨到底，压着一截还算完整的剑身。', F.pay(), F.item('残剑')),
        F.out(40, '你付了钱，筐里确实只有废铜烂铁。老修士咧嘴一笑：“头回来的，都这样。”', F.pay())),
      F.pick('听他讲遗墟的旧事', '不花钱，花时间',
        F.out(100, '他讲了半个时辰哪条路上落过雷、哪块地不能踩。你记下了大半，对往后赶路多少有些用。', F.small())),
      F.pick('客气两句走开', '各走各的路', F.out(100, '老修士也不挽留，把筐背回去，继续在碎石里翻拣。'))
    ] }),
  def({ id: 'late_f_corridor', title: '忽重忽轻的石廊', loc: 'fd_vein', trigger: 'explore', weight: 9, realm: 'foundation',
    desc: '灵脉裂口旁有条石廊，进去的人说脚下一会儿像灌了铅，一会儿又轻得发飘，十来步长，没人走完过两趟同样的路。',
    choices: [
      F.pick('强闯过去', '快，但伤身',
        F.out(50, '你咬牙冲过去，出口处灵气一涌，竟顺势推了你一把。你喘着气站在对面，浑身骨头都在响。', F.cult(), F.hurt()),
        F.out(50, '走到一半脚下骤沉，你踉跄着滚出廊口，半边身子青了一片。', F.hurt())),
      F.pick('贴墙慢行，数着步子', '稳妥：慢，但看得清',
        F.out(100, '你数到第七步发现轻重是跟着自己呼吸走的，吸气重、呼气轻。照这个节奏，倒走得从容，还顺手理顺了一口气。', F.small())),
      F.pick('退出去', '不值得', F.out(100, '你退回裂口边，找了块平整的石头坐下，等耳鸣散去。'))
    ] }),
  def({ id: 'late_f_sword_mound', title: '断剑冢里发亮的一角', loc: 'fd_sword', trigger: 'search', weight: 9, realm: 'foundation',
    desc: '断剑冢的土里露出一截剑尖，擦掉浮灰，边缘竟比旁边的都亮，像是不久前才被人握过。',
    choices: [
      F.pick('拔出来看', '赌一把：剑未必肯放',
        F.out(50, '剑身带着土出来了，半截，刃口还能映出人影。你把它收进行囊，掌心留下一道浅浅的红痕。', F.item('残剑')),
        F.out(50, '你一用力，土里的剑意顺着手臂窜上来，像一排细针。你扔开它，手腕麻了半天。', F.hurt())),
      F.pick('敲下一块带走', '稳妥：取其铁，不取其剑',
        F.out(100, '你用石块敲下剑尖附近一小块，带着剑意的铁，沉甸甸的，闻着有雨后的味道。', F.item('玄铁矿'))),
      F.pick('掩土回去', '剑冢的东西，让它待着', F.out(100, '你把土拢回去，在上面压了块石头。起身时，似乎有一点亮在石缝里闪了一下，又灭了。'))
    ] }),

  /* ───────── 金丹 · 烬灯原（地点已补探索表，见 explore-tables.ts 的 gd_*） ───────── */
  def({ id: 'late_g_night_traveller', title: '赶夜路求同行的散修', loc: 'gd_lamp_plain', trigger: 'explore', weight: 10, realm: 'golden',
    desc: '高原上风很大，一个背着药篓的散修追上你，喘着气说他要赶在天亮前到坡那边，一个人走夜路心里没底。',
    choices: [
      G.pick('同行一程', '路上难免有些动静',
        G.out(55, '你们并肩走了半夜，他一路讲自己渡劫前的准备，你听着，也顺带理顺了自己的几处疏漏。', G.small()),
        G.out(45, '半路风里扑出一只灰影，你护着他退开，自己挨了一下，对方千恩万谢。', G.hurt(), G.small())),
      G.pick('给他指一条近路', '不陪，只指方向',
        G.out(100, '你把自己踩过的几处稳当的落脚点说给他。他从药篓里摸出几块灵石硬塞给你，说是路费。', G.stones())),
      G.pick('摇头走开', '各走各的夜路', G.out(100, '你没有应声，他也没有再追，风把两个人的脚步声很快分开了。'))
    ] }),
  def({ id: 'late_g_thunder_omen', title: '风里传来的雷声预兆', loc: 'gd_thunder_slope', trigger: 'explore', weight: 9, realm: 'golden',
    desc: '天边没有云，风里却有闷闷的雷声，一阵比一阵近。坡上的石头开始发出细细的嗡鸣。',
    choices: [
      G.pick('站到坡顶借雷淬体', '赌一把：雷不一定认你',
        G.out(45, '一道细雷落在你脚边，顺着靴底钻进来，全身筋络像被拉直了一遍。收功时，你觉得骨头比之前亮了。', G.cult()),
        G.out(55, '雷偏了半寸，劈在你肩侧的岩石上，碎石和焦味一起砸过来。你被震出去三丈远。', G.hurt())),
      G.pick('退到低处静听', '稳妥：只听，不借',
        G.out(100, '你伏在背雷的岩下听了半个时辰，雷从远到近又从近到远，节奏摸得透了，对下回应付也多些把握。', G.small())),
      G.pick('立刻离开坡面', '雷将至，不值得', G.out(100, '你顺着来路往下走，身后雷声追了一程，到了谷口才散。'))
    ] }),
  def({ id: 'late_g_split_stone', title: '被雷劈裂的石座', loc: 'gd_lamp_row', trigger: 'search', weight: 9, realm: 'golden',
    desc: '环形石座里有一座被雷从中间劈开，裂缝新得发白，缝里夹着焦黑的木头碎片。',
    choices: [
      G.pick('伸手去掏碎片', '赌一把：裂缝可能再合拢',
        G.out(60, '你抽出一截带着银丝的焦木，裂缝在你收手时轻轻合了一下，吓出一身汗。', G.item('雷击木')),
        G.out(40, '手刚探进去，裂缝合拢夹住了腕子。你拼命抽出来，皮肉被刮掉一层。', G.hurt())),
      G.pick('用刀把碎片撬出来', '稳妥：慢一点，伤不到手',
        G.out(100, '你一点一点撬，撬出一小片碎渣，焦味很重，断面里有银光一闪即逝。', G.stones())),
      G.pick('不碰，绕开', '雷劈过的东西，让它冷一冷', G.out(100, '你从石座旁绕了过去。身后裂缝轻轻响了一声，像是谁在叹气。'))
    ] }),
  def({ id: 'late_g_lost_newcore', title: '迷路的新金丹', loc: 'gd_ridge_vein', trigger: 'explore', weight: 8, realm: 'golden',
    desc: '一个刚结丹没多久的年轻修士站在岔路口，脸上写满焦急。他说自己找不到去脊尾的路，问你能不能指个方向。',
    choices: [
      G.pick('带他走一段', '多费些工夫，换个人情',
        G.out(70, '你领着他走过三道岔口。分手时他认认真真行了一礼，把攒下的灵石分了一半给你。', G.stones()),
        G.out(30, '走到半路他才想起自己要找的是另一处。两人对着地图笑了半天，他仍坚持请你喝了口热茶。', G.small())),
      G.pick('只指方向', '三言两语，不耽误',
        G.out(100, '你指了指脊尾的方向，又提醒他沿途哪几处石阶容易滑。他一边道谢一边去了，背影很快消失在石壁拐角。', G.small())),
      G.pick('说一声“自己看路”', '各人有各人的缘', G.out(100, '你没停步，他在后面站了一会儿，也低头继续摸索着往前走了。'))
    ] }),
  def({ id: 'late_g_recipe_page', title: '无主的丹方残页', loc: 'gd_ash_vale', trigger: 'search', weight: 8, realm: 'golden',
    desc: '谷里的灰被风掀开一角，露出半张纸，字迹被烟熏得发褐，只能看出是一张丹方的后半截。',
    choices: [
      G.pick('当场揣摩', '赌一把：看不全的方子最容易想歪',
        G.out(50, '你把残字补了补，试着在心里走了一遍火候，竟有几处贴得严丝合缝。', G.cult()),
        G.out(50, '你越想越觉得自己补对了，一口气走岔，丹田里翻江倒海了半晌。', G.hurt())),
      G.pick('抄下来再说', '稳妥：先存着，慢慢看',
        G.out(100, '你把残页抄在自己的册子里，原纸放回灰里。回头慢慢参详，说不定哪天用得上。', G.small())),
      G.pick('压回灰里', '别人的方子，别人的缘', G.out(100, '你用灰把残页重新盖好，又压了块石头。'))
    ] }),
  def({ id: 'late_g_shed_scale', title: '脊背上蜕下的鳞', loc: 'gd_dragon_ridge', trigger: 'explore', weight: 8, realm: 'golden',
    desc: '山脊的岩缝里卡着一片拳头大的鳞，边缘还带着湿意，仿佛刚蜕下来不久。',
    choices: [
      G.pick('撬一片带走', '赌一把：它的主人未必走远',
        G.out(55, '你用刀尖把鳞撬了出来，鳞很沉，边缘锋利。回头望去，山脊的轮廓似乎微微动了一下。', G.item('兽皮')),
        G.out(45, '刀尖刚碰到鳞，脚下的山脊轻轻一颤。你顺势滚下去，浑身是擦伤。', G.hurt())),
      G.pick('蹲下量一量', '稳妥：只看不碰',
        G.out(100, '你用手比了比，鳞的纹路是一环套一环的，边缘有细密的锯齿。你对这一带的主人多了几分估量。', G.small())),
      G.pick('悄悄走开', '别惊动它', G.out(100, '你放轻脚步离开岩缝，不敢回头。'))
    ] }),

  /* ───────── 元婴 · 照夜渡 ───────── */
  def({ id: 'late_n_tide_sound', title: '涨潮前的异响', loc: 'ns_reed', trigger: 'explore', weight: 10, realm: 'nascent',
    desc: '潮纹芦滩上的水退得比往常快，滩泥里传出一阵一阵的闷响，像有什么东西在泥下翻身。',
    choices: [
      N.pick('循声挖下去', '赌一把：也许是宝，也许是别的',
        N.out(55, '你挖了两尺，挖到一团湿漉漉的砂团，里头裹着一枚纹路古怪的砂粒。', N.item('潮纹砂'), N.small()),
        N.out(45, '泥里翻出一条黑背的水蛇，咬了你一口才窜回水里。', N.hurt())),
      N.pick('在滩边守到潮来', '稳妥：看潮水自己送来什么',
        N.out(100, '潮头漫上来，闷响止了，退潮时滩面上多出一圈泛着微光的苔，你顺手收了一把。', N.item('照夜苔'))),
      N.pick('远远避开', '这种动静，不一定要弄清', N.out(100, '你退到高处等潮，闷响持续了一阵，便被潮声盖过去了。'))
    ] }),
  def({ id: 'late_n_abandoned_hut', title: '被遗弃的哨棚', loc: 'ns_watch', trigger: 'explore', weight: 9, realm: 'nascent',
    desc: '守望坡上有座没人的哨棚，门虚掩着，里面桌上摆着半碗没吃完的粥，粥面上已经结了薄薄的皮。',
    choices: [
      N.pick('进去翻一翻', '赌一把：主人也许回来',
        N.out(60, '床下压着一只旧匣，里面是几块用油纸包好的干粮和一小包药，你取了药，把干粮原样放回。', N.item('聚气散')),
        N.out(40, '你刚踏进门，房梁上落下一道看不见的禁制，劈在肩上，主人显然不想被打扰。', N.hurt())),
      N.pick('在门口歇歇脚', '稳妥：借个背风处',
        N.out(100, '你靠着门框坐了会儿，风从坡上刮下来，哨棚的柱子吱呀响。歇过一阵，气息顺了不少。', N.small())),
      N.pick('关好门走开', '别人的屋，不进', N.out(100, '你替它把门带上，又在门口放了块石头压着，免得风吹开。'))
    ] }),
  def({ id: 'late_n_rope_ladder', title: '悬崖上挂着的旧绳梯', loc: 'ns_crag', trigger: 'explore', weight: 9, realm: 'nascent',
    desc: '空鸣崖的崖壁上垂着一副旧绳梯，一头钉在崖顶，另一头悬在半空，被风吹得轻轻摆动。崖壁中段有处凹进去的石龛。',
    choices: [
      N.pick('攀上去看石龛', '赌一把：绳子未必牢',
        N.out(50, '你一步步攀到石龛，里头放着几块被人摩挲得发亮的空鸣晶，想来是前人留的路费。你取了一块。', N.item('空鸣晶')),
        N.out(50, '攀到一半一根绳股崩断，你借着崖壁卸力才没摔下去，手掌磨得生疼。', N.hurt())),
      N.pick('在崖下仰望，辨认路径', '稳妥：不碰绳，只看崖',
        N.out(100, '你在崖下看了很久，把崖壁上每一处借力的石棱都记下了。这是好习惯，修行也一样。', N.small())),
      N.pick('不碰', '来路不明的梯，不爬', N.out(100, '你收回目光，沿着崖脚继续走。身后绳梯摆了两下，慢慢停住。'))
    ] }),
  def({ id: 'late_n_ferryman', title: '靠岸歇脚的渡夫', loc: 'ns_reed', trigger: 'explore', weight: 8, realm: 'nascent',
    desc: '芦滩边靠着一条空船，渡夫坐在船头嚼干粮，见了你抬了抬下巴：“往北的？我下一趟要去关口，有封信想托个人。”',
    choices: [
      N.pick('接下这封信', '顺路带到，略有酬谢',
        N.out(70, '你把信揣好。渡夫说收信人在关口，一问便知，随手塞给你几块灵石当路费。', N.stones()),
        N.out(30, '信封上的字他自己也念不全，只说是“该到的地方就到了”。你收下，没多问。', N.small())),
      N.pick('跟他聊聊水路', '不接信，听些路上的事',
        N.out(100, '他讲了许多潮汐与暗礁的忌讳，听得多了，下水的时候便知道哪些地方不该去。', N.small())),
      N.pick('婉拒', '赶路要紧', N.out(100, '渡夫点点头，也不勉强，转头又去嚼他的干粮。'))
    ] }),

  /* ───────── 化神 · 云阙 ───────── */
  def({ id: 'late_d_buried_vein', title: '半埋的回光砂脉', loc: 'dy_marsh', trigger: 'search', weight: 10, realm: 'spirit',
    desc: '回光浅滩的水退下去以后，露出一道半埋在沙里的砂脉，阳光一照，整条脉都泛着一层水波似的光。',
    choices: [
      D.pick('顺着砂脉往下挖', '赌一把：脉下有水',
        D.out(60, '你挖了三尺，沙下果然更亮。一把一把捧出来，装满半个行囊。', D.item('回光砂'), D.stones()),
        D.out(40, '挖到一半沙下渗出水来，沙面塌了，你被卷进去半身，爬出来时已经狼狈不堪。', D.hurt())),
      D.pick('只取浮在面上的', '稳妥：见好就收',
        D.out(100, '你只扫了表层的亮砂，装了一小袋。脉的深处你没碰，想着留给别人，或留给下次。', D.item('回光砂'))),
      D.pick('留着，等水再来', '涨落有时，不必急', D.out(100, '你在滩边站了会儿，水开始回头，砂脉被一层一层盖住了。'))
    ] }),
  def({ id: 'late_d_turning_stone', title: '会转向的石头', loc: 'dy_watch', trigger: 'explore', weight: 9, realm: 'spirit',
    desc: '定风台上有块半人高的石头，不管风从哪边来，它的朝向永远与风向差半步，像是在和风较劲。',
    choices: [
      D.pick('伸手按住它', '赌一把：看谁的劲大',
        D.out(50, '你按住石头，感觉掌心下有一股往回推的力。你与它僵持了一炷香，收手时，浑身灵气都被磨得更纯了些。', D.cult()),
        D.out(50, '石头忽地一转，把你整个人带得转了半圈，摔在台边。', D.hurt())),
      D.pick('绕着它走三圈', '稳妥：看它的规律',
        D.out(100, '你绕着它走，发现它转的不是随风，是随你。你停，它停；你快，它也快。你若有所悟地在它旁坐下。', D.small())),
      D.pick('不理它', '风里的石头，由它去', D.out(100, '你顶着风继续往前走，背后石头慢慢转了过来，像是在目送。'))
    ] }),
  def({ id: 'late_d_peddler', title: '避雷的行脚商人', loc: 'dy_peak', trigger: 'explore', weight: 9, realm: 'spirit',
    desc: '寂雷峰下的一块背雷岩后缩着个行脚商人，肩上的货担用兽皮盖得严严实实，见你过来，赶忙摆手：“别站那边，雷要劈的！”',
    choices: [
      D.pick('买他的货', '花点灵石，货担里有寂雷峰才有的东西',
        D.out(65, '你付了钱，他掀开兽皮，里头是几块用布裹着的雷晶，晶面上还有细小的电弧在跳。', D.pay(), D.item('寂雷晶')),
        D.out(35, '你付了钱，货担里只有些寻常药草。他叹口气：“今天雷太近，好东西都不敢带。”', D.pay(), D.item('疗伤丹'))),
      D.pick('躲到岩后陪他等雷过去', '不买不卖，只是搭个伴',
        D.out(100, '雷在头顶滚了半个时辰。你们挨着坐，没怎么说话，雷停时他拍拍你的肩，递来半块干饼。', D.small())),
      D.pick('不管他，继续前行', '赶路要紧', D.out(100, '你绕过背雷岩继续往前走，身后商人喊了一声“当心”，声音很快被风吞掉。'))
    ] }),
  def({ id: 'late_d_skeleton_caravan', title: '被风吹得只剩骨架的旧车队', loc: 'dy_watch', trigger: 'explore', weight: 8, realm: 'spirit',
    desc: '定风台边的凹地里躺着一队旧车，木头被风磨得只剩纹理，货箱里的东西早被吹散，只剩几只铁角还嵌在木头里。',
    choices: [
      D.pick('翻检车骸', '赌一把：风吹不走的东西',
        D.out(55, '你在车辕下摸到一只埋得很深的小匣，匣里几枚定风叶用蜡封着，居然没被风吹碎。', D.item('定风叶')),
        D.out(45, '你刚翻动，一截朽木塌下来砸在背上，不重，但扬起的灰呛得你直咳。', D.hurt())),
      D.pick('取下嵌着的铁角', '稳妥：旧铁也有用',
        D.out(100, '铁角锈得很深，你一块块撬下来，掂着不轻。能不能用得上，回头再说。', D.stones())),
      D.pick('停一停，默哀', '这些车，曾经也有人赶过', D.out(100, '你在车骸前站了一会儿。风穿过木头的缝隙，发出悠长的哨音。'))
    ] }),
  def({ id: 'late_d_waiting_traveller', title: '等候入关而不得的人', loc: 'dy_marsh', trigger: 'explore', weight: 8, realm: 'spirit',
    desc: '浅滩边的一块石头上坐着个风尘仆仆的人，说自己要入云阙关，却没有人引荐，在这里等了好几天了。',
    choices: [
      D.pick('替他指一条入关的路', '花些力气，换个人情',
        D.out(70, '你告诉他去关口找尹照登记，哪边的人较好说话。他连声道谢，非要塞给你几块灵石。', D.stones()),
        D.out(30, '他听完叹气：“这些我也问过了。”但还是认真谢了你。', D.small())),
      D.pick('陪他说说话', '不帮忙，只是听',
        D.out(100, '他讲了一路的遭遇，从南讲到北，讲到最后自己都笑了。你听完，觉得这一程路也不算白走。', D.small())),
      D.pick('点点头走开', '各人有各人的路', D.out(100, '你冲他点点头，他也点点头，又低头看着脚下的沙。'))
    ] })
]);

export function lateEncounterById(id: string): LateEncounterDef | undefined {
  return LATE_ENCOUNTERS.find((e) => e.id === id);
}
