/** 委托告示栏的服务端投影；前端只渲染，数值、资格、能不能点都由服务端给。 */
export interface BoardActionBody { type: 'board_accept' | 'board_submit' | 'board_abandon'; id: string; name: string; text?: string }
export interface BoardSlotView {
  slot: number;
  status: 'open' | 'active' | 'ready';
  title: string;
  lines: string[];
  reward: string;
  actions: Array<{ label: string; disabled?: string; action: BoardActionBody }>;
}
export interface CommissionBoardView { id: string; title: string; intro: string; note: string; slots: BoardSlotView[] }
