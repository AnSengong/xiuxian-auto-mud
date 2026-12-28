import { state, rec, arr, str, num, bool, esc } from '../state.ts';
import { chronicleTag } from '../i18n.ts';

export function renderBioModalHtml(): string {
  if (!state.bioOpen) return '';
  const entries = arr(state.bioData.entries).map(rec);
  const facets = rec(state.bioData.facets);
  const counts = rec(facets.counts);
  const people = arr(facets.people).map(rec);
  const periods = arr(facets.periods).map(rec);
  const tabs: Array<[string, string]> = [
    ['all', '全部'], ['decision', '抉择'], ['letter', '书信'],
    ['reunion', '重逢'], ['scarce', '争锋'], ['milestone', '世事与缘法'], ['missed', '错过与放弃']
  ];
  const totalCount = num(counts.all, entries.length);
  const tracedFact = state.bioFact ? rec(state.bioFact.fact) : null;
  const tracedSealed = state.bioFact ? bool(state.bioFact.sealed) : false;

  return `<div class="modal-mask" data-mask="bio">
    <div class="modal bio-modal" role="dialog" aria-modal="true" aria-label="修仙纪人生传记">
      <div class="modal-head"><h2>修仙纪 · 人生传记</h2><button class="modal-x" data-act="close-bio" aria-label="关闭">×</button></div>
      <div class="chips" style="margin-bottom:8px">${tabs.map(([k, label]) =>
        `<button class="btn small ${state.bioFilter.kind === k ? 'primary' : ''}" data-act="bio-kind" data-kind="${k}">${label}（${num(counts[k])}）</button>`).join('')}</div>
      ${totalCount > 0 ? `<div class="bio-filters">
        <label class="small">关联人物
          <select data-bio-filter="person">
            <option value="">全部人物</option>
            ${people.map(p => `<option value="${esc(str(p.id))}" ${state.bioFilter.person === str(p.id) ? 'selected' : ''}>${esc(str(p.name))}（${num(p.count)}）</option>`).join('')}
          </select>
        </label>
        <label class="small">起始日
          <select data-bio-filter="fromDay">
            <option value="">不限</option>
            ${periods.map(p => `<option value="${num(p.day)}" ${state.bioFilter.fromDay === String(num(p.day)) ? 'selected' : ''}>第 ${num(p.day)} 日</option>`).join('')}
          </select>
        </label>
        <label class="small">截止日
          <select data-bio-filter="toDay">
            <option value="">不限</option>
            ${periods.map(p => `<option value="${num(p.day)}" ${state.bioFilter.toDay === String(num(p.day)) ? 'selected' : ''}>第 ${num(p.day)} 日</option>`).join('')}
          </select>
        </label>
      </div>` : ''}
      <div class="bio-list">
        ${entries.length ? entries.map(e => {
          const id = str(e.id);
          const sealed = e.kind === 'letter' && !num(e.opened);
          const selected = state.bioSelected === id;
          const pAge = typeof e.playerAge === 'number' && e.playerAge > 0 ? `${e.playerAge}岁 · ` : '';
          return `<div class="bio-item ${sealed ? 'sealed' : ''}">
            <button class="life-row ${sealed ? 'sealed' : ''}" data-act="${sealed ? 'bio-open-letter' : 'bio-select'}" data-id="${esc(id)}" aria-expanded="${selected}">
              <small>${pAge}第 ${num(e.day)} 日 · 刻 ${num(e.tick)} · ${chronicleTag(e)}${str(e.personName) ? ' · ' + esc(str(e.personName)) : ''}</small>
              <strong>${esc(str(e.title))}</strong>
            </button>
            ${selected && !sealed ? `<article class="letter">${esc(str(e.body))}
              <div style="margin-top:8px"><button class="btn small" data-act="bio-trace" data-id="${esc(id)}">追溯原始事实</button></div>
              ${state.bioFact && rec(state.bioFact.entry).id === id ? (tracedSealed
                ? '<div class="small muted" style="margin-top:6px">此信未拆封。</div>'
                : tracedFact && num(tracedFact.id) > 0
                  ? `<div class="bio-fact"><b>权威事实 #${num(tracedFact.id)}</b> · 第 ${num(tracedFact.tick)} 刻${str(tracedFact.locName) ? ' · ' + esc(str(tracedFact.locName)) : ''}${tracedFact.causeEventId ? ` · 溯源 #${num(tracedFact.causeEventId)}` : ''}<div>${esc(str(tracedFact.text))}</div></div>`
                  : '<div class="small muted" style="margin-top:6px">未找到对应公开或本人原始事实。</div>') : ''}
            </article>` : ''}
          </div>`;
        }).join('') : totalCount === 0
          ? `<div class="empty-guide">
              <strong>卷帙初开，尚无生平落墨</strong>
              <p>当你拍板奇遇抉择、拆阅故人尺素、参与稀缺争锋或历经破境与重逢时，重要人生节点会自动载入此处，并支持随时追溯原始规则事实。</p>
            </div>`
          : '<div class="empty-guide"><p>当前筛选条件下暂无记录，可放宽人物或日期条件再看。</p></div>'}
      </div>
      <div class="foot"><button class="btn" data-act="close-bio">关闭</button></div>
    </div>
  </div>`;
}
