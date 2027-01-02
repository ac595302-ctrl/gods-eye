/** Background work names for the loop-stall line (12 Dec 2026). The operator's log showed stalls of 1-5 s with up to
 * 2.3 s of CPU and no API request in flight, so the work came from timers. Each named job records when it ran; a stall
 * line lists the jobs that ran during it. Fixed names only (the desktop log keeps no free text). */
/** 'news-collection' (17 Dec 2026): the background collector's admission of new articles, which delivers each one into
 * Memory in one commit; most of the operator's unnamed stalls fell while it ran. 'news-photos', 'article-places' and
 * 'article-records' (19 Dec 2026): a pause of 5 to 10 s each minute had no name, because the photo keeper had none. 'feed-index': the Feed's search index, written a few articles at a time. */
export const BACKGROUND_WORK_NAMES = ['news-projection', 'news-collection', 'evidence-watch', 'market-rules', 'drive-backup', 'quiet-maintenance', 'news-photos', 'article-places', 'article-records', 'feed-index', 'sports-retention', 'sports-alerts', 'hierarchy-closure'] as const;
export type BackgroundWorkName = typeof BACKGROUND_WORK_NAMES[number];
const runningWork = new Map<number, { name: BackgroundWorkName; started: number }>();
const finishedWork: Array<{ name: BackgroundWorkName; started: number; ended: number }> = [];
let nextWork = 0;

/** Marks named background work as running until the returned promise settles. */
export async function namedBackgroundWork<T>(name: BackgroundWorkName, run: () => Promise<T> | T): Promise<T> {
  const id = ++nextWork, started = performance.now();
  runningWork.set(id, { name, started });
  try { return await run(); } finally {
    runningWork.delete(id);
    finishedWork.push({ name, started, ended: performance.now() });
    if (finishedWork.length > 16) finishedWork.splice(0, finishedWork.length - 16);
  }
}

/** The named jobs that ran in the window [from, now]: still running, or ended inside it. At most six. */
export function backgroundWorkDuring(from: number, now: number) {
  const seen = new Map<BackgroundWorkName, number>();
  for (const item of runningWork.values()) seen.set(item.name, Math.max(seen.get(item.name) || 0, now - item.started));
  for (const item of finishedWork) if (item.ended >= from && item.started <= now) seen.set(item.name, Math.max(seen.get(item.name) || 0, item.ended - item.started));
  return [...seen].slice(0, 6).map(([name, ms]) => ({ name, ms: Math.max(0, Math.round(ms)) }));
}
