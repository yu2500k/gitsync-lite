import { utf8Encode } from './base64';

function rotl(value: number, bits: number): number {
  return ((value << bits) | (value >>> (32 - bits))) >>> 0;
}

/** Hex-encoded SHA-1 digest of the given bytes. */
export function sha1Hex(bytes: Uint8Array): string {
  const length = bytes.length;
  const withOne = length + 1;
  const padded = withOne + ((56 - (withOne % 64) + 64) % 64);
  const total = padded + 8;

  const buffer = new Uint8Array(total);
  buffer.set(bytes);
  buffer[length] = 0x80;

  const bitLength = length * 8;
  const high = Math.floor(bitLength / 0x100000000);
  const low = bitLength >>> 0;

  buffer[total - 8] = (high >>> 24) & 0xff;
  buffer[total - 7] = (high >>> 16) & 0xff;
  buffer[total - 6] = (high >>> 8) & 0xff;
  buffer[total - 5] = high & 0xff;
  buffer[total - 4] = (low >>> 24) & 0xff;
  buffer[total - 3] = (low >>> 16) & 0xff;
  buffer[total - 2] = (low >>> 8) & 0xff;
  buffer[total - 1] = low & 0xff;

  let h0 = 0x67452301;
  let h1 = 0xefcdab89;
  let h2 = 0x98badcfe;
  let h3 = 0x10325476;
  let h4 = 0xc3d2e1f0;

  const w = new Uint32Array(80);

  for (let offset = 0; offset < total; offset += 64) {
    for (let i = 0; i < 16; i++) {
      const p = offset + i * 4;
      w[i] =
        ((buffer[p] << 24) |
          (buffer[p + 1] << 16) |
          (buffer[p + 2] << 8) |
          buffer[p + 3]) >>>
        0;
    }
    for (let i = 16; i < 80; i++) {
      w[i] = rotl(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;

    for (let i = 0; i < 80; i++) {
      let f: number;
      let k: number;
      if (i < 20) {
        f = (b & c) | (~b & d);
        k = 0x5a827999;
      } else if (i < 40) {
        f = b ^ c ^ d;
        k = 0x6ed9eba1;
      } else if (i < 60) {
        f = (b & c) | (b & d) | (c & d);
        k = 0x8f1bbcdc;
      } else {
        f = b ^ c ^ d;
        k = 0xca62c1d6;
      }

      const temp =
        ((((a << 5) | (a >>> 27)) >>> 0) +
          (f >>> 0) +
          e +
          k +
          w[i]) >>>
        0;

      e = d;
      d = c;
      c = rotl(b, 30);
      b = a;
      a = temp;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
  }

  return [h0, h1, h2, h3, h4]
    .map((value) => value.toString(16).padStart(8, '0'))
    .join('');
}

/**
 * Git object id ("blob sha") for the given content. GitHub's tree/blob API
 * uses exactly this hash, so it can be compared with local content without
 * downloading anything.
 */
export function gitBlobSha1(bytes: Uint8Array): string {
  const header = utf8Encode(`blob ${bytes.length}\u0000`);
  const buffer = new Uint8Array(header.length + bytes.length);
  buffer.set(header, 0);
  buffer.set(bytes, header.length);
  return sha1Hex(buffer);
}
