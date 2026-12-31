import assert from 'node:assert/strict';
import { OAuthStartHandoff } from '../src/features/external-apps/server/oauth/oauthStartHandoff';

let now = 1_000;
const handoffs = new OAuthStartHandoff(() => now, 1);
const callback = 'https://callback.example';
const target = 'http://localhost:3000';
const token = handoffs.issue(callback, target);
assert.throws(() => handoffs.issue(callback, target), /Too many pending/);
assert.equal(handoffs.consume(token, callback, 'https://evil.example'), false, 'a mismatched target consumes the token');
assert.equal(handoffs.consume(token, callback, target), false, 'a token cannot be replayed');
const expiring = handoffs.issue(callback, target);
now += 60_000;
assert.equal(handoffs.consume(expiring, callback, target), false, 'expired handoffs fail closed');
assert.equal(handoffs.consume('forged', callback, target), false);
assert.equal(handoffs.consume(undefined, callback, target), false);
assert.equal(handoffs.consume(handoffs.issue(callback, target), callback, target), true);

console.log('OAuth start handoffs are origin-bound, one-use, expiring, and capacity-bounded.');
