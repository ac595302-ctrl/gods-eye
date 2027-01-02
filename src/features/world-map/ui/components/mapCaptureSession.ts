import type { InterruptedMapCapture } from './MapCaptureButton';

/** One recoverable delivery per window. Only the existing Memory journal
 * persists a pending write. Do not put map pixels or story text in localStorage. */
export const interruptedMapCaptures = new WeakMap<Window, InterruptedMapCapture>();
