/** The one-time code of an invitation on the same network (22 Dec 2026): where the host listens, and a secret of 96
 * bits that only the two of them know. Thirty letters in six groups, without the ones that look alike (I, L, O, U). */
const LETTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ', BYTES = 18;
export type Invite = { address: string; port: number; secret: Uint8Array };

const check = (bytes: Uint8Array) => { let sum = 7; for (const byte of bytes) sum = (sum * 31 + byte) % 61; return sum; };
export function writeCode({ address, port, secret }: Invite): string {
  const bytes = new Uint8Array(BYTES); bytes.set(address.split('.').map(Number)); bytes[4] = port >> 8; bytes[5] = port & 255; bytes.set(secret, 6);
  let bits = 0n; for (const byte of bytes) bits = (bits << 8n) | BigInt(byte);
  bits = (bits << 6n) | BigInt(check(bytes));
  let out = ''; for (let n = 0; n < 30; n++) { out = LETTERS[Number(bits & 31n)] + out; bits >>= 5n; }
  return out.match(/.{5}/g)!.join('-');
}
/** Null when it is not such a code, or was typed wrong. */
export function readCode(text: string): Invite | null {
  const plain = text.toUpperCase().replace(/[\s-]+/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  if (plain.length !== 30) return null;
  let bits = 0n; for (const letter of plain) { const at = LETTERS.indexOf(letter); if (at < 0) return null; bits = (bits << 5n) | BigInt(at); }
  const sum = Number(bits & 63n); bits >>= 6n;
  const bytes = new Uint8Array(BYTES); for (let n = BYTES - 1; n >= 0; n--) { bytes[n] = Number(bits & 255n); bits >>= 8n; }
  if (sum !== check(bytes)) return null;
  const port = bytes[4] * 256 + bytes[5];
  return port ? { address: bytes.subarray(0, 4).join('.'), port, secret: bytes.slice(6) } : null;
}
