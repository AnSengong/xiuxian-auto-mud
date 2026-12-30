import { state, rec, arr, str, num, bool, esc } from '../state.ts';

export function renderBondsModalHtml(): string {
  if (!state.bondsOpen) return '';
  const snap = rec(state.status.snapshot);
  const mapById = new Map<string, Record<string, unknown>>();
  for (const m of arr(snap.map).map(rec)) {
    const id = str(m.id);
    if (id) mapById.set(id, m);
  }
  const all = state.bondsData;
  const filter = state.bondsFilter;
  const isAlly = (b: Record<string, unknown>) => ['friendly', 'close', 'sworn'].includes(str(b.bondTier)) || num(b.score) >= 4;
  const isRival = (b: Record<string, unknown>) => ['wary', 'rival', 'nemesis'].includes(str(b.bondTier)) || num(b.score) < 0;
  const isHere = (b: Record<string, unknown>) => bool(b.isHere);

  const counts = {
    all: all.length,
    ally: all.filter(isAlly).length,
    rival: all.filter(isRival).length,
    here: all.filter(isHere).length
  };
  const list = all.filter(b => {
    if (filter === 'ally') return isAlly(b);
    if (filter === 'rival') return isRival(b);
    if (filter === 'here') return isHere(b);
    return true;
  });

  const tabs: Array<[string, string, number]> = [
    ['all', '全部', counts.all],
    ['ally', '挚友同行', counts.ally],
    ['rival', '宿敌芥蒂', counts.rival],
    ['here', '此刻在场', counts.here]
  ];

  return `<div class="modal-mask" data-mask="bonds">
    <div class="modal bio-modal" role="dialog" aria-modal="true" aria-label="故人与宿敌">
      <div class="modal-head"><h2>故人与宿敌 · 人际图谱</h2><button class="modal-x" data-act="close-bonds" aria-label="关闭">×</button></div>
      <div class="chips" style="margin-bottom:8px">
        ${tabs.map(([k, lbl, c]) => `<button class="btn small ${filter === k ? 'primary' : ''}" data-act="bonds-filter" data-filter="${k}">${lbl}（${c}）</button>`).join('')}
      </div>
      <div class="bio-list">
        ${list.length ? list.map(b => {
          const hist = arr(b.history).map(rec);
          const tier = str(b.bondTier);
          const score = num(b.score);
          const trust = num(b.trust);
          const chipCls = tier === 'sworn' || tier === 'close' ? 'good' : tier === 'rival' || tier === 'nemesis' ? 'bad' : 'host';
          const dead = b.lifeStatus === 'dead';
          const departed = bool(b.departed);
          const here = bool(b.isHere);
          const locId = str(b.loc);
          const mapMatch = locId ? mapById.get(locId) : undefined;
          const canTravel = !here && !dead && !departed && !!mapMatch && (bool(mapMatch.near) || num(mapMatch.route) > 0);
          const lifeText = dead ? '已故' : departed ? '已离场' : here ? '此刻在场' : `身处${str(b.locName)}`;
          const gaugePct = Math.max(2, Math.min(98, Math.round(((score + 40) / 80) * 100)));
          const npcAge = rec(b.npcAge);
          const ageLine = str(npcAge.ageLabel)
            ? `${str(npcAge.ageLabel)} · ${npcAge.isCultivator === true ? '修士' : '凡人'}（${str(npcAge.lifeStageLabel)} · ${str(npcAge.agingNote)}）`
            : '';
          const dossier = rec(b.dossier);
          const hasDossier = str(dossier.appearance).length > 0 || str(dossier.backstory).length > 0;
          const living = rec(b.livingState);
          const livingParts = [
            str(living.moodLabel) && str(living.moodLabel) !== '心境平和' ? `心绪：${str(living.moodLabel)}` : '',
            str(living.activeGoalLabel) ? `心思：${str(living.activeGoalLabel)}` : '',
            str(living.injuryLabel) ? `体况：${str(living.injuryLabel)}` : '',
            str(living.stonesTierLabel) ? `资财：${str(living.stonesTierLabel)}` : ''
          ].filter(Boolean);
          return `<div class="bio-item" style="padding:8px 10px">
            <div class="kv">
              <span><strong>${esc(str(b.npcName))}</strong> <span class="chip ${chipCls}">${esc(str(b.bondLabel))}</span></span>
              <span class="bag-acts">
                <span class="small muted">${esc(lifeText)}</span>
                ${canTravel ? `<button class="btn tiny good" data-act="travel-to" data-loc="${esc(locId)}" title="沿已走通路线一键赶往${esc(str(b.locName))}寻访对方" ${state.busy ? 'disabled' : ''}>赶路寻访</button>` : ''}
              </span>
            </div>
            <div class="bond-gauge-row">
              <span class="small muted">宿敌</span>
              <div class="bond-gauge" title="交情 ${score} · 信任 ${trust}（同行小队门槛：交情 ≥ 4 且信任 ≥ 2）">
                <i class="bond-zero"></i>
                <i class="bond-dot ${score >= 4 ? 'good' : score < 0 ? 'bad' : ''}" style="left:${gaugePct}%"></i>
              </div>
              <span class="small muted">挚交</span>
              <span class="small muted" style="margin-left:6px">交情 ${score} · 信任 ${trust}</span>
            </div>
            ${ageLine ? `<div class="small muted" style="margin-top:2px">年岁：${esc(ageLine)}</div>` : ''}
            ${livingParts.length ? `<div class="small muted" style="margin-top:2px">近态：${esc(livingParts.join(' · '))}</div>` : ''}
            ${hasDossier ? `<div class="small muted" style="margin-top:3px">印象：${esc(str(dossier.appearance))}（${esc(str(dossier.speechStyle))}）</div><div class="small muted" style="margin-top:2px">前尘：${esc(str(dossier.backstory))} 所求：${esc(str(dossier.obsession))}</div>` : ''}
            ${hist.length ? hist.map(h => `<div class="small muted" style="margin-top:3px">第 ${num(h.day)} 日 · ${esc(str(h.kindLabel))}（${num(h.delta) >= 0 ? '+' : ''}${num(h.delta)}）· ${esc(str(h.reason))}</div>`).join('') : '<div class="small muted" style="margin-top:3px">暂无明细台账。</div>'}
          </div>`;
        }).join('') : (() => {
          if (all.length === 0) {
            return `<div class="empty-guide">
              <strong>初入江湖，尚未结识故人</strong>
              <p>在场景中点选在场人物搭话、完成委托、切磋或共历奇遇后，交情与信任将记入此图谱；交情 ≥ 4 且信任 ≥ 2 时，可邀其结伴同行。</p>
            </div>`;
          }
          const hint = filter === 'ally'
            ? '暂无挚友记录，可多与熟识人物交谈、赠礼或共历奇遇以增进交情。'
            : filter === 'rival'
              ? '暂无宿敌芥蒂，江湖路远且行且珍重。'
              : filter === 'here'
                ? '当前所处地界暂无已识故人在场，可切回「全部」查看众人去向并一键赶路寻访。'
                : '当前筛选下暂无人物记录。';
          return `<div class="empty-guide"><p>${hint}</p></div>`;
        })()}
      </div>
      <div class="foot"><button class="btn" data-act="close-bonds">关闭</button></div>
    </div>
  </div>`;
}
