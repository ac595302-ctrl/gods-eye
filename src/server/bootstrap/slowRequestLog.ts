import { backgroundWorkDuring } from '../../platform/process/server/backgroundWork';
import { takeDatabaseReads } from '../../platform/process/server/databaseReadLog';
import { performance as nodePerformance, type EventLoopUtilization } from 'node:perf_hooks';
/** Names slow API requests in the desktop diagnostics log (22 Nov 2026): the backend froze for up to 33 s after
 * a Reader opened and a native sample could not tell which request did it. Logs method, a redacted path and the
 * duration for API requests over one second; never query strings, bodies or record IDs. At most one line per
 * path every ten seconds, so the bounded diagnostics file is not flooded. */
const SLOW_MS = 1000;
const lastLogged = new Map<string, number>();

/** "/api/world-memory/records/wmobj_7b53a835c86516f67f3426ac" -> "/api/world-memory/records/:id". */
export function redactedApiPath(url: string): string | null {
  const path = String(url || '').split('?')[0].split('#')[0];
  if (!path.startsWith('/api/')) return null;
  return path.split('/').map((segment) => (segment.length > 24 || (/\d/.test(segment) && segment.length > 6) || /%/.test(segment) ? ':id' : segment)).join('/').slice(0, 120);
}

/** `part` is a route's own word for which of its reads it was ("next-page"), never something a person typed; `workMs` is
 * how long this thread worked for it, where the route measures that (the rest was waiting). */
export function slowRequestRecord(method: string, url: string, ms: number, now = Date.now(), { part, workMs }: { part?: unknown; workMs?: unknown } = {}) {
  const route = redactedApiPath(url);
  if (!route || ms < SLOW_MS) return null;
  const key = String(method).toUpperCase() + ' ' + route;
  if (now - (lastLogged.get(key) || 0) < 10_000) return null;
  lastLogged.set(key, now);
  if (lastLogged.size > 200) lastLogged.clear();
  return { kind: 'slow-request', method: String(method).toUpperCase().slice(0, 8), route, ms: Math.round(ms),
    ...(typeof part === 'string' && /^[a-z][a-z-]{1,23}$/.test(part) ? { part } : {}), ...(Number.isSafeInteger(workMs) && (workMs as number) >= 0 ? { workMs: workMs as number } : {}) };
}

/** A request the server answered with an error (22 Dec 2026): World Map's places were refused in 1-47 ms with 503, too fast
 * for the slow line, so the log of a list that "never loads" said nothing. Method, redacted path, status and duration only. */
export function failedRequestRecord(method: string, url: string, status: number, ms: number, now = Date.now()) {
  const route = redactedApiPath(url);
  if (!route || !(status >= 500 && status <= 599)) return null;
  const key = 'failed ' + String(method).toUpperCase() + ' ' + route;
  if (now - (lastLogged.get(key) || 0) < 60_000) return null;
  lastLogged.set(key, now);
  if (lastLogged.size > 200) lastLogged.clear();
  return { kind: 'failed-request', method: String(method).toUpperCase().slice(0, 8), route, status, ms: Math.max(0, Math.round(ms)) };
}

