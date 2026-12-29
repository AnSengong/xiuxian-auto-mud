import { state, rec, str, esc } from '../state.ts';

/** 多人联机账号弹窗：游客绑定邮箱（不丢档）、登录切换已有账号、改道号。 */
export function renderAccountModalHtml(): string {
  if (!state.accountOpen) return '';
  const me = state.meInfo;
  const snap = rec(state.status.snapshot);
  const player = rec(snap.player);
  const name = str(player.name, str(me.name, '无名'));
  const email = str(me.email);
  const isBound = email.length > 0;
  const tab = state.accountTab;

  return `<div class="modal-mask" data-mask="account">
    <div class="modal" role="dialog" aria-modal="true" aria-label="仙籍账号">
      <div class="modal-head"><h2>仙籍账号 · 多人联机</h2><button class="modal-x" data-act="close-account" aria-label="关闭">×</button></div>
      <div class="bio-fact" style="margin-top:0;margin-bottom:10px">
        当前道号：<strong>${esc(name)}</strong> · 账号状态：${isBound
          ? `<span class="ok">已绑定邮箱（${esc(email)}）</span>`
          : `<span class="warn">游客身份（建议绑定邮箱以便换设备续玩）</span>`}
      </div>
      <div class="tabs" style="margin-bottom:10px">
        <button class="btn small ${tab === 'bind' ? 'primary' : ''}" data-act="account-tab" data-tab="bind">${isBound ? '注册新号' : '绑定当前角色'}</button>
        <button class="btn small ${tab === 'login' ? 'primary' : ''}" data-act="account-tab" data-tab="login">登录切换账号</button>
        <button class="btn small ${tab === 'rename' ? 'primary' : ''}" data-act="account-tab" data-tab="rename">修改道号</button>
      </div>

      ${tab === 'bind' ? `
        <form data-form="${isBound ? 'account-register' : 'account-bind'}">
          <p class="small muted">${isBound
            ? '当前角色已绑定邮箱。若想另建一位新角色与好友同服历练，可在此注册新账号（原账号存档仍完整保留）。'
            : '将当前游客角色的修为、行囊、故人与奇遇存档原封不动绑定到邮箱，此后可在任意浏览器登录续玩。'}</p>
          <div class="row"><label for="acc-bind-email">邮箱</label><input id="acc-bind-email" type="email" placeholder="dao@example.com" autocomplete="username" /></div>
          <div class="row"><label for="acc-bind-pwd">口令（≥6位）</label><input id="acc-bind-pwd" type="password" placeholder="至少 6 位字符" autocomplete="new-password" /></div>
          <div class="foot">
            <button type="button" class="btn" data-act="close-account">关闭</button>
            ${isBound
              ? `<button type="submit" class="btn primary" data-act="account-register" ${state.busy ? 'disabled' : ''}>注册并切换新角色</button>`
              : `<button type="submit" class="btn primary" data-act="account-bind" ${state.busy ? 'disabled' : ''}>绑定当前存档</button>`}
          </div>
        </form>
      ` : tab === 'login' ? `
        <form data-form="account-login">
          <p class="small muted">输入已绑定的邮箱与口令，切换到该账号的角色继续游历（可与同服好友在同一世界相遇、互荐世家与协同战役）。</p>
          <div class="row"><label for="acc-login-email">邮箱</label><input id="acc-login-email" type="email" placeholder="dao@example.com" autocomplete="username" /></div>
          <div class="row"><label for="acc-login-pwd">口令</label><input id="acc-login-pwd" type="password" placeholder="输入登录口令" autocomplete="current-password" /></div>
          <div class="foot">
            <button type="button" class="btn" data-act="close-account">关闭</button>
            <button type="submit" class="btn primary" data-act="account-login" ${state.busy ? 'disabled' : ''}>登录并切换</button>
          </div>
        </form>
      ` : `
        <form data-form="account-rename">
          <p class="small muted">更改当前角色在同服玩家与世间碑铭中显示的道号（2~12 字）。</p>
          <div class="row"><label for="acc-rename-input">新道号</label><input id="acc-rename-input" type="text" value="${esc(name)}" maxlength="12" placeholder="输入新道号" /></div>
          <div class="foot">
            <button type="button" class="btn" data-act="close-account">关闭</button>
            <button type="submit" class="btn primary" data-act="account-rename" ${state.busy ? 'disabled' : ''}>确认改名</button>
          </div>
        </form>
      `}
    </div>
  </div>`;
}
