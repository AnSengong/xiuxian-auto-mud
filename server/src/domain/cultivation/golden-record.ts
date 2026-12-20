/**
 * 金丹存档记录 `flags.goldenCore`（F 设计稿 §2.2）：品质一次抽定、永久保存；与 `CultivationStage` 分开存，
 * 后者严格只认 realmId/layer。解析不通过 ⇒ undefined（调用方按「无品质」处理或拒绝，不猜）。
 */
import { isGoldenGrade, type GoldenGrade } from '../data/ch3-golden.ts';

export interface GoldenCoreRecord {
  v: 1;
  /** 金丹品质（渡劫成功时抽定，永不重抽）；尚未结丹（只有渡劫失败记录）时缺省 */
  grade?: GoldenGrade;
  /** 记录创建时的世界日（结丹成功或首次渡劫失败） */
  at: number;
  /** 最近一次渡劫 / 晋升回执（金丹不走旧的 chapter2 回执，那条校验只认筑基） */
  receipt?: { seq: number; text: string; success: boolean; at: number };
  /** 虚弱起算世界日（渡劫失败时写入；七日后自然失效） */
  weakSince?: number;
  /** 各丹已向宗门兑换的次数（键 = 凝金丹品阶或渡劫丹名；每种限兑 1 次，再兑 ×1.5） */
  exchanged?: Record<string, number>;
  /** 已向宗主报备渡劫台的世界日（渡劫台阵盘与渡劫台管事的护法以此为前提） */
  permit?: number;
  /** 当前护法预约：只在原地点、预约后三个世界日内、护法人仍在场时生效；渡劫后清除 */
  guardian?: { npcId: string; tier: 'master' | 'elder'; loc: string; day: number };
  /** 在陈药师处开炉的次数（炼制随机数的序号，只增不减） */
  crafts?: number;
  /** 渡劫失败次数（只用于叙述与统计，不影响数值） */
  failures?: number;
}
const isCount = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
export function parseGoldenRecord(raw: unknown): GoldenCoreRecord | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  if (r.v !== 1 || (r.grade !== undefined && !isGoldenGrade(r.grade)) || !isCount(r.at)) return undefined;
  let receipt: GoldenCoreRecord['receipt'];
  if (r.receipt !== undefined) {
    const q = r.receipt as Record<string, unknown> | null;
    if (!q || typeof q !== 'object' || !isCount(q.seq) || typeof q.text !== 'string' || q.text.length > 600 || typeof q.success !== 'boolean' || !isCount(q.at)) return undefined;
    receipt = { seq: q.seq, text: q.text, success: q.success, at: q.at };
  }
  if (r.weakSince !== undefined && !isCount(r.weakSince)) return undefined;
  if (r.failures !== undefined && !isCount(r.failures)) return undefined;
  if (r.crafts !== undefined && !isCount(r.crafts)) return undefined;
  if (r.permit !== undefined && !isCount(r.permit)) return undefined;
  let guardian: GoldenCoreRecord['guardian'];
  if (r.guardian !== undefined) {
    const g = r.guardian as Record<string, unknown> | null;
    if (!g || typeof g !== 'object' || typeof g.npcId !== 'string' || g.npcId.length > 64 || typeof g.loc !== 'string' || g.loc.length > 64 || (g.tier !== 'master' && g.tier !== 'elder') || !isCount(g.day)) return undefined;
    guardian = { npcId: g.npcId, tier: g.tier, loc: g.loc, day: g.day };
  }
  let exchanged: Record<string, number> | undefined;
  if (r.exchanged !== undefined) {
    if (!r.exchanged || typeof r.exchanged !== 'object' || Array.isArray(r.exchanged)) return undefined;
    exchanged = {};
    for (const [k, v] of Object.entries(r.exchanged)) { if (!isCount(v)) return undefined; exchanged[k] = v; }
  }
  return { v: 1, ...(r.grade !== undefined ? { grade: r.grade as GoldenGrade } : {}), at: r.at, ...(receipt ? { receipt } : {}), ...(r.weakSince !== undefined ? { weakSince: r.weakSince as number } : {}),
    ...(exchanged ? { exchanged } : {}), ...(r.failures !== undefined ? { failures: r.failures as number } : {}), ...(r.crafts !== undefined ? { crafts: r.crafts as number } : {}),
    ...(r.permit !== undefined ? { permit: r.permit as number } : {}), ...(guardian ? { guardian } : {}) };
}
