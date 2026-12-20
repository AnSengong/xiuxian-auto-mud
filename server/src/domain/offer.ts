import { isPeerQuest } from './sect-peer-lock.ts';
/**
 * ★ T-196 / D-216：**选择卡** —— 委托与新事不再「聊着聊着突然跳出来」，像奇遇一样先讲清是什么事、再由玩家拿主意
 * （AnSen 2026-10-02：「遇到委托时，像奇遇一样让玩家做选择；接收新任务（如【初入江湖·二】）时也应弹出相应的选择」）。
 *
 * ```
 * 三种卡（同一时间只挂一张；有奇遇没选完时不出卡）：
 *   sideline   五条支线：第二次搭话时出卡〔应下 / 再说吧〕—— 应下才开第 1 级（判据 sideAccepted）；再说吧 ⇒ 当天不再提
 *   newcomer   初入江湖：认识赵铁山时出卡〔请教护身法 / 先不急〕—— 请教 = 当场学《守身三式》（与修行页同价：精力 5）
 *   commission 动态委托：任务簿里「待接」的那一条出卡〔接下 / 婉拒〕—— 婉拒 ⇒ 静默失效（不再原样托一次）、不算失约、不扣好感
 * ```
 *
 * 前两种存在 `flags.offer`（只存「是哪件事」，文字每次从数据现取）；委托卡不存 —— 直接认任务簿里第一条「待接」的委托，
 * 快照与动作按**同一个顺序**认它。婉拒 = `declineQuest`（静默失效，不是失约）。
 * 规则层、零 AI 调用；选择本身不耗精力（学护身法除外，按学功法的价）。
 */
import type { GameEvent, GameState, Player, PlayerQuest, WorldState } from './types.ts';
import { SIDEQUEST_LINES, SIDEQUEST_ACCEPTANCE } from './data/sidequests.ts';
import { MORTAL_ART } from './data/chapter1.ts';
import { hasMortalArt, learnMortalArt, NEWCOMER_LINE } from './chapter1.ts';
import { questStateOf, rewardTextOf } from './quest-proposal.ts';
import { lineStageOf } from './questline.ts';
import { sideAccepted } from './quest-judges.ts';
import { displayNameOf } from './acquaintance.ts';
import { encounterViewOf } from './encounter.ts';
import { STAMINA_COST, spendStamina, staminaOf, tiredText } from './stamina.ts';

export type OfferKind = 'sideline' | 'newcomer' | 'commission';
export interface OfferView {
  kind: OfferKind;
  /** Existing issuer; a read-only entrance, never a new opportunity. */
  issuerNpcId?: string;
  /**
   * ★ **D1：委托卡专有 —— 卡上画着的那一条委托的 id**（= 指纹）。
   *
   * 前端拿它发 `quest_accept { id }` / `quest_decline { id }`；
   * 于是"卡片画的是哪一条"与"动作落在哪一条"是同一个 id（**不再有"执行时取第一条"**）。
   * 其余两种卡没有这个字段。
   */
  questId?: string;
  /** 卡片标题（「回春堂的药单」/「护身三式」/「酒肆掌柜托你一事」） */
  title: string;
  /** 白描：是什么事 */
  text: string;
  /** 两个选项（按序号点）。`hint` = 选了会怎样（服务端写好，前端只摆） */
  choices: Array<{ index: number; text: string; hint: string }>;
  /**
   * ★ **委托卡专有：接受前就该知道的时限说明**（与任务面板 / 核对弹窗同一份口径）。
   *
   * 为什么要有：时限**从确认接下那一刻起算**（PT-02），而"接下"这条路上
   * 核对弹窗（`QuestPrompts`）与任务面板都写了时限，**只有选择卡不写** ——
   * "各入口接受前都能了解关键任务条件"就漏了这一处。
   *
   * 由**装配层**填（`quest-runner.offerViewForSnapshot`）：它要按世界钟换算成"约几分钟"，
   * 而那是 `shared/config` 的常量 + 展示口径，domain 层不读 env（沿用 `expiresTextOf` 的既有分工）。
   * 缺省 ⇒ 前端不显示这一行（旧服务端 / 非委托卡）。
   */
  deadlineText?: string;
}

/** 「先不急 / 再说吧」之后当天不再提（键：sideline 的线 / `newcomer:art`） */
const NEWCOMER_KEY = 'newcomer:art';

/** 任务簿里第一条「待接」的委托（快照与动作同一个口径） */
export function pendingCommissionOf(w: WorldState, p: Player): PlayerQuest | null {
  const log = p.flags.questLog;
  if (!Array.isArray(log)) return null;
  return log.find((q) => questStateOf(w, p, q) === 'offered') ?? null;
}

/** 支线第 1 级那一段正文（去掉「【…】」标头） */
function sidelineTextOf(line: string, player: Player): { title: string; text: string; npcId: string } | null {
  const def = SIDEQUEST_LINES.find((l) => l.line === line);
  const s1 = def?.stages.find((s) => s.stage === 1);
  if (!def || !s1 || !s1.mention) return null;
  const lines = s1.enter({ player, events: [], deep: false });
  const raw = lines[lines.length - 1]?.text ?? '';             /* 最后一句是正文（前面可能是「【药单·一】标题」横幅） */
  return { title: def.title, text: raw.replace(/^【[^】]*】/, ''), npcId: s1.mention.npcId };
}

