import { state, esc, type LogEntry } from '../state.ts';

function chipClassFor(kind: LogEntry['kind']): string {
  if (kind === 'encounter' || kind === 'ai') return 'ai';
  if (kind === 'dialogue') return 'world';
  if (kind === 'break') return 'bad';
  if (kind === 'fact') return 'fact';
  return 'host';
}

function buildEntryElement(entry: LogEntry): HTMLElement {
  const el = document.createElement('div');
  el.dataset.logKey = entry.key;

  if (entry.compact) {
    el.className = `log-compact${entry.kind === 'ai' ? ' ai' : ''}`;
    el.innerHTML = `<span class="time">${esc(entry.time)}</span><span class="tag">${esc(entry.tag)}</span><span class="txt">${esc(entry.text)}</span>`;
    return el;
  }

  el.className = `log-entry ${entry.kind}${entry.kind === 'encounter' || entry.kind === 'ai' ? ' narrated' : ''}`;
  const badgesHtml = entry.badges && entry.badges.length
    ? `<div class="log-badges">${entry.badges.map(b => `<span class="chip fact">${esc(b)}</span>`).join('')}</div>`
    : '';
  const factFoldHtml = entry.ruleFact
    ? `<details class="fact-fold"><summary>查看原始规则事实</summary><div class="fact-raw">${esc(entry.ruleFact)}</div></details>`
    : '';

  el.innerHTML = `
    <div class="meta">
      <span class="chip ${chipClassFor(entry.kind)}">${esc(entry.tag)}</span>
      ${entry.title ? `<strong class="log-title">${esc(entry.title)}</strong>` : ''}
      <span class="time">${esc(entry.time)}</span>
    </div>
    <div class="body">${esc(entry.text)}</div>
    ${badgesHtml}
    ${factFoldHtml}
  `;
  return el;
}

export function isNarrativeNearBottom(nav: HTMLElement): boolean {
  return nav.scrollHeight - nav.scrollTop - nav.clientHeight <= 68;
}

/** 增量同步叙事区 DOM：只追加新节点，绝不销毁已有节点，向上翻阅历史时绝不强拽回底。 */
export function syncNarrativeDom(nav: HTMLElement, jumpBtn: HTMLElement | null): void {
  const wasNearBottom = isNarrativeNearBottom(nav);

  if (state.logs.length === 0) {
    if (!nav.querySelector('.empty')) {
      nav.innerHTML = '<div class="empty">风起青萍，尚未启程。点击「单步」「开始托管」或底部行事开始游历。</div>';
    }
    state.renderedLogKeys.clear();
    if (jumpBtn) jumpBtn.hidden = true;
    return;
  }

  const emptyEl = nav.querySelector('.empty');
  if (emptyEl) emptyEl.remove();

  // 若发生角色重置或日志被截断，同步移除失效旧节点
  const liveKeys = new Set(state.logs.map(l => l.key));
  for (const child of Array.from(nav.children)) {
    const k = (child as HTMLElement).dataset.logKey;
    if (k && !liveKeys.has(k)) {
      child.remove();
      state.renderedLogKeys.delete(k);
    }
  }

  let appended = false;
  const frag = document.createDocumentFragment();
  for (const entry of state.logs) {
    if (state.renderedLogKeys.has(entry.key)) continue;
    state.renderedLogKeys.add(entry.key);
    frag.appendChild(buildEntryElement(entry));
    appended = true;
  }

  if (appended) {
    nav.appendChild(frag);
    if (wasNearBottom) {
      nav.scrollTop = nav.scrollHeight;
      state.hasUnreadLogs = false;
    } else {
      state.hasUnreadLogs = true;
    }
  }

  if (jumpBtn) {
    jumpBtn.hidden = !state.hasUnreadLogs || isNarrativeNearBottom(nav);
  }
}
