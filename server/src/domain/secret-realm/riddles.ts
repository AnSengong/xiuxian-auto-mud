/**
 * ★ C2-89 秘境解谜节点的题库（纯数据 + 纯函数；入境掷定一题，作答一次）。
 *
 * 题库 = 三类拼起来，每处秘境 ≥ 30 题（AnSen：随机池 ≥ 30 变体）：
 *   ① 五行生克（闭集事实组合生成，10 题）；
 *   ② 通用修行常识（手写 16 题，只讲世界常识，不剧透第二章底牌）；
 *   ③ 灵物辨识（由各秘境简报里材料的 desc 自动出题 —— 加一处秘境、加一样材料，题库自己变大）；
 *   ④ 简报自带的题（`RealmBrief.riddles`，人或 AI 写，过 validate）。
 * 只出题、不发功法；奖励在 instance.ts 掷定（材料 / 灵石 / 本秘境的筑基线索）。
 */
import type { RiddleDef } from './types.ts';

const ELEMENTS = ['金', '木', '水', '火', '土'] as const;
/** 相生：金生水、水生木、木生火、火生土、土生金；相克：金克木、木克土、土克水、水克火、火克金 */
const SHENG: Readonly<Record<string, string>> = { 金: '水', 水: '木', 木: '火', 火: '土', 土: '金' };
const KE: Readonly<Record<string, string>> = { 金: '木', 木: '土', 土: '水', 水: '火', 火: '金' };

/** 正确项 + 两个确定性的干扰项（从五行里按固定偏移取，避开正确项与题面） */
function elementOptions(subject: string, answer: string): string[] {
  const others = ELEMENTS.filter((e) => e !== answer && e !== subject);
  return [answer, others[0]!, others[2] ?? others[1]!];
}

export const WUXING_RIDDLES: readonly RiddleDef[] = ELEMENTS.flatMap((e) => [
  { q: '石壁上刻着一行古篆：「' + e + '生何物？」', options: elementOptions(e, SHENG[e]!), answer: 0 },
  { q: '石门上五个凹槽排成一圈，其中一行小字问：「' + e + '克何物？」', options: elementOptions(e, KE[e]!), answer: 0 }
]);

export const GENERIC_RIDDLES: readonly RiddleDef[] = [
  { q: '石碑问：「炼气圆满，下一境是？」', options: ['筑基', '金丹', '元婴'], answer: 0 },
  { q: '石碑问：「结成金丹之后，再往上是哪一境？」', options: ['元婴', '筑基', '炼气'], answer: 0 },
  { q: '壁画上一个打坐的人，手指着自己身上一处。题字：「气聚于何处？」', options: ['脐下丹田', '眉心', '掌心'], answer: 0 },
  { q: '石上刻问：「所谓灵根，说的是什么？」', options: ['天生亲近灵气的资质', '一种功法的名字', '丹药的品级'], answer: 0 },
  { q: '石上刻问：「气在经脉里走完一圈，叫作什么？」', options: ['一个周天', '一个时辰', '一次吐纳'], answer: 0 },
  { q: '丹炉残壁上刻着：「炼丹最忌何事？」', options: ['火候失控', '药材太多', '夜里开炉'], answer: 0 },
  { q: '石台上摆着三样笔墨，题字：「画符以何为上？」', options: ['朱砂', '松烟墨', '锅底灰'], answer: 0 },
  { q: '石刻问：「修士口中的『瓶颈』是什么？」', options: ['境界将破未破的那道关口', '装丹药的瓷瓶', '山间的隘口'], answer: 0 },
  { q: '石刻问：「心魔最常在什么时候找上门？」', options: ['冲关破境之时', '用饭之时', '赶路之时'], answer: 0 },
  { q: '石刻问：「妖兽体内凝成的那颗精华叫什么？」', options: ['妖丹', '舍利', '灵石'], answer: 0 },
  { q: '三块灵石摆在石台上，题字：「成色由低到高，当如何排？」', options: ['下品、中品、上品', '上品、中品、下品', '中品、下品、上品'], answer: 0 },
  { q: '地上刻着一座残阵，中央空着一块。题字：「阵法运转的枢纽叫什么？」', options: ['阵眼', '阵脚', '阵旗'], answer: 0 },
  { q: '石刻问：「洗髓，洗去的是什么？」', options: ['筋骨里的杂质', '身上的尘土', '兵器上的锈'], answer: 0 },
  { q: '石刻问：「修士多在哪一境之后，才能御器而行？」', options: ['筑基', '炼气一层', '尚未入道'], answer: 0 },
  { q: '石刻问：「打坐吐纳，第一要紧的是什么？」', options: ['静心', '服丹', '握剑'], answer: 0 },
  { q: '石刻问：「灵气稀薄之地，修行会怎样？」', options: ['事倍功半', '一日千里', '与别处无异'], answer: 0 }
];

/** 灵物辨识：「{desc}——这是？」正确项 + 两个确定性的干扰项（同表里相邻的两样） */
export function itemRiddles(items: ReadonlyArray<{ name: string; desc: string }>): RiddleDef[] {
  if (items.length < 3) return [];
  return items.map((it, i) => ({
    q: '石龛里供着一样东西，旁边只刻着一句：「' + it.desc + '」——这是何物？',
    options: [it.name, items[(i + 1) % items.length]!.name, items[(i + 2) % items.length]!.name],
    answer: 0
  }));
}

/** 题目自检（简报自带的题、生成的题都过这一道） */
export function riddleProblems(r: RiddleDef): string[] {
  const out: string[] = [];
  if (typeof r.q !== 'string' || !r.q.trim() || r.q.length > 160) out.push('题面须是 1~160 字');
  if (!Array.isArray(r.options) || r.options.length < 2 || r.options.length > 4 || r.options.some((o) => typeof o !== 'string' || !o.trim() || o.length > 30)) out.push('选项须是 2~4 个、每个 1~30 字');
  else if (new Set(r.options).size !== r.options.length) out.push('选项不能重复');
  if (!Number.isInteger(r.answer) || r.answer < 0 || r.answer >= (r.options?.length ?? 0)) out.push('answer 须指向一个选项');
  return out;
}
