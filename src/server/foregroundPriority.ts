import type { RequestHandler } from 'express';

/** Foreground first (owner, 24 Nov 2026: "every module takes a long time to load"). Background upkeep (news
 * collection, automatic Memory projection, semantic-index leads, place upkeep) runs on the same thread that answers
 * the requests drawing every view. On a clone of the operator store (67,000 records) its synchronous slices froze
 * that thread for 8 to 24 s while views waited. Background loops call `yieldToForeground()` between slices: it waits
 * while a view's request is in flight and for a short quiet time after it, but never longer than `maxWaitMs`, so
 * upkeep still moves forward under constant use. Streams and client-started background posts are not counted. */
type Clock = { now(): number; sleep(ms: number): Promise<void> };
const realClock: Clock = { now: () => Date.now(), sleep: (ms) => new Promise((resolve) => { const timer = setTimeout(resolve, ms); timer.unref?.(); }) };

/** Requests that are themselves background work, or stay open by design, are not foreground. The Global Feed's
 * reconcile loop (auto-project-current, four projections a call while a feed is open) is background too: counted as a
 * view, it held the collector and, waiting for itself, would wait out every bound (17 Dec 2026). */
const NOT_FOREGROUND = [/^\/api\/news\/canonical\/auto-project-(batch|current)\b/, /\/events\/?$/, /\/stream\/?$/];

const VIEW_HOLD_MS = 1_200;

export function createForegroundPriority(clock: Clock = realClock) {
  let inFlight = 0, lastForegroundAt = Number.NEGATIVE_INFINITY;
  // When each view request in flight began. One that is still open after `VIEW_HOLD_MS` waits for an outside site or a
  // reader process, not for this thread, so it holds no background slice any more (23 Dec 2026: beside a 25 s look for new
  // reports, four articles took 9.1 s to reach Memory, three seconds of waiting before each).
  const begun = new Set<{ at: number }>();
  const holding = () => { const now = clock.now(); for (const request of begun) if (now - request.at < VIEW_HOLD_MS) return true; return false; };
  // Work that makes this thread's reads of the store wait (17 Dec 2026): while a checkpoint writes the log into the
  // database file, a read of that file waits for it (a 4 KB read waited 10.5 s behind a 10.5 s checkpoint on a scratch
  // clone). A background slice started then holds the whole thread that long, so slices wait for it instead, for at most
  // a minute (the start-up checkpoint took 20.5 s on the operator's store; a scratch clone's first one 18.8 s).
  const holds = new Set<Promise<void>>();
  const tracker: RequestHandler = (req, res, next) => {
    const path = String(req.originalUrl || req.url || '').split('?')[0];
    if (NOT_FOREGROUND.some((pattern) => pattern.test(path)) || String(req.headers.accept || '').includes('text/event-stream')) return next();
    inFlight += 1; lastForegroundAt = clock.now();
    const request = { at: lastForegroundAt };
    begun.add(request);
    let ended = false;
    const end = () => { if (ended) return; ended = true; inFlight -= 1; begun.delete(request); lastForegroundAt = clock.now(); };
    res.once('finish', end); res.once('close', end);
    next();
  };
  /** Background slices wait while `work` runs, at most `holdMaxMs` each (yieldToForeground). Returns `work`. */
  function holdBackgroundDuring<T>(work: Promise<T>): Promise<T> {
    const settled = work.then(() => undefined, () => undefined);
    holds.add(settled);
    void settled.then(() => { holds.delete(settled); });
    return work;
  }
  /** Resolves when no view request began in the last `VIEW_HOLD_MS` and is still in flight, and none ended in the last `quietMs`, or after `maxWaitMs`; first, while
   * a held job runs (holdBackgroundDuring), for at most `holdMaxMs`. */
  async function yieldToForeground(options: { quietMs?: number; maxWaitMs?: number; holdMaxMs?: number } = {}) {
    const quietMs = options.quietMs ?? 150, maxWaitMs = options.maxWaitMs ?? 3_000, holdMaxMs = options.holdMaxMs ?? 60_000;
    await new Promise<void>((resolve) => setImmediate(resolve));
    const held = clock.now();
    while (holds.size && clock.now() - held < holdMaxMs) await clock.sleep(25);
    const start = clock.now();
    while ((holding() || clock.now() - lastForegroundAt < quietMs) && clock.now() - start < maxWaitMs) await clock.sleep(25);
  }
  return { tracker, yieldToForeground, holdBackgroundDuring, state: () => ({ inFlight, lastForegroundAt, holds: holds.size }) };
}

const shared = createForegroundPriority();
/** Mounted once, before the routes and static files, in the server bootstrap. */
export const foregroundRequestTracker = shared.tracker;
/** Called by background loops between slices. */
export const yieldToForeground = shared.yieldToForeground;
/** Wraps a job during which background slices wait: the store's checkpoints (serveApplication.ts). */
export const holdBackgroundDuring = shared.holdBackgroundDuring;
/** When a view request last ended (now while one is in flight), for jobs that wait for quiet moments. */
export const lastForegroundActivityAt = () => { const state = shared.state(); return state.inFlight > 0 ? Date.now() : state.lastForegroundAt; };
