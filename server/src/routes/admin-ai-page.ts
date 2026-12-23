/**
 * ★ **T-099：AI 配置页**（`GET /admin/ai` 直接吐这一份自包含 HTML）。
 *
 * ## 三个刻意的选择
 *
 * 1. **服务端直接吐 HTML，不进 `web/` 前端包**：玩家前端（Vue）里不该出现任何管理面代码 ——
 *    那会让"打开 devtools 就能看到管理入口"。而经 nginx 的 `/api/*` 前缀（会剥掉 `/api`）
 *    就能到达这里，**不需要改 nginx**，本地 vite dev 也同形。
 * 2. **零依赖、零构建**：没有 CDN、没有框架、没有 `<script src>`。
 *    运维面不该因为"前端构建坏了"而一起打不开。
 * 3. **密钥只写不读**：页面能填 key，但**永远只能看到掩码**（`****末4位`）。
 *    令牌存在**本页的 localStorage**（`daowu.adminToken`），与玩家令牌不是同一个键。
 *
 * ## 页面上写着的那条口径（别在页面之外被误解）
 *
 * - 改完 **不需要重启**（服务端每次 AI 调用都现读设置）；
 * - **留空 = 不改这一项**；要全部退回 `.env` 用「回退」按钮；
 * - **总开关 `AI_ENABLED` 不可改**（部署开关，页面只显示）。
 *
 * ⚠️ 这份 HTML 里**没有任何密钥**，也不把服务端数据拼进字符串 ——
 * 所有动态内容都用 `textContent` 写入（不给自己留 XSS 的口子）。
 *
 * ★ 2026-09-26：页面多了「**用量（按用途 · token）**」一段（用户口径："帮我显示一下，目前每个不同的
 * 节点使用的 token 量吧。比如聊天的~~ 世界模拟的等等"）。三条口径：
 *
 * 1. **读既有端点** `/admin/ai-stats`（T-070 的只读聚合）—— 零新增端点、零新增 SQL；
 * 2. 页面上那份 `KIND_LABELS` 由 `AI_KIND_LABELS` **静态注入**：它是**冻结的常量表**
 *    （不含密钥、不含任何 per-request 数据），所以没有破坏"不把服务端数据拼进字符串"那条纪律；
 *    动态数字一律仍走 `textContent`；
 * 3. 时间窗由**页面**现算（`Date.now() - N`）后传给端点的 `from` —— 服务端只认毫秒时间戳。
 *
 * ★ 2026-11-03（D-324）：页面多了「**账号 · 重置密码**」一段（用户口径："把这个重置的页面加入到
 * /api/admin/ai 这个页面里面，方便操作"）。三条口径：
 *   1. **不新增端点**：直接调 `POST /admin/reset-password`（与 `/admin/accounts` 页同一个口）；
 *   2. 「读账号列表」读 `GET /admin/accounts-data`（既有只读聚合），点一行把邮箱填进输入框；
 *   3. 自动生成的临时口令**只写进页面（textContent）显示一次**，不落 localStorage、不写日志。
 */
import { AI_KIND_LABELS } from '../game/ai-gateway.ts';

