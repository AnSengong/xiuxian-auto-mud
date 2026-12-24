import { state, rec, arr, str, num, bool, esc } from '../state.ts';

export function renderBondsModalHtml(): string {
  if (!state.bondsOpen) return '';
  return `<div class="modal-mask" data-mask="bonds">
    <div class="modal bio-modal">
      <h2>故人与宿敌</h2>
      <div class="bio-list">
        ${state.bondsData.length ? state.bondsData.map(b => {
          const hist = arr(b.history).map(rec);
          const tier = str(b.bondTier);
          const chipCls = tier === 'sworn' || tier === 'close' ? 'good' : tier === 'rival' || tier === 'nemesis' ? 'bad' : 'host';
          const lifeText = b.lifeStatus === 'dead' ? '已故' : bool(b.departed) ? '已离场' : bool(b.isHere) ? '此刻在场' : `身处${str(b.locName)}`;
          const npcAge = rec(b.npcAge);
          const ageLine = str(npcAge.ageLabel)
            ? `${str(npcAge.ageLabel)} · ${npcAge.isCultivator === true ? '修士' : '凡人'}（${str(npcAge.lifeStageLabel)} · ${str(npcAge.agingNote)}）`
            : '';
          const dossier = rec(b.dossier);
          const hasDossier = str(dossier.appearance).length > 0 || str(dossier.backstory).length > 0;
          return `<div class="bio-item" style="padding:8px 10px">
            <div class="kv"><span><strong>${esc(str(b.npcName))}</strong> <span class="chip ${chipCls}">${esc(str(b.bondLabel))}</span></span><span class="small muted">${esc(lifeText)} · 交情 ${num(b.score)}</span></div>
            ${ageLine ? `<div class="small muted" style="margin-top:2px">年岁：${esc(ageLine)}</div>` : ''}
            ${hasDossier ? `<div class="small muted" style="margin-top:3px">印象：${esc(str(dossier.appearance))}（${esc(str(dossier.speechStyle))}）</div><div class="small muted" style="margin-top:2px">前尘：${esc(str(dossier.backstory))} 所求：${esc(str(dossier.obsession))}</div>` : ''}
            ${hist.length ? hist.map(h => `<div class="small muted" style="margin-top:3px">第 ${num(h.day)} 日 · ${esc(str(h.kindLabel))}（${num(h.delta) >= 0 ? '+' : ''}${num(h.delta)}）· ${esc(str(h.reason))} · 事实 #${num(h.factEventId)}</div>`).join('') : '<div class="small muted" style="margin-top:3px">暂无明细台账。</div>'}
          </div>`;
        }).join('') : '<p class="small muted" style="padding:10px">尚未与人结下深交或恩怨。</p>'}
      </div>
      <div class="foot"><button class="btn" data-act="close-bonds">关闭</button></div>
    </div>
  </div>`;
}
