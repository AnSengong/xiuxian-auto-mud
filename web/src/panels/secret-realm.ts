import { state, rec, arr, str, num, bool, esc } from '../state.ts';

/** 场景卡内「单人秘境入口 / 秘境探索中」面板（纯渲染 snapshot.secretRealm）。 */
export function renderSecretRealmHtml(): string {
  const snap = rec(state.status.snapshot);
  const sr = rec(snap.secretRealm);
  const run = rec(sr.run);
  const ent = rec(sr.entrance);

  if (str(run.id)) {
    const nodes = arr(run.nodes).map(rec);
    const riddle = rec(run.riddle);
    const hasRiddle = str(riddle.q).length > 0;
    const inBattle = bool(run.inBattle);

    return `<div class="scene-life-strip secret-realm-box">
      <div class="kv" style="width:100%">
        <span><span class="chip world">秘境探索</span> <strong>${esc(str(run.name))}</strong></span>
        <span class="small muted">进度 ${num(run.at)} / ${num(run.total)}</span>
      </div>
      <div class="phase-strip">
        ${nodes.map(n => `<span class="phase-pill ${n.state === 'current' ? 'cur' : n.state === 'done' ? 'met' : ''}">${esc(str(n.label))}</span>`).join('')}
      </div>
      <div class="small muted">本次所得：${esc(str(run.gotText, '尚无'))}</div>
      ${str(run.nextHint) ? `<div class="small">${esc(str(run.nextHint))}</div>` : ''}
      ${hasRiddle && !inBattle ? `
        <div class="small" style="font-weight:700;margin-top:3px">石刻谜题：${esc(str(riddle.q))}</div>
        <div class="bag-acts" style="flex-wrap:wrap;margin-top:3px">
          ${arr(riddle.options).map(rec).map((opt, idx) => `<button class="btn tiny primary" data-act="secret-realm-act" data-sr="riddle:${idx}" ${state.busy ? 'disabled' : ''}>${esc(str(opt.label))}</button>`).join('')}
          <button class="btn tiny ghost" data-act="secret-realm-act" data-sr="riddle-skip" ${state.busy ? 'disabled' : ''}>绕开石刻</button>
        </div>
      ` : !inBattle ? `
        <div class="bag-acts" style="margin-top:4px">
          <button class="btn tiny primary" data-act="secret-realm-act" data-sr="step" title="${esc(str(run.costText))}" ${state.busy ? 'disabled' : ''}>继续深入（${esc(str(run.costText))}）</button>
          <button class="btn tiny ghost" data-act="secret-realm-act" data-sr="leave" ${state.busy ? 'disabled' : ''}>离开秘境</button>
        </div>
      ` : '<div class="small warn">正在与秘境守护兽交手，请在下方决策坞出招。</div>'}
    </div>`;
  }

  if (str(ent.key)) {
    const ok = bool(ent.ok);
    const exchange = arr(ent.exchange).map(rec);
    return `<div class="scene-life-strip secret-realm-box">
      <div class="kv" style="width:100%">
        <span><span class="chip world">秘境入口</span> <strong>${esc(str(ent.name))}</strong> <span class="small muted">${esc(str(ent.levelText))} · ${esc(str(ent.dangerText))}</span></span>
        ${ok
          ? `<button class="btn tiny primary" data-act="secret-realm-act" data-sr="enter" title="${esc(str(ent.costText))}" ${state.busy ? 'disabled' : ''}>进入秘境</button>`
          : `<button class="btn tiny is-unavail" data-act="unavail-hint" data-reason="${esc(str(ent.reason) || '当前暂不可进入秘境。')}" aria-disabled="true" title="${esc(str(ent.reason) || str(ent.costText))}">进入秘境</button>`}
      </div>
      <div class="small muted">${esc(str(ent.lore))}</div>
      <div class="small muted">${esc(str(ent.openText))} · ${esc(str(ent.dailyText))} · ${esc(str(ent.tokenText))}</div>
      ${!ok && str(ent.reason) ? `<div class="small warn">${esc(str(ent.reason))}</div>` : ''}
      ${exchange.length ? `<div class="bag-acts" style="flex-wrap:wrap;margin-top:3px">
        <span class="small muted">守境台兑换：</span>
        ${exchange.map((ex, idx) => {
          const exOk = bool(ex.ok);
          const exTip = str(ex.reason) || `${str(ex.desc)}（${str(ex.costText)}）`;
          if (!exOk) {
            return `<button class="btn tiny ghost is-unavail" data-act="unavail-hint" data-reason="${esc(exTip)}" aria-disabled="true" title="${esc(exTip)}">${esc(str(ex.name))}（${esc(str(ex.costText))}）</button>`;
          }
          return `<button class="btn tiny good" data-act="secret-realm-act" data-sr="exchange:${idx}" title="${esc(exTip)}" ${state.busy ? 'disabled' : ''}>${esc(str(ex.name))}（${esc(str(ex.costText))}）</button>`;
        }).join('')}
      </div>` : ''}
    </div>`;
  }

  return '';
}

export function resolveSecretRealmAction(srKey: string): Record<string, unknown> | null {
  const snap = rec(state.status.snapshot);
  const sr = rec(snap.secretRealm);
  const run = rec(sr.run);
  const ent = rec(sr.entrance);

  if (srKey === 'enter') return rec(ent.action);
  if (srKey === 'step') return rec(run.step);
  if (srKey === 'leave') return rec(run.leave);
  if (srKey === 'riddle-skip') return rec(rec(run.riddle).skip);
  if (srKey.startsWith('riddle:')) {
    const idx = Number(srKey.slice(7));
    return rec(rec(arr(rec(run.riddle).options)[idx]).action);
  }
  if (srKey.startsWith('exchange:')) {
    const idx = Number(srKey.slice(9));
    return rec(rec(arr(ent.exchange)[idx]).action);
  }
  return null;
}
