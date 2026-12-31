import assert from 'node:assert/strict';
import { accountCalls, AccountError, sendInRanges } from '../src/features/external-apps/server/account-files/accountCalls';

// A file that goes to an account in several parts (22 Dec 2026), against an invented account that loses the connection,
// takes half a part, asks to wait, refuses, or never answers: the file there is exactly the one that was sent, or none.
const bytes = Buffer.from(Array.from({ length: 1_000 }, (_, n) => n % 251)), PIECE = 256;
type Put = { from: number; to: number; body: Buffer };
/** `plan`: what happens to the n-th part that is sent (from 1). */
function account(plan: Record<number, (put: Put, held: Buffer[]) => Response | null | 'cut' | 'cut after'> = {}, askFails = false) {
  const held: Buffer[] = [], seen: string[] = [], waits: number[] = []; let puts = 0, file: Buffer | null = null;
  const size = () => held.reduce((sum, part) => sum + part.length, 0), more = () => new Response(null, { status: 308, headers: size() ? { range: `bytes=0-${size() - 1}` } : {} });
  const answer = () => { if (size() === bytes.length) { file = Buffer.concat(held); return Response.json({ id: 'file-1' }); } return more(); };
  const fetcher = (async (_url: string, init: RequestInit) => {
    const range = new Headers(init.headers).get('content-range')!; init.signal?.throwIfAborted();
    if (range.startsWith('bytes */')) { seen.push('ask'); if (askFails) throw new TypeError('no connection'); return file ? Response.json({ id: 'file-1' }) : answer(); }
    const [, from, to] = /bytes (\d+)-(\d+)\//.exec(range)!.map(Number), put = { from, to, body: Buffer.from(init.body as Uint8Array) }; seen.push(`${from}-${to}`); puts++;
    const own = plan[puts]?.(put, held); if (own === 'cut') throw new TypeError('no connection'); if (own instanceof Response) return own;
    if (from !== size()) return new Response(null, { status: 416 }); held.push(put.body);
    const now = answer(); if (own === 'cut after') throw new TypeError('no connection'); return now;
  }) as unknown as typeof fetch;
  const wait = async (ms: number) => { waits.push(ms); }, calls = accountCalls({ name: 'The account', token: async () => 'invented', fetcher, wait, now: () => 0 });
  const send = (options: { signal?: AbortSignal; beforeLast?: () => Promise<void> } = {}) => sendInRanges<{ id: string }>({
    calls, url: 'https://account.invalid/upload', bytes, pieceBytes: PIECE, more: 308, wait, ask: { method: 'PUT', headers: { 'Content-Range': `bytes */${bytes.length}` } }, beforeLast: options.beforeLast,
    async read(response) { if (response.status !== 308) return { file: await response.json() as { id: string } }; const range = response.headers.get('range'); return { held: range ? Number(range.split('-')[1]) + 1 : 0 }; },
  }, options.signal);
  return { send, seen, waits, calls, file: () => file };
}
const refused = async (work: Promise<unknown>) => work.then(() => assert.fail('it must not succeed'), error => { assert.ok(error instanceof AccountError, String(error)); return error as AccountError; });

