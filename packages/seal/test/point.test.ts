import { afterEach, describe, expect, it, vi } from 'vitest';
import { b64u, fingerprint, generateIdentity, importIdentity, importPublicKey, keyDigest, startHandshake } from '../src/index.js';
import vectors from './vectors.json' with { type: 'json' };

const v = vectors;
const P = 2n ** 256n - 2n ** 224n + 2n ** 192n + 2n ** 96n - 1n;
const be32 = (n: bigint) => Uint8Array.from({ length: 32 }, (_, i) => Number((n >> BigInt(8 * (31 - i))) & 0xffn));
const point = (x: bigint, y: bigint, prefix = 0x04) => b64u(Uint8Array.from([prefix, ...be32(x), ...be32(y)]));

/** A point of P-256 with x = 0 (b is a square mod p), and its y. */
const Y0 = 0x66485c780e2f83d72433bd5d84a06bb6541c2af31dae871728bf856a174f93f4n;

const notOnCurve = {
  'the frozen vector': v.offCurve,
  'x and y zero': point(0n, 0n),
  'y off by one': point(0n, Y0 + 1n),
  'x not below p, though x - p is on the curve': point(P, Y0),
  'y not below p': point(0n, 2n ** 256n - 1n),
};

/**
 * Some WebCrypto implementations import a raw point without checking it lies on the curve. This one imports a key that
 * is valid in its place, so only seal's own check can refuse the point.
 */
async function withLenientWebCrypto() {
  const subtle = globalThis.crypto.subtle;
  const real = subtle.importKey.bind(subtle);
  const stand = Buffer.from(v.pc.publicKey, 'base64url');
  vi.spyOn(subtle, 'importKey').mockImplementation(((format: string, data: BufferSource, algo: never, extractable: boolean, usages: KeyUsage[]) =>
    real(format as 'raw', format === 'raw' && (algo as { name?: string }).name === 'ECDH' ? stand : data, algo, extractable, usages)) as typeof subtle.importKey);
}

afterEach(() => { vi.restoreAllMocks(); });

describe('public keys are checked by seal itself, not left to WebCrypto', () => {
  for (const [what, key] of Object.entries(notOnCurve)) {
    it(`refuses a point that is not on the curve: ${what}`, async () => {
      await withLenientWebCrypto();
      await expect(importPublicKey(key)).rejects.toMatchObject({ name: 'SealError', code: 'bad_key' });
    });
  }

  it('refuses such a point at every entry that takes a public key', async () => {
    await withLenientWebCrypto();
    const device = await importIdentity(v.device.pkcs8);
    await expect(fingerprint(v.offCurve)).rejects.toMatchObject({ code: 'bad_key' });
    await expect(keyDigest(v.offCurve)).rejects.toMatchObject({ code: 'bad_key' });
    await expect(startHandshake(device, 'device', v.offCurve)).rejects.toMatchObject({ code: 'bad_key' });
    const hs = await startHandshake(device, 'device', v.pc.publicKey);
    await expect(hs.finish(v.offCurve)).rejects.toMatchObject({ code: 'bad_key' });
  });

  it('refuses a compressed or wrongly sized encoding', async () => {
    await expect(importPublicKey(point(0n, Y0, 0x02))).rejects.toMatchObject({ code: 'bad_key' });
    await expect(importPublicKey(b64u(new Uint8Array([0x04, ...be32(0n)])))).rejects.toMatchObject({ code: 'bad_key' });
    await expect(importPublicKey(b64u(new Uint8Array([0x00])))).rejects.toMatchObject({ code: 'bad_key' });
  });

  it('accepts points on the curve as before', async () => {
    const fresh = await Promise.all(Array.from({ length: 20 }, () => generateIdentity()));
    for (const key of [v.pc.publicKey, v.device.publicKey, ...fresh.map((f) => f.publicKey), point(0n, Y0), point(0n, P - Y0)]) {
      await expect(importPublicKey(key)).resolves.toBeDefined();
    }
  });
});
