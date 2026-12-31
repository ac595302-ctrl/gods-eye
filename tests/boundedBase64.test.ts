import assert from 'node:assert/strict';
import { Base64InputError, decodeBoundedBase64 } from '../src/platform/network/server/boundedBase64';

for (let length = 0; length <= 12; length++) {
  const expected = Buffer.alloc(length, 255);
  const base64 = expected.toString('base64');
  assert.deepEqual(decodeBoundedBase64(base64, length), expected);
  assert.deepEqual(decodeBoundedBase64(base64.replace(/=/g, ''), length), expected);
  assert.deepEqual(decodeBoundedBase64(base64.replace(/\//g, '_'), length), expected);
  assert.deepEqual(decodeBoundedBase64(` \n${base64}\r\n`, length), expected);
  if (length) assert.throws(() => decodeBoundedBase64(base64, length - 1), (error) => error instanceof Base64InputError && error.status === 413);
}
for (const invalid of ['A', 'AAAA===', 'AA=A', 'AA?', '==', 'A===', 'data:image/png;base64,AAAA', { toString: () => 'AAAA' }]) {
  assert.throws(() => decodeBoundedBase64(invalid, 100), (error) => error instanceof Base64InputError && error.status === 400);
}
const originalFrom = Buffer.from;
let decoded = false;
try {
  Buffer.from = ((...args: unknown[]) => { decoded = true; return Reflect.apply(originalFrom, Buffer, args); }) as typeof Buffer.from;
  assert.throws(() => decodeBoundedBase64('AAAA', 2), Base64InputError);
  assert.equal(decoded, false, 'over-limit input must not reach the binary allocator');
} finally { Buffer.from = originalFrom; }
console.log('Document base64 pre-allocation contracts passed.');
