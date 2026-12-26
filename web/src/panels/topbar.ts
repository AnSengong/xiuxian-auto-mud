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
  const clockLabel = rawClock.startsWith('第')
    ? `${rawClock}（刻 ${num(world.tick)}）`
    : `第 ${num(world.day)} 日 · ${rawClock}（刻 ${num(world.tick)}）`;

  const badge = num(state.summaryData.badgeCount);
  const strategy = str(cfg.strategy, 'travel');
  const meEmail = str(state.meInfo.email);
  const mapCount = Array.isArray(snap.map) ? snap.map.length : 0;
  const route = Array.isArray(cfg.path) ? cfg.path.map(x => str(x)).filter(Boolean) : [];
  const nextStop = running && strategy === 'travel' && route.length
    ? locNameOf(route[num(host.routeIndex) % route.length] ?? '')
    : '';
  const runningBadge = running
    ? (strategy === 'cultivate' ? '闭关中' : strategy === 'explore' ? '原地探索中' : nextStop ? `游历→${nextStop}` : '游历中')
    : '';

  return `<header class="topbar">
    <div class="brand">仙途自衍<small>托管修仙录</small></div>
    <button class="loc-chip loc-btn" data-act="open-map" title="打开已探地界简图与快捷赶路">${esc(hereName)}${noFly ? ' · 禁飞' : ''}${mapCount > 1 ? ` · 图(${mapCount})` : ''}</button>
    <span class="clock">${esc(clockLabel)}</span>
    ${runningBadge ? `<span class="run-chip">${esc(runningBadge)}</span>` : ''}
    ${waitingLabel ? `<span class="wait-chip">${esc(waitingLabel)}</span>` : ''}
    <div class="spacer"></div>
    <div class="top-controls">
      <label class="top-select-wrap">游历方式
        <select data-cfg="strategy" aria-label="游历方式">
          <option value="travel" ${strategy === 'travel' ? 'selected' : ''}>沿路线游历</option>
          <option value="explore" ${strategy === 'explore' ? 'selected' : ''}>原地探索</option>
          <option value="cultivate" ${strategy === 'cultivate' ? 'selected' : ''}>闭关修炼</option>
        </select>
      </label>
      ${running
        ? `<button class="btn danger" data-act="host-pause" ${state.busy ? 'disabled' : ''}>暂停托管</button>`
        : `<button class="btn primary" data-act="host-start" ${state.busy ? 'disabled' : ''}>开始托管</button>`}
      <button class="btn" data-act="host-step" ${state.busy ? 'disabled' : ''}>单步</button>
      <button class="btn" data-act="open-summary">久别摘要${badge > 0 ? `<span class="nav-badge">${badge}</span>` : ''}</button>
      <button class="btn" data-act="open-account" title="${meEmail ? `已绑定：${esc(meEmail)}` : '游客身份，可绑定邮箱或切换账号'}">${meEmail ? '账号' : '绑定邮箱'}</button>
      <button class="btn" data-act="toggle-theme" title="切换宣纸昼读 / 墨玉夜读护眼模式">${state.theme === 'ink' ? '昼读' : '夜读'}</button>
      <button class="btn" data-act="open-hotkeys" title="查看键盘快捷键（?）">?</button>
      <button class="btn" data-act="open-settings">设置</button>
    </div>
  </header>`;
}
