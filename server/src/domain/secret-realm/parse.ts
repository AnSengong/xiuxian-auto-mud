/**
 * 秘境存档的读档白名单（库里的值不可信：闭集校验，坏值整条丢弃 —— 同 battle/session.parseBattleRecord）。
 * 坏掉的进行中实例丢掉 = 玩家回到秘境外，已得之物早已在背包里，不会白丢；每日次数坏了按零计。
 */
import { realmDef } from './registry.ts';
import type { RealmLoot, RealmNode, RealmRun, SecretRealmFlags } from './types.ts';

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const isInt = (x: unknown, lo = 0): x is number => typeof x === 'number' && Number.isInteger(x) && x >= lo;
const KINDS = new Set(['gather', 'chest', 'spring', 'guardian', 'riddle']);
const TIERS = new Set(['normal', 'elite', 'boss']);

function lootOk(x: unknown): x is RealmLoot[] {
  return Array.isArray(x) && x.length <= 12 && x.every((l) => isObj(l) && typeof l['item'] === 'string' && l['item'] && isInt(l['n'], 1));
}

function nodeOk(x: unknown): x is RealmNode {
  if (!isObj(x) || !KINDS.has(x['kind'] as string) || !lootOk(x['loot']) || !isInt(x['stones']) || typeof x['text'] !== 'string') return false;
  if (x['kind'] === 'guardian') return TIERS.has(x['tier'] as string) && typeof x['enemyKey'] === 'string';
  if (x['kind'] === 'spring') return typeof x['heal'] === 'number' && x['heal'] > 0 && x['heal'] <= 1;
  /* ★ C2-89：解谜节点 —— 题面、2~4 个选项、答案下标落在选项内 */
  if (x['kind'] === 'riddle') {
    const r = x['riddle'];
    return isObj(r) && typeof r['q'] === 'string' && Array.isArray(r['options']) && r['options'].length >= 2 && r['options'].length <= 4
      && r['options'].every((o) => typeof o === 'string') && isInt(r['answer']) && (r['answer'] as number) < r['options'].length;
  }
  return true;
}

function runOk(x: unknown): x is RealmRun {
  if (!isObj(x) || x['v'] !== 1 || typeof x['id'] !== 'string' || !x['id'] || typeof x['realm'] !== 'string' || !realmDef(x['realm'])) return false;
  if (!isInt(x['day']) || !Array.isArray(x['nodes']) || x['nodes'].length < 1 || x['nodes'].length > 8 || !x['nodes'].every(nodeOk)) return false;
  /* 已经走完的实例不会留在存档里；at 越界就是坏档 */
  if (!isInt(x['at']) || (x['at'] as number) >= x['nodes'].length) return false;
  return lootOk(x['got']) && isInt(x['stones']);
}

export function parseSecretRealmFlags(raw: unknown): SecretRealmFlags | undefined {
  if (!isObj(raw)) return undefined;
  const out: SecretRealmFlags = {};
  /* 字段顺序与 rules.enterRealm 写入时一致（daily 在前），往返后 JSON 逐字节相同 */
  const d = raw['daily'];
  if (isObj(d) && isInt(d['day']) && isObj(d['runs']) && Object.values(d['runs']).every((n) => isInt(n))) {
    out.daily = { day: d['day'] as number, runs: { ...(d['runs'] as Record<string, number>) } };
  }
  if (runOk(raw['run'])) out.run = structuredClone(raw['run']) as RealmRun;
  /* ★ C2-85：本周期已交付的秘境采集（按宗 + 勤务周期） */
  const o = raw['order'];
  if (isObj(o) && typeof o['sect'] === 'string' && o['sect'] && isInt(o['period'])) out.order = { sect: o['sect'], period: o['period'] as number };
  return out.run || out.daily || out.order ? out : undefined;
}
