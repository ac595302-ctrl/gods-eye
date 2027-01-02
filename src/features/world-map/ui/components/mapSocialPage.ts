import type { GeoSocialPost } from './useGeoFeedMedia';

type Page = { posts: GeoSocialPost[]; issue?: string; xPending?: boolean; bluePending?: boolean };

function wait(signal: AbortSignal, ms: number) {
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(done, ms);
    function done() { signal.removeEventListener('abort', stop); resolve(); }
    function stop() { clearTimeout(timer); reject(signal.reason); }
    signal.addEventListener('abort', stop, { once: true });
  });
}

/** Public lanes can already have usable posts while more publishers are
 * answering. Only the initial read can force refresh. The owner also has a
 * 55s deadline for the whole operation including local place lookup. */
export async function readMapSocialPage(query: string, refresh: boolean, signal: AbortSignal, partial: (posts: GeoSocialPost[]) => void | Promise<void>): Promise<Page> {
  for (let n = 0; ; n++) {
    const response = await fetch('/api/social/bluesky?' + query + (!n && refresh ? '&refresh=1' : ''), { credentials: 'same-origin', signal });
    if (!response.ok) throw Error('Public posts could not be read.');
    const page = await response.json() as Page & { x?: { pending?: boolean }; bluesky?: { pending?: boolean } };
    signal.throwIfAborted();
    if (!Array.isArray(page.posts)) throw Error('Posts returned an invalid answer.');
    if (!(page.xPending || page.bluePending || page.x?.pending || page.bluesky?.pending)) return page;
    if (n === 7) return { ...page, issue: 'Some public posts are still being read.' };
    if (page.posts.length) await partial(page.posts);
    await wait(signal, Math.min(8000, 1000 * 2 ** n));
  }
}
