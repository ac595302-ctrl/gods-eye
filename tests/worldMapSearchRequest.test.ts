import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { runMapSearchRequest } from '../src/features/world-map/ui/searchRequest';

mock.timers.enable({ apis: ['setTimeout'] });
try {
  const pre = new AbortController();
  pre.abort();
  let starts = 0;
  await assert.rejects(runMapSearchRequest(pre.signal, 4000, async () => { starts++; }), { name: 'AbortError' });
  assert.equal(starts, 0);

  const owner = new AbortController();
  let signal!: AbortSignal;
  const pending = runMapSearchRequest(owner.signal, 4000, (requestSignal) => {
    signal = requestSignal;
    return new Promise((_, reject) => requestSignal.addEventListener('abort', () => reject(requestSignal.reason), { once: true }));
  });
  const rejected = assert.rejects(pending, /Query cleared/);
  await Promise.resolve();
  owner.abort(new DOMException('Query cleared', 'AbortError'));
  await rejected;
  assert.equal(signal.aborted, true);

  const deadline = runMapSearchRequest(new AbortController().signal, 4000, (requestSignal) => {
    signal = requestSignal;
    return new Promise((_, reject) => requestSignal.addEventListener('abort', () => reject(requestSignal.reason), { once: true }));
  });
  const expired = assert.rejects(deadline, { name: 'TimeoutError' });
  await Promise.resolve();
  mock.timers.tick(3999);
  assert.equal(signal.aborted, false);
  mock.timers.tick(1);
  await expired;
  assert.equal(signal.aborted, true, 'deadline cancels underlying work, not only publication');

  let release!: (value: string) => void;
  const backoff = runMapSearchRequest(new AbortController().signal, 4000, s => {
    signal = s;
    return new Promise<string>(resolve => { release = resolve; });
  });
  const backoffExpired = assert.rejects(backoff, { name: 'TimeoutError' });
  await Promise.resolve();
  mock.timers.tick(4000);
  await backoffExpired;
  assert.equal(signal.aborted, true, 'uncooperative retry backoff cannot delay settlement');
  release('ignored late result');
  await Promise.resolve();

  const done = new AbortController();
  assert.equal(await runMapSearchRequest(done.signal, 4000, async s => { signal = s; return 'parsed-body'; }), 'parsed-body');
  done.abort();
  mock.timers.tick(4000);
  assert.equal(signal.aborted, false, 'settlement removes both the owner listener and deadline');

  const failed = new AbortController();
  await assert.rejects(runMapSearchRequest(failed.signal, 4000, async s => { signal = s; throw new Error('parse failed'); }), /parse failed/);
  failed.abort();
  mock.timers.tick(4000);
  assert.equal(signal.aborted, false, 'errors clean up request ownership too');

  const late = new AbortController();
  await assert.rejects(runMapSearchRequest(late.signal, 4000, async () => {
    late.abort();
    return 'late provider result';
  }), { name: 'AbortError' });
} finally {
  mock.timers.reset();
}
console.log('World Map search deadline and cancellation contracts passed.');
