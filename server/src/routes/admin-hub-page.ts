/**
 * 后台总览页（GET /admin 与 /admin/index，经 nginx 即 /api/admin）。
 * 把分散在各处的管理页、只读数据接口、写接口和闲聊相关接口收在一张清单里，并在填入令牌后给出几个实时指标。
 * 与 /admin/ai 同口径：服务端直接吐自包含 HTML，不含任何数据；令牌共用 localStorage 的 daowu.adminToken；
 * 动态内容一律 textContent 写入。清单在 HUB_CATALOG 一处维护，新增管理端点时在这里补一行（测试会核对清单里的路径都真实存在）。
 * ⚠️ 页面脚本是模板串里的 JS：不许出现反引号、美元花括号和反斜杠转义。
 */

export type HubGroup = 'page' | 'read' | 'write' | 'chat' | 'local';
export type HubAuth = 'none' | 'admin' | 'player' | 'local';

export interface HubItem {
  group: HubGroup;
  title: string;
  method: 'GET' | 'POST' | '';
  /** 相对 API 根（即 /api/）的路径；local 组为本机路径 */
  path: string;
  auth: HubAuth;
  what: string;
  /** 只读数据接口的查看按钮可带的查询串（例如限制条数） */
  query?: string;
  /** true = path 相对站点根（如 /qa/…，由网页容器直接提供），不是 /api/ 下的服务端路由 */
  site?: boolean;
}

export const HUB_GROUPS: readonly { id: HubGroup; title: string; note: string }[] = [
  { id: 'page', title: '管理页面', note: '点开即用；页面本身不含数据，进去后填同一个 X-Admin-Token。' },
  { id: 'read', title: '只读数据接口', note: '需要令牌；这里的「查看」按钮直接读出 JSON，不改任何东西。' },
  { id: 'write', title: '会改东西的接口', note: '不在本页放按钮，只说明用途和风险；要用请去对应管理页或带令牌手动调用。' },
  { id: 'chat', title: '闲聊 / 对话相关', note: '玩家端接口走玩家令牌，不是管理令牌；NPC 对话本身经 /action（talk），这里只列入口与对应的管理侧观测。' },
  { id: 'local', title: '本机工具与报告', note: '不在服务器上，只在这台开发机；路径相对仓库根。' }
];

/** Module endpoints still come exclusively from HUB_CATALOG. */
export const HUB_CONTENT_MODULES = [
  { id: 'items', title: '物品编辑器', mark: '物', summary: '打造新的物品，为玩家安排获取与使用的方式。', features: ['物品参数', '装备与恢复品', '商店来源'] },
  { id: 'spells', title: '法术编辑器', mark: '术', summary: '从学习书册到交手出招，配置一门完整的法术。', features: ['学习条件', '消耗与冷却', '战斗效果'] },
  { id: 'npcs', title: 'NPC 编辑器', mark: '人', summary: '为世界添一位有来历、有性格、能交谈的人。', features: ['初始身份与性格', '地点与移动', '规则台词'] },
  { id: 'monsters', title: '怪物编辑器', mark: '兽', summary: '配置山野中的对手，以及战胜它们后的收获。', features: ['战斗属性', '既有打法', '掉落与猎场'] }
] as const;

/** Presentation only; links and permissions remain in HUB_CATALOG. */
const HUB_MANAGEMENT = [
  { path: 'admin/ai', mark: '智', label: 'AI 配置', summary: '管理模型、接口与用量设置。', features: ['模型与密钥', '模型池', '连接自测'] },
  { path: 'admin/npc-life-ai', mark: '生', label: 'NPC 生活续写', summary: '查看人物近况，管理续写名单与额度。', features: ['参与名单', '生成记录', '撤回管理'] },
  { path: 'admin/accounts', mark: '账', label: '账号与角色', summary: '对照玩家账号、角色资料与当前进度。', features: ['账号查询', '角色资料', '口令重置'] },
  { path: 'admin/update', mark: '录', label: '版本更新记录', summary: '查看当前版本、发布内容与运行信息。', features: ['当前版本', '更新说明', '提交流水'] }
] as const;

