/**
 * 版本更新记录 —— 测试服「版本更新」页（GET /api/admin/update）的**唯一数据源**。
 *
 * 用户口径（2026-11-07）：「测试服务器上要增加一个页面，记录着我每次版本更新的
 * 相关内容还有版本信息等」，页面地址为 /api/admin/update
 * （AnSen 最初写作 updata，随后指出是笔误，已按正确的英文 update 更正）。
 *
 * ## 维护纪律（每次升版必做）
 *
 *  1. 每次部署按 D-DEPLOY-VERSION-01 递增一个补丁版本；**同一次改动**在本数组
 *     最前面追加一条记录，写清这一版「更新了什么」，不要只写版本号。
 *  2. 只登记**有可核实依据**的内容；每条 `source` 指向台账、提交或报告。
 *     不确定的内容宁可不写，也不许编造日期、功能或数字。
 *  3. 数组按版本号**倒序**（最新在前），版本号不得重复；
 *     `releaseNotesIssue()` 是这条纪律的可执行检查。
 *  4. 当前 `config.ts` 的 VERSION 若没有对应条目，页面会用红字提示「尚未登记」——
 *     那不是页面坏了，是这一版漏写记录。
 *
 * ## 为什么不落库
 *
 * 这是**发布元数据**，随源码一起构建、一起回滚，天然与「线上跑的是哪一版」一致。
 * 落库反而会出现「代码已回退、记录还在」的漂移，且要新增表 / Repository / 迁移。
 * 本文件是纯数据（无 IO、无环境读取），domain 层可直接被路由与测试引用。
 *
 * 本页自 V0.2.57 起逐版登记；更早版本的沿革见 README「测试服部署」与
 * `docs/construction/STATUS.md`，那里只有发布节奏，没有逐版更新内容，不在此补写。
 */
export interface ReleaseNote {
  /** 与 config.ts 的 VERSION 同形：x.y.z */
  readonly version: string;
  /** 发布日（北京时间，YYYY-MM-DD） */
  readonly date: string;
  readonly kind: '功能' | '修复' | '运维' | '内容';
  readonly title: string;
  /** 这一版具体更新了什么；纯文本，不写未核实的数字与结论 */
  readonly items: readonly string[];
  /** 可核实依据：台账条目 / 提交号 / 报告路径 */
  readonly source: string;
}

