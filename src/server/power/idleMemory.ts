import v8 from 'node:v8';
import vm from 'node:vm';

/** Gives memory back while nobody uses the app (owner, 30 Nov 2026: about 250 MB at rest).
 *
 * The backend started at about 60 MB of JavaScript heap and 100 MB in all, and held 590 MB after two hours: the engine
 * keeps the room a burst of work needed, and SQLite keeps its page caches. After three quiet minutes, and then at most
 * every ten (every three when the heap grew by 60 MB since the last time), the caches are dropped and one full collection returns the room. It takes 0.1 to 0.3 s, at a moment when no
 * view waits.
 *
 * 20 Dec 2026 (owner: "goal of being instant is further away"): the caches went after three quiet minutes too. The operating
 * system then dropped the file pages on a busy 16 GB Mac, and the next click read the disk for 2.4 s. The caches now stay
 * while the person is at the computer and used the app in the last quarter of an hour (`mayRelease`). */
export interface IdleMemoryOptions {
  lastActivityAt: () => number;
  /** Page caches, read workers, the kept feeds. The next screen needs them, so they go only when `mayRelease` agrees. */
  release?: Array<() => void>;
  /** Whether the caches may go too, given how long nobody has used the app. Without it they always go. */
  mayRelease?: (quietForMs: number) => boolean;
  collect?: () => void;
  heap?: () => { used: number; total: number };
  quietMs?: number; everyMs?: number; pollMs?: number;
  /** Nothing is collected for less room than this. */
  worthBytes?: number;
  /** A heap that grew this much since the last collection is collected again after `quietMs`, not after `everyMs`. A
   * collection just before a burst of work left the server at 278 MB for ten quiet minutes (19 Dec 2026, test profile). */
  burstBytes?: number;
  onTrim?: (outcome: { ms: number; freedMB: number; heldMB: number }) => void;
  now?: () => number;
}
export const IDLE_MEMORY_DEFAULTS = { quietMs: 3 * 60_000, everyMs: 10 * 60_000, pollMs: 30_000, worthBytes: 24 * 2 ** 20, burstBytes: 60 * 2 ** 20 };

let collector: ((options?: object) => void) | null | undefined;
/** A full collection that also returns free pages. The function is taken from the engine without exposing it to the app. */
export function collectGarbage() {
  if (collector === undefined) {
    try { v8.setFlagsFromString('--expose-gc'); collector = vm.runInNewContext('gc') as (options?: object) => void; v8.setFlagsFromString('--no-expose-gc'); } catch { collector = null; }
  }
  try { collector?.({ type: 'major', execution: 'sync', flavor: 'last-resort' }); } catch { /* memory is returned later by the engine itself */ }
}

/** What the system counts for this process, compressed and swapped pages too (the number that "Force Quit" shows). The
 * resident size alone said 361 MB while the system counted 1,216 MB (22 Dec 2026). Known where boot.cjs loaded the part
 * that gives freed memory back (desktop/memory/giveback.c). */
export function countedMemory(): { footprintMB?: number; givenBackMB?: number; notTakenMB?: number } {
  const said = (globalThis as { __godsEyeMemory?: () => { footprint: number; slots: number; givenBack: number; unlocked: number; leftAlone: number } }).__godsEyeMemory?.();
  if (!said?.footprint) return {};
  const mb = (bytes: number) => Math.round(bytes / 2 ** 20);
  // Without `slots` the part is there but does not work: no figure, so that the log does not promise anything.
  return { footprintMB: mb(said.footprint), ...(said.slots ? { givenBackMB: mb(said.givenBack + said.unlocked), notTakenMB: mb(said.leftAlone) } : {}) };
}

export function scheduleIdleMemory(options: IdleMemoryOptions) {
  const timing = { ...IDLE_MEMORY_DEFAULTS, ...Object.fromEntries(Object.entries(options).filter(([key, value]) => key in IDLE_MEMORY_DEFAULTS && typeof value === 'number')) };
  const now = options.now ?? Date.now, collect = options.collect ?? collectGarbage;
  // The size that the system counts where it is known: it also holds what ended workers and the caches left behind.
  const heap = options.heap ?? (() => { const usage = process.memoryUsage(); return { used: usage.heapUsed, total: (countedMemory().footprintMB ?? 0) * 2 ** 20 || usage.heapTotal }; });
  let lastTrim = 0, settled = 0, released = 0;
  const mayRelease = options.mayRelease ?? (() => true);
  const poll = () => {
    const quietSince = options.lastActivityAt(), at = now();
    if (at - quietSince < timing.quietMs || at - lastTrim < Math.min(timing.quietMs, timing.everyMs)) return;
    const before = heap();
    if (at - lastTrim < timing.everyMs && before.total - settled < timing.burstBytes) return;
    // Activity since the last trim, or enough room to give back (collection goes on in the background).
    // The caches wait for a longer absence than the heap: that moment is worth a pass of its own.
    const cachesDue = released <= quietSince && mayRelease(at - quietSince);
    if (quietSince <= lastTrim && !cachesDue && before.total - settled < timing.worthBytes) return;
    if (mayRelease(at - quietSince)) { released = at; for (const release of options.release ?? []) { try { release(); } catch { /* a closed store has nothing to release */ } } }
    collect();
    const after = heap();
    settled = after.total; lastTrim = now();
    options.onTrim?.({ ms: lastTrim - at, freedMB: Math.round((before.total - after.total) / 2 ** 20), heldMB: Math.round(after.used / 2 ** 20) });
  };
  const timer = setInterval(poll, timing.pollMs);
  timer.unref?.();
  return { stop() { clearInterval(timer); }, poll };
}
