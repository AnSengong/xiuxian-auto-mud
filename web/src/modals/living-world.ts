import { state, rec, arr, str, num, bool, esc } from '../state.ts';

const RUMOR_KIND_LABEL: Record<string, string> = {
  gathering: '雅集',
  conflict: '纠纷',
  bounty: '悬赏',
  succession: '衣钵',
  lineage: '师承',
  breakthrough: '破境',
  troupe: '结伴',
  faction: '帮派'
};

const DISCIPLINE_LABEL: Record<string, string> = {
  alchemy: '丹道百草',
  forge: '炼体锻器',
  talisman: '符阵悟心',
  cultivation: '吐纳心法',
  martial: '剑意武技'
};

/** 「众生世相 · 活世界生态总览」弹窗：纵览全服雅集、纠纷、悬赏、师承衣钵、风闻与 16 大活世界插件状态。 */
export function renderLivingWorldModalHtml(): string {
  if (!state.livingWorldOpen) return '';
  const data = Object.keys(state.livingWorldData).length
    ? state.livingWorldData
    : rec(state.status.livingNpcWorld);

  const snap = rec(state.status.snapshot);
  const mapById = new Map<string, Record<string, unknown>>();
  for (const m of arr(snap.map).map(rec)) {
    const id = str(m.id);
    if (id) mapById.set(id, m);
  }
  const canTravelTo = (locId: string, isHere: boolean): boolean => {
    if (isHere || !locId) return false;
    const m = mapById.get(locId);
    return !!m && (bool(m.near) || num(m.route) > 0);
  };

  const gatherings = arr(data.worldGatherings).map(rec);
  const troupes = arr(data.activeTroupes).map(rec);
  const factionOps = arr(data.worldFactionOps).map(rec);
  const conflicts = arr(data.worldConflicts).map(rec);
  const bounties = arr(data.openBounties).map(rec);
  const lineages = arr(data.recentLineages).map(rec);
  const successions = arr(data.recentSuccessions).map(rec);
  const rumors = arr(data.recentRumors).map(rec);
  const plugSummary = rec(data.pluginSummary);
  const plugItems = arr(plugSummary.items).map(rec);
  const plugTotal = num(plugSummary.total, plugItems.length);
  const plugEnabled = num(plugSummary.enabled, plugItems.filter(p => bool(p.enabled)).length);

  const tab = state.livingWorldTab;
  const show = (k: string) => tab === 'all' || tab === k;

  const tabs: Array<[string, string, number]> = [
    ['all', '总览', gatherings.length + troupes.length + factionOps.length + conflicts.length + bounties.length],
    ['gatherings', '雅集', gatherings.length],
    ['troupes', '结伴出行', troupes.length],
    ['factions', '帮派互动', factionOps.length],
    ['conflicts', '纠纷', conflicts.length],
    ['bounties', '悬赏', bounties.length],
    ['legacy', '师承衣钵', lineages.length + successions.length],
    ['rumors', '风闻与插件', rumors.length]
  ];

  const gatheringRows = gatherings.map(g => {
    const gid = str(g.id);
    const loc = str(g.loc);
    const isHere = bool(g.isHere);
    const canAttend = bool(g.canAttend);
    const attended = bool(g.attended);
    return `<div class="bio-item" style="padding:8px 10px">
      <div class="kv">
        <span><span class="chip good">节令雅集</span> <strong>${esc(str(g.title))}</strong> <span class="small muted">${esc(str(g.locName))} · 到场 ${num(g.attendeeCount)} 人</span></span>
        <span class="bag-acts">
          ${canAttend
            ? `<button class="btn tiny primary" data-act="npc-gathering-attend" data-id="${esc(gid)}" ${state.busy ? 'disabled' : ''}>赴会参与</button>`
            : attended
              ? `<span class="small muted">已赴此会</span>`
              : canTravelTo(loc, isHere)
                ? `<button class="btn tiny good" data-act="travel-to" data-loc="${esc(loc)}" ${state.busy ? 'disabled' : ''}>赶路赴会</button>`
                : `<span class="small muted">至${esc(str(g.locName))}赴会</span>`}
        </span>
      </div>
      <div class="small muted" style="margin-top:3px">主事：${esc(str(g.hostName))} · 第 ${num(g.endDay)} 日散场 · ${esc(str(g.summary))}</div>
    </div>`;
  }).join('');

  const troupeRows = troupes.map(t => {
    const tid = str(t.id);
    const loc = str(t.currentLoc);
    const isHere = bool(t.isHere);
    const canAssist = bool(t.canAssist);
    const assisted = bool(t.assisted);
    const members = arr(t.memberNames).map(x => str(x)).join('、');
    return `<div class="bio-item" style="padding:8px 10px">
      <div class="kv">
        <span><span class="chip good">结伴出行</span> <strong>${esc(str(t.title))}</strong> <span class="small muted">现处${esc(str(t.currentLocName))} → ${esc(str(t.nextLocName))}</span></span>
        <span class="bag-acts">
          ${canAssist
            ? `<button class="btn tiny primary" data-act="npc-troupe-assist" data-id="${esc(tid)}" ${state.busy ? 'disabled' : ''}>沿途护持</button>`
            : assisted
              ? `<span class="small muted">已护持</span>`
              : canTravelTo(loc, isHere)
                ? `<button class="btn tiny good" data-act="travel-to" data-loc="${esc(loc)}" ${state.busy ? 'disabled' : ''}>赶路会合</button>`
                : `<span class="small muted">第 ${num(t.expiresDay)} 日前</span>`}
        </span>
      </div>
      <div class="small muted" style="margin-top:3px">同行活人：${esc(members)}</div>
    </div>`;
  }).join('');

  const factionOpRows = factionOps.map(op => {
    const oid = str(op.id);
    const loc = str(op.loc);
    const isHere = bool(op.isHere);
    return `<div class="bio-item" style="padding:8px 10px">
      <div class="kv">
        <span><span class="chip world">帮派交涉</span> <strong>${esc(str(op.title))}</strong> <span class="small muted">${esc(str(op.factionName))} × ${esc(str(op.targetFactionName))} · ${esc(str(op.locName))}</span></span>
        <span class="bag-acts">
          ${isHere
            ? `<button class="btn tiny primary" data-act="npc-faction-intervene" data-id="${esc(oid)}" data-choice="support" ${state.busy ? 'disabled' : ''}>助阵</button>
               <button class="btn tiny good" data-act="npc-faction-intervene" data-id="${esc(oid)}" data-choice="broker" ${state.busy ? 'disabled' : ''}>说合</button>
               <button class="btn tiny ghost" data-act="npc-faction-intervene" data-id="${esc(oid)}" data-choice="oppose" ${state.busy ? 'disabled' : ''}>反制</button>`
            : canTravelTo(loc, isHere)
              ? `<button class="btn tiny good" data-act="travel-to" data-loc="${esc(loc)}" ${state.busy ? 'disabled' : ''}>赶路介入</button>`
              : `<span class="small muted">第 ${num(op.expiresDay)} 日前</span>`}
        </span>
      </div>
      <div class="small muted" style="margin-top:3px">${esc(str(op.summary))}</div>
    </div>`;
  }).join('');

  const conflictRows = conflicts.map(c => {
    const cid = str(c.id);
    const loc = str(c.loc);
    const isHere = bool(c.isHere);
    const nameA = str(c.nameA);
    const nameB = str(c.nameB);
    return `<div class="bio-item" style="padding:8px 10px">
      <div class="kv">
        <span><span class="chip warn">江湖纠纷</span> <strong>${esc(nameA)} × ${esc(nameB)}</strong> <span class="small muted">${esc(str(c.locName))}</span></span>
        <span class="bag-acts">
          ${isHere
            ? `<button class="btn tiny good" data-act="npc-mediate" data-id="${esc(cid)}" data-stance="mediate" ${state.busy ? 'disabled' : ''}>居中调停</button>
               <button class="btn tiny ghost" data-act="npc-mediate" data-id="${esc(cid)}" data-stance="side_a" ${state.busy ? 'disabled' : ''}>力挺${esc(nameA)}</button>
               <button class="btn tiny ghost" data-act="npc-mediate" data-id="${esc(cid)}" data-stance="side_b" ${state.busy ? 'disabled' : ''}>力挺${esc(nameB)}</button>`
            : canTravelTo(loc, isHere)
              ? `<button class="btn tiny good" data-act="travel-to" data-loc="${esc(loc)}" ${state.busy ? 'disabled' : ''}>赶路前往</button>`
              : `<span class="small muted">第 ${num(c.expiresDay)} 日前</span>`}
        </span>
      </div>
      <div class="small muted" style="margin-top:3px">${esc(str(c.summary))}</div>
    </div>`;
  }).join('');

  const bountyRows = bounties.map(b => {
    const bid = str(b.id);
    const loc = str(b.loc);
    const isHere = bool(b.isHere);
    const canFulfill = bool(b.canFulfill);
    return `<div class="bio-item" style="padding:8px 10px">
      <div class="kv">
        <span><span class="chip fact">急料悬赏</span> <strong>${esc(str(b.npcName))}</strong> 急收「${esc(str(b.itemName))}」×${num(b.count)} <span class="small muted">（持有 ${num(b.owned)} · 酬劳 ${num(b.rewardStones)} 灵石）</span></span>
        <span class="bag-acts">
          ${canFulfill
            ? `<button class="btn tiny primary" data-act="npc-bounty-fulfill" data-id="${esc(bid)}" ${state.busy ? 'disabled' : ''}>当场交料</button>`
            : !isHere && canTravelTo(loc, isHere)
              ? `<button class="btn tiny good" data-act="travel-to" data-loc="${esc(loc)}" ${state.busy ? 'disabled' : ''}>赶路交料</button>`
              : `<span class="small muted">${esc(str(b.locName))}</span>`}
        </span>
      </div>
      <div class="small muted" style="margin-top:3px">${esc(str(b.reason))}（第 ${num(b.expiresDay)} 日截止）</div>
    </div>`;
  }).join('');

  const legacyRows = [
    ...lineages.map(l => `<div class="bio-item" style="padding:8px 10px">
      <div class="kv">
        <span><span class="chip good">师徒结缘</span> <strong>${esc(str(l.masterName))}</strong> 收 <strong>${esc(str(l.apprenticeName))}</strong> 为记名弟子</span>
        <span class="small muted">第 ${num(l.day)} 日 · ${esc(DISCIPLINE_LABEL[str(l.discipline)] ?? str(l.discipline))}</span>
      </div>
    </div>`),
    ...successions.map(s => `<div class="bio-item" style="padding:8px 10px">
      <div class="kv">
        <span><span class="chip world">衣钵传承</span> <strong>${esc(str(s.fromNpcName))}</strong>${str(s.cause) === 'dead' ? '临终' : '远行前'}托付 <strong>${esc(str(s.heirNpcName))}</strong></span>
        <span class="small muted">第 ${num(s.day)} 日</span>
      </div>
      <div class="small muted" style="margin-top:3px">移交旧物：${esc(arr(s.heirloomItems).map(x => str(x)).join('、') || '随身旧物')}${str(s.legacyGoal) ? ` · ${esc(str(s.legacyGoal))}` : ''}</div>
    </div>`)
  ].join('');

  const rumorRows = rumors.map(r => `<div class="bio-item" style="padding:7px 10px">
    <div class="kv">
      <span><span class="chip host">${esc(RUMOR_KIND_LABEL[str(r.kind)] ?? '风闻')}</span> ${esc(str(r.text))}</span>
      <span class="small muted">${esc(str(r.locName))} · ${num(r.knownCount)} 人知情</span>
    </div>
  </div>`).join('');

  const pluginSection = plugItems.length
    ? `<div class="section-title" style="margin-top:10px">活世界模块化插件状态（已启用 ${plugEnabled}/${plugTotal}）</div>
       <div class="chips" style="margin-bottom:4px">
         ${plugItems.map(p => `<span class="chip ${bool(p.enabled) ? 'good' : 'host'}" title="${esc(str(p.id))}（${str(p.layer) === 'domain' ? '纯域规则' : '业务因果'}）">${bool(p.enabled) ? '● ' : '○ '}${esc(str(p.label))}</span>`).join('')}
       </div>`
    : '';

  const emptyNote = '<div class="small muted" style="padding:6px 2px">眼下风平浪静，暂无此类公开世相；随着世界时辰推进将自然演化。</div>';

  return `<div class="modal-mask" data-mask="living-world">
    <div class="modal bio-modal" role="dialog" aria-modal="true" aria-label="众生世相 · 活世界生态总览">
      <div class="modal-head">
        <h2>众生世相 · 活世界生态总览${plugTotal ? ` <span class="small muted">（${plugEnabled}/${plugTotal} 插件运行中）</span>` : ''}</h2>
        <button class="modal-x" data-act="close-living-world" aria-label="关闭">×</button>
      </div>
      <div class="chips" style="margin-bottom:8px">
        ${tabs.map(([k, lbl, c]) => `<button class="btn small ${tab === k ? 'primary' : ''}" data-act="living-world-tab" data-tab="${k}">${lbl}（${c}）</button>`).join('')}
      </div>
      <div class="bio-list">
        ${show('gatherings') ? `<div class="section-title" style="margin-top:2px">节令集市与论道雅集</div>${gatheringRows || emptyNote}` : ''}
        ${show('troupes') ? `<div class="section-title" style="margin-top:8px">NPC 结伴出行小队</div>${troupeRows || emptyNote}` : ''}
        ${show('factions') ? `<div class="section-title" style="margin-top:8px">帮派势力交涉与立契</div>${factionOpRows || emptyNote}` : ''}
        ${show('conflicts') ? `<div class="section-title" style="margin-top:8px">江湖恩怨纠纷</div>${conflictRows || emptyNote}` : ''}
        ${show('bounties') ? `<div class="section-title" style="margin-top:8px">商铺匠师急料悬赏</div>${bountyRows || emptyNote}` : ''}
        ${show('legacy') ? `<div class="section-title" style="margin-top:8px">师徒脉络与衣钵传承</div>${legacyRows || emptyNote}` : ''}
        ${show('rumors') ? `<div class="section-title" style="margin-top:8px">近日市井风闻</div>${rumorRows || emptyNote}${pluginSection}` : ''}
      </div>
      <div class="foot">
        <button class="btn ghost" data-act="refresh-living-world" ${state.busy ? 'disabled' : ''}>刷新世相</button>
        <button class="btn" data-act="close-living-world">关闭</button>
      </div>
    </div>
  </div>`;
}