export const HUB_CATALOG: readonly HubItem[] = [
  { group: 'page', title: '内容编辑 · NPC', method: 'GET', path: 'admin/content/npcs', auth: 'none', what: '普通人物创作、初始性格和规则台词；同事务发布并保留人物经历。' },
  { group: 'read', title: 'NPC 编辑数据', method: 'GET', path: 'admin/content/npcs-data', auth: 'admin', what: '内置只读、自建可编辑，独立草稿与发布历史。' },
  { group: 'write', title: 'NPC：校验预览', method: 'POST', path: 'admin/content/npcs-validate', auth: 'admin', what: '校验身份、地点、性格与规则台词。' },
  { group: 'write', title: 'NPC：保存草稿', method: 'POST', path: 'admin/content/npcs-draft', auth: 'admin', what: '独立草稿，不改变游戏世界。' },
  { group: 'write', title: 'NPC：发布草稿', method: 'POST', path: 'admin/content/npcs-publish', auth: 'admin', what: '原世界事务发布，保留已有位置、关系与记忆。' },
  { group: 'write', title: 'NPC：回退配置', method: 'POST', path: 'admin/content/npcs-rollback', auth: 'admin', what: '追加回退版本，新增人物停用，人物经历保留。' },
  { group: 'write', title: 'NPC：丢弃草稿', method: 'POST', path: 'admin/content/npcs-discard', auth: 'admin', what: '仅丢弃指定版本的草稿。' },
  { group: 'page', title: '内容编辑 · 怪物', method: 'GET', path: 'admin/content/monsters', auth: 'none', what: '自建野物属性、打法、掉落与公共猎场；内置只读可复制，空壳公开，数据需令牌。' },
  { group: 'read', title: '怪物编辑数据', method: 'GET', path: 'admin/content/monsters-data', auth: 'admin', what: '怪物、引用、草稿和发布历史。' },
  { group: 'write', title: '怪物：校验预览', method: 'POST', path: 'admin/content/monsters-validate', auth: 'admin', what: '校验属性、打法、掉落和猎场，不保存。' },
  { group: 'write', title: '怪物：保存草稿', method: 'POST', path: 'admin/content/monsters-draft', auth: 'admin', what: '草稿独立保存，不改变猎场。' },
  { group: 'write', title: '怪物：发布草稿', method: 'POST', path: 'admin/content/monsters-publish', auth: 'admin', what: '事务校验后同步安装怪物及打法，拒绝过期版本。' },
  { group: 'write', title: '怪物：回退配置', method: 'POST', path: 'admin/content/monsters-rollback', auth: 'admin', what: '追加回退版本，撤销自建出没但保留旧战斗。' },
  { group: 'write', title: '怪物：丢弃草稿', method: 'POST', path: 'admin/content/monsters-discard', auth: 'admin', what: '仅丢弃指定版本的草稿。' },
  { group: 'page', title: '内容编辑 · 法术', method: 'GET', path: 'admin/content/spells', auth: 'none', what: '法术目录、模板复制、学习条件、战斗效果与发布回退；空壳公开，数据需管理令牌。' },
  { group: 'read', title: '法术编辑数据', method: 'GET', path: 'admin/content/spells-data', auth: 'admin', what: '法术、书册引用、草稿和发布历史。' },
  { group: 'write', title: '法术：校验预览', method: 'POST', path: 'admin/content/spells-validate', auth: 'admin', what: '成对校验学习定义与战斗能力，不保存。' },
  { group: 'write', title: '法术：保存草稿', method: 'POST', path: 'admin/content/spells-draft', auth: 'admin', what: '独立草稿，不影响游戏。' },
  { group: 'write', title: '法术：发布草稿', method: 'POST', path: 'admin/content/spells-publish', auth: 'admin', what: '发布成对定义并持久化，拒绝过期版本。' },
  { group: 'write', title: '法术：回退配置', method: 'POST', path: 'admin/content/spells-rollback', auth: 'admin', what: '追加回退版本，自建法术停止新学习，已学保留。' },
  { group: 'write', title: '法术：丢弃草稿', method: 'POST', path: 'admin/content/spells-discard', auth: 'admin', what: '只删除指定版本的草稿。' },
  { group: 'page', title: '内容编辑 · 物品', method: 'GET', path: 'admin/content/items', auth: 'none',
    what: '物品检索、复制编辑、草稿、校验预览、普通商店上架、发布历史与回退。专用规则物品当前只读。' },
  { group: 'read', title: '物品编辑数据', method: 'GET', path: 'admin/content/items-data', auth: 'admin',
    what: '内容配置、草稿、商店选项和最近30次发布；不包含玩家背包或账号。' },
  { group: 'write', title: '物品：校验预览', method: 'POST', path: 'admin/content/items-validate', auth: 'admin', what: '只校验和预览，不保存、不生效。' },
  { group: 'write', title: '物品：保存草稿', method: 'POST', path: 'admin/content/items-draft', auth: 'admin', what: '保存独立草稿，不改变游戏物品。' },
  { group: 'write', title: '物品：发布草稿', method: 'POST', path: 'admin/content/items-publish', auth: 'admin', what: '发布已保存且未过期的草稿，立即生效并持久化。' },
  { group: 'write', title: '物品：回退配置', method: 'POST', path: 'admin/content/items-rollback', auth: 'admin', what: '追加回退版本；新物品保留定义但撤销新增上架，不覆盖玩家数据。' },
  { group: 'write', title: '物品：丢弃草稿', method: 'POST', path: 'admin/content/items-discard', auth: 'admin', what: '删除指定版本的草稿，不改变已发布物品。' },
  { group: 'page', title: 'AI 配置', method: 'GET', path: 'admin/ai', auth: 'none',
    what: '看/改 AI 接口（地址、模型、轻重模型池、思考池、密钥只显示掩码），可回退到 .env，可做一次真实自测。NPC 闲聊、补判、润色都用这里的模型池。' },
  { group: 'page', title: 'NPC 生活续写', method: 'GET', path: 'admin/npc-life-ai', auth: 'none',
    what: '模型为 NPC 自动续写生活小事：总开关、参与名单、额度、已生成的段（全文与 token）、被拒稿、撤回、立即生成。' },
  { group: 'page', title: '账号对照', method: 'GET', path: 'admin/accounts', auth: 'none',
    what: '玩家账号与角色对照（邮箱、灵根体质出身、境界、所在、命格），可给已绑定邮箱的账号重置口令。' },
  { group: 'page', title: '版本更新记录', method: 'GET', path: 'admin/update', auth: 'none',
    what: '各版本发布记录、当前版本与运行信息、最近提交流水。不需要令牌，不含账号或配置数据。' },
  { group: 'page', title: 'NPC 闲聊手动操作台（QA）', method: 'GET', path: 'qa/npc-chat.html', auth: 'none', site: true,
    what: '手动与 NPC 聊天的测试台，由网页容器直接提供（不在 /api 下，源码在 tools/npc-chat-console-20261108/）。它会在测试服创建游客号并真的发起交谈、移动，不是只读页面；其他工作流维护。' },

  { group: 'read', title: '服务健康', method: 'GET', path: 'health', auth: 'none',
    what: '版本号、运行时长、是否正常。' },
  { group: 'read', title: 'AI 当前设置', method: 'GET', path: 'admin/ai-config', auth: 'admin',
    what: '生效的接口地址、主模型、各模型池、密钥掩码、哪些项被页面覆盖。' },
  { group: 'read', title: 'AI 用量统计（近 24 小时）', method: 'GET', path: 'admin/ai-stats', auth: 'admin', query: 'RECENT24H',
    what: '按用途、NPC、模型、日期汇总的调用数、成功率、token、延迟、估算成本。可加 from/to/npcId/model/kind 过滤。' },
  { group: 'read', title: 'AI 用量统计（全部）', method: 'GET', path: 'admin/ai-stats', auth: 'admin',
    what: '同上，不限时间。数据多时返回较长。' },
  { group: 'read', title: 'NPC 生活续写数据', method: 'GET', path: 'admin/npc-life-ai-data', auth: 'admin',
    what: '续写总开关、参与 NPC、今日发起数、各段全文与 token、被拒稿——NPC 生活续写页用的就是它。' },
  { group: 'read', title: '操作审计日志（最近 50 条）', method: 'GET', path: 'admin/audit-log', auth: 'admin', query: 'limit=50',
    what: '玩家动作、登录、管理操作、5xx，以及同一请求派发的 AI 调用。可按 actor/rid/ev/act/ok/q/from/to 过滤。' },
  { group: 'read', title: '世界状态', method: 'GET', path: 'admin/world', auth: 'admin',
    what: '当前天数时辰、NPC 位置、世界是否因无人在线而冻结。' },
  { group: 'read', title: '第二章进度统计', method: 'GET', path: 'admin/chapter2-stats', auth: 'admin',
    what: '第二章玩家进度与按玩家按日的 AI 使用汇总，可按 sectId 过滤进度。' },
  { group: 'read', title: '账号列表数据', method: 'GET', path: 'admin/accounts-data', auth: 'admin',
    what: '账号对照页用的数据，含邮箱，注意不要外传。' },

  { group: 'write', title: '修改 AI 设置', method: 'POST', path: 'admin/ai-config', auth: 'admin',
    what: '改接口地址/模型/模型池/密钥，立即生效不重启。非法值整体拒绝。请到「AI 配置」页操作。' },
  { group: 'write', title: '回退 AI 设置到 .env', method: 'POST', path: 'admin/ai-config/reset', auth: 'admin',
    what: '清掉页面上的所有覆盖，回到部署时的环境变量。' },
  { group: 'write', title: 'AI 自测', method: 'POST', path: 'admin/ai-selftest', auth: 'admin',
    what: '真的发一次模型调用，会记一行用量、产生一点费用。' },
  { group: 'write', title: 'NPC 续写：改设置', method: 'POST', path: 'admin/npc-life-ai-settings', auth: 'admin',
    what: '总开关、额度、参与名单。请到「NPC 生活续写」页操作。' },
  { group: 'write', title: 'NPC 续写：撤回一段', method: 'POST', path: 'admin/npc-life-ai-withdraw', auth: 'admin',
    what: '把某个 NPC 的一段 AI 生活小事从玩家可见处撤掉。' },
  { group: 'write', title: 'NPC 续写：立即生成', method: 'POST', path: 'admin/npc-life-ai-generate', auth: 'admin',
    what: '为指定 NPC 立刻请求一次续写（仍受总开关、日额度、作者优先、网关让路约束），会产生模型费用。' },
  { group: 'write', title: '重置口令', method: 'POST', path: 'admin/reset-password', auth: 'admin',
    what: '给已绑定邮箱的账号换口令；随机口令只在响应里出现一次。' },
  { group: 'write', title: '升格 NPC', method: 'POST', path: 'admin/promote', auth: 'admin',
    what: '按闭集理由把 NPC 升格为持久人物（验收探针用）。' },
  { group: 'write', title: '重置世界', method: 'POST', path: 'admin/reset-world', auth: 'admin',
    what: '⚠️ 破坏性：NPC 回原位、时辰归零。玩家数据不动，但已有第三章资料时会拒绝。' },

  { group: 'chat', title: '附近聊天（拉取）', method: 'GET', path: 'chat', auth: 'player',
    what: '玩家端：同地点的聊天增量，用 since 游标轮询。' },
  { group: 'chat', title: '附近聊天（刚进入时）', method: 'GET', path: 'chat/recent', auth: 'player',
    what: '玩家端：进入地点时拉最近一小段，并返回游标。' },
  { group: 'chat', title: '说话', method: 'POST', path: 'chat', auth: 'player',
    what: '玩家端：发一句话，可指向某人；经统一 Action 入口，不是私聊。' },
  { group: 'chat', title: '玩家行动（含与 NPC 交谈）', method: 'POST', path: 'action', auth: 'player',
    what: '玩家端：所有意图的唯一入口。与 NPC 交谈是其中的 talk 行动，之后才会走规则、本地语义、补判和模型润色。' },

  { group: 'local', title: 'NPC 续写定时监控', method: '', path: 'tools/npc-life-ai-monitor/README.md', auth: 'local',
    what: '每 30 分钟读一次测试服，异常弹 Windows 通知。记录在 artifacts/npc-life-ai-20261107/monitor/（alerts.log、latest.json）。' },
  { group: 'local', title: 'NPC 续写报告', method: '', path: 'artifacts/npc-life-ai-20261107/B3-REPORT.md', auth: 'local',
    what: '试开发布的事实、回滚路径、监控说明；同目录有 B0、B2 报告和联合验证报告。' },
  { group: 'local', title: '续写发布脚本', method: '', path: 'tools/npc-life-ai-release/deploy-remote.py', auth: 'local',
    what: '保档发布测试服的脚本（只重建后端，附回滚脚本，不还原数据库）。' }
];

