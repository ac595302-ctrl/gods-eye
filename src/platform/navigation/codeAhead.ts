/** Every feature's code, put in the browser's cache while the app is at rest (20 Dec 2026).
 *
 * A feature opens from 20 to 100 small files. They come through the app's own server, six at a time, and that server also
 * does the data work: just after a start each group waited for it, and External Apps stood at "Opening…" for 1.3 s. The
 * files never change (their names hold a hash), so one quiet read per build is enough: one file at a time, lowest
 * priority, nothing is run. The list comes from the build (scripts/codeAhead.ts). */
const DONE = 'ge-code-ahead';
type Read = (url: string, init?: RequestInit) => Promise<Response>;
const rest = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

const address = (file: string) => `/${file}`;
/** Still in the cache? The cache also holds pictures and drops the oldest when it is full, so three files are asked for. */
async function stillKept(files: string[], read: Read) {
  for (const file of [files[0], files[files.length >> 1], files[files.length - 1]]) {
    const answer = await read(address(file), { cache: 'only-if-cached', mode: 'same-origin' }).catch(() => null);
    if (!answer?.ok) return false;
  }
  return true;
}

/** Navigation, typing and map gestures take the server back after the one file already in flight.
 * A hidden window waits for visibility, without polling. The listeners live only during a cache fill. */
type Page = EventTarget & { readonly hidden: boolean };
export function cacheFillWindow(page: Page, signal: AbortSignal, now = () => performance.now()) {
  let quietAt = 0;
  const owner = new AbortController();
  const usingPage = () => { quietAt = now() + 1_500; };
  for (const event of ['pointerdown', 'keydown', 'wheel']) {
    page.addEventListener(event, usingPage, { capture: true, passive: true, signal: owner.signal });
  }
  function wait() {
    if (signal.aborted || (!page.hidden && quietAt <= now())) return;
    return new Promise<void>(resolve => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const check = () => {
        clearTimeout(timer);
        if (!signal.aborted && !owner.signal.aborted) {
          if (page.hidden) return;
          const left = quietAt - now();
          if (left > 0) { timer = setTimeout(check, left); return; }
        }
        page.removeEventListener('visibilitychange', check);
        signal.removeEventListener('abort', check);
        owner.signal.removeEventListener('abort', check);
        resolve();
      };
      page.addEventListener('visibilitychange', check);
      signal.addEventListener('abort', check);
      owner.signal.addEventListener('abort', check);
      check();
    });
  }
  return { wait, close: () => owner.abort() };
}

/** Answers how many files it read. Stops when `signal` ends; a later start goes on from there. */
export async function readCodeAhead(signal: AbortSignal, read: Read = (url, init) => fetch(url, init), storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage, pause = 8) {
  const answer = await read('/code-ahead.json', { signal, cache: 'no-cache' });
  if (!answer.ok || !/json/.test(answer.headers.get('content-type') || '')) return 0;
  const files = ((await answer.json()) as unknown[]).filter((file): file is string => typeof file === 'string' && /^assets\/[\w.$-]+\.(?:js|css)$/.test(file));
  if (!files.length) return 0;
  // The last file's name changes with every build that changes any of them; with the count it names this list.
  const build = `${files.length}:${files[0]}:${files[files.length - 1]}`;
  let kept: string | null = null;
  try { kept = storage.getItem(DONE); } catch { /* storage is off: read again each start */ }
  if (kept === build && await stillKept(files, read)) return 0;
  const gate = typeof document === 'undefined' ? undefined : cacheFillWindow(document, signal);
  let count = 0;
  try {
    for (const file of files) {
      await gate?.wait();
      if (signal.aborted) return count;
      try {
        const response = await read(address(file), { signal, priority: 'low' } as RequestInit);
        if (response.ok) { await response.arrayBuffer(); count++; }
      } catch { if (signal.aborted) return count; }
      await rest(pause);
    }
    if (count === files.length && !signal.aborted) {
      try { storage.setItem(DONE, build); } catch { /* as above */ }
    }
    return count;
  } finally {
    gate?.close();
  }
}
