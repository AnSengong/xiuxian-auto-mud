/**
 * HUNT —— 野外狩猎（撞上就打）。**1 耗时**。
 *
 * T-018 之后本文件只剩「把关 + 挑一头 + 交给结算」三件事：
 *   回合循环、命中、伤害、掉落全部搬到 `combat.ts`（结算）与
 *   `actions/fight.ts` 的 `runEncounter()`（渲染 + 奖励）。
 *
 * 为什么 hunt 与 fight 必须共用一套：
 *   此前 hunt 里是一段 6 回合的结算循环，若 fight 再写一份，
 *   同一头野物在两处会有两种手感 —— 而数值漂移正是本项目最不想再踩的坑
 *   （`gainCult` 单一入口、`atkOf` 全背包累加都是同一类）。
 *
 * 与 T-018 之前的差别（如实记录，不假装零变化）：
 *   1. 逐回合不再只有一句"反扑，你受了 N 点伤"，而是拆成
 *      `combat_hit`（谁出了手、中没中）+ `damage`（掉多少血）两条 —— 这是 PRD §16 的语义事件。
 *   2. 玩家伤重（气血低于上限三成）时出手会发飘（命中率 85%）——
 *      旧实现是必然命中。野物仍必然反击命中，手感不变。
 *   3. 伤害公式、浮动区间、修为/掉落/灵石概率**一字未改**。
 *      ⚠️ 2026-09-26（T-114）：**回合上限取消了** —— 野物遭遇打到分出结果为止
 *      （`combat.SAFETY_ROUND_CAP` 只是停机保证），见 `actions/fight.runEncounter` 的入口口径表。
 *   把关拒绝（地点不符 / 伤重）依旧**不推进世界时间**。
 */
import type { GameEvent, GameState } from '../types.ts';
import { pick } from '../store.ts';
import { afterAction, registerAction } from '../action-kernel.ts';
import { huntPoolAt, huntElitesAt, huntableHere, beginEncounter } from './fight.ts';
import { threatOf } from '../combat.ts';
import { pgxRegisteredEnemy } from '../post-golden-content.ts';
import { ELITE_SIGHT_CHANCE } from '../data/enemy-tiers.ts';
import { ZONE_HUNT_LINES } from '../data/zone-flavor.ts';
import { BASE_MAP_PLACEMENTS } from '../data/map-groups.ts';

function doHunt(state: GameState, events: GameEvent[]): void {
  const p = state.player;
  const at = { loc: p.loc, actor: p.id };

  if (!huntableHere(state)) {
    events.push({ t: 'sys', text: '这地方没什么可猎的。', ...at });
    return;
  }
  if (p.hp < 12) {
    events.push({ t: 'bad', text: '你伤成这样，出去就是送死。先歇一歇再走。', ...at });
    return;
  }

  /* ★ D-295：本区配了专属开场句就用本区的（zone-flavor.ts；此刻全空 ⇒ 与原来逐字相同、不多掷骰） */
  const zone = BASE_MAP_PLACEMENTS.find((x) => x.locationId === p.loc)?.zone;
  const zoneLines = zone ? ZONE_HUNT_LINES[zone] : undefined;
  events.push({ t: 'sys', text: zoneLines?.length ? pick(zoneLines) : '你按住剑柄，往林子深处走了几步。', ...at });

  /*
   * ★ **M7-04：池子按地点过滤** —— 撞上什么，取决于你站在哪。
   * 顺序仍按 `BEASTS` 的数组顺序 ⇒ 旧地点的池子逐字节不变（parity 的根据）。
   */
  const pool = huntPoolAt(p.loc, state.world);
  /*
   * ★ C2-25a / D-290：**精英小概率撞见** —— 不直接开打，先预告、列进此地可出手（离开即散），由玩家自己决定。
   * 只在此地真有游荡精英时才多掷这一次 ⇒ 第一章地点（没有精英）的随机流不变。
   */
  const elites = huntElitesAt(p.loc);
  if (elites.length && (!pool.length || Math.random() < ELITE_SIGHT_CHANCE)) {
    const e = pick(elites);
    /*
     * ★ 防御（`huntElitesAt` 可能给出含空洞的列表 —— 800 轮随机行动实测撞到过
     *   `Cannot read properties of undefined (reading 'name')`）：取不到那位精英就
     *   **照常落到下面的普通遭遇**，而不是在这儿崩掉。
     *
     * ⚠️ 掷骰次数**一个都没改**（`Math.random()` 仍在这一行且只掷一次）——
     *    随机流与修复前逐次相同，第一章的既有轨迹不受影响。
     */
    if (e) {
      p.flags.eliteSight = { key: e.key, loc: p.loc };
      events.push({ t: 'bad', text: '你察觉到一股不同寻常的气息 —— 是' + e.name + '（精英）。它还没发现你。打不打，你自己拿主意；走开就算了。', ...at, memo: true });
      afterAction(state, events, 1);
      return;
    }
  }
  /*
   * ★ 防御：`huntableHere` 判的是"这地方**能不能**猎"（是不是野外），
   * **不判"有没有野物"** —— 于是"野外但此刻空池"时 `pick(pool)` 会是 `undefined`，
   * 往下走就崩在 `beginEncounter` 里（800 轮随机行动实测撞到过）。
   * 这里给一句明白话并**不推进世界时间**（与上面 `huntableHere` 那一支同口径）。
   *
   * ⚠️ 掷骰次数**一个都没改**：空池时上面那个 `Math.random()` 要么没掷（`elites` 为空），
   *    要么已由精英分支消费掉 ⇒ 第一章的既有随机轨迹逐次不变。
   */
  if (!pool.length) {
    events.push({ t: 'sys', text: '你在林子里转了一圈，这会儿什么也没撞见。', ...at });
    return;
  }
  /*
   * ★ D-COMBAT-DEPTH-01：新号首战（flags.battleTeach）不抽「凶险」对手 —— 推演 S6：空手凡人遇成精野猪，
   * 任何打法胜率都是 0、一键也要逃（死亡 11%）；首战的目的是学读招，不是逃命。池子里全是凶险时照旧，不让首战空转。
   * 只有真实建号才有这个标记；老档 / 夹具池子不变，掷骰次数也是同一个 pick。
   */
  const safe=p.flags.battleTeach===true?pool.filter(b=>threatOf(p,b)!=='凶险'):pool;
  const beast=pick(safe.length?safe:pool),firstEncounterEvent=events.length;
  beginEncounter(state, events, beast, 'hunt');
  if(pgxRegisteredEnemy(beast.key)&&!events.slice(firstEncounterEvent).some(e=>e.t==='combat_start'))return;
  afterAction(state, events, 1);
}

registerAction('hunt', doHunt);
