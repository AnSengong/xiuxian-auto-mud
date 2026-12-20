/**
 * ★ **C2-63 愿望线（规则层）** —— 三条线各绑一位同门（宗门配置给），炼气一 / 二 / 三层各一个节点，
 * 每个节点是一个场景 + 三个带代价的选项（内容在 `data/wishline.ts`）。
 *
 * ## 为什么走「交谈选项」而不是新动作
 * 第一章问心已经证明这条通道可用：`talk` 动作 + `name` 前缀（`chapter:`/`wishline:`）+
 * `snapshot.chapterTalks` 一行一个按钮 —— **前端零改动**，且归属、在场、代价文案全在服务端。
 * 本模块与 `chapter1.handleChapterTalk` 同形：`undefined` = 不是我的（回落普通交谈）、
 * `false` = 拦下并说明、`true` = 完成（由 `actions/talk.ts` 统一 `afterAction`）。
 *
 * ## 四条纪律
 *   1. **归属先判、再谈别的**：`name` 里的节点必须真的绑在这名 NPC 身上（客户端伪造 ⇒ 回落普通交谈，
 *      与 T-151 同口径），然后才校验「是不是该轮到它了」（按序 + 境界）。
 *   2. **先校验后执行**：四个代价（精力 / 灵石 / 贡献 / 物品）全部先判能不能付，
 *      任一不足 ⇒ 整条拒绝、**零副作用**（不写 wishline、不扣任何东西）。
 *   3. **代价的唯一出处是数据表**：精力按次一次性扣（设计稿「连续几天精力 −」的折算），
 *      不经过 `STAMINA_COST`（那张表按 action 类型静态查，表达不了"按选项不同"）。
 *   4. **关系只经结构化字段**：结果事件带 `relationNote`（`relations.classify` 的新分支，
 *      仿 `nightWake` / `noticeDebunked`），不解析文案、不直接写关系轴。
 *
 * 回响（同门下次见面提的那件事）在 `wishline-echo.ts`（轻量、只读，供 `sect-peer-display` 用）。
 */
import type { GameEvent, GameState, Player, WorldState } from './types.ts';
import type { SectConfig } from './data/sects.ts';
import { WISHLINE_NODES, WISHLINE_RECALL, WISHLINE_LINE_LABEL, wishlineNodeDef, type WishlineChoiceDef, type WishlineNodeDef, type WishlineRelationNote } from './data/wishline.ts';
import { playerSectConfig } from './sect-economy.ts';
import { sectSpirit } from './sect-world-effects.ts';
import { npcDefOf } from './npc-registry.ts';
import { gainCult, itemCount, removeItem } from './store.ts';
import { spendStamina, staminaOf } from './stamina.ts';
import { canChangeStones, changeStones } from './stone-wallet.ts';
import { beginContributionAction, contributionBalances, spend } from './sect-contribution.ts';
import { grantPlayerKnowledge, playerKnowledgeEntry } from './mainline.ts';
import { martialXpOf, raiseMartialXp } from './chapter1.ts';
import { chapterClueRefusal, rememberChapterClue, handleChapterClueReview, bindChapterClueOrigin } from './chapter-clues.ts';

type WishlineLine = 'guard' | 'see' | 'path';
const LINES: readonly WishlineLine[] = ['guard', 'see', 'path'];

/** 「灵气已薄」的门槛：与 `data/chapter2-world.ts` 的第一档阈值同值（< 50 = 青云山灵气渐薄） */
const SPIRIT_THIN_AT = 50;
/** 线索知识的置信度（0~1；玩家亲眼所见、亲自经手 ⇒ 与 NpcKnowledge 来源基线里的「亲眼 0.9」同源） */
const CLUE_CONFIDENCE = 0.9;

/** `snapshot.chapterTalks` 的行（与 `chapter1.chapterTalkView` 同形；前端按 npcId 过滤后渲染） */
export interface WishlineTalkRow {
  npcId: string; name: string; label: string; line: string; submission: boolean;
  canTalk: boolean; reason: string; costLabel: string; detail: string;
}

