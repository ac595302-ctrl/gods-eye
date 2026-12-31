'use strict';
/**
 * A window that nobody uses gives its memory back (22 Dec 2026). The page engine collects old objects only while a page
 * makes new ones, so a window that did much work and then stands still keeps all of it: 155 MB in the test, 20 MB after
 * a rest. Until this day the shell sent a pressure signal instead (Memory.simulatePressureNotification); measured with the
 * same page it gave back nothing.
 *
 * A window rests when nobody has touched the computer for five minutes, when the person has worked in another app for five
 * minutes, or when it could not be seen for two. A second rest follows after eight minutes, when the page has emptied its
 * own stores (src/platform/windowCache.ts, ten quiet minutes), then one each half hour. A rest takes about a tenth of a
 * second and removes only what the page can read or draw again.
 */
const AWAY_S = 300, OTHER_APP_MS = 5 * 60_000, HIDDEN_MS = 2 * 60_000, SECOND_MS = 8 * 60_000, AGAIN_MS = 30 * 60_000;

/** `deps`: idleSeconds() of the computer, focused() of any window of the app, windows(), visible(window), now(). */
function createPageRest(deps) {
  let focusedAt = deps.now();
  const seenAt = new WeakMap(), rests = new WeakMap();
  return {
    /** Called each half minute. Returns the windows that were told to rest. */
    check() {
      const now = deps.now(), away = deps.idleSeconds() >= AWAY_S, focused = deps.focused();
      if (focused) focusedAt = now;
      return deps.windows().filter(window => {
        if (deps.visible(window) || !seenAt.has(window)) seenAt.set(window, now);
        const quiet = away || (!focused && now - focusedAt >= OTHER_APP_MS) || now - seenAt.get(window) >= HIDDEN_MS;
        if (!quiet) { rests.delete(window); return false; }
        const last = rests.get(window);
        if (last && now - last.at < (last.count === 1 ? SECOND_MS : AGAIN_MS)) return false;
        rests.set(window, { at: now, count: (last?.count || 0) + 1 }); void restWindow(window); return true;
      });
    },
  };
}

/** Collects the page's old objects, then has the page empty its picture and drawing caches (preload.cjs). */
async function restWindow(window) {
  const page = window.webContents;
  if (page.isDestroyed()) return;
  if (!page.debugger.isAttached()) {
    try { page.debugger.attach('1.3'); await page.debugger.sendCommand('HeapProfiler.collectGarbage'); } catch {} finally { try { page.debugger.detach(); } catch {} }
  }
  if (!page.isDestroyed()) page.send('desktop-rest');
}

/** Says once that the person has worked in other programs for five minutes, and once that one of the app's windows is in
 * front again. The backend then gives its memory back although open views go on asking (operatorPresence.ts). */
function createFrontWatch({ now, tell }) {
  let frontAt = now(), behind = false;
  const front = () => { frontAt = now(); if (behind) { behind = false; tell('front'); } };
  return { front, check(focused) { if (focused) front(); else if (!behind && now() - frontAt >= OTHER_APP_MS) { behind = true; tell('behind'); } } };
}

/** A visible child keeps its own renderer active, never the unrelated sessions. */
function pageIsShown(owner, popOuts) {
  const visible = item => !item.isDestroyed() && item.isVisible() && !item.isMinimized();
  if (visible(owner)) return true;
  for (const [child, parent] of popOuts) if (parent === owner && visible(child)) return true;
  return false;
}

module.exports = { pageIsShown, createPageRest, createFrontWatch, restWindow, AWAY_S, OTHER_APP_MS, HIDDEN_MS, SECOND_MS, AGAIN_MS };
