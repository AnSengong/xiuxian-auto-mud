import { state, str, num, esc } from '../state.ts';

function fmtChatTime(at: number): string {
  if (!at || !Number.isFinite(at)) return '';
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return '';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** 跨地点「传音玉简」面板：支持全服 / 同门 / 世家客卿频道实时互通。 */
export function renderWorldChatSection(): string {
  const channels = state.chatChannels.length
    ? state.chatChannels
    : [{ id: 'world', kind: 'world', label: '全服传音' }];
  const activeCh = state.chatChannel || 'world';
  const msgs = state.chatMessages.slice(-40);

  return `<section class="world-chat">
    <div class="section-title" style="display:flex;justify-content:space-between;align-items:center">
      <span>传音玉简 · 多人互通</span>
      <span class="small muted">最近 ${msgs.length} 条</span>
    </div>
    <div class="chat-tabs">
      ${channels.map(ch => {
        const id = str(ch.id, 'world');
        const label = str(ch.label, id);
        return `<button class="btn tiny ${id === activeCh ? 'primary' : 'ghost'}" data-act="world-chat-tab" data-ch="${esc(id)}">${esc(label)}</button>`;
      }).join('')}
    </div>
    <div class="world-chat-list" id="world-chat-list">
      ${msgs.length
        ? msgs.map(m => {
          const ts = fmtChatTime(num(m.at));
          return `<div class="world-chat-row">
            <span class="wc-who"><strong>${esc(str(m.speaker))}</strong><small>${esc(str(m.realmName))} · ${esc(str(m.locName))}</small>${ts ? `<small class="wc-time">${esc(ts)}</small>` : ''}</span>
            <span class="wc-txt">${esc(str(m.text))}</span>
          </div>`;
        }).join('')
        : '<div class="small muted" style="padding:6px 2px">此频道尚无传音，发一句与同服道友打个招呼吧。</div>'}
    </div>
    <form class="world-chat-form" data-form="world-chat">
      <input id="world-chat-input" type="text" maxlength="120" value="${esc(state.chatDraft)}" placeholder="向当前频道传音（≤120字）…" />
      <button class="btn tiny primary" type="submit" ${state.busy ? 'disabled' : ''}>传音</button>
    </form>
  </section>`;
}