export const AI_ADMIN_PAGE_HTML: string = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>AI 配置 · 仙途自衍</title>
<style>
  :root { --ink:#2b2620; --ink2:#6b6257; --line:#e2d9c9; --paper:#fbf8f2; --cinnabar:#a4342a; --jade:#2f6b52; }
  * { box-sizing:border-box; }
  body { margin:0; padding:18px 14px 40px; background:var(--paper); color:var(--ink);
         font:14px/1.7 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif; }
  .wrap { max-width:720px; margin:0 auto; }
  h1 { font-size:19px; letter-spacing:.12em; font-weight:400; margin:0 0 4px; }
  .sub { color:var(--ink2); font-size:12.5px; margin:0 0 16px; }
  fieldset { border:1px solid var(--line); border-radius:4px; padding:12px 14px; margin:0 0 14px; }
  legend { font-size:12px; color:var(--ink2); letter-spacing:.16em; padding:0 6px; }
  .kv { display:flex; justify-content:space-between; gap:12px; padding:4px 0;
        border-bottom:1px dashed var(--line); font-size:13px; }
  .kv:last-child { border-bottom:0; }
  .kv b { font-weight:400; color:var(--ink); word-break:break-all; text-align:right; }
  label { display:block; font-size:12px; color:var(--ink2); margin:10px 0 3px; }
  input { width:100%; padding:8px 10px; font:13px/1.5 inherit; color:var(--ink);
          background:#fff; border:1px solid var(--line); border-radius:3px; }
  input:focus { outline:2px solid #d8cfbe; }
  .row { display:flex; gap:8px; flex-wrap:wrap; margin-top:14px; }
  button { flex:0 0 auto; padding:9px 16px; font:13px/1 inherit; letter-spacing:.1em; cursor:pointer;
           border:1px solid var(--line); background:#fff; color:var(--ink); border-radius:3px; }
  button.primary { background:var(--cinnabar); border-color:var(--cinnabar); color:#fdf8f2; }
  button.ghost { color:var(--ink2); }
  button:disabled { opacity:.5; cursor:not-allowed; }
  .status { min-height:22px; margin-top:10px; font-size:13px; white-space:pre-wrap; }
  .ok { color:var(--jade); } .bad { color:var(--cinnabar); }
  .tiny { font-size:11.5px; color:var(--ink2); }
  code { background:#f1ebdf; padding:1px 5px; border-radius:2px; font-size:12px; }
  select { padding:8px 10px; font:13px/1.5 inherit; color:var(--ink); background:#fff;
           border:1px solid var(--line); border-radius:3px; }
  .statsWrap { overflow-x:auto; margin-top:8px; }
  table { width:100%; border-collapse:collapse; font-size:12.5px; }
  th, td { text-align:left; padding:4px 6px; border-bottom:1px dashed var(--line); white-space:nowrap; }
  th { font-weight:400; color:var(--ink2); font-size:11.5px; letter-spacing:.06em; }
  td.num { text-align:right; font-variant-numeric:tabular-nums; }
  tbody tr:last-child td { border-bottom:0; }
</style>
</head>
<body>
<div class="wrap">
  <h1>AI 配置</h1>
  <p class="sub">改完<b>不需要重启</b> · 密钥<b>只写不读</b>（页面只显示末 4 位） · 总开关由部署决定，页面只显示</p>

  <fieldset id="authBox">
    <legend>管理令牌</legend>
    <label for="tok">X-Admin-Token（存在本页 localStorage，键名 <code>daowu.adminToken</code>）</label>
    <input id="tok" type="password" autocomplete="off" placeholder="与服务端 .env 的 ADMIN_TOKEN 一致">
    <div class="row">
      <button class="primary" id="btnLoad">读取现状</button>
      <button class="ghost" id="btnForget">清掉本页令牌</button>
    </div>
  </fieldset>

  <fieldset id="nowBox" hidden>
    <legend>现在生效的</legend>
    <div id="now" class="kv-list"></div>
  </fieldset>

  <fieldset id="statsBox" hidden>
    <legend>用量（按用途 · token）</legend>
    <div class="row" style="margin-top:0">
      <select id="win" aria-label="时间窗">
        <option value="all">全部时间</option>
        <option value="3600000">近 1 小时</option>
        <option value="86400000">近 24 小时</option>
        <option value="604800000">近 7 天</option>
      </select>
      <button id="btnStats">刷新用量</button>
    </div>
    <div id="stats"></div>
  </fieldset>

  <fieldset id="auditBox" hidden>
    <legend>操作日志查询</legend>
    <div class="row" style="margin-top:0">
      <input id="aActor" placeholder="玩家 id" style="flex:1 1 150px;width:auto">
      <input id="aRid" placeholder="请求 id（X-Request-Id）" style="flex:1 1 150px;width:auto">
      <input id="aQ" placeholder="关键词（动作/错误码/NPC id…）" style="flex:1 1 150px;width:auto">
    </div>
    <div class="row" style="margin-top:8px">
      <select id="aEv" aria-label="事件类型">
        <option value="">全部事件</option>
        <option value="ACTION">玩家动作</option>
        <option value="CHAT">聊天</option>
        <option value="AUTH">登录/注册</option>
        <option value="CHARACTER">掷命/改名</option>
        <option value="ADMIN">管理操作</option>
        <option value="HTTP_ERROR">服务端错误</option>
        <option value="DIALOGUE_RESULT">AI·自由对话</option>
        <option value="COGNITION_RESULT">AI·认知</option>
        <option value="AMBIENT_RESULT">AI·闲聊</option>
        <option value="SIDEQUEST_RESULT">AI·委托</option>
      </select>
      <select id="aOk" aria-label="结果">
        <option value="">成功+失败</option>
        <option value="0">仅失败</option>
        <option value="1">仅成功</option>
      </select>
      <select id="aWin" aria-label="时间窗">
        <option value="3600000">近 1 小时</option>
        <option value="86400000" selected>近 24 小时</option>
        <option value="604800000">近 7 天</option>
        <option value="all">全部保留期</option>
      </select>
      <button id="btnAudit" class="primary">查询</button>
      <button id="btnAuditClear" class="ghost">清空条件</button>
    </div>
    <div id="auditSum" class="tiny" style="margin-top:8px"></div>
    <div id="audit"></div>
    <p class="tiny" style="margin:8px 0 0">
      点表格里的请求 id 可只看这一次请求（含它派发的 AI 调用）。聊天/文本只记长度不记内容；
      登录邮箱已掩码；数据来自服务端按日文件，保留约 14 天，一次最多 200 行。
    </p>
  </fieldset>

  <fieldset id="editBox" hidden>
    <legend>改（留空 = 不改这一项）</legend>
    <div id="form"></div>
    <div class="row">
      <button class="primary" id="btnSave">保存</button>
      <button id="btnTest">测一下（真发一次调用）</button>
      <button class="ghost" id="btnReset">回退到 .env</button>
    </div>
    <p class="tiny" style="margin:10px 0 0">
      说明：保存只写 <code>world_meta</code> 的 <code>ai:config</code> 键（不改 <code>.env</code>、不加表）。
      「重置世界」会连同这份覆盖一起清掉 —— 那时页面上的「来源」会显示回 <code>env</code>。
    </p>
  </fieldset>

  <fieldset id="pwBox" hidden>
    <legend>账号 · 重置密码</legend>
    <div class="row" style="margin-top:0">
      <input id="pwEmail" placeholder="邮箱（必须已绑定角色）" style="flex:1 1 220px;width:auto" autocomplete="off">
      <input id="pwNew" placeholder="新口令（留空 = 自动生成 12 位）" style="flex:1 1 200px;width:auto" autocomplete="off">
    </div>
    <div class="row" style="margin-top:8px">
      <button class="primary" id="btnResetPw">重置密码</button>
      <button class="ghost" id="btnAccounts">读账号列表</button>
    </div>
    <div id="pwList" style="margin-top:8px"></div>
    <p class="tiny" style="margin:10px 0 0">
      只对<b>已绑定邮箱</b>的角色生效（游客行没有口令可重置，回 <code>404 email_not_found</code>）。
      重置<b>不换 token、不踢在线会话</b>；自动生成的临时口令<b>只显示这一次</b>，请当场记下交给玩家。
    </p>
  </fieldset>

  <div class="status" id="status"></div>
</div>

<script>
(function () {
  'use strict';
  var TOKEN_KEY = 'daowu.adminToken';
  /* 页面在 /api/admin/ai（经 nginx 的 /api 前缀），JSON 端点同目录 ⇒ 相对取 base 即可，
     本地 vite dev 与生产 nginx 两种形态都成立 */
  var API = location.pathname.replace(/\\/ai$/, '/');
  var $ = function (id) { return document.getElementById(id); };
  var statusEl = $('status');
  var fields = {};              /* key -> input */

  function setStatus(msg, cls) {
    statusEl.textContent = msg || '';
    statusEl.className = 'status' + (cls ? ' ' + cls : '');
  }
  function token() { return $('tok').value.trim(); }
  function authHeaders(extra) {
    var h = Object.assign({}, extra || {});
    h['X-Admin-Token'] = token();
    return h;
  }
  function call(method, path, body) {
    var opt = { method: method, headers: authHeaders(body ? { 'Content-Type': 'application/json' } : {}) };
    if (body) opt.body = JSON.stringify(body);
    return fetch(API + path, opt).then(function (r) {
      return r.json().then(function (j) { return { status: r.status, json: j }; },
                            function () { return { status: r.status, json: null }; });
    });
  }

  /* ★ 用途的中文标签由 AI_KIND_LABELS（game/ai-gateway.ts）**静态注入** —— 页面不另抄一份。
     ⚠️ 这段是 HTML 模板串里的 JS：注释里**不许出现反引号**（会把模板串截断，tsc 报 TS1005）。 */
  var KIND_LABELS = ${JSON.stringify(AI_KIND_LABELS)};

  function fmtN(n) { return (typeof n === 'number' && isFinite(n)) ? n.toLocaleString('en-US') : '—'; }
  function msN(n) {
    return (typeof n === 'number' && isFinite(n) && n > 0) ? n.toLocaleString('en-US') + 'ms' : '—';
  }
  function winLabel() {
    var map = { all: '全部时间', 3600000: '近 1 小时', 86400000: '近 24 小时', 604800000: '近 7 天' };
    return map[$('win').value] || $('win').value;
  }

  /*
   * 用量表：读**既有**端点 /admin/ai-stats（零新增端点、零新增查询）。
   * 时间窗在页面现算（Date.now() - N）后作为 from 传过去；端点只认毫秒时间戳。
   */
  function loadStats() {
    if (!token()) return;
    var box = $('stats');
    $('statsBox').hidden = false;
    box.textContent = '用量读取中…';
    var v = $('win').value;
    call('GET', 'ai-stats' + (v === 'all' ? '' : '?from=' + (Date.now() - Number(v))))
      .then(function (r) {
        if (r.status === 403 || !r.json || !r.json.ok) {
          box.textContent = '用量读取失败：'
            + ((r.json && (r.json.error || r.json.hint)) || ('HTTP ' + r.status));
          return;
        }
        renderStats(r.json);
      })
      .catch(function (e) { box.textContent = '用量读取异常：' + e.message; });
  }

  function renderStats(s) {
    var box = $('stats');
    box.textContent = '';
    var o = s.overall || {};

    var head = document.createElement('p');
    head.className = 'tiny';
    head.style.margin = '0';
    head.textContent = '时间窗：' + winLabel()
      + ' · 调用 ' + fmtN(o.calls) + '（成功 ' + fmtN(o.success) + ' / 失败 ' + fmtN(o.failure) + '）'
      + ' · p50 ' + msN(o.p50LatencyMs) + ' · p95 ' + msN(o.p95LatencyMs)
      + ' · token 合计 ' + fmtN(o.totalTokens);
    box.appendChild(head);

    var wrap = document.createElement('div');
    wrap.className = 'statsWrap';
    var t = document.createElement('table');
    var tr = document.createElement('tr');
    ['用途', '调用', '成功', '失败', '输入 token', '输出 token', '合计', '均/次', 'p50', 'p95']
      .forEach(function (h) {
        var th = document.createElement('th');
        th.textContent = h;
        tr.appendChild(th);
      });
    t.appendChild(tr);

    var kinds = s.byKind || [];
    if (!kinds.length) {
      var e1 = document.createElement('tr');
      var c1 = document.createElement('td');
      c1.colSpan = 10;
      c1.textContent = '这段时间内没有调用（AI 未开启 / 没人在线 / 窗内确实没发生）。';
      e1.appendChild(c1);
      t.appendChild(e1);
    }
    kinds.forEach(function (k) {
      var row = document.createElement('tr');
      var per = (k.calls > 0) ? Math.round((k.totalTokens || 0) / k.calls) : 0;
      var cells = [KIND_LABELS[k.key] || k.key, fmtN(k.calls), fmtN(k.success), fmtN(k.failure),
        fmtN(k.inputTokens), fmtN(k.outputTokens), fmtN(k.totalTokens), fmtN(per),
        msN(k.p50LatencyMs), msN(k.p95LatencyMs)];
      cells.forEach(function (v, i) {
        var td = document.createElement('td');
        td.textContent = String(v);
        if (i > 0) td.className = 'num';
        row.appendChild(td);
      });
      t.appendChild(row);
    });
    wrap.appendChild(t);
    box.appendChild(wrap);

    /* ★ AI-MODEL-POOL-01：按模型 —— 回答"哪个大模型调用最多"。
       口径直接取服务端 aiUsageStats().byModel（键 = provider/model），页面**不重算**聚合；
       只按调用数降序排一次，让最多的排在最前。占比的分母取服务端 overall.calls。 */
    var modelHead = document.createElement('p');
    modelHead.className = 'tiny';
    modelHead.style.margin = '12px 0 0';
    modelHead.textContent = '按模型 · 哪个调用最多（逐行台账 ai_usage.model，键含 provider 前缀）';
    box.appendChild(modelHead);

    var models = (s.byModel || []).slice().sort(function (a, b) { return b.calls - a.calls; });
    var mwrap = document.createElement('div');
    mwrap.className = 'statsWrap';
    var mt = document.createElement('table');
    var mtr = document.createElement('tr');
    ['模型', '调用', '占比', '成功', '失败', '输入 token', '输出 token', '合计', '均/次', 'p50', 'p95']
      .forEach(function (h) {
        var th = document.createElement('th');
        th.textContent = h;
        mtr.appendChild(th);
      });
    mt.appendChild(mtr);
    if (!models.length) {
      var mrow0 = document.createElement('tr');
      var mcell0 = document.createElement('td');
      mcell0.colSpan = 11;
      mcell0.textContent = '这段时间内没有调用。';
      mrow0.appendChild(mcell0);
      mt.appendChild(mrow0);
    }
    models.forEach(function (m) {
      var row = document.createElement('tr');
      var per = (m.calls > 0) ? Math.round((m.totalTokens || 0) / m.calls) : 0;
      var pct = (o.calls > 0 && m.calls > 0) ? (100 * m.calls / o.calls).toFixed(1) + '%' : '—';
      var cells = [m.key, fmtN(m.calls), pct, fmtN(m.success), fmtN(m.failure),
        fmtN(m.inputTokens), fmtN(m.outputTokens), fmtN(m.totalTokens), fmtN(per),
        msN(m.p50LatencyMs), msN(m.p95LatencyMs)];
      cells.forEach(function (v, i) {
        var td = document.createElement('td');
        td.textContent = String(v);
        if (i > 0) td.className = 'num';
        row.appendChild(td);
      });
      mt.appendChild(row);
    });
    mwrap.appendChild(mt);
    box.appendChild(mwrap);

    /* ★ 2026-10-07：按天（北京时间自然日）—— 口径由服务端 byDay 给出，页面不自己算日期。 */
    var dayHead = document.createElement('p');
    dayHead.className = 'tiny';
    dayHead.style.margin = '12px 0 0';
    dayHead.textContent = '按天 · 北京时间（UTC+8）自然日';
    box.appendChild(dayHead);

    var days = s.byDay || [];
    var dwrap = document.createElement('div');
    dwrap.className = 'statsWrap';
    var dt = document.createElement('table');
    var dtr = document.createElement('tr');
    ['日期', '调用', '成功', '失败', '输入 token', '输出 token', '合计', '均/次', 'p50', 'p95']
      .forEach(function (h) {
        var th = document.createElement('th');
        th.textContent = h;
        dtr.appendChild(th);
      });
    dt.appendChild(dtr);
    if (!days.length) {
      var drow0 = document.createElement('tr');
      var dcell0 = document.createElement('td');
      dcell0.colSpan = 10;
      dcell0.textContent = '这段时间内没有调用。';
      drow0.appendChild(dcell0);
      dt.appendChild(drow0);
    }
    days.forEach(function (d) {
      var row = document.createElement('tr');
      var per = (d.calls > 0) ? Math.round((d.totalTokens || 0) / d.calls) : 0;
      var cells = [d.key, fmtN(d.calls), fmtN(d.success), fmtN(d.failure),
        fmtN(d.inputTokens), fmtN(d.outputTokens), fmtN(d.totalTokens), fmtN(per),
        msN(d.p50LatencyMs), msN(d.p95LatencyMs)];
      cells.forEach(function (v, i) {
        var td = document.createElement('td');
        td.textContent = String(v);
        if (i > 0) td.className = 'num';
        row.appendChild(td);
      });
      dt.appendChild(row);
    });
    dwrap.appendChild(dt);
    box.appendChild(dwrap);

    var priced = s.prices && s.prices.table && Object.keys(s.prices.table).length;
    var note = document.createElement('p');
    note.className = 'tiny';
    note.style.margin = '8px 0 0';
    note.textContent = '口径：每次真实远端调用记一行（铁律 7）；「均/次」= 合计 token ÷ 调用数；'
      + '失败多因超时 / 网络 —— 超时的调用回落规则文本，不重试。'
      + (priced ? '估算成本按 .env 的 AI_PRICE_TABLE 计（不是账单）。'
                : '成本未定价（.env 未配 AI_PRICE_TABLE）⇒ 一律 null，不按 0 计。');
    box.appendChild(note);
  }


  /* ★ 操作日志查询：读 /admin/audit-log（服务端按日 jsonl）。所有动态内容走 textContent。 */
  var EV_LABELS = { ACTION: '动作', CHAT: '聊天', AUTH: '登录', CHARACTER: '角色', ADMIN: '管理', HTTP_ERROR: '5xx错误' };
  function bjTime(ts) {
    var d = new Date(Date.parse(ts) + 8 * 3600000);
    return d.toISOString().slice(5, 19).replace('T', ' ');
  }
  function auditParams() {
    var p = [];
    var add = function (k, v) { if (v) p.push(k + '=' + encodeURIComponent(v)); };
    add('actor', $('aActor').value.trim()); add('rid', $('aRid').value.trim());
    add('q', $('aQ').value.trim()); add('ev', $('aEv').value); add('ok', $('aOk').value);
    var w = $('aWin').value;
    if (w !== 'all' && !$('aRid').value.trim()) add('from', String(Date.now() - Number(w)));
    p.push('limit=200');
    return p.join('&');
  }
  function loadAudit() {
    if (!token()) return;
    $('auditBox').hidden = false;
    $('auditSum').textContent = '查询中…';
    call('GET', 'audit-log?' + auditParams()).then(function (r) {
      if (r.status === 403 || !r.json || !r.json.ok) {
        $('auditSum').textContent = '查询失败：' + ((r.json && (r.json.error || r.json.hint)) || ('HTTP ' + r.status));
        return;
      }
      renderAudit(r.json);
    }).catch(function (e) { $('auditSum').textContent = '查询异常：' + e.message; });
  }
  function renderAudit(a) {
    var sum = a.summary || {};
    var parts = Object.keys(sum.byEv || {}).map(function (k) { return (EV_LABELS[k] || k) + ' ' + sum.byEv[k]; });
    var errs = (sum.topErr || []).map(function (e) { return e.err + '×' + e.n; });
    $('auditSum').textContent = '匹配 ' + fmtN(a.matched) + ' 条，显示 ' + (a.rows || []).length + ' 条'
      + (parts.length ? ' ｜ ' + parts.join(' · ') : '')
      + (errs.length ? ' ｜ 常见错误：' + errs.join('、') : '')
      + (a.truncated ? ' ｜ 注意：数据量大，只扫描了最近一部分' : '');
    var box = $('audit');
    box.textContent = '';
    var wrap = document.createElement('div');
    wrap.className = 'statsWrap';
    var t = document.createElement('table');
    var tr = document.createElement('tr');
    ['时间(北京)', '事件', '玩家', '动作', '结果', '错误', 'ms', '请求id', '详情'].forEach(function (h) {
      var th = document.createElement('th'); th.textContent = h; tr.appendChild(th);
    });
    t.appendChild(tr);
    var SKIP = { ts: 1, ev: 1, actor: 1, act: 1, ok: 1, err: 1, ms: 1, rid: 1 };
    (a.rows || []).forEach(function (r) {
      var row = document.createElement('tr');
      var detail = {};
      Object.keys(r).forEach(function (k) { if (!SKIP[k]) detail[k] = r[k]; });
      var ds = JSON.stringify(detail);
      var failed = r.ok === false;
      var cells = [bjTime(r.ts), EV_LABELS[r.ev] || r.ev, r.actor ? String(r.actor).slice(0, 8) : '—',
        r.act || '—', failed ? '失败' : '成功', r.err || r.reason || '', r.ms === undefined ? '' : String(r.ms),
        r.rid || '', ds.length > 90 ? ds.slice(0, 90) + '…' : ds];
      cells.forEach(function (v, i) {
        var td = document.createElement('td');
        td.textContent = String(v);
        if (i === 4 && failed) td.className = 'bad';
        if (i === 2 && r.actor) { td.title = r.actor; td.style.cursor = 'pointer';
          td.addEventListener('click', function () { $('aActor').value = r.actor; $('aRid').value = ''; loadAudit(); }); }
        if (i === 7 && r.rid) { td.style.cursor = 'pointer'; td.style.textDecoration = 'underline';
          td.addEventListener('click', function () { $('aRid').value = r.rid; loadAudit(); }); }
        if (i === 8) { td.title = ds; }
        row.appendChild(td);
      });
      t.appendChild(row);
    });
    if (!(a.rows || []).length) {
      var e = document.createElement('tr'); var c = document.createElement('td');
      c.colSpan = 9; c.textContent = '没有匹配的记录。'; e.appendChild(c); t.appendChild(e);
    }
    wrap.appendChild(t);
    box.appendChild(wrap);
  }

  var LABELS = { endpoint: '接口地址', model: '默认模型', profileLight: '轻档模型',
                 profileHeavy: '重档模型', apiKey: 'API Key',
                 models: '轻档轮询池（逗号分隔）', modelsHeavy: '重档轮询池（逗号分隔）',
                 modelsThinking: '允许思考池（逗号分隔）' };
  /* 只给"容易误解"的两项加提示：改默认模型会带动两个档位（除非某一档单独覆盖） */
  var HINTS = {
    model: '改它会让「轻档 / 重档」一起跟着走（除非某一档被单独覆盖）',
    profileLight: '留空 ⇒ 跟随「默认模型」',
    profileHeavy: '留空 ⇒ 跟随「默认模型」',
    models: '填多个模型名就会轮询；同一话题（NPC×玩家）一直用同一个模型，以便吃到缓存折扣。留空 ⇒ 不轮询',
    modelsHeavy: '留空 ⇒ 沿用「轻档轮询池」；只填它 = 只让重档轮询',
    modelsThinking: '只给「不关思考」的链路用（当前仅 cognition）。不接受 reasoning_effort=none 的模型必须放这里 —— 塞进主池会让其余链路 400。留空 ⇒ 不启用'
  };

  function renderNow(v) {
    var box = $('now');
    box.textContent = '';
    var rows = [
      ['总开关（部署，不可改）', v.enabled ? '已开启' : '未开启'],
      ['来源', v.source === 'db' ? '页面覆盖（world_meta.ai:config）' : 'env 默认'],
      ['接口地址', v.endpoint || '(未设置)'],
      ['主机', v.endpointHost],
      ['默认模型', v.model],
      ['轻档 / 重档', v.profileLight + ' / ' + v.profileHeavy],
      ['轻档轮询池', (v.poolLight && v.poolLight.length > 1)
        ? v.poolLight.join(' → ') : '（不轮询：' + ((v.poolLight && v.poolLight[0]) || v.profileLight) + '）'],
      ['重档轮询池', (v.poolHeavy && v.poolHeavy.length > 1)
        ? v.poolHeavy.join(' → ') : '（不轮询：' + ((v.poolHeavy && v.poolHeavy[0]) || v.profileHeavy) + '）'],
      ['允许思考池', (v.thinkingPool && v.poolLight && v.thinkingPool.length > v.poolLight.length)
        ? v.thinkingPool.join(' → ') + ' ｜ 多出的只服务不关思考的链路（cognition）'
        : '（未启用：所有链路共用主池）'],
      ['API Key', v.keyMasked || '(未设置)'],
      ['被覆盖的键', (v.overridden && v.overridden.length) ? v.overridden.join('、') : '（无）']
    ];
    rows.forEach(function (r) {
      var d = document.createElement('div');
      d.className = 'kv';
      var k = document.createElement('span'); k.textContent = r[0];
      var b = document.createElement('b'); b.textContent = String(r[1]);
      d.appendChild(k); d.appendChild(b); box.appendChild(d);
    });
  }

  function renderForm(v) {
    var box = $('form');
    box.textContent = '';
    fields = {};
    (v.editable || []).forEach(function (k) {
      var label = document.createElement('label');
      label.setAttribute('for', 'f_' + k);
      label.textContent = (LABELS[k] || k) + (k === 'apiKey' ? '（留空 = 不改；当前 ' + (v.keyMasked || '未设置') + '）' : '');
      var input = document.createElement('input');
      input.id = 'f_' + k;
      input.type = (k === 'apiKey') ? 'password' : 'text';
      input.autocomplete = 'off';
      input.placeholder = (k === 'apiKey') ? '（留空 = 不改）' : (v[k] || '');
      box.appendChild(label); box.appendChild(input);
      if (HINTS[k]) {
        var p = document.createElement('p');
        p.className = 'tiny';
        p.style.margin = '4px 0 0';
        p.textContent = HINTS[k];
        box.appendChild(p);
      }
      fields[k] = input;
    });
  }

  function load() {
    if (!token()) { setStatus('先填管理令牌。', 'bad'); return; }
    setStatus('读取中…');
    call('GET', 'ai-config').then(function (r) {
      if (r.status === 403 || !r.json || !r.json.ok) {
        setStatus('读取失败：' + ((r.json && (r.json.error || r.json.hint)) || ('HTTP ' + r.status)), 'bad');
        return;
      }
      localStorage.setItem(TOKEN_KEY, token());
      $('nowBox').hidden = false;
      $('editBox').hidden = false;
      $('pwBox').hidden = false;
      renderNow(r.json);
      renderForm(r.json);
      loadStats();                     /* ★ 顺带把用量一起拉出来（失败不影响配置区） */
      loadAudit();
      setStatus('已读取。', 'ok');
    }).catch(function (e) { setStatus('读取异常：' + e.message, 'bad'); });
  }

  function save() {
    var patch = {};
    Object.keys(fields).forEach(function (k) {
      var v = fields[k].value.trim();
      if (!v) return;                       /* 留空 = 不改这一项 */
      patch[k] = v;
    });
    if (!Object.keys(patch).length) { setStatus('没有改动（全部留空）。'); return; }
    setStatus('保存中…');
    call('POST', 'ai-config', patch).then(function (r) {
      if (r.status === 403 || !r.json || !r.json.ok) {
        var why = (r.json && (r.json.error || r.json.hint)) || ('HTTP ' + r.status);
        if (r.json && r.json.field) why += '（字段：' + r.json.field + '）';
        setStatus('保存被拒：' + why + ' —— 旧值未改动。', 'bad');
        return;
      }
      setStatus('已保存：' + JSON.stringify(r.json.overridden || []) + '（下一次 AI 调用即生效）', 'ok');
      load();
    }).catch(function (e) { setStatus('保存异常：' + e.message, 'bad'); });
  }

  function reset() {
    if (!confirm('把页面上的覆盖全部清掉、回到 .env 的默认值？')) return;
    setStatus('回退中…');
    call('POST', 'ai-config/reset', {}).then(function (r) {
      if (r.status === 403 || !r.json || !r.json.ok) { setStatus('回退失败：' + ((r.json && r.json.error) || ('HTTP ' + r.status)), 'bad'); return; }
      setStatus('已回退到 .env 默认。', 'ok');
      load();
    }).catch(function (e) { setStatus('回退异常：' + e.message, 'bad'); });
  }

  function test() {
    setStatus('正在真发一次调用…（会记进 ai_usage）');
    call('POST', 'ai-selftest', {}).then(function (r) {
      if (r.status === 403 || !r.json || !r.json.ok || !r.json.test) { setStatus('自测请求被拒：' + ((r.json && r.json.error) || ('HTTP ' + r.status)), 'bad'); return; }
      /* ⚠️ 自测结果嵌在 test 字段里：它自己也有 ok 字段，平铺会与信封的 ok 撞名 */
      var d = r.json.test;
      setStatus((d.ok ? '✔ 通路正常' : '✘ ' + (d.error || '失败'))
        + ' · model=' + d.model + ' · ' + d.latencyMs + 'ms\\n' + d.note, d.ok ? 'ok' : 'bad');
    }).catch(function (e) { setStatus('自测异常：' + e.message, 'bad'); });
  }

  /* ==========================================================================
   * ★ D-324：账号 · 重置密码（与 /admin/accounts 页同一个端点，不新开后门）
   * ========================================================================== */

  function fmtMs(ms) {
    if (typeof ms !== 'number' || !isFinite(ms) || ms <= 0) return '—';
    var d = new Date(ms);
    var p = function (n) { return n < 10 ? '0' + n : '' + n; };
    return p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  function resetPassword() {
    if (!token()) { setStatus('先填管理令牌。', 'bad'); return; }
    var email = $('pwEmail').value.trim();
    if (!email) { setStatus('先填邮箱（可点「读账号列表」里的一行自动填入）。', 'bad'); return; }
    var next = $('pwNew').value;
    var payload = { email: email };
    if (next !== '') payload.password = next;
    var out = $('pwList');
    out.className = '';
    out.textContent = '重置中…';
    call('POST', 'reset-password', payload).then(function (r) {
      if (r.status !== 200 || !r.json || !r.json.ok) {
        out.className = 'bad';
        out.textContent = '重置失败：' + ((r.json && (r.json.error || r.json.hint)) || ('HTTP ' + r.status));
        return;
      }
      out.className = 'ok';
      var who = (r.json.name || '') + ' / ' + r.json.email;
      out.textContent = r.json.generated
        ? '已重置 ' + who + '。临时口令（只显示这一次，请当场记下）：' + r.json.password
        : '已重置 ' + who + ' 的口令（用你刚才填的那串登录）。';
      $('pwNew').value = '';
    }).catch(function (e) {
      out.className = 'bad';
      out.textContent = '重置异常：' + e.message;
    });
  }

  function loadAccounts() {
    if (!token()) { setStatus('先填管理令牌。', 'bad'); return; }
    var box = $('pwList');
    box.className = '';
    box.textContent = '账号读取中…';
    call('GET', 'accounts-data').then(function (r) {
      if (r.status !== 200 || !r.json || !r.json.ok) {
        box.className = 'bad';
        box.textContent = '账号读取失败：' + ((r.json && (r.json.error || r.json.hint)) || ('HTTP ' + r.status));
        return;
      }
      renderAccounts(r.json.accounts || []);
    }).catch(function (e) {
      box.className = 'bad';
      box.textContent = '账号读取异常：' + e.message;
    });
  }

  function renderAccounts(list) {
    var box = $('pwList');
    box.textContent = '';
    var bound = list.filter(function (a) { return !!a.email; });
    var p = document.createElement('p');
    p.className = 'tiny';
    p.style.margin = '0';
    p.textContent = '共 ' + list.length + ' 个角色 · 已绑邮箱 ' + bound.length + ' 个（点一行把邮箱填到上面）';
    box.appendChild(p);

    var wrap = document.createElement('div');
    wrap.className = 'statsWrap';
    var t = document.createElement('table');
    var tr = document.createElement('tr');
    ['邮箱', '角色名', '境界', '所在', '最后在线'].forEach(function (h) {
      var th = document.createElement('th'); th.textContent = h; tr.appendChild(th);
    });
    t.appendChild(tr);

    bound.forEach(function (a) {
      var row = document.createElement('tr');
      row.style.cursor = 'pointer';
      [a.email, a.name || '—', a.realmName || '—', a.locName || '—', fmtMs(a.lastSeen)].forEach(function (v) {
        var td = document.createElement('td'); td.textContent = String(v); row.appendChild(td);
      });
      row.addEventListener('click', function () { $('pwEmail').value = a.email; $('pwNew').focus(); });
      t.appendChild(row);
    });

    if (!bound.length) {
      var e2 = document.createElement('tr');
      var c2 = document.createElement('td');
      c2.colSpan = 5;
      c2.textContent = '还没有已绑定邮箱的角色。';
      e2.appendChild(c2);
      t.appendChild(e2);
    }
    wrap.appendChild(t);
    box.appendChild(wrap);
  }

  $('btnLoad').addEventListener('click', load);
  $('btnStats').addEventListener('click', loadStats);
  $('btnAudit').addEventListener('click', loadAudit);
  $('btnAuditClear').addEventListener('click', function () {
    ['aActor', 'aRid', 'aQ'].forEach(function (id) { $(id).value = ''; });
    $('aEv').value = ''; $('aOk').value = ''; loadAudit();
  });
  ['aActor', 'aRid', 'aQ'].forEach(function (id) {
    $(id).addEventListener('keyup', function (e) { if (e.key === 'Enter') loadAudit(); });
  });
  $('win').addEventListener('change', loadStats);
  $('btnResetPw').addEventListener('click', resetPassword);
  $('btnAccounts').addEventListener('click', loadAccounts);
  ['pwEmail', 'pwNew'].forEach(function (id) {
    $(id).addEventListener('keyup', function (e) { if (e.key === 'Enter') resetPassword(); });
  });
  $('btnSave').addEventListener('click', save);
  $('btnReset').addEventListener('click', reset);
  $('btnTest').addEventListener('click', test);
  $('btnForget').addEventListener('click', function () {
    localStorage.removeItem(TOKEN_KEY); $('tok').value = '';
    $('nowBox').hidden = true; $('editBox').hidden = true; $('statsBox').hidden = true; $('auditBox').hidden = true;
    $('pwBox').hidden = true;
    $('pwList').textContent = ''; $('pwEmail').value = ''; $('pwNew').value = '';
    $('stats').textContent = '';
    setStatus('已清掉本页令牌。', 'ok');
  });
  $('tok').addEventListener('keyup', function (e) { if (e.key === 'Enter') load(); });

  var saved = localStorage.getItem(TOKEN_KEY);
  if (saved) { $('tok').value = saved; load(); }
})();
</script>
</body>
</html>
`;
