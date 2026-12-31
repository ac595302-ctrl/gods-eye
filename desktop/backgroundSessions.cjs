'use strict';
/**
 * Sessions that go on without their window (owner, 26 Dec 2026: "sessions should be able to work in the background ... in the
 * sessions menu, I can see if something's working and what ... if I want to cancel it or open that").
 *
 * Each app window tells what it works on (src/platform/sessions/openSessions.ts). A window whose session is kept working is
 * hidden, not closed: its page goes on, draws nothing, and rests like every window nobody sees (pageRest.cjs). When its work
 * has ended and is saved, the hidden window closes by itself and gives its memory back; opening the session again shows
 * the same place. The last window of the app stays, so a finished message can still be opened.
 */
const MAX_BACKGROUND = 4, CLOSE_AFTER_MS = 45_000, CLOSE_NOW_MS = 2_500, MAX_WORK = 12;
const words = (value, most) => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, most) : '';
const SESSION = /^[a-f0-9-]{36}$/i, ADDRESS = /^\/(?:launcher)?(?:\?open-session=(?:new|session(?::|%3A)[a-f0-9-]{36}))?$/i;

/** What a page may say about itself: names and times, bounded. */
function readReport(value) {
  const running = (Array.isArray(value?.running) ? value.running : []).slice(0, MAX_WORK).flatMap(item => {
    const id = words(item?.id, 80), label = words(item?.label, 160), about = words(item?.about, 160);
    return id && label ? [{ id, label, ...(about ? { about } : {}), feature: words(item.feature, 60), startedAt: Number.isFinite(item.startedAt) ? item.startedAt : 0, stoppable: item.stoppable === true }] : [];
  });
  return { session: typeof value?.session === 'string' && SESSION.test(value.session) ? value.session : null, page: words(value?.page, 64), name: words(value?.name, 80), running };
}

/**
 * `windows()` every open app window; `open(address, bounds)` a new one; `keepAwake()` stops the system from suspending the app
 * and returns its release; `changed()` runs after each change; `hideable(window)` false when hiding would leave no way back
 * (the last window on a system without a Dock), so the window is minimized instead.
 */
function createBackgroundSessions({ windows, open, keepAwake, changed, hideable = () => true, now = Date.now, later = setTimeout, cancel = clearTimeout }) {
  const reports = new Map(), background = new Map();
  let release, finishing = false;
  const live = window => Boolean(window) && !window.isDestroyed();
  const running = window => reports.get(window)?.running || [];
  const tell = () => {
    const awake = [...background.keys()].some(window => live(window) && running(window).length);
    if (awake && !release) release = keepAwake(); else if (!awake && release) { release(); release = undefined; }
    changed();
  };
  const forget = window => { const held = background.get(window); if (held?.timer) cancel(held.timer); background.delete(window); };
  /** The work of a hidden window has ended: it closes after a while, unless it is the app's last one or holds a draft. */
  const settle = window => {
    const held = background.get(window);
    if (!held) return;
    if (running(window).length) { if (held.timer) cancel(held.timer); held.timer = undefined; held.doneAt = undefined; return; }
    held.doneAt ??= now();
    if (held.timer || held.draft) return;
    held.timer = later(() => {
      held.timer = undefined;
      if (!live(window) || background.get(window) !== held || running(window).length) return;
      if (!finishing && !held.closing && windows().length < 2) return; // The next window that opens lets it go (opened()).
      window.close();
      // A page with an unsaved draft stays; it is named in the list and opens as it is.
      if (live(window)) { held.draft = true; if (finishing) show(window); else tell(); }
    }, finishing || held.closing ? CLOSE_NOW_MS : CLOSE_AFTER_MS);
    held.timer?.unref?.();
  };
  const put = window => {
    if (!live(window) || background.has(window)) return;
    background.set(window, { since: now() });
    const away = () => { if (live(window) && background.has(window)) { if (hideable(window)) window.hide(); else window.minimize(); } };
    // macOS keeps an empty full-screen space when a full-screen window is hidden: it leaves full screen first.
    if (window.isFullScreen()) { window.once('leave-full-screen', away); window.setFullScreen(false); } else away();
    settle(window); tell();
  };
  const show = (window, bounds) => {
    if (!live(window)) return false;
    forget(window);
    if (bounds) window.setBounds(bounds);
    if (window.isMinimized()) window.restore();
    window.show(); window.focus(); tell();
    return true;
  };
  const find = id => windows().find(window => window.webContents.id === id);
  return {
    report(window, value) { reports.set(window, readReport(value)); settle(window); tell(); },
    running, has: window => background.has(window),
    /** Every open session, for the page that asks. */
    list: asker => windows().map(window => {
      const report = reports.get(window) || readReport(null), held = background.get(window);
      return { id: window.webContents.id, ...report, here: window === asker, background: Boolean(held), draft: held?.draft === true, doneAt: held?.doneAt ?? null };
    }),
    /** Hides the window and opens another in its place at `address`. */
    keep(window, address) {
      if (typeof address !== 'string' || !ADDRESS.test(address)) throw Error('Invalid address.');
      if (background.size >= MAX_BACKGROUND) return { kept: false, reason: `At most ${MAX_BACKGROUND} sessions work in the background at once. Open or stop one first.` };
      const next = open(address, window.getBounds());
      // The old window goes when the new one stands in its place.
      next.once('show', () => put(window));
      return { kept: true };
    },
    put, show,
    /** Opens a session of the list. `inPlaceOf`: the start screen that asked closes, so the window seems to change its session. */
    showById(id, inPlaceOf) {
      const window = find(id);
      if (!window) return false;
      const change = inPlaceOf && live(inPlaceOf) && inPlaceOf !== window && background.has(window);
      show(window, change ? inPlaceOf.getBounds() : undefined);
      if (change) inPlaceOf.close();
      return true;
    },
    /** Stops one piece of work, or all of a session's. A hidden session then closes. */
    stop(id, work) {
      const window = find(id);
      if (!window) return false;
      const held = background.get(window);
      if (held && !work) held.closing = true;
      window.webContents.send('desktop-sessions:stop', typeof work === 'string' ? work.slice(0, 80) : null);
      settle(window);
      return true;
    },
    /** Quit after the work is done: hidden windows close as soon as they end. False: nothing works. */
    finish() {
      finishing = true;
      for (const window of windows()) if (running(window).length) put(window);
      for (const [window, held] of background) { if (held.timer) { cancel(held.timer); held.timer = undefined; } settle(window); }
      return background.size > 0;
    },
    get finishing() { return finishing; },
    /** The person came back: every hidden session is shown and the app stays. */
    stay() { if (!finishing) return false; finishing = false; const held = [...background.keys()].filter(live); for (const window of held) show(window); return held.length > 0; },
    opened() { for (const window of background.keys()) settle(window); },
    closed(window) { forget(window); reports.delete(window); tell(); },
  };
}
module.exports = { createBackgroundSessions, readReport, MAX_BACKGROUND, CLOSE_AFTER_MS, CLOSE_NOW_MS };
