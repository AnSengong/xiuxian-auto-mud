import { state, rec, str, num, bool, esc } from '../state.ts';
import { locNameOf } from '../i18n.ts';

export function renderSettingsModalHtml(): string {
  if (!state.settingsOpen) return '';
  const ai = state.ai;
  const s = rec(ai.settings);
  const slots = rec(ai.slots);
  const usage = rec(ai.usageToday);
  const budgets = rec(ai.budgets);
  const cfg = rec(state.status.config);
  const player = rec(rec(state.status.snapshot).player);
  const here = rec(rec(state.status.snapshot).here);
  const tab = state.settingsTab;

  const slotText = (k: string) => {
    const x = rec(slots[k]);
    return `${esc(str(x.model, '未配置'))}${bool(x.configured) ? '（专用）' : '（回落）'}`;
  };

  let bodyHtml = '';
  if (tab === 'model') {
    const speed = num(cfg.intervalMs, 1500);
    const verb = str(cfg.verbosity, 'brief');
    bodyHtml = `
      <div class="section-title">托管节奏与行文</div>
      <div class="row"><span>托管速度</span>
        <select data-cfg="intervalMs">
          <option value="800" ${speed === 800 ? 'selected' : ''}>疾行（800 毫秒/步）</option>
          <option value="1500" ${speed === 1500 ? 'selected' : ''}>从容（1500 毫秒/步）</option>
          <option value="3000" ${speed === 3000 ? 'selected' : ''}>缓步（3000 毫秒/步）</option>
        </select>
      </div>
      <div class="row"><span>叙事详略</span>
        <div class="chips">
          <button class="btn small ${verb === 'verbose' ? 'primary' : ''}" data-act="verbosity" data-value="verbose">详写</button>
          <button class="btn small ${verb === 'brief' ? 'primary' : ''}" data-act="verbosity" data-value="brief">简略</button>
          <button class="btn small ${verb === 'terse' ? 'primary' : ''}" data-act="verbosity" data-value="terse">极速</button>
        </div>
      </div>

      <div class="section-title" style="margin-top:12px">阅读主题与字号</div>
      <div class="row"><span>护眼主题</span>
        <div class="chips">
          <button class="btn small ${state.theme === 'paper' ? 'primary' : ''}" data-act="set-theme" data-value="paper">宣纸昼读</button>
          <button class="btn small ${state.theme === 'ink' ? 'primary' : ''}" data-act="set-theme" data-value="ink">墨玉夜读</button>
        </div>
      </div>
      <div class="row"><span>正文字号</span>
        <div class="chips">
          <button class="btn small ${state.fontScale === 'sm' ? 'primary' : ''}" data-act="set-font" data-value="sm">紧凑 13px</button>
          <button class="btn small ${state.fontScale === 'md' ? 'primary' : ''}" data-act="set-font" data-value="md">标准 14px</button>
          <button class="btn small ${state.fontScale === 'lg' ? 'primary' : ''}" data-act="set-font" data-value="lg">舒朗 16px</button>
        </div>
      </div>

      <details class="fold-block dev-fold" data-fold="settings-dev" ${state.settingsDevOpen ? 'open' : ''}>
        <summary>开发者 · 模型接口配置<span class="muted small" style="float:right;font-weight:400">${s.keyMasked || str(s.endpoint) ? '已配置接口' : '未配置'}</span></summary>
        <div class="dev-fold-body">
          <div class="muted small" style="margin-bottom:8px">API Key 只发送到服务端并只写不读（页面永不回显明文）。未填写的项保持不变。</div>
          <div class="row"><span>接口地址</span><input id="cfg-endpoint" value="${esc(str(s.endpoint))}" placeholder="https://api.deepseek.com/v1/chat/completions" /></div>
          <div class="row"><span>API Key</span><input id="cfg-key" type="password" autocomplete="off" placeholder="${s.keyMasked ? '已配置 ' + esc(str(s.keyMasked)) + '，留空不改' : '仅写不读，留空不改'}" /></div>
          <div class="row"><span>默认模型</span><input id="cfg-model" value="${esc(str(s.model))}" placeholder="例如 deepseek-chat / gemini-2.5-flash" /></div>
          <div style="display:flex;justify-content:flex-end;margin-top:8px">
            <button class="btn small primary" data-act="save-ai">保存模型设置</button>
          </div>
        </div>
      </details>
      <div class="foot">
        <button class="btn primary" data-act="close-settings">完成</button>
      </div>`;
  } else if (tab === 'monitor') {
    bodyHtml = `
      <div class="section-title">AI 槽位与引擎状态</div>
      <div class="kv"><span class="k">总开关</span><span class="${bool(ai.enabled) ? 'ok' : 'warn'}">${bool(ai.enabled) ? '已开启' : '已关闭（纯规则运行）'}</span></div>
      <div class="kv"><span class="k">默认模型</span><span>${esc(str(ai.currentModel, '未配置'))}</span></div>
      <div class="kv"><span class="k">高速日志槽</span><span>${slotText('fast')}</span></div>
      <div class="kv"><span class="k">叙事博弈槽</span><span>${slotText('narrative')}</span></div>
      <div class="kv"><span class="k">结构化裁判槽</span><span>${slotText('judge')}</span></div>
      <div class="kv"><span class="k">备用模型</span><span>${esc(str(ai.fallbackModel, '未配置'))}</span></div>
      <div class="kv"><span class="k">HTTP 代理</span><span>${bool(ai.proxyEnabled) ? '已启用' : '未启用'}</span></div>

      <div class="section-title" style="margin-top:10px">今日调用与预算</div>
      <div class="kv"><span class="k">调用 / 故障切换</span><span>${num(usage.calls)} 次 / ${num(usage.fallbackCalls)} 次</span></div>
      <div class="kv"><span class="k">输入 / 输出 Token</span><span>${num(usage.inputTokens)} / ${num(usage.outputTokens)}</span></div>
      <div class="kv"><span class="k">个人 / 共享日限额</span><span>${num(budgets.personalDayLimit)} / ${num(budgets.sharedDayLimit)}</span></div>

      <div class="section-title" style="margin-top:10px">防幻觉纪律</div>
      <div class="muted small">规则层与 SQLite 先裁定真实数值、检定、物品归属与交情；AI 只提出受限结构化提案或做事实润色。提案校验不过时自动回退规则奇遇池；演绎正文若出现未经结算的新数字或强动词会被拦截并回退原始规则事实。</div>
      <div class="foot">
        <button class="btn" data-act="refresh-ai">刷新监控</button>
        <button class="btn primary" data-act="close-settings">关闭</button>
      </div>`;
  } else {
    const locLabel = str(here.name, locNameOf(str(player.loc)));
    bodyHtml = `
      <div class="section-title">当前身世</div>
      <div class="kv"><span class="k">道号 / 姓名</span><span>${esc(str(player.name, '无名'))}</span></div>
      <div class="kv"><span class="k">当前境界</span><span>${esc(str(player.realmName, '凡人'))}</span></div>
      <div class="kv"><span class="k">身处地界</span><span>${esc(locLabel)}</span></div>
      <div class="kv"><span class="k">身家灵石</span><span>${num(player.stones)}</span></div>

      <div class="section-title" style="margin-top:12px">重开一世</div>
      <p class="muted small">清除当前浏览器本地凭证并重新掷命入世（新建一位匿名游客角色，开启新的修仙人生；原角色数据仍留在服务器数据库中，只是本浏览器不再关联）。</p>
      ${state.confirmRestart
        ? `<div class="bio-fact" style="border-left-color:var(--bad);background:#fbeeea;color:#6e211a">
            确定要放弃当前浏览器中的「${esc(str(player.name, '此角色'))}」并重新入世吗？
            <div style="margin-top:8px;display:flex;gap:8px">
              <button class="btn danger small" data-act="restart-confirm">确认重开一世</button>
              <button class="btn small" data-act="restart-cancel">取消</button>
            </div>
          </div>`
        : `<button class="btn danger" data-act="restart-ask">重开一世（新建角色）</button>`}
      <div class="foot"><button class="btn" data-act="close-settings">关闭</button></div>`;
  }

  return `<div class="modal-mask" data-mask="settings">
    <div class="modal" role="dialog" aria-modal="true" aria-label="设置与引擎监控">
      <div class="modal-head"><h2>设置与引擎监控</h2><button class="modal-x" data-act="close-settings" aria-label="关闭">×</button></div>
      <div class="chips" style="margin-bottom:10px">
        <button class="btn small ${tab === 'model' ? 'primary' : ''}" data-act="settings-tab" data-tab="model">托管与模型</button>
        <button class="btn small ${tab === 'monitor' ? 'primary' : ''}" data-act="settings-tab" data-tab="monitor">运行监控与防幻觉</button>
        <button class="btn small ${tab === 'role' ? 'primary' : ''}" data-act="settings-tab" data-tab="role">角色与重开</button>
      </div>
      ${bodyHtml}
    </div>
  </div>`;
}
