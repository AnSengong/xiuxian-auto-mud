/**
 * ★ T-167：角色名的**形状规则**（唯一出处）—— 纯函数、可单测。
 *
 * 用户口径（2026-10-01）：「名字能自己输入吗？」—— 能，但名字要**对得上号**：
 *   ① 长度 2~8 字（一个汉字、一个字母、一个数字各算一字）；
 *   ② 字符集只收：中文 / 英文字母 / 数字 / `·`（复姓或洋名的间隔号）；
 *   ③ 空白（含全角空格）、控制字符、其余标点**一律不收** ——
 *      名字会进事件流、聊天、快照与"附近玩家"列表，形状先收紧比事后过滤便宜。
 *
 * ⚠️ 这里**只挡形状**，不查重："有没有人用过"是 IO（`player-repo.isNameTaken`），
 *    与形状校验分成两层（domain 无 IO 的既有纪律）。
 * ⚠️ 也**不做敏感词库**：内网 ≤10 人，且名字会被同伴当面看见（社会性约束够用）；
 *    真要做词库是另一件事，得单独立项（登记在 D-188）。
 */

/** 长度上下限（按"字"计：汉字 / 字母 / 数字各 1） */
export const NAME_MIN = 2;
export const NAME_MAX = 8;

/**
 * 规范化：去首尾空白 + 把**全角空格**（U+3000）也去掉。
 * 只做这两件事 —— 名字**不**做大小写折叠（"Li" 与 "li" 是两个名字，同世界可共存）。
 */
export function normalizeName(raw: string): string {
  return raw.replace(/\u3000/g, ' ').trim();
}

/** 允许的字符：CJK 汉字 · 英文字母 · 数字 · 间隔号 */
const NAME_RE = /^[\u4e00-\u9fffA-Za-z0-9·]+$/;

export function isValidName(raw: string): boolean {
  const n = normalizeName(raw);
  if (n.length < NAME_MIN || n.length > NAME_MAX) return false;
  return NAME_RE.test(n);
}
