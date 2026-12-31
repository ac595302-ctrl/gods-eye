import assert from 'node:assert/strict';
import { temporaryCallbackReady } from '../src/features/external-apps/server/oauth/oauthCallbackHealth';

const offline = 'https://offline-fixture-20260928.trycloudflare.com/auth/x/callback';
let calls = 0;
const missing = async (_hostname: string) => { calls++; throw Object.assign(new Error('not found'), { code: 'ENOTFOUND' }); };
assert.equal(await temporaryCallbackReady(offline, missing as never), false);
assert.equal(await temporaryCallbackReady(offline, missing as never), false, 'bounded repeat checks use short-lived cache');
assert.equal(calls, 1);
assert.equal(await temporaryCallbackReady('http://127.0.0.1:3000/auth/x/callback', missing as never), true, 'normal loopback callbacks do not require tunnel DNS');
assert.equal(await temporaryCallbackReady('https://stable.example.test/auth/x/callback', missing as never), true, 'the server does not pretend to verify registered stable hosts');
assert.equal(await temporaryCallbackReady('not-a-url', missing as never), false);
console.log('Temporary callback offline detection, cache, and ordinary callback boundaries passed.');
