/**
 * C2-73 红队：模型输出的「不可见字符」清洗。
 *
 * 为什么：所有 AI 文本守卫（剧透 / 禁词 / 数字 / 实体）都是对字符串做匹配；
 * 在字与字之间塞零宽字符、软连字符、方向标记、变体选择符或组合记号，肉眼看不出，匹配全部失效
 * （实测：`雇​主​名​叫​韩​照` 能穿过剧透守卫）。
 * 在 Gateway 出口统一剥掉（含结构化输出里的字符串叶子），下游所有守卫和展示看到的都是干净文本。
 */
const INVISIBLE = /[\p{Cf}\p{Mn}\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/gu;

export const scrubInvisible = (s: string): string => s.replace(INVISIBLE, '');

/** 深度清洗：字符串叶子过 scrub，其余原样（对象 / 数组复制，不改入参） */
export function scrubDeep<T>(v: T): T {
  if (typeof v === 'string') return scrubInvisible(v) as unknown as T;
  if (Array.isArray(v)) return v.map(scrubDeep) as unknown as T;
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, scrubDeep(x)])) as T;
  return v;
}
