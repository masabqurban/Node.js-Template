import { describe, expect, it } from 'vitest';

import { createPasswordHasher, randomToken, sha256 } from './crypto.js';

describe('password hashing', () => {
  const hasher = createPasswordHasher(10);

  it('verifies the right password only', async () => {
    const hash = await hasher.hash('correct horse');
    expect(hash).toMatch(/^scrypt\$1024\$8\$1\$/);
    await expect(hasher.verify('correct horse', hash)).resolves.toBe(true);
    await expect(hasher.verify('wrong horse', hash)).resolves.toBe(false);
  });

  it('salts every hash', async () => {
    expect(await hasher.hash('same')).not.toBe(await hasher.hash('same'));
  });

  it('keeps verifying hashes made with a different cost', async () => {
    const old = await createPasswordHasher(11).hash('legacy');
    await expect(hasher.verify('legacy', old)).resolves.toBe(true);
  });

  it('rejects malformed hashes instead of throwing', async () => {
    const validSalt = Buffer.alloc(16, 1).toString('base64');
    const validKey = Buffer.alloc(64, 2).toString('base64');

    const malformed = [
      'not-a-hash',
      `scrypt$1024$8$1$${validSalt}$${validKey}$extra`,
      `scrypt$0$8$1$${validSalt}$${validKey}`,
      `scrypt$-1024$8$1$${validSalt}$${validKey}`,
      `scrypt$1000$8$1$${validSalt}$${validKey}`, // not a power of 2
      `scrypt$1024.5$8$1$${validSalt}$${validKey}`,
      `scrypt$abc$8$1$${validSalt}$${validKey}`,
      `scrypt$262144$8$1$${validSalt}$${validKey}`, // exceeds MAX_MEMORY (256 MiB)
      `scrypt$1024$0$1$${validSalt}$${validKey}`,
      `scrypt$1024$8$0$${validSalt}$${validKey}`,
      `scrypt$1024$100$1$${validSalt}$${validKey}`,
      `scrypt$1024$8$1$!!!$${validKey}`, // invalid base64 salt
      `scrypt$1024$8$1$${validSalt}$!!!`, // invalid base64 hash (would decode to 0 bytes)
      `scrypt$1024$8$1$${Buffer.alloc(4).toString('base64')}$${validKey}`, // salt too short
      `scrypt$1024$8$1$${validSalt}$${Buffer.alloc(4).toString('base64')}`, // key too short
    ];

    for (const candidate of malformed) {
      await expect(hasher.verify('x', candidate)).resolves.toBe(false);
    }
  });
});

describe('tokens', () => {
  it('creates unique URL-safe tokens and stable digests', () => {
    expect(randomToken()).toMatch(/^[\w-]{43}$/);
    expect(randomToken()).not.toBe(randomToken());
    expect(sha256('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});
