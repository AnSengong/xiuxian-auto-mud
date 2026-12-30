import { state, esc, type LogEntry, type LogFilter } from '../state.ts';

function chipClassFor(kind: LogEntry['kind']): string {
  if (kind === 'encounter' || kind === 'ai') return 'ai';
  if (kind === 'dialogue') return 'world';
  if (kind === 'break') return 'bad';
  if (kind === 'fact') return 'fact';
  return 'host';
}

const COMBAT_RE = /伤害|气血|击中|闪避|格挡|护盾|出招|战利品|灵石|修为|获胜|败退|交手|击倒|切磋|破境|习得/;
const QUIET_TAGS = new Set(['往日行历', '行历']);

export function matchesLogFilter(entry: LogEntry, filter: LogFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'encounter') {
    return entry.kind === 'encounter' || entry.kind === 'ai' || entry.kind === 'break' || entry.tag.includes('奇遇') || entry.tag.includes('隐世');
  }
  if (filter === 'dialogue') {
    return entry.kind === 'dialogue' || entry.tag.includes('交谈') || entry.tag.includes('赠礼') || entry.tag.includes('话语');
  }
  if (filter === 'combat') {
    return entry.tag.includes('战斗') || entry.tag.includes('战利品') || entry.tag.includes('行囊') || entry.tag.includes('争锋') || entry.tag.includes('切磋') || COMBAT_RE.test(entry.text);
  }
  return true;
}

function buildEntryElement(entry: LogEntry): HTMLElement {
  const el = document.createElement('div');
  el.dataset.logKey = entry.key;
  el.dataset.logTime = entry.time;

  if (entry.compact) {
    el.className = `log-compact${entry.kind === 'ai' ? ' ai' : ''}`;
    el.innerHTML = `<span class="time">${esc(entry.time)}</span><span class="tag">${esc(entry.tag)}</span><span class="txt">${esc(entry.text)}</span>`;
    return el;
  }

  const showTag = Boolean(entry.tag) && !QUIET_TAGS.has(entry.tag);
  const noTag = !showTag && !entry.title;
  el.className = `log-entry ${entry.kind}${entry.kind === 'encounter' || entry.kind === 'ai' ? ' narrated' : ''}${entry.tag.startsWith('往日') ? ' is-past' : ''}${noTag ? ' no-tag' : ''}`;
  const badgesHtml = entry.badges && entry.badges.length
    ? `<div class="log-badges">${entry.badges.map(b => `<span class="chip fact">${esc(b)}</span>`).join('')}</div>`
    : '';
  const factFoldHtml = entry.ruleFact
    ? `<details class="fact-fold"><summary>查看原始规则事实</summary><div class="fact-raw">${esc(entry.ruleFact)}</div></details>`
    : '';

  el.innerHTML = `
    <div class="meta">
      ${showTag ? `<span class="chip ${chipClassFor(entry.kind)}">${esc(entry.tag)}</span>` : ''}
      ${entry.title ? `<strong class="log-title">${esc(entry.title)}</strong>` : ''}
      <span class="time">${esc(entry.time)}</span>
    </div>
    <div class="body">${esc(entry.text)}</div>
    ${badgesHtml}
    ${factFoldHtml}
  `;
  return el;
}

function isMobileSingleAxis(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(max-width: 940px)').matches;
}

export function isNarrativeNearBottom(nav: HTMLElement): boolean {
  if (isMobileSingleAxis()) {
    if (state.mobileTab !== 'play') return true;
    return document.documentElement.scrollHeight - window.scrollY - window.innerHeight <= 110;
  }
  return nav.scrollHeight - nav.scrollTop - nav.clientHeight <= 68;
}

export function updateJumpBottomButton(nav: HTMLElement, jumpBtn: HTMLElement | null): void {
  if (!jumpBtn) return;
  if (isMobileSingleAxis()) {
    const canScroll = state.mobileTab === 'play' && document.documentElement.scrollHeight > window.innerHeight + 180;
    const near = isNarrativeNearBottom(nav);
    jumpBtn.hidden = !canScroll || near;
    if (!jumpBtn.hidden) {
      const dockEl = document.getElementById('slot-dock');
      const dockTop = dockEl ? dockEl.getBoundingClientRect().top : window.innerHeight - 160;
      const bottomPx = Math.max(62, Math.min(window.innerHeight - 96, window.innerHeight - dockTop + 10));
      jumpBtn.style.bottom = `${Math.round(bottomPx)}px`;
    }
    jumpBtn.textContent = state.hasUnreadLogs ? '有新游历动态 ↓' : '回到底部 ↓';
    jumpBtn.classList.toggle('has-unread', state.hasUnreadLogs && !near);
    return;
  }
  jumpBtn.style.bottom = '';
  const canScroll = nav.scrollHeight > nav.clientHeight + 80;
  const near = isNarrativeNearBottom(nav);
  jumpBtn.hidden = !canScroll || near;
  jumpBtn.textContent = state.hasUnreadLogs ? '有新游历动态 ↓' : '回到底部 ↓';
  jumpBtn.classList.toggle('has-unread', state.hasUnreadLogs && !near);
}

