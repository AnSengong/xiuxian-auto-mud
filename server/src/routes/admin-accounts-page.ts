/**
 * ★ **T-159：账号对照页**（`GET /admin/accounts` 直接吐这一份自包含 HTML）。
 *
 * 用户口径（2026-10-01）：「方便能对应账号」「初始人物的资料……我能对起来吗」——
 * 于是给一页对照：邮箱 ↔ 角色（灵根 / 体质 / 出身 / 境界 / 所在 / 注册 / 最后在线）。
 *
 * 与 `admin-ai-page.ts` 同一条路线（三个选择原样沿用）：
 *   1. **服务端直接吐 HTML**，不进 `web/` 前端包（管理面不该出现在玩家 devtools 里）；
 *   2. **零依赖、零构建**（没有 CDN、没有框架）—— 前端构建坏了这页也能开；
 *   3. 令牌存在**本页 localStorage**（`daowu.adminToken`，与 AI 页**同一个键**）。
 *
 * ★ **D-324（2026-11-03）：这页不再纯只读** —— 每行多了「重置密码」。
 *   由来：线上有玩家忘了口令，而账号体系没有找回（内网服无邮件通道）。
 *   边界：只对**已绑定邮箱**的行可用（游客行按钮禁用）；重置**不换 token、不踢会话**；
 *   随机临时口令**只在本次结果显示一次**，本页不缓存、不写 localStorage。
 *
 * ⚠️ 与 AI 页的两处不同（如实登记）：
 *   · 唯一的写操作是「重置密码」（「清掉令牌」只动本机 localStorage）；
 *   · 动态内容一律 `textContent` 写入 —— 邮箱是玩家输入过的字符串，**绝不拼进 innerHTML**。
 *
 * ⚠️ 模板串里的 JS 注释**不许出现反引号**（会把模板串截断，tsc 报 TS1005 —— AI 页踩过）。
 */

