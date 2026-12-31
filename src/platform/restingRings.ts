/** Turning marks move in steps. Each frame of a ring draws the glass around it again: one window with a running answer spent
 * 30 % of a processor core on its two small rings, three windows 40 % (measured 26 Dec 2026). In the window with the focus a
 * ring moves 15 times a second at its own speed (10 % of a core, the pace of the system's own spinners); in a window without
 * the focus it moves one eighth of a turn each second, so work still shows. A window that cannot be seen draws nothing. */
const FOCUSED_MS = 66, AWAY_MS = 1000, small = 72;

export function startRestingRings(): () => void {
  if (typeof document === 'undefined' || typeof document.getAnimations !== 'function') return () => {};
  const held = new Set<Animation>(), known = new WeakMap<Animation, boolean>();
  let timer = 0;
  const isRing = (animation: Animation) => {
    const seen = known.get(animation); if (seen !== undefined) return seen;
    const effect = animation.effect as KeyframeEffect | null, timing = effect?.getTiming(), box = effect?.target?.getBoundingClientRect();
    const ring = timing?.iterations === Infinity && Number(timing.duration) <= 3000 && !!box && box.width > 0 && box.width <= small && box.height <= small
      && effect!.getKeyframes().every(frame => Object.keys(frame).every(key => ['offset', 'computedOffset', 'easing', 'composite', 'transform', 'rotate'].includes(key)));
    known.set(animation, ring); return ring;
  };
  const step = () => {
    timer = 0;
    if (document.hidden) return;
    const focused = document.hasFocus(), now = new Set(document.getAnimations());
    for (const animation of held) if (!now.has(animation)) held.delete(animation);
    for (const animation of now) {
      if (!held.has(animation)) { if (animation.playState !== 'running' || !isRing(animation)) continue; animation.pause(); held.add(animation); }
      const turn = Number(animation.effect!.getTiming().duration);
      animation.currentTime = Number(animation.currentTime ?? 0) + (focused ? FOCUSED_MS : turn / 8);
    }
    if (held.size) later();
  };
  const later = () => { if (!timer) timer = window.setTimeout(step, document.hasFocus() ? FOCUSED_MS : AWAY_MS); };
  const check = () => { clearTimeout(timer); timer = 0; if (!document.hidden) later(); };
  // A ring that appears is found when it starts.
  const started = () => later();
  window.addEventListener('blur', check); window.addEventListener('focus', check);
  document.addEventListener('visibilitychange', check); document.addEventListener('animationstart', started, true);
  later();
  return () => {
    clearTimeout(timer); for (const animation of held) if (animation.playState === 'paused') animation.play(); held.clear();
    window.removeEventListener('blur', check); window.removeEventListener('focus', check);
    document.removeEventListener('visibilitychange', check); document.removeEventListener('animationstart', started, true);
  };
}
