/**
 * 领域日志（P4 / 真人试玩第二轮）—— 测试/开发环境诊断世界行为的最小日志。
 *
 * ## 为什么需要它
 *
 * 真人试玩发现「李慕白交谈一次后消失」，但 access log 只有 HTTP 层
 * （GET /world 4~6ms 之类），无法回答"NPC 为什么动了、谁触发的"。
 * 本模块给**世界行为**补一层单行 JSON 日志（stdout → docker logs 可见）。
 *
 * ## 记什么（固定清单，不记别的）
 *
 *   PLAYER_MOVE         玩家移动（from / to）
 *   PLAYER_TALK         玩家与 NPC 交谈（npc / 是否自由输入）
 *   CHAT_SENT           附近聊天（目标是谁）
 *   NPC_DIALOGUE        NPC 给出了应答（与 PLAYER_TALK 同批，观测 provider 侧行为）
 *   NPC_MOVE            NPC 位置变化（from / to / reason / worldHour）—— 李慕白问题归因入口
 *   IMPORTANT_EVENT     「我的行迹」级事件落库（memo）
 *   WORLD_CLOCK_ADVANCE 独立世界时钟推进（tick / 本批事件数）
 *   COGNITION_DISPATCH  ★ T-062：一条认知机会被派发（npc / condition / cause）
 *   COGNITION_RESULT    ★ T-062：一次认知的**终局**（ok / reason：provider 失败 / 非法输出 / 无视图）
 *   COGNITION_ENQUEUE   ★ T-062：一条 Intent 的入队结果（npc / intentType / outcome：ok / invalid / duplicate / full）
 *   QUEST_PUBLISH       ★ T-076：一次"当面发布"（actor / count / quest / issuer）
 *   QUEST_SETTLE        ★ T-078：一次**完成后结算**（actor / count）—— 唯一的发放点
 *   QUEST_EXPIRE        ★ T-078：一次**到期失效**（actor / count）
 *   DIALOGUE_DISPATCH   ★ T-081：一次自由对话被派发（npc / actor / tick）
 *   DIALOGUE_RESULT     ★ T-081：一次自由对话的**终局**（ok / reason / latencyMs / chars）
 *   DIALOGUE_REPLY      ★ T-081：一行回答被补进展示通道（npc / actor / fallback）
 *   AMBIENT_DISPATCH    ★ T-087：一次 Ambient Chat 被派发（npc / actor / tick / turn / closing）
 *   AMBIENT_RESULT      ★ T-087：一次 Ambient Chat 的**终局**（ok / turn / reason / latencyMs / chars）
 *   AMBIENT_REPLY       ★ T-087：一行闲聊回答被补进展示通道（npc / actor / turn / fallback）
 *   AMBIENT_CLOSE       ★ T-087：一个会话走到第 3 轮、由**规则层**收尾（npc / actor / turns）
 *
 *   ⚠️ T-062 的三条是**认知生命周期**的观测面：机会被接纳、调用成功 / 失败、
 *   输出是否合法、有没有真的入队 —— 全都在这里能 grep 到，且**不落任何敏感值**
 *   （不含 prompt、不含 provider 原始报文、不含 Key）。
 *
 * ## 纪律（与 AGENTS / 本轮约束对齐）
 *
 *   - **绝不**记录：auth token、ADMIN_TOKEN、AI_API_KEY、cookie、完整敏感 header。
 *     这条不靠自觉：`sanitizeFields` 在**结构上**把命中敏感词的键值替换为 ***，
 *     谁往后加字段加错了名，输出也不会泄（测试钉住，见 playtest2）。
 *   - **绝不** dump 整个 API response / 完整世界状态 —— 只记字段。
 *   - 单行 JSON，无框架、无文件轮转（那是 M6 的事）。
 *   - `DOMAIN_LOG=0` 可整体关闭（默认开；开关登记在 shared/config.ts）。
 *   - 挂点全部在 game 层（runtime）—— domain 保持无 IO，包括 console。
 */
import { DOMAIN_LOG_OFF } from '../shared/config.ts';
import { currentRid } from './request-context.ts';
import { appendAudit } from './audit-store.ts';

/** 敏感键判据：键名命中即脱敏（宁可误杀，不可漏杀） */
const SENSITIVE_KEY_RE = /token|secret|key|authorization|auth|cookie|header|password/i;

/**
 * 结构化脱敏：命中敏感词的键，值一律替换为 '***'（键保留，便于发现"谁在试图记敏感字段"）。
 * 纯函数，可单测。
 */
export function sanitizeFields(fields: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fields)) {
    out[k] = SENSITIVE_KEY_RE.test(k) ? '***' : v;
  }
  return out;
}

/**
 * 格式化一条领域日志（纯函数，不输出）—— 供 domainLog 与测试共用，
 * 保证"测的就是实际写进日志的那串字符"。
 */
export function formatDomainLog(eventType: string, fields: Record<string, unknown>): string {
  return '[domain] ' + JSON.stringify(domainRecord(eventType, fields));
}

/** 一条日志的结构化记录（stdout 与审计落盘共用同一份） */
function domainRecord(eventType: string, fields: Record<string, unknown>): { ts: string; ev: string } & Record<string, unknown> {
  /* 请求内产生的日志自动带 rid（调用方显式给了 rid 则以调用方为准） */
  const rid = currentRid();
  return {
    ts: new Date().toISOString(),
    ev: eventType,
    ...(rid ? { rid } : {}),
    ...sanitizeFields(fields)
  };
}

/** 单条领域日志。字段名刻意短（日志是用来 grep 的，不是用来读的）。 */
export function domainLog(eventType: string, fields: Record<string, unknown>): void {
  if (DOMAIN_LOG_OFF) return;
  try {
    const rec = domainRecord(eventType, fields);
    console.log('[domain] ' + JSON.stringify(rec));
    appendAudit(rec);
  } catch {
    /* 记日志失败绝不能影响玩法 */
  }
}
