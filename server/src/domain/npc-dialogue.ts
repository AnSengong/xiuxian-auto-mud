/**
 * NPC 应答 —— **Response Provider 的唯一边界**（P2 / 真人试玩第二轮）。
 *
 * ## 这个文件守的边界
 *
 * 真人试玩暴露的问题：与 NPC 交谈的应答逻辑硬编码在 `talk.ts` 的 if/else 里，
 * 前端也只有「与某某」按钮 —— 未来接 LLM 时必然要把 AI 代码写进 route 或具体 NPC 文件，
 * 正是本轮明令避免的形态。本文件把「**给一句应答**」从 `talk.ts` 的流程编排里拆出来：
 *
 * ```
 * Player Text（自由输入或按钮）
 *   ↓
 * Talk Action（talk.ts —— 流程编排：计数 / 传功数值 / 时间推进）
 *   ↓
 * npcReply()（本文件 —— 只产文本）
 *   ↓
 * RULE / SCRIPTED（现状）
 *   ↓
 * 【未来】AI Provider（只替换本文件内部实现；UI / Action / route / 数值零改动）
 * ```
 *
 * ## 三条硬约束（与架构铁律对齐）
 *
 * 1. **只产文本，永不改状态**：本模块不写 flags、不动 mood、不推进时间 ——
 *    数值结算（传功 +120、好感 +8）全部留在 `talk.ts` 的规则层（铁律 3 的同源纪律：
 *    将来 AI 换进来，它能决定的只有"怎么说"，永远决定不了"发生了什么"）。
 * 2. **零新剧情内容**：本轮的关键词路由只在**既有台词库**（`NpcDef.lines`）里选句，
 *    无匹配问句只承认说不清，不编造世界事实；按钮搭话仍使用既有台词。
 * 3. **纯函数**：不碰 IO、不取 `Date.now`。随机只经 `store.pick`（可在测试里 withSeed 复现）。
 *
 * ## 未来接 AI 的口径（本轮不实现，只把口说死）
 *
 * 届时在本文件内部加 `setRemoteNpcProvider(fn)`（与 `ai.ts` 的 setRemoteProvider 同构）：
 * 失败 / 超时 / tier 不足 → **静默回退**到下面的规则实现；`talk.ts` 与前端一行不改。
 * AI 拿到的输入是 `NpcDialogueInput` 的**视图**（不含完整 Player / WorldState），
 * 输出必须仍是 `NpcDialogue`（文本），由 talk.ts 结算 —— 与 §12.4 AgentView 同一方向。
 */
import { pick } from './store.ts';
import { isAcknowledgement } from './talk-input.ts';

/** 一次交谈的输入。`text` 缺省 = 按钮交谈（既有语义）；有值 = 玩家自由输入。 */
export interface NpcDialogueInput {
  npcId: string;
  playerName: string;
  /** 玩家这次说的话（自由输入，已 trim，可为空串 = 视为按钮交谈） */
  text?: string;
  /** 该 NPC 的既有台词库；未知问句可返回不含世界事实的通用应答。 */
  lines: readonly string[];
  /** 上次说过的台词下标（不连说两次），-1 = 还没说过 */
  lastIndex: number;
  /** Runtime determined this is an answer to the NPC's last question in the same session. */
  answeringNpcQuestion?: boolean;
  /** The caller found no authoritative answer; shared characters alone cannot prove an answer. */
  requireGroundedQuestion?: boolean;
}

/** 一次交谈的应答。全部是**文本**，没有任何状态语义。 */
export interface NpcDialogue {
  /**
   * 玩家话语的回声（自由输入时才有）：一句"你道：……"。
   * 必须由服务端回显 —— 否则日志里 NPC 突然回话，玩家自己说过什么却没留痕。
   */
  echo?: string;
  /** NPC 的应答文本（不含名字前缀，由调用方拼 ⟨名字⟩，与既有渲染一致） */
  reply: string;
  /** 本轮选中的台词下标（写入 `st.last` 用）；非台词库来源时 undefined（不动 st.last） */
  lineIndex?: number;
  /** 已回应明确输入（含未知问句的承认不知），不让「心事提及」顶替它。 */
  routed?: true;
}

/** 回声里保留的原文长度上限 —— 200 字全量回显会淹没有效信息 */
const ECHO_CAP = 60;

/** 汉字判定：只拿实词做重叠打分，标点 / 字母数字不参与 */
function isHan(ch: string): boolean {
  return /[\u4e00-\u9fff]/.test(ch);
}

/**
 * 自由输入与某句台词的近似重叠度（排除常见虚词的共享汉字个数；不是语义理解）。
 * 关键词路由的判据 —— 拿"剑"来问的人，理应听到那句带"剑"的台词，而不是随机一句。
 */
export function overlapScore(text: string, line: string): number {
  let n = 0;
  const seen = new Set<string>();
  for (const ch of text) {
    if (!isHan(ch) || '你我他她它这那的了是吗呢么什怎何为有在个一不'.includes(ch) || seen.has(ch)) continue;
    seen.add(ch);
    if (line.includes(ch)) n++;
  }
  return n;
}

