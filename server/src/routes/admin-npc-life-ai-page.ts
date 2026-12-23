/**
 * D-NPC-LIFE-AI-01 B2：NPC 生活自动续写管理页（GET /admin/npc-life-ai，经 nginx 即 /api/admin/npc-life-ai）。
 * 与 /admin/ai 同口径：服务端直接吐的自包含 HTML，不进 web 前端包；令牌与 AI 配置页共用本页 localStorage 的 daowu.adminToken；
 * 页面不含任何数据，所有动态内容用 textContent 写入。
 * ⚠️ 这段是 HTML 模板串里的 JS：不许出现反引号和美元花括号，也不写反斜杠转义（会被模板串吃掉）。
 */
export const NPC_LIFE_AI_ADMIN_PAGE_HTML: string = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>NPC 生活续写 · 仙途自衍</title>
<style>
  :root { --ink:#2b2620; --ink2:#6b6257; --line:#e2d9c9; --paper:#fbf8f2; --card:#fff; --cinnabar:#a4342a; --jade:#2f6b52; }
  * { box-sizing:border-box; }
  body { margin:0; padding:18px 14px 48px; background:var(--paper); color:var(--ink);
         font:14px/1.7 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif; }
  .wrap { max-width:820px; margin:0 auto; }
  h1 { font-size:19px; letter-spacing:.12em; font-weight:400; margin:0 0 4px; }
  h2 { font-size:15px; margin:22px 0 8px; letter-spacing:.06em; }
  .sub, .tiny { color:var(--ink2); font-size:12.5px; }
  .card { background:var(--card); border:1px solid var(--line); border-radius:6px; padding:12px 14px; margin:8px 0; }
  label { display:block; font-size:12.5px; color:var(--ink2); margin:6px 0 2px; }
  input[type=text], input[type=password], input[type=number] { width:100%; padding:7px 9px; border:1px solid var(--line); border-radius:4px; font:inherit; background:#fff; }
  input[type=number] { width:90px; }
  button { font:inherit; padding:6px 14px; border:1px solid var(--ink); background:var(--ink); color:#fff; border-radius:4px; cursor:pointer; }
  button.ghost { background:transparent; color:var(--ink); }
  button.danger { background:var(--cinnabar); border-color:var(--cinnabar); }
  button:disabled { opacity:.45; cursor:default; }
  .row { display:flex; flex-wrap:wrap; gap:14px; align-items:center; }
  .status { min-height:1.6em; margin:8px 0; font-size:13px; }
  .status.ok { color:var(--jade); } .status.err { color:var(--cinnabar); }
  .pill { display:inline-block; font-size:11.5px; padding:0 7px; border:1px solid var(--line); border-radius:9px; color:var(--ink2); margin-left:6px; }
  .pill.on { color:var(--jade); border-color:var(--jade); } .pill.bad { color:var(--cinnabar); border-color:var(--cinnabar); }
  .npc { display:flex; flex-wrap:wrap; align-items:center; gap:8px; padding:5px 0; border-bottom:1px dashed var(--line); }
  .npc:last-child { border-bottom:0; } .npc .nm { min-width:6.5em; }
  details { margin:6px 0; } summary { cursor:pointer; }
  .beat { margin:6px 0 6px 12px; padding-left:10px; border-left:2px solid var(--line); }
  .beat .ln { color:var(--ink2); }
  pre { white-space:pre-wrap; word-break:break-all; background:#f4efe5; padding:8px; border-radius:4px; font-size:12px; margin:6px 0; }
  table { border-collapse:collapse; width:100%; font-size:13px; } td, th { padding:3px 8px; text-align:left; border-bottom:1px solid var(--line); }
  .num { text-align:right; font-variant-numeric:tabular-nums; }
</style>
</head>
<body>
<div class="wrap">
  <h1>NPC 生活续写</h1>
  <p class="sub">模型在后台为参与的 NPC 续写生活小事，规则校验通过才写入存档；只出现在人物卡、场景痕迹、聊天和「你不在时」，不进公共日志和传闻。本页不含玩家数据。</p>

  <div class="card">
    <label for="tok">X-Admin-Token（与 AI 配置页共用，存在本页 localStorage，键名 daowu.adminToken）</label>
    <input type="password" id="tok" autocomplete="off">
    <div class="row" style="margin-top:8px"><button id="load">读取</button><button class="ghost" id="reload">刷新</button></div>
  </div>
  <div id="status" class="status"></div>
  <div id="engine" class="tiny"></div>

  <h2>开关与额度</h2>
  <div class="card" id="settings" hidden>
    <div class="row"><label style="margin:0"><input type="checkbox" id="enabled"> 总开关（关闭后所有 AI 段立即从玩家可见处消失，重新打开即恢复）</label></div>
    <div class="row" style="margin-top:6px"><label style="margin:0"><input type="checkbox" id="parallel"> 与作者内容并行（作者内容进行中也续写；AI 拍与作者拍可同一天各一拍，作者的节奏一天都不会被拖；默认关）</label></div>
    <div class="row" style="margin-top:6px">
      <span>每日最多发起 <input type="number" id="dailyGenerate" min="0"></span>
      <span>全服每日推进拍数 <input type="number" id="dailyBeats" min="0"></span>
      <span>完结后冷却天数 <input type="number" id="cooldownDays" min="0"></span>
    </div>
    <p class="tiny" id="todayLine"></p>
    <div class="row"><button id="save">保存设置与参与名单</button></div>
  </div>

  <h2>参与的 NPC</h2>
  <div class="card" id="npcs"></div>

  <h2>用量（本账本记得的全部调用，含被拒稿）</h2>
  <div class="card" id="tokens"></div>

  <h2>已生成的段</h2>
  <div id="arcs"></div>

  <h2>被拒的稿</h2>
  <div id="rejected"></div>

  <h2>禁用词（只读，增减需改源码后发布）</h2>
  <div class="card tiny" id="forbidden"></div>
</div>
<script>
(function () {
  'use strict';
  var TOKEN_KEY = 'daowu.adminToken';
  var API = location.pathname.replace(/[/]npc-life-ai$/, '/');
  var $ = function (id) { return document.getElementById(id); };

  function setStatus(msg, cls) { var e = $('status'); e.textContent = msg || ''; e.className = 'status' + (cls ? ' ' + cls : ''); }
  function call(method, path, body) {
    var h = { 'X-Admin-Token': $('tok').value.trim() };
    var opt = { method: method, headers: h };
    if (body) { h['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
    return fetch(API + path, opt).then(function (r) {
      return r.json().then(function (j) { return { status: r.status, json: j }; }, function () { return { status: r.status, json: null }; });
    });
  }
  function el(tag, text, cls) { var e = document.createElement(tag); if (text !== undefined) e.textContent = text; if (cls) e.className = cls; return e; }
  function n(v) { return (typeof v === 'number') ? v.toLocaleString('en-US') : '—'; }
  function clear(e) { while (e.firstChild) e.removeChild(e.firstChild); }
  function day(d) { return '第 ' + d + ' 日'; }

  function render(v) {
    var openKeys = {};
    Array.prototype.forEach.call(document.querySelectorAll('details[open]'), function (e) { openKeys[e.getAttribute('data-k')] = 1; });
    $('settings').hidden = false;
    $('engine').textContent = '运行状态：生活层 ' + (v.engine.lifeLayer ? '已开' : '未开（NPC_LIFE_ENABLED，此时不会生成）')
      + '；AI ' + (v.engine.aiAvailable ? '可用' : '不可用（AI_ENABLED 关或无密钥，此时不会生成）');
    $('enabled').checked = v.settings.enabled;
    $('parallel').checked = !!v.settings.parallel;
    ['dailyGenerate', 'dailyBeats', 'cooldownDays'].forEach(function (k) { $(k).value = v.settings[k]; $(k).max = v.limits[k]; });
    $('todayLine').textContent = '今日已发起 ' + v.today.started + ' / ' + v.settings.dailyGenerate + ' 次；待落账 ' + v.today.pending
      + ' 条；段完结 ' + v.limits.retainDays + ' 天后清理，每人最多留 ' + v.limits.keepPerNpc + ' 段。';

    var box = $('npcs'); clear(box);
    v.npcs.forEach(function (p) {
      var row = el('div', undefined, 'npc');
      var cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = p.enabled; cb.setAttribute('data-id', p.id);
      row.appendChild(cb);
      row.appendChild(el('span', p.name, 'nm'));
      row.appendChild(el('span', p.scope === 'town' ? '青石镇' : '宗门 ' + (p.sectId || ''), 'pill'));
      if (p.openArc) row.appendChild(el('span', '有未完的段', 'pill on'));
      else if (p.authorBusy && v.settings.parallel) row.appendChild(el('span', '作者内容进行中，并行续写', 'pill on'));
      else if (p.authorBusy) row.appendChild(el('span', '作者内容进行中，续写让路', 'pill'));
      else row.appendChild(el('span', '有空档，可续写', 'pill on'));
      row.appendChild(el('span', '共 ' + p.arcs + ' 段', 'tiny'));
      var gen = el('button', '立即生成', 'ghost');
      gen.addEventListener('click', function () { generate(p.id); });
      row.appendChild(gen);
      box.appendChild(row);
    });

    var t = v.tokens, tb = $('tokens'); clear(tb);
    if (!t.arcs && !t.rejected) tb.appendChild(el('span', '还没有任何调用。', 'tiny'));
    else {
      var tbl = el('table');
      [['通过的段', n(t.arcs)], ['被拒的稿', n(t.rejected)], ['输入 token 合计', n(t.inputTotal)], ['输出 token 合计', n(t.outputTotal)],
       ['每次调用平均 输入 / 输出', n(t.avgInput) + ' / ' + n(t.avgOutput)], ['平均耗时', t.avgLatencyMs === null ? '—' : t.avgLatencyMs + ' ms'],
       ['缺 token 数据的调用', n(t.unknown)]].forEach(function (r) {
        var tr = el('tr'); tr.appendChild(el('td', r[0])); tr.appendChild(el('td', r[1], 'num')); tbl.appendChild(tr);
      });
      tb.appendChild(tbl);
      tb.appendChild(el('p', '这里只给 token 数，金额请按当前模型的计费口径自行估算。', 'tiny'));
    }

    var ab = $('arcs'); clear(ab);
    if (!v.arcs.length) ab.appendChild(el('div', '还没有生成过任何段。', 'card tiny'));
    v.arcs.forEach(function (a) {
      var d = el('details', undefined, 'card');
      d.setAttribute('data-k', 'a' + a.npcId + a.arc); if (openKeys[d.getAttribute('data-k')]) d.open = true;
      var s = el('summary', a.name + '「' + a.title + '」 ' + a.progress + '/4 拍');
      if (a.status === 'withdrawn') s.appendChild(el('span', '已撤回', 'pill bad'));
      else if (a.hidden) s.appendChild(el('span', '命中禁用词，已隐藏', 'pill bad'));
      else s.appendChild(el('span', a.progress >= 4 ? '已完结' : '进行中', 'pill on'));
      d.appendChild(s);
      d.appendChild(el('div', day(a.createdDay) + ' · 模型 ' + a.model + ' · 输入 ' + n(a.inputTokens) + ' / 输出 ' + n(a.outputTokens) + ' token', 'tiny'));
      a.beats.forEach(function (b, i) {
        var bd = el('div', undefined, 'beat');
        bd.appendChild(el('div', (i + 1) + '. ' + b.rumor));
        bd.appendChild(el('div', b.line + '　（' + b.place + (b.participants.length ? '，同场：' + b.participants.join('、') : '') + '）', 'ln'));
        if (b.scene) bd.appendChild(el('div', '场景：' + b.scene, 'ln'));
        d.appendChild(bd);
      });
      d.appendChild(el('div', '阶段：' + a.stage, 'tiny'));
      d.appendChild(el('div', '收尾：' + a.end, 'tiny'));
      if (a.status === 'active') {
        var w = el('button', '撤回这一段', 'danger'); w.style.marginTop = '8px';
        w.addEventListener('click', function () { withdraw(a); });
        d.appendChild(w);
        d.appendChild(el('div', '撤回后立即不再展示和推进；玩家已经听到的内容无法收回。', 'tiny'));
      }
      ab.appendChild(d);
    });

    var rb = $('rejected'); clear(rb);
    if (!v.rejected.length) rb.appendChild(el('div', '没有被拒的稿。', 'card tiny'));
    v.rejected.forEach(function (r) {
      var d = el('details', undefined, 'card');
      d.setAttribute('data-k', 'r' + r.at + r.npcId); if (openKeys[d.getAttribute('data-k')]) d.open = true;
      d.appendChild(el('summary', r.name + ' · ' + (r.reasons.join('、') || '未分类') + ' · ' + day(r.day)));
      d.appendChild(el('div', '模型 ' + r.model + ' · 输入 ' + n(r.inputTokens) + ' / 输出 ' + n(r.outputTokens) + ' token · ' + r.latencyMs + ' ms', 'tiny'));
      if (r.detail.length) d.appendChild(el('div', r.detail.join('；'), 'tiny'));
      if (r.raw) d.appendChild(el('pre', r.raw));
      rb.appendChild(d);
    });

    $('forbidden').textContent = v.forbidden.join('　');
  }

  function handle(res, okMsg) {
    if (res.status === 403) { setStatus('令牌不对或管理接口未启用（403）', 'err'); return false; }
    if (!res.json || !res.json.ok) {
      setStatus('失败：' + (res.json ? (res.json.error || '') + (res.json.field ? ' (' + res.json.field + ')' : '') : 'HTTP ' + res.status), 'err');
      return false;
    }
    render(res.json); setStatus(okMsg || '', 'ok'); return true;
  }
  function load() {
    try { localStorage.setItem(TOKEN_KEY, $('tok').value.trim()); } catch (e) { /* 无痕模式 */ }
    setStatus('读取中…');
    return call('GET', 'npc-life-ai-data').then(function (r) { handle(r, '已读取'); }, function () { setStatus('网络错误', 'err'); });
  }
  function save() {
    var npcs = {};
    Array.prototype.forEach.call(document.querySelectorAll('#npcs input[type=checkbox]'), function (c) { npcs[c.getAttribute('data-id')] = c.checked; });
    var body = { enabled: $('enabled').checked, parallel: $('parallel').checked, npcs: npcs };
    ['dailyGenerate', 'dailyBeats', 'cooldownDays'].forEach(function (k) { body[k] = Number($(k).value); });
    setStatus('保存中…');
    call('POST', 'npc-life-ai-settings', body).then(function (r) { handle(r, '已保存'); }, function () { setStatus('网络错误', 'err'); });
  }
  function withdraw(a) {
    if (!confirm('撤回 ' + a.name + '「' + a.title + '」？')) return;
    call('POST', 'npc-life-ai-withdraw', { npcId: a.npcId, arc: a.arc }).then(function (r) { handle(r, '已撤回'); }, function () { setStatus('网络错误', 'err'); });
  }
  function generate(id) {
    setStatus('请求中…');
    call('POST', 'npc-life-ai-generate', { npcId: id }).then(function (r) {
      if (handle(r)) setStatus(r.json.hint, r.json.started ? 'ok' : 'err');
    }, function () { setStatus('网络错误', 'err'); });
  }

  try { $('tok').value = localStorage.getItem(TOKEN_KEY) || ''; } catch (e) { /* 无痕模式 */ }
  $('load').addEventListener('click', load);
  $('reload').addEventListener('click', load);
  $('save').addEventListener('click', save);
  if ($('tok').value) load();
})();
</script>
</body>
</html>
`;
