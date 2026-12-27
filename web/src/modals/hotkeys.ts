import { state } from '../state.ts';

/** PC 键盘快捷键速查弹窗（仅在未聚焦输入框时生效，提升 MUD 端操控效率）。 */
export function renderHotkeysModalHtml(): string {
  if (!state.hotkeysOpen) return '';
  const rows: Array<[string, string]> = [
    ['W / A / S / D 或 方向键', '向北 / 西 / 南 / 东移动一格'],
    ['Space（空格）', '单步游历推演'],
    ['H', '一键开始 / 暂停自动托管'],
    ['M', '打开 / 关闭「已探地界简图」'],
    ['1 / 2 / 3 / 4', '奇遇抉择或回合战斗中，一键选择第 1–4 项'],
    ['R', '原地歇息回血回精力'],
    ['L', '观察四周动静'],
    ['?', '打开 / 关闭本快捷键速查'],
    ['Esc', '关闭当前打开的任意弹窗']
  ];
  return `<div class="modal-mask" data-mask="hotkeys">
    <div class="modal" role="dialog" aria-modal="true" aria-label="键盘快捷键">
      <div class="modal-head">
        <h2>键盘快捷键（MUD 效率流）</h2>
        <button class="modal-x" data-act="close-hotkeys" aria-label="关闭">×</button>
      </div>
      <p class="small muted" style="margin-top:0">光标不在输入框或下拉框内时直接按键即可生效，无需鼠标来回点选。</p>
      <div class="hotkey-list">
        ${rows.map(([k, d]) => `<div class="item-row"><span><kbd class="kbd">${k}</kbd></span><span>${d}</span></div>`).join('')}
      </div>
      <div class="foot"><button class="btn primary" data-act="close-hotkeys">知道了</button></div>
    </div>
  </div>`;
}