{ // All goes well: four parts, and the question before the last one comes once and in time.
  const to = account(), asked: number[] = []; assert.deepEqual(await to.send({ beforeLast: async () => { asked.push(to.seen.length); } }), { id: 'file-1' });
  assert.deepEqual(to.seen, ['0-255', '256-511', '512-767', '768-999']); assert.deepEqual(asked, [3]); assert.ok(to.file()!.equals(bytes)); assert.deepEqual(to.waits, []);
}
{ // The connection goes in the middle of a part of which the account kept 100 bytes: it goes on exactly there.
  const to = account({ 2: (put, held) => { held.push(put.body.subarray(0, 100)); return 'cut'; } }); let asked = 0; await to.send({ beforeLast: async () => { asked++; } });
  assert.deepEqual(to.seen, ['0-255', '256-511', 'ask', '356-611', '612-867', '868-999']); assert.ok(to.file()!.equals(bytes)); assert.equal(asked, 1); assert.equal(to.waits.length, 1);
}
{ // A part that arrived although its answer was lost is not sent twice; the last one is found finished.
  const middle = account({ 1: () => 'cut after' }); await middle.send(); assert.deepEqual(middle.seen, ['0-255', 'ask', '256-511', '512-767', '768-999']); assert.ok(middle.file()!.equals(bytes));
  const last = account({ 4: () => 'cut after' }); assert.deepEqual(await last.send(), { id: 'file-1' }); assert.deepEqual(last.seen.slice(-2), ['768-999', 'ask']);
}
{ // “That part is here already.”
  const to = account({ 2: (put, held) => { held.push(put.body); return new Response(null, { status: 416 }); } }); await to.send(); assert.deepEqual(to.seen, ['0-255', '256-511', 'ask', '512-767', '768-999']); assert.ok(to.file()!.equals(bytes));
}
{ // The connection does not come back: before the last part nothing changed; after it, nobody can know, and it says so.
  const before = await refused(account({ 2: () => 'cut' }, true).send()); assert.equal(before.code, 'offline'); assert.equal(before.unsure, undefined);
  const after = await refused(account({ 4: () => 'cut' }, true).send()); assert.equal(after.code, 'offline'); assert.equal(after.unsure, true);
}
{ // Busy: it waits as long as it is asked to. Too long is said, not waited for.
  const busy = account({ 2: () => new Response(null, { status: 429, headers: { 'retry-after': '3' } }) }); await busy.send(); assert.deepEqual(busy.waits, [3_000]); assert.ok(busy.file()!.equals(bytes));
  const long = account({ 2: () => new Response(null, { status: 429, headers: { 'retry-after': '600' } }) }), said = await refused(long.send()); assert.equal(said.code, 'slow_down'); assert.match(said.message, /10 minutes/); assert.deepEqual(long.waits, []); assert.equal(long.file(), null);
}
{ // Refusals that asking again does not change: too large, full, an address that has ended.
  for (const [status, code, words] of [[413, 'too_large', /too large/], [507, 'full', /is full/], [404, 'failed', /ended the upload early/]] as const) {
    const to = account({ 2: () => new Response(null, { status }) }), said = await refused(to.send()); assert.equal(said.code, code); assert.match(said.message, words); assert.equal(to.seen.length, 2, `${status} is not asked again`); assert.equal(to.file(), null);
  }
}
{ // An account that takes nothing: it ends, and does not go round for ever.
  const nothing = account(Object.fromEntries(Array.from({ length: 50 }, (_, n) => [n + 1, () => new Response(null, { status: 308 })]))), said = await refused(nothing.send()); assert.equal(said.code, 'failed'); assert.ok(nothing.seen.length < 10, `${nothing.seen.length}`);
}
{ // The person stops it, or the question before the last part says no: the last part is never sent.
  const owner = new AbortController(), to = account({ 2: () => { owner.abort(); return null; } }), said = await refused(to.send({ signal: owner.signal })); assert.equal(said.code, 'cancelled'); assert.equal(to.seen.includes('768-999'), false); assert.equal(to.file(), null);
  const changed = account(), no = await refused(changed.send({ beforeLast: async () => { throw new AccountError('changed', 'changed'); } })); assert.equal(no.code, 'changed'); assert.equal(changed.seen.includes('768-999'), false); assert.equal(changed.file(), null);
}
{ // Reading a file: never more than the most this app opens, also when the account does not say how long it is.
  let sent = 0; const endless = accountCalls({ name: 'The account', token: async () => 'invented', wait: async () => {}, fetcher: (async () => new Response(new ReadableStream({ pull(to) { sent++; to.enqueue(new Uint8Array(1024 * 1024)); } }))) as unknown as typeof fetch });
  const said = await refused(endless.bytes('https://account.invalid/file', 3 * 1024 * 1024)); assert.equal(said.code, 'too_large'); assert.match(said.message, /3 MB/); assert.ok(sent < 8, `${sent} pieces were read`);
}
console.log('A file in parts arrives whole or not at all.');