/** A slow opening of a feature or a slow click, as the page measured it: the feature's own name and durations only. */
export function uiTimingRecord(body: unknown) {
  const value = body as { feature?: unknown; shownMs?: unknown; readyMs?: unknown; left?: unknown; on?: unknown; ms?: unknown; waitMs?: unknown; workMs?: unknown } | null;
  const ms = (input: unknown) => Number.isSafeInteger(input) && (input as number) >= 0 && (input as number) <= 600_000;
  if (!value || typeof value.feature !== 'string' || !/^[a-z][a-z0-9-]{1,39}$/.test(value.feature)) return null;
  if (value.on === 'sidebar' || value.on === 'text' || value.on === 'view') return ms(value.ms) && ms(value.waitMs) && ms(value.workMs)
    ? { kind: 'slow-action', feature: value.feature, on: value.on, ms: value.ms as number, waitMs: value.waitMs as number, workMs: value.workMs as number } : null;
  // The window after ten quiet minutes: its script memory and what each store held, in sizes only.
  if (value.on === 'quiet') {
    const memory = body as { heapMB?: unknown; keptKB?: unknown; stores?: unknown }, stores = memory.stores && typeof memory.stores === 'object' ? Object.entries(memory.stores).slice(0, 32) : [];
    return ms(memory.heapMB) && ms(memory.keptKB) && stores.every(([name, size]) => /^[a-z][a-z-]{1,23}$/.test(name) && ms(size))
      ? { kind: 'window-memory', heapMB: memory.heapMB as number, keptKB: memory.keptKB as number, stores: Object.fromEntries(stores) as Record<string, number> } : null;
  }
  if (value.on === 'move') {
    const pace = body as { look?: unknown; frames?: unknown; late?: unknown; every?: unknown; worstMs?: unknown };
    return typeof pace.look === 'string' && /^[a-z]{1,16}$/.test(pace.look) && ms(pace.frames) && ms(pace.late) && ms(pace.worstMs) && typeof pace.every === 'number' && pace.every >= 0 && pace.every <= 1_000
      ? { kind: 'map-pace', feature: value.feature, look: pace.look, frames: pace.frames as number, late: pace.late as number, every: pace.every, worstMs: pace.worstMs as number } : null;
  }
  if (!ms(value.shownMs) || !ms(value.readyMs)) return null;
  return { kind: 'feature-open', feature: value.feature, shownMs: value.shownMs as number, readyMs: value.readyMs as number, ...(value.left === true ? { left: true } : {}) };
}

/** API requests being answered now (redacted routes), for the loop-stall line. */
const inFlight = new Map<number, { method: string; route: string; started: number }>();
let nextRequest = 0;

/** Wraps app.handle so every request is timed, whatever routes are registered later. */
export function installSlowRequestLog(app: { handle: (req: any, res: any, next?: any) => unknown }, write: (line: string) => unknown = (line: string) => process.stderr.write(line + "\n")) {
  const handle = app.handle.bind(app);
  app.handle = (req: any, res: any, next?: any) => {
    const started = performance.now();
    const route = redactedApiPath(req.originalUrl || req.url), id = ++nextRequest;
    if (route && inFlight.size < 500) {
      inFlight.set(id, { method: String(req.method).toUpperCase().slice(0, 8), route, started });
      const done = () => inFlight.delete(id);
      res.once('finish', done); res.once('close', done);
    }
    res.once('finish', () => {
      const url = req.originalUrl || req.url, ms = performance.now() - started;
      for (const record of [failedRequestRecord(req.method, url, Number(res.statusCode), ms), slowRequestRecord(req.method, url, ms, Date.now(), res.locals)]) {
        if (record) try { write('[GodsEyeDiagnostic]' + JSON.stringify(record)); } catch { /* diagnostics only */ }
      }
    });
    return handle(req, res, next);
  };
}

/** Event-loop stalls (28 Nov 2026): the first World Map open waited 8-9 s for two layers whose reads take 0.1 s, and a
 * request's duration cannot tell a slow handler from a loop held by other work. A 250 ms timer that runs over a second
 * late is logged with how late it was and the API requests in flight then (redacted routes, longest waiting first, at
 * most six, with how long each had waited). At most one line every ten seconds. */
export function loopStallRecord(lateMs: number, now: number, requests: Iterable<{ method: string; route: string; started: number }> = inFlight.values()) {
  if (lateMs < 1000) return null;
  return { kind: 'loop-stall', ms: Math.round(lateMs), inFlight: [...requests].sort((a, b) => a.started - b.started).slice(0, 6)
    .map(request => ({ method: request.method, route: request.route, ms: Math.max(0, Math.round(now - request.started)) })) };
}

