import { state, rec, arr, str, num, bool, esc, pct } from '../state.ts';

function renderPartyBtn(ctl: Record<string, unknown>, pathKey: string, extraCls = '', labelOverride?: string, kbdNum?: number): string {
  const enabled = bool(ctl.enabled);
  const fullLabel = str(ctl.label, '执行');
  const label = labelOverride ?? fullLabel;
  const reason = str(ctl.reason);
  const confirmMsg = str(ctl.confirm);
  const kbdHtml = kbdNum ? `<kbd class="choice-kbd" aria-hidden="true">${kbdNum}</kbd>` : '';
  const battleAttr = kbdNum ? ' data-party-battle-btn="1"' : '';
  if (!enabled) {
    const why = reason || `${fullLabel}：当前条件尚未满足。`;
    return `<button class="btn tiny ${extraCls} is-unavail"${battleAttr} data-act="unavail-hint" data-reason="${esc(why)}" aria-disabled="true" title="${esc(why)}">${kbdHtml}${esc(label)}</button>`;
  }
  return `<button class="btn tiny ${extraCls}"${battleAttr} data-act="party-act" data-path="${esc(pathKey)}" ${confirmMsg ? `data-confirm="${esc(confirmMsg)}"` : ''} title="${esc(reason || fullLabel)}" ${state.busy ? 'disabled' : ''}>${kbdHtml}${esc(label)}</button>`;
}

/** 正在进行中的同行试炼回合战（放在场景头卡正下方，方便直接操作出招）。 */
export function renderActivePartyBattleHtml(): string {
  const snap = rec(state.status.snapshot);
  const partyUi = rec(snap.partyUi);
  const battle = rec(partyUi.battle);
  if (!bool(partyUi.active) || !str(battle.id)) return '';

  const enemy = rec(battle.enemy);
  const own = rec(battle.own);
  const members = arr(partyUi.members).map(rec);
  const controls = arr(battle.controls).map(rec);
  const history = arr(battle.history).map(rec).slice(-2);

  return `<div class="scene-life-strip party-battle-box">
    <div class="kv" style="width:100%">
      <span><span class="chip world">同行试炼</span> <strong>${esc(str(battle.stage))}</strong> · 第 ${num(battle.round, 1)} 回合</span>
      <span class="small muted">灵力 ${num(own.mp)}/${num(own.mpMax)}</span>
    </div>
    <div class="small muted">${esc(str(battle.status))}</div>
    <div style="width:100%">
      <div class="kv small"><strong>${esc(str(enemy.name, '强敌'))}</strong><span>气血 ${num(enemy.hp)} / ${num(enemy.hpMax)}</span></div>
      <div class="bar"><i style="width:${pct(num(enemy.hp), num(enemy.hpMax))}%;background:#b75c4b"></i></div>
    </div>
    <div class="party-member-grid">
      ${members.map(m => `<div class="party-member-pill">
        <strong>${esc(str(m.name))}</strong> <small>${esc(str(m.role))} · ${esc(str(m.status))}</small>
        ${num(m.hpMax) > 0 ? `<div class="bar" style="margin-top:2px"><i style="width:${pct(num(m.hp), num(m.hpMax))}%"></i></div>` : ''}
      </div>`).join('')}
    </div>
    ${controls.length ? `<div class="bag-acts" style="flex-wrap:wrap;margin-top:4px">
      ${controls.map((c, idx) => renderPartyBtn(c, `battle:${idx}`, idx === 0 ? 'primary' : '', undefined, idx < 5 ? idx + 1 : undefined)).join('')}
    </div>` : ''}
    ${history.length ? `<div class="small muted" style="width:100%;margin-top:4px">
      ${history.map(h => `<div><strong>${esc(str(h.title))}</strong>：${arr(h.lines).map(l => esc(str(l))).join(' ')}</div>`).join('')}
    </div>` : ''}
  </div>`;
}

