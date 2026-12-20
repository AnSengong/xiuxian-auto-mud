/**
 * LOOK —— 重看眼前。**0 耗时**（口径见 ARCHITECTURE 第六节）。
 * 函数体迁移自 domain/actions.ts，逻辑一字未改。
 *
 * ============================================================================
 * ★ T-057 收口：LOOK 是**纯观察**，它产出的三类都是 **Presentation**
 * ============================================================================
 *
 * 起草这条契约的原因（用户 2026-09-22 的最后一个 P0）：
 * 修好"读者不再决定 Knowledge"之后，`look` 仍会把三条 `sys` 事件送进
 * `world_events` 并**占用自增 id** ⇒ `lastEventId()` 随"玩家看了几眼"上涨。
 * 而 `world_events.id` 会以 `FactRef{kind:'event', id}` → `sourceEventId` 的形式
 * 进入 Knowledge / Memory / **升格快照**，并参与确定性 tie-break。
 * 也就是说：**看得越多，后面真实事件的数字 id 就越往后推** ——
 * 这是最后一条 "observer → authoritative history" 耦合。
 *
 * ## 契约（写死在这里，由 `tests/lod.test.ts` 的 A/B 用例钉着）
 *
 * | LOOK 不得做 | 依据 |
 * |---|---|
 * | 占 `world_events.id` / 进权威事件序列 | 否则后续真实事件 id 被平移 |
 * | 进 Rumor / Relation / Observation / Knowledge / Memory / Promotion | 只看一眼不该让人记住什么 |
 * | 推进 lifecycle / spawn / `world.tick` / `evolutionSeq` | 它不是世界演化 |
 *
 * | LOOK 可以做 | 落点 |
 * |---|---|
 * | 返回地点描述 / 环境白描 / 「在此之人」 | 客户端响应 |
 * | 写**独立** presentation 通道（自己的 `pid`） | `game/presentation.ts` + `psince` / `presentationCursor` |
 *
 * ## 分类依据是**动作语义**，不是 `audience`
 *
 * 判据是"这个 Action 有没有改变世界"。`look` 没有（它只读取当前地点的描述），
 * 所以整条动作的事件都是展示；而同样常被写成 `audience:'self'` 的
 * **私密 `say` / `talk` 台词**是真实交互（当事人真的说了话、真的在场），
 * 它们**保持 authoritative** —— 一刀切按 `audience` 分类会把这些一起切掉。
 *
 * ## 将来若有真正的"查看/搜查"行为
 *
 * `search` / `inspect` / `investigate` 这类会**改变世界**（翻动、发现、留下痕迹）的语义，
 * 应当另定义 Action/Event（走权威序列），**不要**让普通 `look` 承担它。
 */
import type { GameEvent, GameState } from '../types.ts';
import { LOCATIONS } from '../world-data.ts';
import { text } from '../ai.ts';
import { npcDefsAt } from '../npc-registry.ts';
import { locationTraceOf } from '../incident.ts';
import { registerAction } from '../action-kernel.ts';

function doLook(state: GameState, events: GameEvent[]): void {
  const p = state.player;
  const l = LOCATIONS[p.loc]!;
  /* 每一条都标 `presentation` —— 分流点在 `runtime.persistBatch`（落库之前），
     所以它们**从不**进 `world_events`、**从不**占号、**从不**参与任何权威派生。 */
  events.push({ t: 'sys', text: '【' + l.name + '】' + l.desc, loc: p.loc, actor: p.id, presentation: true });
  /* ★ T-117：地点痕迹（与 move 同一个读口；只给本人看 —— 了结者看到的那句带"你"） */
  const trace = locationTraceOf(state.world, p.loc, p.id);
  if (trace) events.push({ t: 'sys', text: trace, loc: p.loc, actor: p.id, audience: 'self', presentation: true });
  events.push({ t: 'sys', text: text('look', { loc: p.loc, player: p }), loc: p.loc, actor: p.id, presentation: true });

  /* 名字一律经注册表解析（T-071）：静态表之外的人也要出现在「在此之人」里，
     而不是在解析静态表那一步崩掉。 */
  const here = npcDefsAt(state.world, p.loc);
  if (here.length) {
    events.push({
      t: 'sys',
      text: '在此之人：' + here.map((d) => d.name).join('、'),
      loc: p.loc, actor: p.id, presentation: true
    });
  }
}

registerAction('look', doLook);