export function installLoopStallLog(write: (line: string) => unknown = (line: string) => process.stderr.write(line + "\n"), tickMs = 250,
  options: { away?: () => boolean; awayTickMs?: number } = {}) {
  // Four checks a second while the person is here; one while away (3 Dec 2026: the check was 4 of the backend's 13 wake-ups a
  // second while away). A stall then shows up to a second shorter than it was, so stalls of 2 s and more are still logged.
  const interval = () => (options.away?.() ? Math.max(tickMs, options.awayTickMs ?? 1_000) : tickMs);
  let wait = interval(), expected = performance.now() + wait, lastLogged = -Infinity, cpu = process.cpuUsage(), faults = majorPageFaults(), gcMs = 0;
  // Time the event loop was not waiting for events (17 Dec 2026). Most of the operator's stalls had little CPU (11.6 s with
  // 0.4 s): a thread held in a synchronous disk read or SQLite lock wait counts as active, a timer the system delayed (an
  // idle Mac throttles a background app) counts as idle. `activeMs` near `ms` means the loop was held. (macOS does not count
  // the store's reads in the process's block-input counter: 4,000 cold 4 KB reads, 2.3 s, counted 0.)
  let loop = loopUtilization();
  let timer: ReturnType<typeof setTimeout> | undefined, stopped = false;
  // Garbage collection time in the late interval (3 Dec 2026): a stall of 9 s with 2 s of CPU came just as the operator
  // returned from a break, while macOS held most of the backend's 800 MB heap compressed or swapped out. The collector, or
  // any read of that heap, brings it back page by page. Major page faults count the pages read back from disk.
  let observer: PerformanceObserver | undefined;
  try { observer = new PerformanceObserver((list) => { for (const entry of list.getEntries()) gcMs += entry.duration; }); observer.observe({ entryTypes: ['gc'] }); } catch { observer = undefined; }
  const measure = () => {
    for (const entry of observer?.takeRecords() ?? []) gcMs += entry.duration; // entries arrive after this callback otherwise
    const now = performance.now(), late = now - expected, used = process.cpuUsage(cpu), faulted = majorPageFaults() - faults, collected = gcMs;
    const looped = loopUtilization(loop), reads = takeDatabaseReads();
    wait = interval(); expected = now + wait; cpu = process.cpuUsage(); faults += faulted; gcMs = 0; loop = loopUtilization();
    if (late < 1000 || now - lastLogged < 10_000) return;
    const record = loopStallRecord(late, now);
    if (!record) return;
    const work = backgroundWorkDuring(now - late - wait, now);
    if (work.length) Object.assign(record, { work });
    // The statements that held this thread for the longest time: a pause with none of them was not a database read.
    if (reads.length) Object.assign(record, { reads });
    // Process CPU in the late interval: near the delay when work held the loop; near zero when the system held the timer
    // (an idle Mac throttles a background app's timers).
    Object.assign(record, { cpuMs: Math.round((used.user + used.system) / 1000), gcMs: Math.round(collected), majorFaults: Math.max(0, faulted) });
    // Inside Electron the counter never starts (idle and active both stay 0): then nothing is written, not a false "0 active".
    if (looped && looped.active + looped.idle > 0) Object.assign(record, { activeMs: Math.max(0, Math.round(looped.active)) });
    lastLogged = now;
    try { write('[GodsEyeDiagnostic]' + JSON.stringify(record)); } catch { /* diagnostics only */ }
  };
  const check = () => {
    try { measure(); } finally { if (!stopped) { timer = setTimeout(check, wait); timer.unref?.(); } }
  };
  timer = setTimeout(check, wait);
  timer.unref?.();
  return () => { stopped = true; if (timer) clearTimeout(timer); observer?.disconnect(); };
}

function majorPageFaults() { try { return process.resourceUsage().majorPageFault; } catch { return 0; } }
function loopUtilization(since?: EventLoopUtilization): EventLoopUtilization | undefined {
  try { return since ? nodePerformance.eventLoopUtilization(since) : nodePerformance.eventLoopUtilization(); } catch { return undefined; }
}
