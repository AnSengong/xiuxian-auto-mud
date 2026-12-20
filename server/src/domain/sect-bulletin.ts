/**
 * ★ C2-46 宗门近况公告（读模型 + 世界日出刊）。只展示：不改任何数值、不发奖励、不进 Knowledge、不调 AI。
 *
 * 出刊：权威世界时钟（world-tick，玩家动作不推）每跨过 7 的整数倍世界日出一期；每宗各一份账，按 sectId 分账。
 *   · 第 7、14、21… 日各出一期，同一期只出一次（游标 lastIssue 随 world_meta 落库，刷新 / 重启不重复）；
 *   · 首次见到某宗 ⇒ 只锚定当前期号、不补发历史（旧档升级后不凭空编过去几周的近况）；
 *   · 时钟一次跳过好几周（离线久）⇒ 只出「当前这一期」，用此刻的状态说话，不伪造中间几周；
 *   · 世界日倒退 ⇒ 重锚游标、撤下未来期号，不出刊。
 * 内容：每期若干条事实句，事实从本宗权威状态读出（封印档位 / 灵气高低 / 灵材价高低 / 有效风声 / 有无公示事迹），
 *   文案选择是 hashSeed(世界种子, 宗门, 期号, 事实键) 的确定性函数 ⇒ 同一期永远是同一段话。
 * 读口：`sectBulletinOf(w, sectId)`；宗门面板分组 `bulletinGroup`（在 sect-view 里一行 add）。
 */
import type { GameEvent, WorldState } from './types.ts';
import { SECTS, sectConfig } from './data/sects.ts';
import { BULLETIN_BODIES, BULLETIN_INTERVAL_DAYS, BULLETIN_KEEP, BULLETIN_LEADS, BULLETIN_MAX_LINES, FACT_ORDER } from './data/sect-bulletin.ts';
import { SECT_WORLD_EFFECTS } from './data/sect-world-effects.ts';
import { LEGACY_MARKET_SCOPE, worldScopeDefinitions } from './data/sect-world-scopes.ts';
import { worldScopeValues } from './scoped-world.ts';
import { sectSpirit } from './sect-world-effects.ts';
import { sectRumorEffectsOf } from './sect-rumor.ts';
import { sealPhaseOf } from './seal/state.ts';
import { relationBand } from './situation.ts';
import { publicDeeds } from './deeds.ts';
import { hashSeed, worldSeedOf } from './store.ts';
import { markMetaChanged } from './persistence-change.ts';

export const SECT_BULLETIN_META_KEY = 'sect_bulletins';
export interface BulletinIssue { n: number; day: number; lines: string[] }
export interface SectBulletinAccounts { version: 1; sects: Record<string, { lastIssue: number; issues: BulletinIssue[] }> }

const dayOk = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const rec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** 读档白名单：坏数据整份丢弃（调用方 fail closed）；正文必须是文案池里「开头语 + 状态句」的组合 */
const LINE_OK = new Set(Object.values(BULLETIN_BODIES).flatMap((bodies) => bodies.flatMap((b) => BULLETIN_LEADS.map((l) => l + b))));
export function parseSectBulletinAccounts(raw: unknown): SectBulletinAccounts | undefined {
  if (typeof raw === 'string') { try { raw = JSON.parse(raw); } catch { return; } }
  if (!rec(raw) || raw.version !== 1 || !rec(raw.sects)) return;
  const sects: SectBulletinAccounts['sects'] = {};
  for (const [id, a] of Object.entries(raw.sects)) {
    if (!/^[a-z][a-z0-9_-]{0,79}$/i.test(id) || !rec(a) || !dayOk(a.lastIssue) || !Array.isArray(a.issues) || a.issues.length > BULLETIN_KEEP) return;
    const issues: BulletinIssue[] = [];
    for (const i of a.issues) {
      if (!rec(i) || !dayOk(i.n) || i.n < 1 || !dayOk(i.day) || !Array.isArray(i.lines) || i.lines.length < 1 || i.lines.length > BULLETIN_MAX_LINES
        || i.lines.some((l) => typeof l !== 'string' || !LINE_OK.has(l)) || i.n > a.lastIssue
        || i.day !== i.n * BULLETIN_INTERVAL_DAYS || (issues.length > 0 && i.n <= issues.at(-1)!.n)) return;
      issues.push({ n: i.n, day: i.day, lines: [...i.lines as string[]] });
    }
    sects[id] = { lastIssue: a.lastIssue, issues };
  }
  return { version: 1, sects };
}

