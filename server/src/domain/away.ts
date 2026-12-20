/**
 * ★ T-182 / D-201：**「你不在时」改由服务端拼好**（LIVING-WORLD-SPEC 的 LW-01「归来见闻」）。
 *
 * 原来的卡片（T-163）全在前端：离开时往 localStorage 记一笔时辰文案，回来时比一比、再从传闻里挑 3 条。
 * 三个毛病：换设备 / 清缓存就没了；空服冻结时时辰文案不变 ⇒ 卡片根本不出；只认「传闻」，不认这段时间真发生的事。
 *
 * 现在：玩家**回来**的那一刻（\`runtime.markSeen\` 的 wasOffline 分支），服务端读他上次离开的真实时刻，
 * 把这段时间里落库的**天下事**（world 级：近况、机缘、世界日事件……）取最近几条，拼成一张卡。
 * 前端只摆这几个字符串（铁律 6），不做任何运算。
 *
 * 纯函数：不读库、不读时间（时刻由调用方注入）。
 */

/** 离开多久才值得一张卡（刷新 / 切后台 / 服务重启都远小于它） */
export const AWAY_MIN_MS = 30 * 60 * 1000;
/** 卡片里最多几件事 */
export const AWAY_MAX_ITEMS = 5;
/** 服务端留这张卡多久（玩家没点「知道了」、刷新了页面也还在；过了就收） */
export const AWAY_KEEP_MS = 30 * 60 * 1000;

export interface AwayDigest {
  /** 这次回来的标识（前端据此记「已看过」，不重复弹） */
  id: string;
  /** 「你离开了 …」 */
  gone: string;
  /** 如今的时辰文案（服务端 timeLabel 原值） */
  clock: string;
  /** 这段时间的天下事（原文，按发生先后） */
  items: string[];
}

/** 真实时长的说法（不说「时辰」—— 游戏里的时辰是世界钟，与这里的真实时间不是一回事） */
export function awayGoneLabel(ms: number): string {
  const h = ms / 3_600_000;
  if (h < 1) return '不到一个钟头';
  if (h < 24) return '约 ' + Math.round(h) + ' 个钟头';
  const d = Math.round(h / 24);
  return d >= 2 ? '约 ' + d + ' 天' : '约一天';
}

/**
 * 拼一张卡。离开不够久 ⇒ `null`（不打扰刷新页面的人）。
 * 这段时间什么都没发生，也照样给卡（「街上没传出什么新消息」本身就是一条真信息）。
 */
export function buildAwayDigest(args: {
  returnAt: number; lastSeen: number; clock: string; news: readonly string[];
}): AwayDigest | null {
  const gap = args.returnAt - args.lastSeen;
  if (!Number.isFinite(gap) || gap < AWAY_MIN_MS) return null;
  return {
    id: String(args.returnAt),
    gone: awayGoneLabel(gap),
    clock: args.clock,
    items: args.news.slice(-AWAY_MAX_ITEMS)
  };
}
