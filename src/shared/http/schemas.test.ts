import { describe, expect, it } from 'vitest';

import { emailSchema, paginationQuery } from './schemas.js';

describe('emailSchema', () => {
  it('trims surrounding whitespace and lowercases before validating', () => {
    expect(emailSchema.parse(' demo@example.com ')).toBe('demo@example.com');
    expect(emailSchema.parse('  Grace.Hopper@Example.COM\t')).toBe('grace.hopper@example.com');
  });

  it('rejects whitespace-only and invalid emails', () => {
    expect(() => emailSchema.parse('   ')).toThrow();
    expect(() => emailSchema.parse('not-an-email')).toThrow();
  });
});

describe('paginationQuery', () => {
  it('falls back to defaults when query values are empty', () => {
    expect(paginationQuery.parse({})).toEqual({ page: 1, pageSize: 10 });
    expect(paginationQuery.parse({ page: '', pageSize: '' })).toEqual({ page: 1, pageSize: 10 });
    expect(paginationQuery.parse({ page: '   ', pageSize: '\t' })).toEqual({
      page: 1,
      pageSize: 10,
    });
  });

  it('parses valid values and rejects invalid ones', () => {
    expect(paginationQuery.parse({ page: '3', pageSize: '25' })).toEqual({
      page: 3,
      pageSize: 25,
    });
    expect(() => paginationQuery.parse({ page: '0' })).toThrow();
    expect(() => paginationQuery.parse({ page: 'abc' })).toThrow();
    expect(() => paginationQuery.parse({ pageSize: '101' })).toThrow();
  });
});