/** 本宗此刻的事实键（按 FACT_ORDER，封顶 BULLETIN_MAX_LINES）。加一类事实：BULLETIN_BODIES 加键 + 这里加一条读出规则 */
export function factKeys(w: WorldState, sectId: string): string[] {
  const out: Record<string, string[]> = { seal: [], spirit: [], rumor: [], market: [], deed: [], ties: [] };
  out.seal.push('seal:' + sealPhaseOf(w, sectId));
  const sp = sectSpirit(w, sectId);
  if (sp !== undefined) out.spirit.push('spirit:' + (sp < SECT_WORLD_EFFECTS.spirit.lowBelow ? 'low' : sp > SECT_WORLD_EFFECTS.spirit.richAbove ? 'high' : 'mid'));
  for (const e of sectRumorEffectsOf(w, sectId)) out.rumor.push('rumor:' + e.kind);
  const regionKey = `region:${LEGACY_MARKET_SCOPE}` as const;
  if (worldScopeDefinitions()[regionKey]) {
    const price = worldScopeValues(w, regionKey).market_material_price;
    if (price !== undefined) out.market.push('market:' + (price > SECT_WORLD_EFFECTS.market.highAbove ? 'high' : price < SECT_WORLD_EFFECTS.market.lowBelow ? 'low' : 'mid'));
  }
  if (publicDeeds(w.sectDeeds ?? [], sectId, w.day).length) out.deed.push('deed:some');
  /* SITUATION-v2：与其他宗门的往来（局势状态未建 ⇒ relationBand 为 undefined ⇒ 不出，与加入前逐字节一致） */
  for (const other of Object.keys(SECTS).sort()) {
    if (other === sectId) continue;
    const band = relationBand(w, sectId, other);
    if (band === 'cordial' || band === 'allied') out.ties.push('ties:' + other + ':friendly');
    else if (band === 'wary' || band === 'hostile') out.ties.push('ties:' + other + ':strained');
  }
  /* 往来（SITUATION-v2）排在原有五类事实之后，不动 FACT_ORDER（原顺序有测试钉着） */
  return [...FACT_ORDER.flatMap((k) => out[k]!), ...out.ties!].slice(0, BULLETIN_MAX_LINES);
}

/** 一期的正文：确定性选句 —— 同一世界种子 / 宗门 / 期号 / 事实键永远是同一句 */
export function bulletinLines(w: WorldState, sectId: string, n: number): string[] {
  return factKeys(w, sectId).map((key) => {
    const bodies = BULLETIN_BODIES[key]!, seed = worldSeedOf(w);
    return BULLETIN_LEADS[hashSeed(seed, 'bulletin_lead', sectId, n, key) % BULLETIN_LEADS.length]! + bodies[hashSeed(seed, 'bulletin_body', sectId, n, key) % bodies.length]!;
  });
}

/** 世界时钟调用（只在权威世界时钟里，玩家动作不推）。幂等：同一期只出一次 */
export function tickSectBulletins(w: WorldState, events: GameEvent[]): void {
  if (!dayOk(w.day)) return;
  const n = Math.floor(w.day / BULLETIN_INTERVAL_DAYS);
  for (const cfg of Object.values(SECTS)) {
    const ledger = w.sectBulletins ?? (w.sectBulletins = { version: 1, sects: {} });
    const a = ledger.sects[cfg.id];
    if (!a) { ledger.sects[cfg.id] = { lastIssue: n, issues: [] }; markMetaChanged(w, 'sectBulletins'); continue; }   // 首见：锚定、不补发
    if (n < a.lastIssue) {
      a.lastIssue = n;
      a.issues = a.issues.filter(i => i.n <= n);
      markMetaChanged(w, 'sectBulletins'); continue;
    } // 倒退：重锚并撤下未来公告；仍有效的历史不重出
    if (n === a.lastIssue || n < 1) continue;
    a.issues = [...a.issues, { n, day: n * BULLETIN_INTERVAL_DAYS, lines: bulletinLines(w, cfg.id, n) }].slice(-BULLETIN_KEEP);
    a.lastIssue = n;
    markMetaChanged(w, 'sectBulletins');
    events.push({ t: 'sys', text: cfg.name + '事务堂挂出了第' + n + '期宗门近况。', audience: 'scene', loc: cfg.departments.office });
  }
}

/** 读口：本宗最新一期（没有 ⇒ undefined）与下一期的世界日 */
export function sectBulletinOf(w: WorldState, sectId: string): { latest?: BulletinIssue; nextDay: number } | undefined {
  if (!sectConfig(sectId)) return;
  const a = w.sectBulletins?.sects[sectId];
  const last = a?.lastIssue ?? Math.floor(w.day / BULLETIN_INTERVAL_DAYS);
  const latest = a?.issues.at(-1);
  return { ...(latest ? { latest: { ...latest, lines: [...latest.lines] } } : {}), nextDay: (last + 1) * BULLETIN_INTERVAL_DAYS };
}

/** 宗门面板「宗门近况」分组（纯读，按本人所属宗） */
export function bulletinGroup(w: WorldState, sectId: string): { key: string; title: string; lines: string[]; controls: [] } | undefined {
  const b = sectBulletinOf(w, sectId);
  if (!b) return undefined;
  const lines = b.latest
    ? ['第 ' + b.latest.n + ' 期 · 世界第 ' + b.latest.day + ' 日', ...b.latest.lines, '下一期：世界第 ' + b.nextDay + ' 日。']
    : ['尚未挂出第一期。下一期：世界第 ' + b.nextDay + ' 日。'];
  return { key: 'bulletin', title: '宗门近况', lines, controls: [] };
}
