import type { RunningWork } from './runningWork';

/**
 * Screens kept open out of sight (owner, 6 Dec 2026: "Why would opening world map stop these? I was referring to changing
 * sessions not simple app switches").
 *
 * Opening another feature does not stop work. A feature whose screen has running work stays mounted, hidden and inert,
 * while the person uses other features: the work goes on and its result is on the screen when they come back. A screen
 * whose work ended out of sight waits for them too; at most MAX_WAITING screens wait (the oldest is let go first), so
 * memory stays bounded. A screen without running work closes as before (its place is kept by rememberedPlace).
 *
 * Moving the feature into a window lets its kept screen go (one copy of a feature at a time), and so does leaving the
 * session: both ask first while work runs (runningWork's 'route' and 'session' changes).
 *
 * The two maps rest as well when they are left without running work (owner, 22 Dec 2026: "World map loads in instantly,
 * ideally"): making a map again costs its picture, its layers and its reads, about one to three seconds each time. A
 * resting map is the same map, not a copy: it draws nothing, asks nothing and starts no timer (ScreenShownContext), and it
 * is let go some minutes after it was left (REST_MS), or as soon as the person is away from the computer, and its picture's
 * buffers go at once (restingDrawing.ts), so its memory is held for a short while only.
 *
 * keptScreens is called while rendering, by the Global Feed owner and by the dashboard, with the same inputs; it gives the
 * same answer each time.
 */
export const MAX_WAITING = 3;
const kept = new Set<string>(); // In the order the screens were left.
/** The maps: slow to make, so they rest for a while when they are left. World Map rests for a shorter time: the map
 * library keeps the ground it loaded in the graphics memory, and nothing in the app can empty that. */
export const REST_MS: Readonly<Record<string, number>> = { 'world-map': 2 * 60_000, 'neural-map': 10 * 60_000 };
const resting = new Map<string, number>(); // Screen → when its rest ends.
let shown: string | null = null;

/** Features with work that runs in their routed screen. */
export function routeWorkFeatures(running: readonly RunningWork[]) {
  const features = new Set<string>();
  for (const item of running) if (item.life === 'host' && item.host.kind === 'route') features.add(item.host.feature);
  return features;
}

/**
 * The screens kept out of sight, given the screen on view (null outside the dashboard), the running work and the features
 * open in a window.
 */
export function keptScreens(current: string | null, running: readonly RunningWork[], windowFeatures: ReadonlySet<string> = new Set(), now = Date.now()): string[] {
  if (current === null) { kept.clear(); resting.clear(); shown = null; return []; }
  if (shown !== current) { if (shown && shown in REST_MS) resting.set(shown, now + REST_MS[shown]); shown = current; }
  resting.delete(current);
  for (const [feature, ends] of [...resting]) if (ends <= now || windowFeatures.has(feature)) resting.delete(feature);
  const working = routeWorkFeatures(running);
  kept.delete(current);
  for (const feature of working) if (feature !== current) kept.add(feature);
  for (const feature of [...kept]) if (windowFeatures.has(feature)) kept.delete(feature);
  const waiting = [...kept].filter(feature => !working.has(feature));
  for (const feature of waiting.slice(0, Math.max(0, waiting.length - MAX_WAITING))) kept.delete(feature);
  return [...new Set([...kept, ...resting.keys()])];
}

/** When the next resting map is let go; null when none rests. */
export const restEnds = () => resting.size ? Math.min(...resting.values()) : null;
/** Lets every resting map go at the next look (the person is away: nothing is held for nobody). */
export function endRest() { for (const feature of resting.keys()) resting.set(feature, 0); }

/** True while a feature's screen is kept out of sight. */
export const isScreenKept = (feature: string) => kept.has(feature) || resting.has(feature);

export function resetKeptScreensForTests() { kept.clear(); resting.clear(); shown = null; }