/** 绑在这名 NPC 身上的线（没有 ⇒ undefined） */
function lineBoundTo(cfg: SectConfig | undefined, npcId: string): WishlineLine | undefined {
  const link = cfg?.wishline;
  if (!link) return undefined;
  return LINES.find((line) => link[line] === npcId);
}

/** 这条线已选了几节（= 下一个节点的序号 - 1；解析器保证元素 ∈ {1,2,3} 且 ≤ 3） */
function pickedOf(p: Player, line: WishlineLine): Array<1 | 2 | 3> {
  const raw = p.flags.chapter2?.wishline?.[line];
  return Array.isArray(raw) ? [...raw] : [];
}

export function wishlineSceneFor(w: WorldState,id: string,node: WishlineNodeDef): string {
  return node.sceneAfterGrowth && (npcDefOf(w,id)?.realm ?? 0)>3 ? node.sceneAfterGrowth : node.scene;
}

function nodesOfLine(line: WishlineLine): WishlineNodeDef[] {
  return WISHLINE_NODES.filter((n) => n.line === line).slice().sort((a, b) => a.node - b.node);
}

/**
 * 这名同门此刻要向玩家开的下一个节点（没有 ⇒ null）。
 * 判据：他绑着某条线 · 该线按序的下一节存在 · 玩家境界 ≥ 节点所需层 · 同门本人还在场上没散。
 */
export function wishlineNextNodeFor(p: Player, w: WorldState, npcId: string): WishlineNodeDef | null {
  const cfg = playerSectConfig(p);
  const line = lineBoundTo(cfg, npcId);
  if (!line || !cfg) return null;
  const st = w.npc[npcId];
  if (!st || st.departed || !npcDefOf(w, npcId)) return null;
  const next = nodesOfLine(line)[pickedOf(p, line).length];
  if (!next || p.realm < next.realm) return null;
  return next;
}

/** 「灵气已薄」此刻成立吗（`needs: 'spiritThin'` 的判据；未配置本宗变量 ⇒ 不成立） */
function spiritThinNow(w: WorldState, cfg: SectConfig): boolean {
  const v = sectSpirit(w, cfg.id);
  return v !== undefined && v < SPIRIT_THIN_AT;
}

/** 这条选项为什么不能点（空串 = 可以点）。**与执行端共用同一份判据**。 */
export function wishlineChoiceRefusal(p: Player, w: WorldState, node: WishlineNodeDef, choice: WishlineChoiceDef, now?: number): string {
  const cfg = playerSectConfig(p);
  if (!cfg) return '你还没入宗。';
  const cost = choice.cost;
  if (choice.factId) {
    const reason = chapterClueRefusal(p, choice.factId); if (reason) return reason;
    const npcId = cfg.wishline?.[node.line], st = npcId && w.npc[npcId];
    if (!st || st.departed || st.loc !== p.loc) return '须与这位同门当面核实线索。';
  }
  if (choice.needs === 'spiritThin' && !spiritThinNow(w, cfg)) return '灵气还没薄到看得出来——说了他也不信。';
  if (cost.stamina && now !== undefined && staminaOf(p, now) < cost.stamina) return '精力不济，先歇一歇。';
  if (cost.stones && !canChangeStones(p, { low: -cost.stones })) return '身上的灵石不够。';
  if (cost.contribution) {
    const bal = contributionBalances(p);
    if (!bal || bal.available < cost.contribution) return '可用贡献不够。';
  }
  if (cost.item && itemCount(p, cost.item) < 1) return '身上没有' + cost.item + '。';
  return '';
}

/**
 * 「可办之事」里的愿望线选项（每个节点三行 = 三个选项；服务端拼好代价与原因）。
 * 只在**该同门与玩家同处一地**、且他名下还有待触发节点时产出。
 */