export const ADMIN_ACCOUNTS_PAGE_HTML: string = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>账号对照 · 天道无常</title>
<style>
  :root { --ink:#2b2620; --ink2:#6b6257; --line:#e2d9c9; --paper:#fbf8f2; --cinnabar:#a4342a; --jade:#2f6b52; }
  * { box-sizing:border-box; }
  body { margin:0; padding:18px 14px 40px; background:var(--paper); color:var(--ink);
         font:14px/1.7 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif; }
  .wrap { max-width:980px; margin:0 auto; }
  h1 { font-size:19px; letter-spacing:.12em; font-weight:400; margin:0 0 4px; }
  .sub { color:var(--ink2); font-size:12.5px; margin:0 0 16px; }
  fieldset { border:1px solid var(--line); border-radius:4px; padding:12px 14px; margin:0 0 14px; }
  legend { font-size:12px; color:var(--ink2); letter-spacing:.16em; padding:0 6px; }
  label { display:block; font-size:12px; color:var(--ink2); margin:0 0 3px; }
  input { width:100%; padding:8px 10px; font:13px/1.5 inherit; color:var(--ink);
          background:#fff; border:1px solid var(--line); border-radius:3px; }
  input:focus { outline:2px solid #d8cfbe; }
  .row { display:flex; gap:8px; flex-wrap:wrap; margin-top:14px; }
  button { flex:0 0 auto; padding:9px 16px; font:13px/1 inherit; letter-spacing:.1em; cursor:pointer;
           border:1px solid var(--line); background:#fff; color:var(--ink); border-radius:3px; }
  button.primary { background:var(--cinnabar); border-color:var(--cinnabar); color:#fdf8f2; }
  button.ghost { color:var(--ink2); }
  .status { min-height:22px; margin-top:10px; font-size:13px; white-space:pre-wrap; }
  .ok { color:var(--jade); } .bad { color:var(--cinnabar); }
  .tiny { font-size:11.5px; color:var(--ink2); }
  code { background:#f1ebdf; padding:1px 5px; border-radius:2px; font-size:12px; }
  .statsWrap { overflow-x:auto; margin-top:8px; }
  table { width:100%; border-collapse:collapse; font-size:12.5px; }
  th, td { text-align:left; padding:4px 8px; border-bottom:1px dashed var(--line); white-space:nowrap; }
  th { font-weight:400; color:var(--ink2); font-size:11.5px; letter-spacing:.06em; }
  tbody tr:last-child td { border-bottom:0; }
  td.email { word-break:break-all; white-space:normal; min-width:190px; }
  .dot { display:inline-block; width:7px; height:7px; border-radius:50%; background:#c9c0b1; margin-right:5px; vertical-align:1px; }
  .dot.live { background:var(--jade); }
</style>
</head>
<body>
<div class="wrap">
  <h1>账号对照</h1>
  <p class="sub">邮箱 ↔ 角色（同一行数据） · 「未绑定」= 还没升级为邮箱账号的游客角色 · 唯一的写操作是「重置密码」</p>

  <fieldset id="authBox">
    <legend>管理令牌</legend>
    <label for="tok">X-Admin-Token（存在本页 localStorage，键名 <code>daowu.adminToken</code>）</label>
    <input id="tok" type="password" autocomplete="off" placeholder="与服务端 .env 的 ADMIN_TOKEN 一致">
    <div class="row">
      <button class="primary" id="btnLoad">读取</button>
      <button class="ghost" id="btnForget">清掉本页令牌</button>
    </div>
  </fieldset>

  <fieldset id="listBox" hidden>
    <legend id="listLegend">账号</legend>
    <div class="statsWrap"><table id="tbl"></table></div>
  </fieldset>

  <div class="status" id="status"></div>
</div>

<script>
(function () {
  'use strict';
  var TOKEN_KEY = 'daowu.adminToken';
  /* 页面在 /api/admin/accounts（经 nginx 的 /api 前缀），JSON 端点同目录 ⇒ 相对取 base，
     本地 vite dev 与生产 nginx 两种形态都成立（与 AI 页同一条口诀） */
  var API = location.pathname.replace(/\\/accounts$/, '/');
  var $ = function (id) { return document.getElementById(id); };
  var statusEl = $('status');

  function setStatus(msg, cls) {
    statusEl.textContent = msg || '';
    statusEl.className = 'status' + (cls ? ' ' + cls : '');
  }

  function fmtTime(ms) {
    if (typeof ms !== 'number' || !isFinite(ms) || ms <= 0) return '—';
    var d = new Date(ms);
    var p = function (n) { return n < 10 ? '0' + n : '' + n; };
    return p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  function load() {
    var tok = $('tok').value.trim();
    if (!tok) { setStatus('先填管理令牌。', 'bad'); return; }
    try { localStorage.setItem(TOKEN_KEY, tok); } catch (e) { /* 隐私模式忽略 */ }
    setStatus('读取中…');
    fetch(API + 'accounts-data', { headers: { 'X-Admin-Token': tok } })
      .then(function (r) {
        return r.json().then(function (j) { return { status: r.status, json: j }; },
                              function () { return { status: r.status, json: null }; });
      })
      .then(function (r) {
        if (r.status === 403 || !r.json || !r.json.ok) {
          setStatus('读取失败：' + ((r.json && (r.json.error || r.json.hint)) || ('HTTP ' + r.status)), 'bad');
          return;
        }
        render(r.json);
        setStatus('读到 ' + (r.json.accounts || []).length + ' 个账号。', 'ok');
      })
      .catch(function (e) { setStatus('读取异常：' + e.message, 'bad'); });
  }

  /*
   * ★ D-324：重置某一行的口令。
   * 留空 = 让服务端生成 12 位临时口令（只在本次结果显示一次；本页不缓存、不写 localStorage）。
   * 重置成功后**不自动 load()** —— load() 会把状态行改写成"读到 N 个账号"，临时口令就没了。
   */
  function resetPassword(a) {
    var tok = $('tok').value.trim();
    if (!tok) { setStatus('先填管理令牌。', 'bad'); return; }
    var next = window.prompt('给 ' + (a.name || a.email) + ' 设一个新口令（6~64 位）。留空 = 服务端生成 12 位临时口令。', '');
    if (next === null) return; /* 取消 */
    var payload = { email: a.email };
    if (next !== '') payload.password = next;
    setStatus('正在重置 ' + a.email + ' …');
    fetch(API + 'reset-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Token': tok },
      body: JSON.stringify(payload)
    })
      .then(function (r) {
        return r.json().then(function (j) { return { status: r.status, json: j }; },
                             function () { return { status: r.status, json: null }; });
      })
      .then(function (r) {
        if (r.status !== 200 || !r.json || !r.json.ok) {
          setStatus('重置失败：' + ((r.json && (r.json.error || r.json.hint)) || ('HTTP ' + r.status)), 'bad');
          return;
        }
        var who = (r.json.name || '') + ' / ' + r.json.email;
        if (r.json.generated) {
          setStatus('已重置 ' + who + '。临时口令（只显示这一次，记下来）：' + r.json.password + ' —— 再点「读取」刷新列表。', 'ok');
        } else {
          setStatus('已重置 ' + who + ' 的口令（用你刚填的那串登录）。再点「读取」刷新列表。', 'ok');
        }
      })
      .catch(function (e) { setStatus('重置异常：' + e.message, 'bad'); });
  }

  function render(data) {
    $('listBox').hidden = false;
    var accounts = data.accounts || [];
    var bound = 0;
    var live = 0;
    accounts.forEach(function (a) { if (a.email) bound++; if (a.live) live++; });
    $('listLegend').textContent = '账号 ' + accounts.length + ' 个 · 已绑邮箱 ' + bound + ' · 在线 ' + live;

    var t = $('tbl');
    t.textContent = '';
    /* ★ T-166：命格是影子模式的隐藏属性 —— 玩家端看不到，这一页是它唯一的出口 */
    var head = ['邮箱', '角色名', '灵根', '体质', '出身', '命格', '境界', '所在', '注册', '最后在线', '操作'];
    var tr = document.createElement('tr');
    head.forEach(function (h) {
      var th = document.createElement('th');
      th.textContent = h;
      tr.appendChild(th);
    });
    t.appendChild(tr);

    if (!accounts.length) {
      var e1 = document.createElement('tr');
      var c1 = document.createElement('td');
      c1.colSpan = head.length;
      c1.textContent = '还没有任何账号。';
      e1.appendChild(c1);
      t.appendChild(e1);
      return;
    }

    accounts.forEach(function (a) {
      var row = document.createElement('tr');

      var tdEmail = document.createElement('td');
      tdEmail.className = 'email';
      tdEmail.textContent = a.email || '（未绑定 · 游客）';
      row.appendChild(tdEmail);

      var tdName = document.createElement('td');
      var dot = document.createElement('span');
      dot.className = 'dot' + (a.live ? ' live' : '');
      tdName.appendChild(dot);
      tdName.appendChild(document.createTextNode(a.name || '—'));
      row.appendChild(tdName);

      [a.rootName, a.bodyName, a.originName, a.fate, a.realmName, a.locName, fmtTime(a.createdAt), fmtTime(a.lastSeen)]
        .forEach(function (v) {
          var td = document.createElement('td');
          td.textContent = v || '—';
          row.appendChild(td);
        });

      /* ★ D-324：每行一个「重置密码」。游客行（email 为空）没有可重置的口令 ⇒ 按钮禁用。 */
      var tdOp = document.createElement('td');
      var btn = document.createElement('button');
      btn.className = 'ghost';
      btn.textContent = '重置密码';
      btn.addEventListener('click', function () { resetPassword(a); });
      if (!a.email) {
        btn.disabled = true;
        btn.title = '未绑定邮箱：游客行没有口令可重置';
      }
      tdOp.appendChild(btn);
      row.appendChild(tdOp);
      t.appendChild(row);
    });
  }

  /* 令牌：先读本页存的（与 AI 页同一个键），有就自动拉一次 */
  try {
    var saved = localStorage.getItem(TOKEN_KEY);
    if (saved) {
      $('tok').value = saved;
      load();
    }
  } catch (e) { /* 隐私模式忽略 */ }

  $('btnLoad').addEventListener('click', load);
  $('btnForget').addEventListener('click', function () {
    try { localStorage.removeItem(TOKEN_KEY); } catch (e) { /* 忽略 */ }
    $('tok').value = '';
    setStatus('已清掉本页令牌。');
  });
})();
</script>
</body>
</html>
`;
