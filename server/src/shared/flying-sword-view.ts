/**
 * FLYING-SWORD-01 御剑飞行的视图 DTO（服务端算好，前端只摆、原样回传动作；铁律 6）。
 * 规则与文案在 `domain/flying-sword-view.ts`；前端只做 type-only 引用。
 */

/** 前端原样回传的动作：任务（begin/draw/claim）、铁匠铺炼剑 / 修补 */
export interface SwordAction {
  type: 'sword_quest' | 'sword_forge' | 'sword_repair';
  id: string;
  name: string;
  /** 服务端给出的修补报价标识；客户端仅原样回传，不解析或计算。 */
  text?: string;
}

export interface SwordControlView {
  key: string;
  label: string;
  enabled: boolean;
  /** 不可点的原因（服务端下发，前端原样显示） */
  reason?: string;
  /** 需要二次确认的说明（花灵石 / 材料的操作） */
  confirm?: string;
  action: SwordAction;
}

export interface SwordItemView {
  item: string;
  tier: 1 | 2 | 3;
  /** 凡铁 / 灵铁 / 精钢 */
  material: string;
  /** 剩余可飞趟数 */
  wear: number;
  max: number;
  /** 快用尽了（与出发时「早些去修补」的提示同一条线，服务端判）；前端只据此换个颜色 */
  low?: true;
}

export interface FlyingSwordView {
  /** 已习得的最高一层御剑术（0 = 还没学） */
  art: 0 | 1 | 2 | 3;
  artName?: string;
  /** 背包里的飞剑与各自剩余耐久 */
  swords: SwordItemView[];
  /** 现场「待办提醒」的一句话（服务端写好）：此刻此地有可办的任务步骤、或能在铁匠铺炼剑 / 修补；没有 ⇒ 不提醒 */
  notice?: string;
  /** 任务线进行中的一句提示（服务端写好）：告诉玩家下一步该去哪，免得接下任务后界面一片空白 */
  note?: string;
  /** 此刻所在地能办的任务步骤（旧渡口接任务 / 复命、剑阁外院唤醒）；没有 ⇒ 空 */
  quest: SwordControlView[];
  /** 站在赵记铁匠铺、且已学会御剑术时才有 */
  smith?: { title: string; lines: string[]; forge: SwordControlView[]; repair: SwordControlView[] };
}
