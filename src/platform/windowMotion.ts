/** Windows and sidebar panels open and close with the same short motion (owner, 30 Nov 2026: none of the buttons at the
 * foot of the sidebar had smooth opening and closing). The motion is opacity and scale only, so nothing is laid out or
 * painted again while it runs; with reduced motion everything appears and leaves at once. */
import { workStoppedBy } from './sessions/runningWork';
import { hasWindowCloseGuard } from './windowLeaveGuard';

export const CLOSE_MS = 150;
const still = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const closing = new WeakMap<HTMLElement, { animation: Animation; timer: number }>();

/** Plays a window's closing motion, then closes it. A minimized or missing window closes at once.
 *
 * The same press again while the window leaves brings it back from where it is (owner, 24 Dec 2026: "spamming settings can
 * cause screen/windows to flicker"): the motion starts at the window's present look, also in the middle of its opening,
 * and turns round. It used to start at full strength, and a press in between was lost. */
export function closeWindowSmoothly(windowId: string, close: (id: string) => void) {
  const element = document.querySelector<HTMLElement>(`[data-window-id="${CSS.escape(windowId)}"]`);
  // A window with running work or unsaved input asks before it closes, so it stays as it is until the answer.
  if (!element || still() || hasWindowCloseGuard(windowId) || workStoppedBy({ kind: 'window', windowId }).length) return close(windowId);
  const now = closing.get(element);
  if (now) {
    window.clearTimeout(now.timer);
    closing.delete(element);
    delete element.dataset.closing;
    now.animation.reverse();
    now.animation.finished.then(() => { if (!closing.has(element)) now.animation.cancel(); }, () => undefined);
    return;
  }
  element.dataset.closing = 'true';
  const animation = element.animate({ opacity: 0, scale: '.985' }, { duration: CLOSE_MS, easing: 'cubic-bezier(.4,0,1,1)', fill: 'both' });
  closing.set(element, { animation, timer: window.setTimeout(() => { closing.delete(element); close(windowId); }, CLOSE_MS) });
}
