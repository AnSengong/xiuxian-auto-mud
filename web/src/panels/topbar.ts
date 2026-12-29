import { state, rec, str, num, esc } from '../state.ts';
import { locNameOf } from '../i18n.ts';

export function renderTopbarHtml(): string {
  const host = state.status;
  const snap = rec(host.snapshot);
  const player = rec(snap.player);
  const here = rec(snap.here);
  const world = rec(snap.world);
  const cfg = rec(host.config);
  const running = str(host.status, 'idle') === 'running';
  const hereLoc = str(here.loc, str(player.loc, ''));
  const hereName = str(here.name, locNameOf(hereLoc));
  const noFly = /^sect_|^qingyun/.test(hereLoc);
  const waitingLabel = state.busy ? state.busyText : str(host.waitingText);

  const rawClock = str(world.clock, num(world.hour) + '时');
  const fullClockTitle = rawClock.startsWith('第')
    ? `${rawClock}（第 ${num(world.tick)} 刻）`
    : `第 ${num(world.day)} 日 · ${rawClock}（第 ${num(world.tick)} 刻）`;
  const clockLabel = rawClock.startsWith('第')
    ? rawClock
    : `第 ${num(world.day)} 日 · ${rawClock}`;

  const badge = num(state.summaryData.badgeCount);
  const strategy = str(cfg.strategy, 'travel');
  const meEmail = str(state.meInfo.email);
  const mapCount = Array.isArray(snap.map) ? snap.map.length : 0;
  const route = Array.isArray(cfg.path) ? cfg.path.map(x => str(x)).filter(Boolean) : [];
  const nextStop = running && strategy === 'travel' && route.length
    ? locNameOf(route[num(host.routeIndex) % route.length] ?? '')
    : '';
  const runningBadge = running
    ? (strategy === 'cultivate' ? '闭关中' : strategy === 'explore' ? '探索中' : nextStop ? `游历→${nextStop}` : '托管中')
    : '';

  return `<header class="topbar">
    <div class="top-left">
      <div class="brand">
        <span class="brand-seal" aria-hidden="true">衍</span>
        <span class="brand-title">仙途自衍</span>
      </div>
      <span class="top-sep" aria-hidden="true"></span>
      <div class="top-loc-group">
        <button class="loc-chip loc-btn" data-act="open-map" title="打开已探地界简图与快捷赶路（M）">${esc(hereName)}${noFly ? ' · 禁飞' : ''}${mapCount > 1 ? ` · 图(${mapCount})` : ''}</button>
        <span class="top-dot" aria-hidden="true">·</span>
        <span class="clock" title="${esc(fullClockTitle)}">${esc(clockLabel)}</span>
      </div>
      ${runningBadge ? `<span class="run-chip"><i class="run-dot" aria-hidden="true"></i>${esc(runningBadge)}</span>` : ''}
      ${waitingLabel ? `<span class="wait-chip">${esc(waitingLabel)}</span>` : ''}
    </div>
    <div class="top-controls">
      <label class="top-select-wrap">
        <span class="top-select-lbl">游历</span>
        <select data-cfg="strategy" aria-label="游历方式">
          <option value="travel" ${strategy === 'travel' ? 'selected' : ''}>沿路线游历</option>
          <option value="explore" ${strategy === 'explore' ? 'selected' : ''}>原地探索</option>
          <option value="cultivate" ${strategy === 'cultivate' ? 'selected' : ''}>闭关修炼</option>
        </select>
      </label>
      ${running
        ? `<button class="btn danger top-cta" data-act="host-pause" ${state.busy ? 'disabled' : ''}>暂停托管</button>`
        : `<button class="btn primary top-cta" data-act="host-start" ${state.busy ? 'disabled' : ''}>开始托管</button>`}
      <button class="btn" data-act="host-step" ${state.busy ? 'disabled' : ''}>单步</button>
      <button class="btn top-summary-desktop" data-act="open-summary">久别摘要${badge > 0 ? `<span class="nav-badge">${badge}</span>` : ''}</button>
      <button class="btn top-more-btn" data-act="toggle-top-more" aria-expanded="${state.topMoreOpen}" aria-label="展开更多功能">更多${badge > 0 ? `<span class="nav-badge">${badge}</span>` : ''}</button>
      <span class="top-sep" aria-hidden="true"></span>
      <div class="top-utils">
        <button class="btn top-util-btn" data-act="open-account" title="${meEmail ? `已绑定：${esc(meEmail)}` : '游客身份，可绑定邮箱或切换账号'}">${meEmail ? '账号' : '绑定邮箱'}</button>
        <button class="btn top-util-btn" data-act="toggle-theme" title="切换宣纸昼读 / 墨玉夜读护眼模式">${state.theme === 'ink' ? '昼读' : '夜读'}</button>
        <button class="btn top-util-btn top-util-icon" data-act="open-hotkeys" aria-label="查看键盘快捷键" title="查看键盘快捷键（?）">?</button>
        <button class="btn top-util-btn" data-act="open-settings" title="设置与大模型配置">设置</button>
      </div>
    </div>
    ${state.topMoreOpen ? `<div class="top-more-drawer" role="menu" aria-label="更多功能">
      <button class="btn small" role="menuitem" data-act="open-summary">久别摘要${badge > 0 ? `<span class="nav-badge">${badge}</span>` : ''}</button>
      <button class="btn small" role="menuitem" data-act="open-account">${meEmail ? '账号管理' : '绑定邮箱'}</button>
      <button class="btn small" role="menuitem" data-act="toggle-theme">${state.theme === 'ink' ? '切至宣纸昼读' : '切至墨玉夜读'}</button>
      <button class="btn small" role="menuitem" data-act="open-settings">设置与模型</button>
    </div>` : ''}
  </header>`;
}
