/**
 * 委托告示栏的动作壳 —— 规则全在 `commission-board.ts`。
 *   board_accept { id: 告示栏, name: 槽位, text: 领取凭据 } · board_submit { id, name } · board_abandon { id, name }
 */
import { registerAction } from '../action-kernel.ts';
import { abandonBoard, acceptBoard, submitBoard } from '../commission-board.ts';

registerAction('board_accept', (state, events, action) => acceptBoard(state, events, action.id ?? '', action.name, action.text));
registerAction('board_submit', (state, events, action) => submitBoard(state, events, action.id ?? '', action.name));
registerAction('board_abandon', (state, events, action) => abandonBoard(state, events, action.id ?? '', action.name));
