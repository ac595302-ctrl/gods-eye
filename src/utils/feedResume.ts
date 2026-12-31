type ResumeEvent = 'visibilitychange' | 'focus' | 'online' | 'pointerdown' | 'wheel';
// Matches the shared feed transport's deadline. A suspended desktop may not
// have run that timer yet when its next foreground event arrives.
export const FEED_RESUME_PENDING_TTL_MS = 25_000;
type ResumeEnvironment = {
  visible(): boolean;
  online(): boolean;
  now(): number;
  listen(event: ResumeEvent, callback: () => void): () => void;
};

/** One foreground freshness check on wake/focus. No hidden polling or topic sweep. */
export function subscribeFeedResume(refresh: () => void | Promise<unknown>, environment?: ResumeEnvironment) {
  const env = environment || {
    visible: () => document.visibilityState !== 'hidden',
    online: () => navigator.onLine !== false,
    now: Date.now,
    listen: (event: ResumeEvent, callback: () => void) => {
      const target = event === 'visibilitychange' ? document : window;
      target.addEventListener(event, callback, { passive: true });
      return () => target.removeEventListener(event, callback);
    },
  };
  let last = -Infinity;
  let disposed = false;
  let pending: symbol | null = null;
  let pendingSince = 0;
  const resume = () => {
    const now = env.now();
    if (disposed || !env.visible() || !env.online() || now - last < 1_000
      || (pending && now - pendingSince < FEED_RESUME_PENDING_TTL_MS)) return;
    last = now;
    const token = Symbol('foreground-feed-refresh');
    pending = token;
    pendingSince = now;
    const finish = () => { if (pending === token) pending = null; };
    try {
      const result = refresh();
      if (result && typeof result.then === 'function') {
        // The visible owner must finish before another scroll/focus event can
        // replace it. Otherwise every second of scrolling aborts a slow fetch.
        // The feature owns its error UI; a rejected check must permit retry.
        void Promise.resolve(result).catch(() => undefined).finally(finish);
      } else finish();
    } catch {
      finish();
    }
  };
  const release = (['visibilitychange', 'focus', 'online', 'pointerdown', 'wheel'] as const)
    .map(event => env.listen(event, resume));
  return () => { disposed = true; release.forEach(stop => stop()); };
}
