import { state, rec, arr, str, esc } from '../state.ts';
import { locNameOf } from '../i18n.ts';

/** 中栏顶部固定的「眼前所见」场景头卡：地界白描、在场人物、可战野物、当地争锋与指引。 */
export function renderSceneCardHtml(): string {
  const host = state.status;
  const snap = rec(host.snapshot);
  const player = rec(snap.player);
  const here = rec(snap.here);
  const locId = str(here.loc, str(player.loc));
  const locName = str(here.name, locNameOf(locId));
  const desc = str(here.desc);
  const focus = str(snap.focus);

  const npcs = arr(snap.npcs).map(rec);
  const doors = arr(snap.doors).map(rec);
  const peers = arr(snap.players).map(rec);
  const foes = arr(snap.foes).map(rec);
  const scarceHere = state.scarceItems.filter(it => it.status === 'open' && it.isAtLocation === true);
  const gazette = rec(host.townGazette);
  const hasGazette = str(gazette.title).length > 0;
  const gazetteRumors = arr(gazette.rumors).map(x => str(x)).filter(Boolean);
  const gazetteHtml = hasGazette
    ? `<div class="scene-life-strip" style="flex-direction:column;align-items:flex-start;gap:3px;margin-top:6px">
        <div style="display:flex;justify-content:space-between;width:100%;align-items:center;gap:6px">
          <span><span class="chip fact">近日风貌 · ${esc(str(gazette.seedLabel))}</span> <strong>${esc(str(gazette.title))}</strong> <span class="small muted">${esc(str(gazette.modsSummary))}</span></span>
          ${str(gazette.source) !== 'ai' ? `<button class="btn tiny ghost" data-act="gazette-refresh" title="采集本周期小镇风物志（全服共享）" ${state.busy ? 'disabled' : ''}>采风</button>` : ''}
        </div>
        <div class="small muted">${esc(str(gazette.sketch))}</div>
        ${gazetteRumors.length ? `<div class="small muted">茶馆流言：${gazetteRumors.map(r => `「${esc(r)}」`).join(' ')}</div>` : ''}
      </div>`
    : '';

  const sectAffair = rec(host.sectAffair);
  const hasAffair = str(sectAffair.title).length > 0;
  const affairRumors = arr(sectAffair.rumors).map(x => str(x)).filter(Boolean);
  const sectAffairHtml = hasAffair
    ? `<div class="scene-life-strip" style="flex-direction:column;align-items:flex-start;gap:3px;margin-top:6px">
        <div style="display:flex;justify-content:space-between;width:100%;align-items:center;gap:6px">
          <span><span class="chip fact">宗门风波 · ${esc(str(sectAffair.affairLabel))}</span> <strong>${esc(str(sectAffair.title))}</strong> <span class="small muted">${esc(str(sectAffair.modsSummary))}</span></span>
          ${str(sectAffair.source) !== 'ai' ? `<button class="btn tiny ghost" data-act="sect-affair-refresh" title="向门中打听本周期风波详情" ${state.busy ? 'disabled' : ''}>问讯</button>` : ''}
        </div>
        <div class="small muted">${esc(str(sectAffair.notice))}</div>
        ${affairRumors.length ? `<div class="small muted">同门议论：${affairRumors.map(r => `「${esc(r)}」`).join(' ')}</div>` : ''}
      </div>`
    : '';

  const localSect = rec(host.localDynamicSect);
  const hasLocalSect = str(localSect.sectId).length > 0;
  const localSectRel = rec(localSect.relation);
  const localSectId = str(localSect.sectId);
  const canVisitSect = localSectRel.canVisitToday !== false;
  const localSectHtml = hasLocalSect
    ? `<div class="scene-life-strip" style="flex-direction:column;align-items:flex-start;gap:4px;margin-top:6px">
        <div style="display:flex;justify-content:space-between;width:100%;align-items:center;gap:6px">
          <span><span class="chip good">隐世宗门 · ${esc(str(localSect.styleLabel))}</span> <strong>${esc(str(localSect.name))}</strong> <span class="small muted">${esc(str(localSect.alignmentLabel))} · ${esc(str(localSectRel.band, '萍水初识'))}</span></span>
          ${str(localSect.source) !== 'ai' ? `<button class="btn tiny ghost" data-act="dyn-sect-forge" data-id="${esc(localSectId)}" title="打探此宗门的名号与来历" ${state.busy ? 'disabled' : ''}>打探</button>` : ''}
        </div>
        <div class="small muted">${esc(str(localSect.intro))}</div>
        <div class="small muted">宗风：${esc(str(localSect.creed))} · 门主：${esc(str(localSect.leaderTitle))}${esc(str(localSect.leaderName))} · 招牌秘传：${esc(str(localSect.signatureArt))}</div>
        <div class="bag-acts" style="margin-top:2px">
          <button class="btn tiny good" data-act="dyn-sect-visit" data-id="${esc(localSectId)}" data-kind="visit" ${state.busy || !canVisitSect ? 'disabled' : ''}>${canVisitSect ? '拜山论道' : '今日已访'}</button>
          <button class="btn tiny" data-act="dyn-sect-visit" data-id="${esc(localSectId)}" data-kind="exchange" ${state.busy || !canVisitSect ? 'disabled' : ''}>以礼相交</button>
          <button class="btn tiny ghost" data-act="dyn-sect-visit" data-id="${esc(localSectId)}" data-kind="challenge" ${state.busy || !canVisitSect ? 'disabled' : ''}>登门切磋</button>
        </div>
      </div>`
    : '';

  const npcChips = npcs.map(n => {
    const id = str(n.id);
    const name = str(n.name);
    const imp = rec(n.impression);
    const impLabel = str(imp.label);
    const realmName = str(n.realmName);
    const resting = str(n.restLabel);
    const active = state.talkTargetId === id;
    const ageView = rec(n.ageView);
    const ageTip = str(ageView.ageLabel)
      ? `${str(ageView.ageLabel)}（${str(ageView.lifeStageLabel)} · ${str(ageView.agingNote)}）`
      : '';
    const liveDoing = str(n.dailyActivity) || str(n.activity);
    const tipParts = [ageTip, realmName, str(n.desc), liveDoing, str(n.recent), resting].filter(Boolean);
    if (resting) {
      return `<span class="scene-chip muted" title="${esc(tipParts.join(' · '))}">${esc(name)}（${esc(resting)}）</span>`;
    }
    const subTag = impLabel || realmName;
    return `<button class="scene-chip npc ${active ? 'selected' : ''}" data-act="select-npc" data-id="${esc(id)}" title="${esc(tipParts.join(' · ') || '点击选中搭话')}">
      ${esc(name)}${subTag ? `<small>${esc(subTag)}</small>` : ''}
    </button>`;
  }).join('');

  const doorChips = doors.map(d => {
    const npcId = str(d.npcId);
    const line = str(d.line);
    const label = str(d.label, '敲门');
    return `<button class="scene-chip door" data-act="knock-door" data-id="${esc(npcId)}" title="${esc(line)}">
      ${esc(line)}<small>· ${esc(label)}</small>
    </button>`;
  }).join('');

  // 烟火动态：直观展示在场活人此刻正在忙活的事（优先置顶当前选中的交谈对象）
  const liveNpcs = [...npcs].sort((a, b) => (str(b.id) === state.talkTargetId ? 1 : 0) - (str(a.id) === state.talkTargetId ? 1 : 0));
  const liveLines: string[] = [];
  for (const n of liveNpcs) {
    if (liveLines.length >= 2) break;
    const doing = str(n.dailyActivity) || str(n.activity) || str(n.recent) || str(n.growthLine);
    if (!doing) continue;
    liveLines.push(`<span class="life-pulse"><strong>${esc(str(n.name))}</strong>：${esc(doing)}</span>`);
  }

  const peerChips = peers.slice(0, 5).map(p =>
    `<span class="scene-chip peer">${esc(str(p.name))}<small>${esc(str(p.realmName, '修士'))}</small></span>`
  ).join('');

  const foeChips = foes.slice(0, 4).map(f => {
    const name = str(f.name);
    const threat = str(f.threat);
    return `<button class="scene-chip foe" data-act="fight-foe" data-name="${esc(name)}" title="点击向${esc(name)}出手">
      ${esc(name)}${threat ? `<small>${esc(threat)}</small>` : ''}
    </button>`;
  }).join('');

  const scarceChips = scarceHere.map(it =>
    `<button class="scene-chip scarce" data-act="scarce-bid" data-id="${esc(str(it.resourceId))}">机缘 · ${esc(str(it.title))}</button>`
  ).join('');

  const hasPresence = !!(npcChips || doorChips || peerChips || foeChips || scarceChips);

  return `<section class="panel scene-card">
    <div class="scene-head">
      <div class="scene-title">
        <strong>${esc(locName)}</strong>
        ${str(here.tag) ? `<span class="chip">${esc(str(here.tag))}</span>` : ''}
      </div>
      ${focus ? `<span class="scene-focus" title="${esc(focus)}">指引 · ${esc(focus)}</span>` : ''}
    </div>
    ${desc ? `<p class="scene-desc">${esc(desc)}</p>` : ''}
    ${gazetteHtml}
    ${sectAffairHtml}
    ${localSectHtml}
    ${hasPresence ? `<div class="scene-presence">
      ${npcChips ? `<div class="presence-group"><span class="muted small">在场：</span>${npcChips}</div>` : ''}
      ${doorChips ? `<div class="presence-group"><span class="muted small">歇息：</span>${doorChips}</div>` : ''}
      ${peerChips ? `<div class="presence-group"><span class="muted small">同道：</span>${peerChips}</div>` : ''}
      ${foeChips ? `<div class="presence-group"><span class="muted small">异动：</span>${foeChips}</div>` : ''}
      ${scarceChips ? `<div class="presence-group"><span class="muted small">争锋：</span>${scarceChips}</div>` : ''}
    </div>` : ''}
    ${liveLines.length ? `<div class="scene-life-strip">${liveLines.join('')}</div>` : ''}
  </section>`;
}
