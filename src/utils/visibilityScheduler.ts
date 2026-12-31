import type {} from '../shared/nativeVisibility';
export type VisibilityIntervalStats = {
  scheduled: number;
  executions: number;
  visibilityPauses: number;
  visibilityResumes: number;
};

type VisibilityEnvironment = {
  isHidden: () => boolean;
  setTimer: (callback: () => void, delayMs: number) => unknown;
  clearTimer: (handle: unknown) => void;
  subscribe: (callback: () => void) => () => void;
  /** Nobody is using the window: another app has focus and there was no input here for a while. */
  isUnattended?: () => boolean;
  /** Calls back when someone comes back to the window (focus or input). */
  subscribeAttention?: (callback: () => void) => () => void;
};

/** Battery (owner, 2 Dec 2026: "battery drain is still significant"): a window that stays on screen while another app is
 * used kept every live ticker at full speed, for example 260 satellites recomputed every 3 s. After two minutes without
 * focus or input, short intervals run ten times slower (at most once a minute); the first focus or input brings them back. */
export const UNATTENDED_AFTER_MS = 120_000;
export const unattendedDelay = (intervalMs: number) => intervalMs >= 60_000 ? intervalMs : Math.min(60_000, intervalMs * 10);
let lastInputAt = Date.now(), attentionInstalled = false;

/** The person is away from this computer (owner, 3 Dec 2026: "the app has to be more efficient"). The desktop shell sees no
 * input anywhere for five minutes and says so (desktop/main.cjs, the same on macOS, Windows and Linux). Polling went on at
 * full speed when the window kept focus: measured while away, the backend still used 5% CPU, woke 13 times a second and
 * read 1.8 MB/s from disk. While away, every visibility-owned interval stops as if the window were hidden. The shell's
 * "present", or any input in this window, brings them back, each after a short random spread so they do not all ask at
 * once. A browser without the shell never receives "away", so nothing changes there. */
let personAway = false, presenceInstalled = false;
const presenceListeners = new Set<() => void>();
export const personIsAway = () => personAway;
function setPersonAway(away: boolean) {
  if (away === personAway) return;
  personAway = away;
  if (away) { holdLoopingAnimations(); document.addEventListener?.('animationstart', holdLoopingAnimations, true); }
  else { document.removeEventListener?.('animationstart', holdLoopingAnimations, true); releaseLoopingAnimations(); }
  // Each view comes back at its own moment. With many views open the spread gets wider, so the backend gets no burst.
  const spreadMs = Math.max(1_500, presenceListeners.size * 150);
  for (const listener of [...presenceListeners]) {
    if (away) listener();
    else window.setTimeout(listener, 300 + Math.random() * spreadMs);
  }
}

/** Looping animations (owner, 3 Dec 2026: "pausing looping animations"). Spinners, shimmer, live dots and the start screen's
 * falling lines make the compositor draw at the display's rate while the window is on screen, also when nobody looks. While
 * the person is away, each loop that is running holds its place; on return it goes on from the same place. The Web
 * Animations API does this without a style recalculation: a page-wide CSS rule would restyle every element on the first
 * mouse move back, which is the stutter the owner asked to avoid. A loop that CSS or a view already paused stays as it is.
 * A loop that starts while away runs (a new spinner shows work that is happening). */
let heldAnimations: Animation[] = [];
function holdLoopingAnimations() {
  if (typeof document === 'undefined' || typeof document.getAnimations !== 'function') return;
  for (const animation of document.getAnimations()) {
    if (animation.playState !== 'running' || animation.effect?.getTiming().iterations !== Infinity) continue;
    // A loop that starts while away (a spinner a refresh shows) is held as well: animationstart calls this again.
    try { animation.pause(); if (!heldAnimations.includes(animation)) heldAnimations.push(animation); } catch { /* a loop that cannot pause keeps running */ }
  }
}
function releaseLoopingAnimations() {
  const held = heldAnimations;
  heldAnimations = [];
  // A loop whose element left the page while away is cancelled ("idle"): only held loops play again.
  for (const animation of held) if (animation.playState === 'paused') { try { animation.play(); } catch { /* it stays still */ } }
}
/** Starts following the shell's presence messages at start-up, also before any view polls (main.tsx). */
export const watchPresence = () => installPresence();
/** Called when the person goes away and again when they come back (after the return spread). For a render loop that keeps
 * drawing while the window is visible: the World Map satellites drew every frame with nobody at the Mac (3 Dec 2026). */
