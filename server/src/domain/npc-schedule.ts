import { isEscorted } from './escort.ts';
/**
 * ★ T-193 / D-212：**NPC 作息**（AnSen 2026-10-02：「NPC 也会有作息的」→ 夜里 3 个时辰 · 铁匠铺也敲门照卖 ·
 * 叫醒时他对你的好感减一点点，减得比较低）。规则层，零 LLM。
 *
 * ```
 * 世界时辰（不是真实时间）：子、丑、寅 = 夜（≈ 7.5 分钟真实时间）
 *   夜里不在落脚点的 ⇒ 先走回去（npc-move 的回程分支）
 *   夜里在落脚点的 ⇒ 睡下：不走动 · 不做本职 · 不上 NPC 之间的戏 · 不参与传话 · 不发新委托
 *   玩家来交谈 / 买卖 / 章内选项 ⇒ 叫醒：「你敲门，他披衣出来」+ 一句抱怨；事情照办（主线不卡）
 *     每晚第一次叫醒 ⇒ 关系规则记一笔亲近 −1（`nightWake` 批内字段 → relations.classify）
 * ```
 *
 * 四条边界：
 *   ① **不存状态**：睡没睡由「开关 + 时辰 + 这个人 + 他在不在落脚点」当场算；玩家侧只记「今晚叫醒过谁」（flags.life.woke）；
 *   ② **开关是世界的**（`WorldState.npcSchedule`，装配层注入、不落库、`newWorld()` 不预置）⇒ parity / 纯领域测试零影响；
 *   ③ **不掷 Math.random**：抱怨挑哪句取 `lod.draw` 哈希；
 *   ④ 不睡的人：李慕白（因果线）· 宗门三人（山门值夜）· 周大眼（夜里守套子）· 随机路人（过客）。
 */
import type { GameEvent, GameState, Player, WorldState } from './types.ts';
import { LOCATIONS } from './world-data.ts';
import { npcDefOf, staticNpcDef } from './npc-registry.ts';
import { draw } from './lod.ts';
import { npcDutyOf } from './sect-duty-schedule.ts';
import { isLivingNpcPluginEnabled } from './living-npc/contracts.ts';

/** 夜里的时辰（子 = 0、丑 = 1、寅 = 2） */
export const NIGHT_HOURS: readonly number[] = [0, 1, 2];
/** 夜里不睡的人 */
export const NEVER_SLEEP: ReadonlySet<string> = new Set([
  'limubai', 'yinjie_dizi', 'kaohe_zhishi', 'kaohe_zhanglao', 'zhoudatyan'
]);

/** 叫醒时的旁白（`{name}` = 他的名字） */
export const WAKE_NARRATION = [
  '你在门外低唤两声，{name}披衣而出，眉间还带着睡意。',
  '门轴吱呀一响，{name}揉着眼睛探出身来。',
  '你叩了好一阵门，{name}才趿着鞋、举着油灯出来。'
] as const;
/** 被叫醒时的抱怨（他说的话） */
export const WAKE_GRUMBLE = [
  '"夜半三更的……何事？"',
  '"谁？……哦，是你。有话快说。"',
  '"这个时辰叩门，八成不是好事。"'
] as const;

/** 现在是不是夜里（开关没开 ⇒ 恒 false） */
export function isNight(w: WorldState): boolean {
  return w.npcSchedule === true && NIGHT_HOURS.includes(w.hour);
}

/** 这个人有没有作息（固定卡司；开启 dynamic_parity 插件后，动态落户的持久活人同样作息） */
export function keepsHours(id: string, w?: WorldState): boolean {
  if (NEVER_SLEEP.has(id)) return false;
  if (staticNpcDef(id) !== null) return true;
  if (w && isLivingNpcPluginEnabled(w, 'dynamic_parity')) {
    const def = npcDefOf(w, id);
    return !!def && def.persistence === 'persistent' && def.tier < 3;
  }
  return false;
}

/** 他的落脚点（有归属地用归属地，否则用开局所在） */
export function restPlaceOf(w: WorldState, id: string): string | undefined {
  const duty=npcDutyOf(w,id);if(duty)return duty.rest;
  const def = npcDefOf(w, id);
  return def ? (def.home ?? def.loc) : undefined;
}

/** 夜里还在外面、该往回走了 */
export function headingHome(w: WorldState, id: string): boolean {
  if(isEscorted(w,id) || npcDutyOf(w,id)?.onDuty)return false;
  if (!isNight(w) || !keepsHours(id, w)) return false;
  const st = w.npc[id];
  return !!st && !st.departed && st.loc !== restPlaceOf(w, id);
}

