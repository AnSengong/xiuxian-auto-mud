import { state, rec, arr, str, num, bool, esc, hasBlockingDecision } from '../state.ts';
import { locNameOf } from '../i18n.ts';
import { renderActivePartyBattleHtml } from './party.ts';
import { renderSecretRealmHtml } from './secret-realm.ts';
import { renderNpcActionCardHtml } from './npc-actions.ts';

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
  const blockingDecision = hasBlockingDecision();
  const folded = state.gazetteCollapsed || blockingDecision;
  const gazetteHtml = hasGazette
    ? `<div class="scene-life-strip scene-gazette-strip ${folded ? 'is-folded' : ''}">
        <div class="scene-strip-head">
          <span><span class="chip fact">近日风貌 · ${esc(str(gazette.seedLabel))}</span> <strong>${esc(str(gazette.title))}</strong> <span class="small muted">${esc(str(gazette.modsSummary))}</span></span>
          <span class="bag-acts">
            ${str(gazette.source) !== 'ai' && !blockingDecision ? `<button class="btn tiny ghost" data-act="gazette-refresh" title="采集本周期小镇风物志（全服共享）" ${state.busy ? 'disabled' : ''}>采风</button>` : ''}
            ${!blockingDecision ? `<button class="btn tiny ghost" data-act="toggle-gazette" aria-expanded="${!folded}" title="${folded ? '展开风貌与流言详情' : '折叠为单行，给游历纪实留更多空间'}">${folded ? '展开' : '收起'}</button>` : ''}
          </span>
        </div>
        ${!folded ? `<div class="small muted">${esc(str(gazette.sketch))}</div>
        ${gazetteRumors.length ? `<div class="small muted">茶馆流言：${gazetteRumors.map(r => `「${esc(r)}」`).join(' ')}</div>` : ''}` : ''}
      </div>`
    : '';

  const sectAffair = rec(host.sectAffair);
  const hasAffair = str(sectAffair.title).length > 0;
  const affairRumors = arr(sectAffair.rumors).map(x => str(x)).filter(Boolean);
  const sectAffairHtml = hasAffair
    ? `<div class="scene-life-strip scene-gazette-strip ${folded ? 'is-folded' : ''}">
        <div class="scene-strip-head">
          <span><span class="chip fact">宗门风波 · ${esc(str(sectAffair.affairLabel))}</span> <strong>${esc(str(sectAffair.title))}</strong> <span class="small muted">${esc(str(sectAffair.modsSummary))}</span></span>
          <span class="bag-acts">
            ${str(sectAffair.source) !== 'ai' && !blockingDecision ? `<button class="btn tiny ghost" data-act="sect-affair-refresh" title="向门中打听本周期风波详情" ${state.busy ? 'disabled' : ''}>问讯</button>` : ''}
            ${!blockingDecision ? `<button class="btn tiny ghost" data-act="toggle-gazette" aria-expanded="${!folded}" title="${folded ? '展开风波详情' : '折叠为单行'}">${folded ? '展开' : '收起'}</button>` : ''}
          </span>
        </div>
        ${!folded ? `<div class="small muted">${esc(str(sectAffair.notice))}</div>
        ${affairRumors.length ? `<div class="small muted">同门议论：${affairRumors.map(r => `「${esc(r)}」`).join(' ')}</div>` : ''}` : ''}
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
          ${canVisitSect
            ? `<button class="btn tiny good" data-act="dyn-sect-visit" data-id="${esc(localSectId)}" data-kind="visit" ${state.busy ? 'disabled' : ''}>拜山论道</button>
               <button class="btn tiny" data-act="dyn-sect-visit" data-id="${esc(localSectId)}" data-kind="exchange" ${state.busy ? 'disabled' : ''}>以礼相交</button>
               <button class="btn tiny ghost" data-act="dyn-sect-visit" data-id="${esc(localSectId)}" data-kind="challenge" ${state.busy ? 'disabled' : ''}>登门切磋</button>`
            : `<button class="btn tiny good is-unavail" data-act="unavail-hint" data-reason="今日已拜访过该隐世宗门，明日再来。" aria-disabled="true" title="今日已访">今日已访</button>
               <button class="btn tiny is-unavail" data-act="unavail-hint" data-reason="今日已拜访过该隐世宗门，明日再来。" aria-disabled="true" title="今日已访">以礼相交</button>
               <button class="btn tiny ghost is-unavail" data-act="unavail-hint" data-reason="今日已拜访过该隐世宗门，明日再来。" aria-disabled="true" title="今日已访">登门切磋</button>`}
        </div>
      </div>`
    : '';

  const localClan = rec(host.localHiddenClan);
  const hasLocalClan = str(localClan.clanId).length > 0;
  const clanProbe = rec(host.hiddenClanProbe);
  const hasClanProbe = !hasLocalClan && str(clanProbe.hint).length > 0;
  const localClanHtml = hasLocalClan
    ? (() => {
        const clanId = str(localClan.clanId);
        const rel = rec(localClan.relation);
        const canAct = rel.canInteractToday !== false;
        const canRefer = bool(rel.canReferToday);
        const referBtns = canRefer && peers.length
          ? `<div class="bag-acts" style="margin-top:2px;flex-wrap:wrap">
              <span class="small muted">签发引荐拜帖：</span>
              ${peers.slice(0, 4).map(peer => `<button class="btn tiny ghost" data-act="clan-refer" data-clan="${esc(clanId)}" data-target="${esc(str(peer.id))}" ${state.busy ? 'disabled' : ''}>引荐 ${esc(str(peer.name))}</button>`).join('')}
            </div>`
          : '';
        return `<div class="scene-life-strip" style="flex-direction:column;align-items:flex-start;gap:4px;margin-top:6px">
          <div style="display:flex;justify-content:space-between;width:100%;align-items:center;gap:6px">
            <span><span class="chip world">隐世家族 · ${esc(str(localClan.lineageLabel))}</span> <strong>${esc(str(localClan.name))}</strong> <span class="small muted">${esc(str(localClan.stanceLabel))} · ${esc(str(rel.rankLabel, '初闻门庭'))}（声望 ${num(rel.standing)}）</span></span>
            ${str(localClan.source) !== 'ai' ? `<button class="btn tiny ghost" data-act="clan-forge" data-id="${esc(clanId)}" title="深化此隐世家族底蕴记述" ${state.busy ? 'disabled' : ''}>探源</button>` : ''}
          </div>
          <div class="small muted">${esc(str(localClan.secretIntro))}</div>
          <div class="small muted">家规：${esc(str(localClan.creed))} · 家主：${esc(str(localClan.patriarchName))} · 长老：${esc(str(localClan.elderName))} · 秘传：${esc(str(localClan.heirloomArt))}</div>
          <div class="bag-acts" style="margin-top:2px;flex-wrap:wrap">
            ${canAct
              ? `<button class="btn tiny good" data-act="clan-interact" data-id="${esc(clanId)}" data-kind="pay_respect" title="每日每族限访 1 次，论道可获修为与世家声望" ${state.busy ? 'disabled' : ''}>拜会论道</button>
                 <button class="btn tiny" data-act="clan-interact" data-id="${esc(clanId)}" data-kind="secret_errand" title="需携「${esc(str(localClan.errandItem))}」1份，交付可大幅提升声望并获灵石" ${state.busy ? 'disabled' : ''}>交付密托（${esc(str(localClan.errandItem))}）</button>
                 <button class="btn tiny ghost" data-act="clan-interact" data-id="${esc(clanId)}" data-kind="consult_lore" title="向世家请教古籍秘闻（每日每族限 1 次，与拜会共用次数）" ${state.busy ? 'disabled' : ''}>请教古录</button>`
              : `<button class="btn tiny good is-unavail" data-act="unavail-hint" data-reason="今日已拜会过该隐世世家，明日再来。" aria-disabled="true" title="今日已拜会过该世家，明日再来">今日已访</button>
                 <button class="btn tiny is-unavail" data-act="unavail-hint" data-reason="今日已拜会过该隐世世家，明日再来。" aria-disabled="true" title="今日已拜会过该世家，明日再来">交付密托（${esc(str(localClan.errandItem))}）</button>
                 <button class="btn tiny ghost is-unavail" data-act="unavail-hint" data-reason="今日已拜会过该隐世世家，明日再来。" aria-disabled="true" title="今日已拜会过该世家，明日再来">请教古录</button>`}
          </div>
          ${referBtns}
        </div>`;
      })()
    : hasClanProbe
      ? `<div class="scene-life-strip" style="justify-content:space-between;align-items:center;gap:8px;margin-top:6px">
          <span class="small"><span class="chip host">隐阵波动</span> ${esc(str(clanProbe.hint))}</span>
          ${bool(clanProbe.canProbe)
            ? `<button class="btn tiny primary" data-act="clan-probe" ${state.busy ? 'disabled' : ''}>神识察微</button>`
            : `<button class="btn tiny primary is-unavail" data-act="unavail-hint" data-reason="${esc(str(clanProbe.reason) || str(clanProbe.hint) || '当前神识或时机未足，暂不可察微。')}" aria-disabled="true" title="${esc(str(clanProbe.reason) || '暂不可察微')}">神识察微</button>`}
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
    const living = rec(n.livingState);
    const livingTip = [
      str(living.moodLabel) && str(living.moodLabel) !== '心境平和' ? str(living.moodLabel) : '',
      str(living.activeGoalLabel) ? `心思：${str(living.activeGoalLabel)}` : '',
      str(living.injuryLabel)
    ].filter(Boolean).join(' · ');
    const tipParts = [ageTip, realmName, livingTip, str(n.desc), liveDoing, str(n.recent), resting].filter(Boolean);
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

  const dynPlace = rec(here.dynamicPlace);
  const hasDynPlace = str(dynPlace.branchId).length > 0;
  const dynArtFolded = state.dynArtCollapsed || blockingDecision;
  const dynPlaceHtml = hasDynPlace
    ? (() => {
        const bId = str(dynPlace.branchId);
        const artSrc = `${str(dynPlace.artUrl)}?theme=${state.theme}&v=${state.dynArtVersion}`;
        const isAiArt = str(dynPlace.artSource) === 'ai_image';
        const canGenArt = bool(dynPlace.canGenerateAiArt);
        return `<div class="dyn-ink-banner ${dynArtFolded ? 'is-folded' : ''}">
          <div class="dyn-ink-bar">
            <span>
              <span class="chip good">${isAiArt ? 'AI 水墨画卷' : '水墨意境卷'}</span>
              <strong>${esc(str(dynPlace.branchTitle, locName))}</strong>
              <span class="small muted">首辟：${esc(str(dynPlace.discovererName, '无名道友'))}${str(dynPlace.originTitle) ? ` · 缘由：${esc(str(dynPlace.originTitle))}` : ''}</span>
            </span>
            <span class="bag-acts">
              ${canGenArt && !blockingDecision ? `<button class="btn tiny ghost" data-act="dyn-art-generate" data-id="${esc(bId)}" title="调用生图模型为此新辟地界绘制 AI 水墨底图" ${state.busy ? 'disabled' : ''}>挥毫绘景</button>` : ''}
              ${!blockingDecision ? `<button class="btn tiny ghost" data-act="toggle-dyn-art" aria-expanded="${!dynArtFolded}" title="${dynArtFolded ? '展开水墨意境卷轴' : '收起水墨画卷'}">${dynArtFolded ? '展卷' : '收卷'}</button>` : ''}
            </span>
          </div>
          ${!dynArtFolded ? `<div class="dyn-ink-frame">
            <img class="dyn-ink-img" src="${esc(artSrc)}" alt="${esc(str(dynPlace.branchTitle, locName))}水墨意境图" loading="lazy" />
          </div>` : ''}
        </div>`;
      })()
    : '';

  const dynFeat = rec(here.dynamicFeature);
  const hasDynFeat = str(dynFeat.name).length > 0;
  const dynFeatClaimed = bool(dynFeat.claimed);
  const dynFeatHtml = hasDynFeat
    ? `<div class="scene-life-strip" style="flex-direction:column;align-items:flex-start;gap:4px;margin-top:6px">
        <div style="display:flex;justify-content:space-between;width:100%;align-items:center;gap:6px;flex-wrap:wrap">
          <span>
            <span class="chip good">新辟秘地 · ${esc(str(dynFeat.kindLabel, '奇物'))}</span>
            <strong>${esc(str(dynFeat.name))}</strong>
            <span class="small muted">首辟：${esc(str(dynFeat.discovererName, '无名道友'))}${str(dynFeat.worldFirstBy) ? ` · 首启：${esc(str(dynFeat.worldFirstBy))}` : ''}</span>
          </span>
          <button class="btn tiny ${dynFeatClaimed ? 'ghost' : 'primary'}" data-act="dyn-feature-interact" ${state.busy ? 'disabled' : ''}>
            ${dynFeatClaimed ? '已探明' : esc(str(dynFeat.actionLabel, '上前查探'))}
          </button>
        </div>
        <div class="small muted">${esc(str(dynFeat.desc))}</div>
        ${str(dynFeat.lore) ? `<div class="small muted">旧闻：${esc(str(dynFeat.lore))}</div>` : ''}
      </div>`
    : '';

  const livingWorld = rec(state.status.livingNpcWorld);
  const localGatherings = arr(livingWorld.localGatherings).map(rec);
  const localGatheringHtml = localGatherings.length
    ? localGatherings.slice(0, 1).map(g => {
      const gid = str(g.id);
      const attended = bool(g.attended);
      const canAttend = bool(g.canAttend);
      return `<div class="scene-life-strip" style="flex-direction:column;align-items:flex-start;gap:4px;margin-top:6px">
        <div style="display:flex;justify-content:space-between;width:100%;align-items:center;gap:6px;flex-wrap:wrap">
          <span><span class="chip good">节令雅集</span> <strong>${esc(str(g.title))}</strong> <span class="small muted">主事：${esc(str(g.hostName))} · 到场 ${num(g.attendeeCount)} 人</span></span>
          <span class="bag-acts">
            ${canAttend
              ? `<button class="btn tiny primary" data-act="npc-gathering-attend" data-id="${esc(gid)}" ${state.busy ? 'disabled' : ''}>赴会参与</button>`
              : `<button class="btn tiny ghost is-unavail" data-act="unavail-hint" data-reason="${attended ? '你已赴过此场雅集盛会。' : '暂不可参与此场聚会。'}" aria-disabled="true">${attended ? '已赴此会' : '暂不可赴'}</button>`}
          </span>
        </div>
        <div class="small muted">${esc(str(g.summary))}</div>
      </div>`;
    }).join('')
    : '';

  const localConflicts = arr(livingWorld.localConflicts).map(rec);
  const localTroupes = arr(livingWorld.localTroupes).map(rec);
  const localTroupeHtml = localTroupes.length
    ? localTroupes.slice(0, 1).map(t => {
      const tid = str(t.id);
      const canAssist = bool(t.canAssist);
      const assisted = bool(t.assisted);
      const members = arr(t.memberNames).map(x => str(x)).join('、');
      return `<div class="scene-life-strip" style="flex-direction:column;align-items:flex-start;gap:4px;margin-top:6px">
        <div style="display:flex;justify-content:space-between;width:100%;align-items:center;gap:6px;flex-wrap:wrap">
          <span><span class="chip good">结伴出行</span> <strong>${esc(str(t.title))}</strong> <span class="small muted">同行：${esc(members)} · 往${esc(str(t.nextLocName))}</span></span>
          <span class="bag-acts">
            ${canAssist
              ? `<button class="btn tiny good" data-act="npc-troupe-assist" data-id="${esc(tid)}" ${state.busy ? 'disabled' : ''}>沿途护持</button>`
              : `<button class="btn tiny ghost is-unavail" data-act="unavail-hint" data-reason="${assisted ? '你已护持过本次结伴队伍。' : '暂不可护持。'}" aria-disabled="true">${assisted ? '已护持' : '暂不可护'}</button>`}
          </span>
        </div>
      </div>`;
    }).join('')
    : '';

  const localFactionOps = arr(livingWorld.localFactionOps).map(rec);
  const localFactionOpHtml = localFactionOps.length
    ? localFactionOps.slice(0, 1).map(op => {
      const oid = str(op.id);
      return `<div class="scene-life-strip" style="flex-direction:column;align-items:flex-start;gap:4px;margin-top:6px">
        <div style="display:flex;justify-content:space-between;width:100%;align-items:center;gap:6px;flex-wrap:wrap">
          <span><span class="chip world">帮派交涉</span> <strong>${esc(str(op.title))}</strong> <span class="small muted">${esc(str(op.factionName))} × ${esc(str(op.targetFactionName))}</span></span>
          <span class="bag-acts">
            <button class="btn tiny primary" data-act="npc-faction-intervene" data-id="${esc(oid)}" data-choice="support" ${state.busy ? 'disabled' : ''}>助阵${esc(str(op.factionName))}</button>
            <button class="btn tiny good" data-act="npc-faction-intervene" data-id="${esc(oid)}" data-choice="broker" ${state.busy ? 'disabled' : ''}>居中说合</button>
            <button class="btn tiny ghost" data-act="npc-faction-intervene" data-id="${esc(oid)}" data-choice="oppose" ${state.busy ? 'disabled' : ''}>暗中反制</button>
          </span>
        </div>
        <div class="small muted">${esc(str(op.summary))}</div>
      </div>`;
    }).join('')
    : '';
  const localConflictHtml = localConflicts.length
    ? localConflicts.slice(0, 2).map(c => {
      const cid = str(c.id);
      const nameA = str(c.nameA);
      const nameB = str(c.nameB);
      return `<div class="scene-life-strip" style="flex-direction:column;align-items:flex-start;gap:4px;margin-top:6px">
        <div style="display:flex;justify-content:space-between;width:100%;align-items:center;gap:6px;flex-wrap:wrap">
          <span><span class="chip warn">江湖纠纷</span> <strong>${esc(nameA)} × ${esc(nameB)}</strong></span>
          <span class="bag-acts">
            <button class="btn tiny good" data-act="npc-mediate" data-id="${esc(cid)}" data-stance="mediate" ${state.busy ? 'disabled' : ''}>居中调停</button>
            <button class="btn tiny ghost" data-act="npc-mediate" data-id="${esc(cid)}" data-stance="side_a" ${state.busy ? 'disabled' : ''}>力挺${esc(nameA)}</button>
            <button class="btn tiny ghost" data-act="npc-mediate" data-id="${esc(cid)}" data-stance="side_b" ${state.busy ? 'disabled' : ''}>力挺${esc(nameB)}</button>
          </span>
        </div>
        <div class="small muted">${esc(str(c.summary))}</div>
      </div>`;
    }).join('')
    : '';

  const hasPresence = !!(npcChips || doorChips || peerChips || foeChips || scarceChips);

  return `<section class="scene-card ${blockingDecision ? 'is-compact-decision' : ''}">
    <div class="scene-inner">
      <div class="scene-head">
        <div class="scene-title">
          <strong>${esc(locName)}</strong>
          ${str(here.tag) ? `<span class="chip">${esc(str(here.tag))}</span>` : ''}
        </div>
        ${focus ? `<span class="scene-focus" title="${esc(focus)}">指引 · ${esc(focus)}</span>` : ''}
      </div>
      ${desc ? `<p class="scene-desc">${esc(desc)}</p>` : ''}
      ${dynPlaceHtml}
      ${gazetteHtml}
      ${sectAffairHtml}
      ${!blockingDecision ? localSectHtml : ''}
      ${!blockingDecision ? localClanHtml : ''}
      ${!blockingDecision ? dynFeatHtml : ''}
      ${!blockingDecision ? localGatheringHtml : ''}
      ${!blockingDecision ? localTroupeHtml : ''}
      ${!blockingDecision ? localFactionOpHtml : ''}
      ${!blockingDecision ? localConflictHtml : ''}
      ${renderSecretRealmHtml()}
      ${renderActivePartyBattleHtml()}
      ${hasPresence ? `<div class="scene-presence">
        ${npcChips ? `<div class="presence-group ${npcs.length > 5 ? 'is-crowded' : ''}"><span class="muted small">在场人物：</span>${npcChips}</div>` : ''}
        ${doorChips ? `<div class="presence-group"><span class="muted small">歇息：</span>${doorChips}</div>` : ''}
        ${peerChips ? `<div class="presence-group"><span class="muted small">同道：</span>${peerChips}</div>` : ''}
        ${foeChips ? `<div class="presence-group"><span class="muted small">异动：</span>${foeChips}</div>` : ''}
        ${scarceChips ? `<div class="presence-group"><span class="muted small">争锋：</span>${scarceChips}</div>` : ''}
      </div>` : ''}
      ${!blockingDecision ? renderNpcActionCardHtml() : ''}
      ${!blockingDecision && liveLines.length ? `<div class="scene-life-strip">${liveLines.join('')}</div>` : ''}
    </div>
  </section>`;
}
