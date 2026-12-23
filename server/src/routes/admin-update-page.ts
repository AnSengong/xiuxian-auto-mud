/**
 * ★ 版本更新页（GET /admin/update → 经 nginx 的 /api 前缀即 /api/admin/update）。
 *
 * 用户口径（2026-11-07）：「测试服务器上要增加一个页面，记录着我每次版本更新的
 * 相关内容还有版本信息等」。地址最初写作 /api/admin/updata，AnSen 随后指出是笔误，
 * 已按正确的英文 update 统一更正（2026-11-07，D-ADMIN-UPDATE-PAGE-01）。
 *
 * 与 admin-ai-page.ts / admin-accounts-page.ts 同一条路线：
 *   1. **服务端直接吐 HTML**，不进 web/ 前端包 —— 管理面不该出现在玩家 devtools 里；
 *      经 nginx 的 /api/* 前缀（会剥掉 /api）就能到达，不需要改 nginx，vite dev 同形。
 *   2. **零依赖、零构建、零 JavaScript** —— 前端构建坏了这页照样能开；
 *      版本信息与记录都在服务端渲染，刷新即最新，不轮询、不发第二次请求。
 *   3. **只读、免令牌**：本页只展示「产品版本 + 发布记录 + 提交流水 + 进程运行信息」，
 *      不读账号、世界状态、AI 设置、用量或任何 env 值，也不提供写操作。
 *      这与既有管理页的口径一致 —— 页面本体不含数据所以不设令牌门
 *      （/admin/ai、/admin/accounts 的 HTML 同样免令牌，受保护的是它们的数据端点）。
 *      ⚠️ 因此这里**绝不**拼入 ADMIN_TOKEN、AI key、玩家数据；新增字段前先过这条边界。
 *
 * 数据来源三处：config.ts 的 VERSION、domain/data/release-notes.ts 的 RELEASE_NOTES
 * （按版本人工写）、domain/data/commit-entries.ts 的 COMMIT_ENTRIES（git log 自动收录）。
 * 所有动态文本一律经 esc() 转义（数据是仓库内可信常量，也不给自己留 XSS 的口子）。
 *
 * ⚠️ 模板串里的注释不许出现反引号（会把模板串截断，tsc 报 TS1005 —— AI 页踩过）。
 */
import { releaseNotesIssue, releaseNoteFor, type ReleaseNote } from '../domain/data/release-notes.ts';
import { COMMIT_ENTRIES, type CommitEntry } from '../domain/data/commit-entries.ts';

export interface UpdatePageInfo {
  readonly version: string;
  readonly node: string;
  readonly uptimeSeconds: number;
  readonly dbOk: boolean;
  readonly now: number;
  readonly notes: readonly ReleaseNote[];
  readonly commits: readonly CommitEntry[];
}

const ESC_MAP: Record<string, string> = {
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
};

function esc(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ESC_MAP[c] ?? c);
}

function humanUptime(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  const parts = [d ? d + ' 天' : '', h ? h + ' 小时' : '', m ? m + ' 分' : '', s + ' 秒'];
  return parts.filter(Boolean).join(' ');
}

function beijingTime(ms: number): string {
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false
  }).format(new Date(ms));
}

function row(label: string, value: string): string {
  return '<div class="kv"><span>' + esc(label) + '</span><b>' + esc(value) + '</b></div>';
}

function entry(note: ReleaseNote, current: string): string {
  const head = '<div class="head"><span class="v">V' + esc(note.version) + '</span>'
    + '<span class="date">' + esc(note.date) + '</span>'
    + '<span class="tag">' + esc(note.kind) + '</span>'
    + (note.version === current ? '<span class="tag now">当前版本</span>' : '')
    + '</div>';
  const items = note.items.map((it) => '<li>' + esc(it) + '</li>').join('');
  return '<article class="entry">' + head
    + '<h2>' + esc(note.title) + '</h2>'
    + '<ul>' + items + '</ul>'
    + '<p class="src">依据：' + esc(note.source) + '</p>'
    + '</article>';
}