/** 是否问句（含问号或常见疑问词）—— 只影响回声的措辞，不影响选句规则 */
function isQuestion(text: string): boolean {
  return /[?？]/.test(text) || /(为何|为什么|什么|怎么|如何|哪里|何地|何人|谁|几时|何时)/.test(text);
}

function echoText(text: string, question: boolean): string {
  const clipped = text.length > ECHO_CAP ? text.slice(0, ECHO_CAP) + '…' : text;
  return '你' + (question ? '问道：' : '道：') + '"' + clipped + '"';
}

/**
 * tier0~2 的规则应答。
 *
 * 选句规则：
 *   1. 自由输入与某句台词**实词重叠 ≥ 2**（关键词路由）→ 取重叠最高的一句；
 *   2. 问句无匹配 → 承认说不清；其他输入轮换（排除上次说过的，等概率）；
 *   3. 台词库只有一句时没得挑，照说。
 */
export function npcReply(input: NpcDialogueInput): NpcDialogue {
  const text = (input.text ?? '').trim();
  const lines = input.lines;

  /* ---- 无台词可说：不应发生（NpcDef.lines 契约上非空），兜底沉默 ---- */
  if (!lines.length) {
    return { reply: '（' + input.playerName + '话说完了，对方没有接。）' };
  }

  const base: NpcDialogue = { reply: '' };

  if (text && input.requireGroundedQuestion) {
    return { reply: '“你问的这件事，我一时说不清。”', echo: echoText(text, true), routed: true };
  }

  if (text && (input.answeringNpcQuestion || isAcknowledgement(text)) && !isQuestion(text)) {
    return { reply: '“嗯，我听见了。”', echo: echoText(text, false), routed: true };
  }

  /* ---- 关键词路由：只在重叠度足够时生效（≥2 个共享汉字才算"问到点子上"） ---- */
  let chosen = -1;
  if (text) {
    let best = 1;                      /* 阈值：低于 2 不算命中 */
    for (let i = 0; i < lines.length; i++) {
      // Explicit questions may receive the same relevant answer again.
      if (i === input.lastIndex && !isQuestion(text)) continue;
      const s = overlapScore(text, lines[i]!);
      if (s > best) { best = s; chosen = i; }
    }
  }

  if (chosen >= 0) base.routed = true;   /* ★ T-169 */

  // Unknown questions must not borrow an unrelated plot line as an answer.
  // No new lore or reward: protect this acknowledgement from unsolicited mentions.
  if (text && isQuestion(text) && chosen < 0) {
    return { reply: '“你问的这件事，我一时说不清。”', echo: echoText(text, true), routed: true };
  }

  /* ---- 轮换：排除上次的下标（原 talk.ts 行为，一字未改） ---- */
  if (chosen < 0) {
    const idxs = lines.map((_, i) => i).filter((i) => i !== input.lastIndex);
    chosen = idxs.length ? pick(idxs) : 0;
  }

  base.reply = lines[chosen]!;
  base.lineIndex = chosen;

  if (text) base.echo = echoText(text, isQuestion(text));
  return base;
}

/* ================= tier3 李慕白：次数驱动的固定台词 =================
 *
 * 台词**逐字**来自拆分前的 talk.ts —— 他不是轮换型 NPC，每句话都是剧情节拍：
 *   n=1 初见 / n=2 血腥气 / n=3 剑问 / n>=5 或已传过功 = 沉默。
 * 第 4 次的传功是**流程**（多条 epic + 数值），归 talk.ts，不在这里。
 *
 * 自由输入**不改变**他的节奏：传功仍只在第 4 次发生（数值节奏属规则层，
 * 玩家输入什么都不能把传功提前或推迟 —— 这是"AI 只改措辞、不改事实"的前置保证）。
 * 问句也问不出更多：他本就是个"没有再开口"的人，沉默本身就是剧情。
 */
/*
 * ★ T-173：沉默句**看地点**。旧句「风把香灰吹起来」写的是破庙的景，可他开场坐在酒肆、
 * 之后还会去镇中心 / 青云山脚（T-123 行程）—— 在酒肆里吹起香灰，读起来就是错的（审查 P0-2）。
 * 只有破庙保留原句；别处用不带陈设的一句。`loc` 缺省 ⇒ 按「不在破庙」处理。
 */
/*
 * ★ T-171：`caseOpen` = 商队旧案还没交代、也还没得授。第 4 句不再是传功（传功的门改成「旧案已交代」，
 * 判据在 talk.ts），而是他点一下那桩旧案 —— 玩家由此知道「他在等什么」；之后照旧沉默。
 */
export function limubaiLine(n: number, loc?: string, caseOpen = false): string {
  if (n === 1) return '（他抬眼看你。那一眼很轻，你却觉得自己被称了一下。）';
  if (n === 2) return '"你身上有血腥气。"';
  if (n === 3) return '"剑不是用来杀人的。是拿来问一件事的。"';
  if (n === 4 && caseOpen) return '"官道那桩旧案，你还没对清。"他说完，便不再看你。';
  return loc === 'pomeao'
    ? '（他仍是坐着，没有再开口。你站着等了一会儿，风把香灰吹起来。）'
    : '（他没有再开口。你站着等了一会儿，他的目光已经越过你，落到了别处。）';
}