/** 他此刻睡下了没有（夜里 · 有作息 · 人在落脚点） */
export function isAsleep(w: WorldState, id: string): boolean {
  if(isEscorted(w,id) || npcDutyOf(w,id)?.onDuty)return false;
  if (!isNight(w) || !keepsHours(id, w)) return false;
  const st = w.npc[id];
  return !!st && !st.departed && st.loc === restPlaceOf(w, id);
}

/**
 * 玩家找上睡着的他（交谈 / 买卖 / 章内选项）⇒ 把他叫醒。今晚第一次叫醒 ⇒ 返回他那句抱怨；否则 `null`。
 *
 * 今晚第一次：旁白 + 他一句抱怨，旁白带 `nightWake`（关系规则据此记亲近 −1），记下「今晚叫醒过他」；
 * 同一晚再来：不再念叨、不再扣（他已经醒着了）。他没睡 ⇒ 什么都不做。
 *
 * `deferGrumble`：交谈时由调用方把抱怨放进「开场招呼」那一格（初见的外貌白描之后 —— T-177「先看见人，再听他说话」）；
 * 买卖 / 章内选项没有那一格，抱怨当场说。
 */
export function wakeIfAsleep(state: GameState, events: GameEvent[], id: string, opts: { deferGrumble?: boolean } = {}): string | null {
  const w = state.world;
  const p = state.player;
  if (!isAsleep(w, id)) return null;
  const life = p.flags.life ?? {};
  if (life.woke?.[id] === w.day) return null;
  const def = npcDefOf(w, id);
  if (!def) return null;
  const pick = (pool: readonly string[], purpose: string): string =>
    pool[Math.min(pool.length - 1, Math.floor(draw(w, 'world-event', id + '|' + p.id, w.day, purpose) * pool.length))]!;
  events.push({
    t: 'sys', text: pick(WAKE_NARRATION, 'wake-nar').replace('{name}', def.name),
    loc: p.loc, actor: p.id, audience: 'self', npcId: id, nightWake: true
  });
  const grumble = pick(WAKE_GRUMBLE, 'wake-say');
  if (opts.deferGrumble !== true) {
    events.push({ t: 'say', text: grumble, loc: p.loc, speaker: def.name, actor: p.id, audience: 'self', npcId: id });
  }
  p.flags.life = { ...life, woke: { ...(life.woke ?? {}), [id]: w.day } };
  return grumble;
}

/** 人物卡上挂的那几个字（服务端拼好，前端只摆；没睡 ⇒ undefined） */
export function restLabelOf(w: WorldState, id: string, p?: Player): string | undefined {
  if (!isAsleep(w, id)) return undefined;
  /* ★ T-197：被这名玩家叫醒过的人这一夜站在他面前 ⇒ 不再挂「睡下了」 */
  return p && wokeTonight(w, p, id) ? undefined : '睡下了';
}

/* ================= ★ T-197 / D-214：先敲门才见得到（AnSen 2026-10-02） ================= */

/** 开铺子的人睡在铺子里 ⇒「敲门」；其余的人睡在落脚点 ⇒「叫醒」 */
export const DOOR_KEEPERS: ReadonlySet<string> = new Set(['wangzhanggui', 'chenyaoshi', 'zhaotieshan']);

/** 这名玩家今晚叫醒过他没有 */
export function wokeTonight(w: WorldState, p: Player, id: string): boolean {
  return p.flags.life?.woke?.[id] === w.day;
}

/** 他睡着、而且这名玩家今晚还没叫醒过他 ⇒ 人物列表里不出现，只剩门上 / 角落里那一句 */
export function hiddenAsleep(w: WorldState, p: Player, id: string): boolean {
  return isAsleep(w, id) && !wokeTonight(w, p, id);
}

/**
 * 场景里替他出现的那一句 + 按钮字（服务端拼好，前端只摆）。`nameOf` = 这名玩家眼里他叫什么（T-198 的认人口径由调用方给）。
 */
export function doorOf(w: WorldState, id: string, nameOf: (id: string) => string): { line: string; label: string } | null {
  const place = restPlaceOf(w, id);
  const placeName = place ? (LOCATIONS[place]?.name ?? '') : '';
  if (!placeName) return null;
  return (npcDutyOf(w,id)?.wakeLabel==='敲门'||DOOR_KEEPERS.has(id))
    ? { line: placeName + '已上了门板，里头灯火俱熄，悄无声息。', label: '敲门' }
    : { line: nameOf(id) + '蜷在' + placeName + '一角，睡得正沉。', label: '叫醒' };
}