/** 右栏「同行小队 · 组队下秘境」主面板（建队、邀真人/邀带好感门禁的 NPC、选试炼、准备与领奖）。 */
export function renderPartySection(): string {
  const snap = rec(state.status.snapshot);
  const partyUi = rec(snap.partyUi);
  if (!str(partyUi.title)) return '';

  const members = arr(partyUi.members).map(rec);
  const invitations = arr(partyUi.invitations).map(rec);
  const candidates = arr(partyUi.candidates).map(rec);
  const controls = arr(partyUi.controls).map(rec);
  const prep = rec(partyUi.preparation);
  const checks = arr(partyUi.checks).map(rec);
  const trials = arr(partyUi.trials).map(rec);
  const rewards = arr(partyUi.rewards).map(rec);
  const battle = rec(partyUi.battle);
  const battleSummary = str(battle.summary);

  return `<section class="party-panel">
    <div class="section-title" style="display:flex;justify-content:space-between;align-items:center">
      <span>${esc(str(partyUi.title, '同行小队'))}</span>
      ${members.length ? `<span class="chip good">${members.length} / 4 人</span>` : '<span class="chip">未组队</span>'}
    </div>
    <div class="small muted" style="margin-bottom:5px">${esc(str(partyUi.notice))}</div>

    ${members.length ? `<div class="party-card">
      <div class="small" style="font-weight:700;margin-bottom:4px">当前队员</div>
      ${members.map(m => {
        const bond = rec(m.bond);
        const band = str(bond.band);
        const perk = str(bond.perk);
        return `<div class="kv small" style="margin-bottom:2px">
          <span><strong>${esc(str(m.name))}</strong> <span class="chip fact">${esc(str(m.role))}</span>${band ? ` <span class="muted">· ${esc(band)}</span>` : ''}</span>
          <span class="muted">${esc(str(m.status))}</span>
        </div>${perk ? `<div class="small ok" style="margin-bottom:3px">↳ ${esc(perk)}</div>` : ''}`;
      }).join('')}
      ${controls.length ? `<div class="bag-acts" style="flex-wrap:wrap;margin-top:5px">
        ${controls.map((c, idx) => renderPartyBtn(c, `root:${idx}`, str(c.type) === 'party_disband' ? 'danger' : 'ghost')).join('')}
      </div>` : ''}
    </div>` : controls.length ? `<div class="bag-acts" style="margin-bottom:6px">
      ${controls.map((c, idx) => renderPartyBtn(c, `root:${idx}`, 'primary')).join('')}
    </div>` : ''}

    ${invitations.length ? `<div class="party-card">
      <div class="small" style="font-weight:700;margin-bottom:4px">组队邀请</div>
      ${invitations.map((inv, iIdx) => {
        const invCtls = arr(inv.controls).map(rec);
        return `<div class="small" style="margin-bottom:4px">
          <div>${esc(str(inv.text))}</div>
          <div class="bag-acts" style="margin-top:3px">
            ${invCtls.map((c, cIdx) => renderPartyBtn(c, `inv:${iIdx}:${cIdx}`, str(c.type) === 'party_accept' ? 'good' : 'ghost')).join('')}
          </div>
        </div>`;
      }).join('')}
    </div>` : ''}

    ${candidates.length ? `<div class="party-card">
      <div class="small" style="font-weight:700;margin-bottom:4px">此地可邀同行（须足够交情与信任）</div>
      ${candidates.map((cand, idx) => {
        const ctl = rec(cand.control);
        const bond = rec(cand.bond);
        const band = str(bond.band);
        const reason = str(ctl.reason);
        return `<div class="party-cand-row">
          <div class="kv small">
            <span><strong>${esc(str(cand.name))}</strong>${str(cand.role) ? ` <span class="chip">${esc(str(cand.role))}</span>` : ''}${band ? ` <span class="muted">· ${esc(band)}</span>` : ''}</span>
            ${renderPartyBtn(ctl, `cand:${idx}`, bool(ctl.enabled) ? 'good' : '', '邀请')}
          </div>
          ${reason ? `<div class="small muted">${esc(reason)}</div>` : ''}
        </div>`;
      }).join('')}
    </div>` : members.length && !bool(partyUi.active) ? '<div class="small muted" style="margin-bottom:6px">此地暂无可邀的空闲同道或熟悉 NPC；可前往酒肆/药铺/铁铺/山林/青云演武场结交同行。</div>' : ''}

    ${str(prep.title) && !bool(partyUi.active) ? `<div class="party-card">
      <div class="kv small"><strong>备战 · ${esc(str(prep.title))}</strong></div>
      <div class="small muted">${esc(str(prep.notice))}</div>
      ${checks.length ? `<div class="party-checks">
        ${checks.map(ch => `<span class="small ${bool(ch.ok) ? 'ok' : 'warn'}">${bool(ch.ok) ? '✓' : '·'} ${esc(str(ch.label))}：${esc(str(ch.detail))}</span>`).join('')}
      </div>` : ''}
      <div class="bag-acts" style="flex-wrap:wrap;margin-top:5px">
        ${arr(prep.controls).map(rec).map((c, idx) => renderPartyBtn(c, `prep:${idx}`, str(c.type) === 'party_enter' ? 'primary' : 'good')).join('')}
      </div>
    </div>` : ''}

    ${battleSummary ? `<div class="small muted" style="margin-bottom:5px">${esc(battleSummary)}</div>` : ''}

    ${rewards.length ? `<div class="party-card">
      <div class="small" style="font-weight:700;margin-bottom:4px">试炼奖励</div>
      ${rewards.map((rw, idx) => {
        const ctl = rec(rw.control);
        const bonds = arr(rw.bond).map(rec);
        return `<div class="small" style="margin-bottom:4px">
          <div>${esc(str(rw.text))}</div>
          ${bonds.map(b => `<div class="${bool(b.up) ? 'ok' : 'muted'}">· ${esc(str(b.name))}：${esc(str(b.text))}${str(b.perk) ? `（${esc(str(b.perk))}）` : ''}</div>`).join('')}
          ${str(ctl.type) ? `<div style="margin-top:3px">${renderPartyBtn(ctl, `reward:${idx}`, 'good')}</div>` : ''}
        </div>`;
      }).join('')}
    </div>` : ''}

    ${trials.length ? `<details class="party-trials-fold">
      <summary class="small muted" style="cursor:pointer">查看 ${trials.length} 处同行秘境 / 试炼入口</summary>
      <div style="margin-top:4px;display:flex;flex-direction:column;gap:4px">
        ${trials.map(t => {
          const rawName = str(t.name);
          const rawEntry = str(t.entry);
          const veiled = !rawName;
          return `<div class="clan-mini-row">
            <div class="kv small"><strong>${esc(rawName || '高阶秘境试炼（未探明）')}</strong><span class="chip ${bool(t.here) ? 'good' : ''}">${esc(rawEntry || '远方秘地')}</span></div>
            <div class="small muted">${esc(str(t.realm))}${veiled ? ' · 境界未至，真名与入口尚隐' : ` · ${esc(str(t.daily))} · ${esc(str(t.reward))}`}</div>
          </div>`;
        }).join('')}
      </div>
    </details>` : ''}
  </section>`;
}

/** 按 data-path 从当前 snapshot.partyUi 中取出对应的 PartyControl（单一真相，不手拼 payload）。 */
export function resolvePartyControl(pathKey: string): Record<string, unknown> | null {
  const snap = rec(state.status.snapshot);
  const partyUi = rec(snap.partyUi);
  const parts = pathKey.split(':');
  const group = parts[0];
  if (group === 'root') return rec(arr(partyUi.controls)[Number(parts[1])]);
  if (group === 'inv') {
    const inv = rec(arr(partyUi.invitations)[Number(parts[1])]);
    return rec(arr(inv.controls)[Number(parts[2])]);
  }
  if (group === 'cand') {
    const cand = rec(arr(partyUi.candidates)[Number(parts[1])]);
    return rec(cand.control);
  }
  if (group === 'prep') {
    const prep = rec(partyUi.preparation);
    return rec(arr(prep.controls)[Number(parts[1])]);
  }
  if (group === 'battle') {
    const battle = rec(partyUi.battle);
    return rec(arr(battle.controls)[Number(parts[1])]);
  }
  if (group === 'reward') {
    const rw = rec(arr(partyUi.rewards)[Number(parts[1])]);
    return rec(rw.control);
  }
  return null;
}
