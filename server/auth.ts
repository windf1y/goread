import crypto from 'node:crypto';

/**
 * Access-verification primitives for the self-hosted GoRead server.
 *
 * There are no accounts or usernames: a single shared access passphrase is
 * stored as a salted scrypt hash and checked once per browser/app session.
 * - Session tokens and pairing codes are stored as SHA-256 hashes; the raw
 *   values leave the server only in an HttpOnly cookie / one-time claim reply.
 * - Pairing codes are short-lived, single-use, and only creatable by an already
 *   authenticated web session.
 */

export const SESSION_COOKIE = 'goread_session';
export const SESSION_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
export const PAIRING_TTL_MS = 5 * 60 * 1000;
export const LOGIN_WINDOW_MS = 10 * 60 * 1000;
export const LOGIN_LIMIT_PER_IP = 8;
export const PAIR_CLAIM_LIMIT_PER_IP = 12;

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;
const SALT_BYTES = 16;

// No 0/O or 1/I: pairing codes are read from a screen and sometimes typed by hand.
const PAIRING_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const PAIRING_ALPHABET_SET = new Set(PAIRING_ALPHABET);
const PAIRING_CODE_LENGTH = 12;

function deriveKey(password: string, salt: Buffer, keylen: number, options: crypto.ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, keylen, options, (error, key) => {
      if (error) reject(error);
      else resolve(key as Buffer);
    });
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(SALT_BYTES);
  const hash = await deriveKey(password, salt, SCRYPT_KEYLEN, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P });
  return ['scrypt', SCRYPT_N, SCRYPT_R, SCRYPT_P, salt.toString('base64'), hash.toString('base64')].join('$');
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  try {
    const parts = stored.split('$');
    if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
    const n = Number(parts[1]);
    const r = Number(parts[2]);
    const p = Number(parts[3]);
    if (!Number.isInteger(n) || !Number.isInteger(r) || !Number.isInteger(p)) return false;
    // Refuse malformed/absurd parameters rather than letting a corrupt DB row
    // allocate gigabytes of memory.
    if (n < 16384 || n > 1048576 || r < 1 || r > 32 || p < 1 || p > 16) return false;
    const salt = Buffer.from(parts[4], 'base64');
    const expected = Buffer.from(parts[5], 'base64');
    if (salt.length < 8 || expected.length < 16) return false;
    const actual = await deriveKey(password, salt, expected.length, { N: n, r, p });
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export function validatePassword(value: unknown): { ok: true; value: string } | { ok: false; message: string } {
  if (typeof value !== 'string') return { ok: false, message: '校验口令格式不正确。' };
  if (value.length < 8) return { ok: false, message: '校验口令至少需要 8 位。' };
  if (value.length > 128) return { ok: false, message: '校验口令不能超过 128 位。' };
  if (!value.trim()) return { ok: false, message: '校验口令不能全部是空格。' };
  return { ok: true, value };
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function generatePairingCode(): string {
  // 256 is a multiple of 32, so masking the low five bits is uniform.
  const compact = Array.from(crypto.randomBytes(PAIRING_CODE_LENGTH), (byte) => PAIRING_ALPHABET[byte & 31]).join('');
  return formatPairingCode(compact);
}

export function formatPairingCode(compact: string): string {
  return compact.replace(/(.{4})(?=.)/g, '$1-');
}

/**
 * Accepts what people naturally type (lowercase, spaces, missing hyphens) and
 * returns the canonical XXXXX-XXXX-XXXX form, or null when it cannot be a code.
 */
export function normalizePairingCode(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const upper = value.trim().toUpperCase();
  let compact = '';
  for (const char of upper) {
    if (char === '-' || /\s/.test(char)) continue;
    if (!PAIRING_ALPHABET_SET.has(char)) return null;
    compact += char;
  }
  if (compact.length !== PAIRING_CODE_LENGTH) return null;
  return formatPairingCode(compact);
}

export function compactPairingCode(value: string): string {
  return value.replace(/-/g, '');
}

export function parseSessionCookie(cookieHeader: string | undefined, name = SESSION_COOKIE): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    if (part.slice(0, index).trim() !== name) continue;
    const raw = part.slice(index + 1).trim();
    try {
      return decodeURIComponent(raw) || null;
    } catch {
      return raw || null;
    }
  }
  return null;
}

/**
 * Small in-memory fixed-window failure limiter. Only failures are recorded, so
 * successful logins never consume the budget. Memory is bounded by pruning and
 * a hard entry cap; entries are also removed when they expire.
 */
export class FailureLimiter {
  private readonly buckets = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly maxEntries = 512,
  ) {}

  check(key: string, now = Date.now()): { allowed: boolean; retryAfterSec: number } {
    const bucket = this.buckets.get(key);
    if (!bucket) return { allowed: true, retryAfterSec: 0 };
    if (bucket.resetAt <= now) {
      this.buckets.delete(key);
      return { allowed: true, retryAfterSec: 0 };
    }
    if (bucket.count >= this.limit) {
      return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)) };
    }
    return { allowed: true, retryAfterSec: 0 };
  }

  recordFailure(key: string, now = Date.now()): void {
    const existing = this.buckets.get(key);
    if (existing && existing.resetAt > now) {
      existing.count += 1;
    } else {
      this.buckets.set(key, { count: 1, resetAt: now + this.windowMs });
    }
    if (this.buckets.size > this.maxEntries) this.prune(now);
  }

  reset(key: string): void {
    this.buckets.delete(key);
  }

  private prune(now: number): void {
    for (const [key, bucket] of this.buckets) {
      if (bucket.resetAt <= now) this.buckets.delete(key);
    }
    // If every bucket is still active, drop the oldest-inserted ones (Map keeps
    // insertion order). This is only a DoS safeguard, never a security check.
    while (this.buckets.size > this.maxEntries) {
      const oldest = this.buckets.keys().next().value as string | undefined;
      if (oldest === undefined) break;
      this.buckets.delete(oldest);
    }
  }
}
