/**
 * ★ T-159：密码与邮箱 —— 账号的唯一密码学出处。
 *
 * 三条边界：
 *   ① **零新依赖**：scrypt 来自 `node:crypto`（与项目的"零构建链 / 少依赖"基调一致）；
 *   ② **纯函数**：不碰数据库、不碰世界 —— 可单测（domain 层纪律）；
 *   ③ **格式自带参数**：`scrypt$N$r$p$salt$hash`。将来调 scrypt 参数时，
 *      存量哈希仍按**存储里的参数**校验（不会把老玩家锁在门外）。
 *
 * ⚠️ 性能如实说明：`scryptSync` 默认参数约几十毫秒，**同步**阻塞事件循环。
 * Alpha 内网 ≤10 人、登录/注册低频 —— 可接受；刻意不引入 worker 池
 * （那与"单体 + 轮询"的现状不成比例）。若日后登录变高频，这条要重新评估。
 */
import { randomBytes, randomInt, scryptSync, timingSafeEqual } from 'node:crypto';

/** 当前生成参数（Node 默认档：N=16384, r=8, p=1，keylen=32） */
const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEYLEN = 32;
const SALT_BYTES = 16;

/** 明文口令 → 可入库的哈希。每次调用都带**新盐** —— 同一口令两次注册得到两个哈希。 */
export function hashPassword(plain: string): string {
  const salt = randomBytes(SALT_BYTES);
  const hash = scryptSync(plain, salt, KEYLEN, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P });
  return ['scrypt', SCRYPT_N, SCRYPT_R, SCRYPT_P, salt.toString('hex'), hash.toString('hex')].join('$');
}

/**
 * 恒定时间校验。
 *
 * 存储值虽然是自己写的，但"**读回来的值不可信**"是本项目的既有纪律
 * （与 `rowToPlayer` 的每个 JSON 列同一口径）—— 形状 / 参数 / 长度逐项查。
 * 任何一项不合 ⇒ `false`，**不抛**（登录路由把 false 统一翻成 `bad_credentials`）。
 */
export function verifyPassword(plain: string, stored: string): boolean {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const n = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  if (!Number.isInteger(n) || !Number.isInteger(r) || !Number.isInteger(p)) return false;
  if (n <= 0 || r <= 0 || p <= 0) return false;
  const salt = Buffer.from(parts[4] ?? '', 'hex');
  const want = Buffer.from(parts[5] ?? '', 'hex');
  if (salt.length === 0 || want.length === 0) return false;
  let got: Buffer;
  try {
    got = scryptSync(plain, salt, want.length, { N: n, r, p });
  } catch {
    /* 参数非法（例如超内存）⇒ 校验失败，不抛 */
    return false;
  }
  /*
   * `timingSafeEqual` 长度不等会直接抛 —— 先比长度（长度本身不是秘密；
   * 长度相等才进入恒定时间比较，比较用时与内容无关）。
   */
  return got.length === want.length && timingSafeEqual(got, want);
}

/* ================= 邮箱与口令的**形状规则**（唯一出处） ================= */

/**
 * 规范化：去首尾空白 + 全部小写。
 * 唯一索引据此判定"同一个邮箱"—— `A@B.com ` 与 `a@b.com` 是同一个账号。
 */
export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

/**
 * 形状校验 —— **刻意不做**完整 RFC 5322（那是没有尽头的）。
 * 只挡明显不是邮箱的输入：必须有 @、两侧非空、域名有点。
 */
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export function isValidEmail(raw: string): boolean {
  const e = normalizeEmail(raw);
  return e.length >= 5 && e.length <= 254 && EMAIL_RE.test(e);
}

/** 口令长度（Alpha 口径：6~64；不做复杂度要求 —— 内网 ≤10 人，长度就够） */
export const PASSWORD_MIN = 6;
export const PASSWORD_MAX = 64;

export function isValidPassword(plain: string): boolean {
  return typeof plain === 'string' && plain.length >= PASSWORD_MIN && plain.length <= PASSWORD_MAX;
}

/* ================= ★ D-324：管理员重置密码用的临时口令 ================= */

/**
 * 字符集**刻意去掉易混字符**（`0`/`O`、`1`/`l`/`I`）：
 * 管理员要把这串东西手抄或念给玩家，`rn` 与 `m` 分不清的代价比多几位熵更贵。
 * 12 位 × 54 字符 ≈ 69 bit，远高于本项目"内网 ≤10 人"的威胁模型。
 */
const TEMP_ALPHABET = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789';

/** 临时口令长度（**只用于生成**；玩家自己设的口令仍按 6~64 校验） */
export const TEMP_PASSWORD_LEN = 12;

/**
 * 生成一个可入库的临时明文口令（**只由调用方当场回显一次，绝不落库、不进日志**）。
 * `randomInt` 走 `node:crypto` ⇒ 不用 `Math.random`（同 `t179` 的随机性纪律）。
 */
export function generateTempPassword(len: number = TEMP_PASSWORD_LEN): string {
  const n = Number.isInteger(len) ? Math.min(Math.max(len, PASSWORD_MIN), PASSWORD_MAX) : TEMP_PASSWORD_LEN;
  let out = '';
  for (let i = 0; i < n; i++) out += TEMP_ALPHABET[randomInt(TEMP_ALPHABET.length)];
  return out;
}
