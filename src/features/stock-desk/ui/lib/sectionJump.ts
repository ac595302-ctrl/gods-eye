/** A ⌘K jump to a desk section (native finding 24 Nov 2026: a smooth scroll stopped short while sections above it were
 * still loading). Waits until `find` returns a rendered element, scrolls it to the top at once and moves keyboard focus
 * there, then holds it in place for a moment while the page settles. Any wheel, touch or key from the operator ends
 * the hold. Returns the cleanup. */
export function jumpToSection(find: () => HTMLElement | null | undefined, options: { waitMs?: number; holdMs?: number; win?: Window } = {}) {
  const waitMs = options.waitMs ?? 15_000, holdMs = options.holdMs ?? 2_500, step = 120;
  const win = options.win ?? window;
  let timer = 0, stopped = false;
  const stop = () => { stopped = true; window.clearTimeout(timer); };
  const operator = { passive: true, capture: true } as const;
  win.addEventListener('wheel', stop, operator); win.addEventListener('touchstart', stop, operator); win.addEventListener('keydown', stop, operator);
  const started = Date.now();
  const hold = (target: HTMLElement, top: number, until: number) => {
    if (stopped || Date.now() > until || !target.isConnected) return;
    if (Math.abs(target.getBoundingClientRect().top - top) > 4) target.scrollIntoView({ block: 'start' });
    timer = window.setTimeout(() => hold(target, top, until), step);
  };
  const look = () => {
    if (stopped) return;
    const target = find();
    if (target && target.offsetHeight > 0) {
      target.scrollIntoView({ block: 'start' });
      target.focus({ preventScroll: true });
      const top = target.getBoundingClientRect().top;
      timer = window.setTimeout(() => hold(target, top, Date.now() + holdMs), step);
    } else if (Date.now() - started < waitMs) timer = window.setTimeout(look, 100);
  };
  timer = window.setTimeout(look, 0);
  return () => {
    stop();
    win.removeEventListener('wheel', stop, operator); win.removeEventListener('touchstart', stop, operator); win.removeEventListener('keydown', stop, operator);
  };
}