/**
 * 此刻挂着的那张卡（没有 ⇒ null）。有奇遇没选完 ⇒ 不出卡（一次只拿一个主意）。
 */
export function offerViewOf(w: WorldState, p: Player): OfferView | null {
  if (encounterViewOf(p)) return null;
  const o = p.flags.offer;
  if (o && w.npc[o.npcId]?.loc !== p.loc) return null;            /* 人不在跟前了 ⇒ 卡不摆（下一次动作时静默收起） */
  if (o?.kind === 'sideline') {
    const t = sidelineTextOf(o.key, p);
    if (!t) return null;
    return {
        kind: 'sideline', issuerNpcId: o.npcId, title: t.title, text: t.text, /* 正文自带他的名字（第二次搭话 ⇒ 早已认识） */
      choices: [
        { index: 0, text: '应下', hint: SIDEQUEST_ACCEPTANCE[o.key]?.[0] ?? '接下后按手记中的目标办理' },
        { index: 1, text: '再说吧', hint: '今日按下不表，改日他还会提起' }
      ]
    };
  }
  if (o?.kind === 'newcomer' && !hasMortalArt(p)) {               /* 已学成 ⇒ 不再摆初学卡（UX-02） */
    return {
        kind: 'newcomer', issuerNpcId: o.npcId, title: '护身三式',
      text: displayNameOf(w, p, MORTAL_ART.teacher) + '早年随运铁队走过险路，身上有几手护身的法门。你若有心，此刻便可当面讨教。',
      choices: [
        { index: 0, text: '请教护身法', hint: '精力 ' + (STAMINA_COST.learn ?? 0) + '，气血上限 +' + MORTAL_ART.hp },
        { index: 1, text: '先不急', hint: '缘分未尽，修行页随时可学' }
      ]
    };
  }
  const q = pendingCommissionOf(w, p);
  if (q) {
    return {
        kind: 'commission', issuerNpcId:q.issuerNpcId, questId:q.id,
      title: isPeerQuest(q) ? q.combination!.title : displayNameOf(w, p, q.issuerNpcId) + '托你一事',
      text: q.premise + (isPeerQuest(q) ? '（接下后 '+((q.expiresAt??q.createdAtTick)-q.createdAtTick)+' 世界刻内办妥；酬谢：' : '（酬谢：') + rewardTextOf(q.rewardTags) + '）',
      choices: [
        { index: 0, text: '接下', hint: '记入手记，事成自有酬谢' },
        { index: 1, text: '婉拒', hint: '婉言谢过，不伤和气' }
      ]
    };
  }
  return null;
}

/**
 * 挂着的卡，那个人已经不在跟前 ⇒ 当「再说吧」静默收起（不出字、当天不再提）。
 * 网关每次动作之后调一次；委托卡不在这里管（它认任务簿，不认人在不在）。
 */
export function dropStaleOffer(state: GameState): void {
  const p = state.player;
  const o = p.flags.offer;
  if (!o) return;
  /* 已学成的人还挂着请教卡（旧档 / 从别处学成）⇒ 直接收起，不记「改日再提」 */
  if (o.kind === 'newcomer' && hasMortalArt(p)) { delete p.flags.offer; return; }
  if (state.world.npc[o.npcId]?.loc === p.loc) return;
  delete p.flags.offer;
  p.flags.offerLater = { ...(p.flags.offerLater ?? {}), [o.key]: state.world.day };
}

/** 交谈之后：该不该给这位出一张卡（支线第二次搭话 / 认识赵铁山）。已有卡 / 奇遇 / 待接委托 ⇒ 不出 */
export function maybeOfferAfterTalk(state: GameState, npcId: string): void {
  const p = state.player;
  const w = state.world;
  if (p.flags.offer || encounterViewOf(p) || pendingCommissionOf(w, p)) return;
  const later = p.flags.offerLater ?? {};
  for (const def of SIDEQUEST_LINES) {
    const s1 = def.stages.find((s) => s.stage === 1);
    if (!s1?.mention || s1.mention.npcId !== npcId) continue;
    if (lineStageOf(p, def.line) >= 1 || sideAccepted(p, def.line)) continue;
    if ((p.flags.talked[npcId] ?? 0) < 2) continue;          /* T-169：第一次只说心事，第二次才托 */
    if (later[def.line] === w.day) continue;
    p.flags.offer = { kind: 'sideline', key: def.line, npcId };
    return;
  }
  if (npcId === MORTAL_ART.teacher && lineStageOf(p, NEWCOMER_LINE.line) >= 2 && !hasMortalArt(p) && later[NEWCOMER_KEY] !== w.day) {
    p.flags.offer = { kind: 'newcomer', key: NEWCOMER_KEY, npcId };
  }
}

