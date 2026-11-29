import { describe, expect, it } from 'vitest';
import { base64ToBytes, bytesToBase64 } from '../src/core/base64';

function randomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  for (let i = 0; i < length; i++) bytes[i] = Math.floor(Math.random() * 256);
  return bytes;
}

describe('base64', () => {
  it('encodes exactly like Node Buffer for every length modulo 3', () => {
    for (let length = 0; length <= 64; length++) {
      const bytes = randomBytes(length);
      expect(bytesToBase64(bytes)).toBe(Buffer.from(bytes).toString('base64'));
    }
  });

  it('round-trips random data', () => {
    for (const length of [0, 1, 2, 3, 4, 5, 100, 4096]) {
      const bytes = randomBytes(length);
      expect(base64ToBytes(bytesToBase64(bytes))).toEqual(bytes);
    }
  });

  it('decodes GitHub-style base64 with embedded newlines', () => {
    const text = 'hello world';
    const wrapped = Buffer.from(text).toString('base64').replace(/(.{4})/g, '$1\n');
    expect(Buffer.from(base64ToBytes(wrapped)).toString()).toBe(text);
  });

  it('decodes URL-safe base64', () => {
    const encoded = Buffer.from([0xfb, 0xff, 0xbf]).toString('base64url');
    expect(Array.from(base64ToBytes(encoded))).toEqual([0xfb, 0xff, 0xbf]);
  });

  it('rejects invalid characters', () => {
    expect(() => base64ToBytes('abc$')).toThrow();
  });
});
