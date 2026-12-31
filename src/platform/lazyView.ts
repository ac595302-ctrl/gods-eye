import { createElement, lazy as suspendingLazy, useEffect, useState, type ComponentType, type FunctionComponent } from 'react';

type Module<P> = { default: ComponentType<P> };
export type LazyView<P = any> = FunctionComponent<P> & { preload: () => Promise<unknown>; preloadIdle: () => Promise<unknown> };

/** A load that takes longer than this shows the placeholder of the nearest `Suspense`. On a server there is no later. */
export const PLACEHOLDER_AFTER_MS = 200;
/** How long a failed load stays the answer. React draws a waiting part again when its load fails: with a new load in that
 * moment it asked again without end, with a full core and no error page (22 Dec 2026). */
export const RETRY_AFTER_MS = 1000;

/** Code that was asked for with `preload` and is on its way. A feature's own code asks for the parts of its first picture
 * where it defines them (`MemoryControl.preload()`), and the route shows the feature when they are there: one picture, not
 * a header whose buttons come one by one (22 Dec 2026). A part that takes longer than `most` comes when it comes. */
const onTheWay = new Set<Promise<unknown>>();
export async function firstPictureParts(most = 150) {
  let timer: ReturnType<typeof setTimeout> | undefined, late = false;
  const limit = new Promise<void>(resolve => { timer = setTimeout(() => { late = true; resolve(); }, most); });
  // A part asks for its own parts as its code runs (Command Center: the board, then its widgets).
  while (onTheWay.size && !late) await Promise.race([Promise.all(onTheWay), limit]);
  clearTimeout(timer);
}

/** `React.lazy` that shows a view in the moment its code is there.
 *
 * React holds a lazily loaded component back until 300 ms after its placeholder appeared, so that placeholders do not
 * flicker. The app's code is on the same disk and takes 20 to 60 ms, so every first opening of a screen, panel or dialog
 * waited for that hold (350 to 430 ms, measured 1 Dec 2026). Here nothing is shown for an instant, then the view. Only a
 * slow load falls back to `React.lazy` and the placeholder. Code that is there already renders at once.
 *
 * A failed load is thrown where the view stands, as `React.lazy` does, for the nearest error boundary; a mount a second later
 * tries again. Call `preload` to fetch the code ahead; it never fails.
 *
 * `placeholderAfterMs` is 0 where the placeholder is worth seeing: the plain text of an answer, the button a menu opens from. */
export function lazy<P = any>(load: () => Promise<Module<P>>, placeholderAfterMs = typeof window === 'undefined' ? 0 : PLACEHOLDER_AFTER_MS): LazyView<P> {
  let ready: ComponentType<any> | undefined, loading: Promise<Module<P>> | undefined, Suspending: ComponentType<any>;
  const arrive = () => loading ??= load().then((module) => { ready = module.default; return module; }, restart);
  const restart = (error: unknown): never => {
    loading = undefined; const failed = Suspending;
    setTimeout(() => { if (Suspending === failed) Suspending = suspendingLazy(arrive); }, RETRY_AFTER_MS);
    throw error;
  };
  Suspending = suspendingLazy(arrive);
  function View(props: P) {
    const [state, setState] = useState<{ slow?: boolean; error?: [unknown] }>({ slow: !placeholderAfterMs });
    useEffect(() => {
      if (ready) return;
      const timer = setTimeout(() => setState({ slow: true }), placeholderAfterMs);
      let here = true;
      arrive().then(() => here && setState({}), (error) => here && setState({ error: [error] })).finally(() => clearTimeout(timer));
      return () => { here = false; clearTimeout(timer); };
    }, []);
    if (state.error) throw state.error[0];
    return ready || state.slow ? createElement(ready || Suspending, props as any) : null;
  }
  // Speculative work must not make an unrelated route wait for its first picture.
  // Both paths share arrive(), including when foreground demand overtakes idle work.
  const preloadIdle = () => ready ? Promise.resolve() : arrive().catch(() => undefined);
  const preload = () => {
    if (ready) return Promise.resolve();
    const part: Promise<unknown> = arrive().catch(() => undefined).finally(() => onTheWay.delete(part));
    onTheWay.add(part);
    return part;
  };
  return Object.assign(View, { preload, preloadIdle }) as LazyView<P>;
}
