import assert from 'node:assert/strict';
import { OAuthRefreshFlights } from '../src/features/external-apps/server/oauth/oauthRefreshFlights';
import type { StoredOAuthToken } from '../src/features/external-apps/server/oauth/oauthTokenStore';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

const flights = new OAuthRefreshFlights();
const oldToken: StoredOAuthToken = { accessToken: 'old-access', refreshToken: 'old-refresh', connectedAt: 1 };
const newToken: StoredOAuthToken = { accessToken: 'new-access', refreshToken: 'new-refresh', connectedAt: 2 };
const oldWork = deferred<StoredOAuthToken>();
const newWork = deferred<StoredOAuthToken>();
let oldCalls = 0;
let newCalls = 0;

const oldFirst = flights.run('x', oldToken, async () => { oldCalls += 1; return oldWork.promise; });
const oldSecond = flights.run('x', { ...oldToken }, async () => { oldCalls += 1; return oldWork.promise; });
assert.strictEqual(oldFirst, oldSecond, 'concurrent reads of the same rotated token share one provider refresh');
const newFirst = flights.run('x', newToken, async () => { newCalls += 1; return newWork.promise; });
assert.notStrictEqual(newFirst, oldFirst, 'a reconnected account must not inherit the old refresh result');
await Promise.resolve();
assert.equal(oldCalls, 1);
assert.equal(newCalls, 1);

oldWork.resolve({ ...oldToken, accessToken: 'refreshed-old' });
assert.equal((await oldFirst).accessToken, 'refreshed-old');
const newSecond = flights.run('x', { ...newToken }, async () => { newCalls += 1; return newWork.promise; });
assert.strictEqual(newFirst, newSecond, 'clearing an older flight must not evict a newer one');
newWork.resolve({ ...newToken, accessToken: 'refreshed-new' });
assert.equal((await newFirst).accessToken, 'refreshed-new');
assert.equal(newCalls, 1);

const failure = deferred<StoredOAuthToken>();
const failed = flights.run('gmail', oldToken, () => failure.promise);
failure.reject(new Error('provider unavailable'));
await assert.rejects(failed, /provider unavailable/);
const retried = flights.run('gmail', oldToken, async () => ({ ...oldToken, accessToken: 'retry-access' }));
assert.notStrictEqual(retried, failed, 'a failed refresh cannot permanently poison the token generation');
assert.equal((await retried).accessToken, 'retry-access');

console.log('OAuth refresh flights share exact generations, isolate reconnects, and clear failures.');
