/**
 * 审计日志的落盘与查询 —— 让「操作日志」不只活在 docker logs 里，管理页能直接查。
 *
 * 不新增数据库表（避免动 52 表启动合同与每个动作多一次 SQL 写）：按北京日期追加写
 * `<数据库目录>/audit/audit-YYYY-MM-DD.jsonl`，一行一条，缓冲 1 秒批量写入。
 *
 * 只收「请求内产生的」领域日志（带 rid）、失败类日志（ok=false / FAILED / REJECT）与 HTTP_ERROR：
 * 玩家操作 + 关联的 AI 调用都在里面，世界时钟/NPC 移动这类高频无关日志不收。
 *
 * 保留 AUDIT_KEEP_DAYS 天（默认 14）；`AUDIT_STORE=0` 或 `DOMAIN_LOG=0` 关闭。
 * 记录失败绝不影响玩法；日志内容已在 domain-log 结构化脱敏。
 */
import fs from 'node:fs';
import path from 'node:path';
import { DB_FILE } from '../db/driver.ts';
import { DOMAIN_LOG_OFF } from '../shared/config.ts';

export type AuditRecord = Record<string, unknown> & { ts: string; ev: string };

const DIR = path.join(path.dirname(DB_FILE), 'audit');
const KEEP_DAYS = Math.max(1, Number(process.env.AUDIT_KEEP_DAYS ?? 14) || 14);
const ENABLED = !DOMAIN_LOG_OFF && process.env.AUDIT_STORE !== '0';
const FILE_RE = /^audit-(\d{4}-\d{2}-\d{2})\.jsonl$/;
const MAX_READ_PER_FILE = 16 * 1024 * 1024;
const MAX_READ_TOTAL = 64 * 1024 * 1024;

let buf: Array<{ day: string; line: string }> = [];
let timer: NodeJS.Timeout | null = null;
let dirReady = false;
let lastPrune = 0;

/** 北京时间自然日 */
function dayOf(ts: string): string {
  return new Date(Date.parse(ts) + 8 * 3600_000).toISOString().slice(0, 10);
}

function shouldKeep(r: AuditRecord): boolean {
  return r.rid !== undefined || r.ok === false || r.ev === 'HTTP_ERROR' || /FAILED|REJECT/.test(r.ev);
}

function prune(): void {
  const now = Date.now();
  if (now - lastPrune < 3600_000) return;
  lastPrune = now;
  const cutoff = new Date(now + 8 * 3600_000 - KEEP_DAYS * 86400_000).toISOString().slice(0, 10);
  for (const f of fs.readdirSync(DIR)) {
    const m = FILE_RE.exec(f);
    if (m && m[1]! < cutoff) { try { fs.unlinkSync(path.join(DIR, f)); } catch { /* ignore */ } }
  }
}

export function flushAudit(): void {
  if (timer) { clearTimeout(timer); timer = null; }
  if (!buf.length) return;
  const batch = buf;
  buf = [];
  try {
    if (!dirReady) { fs.mkdirSync(DIR, { recursive: true }); dirReady = true; }
    const byDay = new Map<string, string>();
    for (const b of batch) byDay.set(b.day, (byDay.get(b.day) ?? '') + b.line + '\n');
    for (const [day, text] of byDay) fs.appendFileSync(path.join(DIR, `audit-${day}.jsonl`), text);
    prune();
  } catch { /* 记日志失败绝不影响玩法 */ }
}

export function appendAudit(r: AuditRecord): void {
  if (!ENABLED || !shouldKeep(r)) return;
  try {
    buf.push({ day: dayOf(r.ts), line: JSON.stringify(r) });
    if (buf.length >= 500) flushAudit();
    else if (!timer) { timer = setTimeout(flushAudit, 1000); timer.unref(); }
  } catch { /* ignore */ }
}
process.on('exit', flushAudit);

export interface AuditQuery {
  actor?: string; rid?: string; ev?: string; act?: string;
  ok?: boolean; q?: string; from?: number; to?: number; limit?: number;
}

export interface AuditResult {
  rows: AuditRecord[];
  matched: number;
  scannedBytes: number;
  truncated: boolean;
  keepDays: number;
  summary: { byEv: Record<string, number>; topErr: Array<{ err: string; n: number }> };
}

function readTail(file: string): string {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const len = Math.min(size, MAX_READ_PER_FILE);
    const b = Buffer.alloc(len);
    fs.readSync(fd, b, 0, len, size - len);
    let s = b.toString('utf8');
    if (size > len) s = s.slice(s.indexOf('\n') + 1);   /* 丢掉被截断的首行 */
    return s;
  } finally { fs.closeSync(fd); }
}

/** 新→旧返回匹配行（最多 limit），并对**全部匹配**做汇总 */
export function queryAudit(q: AuditQuery): AuditResult {
  flushAudit();
  const limit = Math.min(500, Math.max(1, q.limit ?? 100));
  const needle = q.q ? q.q.toLowerCase() : '';
  const fromIso = q.from !== undefined ? new Date(q.from).toISOString() : undefined;
  const toIso = q.to !== undefined ? new Date(q.to).toISOString() : undefined;
  const out: AuditResult = { rows: [], matched: 0, scannedBytes: 0, truncated: false, keepDays: KEEP_DAYS,
    summary: { byEv: {}, topErr: [] } };
  const errCount = new Map<string, number>();
  let files: string[] = [];
  try { files = fs.readdirSync(DIR).filter((f) => FILE_RE.test(f)).sort().reverse(); } catch { return out; }
  const fromDay = q.from !== undefined ? dayOf(fromIso!) : undefined;
  const toDay = q.to !== undefined ? dayOf(toIso!) : undefined;
  for (const f of files) {
    const day = FILE_RE.exec(f)![1]!;
    if ((fromDay && day < fromDay) || (toDay && day > toDay)) continue;
    const p = path.join(DIR, f);
    const size = fs.statSync(p).size;
    if (out.scannedBytes + Math.min(size, MAX_READ_PER_FILE) > MAX_READ_TOTAL) { out.truncated = true; break; }
    if (size > MAX_READ_PER_FILE) out.truncated = true;
    out.scannedBytes += Math.min(size, MAX_READ_PER_FILE);
    const lines = readTail(p).split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i]!;
      if (!line) continue;
      if (needle && !line.toLowerCase().includes(needle)) continue;
      let r: AuditRecord;
      try { r = JSON.parse(line) as AuditRecord; } catch { continue; }
      if (q.actor && r.actor !== q.actor) continue;
      if (q.rid && r.rid !== q.rid) continue;
      if (q.ev && r.ev !== q.ev) continue;
      if (q.act && r.act !== q.act) continue;
      if (q.ok !== undefined && (r.ok !== false) !== q.ok) continue;
      if (fromIso && r.ts < fromIso) continue;
      if (toIso && r.ts > toIso) continue;
      out.matched++;
      out.summary.byEv[r.ev] = (out.summary.byEv[r.ev] ?? 0) + 1;
      const err = typeof r.err === 'string' ? r.err : (typeof r.reason === 'string' && r.ok === false ? r.reason : '');
      if (err) errCount.set(err, (errCount.get(err) ?? 0) + 1);
      if (out.rows.length < limit) out.rows.push(r);
    }
  }
  out.summary.topErr = [...errCount].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([err, n]) => ({ err, n }));
  return out;
}
