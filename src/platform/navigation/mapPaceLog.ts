/** How smoothly the World Map and the Neural Map move (20 Dec 2026, owner: "the goal should be 120 fps, 60 for most
 * displays"). A test profile has no Google map, so only the operator's app can measure one. While a person drags or
 * scrolls a map, the time between two frames is counted; when the map rests, one line goes to the desktop's local log,
 * at most one in fifteen seconds. `every` is this screen's own frame time, `late` the frames that came at least one
 * frame too late. Counts and the map's look only: never a place or a record. It runs only during the movement. */
export type MapPace = { feature: string; on: 'move'; look: string; frames: number; late: number; every: number; worstMs: number };
const REST_MS = 350, LEAST_FRAMES = 45, EVERY_MS = 15_000;
const MAPS = '.world-globe-frame, [data-neural-stage]';

/** One movement as counts. Null when it was too short to say something. */
export function paceOf(gaps: readonly number[], feature: string, look: string): MapPace | null {
  if (gaps.length < LEAST_FRAMES) return null;
  const sorted = [...gaps].sort((a, b) => a - b), every = Math.max(4, sorted[Math.floor(sorted.length * 0.1)]);
  return { feature, on: 'move', look, frames: gaps.length, late: gaps.filter(gap => gap > every * 1.6).length, every: Math.round(every * 10) / 10, worstMs: Math.round(sorted[sorted.length - 1]) };
}

export function watchMapPace(send: (pace: MapPace) => void): () => void {
  let frame = 0, last = 0, movedAt = 0, pressed = false, sentAt = -Infinity, gaps: number[] = [], feature = '', look = '';
  const end = () => {
    cancelAnimationFrame(frame); frame = 0;
    const pace = paceOf(gaps, feature, look); gaps = [];
    if (pace && performance.now() - sentAt >= EVERY_MS) { sentAt = performance.now(); send(pace); }
  };
  const tick = (now: number) => {
    if (now - movedAt > REST_MS || gaps.length >= 3_600) return end();
    if (last) gaps.push(now - last);
    last = now; frame = requestAnimationFrame(tick);
  };
  const moved = (target: EventTarget | null) => {
    movedAt = performance.now(); if (frame) return;
    const map = target && 'closest' in target ? (target as Element).closest<HTMLElement>(MAPS) : null;
    if (!map) return;
    feature = map.matches('[data-neural-stage]') ? 'neural-map' : 'world-map'; look = map.dataset.mapTheme || 'plain';
    last = 0; gaps = []; frame = requestAnimationFrame(tick);
  };
  const options = { capture: true, passive: true } as const;
  const wheel = (event: Event) => moved(event.target), down = () => { pressed = true; }, up = () => { pressed = false; };
  const move = (event: Event) => { if (pressed) moved(event.target); };
  const hide = () => { if (document.hidden && frame) { gaps = []; end(); } };
  const on = (type: string, listener: (event: Event) => void) => { document.addEventListener(type, listener, options); return () => document.removeEventListener(type, listener, options); };
  const off = [on('wheel', wheel), on('pointerdown', down), on('pointermove', move), on('pointerup', up), on('pointercancel', up), on('visibilitychange', hide)];
  return () => { off.forEach(stop => stop()); gaps = []; if (frame) cancelAnimationFrame(frame); frame = 0; };
}
