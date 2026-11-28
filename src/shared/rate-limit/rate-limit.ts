import { isIPv4, isIPv6 } from 'node:net';

import type { Request, RequestHandler } from 'express';

import { AppError } from '../errors/app-error.js';

export type RateLimitHit = { count: number; resetAt: number };

/**
 * Where counters live. The in-memory store suits one server process. With
 * several instances, implement this with Redis (INCR + PEXPIRE) so every
 * instance shares the same counters; the middleware does not change.
 */
export type RateLimitStore = {
  hit(key: string, windowMs: number): Promise<RateLimitHit>;
};

export type MemoryRateLimitStoreOptions = {
  now?: () => number;
  /** Upper bound on tracked keys to prevent unbounded memory growth under IP-flooding. */
  maxEntries?: number;
};

const DEFAULT_MAX_ENTRIES = 100_000;

/**
 * Fixed-window counters in a Map, swept as windows expire and bounded by
 * `maxEntries` with oldest-entry eviction so memory stays bounded.
 */
export function createMemoryRateLimitStore(
  nowOrOptions: (() => number) | MemoryRateLimitStoreOptions = {},
): RateLimitStore {
  const options = typeof nowOrOptions === 'function' ? { now: nowOrOptions } : nowOrOptions;
  const now = options.now ?? Date.now;
  const maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
  const counters = new Map<string, RateLimitHit>();
  let nextSweep = 0;

  function sweepExpired(time: number, force = false) {
    if (!force && time < nextSweep) return;
    for (const [key, counter] of counters) {
      if (counter.resetAt <= time) counters.delete(key);
    }
    nextSweep = time + 60_000;
  }

  return {
    hit(key, windowMs) {
      const time = now();
      sweepExpired(time);
      const current = counters.get(key);
      const counter =
        current && current.resetAt > time
          ? { count: current.count + 1, resetAt: current.resetAt }
          : { count: 1, resetAt: time + windowMs };

      if (current) {
        // Re-insert so Map iteration order tracks recency for bounded eviction.
        counters.delete(key);
      } else if (maxEntries > 0 && counters.size >= maxEntries) {
        sweepExpired(time, true);
        while (counters.size >= maxEntries) {
          const oldest = counters.keys().next().value;
          if (oldest === undefined) break;
          counters.delete(oldest);
        }
      }

      if (maxEntries > 0) counters.set(key, counter);
      return Promise.resolve(counter);
    },
  };
}

function parseIpv6Hextets(ip: string): number[] | null {
  const [leftRaw = '', rightRaw] = ip.split('::');
  if (ip.indexOf('::') !== ip.lastIndexOf('::')) return null;

  const parseSide = (side: string): number[] | null => {
    if (!side) return [];
    const parts = side.split(':');
    const out: number[] = [];
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      if (!part) return null;
      if (part.includes('.')) {
        if (i !== parts.length - 1 || !isIPv4(part)) return null;
        const octets = part.split('.').map(Number);
        if (octets.length !== 4 || octets.some((o) => Number.isNaN(o))) return null;
        out.push(((octets[0] ?? 0) << 8) | (octets[1] ?? 0));
        out.push(((octets[2] ?? 0) << 8) | (octets[3] ?? 0));
      } else {
        const value = Number.parseInt(part, 16);
        if (Number.isNaN(value) || value < 0 || value > 0xffff) return null;
        out.push(value);
      }
    }
    return out;
  };

  const left = parseSide(leftRaw);
  const right = rightRaw !== undefined ? parseSide(rightRaw) : [];
  if (!left || !right) return null;

  const missing = 8 - left.length - right.length;
  if (rightRaw === undefined ? missing !== 0 : missing < 0) return null;

  return [...left, ...Array<number>(missing).fill(0), ...right];
}

/**
 * Normalizes a client IP for rate-limit bucketing:
 * - IPv4-mapped IPv6 addresses (`::ffff:x.x.x.x`) are unwrapped to IPv4 so
 *   dual-stack IPv4 clients don't collapse into one bucket.
 * - Native IPv6 addresses are normalized to their `/64` subnet prefix so a
 *   client rotating interface identifiers within a `/64` allocation cannot
 *   bypass rate limits.
 */
export function normalizeClientIp(ip: string | undefined): string {
  if (!ip) return 'unknown';
  const trimmed = ip.trim();
  if (!trimmed) return 'unknown';

  const zoneIndex = trimmed.indexOf('%');
  const clean = zoneIndex === -1 ? trimmed : trimmed.slice(0, zoneIndex);

  if (isIPv4(clean)) return clean;
  if (!isIPv6(clean)) return trimmed;

  const hextets = parseIpv6Hextets(clean);
  if (!hextets) return trimmed;

  // Unwrap IPv4-mapped IPv6 (::ffff:0:0/96) to dotted-quad IPv4.
  if (
    hextets[0] === 0 &&
    hextets[1] === 0 &&
    hextets[2] === 0 &&
    hextets[3] === 0 &&
    hextets[4] === 0 &&
    hextets[5] === 0xffff
  ) {
    const hi = hextets[6] ?? 0;
    const lo = hextets[7] ?? 0;
    return `${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`;
  }

  return `${(hextets[0] ?? 0).toString(16)}:${(hextets[1] ?? 0).toString(16)}:${(hextets[2] ?? 0).toString(16)}:${(hextets[3] ?? 0).toString(16)}::/64`;
}

type RateLimitOptions = {
  store: RateLimitStore;
  /** Distinguishes limiters that share a store, e.g. "api" vs "auth". */
  name: string;
  limit: number;
  windowMs: number;
  key?: (req: Request) => string;
  now?: () => number;
};

/**
 * Rejects requests over `limit` per `windowMs` with 429 and `Retry-After`, and
 * reports the budget in the standard `RateLimit-*` headers.
 */
export function rateLimit({
  store,
  name,
  limit,
  windowMs,
  key = (req) => normalizeClientIp(req.ip),
  now = Date.now,
}: RateLimitOptions): RequestHandler {
  return async (req, res, next) => {
    const { count, resetAt } = await store.hit(`${name}:${key(req)}`, windowMs);
    const resetSeconds = Math.max(0, Math.ceil((resetAt - now()) / 1000));

    res.setHeader('RateLimit-Limit', String(limit));
    res.setHeader('RateLimit-Remaining', String(Math.max(0, limit - count)));
    res.setHeader('RateLimit-Reset', String(resetSeconds));

    if (count > limit) throw AppError.tooManyRequests(Math.max(1, resetSeconds));
    next();
  };
}
