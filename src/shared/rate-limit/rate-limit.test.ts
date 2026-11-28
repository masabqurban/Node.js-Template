import type { Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';

import { createMemoryRateLimitStore, normalizeClientIp, rateLimit } from './rate-limit.js';

describe('memory rate limit store', () => {
  it('counts within a window and resets after it', async () => {
    let time = 1_000;
    const store = createMemoryRateLimitStore(() => time);

    expect(await store.hit('ip', 500)).toEqual({ count: 1, resetAt: 1_500 });
    expect((await store.hit('ip', 500)).count).toBe(2);
    expect((await store.hit('other', 500)).count).toBe(1);

    time = 1_500;
    expect(await store.hit('ip', 500)).toEqual({ count: 1, resetAt: 2_000 });
  });

  it('bounds memory by sweeping expired entries and evicting oldest keys under floods', async () => {
    let time = 1_000;
    const store = createMemoryRateLimitStore({ now: () => time, maxEntries: 3 });

    await store.hit('k1', 100); // expires at 1_100
    await store.hit('k2', 5_000);
    await store.hit('k3', 5_000);

    // Expired k1 should be swept first before evicting active k2/k3.
    time = 1_200;
    await store.hit('k4', 5_000);
    expect((await store.hit('k2', 5_000)).count).toBe(2);
    expect((await store.hit('k3', 5_000)).count).toBe(2);

    // Flood with new active keys when all slots are active: oldest (k4) is evicted.
    await store.hit('k5', 5_000);
    expect((await store.hit('k4', 5_000)).count).toBe(1);
  });
});

describe('normalizeClientIp', () => {
  it('keeps IPv4 addresses and unwraps IPv4-mapped IPv6 addresses', () => {
    expect(normalizeClientIp('203.0.113.42')).toBe('203.0.113.42');
    expect(normalizeClientIp('::ffff:203.0.113.42')).toBe('203.0.113.42');
    expect(normalizeClientIp('::FFFF:192.0.2.10')).toBe('192.0.2.10');
    expect(normalizeClientIp('0:0:0:0:0:ffff:cb00:712a')).toBe('203.0.113.42');
    expect(normalizeClientIp(undefined)).toBe('unknown');
  });

  it('normalizes IPv6 addresses to their /64 subnet', () => {
    expect(normalizeClientIp('2001:0db8:85a3:0001::1')).toBe('2001:db8:85a3:1::/64');
    expect(normalizeClientIp('2001:db8:85a3:1:ffff:ffff:ffff:ffff')).toBe('2001:db8:85a3:1::/64');
    expect(normalizeClientIp('2001:db8:85a3:2::1')).toBe('2001:db8:85a3:2::/64');
    expect(normalizeClientIp('::1')).toBe('0:0:0:0::/64');
  });

  it('buckets requests from the same IPv6 /64 together in rateLimit middleware', async () => {
    const store = createMemoryRateLimitStore({ now: () => 1_000 });
    const middleware = rateLimit({
      store,
      name: 'auth',
      limit: 2,
      windowMs: 60_000,
      now: () => 1_000,
    });

    const callFrom = async (ip: string) => {
      const headers: Record<string, string> = {};
      const res = {
        setHeader(name: string, value: string) {
          headers[name] = value;
        },
      } as unknown as Response;
      const next = vi.fn();
      await middleware({ ip } as Request, res, next);
      return { headers, next };
    };

    const first = await callFrom('2001:db8:1:2::1');
    expect(first.headers['RateLimit-Remaining']).toBe('1');
    const second = await callFrom('2001:db8:1:2:dead:beef::99');
    expect(second.headers['RateLimit-Remaining']).toBe('0');
    await expect(callFrom('2001:db8:1:2:cafe::42')).rejects.toMatchObject({
      status: 429,
      code: 'TOO_MANY_REQUESTS',
    });
  });
});
