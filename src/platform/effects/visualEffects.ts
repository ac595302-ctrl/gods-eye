/** Visual effects for this device (owner, 7 Dec 2026: the app must feel instant "on all devices and even low-powered
 * hardware (like a TV)").
 *
 * Measured on 7 Dec in real Chrome against the production build: with the GPU on, the sidebar motion paints 22 to 23
 * frames in every feature, even with the CPU slowed six times. With software drawing (the closest stand-in for weak
 * graphics), Neural Map painted 17 to 19; with background blur turned off, 23 again. So Light effects turn off the blur
 * behind panels, and nothing else: layout, colours, motion and content stay the same.
 *
 * Automatic (the default) uses Light only when the device asks for less transparency, or when the browser says that
 * drawing would be slow (a WebGL context with failIfMajorPerformanceCaveat is refused, or the renderer is a software one).
 * The check runs once when the app is idle and its answer is kept for this browser, so later starts apply it at once.
 * The choice belongs to this device (local storage), not to the account. The root class reaches pop-out windows, which
 * copy the main window's root class. */

export type VisualEffectsChoice = 'auto' | 'full' | 'light';
export const VISUAL_EFFECTS_CLASS = 'ge-light-effects';
const CHOICE_KEY = 'ge-visual-effects';
const PROBE_KEY = 'ge-visual-effects-probe';
const CHANGED = 'ge-visual-effects-change';
const SOFTWARE = /swiftshader|llvmpipe|softpipe|software|basic render driver|microsoft basic/i;

function storage(): Storage | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
}

export function readVisualEffectsChoice(): VisualEffectsChoice {
  const value = storage()?.getItem(CHOICE_KEY);
  return value === 'full' || value === 'light' ? value : 'auto';
}

/** Why Automatic uses Light on this device, in words, or '' when it does not. */
export function weakGraphicsReason(): string {
  if (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-transparency: reduce)').matches) return 'this device asks for less transparency';
  const probe = readProbe();
  return probe === 'software' ? 'this browser draws without graphics acceleration' : '';
}

/** The stored answer of the drawing check for this browser: 'software', 'accelerated', or null when not yet checked. */
function readProbe(): 'software' | 'accelerated' | null {
  try {
    const saved = JSON.parse(storage()?.getItem(PROBE_KEY) || 'null') as { agent?: string; result?: string } | null;
    return saved && saved.agent === navigator.userAgent && (saved.result === 'software' || saved.result === 'accelerated') ? saved.result : null;
  } catch { return null; }
}

/** One cheap check: asks for a WebGL context that the browser refuses when drawing would be slow, then reads the renderer. */
export function probeGraphics(document: Document = globalThis.document): 'software' | 'accelerated' {
  const canvas = document.createElement('canvas');
  let gl: WebGLRenderingContext | null = null;
  try {
    gl = canvas.getContext('webgl', { failIfMajorPerformanceCaveat: true }) as WebGLRenderingContext | null;
    if (!gl) return 'software';
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    return SOFTWARE.test(renderer) ? 'software' : 'accelerated';
  } catch {
    return 'software';
  } finally {
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  }
}

export function lightEffectsFor(choice: VisualEffectsChoice): boolean {
  return choice === 'light' || (choice === 'auto' && weakGraphicsReason() !== '');
}

/** Sets the root class from the current choice. Returns whether Light effects are on. */
export function applyVisualEffects(choice: VisualEffectsChoice = readVisualEffectsChoice(), root: HTMLElement = document.documentElement): boolean {
  const light = lightEffectsFor(choice);
  root.classList.toggle(VISUAL_EFFECTS_CLASS, light);
  return light;
}

export function setVisualEffectsChoice(choice: VisualEffectsChoice) {
  const store = storage();
  if (choice === 'auto') store?.removeItem(CHOICE_KEY); else store?.setItem(CHOICE_KEY, choice);
  applyVisualEffects(choice);
  window.dispatchEvent(new Event(CHANGED));
}

export function onVisualEffectsChange(listener: () => void) {
  window.addEventListener(CHANGED, listener);
  return () => window.removeEventListener(CHANGED, listener);
}

/** At start: apply the kept answer at once; check the drawing once when idle if this browser has no answer yet; follow the
 * system's transparency preference while the app runs. */
export function startVisualEffects() {
  applyVisualEffects();
  if (readProbe() === null) {
    const check = () => {
      const result = probeGraphics();
      storage()?.setItem(PROBE_KEY, JSON.stringify({ agent: navigator.userAgent, result }));
      applyVisualEffects();
      window.dispatchEvent(new Event(CHANGED));
    };
    if (typeof requestIdleCallback === 'function') requestIdleCallback(check, { timeout: 5000 }); else setTimeout(check, 1500);
  }
  const follow = () => { applyVisualEffects(); window.dispatchEvent(new Event(CHANGED)); };
  if (typeof matchMedia === 'function') matchMedia('(prefers-reduced-transparency: reduce)').addEventListener('change', follow);
  // Other app windows (their own documents) change the choice in shared local storage: follow it here at once.
  window.addEventListener('storage', event => { if (event.key === null || event.key === CHOICE_KEY || event.key === PROBE_KEY) follow(); });
}
