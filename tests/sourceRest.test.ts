import assert from 'node:assert/strict';
import { forgetRestingSources, readUnlessResting } from '../src/features/global-feed/server/ingestion/sourceRest';

// A source that failed rests, longer each time, and the pages meanwhile cost no request.
let at = 0, asked = 0, answer: () => Promise<string> = async () => { throw Error('HTTP 503'); };
const now = () => at, read = (options = {}) => readUnlessResting('invented', () => { asked += 1; return answer(); }, { now, ...options });
await assert.rejects(read(), /503/); assert.equal(asked, 1);
await assert.rejects(read(), /503/); assert.equal(asked, 2, 'no source answers: the connection is at fault, so nothing rests');
forgetRestingSources(); asked = 0;
const other = () => readUnlessResting('another', async () => 'reports', { now });
await other(); await assert.rejects(read(), /503/); assert.equal(asked, 1);
at = 59_000; await assert.rejects(read(), /503/, 'the last failure answers'); assert.equal(asked, 1, 'without a request');
at = 61_000; await assert.rejects(read(), /503/); assert.equal(asked, 2); await other();
at = 5 * 60_000; await assert.rejects(read(), /503/); assert.equal(asked, 2, 'the second wait is five minutes');
await assert.rejects(read({ asked: true }), /503/); await other(); assert.equal(asked, 3, 'the operator’s own Refresh asks again');
answer = async () => 'reports'; at += 16 * 60_000;
assert.equal(await read(), 'reports'); assert.equal(await read(), 'reports'); assert.equal(asked, 5, 'a good answer ends the rest');

forgetRestingSources(); asked = 0; answer = async () => { throw Error('HTTP 429'); }; await other();
await assert.rejects(read(), /429/); await assert.rejects(read({ asked: true }), /429/); assert.equal(asked, 1, 'a refusal is respected, also by Refresh');
forgetRestingSources(); asked = 0; const closed = new AbortController(); closed.abort();
await assert.rejects(read({ signal: closed.signal })); answer = async () => 'reports'; assert.equal(await read(), 'reports', 'a page that closed does not rest the source');
console.log('Source rest: growing waits, no request while resting, refusals respected, ended by a good answer.');
