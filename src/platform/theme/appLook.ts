import { DARK_CLASS, themedColour, type ColourRole, type ThemeName } from './themeColour';

/** The app's look on this device (owner, 18 Dec 2026): Blue, the standard navy look, or Dark, the same design with no
 * blue (white selection and accents on neutral surfaces).
 *
 * The style rules for Dark are written by the build (scripts/themeCss.ts) and apply when the page element carries
 * `theme-dark`. This module only keeps the choice and sets that class. The choice belongs to this device (local
 * storage), as Visual effects do; it applies at once in every window: pop-out windows copy the main window's root
 * class, and other app windows follow the shared storage. */
export { DARK_CLASS };
const CHOICE_KEY = 'ge-app-look';
const CHANGED = 'ge-app-look-change';

function storage(): Storage | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
}

export function readAppLook(): ThemeName {
  return storage()?.getItem(CHOICE_KEY) === 'dark' ? 'dark' : 'blue';
}

/** The look the page shows now. Code that draws with its own colours reads this, then `lookColour`. */
export const shownLook = (root: Element | null = typeof document === 'undefined' ? null : document.documentElement): ThemeName => (root?.classList.contains(DARK_CLASS) ? 'dark' : 'blue');

/** A written colour as the shown look draws it, for canvas, charts and inline styles. */
export const lookColour = (colour: string, role: ColourRole = 'ink', look: ThemeName = shownLook()) => themedColour(colour, look, role);

type DesktopAppearance = { set(look: ThemeName): unknown };
const desktop = () => (typeof window === 'undefined' ? undefined : (window as unknown as { desktopAppearance?: DesktopAppearance }).desktopAppearance);

export function applyAppLook(look: ThemeName = readAppLook(), root: HTMLElement = document.documentElement) {
  root.classList.toggle(DARK_CLASS, look === 'dark');
  // The desktop shell paints its windows' own background (seen at start and while a window is resized).
  try { void desktop()?.set(look); } catch { /* a browser tab has no shell */ }
}

export function setAppLook(look: ThemeName) {
  const store = storage();
  if (look === 'blue') store?.removeItem(CHOICE_KEY); else store?.setItem(CHOICE_KEY, look);
  applyAppLook(look);
  window.dispatchEvent(new Event(CHANGED));
}

/** Calls `listener` when the look changes in this window or in another app window. */
export function onAppLookChange(listener: () => void) {
  window.addEventListener(CHANGED, listener);
  return () => window.removeEventListener(CHANGED, listener);
}

/** At start: apply the kept choice before the first render, and follow a change made in another app window. */
export function startAppLook() {
  applyAppLook();
  window.addEventListener('storage', event => {
    if (event.key !== null && event.key !== CHOICE_KEY) return;
    applyAppLook();
    window.dispatchEvent(new Event(CHANGED));
  });
}
