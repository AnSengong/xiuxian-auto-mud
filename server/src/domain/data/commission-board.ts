import { DEITY_BOARD } from './deity-region.ts';
import { NASCENT_BOARD } from './nascent-region.ts';
/**
 * 委托告示栏（遗墟委托告示）—— 配置。
 *
 * 规则走 `domain/commission-board.ts`：**纯规则、不走 AI**；内容按玩家强度阶与现有怪物出没地**动态生成**
 * （`enemy-catalog`），没有写死的怪物名单，将来金丹及更高的怪登记了 rank 就自动进入。
 * 一块告示栏 = 一行配置：绑定一个地点；每个槽位是一种告示（讨伐 / 精英讨伐 / 交付材料）。
 * 暂不限制：领完、交完立刻换新（不设每日 / 每周期上限，只靠报酬系数控量，见下）。
 */
export type BoardSlotKind = 'hunt' | 'hunt_elite' | 'deliver';

export interface BoardDef {
  id: string;
  title: string;
  /** 告示栏立在哪个地点（玩家得在这里才能领 / 交） */
  locationId: string;
  slots: readonly BoardSlotKind[];
  intro: string;
  /**
   * 只挑这些地图分区（`MapZone`）里出没的怪 / 它们掉的材料；缺省 = 不限分区（遗墟告示就是这样）。
   * 分区里没有玩家够得着的怪时，槽位显示"暂无"，**不会**退回去挑别的分区的怪（告示栏代表的是它那一带的活）。
   */
  zones?: readonly string[];
  /** 酬谢币种：缺省下品灵石；金丹档告示按设计稿 §2.4 一律以中品灵石整数计 */
  currency?: 'mid';
  /** 固定发布人（NPC id）；缺省按 publisherFor 的通用规则挑。烬灯原告示由借雷坡守灯人署名（宗内的金丹档告示与赛事归乔允棠，随 G6 接线） */
  issuerNpcId?: string;
}

export const COMMISSION_BOARDS: readonly BoardDef[] = [
  {
    id: 'ruin', title: '遗墟委托告示', locationId: 'fd_gate',
    slots: ['hunt', 'deliver', 'hunt_elite'],
    intro: '残阵旁立着一块被雷劈去半边的木牌，上面钉着几张新旧不一的告示。揭下哪一张，就算应了哪一张。'
  },
  {
    id: 'market', title: '云集坊市告示', locationId: 'yj_jie',
    slots: ['hunt', 'deliver', 'hunt_elite'], zones: ['yunji', 'qingshi', 'qingyun', 'neighbor'],
    intro: '大街拐角的墙上钉着一排告示，纸边都被来往的手摸得发毛。镖局、药铺、货栈的差事混在一起，没人署全名。'
  },
  {
    id: 'ridge', title: '苍岭山口告示', locationId: 'ch3_peak_pass',
    slots: ['hunt', 'deliver', 'hunt_elite'], zones: ['cangling'],
    intro: '避风石墙上刻着几行字，是过山的商旅留给后来人的——哪一处的野物最近凶，哪一样东西有人肯收。'
  },
  {
    id: 'plateau', title: '烬灯原告示', locationId: 'gd_lamp_plain',
    slots: ['hunt', 'deliver', 'hunt_elite'], zones: ['golden'], currency: 'mid', issuerNpcId: 'shoudeng',
    intro: '灯座之间立着一块无字的石碑，碑脚压着几张纸——都是渡过劫的人留下的差事，末尾有一句短评，字很硬。'
  },
  {
    id: 'marsh', title: '泽边渡口告示', locationId: 'ch3_marsh_ferry',
    slots: ['hunt', 'deliver', 'hunt_elite'], zones: ['heishui'],
    intro: '渡口木桩上挂着一块防潮的油布，布上用炭写着差事。渡夫说，字是不同的人写的，谁路过谁添一笔。'
  },
  NASCENT_BOARD,
  DEITY_BOARD
];

/**
 * 报酬系数（候选，下品灵石整数）。按"同样的活儿在野外自己打能赚多少"折算，只比自己干多一点：
 *   · 讨伐：每只 = 2 + 0.25 × 敌人强度阶（精英 ×8：精英只有约 8% 的狩猎机会撞见，且要么打赢要么抽身，×5 时经 --board 推演净加成仅约 0.1，调到 ×8）——区域内每次狩猎约 1.8 灵石/体力，这条约再加三成；
 *   · 交付：材料标价 × 数量 × 0.6（普通买家 0.5、坊市收灵性材料 0.4）——只比卖材料多两三成，不改变"主要靠打"的节奏。
 */
export const BOARD_REWARD = Object.freeze({ huntBase: 2, huntPerRank: 0.25, eliteMul: 8, deliverMul: 0.6 });
/**
 * 金丹档（中品灵石，候选 ASSUMED，未经经济推演）：讨伐每只 = 0.4 + 0.04 × (敌人阶 − 27)，精英 ×4；交付 = 材料标价 × 数量 × 0.6 ÷ 100（折成中品）。
 * 一个中品 = 100 下品，金丹晋升耗 10~30 中品，所以单张告示只给 1~8 中品，仍以打坐为主、告示为辅。
 */
export const BOARD_REWARD_MID = Object.freeze({ huntBase: 0.4, huntPerRank: 0.04, rankBase: 27, eliteMul: 4, deliverMul: 0.6, perMid: 100 });
export const BOARD_HUNT_NEED: readonly [number, number] = [3, 6];
export const BOARD_DELIVER_NEED: readonly [number, number] = [2, 5];