export function wishlineTalkView(p: Player, w: WorldState, now?: number): WishlineTalkRow[] {
  const cfg = playerSectConfig(p);
  if (!cfg?.wishline) return [];
  const rows: WishlineTalkRow[] = [];
  for (const line of LINES) {
    const npcId = cfg.wishline[line];
    if (!npcId) continue;
    const st = w.npc[npcId];
    if (!st || st.departed || st.loc !== p.loc) continue;
    const node = wishlineNextNodeFor(p, w, npcId);
    if (!node) continue;
    const firstLine = wishlineSceneFor(w,npcId,node).split('\n')[0]!;
    node.choices.forEach((choice, i) => {
      const reason = wishlineChoiceRefusal(p, w, node, choice, now);
      rows.push({
        npcId, name: 'wishline:' + node.key + ':' + (i + 1),
        label: '【' + node.title + '】' + choice.label,
        line: WISHLINE_LINE_LABEL[line], submission: false,
        canTalk: !reason, reason, costLabel: choice.costLabel, detail: firstLine
      });
    });
  }
  return rows;
}

/** `others` 的寻址：`role:<职责键>` / `cast:<卡司键>` → 本宗实际 npcId（解析不到 ⇒ undefined，跳过） */
function resolveOther(cfg: SectConfig, who: string): string | undefined {
  if (who.startsWith('role:')) {
    const key = who.slice(5) as keyof SectConfig['roles'];
    return cfg.roles[key];
  }
  if (who.startsWith('cast:')) {
    const castKey = who.slice(5);
    return cfg.publicCast?.find((b) => b.castKey === castKey)?.npcId;
  }
  return undefined;
}

/**
 * 愿望线的一个选择（`talk` 的 `name = wishline:<nodeKey>:<choice>`）。
 *
 * 返回契约与 `chapter1.handleChapterTalk` 逐条一致：
 *   `undefined` = 不是本模块的事（前缀不对 / 节点不在闭集 / 不绑这名 NPC）⇒ **回落普通交谈**；
 *   `false` = 是本人的事、只是条件不满足（没轮到 / 代价不够）⇒ 拦下并说明；
 *   `true` = 完成（调用方 `afterAction`）。
 */