function commitRow(c: CommitEntry): string {
  return '<div class="commit">'
    + '<span class="hash">' + esc(c.hash) + '</span>'
    + '<span class="date">' + esc(c.date) + '</span>'
    + '<span class="author">' + esc(c.author) + '</span>'
    + '<span class="subject">' + esc(c.subject) + '</span>'
    + '</div>';
}

/** 纯函数：给定运行信息，返回一份自包含 HTML。不发请求、不碰数据库、不读环境变量。 */
export function renderUpdatePage(info: UpdatePageInfo): string {
  const issue = releaseNotesIssue();
  const missing = !releaseNoteFor(info.version);
  const stateClass = info.dbOk ? 'ok' : 'bad';
  const stateText = info.dbOk ? '服务正常' : '数据库异常';
  const notices = (missing
    ? '<p class="warn">当前版本 V' + esc(info.version) + ' 尚未登记更新内容：'
      + '请在 server/src/domain/data/release-notes.ts 最前面补一条，写清这一版改了什么。</p>'
    : '')
    + (issue ? '<p class="warn">版本记录数据校验未通过：' + esc(issue) + '</p>' : '');

  const kv = [
    row('服务状态', stateText),
    row('数据库', info.dbOk ? 'ok' : 'error'),
    row('Node', info.node),
    row('进程已运行', humanUptime(info.uptimeSeconds)),
    row('服务器时间（北京）', beijingTime(info.now)),
    row('已登记版本', info.notes.length + ' 个'),
    row('最近登记', info.notes.length ? 'V' + info.notes[0]!.version : '无'),
    row('已收录提交', info.commits.length + ' 条')
  ].join('');

  const timeline = info.notes.length
    ? info.notes.map((n) => entry(n, info.version)).join('')
    : '<p class="empty">还没有任何版本记录。</p>';

  const shown = info.commits.slice(0, 20);
  const commitList = shown.length
    ? shown.map(commitRow).join('')
      + (info.commits.length > shown.length
        ? '<p class="empty">仅显示最近 ' + shown.length + ' 条，共收录 ' + info.commits.length + ' 条。</p>'
        : '')
    : '<p class="empty">还没有收录任何提交。</p>';

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>版本更新 · 仙途自衍</title>
<style>
  :root { --ink:#2b2620; --ink2:#6b6257; --line:#e2d9c9; --paper:#fbf8f2; --cinnabar:#a4342a; --jade:#2f6b52; }
  * { box-sizing:border-box; }
  body { margin:0; padding:18px 14px 40px; background:var(--paper); color:var(--ink);
         font:14px/1.7 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif; }
  .wrap { max-width:760px; margin:0 auto; }
  h1 { font-size:19px; letter-spacing:.12em; font-weight:400; margin:0 0 4px; }
  .sub { color:var(--ink2); font-size:12.5px; margin:0 0 16px; }
  fieldset { border:1px solid var(--line); border-radius:4px; padding:12px 14px; margin:0 0 14px; }
  legend { font-size:12px; color:var(--ink2); letter-spacing:.16em; padding:0 6px; }
  .current { display:flex; align-items:baseline; gap:12px; flex-wrap:wrap; margin:0 0 10px; }
  .ver { font-size:30px; letter-spacing:.04em; font-weight:400; color:var(--cinnabar); }
  .state { font-size:12px; padding:2px 9px; border-radius:10px; border:1px solid var(--line); }
  .state.ok { color:var(--jade); border-color:#bcd4c5; }
  .state.bad { color:var(--cinnabar); border-color:#e0bdb8; }
  .kv { display:flex; justify-content:space-between; gap:12px; padding:4px 0;
        border-bottom:1px dashed var(--line); font-size:13px; }
  .kv:last-child { border-bottom:0; }
  .kv b { font-weight:400; text-align:right; word-break:break-all; }
  .kv span { color:var(--ink2); flex:0 0 auto; }
  .warn { margin:0 0 14px; padding:9px 12px; border:1px solid #e0bdb8; border-radius:4px;
          color:var(--cinnabar); background:#fff7f5; font-size:13px; }
  .timeline { border-left:2px solid var(--line); margin:0 0 18px; padding-left:16px; }
  .entry { position:relative; margin:0 0 18px; padding:12px 14px; background:#fff;
           border:1px solid var(--line); border-radius:4px; }
  .entry::before { content:""; position:absolute; left:-21px; top:18px; width:8px; height:8px;
                   border-radius:50%; background:var(--jade); border:2px solid var(--paper); }
  .head { display:flex; align-items:center; gap:9px; flex-wrap:wrap; }
  .v { font-size:16px; letter-spacing:.05em; color:var(--cinnabar); }
  .date, .src { color:var(--ink2); font-size:12px; }
  .tag { font-size:11px; padding:1px 7px; border:1px solid var(--line); border-radius:3px; color:var(--ink2); }
  .tag.now { color:var(--jade); border-color:#bcd4c5; }
  h2 { font-size:14px; font-weight:400; letter-spacing:.04em; margin:8px 0 6px; }
  ul { margin:0; padding-left:18px; }
  li { margin:3px 0; }
  .src { margin:9px 0 0; word-break:break-all; }
  .empty { color:var(--ink2); }
  .commits { font-size:12.5px; }
  .commit { display:flex; gap:8px; flex-wrap:wrap; padding:5px 0;
            border-bottom:1px dashed var(--line); }
  .commit:last-child { border-bottom:0; }
  .hash { color:var(--jade); font:12px/1.7 ui-monospace,Consolas,monospace; flex:0 0 auto; }
  .commit .date, .commit .author { color:var(--ink2); flex:0 0 auto; }
  .subject { word-break:break-all; }
  .notes { color:var(--ink2); font-size:12.5px; }
  .notes p { margin:5px 0; }
  code { font:12px/1.5 ui-monospace,Consolas,monospace; color:var(--ink); word-break:break-all; }
  .foot { color:var(--ink2); font-size:12px; text-align:center; margin-top:18px; }
  @media (max-width:420px) {
    .ver { font-size:25px; }
    .kv { font-size:12.5px; }
    .timeline { padding-left:12px; }
    .entry::before { left:-17px; }
  }
</style>
</head>
<body>
<div class="wrap">
  <h1>版本更新</h1>
  <p class="sub">仙途自衍 · 测试服版本记录页 · 只读</p>

  <fieldset>
    <legend>当前版本与服务信息</legend>
    <div class="current"><span class="ver">V${esc(info.version)}</span><span class="state ${stateClass}">${esc(stateText)}</span></div>
    ${kv}
  </fieldset>

  ${notices}

  <fieldset>
    <legend>历次更新</legend>
    <div class="timeline">${timeline}</div>
  </fieldset>

  <fieldset>
    <legend>提交流水（自动收录）</legend>
    <div class="commits">${commitList}</div>
  </fieldset>

  <fieldset>
    <legend>维护说明</legend>
    <div class="notes">
      <p>版本记录数据源：<code>server/src/domain/data/release-notes.ts</code>，按版本号倒序，最新在最前；每次部署升版时追加一条，写清这一版改了什么并给出依据。</p>
      <p>提交流水由 <code>tools/auto-release/post-commit.sh</code> 在每次提交后自动刷新，提交一次收录一条；数据文件 <code>server/src/domain/data/commit-entries.ts</code> 自动生成，请勿手改。发布前 <code>npm run release:notes</code> 按 git log 兜底对齐。</p>
      <p>版本号取自 <code>server/src/shared/config.ts</code> 的 VERSION，仍按 D-DEPLOY-VERSION-01 每次部署 +1（不按提交递增，避免部署校验拒绝跳号）；服务信息为本次请求实时读取，刷新即更新。</p>
      <p>本页自 V0.2.57 起逐版登记；更早的发布沿革见 README「测试服部署」与 <code>docs/construction/STATUS.md</code>。</p>
      <p>本页不含账号、世界状态、AI 设置与密钥，也不提供任何写操作。</p>
    </div>
  </fieldset>

  <p class="foot">仙途自衍 · 版本更新记录</p>
</div>
</body>
</html>`;
}