export function onPresenceChange(callback: () => void) { installPresence(); presenceListeners.add(callback); return () => { presenceListeners.delete(callback); }; }
const INPUT_EVENTS = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'];
const back = () => { if (personAway) setPersonAway(false); };
function installPresence() {
  if (presenceInstalled || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
  presenceInstalled = true;
  window.desktopVisibility?.subscribe((_visible, own) => setAppWindowHidden(own === false));
  window.addEventListener('gods-eye-presence', (event) => setPersonAway((event as CustomEvent).detail === 'away'));
  for (const kind of INPUT_EVENTS) window.addEventListener(kind, back, { capture: true, passive: true });
}
const attentionListeners = new Set<() => void>();
const came = () => { const was = browserUnattended(); lastInputAt = Date.now(); if (was) for (const listener of [...attentionListeners]) listener(); };
function installAttention() {
  if (attentionInstalled || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
  attentionInstalled = true;
  for (const kind of INPUT_EVENTS) window.addEventListener(kind, came, { capture: true, passive: true });
  window.addEventListener('focus', came);
}
function browserUnattended() {
  if (typeof document === 'undefined' || typeof document.hasFocus !== 'function') return false;
  const focused = document.hasFocus() || [...drawnWindows].some(child => !child.closed && child.document.hasFocus());
  return !focused && Date.now() - lastInputAt > UNATTENDED_AFTER_MS;
}

/** Other OS windows this page draws a feature into (a feature window moved to its own window, owner 6 Dec 2026). Input
 * and focus there are input and focus in the app: a person who works only in that window is not "away" or "unattended".
 * Returns the release for when the window goes. */
const drawnWindows = new Set<Window>();
const apart = (win?: Window) => Boolean(win && typeof window !== 'undefined' && win !== window);
export function watchDrawnWindow(child: Window): () => void {
  drawnWindows.add(child);
  for (const kind of INPUT_EVENTS) { child.addEventListener(kind, came, { capture: true, passive: true }); child.addEventListener(kind, back, { capture: true, passive: true }); }
  child.addEventListener('focus', came);
  return () => {
    drawnWindows.delete(child);
    for (const kind of INPUT_EVENTS) { child.removeEventListener(kind, came, { capture: true }); child.removeEventListener(kind, back, { capture: true }); }
    child.removeEventListener('focus', came);
  };
}

/** The app window itself is hidden or minimized while a feature stays in its own OS window on the desktop. The page then
 * counts as visible (it draws that OS window), so the shell says which of the two it is. */
let appWindowHidden = false;
export const appWindowAtRest = () => personAway || appWindowHidden;
function setAppWindowHidden(hidden: boolean) {
  if (hidden === appWindowHidden) return;
  appWindowHidden = hidden;
  for (const listener of [...presenceListeners]) listener();
}

/** Who a recurring task works for decides when it rests (owner, 24 Dec 2026: "the windows in-app de load when not in use,
 * but that could be problematic in MacOS windows when the goal is for them to be running/visible").
 * - The app window (the usual case): it rests while that window is hidden or the person is away, and slows without attention.
 * - A feature in its own OS window (`win`): it runs at its full pace for as long as that window can be seen, whatever the
 *   app window does and also when nobody touches the computer. Covered by other windows or minimized, it rests: the system
 *   reports that per window, so a window nobody can see costs nothing.
 * - The whole app (`appWide`), such as a wire that windows read: it rests only with the page or the person. */
export const ownerWindowAtRest = (owner?: Window) => browserEnvironment(owner).isHidden();
const browserEnvironment = (win?: Window, appWide = false): VisibilityEnvironment => ({
  isHidden: () => apart(win) ? win!.document?.visibilityState !== 'visible' : document.visibilityState === 'hidden' || personAway || (appWindowHidden && !appWide),
  setTimer: (callback, delayMs) => (win ?? window).setTimeout(callback, delayMs),
  clearTimer: (handle) => (win ?? window).clearTimeout(handle as number),
  subscribe: (callback) => {
    // The connection came back (Wi-Fi off and on): the same as coming back to the page. A short spread keeps every view from
    // asking in the same millisecond.
    let spread: number | undefined;
    const online = () => { window.clearTimeout(spread); spread = window.setTimeout(callback, 300 + Math.random() * 1_500); };
    const doc = win ? win.document : document;
    doc.addEventListener('visibilitychange', callback);
    const listens = typeof window.addEventListener === 'function';
    if (listens) window.addEventListener('online', online);
    installPresence();
    presenceListeners.add(callback);
    return () => { window.clearTimeout(spread); presenceListeners.delete(callback); doc.removeEventListener('visibilitychange', callback); if (listens) window.removeEventListener('online', online); };
  },
  isUnattended: () => !apart(win) && browserUnattended(),
  subscribeAttention: (callback) => { installAttention(); attentionListeners.add(callback); return () => { attentionListeners.delete(callback); }; },
});

/**
 * A visibility-owned recurring task. Unlike setInterval, it has no timer to
 * wake a hidden tab, runs at most one task at a time, and refreshes once when a
 * visible document resumes before restoring its normal cadence.
 *
 * `whileHidden` is only for a short job that must go on in a hidden window, such as the lease of a workflow that runs
 * there. Its owner starts it with the job and stops it when the job ends; it is never at rest.
 */
export function startVisibilityOwnedInterval(
  task: () => void | Promise<void>,
  intervalMs: number,
  options: { runOnResume?: boolean; whileHidden?: boolean; appWide?: boolean; environment?: VisibilityEnvironment; ownerWindow?: Window } = {},
) {
  if (!Number.isFinite(intervalMs) || intervalMs <= 0) throw new Error('Visibility interval must be positive.');
  const environment = options.environment || browserEnvironment(options.ownerWindow, options.appWide);
  const runOnResume = options.runOnResume !== false;
  const isHidden = () => !options.whileHidden && environment.isHidden();
  const stats: VisibilityIntervalStats = { scheduled: 0, executions: 0, visibilityPauses: 0, visibilityResumes: 0 };
  let timer: unknown = null;
  let slowed = false;
  let running = false;
  let stopped = false;

  const cancelTimer = () => {
    if (timer === null) return;
    environment.clearTimer(timer);
    timer = null;
  };

  const schedule = () => {
    if (stopped || running || timer !== null || isHidden()) return;
    stats.scheduled += 1;
    const delay = environment.isUnattended?.() ? unattendedDelay(intervalMs) : intervalMs;
    slowed = delay > intervalMs;
    timer = environment.setTimer(() => {
      timer = null;
      void execute();
    }, delay);
  };

  const execute = async () => {
    if (stopped || running || isHidden()) return;
    running = true;
    stats.executions += 1;
    try {
      await task();
    } finally {
      running = false;
      schedule();
    }
  };

  const onVisibilityChange = () => {
    if (isHidden()) {
      stats.visibilityPauses += 1;
      cancelTimer();
      return;
    }
    stats.visibilityResumes += 1;
    cancelTimer();
    if (runOnResume) void execute();
    else schedule();
  };

  const unsubscribe = options.whileHidden ? () => {} : environment.subscribe(onVisibilityChange);
  // Someone is back: a slowed wait is cut to the normal cadence at once.
  const unsubscribeAttention = environment.subscribeAttention?.(() => { if (slowed && timer !== null) { cancelTimer(); schedule(); } }) || (() => {});
  schedule();

  return {
    stop() {
      if (stopped) return;
      stopped = true;
      cancelTimer();
      unsubscribe();
      unsubscribeAttention();
    },
    getStats: () => ({ ...stats, activeTimer: timer !== null, running, stopped }),
  };
}
