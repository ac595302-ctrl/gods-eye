/** A news source that failed rests before a page asks it again (22 Dec 2026). A dead or refusing address used to be asked
 * by every page, each time for up to 4.5 s, and each time in vain. The wait grows from one minute to an hour and ends
 * with the first good answer; the last failure answers meanwhile, without a request. The operator's own Refresh asks
 * again at once, except where the publisher refused (401, 402, 403, 429). When no source answers, the connection is at fault,
 * not the publishers: a failure counts only when another source answered at about the same time or later. In memory only: one small entry per registered
 * source (at most `MOST`), gone with the process. The background collector has its own, longer schedule. */
const WAITS = [1, 5, 15, 30, 60].map((minutes) => minutes * 60_000), MOST = 1_000, SAME_TIME_MS = 10_000;
const resting = new Map<string, { at: number; until: number; failures: number; error: Error }>();
let lastAnswer = -Infinity;
const refused = (error: Error) => /HTTP (401|402|403|429)\b/.test(error.message);

export async function readUnlessResting<T>(id: string, read: () => Promise<T>, { asked = false, signal, now = Date.now }: { asked?: boolean; signal?: AbortSignal; now?: () => number } = {}): Promise<T> {
  const rest = resting.get(id);
  if (rest && rest.until > now() && lastAnswer >= rest.at - SAME_TIME_MS && (!asked || refused(rest.error))) throw rest.error;
  try { const value = await read(); resting.delete(id); lastAnswer = now(); return value; }
  catch (reason) {
    // A page that closed says nothing about the publisher.
    if (signal?.aborted || (reason as Error)?.name === 'AbortError') throw reason;
    const error = reason instanceof Error ? reason : Error(String(reason)), failures = (rest?.failures ?? 0) + 1;
    resting.delete(id); if (resting.size >= MOST) resting.delete(resting.keys().next().value!);
    resting.set(id, { at: now(), until: now() + WAITS[Math.min(failures, WAITS.length) - 1], failures, error });
    throw reason;
  }
}
/** For tests. */
export const forgetRestingSources = () => { resting.clear(); lastAnswer = -Infinity; };
