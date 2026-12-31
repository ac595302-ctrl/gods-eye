import assert from 'node:assert/strict';
import { fetchUploadLimits, UploadPolicyUnavailableError, UPLOAD_POLICY_TIMEOUT_MS } from '../src/utils/uploadPolicy';

const originalFetch = globalThis.fetch;
const originalTimeout = globalThis.setTimeout;
try {
  let requests = 0;
  globalThis.fetch = async () => { requests++; throw new Error('should not request'); };
  const pre = new AbortController();
  pre.abort();
  await assert.rejects(fetchUploadLimits(pre.signal), { name: 'AbortError' });
  assert.equal(requests, 0);

  let requestSignal: AbortSignal | undefined;
  globalThis.fetch = async (_input, init) => {
    requestSignal = init?.signal || undefined;
    return new Promise<Response>((_resolve, reject) => requestSignal?.addEventListener('abort', () => reject(requestSignal?.reason), { once: true }));
  };
  const active = new AbortController();
  const pending = fetchUploadLimits(active.signal);
  active.abort(new DOMException('Draft changed', 'AbortError'));
  await assert.rejects(pending, /Draft changed/);
  assert.equal(requestSignal?.aborted, true);

  globalThis.setTimeout = ((handler: Parameters<typeof setTimeout>[0], ms?: number, ...args: unknown[]) => originalTimeout(handler, ms === UPLOAD_POLICY_TIMEOUT_MS ? 1 : ms, ...args)) as typeof setTimeout;
  await assert.rejects(fetchUploadLimits(), UploadPolicyUnavailableError);
  assert.equal(requestSignal?.aborted, true, 'timeout cancels the underlying request');

  const successful = new AbortController();
  globalThis.fetch = async (_input, init) => {
    requestSignal = init?.signal || undefined;
    return new Response(JSON.stringify({ jsonBodyLimitBytes: 65536, parseDocumentMaxBytes: 8_000_000 }));
  };
  await fetchUploadLimits(successful.signal);
  successful.abort();
  assert.equal(requestSignal?.aborted, false, 'settled requests detach caller cancellation');
  await new Promise(resolve => originalTimeout(resolve, 5));
  assert.equal(requestSignal?.aborted, false, 'settled requests clear deadline timers');

  const late = new AbortController();
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => {
      late.abort(new DOMException('Late cancellation', 'AbortError'));
      return { jsonBodyLimitBytes: 65536, parseDocumentMaxBytes: 8_000_000 };
    },
  } as Response);
  await assert.rejects(fetchUploadLimits(late.signal), /Late cancellation/);
} finally {
  globalThis.fetch = originalFetch;
  globalThis.setTimeout = originalTimeout;
}
console.log('Upload policy cancellation, deadline and cleanup contracts passed.');
