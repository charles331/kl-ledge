/**
 * Validates a P-256 public key in seal itself, before WebCrypto sees it: not every WebCrypto implementation checks a raw
 * point, so the key agreement must not depend on it. Internal, not part of the public API.
 */

/** The field prime of P-256 (FIPS 186-5, SEC 2). */
const P = 2n ** 256n - 2n ** 224n + 2n ** 192n + 2n ** 96n - 1n;
/** The curve is y² = x³ - 3x + b over GF(p). */
const B = 0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604bn;

function toBigInt(bytes: Uint8Array): bigint {
  let n = 0n;
  for (const byte of bytes) n = (n << 8n) | BigInt(byte);
  return n;
}

/**
 * Whether `raw` is an uncompressed P-256 point that lies on the curve: 65 bytes starting with 0x04, both coordinates below
 * p, and y² = x³ - 3x + b. The point at infinity has no such encoding, and P-256's cofactor is 1, so every point that
 * passes is in the group the key agreement uses.
 */
export function isP256Point(raw: Uint8Array): boolean {
  if (raw.length !== 65 || raw[0] !== 0x04) return false;
  const x = toBigInt(raw.subarray(1, 33));
  const y = toBigInt(raw.subarray(33, 65));
  if (x >= P || y >= P) return false;
  return (y * y - (x * x * x - 3n * x + B)) % P === 0n;
}