let lastRenderedFilter: LogFilter = 'all';

/** 增量同步叙事区 DOM：支持多通道分频过滤与 AI 情境等待微演绎占位卡，绝不强拽历史滚动位置。 */
export function syncNarrativeDom(nav: HTMLElement, jumpBtn: HTMLElement | null): void {
  const wasNearBottom = isNarrativeNearBottom(nav);
  const filter = state.logFilter;
  const visibleLogs = state.logs.filter(l => matchesLogFilter(l, filter));
  const waitFlavor = state.aiWaitFlavor;

  // 切换分频时清空重排，避免切回「全部」时旧条目被追加到末尾导致时间轴乱序
  if (filter !== lastRenderedFilter) {
    for (const child of Array.from(nav.children)) {
      const el = child as HTMLElement;
      if (el.dataset.logKey) el.remove();
    }
    state.renderedLogKeys.clear();
    lastRenderedFilter = filter;
  }

  // 若旧条目被淘汰或不再匹配当前分频，清理对应节点
  const liveKeys = new Set(visibleLogs.map(l => l.key));
  for (const child of Array.from(nav.children)) {
    const el = child as HTMLElement;
    const k = el.dataset.logKey;
    if (k && !liveKeys.has(k)) {
      el.remove();
      state.renderedLogKeys.delete(k);
    }
  }

  // 管理 AI 等待情境占位卡（始终置底）
  const existingWait = nav.querySelector('.ai-wait-card') as HTMLElement | null;
  if (existingWait && !waitFlavor) existingWait.remove();
  const activeWait = existingWait && existingWait.parentNode === nav ? existingWait : null;

  if (visibleLogs.length === 0 && !waitFlavor) {
    if (!nav.querySelector('.empty')) {
      nav.innerHTML = `<div class="empty">${filter === 'all'
        ? '风起青萍，尚未启程。点击「单步」「开始托管」或底部行事开始游历。'
        : '当前分频下暂无记录，可切回「全部」查看完整行历。'}</div>`;
    }
    state.renderedLogKeys.clear();
    if (jumpBtn) jumpBtn.hidden = true;
    return;
  }

  const emptyEl = nav.querySelector('.empty');
  if (emptyEl) emptyEl.remove();

  let appended = false;
  const frag = document.createDocumentFragment();
  for (const entry of visibleLogs) {
    if (state.renderedLogKeys.has(entry.key)) continue;
    state.renderedLogKeys.add(entry.key);
    frag.appendChild(buildEntryElement(entry));
    appended = true;
  }

  if (appended) {
    if (activeWait) nav.insertBefore(frag, activeWait);
    else nav.appendChild(frag);
  }

  // 方案 A 层次：将最新一条完整事件提升为「当下实时 / 最新一幕」高亮宣纸卡，其余退回静谧「往日行历」
  const allEntries = Array.from(nav.querySelectorAll('.log-entry')) as HTMLElement[];
  for (const el of allEntries) el.classList.remove('is-latest');
  const latestEntry = allEntries[allEntries.length - 1];
  if (latestEntry) latestEntry.classList.add('is-latest');

  // 合并连续相同时刻的重复时间标（保留每组首条与最新一幕的时间，减少刷屏噪声）
  let prevTime = '';
  for (const el of Array.from(nav.querySelectorAll('.log-entry, .log-compact')) as HTMLElement[]) {
    const t = el.dataset.logTime ?? '';
    const isSame = Boolean(t) && t === prevTime && !el.classList.contains('is-latest');
    el.classList.toggle('same-time', isSame);
    if (t) prevTime = t;
  }

  if (waitFlavor) {
    if (activeWait) {
      const txtEl = activeWait.querySelector('.ai-wait-text');
      if (txtEl && txtEl.textContent !== waitFlavor) txtEl.textContent = waitFlavor;
      nav.appendChild(activeWait);
    } else {
      const card = document.createElement('div');
      card.className = 'ai-wait-card';
      card.innerHTML = `<span class="ai-wait-dot" aria-hidden="true"></span><span class="ai-wait-text">${esc(waitFlavor)}</span>`;
      nav.appendChild(card);
      appended = true;
    }
  }

  if (appended) {
    if (wasNearBottom) {
      if (isMobileSingleAxis()) {
        if (state.mobileTab === 'play') {
          window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' as ScrollBehavior });
        }
      } else {
        nav.scrollTop = nav.scrollHeight;
      }
      state.hasUnreadLogs = false;
    } else {
      state.hasUnreadLogs = true;
    }
  }

  updateJumpBottomButton(nav, jumpBtn);
}