/** 嵌入页面的 JSON：把 < 转成 <，避免 </script> 提前收尾（这里是普通 TS 字符串，反斜杠有效）。 */
function embed(v: unknown): string {
  return JSON.stringify(v).replace(/</g, '\\u003c');
}

export const ADMIN_HUB_PAGE_HTML: string = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>后台总览 · 天道无常</title>
<style>
  :root { --ink:#2b2620; --ink2:#6b6257; --line:#e2d9c9; --paper:#fbf8f2; --card:#fff; --cinnabar:#a4342a; --jade:#2f6b52; --gold:#9a7424; }
  * { box-sizing:border-box; }
  body { margin:0; padding:18px 14px 56px; background:var(--paper); color:var(--ink);
         font:14px/1.7 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif; }
  .wrap { max-width:900px; margin:0 auto; }
  html { scroll-padding-top:20px; }
  a:focus-visible,button:focus-visible,summary:focus-visible,input:focus-visible { outline:3px solid #93bba4; outline-offset:3px; }
  .top { display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:12px; margin-bottom:14px; }
  .top h1 { font-size:25px; font-weight:600; }
  .top .sub { margin:3px 0 0; }
  .nav { display:flex; flex-wrap:wrap; gap:6px; padding:5px; border:1px solid var(--line); border-radius:8px; background:white; }
  .nav a { color:var(--ink2); text-decoration:none; padding:7px 11px; border-radius:5px; min-height:40px; }
  .nav a:hover { background:var(--paper); color:var(--jade); }
  .section-note { margin:5px 0 0; }
  .management-grid { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:12px; margin-top:14px; }
  .management-card { display:flex; flex-direction:column; min-width:0; background:white; border:1px solid var(--line); border-radius:10px; padding:18px; }
  .management-card h3 { font-size:16px; margin:0; }
  .management-card p { color:var(--ink2); font-size:13px; margin:12px 0; }
  .management-card .module-mark { width:35px; height:35px; font-size:19px; background:#f2eee5; color:#806b45; }
  .management-card .module-features { margin-bottom:14px; }
  .management-open { display:block; margin-top:auto; padding:9px 12px; min-height:44px; text-align:center; border:1px solid var(--line); border-radius:6px; color:var(--jade); text-decoration:none; }
  .management-open:hover { background:#edf3eb; border-color:var(--jade); }
  .reference { border:1px solid var(--line); border-radius:8px; background:white; margin:10px 0; padding:0 14px; }
  .reference>summary { cursor:pointer; padding:13px 0; font-weight:600; }
  .reference .card { border:0; margin:0; padding:0 0 14px; }
  .reference .item { padding:12px 0; }
  #results { margin-top:24px; }
  h1 { font-size:19px; letter-spacing:.12em; font-weight:400; margin:0 0 4px; }
  h2 { font-size:15px; margin:26px 0 2px; letter-spacing:.06em; }
  .sub, .tiny { color:var(--ink2); font-size:12.5px; }
  .card { background:var(--card); border:1px solid var(--line); border-radius:6px; padding:10px 14px; margin:8px 0; }
  label { display:block; font-size:12.5px; color:var(--ink2); margin:6px 0 2px; }
  input[type=text], input[type=password] { width:100%; padding:7px 9px; border:1px solid var(--line); border-radius:4px; font:inherit; background:#fff; }
  button { font:inherit; padding:4px 12px; border:1px solid var(--ink); background:var(--ink); color:#fff; border-radius:4px; cursor:pointer; }
  button.ghost { background:transparent; color:var(--ink); }
  button:disabled { opacity:.45; cursor:default; }
  .row { display:flex; flex-wrap:wrap; gap:10px; align-items:center; }
  .status { min-height:1.6em; margin:8px 0; font-size:13px; }
  .status.ok { color:var(--jade); } .status.err { color:var(--cinnabar); }
  .tiles { display:grid; grid-template-columns:repeat(auto-fit,minmax(190px,1fr)); gap:8px; margin:8px 0; }
  .tile { background:var(--card); border:1px solid var(--line); border-radius:6px; padding:8px 12px; }
  .tile .k { font-size:12px; color:var(--ink2); } .tile .v { font-size:15px; margin-top:2px; word-break:break-all; }
  .tile .v.ok { color:var(--jade); } .tile .v.bad { color:var(--cinnabar); }
  .item { display:flex; flex-wrap:wrap; gap:6px 12px; align-items:baseline; padding:7px 0; border-bottom:1px dashed var(--line); }
  .item:last-child { border-bottom:0; }
  .item .ti { min-width:11em; font-weight:600; }
  .item .wh { flex:1 1 18em; color:var(--ink2); font-size:13px; }
  .item .pa { font:12px/1.4 Consolas,monospace; color:var(--ink2); word-break:break-all; }
  .pill { display:inline-block; font-size:11.5px; padding:0 7px; border:1px solid var(--line); border-radius:9px; color:var(--ink2); margin-right:4px; }
  .pill.admin { color:var(--gold); border-color:var(--gold); } .pill.player { color:var(--jade); border-color:var(--jade); }
  .pill.m-POST { color:var(--cinnabar); border-color:var(--cinnabar); }
  a.go { color:var(--ink); }
  pre { white-space:pre-wrap; word-break:break-all; background:#f4efe5; padding:8px; border-radius:4px; font-size:12px; margin:6px 0; max-height:420px; overflow:auto; }
  .workshop { margin:24px 0 30px; }
  .workshop-head { display:flex; align-items:baseline; justify-content:space-between; gap:12px; }
  .workshop-head h2 { margin:0; font-size:20px; font-weight:600; }
  .module-grid { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:14px; margin-top:14px; }
  .module { min-width:0; background:var(--card); border:1px solid var(--line); border-radius:10px; padding:20px; }
  .module-heading { display:flex; gap:12px; align-items:center; }
  .module-mark { display:grid; place-items:center; width:42px; height:42px; flex-shrink:0; border-radius:9px; background:#edf3eb; color:var(--jade); font:22px Georgia,"Songti SC",serif; }
  .module-spells .module-mark { background:#eef0f7; color:#5a6386; }
  .module-npcs .module-mark { background:#f7eee1; color:#94713c; }
  .module-monsters .module-mark { background:#f5eae5; color:#9b5e48; }
  .module h3 { font-size:17px; margin:0; font-weight:600; }
  .module-summary { min-height:48px; margin:14px 0 12px; color:var(--ink2); }
  .module-features { display:flex; flex-wrap:wrap; gap:6px; margin-bottom:18px; }
  .module-feature { font-size:12px; background:var(--paper); color:var(--ink2); border-radius:4px; padding:3px 8px; }
  .module-open { display:block; text-align:center; text-decoration:none; border:1px solid var(--jade); background:var(--jade); color:white; padding:10px 12px; border-radius:6px; min-height:44px; }
  .module-open:hover { background:#245740; }
  .module a:focus-visible,.module summary:focus-visible { outline:3px solid #93bba4; outline-offset:3px; }
  .module-details { margin-top:14px; border-top:1px solid var(--line); padding-top:10px; }
  .module-details summary { cursor:pointer; font-size:12px; color:var(--ink2); padding:4px 0; }
  .module .item { align-items:center; padding:10px 0; }
  .module .item .ti { min-width:0; width:100%; font-size:12px; }
  .module .item .wh { flex-basis:100%; font-size:12px; }
  .module .item .pa { width:100%; font-size:11px; overflow-wrap:anywhere; }
  @media(max-width:640px) { .module-grid,.management-grid { grid-template-columns:1fr; } .module { padding:17px; } .module-summary { min-height:0; } .workshop-head { align-items:center; } .nav { width:100%; justify-content:space-between; } .nav a { padding:7px 8px; } .item .ti { min-width:0; } .item .pa { max-width:100%; overflow-wrap:anywhere; } button { min-height:40px; } }
</style>
</head>
<body>
<div class="wrap">
  <header class="top">
    <div><h1>后台总览</h1><p class="sub">维护世界内容，查看运行状态，管理玩家与 AI。</p></div>
    <nav class="nav" aria-label="后台分区"><a href="#overview">运行概况</a><a href="#management">常用管理</a><a href="#workshop">内容工坊</a><a href="#reference">工具与资料</a></nav>
  </header>

  <section id="overview" aria-labelledby="overview-title">
  <h2 id="overview-title">运行概况</h2>
  <div class="card">
    <label for="tok">管理令牌</label>
    <input type="password" id="tok" autocomplete="off" aria-describedby="token-help">
    <p id="token-help" class="tiny section-note">与各管理页共用；保存在当前浏览器。填入后可读取实时指标。</p>
    <div class="row" style="margin-top:8px"><button id="load">读取实时指标</button></div>
  </div>
  <div id="status" class="status" role="status" aria-live="polite"></div>
  <div class="tiles" id="tiles"></div>
  </section>

  <section class="workshop" id="management" aria-labelledby="management-title">
    <div class="workshop-head"><h2 id="management-title">常用管理</h2><span class="tiny">日常维护入口</span></div>
    <p class="sub section-note">选择要处理的事务，进入对应管理页。</p>
    <div class="management-grid" id="management-pages"></div>
  </section>

  <section class="workshop" id="workshop" aria-labelledby="workshop-title">
    <div class="workshop-head"><h2 id="workshop-title">内容工坊</h2><span class="tiny">四个独立模块</span></div>
    <p class="sub">选择要维护的内容。各模块均支持草稿、校验预览、发布与回退，沿用同一管理令牌。</p>
    <div class="module-grid" id="content-modules"></div>
  </section>

  <section id="reference" aria-labelledby="reference-title">
    <div class="workshop-head"><h2 id="reference-title">工具与资料</h2><span class="tiny">按需展开</span></div>
    <p class="sub section-note">查询数据、查看接口说明，或进入测试工具。</p>
    <div id="groups"></div>
  </section>

  <section id="results" hidden>
  <h2>查看结果</h2>
  <div class="card">
    <div class="row"><span id="viewing" class="tiny">点上面任一「查看」，结果显示在这里。</span><button class="ghost" id="copy" hidden>复制</button></div>
    <pre id="out" hidden></pre>
  </div>
  </section>
</div>
<script>
(function () {
  'use strict';
  var TOKEN_KEY = 'daowu.adminToken';
  var CATALOG = ${embed(HUB_CATALOG)};
  var GROUPS = ${embed(HUB_GROUPS)};
  var MODULES = ${embed(HUB_CONTENT_MODULES)};
  var MANAGEMENT = ${embed(HUB_MANAGEMENT)};
  var API = location.pathname.replace(/[/]admin([/]index)?[/]?$/, '/');
  var $ = function (id) { return document.getElementById(id); };
  var AUTH_TEXT = { none: '无需令牌', admin: '管理令牌', player: '玩家令牌', local: '本机' };

  function getToken() { try { return localStorage.getItem(TOKEN_KEY) || ''; } catch (e) { return ''; } }
  function setToken(v) { try { localStorage.setItem(TOKEN_KEY, v); } catch (e) { /* 无痕模式：忽略 */ } }
  function say(msg, cls) { var s = $('status'); s.textContent = msg; s.className = 'status' + (cls ? ' ' + cls : ''); }
  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; }

  function queryOf(it) {
    if (it.query === 'RECENT24H') return 'from=' + (Date.now() - 86400000);
    return it.query || '';
  }

  function show(title, text) {
    $('results').hidden = false;
    $('viewing').textContent = title; var o = $('out'); o.hidden = false; o.textContent = text; $('copy').hidden = false;
    o.scrollIntoView({ block: 'nearest' });
  }

  function fetchJson(path, query) {
    var url = API + path + (query ? '?' + query : '');
    return fetch(url, { headers: { 'x-admin-token': getToken() } }).then(function (r) {
      return r.text().then(function (t) { var j = null; try { j = JSON.parse(t); } catch (e) { /* 不是 JSON */ } return { status: r.status, json: j, text: t }; });
    });
  }

  function view(it) {
    var q = queryOf(it);
    show('读取中：' + it.title + ' …', '');
    fetchJson(it.path, q).then(function (r) {
      var body = r.json ? JSON.stringify(r.json, null, 2) : r.text;
      if (body.length > 60000) body = body.slice(0, 60000) + String.fromCharCode(10) + '…（太长，已截断；完整内容请带令牌直接请求该接口）';
      show(it.title + '  [' + r.status + ']  ' + API + it.path + (q ? '?' + q : ''), body);
    }, function (e) { show(it.title + ' 失败', String(e)); });
  }

  function moduleEntries(m) {
    var prefix = 'admin/content/' + m.id;
    return CATALOG.filter(function (it) { return it.path === prefix || it.path.indexOf(prefix + '-') === 0; });
  }

  function inModule(it) {
    return MODULES.some(function (m) { var prefix = 'admin/content/' + m.id; return it.path === prefix || it.path.indexOf(prefix + '-') === 0; });
  }

  function renderModules() {
    var host = $('content-modules'); host.textContent = '';
    MODULES.forEach(function (m) {
      var entries = moduleEntries(m), page = entries.find(function (it) { return it.group === 'page'; });
      if (!page) return;
      var card = el('article', 'module module-' + m.id); card.dataset.module = m.id;
      var heading = el('div', 'module-heading');
      var mark = el('span', 'module-mark', m.mark); mark.setAttribute('aria-hidden', 'true'); heading.appendChild(mark);
      heading.appendChild(el('h3', '', m.title)); card.appendChild(heading);
      card.appendChild(el('p', 'module-summary', m.summary));
      var features = el('div', 'module-features');
      m.features.forEach(function (text) { features.appendChild(el('span', 'module-feature', text)); }); card.appendChild(features);
      var link = el('a', 'module-open', '打开' + m.title); link.href = API + page.path; link.target = '_blank'; link.rel = 'noopener'; card.appendChild(link);
      var details = el('details', 'module-details'); details.appendChild(el('summary', '', '接口与权限（' + entries.length + '）'));
      entries.forEach(function (it) {
        var row = el('div', 'item'); row.appendChild(el('div', 'ti', it.title));
        var text = el('div', 'wh', it.what), tags = el('div', '');
        tags.appendChild(el('span', 'pill m-' + it.method, it.method)); tags.appendChild(el('span', 'pill ' + it.auth, AUTH_TEXT[it.auth])); text.insertBefore(tags, text.firstChild); row.appendChild(text);
        if (it.group === 'read') { var b = el('button', 'ghost', '查看数据'); b.addEventListener('click', function () { view(it); }); row.appendChild(b); }
        row.appendChild(el('div', 'pa', API + it.path)); details.appendChild(row);
      });
      card.appendChild(details); host.appendChild(card);
    });
  }

  function render() {
    renderModules();
    var management = $('management-pages'); management.textContent = '';
    MANAGEMENT.forEach(function (m) {
      var page = CATALOG.find(function (it) { return it.group === 'page' && it.path === m.path; });
      if (!page) return;
      var card = el('article', 'management-card'); card.dataset.path = page.path;
      var heading = el('div', 'module-heading'), mark = el('span', 'module-mark', m.mark); mark.setAttribute('aria-hidden', 'true'); heading.appendChild(mark);
      heading.appendChild(el('h3', '', m.label)); card.appendChild(heading); card.appendChild(el('p', '', m.summary));
      var features = el('div', 'module-features'); m.features.forEach(function (text) { features.appendChild(el('span', 'module-feature', text)); }); card.appendChild(features);
      var link = el('a', 'management-open', '打开' + m.label); link.href = (page.site ? '/' : API) + page.path; link.target = '_blank'; link.rel = 'noopener'; card.appendChild(link); management.appendChild(card);
    });
    var host = $('groups'); host.textContent = '';
    GROUPS.forEach(function (g) {
      var items = CATALOG.filter(function (i) { return i.group === g.id && !inModule(i) && !MANAGEMENT.some(function (m) { return i.group === 'page' && i.path === m.path; }); });
      if (!items.length) return;
      var titles = { page: '测试工具', read: '数据查询', write: '管理操作说明', chat: '玩家对话接口', local: '本机工具与报告' };
      var details = el('details', 'reference'); details.dataset.group = g.id;
      details.appendChild(el('summary', '', titles[g.id] + '（' + items.length + '）'));
      details.appendChild(el('div', 'tiny', g.id === 'page' ? '测试台会创建游客并发起真实交谈、移动，请按需使用。' : g.note));
      var card = el('div', 'card');
      items.forEach(function (it) {
        var row = el('div', 'item');
        row.appendChild(el('div', 'ti', it.title));
        var wh = el('div', 'wh', it.what);
        var tags = el('div', '');
        if (it.method) tags.appendChild(el('span', 'pill m-' + it.method, it.method));
        tags.appendChild(el('span', 'pill ' + it.auth, AUTH_TEXT[it.auth] || it.auth));
        wh.insertBefore(tags, wh.firstChild);
        row.appendChild(wh);
        var pa = el('div', 'pa');
        if (it.auth === 'local') pa.textContent = it.path;
        else {
          var full = (it.site ? '/' : API) + it.path;
          pa.textContent = (it.method || 'GET') + ' ' + full;
          if (g.id === 'page') {
            var a = el('a', 'go', '打开'); a.href = full; a.target = '_blank'; a.rel = 'noopener';
            row.appendChild(a);
          } else if (g.id === 'read') {
            var b = el('button', 'ghost', '查看'); b.addEventListener('click', function () { view(it); });
            row.appendChild(b);
          }
        }
        row.appendChild(pa);
        card.appendChild(row);
      });
      details.appendChild(card); host.appendChild(details);
    });
  }

  function tile(k, v, cls) {
    var t = el('div', 'tile'); t.appendChild(el('div', 'k', k)); t.appendChild(el('div', 'v' + (cls ? ' ' + cls : ''), v)); $('tiles').appendChild(t);
  }

  function fmtDur(s) { if (!(s >= 0)) return '?'; var d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600); return d ? d + ' 天 ' + h + ' 小时' : h + ' 小时 ' + Math.floor(s % 3600 / 60) + ' 分'; }

  function loadTiles() {
    var tok = $('tok').value.trim(); setToken(tok);
    $('tiles').textContent = ''; say('读取中…');
    var since = 'from=' + (Date.now() - 86400000);
    Promise.all([fetchJson('health', ''), fetchJson('admin/ai-config', ''), fetchJson('admin/ai-stats', since), fetchJson('admin/npc-life-ai-data', '')]).then(function (rs) {
      var h = rs[0].json, cfg = rs[1], st = rs[2], life = rs[3];
      if (h && h.ok) tile('服务', 'V' + h.version + ' · 已运行 ' + fmtDur(h.uptime), 'ok'); else tile('服务', '健康检查失败', 'bad');
      if (cfg.status === 403) { say('令牌不对，或服务端没有配置 ADMIN_TOKEN。', 'err'); return; }
      if (cfg.json && cfg.json.ok) {
        var c = cfg.json;
        tile('AI 总开关', c.enabled ? '开（环境变量）' : '关', c.enabled ? 'ok' : 'bad');
        tile('主模型 / 来源', (c.model || '?') + ' · ' + (c.source === 'db' ? '页面覆盖' : '.env'));
        tile('轻 / 重模型池', (c.poolLight || []).length + ' / ' + (c.poolHeavy || []).length + ' 个');
      }
      if (st.json && st.json.ok) {
        var o = st.json.overall || {};
        tile('近 24 小时 AI 调用', (o.calls || 0) + ' 次，失败 ' + (o.failure || 0), (o.failure || 0) > 0 && (o.failure / Math.max(1, o.calls)) > 0.2 ? 'bad' : '');
        tile('近 24 小时 token', String(o.totalTokens || 0) + (o.unknownTokenCalls ? '（另有 ' + o.unknownTokenCalls + ' 次未知）' : ''));
      }
      if (life.json && life.json.ok) {
        var s = life.json.settings || {}, t = life.json.today || {}, n = (life.json.npcs || []).filter(function (x) { return x.enabled; });
        var yielding = n.filter(function (x) { return x.authorBusy && !x.openArc; }).length;
        tile('NPC 续写', s.enabled ? ('开，参与 ' + n.length + ' 人，让路 ' + yielding) : '关', s.enabled ? 'ok' : '');
        tile('续写今日 / 已生成段', (t.started || 0) + '/' + (s.dailyGenerate || 0) + ' · ' + (life.json.arcs || []).length + ' 段');
      }
      say('已读取。', 'ok');
    }, function (e) { say('读取失败：' + e, 'err'); });
  }

  $('tok').value = getToken();
  $('load').addEventListener('click', loadTiles);
  $('copy').addEventListener('click', function () {
    var t = $('out').textContent;
    if (navigator.clipboard) navigator.clipboard.writeText(t).then(function () { say('已复制。', 'ok'); }, function () { say('复制失败，请手动选择。', 'err'); });
  });
  render();
  if (getToken()) loadTiles();
})();
</script>
</body>
</html>`;