export const RELEASE_NOTES: readonly ReleaseNote[] = [
  {
    version: '0.2.93', date: '2026-11-19', kind: '修复',
    title: '公告收窄后的联动修复',
    items: [
      '修复 V0.2.85 起失效的联动：活世界触发、NPC 社交往来、世界事件开局源、镇上日常的旧认草来源。',
      '新开世界的开局传闻改为投递青石镇，镇外玩家不再看到远方旧闻；NPC 仍全员知道开局常识。',
      '玩家在气血为零时做任何操作，现在会收到明确的拒绝提示，且只给本人看。',
      '带投递范围的公共事实可以成为传闻，按原事件的可见范围过滤；带当事人的不外传。',
    ],
    source: 'EVENT-SCOPE-READERS-01 · abfedc0e9',
  },
  {
    version: '0.2.92', date: '2026-11-19', kind: '修复',
    title: '两宗会勘复核修正',
    items: [
      '换宗或离开青石的原参与者，仍可在本人功勋处查看并领取自己的会勘功勋。',
      '会勘结算记录的校验更严格，两宗灵气与关系变化须同时记录。',
    ],
    source: 'SITUATION-VEIN-REVIEW-FIX · 1179f3f33',
  },
  {
    version: '0.2.91', date: '2026-11-19', kind: '功能',
    title: '灵脉争夺 · 两宗会勘',
    items: [
      '青云宗与苍灵剑宗的在册弟子可以参加青石会勘，一名合格弟子在同门支援下即可完成。',
      '调查、筹备、接应各有 48 小时。丹霞谷执事核对封签与交接，缺席时留下待复核记录。',
      '结局会改变两宗关系和各自的灵气。参与弟子可在天下事变中查询并领取本人功勋。'
    ],
    source: 'SITUATION-P3-VEIN-01',
  },
  {
    version: '0.2.90', date: '2026-11-19', kind: '功能',
    title: '地区事件配置整理',
    items: [
      '商路封锁的地区、收单、开局条件、结算关系和面板文字改由事件模板配置，玩法与数值不变。',
      '不在事件地区出力时，提示改为「请到事件所在的地区再办理」。',
      '后续灵脉争夺、总宗摩擦等地区事件可直接复用同一套配置。',
    ],
    source: 'SITUATION-REGIONAL-POLICY · da407bb9f',
  },
  {
    version: '0.2.89', date: '2026-11-18', kind: '功能',
    title: '商路恢复与官道接应',
    items: [
      '官道连续七个世界日无袭扰后缓慢恢复，封锁或强寨压制期间暂停。',
      '断粮的小股残寨能从山中取得有限物资，并沿用原有士气和招募规则。',
      '商路封锁各阶段可获规则NPC支援，一名凡人做满即可救回货队。',
    ],
    source: 'SITUATION-BALANCE-01 · c2e36f404',
  },
  {
    version: '0.2.88', date: '2026-11-18', kind: '功能',
    title: '汶国告示与商路封锁',
    items: [
      '府衙告示加入汶国开头，旧告示仍可照原文查看。五对地方势力关系新增封印、匪患、粮压与灵材价等世界信号。',
      '新增青石一带的商路封锁事件。凡人可查找滞留货队、筹备物资和救治伤员，按本人贡献领取功勋。',
      '商路封锁须有新的粮压跨档回执，结局影响郡府与坊市的关系、商路安全和青石镇繁荣。'
    ],
    source: 'SITUATION-P2B；SITUATION-P3；23d5b7a66；95ae92368'
  },
  {
    version: '0.2.87', date: '2026-11-18', kind: '功能',
    title: '局势：官道传闻、郡府告示与势力往来',
    items: [
      '世界演化的跨档事件（官道不太平、镇上关了铺子等）整片地区都听得到，也会变成传闻；问 NPC“最近有什么消息”能听到。',
      '云集坊市新增青岚郡府告示，每七个世界日一期，读自当前世界状态；在坊市里翻开手记的告示栏即可查看。',
      '宗门近况公告会提到与他宗的往来；官府、坊市、黑风寨、散修与各宗之间的关系随世界状态缓慢变化。',
      '测试服同时开启世界演化与局势开关；黑风寨的周期变化从此开始生效。'
    ],
    source: 'SITUATION-P1P2；docs/world-situation/PLAN.md；artifacts/situation-dev-20261118/REPORT.md'
  },
  {
    version: '0.2.76', date: '2026-11-10', kind: '功能',
    title: '后台总览：常用管理与工具分区',
    items: [
      'AI配置、NPC生活续写、账号与角色、版本记录改为独立入口卡片，新增运行概况、常用管理、内容工坊与工具资料导航。',
      '低频数据接口、管理操作说明、测试台及本机资料默认折叠，查看结果按需展示；优化管理令牌提示与手机布局。'
    ],
    source: 'ADMIN-HUB-MANAGEMENT-01；artifacts/admin-hub-management-20261110/REPORT.md'
  },
  {
    version: '0.2.75', date: '2026-11-10', kind: '功能',
    title: '后台内容工坊：四类编辑器独立模块展示',
    items: [
      '后台总览顶部新增物品、法术、NPC、怪物四张独立模块卡片，展示功能说明和直接进入编辑器的按钮。',
      '各模块的接口与权限折叠收纳，原管理令牌和后台地址保持；桌面双列、手机单列。'
    ],
    source: 'ADMIN-HUB-CONTENT-MODULES-01；artifacts/admin-hub-modules-20261110/REPORT.md'
  },
  {
    version: '0.2.74', date: '2026-11-10', kind: '功能',
    title: '内容编辑工坊：物品、法术、NPC与怪物',
    items: [
      '原后台总览新增物品、法术、NPC、怪物四个入口，沿用原管理令牌，支持搜索、复制、草稿、校验预览、发布历史与回退。',
      '物品可配置普通商店来源，法术成对维护学习与战斗效果，怪物复用原打法、掉落与公共猎场。',
      'NPC编辑器创建普通人物，配置初始身份、性格、地点、移动方式与台词；内置人物只读，已发布身份定稿，停用和回退保留位置、关系、记忆及玩家进度。'
    ],
    source: 'CONTENT-EDITOR-RELEASE-01；artifacts/content-editor-release-20261110/REPORT.md'
  },
  {
    version: '0.2.73', date: '2026-11-09', kind: '运维',
    title: 'NPC 语义识别只保留 bge-large，停用 bge-small',
    items: [
      'NPC 语义识别（职责、近况）只保留 bge-large 一种编码器；配置里写 bge-small 现在视为无效配置，不再回退到旧小模型。',
      '测试服原本就显式配置为 bge-large（2 进程、每进程 4 线程），玩家侧行为不变；不设任何 NPC_INTENT_* 时默认也是 large。',
      '旧小模型的代码文件保留，但已无法从配置进入。'
    ],
    source: 'NPC-SEMANTIC-LARGE-ONLY-20261109-01 · server/tests/npc-semantic-vectors.test.ts / npc-semantic-process.test.ts'
  },
  { version: '0.2.72', date: '2026-11-09', kind: '修复', title: '批量出售、同页交接任务与默认回合制',
    items: ['商店支持按数量或全部出售同种物品。', '求仙完成后收起破庙那位等已完主线话题。', 'NPC交谈页直接接取和交付任务，保留原确认步骤。', '未选择交手方式的角色默认逐回合出招，已保存的选择保持。'],
    source: 'DEPLOY-PLAYER-FIXES-20261109-01' },
  { version: '0.2.71', date: '2026-11-09', kind: '修复', title: '修复逐字回忆被同行守卫误改',
    items: ['有本人当前NPC对话快照证明的逐字引用保持原文，不被误当作新同行承诺。', '普通生成、复合行动要求和缺失来源继续使用原守卫；不新增生活事实披露。'],
    source: 'NPC-CHAT-RECALL-GUARD-20261109-01' },
  {
    version: '0.2.70', date: '2026-11-09', kind: '修复',
    title: 'NPC连续接话、规则回复语境与补判并发结算',
    items: [
      '未发送的并发拒绝按零费用结算并保留尝试次数；历史未知账不自动解封。',
      '简短回应继续走已有聊天能力，规则回复按本次双方归属进入有界语境。',
      '住店和酒价回提使用现有规则答复，不再误接生活酒坛故事。',
      '约束李慕白自述输出，改善学剑请求失败时的回应，原学艺门槛保持。'
    ],
    source: 'NPC-ADJ-SEALED-CAUSE-20261109-01 / NPC-CHAT-CONTINUITY-REPAIR-20261109-01'
  },
  {
    version: '0.2.69',
    date: '2026-11-08',
    kind: '功能',
    title: 'NPC 生活续写新增「与作者内容并行」设置（默认关）',
    items: [
      '管理页 /api/admin/npc-life-ai 新增「与作者内容并行」开关：默认关，行为与之前完全一致（作者内容优先、续写让路）',
      '打开后，参与的 NPC 不必等作者内容走完就能续写；AI 拍与作者拍可以同一天各一拍，每人每天最多一个 AI 拍，作者拍的出场日一天都不会被拖',
      '总开关、参与名单、每日额度、网关让路和独立并发位都不变；关掉并行即回到作者优先'
    ],
    source: 'NPC-LIFE-AI-PARALLEL-01 · D-NPC-LIFE-AI-01 · server/tests/npc-life-ai-store.test.ts'
  },
  {
    version: '0.2.68',
    date: '2026-11-08',
    kind: '功能',
    title: '后台总览页：所有管理页、数据接口和闲聊接口一处查看',
    items: [
      '新增 /api/admin：把 AI 配置、NPC 生活续写、账号对照、版本更新记录、NPC 闲聊手动操作台等页面，以及只读数据接口、会改东西的接口、玩家端闲聊接口和本机工具集中成一张清单',
      '填入管理令牌后显示实时指标（服务版本、AI 开关与模型、近 24 小时调用与 token、NPC 续写状态），只读接口可直接点「查看」',
      '页面本身不含数据，不改任何玩法、存档或开关；测试会核对清单里的接口都真实存在，新增后台接口漏登记会报错'
    ],
    source: 'ADMIN-HUB-01 · server/src/routes/admin-hub-page.ts · server/tests/admin-hub.test.ts'
  },
  {
    version: '0.2.67',
    date: '2026-11-08',
    kind: '功能',
    title: 'NPC 生活小事自动续写（测试服小范围试开）',
    items: [
      '大模型在后台为少数参与的 NPC 续写生活小事（每段 4 拍），规则校验通过才写入存档；只在人物卡、场景痕迹、聊天与「你不在时」出现，不进公共日志和传闻，不涉及数值、物品、关系与奖励。',
      '新增管理页 /api/admin/npc-life-ai：总开关、参与名单、每段全文与 token 用量、被拒稿件及原因、撤回；总开关随发布默认关闭，试开 3 个 NPC 由管理员手动打开。',
      '续写使用独立的并发位，不占用聊天、补判、认知共用的两个槽位；泛问「你最近在忙些什么」现在会读到 NPC 最新一拍。'
    ],
    source: 'NPC-LIFE-AI-GEN-01 · D-NPC-LIFE-AI-01 · artifacts/npc-life-ai-20261107/'
  },
  {
    version: '0.2.66',
    date: '2026-11-08',
    kind: '修复',
    title: 'NPC近期对话扩容与快速重连记忆',
    items: [
      '重要NPC最多保留近6轮、普通闲聊最多近4轮；满载先舍弃较早新增历史，原8KB/4KB载荷上限、规则事实和调用预算保持。',
      '同账号同地点在60秒及4世界刻内快速返回可接续短期语境；旧异步回复立即失效，社交收尾与冷却保持。',
      '规则直接回答的玩家原问在提交后记入有界会话，避免只有AI回复才接得住上一问；原话不落库，重启后依靠既有规则摘要。'
    ],
    source: 'NPC-MEMORY-WINDOW-EXPAND-01 / NPC-MEMORY-REFRESH-RESUME-01 · artifacts/npc-memory-lifecycle-20261108/REPORT.md'
  },
  {
    version: '0.2.65',
    date: '2026-11-08',
    kind: '修复',
    title: 'NPC聊天分流与逐轮回复追踪',
    items: [
      '统一处理整句对话引号和当前NPC称呼，避免普通聊天误回撤销办事或误选称呼里的物品事件；原始输入仍保留在本轮展示与会话历史。',
      '赠予、索取和代办请求在补判与闲聊之前回到规则或原确认入口；引用、否定和历史叙述分别处理，NPC名单与行动权限保持。',
      '给聊天请求、Usage和最终回复增加服务端轮次追踪，区分规则、模型和失败回退，修正测试脚本对迟到回复的归属。'
    ],
    source: 'NPC-AMBIENT-ROUTING-REPAIR-01 · artifacts/npc-ambient-routing-repair-20261107/REPORT.md'
  },
  {
    version: '0.2.64',
    date: '2026-11-08',
    kind: '功能',
    title: '每次提交自动收录一条更新记录',
    items: [
      '新增 git post-commit hook：每次提交自动把该次提交（hash / 作者 / 日期 / 说明）收录进版本更新页的「提交流水」区。',
      'npm run release:notes 与 npm run release:version 串联，发布前按 git log 兜底对齐；独立 worktree 与漏装 hook 也不漏记录。',
      '版本号仍按 D-DEPLOY-VERSION-01 每次部署 +1；自动收录的是提交流水条目，不按提交递增版本。'
    ],
    source: 'TASKS AUTO-RELEASE-NOTES-01 · D-AUTO-RELEASE-NOTES-01 · tools/auto-release/'
  },
  {
    version: '0.2.63',
    date: '2026-11-07',
    kind: '功能',
    title: '测试服版本更新记录页上线',
    items: [
      '新增 /api/admin/update 版本更新记录页：按版本倒序展示每次更新的内容，并显示当前版本、服务状态、Node、运行时长、北京时间与已登记版本数。',
      '更新记录随源码维护，V0.2.57 起逐版登记并标注可核实依据；当前版本漏记时页面红字提示。',
      '页面为服务端自包含只读 HTML，零 JS、免令牌，不读取账号 / 世界 / AI / 环境变量，不改动玩法与数据。'
    ],
    source: 'TASKS ADMIN-UPDATE-PAGE-01 · D-ADMIN-UPDATE-PAGE-01 · 本页 release-notes.ts / admin-update-page.ts'
  },
  {
    version: '0.2.62',
    date: '2026-11-07',
    kind: '运维',
    title: '语义补判额度上调（NPC-ADJ-LIMIT-RAISE）',
    items: [
      '语义补判全服上限由 200 次 / 现实日提高到 2000 次 / 现实日。',
      '个人额度由 20 次改为每玩家 × 每 NPC 各 20 次；共享总数 1536 → 3336。',
      'token 与金额日限额 ×10（最坏预占 ¥5.024 / 日）；耐心规则、阈值、名单、权限未改。'
    ],
    source: 'AI-CONTEXT 2026-11-07 NPC-ADJ-LIMIT-RAISE DONE（V0.2.62 已保档发布测试服）· D-NPC-ADJ-LIMIT-20261107'
  },
  {
    version: '0.2.61',
    date: '2026-11-07',
    kind: '运维',
    title: '部署版本强制递增与统一版本检查',
    items: [
      '每次部署（全量 / 专项 / 仅前端 / 仅配置）补丁版本必须 +1，同版、降版、跳号一律拒绝。',
      '统一版本检查器校验根目录、前后端 package 与 lock、config.VERSION 六处一致；不一致禁止打包。',
      '测试服已发布 V0.2.61，/health 与登录页版本号同步。'
    ],
    source: 'TASKS DEPLOY-VERSION-01 · D-DEPLOY-VERSION-01 · artifacts/deploy-version-20261107/REPORT.md'
  },
  {
    version: '0.2.60',
    date: '2026-11-06',
    kind: '功能',
    title: 'AI 用量按模型统计',
    items: [
      'AI 配置页新增「按模型 · 哪个调用最多」统计表：调用数、占比、成功 / 失败、输入 / 输出 token、均次、p50、p95。',
      '零新增端点、零新增 SQL，页面不重算聚合、不硬编码模型名；时间窗沿用既有近 1 小时 / 24 小时 / 7 天 / 全部。'
    ],
    source: 'STATUS AI-USAGE-BY-MODEL-01 · 提交 8beb3b966'
  },
  {
    version: '0.2.59',
    date: '2026-11-06',
    kind: '功能',
    title: 'NPC 日常（默认关闭）与 UX-R2 第二轮',
    items: [
      '八人日常 P0–P5 与 UX-R2 第二轮 UX / UE 精修同批提交；日常源码默认关闭。',
      '升版后在测试服单独开启 NPC_DAILY_LIFE_ENABLED，并留保档回退脚本；玩家身份与数据库原位保持。'
    ],
    source: '提交 9131283b3 / 2639a1bf2 · AI-CONTEXT 2026-11-06 升版记录'
  },
  {
    version: '0.2.58',
    date: '2026-11-04',
    kind: '修复',
    title: '引导移动后收起地图',
    items: [
      '实操引导发起移动后关闭地图，让下一步引导重新可见。'
    ],
    source: '提交 d31bcfc5d / a7a0ebbd0'
  },
  {
    version: '0.2.57',
    date: '2026-11-04',
    kind: '修复',
    title: '普通 NPC 不再重复同一句台词',
    items: [
      '修复普通 NPC 声音单一、反复回声同一固定句的问题。'
    ],
    source: '提交 2a482f803 / a23211bc1（AI-VOICE-VARIETY-01）'
  }
];

/** 取某一版的记录；没有登记就返回 undefined（页面据此提示漏记）。 */
export function releaseNoteFor(version: string): ReleaseNote | undefined {
  return RELEASE_NOTES.find((n) => n.version === version);
}

/**
 * 数据完整性检查：版本号格式、重复、倒序、必填字段。
 * 通过返回 null；不通过返回中文原因（可直接打印，便于发布前用命令验收）。
 */
export function releaseNotesIssue(): string | null {
  const seen = new Set<string>();
  let previous = Number.POSITIVE_INFINITY;
  for (const note of RELEASE_NOTES) {
    if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(note.version))
      return '版本号格式不合法：' + note.version;
    if (seen.has(note.version)) return '版本号重复：' + note.version;
    seen.add(note.version);
    const patch = Number(note.version.split('.')[2]);
    if (patch > previous) return '记录没有按版本号倒序排列：' + note.version;
    previous = patch;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(note.date)) return '日期格式不合法：' + note.version;
    if (!note.title || note.items.length === 0 || !note.source)
      return '缺少标题 / 更新内容 / 依据：' + note.version;
  }
  return null;
}