export function handleWishlineTalk(state: GameState, events: GameEvent[], id: string, name?: string): boolean | undefined {
  const review = handleChapterClueReview(state, events, id, name); if (review !== undefined) return review;
  if (typeof name !== 'string' || !name.startsWith('wishline:')) return undefined;
  const parts = name.split(':');
  const node = wishlineNodeDef(parts[1] ?? '');
  const idx = Number(parts[2]);
  if (!node || !(idx === 1 || idx === 2 || idx === 3)) return undefined;
  const p = state.player;
  const w = state.world;
  const cfg = playerSectConfig(p);
  /* 归属：这个节点必须真的绑在这名 NPC 身上，否则不是我的事（回落普通交谈） */
  if (!cfg || cfg.wishline?.[node.line] !== id) return undefined;

  const at = { loc: p.loc, actor: p.id, npcId: id, audience: 'self' as const };
  const next = wishlineNextNodeFor(p, w, id);
  if (!next || next.key !== node.key) {
    events.push({ t: 'sys', text: '这件事此刻不在案上——先把他前面说过的那些了了。', ...at });
    return false;
  }
  const choice = node.choices[idx - 1]!;
  const refusal = wishlineChoiceRefusal(p, w, node, choice, state.now);
  if (refusal) { events.push({ t: 'sys', text: refusal, ...at }); return false; }

  /* ---- ① 场景回放：点击后才重述这个节点的来由（按钮上只看得到首句） ---- */
  events.push({ t: 'sys', text: '【' + node.title + '】\n' + wishlineSceneFor(w,id,node), ...at, chapterScene: true });

  /* ---- ② 记录选择（每线按序，最多三节；容器形状见 chapter2.parseChapter2） ---- */
  const chapter2 = (p.flags.chapter2 ??= {});
  bindChapterClueOrigin(p);
  const wl = (chapter2.wishline ??= {});
  const picked = pickedOf(p, node.line);
  picked.push(idx as 1 | 2 | 3);
  wl[node.line] = picked.slice(0, 3);

  /* ---- ③ 代价（先校验后执行，见 wishlineChoiceRefusal；这里是执行） ---- */
  const cost = choice.cost;
  if (cost.stamina && state.now !== undefined) spendStamina(p, cost.stamina, state.now);
  if (cost.stones) changeStones(p, { low: -cost.stones });
  if (cost.contribution) spend(beginContributionAction(p, events), 'wish_choice', cost.contribution, 'wishline:' + node.key + ':' + idx);
  if (cost.item) removeItem(p, cost.item, 1);

  /* ---- ④ 结果叙述（关系增量挂在这一条上：结构化字段，不解析文案） ---- */
  events.push({
    t: 'epic', text: choice.scene, ...at, memo: true,
    ...(choice.relation ? { relationNote: relationNoteOf(choice.relation) } : {})
  });

  /* ---- ⑤ 连带（对其他人的关系；解析不到就跳过，绝不落到错的人头上） ---- */
  for (const other of choice.others ?? []) {
    const otherId = resolveOther(cfg, other.who);
    if (!otherId || otherId === id) continue;
    events.push({ t: 'sys', text: other.text, loc: p.loc, actor: p.id, npcId: otherId, audience: 'self', relationNote: relationNoteOf(other.note) });
  }

  /* ---- ⑥ 对练所得（学过守身三式 ⇒ 熟练；没学过 ⇒ 一点修为） ---- */
  if (cost.martialXp) {
    const before = martialXpOf(p);
    raiseMartialXp(p, cost.martialXp);
    const gained = martialXpOf(p) - before;
    if (gained > 0) events.push({ t: 'good', text: '守身三式 熟练 +' + gained, ...at });
    else if (cost.cult) { gainCult(p, cost.cult); events.push({ t: 'good', text: '对练中若有所悟：修为 +' + cost.cult, ...at }); }
  } else if (cost.cult) {
    gainCult(p, cost.cult);
    events.push({ t: 'good', text: '修为 +' + cost.cult, ...at });
  }

  /* ---- ⑦ 普通知识保持24上限；真实选择事件在同事务另存有限获知凭据 ---- */
  if (choice.factId) {
    const granted = grantPlayerKnowledge(p, playerKnowledgeEntry(choice.factId, '你亲眼所见，亲自经手。', CLUE_CONFIDENCE, w.tick), w.tick);
    const receipt: GameEvent = { t: 'epic', text: granted.rejected.includes('max_reached') ? '见闻簿已满；这条线索仍单独记在宗门见闻中。' : '（这件事，你记下了，线索已留存。）', ...at, memo: true };
    rememberChapterClue(state, receipt, choice.factId, 'choice'); events.push(receipt);
  }

  /* ---- ⑧ 与问心愿望相同的线：第三节末尾多一句呼应（设计稿原文） ---- */
  if (node.node === 3 && p.flags.chapter1?.wish === node.line) {
    const speaker = npcDefOf(w, id)?.name;
    events.push({ t: 'say', text: WISHLINE_RECALL[node.line], ...(speaker ? { speaker } : {}), ...at, memo: true });
  }
  return true;
}

/** 数据表的 relation 形状 → 事件上的结构化字段（只带非零轴） */
function relationNoteOf(r: WishlineRelationNote): NonNullable<GameEvent['relationNote']> {
  const dims: { familiarity?: number; trust?: number; affinity?: number } = {};
  if (r.familiarity) dims.familiarity = r.familiarity;
  if (r.trust) dims.trust = r.trust;
  if (r.affinity) dims.affinity = r.affinity;
  return { dims, score: r.score, what: r.what, ...(r.layer ? { layer: r.layer } : {}) };
}
