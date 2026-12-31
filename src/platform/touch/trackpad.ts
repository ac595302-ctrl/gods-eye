/** A light tap of the trackpad under the finger, in the desktop app on a Mac (24 Dec 2026). It says without a sound that a
 * control reached a step (`step`), that work the person started has ended (`done`), or that it did not end well (`stop`).
 * macOS decides whether it is felt: a finger on the trackpad, and "Force Click and haptic feedback" on in System
 * Settings. In a browser and on other systems nothing happens. The page never waits for it (desktop/touch.cjs). */
export type TouchTap = 'step' | 'done' | 'stop';
type Bridge = { tap(kind: TouchTap): void };
export function tap(kind: TouchTap) { try { (globalThis as { desktopTouch?: Bridge }).desktopTouch?.tap(kind); } catch { /* only a comfort */ } }

/** A slider with this many steps or fewer taps at each one; a finer one taps at its two ends only. */
const FELT_STEPS = 40;
/** Whether the slider's present value is one that is felt. */
export function feltAt({ min, max, step, value }: { min: string; max: string; step: string; value: string }): boolean {
  const low = Number(min || 0), high = Number(max || 100), size = step === 'any' ? 0 : Number(step || 1), now = Number(value);
  return now === low || now === high || (size > 0 && (high - low) / size <= FELT_STEPS);
}
/** One listener for every slider of the page, so no control has to know about it. */
export function followSliders(page: Document): () => void {
  const moved = (event: Event) => { const slider = event.target as HTMLInputElement | null; if (slider?.type === 'range' && feltAt(slider)) tap('step'); };
  page.addEventListener('input', moved, { capture: true, passive: true });
  return () => page.removeEventListener('input', moved, { capture: true });
}
