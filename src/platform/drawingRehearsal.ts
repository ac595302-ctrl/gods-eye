import { scheduleOwnedIdleTask } from '../utils/ownedIdleTask';

/** The first time a kind of drawing is shown, the graphics system prepares a program for it: 70 to 150 ms each, while no
 * picture is drawn (measured in the packaged app, 24 Dec 2026). A new build, or the first start, met that wait in the
 * first moves: "a lot of delay and lag for the first three ish expands and collapses before it went back to normal". macOS
 * keeps the programs afterwards, for each app and build, so only the first start of a new build has this wait.
 *
 * So the moves are practised once, a little after the app opens and while the person's hands are still: the sidebar plays
 * its motion where it stands (Sidebar.tsx), and a small card with every kind of moving drawing is shown too faintly to be seen.
 * The card is shown once, on the first screen the person sees: the way from the start screen into the app was the way that
 * lagged (owner, 24 Dec 2026: "from launcher into main menu into command center on first try"). */
const AGAIN_MS = 700, STILL_MS = 1_200, TRIES = 40;
/** The card, once shown. After it the sidebar's own practice is short and needs a short rest of the hands only. */
let drawn: Promise<unknown> | undefined, ready = false;
const showOnce = () => drawn ??= rehearseDrawings().then(() => { ready = true; });
const INPUT = ['pointerdown', 'pointermove', 'keydown', 'wheel'] as const;

/** Shows the card and runs `practise` once, at the first quiet moment. Returns the way to call it off. */
export function rehearseWhenStill(practise: () => void = () => undefined, firstMs = 0) {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return () => undefined;
  let last = 0, tries = 0, stop = () => undefined as void;
  const moved = () => { last = performance.now(); };
  for (const type of INPUT) window.addEventListener(type, moved, { capture: true, passive: true });
  const forget = () => { for (const type of INPUT) window.removeEventListener(type, moved, true); };
  const ask = (delay: number) => {
    stop = scheduleOwnedIdleTask(() => {
      if (document.hidden || (last && performance.now() - last < (ready ? 400 : STILL_MS))) { if ((tries += 1) < TRIES) ask(AGAIN_MS); else forget(); return; }
      forget(); void showOnce().then(practise);
    }, delay, 2_000);
  };
  ask(ready ? 0 : firstMs);
  return () => { stop(); forget(); };
}

/** The widths of blur behind glass and of soft shadows; each range of widths is a program of its own. */
const BLURS = [0.5, 1, 1.5, 2, 3, 4, 6, 9, 14, 24], SHADOWS = [1, 2, 3, 4, 5, 7, 10, 15];
/** What moves in the app: layers at part strength, under a fading edge and behind glass. */
const CELLS = [{}, { opacity: '.5' }, { maskImage: 'linear-gradient(90deg,#000 60%,transparent)' }, { opacity: '.5', maskImage: 'linear-gradient(90deg,#000 60%,transparent)' }, ...BLURS.map(width => ({ backdropFilter: `blur(${width}px)` })), { filter: 'blur(3px)' }, { mixBlendMode: 'screen' }] satisfies Array<Partial<CSSStyleDeclaration>>;

/** A card with every kind of moving drawing in the app, at less than one step of colour, for a second and a half: no
 * picture is drawn while a program is prepared, so a short card would end before all of its kinds were seen. Each kind is
 * drawn square, with round corners and round at one side, cut by what holds it and by the moving layer itself. */
function rehearseDrawings() {
  const card = document.createElement('div');
  card.setAttribute('aria-hidden', 'true'); card.dataset.drawingRehearsal = '';
  card.style.cssText = 'position:fixed;right:8px;bottom:8px;width:128px;z-index:99999;display:flex;flex-wrap:wrap;gap:2px;overflow:hidden;pointer-events:none;border-radius:24px;border:1px solid var(--ge-hair);background:var(--ge-window);box-shadow:0 8px 24px rgb(0 0 0/.4);opacity:.003';
  const timing: KeyframeAnimationOptions = { duration: 1_500, easing: 'linear' };
  const box = (styles: string, within: HTMLElement) => { const made = document.createElement('div'); made.style.cssText = styles; within.append(made); return made; };
  const move = (moving: HTMLElement) => moving.animate([{ transform: 'translate(-3.3px,.4px)' }, { transform: 'translate(2.6px,-.3px) scale(1.03)' }], timing);
  let count = 0;
  for (const round of ['0', '9px', '0 9px 9px 0']) {
    for (const look of CELLS) {
      const soft = SHADOWS[count++ % SHADOWS.length], frame = box(`width:22px;height:22px;overflow:hidden;border-radius:${round}`, card);
      const layer = box(`width:26px;height:26px;border-radius:${round};border:1px solid rgb(255 255 255/.3);background:linear-gradient(160deg,rgb(40 90 150/.6),rgb(10 20 40/.3));color:#fff;font-size:9px;text-shadow:0 1px ${soft}px #000;box-shadow:inset 0 1px ${soft}px rgb(255 255 255/.2),0 3px ${soft}px 1px rgb(0 0 0/.5)`, frame);
      layer.textContent = 'a'; Object.assign(layer.style, look); move(layer);
    }
    // The moving layer cuts what it holds with its own corners.
    for (const opacity of [1, 0.5]) for (const parts of [1, 2]) {
      const holder = box(`width:22px;height:22px;overflow:hidden;border-radius:${round};opacity:${opacity}`, card);
      for (let part = 0; part < parts; part++) box(`width:26px;height:${26 / parts}px;will-change:transform;background:linear-gradient(90deg,rgb(70 120 190/.4),rgb(20 40 70/.6))`, holder);
      move(holder);
    }
  }
  // Small round buttons with a wide shadow: the shadow is wider than the button, so it is drawn in another way.
  for (const size of [28, 32]) move(box(`width:${size}px;height:32px;overflow:hidden;border-radius:12px;box-shadow:inset 0 1px rgb(255 255 255/.07),0 8px 20px rgb(0 0 0/.24);background:rgb(20 40 70/.5)`, card));
  document.body.append(card);
  return card.animate([{ transform: 'translate(.4px,.3px) scale(.975)' }, { transform: 'none' }], timing).finished.catch(() => undefined).then(() => card.remove());
}
