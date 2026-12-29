import { state, rec, arr, str, num, bool, esc } from '../state.ts';

/** 冲关 / 破境准备弹窗：严格对齐服务端 breakthroughView 权威只读投影与 attemptSeq 幂等契约。 */
export function renderBreakthroughModalHtml(): string {
  if (!state.breakthroughOpen) return '';
  const snap = rec(state.status.snapshot);
  const player = rec(snap.player);
  const realm = num(player.realm, 0);
  const realmName = str(player.realmName, '凡人');
  const cultCur = num(player.cult, 0);
  const cultNeed = num(player.cultNeed, 0);
  const bt = rec(player.breakthroughView);
  const hasBt = Object.keys(bt).length > 0;

  if (!hasBt) {
    const artsList = arr(player.arts).map(x => str(x)).filter(Boolean);
    const items = arr(player.items).map(rec);
    const hasYinqiPill = items.some(it => str(it.name) === '引气丹' && num(it.n, 0) > 0);
    const mapNodes = arr(snap.map).map(rec);
    const mapById = new Map<string, Record<string, unknown>>();
    for (const m of mapNodes) {
      const mid = str(m.id);
      if (mid) mapById.set(mid, m);
    }
    const journey = rec(snap.journey);
    const inJourney = str(journey.to).length > 0;
    const quickList = arr(snap.quick).map(rec);
    const learnIdx = quickList.findIndex(q => str(rec(q.action).type) === 'learn' || str(q.label).includes('参悟'));
    const canGoLoc = (locId: string) => {
      const m = mapById.get(locId);
      return !!m && !bool(m.here) && !inJourney && (bool(m.near) || num(m.route, 0) > 0);
    };
    const isHereLoc = (locId: string) => bool(mapById.get(locId)?.here);

    const newbieStepsHtml = realm < 1 ? `
      <div class="bt-summary-grid">
        <div class="stat-box"><b>修为</b><span class="${cultCur >= cultNeed && cultNeed > 0 ? 'ok' : ''}">${cultCur}/${cultNeed}</span></div>
        <div class="stat-box"><b>引气功法</b><span class="${artsList.length ? 'ok' : 'warn'}">${artsList.length ? '已习得' : '未习得'}</span></div>
        <div class="stat-box"><b>引气丹</b><span class="${hasYinqiPill ? 'ok' : 'muted'}">${hasYinqiPill ? '行囊已有' : '待寻觅'}</span></div>
        <div class="stat-box"><b>目标境界</b><span>炼气一层</span></div>
      </div>
      <div class="section-title">凡人入道指引（三步踏入仙途）</div>
      <div class="bt-list">
        <div class="bt-row">
          <div>
            <strong>1. 寻得引气功法（如《引气诀》）</strong>
            <div class="small muted">${artsList.length
              ? `已习得功法：${esc(artsList.join('、'))}。`
              : learnIdx >= 0
                ? '口诀已得授！直接参悟即可记为功法。'
                : '可往「悦来酒肆」向掌柜/青衣剑客打听旧事，或往「山间破庙」探索偶遇授业高人。'}</div>
          </div>
          ${artsList.length
            ? '<span class="chip good">已完成</span>'
            : learnIdx >= 0
              ? `<button class="btn tiny primary" data-act="quick" data-index="${learnIdx}" ${state.busy ? 'disabled' : ''}>立即参悟</button>`
              : `<span class="bag-acts">
                  ${canGoLoc('jiushi') ? `<button class="btn tiny good" data-act="bt-goto" data-loc="jiushi" ${state.busy ? 'disabled' : ''}>去酒肆</button>` : isHereLoc('jiushi') ? '<span class="chip fact">已在酒肆</span>' : ''}
                  ${canGoLoc('pomeao') ? `<button class="btn tiny good" data-act="bt-goto" data-loc="pomeao" ${state.busy ? 'disabled' : ''}>去破庙</button>` : isHereLoc('pomeao') ? '<span class="chip fact">已在破庙</span>' : ''}
                </span>`}
        </div>
        <div class="bt-row">
          <div>
            <strong>2. 蓄满凡人修为（${cultCur} / ${cultNeed}）</strong>
            <div class="small muted">${cultCur >= cultNeed && cultNeed > 0 ? '修为已满，火候已足。' : '习得功法后于静处修炼，或游历机缘积累修为。'}</div>
          </div>
          <span class="chip ${cultCur >= cultNeed && cultNeed > 0 ? 'good' : ''}">${cultCur >= cultNeed && cultNeed > 0 ? '已蓄满' : '积累中'}</span>
        </div>
        <div class="bt-row">
          <div>
            <strong>3. 服用「引气丹」正式入道</strong>
            <div class="small muted">${hasYinqiPill ? '行囊已有引气丹，满足前两步后可直接服用破境。' : '可通过药铺、坊市或镇周奇遇获取引气丹。'}</div>
          </div>
          ${hasYinqiPill && artsList.length && cultCur >= cultNeed
            ? `<button class="btn tiny primary" data-act="item-use" data-name="引气丹" ${state.busy ? 'disabled' : ''}>服丹入道</button>`
            : `<span class="chip ${hasYinqiPill ? 'good' : ''}">${hasYinqiPill ? '已备丹' : '待备丹'}</span>`}
        </div>
      </div>`
      : `<div class="bio-fact">当前境界暂未开放炼气冲关准备面板，请依宗门与后续篇章指引修行。</div>
         <div class="kv"><span class="k">当前修为</span><span>${cultCur} / ${cultNeed}</span></div>`;

    return `<div class="modal-mask" data-mask="breakthrough">
      <div class="modal bt-modal" role="dialog" aria-modal="true" aria-label="${realm < 1 ? '入道指引 · 凡人破境' : `破境准备 · ${esc(realmName)}`}">
        <div class="modal-head">
          <h2>${realm < 1 ? '入道指引 · 凡人破境' : `破境准备 · ${esc(realmName)}`}</h2>
          <button class="modal-x" data-act="close-breakthrough" aria-label="关闭">×</button>
        </div>
        ${newbieStepsHtml}
        <div class="foot">
          <button class="btn primary" data-act="close-breakthrough">知道了</button>
        </div>
      </div>
    </div>`;
  }

  const attemptSeq = num(bt.attemptSeq, 0);
  const canAttempt = bool(bt.canAttempt);
  const reason = str(bt.reason);
  const quiet = bool(bt.quiet);
  const readiness = str(bt.readiness, '准备中');
  const prepHint = str(bt.preparationHint);
  const ganwu = num(bt.ganwu, 0);
  const demon = bool(bt.demon);
  const cooldownSec = num(bt.cooldownLeftSec, 0);
  const clearBuf = rec(bt.clear);
  const cultBuf = rec(bt.cultivation);
  const receipt = rec(bt.receipt);
  const entries = arr(bt.entries).map(rec);
  const topics = arr(bt.topics).map(rec);
  const teachers = arr(bt.teachers).map(rec);
  const supplies = arr(bt.supplies).map(rec);
  const exp = rec(bt.experience);
  const hasExp = Object.keys(exp).length > 0;

  const breakPills = supplies.filter(s => str(s.kind) === 'breakthrough' && bool(s.canUse));
  const protectPills = supplies.filter(s => str(s.kind) === 'protect' && bool(s.canUse));
  const auxPills = supplies.filter(s => ['insight', 'clear', 'cultivation'].includes(str(s.kind)) && bool(s.canUse));

  const validBreakPill = breakPills.some(p => str(p.name) === state.btBreakPill) ? state.btBreakPill : '';
  const validProtectPill = protectPills.some(p => str(p.name) === state.btProtectPill) ? state.btProtectPill : '';

  const entriesHtml = entries.length
    ? `<div class="section-title">缺项指引 · 一键前往</div>
       <div class="bt-list">
         ${entries.map(e => {
           const loc = str(e.loc);
           const place = str(e.place, loc);
           const acc = rec(e.access);
           const reachable = bool(acc.near) || num(acc.hops, 0) > 0;
           return `<div class="bt-row">
             <div>
               <strong>${esc(str(e.label))}</strong>
               <div class="small muted">地点：${esc(place)}${num(acc.hops) > 0 ? `（距 ${num(acc.hops)} 步）` : ''}</div>
             </div>
             ${reachable
               ? `<button class="btn tiny good" data-act="bt-goto" data-loc="${esc(loc)}" ${state.busy ? 'disabled' : ''}>前往</button>`
               : `<button class="btn tiny ghost is-unavail" data-act="unavail-hint" data-reason="尚未探通前往「${esc(place)}」的路线，请先沿途探索。" aria-disabled="true">未连通</button>`}
           </div>`;
         }).join('')}
       </div>`
    : '';

  const expHtml = hasExp
    ? (() => {
        const gate = num(exp.gate, 3);
        const step = num(exp.step, 0);
        const total = num(exp.total, 1);
        const stepName = str(exp.stepName);
        const place = str(exp.place);
        const loc = str(exp.loc);
        const atPlace = bool(exp.atPlace);
        const ready = bool(exp.ready);
        const blocker = str(exp.blocker);
        const choices = arr(exp.choices).map(rec);
        return `<div class="section-title">瓶颈经历 · ${esc(str(exp.name))}（${step + 1} / ${total}）</div>
          <div class="bt-card">
            <div class="kv small">
              <strong>当前步骤：${esc(stepName)}</strong>
              <span class="chip ${atPlace ? 'good' : 'fact'}">${place ? esc(place) : '未定地界'}</span>
            </div>
            ${blocker ? `<div class="small warn" style="margin-top:4px">${esc(blocker)}</div>` : ''}
            ${!blocker && !atPlace && loc ? `<div class="bag-acts" style="margin-top:6px">
              <button class="btn tiny good" data-act="bt-goto" data-loc="${esc(loc)}" ${state.busy ? 'disabled' : ''}>前往 ${esc(place)}</button>
            </div>` : ''}
            ${ready && atPlace ? `<div class="bag-acts" style="margin-top:6px;flex-wrap:wrap">
              ${choices.length
                ? choices.map(ch => `<button class="btn tiny primary" data-act="bt-exp" data-gate="${gate}" data-step="${step}" data-choice="${esc(str(ch.id))}" ${state.busy ? 'disabled' : ''}>${esc(str(ch.label))}</button>`).join('')
                : `<button class="btn tiny primary" data-act="bt-exp" data-gate="${gate}" data-step="${step}" ${state.busy ? 'disabled' : ''}>推进「${esc(stepName)}」</button>`}
            </div>` : ''}
          </div>`;
      })()
    : '';

  const topicsHtml = topics.length
    ? `<div class="section-title">冲关法门研读（首次阅读/请教可增感悟）</div>
       <div class="bt-topics">
         ${topics.map(tp => {
           const id = str(tp.id);
           const name = str(tp.name, id);
           const learned = bool(tp.learned);
           const canRead = bool(tp.canRead);
           return `<div class="bt-topic-row">
             <span>
               <span class="chip ${learned ? 'good' : ''}">${learned ? '已明' : '未读'}</span>
               <strong>${esc(name)}</strong>
             </span>
             <span class="bag-acts">
               ${canRead
                 ? `<button class="btn tiny ${learned ? 'ghost' : 'good'}" data-act="bt-read" data-id="${esc(id)}" ${state.busy ? 'disabled' : ''}>${learned ? '温习' : '静处研读'}</button>`
                 : `<button class="btn tiny ghost is-unavail" data-act="unavail-hint" data-reason="需在静处（客栈、酒肆静间或宗门修炼室）并已习得功法后方可研读。" aria-disabled="true">需静处</button>`}
               ${teachers.map(tc => `<button class="btn tiny" data-act="bt-ask" data-id="${esc(id)}" data-role="${esc(str(tc.role))}" ${state.busy ? 'disabled' : ''}>请教${esc(str(tc.name))}</button>`).join('')}
             </span>
           </div>`;
         }).join('')}
       </div>`
    : '';

  const pillsHtml = (breakPills.length || protectPills.length || auxPills.length)
    ? `<div class="section-title">丹药辅助</div>
       <div class="bt-card">
         ${(breakPills.length || protectPills.length) ? `<div class="small muted" style="margin-bottom:5px">冲关选用（仅勾选预备，正式发起冲关时方消耗）：</div>` : ''}
         ${breakPills.length ? `<div class="bt-pill-group" role="radiogroup" aria-label="选用破境丹">
           <span class="small muted">破境丹：</span>
           <button class="btn tiny ${validBreakPill === '' ? 'primary' : 'ghost'}" role="radio" aria-checked="${validBreakPill === ''}" data-act="bt-pick-pill" data-slot="break" data-name="">${validBreakPill === '' ? '✓ ' : ''}不用</button>
           ${breakPills.map(p => {
             const pName = str(p.name);
             const picked = validBreakPill === pName;
             return `<button class="btn tiny ${picked ? 'primary' : ''}" role="radio" aria-checked="${picked}" data-act="bt-pick-pill" data-slot="break" data-name="${esc(pName)}" title="${esc(str(p.desc))}">${picked ? '✓ ' : ''}${esc(pName)} ×${num(p.n)}</button>`;
           }).join('')}
         </div>` : ''}
         ${protectPills.length ? `<div class="bt-pill-group" role="radiogroup" aria-label="选用护脉丹">
           <span class="small muted">护脉丹：</span>
           <button class="btn tiny ${validProtectPill === '' ? 'primary' : 'ghost'}" role="radio" aria-checked="${validProtectPill === ''}" data-act="bt-pick-pill" data-slot="protect" data-name="">${validProtectPill === '' ? '✓ ' : ''}不用</button>
           ${protectPills.map(p => {
             const pName = str(p.name);
             const picked = validProtectPill === pName;
             return `<button class="btn tiny ${picked ? 'primary' : ''}" role="radio" aria-checked="${picked}" data-act="bt-pick-pill" data-slot="protect" data-name="${esc(pName)}" title="${esc(str(p.desc))}">${picked ? '✓ ' : ''}${esc(pName)} ×${num(p.n)}</button>`;
           }).join('')}
         </div>` : ''}
         ${auxPills.length ? `<div class="bt-pill-group bt-pill-consume">
           <span class="small muted">立即服用（马上生效并消耗）：</span>
           ${auxPills.map(p => `<button class="btn tiny good" data-act="item-use" data-name="${esc(str(p.name))}" title="${esc(str(p.desc))}" ${state.busy ? 'disabled' : ''}>服用 ${esc(str(p.name))} ×${num(p.n)}</button>`).join('')}
         </div>` : ''}
       </div>`
    : '';

  const receiptHtml = str(receipt.text)
    ? `<details class="fold-block bt-receipt-fold">
         <summary>上次冲关回执（第 ${num(receipt.seq)} 次）</summary>
         <div class="bio-fact" style="margin-top:6px">${esc(str(receipt.text))}</div>
       </details>`
    : '';

  return `<div class="modal-mask" data-mask="breakthrough">
    <div class="modal bt-modal" role="dialog" aria-modal="true" aria-label="冲关准备 · ${esc(realmName)}">
      <div class="modal-head">
        <h2>冲关准备 · ${esc(realmName)}</h2>
        <button class="modal-x" data-act="close-breakthrough" aria-label="关闭">×</button>
      </div>

      <div class="bt-summary-grid">
        <div class="stat-box"><b>修为</b>${cultCur}/${cultNeed}</div>
        <div class="stat-box"><b>感悟</b>${ganwu}</div>
        <div class="stat-box"><b>场所</b><span class="${quiet ? 'ok' : 'warn'}">${quiet ? '静处可用' : '喧嚣不便'}</span></div>
        <div class="stat-box"><b>心境</b><span class="${demon ? 'warn' : 'ok'}">${demon ? '心魔未平' : '澄明安定'}</span></div>
      </div>

      <div class="bt-readiness">
        <span><strong>火候评估</strong>：${esc(readiness)}</span>
        ${str(clearBuf.name) ? `<span class="chip good">清心护持：${esc(str(clearBuf.name))} 余 ${num(clearBuf.remaining)} 次</span>` : ''}
        ${str(cultBuf.name) ? `<span class="chip fact">聚气药力：${esc(str(cultBuf.name))} 余 ${num(cultBuf.remaining)} 次</span>` : ''}
        ${cooldownSec > 0 ? `<span class="chip bad">调息冷却：余 ${cooldownSec} 秒</span>` : ''}
      </div>

      ${reason ? `<div class="bio-fact bt-warn-box">当前暂不可冲关：${esc(reason)}</div>` : ''}
      ${!reason && prepHint ? `<div class="bio-fact" style="margin-top:6px">准备建议：${esc(prepHint)}</div>` : ''}
      ${demon ? `<div style="margin-top:6px">
        ${quiet
          ? `<button class="btn small good" data-act="bt-calm" ${state.busy ? 'disabled' : ''}>静坐问心（平息心魔）</button>`
          : `<span class="small warn">心魔未平：请先前往静处问心静坐，或服用清心丹。</span>`}
      </div>` : ''}

      ${entriesHtml}
      ${expHtml}
      ${topicsHtml}
      ${pillsHtml}
      ${receiptHtml}

      <div class="foot">
        <button class="btn" data-act="close-breakthrough">关闭</button>
        ${canAttempt
          ? `<button class="btn primary" data-act="bt-attempt" data-seq="${attemptSeq}" ${state.busy ? 'disabled' : ''}>正式发起冲关</button>`
          : `<button class="btn primary is-unavail" data-act="unavail-hint" data-reason="${esc(reason || '当前尚未满足冲关条件')}" aria-disabled="true">暂不可冲关</button>`}
      </div>
    </div>
  </div>`;
}
