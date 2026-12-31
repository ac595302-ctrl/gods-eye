import { AsyncLocalStorage } from 'node:async_hooks';
import type { BoundedJsonTtlCache } from '../../../../platform/cache/server/boundedJsonTtlCache';
import { readBoundedResponseBody } from '../../../../platform/network/server/boundedResponseBody';

const subscribers = new AsyncLocalStorage<AbortSignal>();
/** Composite owners must not continue to a fallback or retention after their last reader leaves. */
export const sportsReadAborted=()=>subscribers.getStore()?.aborted===true;
export const checkSportsRead=()=>subscribers.getStore()?.throwIfAborted();
export function withSportsRead<T>(signal: AbortSignal, read: () => T): T {
  signal.throwIfAborted();
  return subscribers.run(signal, read);
}

type Flight = { controller: AbortController; waiters: number; promise: Promise<unknown> };

/** Each window owns its wait. Only the last departure retires a shared acquisition. */
export function sportsFlights(cache: BoundedJsonTtlCache<unknown>) {
  const pending = new Map<string, Flight>();
  function clear() {
    cache.clear();
    const old = Array.from(pending.values());
    pending.clear();
    for (const entry of old) entry.controller.abort();
  }
  function read<T>(key: string, ttl: number, loader: () => Promise<T>): Promise<T> {
    const signal = subscribers.getStore();
    if (signal?.aborted) return Promise.reject(signal.reason);
    const hit = cache.get(key);
    if (hit !== undefined) return Promise.resolve(hit as T);
    let active = pending.get(key);
    if (!active) {
      if (pending.size >= 96) return Promise.reject(sportsFailure('Sports is busy. Try again shortly.', 503));
      const controller = new AbortController();
      const fresh: Flight = { controller, waiters: 0, promise: Promise.resolve() };
      pending.set(key, fresh);
      // Never borrow the first caller's AbortSignal for nested provider reads.
      fresh.promise = Promise.resolve().then(() => withSportsRead(controller.signal, loader))
        .then(value => {
          controller.signal.throwIfAborted();
          if (pending.get(key) === fresh && value != null) cache.set(key, value, ttl);
          return value;
        }).finally(() => { if (pending.get(key) === fresh) pending.delete(key); });
      active = fresh;
    }
    const entry = active;
    entry.waiters++;
    return new Promise<T>((resolve, reject) => {
      let waiting = true;
      const detach = () => {
        signal?.removeEventListener('abort', leave);
        if (!waiting) return;
        waiting = false;
        if (--entry.waiters === 0 && pending.get(key) === entry) {
          pending.delete(key);
          entry.controller.abort();
        }
      };
      const leave = () => { detach(); reject(signal?.reason); };
      signal?.addEventListener('abort', leave, { once: true });
      entry.promise.then(value => { detach(); resolve(value as T); }, error => { detach(); reject(error); });
    });
  }
  return { read, clear };
}

export function sportsFailure(message: string, status = 502, retryAt?: number) {
  return Object.assign(new Error(message), { status, retryAt });
}

const blockedUntil = new Map<string, number>();
function enforceWait(origin: string) {
  const until = blockedUntil.get(origin);
  if (until && until > Date.now()) throw sportsFailure('Provider asked to pause requests.', 429, until);
  blockedUntil.delete(origin);
}

function upstreamError(origin: string, response: Response) {
  const code = response.status;
  const wait = response.headers.get('retry-after')?.trim();
  if (code === 429 || (code === 503 && wait)) {
    const at = wait && /^\d+$/.test(wait) ? Date.now() + Number(wait) * 1_000 : Date.parse(wait || '');
    const retryAt = Math.max(blockedUntil.get(origin) || 0, at > Date.now() && Number.isSafeInteger(at) ? at : Date.now() + 60_000);
    blockedUntil.set(origin, retryAt);
    return sportsFailure('Provider asked to pause requests.', code, retryAt);
  }
  if (code === 401 || code === 403) return sportsFailure('Access to this sports source was refused.', 403);
  if (code === 404) return sportsFailure('This sports listing was not found.', 404);
  return sportsFailure('Sports source unavailable.', code === 504 || code === 408 ? 504 : 502);
}

// Bound transport across Home, all windows, the daily desk and research tools.
let busy = 0;
const queue = new Set<() => void>();
async function enter(signal: AbortSignal) {
  signal.throwIfAborted();
  if (busy < 4) { busy++; return; }
  if (queue.size >= 64) throw sportsFailure('Sports is busy. Try again shortly.', 503);
  await new Promise<void>((resolve, reject) => {
    const start = () => { signal.removeEventListener('abort', cancel); resolve(); };
    const cancel = () => { queue.delete(start); reject(signal.reason); };
    queue.add(start);
    signal.addEventListener('abort', cancel, { once: true });
  });
}

function leave() {
  const next = queue.values().next().value;
  if (next) { queue.delete(next); next(); }
  else busy--;
}

export async function providerText(url: string, timeoutMs = 7_000) {
  const parent = subscribers.getStore();
  const deadline = AbortSignal.timeout(timeoutMs);
  const signal = parent ? AbortSignal.any([parent, deadline]) : deadline;
  const origin = new URL(url).origin;
  enforceWait(origin);
  let entered = false;
  try {
    await enter(signal);
    entered = true;
    signal.throwIfAborted();
    enforceWait(origin);
    const response = await fetch(url, {
      signal, redirect: 'error',
      headers: {
        'User-Agent': 'GodsEyeSports/3.0 (+local server sports service)',
        Accept: 'application/json, application/rss+xml, application/atom+xml, text/xml;q=0.9, */*;q=0.8',
      },
    });
    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);
      throw upstreamError(origin, response);
    }
    const bytes = await readBoundedResponseBody(response, 6 * 1024 * 1024, { signal, timeoutMs });
    signal.throwIfAborted();
    return new TextDecoder().decode(bytes);
  } catch (error) {
    parent?.throwIfAborted();
    if (deadline.aborted || (error instanceof Error && error.name === 'TimeoutError')) {
      throw sportsFailure('Sports provider timed out.', 504);
    }
    if (error instanceof Error && 'status' in error) throw error;
    throw sportsFailure('Could not read the sports provider response.');
  } finally {
    if (entered) leave();
  }
}