/**
 * 对此刻挂着的卡拿主意。`id` = 选项序号（"0" / "1"）。真的办成了一件事 ⇒ true（调用方据此推进）。
 * 没有卡 / 序号不对 ⇒ false，零写入。
 */
export function chooseOffer(state: GameState, events: GameEvent[], id: string | undefined, questId?:string): boolean {
  const p = state.player;
  const w = state.world;
  const view = offerViewOf(w, p);
  const at = { loc: p.loc, actor: p.id, audience: 'self' as const };
  // Cached peer cards carried a concrete quest identity in text. Never redirect that intent
  // to any newer commission, sideline or newcomer card.
  if(questId!==undefined){events.push({t:'sys',text:'请直接点卡片上的「接下」或「婉拒」。',...at});return false;}
  if (!view) { events.push({ t: 'sys', text: '眼下并无需你定夺之事。', ...at }); return false; }
  const i = Number(id);
  if (!Number.isInteger(i) || !view.choices.some((c) => c.index === i)) {
    events.push({ t: 'sys', text: '并无此选。', ...at });
    return false;
  }
  const later = (key: string): void => { p.flags.offerLater = { ...(p.flags.offerLater ?? {}), [key]: w.day }; };

  if (view.kind === 'sideline') {
    const o = p.flags.offer!;
    delete p.flags.offer;
    if (i === 0) {
      p.flags.sideAccepted = { ...(p.flags.sideAccepted ?? {}), [o.key]: true };
      events.push({ t: 'good', text: '你应下了「' + view.title + '」。', ...at, npcId: o.npcId, memo: true });
    } else {
      later(o.key);
      events.push({ t: 'sys', text: '你没有接话。' + displayNameOf(w, p, o.npcId) + '也不再多言，只把话头按下了。', ...at, npcId: o.npcId });
    }
    return true;
  }
  if (view.kind === 'newcomer') {
    const o = p.flags.offer!;
    if (i === 1) {
      delete p.flags.offer;
      later(o.key);
      events.push({ t: 'sys', text: '你拱手说改日再来讨教。他点点头，转身又抡起了铁锤。', ...at, npcId: o.npcId });
      return true;
    }
    /* 请教 = 当场学：与修行页同价（精力），同一套资格判定（人得在跟前） */
    const cost = STAMINA_COST.learn ?? 0;
    if (state.now !== undefined && cost > 0 && staminaOf(p, state.now) < cost) {
      events.push({ t: 'bad', text: tiredText(p, cost, state.now), ...at });
      return false;
    }
    if (!learnMortalArt(state, events)) return false;
    delete p.flags.offer;
    if (state.now !== undefined && cost > 0) {
      spendStamina(p, cost, state.now);
      events.push({ t: 'sys', text: '本次请教消耗精力 ' + cost + '。', ...at });
    }
    return true;
  }
  /*
   * ★★ **D1（AnSen 2026-10-07）：委托卡不再由本动作受理 —— 旧错误路径就此去掉。**
   *
   * 旧实现在这里重新取"任务簿第一条待接"（`pendingCommissionOf`）再执行。那是**错误路径**：
   * 卡片画的是 A、执行时任务簿的第一条已经换成 B（陈旧界面 / 重复请求 / 两个窗口），
   * 动作就落在 B 上 —— 接受与婉拒都会错人。
   *
   * 现在：委托卡的**接下**走 `quest_accept { id: questId }`、**婉拒**走
   * `quest_decline { id: questId }`（前端按卡上的 `questId` 分派）——
   * "下一条"这个概念在两条执行路径上都不存在。
   *
   * 本分支保留为**兼容兜底**（缓存了旧页面的浏览器 / 旧探针）：说明一句、**零写入**，
   * 绝不操作任何委托 —— 与"不做，也不做错"一致。
   */
  if (view.kind === 'commission') {
    events.push({ t: 'sys', text: '请直接点卡片上的「接下」或「婉拒」。', ...at });
    return false;
  }
  return false;
}

/* ================= 持久化（闭集解析：库里的值不可信） ================= */

export function parseOfferFlag(raw: unknown): Player['flags']['offer'] {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const o = raw as { kind?: unknown; key?: unknown; npcId?: unknown };
  if (typeof o.key !== 'string' || typeof o.npcId !== 'string' || !o.key || !o.npcId) return undefined;
  if (o.kind === 'sideline' && SIDEQUEST_LINES.some((l) => l.line === o.key)) return { kind: 'sideline', key: o.key, npcId: o.npcId };
  if (o.kind === 'newcomer' && o.key === NEWCOMER_KEY) return { kind: 'newcomer', key: o.key, npcId: o.npcId };
  return undefined;
}

export function parseDayMap(raw: unknown): Record<string, number> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'number' && Number.isInteger(v) && v >= 0 && (k === NEWCOMER_KEY || SIDEQUEST_LINES.some((l) => l.line === k))) out[k] = v;
  }
  return Object.keys(out).length ? out : undefined;
}

export function parseAcceptedMap(raw: unknown): Record<string, true> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out: Record<string, true> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (v === true && SIDEQUEST_LINES.some((l) => l.line === k)) out[k] = true;
  }
  return Object.keys(out).length ? out : undefined;
}
