import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

type ScryptParams = { N: number; r: number; p: number; maxmem: number };

const scryptAsync = promisify(scrypt) as (
  password: string,
  salt: Buffer,
  keylen: number,
  options: ScryptParams,
) => Promise<Buffer>;

const KEY_LENGTH = 64;
const MAX_MEMORY = 256 * 1024 * 1024;
const POSITIVE_INT_RE = /^[1-9]\d*$/;
const BASE64_RE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

function parsePositiveInt(value: string): number | null {
  if (!POSITIVE_INT_RE.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function decodeBase64(value: string, minBytes: number, maxBytes: number): Buffer | null {
  if (!value || value.length > maxBytes * 2 || !BASE64_RE.test(value)) return null;
  const bytes = Buffer.from(value, 'base64');
  if (bytes.length < minBytes || bytes.length > maxBytes) return null;
  return bytes;
}

/**
 * Password hashing with scrypt, built into Node: no native add-on to compile.
 * The output is `scrypt$N$r$p$salt$hash`, so each hash records its own
 * parameters and the cost can be raised later without breaking old hashes.
 */
export function createPasswordHasher(costLog2: number) {
  const params: ScryptParams = { N: 2 ** costLog2, r: 8, p: 1, maxmem: MAX_MEMORY };

  async function hash(password: string): Promise<string> {
    const salt = randomBytes(16);
    const derived = await scryptAsync(password, salt, KEY_LENGTH, params);
    return [
      'scrypt',
      params.N,
      params.r,
      params.p,
      salt.toString('base64'),
      derived.toString('base64'),
    ].join('$');
  }

  async function verify(password: string, stored: string): Promise<boolean> {
    const parts = stored.split('$');
    if (parts.length !== 6) return false;
    const [scheme, nStr, rStr, pStr, salt, expected] = parts;
    if (scheme !== 'scrypt' || !nStr || !rStr || !pStr || !salt || !expected) return false;

    const N = parsePositiveInt(nStr);
    const r = parsePositiveInt(rStr);
    const p = parsePositiveInt(pStr);
    if (N === null || r === null || p === null) return false;
    if (N < 2 || N > 2 ** 20 || (N & (N - 1)) !== 0) return false;
    if (r > 64 || p > 64) return false;
    // OpenSSL scrypt rejects parameter sets whose working buffers exceed maxmem.
    if (128 * r * (N + p + 2) > MAX_MEMORY) return false;

    const saltBytes = decodeBase64(salt, 16, 128);
    const expectedBytes = decodeBase64(expected, 16, 128);
    if (!saltBytes || !expectedBytes) return false;

    const actual = await scryptAsync(password, saltBytes, expectedBytes.length, {
      N,
      r,
      p,
      maxmem: MAX_MEMORY,
    });
    return timingSafeEqual(actual, expectedBytes);
  }

  return { hash, verify };
}

export type PasswordHasher = ReturnType<typeof createPasswordHasher>;

/** URL-safe random token with `bytes` bytes of entropy. */
export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

/** Refresh tokens are stored as SHA-256 hashes, so a database leak can't be replayed. */
export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}
