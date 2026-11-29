import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { utf8Encode } from '../src/core/base64';
import { gitBlobSha1, sha1Hex } from '../src/core/sha1';

function nodeSha1(buffer: Buffer): string {
  return crypto.createHash('sha1').update(buffer).digest('hex');
}

describe('sha1', () => {
  it('matches known SHA-1 vectors', () => {
    expect(sha1Hex(new Uint8Array())).toBe('da39a3ee5e6b4b0d3255bfef95601890afd80709');
    expect(sha1Hex(utf8Encode('abc'))).toBe(
      'a9993e364706816aba3e25717850c26c9cd0d89d',
    );
    expect(sha1Hex(utf8Encode('The quick brown fox jumps over the lazy dog'))).toBe(
      '2fd4e1c67a2d28fced849ee1bb76e7391b93eb12',
    );
  });

  it('matches Node crypto for random payloads', () => {
    for (const length of [0, 1, 55, 56, 57, 63, 64, 65, 128, 1000]) {
      const bytes = new Uint8Array(length);
      for (let i = 0; i < length; i++) bytes[i] = (i * 37 + length) & 0xff;
      expect(sha1Hex(bytes)).toBe(nodeSha1(Buffer.from(bytes)));
    }
  });

  it('computes Git blob ids exactly like git', () => {
    for (const text of ['', 'hello', 'a'.repeat(1000), 'こんにちは世界']) {
      const bytes = utf8Encode(text);
      const expected = crypto
        .createHash('sha1')
        .update(Buffer.concat([Buffer.from(`blob ${bytes.length}\0`), Buffer.from(bytes)]))
        .digest('hex');
      expect(gitBlobSha1(bytes)).toBe(expected);
    }
  });
});
